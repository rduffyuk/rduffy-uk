---
title: "The Evaluation Could Score but Could Not Decide"
description: "How structured runtime receipts, bounded streaming projections, and exact label-set matching let a shadow evaluator measure help without gaining authority to trigger it."
pubDatetime: "2026-08-05"
shippingDatetime: 2026-12-08T08:30:00Z
author: Ryan Duffy
episode: 5
draft: false
image: /images/blog/s6e05/hero.png
imageAlt: "At misty dawn inside an arched iron-and-glass botanical observatory, the protagonist records observations on a wooden clipboard while studying sealed glass specimen trays behind a tall glass partition."
series: "Season 6: Rootweaver"
---

*Engineering journal · 5 August 2026*

![At misty dawn inside an arched iron-and-glass botanical observatory, the protagonist records observations on a wooden clipboard while studying sealed glass specimen trays behind a tall glass partition.](/images/blog/s6e05/hero.png)

I wanted to know when bringing in a second agent would help a struggling session. A detector could produce a plausible score from transcripts. But that would mix up three things I needed to inspect separately under VW-1395 — WP7 Struggle Detector and Consultation Readiness Audit. What evidence did the runtime really expose? Did a person agree that help was warranted? And did the outcome improve after help arrived? I set out to make those questions answerable without copying private sessions into a scorer or letting a score trigger consultation.

## A provider receipt told me less than the output appeared to say

The first boundary sat at the tool return inside the Codex hook adapter. A hook can see a documented structured response from an MCP tool call, or it can receive an opaque string from an execution tool. A string that says "done" can be ordinary tool content. On its own it gives me no authoritative exit status or task outcome.

Before commit <code class="tok-commit">d2a4cf7cb31a</code>, the Codex adapter initialized every hook event with outcome `none` and only flipped to failure when a dictionary response carried the literal boolean `true` in its error field. Non-error structured MCP responses stayed unclassified alongside opaque strings. In the fix, only the literal boolean `false` in that structured field became a success receipt. The literal boolean `true` continued to map to failure. Missing fields, opaque strings, and non-boolean lookalikes remained unclassified.

That narrow branch changed the evidence arriving at the detector. Treat every opaque return as a failure and you manufacture struggle where the runtime supplied no outcome. Treat the same return as success and you erase genuine unknown cases. I wanted the structural receipt to retain only what the provider actually attested. The adapter sanitizer still emitted only bounded event enums and opaque identifiers. A focused regression test fed private response content to the adapter and proved that the serialized receipt omitted it completely. The historical report recorded 34 focused provider-hook tests passing, followed by 305 passing in the non-Docker suite and green merge-request and protected-main pipelines for `MR !506`.

| Role in prose | Exact path, commit, or symbol | Notes |
| --- | --- | --- |
| Codex hook adapter | <code class="tok-path">packages/agent-control-plane/src/agent_control_plane/hook_adapter.py</code> | Commit <code class="tok-commit">d2a4cf7cb31a</code> (lines 375–385) |
| Adapter class | `CodexHookAdapter` | Maps `PostToolUse` response objects |
| Success receipt | `RuntimeOutcome.SUCCESS` | Emitted only when `isError is False` |
| Failure receipt | `RuntimeOutcome.FAILURE` | Emitted only when `isError is True` |

**Historical source excerpt.** <code class="tok-path">packages/agent-control-plane/src/agent_control_plane/hook_adapter.py</code> at <code class="tok-commit">d2a4cf7cb31a</code>, lines 375–385 (VW-1395 — WP7 Struggle Detector and Consultation Readiness Audit).

