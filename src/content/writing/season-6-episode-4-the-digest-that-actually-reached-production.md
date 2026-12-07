---
title: "The Digest That Actually Reached Production"
description: "How a default-deny NetworkPolicy explained a 503 proxy probe and how pinning an immutable digest proved which build actually served production."
pubDatetime: "2026-08-05"
shippingDatetime: 2026-12-07T08:30:00Z
author: Ryan Duffy
episode: 4
draft: false
image: /images/blog/s6e04/hero.png
imageAlt: "At blue hour beside a coastal concrete sea-lock and harbour customs house, the protagonist inspects a stamped bronze customs seal beside a steel sluice gate."
series: "Season 6: Rootweaver"
---

*Engineering journal · 5 August 2026*

![At blue hour beside a coastal concrete sea-lock and harbour customs house, the protagonist inspects a stamped bronze customs seal beside a steel sluice gate.](/images/blog/s6e04/hero.png)

A health check failed while the deployment said it was available. I wanted to know whether the control plane was broken, because I was about to promote a new image and would need a baseline I could trust. Restarting the pod would have cost me that baseline. Widening the network rule would have changed the boundary I was trying to understand. I kept the service in place and followed each probe from its caller to its destination.

On that same day I asked a second question. If the rollout completed, how would I know the process answering was the one built by the pipeline? The two investigations belonged together under VW-1397 — Agent Control Runtime Default-Deny Promotion. A healthy endpoint can still run yesterday's image. A failed probe can still be the correct outcome of an access rule.

## Start with the caller

The Kubernetes API proxy returned a 503 wrapped around a 502 while the deployment reported one available replica at generation 17. All three cluster nodes were ready, and the single control-plane pod was running and ready on the Mini node. Those observations could coexist if the probe travelled through a caller the service did not admit. They could also coexist if the service selector pointed at the wrong port, if endpoint registration lagged behind pod startup, or if overlay traffic died between nodes. The HTTP error alone could not separate those explanations.

The first checks stayed near the workload. The Service forwarded port 8000 to the container's named HTTP port. Its EndpointSlice, the Kubernetes record that maps a Service to the pod endpoints it can use, listed the same ready and serving pod on the Mini node's pod subnet. Pod port-forwarding returned 200 from both health and readiness endpoints. Forwarding through the Service returned the same results. Inspection of the local firewall and routing state confirmed that the node's service translation rules matched the live endpoint. That ruled out a dead process, a mismatched target port, and a broken local Service map. It still did not exercise the routine cross-node path from a client pod.

Prometheus supplied that missing observation. Its scraper pod ran on the desktop node while the control-plane pod ran on the Mini. The network uses Flannel VXLAN to carry traffic between pod subnets on different nodes, and the desktop node's routing table carried the expected tunnel route to the Mini's pod range. The scrape recorded `up` equal to one. That proved an allowed caller on a different node could traverse the overlay and reach the target port. A broad cross-node overlay failure would have broken Prometheus as well. The network policy hypothesis explained both the success and the failure with the same rules.

| View | Historical result | Question it answered |
| --- | --- | --- |
| Pod forwarding | Health and readiness both returned 200 | Does the process answer on its diagnostic path? |
| Service forwarding | Health and readiness both returned 200 | Can the Service resolve and forward to a usable backend? |
| Scrape from another node | Prometheus recorded `up` equal to one | Can an allowed caller on a different node reach the target? |
| Direct host probe | Connection refused from the desktop host | Does host-level traffic bypass the pod network policy? |
| API-server proxy | 503 with an inner 502 | What happens on a path the policy does not allow? |

The network policy was intentionally default-deny. Ingress on port 8000 was scoped to three callers: the web console workload in the frontend namespace, the exact Tailscale ingress pod selected for the control plane, and Prometheus scrapers in monitoring. Neither the Kubernetes API server's proxy path nor a direct request from the desktop host sat inside that allowlist. I kept the distinction between Kubernetes authorising access to a proxy operation and the packet being admitted at the pod. They are separate decisions. A successful administrative operation upstream gives no guarantee that the target's network policy will accept its traffic.

