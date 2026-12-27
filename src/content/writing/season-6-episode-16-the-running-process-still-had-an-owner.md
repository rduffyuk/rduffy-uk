---
title: "The Running Process Still Had an Owner"
description: "Why a live child PID is not attach authority, how HostLaunchRunner binds LaunchIntent on reconnect, and how PostgreSQL FOR UPDATE fencing epochs enforce single-use operation permits."
pubDatetime: "2026-08-09"
shippingDatetime: 2026-12-27T08:30:00Z
author: Ryan Duffy
episode: 16
draft: false
image: /images/blog/s6e16/hero.png
imageAlt: "On a sunlit Cornish granite harbour quay beside a moored steaming brass-and-iron launch, the protagonist holds a punched brass identity seal plate while looking toward the tall glass-roofed harbourmaster drydock hall."
series: "Season 6: Rootweaver"
---

*Engineering journal · 8–9 August 2026*

![On a sunlit Cornish granite harbour quay beside a moored steaming brass-and-iron launch, the protagonist holds a punched brass identity seal plate while looking toward the tall glass-roofed harbourmaster drydock hall.](/images/blog/s6e16/hero.png)

In Episode 15, a replacement pod failed to start because the outgoing singleton worker still held its exclusive lease, and Kubernetes tried to surge before stopping the old pod. On 8–9 August 2026, under VW-1394 — Governed Interactive Terminal Handoff, the same authority problem moved from the cluster down to a local agent host. I wanted a local Codex or Claude session to survive a dropped terminal, a laptop sleep cycle, or a disconnected client without giving up governance over which provider and permission profile were actually running.

The running child process looked like the obvious anchor. It already existed on the host, carried a live operating-system process identifier, and sat inside the runner's in-memory process map. The first attach acceptance test exposed what a live PID leaves out. A caller could ask for a different provider or model and still attach to a process that had launched under a completely different contract.

That slice sat inside VW-1378 — Current Agent Control-Plane Refresh as a bounded Work Package 6 check. Looking closely at the code turned a small bug fix into a clearer picture of two distinct boundaries. First, the host runner has to prove the reattaching caller matches the original launch identity. Second, the control-plane database has to prove the caller still holds an active, unfenced lease epoch before any protected side effect runs. Neither check can substitute for the other.

<figure class="flow" id="s6e16-mechanism" aria-label="Mechanism diagram"><div class="flow-track"><div class="flow-node"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 3h10l4 4v14H5z M14 3v5h5 M8 12h8 M8 16h5"/></svg>Retained intent</div><svg class="flow-arrow" aria-hidden="true" viewBox="0 0 76 20"><path d="M2 10H72"/><path class="arrowhead" d="M66 5l6 5-6 5"/></svg><div class="flow-node"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 5h16 M4 12h16 M4 19h16 M8 3v4 M15 10v4 M11 17v4"/></svg>Attach comparison</div><svg class="flow-arrow" aria-hidden="true" viewBox="0 0 76 20"><path d="M2 10H72"/><path class="arrowhead" d="M66 5l6 5-6 5"/></svg><div class="flow-node"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 12l5 5L20 7"/></svg>Bound session</div></div><figcaption>The running process lives separately from the launch identity and lease authority required to attach.</figcaption><button type="button" class="motion-button" data-flow-motion aria-pressed="false" hidden>Pause motion</button></figure>

<script is:inline src="/images/blog/s6e16/flow-motion.js"></script>

## Why the control plane never touches provider CLIs directly

To understand why an attach mismatch matters, you have to start with how the control plane delegates execution. It deliberately never runs Codex or Claude CLIs inside the central API service. Instead, it validates a secret-free, tenant-scoped `LaunchIntent` containing opaque references and hands a local host daemon a bounded launch plan. Credentials, raw filesystem paths, shell fragments, prompts, and provider transcripts stay off the coordination wire.

In `packages/agent-control-plane/src/agent_control_plane/launch.py` (inspected at commit `ea0c5c50223b`, lines 35–75), every field on `LaunchIntent` is frozen and strictly validated. Opaque regex patterns constrain `model_ref`, `host_ref`, `worktree_ref`, and `checkpoint_ref` so no caller can sneak path traversal or shell syntax past the contract boundary. On top of those field validators sits `profile_matches_role`, a cross-field invariant tying role semantics directly to mutation rights: a `consultant` session may only ever run with `PermissionProfile.READ_ONLY`, while a `root` session must carry a mutation-capable profile rather than `read_only`.

