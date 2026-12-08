---
title: "Off Needed a Fast Path"
description: "Why disabled Codex hooks still tripped a one-second timeout, and how a POSIX shell gate, a three-second enabled budget, and a managed-entry matcher kept disabled runs under 25 ms."
pubDatetime: "2026-08-05"
shippingDatetime: 2026-12-09T08:30:00Z
author: Ryan Duffy
episode: 6
draft: false
image: /images/blog/s6e06/hero.png
imageAlt: "On a sunny timber catwalk outside an alpine pine-and-granite hydroelectric sluice house beside rushing turquoise glacial water, the protagonist pulls an exterior red mechanical bypass lever."
series: "Season 6: Rootweaver"
---

*Engineering journal · 5 August 2026*

![On a sunny timber catwalk outside an alpine pine-and-granite hydroelectric sluice house beside rushing turquoise glacial water, the protagonist pulls an exterior red mechanical bypass lever.](/images/blog/s6e06/hero.png)

I had turned off both shadow capture and mutation enforcement on the MacBook. Codex still surfaced hook failure popups during ordinary work. The feature flags were not broken inside the Python hook itself; the problem was everything that happened before Python ever read them. Every lifecycle event launched a fresh Python process under a one-second timeout, even when the only thing that process would do was read its flags and exit.

Fixing that popup noise became VW-1471 — Agent Control Plane disabled hook fast path. I wanted the disabled path to stay silent without weakening the enabled path or wiping out unrelated user hooks on reinstall.

## Why a disabled flag still tripped a one-second timeout

A Codex popup reported that the hook command had failed. On paper, nothing should have been running: both the Codex capture flag and mutation enforcement were off in the host flag file. The historical report traces the generated provider command in the hook-wiring module. Before commit <code class="tok-commit">0afef2586512</code>, the generated shell wrapper sourced that flag file and immediately ran `exec` on the hook executable with a hard one-second timeout across every wired lifecycle event: session start, user prompt submit, pre-tool use, post-tool use, post-tool failure, and subagent stop.

That meant every tool call and lifecycle transition paid full Python interpreter startup before checking whether capture or mutation was enabled. Starting Python is cheap once; starting six fresh Python interpreters back-to-back during an active coding session is not. On the MacBook, the tool environment ran under Python 3.14, and each invocation had to resolve the virtual environment, import the CLI entry point, load configuration modules, and only then read the environment flags to discover it had nothing to do. In the focused reproduction, a cold executable took two seconds, crossing the one-second limit immediately. When several tool calls fired close together, concurrent Python cold starts contended for CPU and disk cache, stacked on top of each other, and triggered repeated Codex failure popups even when the daemon was never meant to be contacted.

Raising the timeout alone was tempting as a quick patch, because a three-second budget would stop most popups on a fast laptop. Yet that would still burn CPU and memory spawning Python on every tool call when the entire subsystem was turned off. Conversely, putting an early-exit branch at the top of the Python script could skip daemon socket connections, but it could never eliminate the cost of launching Python itself. Only checking the host flags in POSIX shell before `exec` removed the interpreter startup altogether, and even that required teaching the config installer how to recognize and replace the older always-exec commands already sitting in live user settings.

There were three places to draw the boundary, and each solved a different part of the failure:

| Candidate boundary | What it fixes | What it leaves broken |
| --- | --- | --- |
| Raise timeout only | Gives enabled cold starts breathing room | Still launches Python on every disabled event |
| Exit early inside Python | Avoids daemon socket calls when disabled | Still pays Python startup and trips under cold load |
| Check flags in POSIX `sh` before `exec` | Skips Python entirely when both features are off | Cannot upgrade old installed entries unless the installer replaces them |

