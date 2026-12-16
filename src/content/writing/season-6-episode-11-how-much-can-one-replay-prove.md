---
title: "How Much Can One Replay Prove?"
description: "Why a single sanitised Kimi Code CLI replay proves typed tool execution and returned structure — and why HTML trace facts, allowlists, and SHA-256 digests sit beside the video."
pubDatetime: "2026-08-05"
shippingDatetime: 2026-12-16T18:00:00Z
author: Ryan Duffy
episode: 11
draft: false
image: /images/blog/s6e11/hero.png
imageAlt: "In a sunlit Venetian archival cartography gallery with warm Istrian limestone arches and chequered marble floors, the protagonist examines a luminous widescreen optical projection frame mounted in brass."
series: "Season 6: Rootweaver"
---

*Engineering journal · 5 August 2026*

![In a sunlit Venetian archival cartography gallery with warm Istrian limestone arches and chequered marble floors, the protagonist examines a luminous widescreen optical projection frame mounted in brass.](/images/blog/s6e11/hero.png)


A page full of capability names gives readers very little to test. Under VW-1460 — Create capability-first Rootweaver public platform pages, I wanted a concrete starting point for explaining what Rootweaver actually supplies to a coding agent, without asking visitors to piece together a dozen scattered project pages or take marketing prose on trust.

I organised the public site around capabilities — Learning Memory, Memory, Search, Code Intelligence, Radar, Agent Tools and Governance, and Operations — and then paired the Agent Tools page with one real, read-only tool journey captured from Kimi Code CLI. That single replay raised an immediate engineering question: when you put a polished answer and a widescreen video on a public page, how much does that replay actually prove?

For the hashing primitive that gives each reviewed proof artifact a verifiable byte fingerprint, see [NIST Hash Functions](https://csrc.nist.gov/projects/hash-functions).

## From a polished answer to a checkable claim

Most agent demos fail the simplest audit: they show a prompt going in and a fluent paragraph coming out, with no way to see whether the model invented the numbers or read them from a real tool. To make the public proof inspectable, the pipeline retained four distinct pieces side by side: the user question, the sanitised tool requests and structured JSON results, the model's final answer, and a SHA-256 digest of the reviewed artifact.

Each part answers a different question for a skeptical reader. The tool request shows which typed capability the model chose to invoke. The structured response establishes what data Rootweaver actually returned in that session. The answer lets someone judge whether the model summarised those numbers faithfully instead of extrapolating beyond them. And the artifact digest pins the exact reviewed version of the media and trace.

<figure class="flow s6e11-flow"><figcaption>Separating the model's reasoning from Rootweaver's bounded tool contract and evidence trail</figcaption><div class="flow-track"><span class="flow-node"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h10l4 4v14H5z M14 3v5h5 M8 12h8 M8 16h5"/></svg><b>Task &amp; model</b><small>Selects typed read-only tool</small></span><svg class="flow-arrow" viewBox="0 0 84 20" aria-hidden="true"><path d="M3 10 H76" /><path class="arrowhead" d="M69 4 L76 10 L69 16" /></svg><span class="flow-node"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16 M4 12h16 M4 19h16 M8 3v4 M15 10v4 M11 17v4"/></svg><b>Rootweaver</b><small>Sanitises path &amp; bounds output</small></span><svg class="flow-arrow" viewBox="0 0 84 20" aria-hidden="true"><path d="M3 10 H76" /><path class="arrowhead" d="M69 4 L76 10 L69 16" /></svg><span class="flow-node"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg><b>Checkable trail</b><small>Trace + digest, scoped to read-only</small></span></div><button class="motion-button" type="button" data-flow-motion hidden>Pause motion</button></figure>

That boundary had to be enforced in code before any trace ever reached `src/data/agent-tool-proof.json`. In commit <code class="tok-commit">76e4c6190b64</code>, `scripts/lib/agent-tool-proof.mjs` defined a strict allowlist of five read-only tools (`recall_decisions`, `find_problems`, `get_pdg_stats`, `search_modules`, and `analyze_code_impact`) alongside a regex scanner that fails the build if private network addresses, host paths, personal vault paths, session IDs, or credential-shaped fields leak into the serialized proof.

```javascript
const UNSAFE_PATTERNS = [
  ["internal IPv4 URL", /https?:\/\/(?:10|127)\.\d{1,3}\.\d{1,3}\.\d{1,3}(?::\d+)?/i],
  ["Tailscale or private IPv4 URL", /https?:\/\/(?:100|172|192)\.\d{1,3}\.\d{1,3}\.\d{1,3}(?::\d+)?/i],
  ["absolute user path", /\/(?:Users|home)\/[^\s"']+/i],
  ["personal vault path", /(?:^|[\s"'])05-Personal(?:\/|\\)/i],
  ["session identifier", /\bsession[_-]?id\s*[:=]/i],
  ["credential-shaped field", /\b(?:api[_-]?key|access[_-]?token|password|secret)\s*[:=]/i],
  ["credential URI", /\b(?:postgres(?:ql)?|redis|mongodb(?:\+srv)?)?:?\/\/[^\s/@:]+:[^\s/@]+@/i],
];
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Reject any loopback or RFC 1918 <code class="tok-env">10.x</code> / <code class="tok-env">127.x</code> URL before a capture can be written into public site data.</li><li>Block Tailscale (<code class="tok-env">100.x</code>) and private LAN (<code class="tok-env">172.x</code>, <code class="tok-env">192.x</code>) addresses so internal service endpoints never reach the public bundle.</li><li>Strip or fail on absolute workstation paths (<code class="tok-path">/Users/...</code>, <code class="tok-path">/home/...</code>) and private <code class="tok-path">05-Personal</code> vault directories.</li><li>Catch session identifiers, credential-shaped key assignments, and embedded database credential URIs across the entire JSON artifact.</li></ol></details>

Notice what that scanner guarantees and what it does not. It guarantees that a passing artifact does not accidentally ship internal host URLs or personal paths to a public static site. It does not prove that the underlying repository was made public — in fact, the handover explicitly removed wording that could imply the private Rootweaver repository had been opened — and it does not certify that a different prompt tomorrow would pick the same tools.

## Sanitising a real Kimi Code CLI run

When commit <code class="tok-commit">ffaa94ad2a63</code> wired the captured Kimi Code CLI run through `scripts/lib/kimi-tool-proof.mjs`, the raw tool responses contained absolute host prefixes and full graph metadata that needed deterministic shaping before publication. Rather than editing the JSON by hand, the sanitiser required every module path to match an explicit repository prefix, stripped that prefix to a relative path, and projected graph statistics through a fixed field allowlist.

```javascript
  const prefix = ROOT_PREFIXES.find((candidate) => value.startsWith(candidate));
  if (!prefix) throw new Error(`Unapproved absolute path in module result`);
  return value.slice(prefix.length);
}