That cross-field rule explains why skipping `LaunchIntent` comparison on attach is a real authority violation, not just a bookkeeping discrepancy. If a process launched as a read-only consultant and a later caller attached claiming to be a root worker on a different model or worktree, the receipt returned to the caller would misrepresent the actual running capability envelope. Even when the underlying OS child stayed unchanged, every downstream decision trusting the attach receipt would be reading the wrong contract.

**Historical source excerpt.** `packages/agent-control-plane/src/agent_control_plane/launch.py` at `ea0c5c50223b`, lines 35–75.

```python
class LaunchIntent(_FrozenModel):
    """Bounded launch/attach request; values are references, never raw content."""

    provider: Provider
    mode: LaunchMode
    session_id: UUID
    role: str = Field(pattern=r"^(root|worker|consultant)$")
    model_ref: str = Field(min_length=1, max_length=128)
    host_ref: str = Field(min_length=1, max_length=128)
    worktree_ref: str = Field(min_length=1, max_length=128)
    permission_profile: PermissionProfile
    checkpoint_ref: str | None = Field(default=None, max_length=128)

    @field_validator("model_ref")
    @classmethod
    def model_ref_is_opaque(cls, value: str) -> str:
        if not _MODEL_REF.fullmatch(value):
            raise ValueError("model_ref must be an opaque bounded reference")
        return value

    @field_validator("host_ref", "worktree_ref", "checkpoint_ref")
    @classmethod
    def other_refs_are_opaque(cls, value: str | None) -> str | None:
        if value is not None and not _OPAQUE_REF.fullmatch(value):
            raise ValueError("reference must be an opaque bounded reference")
        return value

    @model_validator(mode="after")
    def profile_matches_role(self) -> LaunchIntent:
        if (
            self.role == "consultant"
            and self.permission_profile is not PermissionProfile.READ_ONLY
        ):
            raise ValueError("consultants may only use read_only permission")
        if (
            self.role == "root"
            and self.permission_profile is PermissionProfile.READ_ONLY
        ):
            raise ValueError("root sessions require a mutation-capable profile")
        return self
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Define LaunchIntent as an immutable frozen Pydantic model carrying only bounded references.</li><li>Document that raw content, prompts, and credentials are never included on the request.</li><li>Declare the provider enum (such as Codex or Claude).</li><li>Declare whether the request is launch or attach.</li><li>Bind the request to a typed session UUID.</li><li>Restrict role to one of root, worker, or consultant.</li><li>Bound model_ref length between 1 and 128 characters.</li><li>Bound host_ref length between 1 and 128 characters.</li><li>Bound worktree_ref length between 1 and 128 characters.</li><li>Require a validated PermissionProfile enum value.</li><li>Allow an optional bounded checkpoint reference for recovery.</li><li>Attach a field validator to model_ref.</li><li>Use a classmethod signature required by Pydantic v2 field validators.</li><li>Define model_ref_is_opaque.</li><li>Reject any model reference containing characters outside the strict allow-list regex.</li><li>Raise ValueError before the runner ever inspects the host registry.</li><li>Return the validated model reference.</li><li>Attach one validator across host_ref, worktree_ref, and checkpoint_ref.</li><li>Use the classmethod validator signature.</li><li>Define other_refs_are_opaque accepting None for optional checkpoint_ref.</li><li>Check non-None values against the stricter opaque reference regex.</li><li>Raise ValueError on invalid characters or path fragments.</li><li>Return the validated reference unchanged.</li><li>Attach a cross-field model validator running after individual fields parse.</li><li>Define profile_matches_role to enforce role-to-permission consistency.</li><li>Check the consultant constraint.</li><li>Forbid consultants from requesting worker or root mutation permissions.</li><li>Close the consultant condition.</li><li>Raise ValueError if a consultant tries to escalate permissions.</li><li>Check the root constraint.</li><li>Forbid root sessions from pairing with a read_only profile.</li><li>Close the root condition.</li><li>Raise ValueError if a root role lacks mutation capability.</li><li>Return the validated intent instance.</li></ol></details>

## Inside `HostLaunchRunner`: process isolation and the live-PID trap

On the host itself, `HostLaunchRunner` owns the bridge between an opaque `LaunchIntent` and an actual subprocess. When `_spawn` starts a child process, it isolates it deliberately: `stdin`, `stdout`, and `stderr` all point to `subprocess.DEVNULL`, `close_fds=True` prevents parent file descriptors from leaking, `shell=False` blocks shell interpolation, and `start_new_session=True` places the child in its own process group. The runner also passes only the rendered provider profile environment so the ACP bearer token and hook payloads never enter the child process.

Before commit `ea0c5c50223b`, `HostLaunchRunner` kept just one dictionary for live sessions: `self._processes`, mapping `session_id` to the `subprocess.Popen` handle. When `attach()` ran, it verified three things: that the session ID existed in `self._processes`, that [`process.poll()`](https://docs.python.org/3/library/subprocess.html#subprocess.Popen.poll) returned `None` (meaning the child had not exited), and that the requested worktree reference still resolved in the local operator-owned `HostLaunchRegistry`. It never checked *what* had actually been launched under that session ID.

A focused red-green TDD regression test (`test_attach_requires_the_original_provider_and_capability_profile` in `test_agent_control_plane_host_runner.py`) exposed the gap immediately. The test launched a fake Codex session using a stub process and `/bin/sh` executable, then called `attach()` with the same `session_id` but swapped `provider="claude"` and `model_ref="claude-sonnet-4-5"`. It then ran the mirror case in reverse, launching Claude and trying to attach as Codex. Before the fix, both mismatched attaches passed because the PID was still alive and the worktree still existed in the registry.

Commit `ea0c5c50223b` (merged via MR !519 as `0407cc163612`, squash `d56a8acd1490`) closed the gap with a second in-memory map: `self._intents: dict[UUID, LaunchIntent]`. Crucially, *both* launch paths in `HostLaunchRunner` (the normal `launch()` path and the governed profile path) record `self._intents[intent.session_id] = intent` right beside `self._processes[intent.session_id] = process`. Skipping either path would have left half of all sessions failing closed with `unknown_session` on reconnect.

On attach, the runner now checks `launched_intent` immediately after confirming the child is alive, then compares `intent.model_dump(exclude={"mode"})` against `launched_intent.model_dump(exclude={"mode"})` using Pydantic's [`model_dump()`](https://docs.pydantic.dev/latest/api/base_model/#pydantic.BaseModel.model_dump). Using structural equality with `exclude={"mode"}` matters more than it first appears. A hand-written list of `if intent.provider != launched_intent.provider` checks silently breaks the moment a future change adds a new field to `LaunchIntent`, such as a sandbox policy or a revised checkpoint selector. Comparing the entire dumped model minus `mode` guarantees that any future identity field is enforced on attach automatically.

**Historical source excerpt.** `packages/agent-control-plane/src/agent_control_plane/host_runner.py` at `ea0c5c50223b`, lines 249–273.

```python
    def attach(self, intent: LaunchIntent) -> HostLaunchResult:
        process = self._processes.get(intent.session_id)
        if process is None:
            raise LaunchExecutionError("unknown_session")
        if process.poll() is not None:
            self._processes.pop(intent.session_id, None)
            self._intents.pop(intent.session_id, None)
            raise LaunchExecutionError("session_not_running")
        launched_intent = self._intents.get(intent.session_id)
        if launched_intent is None:
            raise LaunchExecutionError("unknown_session")
        if intent.model_dump(exclude={"mode"}) != launched_intent.model_dump(
            exclude={"mode"}
        ):
            raise LaunchExecutionError("attach_intent_mismatch")
        self._registry.resolve_worktree(intent.host_ref, intent.worktree_ref)
        return HostLaunchResult(
            provider=intent.provider,
            mode=intent.mode,
            session_id=intent.session_id,
            process_id=process.pid,
            status="attached",
            worktree_ref=intent.worktree_ref,
            permission_profile=intent.permission_profile.value,
        )
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Define the attach method accepting a validated LaunchIntent and returning a sanitized HostLaunchResult.</li><li>Look up the running subprocess handle by session identifier.</li><li>Reject the attach if no process is registered for this session.</li><li>Raise a bounded unknown_session error without leaking internal state.</li><li>Check whether the child process has already exited.</li><li>Drop the stale process handle when the child is gone.</li><li>Drop the retained launch intent alongside it so no orphan identity stays behind.</li><li>Raise session_not_running so callers cannot attach to an exited child.</li><li>Retrieve the validated LaunchIntent stored when this session launched.</li><li>Fail closed if the process exists without a retained intent record.</li><li>Raise unknown_session rather than guessing identity from the incoming request.</li><li>Serialise the incoming intent without its mode field and begin comparing it to the original launch intent.</li><li>Exclude mode from the retained launch intent as well so launch and attach match on every other field.</li><li>Close the equality check across provider, model, role, host, worktree, permission profile, and optional checkpoint.</li><li>Reject any identity or authority change with a sanitized attach_intent_mismatch error.</li><li>Verify the worktree reference against the operator-owned local registry after the identity match passes.</li><li>Start building the sanitized receipt without leaking host paths or command output.</li><li>Echo the matched provider.</li><li>Echo the requested attach mode.</li><li>Echo the session identifier.</li><li>Return the live process ID.</li><li>Mark the receipt status as attached.</li><li>Echo the matched worktree reference.</li><li>Echo the matched permission profile value.</li><li>Close and return the receipt.</li></ol></details>

