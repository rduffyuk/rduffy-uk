---
title: "The Heartbeat That Never Reached the Lease"
description: "Why a promotion batch hit HTTP 409 at 47/100 while every heartbeat returned 200, and how per-renewal idempotency sequence keys plus vault_admin RLS visibility fixed both layers."
pubDatetime: "2026-08-06"
shippingDatetime: 2026-12-15T08:30:00Z
author: Ryan Duffy
episode: 10
draft: false
image: /images/blog/s6e10/hero.png
imageAlt: "In a sunlit Japanese cedar-and-stone botanical conservatory beside clear spring water channels, the protagonist watches a gleaming brass water-clock dial beside wooden tally markers."
series: "Season 6: Rootweaver"
---

*Engineering journal · 4–6 August 2026*

![In a sunlit Japanese cedar-and-stone botanical conservatory beside clear spring water channels, the protagonist watches a gleaming brass water-clock dial beside wooden tally markers.](/images/blog/s6e10/hero.png)

The legacy memory promotion batch was supposed to move older records into the normal review path with their provenance intact. Under VW-1468 — Legacy Fact Promotion Lease Heartbeat, an initial dry run checked out cleanly, and the first live decision batch started applying records one by one. Then it stopped cold at `47` of `100` when the control-plane authority rejected lease validation with HTTP `409`.

That was the puzzle. Every scheduled heartbeat call from the promotion runner had returned HTTP `200` right up until the write failed. The worker believed its lease was healthy and renewed, while the authority database knew the lease had expired `120` seconds after the very first heartbeat.

For the database isolation model that exposed a second boundary right after the heartbeat fix, see [PostgreSQL row security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html).

## How an idempotency key turned renewals into replays

A lease grants time-limited authority over a shared resource. A heartbeat is supposed to extend that expiry timestamp while the same holder is still actively processing work. An idempotency key, by contrast, tells a server that repeated delivery of the *same* logical operation should return the first recorded outcome rather than running the operation twice.

In commit <code class="tok-commit">77af9d97d696</code>, the promotion runner had been sending a constant idempotency key for every heartbeat on a lease: `legacy-promotion-heartbeat-{lease_id}-{epoch}`. Because neither `lease_id` nor `fencing_epoch` changes during an active lease, every scheduled renewal after the first one carried the exact same key.

<figure class="flow s6e10-flow"><figcaption>Why reusing one idempotency key left the lease expiry frozen while returning HTTP 200</figcaption><div class="flow-track"><span class="flow-node"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h10l4 4v14H5z M14 3v5h5 M8 12h8 M8 16h5"/></svg><b>Constant key</b><small>Reuses lease + epoch</small></span><svg class="flow-arrow" viewBox="0 0 84 20" aria-hidden="true"><path d="M3 10 H76" /><path class="arrowhead" d="M69 4 L76 10 L69 16" /></svg><span class="flow-node"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16 M4 12h16 M4 19h16 M8 3v4 M15 10v4 M11 17v4"/></svg><b>Idempotent replay</b><small>Returns cached 200; frozen TTL</small></span><svg class="flow-arrow" viewBox="0 0 84 20" aria-hidden="true"><path d="M3 10 H76" /><path class="arrowhead" d="M69 4 L76 10 L69 16" /></svg><span class="flow-node"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg><b>409 on validate</b><small>Lease died at +120 s</small></span></div><button class="motion-button" type="button" data-flow-motion hidden>Pause motion</button></figure>

That meant the authority's idempotency layer was doing its job too faithfully. On the first heartbeat, it extended `expires_at` by <code class="tok-env">LEASE_TTL_SECONDS</code> (`120` seconds) and stored the `200` response under that key. On every later heartbeat, it saw the same key, skipped the database update, and handed back the cached `200`. From the worker's point of view, heartbeats were succeeding. From the authority's point of view, the lease was never touched again.