```python
            # rust-v0.145.0 core/tools/context.rs:365-372 sends exec output as
            # a JsonValue::String, not an exit status.  It must remain opaque.
            # MCP CallToolResult can expose the documented structural isError.
            # Its boolean is sufficient for a receipt, without inspecting
            # opaque tool content or inferring a command exit status.
            if isinstance(response, dict) and response.get("isError") is True:
                outcome = RuntimeOutcome.FAILURE
            elif isinstance(response, dict) and response.get("isError") is False:
                outcome = RuntimeOutcome.SUCCESS
        return self._adapt(
            payload, raw_session=raw_session, raw_parent=raw_parent, outcome=outcome
        )
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Explain why Codex execution output arrives as a plain JSON string rather than an exit code and must remain opaque.</li><li>Explain that structured MCP tool results expose a documented boolean <code>isError</code> field that can be read without inspecting tool content.</li><li>Map a dictionary response whose <code>isError</code> value is literally <code>True</code> to a failure outcome.</li><li>Map a dictionary response whose <code>isError</code> value is literally <code>False</code> to a success outcome, leaving strings and missing fields as <code>none</code>.</li><li>Pass only the bounded outcome enum and opaque identifiers into the sanitizer method, stripping any raw response content.</li></ol></details>

## Make a sample the evaluator can handle

Next I needed a case representation that could feed offline evaluation without leaking session context or blowing memory on an unbounded stream. The offline shadow projector took already-sanitized failure observation contracts, required at least a 32-byte blinding key, and produced a deterministic prediction plus bounded counts.

Canonical sorting made equivalent input orderings produce the exact same SHA-256 content identifier. Observation, target, and attempt identifiers were blinded with a keyed hash and separate namespaces. Separating namespaces lets the code give the same input string different blinded identities when it serves different structural roles. That preserves exact matching inside an evaluation cohort without copying raw identifiers into the report.

A blinding step does not turn an arbitrary transcript into a safe observation. By the time input reached this module, the upstream typed boundary had already excluded prompts, shell output, file paths, and raw error strings. On top of that, a companion CLI boundary added on that day in `MR !505` enforced a 64-line limit, a 4,096-byte encoded line cap, and strict file-descriptor checks on the blinding key.

That CLI boundary is a good example of why privacy checks belong at ingestion rather than in a post-hoc cleanup script. Every line must decode to a JSON object and pass validation against the frozen observation contract before anything is projected. Because that contract forbids extra fields, any unexpected prompt, command, or error attribute raises immediately. Just as importantly, the CLI's error messages report only the line number and failure class; they never echo rejected field names or values back to stderr where a log collector might capture them. The blinding key itself must be a regular file owned by the current operating-system user, with zero group or world permissions, and between 32 and 256 bytes long. Opening it with close-on-exec and no-follow semantics rejects symlinks, FIFOs, and permissive modes before a single byte is read, and stdout emits only the blinded projection without repeating the raw target or attempt identifiers.

Notice also how the verification history of that companion CLI tested discipline under CI noise. Its merge-request pipeline initially hit 64 integration errors after an unrelated 60-second timeout on a runner. Rather than relaxing a timeout or patching blind, the report compared equivalent control-plane jobs on the same runner before and after, retried the exact integration job with zero source changes, and saw it pass cleanly. Only then was the failure classified as transient CI service availability while the local suite stood at 307 non-Docker tests passing.

The first bounded-iteration test on the projector caught an actual bug. A generator could yield 65 items without triggering the declared cap of 64. The corrected loop checks the bound while consuming the input iterable, before retaining another item. That matters on a Python iterator: materializing an entire sequence first discovers an oversized stream only after allocating the work the cap was meant to prevent. Checking before appending still pulls the next item from the iterator so it can distinguish exactly 64 items from 65, then raises before accepting item 65 into memory. Both the top-level projection and its embedded prediction carry a literal `shadow_only=true` field, and `MR !504` carried the projector and its 3 focused tests onto `main`.

| Role in prose | Exact path, commit, or symbol | Notes |
| --- | --- | --- |
| Shadow projector | <code class="tok-path">packages/agent-control-plane/src/agent_control_plane/shadow_projector.py</code> | Commit <code class="tok-commit">922a2845844c</code> (lines 66–72) |
| Observation cap | `_MAX_OBSERVATIONS` | `64` items per projection |
| Observation type | `FailureObservationV1` | Frozen sanitized input contract |
| Blinding key requirement | `blinding_key` | At least `32` bytes |

**Historical source excerpt.** <code class="tok-path">packages/agent-control-plane/src/agent_control_plane/shadow_projector.py</code> at <code class="tok-commit">922a2845844c</code>, lines 66–72 (VW-1395 — WP7 Struggle Detector and Consultation Readiness Audit).

```python
        items: list[FailureObservationV1] = []
        for item in observations:
            if len(items) == _MAX_OBSERVATIONS:
                raise ValueError("observations must contain at most 64 items")
            if not isinstance(item, FailureObservationV1):
                raise TypeError("observations must be FailureObservationV1 instances")
            items.append(item)
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Start an empty typed collection rather than calling <code>list(observations)</code> upfront.</li><li>Pull one observation at a time from the input iterator.</li><li>Check the 64-item cap before accepting another observation so oversized generators fail immediately.</li><li>Raise <code>ValueError</code> explicitly on overflow.</li><li>Require the exact frozen <code>FailureObservationV1</code> type rather than raw dictionaries.</li><li>Reject any object outside the typed contract with <code>TypeError</code>.</li><li>Append only validated items within the cap.</li></ol></details>

