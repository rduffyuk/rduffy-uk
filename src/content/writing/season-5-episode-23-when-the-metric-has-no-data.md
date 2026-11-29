---
title: "When the Metric Has No Data"
description: "Count the retrieval decision without keeping the prompt, and wait for enough decisions before changing the default."
pubDatetime: "2026-07-31"
author: Ryan Duffy
episode: 23
draft: false
image: /images/blog/s5e23/hero.png
series: "Season 5: Rootweaver"
shippingDatetime: 2026-12-02T08:00:00Z
---

## Could I measure the decision without keeping the prompt?

A harness can tell an agent to look in structured memory before searching older text. Once the rule is installed, I still need to know whether it guides real decisions. The obvious shortcut is to log enough of each request to reconstruct the choice afterwards. That creates a second store of sensitive material just to answer a much smaller question.

At the end of July I kept the question narrow. Did the Codex retrieval guard observe a memory-first decision or a blocked decision, and were there enough eligible cases over a week to evaluate the rule? I wanted a signal that could be checked without carrying the prompt text into the ledger.

The first look used an existing local report. It showed 18 memory-first turns and 27 blocked turns. That is 18 out of 45, or 40 percent. The historical report explicitly describes the ledger as a mixture of old and new records, so I kept that percentage as diagnostic context. It was a reason to collect better evidence, not a promotion decision.

![Engineer opens a drawer at an archive reading desk](/images/blog/s5e23/hero.png)

<p class="caption">Measure whether the archive was consulted without recording the private contents. Conceptual illustration.</p>

## Keep the event small and count only the right cases

Agent-assisted implementation added a bounded decision counter with four labels: provider, hook version, outcome and route class. A label is a short category attached to a metric so it can be grouped later. The ledger change removed persisted prompt text from this path. The scope of the claim is this decision ledger. I make no claim about what every other tool, model or log retained.

A seven-day comparison used memory-first as the numerator and memory-first plus blocked as eligible decisions in the denominator. That scope matters. If eight relevant decisions happened and two other events belonged to a route the gate does not evaluate, adding those two to the denominator would change the rate without any change in relevant behaviour. The recordings kept providers separate.