function sanitiseGraphResult(raw) {
  const allowed = [
    "graph_name",
    "total_nodes",
    "total_edges",
    "nodes_by_label",
    "generation",
    "data_source",
    "graph_rebuild_at",
    "graph_age_seconds",
    "fresh",
  ];
  return Object.fromEntries(allowed.filter((key) => key in raw).map((key) => [key, raw[key]]));
}
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Match each returned module path against <code class="tok-env">ROOT_PREFIXES</code> and throw immediately if an unexpected host directory appears, failing closed instead of guessing.</li><li>Slice off the approved workstation prefix so the public artifact only shows repository-relative module paths.</li><li>Filter the raw program-dependency graph payload through an explicit nine-key allowlist (<code class="tok-env">total_nodes</code>, <code class="tok-env">total_edges</code>, <code class="tok-env">generation</code>, <code class="tok-env">fresh</code>, and peers) so unexpected server fields are dropped by default.</li></ol></details>

In that captured run on 4 August 2026, `get_pdg_stats` returned `12,873` graph nodes, `23,381` edges, and `fresh: true`, while `search_modules` returned `30` matching learning-memory modules. Those numbers are concrete historical evidence of what Rootweaver's graph and search indices returned for that query on that date. They are not live telemetry, they do not count the graph today, and they do not prove that every future query will surface the right context.

![The protagonist comparing a compact pocket viewing lens against a wall-mounted brass gallery frame in warm Venetian sunlight.](/images/blog/s6e11/inline-01.png)

## Why presentation changed the strength of the evidence

The first draft of the replay worked against inspection because its aspect ratio and text density made the tool trace hard to read. When the media was rebuilt to true `1920 × 1080` landscape, colliding labels were separated and the web player was given room to breathe. Yet even after fixing the layout, a recorded `390`-pixel mobile viewport only gives the embedded video about `334` pixels of width.

<figure><video controls playsinline preload="metadata" poster="/images/blog/s6e11/kimi-tool-proof-poster.webp"><source src="/video/blog/s6e11/kimi-tool-proof.mp4" type="video/mp4" /><source src="/video/blog/s6e11/kimi-tool-proof.webm" type="video/webm" /><track kind="captions" src="/video/blog/s6e11/kimi-tool-proof.vtt" srclang="en" label="English" />Your browser does not support embedded video.</video><figcaption>Sanitised replay of the 4 August 2026 Kimi Code CLI run through Rootweaver's read-only tools. Playback timing is reconstructed; the structured trace and scope limits remain in HTML beside it. <a href="/video/blog/s6e11/kimi-tool-proof.mp4" target="_blank" rel="noopener">Open MP4 directly ↗</a></figcaption></figure>

Relying on pixels inside an MP4 alone would force readers to squint at rendered terminal text without being able to search, copy, or verify exact fields. That is why commit <code class="tok-commit">8213a6a12a5b</code> placed the full collapsible text trace, structured fact summary, and explicit scope limits directly beside the video inside `src/components/rootweaver/AgentToolProof.astro`.