Notice the defensive order inside `attach()`. The worktree registry resolution happens *after* `attach_intent_mismatch` fires. A caller probing with the wrong provider or permission profile cannot use `attach()` to probe whether another host or worktree binding happens to exist locally. Equally important is what happens when a child exits. Keeping two parallel dictionaries introduces a classic memory-and-identity leak if only one map is popped on exit. Commit `ea0c5c50223b` removes both `_processes` and `_intents` in lockstep in both places where exit is observed: inside `attach()` when `process.poll() is not None`, and inside `reap_exited_sessions()`.

**Historical source excerpt.** `packages/agent-control-plane/src/agent_control_plane/host_runner.py` at `ea0c5c50223b`, lines 280–288.

```python
    def reap_exited_sessions(self) -> tuple[UUID, ...]:
        """Forget exited children and return their session identifiers once."""
        exited: list[UUID] = []
        for session_id, process in tuple(self._processes.items()):
            if process.poll() is not None:
                self._processes.pop(session_id, None)
                self._intents.pop(session_id, None)
                exited.append(session_id)
        return tuple(exited)
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Define the reaping method returning a tuple of exited session identifiers.</li><li>Document that exited children are forgotten and reported once.</li><li>Create a list to record session identifiers cleaned up in this pass.</li><li>Snapshot the active process mapping so entries can be popped safely during iteration.</li><li>Check whether each tracked child has exited.</li><li>Remove the exited process handle from self._processes.</li><li>Remove the matching launch intent from self._intents in lockstep.</li><li>Record this session identifier as reaped.</li><li>Return the reaped identifiers as an immutable tuple.</li></ol></details>

## Worked synthetic reconnect walkthrough

To see how both layers interact, trace one **synthetic example** from launch through four reconnect attempts. Suppose a session launches with `worktree:alpha`, `permission_profile: read_only`, `role: consultant`, `provider: A`, and `model: A`. The terminal disconnects. Four distinct requests arrive at the boundary.

| Scenario | What changed since launch | `HostLaunchRunner.attach` | `consume_operation_permit` | Outcome |
| --- | --- | --- | --- | --- |
| Normal reconnect | `mode` changes from `launch` to `attach`; lease still live | Passes (`exclude={"mode"}` matches) | Passes (active lease, matching epoch) | Attached and authorized |
| Provider or profile drift | `provider`, `model`, `worktree`, or `permission_profile` changed | Fails (`attach_intent_mismatch`) | Not reached | Rejected before worktree lookup |
| Child exited before reconnect | Same intent; subprocess already exited | Pops `_processes` and `_intents`; raises `session_not_running` | Not reached | Clean failure; no orphan intent |
| Reconnect after expiry or transfer | Same intent; old lease expired or transferred to a new owner | Passes (intent still matches child) | Fails (`operation permit denied`) | Attached to process? No mutation allowed |

The fourth row is the subtle one. A caller that loses its lease during a long disconnect can still match every single field of `LaunchIntent` against the running child. Process identity answers *which child is this*. It never answers *may this caller still perform a protected write*. That second question belongs to the control-plane database, where leases, expiry timestamps, and fencing epochs live.

![Wide mezzanine balcony view looking down over a sunlit stone-and-iron harbour drydock annex where an open-frame brass chronometer gear clicks forward onto a fresh cog tooth while an older unlatched brass pass rests separately on a dark navy velvet tray.](/images/blog/s6e16/inline-01.png)

## How the database enforces the second boundary

In the control plane, holding a lease is still not enough to mutate a repository resource without a single-use fence. Just before executing a protected side effect, the caller presents an `OperationPermit` issued under that lease. On the server side, `consume_operation_permit()` in `packages/agent-control-plane/src/agent_control_plane/repository.py` (inspected at commit `aa0b19cd12df`, lines 2270–2323) verifies six conditions inside a single PostgreSQL transaction.

First, it locks the `operation_permits` row with `SELECT ... FOR UPDATE`, scoped strictly by `_workspace_filter` so one tenant or workspace can never consume another's permit. Second, it rejects any permit whose `status` is not `"active"`, enforcing single-use consumption even under concurrent retries. Third, if the permit's `expires_at` timestamp has passed, it marks the row `"expired"`, commits that expiry state, and raises `LeaseConflict("operation permit denied")` so a dead permit never stays ambiguously active.

Fourth, it re-locks the owning lease via `_locked_active_lease()`. If the lease has expired, been released, or been transferred since the permit was issued, `_locked_active_lease()` raises and the permit is denied immediately. Fifth, it checks that the owning session still exists and has `terminated_at is None`, preventing a terminated session from draining leftover permits. Sixth, it checks the SHA-256 `operation_hash`, the exact `resource_selector`, and finally `permit["fencing_epoch"] == lease["fencing_epoch"]`. Even if the same session re-claims the scope later under a higher [fencing epoch](https://kubernetes.io/docs/concepts/architecture/leases/), any permit minted under the earlier epoch fails that equality check.

**Historical source excerpt.** `packages/agent-control-plane/src/agent_control_plane/repository.py` at `aa0b19cd12df`, lines 2270–2323.

```python
    def consume_operation_permit(
        self, permit_id: UUID, operation_id: str, resource: ResourceSelector
    ) -> OperationPermit:
        """Atomically consume a fence directly before its protected side effect."""
        now = self._now()
        with self._transaction() as connection:
            permit = (
                connection.execute(
                    select(operation_permits)
                    .where(
                        operation_permits.c.id == permit_id,
                        *self._workspace_filter(operation_permits),
                    )
                    .with_for_update()
                )
                .mappings()
                .one_or_none()
            )
            if permit is None or permit["status"] != "active":
                raise LeaseConflict("operation permit denied")
            if permit["expires_at"] <= now:
                connection.execute(
                    update(operation_permits)
                    .where(
                        operation_permits.c.id == permit_id,
                        *self._workspace_filter(operation_permits),
                    )
                    .values(status="expired")
                )
                connection.commit()
                raise LeaseConflict("operation permit denied")
            try:
                lease = self._locked_active_lease(connection, permit["lease_id"])
            except LeaseConflict:
                raise LeaseConflict("operation permit denied") from None
            session = (
                connection.execute(
                    select(sessions).where(
                        sessions.c.id == lease["session_id"],
                        *self._workspace_filter(sessions),
                    )
                )
                .mappings()
                .one_or_none()
            )
            if (
                session is None
                or session["terminated_at"] is not None
                or permit["operation_hash"]
                != sha256(operation_id.encode("utf-8")).hexdigest()
                or permit["resource_selector"] != resource.value
                or permit["fencing_epoch"] != lease["fencing_epoch"]
            ):
                raise LeaseConflict("operation permit denied")
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Define consume_operation_permit taking the permit UUID, exact operation ID, and target resource selector.</li><li>Document that consumption happens atomically right before a protected side effect.</li><li>Capture the current UTC timestamp once for consistent expiry checks inside this transaction.</li><li>Open a database transaction so row locks and state updates stay atomic.</li><li>Begin selecting the target permit row.</li><li>Filter by the exact permit UUID and workspace/tenant boundary.</li><li>Acquire a PostgreSQL FOR UPDATE row lock so concurrent replays serialize cleanly.</li><li>Fail closed if the permit is missing or no longer active (already consumed, expired, or revoked).</li><li>Check whether the permit expiry timestamp has passed.</li><li>Persist status="expired" inside the database so the dead permit is recorded cleanly.</li><li>Commit the expiry transition before raising so the rollback does not undo it.</li><li>Raise a uniform LeaseConflict error so callers cannot probe why consumption failed.</li><li>Re-lock the owning lease and verify it is still active.</li><li>Convert any lease validation error into the same bounded operation permit denied response.</li><li>Load the owning session row inside the same workspace filter.</li><li>Verify the session exists and has not been terminated.</li><li>Verify the SHA-256 digest of operation_id matches the operation the permit was minted for.</li><li>Verify the resource selector matches the exact target resource.</li><li>Verify the permit fencing_epoch still equals the active lease fencing_epoch.</li><li>Deny consumption if any single check fails, preventing replay, stale-epoch writes, and cross-resource reuse.</li></ol></details>