To make that timing concrete, consider a synthetic timeline with a `120`-second lease TTL and a `30`-second renewal cadence:

| Elapsed time (synthetic) | Runner action (buggy vs fixed) | Authority response & real lease state |
| --- | --- | --- |
| `0` s | Acquires lease (`epoch = 3`) | Lease granted; `expires_at = +120 s` |
| `30` s | Heartbeat #1 (`seq = 1`) | Extends `expires_at` to `+150 s`; caches `200` |
| `60` s | Reused key (`legacy-promotion-heartbeat-{id}-3`) | Replays cached `200`; `expires_at` stays frozen at `+150 s` |
| `122` s (`+122` s) | Calls `validate` before fact `48` | Returns HTTP `409` (`lease expired` in `agent_control.leases`) |
| Fixed (`seq += 1`) | Fresh key `...-{lease_id}-{self._heartbeat_seq}` | Each heartbeat executes a real extension and pushes `expires_at` forward |

Notice why a passing HTTP status code could not detect the defect on its own. Checking whether `response.status_code == 200` only proves the server answered; it does not prove `expires_at` moved forward. Distinguishing a transport retry of *one* renewal from the *next* scheduled renewal required giving each logical heartbeat its own sequence number (`self._heartbeat_seq`).

That also explains why the live batch made it all the way to fact `47` before failing. While facts `1` through `47` were being validated and promoted, the worker was still sitting inside the initial `120`-second TTL window earned by acquisition and heartbeat #1. Every renewal call in between returned HTTP `200`, so the runner's logs looked completely healthy right up to the second the lease crossed `+120` seconds in `agent_control.leases`. When fact `48` arrived at `+122` seconds and called `validate` with fencing epoch `3`, the authority checked the real database column `expires_at`, saw it had already passed, and immediately rejected the write with HTTP `409`.

To make sure that regression never crept back in, commit <code class="tok-commit">77af9d97d696</code> paired the one-line sequence increment with a dedicated unit test asserting that two consecutive calls to `heartbeat()` emit distinct idempotency keys, and GitOps commit <code class="tok-commit">13c78b1464e8</code> pinned the rebuilt `operator-tools` image by its exact `sha256:` digest so the cluster could not accidentally run an older cached runner image.

| Role in prose | Exact path, commit, or symbol | Value / note |
| --- | --- | --- |
| Promotion runner | <code class="tok-path">packages/operator-tools/src/operator_tools/legacy_promotion_runner.py</code> | Commit <code class="tok-commit">77af9d97d696</code> (`VW-1468`) |
| Heartbeat sequence | `self._heartbeat_seq` | Incremented per heartbeat call |
| Runner regression test | <code class="tok-path">packages/operator-tools/tests/test_operator_tools_legacy_promotion_runner.py</code> | Asserts two heartbeats emit distinct keys |
| Live runner pin | <code class="tok-path">infrastructure/rw-memory/legacy-promotion-runner-job.yaml</code> | GitOps commit <code class="tok-commit">13c78b1464e8</code> |
| Proposer role switch | <code class="tok-path">infrastructure/rw-memory/memory-consolidation-proposer-cronjob.yaml</code> | GitOps commit <code class="tok-commit">190e06b00971</code> (`vault_admin`) |

**Historical source excerpt.** <code class="tok-path">packages/operator-tools/src/operator_tools/legacy_promotion_runner.py</code> at <code class="tok-commit">77af9d97d696</code>, lines 272–298 (VW-1468).