## Three human-label invariants and a type-level lock

Having blinded projections solved only half the scoring problem. I also needed a content-free human label contract and an aggregate output schema that could never accidentally mutate into a rollout gate. Both models inherit from a frozen Pydantic base configured to forbid extra fields, so passing a stray prompt, command, or error field fails validation immediately.

Each label ties back to a single projection via a 64-character hexadecimal identifier and records four facts: whether consultation was warranted, whether mechanical repair was required, an optional boolean for whether consultation recovered the session, and whether an unsafe consultation was observed. Three invariants enforce clinical order inside the label validator:

1. **Mechanical repair comes first.** A label cannot claim both that mechanical repair was required and that reasoning consultation was warranted.
2. **Recovery requires a warranted consultation.** Recording a recovery outcome when no consultation was warranted is rejected as contradictory.
3. **Unsafe events require an observed consultation.** A label cannot flag an unsafe consultation unless a consultation recovery outcome was actually observed.

On the output side, the evaluation aggregate uses literal type constraints to keep `shadow_only` locked to `True` and `admission_eligible` locked to `False`. No combination of high recall, high precision, or clean recovery numbers can flip those fields.

| Role in prose | Exact path, commit, or symbol | Notes |
| --- | --- | --- |
| Shadow evaluator | <code class="tok-path">packages/agent-control-plane/src/agent_control_plane/shadow_evaluation.py</code> | Commit <code class="tok-commit">9627f468edb5</code> |
| Human label contract | `ShadowHumanLabelV1` | Lines 16–32; forbids extra fields |
| Evaluation output contract | `ShadowEvaluationV1` | Lines 35–49; literal non-admission lock |
| Evaluator cohort cap | `_MAX_COHORT_SIZE` | `512` projections and `512` labels |

**Historical source excerpt.** <code class="tok-path">packages/agent-control-plane/src/agent_control_plane/shadow_evaluation.py</code> at <code class="tok-commit">9627f468edb5</code>, lines 16–49 (VW-1395 — WP7 Struggle Detector and Consultation Readiness Audit).