```astro
    <div class="rw-tool-proof__facts">
      <p class="rw-tool-proof__question">{artifact.question}</p>
      <dl>
        <div><dt>Tool calls</dt><dd>{toolEvents.length}, in captured order</dd></div>
        <div><dt>Graph result</dt><dd>12,873 nodes · 23,381 edges</dd></div>
        <div><dt>Learning search</dt><dd>30 returned matches</dd></div>
        <div><dt>Runtime</dt><dd>{artifact.runtimeModel} · CLI {artifact.cliVersion}</dd></div>
      </dl>
      <p class="rw-tool-proof__limit">
        This proves tool execution and returned structure. It does not prove code correctness, test status, complete repository coverage, or permission to mutate production.
      </p>
    </div>
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Render the exact prompt (<code class="tok-env">artifact.question</code>) in HTML next to the player so visitors can compare the task against the model's tool choices.</li><li>Surface the captured call count, graph totals (<code class="tok-env">12,873</code> nodes and <code class="tok-env">23,381</code> edges), and <code class="tok-env">30</code> module matches as accessible definition-list facts rather than burying them inside video frames.</li><li>Pair the metrics with an explicit boundary statement (<code class="tok-env">rw-tool-proof__limit</code>) so readers never mistake a read-only trace for test coverage or mutation authority.</li></ol></details>

To make the boundary between what is proven and what is excluded concrete, consider a synthetic audit of two candidate claims against this single replay:

| Claim under review (synthetic example) | What the replay actually supplies | Verdict &amp; why |
| --- | --- | --- |
| "Kimi called two read-only Rootweaver tools and received `12,873` nodes." | Request args, structured JSON output, and SHA-256 artifact digest | **Supported (historical)** — directly recorded in `agent-tool-proof.json` for 4 August 2026 |
| "The video timing matches real-time wall-clock execution." | Reconstructed playback pacing noted in caption | **Unsupported** — caption explicitly states playback timing is reconstructed |
| "The agent can safely edit and deploy the learning-memory service." | Read-only tool allowlist (`get_pdg_stats`, `search_modules`) | **Out of scope** — no write tool, test run, or deployment gate was exercised |
| "Rootweaver's private source repository is now open source." | Relative module paths only; host prefixes stripped | **False** — private GitLab repository remained private |

Notice how cleanly that table separates *vehicle* from *platform*. Kimi Code CLI was the proof vehicle — the model supplying reasoning. Rootweaver was the harness supplying typed tools, read-only boundaries, sanitisation, and an inspectable trail. Swapping Kimi for another model changes the reasoning engine; it does not change the contract.

## What the handover proved — and what stayed local

On 5 August 2026, the handover recorded seven focused tests passing (`tests/rootweaver-capability-pages.test.mjs` and `tests/agent-tool-proof-page.test.mjs`), an [Astro](https://astro.build/) build generating `71` pages without errors, and local Chrome inspections at `1440 × 1000` desktop and `390 × 844` mobile with zero horizontal overflow and zero console warnings.

| Verification artifact | Recorded 5 August 2026 observation | Scope limit |
| --- | --- | --- |
| Focused unit &amp; page tests | `7` passed, `0` failed (`node --test`) | Tests sanitiser rules, artifact schema, and page rendering, not live production |
| Static site build | `71` Astro pages built locally | Local worktree build on `feature/vw-1430-learning-memory-page`, unmerged |
| Browser responsive check | `1440 × 1000` desktop, `390 × 844` mobile (`~334` px video) | Ephemeral local preview only; public production routes checked separately after deploy |
| SHA-256 artifact digest | Fingerprints the reviewed proof artifact bytes | Detects byte changes; does not by itself authenticate the original runtime |

That honesty is what makes a single replay useful rather than misleading. By showing the sanitised request, the bounded tool output, the final answer, the explicit disclosure of withheld fields, and the artifact digest together, a reader can verify how the answer was grounded without needing access to private repositories or credentials.

Next, the engineering problem shifts from showing read-only evidence to closing a governed write loop: when a human approves a memory correction in the review inbox, what else has to happen before the system can actually apply it?

<details class="glossary" data-glossary><summary>Glossary and primary references</summary><label hidden data-search>Find a term <input type="search" aria-label="Search glossary"> <button type="button" data-clear>Clear</button></label><p role="status"></p><section class="term"><h3>Evidence digest</h3><p>A cryptographic SHA-256 fingerprint of one specific artifact version, useful for detecting any change in its bytes.</p><a href="https://csrc.nist.gov/projects/hash-functions">NIST Hash Functions</a></section><section class="term"><h3>Program dependency graph</h3><p>A graph representation of code modules and their structural relationships used by Rootweaver for bounded impact and module search.</p></section><section class="term"><h3>Read-only tool allowlist</h3><p>An explicit set of non-mutating tool names permitted inside a proof capture so write operations cannot slip into the boundary.</p></section></details>

<script is:inline src="/images/blog/s6e11/flow-motion.js"></script>