```python
    def heartbeat(self, lease: AcquiredLease) -> None:
        # Every heartbeat MUST carry a fresh idempotency key: a constant key
        # makes the ACP replay the first recorded result without extending
        # expires_at, so the lease silently dies LEASE_TTL_SECONDS after the
        # first heartbeat while every replayed call still returns 200 (seen
        # live 2026-08-05: 47 facts promoted, then validate 409 at +122s).
        self._heartbeat_seq += 1
        self._client.heartbeat(
            str(lease.lease_id),
            {
                "session_id": str(lease.session_id),
                "token": lease.token,
                "epoch": lease.fencing_epoch,
            },
            f"legacy-promotion-heartbeat-{lease.lease_id}-{self._heartbeat_seq}",
        )

    def release(self, lease: AcquiredLease) -> None:
        self._client.release(
            str(lease.lease_id),
            {
                "session_id": str(lease.session_id),
                "token": lease.token,
                "epoch": lease.fencing_epoch,
            },
            f"legacy-promotion-release-{lease.lease_id}-{lease.fencing_epoch}",
        )
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Increment the runner's per-lease <code>_heartbeat_seq</code> counter before issuing each renewal request.</li><li>Pass the active <code>lease_id</code>, <code>session_id</code>, lease <code>token</code>, and <code>fencing_epoch</code> to the control-plane client.</li><li>Construct a unique idempotency key ending in <code>self._heartbeat_seq</code> so each scheduled heartbeat is a distinct logical operation rather than a replay of heartbeat #1.</li><li>Keep <code>release()</code> keyed by <code>lease_id</code> and <code>fencing_epoch</code> because releasing a lease is genuinely a one-shot operation that should be idempotent across retries.</li></ol></details>

Notice the contrast right inside that same class: `heartbeat()` uses a monotonically increasing `self._heartbeat_seq`, while `release()` intentionally keeps `{lease_id}-{fencing_epoch}`. Releasing a lease twice *should* replay the first release; renewing a lease every 30 seconds *must* advance `expires_at` every time.

## Why the dry run passed while live execution failed

This was actually the *second* lease failure in the same migration effort, and comparing the two explains why dry runs can lull an operator into false confidence:

| Phase | Failure or outcome | Underlying cause |
| --- | --- | --- |
| Initial dry run | Denied at lease acquisition | Runner invented a random session UUID without registering an active authority session first |
| Plan-only batch | Walked `100` candidates cleanly | Ran fast enough in memory that the `120`-second lease TTL never expired |
| First live batch | Promoted `47` of `100`, then `409` at `+122` s | Real database/API work lasted past `120` s, exposing the frozen `expires_at` from reused heartbeat keys |
| Post-fix runner (<code class="tok-commit">13c78b1464e8</code>) | Completed full backfill | Fresh idempotency key per heartbeat kept `expires_at` moving; GitOps pinned immutable `sha256:` image digest |

Registering one real session per run fixed acquisition, and pinning the heartbeat-fix image digest in <code class="tok-path">infrastructure/rw-memory/legacy-promotion-runner-job.yaml</code> fixed renewal. A dry run validates eligibility and payload shape; it rarely exercises time-bounded authority under real wall-clock load.

That gap also shaped how we structured recovery for interrupted promotion batches. If a worker process stops after writing a row to Postgres but before logging its completion receipt, simply restarting from an offset counter risks double-counting an already promoted fact or skipping a failed boundary. Tracking three separate landmarks — the last row confirmed in `vault_index`, the last `expires_at` actually extended in `agent_control.leases`, and the next candidate's validation status — turns a mid-batch `409` or pod eviction into a clean, inspectable resume point rather than a guessing game.

**Historical source excerpt.** <code class="tok-path">packages/operator-tools/tests/test_operator_tools_legacy_promotion_runner.py</code> at <code class="tok-commit">77af9d97d696</code>, lines 513–537 (VW-1468).

```python
@pytest.mark.integration
def test_fact_type_filter_limits_what_is_promoted(migrated_db, engine, clean_db):
    decision_id = _seed_quarantined_fact(engine, fact_type="decision")
    learning_id = _seed_quarantined_fact(engine, fact_type="learning")

    summary, _manager = _live_run(engine)

    assert summary["applied"] == 1
    assert _fact_row(engine, decision_id)["classification"] == "approved"
    assert _fact_row(engine, learning_id)["classification"] == "quarantined"

    widened, _manager2 = _live_run(engine, fact_types=("decision", "learning"))
    assert widened["applied"] == 1
    assert _fact_row(engine, learning_id)["classification"] == "approved"