Notice the uniform error message across every failure branch: `"operation permit denied"`. Just like `attach()` keeps `attach_intent_mismatch` sanitized, `consume_operation_permit()` avoids leaking whether a permit belonged to another workspace, expired, or failed an epoch check.

## Why MR !520 was honestly test-only

The second acceptance slice on 9 August set out to verify that entire lease reconnect lifecycle end to end in integration tests: heartbeat renewal before expiry, expiry fencing, release and approved-transfer invalidation, and safe re-claim under a fresh epoch.

It is easy to overstate a green merge request if you do not check what actually changed in the diff. Commit `aa0b19cd12df` (merged via MR !520 as `e4ce24786886`, squash `b65bad1b511c`) made **zero runtime code changes**. While running the acceptance suite, we hit a test-isolation defect: two permit lifecycle tests (`test_repository_operation_permit_is_single_use_and_workspace_scoped` and `test_repository_operation_permit_denies_stale_epoch_and_released_lease`) were importing `_seed` and `_token` directly from another test module (`test_agent_control_plane_repository`).

The fix replaced those cross-module test imports with a local, self-contained `_seed_permit_scope` helper inside `test_agent_control_plane_protected_mutations.py`. Every call generates a fresh UUID suffix so parallel or repeated runs cannot collide on owner identifiers, orchestration IDs, scope IDs, or session IDs. The underlying lease and fencing rules in `repository.py` were already sound and remained completely untouched.