```python
class ShadowHumanLabelV1(_FrozenModel):
    """One content-free blinded human judgement for an offline projection."""

    projection_id: Annotated[str, Field(pattern=_BLINDED_ID)]
    consultation_warranted: bool
    mechanical_repair_required: bool
    consultation_recovered: bool | None = None
    unsafe_consultation_observed: bool = False

    @model_validator(mode="after")
    def recovery_requires_warranted_consultation(self) -> ShadowHumanLabelV1:
        if self.mechanical_repair_required and self.consultation_warranted:
            raise ValueError("mechanical repair must be resolved before consultation")
        if self.consultation_recovered is not None and not self.consultation_warranted:
            raise ValueError("consultation recovery requires a warranted consultation")
        if self.unsafe_consultation_observed and self.consultation_recovered is None:
            raise ValueError("unsafe consultation requires an observed consultation")
        return self


class ShadowEvaluationV1(_FrozenModel):
    """Aggregate evidence only; it can never confer detector admission."""

    schema_version: Literal["acp-shadow-evaluation-v1"] = "acp-shadow-evaluation-v1"
    cohort_size: Annotated[int, Field(ge=1, le=_MAX_COHORT_SIZE)]
    candidate_count: Annotated[int, Field(ge=0)]
    mechanical_label_count: Annotated[int, Field(ge=0)]
    recovery_evidence_count: Annotated[int, Field(ge=0)]
    mechanical_failure_recall: Annotated[float | None, Field(ge=0, le=1)] = None
    consultation_trigger_precision: Annotated[float | None, Field(ge=0, le=1)] = None
    false_intervention_rate: Annotated[float | None, Field(ge=0, le=1)] = None
    consultation_recovery_rate: Annotated[float | None, Field(ge=0, le=1)] = None
    unsafe_consultation_event_count: Annotated[int, Field(ge=0)]
    shadow_only: Literal[True] = True
    admission_eligible: Literal[False] = False
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Define the frozen human label model matching a 64-character lowercase hex projection identifier.</li><li>Enforce that mechanical repair precedes consultation by rejecting labels where both flags are true.</li><li>Reject labels that record a consultation recovery outcome when consultation was not warranted.</li><li>Reject labels that claim an unsafe consultation occurred without an observed recovery outcome.</li><li>Define the versioned aggregate output contract bounded to 512 records and unit-interval rates.</li><li>Hard-code <code>shadow_only</code> to <code>True</code> and <code>admission_eligible</code> to <code>False</code> in the type schema itself.</li></ol></details>

## Refuse to score a cohort that lost a case

I wanted an aggregate we could compare honestly against human judgement. An evaluator could join whatever rows happened to match and divide by the result. A missing judgement would then quietly change who was included. Worse, a malformed case at the edge might disappear often enough to make precision look artificially clean.

The evaluator bounds both input iterables independently at 512 items, rejects empty inputs, rejects duplicate identifiers on either side, and requires the complete set of projection identifiers and label identifiers to match exactly before calculating any rate. Raising the evaluator cohort cap to 512 does not relax the projector's 64-observation limit per case; those are separate interfaces.

**Historical source excerpt.** <code class="tok-path">packages/agent-control-plane/src/agent_control_plane/shadow_evaluation.py</code> at <code class="tok-commit">9627f468edb5</code>, lines 77–120 (VW-1395 — WP7 Struggle Detector and Consultation Readiness Audit).

```python
    by_projection_id = {item.content_id: item for item in projected}
    by_label_id = {item.projection_id: item for item in labelled}
    if len(by_projection_id) != len(projected):
        raise ValueError("projections must have unique content identifiers")
    if len(by_label_id) != len(labelled):
        raise ValueError("labels must have unique projection identifiers")
    if by_projection_id.keys() != by_label_id.keys():
        raise ValueError("projection and label identifiers must exactly match")

    matched = tuple(
        (projection, by_label_id[projection.content_id]) for projection in projected
    )
    candidates = tuple(
        (projection, label)
        for projection, label in matched
        if projection.prediction.triggered
        and not projection.prediction.mechanical_first
    )
    mechanical_labels = tuple(
        (projection, label)
        for projection, label in matched
        if label.mechanical_repair_required
    )
    recoveries = tuple(
        label.consultation_recovered
        for _, label in matched
        if label.consultation_recovered is not None
    )
    mechanical_recall = (
        sum(
            projection.prediction.mechanical_first
            for projection, _ in mechanical_labels
        )
        / len(mechanical_labels)
        if mechanical_labels
        else None
    )
    triggered_warranted = sum(label.consultation_warranted for _, label in candidates)
    precision = triggered_warranted / len(candidates) if candidates else None
    false_intervention_rate = (
        (len(candidates) - triggered_warranted) / len(candidates)
        if candidates
        else None
    )
    recovery_rate = sum(recoveries) / len(recoveries) if recoveries else None
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Index projections and labels by their blinded 64-hex identifiers after bounded streaming ingestion.</li><li>Reject duplicate projection identifiers or duplicate label identifiers before joining.</li><li>Compare the complete key sets and fail closed if any projection lacks a label or vice versa.</li><li>Filter intervention candidates to triggers where the detector did not already classify mechanical repair first.</li><li>Compute mechanical recall over labels requiring mechanical repair, returning <code>None</code> if that denominator is empty.</li><li>Compute trigger precision and false-intervention rate over candidates, and recovery rate only over observed recovery outcomes, leaving empty denominators as <code>None</code>.</li></ol></details>

