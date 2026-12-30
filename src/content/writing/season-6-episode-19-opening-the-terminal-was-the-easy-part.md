---
title: "Opening the Terminal Was the Easy Part"
description: "How Rootweaver separated interactive terminal lifetime from lease authority across six merge requests—fixing dotted project-trust overrides, unifying file:// FastMCP schemas, rejecting denied heartbeat JSON, and surviving a 48-second Tailscale outage on the same open TUI."
pubDatetime: "2026-08-24"
shippingDatetime: 2026-12-30T11:52:38Z
author: Ryan Duffy
episode: 19
draft: false
image: /images/blog/s6e19/hero.png
imageAlt: "Inside an elevated glass-walled Victorian railway signal box overlooking rain-slicked twilight tracks, the protagonist stands by an open sash window beside iron interlocking levers, holding a glowing amber brass staff token while looking down at a waiting dark-green railcar."
series: "Season 6: Rootweaver"
---

*Engineering journal · 21–24 August 2026*

![Inside an elevated glass-walled Victorian railway signal box overlooking rain-slicked twilight tracks, the protagonist stands by an open sash window beside iron interlocking levers, holding a glowing amber brass staff token while looking down at a waiting dark-green railcar.](/images/blog/s6e19/hero.png)

In Episode 18, two live host daemons proved transient heartbeat partitioning, non-blocking status reads, and competing `HTTP 409` claim handling across macOS and Linux under VW-1393 — governed Codex hook outage exercise and VW-1394 — Governed Interactive Terminal Handoff, both part of VW-1378 — Current Agent Control-Plane Refresh. Neither canary launched a real interactive agent terminal.

Opening a Codex terminal window turned out to be the easy part. I wanted to stay inside a normal interactive terminal while forcing every protected file or Git change through Rootweaver's governed authority boundary. Getting that to hold across trust prompts, Code Mode, daemon restarts, and real Tailscale drops took six merge requests (`!525`, `!526`, `!527`, `!528`, `!529`, and `!531`) and a six-session live fault matrix between 21 and 24 August. (The later 24–25 August mailbox delivery, checkpoint recovery, and session termination work is documented separately in a later episode.)

<figure class="flow" id="s6e19-mechanism" aria-label="Mechanism diagram"><div class="flow-track"><div class="flow-node"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 3h14v18H5z M9 8h6 M9 12h6 M9 16h3"/></svg>Prepare &amp; fence launch</div><svg class="flow-arrow" aria-hidden="true" viewBox="0 0 76 20"><path d="M2 10H72"/><path class="arrowhead" d="M66 5l6 5-6 5"/></svg><div class="flow-node"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 3l8 3v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6l8-3z M9 12l2 2 4-4"/></svg>Attest config &amp; MCP</div><svg class="flow-arrow" aria-hidden="true" viewBox="0 0 76 20"><path d="M2 10H72"/><path class="arrowhead" d="M66 5l6 5-6 5"/></svg><div class="flow-node"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 12h4l3-7 4 14 2-7h3"/></svg>Foreground TUI &amp; heartbeat</div><svg class="flow-arrow" aria-hidden="true" viewBox="0 0 76 20"><path d="M2 10H72"/><path class="arrowhead" d="M66 5l6 5-6 5"/></svg><div class="flow-node"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 6h16v12H4z M8 10l2 2-2 2 M12 14h4"/></svg>Governed patch &amp; finish</div></div><figcaption>The terminal supervisor hands interactive streams directly to the foreground provider while fencing launch generations, attesting effective configuration and MCP schemas before turn one, and keeping lease heartbeats separate from child exit.</figcaption><button type="button" class="motion-button" data-flow-motion aria-pressed="false" hidden>Pause motion</button></figure>

<script is:inline src="/images/blog/s6e19/flow-motion.js"></script>

## Separating terminal lifetime from lease authority (MR !525, 21 August)