| Role in prose | Exact path, commit, or resource | Notes |
| --- | --- | --- |
| NetworkPolicy manifest | <code class="tok-path">infrastructure/rw-agent-control-runtime/networkpolicy.yaml</code> | GitOps revision <code class="tok-commit">310aa225535c</code> |
| Allowed in-cluster caller | `rw-frontend` (`app=rootweaver-console`) | Scoped to TCP port `8000` |
| Allowed ingress caller | `tailscale-system` (<code class="tok-path">tailscale.com/parent-resource=agent-control-plane</code>) | Matches the selected Tailscale ingress pod |
| Allowed egress target | `rw-data` (`app=vault-postgres`) | Scoped to TCP port `5432` |

**Historical source excerpt.** <code class="tok-path">infrastructure/rw-agent-control-runtime/networkpolicy.yaml</code> at <code class="tok-commit">310aa225535c</code>, lines 1–39 (VW-1397 — Agent Control Runtime Default-Deny Promotion).

```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: agent-control-plane
  labels:
    app: agent-control-plane
spec:
  podSelector:
    matchLabels:
      app: agent-control-plane
  policyTypes: [Ingress, Egress]
  ingress:
    - from:
        - namespaceSelector:
            matchLabels:
              kubernetes.io/metadata.name: rw-frontend
          podSelector:
            matchLabels:
              app: rootweaver-console
      ports:
        - protocol: TCP
          port: 8000
    - from:
        - namespaceSelector:
            matchLabels:
              kubernetes.io/metadata.name: tailscale-system
          podSelector:
            matchLabels:
              tailscale.com/managed: "true"
              tailscale.com/parent-resource-ns: rw-agent-control
              tailscale.com/parent-resource-type: ingress
              tailscale.com/parent-resource: agent-control-plane
      ports:
        - protocol: TCP
          port: 8000
  egress:
    - to:
        - namespaceSelector:
            matchLabels:
              kubernetes.io/metadata.name: rw-data
          podSelector:
            matchLabels:
              app: vault-postgres
      ports:
        - protocol: TCP
          port: 5432
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Declare a standard Kubernetes <code>NetworkPolicy</code> resource named <code>agent-control-plane</code>.</li><li>Bind the policy to pods carrying the <code>app: agent-control-plane</code> label.</li><li>Enable both ingress and egress filtering so any unlisted path is denied by default.</li><li>Permit ingress only from pods labelled <code>app: rootweaver-console</code> inside the <code>rw-frontend</code> namespace.</li><li>Restrict that console rule to TCP port <code>8000</code> rather than opening all container ports.</li><li>Add a second ingress rule matching only the managed Tailscale ingress pod parented to <code>agent-control-plane</code> in <code>rw-agent-control</code>.</li><li>Restrict that Tailscale ingress traffic to TCP port <code>8000</code> as well.</li><li>Permit egress only to pods labelled <code>app: vault-postgres</code> in the <code>rw-data</code> namespace on TCP port <code>5432</code>.</li></ol></details>

The initial investigation report also recorded two anomalies we refused to gloss over: one earlier container restart on that day with exit code 255 and no useful reason, plus a single readiness timeout that stayed below the failure threshold. We left their historical causes open rather than inventing a story. A working Prometheus scrape tells me about the path during the scrape, not what restarted the container earlier. Still, the approved cross-node checks proved the route was healthy, so we left the policy unchanged and documented that any future host-block expansion would require packet-drop logging evidence first.

## What was inside the candidate digest

Before promoting a new container image into that boundary, I wanted to be clear about what the candidate build actually changed. The initial baseline had verified the old image on generation 17. On that day, three consecutive source merges in the platform repository closed places where an external caller could supply trusted-looking authority fields inside an API request.

First, work under VW-1395 — WP7 Struggle Detector and Consultation Readiness Audit removed the public detector-admission and consultant-admission booleans from consultation requests so unapproved calls stay on a forced server-side hold. Next, two hardening slices under VW-1396 — Provider Health Authority Default-Deny Hardening stripped forged cohort-admission and provider-health authority fields from the API boundary in the same way. Together, those merges moved the platform main branch to the candidate commit built by the protected-main pipeline.

| Source slice | Issue | What it changed before promotion |
| --- | --- | --- |
| Consultation admission hardening | <code class="tok-ticket">VW-1395</code> | Deleted public detector and consultant admission flags from consultation requests |
| Cohort admission hardening | <code class="tok-ticket">VW-1396</code> | Prevented callers from forging shadow-cohort admission authority |
| Provider health authority hardening | <code class="tok-ticket">VW-1396</code> | Rejected caller-supplied evaluation-card, human-approval, and baseline booleans |

Every one of those changes strengthened default-deny behaviour inside the application without turning on provider routing or automatic consultation. Promoting the resulting image digest meant shipping those server-side schema locks while keeping every ingress rule, secret mount, and feature flag identical.

## Ask the promotion to identify one image

The protected-main pipeline passed its integration suite, built the container image, and triggered the Flux notification job. I needed that output to become a pinned input to GitOps promotion. A tag identifies a mutable registry name that can move underneath a deployment. The digest identifies exact image content by hash.

The reviewed GitOps commit changed exactly two lines across two files: the container image digest in the Deployment manifest and the matching constant in the static runtime release-contract test. Updating both together ensures the repository's own verification suite fails immediately if someone edits the Deployment without updating the expected digest, or vice versa.

| Role in prose | Exact path, commit, or digest | Notes |
| --- | --- | --- |
| Platform candidate commit | <code class="tok-commit">c56401dc8198</code> | Protected-main pipeline <code class="tok-commit">2733181900</code> |
| GitOps promotion commit | <code class="tok-commit">310aa225535c</code> | Changes 2 lines across 2 files |
| GitOps reconciled revision | <code class="tok-commit">e4be46693978</code> | MR `!356` merged to GitOps `main` |
| Runtime manifest | <code class="tok-path">infrastructure/rw-agent-control-runtime/deployment.yaml</code> | RollingUpdate `maxSurge: 1`, read-only root filesystem |
| Runtime contract test | <code class="tok-path">scripts/test_vw1390_agent_control_runtime.py</code> | Static release contract for VW-1390 — Agent Control Plane API, Identity and Local Client Daemon Implementation Report |
| Promoted image digest | <code class="tok-commit">sha256:257b921b5b94a42b8874d708425533265864c00bc499e151fe0ad3a7ddeafe69</code> | Registry <code class="tok-path">registry.internal:30500/rootweaver/agent-control-plane</code> |

**Historical source excerpt.** <code class="tok-path">infrastructure/rw-agent-control-runtime/deployment.yaml</code> at <code class="tok-commit">310aa225535c</code>, lines 43–76 (VW-1397 — Agent Control Runtime Default-Deny Promotion).

```yaml
      containers:
        - name: agent-control-plane
          image: registry.internal:30500/rootweaver/agent-control-plane@sha256:257b921b5b94a42b8874d708425533265864c00bc499e151fe0ad3a7ddeafe69
          imagePullPolicy: IfNotPresent
          ports:
            - name: http
              containerPort: 8000
              protocol: TCP
          env:
            - name: AGENT_CONTROL_DSN_FILE
              value: /var/run/secrets/agent-control/dsn
            - name: AGENT_CONTROL_CREDENTIAL_REGISTRY
              value: /var/run/secrets/agent-control/credential-registry.json
            - name: AGENT_CONTROL_EVENT_HMAC_KEY_FILE
              value: /var/run/secrets/agent-control/event-hmac-key
            - name: AGENT_CONTROL_ENVELOPE_KEYS_FILE
              value: /var/run/secrets/agent-control/envelope-keys.json
            - name: AGENT_CONTROL_CORRELATION_KEY_ID
              value: v3
          securityContext:
            allowPrivilegeEscalation: false
            readOnlyRootFilesystem: true
            capabilities:
              drop: [ALL]
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Define the single <code>agent-control-plane</code> application container in the Deployment template.</li><li>Pin the container image by immutable SHA-256 digest in the private registry rather than using a mutable tag.</li><li>Set <code>imagePullPolicy: IfNotPresent</code> because an immutable digest never changes content once pulled.</li><li>Expose container port <code>8000</code> under the named port <code>http</code> referenced by the Service and probes.</li><li>Inject secret file paths and correlation key version via plain environment strings rather than <code>valueFrom</code> secret lookups.</li><li>Mount the database DSN, credential registry, event HMAC key, and envelope keys from a read-only projected volume.</li><li>Disallow privilege escalation, mount the container root filesystem read-only, and drop all Linux capabilities.</li></ol></details>