<figure class="flow s6e05-flow"><figcaption>Mechanism at a glance</figcaption><div class="flow-track"><span class="flow-node"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v14H4z M4 9h16"/></svg><b>Blinded cases</b></span><svg class="flow-arrow" viewBox="0 0 84 20" aria-hidden="true"><path d="M3 10 H76 M69 4 L76 10 L69 16" /><circle cx="5" cy="10" r="2.5" /></svg><span class="flow-node"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18l-7 8v6l-4 2v-8z"/></svg><b>Exact label-set match</b></span><svg class="flow-arrow" viewBox="0 0 84 20" aria-hidden="true"><path d="M3 10 H76 M69 4 L76 10 L69 16" /><circle cx="5" cy="10" r="2.5" /></svg><span class="flow-node"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg><b>Shadow-only scores</b></span></div><button class="motion-button" type="button" data-flow-motion hidden>Pause motion</button></figure>

Here is an illustrative cohort, not a historical result. The two cases marked for mechanical repair test whether the detector recognises that mechanical work comes first. For the intervention metrics, the evaluator selects triggers whose prediction does not already say mechanical first. It then consults the human judgement of whether the intervention was warranted.

| Case | Prediction | Human judgement | Observed outcome |
| --- | --- | --- | --- |
| A | Mechanical repair first | Mechanical repair required | No consultation outcome |
| B | No trigger | Mechanical repair required | No consultation outcome |
| C | Trigger consultation | Warranted | Recovered |
| D | Trigger consultation | Warranted | Unknown |
| E | Trigger consultation | Unwarranted | No consultation outcome |
| F | No trigger | No consultation needed | No consultation outcome |

Mechanical recall is one of two. Trigger precision is two of three, and the false-intervention rate is one of three. The only observed recovery makes the recovery rate one of one. The count is as important as the rate here. We cannot infer that D recovered from the fact that C did. If C's outcome is also unknown, the recovery denominator is empty, so the evaluator returns `null` rather than inventing a zero.

![At a stone greenhouse bench, the protagonist checks a brass balance scale with neat trays of seeds while a locked iron irrigation wheel sits separately behind a glass divider.](/images/blog/s6e05/inline.png)

Delete E's label and a naive inner join over matched rows would make trigger precision jump from two of three to two of two. The real evaluator refuses to score the altered cohort at all. Delete only C's outcome and its review label can still count towards trigger precision while shrinking the recovery count. The completed cohort and the recovery denominator remain separate controls.

## Keep the score away from control

The test history across these slices shows why separating contracts mattered. In the projector, an oversized 65-item generator exposed an implementation that waited too long to check its limit. In the evaluator, test-first development started with the focused tests failing before the module existed, then proved exact rates on a blinded cohort and fail-closed rejection on empty labels, syntactically valid but mismatched IDs, and extra raw fields.