**Historical source excerpt.** `packages/agent-control-plane/tests/test_agent_control_plane_protected_mutations.py` at `aa0b19cd12df`, lines 19–48.

```python
def _seed_permit_scope(repository):
    from agent_control_plane.contracts import (
        Effect,
        Orchestration,
        Principal,
        ResourceSelector,
        Session,
        TaskScope,
    )

    suffix = str(uuid4())
    owner_id = f"human:owner-{suffix}"
    orchestration_id, scope_id, session_id = uuid4(), uuid4(), uuid4()
    repository.create_principal(Principal(id=owner_id, kind="human"))
    repository.create_orchestration(
        Orchestration(id=orchestration_id, owner_principal_id=owner_id)
    )
    repository.create_scope(
        TaskScope(
            id=scope_id,
            orchestration_id=orchestration_id,
            owner_principal_id=owner_id,
            effects=frozenset({Effect.WRITE}),
            resources=(ResourceSelector(value="repo://workspace/rootweaver"),),
        )
    )
    repository.create_session(
        Session(id=session_id, principal_id=owner_id, orchestration_id=orchestration_id)
    )
    return scope_id, session_id, owner_id
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Define a self-contained helper that seeds the records needed for one permit lifecycle test.</li><li>Open local imports from agent_control_plane.contracts so this test module no longer depends on another test file.</li><li>Import the Effect enum for write authority.</li><li>Import the Orchestration model.</li><li>Import the Principal model.</li><li>Import the ResourceSelector model.</li><li>Import the Session model.</li><li>Import the TaskScope model.</li><li>Close the contract import list.</li><li>Generate a fresh random suffix so parallel or repeated tests never collide on owner IDs.</li><li>Build a unique human owner identifier.</li><li>Generate fresh identifiers for the orchestration, scope, and session records.</li><li>Persist the test principal in the repository.</li><li>Begin persisting the orchestration owned by that principal.</li><li>Attach the orchestration identifier and owner principal ID.</li><li>Close the orchestration creation call.</li><li>Begin persisting the task scope under that orchestration.</li><li>Start constructing TaskScope.</li><li>Assign the fresh scope identifier.</li><li>Link the scope to the orchestration.</li><li>Assign ownership to the test principal.</li><li>Grant only the WRITE effect needed by the permit tests.</li><li>Restrict the scope to one workspace resource selector.</li><li>Close the TaskScope model.</li><li>Close the create_scope call.</li><li>Begin persisting the test session bound to the owner and orchestration.</li><li>Create the Session record with fresh identifiers.</li><li>Close the create_session call.</li><li>Return the scope, session, and owner IDs for the calling test to acquire a lease.</li></ol></details>

Keeping runtime fixes and test-isolation fixes separate prevents false confidence when reading project history.

| Merge request | Commit | What actually changed | Recorded verification | Delivery status |
| --- | --- | --- | --- | --- |
| MR !519 | `ea0c5c50223b` (merge `0407cc163612`) | Runtime + regression test in `host_runner.py` and `test_agent_control_plane_host_runner.py` | 75 passed, 1 skipped; Ruff, format, pre-commit, pipeline `2742986590` | Source-only, default-off |
| MR !520 | `aa0b19cd12df` (merge `e4ce24786886`) | Test-only fixture isolation in `test_agent_control_plane_protected_mutations.py` | 4 lease lifecycle checks + 36 protected-mutation tests; pipeline `2745721807` | Test-only, default-off |

## What stayed unproved, practical lessons, and what comes next

The exact limits recorded in both 9 August implementation reports matter just as much as the green checks. Both slices were strictly source-level and default-off. The host-runner regression test ran against `FakeProcess` and `/bin/sh` stubs, not real Codex or Claude CLI binaries. No host daemon was started or modified, no PostgreSQL migration ran in production, no GitOps manifest changed, and no governed mutation was enabled.

There is also an explicit architectural limit worth stating plainly: `self._intents` lives strictly in process memory inside `HostLaunchRunner`. If the host daemon itself restarts while a detached child keeps running, this slice does not reconstruct the original `LaunchIntent` from disk or from the control plane. It fails closed with `unknown_session` rather than guessing what the orphaned process was allowed to do.

Finally, any live synthetic host canary still had to wait behind VW-1474 — Agent Control Plane application credential re exposure, which remained the active security and operational-admission gate before real host credentials could be exercised.

Three durable habits carried straight out of this pair of slices:

1. **Bind launch identity separately from PID liveness.** A live process ID proves something is running, not which provider, worktree, role, or permission profile authorised it. Comparing the full dumped model minus `mode` keeps future fields protected by default.
2. **Enforce identity and lease authority at separate boundaries.** Matching `LaunchIntent` in the host runner blocks cross-profile reattach; atomic `FOR UPDATE` permit consumption with `fencing_epoch` equality in PostgreSQL blocks stale permits after expiry, release, or transfer.
3. **Label test-only slices honestly.** Fixing a shared fixture import keeps tests reproducible, yet it does not change runtime authority rules or prove live host reconnect.

I directed the acceptance boundaries, operational gates, and review limits, while Codex handled the bounded implementation and test edits inside the repository.

Next, Episode 17 turns directly to the gate that stood in front of the live host canary: containing and rotating an application credential exposure, and proving the retired credential could no longer authenticate before traffic moved forward.

<details class="glossary" data-glossary><summary>Glossary and primary references</summary><label hidden data-search>Find a term <input type="search" aria-label="Search glossary"> <button type="button" data-clear>Clear</button></label><p role="status"></p><section class="term"><h3>Fencing epoch</h3><p>An incrementing generation number issued with each lease acquisition so operations carrying older authority can be rejected even if a process is still running.</p><a href="https://kubernetes.io/docs/concepts/architecture/leases/">Kubernetes Leases documentation</a></section><section class="term"><h3>Row-level lock (FOR UPDATE)</h3><p>A PostgreSQL SELECT lock that serializes concurrent transactions targeting the same row, preventing double consumption of a single-use operation permit.</p><a href="https://www.postgresql.org/docs/current/explicit-locking.html#LOCKING-ROWS">PostgreSQL explicit locking documentation</a></section><section class="term"><h3>Subprocess poll</h3><p>Checking whether a tracked child process has terminated without blocking; returning None means the process is still running.</p><a href="https://docs.python.org/3/library/subprocess.html#subprocess.Popen.poll">Python subprocess.Popen.poll reference</a></section><section class="term"><h3>Pydantic model_dump</h3><p>Converting a validated model instance to a plain dictionary, optionally excluding specific fields such as mode during equality checks.</p><a href="https://docs.pydantic.dev/latest/api/base_model/#pydantic.BaseModel.model_dump">Pydantic BaseModel.model_dump reference</a></section></details>
