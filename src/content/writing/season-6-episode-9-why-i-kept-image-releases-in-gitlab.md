---
title: "Why I Kept Image Releases in GitLab"
description: "Why whole-pipeline stopwatch numbers hid registry auth, CA trust, and queue waits — and why fast unprivileged validation moved to Woodpecker while signed Harbor releases stayed in GitLab."
pubDatetime: "2026-08-05"
shippingDatetime: 2026-12-14T08:30:00Z
author: Ryan Duffy
episode: 9
draft: false
image: /images/blog/s6e09/hero.png
imageAlt: "In a sunlit Victorian brick-and-glass clockwork foundry courtyard beside a canal, the protagonist compares two brass pocket chronometers in front of twin parallel test rails."
series: "Season 6: Rootweaver"
---

*Engineering journal · 3–5 August 2026*

![In a sunlit Victorian brick-and-glass clockwork foundry courtyard beside a canal, the protagonist compares two brass pocket chronometers in front of twin parallel test rails.](/images/blog/s6e09/hero.png)

I wanted less time between pushing a change and finding out whether it was worth reviewing. When several Rootweaver changes were in flight, a merge request could wait for a runner and then sit behind work that had nothing to do with the first useful test result. A local [Woodpecker](https://woodpecker-ci.org/) runner looked like a way to get that feedback sooner. The question was how much of the job I should move. The answer changed once I tried to publish an image.

## What I thought the stopwatch would tell me

A whole-pipeline time is an attractive number. It starts when a candidate arrives and stops when the checks finish. It also bundles together the queue, the tests, the build, the image transfer and the release checks. If two pipelines do different work, the stopwatch can tell you which result arrived first. On its own, it cannot tell you which runner was better at the same job.

I kept the canary private and bounded. [Forgejo](https://forgejo.org/) hosted the trial, Woodpecker ran the candidate workflows and [GitLab CI](https://docs.gitlab.com/ci/) kept production release authority. The trial wrote disposable image tags. An agent helped investigate the build and registry path. My decision was about which responsibilities I would be comfortable giving the new lane.

<figure class="flow s6e09-flow"><figcaption>Splitting fast local candidate validation from protected production release authority</figcaption><div class="flow-track"><span class="flow-node"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h10l4 4v14H5z M14 3v5h5 M8 12h8 M8 16h5"/></svg><b>Candidate SHA</b><small>Unprivileged local lane</small></span><svg class="flow-arrow" viewBox="0 0 84 20" aria-hidden="true"><path d="M3 10 H76" /><path class="arrowhead" d="M69 4 L76 10 L69 16" /></svg><span class="flow-node"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16 M4 12h16 M4 19h16 M8 3v4 M15 10v4 M11 17v4"/></svg><b>Exact-SHA verdict</b><small>Matches current HEAD</small></span><svg class="flow-arrow" viewBox="0 0 84 20" aria-hidden="true"><path d="M3 10 H76" /><path class="arrowhead" d="M69 4 L76 10 L69 16" /></svg><span class="flow-node"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg><b>Protected release</b><small>Signed build &amp; Harbor digest</small></span></div><button class="motion-button" type="button" data-flow-motion hidden>Pause motion</button></figure>


| Warm trial or control | Woodpecker | GitLab |
| --- | ---: | ---: |
| Parallel unit and parity validation | 150 s | 286 s, slowest inclusive job |
| Gateway image export | 208 s, warm median | 202 s, Buildx phase |
| End-to-end suite, different job graphs | 150 s | 683 s |

The first row was a useful signal for local validation. The two reported measurements were 136 seconds apart. Actual elapsed time from pushing a change to receiving actionable feedback was a separate question. The benchmark compared the parallel Woodpecker lane with the slowest inclusive GitLab job, so even this result had a defined scope. The second row was close. The third explained why the developer experience might differ, while the job graphs made it a poor measure of an equivalent workload.

Had I stopped there, I could have taken the largest difference and applied it to the release path. The image experiment gave me a reason to narrow the decision.

## The builder solved one problem. The registry introduced three more.

The canary used [BuildKit](https://docs.docker.com/build/concepts/overview/) to solve the container build and reuse cached results. I think of this as two boundaries. The build produces an artifact from a particular source and cache state. The exporter has to get the resulting image and its metadata somewhere another system can read it. An exporter can spend time packaging layers, checking which blobs a registry already holds and sending missing bytes. A quick build does not decide how long those operations will take.

A deployment change addressed a separate availability risk in the builder. Its daemon used persistent state protected by a single-writer lock. A replacement could start while the old daemon still held that lock. The August GitOps change shows a stop-then-start strategy intended to prevent that race. Whether any individual timed benchmark run encountered the lock remains unknown.

*Historical source, the BuildKit Deployment at GitOps commit <code class="tok-commit">80ff78fe</code>, from <code class="tok-path">infrastructure/woodpecker/rag-gateway-buildkit.yaml</code>.*

~~~yaml
  replicas: 1
  # The persistent BuildKit state is single-writer. Recreate prevents a
  # replacement daemon from racing the old daemon for buildkitd.lock.
  strategy:
    type: Recreate
~~~

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Request one instance of the daemon.</li><li>Record that the persistent state cannot have two simultaneous writers.</li><li>Explain which lock the competing daemon would otherwise try to acquire.</li><li>Start the Deployment's replacement strategy configuration.</li><li>Terminate the existing instance before starting its replacement.</li></ol></details>

The publish failures gave me a better breakdown than the successful times alone. The benchmark closeout records three separate requirements:

- The BuildKit client needed to present credentials when accessing the registry. A running daemon and an accessible socket were evidence about the builder, not about whether the export session could authenticate.
- The client needed to trust Harbor’s certificate authority. A credential can be correct while the connection is stopped at TLS, before permissions are evaluated.
- The Harbor credentials also needed permission to push. In this installation the trial tokens issued to API-created robot accounts could pull, while the push still failed. The closeout records that a temporary project Developer account completed the bounded measurement. The [Harbor project-robot documentation](https://goharbor.io/docs/2.13.0/working-with-projects/project-configuration/create-robot-accounts/) describes permission assignment. The observed pull-only behavior belonged to this installation and this trial.

The closeout records those three requirements and leaves their exact order unresolved. The Git history does show a concrete correction on the daemon Deployment. A previous mount targeted the Docker configuration directory. The correction targeted the exact configuration file and selected a single entry from the mounted secret. This was daemon-side configuration. The separate observation about the client supplying credentials still applied.

*Historical source, the daemon volume mount at GitOps commit <code class="tok-commit">86b2709c</code>, lines 77–80 in <code class="tok-path">infrastructure/woodpecker/rag-gateway-buildkit.yaml</code>.*

~~~yaml
            - name: registry-auth
              mountPath: /home/user/.docker/config.json
              subPath: .dockerconfigjson
              readOnly: true
~~~

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Select the declared volume containing registry configuration.</li><li>Place the mounted entry at the exact file path the daemon configuration expected.</li><li>Select one entry from the volume as the file contents.</li><li>Prevent writes back through the mount.</li></ol></details>

I would retain separate observations for builder response, certificate trust, registry login and successful image publication. That makes the next failed run useful. Retrying the whole pipeline without observing which boundary rejected the request can hide the cause in the total runtime.

## Follow an image candidate through export and republish

Woodpecker pipeline 50 recorded the first complete GitLab Registry export, at **462.5 seconds in the publish step**. The benchmark says this was before Harbor authorization was corrected. That gives it a precise meaning. The pipeline established that the artifact could be exported to GitLab Registry. The retained timing does not establish a matched builder comparison with GitLab’s control job, and it does not say how long a successful Harbor mirror would have taken with cold blobs.

The next reported success was Woodpecker pipeline 51. It finished in **41 seconds overall**. The workflow reported **19 seconds for cloning** and **22 seconds for its publish workflow**. Within that publish workflow, the logged warm transfers were **3 seconds to GitLab Registry** and **14 seconds to Harbor**. The 17 seconds is those two timed transfers. It is not the end-to-end run, nor the whole publish workflow. The report records the corrected authorization and warns that the blobs were warm. It does not establish an identical revision or layer set between every run in the benchmark.

| Evidence from the 3 August benchmark | Observed time | What I can use it for |
| --- | ---: | --- |
| Woodpecker pipeline 50 | 462.5 s publish step | The first complete GitLab export at that recorded source and cache state |
| Woodpecker pipeline 51, warmed candidate republish | 3 s to GitLab and 14 s to Harbor | The two measured transfer segments after the authorization correction |
| Woodpecker pipeline 51, whole run | 41 s | 19 s clone and 22 s publish workflow |
| GitLab manual control | 407.342 s overall | Includes a 202 s Buildx phase and a 179 s Harbor publish phase |

I would not subtract the 17 seconds from the 462.5 and call the difference a speedup. The measurements have different boundaries. The GitLab control also shows why the transfer belongs in the decision. Buildx took 202 seconds. The Harbor publish phase took another 179. A builder comparison that observes only Buildx can miss a second stage of similar size. The closeout identified remote GitLab Registry layer upload as the main uncertainty on the release path. It recorded aggregate publish times and left the isolated duration of that upload unknown.

Here is an illustrative case that captures the practical difference. A first candidate contains three layers. A destination already has two, so it needs only the third. The same candidate is published again and the destination already has all three. The second publish may only need to check those blobs and update the image metadata. Both attempts are valid publishes, and both can return success. They answer different questions about the time needed for a new release. The August numbers are the recorded runs. The three-layer case is an explanation of why their timings cannot be treated as interchangeable.

![At a sunlit blueprint drafting table beside tall arched foundry windows overlooking the canal, the protagonist inspects a heavy bronze registry ledger with an open brass caliper.](/images/blog/s6e09/inline.png)

## The slower part of feedback was sometimes the wait

The 4 August follow-up looked at the latest 100 successful GitLab merge-request pipelines. The median was **699 seconds** and the 95th percentile was **1,410 seconds**. Those describe successful pipeline wall time in that historical sample. They do not count failed or cancelled runs and do not predict every future change.

The handover also records a three-change overlap. Whole pipelines ran from **1,360 to 1,608 seconds**. Comparable unit-gate durations were **235–323 seconds**. Some individual jobs waited **387–588 seconds** in the queue. That sample made the capacity problem concrete. Optimising a test command would do nothing for the part of a delay spent waiting to start. It also made me ask what a busy local runner would do to a fourth change.

*Historical source, agent configuration at cleanup commit <code class="tok-commit">6b8e0672</code>, lines 81–83 in <code class="tok-path">infrastructure/woodpecker/helmrelease.yaml</code>.*

~~~yaml
        # Keep the soak bounded.  Three independent test workflows fit within
        # their combined 5 CPU / 7.5 GiB limits on the Desktop worker.
        WOODPECKER_MAX_WORKFLOWS: "3"
~~~

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Describe the reason for the configured bound.</li><li>Record the resource budget used to design the soak configuration.</li><li>Tell one Woodpecker agent how many workflows it may run concurrently. This is an admission limit, not a runtime measurement.</li></ol></details>

The 5 August handover records one ready agent with that limit in its 4 August snapshot. For a simple estimate, give each job the 150-second warm measurement. The first three can occupy the available slots. The fourth waits for a slot and then still needs its own run. Under those assumptions the last result arrives around 300 seconds. That was a planning calculation, with no allowance for contention over CPU or cache. The handover explicitly records that the three- or four-workflow Woodpecker soak had not run. The useful measures for a follow-up are queue time, execution time and batch-tail completion, with the cache state recorded for each.

## Split validation from release authority

By 5 August I had a decision about which work was worth trying locally. The proposal put Ruff, package units and retrieval units in Woodpecker, with an optional image-build smoke check that stopped before pushing. The proposed Woodpecker merge-request jobs would run without secrets, including credentials for registry pushes, deployment, GitOps, remote BuildKit or privileged volumes. GitLab would retain security, analysis and merge gates, the protected-main build and signing, and the digest-verified promotion from GitLab Registry to Harbor. [Flux](https://fluxcd.io/flux/) would continue deploying from GitOps. That left room for earlier feedback with the remaining GitLab jobs still on the merge-request completion path. The handover records that the split was a proposal and that the follow-up changed no CI or cluster configuration.

The bridge between the two systems would have a deliberately small job. It would return a validation verdict for the exact candidate commit. Imagine a developer pushes commit A, then pushes B to the same branch while A is testing. The callback says A passed. GitLab knows the current merge candidate is B. The only safe result for B is to keep waiting for evidence about B. A branch name is a moving label and cannot supply that check. In [GitLab’s CI variables](https://docs.gitlab.com/ci/variables/predefined_variables/), <code class="tok-env">CI_COMMIT_SHA</code> identifies the revision under test. The specific bridge was proposed and was not implemented by this experiment.

Keeping the release on GitLab also kept the candidate runner outside the production publish boundary. A local test pass should be cheap to obtain, including for a change that later fails review. A protected release artifact needs a different identity, reproducible evidence about its bytes and authorization to move from the registry to deployment. Sending a candidate image to GitLab just to publish it would add another transfer and a second provenance handoff. The August study left the time cost of that extra path unmeasured. A separate publication trial would need a durable, least-privilege Harbor identity, trusted CA distribution to clients and matched cold and warm release samples.

## What the canary left behind

The 3 August closeout records removal of the disposable candidate tags and temporary credentials. The retained GitOps cleanup merge removed the temporary registry configuration, credential declaration and mounts. It preserved the BuildKit cache and the canary builder definition. At that checkpoint the report observed one ready BuildKit replica with zero restarts. This article checks the retained source and reports. It does not rerun the August workloads or independently observe that historical cluster.

I came away with a narrower proposal I could explain. Use the local lane to give me a quicker answer about a change. Keep the harder production questions attached to the system that signs and promotes the release. For the next benchmark I would match source revision, registry destination, timing scope and cold or warm conditions, then measure the busiest batch without guessing how many workflows the host can sustain.

The next investigation turned on a different boundary. A background worker was receiving successful replies while the permission it needed to keep writing was expiring.

<details class="glossary" data-glossary><summary>Glossary and primary references</summary><label hidden data-search>Find a term <input type="search" aria-label="Search glossary"> <button type="button" data-clear>Clear</button></label><p role="status"></p>
<section class="term"><h3>BuildKit</h3><p>The build engine that computes container build steps, manages cache and exports image results.</p><a href="https://docs.docker.com/build/concepts/overview/">Docker Build reference</a></section>
<section class="term"><h3>Registry blob</h3><p>A content-addressed item such as an image layer. A registry can already hold the bytes needed by a newly published image.</p><a href="https://github.com/opencontainers/distribution-spec">OCI Distribution Specification</a></section>
<section class="term"><h3>Exact commit SHA</h3><p>The identifier for the particular source revision that was checked.</p><a href="https://docs.gitlab.com/ci/variables/predefined_variables/">GitLab predefined variables</a></section>
<section class="term"><h3>Workflow slot</h3><p>One unit of concurrency available to the runner. Waiting for a slot and executing a workflow take separate time.</p><a href="https://woodpecker-ci.org/docs/administration/agent-config">Woodpecker agent configuration</a></section>
</details>

<style>
.s6e09-flow{background:#121318;border:1px solid #2b2d37;border-radius:10px;padding:16px}
.s6e09-flow figcaption{color:#aab0bc}
.s6e09-flow .flow-track{display:grid;grid-template-columns:1fr minmax(35px,74px) 1fr minmax(35px,74px) 1fr;align-items:center;justify-items:center;text-align:center;min-height:100px}
.s6e09-flow .flow-node{display:grid;justify-items:center;font-size:.86rem}
.s6e09-flow .flow-node svg{width:36px;height:36px;padding:8px;fill:none;stroke:#e9eaee;stroke-width:1.5;background:#1c1e24;border-radius:50%;margin:8px}
.s6e09-flow .flow-arrow{width:100%;max-width:78px;overflow:visible}
.s6e09-flow .flow-arrow path{fill:none;stroke:#aa91ff;stroke-width:1.5;stroke-dasharray:3 7}
.s6e09-flow .flow-arrow circle{fill:#d5c6ff;animation:s6e09-flow 1.4s linear infinite}
.s6e09-flow.paused circle{animation-play-state:paused}
@keyframes s6e09-flow{to{transform:translateX(68px)}}
.s6e09-flow .motion-button{background:#22232c;border:1px solid #56516b;color:#eee;padding:5px 9px;border-radius:5px}
details[data-glossary] .term[hidden]{display:none}
@media(max-width:600px){.s6e09-flow .flow-track{grid-template-columns:1fr;gap:1px}.s6e09-flow .flow-arrow{width:46px;max-height:22px;transform:rotate(90deg);margin:10px 0}details[data-glossary] input{font-size:16px;max-width:100%}}
@media(prefers-reduced-motion:reduce){.s6e09-flow .flow-arrow circle{animation:none}}
</style>
<script is:inline src="/images/blog/s6e09/flow-motion.js"></script>