<figure class="story-flow" data-policy-flow><h3>Follow the decision</h3><div class="flow-desktop"><svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Guard outcome, Bounded labels, Weekly counts, Promotion review" viewBox="0 0 760 134"><defs><pattern id="grid-s5e23-wide" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1" fill="#3b3f4a"/></pattern><marker id="arrow-s5e23-wide" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10" fill="none" stroke="#a78bfa"/></marker></defs><rect width="100%" height="100%" fill="#141414"/><rect width="100%" height="100%" fill="url(#grid-s5e23-wide)"/><path class="flow-motion" data-flow-edge d="M118 47H260" stroke="#a78bfa" stroke-width="1.5" stroke-dasharray="3 7" marker-end="url(#arrow-s5e23-wide)" fill="none"/><path class="flow-motion" data-flow-edge d="M308 47H450" stroke="#a78bfa" stroke-width="1.5" stroke-dasharray="3 7" marker-end="url(#arrow-s5e23-wide)" fill="none"/><path class="flow-motion" data-flow-edge d="M498 47H640" stroke="#a78bfa" stroke-width="1.5" stroke-dasharray="3 7" marker-end="url(#arrow-s5e23-wide)" fill="none"/><g transform="translate(95 47)"><circle r="21" fill="#1c1e24" stroke="#555867"/><g fill="none" stroke="#e9eaee" stroke-width="1.5"><rect x="-10" y="-13" width="20" height="26" rx="2"/><path d="M-4-4H4M-4 2H4"/></g></g><g font-family="system-ui" text-anchor="middle"><text x="95" y="91" fill="#e9eaee" font-size="14">Guard outcome</text><text x="95" y="109" fill="#aab0bc" font-size="11.5">One decision</text></g><g transform="translate(285 47)"><circle r="21" fill="#1c1e24" stroke="#555867"/><g fill="none" stroke="#e9eaee" stroke-width="1.5"><path d="M-11-9H11V10H-11Z M-5 0L-1 5L6-3"/></g></g><g font-family="system-ui" text-anchor="middle"><text x="285" y="91" fill="#e9eaee" font-size="14">Bounded labels</text><text x="285" y="109" fill="#aab0bc" font-size="11.5">No prompt text</text></g><g transform="translate(475 47)"><circle r="21" fill="#1c1e24" stroke="#555867"/><g fill="none" stroke="#e9eaee" stroke-width="1.5"><circle r="9"/><path d="M-5 0H5M0-5V5"/></g></g><g font-family="system-ui" text-anchor="middle"><text x="475" y="91" fill="#e9eaee" font-size="14">Weekly counts</text><text x="475" y="109" fill="#aab0bc" font-size="11.5">Provider split</text></g><g transform="translate(665 47)"><circle r="21" fill="#1c1e24" stroke="#555867"/><g fill="none" stroke="#e9eaee" stroke-width="1.5"><path d="M-9-8H9V9H-9Z M-4 0L0 4L5-3"/></g></g><g font-family="system-ui" text-anchor="middle"><text x="665" y="91" fill="#e9eaee" font-size="14">Promotion review</text><text x="665" y="109" fill="#aab0bc" font-size="11.5">Wait for evidence</text></g></svg></div><div class="flow-mobile"><svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Guard outcome, Bounded labels, Weekly counts, Promotion review" viewBox="0 0 340 298"><defs><pattern id="grid-s5e23-narrow" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1" fill="#3b3f4a"/></pattern><marker id="arrow-s5e23-narrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10" fill="none" stroke="#a78bfa"/></marker></defs><rect width="100%" height="100%" fill="#141414"/><rect width="100%" height="100%" fill="url(#grid-s5e23-narrow)"/><path class="flow-motion" data-flow-edge d="M34 61V86" stroke="#a78bfa" stroke-width="1.5" stroke-dasharray="3 7" marker-end="url(#arrow-s5e23-narrow)" fill="none"/><path class="flow-motion" data-flow-edge d="M34 134V159" stroke="#a78bfa" stroke-width="1.5" stroke-dasharray="3 7" marker-end="url(#arrow-s5e23-narrow)" fill="none"/><path class="flow-motion" data-flow-edge d="M34 207V232" stroke="#a78bfa" stroke-width="1.5" stroke-dasharray="3 7" marker-end="url(#arrow-s5e23-narrow)" fill="none"/><g transform="translate(34 38)"><circle r="21" fill="#1c1e24" stroke="#555867"/><g fill="none" stroke="#e9eaee" stroke-width="1.5"><rect x="-10" y="-13" width="20" height="26" rx="2"/><path d="M-4-4H4M-4 2H4"/></g></g><g font-family="system-ui" text-anchor="start"><text x="69" y="36" fill="#e9eaee" font-size="14">Guard outcome</text><text x="69" y="54" fill="#aab0bc" font-size="11.5">One decision</text></g><g transform="translate(34 111)"><circle r="21" fill="#1c1e24" stroke="#555867"/><g fill="none" stroke="#e9eaee" stroke-width="1.5"><path d="M-11-9H11V10H-11Z M-5 0L-1 5L6-3"/></g></g><g font-family="system-ui" text-anchor="start"><text x="69" y="109" fill="#e9eaee" font-size="14">Bounded labels</text><text x="69" y="127" fill="#aab0bc" font-size="11.5">No prompt text</text></g><g transform="translate(34 184)"><circle r="21" fill="#1c1e24" stroke="#555867"/><g fill="none" stroke="#e9eaee" stroke-width="1.5"><circle r="9"/><path d="M-5 0H5M0-5V5"/></g></g><g font-family="system-ui" text-anchor="start"><text x="69" y="182" fill="#e9eaee" font-size="14">Weekly counts</text><text x="69" y="200" fill="#aab0bc" font-size="11.5">Provider split</text></g><g transform="translate(34 257)"><circle r="21" fill="#1c1e24" stroke="#555867"/><g fill="none" stroke="#e9eaee" stroke-width="1.5"><path d="M-9-8H9V9H-9Z M-4 0L0 4L5-3"/></g></g><g font-family="system-ui" text-anchor="start"><text x="69" y="255" fill="#e9eaee" font-size="14">Promotion review</text><text x="69" y="273" fill="#aab0bc" font-size="11.5">Wait for evidence</text></g></svg></div><div class="flow-tools"><button type="button" data-flow-motion aria-pressed="false">Pause flow</button><button type="button" data-flow-expand>Expand diagram</button></div><figcaption>The guard outcome becomes a weekly count. Insufficient volume or a missing series leaves the promotion decision open.</figcaption></figure>
<dialog data-flow-dialog aria-label="Expanded diagram"><button type="button" data-flow-close>Close expanded diagram</button><div data-flow-expanded-content></div></dialog>

**Historical source excerpt · `prometheus-rules.yaml` at `be8063c4`, lines 2002–2009**

```yaml
          - record: layered_retrieval:compliance_rate_7d
            expr: |
              sum by (provider) (increase(layered_retrieval_decisions_total{outcome="memory_first"}[7d]))
              /
              sum by (provider) (increase(layered_retrieval_decisions_total{outcome=~"memory_first|blocked"}[7d]))

          - record: layered_retrieval:eligible_decisions_7d
            expr: sum by (provider) (increase(layered_retrieval_decisions_total{outcome=~"memory_first|blocked"}[7d]))
```