The fix combined all three layers: a POSIX `sh` fast path before `exec`, a three-second enabled timeout, and a managed-command recognizer so the atomic installer replaces older generated commands cleanly. For the shell syntax rules used in the wrapper, see the [POSIX Shell Command Language](https://pubs.opengroup.org/onlinepubs/9799919799/utilities/V3_chap02.html) specification and [Python Command Line and Environment](https://docs.python.org/3/using/cmdline.html) for interpreter startup behaviour.

## Reading the flags before Python exists

The generator builds one `sh -c` command string per provider. The historical diff adds four shell checks between sourcing the host flag file and executing the hook binary, and raises the hook entry timeout constant from one second to three seconds.

Every detail of that shell preamble was written to stay portable and fail-closed on quiet hosts. Checking readability before sourcing the flag file matters because a brand-new workstation or sandboxed test directory might not have created that file yet; sourcing a missing file in POSIX `sh` exits non-zero and would break every tool hook in the session. Guarding each variable expansion with a default of zero ensures unset variables never collapse into syntax errors inside `[ ... = "1" ]` tests. And keeping the wrapper strictly POSIX `sh` rather than bash or zsh avoids pulling in interactive shell startup files or non-standard array syntax.

| Role in prose | Exact path, flag, or symbol | Default / value |
| --- | --- | --- |
| Host flag file | <code class="tok-path">~/.config/agent-control-plane/shadow.flags</code> | Optional |
| Codex capture flag | <code class="tok-env">AGENT_CONTROL_SHADOW_CAPTURE_CODEX</code> | `0` |
| Mutation flags | <code class="tok-env">AGENT_CONTROL_MUTATION_ENFORCE</code>, <code class="tok-env">AGENT_CONTROL_MUTATION_SYNTHETIC</code> | Both `0` |
| Hook-wiring module | <code class="tok-path">packages/agent-control-plane/src/agent_control_plane/hook_wiring.py</code> | Commit <code class="tok-commit">0afef2586512</code> |
| Enabled timeout | `_HOOK_TIMEOUT_SECONDS` | `3` seconds |
| Managed-entry matcher | `_is_managed_hook_command()` | Replaces prior package hooks |

**Historical source excerpt.** <code class="tok-path">packages/agent-control-plane/src/agent_control_plane/hook_wiring.py</code> at <code class="tok-commit">0afef2586512</code>, lines 95–118 (VW-1471 — Agent Control Plane disabled hook fast path).

```python
    capture_flag = f"AGENT_CONTROL_SHADOW_CAPTURE_{provider.value.upper()}"
    return (
        'sh -c \'flag="${HOME}/.config/agent-control-plane/shadow.flags"; '
        '[ -r "$flag" ] && . "$flag"; '
        f'capture="${{{capture_flag}:-0}}"; '
        'mutation=0; [ "${AGENT_CONTROL_MUTATION_ENFORCE:-0}" = "1" ] && '
        '[ "${AGENT_CONTROL_MUTATION_SYNTHETIC:-0}" = "1" ] && mutation=1; '
        '[ "$capture" = "1" ] || [ "$mutation" = "1" ] || exit 0; '
        f'exec "{hook_executable}" --provider {provider.value} '
        '--socket "${AGENT_CONTROL_SOCKET:-$HOME/Library/Caches/rootweaver-agent-control/agent-control-plane.sock}" '
        '--hmac-key-file "${AGENT_CONTROL_HMAC_KEY_FILE:-$HOME/.config/agent-control-plane/hook-hmac.key}"\''
    )


def _entry(event: str, command: str) -> dict[str, object]:
    hook = {"type": "command", "command": command, "timeout": _HOOK_TIMEOUT_SECONDS}
    return (
        {"matcher": "*", "hooks": [hook]}
        if event in _TOOL_EVENTS
        else {"hooks": [hook]}
    )
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Build the provider-specific capture flag name (for example Codex or Claude) in uppercase.</li><li>Point <code>flag</code> at the host's non-secret flag file under the user config directory.</li><li>Source that flag file only if it exists and is readable, keeping missing-file setups silent.</li><li>Expand the provider capture flag with a default of <code>0</code> if unset.</li><li>Initialize <code>mutation</code> to <code>0</code> and require <code>AGENT_CONTROL_MUTATION_ENFORCE</code> to equal <code>1</code>.</li><li>Require <code>AGENT_CONTROL_MUTATION_SYNTHETIC</code> to also equal <code>1</code> before setting <code>mutation=1</code>.</li><li>If neither capture nor synthetic mutation is <code>1</code>, return <code>exit 0</code> in <code>sh</code> before Python starts.</li><li>Otherwise replace the shell process via <code>exec</code> with the hook executable and selected provider flag.</li><li>Pass the default Unix domain socket path and HMAC key path for daemon authentication.</li><li>Wrap the command in an entry with the new three-second timeout, adding a wildcard matcher for tool events.</li></ol></details>

Notice how narrow the mutation condition is. Setting enforcement alone is not enough to launch Python; synthetic mode must also be enabled. And checking `[ -r "$flag" ]` before sourcing ensures a clean machine without a flag file still evaluates both defaults to zero and exits cleanly in shell rather than failing on a missing file.

<figure class="flow s6e06-flow"><figcaption>How a lifecycle event decides whether to start Python</figcaption><div class="flow-track"><span class="flow-node"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v14H4z M4 9h16"/></svg><b>Lifecycle event</b><small>Codex invokes sh -c</small></span><svg class="flow-arrow" viewBox="0 0 84 20" aria-hidden="true"><path d="M3 10 H76 M69 4 L76 10 L69 16" /><circle cx="5" cy="10" r="2.5" /></svg><span class="flow-node"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18l-7 8v6l-4 2v-8z"/></svg><b>POSIX shell gate</b><small>Reads shadow.flags</small></span><svg class="flow-arrow" viewBox="0 0 84 20" aria-hidden="true"><path d="M3 10 H76 M69 4 L76 10 L69 16" /><circle cx="5" cy="10" r="2.5" /></svg><span class="flow-node"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg><b>Exit 0 or exec hook</b><small>Off skips Python; on gets 3s</small></span></div><button class="motion-button" type="button" data-flow-motion hidden>Pause motion</button></figure>

To make that branching concrete, consider two synthetic inputs passing through the exact generated wrapper for Codex:

- **Disabled path (default host state):** The host flag file sets Codex capture to `0`, while both mutation flags are unset. The shell sets capture and mutation to `0`, hits `exit 0`, and returns cleanly without spawning Python or touching the daemon socket.
- **Enabled path:** The host flag file sets Codex capture to `1` (or sets both mutation flags to `1`). The short-circuit is skipped, `exec` starts the hook binary for Codex, and Codex allows up to three seconds for a cold start.

## Installed configuration was the last source of truth

Changing the command generator alone would only fix fresh installs. On a machine that already had the older one-second wrapper in its Codex configuration, the atomic config installer previously checked whether the exact new command string existed and appended it if missing. Worse, the retired-handler filter only stripped older legacy script names. It did not recognize earlier package-generated entries that lacked the shell fast path.

Left unchecked, reinstalling would have appended the new fast-path command alongside the old always-exec command. Every lifecycle event would still have launched Python via the leftover entry, while naively clearing all hooks would have deleted unrelated user-owned handlers.

![Inside a bright pine-timber instrument gallery overlooking sunlit snowy mountains, the protagonist slides a steel relay cartridge into one of six painted blue racks while leaving custom wooden instruments untouched.](/images/blog/s6e06/inline.png)

Commit <code class="tok-commit">0afef2586512</code> solved this by adding a narrow managed-entry recognizer and passing the target provider into the retired-handler filter during merge. Because the matcher requires all three markers (the hook executable name, the exact provider flag, and the package flag-file path), it strips legacy managed entries for that provider while leaving custom user hooks and other providers untouched.

**Historical source excerpt.** <code class="tok-path">packages/agent-control-plane/src/agent_control_plane/hook_wiring.py</code> at <code class="tok-commit">0afef2586512</code>, lines 135–163 (VW-1471 — Agent Control Plane disabled hook fast path).

```python
def _is_managed_hook_command(command: str, provider: Provider) -> bool:
    """Recognize only hook entries generated by this package, including pre-fast-path ones."""
    return (
        "agent-control-plane-hook" in command
        and f"--provider {provider.value}" in command
        and "agent-control-plane/shadow.flags" in command
    )


def _without_retired_handlers(
    entry: object, provider: Provider
) -> dict[str, object] | None:
    if not isinstance(entry, dict):
        raise ValueError("provider hook entry must be an object")
    handlers = entry.get("hooks")
    if not isinstance(handlers, list):
        raise ValueError("provider hook entry must define a hooks list")
    retained = [
        handler
        for handler in handlers
        if not (
            isinstance(handler, dict)
            and isinstance(handler.get("command"), str)
            and (
                any(marker in handler["command"] for marker in _RETIRED_COMMAND_MARKERS)
                or _is_managed_hook_command(handler["command"], provider)
            )
        )
    ]
    return {**entry, "hooks": retained} if retained else None
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Define a predicate taking a raw hook command string and the target <code>Provider</code> enum.</li><li>Document that this matcher intentionally covers older generated entries written before the fast path existed.</li><li>Require the command string to contain the hook executable name, exact provider flag, and flag-file marker.</li><li>Pass the target provider into the retired-handler filter when merging existing configuration.</li><li>Validate that each existing hook entry is a dictionary containing a list of handlers.</li><li>Drop any handler matching either retired script names or a managed command for this provider, while keeping unrelated user handlers intact.</li><li>Return <code>None</code> when an entry has no remaining handlers so the caller omits empty matchers cleanly.</li></ol></details>

## Three separate regressions and the host baseline

Because the failure spanned timeout budget, shell short-circuiting, and config migration, the provider hook test suite added three distinct test-first regressions. In the RED phase recorded in the 5 August report, each test isolated a specific failure mode against temporary host directories rather than mocking away subprocess execution:

1. **Concurrent disabled calls:** Eight parallel shell invocations with capture and mutation off still launched a dummy executable under the old wrapper, creating a marker file on disk.
2. **Cold-start enabled budget:** A dummy executable sleeping for two seconds before writing its marker file exceeded the old one-second timeout when capture was turned on.
3. **Legacy-config upgrade:** Running the config-merge helper against an existing Codex hook list containing the pre-fast-path command left that legacy always-exec command in place alongside the new entry, so disabled runs still triggered the dummy executable.

**Historical source excerpt.** <code class="tok-path">packages/agent-control-plane/tests/test_agent_control_plane_provider_hooks.py</code> at <code class="tok-commit">0afef2586512</code> (VW-1471 — Agent Control Plane disabled hook fast path).

```python
    with ThreadPoolExecutor(max_workers=8) as executor:
        results = list(executor.map(lambda _: invoke(), range(8)))

    assert [result.returncode for result in results] == [0] * 8
    assert not marker.exists()
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Run eight copies of the generated Codex hook command concurrently in a thread pool with capture disabled.</li><li>Assert that every shell invocation exited cleanly with status zero within the test timeout.</li><li>Assert that the dummy hook executable never created its marker file, proving Python startup was skipped completely.</li></ol></details>

After the fix, all three focused regressions, all 37 provider-hook tests, and the broader non-service suite passed, along with Ruff, formatter, isort, and pre-commit checks. Merge request `!510` passed pipeline <code class="tok-commit">2735107023</code> and merged to `main` as <code class="tok-commit">51422af464b3</code>.

Source verification on its own does not update a developer's laptop. On the MacBook itself, the local `uv` tool was rebuilt from clean <code class="tok-path">origin/main</code> revision <code class="tok-commit">316553ff74e7</code>, preserving its Python 3.14 runtime, and the atomic Codex hook installer rewrote all six managed Codex entries in place so every one carried `timeout: 3` and the disabled shell fast path. Claude configuration was intentionally left untouched because this correction and host verification targeted the Codex configuration that generated the popups. Running eight concurrent probes against the real disabled host flags then finished in 15.0 ms median and 24.8 ms maximum, well inside the 0.5-second verification bound, with zero stdout and zero daemon socket traffic.

| Check | Historical scope | Recorded outcome |
| --- | --- | --- |
| Focused hook regressions | 3 new RED/GREEN tests in provider hook suite | 3 passed |
| Provider hook suite | Full provider hook suite + non-service suite | 37 passed; broader non-service suite passed |
| CI merge gate | GitLab MR `!510`, pipeline <code class="tok-commit">2735107023</code>, merged as <code class="tok-commit">51422af464b3</code> | Passed and merged to `main` |
| Installed Codex config | Local `uv` tool rebuilt from <code class="tok-commit">316553ff74e7</code> | 6 managed Codex entries updated (`timeout: 3`, fast path present) |
| Live disabled-mode probe | 8 concurrent invocations on the MacBook with host flags off | 15.0 ms median, 24.8 ms max, zero stdout, no daemon contact |

I want to keep the limits of that evidence explicit. Comparing the 24.8 ms disabled maximum to the old 1,000 ms timeout is arithmetic showing it stayed around one fortieth of the old budget; it is not a measured 40x speedup for enabled hook work. The historical report does not contain a paired before/after timing distribution for enabled executions under contention, and this change did not enable governed mutation, alter lease policy, or change daemon behaviour.

## What followed on that day and lessons carried forward

On that same day, work under VW-1394 — Governed Interactive Terminal Handoff (<code class="tok-commit">e06b47c22f04</code>) added read-only mailbox context injection on session start, post-tool, and subagent-stop events. Without a shared shell gate, wiring a second independent feature flag into the same hook path could easily have duplicated entries or re-introduced Python cold-start overhead on machines where capture was off. Instead, that follow-on change extended the exact shell fast path rather than replacing it: it added one more shell flag for safe mailbox injection so disabled hosts stayed quiet even as enabled hooks gained another branch. Meanwhile, tool-failure and prompt-submission hooks continued to evaluate only capture and synthetic mutation.

**Historical source excerpt.** <code class="tok-path">packages/agent-control-plane/src/agent_control_plane/hook_wiring.py</code> at <code class="tok-commit">e06b47c22f04</code>, lines 101–110 (VW-1394 — Governed Interactive Terminal Handoff).

```python
        'sh -c \'flag="${HOME}/.config/agent-control-plane/shadow.flags"; '
        '[ -r "$flag" ] && . "$flag"; '
        f'capture="${{{capture_flag}:-0}}"; '
        'mailbox="${AGENT_CONTROL_SAFE_MAILBOX_INJECT:-0}"; '
        'mutation=0; [ "${AGENT_CONTROL_MUTATION_ENFORCE:-0}" = "1" ] && '
        '[ "${AGENT_CONTROL_MUTATION_SYNTHETIC:-0}" = "1" ] && mutation=1; '
        '[ "$capture" = "1" ] || [ "$mailbox" = "1" ] || [ "$mutation" = "1" ] || exit 0; '
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Source the host flag file just as before without launching Python.</li><li>Read the provider capture flag with default zero.</li><li>Read the new <code>AGENT_CONTROL_SAFE_MAILBOX_INJECT</code> flag, also defaulting to zero.</li><li>Evaluate the two-part synthetic mutation gate.</li><li>Short-circuit with <code>exit 0</code> unless capture, mailbox injection, or synthetic mutation is enabled.</li></ol></details>

Three habits from this fix carried forward:

1. **Put disabled-mode checks before runtime startup.** A feature flag inside Python cannot protect a caller from Python's own cold-start cost.
2. **Make installers recognize their own prior output.** Fixing a command generator without upgrading existing managed entries leaves the broken command running in place.
3. **Verify the installed config, not just the generator diff.** Checking the six live Codex entries and running eight concurrent disabled probes proved the host actually bypassed Python rather than relying on source inspection alone.

The next episode follows that mailbox path one step further: why delivering a message into a session still does not mean the agent acknowledged or acted on it.

<details class="glossary" data-glossary><summary>Glossary and primary references</summary><label hidden data-search>Find a term <input type="search" aria-label="Search glossary"> <button type="button" data-clear>Clear</button></label><p role="status"></p><section class="term"><h3>Lifecycle hook</h3><p>A shell command configured to run at a specific agent lifecycle event such as <code>PreToolUse</code> or <code>SessionStart</code>.</p><a href="https://pubs.opengroup.org/onlinepubs/9799919799/utilities/V3_chap02.html">POSIX Shell Command Language</a></section><section class="term"><h3>Cold start</h3><p>The startup latency of launching a fresh executable or Python interpreter without warm in-memory state.</p><a href="https://docs.python.org/3/using/cmdline.html">Python Command Line and Environment</a></section><section class="term"><h3>Managed entry</h3><p>A provider hook entry generated and recognized by <code>agent-control-plane</code> so upgrades replace it without deleting user-owned handlers.</p></section><section class="term"><h3>Shell fast path</h3><p>Evaluating feature flags in POSIX <code>sh</code> and returning <code>exit 0</code> before calling <code>exec</code> on the Python runtime.</p><a href="https://pubs.opengroup.org/onlinepubs/9799919799/utilities/V3_chap02.html">POSIX Shell Command Language</a></section></details>

<style>
.s6e06-flow{background:#121318;border:1px solid #2b2d37;border-radius:10px;padding:16px}
.s6e06-flow figcaption{color:#aab0bc}
.s6e06-flow .flow-track{display:grid;grid-template-columns:1fr minmax(35px,74px) 1fr minmax(35px,74px) 1fr;align-items:center;justify-items:center;text-align:center;min-height:100px}
.s6e06-flow .flow-node{display:grid;justify-items:center;font-size:.86rem}
.s6e06-flow .flow-node svg{width:36px;height:36px;padding:8px;fill:none;stroke:#e9eaee;stroke-width:1.5;background:#1c1e24;border-radius:50%;margin:8px}
.s6e06-flow .flow-arrow{width:100%;max-width:78px;overflow:visible}
.s6e06-flow .flow-arrow path{fill:none;stroke:#aa91ff;stroke-width:1.5;stroke-dasharray:3 7}
.s6e06-flow .flow-arrow circle{fill:#d5c6ff;animation:s6e06-flow 1.4s linear infinite}
.s6e06-flow.paused circle{animation-play-state:paused}
@keyframes s6e06-flow{to{transform:translateX(68px)}}
.s6e06-flow .motion-button{background:#22232c;border:1px solid #56516b;color:#eee;padding:5px 9px;border-radius:5px}
details[data-glossary] .term[hidden]{display:none}
@media(max-width:600px){.s6e06-flow .flow-track{grid-template-columns:1fr;gap:1px}.s6e06-flow .flow-arrow{width:46px;max-height:22px;transform:rotate(90deg);margin:10px 0}details[data-glossary] input{font-size:16px;max-width:100%}}
@media(prefers-reduced-motion:reduce){.s6e06-flow .flow-arrow circle{animation:none}}
</style>
<script is:inline src="/images/blog/s6e06/flow-motion.js"></script>
