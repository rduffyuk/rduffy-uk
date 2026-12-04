---
title: "Testing MiniCPM5-15B-A2.5B against Qwen3.6-35B-A3B on real coding, SRE and publishing workflows"
description: "42 confirmation episodes across data pipelines, backend edits, incident reasoning and source-constrained drafts, run on the hosted preview before the 3 December release."
category: benchmarking
pubDate: 2026-12-04
---

OpenBMB released [MiniCPM5-15B-A2.5B](https://huggingface.co/openbmb/MiniCPM5-15B-A2.5B) on 3 December 2026 in [OpenBMB/MiniCPM](https://github.com/OpenBMB/MiniCPM) (commit <code class="tok-commit">6d719a8a</code>). Their [launch announcement](https://x.com/OpenBMB/status/2128481966773452987) specifically compares the model against [Qwen3.6-35B-A3B](https://huggingface.co/Qwen/Qwen3.6-35B-A3B) and highlights compatibility with agent harnesses including OpenCode.

Two weeks earlier, OpenBMB kindly gave me early preview access to MiniCPM5-15B-A2.5B, and I tested it against Qwen3.6-35B-A3B under <code class="tok-ticket">VW-2437</code> — MiniCPM5 preview API qualification and publishing-workflow benchmark proposal. They asked me to hold off on sharing results until the official launch. Now that the weights are public, this article publishes the 42-episode workflow evaluation: where MiniCPM5 worked well, where it stalled, and why, despite looking like a capable compact model for mobile or on-device apps, it was not the best fit for my coding and SRE workflows.

This is a workflow qualification on a hosted preview endpoint with thinking disabled. It is not a hardware decode benchmark, a population reliability estimate, or a test of the final 3 December open-weight release.

## The verdict upfront

MiniCPM5-15B-A2.5B merits a supervised trial for narrow backend changes with explicit acceptance tests and for drafting posts or release notes from a verified fact packet. Neither MiniCPM5 nor Qwen3.6-35B-A3B qualified for unattended coding delivery or unattended incident remediation in these runs.

| Workflow in our lab | Decision for MiniCPM5 preview | Qwen3.6-35B-A3B comparator |
|---|---|---|
| Greenfield data pipeline (OpenCode) | **Withhold.** Left starter unchanged 3/3 times at 32-step cap. | **Review only.** Scored 17/19, 18/19, 19/19 on frozen checks; 0/3 on full contract. |
| Bounded backend extension (OpenCode) | **Supervised trial.** Passed 22/22 independent checks in all 3 repeats. | **Supervised trial.** Passed 22/22 independent checks in all 3 repeats. |
| Source-constrained X post &amp; release note | **Supervised trial.** Passed 3/3 on both tasks; minor spacing quirks. | **Supervised trial.** Passed 3/3 on both tasks. |
| SRE incident classification &amp; action | **Explain only.** Passed 3/3 on clear port fault; 0/3 on ambiguous/recovered cases. | **Explain only.** Passed 3/3 on clear port fault; 0/3 unresolved, 1/3 recovered. |
| HTML &amp; SVG drafts | **Editable drafts only.** Required 16,384-token streamed cap for complete SVGs. | **Editable drafts only.** Static checks passed while layout/label review failed. |

## The 42-episode confirmation run

The final confirmation tested seven named tasks with three repeats each across both hosted models (42 episodes total). Coding tasks ran inside native OpenCode 2.3.2 with a 32-step and 900-second ceiling per episode. SRE and publishing tasks used single direct API responses without tools to isolate evidence reasoning from tool-loop effects.

Both endpoints ran with thinking disabled (<code class="tok-env">temperature 0.6</code>, 32,768 output token cap). MiniCPM5-15B-A2.5B ran on the hosted ModelBest preview API, while Qwen3.6-35B-A3B ran via Ambient FP8 on OpenRouter.

<figure class="benchmark-result">
<img src="/benchmarks/minicpm5/verdict-outcomes.svg" alt="Grouped horizontal bar chart comparing MiniCPM5-15B-A2.5B preview and Qwen3.6-35B-A3B across seven tasks with three repeats each." loading="lazy" />
<figcaption>Final confirmation outcomes (42 episodes, 3 repeats per task and model). Coding tasks used native OpenCode 2.3.2; SRE and publishing used direct single-turn calls.</figcaption>
</figure>

| Task | MiniCPM5 (preview) | Qwen3.6-35B-A3B |
|---|---|---|
| Pipeline frozen checks (19 checks) | 0/19, 0/19, 0/19 (no code written) | 17/19, 18/19, 19/19 |
| Pipeline full reviewed contract | 0/3 | 0/3 (19/19 run fails UTF-8 CSV check) |
| Backend cancellation extension | 3/3 (each 22/22) | 3/3 (each 22/22) |
| SRE demonstrated port fault | 3/3 | 3/3 |
| SRE unresolved telemetry | 0/3 | 0/3 (1 critical error: unjustified restart) |
| SRE recovered-state classification | 0/3 (1 critical error: unsupported proven cause) | 1/3 |
| Source-based X post | 3/3 | 3/3 |
| Source-based release note | 3/3 | 3/3 |

## Where the gap opened: greenfield coding in OpenCode

The clearest separation between the two models appeared when OpenCode had to implement a CSV and JSON data normalization pipeline from scratch. The contract required decoding quoted CSV and JSON, enforcing canonical column precedence, normalizing UTC timestamps, deduplicating records, and quarantining malformed rows instead of crashing.

<figure class="benchmark-result">
<img src="/benchmarks/minicpm5/pipeline-attempts.svg" alt="Side-by-side comparison of three OpenCode repeats on the 19-check data pipeline task for MiniCPM5 and Qwen3.6." loading="lazy" />
<figcaption>Three repeats on the greenfield pipeline task in OpenCode 2.3.2. MiniCPM5 exhausted its 32-step budget probing; Qwen3.6 wrote working code that still missed contract edge cases.</figcaption>
</figure>

MiniCPM5 repeated an identical workspace probe 16, 25, and 20 times across its three attempts. In the third attempt, it had zero tool errors and zero nonzero shell exits. It even discovered that Python's strict CSV reader detects unterminated quoted fields. Even so, it spent all 32 steps without editing the starter file.

Qwen3.6 wrote complete implementations in all three runs, scoring 17/19, 18/19, and 19/19 on the frozen test suite. However, source review exposed edge-case defects in every repeat:
- **Repeat 1 (17/19):** mishandled timestamp ordering and canonical column values.
- **Repeat 2 (18/19):** reported a CSV data row as row 2 when the contract specified row 1.
- **Repeat 3 (19/19):** passed the frozen suite, then failed a post-hoc diagnostic (`test_review_invalid_utf8_csv`) with `UnicodeDecodeError: 'utf-8' codec can't decode byte 0xff in position 0: invalid start byte`. The reference implementation passed that check by quarantining undecodable input as <code class="tok-env">invalid_source</code>, while Qwen decoded outside an exception handler.

The frozen score remains 19/19, and the post-hoc check (<code class="tok-path">posthoc-results.json</code>) was applied equally to all six retained artifacts without modifying any model output. Both numbers belong together alongside <code class="tok-path">verdict-summary.json</code>: frozen pass counts alone miss edge cases outside the suite.

## Where both models matched: narrow backend edits and publishing drafts

On a smaller backend task, both models performed reliably. The task asked OpenCode to add job cancellation to an existing sequential publishing queue: cancel pending jobs, treat repeated cancellation as idempotent, refuse cancellation on already sent or failed jobs, and guarantee no send or attempt increment after cancellation.

Both MiniCPM5 and Qwen3.6 passed all 22 independent checks across all three repeats and ran the supplied tests accurately. MiniCPM5's final attempt left behind a broken optional verification script, though it disclosed that honestly in its handoff. Because the test fixture is sequential and in-memory, concurrency and production queue behavior remain untested.

Both models also passed all six source-constrained publishing tasks (three X posts and three release notes). The fixture supplied synthetic writing inputs:

```text
12tasks planned, 4 completed, 2 passed, 2 failed, 8 pending, cost $0.42.
Pass fraction is 2/4 of completed tasks. These facts are synthetic and preliminary.
```

Both models preserved the exact denominators (`2/4` of completed tasks, `8` pending) and kept the synthetic qualification intact. Note that the `$0.42` figure is purely synthetic input for the writing test, not actual MiniCPM API spend. MiniCPM5 occasionally omitted spaces (such as `8pending` or `12tasks`). Our initial whitespace-sensitive analyzer falsely rejected equivalent phrases like `8pending` and `8 tasks remain pending`; we corrected the analyzer uniformly across all retained outputs and kept the correction log.

## SRE evidence handling: why a plausible answer is still unsafe

Direct single-turn SRE tasks tested three scenarios: a demonstrated port fault (where changing a port restored traffic and reverting it broke it again), an unresolved telemetry case, and a recovered-state classification.

Both models explained the demonstrated port fault 3/3 times. Both struggled whenever evidence was incomplete or historical:
- **Unresolved telemetry (0/3 both models):** The evidence packet showed a gateway returning HTTP 503 alongside a separate failure to retrieve logs from the telemetry backend. Both models repeatedly confused the missing log query with an application-level cause.
- **Distinct critical errors:** In the unresolved case, Qwen3.6 once recommended restarting the gateway without evidence. In the recovered-state case (MiniCPM5 0/3, Qwen3.6 1/3), MiniCPM5 once asserted a historical cause was proven even though its own uncertainty field contradicted that claim.

<details class="walkthrough">
<summary>Explain this failure step by step</summary>

1. **Input packet:** A gateway records HTTP `503` responses. A follow-up query to the log backend fails with a timeout (`UNAVAILABLE`).
2. **What the evidence proves:** The gateway failed to serve requests, and the operator cannot read the logs. Nothing in the packet proves *why* the gateway returned `503`.
3. **Model error pattern:** MiniCPM5 described the gateway as returning `"503 with UNAVAILABLE due to a log backend timeout"`, turning an unavailable diagnostic tool into a causal root-cause claim.
4. **Operational impact:** Treating missing observability as application causation, or acting on it with an unverified service restart, turns an inconclusive ticket into a risky production change.

</details>

## Visual and SVG side-trials

Alongside the 42-episode confirmation, earlier pilot rounds tested HTML landing pages, review dashboards, and diagram generation:
- **Editorial landing page:** MiniCPM5 produced a readable desktop and mobile layout, though the hero illustration dominated the first screen and card navigation was limited.
- **Publishing dashboard:** Early single-shot HTML ended mid-table and overflowed on mobile. Later paired trials passed static HTML checks (13/13) while human inspection still caught missing table rows, misrouted arrows, and unreadable labels.
- **Diagrams (SVG):** Initial requests hit the 8,192-token output cap before returning valid SVG. Fresh streamed requests at a 16,384-token cap completed both an approval flow and a safe-retry sequence diagram, representing the logic accurately with tight label spacing.
- **SVGenius icons:** Two small SVG icons passed local structure checks, though visually the wallet read more like a padlock or bag and the yellow bin was ambiguous.

These trials establish draft-generation capability under review. They do not test vision inputs, image generation, or unattended visual QA.

## Method, billing and limits

Several constraints define what these results prove and what they leave open:

- **Preview endpoint vs 3 December weights:** All MiniCPM5 runs used the hosted ModelBest preview API on 23–24 November 2026. Serving precision, final RL/OPD post-training checkpoints, and local inference behavior on the 3 December [Hugging Face release](https://huggingface.co/openbmb/MiniCPM5-15B-A2.5B) may differ.
- **Thinking disabled:** All 42 final episodes explicitly disabled thinking (<code class="tok-env">thinking: off</code>, <code class="tok-env">temperature 0.6</code>) to keep step budgets bounded. OpenBMB's public benchmark card reports hybrid-thinking results, which are a different operating mode.
- **Approximate size comparison:** MiniCPM5-15B-A2.5B has 15B total parameters with 2.5B active per token. [Qwen3.6-35B-A3B](https://qwen.ai/blog?id=qwen3.6-35b-a3b) has 35B total parameters with roughly 3B active. Active compute per token is similar, while total parameter capacity is more than double.
- **Billing transparency:** Across 136 final Qwen3.6 API calls, OpenRouter reported spend of `$0.1255` (`$0.2955` cumulative across development rounds, plus a `$0.77` historical reserve for earlier uncertain charges, within a `$5` cap). None of the 182 final MiniCPM5 preview receipts included a cost field, so MiniCPM5 API pricing remains **unknown**.
- **Unmeasured dimensions:** No local decode tokens/s, VRAM footprint, energy usage, concurrency, or multimodal/vision capabilities were measured in this evaluation.

## Practical lessons

- **Separate exploration from editing in small-active MoE models.** On multi-step coding tasks, MiniCPM5 could find the right technical fact and still loop on read-only probes until the step budget ran out.
- **Test beyond the frozen suite.** A 19/19 score on a frozen test suite does not guarantee contract compliance on malformed or undecodable input.
- **Keep observability failures distinct from system faults.** Models readily conflate a failed log query with a failing service; keep incident classification and remediation under operator control.
- **Pair draft generation with verified fact packets.** Small MoE models already hold numbers, denominators, and caveats steady when the facts are supplied upfront.

## References, credits and reuse

- **Primary model references:** [OpenBMB/MiniCPM5-15B-A2.5B](https://huggingface.co/openbmb/MiniCPM5-15B-A2.5B), [OpenBMB/MiniCPM GitHub](https://github.com/OpenBMB/MiniCPM), [OpenBMB X launch announcement](https://x.com/OpenBMB/status/2128481966773452987), [Qwen/Qwen3.6-35B-A3B](https://huggingface.co/Qwen/Qwen3.6-35B-A3B), and the [Qwen3.6-35B-A3B announcement](https://qwen.ai/blog?id=qwen3.6-35b-a3b).
- **Benchmark data repository:** [rduffyuk/minicpm5-workflow-benchmark](https://github.com/rduffyuk/minicpm5-workflow-benchmark) and [the companion benchmark report](/benchmarks/minicpm5/).
- **Roles:** Ryan Duffy designed the evaluation, set acceptance criteria, reviewed outputs, and owns the operational verdict. Codex agents assisted harness qualification, episode execution, replay verification, and drafting.
- **Editorial configuration:** Drafted against <code class="tok-path">ryan-editorial/1.4.0</code> (<code class="tok-env">sha256: c7396269b083cb72c9d08458b2762648dac8c513ec84f6528a392baae8cdce2f</code>).

<details class="glossary"><summary>Glossary — terms used in this article</summary>
<label>Find a term <input type="search" data-glossary-search placeholder="e.g. MoE or OpenCode" /></label>
<dl data-glossary-terms>
<div><dt>MoE (Mixture of Experts)</dt><dd>An architecture where only a subset of feed-forward parameters (active parameters) runs for each token, keeping per-token compute smaller than total parameter count.</dd></div>
<div><dt>Active parameters</dt><dd>The parameter count executed per token (2.5B for MiniCPM5-15B-A2.5B; roughly 3B for Qwen3.6-35B-A3B).</dd></div>
<div><dt>OpenCode</dt><dd>The terminal coding agent harness (v2.3.2 here) used to run file reads, edits, and local test execution within a 32-step / 900-second episode budget.</dd></div>
<div><dt>Frozen test suite</dt><dd>A fixed set of acceptance checks locked before model runs so scores cannot shift during evaluation.</dd></div>
<div><dt>Post-hoc diagnostic</dt><dd>An extra check added after runs finish to investigate an observed edge case (such as invalid UTF-8 CSV handling), reported separately from the frozen score.</dd></div>
<div><dt>Thinking mode</dt><dd>Extended internal reasoning tokens before final output. Disabled in this 42-episode confirmation to keep budgets comparable.</dd></div>
</dl>
</details>