Notice what did not change in that manifest. No environment variable moved, no secret volume changed mode, no probe threshold widened, and no service account token was mounted. The static contract test checked every one of those invariants against the rendered output of `kubectl kustomize`, not just the raw YAML file on disk. That matters because an overlay can quietly override a base Deployment while leaving the base file looking clean in review.

**Historical source excerpt.** <code class="tok-path">scripts/test_vw1390_agent_control_runtime.py</code> at <code class="tok-commit">310aa225535c</code>, lines 66–84 (VW-1390 — Agent Control Plane API, Identity and Local Client Daemon Implementation Report).

```python
    assert container["image"].endswith(f"@{DIGEST}")
    assert pod_spec["automountServiceAccountToken"] is False
    assert pod_spec["securityContext"]["runAsNonRoot"] is True
    assert pod_spec["securityContext"]["seccompProfile"]["type"] == "RuntimeDefault"
    assert container["securityContext"]["readOnlyRootFilesystem"] is True
    assert container["securityContext"]["capabilities"]["drop"] == ["ALL"]
    assert container["readinessProbe"]["httpGet"]["path"] == "/readyz"
    assert container["livenessProbe"]["httpGet"]["path"] == "/healthz"
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Verify the rendered Deployment container image ends with the exact promoted SHA-256 digest constant.</li><li>Require Kubernetes service-account token auto-mounting to stay disabled on the pod.</li><li>Require non-root execution and the <code>RuntimeDefault</code> seccomp profile at pod level.</li><li>Require a read-only root filesystem and empty Linux capability set on the container.</li><li>Assert that both readiness and liveness probes point at the expected HTTP health endpoints.</li></ol></details>

A simple thought experiment catches the next shortcut. Imagine the test names digest B and the controller applies generation 18. The Service still answers 200 while an old ready pod, running digest A, is carrying traffic. Every statement about the merge is true, yet we still cannot say the process behind the health result is B. I wanted the observed image identity from the ready workload and the ready endpoint as part of the same check.

<figure class="flow s6e04-flow"><figcaption>How the declared digest reaches the running workload</figcaption><div class="flow-track"><span class="flow-node"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v14H4z M4 9h16"/></svg><b>Pinned digest</b></span><svg class="flow-arrow" viewBox="0 0 84 20" aria-hidden="true"><path d="M3 10 H76 M69 4 L76 10 L69 16" /><circle cx="5" cy="10" r="2.5" /></svg><span class="flow-node"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18l-7 8v6l-4 2v-8z"/></svg><b>Flux applies Git revision</b></span><svg class="flow-arrow" viewBox="0 0 84 20" aria-hidden="true"><path d="M3 10 H76 M69 4 L76 10 L69 16" /><circle cx="5" cy="10" r="2.5" /></svg><span class="flow-node"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg><b>Verify running image</b></span></div><button class="motion-button" type="button" data-flow-motion hidden>Pause motion</button></figure>

## Follow the change beyond the successful merge

Verification started before the merge even landed. Checking the exact GitOps commit from a disposable read-only archive kept dirty local state out of the picture. The static runtime contract passed, a command linter scanned 613 GitOps YAML files for retired module names and found zero matches, and rendering the runtime directory confirmed the exact promoted digest.

After GitOps merge request `!356` landed and both the merge-request and protected-main pipelines passed, Flux reconciled both control-plane kustomizations to that exact main revision. That linked the operator's live observation directly back to the reviewed commit. A ready revision still needed to be paired with live workload evidence.

![Inside a quiet harbour control room looking through rain-streaked glass toward a moored cargo vessel, the protagonist compares a wax-stamped manifest ledger against the vessel's hull seal.](/images/blog/s6e04/inline.png)

The Deployment reported generation 18 and observed generation 18 with one of one replica ready. The running pod carried the exact promoted image digest as its live image ID, with zero restarts since creation, and the EndpointSlice marked its endpoint ready and serving. That separated the post-merge verification cleanly from the earlier generation-17 baseline.

Next came the live HTTP and telemetry checks, where two subtle traps waited. Calling the private Tailscale FQDN returned healthy JSON on both <code class="tok-path">/healthz</code> and <code class="tok-path">/readyz</code>, and Prometheus reported `up` equal to one with zero firing alerts in the control-plane namespace. Calling the bare short alias, however, failed its TLS handshake. TLS validates certificate identity against the configured hostname, so a handshake failure on an uncertified short alias says nothing about pod readiness. Just like the earlier API-proxy denial, that failure belonged to caller naming rather than workload health.

I also wanted the evidence to stay precise at the authority boundary we had just promoted. Without extracting any credential from the local daemon or Keychain, we sent an unauthenticated forged provider-health POST containing the removed evaluation-card, human-approval, and baseline-admission booleans. The live server returned HTTP 401 with `authentication_denied` and performed no mutation. That proved unauthenticated requests stop at authentication before reaching schema validation. Authenticated rejection of those removed fields remained covered by the passing CI integration job from the source pipeline, because this verification deliberately respected credential boundaries rather than pulling a live client token for a mutation test.

## What I would keep in the receipt

Across both the initial investigation and the subsequent promotion, the verification sequence rests on keeping four separate observations distinct instead of collapsing them into a single green checkmark:

1. **Record the caller identity alongside any probe result.** A 503 from the API-server proxy or a TLS handshake error on a short alias can coexist with a healthy workload and valid policy.
2. **Pair desired-state renders with live pod image IDs.** A passing Kustomize render proves what Git declares; matching generation 18 and the live container image ID proves what is actually serving traffic.
3. **Keep credential-custody boundaries honest in live smoke tests.** An unauthenticated 401 proves the auth gate; rely on CI integration suites for authenticated schema rejection rather than extracting privileged tokens onto an operator shell.
4. **Retain the exact prior digest as a GitOps rollback target.** The report preserved the previous digest as an explicit rollback target, never used during this rollout, and bound any future rollback to the same GitOps-and-Flux verification loop rather than a direct cluster edit.

Two green health checks before and after prove a useful service baseline. The digest, revision, and caller-path observations establish what each check was actually exercising under VW-1378 — Current Agent Control-Plane Refresh.

The next episode looks at a different separation. A shadow evaluation can score what happened without acquiring the authority to decide the rollout.

<details class="glossary" data-glossary><summary>Glossary and primary references</summary><label hidden data-search>Find a term <input type="search" aria-label="Search glossary"> <button type="button" data-clear>Clear</button></label><p role="status"></p><section class="term"><h3>EndpointSlice</h3><p>Kubernetes data linking a Service to network endpoints and their readiness conditions.</p><a href="https://kubernetes.io/docs/concepts/services-networking/endpoint-slices/">Kubernetes EndpointSlices</a></section><section class="term"><h3>Image digest</h3><p>A hash used to refer to specific immutable image content.</p><a href="https://kubernetes.io/docs/concepts/containers/images/">Kubernetes images</a></section><section class="term"><h3>NetworkPolicy</h3><p>A specification of allowed traffic for selected pods.</p><a href="https://kubernetes.io/docs/concepts/services-networking/network-policies/">Kubernetes NetworkPolicy</a></section><section class="term"><h3>Flux reconciliation</h3><p>Flux applying a declared configuration and recording the source revision it observed.</p><a href="https://fluxcd.io/flux/components/kustomize/kustomizations/">Flux Kustomizations</a></section></details>

<style>
.s6e04-flow{background:#121318;border:1px solid #2b2d37;border-radius:10px;padding:16px}
.s6e04-flow figcaption{color:#aab0bc}
.s6e04-flow .flow-track{display:grid;grid-template-columns:1fr minmax(35px,74px) 1fr minmax(35px,74px) 1fr;align-items:center;justify-items:center;text-align:center;min-height:100px}
.s6e04-flow .flow-node{display:grid;justify-items:center;font-size:.86rem}
.s6e04-flow .flow-node svg{width:36px;height:36px;padding:8px;fill:none;stroke:#e9eaee;stroke-width:1.5;background:#1c1e24;border-radius:50%;margin:8px}
.s6e04-flow .flow-arrow{width:100%;max-width:78px;overflow:visible}
.s6e04-flow .flow-arrow path{fill:none;stroke:#aa91ff;stroke-width:1.5;stroke-dasharray:3 7}
.s6e04-flow .flow-arrow circle{fill:#d5c6ff;animation:s6e04-flow 1.4s linear infinite}
.s6e04-flow.paused circle{animation-play-state:paused}
@keyframes s6e04-flow{to{transform:translateX(68px)}}
.s6e04-flow .motion-button{background:#22232c;border:1px solid #56516b;color:#eee;padding:5px 9px;border-radius:5px}
details[data-glossary] .term[hidden]{display:none}
@media(max-width:600px){.s6e04-flow .flow-track{grid-template-columns:1fr;gap:1px}.s6e04-flow .flow-arrow{width:46px;max-height:22px;transform:rotate(90deg);margin:10px 0}details[data-glossary] input{font-size:16px;max-width:100%}}
@media(prefers-reduced-motion:reduce){.s6e04-flow .flow-arrow circle{animation:none}}
</style>
<script is:inline src="/images/blog/s6e04/flow-motion.js"></script>
