---
title: "When a Lost Heartbeat Wasn't a Lost Lease"
description: "How Rootweaver split transient heartbeat partitions from crash jeopardy, moved concurrent status reads off the daemon event loop, and guarded competing HTTP 409 claims across macOS and Linux host canaries."
pubDatetime: "2026-08-31"
shippingDatetime: 2026-12-29T09:17:12Z
author: Ryan Duffy
episode: 18
draft: false
image: /images/blog/s6e18/hero.png
imageAlt: "From a timber-and-granite Nordic coastal signal balcony at dusk, the protagonist stands beside a brass pulse-relay desk holding a glowing amber glass token lantern while looking across a misty fjord toward a distant lit beacon tower."
series: "Season 6: Rootweaver"
---

*Engineering journal · 17–20 August 2026 (with 31 August follow-up)*

![From a timber-and-granite Nordic coastal signal balcony at dusk, the protagonist stands beside a brass pulse-relay desk holding a glowing amber glass token lantern while looking across a misty fjord toward a distant lit beacon tower.](/images/blog/s6e18/hero.png)

In Episode 17, we closed VW-1474 — Agent Control Plane application credential re exposure by rotating database passwords to v4, proving the old v3 login rejected, and pruning retired Secrets while preserving the active HMAC key. That lifted the security gate standing in front of live host work under VW-1393 — governed Codex hook outage exercise and VW-1394 — Governed Interactive Terminal Handoff, both part of VW-1378 — Current Agent Control-Plane Refresh.

Moving from mocked tests onto two real machines, a MacBook running a LaunchAgent and a Linux desktop running a systemd user service, sharpened a classic distributed-systems question. A host daemon has to stop protected mutations whenever it cannot confirm its authority. At the same time, it should not tear down a healthy lease or terminal just because a single renewal packet vanished or a second worker lost a race. Everything hinges on telling the difference between an unanswered request and a definitive refusal.

An archived 17 August control-plane contention alert rollup provides dated context for why host-side stability mattered during that week. That rollup confirms an alert was observed, though it does not by itself establish the root cause of any later fault discussed below. The concrete engineering evidence begins on 20 August with two targeted platform repairs and two bounded host canaries, followed by a 31 August dual-host contention admission pass.

<figure class="flow" id="s6e18-mechanism" aria-label="Mechanism diagram"><div class="flow-track"><div class="flow-node"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 3h14v18H5z M9 8h6 M9 12h6 M9 16h3"/></svg>Write crash marker</div><svg class="flow-arrow" aria-hidden="true" viewBox="0 0 76 20"><path d="M2 10H72"/><path class="arrowhead" d="M66 5l6 5-6 5"/></svg><div class="flow-node"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 12h4l3-7 4 14 2-7h3"/></svg>Authority call</div><svg class="flow-arrow" aria-hidden="true" viewBox="0 0 76 20"><path d="M2 10H72"/><path class="arrowhead" d="M66 5l6 5-6 5"/></svg><div class="flow-node"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 4v6 M12 10l-6 6 M12 10l6 6 M4 18h4 M16 18h4"/></svg>409 vs timeout split</div><svg class="flow-arrow" aria-hidden="true" viewBox="0 0 76 20"><path d="M2 10H72"/><path class="arrowhead" d="M66 5l6 5-6 5"/></svg><div class="flow-node"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 3l8 3v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6l8-3z M9 12l2 2 4-4"/></svg>Recover or fail closed</div></div><figcaption>Each remote authority call separates unresolved transport uncertainty from a completed HTTP 409 denial, keeping crash markers intact while any live lease remains held.</figcaption><button type="button" class="motion-button" data-flow-motion aria-pressed="false" hidden>Pause motion</button></figure>

<script is:inline src="/images/blog/s6e18/flow-motion.js"></script>

## Transient heartbeat partitions vs crash jeopardy