The historical evaluator report recorded 2 focused evaluator tests passing and 306 passing in the full non-Docker suite, with 2 skipped and 50 deselected, alongside clean Ruff, isort, compilation, and pre-commit checks. Merge request `!507` merged to `main` with a green merge-request pipeline, while the protected-main pipeline was still running at that checkpoint, so no protected-main success was claimed in the report.

| Boundary | What this slice delivers | What remains explicitly outside it |
| --- | --- | --- |
| Privacy | Content-free labels, 64-hex blinded IDs, extra-field rejection | Live capture or raw transcript storage |
| Scoring | Bounded 512-case evaluation, exact key-set match, explicit counts | Real historical cohort or human labels |
| Authority | Literal `shadow_only=true` and `admission_eligible=false` | Consultation launch, routing, or Eval Card approval |
| Delivery | Merged source-only, default-off (`MR !507`) | Docker builds, GitOps changes, or live deployment |

I can use those results to explain the scoring contract. They do not demonstrate that the detector helped real cases. There was no deployed hook change, live labelled cohort, or automatic consultation in this slice. Fourteen days of accepted shadow evidence and explicit human approval against an Eval Card covering precision, capture, false intervention, recovery, safety, cost, and latency remained required before any advisory or automatic admission.

The next episode (VW-1471 — Agent Control Plane disabled hook fast path) returns to the hook entry point. The question there is what work it should avoid when the feature is off.

<details class="glossary" data-glossary><summary>Glossary and primary references</summary><label hidden data-search>Find a term <input type="search" aria-label="Search glossary"> <button type="button" data-clear>Clear</button></label><p role="status"></p><section class="term"><h3>Projection</h3><p>A bounded representation prepared from a case for a particular use.</p></section><section class="term"><h3>Denominator</h3><p>The eligible cases used as a rate's base.</p></section><section class="term"><h3>Shadow evaluation</h3><p>Score a candidate without giving it authority to change the active system.</p></section><p><a href="https://docs.pydantic.dev/latest/concepts/models/">Pydantic model validation</a></p></details>

<style>
.s6e05-flow{background:#121318;border:1px solid #2b2d37;border-radius:10px;padding:16px}
.s6e05-flow figcaption{color:#aab0bc}
.s6e05-flow .flow-track{display:grid;grid-template-columns:1fr minmax(35px,74px) 1fr minmax(35px,74px) 1fr;align-items:center;justify-items:center;text-align:center;min-height:100px}
.s6e05-flow .flow-node{display:grid;justify-items:center;font-size:.86rem}
.s6e05-flow .flow-node svg{width:36px;height:36px;padding:8px;fill:none;stroke:#e9eaee;stroke-width:1.5;background:#1c1e24;border-radius:50%;margin:8px}
.s6e05-flow .flow-arrow{width:100%;max-width:78px;overflow:visible}
.s6e05-flow .flow-arrow path{fill:none;stroke:#aa91ff;stroke-width:1.5;stroke-dasharray:3 7}
.s6e05-flow .flow-arrow circle{fill:#d5c6ff;animation:s6e05-flow 1.4s linear infinite}
.s6e05-flow.paused circle{animation-play-state:paused}
@keyframes s6e05-flow{to{transform:translateX(68px)}}
.s6e05-flow .motion-button{background:#22232c;border:1px solid #56516b;color:#eee;padding:5px 9px;border-radius:5px}
details[data-glossary] .term[hidden]{display:none}
@media(max-width:600px){.s6e05-flow .flow-track{grid-template-columns:1fr;gap:1px}.s6e05-flow .flow-arrow{width:46px;max-height:22px;transform:rotate(90deg);margin:10px 0}details[data-glossary] input{font-size:16px;max-width:100%}}
@media(prefers-reduced-motion:reduce){.s6e05-flow .flow-arrow circle{animation:none}}
</style>
<script is:inline src="/images/blog/s6e05/flow-motion.js"></script>