The new `agent-control-plane-terminal` entry point requires interactive `stdin`, `stdout`, and `stderr`. It consumes an owner-only handoff request file using ancestor permission checks, no-follow open, and directory-descriptor-anchored unlink, then runs the provider as a foreground child with `shell=False` via [Python's subprocess interface](https://docs.python.org/3/library/subprocess.html).

Meanwhile, the local daemon keeps prepare, heartbeat, and finish operations behind the owner-only Unix socket. That split keeps terminal lifetime separate from authority lifetime: if connectivity drops, the open window stays available for inspection while protected writes fail closed. Claude remained restricted to a read-only profile (`--safe-mode`, `plan`, `Read,Glob,Grep`, with `Write`, `Edit`, and `Bash` disallowed).

Two transport details earned dedicated tests early. A synthetic first-response `ConnectionResetError` initially broke prepare after one try; the fix made prepare idempotent with a three-attempt retry cap, returning `daemon_request_unavailable` on exhaustion. Each preparation also mints a unique `launch_id`. Consider a **synthetic illustrative example**: suppose you close terminal launch A just as replacement launch B opens inside the same session. Launch A's delayed finish message carries `launch_id: A`, so the daemon records A's exit code and removes only A's artifacts without touching B's running state or releasing the shared authority lease.

The first MR !525 CI pipeline (`2778027458`) delivered a useful reminder that green tests and coverage gates answer different questions. All 421 Postgres-backed tests passed, yet the pipeline failed its 90% aggregate coverage gate at 88.72% because `terminal_launch.py` had 71 uncovered statements. Commit `99f47ecc` added focused behavior tests covering child cleanup, malformed frames, and retry edges, bringing `terminal_launch.py` to 223/223 statements. Replacement pipeline `2778047709` passed in 742 seconds and merged as `c6fe9eef7`.

**Historical source excerpt.** `packages/agent-control-plane/src/agent_control_plane/terminal_launch.py` at `4c8b3d9ec` (MR !525), lines 165–200.

```python
def _finish_terminal_handoff(
    socket_path: Path,
    *,
    handle: str,
    session_id: UUID,
    launch_id: UUID | None,
    exit_code: int,
    request_fn: RequestFunction,
    attempts: int,
    retry_delay_seconds: float,
    request_timeout_seconds: float,
) -> bool:
    if launch_id is None:
        return False
    request = {
        "operation": "launch-governed-finished",
        "handle": handle,
        "session_id": str(session_id),
        "launch_id": str(launch_id),
        "exit_code": exit_code,
    }
    for attempt in range(attempts):
        try:
            response = asyncio.run(
                asyncio.wait_for(
                    request_fn(socket_path, request),
                    timeout=request_timeout_seconds,
                )
            )
            if response == {"status": "finished"}:
                return True
        except Exception:
            pass
        if attempt + 1 < attempts and retry_delay_seconds:
            time.sleep(retry_delay_seconds)
    return False
```

<details class="walkthrough"><summary>Explain this code line by line</summary>

1. Lines 165–176 define `_finish_terminal_handoff()` with keyword-only handle, session, optional `launch_id`, exit code, injected request transport, retry count, delay, and per-call timeout.
2. Lines 177–178 return `False` immediately when no `launch_id` exists, because finish refuses to send an unfenced teardown without a launch generation.
3. Lines 179–185 build the `launch-governed-finished` request payload binding `handle`, `session_id`, `launch_id`, and `exit_code` together.
4. Lines 186–195 loop up to `attempts` times, wrapping each async socket call in `asyncio.wait_for()` and returning `True` only on the exact acknowledgement `{"status": "finished"}`.
5. Lines 196–199 catch transient exceptions and pause briefly between attempts, returning `False` on line 200 if all retries fail so the caller can report unconfirmed finish instead of silently assuming cleanup completed.

</details>

## Why a trust prompt caught a dotted-key parsing bug (MR !526, 21 August)

After installing the exact protected-main wheel from MR !525 on the Mac, the first tracked real-terminal canary acquired epoch 1 and launched Codex 0.148.0 on an actual TTY. It stopped at the directory-trust screen. I had the run deliberately select `No, quit`. Accepting trust would have bypassed the governed profile we were testing. That run finished with zero model turns, zero tool calls, zero mutations, and clean lease release.

Inspecting the generated launch arguments revealed a subtle CLI parsing mismatch. Codex splits dotted `--config` override keys literally on `.`, so `projects."<worktree>".trust_level = "untrusted"` created a key containing literal quote characters while leaving the actual worktree's trust undecided.

MR !526 (`cd95a7763`, merged as `b2d77ec88`) replaced the dotted string with a [TOML](https://toml.io/en/) inline `projects` table and added a no-model Codex 0.148.0 `app-server` `config/read` preflight. Before spawning a TUI, the supervisor now attests that the resolved effective profile enforces `approval_policy = "never"`, `sandbox_mode = "read-only"`, `web_search = "disabled"`, explicit `trust_level = "untrusted"` for the canonical worktree, and exactly one enabled governed MCP server. The local trust-fix gate passed 137 tests with one platform skip, and the real no-model attestation confirmed the exact resolved table.

**Historical source excerpt.** `packages/agent-control-plane/src/agent_control_plane/provider_profiles.py` at `cd95a7763` (MR !526), lines 200–239.

```python
    isolation: list[str] = ["--strict-config"]
    for feature in _CODEX_DISABLED_FEATURES:
        isolation.extend(("--disable", feature))
    # CLI overrides have higher precedence than user trust declarations. This
    # preserves native auth/session state while making Codex skip every
    # project-scoped .codex layer, including MCP servers, hooks, and rules.
    isolation.extend(
        (
            "--config",
            (
                "projects = { "
                f'{json.dumps(str(worktree))} = {{ trust_level = "untrusted" }}'
                " }"
            ),
        )
    )
    user_config, project_config = _codex_config_contents(environment, worktree)
    configured_server_names = _configured_mcp_servers(
        user_config, error_code="unsafe_codex_configuration"
    )
    for server_name in sorted(configured_server_names):
        if not _CODEX_CONFIG_KEY.fullmatch(server_name):
            raise RuntimeError("unsafe_codex_configuration")
        isolation.extend(("--config", f"mcp_servers.{server_name}.enabled = false"))
    rendered = (
        *isolation,
        "--config",
        f"{key}.command = {json.dumps(_MCP_COMMAND)}",
        "--config",
        f"{key}.args = {json.dumps(arguments)}",
        "--config",
        f"{key}.required = true",
        "--config",
        f"{key}.enabled = true",
        "--config",
        f'{key}.default_tools_approval_mode = "approve"',
        "--config",
        f"{key}.enabled_tools = {json.dumps(_MCP_TOOLS)}",
    )
    return rendered, _codex_config_content_fingerprint(user_config, project_config)
```

<details class="walkthrough"><summary>Explain this code line by line</summary>

1. Lines 200–202 start with `--strict-config` and append `--disable <feature>` for every feature in `_CODEX_DISABLED_FEATURES` so native risk surfaces stay off.
2. Lines 206–215 emit the inline TOML `projects` table with JSON-quoted worktree path and `trust_level = "untrusted"`, overriding user trust settings without writing to disk.
3. Lines 216–223 read user and project config contents, validate every configured MCP server name against `_CODEX_CONFIG_KEY`, and explicitly disable each one so user MCPs cannot sneak into the governed run.
4. Lines 224–238 attach only the single governed MCP server command, args, `required = true`, `enabled = true`, `default_tools_approval_mode = "approve"`, and the exact four-tool allowlist `_MCP_TOOLS`.
5. Line 239 returns both the rendered CLI argument tuple and a content fingerprint so the supervisor can recheck before spawning that neither config file changed mid-flight.

</details>

## Code Mode, canonical `file://` leases, and a chronology correction (MR !527, 22 August)

Fixing trust onboarding opened the real terminal cleanly, and immediately surfaced two new boundaries in sequence.

| Historical trial (21–22 Aug) | Last checkpoint crossed | Outcome and evidence limit |
| --- | --- | --- |
| Trial 1 (post-MR !525) | Directory-trust prompt | Deliberately exited `No, quit`; zero turns, zero writes, clean release. |
| Trial 2 (post-MR !526) | Governed tool call attempt | Failed with `code-mode host is disabled`; lease released, no write. |
| Trial 3 (`code_mode_host` enabled) | Governed `patch_file` validation | Model sent `workspace://CANARY.md`; typed mapper rejected before daemon authority, hash unchanged. |
| Trial 4 (pre-promotion TUI) | Open terminal without trust prompt | No inference reply or tool call; interrupted with exit 0 and release. **Chronology note:** ended `06:25:18Z`, 42 minutes before wheel `140961cf` was installed at `07:08:06Z`, so it proves cleanup only for the earlier build. |

Trial 2 showed why launching an [MCP](https://modelcontextprotocol.io/specification/) server is not enough on its own. GPT-5.6 routes nested governed tool calls through Codex's Code Mode `exec` surface, which was disabled along with the rest of the default feature list. Enabling `code_mode_host` alone kept the read-only sandbox, `approval_policy = "never"`, and single governed MCP allowlist intact.

Trial 3 proved the value of a typed resource contract. Even though the model could see `patch_file`, it invented `workspace://CANARY.md`. Worse, the underlying policy had allowed both `"file"` and `"patch"` resource kinds for `Effect.WRITE`, meaning two different spellings for the same file could theoretically lease different names. MR !527 (`cd8bce801`, merged as `140961cf3`) collapsed `Effect.WRITE` to `frozenset({"file"})`, constrained FastMCP tool signatures with Pydantic patterns and descriptions using unpadded [RFC 4648 base64url](https://datatracker.ietf.org/doc/html/rfc4648#section-5) complete file bytes, and added an explicit owner-configured policy for primary-group-writable checkouts (`0775` root, `0644` file) so normal Rootweaver worktrees work without `sudo`.

A **synthetic illustrative payload** shows the difference between what Trial 3 sent and what the typed contract accepts:

- **Rejected:** `{"resource": "workspace://CANARY.md", "content_b64": "<diff>", ...}` fails Pydantic pattern validation inside the MCP server before touching the daemon socket or acquiring a permit.
- **Accepted:** `{"resource": "file://CANARY.md", "content_b64": "aGVsbG8K", "worktree": "<opaque-id>", "branch": "main", "operation_id": "<stable-id>"}` resolves to the canonical `file://` lease domain, carrying the complete final file bytes (`hello\n` in unpadded base64url).

Directly after MR !527, a bounded MCP-to-daemon `patch_file` call against a disposable `0775`/`0644` Git repository (3-second permit budget, 5-second host deadline) mutated `CANARY.md` from SHA-256 `6f014cab...` to `59bfd860...`, released the lease, and returned the daemon to `idle`.

**Historical source excerpt.** `packages/agent-control-plane/src/agent_control_plane/governed_mcp_server.py` at `cd8bce801` (MR !527), lines 25–52.

```python
FileResource = Annotated[
    str,
    Field(
        pattern=r"^file://[^/\s][^\s]*$",
        description=(
            "Canonical file selector relative to the governed worktree, "
            "for example file://CANARY.md or file://src/app.py."
        ),
    ),
]
GitResource = Annotated[
    str,
    Field(
        pattern=r"^git://[^/\s][^\s]*$",
        description=(
            "Canonical repository selector, for example git://workspace/repository."
        ),
    ),
]
ContentBase64Url = Annotated[
    str,
    Field(
        description=(
            "Unpadded base64url bytes containing the complete resulting file "
            "content. This is not a diff or patch program."
        )
    ),
]
```

<details class="walkthrough"><summary>Explain this code line by line</summary>

1. Lines 25–34 define `FileResource` as an annotated string constrained by `^file://[^/\s][^\s]*$`, rejecting leading slashes, whitespace, and alternate schemes like `workspace://` or `patch://` right in the schema exposed to the model.
2. Lines 35–43 define `GitResource` with the matching `^git://[^/\s][^\s]*$` constraint for governed commit and push operations.
3. Lines 44–52 define `ContentBase64Url` and document directly inside the FastMCP schema description that the payload carries unpadded base64url of the complete resulting file bytes rather than a diff or patch script.

</details>

![On a wet elevated iron railway signal gantry at dusk, the protagonist holds a rain-beaded brass lantern close to a frosted-glass semaphore housing to inspect a dark-red internal shutter behind the glass rather than trusting the foggy glow from afar.](/images/blog/s6e19/inline-01.png)

## Self-attestation, denied heartbeat receipts, and the six-session fault matrix (MR !528 & !529, 22–23 August)

MR !528 (`03e9f79f` and fixture fix `fd302352`, pipeline `2782151944` green across 23 jobs, merged as `ddb0835a2`) closed the remaining gap between what the wrapper assumed and what the installed MCP binary actually supported. Before any Codex turn starts, the terminal supervisor now asks the exact configured executable to self-attest `{"version":1,"patch_resource_kind":"file","content_mode":"complete","worktree_mode":"opaque"}`. A missing, stale, or mismatched binary fails closed. The same MR added a coherent full-debug gate (`governed_test_debug=true` matching `--debug`, emitting content-free JSON lifecycle events) and an opt-in `--test-timeout-seconds` cap (max 900 seconds, returning `124` with fenced cleanup).

That full-debug telemetry immediately paid for itself across two full-debug runs and four follow-up fault sessions. When Session 4 restarted the local daemon while the Codex TUI stayed open, the memory-only lease vanished, the daemon entered jeopardy, and the write was correctly refused with the file hash untouched. Yet the supervisor log still printed `heartbeat_succeeded`. It had treated any syntactically valid JSON reply, including `operation_denied`, as proof of renewal.

MR !529 (`21ad6827b`, pipeline `2783042564` green across 23 jobs, merged as `436b24e03`, wheel SHA-256 `1d050b01...`) fixed that telemetry defect with an eleven-line receipt validator.

**Historical source excerpt.** `packages/agent-control-plane/src/agent_control_plane/terminal_launch.py` at `436b24e03` (MR !529), lines 62–72.

```python
def _require_heartbeat_receipt(response: dict[str, Any]) -> None:
    """Reject bounded daemon denials and malformed remote heartbeat receipts."""
    lease_id = response.get("id")
    epoch = response.get("epoch")
    if (
        not isinstance(lease_id, str)
        or not lease_id
        or type(epoch) is not int
        or epoch < 1
    ):
        raise RuntimeError("heartbeat_unconfirmed")
```

<details class="walkthrough"><summary>Explain this code line by line</summary>

1. Lines 62–63 define `_require_heartbeat_receipt()`, explicitly rejecting bounded daemon denials and malformed receipts rather than trusting HTTP/JSON parse success alone.
2. Lines 64–65 pull `id` and `epoch` from the parsed daemon response dictionary.
3. Lines 66–71 reject the receipt if `id` is missing, not a string, or empty, or if `epoch` is not strictly an `int` (excluding Python `bool`, since `isinstance(True, int)` is `True`!) or is less than 1.
4. Line 72 raises `RuntimeError("heartbeat_unconfirmed")` whenever any invariant fails so telemetry and recovery logic treat the renewal as unconfirmed.

</details>

With the exact `436b24e03` wheel installed on the Mac (`terminal_launch.py` SHA-256 `9b499638...`), all six tracked sessions produced clean, distinct evidence:

| Live run (22–23 Aug) | Fault or condition exercised | Result and exact boundary observed |
| --- | --- | --- |
| Full-debug 1 | Codex 0.148.0 upgrade prompt | Hit 90s ceiling (exit `124`); zero writes, lease released, runtime not upgraded. |
| Full-debug 2 | Prompt submitted cleanly | Governed `patch_file` succeeded (`2cdecdab...` → `72d2cbb2...`), then hit 90s ceiling (exit `124`) composing final text; finished and released cleanly. |
| Session 3 | Normal interactive run | Governed patch succeeded (`fde1f29d...` → `c2d5186f...`), natural exit code `0`, finish confirmed, lease released. |
| Session 4 | Local daemon restarted mid-TUI | Daemon entered jeopardy, write denied, hash unchanged; exposed the JSON denial telemetry bug fixed in MR !529. |
| Session 5 | Epoch 2 TTL exceeded offline | Heartbeats failed during Tailscale outage; unchanged file and denied release proved expiry fences stale authority. |
| Session 6 | Epoch 3, 48s Tailscale drop inside 120s TTL | Heartbeat 1 OK, heartbeat 2 failed offline, heartbeats 3+ recovered after 48s; same open TUI patched `fde1f29d...` → `347b24fa...`, exited `0`, and released without reacquire. |

## Normalizing Code Mode discovery and Linux parity (MR !531, 23–24 August)

Session 6 also captured two local provider-side invocation errors before the successful patch: an undefined shorthand wrapper and a malformed JavaScript literal. Neither reached the daemon or touched disk, and the third and final permitted attempt discovered the normalized tool name via `ALL_TOOLS` and succeeded.

MR !531 (`8bde6321e`, merged as `a5216fda8`) turned that workaround into explicit contract guidance inside `_CODEX_GOVERNED_INSTRUCTIONS`, pointing Code Mode straight at `mcp__agent_control_plane_governed__patch_file` without widening the four-tool allowlist.

**Historical source excerpt.** `packages/agent-control-plane/src/agent_control_plane/provider_profiles.py` at `8bde6321e` (MR !531), lines 20–59.

```python
_MCP_SERVER_NAME = "agent-control-plane-governed"
_MCP_COMMAND = str(Path(sys.executable).with_name("agent-control-plane-governed-mcp"))
_MCP_TOOLS = ("write_file", "patch_file", "git_commit", "git_push")
_CODEX_PATCH_TOOL_NAME = f"mcp__{_MCP_SERVER_NAME.replace('-', '_')}__patch_file"
_CODEX_REQUIRED_FEATURES = ("code_mode_host",)
_CODEX_DISABLED_FEATURES = (
    "apps",
    "auth_elicitation",
    "browser_use",
    "browser_use_external",
    "browser_use_full_cdp_access",
    "chronicle",
    "code_mode",
    "computer_use",
    "enable_mcp_apps",
    "external_agent_memory_import",
    "external_migration",
    "hooks",
    "image_generation",
    "in_app_browser",
    "in_app_updates",
    "memories",
    "multi_agent",
    "multi_agent_v2",
    "plugin_sharing",
    "plugins",
    "recommended_plugins",
    "remote_plugin",
    "request_permissions_tool",
)
_CODEX_CONFIG_KEY = re.compile(r"^[A-Za-z0-9_-]+$")
_CODEX_GOVERNED_INSTRUCTIONS = """Governed mutation contract:
- Use only agent-control-plane-governed tools for file or Git mutations.
- In Code Mode, discover the normalized patch tool with `const entry = ALL_TOOLS.find(x => x.name === \"{patch_tool_name}\");`. If no entry exists, stop. Call `tools[entry.name]` with the typed argument object. Never call tools.patch_file or another unqualified shorthand.
- For write_file and patch_file use resource=\"file://<relative-path>\".
- content_b64 is unpadded base64url of the complete final file bytes, never a diff.
- Use the exact opaque worktree value {worktree_ref}; use the current branch.
- Keep one stable operation_id for retries of one intended mutation.
- Stop after three failed attempts. Do not inspect local control-plane files, credentials, session state, or guess alternate selectors after a validation failure.
"""
```

<details class="walkthrough"><summary>Explain this code line by line</summary>

1. Lines 20–23 define the MCP server name, executable path resolved beside `sys.executable`, the exact four allowed tools, and the normalized Code Mode identifier `mcp__agent_control_plane_governed__patch_file`.
2. Line 24 pins `_CODEX_REQUIRED_FEATURES` to `("code_mode_host",)` while lines 25–49 enumerate 23 disabled features including `browser_use`, `hooks`, `memories`, `multi_agent`, and `plugins`.
3. Line 50 restricts user MCP server keys to ASCII identifier characters before interpolation into `--config`.
4. Lines 51–59 embed the provider-visible mutation contract directly in `developer_instructions`: look up the normalized tool name in `ALL_TOOLS`, stop if missing, never use unqualified shorthand, use `file://` with unpadded base64url complete bytes and the exact opaque worktree reference, reuse one `operation_id`, and stop after three failed attempts.

</details>

To verify host parity, the Linux desktop received the identical protected-main wheel (`1d050b01...`) with its prior wheel retained for rollback. Under temporary isolated enforcement, its real systemd user daemon issued a permit, executed the canary write (`executed=true`, `released=true`, content SHA-256 `53c64cab...`, socket mode `srw-------`), and then restored the original default-off configuration (`7a442518...`). Both Mac and Linux finished idle with zero leases.

## What stayed unproved, practical lessons, and what comes next

These historical records stay explicit about what they did not prove:

- A live Linux Codex or Claude interactive TUI was not attempted because that desktop had neither provider executable nor provider authentication; credentials were never copied from the Mac.
- Claude remained a source-verified read-only profile (`Read`, `Glob`, `Grep`, `plan` mode); no live Claude canary or mutation admission occurred.
- Ordinary-session activation, automatic consultation, and ownership transfer remained default-off behind separate gates.
- The 24–25 August continuation (mailbox delivery, explicit acknowledgement, safe-boundary injection, and fenced session termination) is covered separately so this episode stays focused on the terminal handoff and fault matrix.

Three practical lessons stayed with me from this week:

1. **Separate every checkpoint on the path.** Process start, trust configuration, tool schema validation, dispatched effect, heartbeat receipt, process exit code, and lease release are seven distinct facts. A green `exit 0` or parseable JSON string never proves the others.
2. **Test real faults, not just clean happy paths.** Restarting the daemon exposed a false-positive telemetry bug; exceeding TTL proved expiry; reconnecting at 48 seconds inside a 120-second lease proved live recovery without reacquire.
3. **Keep chronology honest when builds overlap trials.** Catching the 42-minute gap between Trial 4 (`06:25:18Z`) and wheel `140961cf` installation (`07:08:06Z`) prevented over-claiming what that run actually verified.

I set the terminal admission boundaries, trust-prompt abort rule, default-off rollback policy, and live fault matrix, while Codex implemented the supervisor/MCP repairs, coverage additions, CI runs, wheel promotions, and canary reports.

Next, Episode 20 carries the same allow-versus-deny verification habit into a Kubernetes training namespace under VW-1492 — CKA Lab Environment, proving both that a learner can complete real lab tasks and that neighbouring cluster boundaries stay refused.

<details class="glossary" data-glossary><summary>Glossary and primary references</summary><label hidden data-search>Find a term <input type="search" aria-label="Search glossary"> <button type="button" data-clear>Clear</button></label><p role="status"></p><section class="term"><h3>Terminal supervisor</h3><p>A foreground wrapper process that passes interactive TTY streams directly to a child executable while managing prepare, heartbeat, and fenced finish calls separately.</p><a href="https://docs.python.org/3/library/subprocess.html">Python subprocess documentation</a></section><section class="term"><h3>Lease epoch</h3><p>A monotonically increasing integer distinguishing successive authority grants on the same resource scope so stale grants cannot override newer ones.</p><a href="https://kubernetes.io/docs/concepts/architecture/leases/">Kubernetes Leases documentation</a></section><section class="term"><h3>Model Context Protocol (MCP)</h3><p>An open protocol exposing typed, bounded tools and resources between an external host service and a model client.</p><a href="https://modelcontextprotocol.io/specification/">MCP specification</a></section><section class="term"><h3>TOML inline table</h3><p>A single-line curly-brace mapping syntax used here so Codex parses paths containing dots and slashes as literal table keys instead of splitting them.</p><a href="https://toml.io/en/">TOML v1.0 specification</a></section><section class="term"><h3>Base64url encoding</h3><p>A URL- and filename-safe binary-to-text encoding (RFC 4648 Section 5) used without trailing padding to carry complete resulting file bytes inside JSON tool calls.</p><a href="https://datatracker.ietf.org/doc/html/rfc4648#section-5">RFC 4648 Section 5</a></section></details>