The daemon holds an opaque in-memory handle for every active lease. A heartbeat asks the private authority service to extend that grant before expiry, anchored by a monotonically increasing epoch (similar in spirit to [Kubernetes Leases](https://kubernetes.io/docs/concepts/architecture/leases/), though implemented strictly inside Rootweaver's own host contract). Before MR !523 (`ba90efc9d90d`, merged as `c3d4d9350cb3`), any heartbeat failure left the daemon without a clear way to reflect temporary connectivity loss separately from unrecoverable claim uncertainty.

In `packages/agent-control-plane/src/agent_control_plane/daemon.py` (inspected at commit `ba90efc9d90d`, lines 517–551), `_lease_operation()` introduces a dedicated `self._partitioned` flag. When `client.heartbeat()` raises, the daemon sets `self._partitioned = True` and re-raises without deleting the lease handle from `self._leases`. When a subsequent heartbeat on that same handle succeeds before expiry, `self._partitioned` resets to `False`. Meanwhile, release records the handle in a bounded 128-entry `self._revoked_handles` map, removes it from `self._leases`, cleans up governed artifacts, and unlinks the crash marker only when no live leases remain.

**Historical source excerpt.** `packages/agent-control-plane/src/agent_control_plane/daemon.py` at `ba90efc9d90d`, lines 517–551.

```python
    def _lease_operation(
        self, request: dict[str, Any], operation: str
    ) -> dict[str, Any]:
        lease = self._leases.get(str(request.get("handle")))
        if lease is None:
            raise RuntimeError("unknown_handle")
        payload = dict(
            request.get("payload", {}),
            session_id=lease["session_id"],
            token=lease["token"],
            epoch=lease["epoch"],
        )
        client = self._require_client()
        if operation == "heartbeat":
            try:
                result = client.heartbeat(lease["lease_id"], payload, request["key"])
            except Exception:
                self._partitioned = True
                raise
            self._partitioned = False
        elif operation == "validate":
            result = client.validate(lease["lease_id"], payload)
        else:
            result = client.release(lease["lease_id"], payload, request["key"])
            self._revoked_handles[str(request["handle"])] = {
                "principal_id": str(lease.get("principal_id", "")),
                "scope_id": str(lease["scope_id"]),
            }
            if len(self._revoked_handles) > 128:
                self._revoked_handles.pop(next(iter(self._revoked_handles)))
            del self._leases[str(request["handle"])]
            self._cleanup_governed_artifacts(str(request["handle"]))
            if not self._leases:
                self._marker_path.unlink(missing_ok=True)
        return {key: value for key, value in result.items() if key != "token"}
```

<details class="walkthrough"><summary>Explain this code line by line</summary>

1. Lines 517–522 look up the caller's opaque lease handle inside `self._leases` and fail immediately with `unknown_handle` if absent.
2. Lines 523–528 copy the request payload and inject the daemon-owned `session_id`, secret `token`, and fencing `epoch` so callers cannot forge lease credentials.
3. Line 529 calls `_require_client()`, which refuses operations if hard `self._jeopardy` is active or no client is configured, while remaining open when only `self._partitioned` is set.
4. Lines 530–536 wrap `client.heartbeat()` in a `try/except`: any failure flags `self._partitioned = True` and re-raises while preserving the lease handle in memory; a later successful renewal clears the flag.
5. Lines 537–538 forward `validate` calls straight to the authority service.
6. Lines 539–550 handle `release`: they notify the authority first, record the revoked handle metadata (capped at 128 entries FIFO), drop the handle from `self._leases`, clean up governed artifacts, and unlink `_marker_path` only when zero leases remain.
7. Line 551 strips the secret `token` before returning any authority response to the local caller.

</details>

Directly below, `_dispatch()` maps either `self._jeopardy` or `self._partitioned` to `"jeopardy"` on local status queries, so operators always see the degraded state honestly while heartbeat recovery remains possible. Crucially, stopping or restarting the daemon still wipes `self._leases` and resets `_partitioned`, leaving the crash marker on disk so a restart remains strictly fail-closed.

**Historical source excerpt.** `packages/agent-control-plane/src/agent_control_plane/daemon.py` at `ba90efc9d90d`, lines 827–845.

```python
    def _dispatch(
        self, request: dict[str, Any]
    ) -> dict[str, Any] | Awaitable[dict[str, Any]]:
        self._reap_governed_artifacts()
        operation = request.get("operation")
        if operation == "status":
            status = (
                "jeopardy"
                if self._jeopardy or self._partitioned
                else ("active" if self._leases else "idle")
            )
            local = {
                "status": status,
                "leases": len(self._leases),
            }
            if self._jeopardy or self._client is None:
                return local
            return dict(local, remote=self._client.status())
        if operation in {"identity", "memory-context"}:
```

<details class="walkthrough"><summary>Explain this code line by line</summary>

1. Lines 827–831 reap any exited governed artifacts before inspecting the requested daemon operation.
2. Lines 832–837 compute reported status: `"jeopardy"` if either hard `_jeopardy` or transient `_partitioned` is true; otherwise `"active"` when leases are held or `"idle"` when empty.
3. Lines 838–841 package the local summary containing only `status` and the integer `leases` count.
4. Lines 842–844 return immediately without calling the remote API when hard `_jeopardy` is set or no client exists; otherwise attach `remote=self._client.status()` (moved off the event loop in MR !524 immediately afterward).

</details>

One important evidence limit belongs right here: we deliberately did not inject a destructive live Tailscale or cluster partition during the 20 August host canary. The heartbeat timeout, recovery, and release cycle on a single handle was proved by the merged daemon and Unix-socket regression suite in MR !523 (pipeline `2777564330`), and a write attempted mid-timeout remained outside that focused test.

## Keeping read-only daemon status responsive

Notice line 844 above: originally, `self._client.status()` issued three sequential HTTP GETs directly on the daemon event loop with no explicit read timeout. MR !524 (`cd9a16fe30fd`, merged as `ba53b047f12b`) moved that remote fetch onto `asyncio.to_thread(client.status)` inside `_status_with_remote()` and updated `AgentControlClient.status()` to query all three read-only collections concurrently with a 15-second timeout each, leaving mutation deadlines untouched.

**Historical source excerpt.** `packages/agent-control-plane/src/agent_control_plane/client.py` at `cd9a16fe30fd`, lines 125–134.

```python
    def status(self) -> dict[str, list[dict[str, Any]]]:
        def read_collection(name: str) -> tuple[str, list[dict[str, Any]]]:
            response = self._client.get(
                f"/v1/{name}", timeout=STATUS_READ_TIMEOUT_SECONDS
            )
            response.raise_for_status()
            return name, response.json()["items"]

        with ThreadPoolExecutor(max_workers=len(_STATUS_COLLECTIONS)) as executor:
            return dict(executor.map(read_collection, _STATUS_COLLECTIONS))
```

<details class="walkthrough"><summary>Explain this code line by line</summary>

1. Lines 125–126 define `status()` and a per-collection helper returning `(name, items)`.
2. Lines 127–131 fetch `/v1/{name}` using `STATUS_READ_TIMEOUT_SECONDS` (`15.0` seconds), raise on HTTP errors, and extract the `"items"` list.
3. Lines 133–134 dispatch `orchestrations`, `scopes`, and `sessions` in parallel via a 3-worker `ThreadPoolExecutor` and return them as a single dictionary.

</details>

Before the 20 August canary ran, the responsive status call returned 20 orchestration rows, 19 scope rows, and the API's bounded 100-row session page in `0.401` seconds. That 100-row figure was a server page limit, not complete history. Five days later, on 25 August, UUID keyset pagination (MR !541 and GitOps MR !390) closed that gap, letting both hosts read all 41 orchestrations, 40 scopes, and 357 sessions.

## Two hosts, identical protected-main bytes

With MR !523 and MR !524 merged to protected `main` (`ba53b047f12b`), both machines were brought onto the exact same package bytes before running bounded, mutually exclusive write canaries. Installed `client.py` (`5253e234...`) and `daemon.py` (`6ea565b1...`) SHA-256 digests matched protected main on both macOS and Linux.

| Dimension | macOS host (`VW-1393` canary) | Linux desktop (`VW-1394` canary) |
| --- | --- | --- |
| Service manager | LaunchAgent `com.rootweaver.agent-control-plane` | systemd user unit `agent-control-plane.service` |
| Sandboxing / boundary | Owner-only config + `srw-------` Unix socket | `NoNewPrivileges`, `ProtectSystem=strict`, `ProtectHome=read-only`, `RuntimeDirectoryMode=0700`, `UMask=0077`, [`LoadCredential`](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html#Credentials) |
| Installed source | Detached protected `origin/main` at `ba53b047` | Wheel `51e234e5...` from `ba53b047`, verified on both hosts |
| Canary binding | `host:macbook` / `worktree:vw-1393-low-risk-live` | `host:desktop` / `worktree:vw-1393-desktop-low-risk-live` |
| Canary policy | Mutually exclusive synthetic / isolated-low-risk; `write` only; 3s auth / 5s host deadline | Same mutually exclusive policy and deadlines |
| Post-canary state | Both flags `false`, `idle`, 0 leases, clean logs | Both flags `false`, `idle`, 0 leases, clean journal |

![Inside the Nordic beacon room, the protagonist places a freshly minted brass receipt disc on a timber rack, releases a brass clamp lever, and tests a spent iron peg against a closed bronze shutter bar that refuses to lift.](/images/blog/s6e18/inline-01.png)

On both hosts, the synthetic and isolated-low-risk stages executed the same sequence: create one orchestration, root session, and scope; claim a 120-second lease; heartbeat and validate epoch 1; write one known proof file through the typed Codex sink; release the lease; and attempt a second write using the revoked local handle. Every revoked-handle attempt returned `protected_mutation_denied`. Both latest leases projected as `released` while both sessions remained open with no termination timestamp, proving that ending a grant does not kill the enclosing session.

Both reports also verified [compare-and-set (CAS)](https://kubernetes.io/docs/reference/using-api/api-concepts/#updates-to-existing-resources) revision fencing on the isolated scope. Pausing moved revision `1` to `2`. A follow-up request carrying stale expected revision `1` returned `HTTP 409`. Resuming against expected revision `2` produced revision `3` and `paused=false`. Sanitized log and systemd journal scans found zero bearer markers, token fields, canary filenames, or local mutation-root paths.

## Definitive 409 denial vs ambiguous response loss

Late August exposed a subtler contention bug. When a daemon already held one valid lease and a second worker session attempted a competing claim on the same scope, the authority returned `HTTP 409`. Previously, `_claim()` wrote the crash marker and set `self._jeopardy = True` before calling `client.claim()`, and had no special handler for a received `409`. Even though the server had definitively refused the second claim without granting any new lease, the local daemon stayed stuck in jeopardy.

Platform commit `8ece86401651` fixed that cleanly across `client.py` and `daemon.py`. First, `AgentControlClient._mutation()` maps `HTTP 409` specifically to `DefinitiveMutationDenied`, raising `from None` so raw HTTP context is not leaked.

**Historical source excerpt.** `packages/agent-control-plane/src/agent_control_plane/client.py` at `8ece86401651`, lines 19–42.

```python
class DefinitiveMutationDenied(RuntimeError):
    """The authority returned a completed, bounded mutation denial."""


class AgentControlClient:
    def __init__(self, base_url: str, bearer_token: str, workspace_id: UUID) -> None:
        self._client = httpx.Client(
            base_url=base_url,
            headers={
                "Authorization": f"Bearer {bearer_token}",
                "X-Agent-Control-Workspace": str(workspace_id),
            },
        )

    def _mutation(
        self, method: str, path: str, payload: dict[str, Any], key: str
    ) -> dict[str, Any]:
        response = self._client.request(
            method, path, json=payload, headers={"Idempotency-Key": key}
        )
        if getattr(response, "status_code", None) == 409:
            raise DefinitiveMutationDenied from None
        response.raise_for_status()
        return response.json()
```

<details class="walkthrough"><summary>Explain this code line by line</summary>

1. Lines 19–20 define `DefinitiveMutationDenied`, a typed exception signalling that the authority returned a completed refusal rather than dropping the connection.
2. Lines 23–31 initialise the `httpx.Client` with the daemon-held bearer token and workspace header.
3. Lines 33–38 send every mutation with an explicit `Idempotency-Key` header.
4. Lines 39–40 convert an `HTTP 409` response directly into `DefinitiveMutationDenied` using `raise ... from None` to strip noisy HTTP internals.
5. Lines 41–42 raise for any other non-2xx status (leaving ambiguity fail-closed) or return the parsed JSON body on success.

</details>

Inside `LocalLeaseDaemon._claim()` (`daemon.py` at `8ece86401651`, lines 530–575), the order of operations is deliberate: persist `jeopardy-on-claim\n` to disk and set `self._jeopardy = True` *before* network I/O, then catch only `DefinitiveMutationDenied`. That proves no remote lease was created by the competing call, clears `self._jeopardy`, and unlinks `_marker_path` only if `self._leases` is empty so a winning handle keeps its crash marker intact.

**Historical source excerpt.** `packages/agent-control-plane/src/agent_control_plane/daemon.py` at `8ece86401651`, lines 530–575.

```python
    def _claim(self, request: dict[str, Any]) -> dict[str, Any]:
        payload = dict(request["payload"])
        if "token" in payload:
            raise RuntimeError("token_not_accepted")
        client = self._require_client()
        # Principal identity comes solely from the daemon-held bearer at the
        # public API boundary.  Keep the caller's bounded identifier for local
        # denial metadata, but never forward it as a forgeable request field.
        principal_id = payload.pop("principal_id", None)
        token = urlsafe_b64encode(secrets.token_bytes(32)).decode("ascii").rstrip("=")
        payload["token"] = token
        # Persist jeopardy before network I/O: a remote grant followed by a
        # lost response is authority we cannot safely reconstruct or release.
        self._marker_path.write_text("jeopardy-on-claim\n", encoding="ascii")
        self._jeopardy = True
        try:
            result = client.claim(str(request["scope_id"]), payload, request["key"])
        except DefinitiveMutationDenied:
            # A received 409 proves that no new remote lease was granted.  Keep
            # the crash marker while another local handle still owns authority,
            # but do not disable that handle in the running daemon.
            self._jeopardy = False
            if not self._leases:
                self._marker_path.unlink(missing_ok=True)
            raise
        returned_token = result.pop("token")
        if returned_token != token:
            raise RuntimeError("unexpected_lease_token")
        # Bindings require an opaque identifier beginning with an alphanumeric
        # character; URL-safe entropy may otherwise begin with ``_`` or ``-``.
        handle = f"h-{secrets.token_urlsafe(24)}"
        self._leases[handle] = {
            "lease_id": result["id"],
            "session_id": request["payload"]["session_id"],
            "scope_id": str(request["scope_id"]),
            "principal_id": principal_id,
            "epoch": result["epoch"],
            "token": token,
        }
        self._jeopardy = False
        return {
            "handle": handle,
            "lease_id": result["id"],
            "epoch": result["epoch"],
            "expires_at": result.get("expires_at"),
        }
```

<details class="walkthrough"><summary>Explain this code line by line</summary>

1. Lines 530–534 copy the request payload, reject caller-supplied tokens, and obtain an active client via `_require_client()`.
2. Line 538 strips `principal_id` from the outbound payload so identity comes exclusively from the daemon's bearer token on the server side.
3. Lines 539–540 generate a fresh 32-byte URL-safe lease token locally and attach it to the claim request.
4. Lines 543–544 write `jeopardy-on-claim\n` to `_marker_path` and set `self._jeopardy = True` *before* crossing the network so a crash or lost reply after a remote grant fails closed.
5. Lines 545–546 call `client.claim()`.
6. Lines 547–554 catch `DefinitiveMutationDenied` (`HTTP 409`), reset `self._jeopardy = False`, remove `_marker_path` only if zero local leases are held, and re-raise the denial without disturbing any existing winning lease.
7. Lines 555–557 verify the server echoed the exact locally generated token, rejecting any mismatch with `unexpected_lease_token`.
8. Lines 560–568 mint a prefixed opaque handle (`h-...`), store the lease record in memory, and clear `self._jeopardy = False`.
9. Lines 570–575 return handle metadata without ever returning the raw lease token.

</details>

The compact **synthetic illustrative comparison** below puts all three fault shapes side by side.

| Fault shape (illustrative) | Did the server decide? | Local `_jeopardy` / `_partitioned` | Crash marker `_marker_path` | Existing winner handle |
| --- | --- | --- | --- | --- |
| Heartbeat timeout | Unknown (may have renewed) | `_partitioned = True` (`status: jeopardy`) | Kept intact | Retained for renewal before expiry |
| Claim response loss / 5xx | Unknown (may have granted) | `_jeopardy = True` (fail closed) | Kept on disk | Blocked until operator recovery |
| Competing claim `HTTP 409` | Yes (`DefinitiveMutationDenied`) | `_jeopardy = False` | Kept if `_leases` non-empty, else unlinked | Undisturbed; heartbeats and releases normally |

## Promoting the repair and proving dual-host contention (31 August)

Source fixes only count once the running hosts carry them. On 31 August, during follow-up admission alongside VW-1397 — Agent Control Runtime Default-Deny Promotion, live inspection found both macOS and Linux daemons still running an older `daemon.py` (`cc38e6cd...`) without the `DefinitiveMutationDenied` handler.

One wheel was built from exact protected-main commit `11f7e37f6f42` (wheel SHA-256 `10dbcf4a...`) and installed into both the macOS and Linux `uv` tools. After bounded restarts, both hosts reported `daemon.py` SHA-256 `5184b9a4...`, matching protected main byte-for-byte with unchanged LaunchAgent/systemd configs and both enforcement flags still `false`.

Each host then executed the identical 9-step contention canary with zero file mutations: register a root and competing worker session; create an isolated `write` scope; acquire epoch 1 with root; observe deterministic `operation_denied` on the worker's competing claim; verify daemon status stays `active` with one lease and its crash marker retained; heartbeat the winner; release the winner; verify `idle` with zero leases and no marker; and terminate both sessions cleanly.

There was one honest diagnostic false start on macOS. The first temporary probe script hit Python's default 64 KiB [Unix domain socket](https://docs.python.org/3/library/asyncio-stream.html#asyncio.start_unix_server) stream limit before any mutation occurred. After verifying the daemon was idle with zero leases, rerunning with the product's bounded larger frame passed cleanly.

## What stayed unproved, practical lessons, and what comes next

These historical canary records prove distinct boundaries and do not claim more than they tested:

- Neither the 20 August write canaries nor the 31 August contention trials launched a real Codex or Claude CLI process.
- Ordinary mutation enforcement, automatic consultation, push, Jira, vault, config, deployment, and external-message effects remained default-off behind separate admission gates.
- The transient heartbeat partition test ran in the merged daemon/UDS regression suite rather than by breaking live cluster connectivity during the canary.

Three practical lessons carried forward from these two weeks:

1. **Distinguish unanswered calls from definitive refusals.** A timeout leaves authority unknown and must stay guarded; an authoritative `HTTP 409` proves no new lease was granted and must not strand a healthy winner.
2. **Persist crash markers before network I/O, and unlink conditionally.** Write `jeopardy-on-claim` before calling the remote API, and only remove it when the local lease table is genuinely empty.
3. **Verify installed host bytes before running live canaries.** Both 20 August and 31 August caught older packages lingering on operator hosts after source fixes had already landed on `main`.

I directed the admission boundaries, default-off rollback policy, and dual-host acceptance gates, while Codex implemented the daemon/client repairs, wheel promotions, and canary reports.

Next, Episode 19 opens a real interactive terminal across this host boundary, adding project trust checks and governed Code Mode where an open window stays live even as authority shifts underneath it.

<details class="glossary" data-glossary><summary>Glossary and primary references</summary><label hidden data-search>Find a term <input type="search" aria-label="Search glossary"> <button type="button" data-clear>Clear</button></label><p role="status"></p><section class="term"><h3>Lease</h3><p>A time-bounded grant of authority that must be renewed via heartbeat before expiry.</p><a href="https://kubernetes.io/docs/concepts/architecture/leases/">Kubernetes Leases documentation</a></section><section class="term"><h3>Fencing epoch</h3><p>A monotonically increasing generation number distinguishing successive grants on the same scope.</p><a href="https://kubernetes.io/docs/concepts/architecture/leases/">Kubernetes coordination concepts</a></section><section class="term"><h3>Compare-and-set (CAS)</h3><p>An update accepted only when the resource version matches the caller's expected revision, rejecting stale writes with HTTP 409.</p><a href="https://kubernetes.io/docs/reference/using-api/api-concepts/#updates-to-existing-resources">Kubernetes API resource updates</a></section><section class="term"><h3>Unix domain socket</h3><p>A local filesystem-scoped IPC endpoint protected by owner-only permissions (0600) so bearer credentials never leave the daemon process.</p><a href="https://docs.python.org/3/library/asyncio-stream.html#asyncio.start_unix_server">Python asyncio Unix socket streams</a></section><section class="term"><h3>systemd LoadCredential</h3><p>A service directive that delivers secret material through an isolated read-only runtime credential file without exposing it in environment variables or logs.</p><a href="https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html#Credentials">systemd.exec Credentials reference</a></section></details>
