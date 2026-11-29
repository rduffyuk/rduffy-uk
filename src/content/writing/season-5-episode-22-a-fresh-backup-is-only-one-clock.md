---
title: "A Fresh Backup Is Only One Clock"
description: "A timestamp earns its place on a dashboard by answering one recovery question."
pubDatetime: "2026-07-30"
author: Ryan Duffy
episode: 22
draft: false
image: /images/blog/s5e22/hero-v2.png
series: "Season 5: Rootweaver"
shippingDatetime: 2026-12-01T08:00:00Z
---

## I needed to know which clock I was looking at

A backup dashboard can say the last job ran four minutes ago. It is tempting to call that four minutes of possible data loss, or to assume the service will be back in four minutes. Those are separate claims. In a parallel thread on 30 July, I wanted a recovery dashboard that would make it hard to confuse them.

The initial plan was small. Measure how long ago the last native backup succeeded, how long the job ran, and how recently PostgreSQL archive health had been checked. Use the source that already owned each timestamp. Keep the backup methods and retention policy in place. Make the dashboard explicit about what could be decided from each value. I set those distinctions as the operational requirement. Agent-assisted implementation turned them into recording rules and checks.

An SLI, or service level indicator, is an observed measurement. An SLO is a target for such a measurement. The values I had were a baseline. They gave me something to reason from before setting commitments I could not yet defend.

![An engineer holds a dip gauge on a pier opposite a boat in its cradle](/images/blog/s5e22/hero-v2.png)

<p class="caption">A current reading and a completed recovery drill are separate observations. Conceptual illustration.</p>

## One dashboard, four separate readings

The backup freshness calculation starts with the last time a Kubernetes CronJob succeeded. Job duration comes from completion minus start for the latest completed job. Verification freshness starts at the last archive-health check. I kept the recovery-point reading separate because it has a different clock and source.