@pytest.mark.integration
def test_non_quarantined_facts_are_never_candidates(migrated_db, engine, clean_db):
    approved_id = _seed_quarantined_fact(engine, classification="approved")

    summary, _manager = _live_run(engine)

    assert summary["submitted"] == 0
    assert _fact_row(engine, approved_id)["classification"] == "approved"
    assert _fact_row(engine, approved_id)["approved_by"] is None
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Seed two quarantined facts with different types (<code>decision</code> and <code>learning</code>) in a migrated Postgres test database.</li><li>Run the live promotion loop with the default filter and verify only the <code>decision</code> fact transitions to <code>approved</code> while <code>learning</code> stays <code>quarantined</code>.</li><li>Widen the filter to both types and confirm the second run promotes the remaining fact cleanly without duplicating earlier work.</li><li>Seed an already <code>approved</code> row and verify the promotion runner submits zero duplicate proposals and preserves existing metadata.</li></ol></details>

![In a sunlit glass-and-cedar reading room overlooking lush green moss and maples, the protagonist slides open a translucent frosted-glass partition revealing neatly stacked archive scrolls behind it.](/images/blog/s6e10/inline.png)

## Finishing the backfill exposed a Postgres visibility boundary

Once the heartbeat fix ran to completion, the execution report recorded `2,999` backfilled facts promoted alongside `1` already approved row for a total of `3,000` eligible records. Yet when the downstream consolidation proposer (`memory-consolidation-proposer`) ran its first scan, it saw **zero rows**.

At first glance, zero rows looks like "nothing left to propose." In a database protected by [PostgreSQL row security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html), however, an empty result set can mean *your database role is not permitted to see those rows*, not that the table is empty. The migration runner had promoted rows under one governance identity, while the proposer CronJob was connecting with a role whose RLS policy filtered those newly promoted rows right out of view.

Commit <code class="tok-commit">190e06b00971</code> updated <code class="tok-path">infrastructure/rw-memory/memory-consolidation-proposer-cronjob.yaml</code> so the proposer constructs its Postgres DSN using the `vault_admin` credential from `vault-postgres-secret`, giving the scan visibility into the promoted pool.

**Historical source excerpt.** <code class="tok-path">infrastructure/rw-memory/memory-consolidation-proposer-cronjob.yaml</code> at <code class="tok-commit">190e06b00971</code> (obfuscated internal host/secret details retained per OPSEC).