<details class="walkthrough">
<summary>Explain this code line by line</summary>

1. Name the recording for the per-provider seven-day compliance rate.
2. Start the multiline PromQL expression in the YAML rule.
3. Measure memory-first counter growth over a week and sum it separately for each provider.
4. Divide by that provider’s eligible decisions.
5. Measure weekly growth for both eligible outcomes and aggregate per provider.
6. Separate the rate rule from the next recording.
7. Name the second rule for eligible seven-day decision volume.
8. Count the eligible outcomes per provider so a volume check can use the total.

</details>

**Illustrative examples.** On a future week with seven memory-first and three blocked decisions, the rate is 7/10 or 70 percent. That is below 75 percent and meets the ten-decision floor. A week with four memory-first and one blocked decision has a higher rate, 80 percent, but only five eligible decisions. It is below the minimum volume. With no scraped series at all, the July deployment correctly showed no data. There is no meaningful percentage to attach to an absent series.

![Three counting rails and blank dividers beside closed tied folios](/images/blog/s5e23/inline-v2.png)

<p class="caption">Decision categories supply counts without opening the underlying documents. Conceptual illustration.</p>

## A live rule can arrive before its evidence

The July 31 report records 20 local contract checks passing for prompt redaction, decision labels, metrics rendering and report turn identity. It records the GitOps change reaching the live ConfigMap and the alert expression being visible in [Prometheus](https://prometheus.io/docs/prometheus/latest/querying/functions/#increase). Prometheus could show that the rule was installed. The relevant decision series was empty at the reported observation. That was the correct state for a fresh rule whose inputs had yet to arrive.

The source also shows a one-hour hold on the low-compliance alert. That alert and the rollout decision had different jobs. The alert asked for attention when a sufficiently populated Codex series stayed low. Advancing beyond shadow mode required ten or more eligible weekly decisions and at least 75 percent compliance for two continuous weeks. Shadow mode here meant the graph-assisted path could be observed without making it the default. The July evidence did not satisfy that promotion gate.

| Evidence | Decision it supports |
| --- | --- |
| Mixed ledger history | A diagnostic view of what earlier local records contain. |
| Installed recording and alert rules | Monitoring code reached production and the configured formula is inspectable. |
| Fresh, provider-specific counts | The future basis for judging route compliance once volume and persistence qualify. |
| Retrieval quality or user outcome | A separate measurement beyond this routing compliance indicator. |

## The end of July

The month’s work kept bringing me back to the gap between a signal and the decision it can justify. A handoff receipt can explain where work stopped. A lease and permit decide whether a specific operation may go ahead. An archive timestamp describes a recovery point. A decision counter can show that a retrieval policy is being followed. Each becomes useful when its owner, scope and limits are visible.

That is where I would close Season 5. I had better questions and firmer ways to test them. Some paths were proven in source, some in production, and some were waiting for the first usable run. I would carry those distinctions into August. The next season can follow what happened as the isolated checks started meeting installed providers and real authority services.

<details class="glossary" data-glossary><summary>Glossary and primary references</summary><div class="glossary-tools" hidden><label>Find a term <input type="search" aria-label="Search glossary"></label><button type="button">Clear</button><p role="status"></p></div><section id="gloss-counter" class="glossary-term"><h3>Counter</h3><p>A cumulative Prometheus metric intended to increase except on reset.</p><a href="https://prometheus.io/docs/concepts/metric_types/#counter">Primary reference</a></section><section id="gloss-promql-increase" class="glossary-term"><h3>PromQL increase</h3><p>Estimate how much a counter increased during a selected window, accounting for resets.</p><a href="https://prometheus.io/docs/prometheus/latest/querying/functions/#increase">Primary reference</a></section><section id="gloss-denominator" class="glossary-term"><h3>Denominator</h3><p>Eligible cases counted as the total against which a rate is computed.</p><a href="#keep-the-event-small-and-count-only-the-right-cases">Primary reference</a></section><section id="gloss-shadow-mode" class="glossary-term"><h3>Shadow mode</h3><p>Observe a proposed route without making it the default.</p><a href="#a-live-rule-can-arrive-before-its-evidence">Primary reference</a></section><section id="gloss-no-data" class="glossary-term"><h3>No data</h3><p>No applicable time series was returned at the reported observation.</p><a href="#a-live-rule-can-arrive-before-its-evidence">Primary reference</a></section></details>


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
<script is:inline src="/images/blog/s5e23/reader.js"></script>
<script is:inline src="/images/blog/s5e23/flow-motion.js"></script>
<script is:inline src="/images/blog/s5e23/flow-ui.js"></script>