[PostgreSQL’s write-ahead log](https://www.postgresql.org/docs/16/continuous-archiving.html), usually called WAL, records changes as they happen. With a suitable base backup and continuous WAL archives, PostgreSQL can replay changes to a selected point. The age of the latest archived WAL gives a recovery-point age for that specific archive. It does not establish an end-to-end restore time, and it does not become the recovery-point age of another database simply because both systems use PostgreSQL.

The archive-health job reported a read-only timestamp into [Prometheus Pushgateway](https://prometheus.io/docs/practices/pushing/), which holds metrics from short-lived jobs until Prometheus can scrape them. A [Prometheus recording rule](https://prometheus.io/docs/prometheus/latest/configuration/recording_rules/) made the calculation queryable under a stable metric name. The application labels were bounded so that individual job identifiers and timestamps would not create fresh time series for every run.

<figure class="story-flow" data-policy-flow><h3>Follow the decision</h3><div class="flow-desktop"><svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Archive job, Pushgateway, Prometheus rule, Dashboard" viewBox="0 0 760 134"><defs><pattern id="grid-s5e22-wide" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1" fill="#3b3f4a"/></pattern><marker id="arrow-s5e22-wide" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10" fill="none" stroke="#a78bfa"/></marker></defs><rect width="100%" height="100%" fill="#141414"/><rect width="100%" height="100%" fill="url(#grid-s5e22-wide)"/><path class="flow-motion" data-flow-edge d="M118 47H260" stroke="#a78bfa" stroke-width="1.5" stroke-dasharray="3 7" marker-end="url(#arrow-s5e22-wide)" fill="none"/><path class="flow-motion" data-flow-edge d="M308 47H450" stroke="#a78bfa" stroke-width="1.5" stroke-dasharray="3 7" marker-end="url(#arrow-s5e22-wide)" fill="none"/><path class="flow-motion" data-flow-edge d="M498 47H640" stroke="#a78bfa" stroke-width="1.5" stroke-dasharray="3 7" marker-end="url(#arrow-s5e22-wide)" fill="none"/><g transform="translate(95 47)"><circle r="21" fill="#1c1e24" stroke="#555867"/><g fill="none" stroke="#e9eaee" stroke-width="1.5"><rect x="-10" y="-13" width="20" height="26" rx="2"/><path d="M-4-4H4M-4 2H4"/></g></g><g font-family="system-ui" text-anchor="middle"><text x="95" y="91" fill="#e9eaee" font-size="14">Archive job</text><text x="95" y="109" fill="#aab0bc" font-size="11.5">Reads WAL clock</text></g><g transform="translate(285 47)"><circle r="21" fill="#1c1e24" stroke="#555867"/><g fill="none" stroke="#e9eaee" stroke-width="1.5"><path d="M-11-9H11V10H-11Z M-5 0L-1 5L6-3"/></g></g><g font-family="system-ui" text-anchor="middle"><text x="285" y="91" fill="#e9eaee" font-size="14">Pushgateway</text><text x="285" y="109" fill="#aab0bc" font-size="11.5">Holds timestamp</text></g><g transform="translate(475 47)"><circle r="21" fill="#1c1e24" stroke="#555867"/><g fill="none" stroke="#e9eaee" stroke-width="1.5"><circle r="9"/><path d="M-5 0H5M0-5V5"/></g></g><g font-family="system-ui" text-anchor="middle"><text x="475" y="91" fill="#e9eaee" font-size="14">Prometheus rule</text><text x="475" y="109" fill="#aab0bc" font-size="11.5">Now minus archive</text></g><g transform="translate(665 47)"><circle r="21" fill="#1c1e24" stroke="#555867"/><g fill="none" stroke="#e9eaee" stroke-width="1.5"><path d="M-9-8H9V9H-9Z M-4 0L0 4L5-3"/></g></g><g font-family="system-ui" text-anchor="middle"><text x="665" y="91" fill="#e9eaee" font-size="14">Dashboard</text><text x="665" y="109" fill="#aab0bc" font-size="11.5">Point age only</text></g></svg></div><div class="flow-mobile"><svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Archive job, Pushgateway, Prometheus rule, Dashboard" viewBox="0 0 340 298"><defs><pattern id="grid-s5e22-narrow" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1" fill="#3b3f4a"/></pattern><marker id="arrow-s5e22-narrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10" fill="none" stroke="#a78bfa"/></marker></defs><rect width="100%" height="100%" fill="#141414"/><rect width="100%" height="100%" fill="url(#grid-s5e22-narrow)"/><path class="flow-motion" data-flow-edge d="M34 61V86" stroke="#a78bfa" stroke-width="1.5" stroke-dasharray="3 7" marker-end="url(#arrow-s5e22-narrow)" fill="none"/><path class="flow-motion" data-flow-edge d="M34 134V159" stroke="#a78bfa" stroke-width="1.5" stroke-dasharray="3 7" marker-end="url(#arrow-s5e22-narrow)" fill="none"/><path class="flow-motion" data-flow-edge d="M34 207V232" stroke="#a78bfa" stroke-width="1.5" stroke-dasharray="3 7" marker-end="url(#arrow-s5e22-narrow)" fill="none"/><g transform="translate(34 38)"><circle r="21" fill="#1c1e24" stroke="#555867"/><g fill="none" stroke="#e9eaee" stroke-width="1.5"><rect x="-10" y="-13" width="20" height="26" rx="2"/><path d="M-4-4H4M-4 2H4"/></g></g><g font-family="system-ui" text-anchor="start"><text x="69" y="36" fill="#e9eaee" font-size="14">Archive job</text><text x="69" y="54" fill="#aab0bc" font-size="11.5">Reads WAL clock</text></g><g transform="translate(34 111)"><circle r="21" fill="#1c1e24" stroke="#555867"/><g fill="none" stroke="#e9eaee" stroke-width="1.5"><path d="M-11-9H11V10H-11Z M-5 0L-1 5L6-3"/></g></g><g font-family="system-ui" text-anchor="start"><text x="69" y="109" fill="#e9eaee" font-size="14">Pushgateway</text><text x="69" y="127" fill="#aab0bc" font-size="11.5">Holds timestamp</text></g><g transform="translate(34 184)"><circle r="21" fill="#1c1e24" stroke="#555867"/><g fill="none" stroke="#e9eaee" stroke-width="1.5"><circle r="9"/><path d="M-5 0H5M0-5V5"/></g></g><g font-family="system-ui" text-anchor="start"><text x="69" y="182" fill="#e9eaee" font-size="14">Prometheus rule</text><text x="69" y="200" fill="#aab0bc" font-size="11.5">Now minus archive</text></g><g transform="translate(34 257)"><circle r="21" fill="#1c1e24" stroke="#555867"/><g fill="none" stroke="#e9eaee" stroke-width="1.5"><path d="M-9-8H9V9H-9Z M-4 0L0 4L5-3"/></g></g><g font-family="system-ui" text-anchor="start"><text x="69" y="255" fill="#e9eaee" font-size="14">Dashboard</text><text x="69" y="273" fill="#aab0bc" font-size="11.5">Point age only</text></g></svg></div><div class="flow-tools"><button type="button" data-flow-motion aria-pressed="false">Pause flow</button><button type="button" data-flow-expand>Expand diagram</button></div><figcaption>The four stages show the archived WAL age signal. A different observation measures how long recovery takes.</figcaption></figure>
<dialog data-flow-dialog aria-label="Expanded diagram"><button type="button" data-flow-close>Close expanded diagram</button><div data-flow-expanded-content></div></dialog>

**Historical source excerpt · `prometheus-rules.yaml` at `60018ae1`, lines 2616–2620**

```yaml
          - record: rootweaver_recovery_rpo_seconds
            expr: time() - rootweaver_postgres_last_archived_wal_timestamp_seconds{postgres="vault-postgres"}
            labels:
              recovery_method: postgresql_wal
              workload: vault_postgres
```

<details class="walkthrough">
<summary>Explain this code line by line</summary>

1. Assign the recorded result its stable metric name.
2. Subtract the latest Vault PostgreSQL archived-WAL time from evaluation time.
3. Start the block of static category labels.
4. Identify the recovery method as PostgreSQL WAL.
5. Identify which workload this expression applies to.

</details>

**Illustrative calculation.** Suppose the current time is 12:10:00 and the latest archived WAL timestamp is 12:01:34. The difference is 506 seconds, or 8 minutes 26 seconds. If the latest archive-health check completed 91 seconds ago, the check is recent and the archived recovery point is older. The values can coexist. The check age measures when we looked. The WAL age measures how far the archive had advanced.

![Two analog timers beside a measured rope](/images/blog/s5e22/inline.png)

<p class="caption">Two clocks can both be accurate and still answer different questions. Conceptual illustration.</p>

## The retry that looked like a critical failure

The first post-rollout archive-health job briefly failed to reach Pushgateway. Its configured retry succeeded. The alert still fired because the Kubernetes Job’s failed-attempt count retained the earlier failure. The count answered whether an attempt had failed. I needed the alert to answer whether the job had reached a completed state despite that failure.

The correction ignored completed Jobs in the failure alert while retaining the signal for a final failure. That changed the decision the alert was making. It also preserved the diagnosis of a transient connection problem without leaving an operator with a critical alarm for a job that had recovered.

## Check the dashboard against the system beneath it

The 30 July report records Flux applying the recording rules. Prometheus restarted during the configuration rollout and replayed its own local time-series WAL. I kept that event distinct from the Vault PostgreSQL WAL we were measuring. Once Prometheus was ready, the recorded baseline included:

| Native backup workload | Latest job duration | Backup freshness |
| --- | ---: | ---: |
| Qdrant | 277 s | 70,319 s |
| FalkorDB | 161 s | 70,435 s |
| Langfuse ClickHouse | 6 s | 1,355 s |
| Langfuse Valkey | 11 s | 63,686 s |

The same report gives 91 seconds for PostgreSQL archive-health verification freshness. A later post-correction read gives 506 seconds for Vault PostgreSQL archived WAL age, backed by the direct gauge. These were observations, and the report provides no continuously measured end-to-end restore duration. To measure that duration I would start the clock at drill initiation and stop it only when a restored service meets its declared checks.

The practical lesson was to make each metric name traceable to its clock, source and decision. The finale applies that to a subtler signal: did the agent consult the right layer of memory first, and did we have enough eligible decisions to trust the percentage?

<details class="glossary" data-glossary><summary>Glossary and primary references</summary><div class="glossary-tools" hidden><label>Find a term <input type="search" aria-label="Search glossary"></label><button type="button">Clear</button><p role="status"></p></div><section id="gloss-wal" class="glossary-term"><h3>WAL</h3><p>Write-ahead log. PostgreSQL records changes so they can be recovered by replay.</p><a href="https://www.postgresql.org/docs/16/continuous-archiving.html">Primary reference</a></section><section id="gloss-cronjob" class="glossary-term"><h3>CronJob</h3><p>Kubernetes controller that creates Jobs on a repeating schedule.</p><a href="https://kubernetes.io/docs/concepts/workloads/controllers/cron-jobs/">Primary reference</a></section><section id="gloss-sli" class="glossary-term"><h3>SLI</h3><p>A measured indicator used to evaluate a service characteristic.</p><a href="#i-needed-to-know-which-clock-i-was-looking-at">Primary reference</a></section><section id="gloss-recovery-point-age" class="glossary-term"><h3>Recovery-point age</h3><p>Elapsed time since the latest recovery source point observed for this method.</p><a href="#one-dashboard-four-separate-readings">Primary reference</a></section><section id="gloss-prometheus-recording-rule" class="glossary-term"><h3>Prometheus recording rule</h3><p>A named, periodically evaluated expression whose result is stored as a time series.</p><a href="https://prometheus.io/docs/prometheus/latest/configuration/recording_rules/">Primary reference</a></section></details>


<style is:global>
main{min-width:0}main>p:not(:has(img)){max-width:74ch}main>ul,main>ol{max-width:74ch}.eyebrow{text-transform:none;letter-spacing:.025em}.reading-progress{position:fixed;left:0;top:0;height:3px;width:0;background:var(--accent);z-index:20;pointer-events:none}.reading-tools{max-width:1160px;margin:0 auto;padding:14px 28px 0;display:flex;justify-content:flex-end;gap:8px}.reader-button,.copy-code,.expand-diagram{border:1px solid var(--border);background:var(--card);color:var(--text);padding:7px 11px;border-radius:6px;font-size:11px}.copy-code{float:right;margin-left:10px}.code-source{display:flow-root}.contents a[aria-current="location"]{color:var(--accent);font-weight:600}.reading-focus .contents{display:none}.reading-focus .page-grid{display:block;max-width:800px}.reading-focus .nav-links>a{display:none}.reading-focus .article-header{max-width:none}.diagram{position:relative}.expand-diagram{display:block;margin:12px auto 0;background:#192d46;color:#eef6ff;border-color:#5c86a6}dialog{width:min(96vw,1300px);height:92vh;max-height:92vh;padding:18px;border:1px solid var(--border);border-radius:12px;background:var(--bg);color:var(--text)}dialog::backdrop{background:rgba(0,0,0,.8)}.dialog-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:14px}.diagram-scroll{overflow:auto;height:calc(100% - 54px);background:#101c2d;border-radius:8px}.diagram-scroll img{width:1200px;max-width:none;border-radius:0;margin:0 auto}.sr-only{position:absolute;width:1px;height:1px;padding:0;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
@media(max-width:600px){.reading-tools{padding:12px 18px 0}.copy-code{padding:4px 7px}.dialog-head{font-size:12px}dialog{padding:10px}.diagram-scroll img{width:1000px}}
.article-header{border-left:3px solid var(--accent);padding-left:22px}.eyebrow{margin-top:25px}.page-grid{grid-template-columns:minmax(0,740px) 210px;gap:64px}.code-box{box-shadow:0 8px 22px #00000012}h2{border-bottom:0;padding-bottom:0}.caption{border-left:0;padding-left:0}@media(max-width:600px){.article-header{padding-left:15px}}
details.walkthrough{padding:0}details.walkthrough summary{padding:13px 18px;cursor:pointer;color:var(--accent);font-size:12px;font-weight:550;list-style-position:inside}details.walkthrough summary:hover{background:var(--chip)}details.walkthrough[open] summary{border-bottom:1px solid var(--border)}details.walkthrough .explanation-body{padding:14px 18px}details.walkthrough summary:focus-visible{outline-offset:-4px}@media(max-width:600px){details.walkthrough summary{padding:12px 14px}details.walkthrough .explanation-body{padding:12px 14px}}

main{min-width:0}.notebook-article table{display:block;max-width:100%;min-width:0;overflow-x:auto}.table-wrap{overflow:auto;max-width:100%}table{min-width:580px}summary{cursor:pointer}details.glossary,details.source-note{border:1px solid var(--border);border-radius:8px;padding:16px;margin:25px 0}.glossary-term{border-top:1px solid var(--border)}.glossary-tools input{font:inherit;max-width:100%}.glossary-search-row{display:flex;gap:12px}.glossary-search-row input{min-width:0}.glossary-tools button,.flow-tools button{font:inherit;padding:7px 12px}.code-source{font-size:12px}.contents{margin-top:160px}pre{overflow:auto}h3{font-size:17px}figcaption,.caption{font-size:12px}code{overflow-wrap:anywhere;white-space:normal}pre code{white-space:pre}.flow-tools{display:flex;gap:12px;margin:10px 0}.publish-flow{margin:28px 0}.publish-flow h3{margin:0 0 14px}.publish-flow figcaption{line-height:1.6;color:var(--muted,#aab0bc)}.flow-tools button,dialog button{background:#1c1e24;color:#e9eaee;border:1px solid #75608f;border-radius:6px;padding:9px 12px;cursor:pointer}.flow-mobile{display:none}.flow-desktop svg,.flow-mobile svg{display:block;width:100%;height:auto}dialog{color:var(--text);background:var(--bg);border:1px solid var(--border);max-width:min(1150px,95vw);max-height:90vh;width:95vw}dialog::backdrop{background:#000b}.asset-option{margin:38px 0}.review-links{display:flex;gap:18px;flex-wrap:wrap}@media(max-width:600px){input{font-size:16px!important}.flow-desktop{display:none}.flow-mobile{display:block}code{font-size:.88em}}
main{min-width:0}main img{width:100%;height:auto;display:block}.story-flow{margin:28px 0}.story-flow h3{margin:0 0 14px}.story-flow figcaption{font-size:12px;line-height:1.6;color:var(--muted)}.flow-mobile{display:none}.flow-desktop svg,.flow-mobile svg{display:block;width:100%;height:auto}.table-wrap{overflow-x:auto;max-width:100%}.notebook-article table{display:block;min-width:0;max-width:100%;overflow-x:auto}main p{font-size:15px}pre{max-width:100%;overflow-x:auto}code{overflow-wrap:anywhere}pre code{white-space:pre}.asset-option{margin:35px 0}.review-links{display:flex;flex-wrap:wrap;gap:14px}summary{cursor:pointer}dialog{max-width:95vw;width:1000px;background:var(--bg);color:var(--text)}dialog::backdrop{background:#000b}@media(max-width:600px){main p,main li{font-size:14px}.flow-desktop{display:none}.flow-mobile{display:block}.glossary-search-row{display:flex;gap:8px}.glossary-search-row input{min-width:0;font-size:16px}}
.story-flow{background:#141414;border:1px solid #3b3f4a;border-radius:10px;padding:16px}.story-flow h3{color:#e9eaee}.story-flow figcaption{color:#aab0bc}.story-flow svg{border-radius:5px}.flow-tools{display:flex;gap:10px;margin-top:10px}.flow-tools button{background:#1c1e24;color:#e9eaee;border:1px solid #555867;border-radius:5px;padding:6px 10px}.flow-motion{animation:s5e03-dots 1.4s linear infinite;stroke-dasharray:3 7}.flow-paused .flow-motion{animation-play-state:paused}@keyframes s5e03-dots{to{stroke-dashoffset:-20}}@media(prefers-reduced-motion:reduce){.flow-motion{animation:none}}.article-meta{font-size:12px}.review-links{font-size:13px}.notebook-article li{font-size:15px}@media(max-width:600px){.notebook-article li{font-size:14px}}
img{max-width:100%;height:auto!important;object-fit:contain}.notebook-article p,.notebook-article li{font-size:15px;line-height:1.75}.story-flow text{font-family:system-ui,sans-serif}.story-flow{margin:26px 0}.source-label{font-size:12px;color:var(--muted,#888)}@media(max-width:600px){.notebook-article p,.notebook-article li{font-size:14px}}
.story-flow h3{color:#e9eaee!important}

.story-flow h3{color:#e9eaee!important}.notebook-article img{display:block;width:100%;height:auto}.review-links{display:flex;gap:.45rem 1rem;flex-wrap:wrap}
</style>
<script is:inline src="/images/blog/s5e22/reader.js"></script>
<script is:inline src="/images/blog/s5e22/flow-motion.js"></script>
<script is:inline src="/images/blog/s5e22/flow-ui.js"></script>