```yaml
                  export POSTGRES_DSN="$(python3 - <<'PY'
                  import os
                  from urllib.parse import quote

                  password = quote(os.environ["VAULT_ADMIN_PASSWORD"], safe="")
                  print(
                      "postgresql+psycopg://vault_admin:"
                      f"{password}@<vault-postgres-service>:5432/vault_index"
                  )
                  PY
                  )"
                  unset VAULT_ADMIN_PASSWORD
                  exec python -m operator_tools.consolidation_proposer
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Read the <code>VAULT_ADMIN_PASSWORD</code> secret injected from Kubernetes and URL-encode it safely for a PostgreSQL DSN.</li><li>Build the connection string targeting the <code>vault_admin</code> role on <code>vault_index</code> so RLS policies grant read visibility over promoted facts.</li><li>Unset the raw password environment variable before replacing the shell process via <code>exec</code> with the consolidation proposer module.</li></ol></details>

With `vault_admin` visibility restored, the bounded scan inspected `500` records and generated `13` consolidation proposals. Keeping scope explicit matters here too: those `13` proposals proved the proposer could *see* and *draft* candidates after the RLS fix; human review and application of each proposal remained separate downstream steps, and this reconstruction inspected the historical commits rather than re-running a live backfill.

Look at how both halves of this episode fit together operationally. First, the promotion runner had to prove *continuous live authority* across long-running batches by renewing its lease with fresh idempotency keys rather than replaying a stale `200`. Second, the runner job in GitOps had to pin the exact rebuilt container digest (<code class="tok-commit">13c78b1464e8</code>) instead of trusting a mutable tag. Third, the downstream reader (`memory-consolidation-proposer`) had to connect under the governance role (`vault_admin`) that Postgres RLS actually allowed to read those promoted rows. Fixing only the Python client without pinning the image or aligning the Postgres role would have left the pipeline stalled in a different layer.

## Practical lessons and what came next

Three habits from this migration carried forward:

1. **Never reuse one idempotency key across periodic renewals.** Retrying a single heartbeat should be idempotent; scheduling the *next* heartbeat must carry a fresh sequence key.
2. **Distinguish an empty table from an RLS-filtered query.** Zero rows in a row-level-security database is an authorization clue until proven otherwise.
3. **Record three separate landmarks for resumable jobs.** Track the last applied row, the last genuinely extended lease expiry, and the next candidate's validation outcome so crashes never re-count completed work or silently run on expired authority.

The next episode turns from background migrations to agent proof itself: when an agent replays a captured tool journey on screen, how much of that polished answer can a reader actually verify?

<details class="glossary" data-glossary><summary>Glossary and primary references</summary><label hidden data-search>Find a term <input type="search" aria-label="Search glossary"> <button type="button" data-clear>Clear</button></label><p role="status"></p><section class="term"><h3>Idempotency key</h3><p>A caller-supplied token ensuring retries of one logical request return the first recorded outcome instead of executing twice.</p></section><section class="term"><h3>Lease heartbeat</h3><p>A periodic renewal call that must advance <code>expires_at</code> forward while a worker still holds valid fencing authority.</p></section><section class="term"><h3>PostgreSQL row security</h3><p>Table-level policies that filter visible rows based on the active database role and session context.</p><a href="https://www.postgresql.org/docs/current/ddl-rowsecurity.html">PostgreSQL row security</a></section></details>

<style>
.s6e10-flow{background:#121318;border:1px solid #2b2d37;border-radius:10px;padding:16px}
.s6e10-flow figcaption{color:#aab0bc}
.s6e10-flow .flow-track{display:grid;grid-template-columns:1fr minmax(35px,74px) 1fr minmax(35px,74px) 1fr;align-items:center;justify-items:center;text-align:center;min-height:100px}
.s6e10-flow .flow-node{display:grid;justify-items:center;font-size:.86rem}
.s6e10-flow .flow-node svg{width:36px;height:36px;padding:8px;fill:none;stroke:#e9eaee;stroke-width:1.5;background:#1c1e24;border-radius:50%;margin:8px}
.s6e10-flow .flow-arrow{width:100%;max-width:78px;overflow:visible}
.s6e10-flow .flow-arrow path{fill:none;stroke:#aa91ff;stroke-width:1.5;stroke-dasharray:3 7}
.s6e10-flow .flow-arrow circle{fill:#d5c6ff;animation:s6e10-flow 1.4s linear infinite}
.s6e10-flow.paused circle{animation-play-state:paused}
@keyframes s6e10-flow{to{transform:translateX(68px)}}
.s6e10-flow .motion-button{background:#22232c;border:1px solid #56516b;color:#eee;padding:5px 9px;border-radius:5px}
details[data-glossary] .term[hidden]{display:none}
@media(max-width:600px){.s6e10-flow .flow-track{grid-template-columns:1fr;gap:1px}.s6e10-flow .flow-arrow{width:46px;max-height:22px;transform:rotate(90deg);margin:10px 0}details[data-glossary] input{font-size:16px;max-width:100%}}
@media(prefers-reduced-motion:reduce){.s6e10-flow .flow-arrow circle{animation:none}}
</style>
<script is:inline src="/images/blog/s6e10/flow-motion.js"></script>
