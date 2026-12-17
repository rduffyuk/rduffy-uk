---
title: "Approval Was Only the First Write"
description: "Why clicking Approve on a memory correction is only the first write — and how isolated ACP scope, a single-lease rollout deadlock, server-derived reviewer context, and bounded Kafka notices closed the loop."
pubDatetime: "2026-08-11"
shippingDatetime: 2026-12-17T08:30:00Z
author: Ryan Duffy
episode: 12
draft: false
image: /images/blog/s6e12/hero.png
imageAlt: "In a sunlit golden sandstone courtyard treasury beside a turquoise-tiled reflecting basin, the protagonist holds a brass ledger key while looking toward a carved cedarwood arcade."
series: "Season 6: Rootweaver"
---

*Engineering journal · 7–11 August 2026*

![In a sunlit golden sandstone courtyard treasury beside a turquoise-tiled reflecting basin, the protagonist holds a brass ledger key while looking toward a carved cedarwood arcade.](/images/blog/s6e12/hero.png)


In Episode 10, fixing the PostgreSQL role allowed the consolidation proposer to scan `500` records and queue `13` near-duplicate `memory_correction` proposals. Under VW-1477 — Review-Tracker Governed-Apply Approval Loop, the next problem was closing the loop from human review to database mutation: a reviewer could open the Obsidian inbox, inspect a card, and approve it, yet `review-tracker` still needed its own scoped write authority to apply that decision and leave an auditable receipt behind.

Between 7 August and 11 August 2026, bringing that loop live exposed three distinct failure modes — scope ownership, a single-lease rollout deadlock, and missing reviewer memory context — before one live proposal cleanly closed a superseded fact and a bounded Kafka notification wired up the prompt path.

