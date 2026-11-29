---
title: "The Launch Had to Match the Lease"
description: "Keep the authority with the host daemon and bind the child to one admitted session."
pubDatetime: "2026-07-30"
author: Ryan Duffy
episode: 20
draft: false
image: /images/blog/s5e20/hero.png
series: "Season 5: Rootweaver"
shippingDatetime: 2026-11-29T19:51:02Z
---

## The process had to prove which job it belonged to

In [One Permit for One Change](https://rduffy.uk/writing/season-5-episode-19-one-permit-for-one-change/) I put the permit check next to the code that actually changes something. That left a practical question. When Codex starts a fresh child process, how does the operation arrive at that boundary with the right session and working tree attached?

My first instinct would have been to put another option on the ordinary launcher. The July source shows why I kept a separate route. An ordinary launch or an attach to an existing session already has its own assumptions about the environment. A governed launch needs a stronger contract from its first instruction. The session that asks for the work, the profile that describes the tools and the checkout that will receive the change have to agree. Passing them all through as user-supplied strings would leave the caller choosing the very identity the daemon was supposed to verify.

On 30 July, I kept the first increment off the ordinary launch path. Agent-assisted implementation split the work into a narrow tool interface, a profile check and a daemon lifecycle. Each one could be reviewed on its own.

![Engineer inserts a route token in a railway cabin](/images/blog/s5e20/hero.png)

<p class="caption">A request can follow one authorized route through the local boundary. Conceptual illustration.</p>

## Give the tool only the fields it needs

The first piece was a local service using the [Model Context Protocol](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports), or MCP. With the stdio transport the parent and child exchange structured messages over standard input and output. [FastMCP](https://github.com/jlowin/fastmcp) supplied the service framework. The protocol identifies a tool and carries arguments. The application still owns the decision to run the operation.

The tool surface was deliberately small. The historical service exposed typed file write, patch, commit and push operations. Exposure describes what a client can request. The daemon still decides which requested effects can proceed. The tool argument describes the requested effect, while the service takes session context from a local binding prepared by the daemon. The binding stored a reference to the local lease handle, plus the provider, scope, host and worktree references. The credential used to prove that lease to the authority stayed with the daemon.

The service talked to the daemon over a Unix domain socket, a local inter-process connection. The first implementation bounded that call at 1.2 seconds. A process that accepted a connection and then stopped answering could otherwise leave the child hanging. The service report records a test for that exact stalled-peer case. It also records an integration-job source-fetch DNS failure and a successful retry. The retry is the evidence that the gate eventually ran.

<figure class="story-flow" data-policy-flow><h3>Follow the decision</h3><div class="flow-desktop"><svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Tool intent, Session binding, Local daemon, Tool outcome" viewBox="0 0 760 134"><defs><pattern id="grid-s5e20-wide" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1" fill="#3b3f4a"/></pattern><marker id="arrow-s5e20-wide" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10" fill="none" stroke="#a78bfa"/></marker></defs><rect width="100%" height="100%" fill="#141414"/><rect width="100%" height="100%" fill="url(#grid-s5e20-wide)"/><path class="flow-motion" data-flow-edge d="M118 47H260" stroke="#a78bfa" stroke-width="1.5" stroke-dasharray="3 7" marker-end="url(#arrow-s5e20-wide)" fill="none"/><path class="flow-motion" data-flow-edge d="M308 47H450" stroke="#a78bfa" stroke-width="1.5" stroke-dasharray="3 7" marker-end="url(#arrow-s5e20-wide)" fill="none"/><path class="flow-motion" data-flow-edge d="M498 47H640" stroke="#a78bfa" stroke-width="1.5" stroke-dasharray="3 7" marker-end="url(#arrow-s5e20-wide)" fill="none"/><g transform="translate(95 47)"><circle r="21" fill="#1c1e24" stroke="#555867"/><g fill="none" stroke="#e9eaee" stroke-width="1.5"><rect x="-10" y="-13" width="20" height="26" rx="2"/><path d="M-4-4H4M-4 2H4"/></g></g><g font-family="system-ui" text-anchor="middle"><text x="95" y="91" fill="#e9eaee" font-size="14">Tool intent</text><text x="95" y="109" fill="#aab0bc" font-size="11.5">Typed effect</text></g><g transform="translate(285 47)"><circle r="21" fill="#1c1e24" stroke="#555867"/><g fill="none" stroke="#e9eaee" stroke-width="1.5"><path d="M-11-9H11V10H-11Z M-5 0L-1 5L6-3"/></g></g><g font-family="system-ui" text-anchor="middle"><text x="285" y="91" fill="#e9eaee" font-size="14">Session binding</text><text x="285" y="109" fill="#aab0bc" font-size="11.5">Identity stays fixed</text></g><g transform="translate(475 47)"><circle r="21" fill="#1c1e24" stroke="#555867"/><g fill="none" stroke="#e9eaee" stroke-width="1.5"><circle r="9"/><path d="M-5 0H5M0-5V5"/></g></g><g font-family="system-ui" text-anchor="middle"><text x="475" y="91" fill="#e9eaee" font-size="14">Local daemon</text><text x="475" y="109" fill="#aab0bc" font-size="11.5">Check lease and scope</text></g><g transform="translate(665 47)"><circle r="21" fill="#1c1e24" stroke="#555867"/><g fill="none" stroke="#e9eaee" stroke-width="1.5"><path d="M-9-8H9V9H-9Z M-4 0L0 4L5-3"/></g></g><g font-family="system-ui" text-anchor="middle"><text x="665" y="91" fill="#e9eaee" font-size="14">Tool outcome</text><text x="665" y="109" fill="#aab0bc" font-size="11.5">Observe the result</text></g></svg></div><div class="flow-mobile"><svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Tool intent, Session binding, Local daemon, Tool outcome" viewBox="0 0 340 298"><defs><pattern id="grid-s5e20-narrow" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1" fill="#3b3f4a"/></pattern><marker id="arrow-s5e20-narrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10" fill="none" stroke="#a78bfa"/></marker></defs><rect width="100%" height="100%" fill="#141414"/><rect width="100%" height="100%" fill="url(#grid-s5e20-narrow)"/><path class="flow-motion" data-flow-edge d="M34 61V86" stroke="#a78bfa" stroke-width="1.5" stroke-dasharray="3 7" marker-end="url(#arrow-s5e20-narrow)" fill="none"/><path class="flow-motion" data-flow-edge d="M34 134V159" stroke="#a78bfa" stroke-width="1.5" stroke-dasharray="3 7" marker-end="url(#arrow-s5e20-narrow)" fill="none"/><path class="flow-motion" data-flow-edge d="M34 207V232" stroke="#a78bfa" stroke-width="1.5" stroke-dasharray="3 7" marker-end="url(#arrow-s5e20-narrow)" fill="none"/><g transform="translate(34 38)"><circle r="21" fill="#1c1e24" stroke="#555867"/><g fill="none" stroke="#e9eaee" stroke-width="1.5"><rect x="-10" y="-13" width="20" height="26" rx="2"/><path d="M-4-4H4M-4 2H4"/></g></g><g font-family="system-ui" text-anchor="start"><text x="69" y="36" fill="#e9eaee" font-size="14">Tool intent</text><text x="69" y="54" fill="#aab0bc" font-size="11.5">Typed effect</text></g><g transform="translate(34 111)"><circle r="21" fill="#1c1e24" stroke="#555867"/><g fill="none" stroke="#e9eaee" stroke-width="1.5"><path d="M-11-9H11V10H-11Z M-5 0L-1 5L6-3"/></g></g><g font-family="system-ui" text-anchor="start"><text x="69" y="109" fill="#e9eaee" font-size="14">Session binding</text><text x="69" y="127" fill="#aab0bc" font-size="11.5">Identity stays fixed</text></g><g transform="translate(34 184)"><circle r="21" fill="#1c1e24" stroke="#555867"/><g fill="none" stroke="#e9eaee" stroke-width="1.5"><circle r="9"/><path d="M-5 0H5M0-5V5"/></g></g><g font-family="system-ui" text-anchor="start"><text x="69" y="182" fill="#e9eaee" font-size="14">Local daemon</text><text x="69" y="200" fill="#aab0bc" font-size="11.5">Check lease and scope</text></g><g transform="translate(34 257)"><circle r="21" fill="#1c1e24" stroke="#555867"/><g fill="none" stroke="#e9eaee" stroke-width="1.5"><path d="M-9-8H9V9H-9Z M-4 0L0 4L5-3"/></g></g><g font-family="system-ui" text-anchor="start"><text x="69" y="255" fill="#e9eaee" font-size="14">Tool outcome</text><text x="69" y="273" fill="#aab0bc" font-size="11.5">Observe the result</text></g></svg></div><div class="flow-tools"><button type="button" data-flow-motion aria-pressed="false">Pause flow</button><button type="button" data-flow-expand>Expand diagram</button></div><figcaption>Dotted arrows follow the request from its typed intent to an observable effect. Authority can reject it before the effect.</figcaption></figure>
<dialog data-flow-dialog aria-label="Expanded diagram"><button type="button" data-flow-close>Close expanded diagram</button><div data-flow-expanded-content></div></dialog>

## Make the profile agree with the launch

A provider profile describes the child’s arguments and the environment it receives. I wanted the daemon to create a private profile for the session it had admitted and the host runner to check that association again. A mismatch should stop before the process starts.

**Historical source excerpt · `host_runner.py` at `26bc94c7`, lines 218–226**

```python
        if intent.mode is not LaunchMode.LAUNCH:
            raise LaunchExecutionError("governed_launch_requires_new_session")
        if (
            profile.provider is not intent.provider
            or profile.session_id != intent.session_id
        ):
            raise LaunchExecutionError("governed_profile_session_mismatch")
        if intent.session_id in self._processes:
            raise LaunchExecutionError("session_already_launched")
```

<details class="walkthrough">
<summary>Explain this code line by line</summary>

1. Reject a launch intent that tries to attach to an existing process.
2. Return a bounded error requiring a new session.
3. Begin a condition covering either incompatible profile identity field.
4. Compare the profile provider with the launch provider.
5. Reject a profile for a different session even if the provider matches.
6. Close the combined mismatch condition.
7. Raise the specific mismatch error before constructing a process.
8. Look for an existing process under the requested session ID.
9. Reject starting a second process with that ID.

</details>

The next source increment stitched those pieces together. The daemon looked up the opaque handle and checked that it belonged to the intended session. It created a private directory, wrote the session binding and rendered the provider profile, then called the bounded host runner. The runner resolved the worktree and executable through its registry. Lease release and observed child exit were cleanup points. Requiring an explicit artifact root kept existing host configuration from accidentally enabling the path.

![View of two tracks at a turnout](/images/blog/s5e20/inline.png)

<p class="caption">The launch pins the intended worktree before the tool asks to change it. Conceptual illustration.</p>

## Follow one request across the boundary

**Illustrative example.** Suppose the admitted session is called Cedar and owns a scoped job in the `index-review` worktree. A tool call asks to write `notes/check.txt` with some text. The tool input supplies the relative target and content. The binding supplies the session’s already-chosen worktree. The daemon resolves the authorized context and sends the operation through the authority and effect checks described in Episode 19.

A profile created for another session, Birch, encounters a different boundary. The host runner rejects it when starting the process, before there is any tool call. If Cedar later releases its lease, a child process that is still alive does not gain another attempt merely by remembering its old handle. The release path cleans up the local artifacts. The next episode follows the separate question of what the tool path actually does when authority cannot be reached.

| Layer | What it can establish |
| --- | --- |
| Protocol and typed request | The client is asking for an identified operation with the expected fields. |
| Session binding and profile | The child is wired to the admitted session and registered worktree. |
| Daemon and authority | The current lease and requested effect can be checked at operation time. |
| Tool outcome | A separate observation establishes whether the requested operation completed. |

## What the July checks established

The stdio report records six focused passes. The profile report records eleven focused passes and 290 passes with two skips across the agent control plane suite. The daemon lifecycle report records 294 passes with two skips. Those are historical reports from different revisions and test selections. I use them to trace which contract was checked at each step.

The source inspection for this draft confirms the host runner conditions in the excerpt. July delivery was source-only and default-off at this checkpoint. The merged implementation left host configuration and ordinary provider launches alone. It did not establish that either installed provider had performed a governed write.

The lesson I took from this slice is to keep identity out of ordinary tool arguments and to give ephemeral launch artifacts a definite lifetime. The next test was whether the path would still hold when the daemon was missing, and what would happen once the real components started talking to each other.

<details class="glossary" data-glossary><summary>Glossary and primary references</summary><div class="glossary-tools" hidden><label>Find a term <input type="search" aria-label="Search glossary"></label><button type="button">Clear</button><p role="status"></p></div><section id="gloss-mcp" class="glossary-term"><h3>MCP</h3><p>Model Context Protocol. Defines structured exchanges between clients and tool servers.</p><a href="https://modelcontextprotocol.io/specification/2025-06-18/basic/transports">Primary reference</a></section><section id="gloss-worktree" class="glossary-term"><h3>Worktree</h3><p>A checked-out working directory associated with a Git repository.</p><a href="https://git-scm.com/docs/git-worktree">Primary reference</a></section><section id="gloss-unix-domain-socket" class="glossary-term"><h3>Unix domain socket</h3><p>An endpoint processes on the same system use to exchange messages.</p><a href="https://pubs.opengroup.org/onlinepubs/9799919799/functions/socket.html">Primary reference</a></section><section id="gloss-lease" class="glossary-term"><h3>Lease</h3><p>Time-limited authority to act within an admitted scope.</p><a href="https://rduffy.uk/writing/season-5-episode-19-one-permit-for-one-change/">Primary reference</a></section><section id="gloss-provider-profile" class="glossary-term"><h3>Provider profile</h3><p>The arguments and environment prepared for a particular child process.</p><a href="#make-the-profile-agree-with-the-launch">Primary reference</a></section></details>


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
<script is:inline src="/images/blog/s5e20/reader.js"></script>
<script is:inline src="/images/blog/s5e20/flow-motion.js"></script>
<script is:inline src="/images/blog/s5e20/flow-ui.js"></script>