For the range-type foundation that underpins bitemporal validity tracking without overwriting historical text, see [PostgreSQL range types](https://www.postgresql.org/docs/current/rangetypes.html).

## Three writes, not one button click

People often treat an "Approve" button as a single atomic database update. In a governed memory ledger, three separate responsibilities have to line up without collapsing into one another:

1. **The human review decision** records *who* approved or rejected a specific proposal revision.
2. **The service's scoped apply authority** proves `review-tracker` holds an active, fenced write lease over `memory://<tenant>/<workspace>/brain` in namespace `human`.
3. **The execution receipt** records *what actually changed* in `memory.governance_execution_receipts` and sets `t_invalid` on the superseded fact without erasing its text.

<figure class="flow s6e12-flow"><figcaption>Separating the human review decision from scoped write authority and the final bitemporal closure receipt</figcaption><div class="flow-track"><span class="flow-node"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h10l4 4v14H5z M14 3v5h5 M8 12h8 M8 16h5"/></svg><b>Review decision</b><small>Server-derived human context</small></span><svg class="flow-arrow" viewBox="0 0 84 20" aria-hidden="true"><path d="M3 10 H76" /><path class="arrowhead" d="M69 4 L76 10 L69 16" /></svg><span class="flow-node"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16 M4 12h16 M4 19h16 M8 3v4 M15 10v4 M11 17v4"/></svg><b>Scoped apply</b><small>Fenced ACP lease on brain</small></span><svg class="flow-arrow" viewBox="0 0 84 20" aria-hidden="true"><path d="M3 10 H76" /><path class="arrowhead" d="M69 4 L76 10 L69 16" /></svg><span class="flow-node"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg><b>Closure receipt</b><small>t_invalid == executed_at</small></span></div><button class="motion-button" type="button" data-flow-motion hidden>Pause motion</button></figure>

In commit <code class="tok-commit">474143140fb2</code>, `InProcessACPMemoryMutationAuthority` wired `review-tracker` to register an ACP session at startup, acquire its own scoped write lease, and renew that lease on a daemon thread using a fresh idempotency key on every beat (carrying forward the lesson from Episode 10). Before any mutation proceeds, the authority parser validates the principal, namespaces, lease token, `memory://` resource selector, `write` effect, and `fencing_epoch` strictly — failing closed on anything malformed.

```python
    if (
        not isinstance(principal, str)
        or not principal.startswith("service:")
        or len(principal) > 256
        or not isinstance(namespaces, list)
        or not namespaces
        or any(
            not isinstance(namespace, str) or not _NAMESPACE.fullmatch(namespace)
            for namespace in namespaces
        )
        or not isinstance(lease_token, str)
        or not _TOKEN.fullmatch(lease_token)
        or not isinstance(resource_selector, str)
        or not resource_selector.startswith("memory://")
        or document["effect"] != "write"
        or not isinstance(document["fencing_epoch"], int)
        or document["fencing_epoch"] < 1
    ):
        raise RuntimeError("managed ACP authority is invalid")
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Require a bounded <code class="tok-env">service:</code> principal string so human or anonymous callers cannot masquerade as a service write lease.</li><li>Validate every namespace against <code class="tok-env">_NAMESPACE</code> and ensure the list is non-empty before constructing a <code class="tok-env">MemoryAccessContext</code>.</li><li>Enforce a well-formed <code class="tok-env">lease_token</code>, a <code class="tok-env">memory://</code> resource selector, an explicit <code class="tok-env">write</code> effect, and a positive integer <code class="tok-env">fencing_epoch</code> — raising immediately if any field drifts.</li></ol></details>

## Three rollout failures that proved the boundaries worked

Bringing `review-tracker` live on 7 August 2026 triggered three separate failures, and every one of them occurred because a guard refused an invalid shortcut.

First, **scope sharing was rejected**. The legacy promotion runner from Episode 10 already held scope `4d142e5e` under `service:legacy-promotion-runner`. ACP only allows the scope owner to acquire leases, and `create_scope_idempotent` rejects sibling scopes with conflicting write selectors under the same orchestration. `review-tracker` needed its own dedicated orchestration (`483a3943-271c-5614-af2e-241271d2f74e`) and dedicated scope (`ba88b128-6ea1-5618-8299-131c52ec447d`).

Second, **a single-lease rolling update deadlocked**. With Kubernetes `maxUnavailable: 0`, the outgoing pod kept heartbeating its exclusive lease while the incoming pod waited for that same lease before becoming ready. Temporarily patching `maxUnavailable: 1, maxSurge: 0` let the old pod's shutdown hook release the lease cleanly so the replacement could start, after which the deployment strategy was reverted.

Third, **scoped decide returned HTTP 422**. Unscoped proposals predating VW-1414 — Tenant Workspace Authority and Brain Isolation had never triggered the scope check, so the decide route worked in earlier testing. When a human clicked approve on one of the `13` scoped `memory_correction` proposals, `GovernanceLedger.decide` rejected it with `scoped governance requires authenticated memory authority`. Commit <code class="tok-commit">15f2317ac7d7</code> fixed this in `packages/review-tracker/src/review_tracker/server.py` by deriving `MemoryAccessContext` on the server from the authenticated approver identity and deployment ACP environment variables — never trusting client JSON.

```python
def _reviewer_memory_context(reviewer_principal: str) -> MemoryAccessContext | None:
    """Derive the human reviewer's memory authority from server wiring.

    Scoped proposals (tenant/workspace set) require a MemoryAccessContext
    proving the decision writer holds authority over the proposal scope.  The
    principal is the authenticated approver identity (never request JSON);
    tenant/workspace come from the deployment's ACP env.  Returns None when
    that env is absent — pre-VW-1414 unscoped proposals still decide, scoped
    ones fail closed in the ledger (VW-1477).
    """
    tenant_id = os.environ.get("AGENT_CONTROL_TENANT_ID", "").strip()
    workspace_id = os.environ.get("AGENT_CONTROL_WORKSPACE_ID", "").strip()
    if not (tenant_id and workspace_id):
        return None
    return MemoryAccessContext(
        principal=reviewer_principal,
        tenant_id=tenant_id,
        workspace_id=workspace_id,
        namespaces=frozenset({"human"}),
        policy_fingerprint="review-decide/v1",
    )
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Read <code class="tok-env">AGENT_CONTROL_TENANT_ID</code> and <code class="tok-env">AGENT_CONTROL_WORKSPACE_ID</code> strictly from server environment configuration rather than request body parameters.</li><li>Return <code class="tok-env">None</code> if either variable is missing so legacy unscoped proposals keep working while scoped proposals still fail closed inside <code class="tok-env">GovernanceLedger.decide</code>.</li><li>Bind <code class="tok-env">principal</code> to the authenticated <code class="tok-env">reviewer_principal</code> in the <code class="tok-env">human</code> namespace with an explicit <code class="tok-env">review-decide/v1</code> policy fingerprint.</li></ol></details>

## Follow the receipt — and widen the inbox card

With all three guards aligned on 7 August 2026, `review-tracker` held an active lease at fencing epoch `4` with a `300`-second TTL extending on fresh heartbeat keys, and the Obsidian inbox displayed all `13` pending `memory_correction` cards showing the retained fact, proposed closures, and similarity score side by side. Showing similarity next to both texts matters because two memories can look nearly identical in phrasing while differing in date or scope — similarity explains why they were paired, not which one should survive.

On proposal `179a9854-8489-5707-96ea-285c90755a90`, `decide` moved the state to `approved` at revision `1`, and `apply` returned `outcome: applied` with execution ID `b4af7b40-d4c8-4871-a390-3013ed2abe07`. A row in `memory.governance_execution_receipts` recorded `closed_fact_id` `4926` with `executed_at` equal to fact `4926`'s `t_invalid` timestamp. Fact `4926`'s text stayed intact in history while fact `5190` remained valid. An attempt to apply a still-pending proposal returned `rejected_precondition`, leaving the remaining `12` corrections untouched for Ryan's batch review.

![Over-the-shoulder view of the protagonist standing before carved cedarwood pigeonholes, comparing two bound folio volumes on a sunlit sandstone lectern.](/images/blog/s6e12/inline-01.png)

To see why keeping decision, authority, and receipt distinct matters in practice, consider a synthetic walkthrough with two cards referencing fact `10`:

| Stage (synthetic example) | Caller / Actor | State transition &amp; proof produced |
| --- | --- | --- |
| Card A clicked (`rev = 1`) | Authenticated human reviewer | Records `approved` at revision `1` with server-derived `MemoryAccessContext` |
| Apply called on Card B (still `pending`) | `review-tracker` service | Fails closed with `rejected_precondition`; no fact closed |
| Apply called on Card A (`approved`) | `review-tracker` with active ACP lease | Inserts receipt row; sets fact `10` `t_invalid = executed_at`; retains replacement |
| Duplicate apply on Card A | Retry / second request | Receipt lookup shows execution already recorded; prevents double-apply |

## Bounded red-door notifications on 11 August 2026

The 7 August report intentionally left Matrix notifications pending because the consolidation proposer had no network path to Matrix. On 11 August 2026, commit <code class="tok-commit">d6d10f1749fe</code> and GitOps commit <code class="tok-commit">2aa70473b99c</code> closed that gap using a strict "red-door" pattern: instead of letting the proposer call Matrix directly or ship proposal text over Kafka, `consolidation_notify.py` emits only `{date, count}` onto `memory.consolidation.proposals-ready`.

```python
def publish_proposals_ready(
    producer: ProposalsReadyProducer, topic: str, *, date: str, count: int
) -> None:
    """Publish no proposal content: Matrix only needs the batch identity."""

    if count < 1:
        raise ValueError("proposals-ready count must be at least 1")
    payload = json.dumps(
        {"date": date, "count": count}, sort_keys=True, separators=(",", ":")
    ).encode("utf-8")
    producer.produce(topic, payload)
    producer.flush(10)
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Guard against empty runs with <code class="tok-env">count &lt; 1</code> so zero-proposal batches never emit spurious alerts.</li><li>Serialize only <code class="tok-env">date</code> and <code class="tok-env">count</code> with sorted keys and compact separators — omitting fact text, IDs, links, and tokens.</li><li>Produce to <code class="tok-path">memory.consolidation.proposals-ready</code> and flush synchronously inside the CronJob lifecycle.</li></ol></details>

On the receiving side, `rootweaver-matrix-bot/consolidation_listener.py` refuses anything that does not match an ISO date and an integer count between `1` and `500`, then posts a generic pointer telling the operator to open the Obsidian memory-review inbox.

```python
def _valid_payload(payload: object) -> tuple[str, int] | None:
    if not isinstance(payload, dict):
        return None
    raw_date, count = payload.get("date"), payload.get("count")
    if (
        not isinstance(raw_date, str)
        or isinstance(count, bool)
        or not isinstance(count, int)
    ):
        return None
    try:
        date.fromisoformat(raw_date)
    except ValueError:
        return None
    return (raw_date, count) if 1 <= count <= MAX_PROPOSALS_PER_NOTICE else None
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Reject non-dictionary JSON payloads immediately before inspecting any fields.</li><li>Check explicitly for <code class="tok-env">isinstance(count, bool)</code> because <code class="tok-env">bool</code> is a subclass of <code class="tok-env">int</code> in Python.</li><li>Validate <code class="tok-env">date.fromisoformat(raw_date)</code> and enforce <code class="tok-env">1 &lt;= count &lt;= MAX_PROPOSALS_PER_NOTICE</code> (<code class="tok-env">500</code>) before formatting any Matrix notice.</li></ol></details>

Keeping evidence bounds honest matters here too: the 11 August commits establish the bounded Kafka topic, producer emission, and bot-side validation contract, while no recipient-side Matrix delivery receipt is retained inside this episode's evidence set. And crucially, the Matrix notice carries zero approval authority — decisions still belong exclusively to the authenticated review surface.

Next, that very question of Matrix trust moves centre stage: when an automated notice lands in a private room, what has to be true before the room — and the sender — actually protect its contents end to end?

<details class="glossary" data-glossary><summary>Glossary and primary references</summary><label hidden data-search>Find a term <input type="search" aria-label="Search glossary"> <button type="button" data-clear>Clear</button></label><p role="status"></p><section class="term"><h3>Bitemporal history</h3><p>A record model tracking both when a fact was valid in the domain (<code class="tok-env">t_invalid</code>) and when the governance system executed the change (<code class="tok-env">executed_at</code>).</p><a href="https://www.postgresql.org/docs/current/rangetypes.html">PostgreSQL range types</a></section><section class="term"><h3>Fencing epoch</h3><p>A monotonically increasing integer paired with a write lease so stale holders can be rejected even if they attempt a late write.</p></section><section class="term"><h3>Red-door notification</h3><p>A bounded alert carrying only a batch date and count, pointing the operator to an authenticated console rather than exposing data or approval controls in chat.</p></section></details>
<script is:inline src="/images/blog/s6e12/flow-motion.js"></script>
