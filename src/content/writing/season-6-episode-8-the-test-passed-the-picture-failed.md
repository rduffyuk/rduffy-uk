---
title: "The Test Passed. The Picture Failed."
description: "Why five green source tests still shipped colliding labels and invisible proportional bars, and how shared Motion Canvas geometry plus every-frame ffmpeg pixel checks turned both visual bugs into permanent gates."
pubDatetime: "2026-08-03"
shippingDatetime: 2026-12-11T23:15:00Z
author: Ryan Duffy
episode: 8
draft: false
image: /images/blog/s6e08/hero.png
imageAlt: "In a sunlit Nordic glasshouse lithographic printmaking studio beside tall skylight windows and silver birch trees, the protagonist holds a brass-framed glass projection slide up to the daylight beside a pale birch proofing press."
series: "Season 6: Rootweaver"
---

*Engineering journal · 3 August 2026*

![In a sunlit Nordic glasshouse lithographic printmaking studio beside tall skylight windows and silver birch trees, the protagonist holds a brass-framed glass projection slide up to the daylight beside a pale birch proofing press.](/images/blog/s6e08/hero.png)

I wanted an agent to turn a request like "show me" or "animate this" into an explanation I could actually learn from. Under VW-1458 — Visual Explainer Skill Validation, getting a plausible storyboard was the easy part. The harder part was making the relationship legible when the video played: keeping route labels out of connector lines, keeping tiny ratios honest at one shared scale, and proving that the exported frames survived rendering on screen.

A baseline dry run with Terra Medium without the skill described a reasonable animation, yet it omitted explicit port geometry, text exclusion areas, deterministic keyframes, every-frame pixel inspection, and a fail-closed handoff contract. Those gaps became the acceptance gates for the installed skill.

<figure class="flow s6e08-flow"><figcaption>How a visual-explainer scene moves from shared geometry to pixel-verified frames</figcaption><div class="flow-track"><span class="flow-node"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h10l4 4v14H5z M14 3v5h5 M8 12h8 M8 16h5"/></svg><b>Scene geometry</b><small>Named ports &amp; exclusions</small></span><svg class="flow-arrow" viewBox="0 0 84 20" aria-hidden="true"><path d="M3 10 H76" /><path class="arrowhead" d="M69 4 L76 10 L69 16" /></svg><span class="flow-node"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16 M4 12h16 M4 19h16 M8 3v4 M15 10v4 M11 17v4"/></svg><b>Render frames</b><small>1080×1920 at 60 fps</small></span><svg class="flow-arrow" viewBox="0 0 84 20" aria-hidden="true"><path d="M3 10 H76" /><path class="arrowhead" d="M69 4 L76 10 L69 16" /></svg><span class="flow-node"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg><b>Inspect pixels</b><small>Every frame &amp; final marks</small></span></div><button class="motion-button" type="button" data-flow-motion hidden>Pause motion</button></figure>

## A clean source run hid two visual failures

In the real build loop, Terra Medium created a new quantity-reduction scene in one pass and passed five source tests. On paper, the change looked green. Yet the first full video render exposed two visual defects that source-only checks had completely missed: route labels sat directly inside the connector lanes they were meant to describe, and the proportional bars the reader needed for comparison were not visible.

That gap taught an uncomfortable lesson. Source assertions check properties of TypeScript and JSON structures in memory, whereas a viewer only ever sees rendered pixels. The difference mattered most during the busiest frames of the animation, when multiple connectors and labels competed for the same portrait-frame corridor.

![Side-by-side comparison of the failing initial render where route labels collided with connectors and bars vanished despite green source tests, versus the repaired model-backed exclusion layout.](/images/blog/s6e08/before-after-comparison.svg)

Rather than patching the layout by eyeballing pixel offsets, the repair moved geometry into a single shared model in [Motion Canvas](https://motioncanvas.io/docs/). Every node exposes named input and output ports with unique `renderKey` identifiers, every connector derives its path from those ports, and every route label exports its exact bounding box into a shared `textExclusions` array.

| Candidate verification layer | What it catches | What it leaves blind |
| --- | --- | --- |
| Source assertions only | Missing files, syntax errors, and basic symbol presence | Colliding labels, clipped connectors, and invisible bars in rendered frames |
| Shared geometry model + segment tests | Connectors crossing label bounding boxes and mismatched scale math | Rendering regressions, blank frames, or invisible low-contrast strokes in MP4 output |
| Geometry tests + decoded MP4 pixel checks | Label collisions, arithmetic drift, dropped frames, and missing final-frame marks | Unproven grammars that do not yet have full-render reference fixtures |

| Role in prose | Exact path, fixture, or symbol | Value / note |
| --- | --- | --- |
| Skill definition | <code class="tok-path">visual-explainer/SKILL.md</code> | Triggered by "show me" / "animate this" |
| Merge reference fixture | <code class="tok-path">src/scenes/reference-fixture.tsx</code> | Hybrid-search merge grammar (`231` frames) |
| Quantity reference fixture | <code class="tok-path">src/scenes/quantity-reference.tsx</code> | Quantity reduction with `QuantityBar` (`341` frames) |
| Geometry model helper | <code class="tok-path">src/scenes/quantity-reference-geometry.mjs</code> | Shared `bars`, `routeLabels`, and `textExclusions` |
| Geometry test suite | <code class="tok-path">test/quantity-reference.test.mjs</code> | Enforces shared scale and zero connector/label overlap |
| Decoded frame test | <code class="tok-path">test/render-integrity.test.mjs</code> | Decodes <code class="tok-path">output/project.mp4</code> via `ffmpeg` and checks pixel anchors |
| Export target | `1080×1920` at `60` fps | Portrait vertical format |

## A worked reading of the quantity scale

The retained quantity-reduction scenario models `1,000` application reads hitting a warmed cache across three keys (`Key A`, `Key B`, and `Key C`): `997` reads are served from cache and `3` miss to the database. On a shared linear scale where `1,000` reads map to `480` pixels wide, `997` reads measure `478.56` pixels and `3` database hits measure `1.44` pixels.

That `1.44`-pixel mark is the exact relationship the diagram exists to teach. If an animation inflates the `3`-hit bar into a decorative pill so it looks tidy next to the `997`-read bar, the graphic lies about the three-thousandths ratio. Conversely, if the `1.44`-pixel mark vanishes in compression or fails to render at all, the viewer loses the payoff of the entire cache story. Keeping all three bars driven by one declared scale in <code class="tok-path">quantity-reference-geometry.mjs</code> keeps the arithmetic honest and verifiable.

| Metric | Count | Share of reads | Rendered bar width (px) |
| --- | --- | --- | --- |
| Application reads | `1,000` | `100.0%` | `480` |
| Cache-served reads | `997` | `99.7%` | `478.56` |
| Database hits | `3` | `0.3%` | `1.44` |

![Live animated quantity-reduction diagram rendered from quantity-reference-geometry.mjs showing named ports, exclusion-safe route labels, and proportional 480 px, 478.56 px, and 1.44 px bars.](/images/blog/s6e08/quantity-reduction-live.svg)

**Verified skill template excerpt.** <code class="tok-path">assets/motion-canvas-template/src/scenes/quantity-reference-geometry.mjs</code>, lines 57–73 (VW-1458 — Visual Explainer Skill Validation).

```javascript
  return {
    safeFrame: SAFE_FRAME, nodes, connectors, routeLabels, strokeBounds,
    quantities: {applicationReads: 1000, databaseHits: 3, cacheServedReads: 997, distinctKeys: ['Key A', 'Key B', 'Key C']},
    bars: [
      {id: 'all-reads', represented: 1000, label: '1,000 application reads', width: 480},
      {id: 'cache-served', represented: 997, label: '997 cache-served reads', width: 478.56},
      {id: 'database-hits', represented: 3, label: '3 database hits', width: 1.44},
    ],
    textExclusions: [
      {id: 'title', left: -450, top: -840, right: 450, bottom: -700},
      {id: 'application-copy', left: -115, top: -510, right: 300, bottom: -380},
      {id: 'cache-copy', left: -110, top: -55, right: 300, bottom: 55},
      {id: 'database-copy', left: -95, top: 385, right: 295, bottom: 480},
      {id: 'bars-and-summary', left: -450, top: 590, right: 450, bottom: 840},
      ...routeLabels.map(({id, bounds}) => ({id, ...bounds})),
    ],
  };
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Return the single geometry object shared by both the Motion Canvas scene and the Node test suite.</li><li>Expose the safe canvas frame, nodes, connectors, route labels, and stroke-bound helper.</li><li>Record the exact worked quantities: 1,000 reads, 3 database hits, and 997 cache-served reads across three keys.</li><li>Declare the proportional bar array from one shared linear scale.</li><li>Set the 1,000-read baseline bar to 480 pixels wide.</li><li>Scale the 997 cache-served reads proportionally to 478.56 pixels.</li><li>Scale the 3 database hits proportionally to 1.44 pixels so the 3-in-1,000 ratio stays honest.</li><li>Begin the exclusion list of bounding rectangles that connectors must never cross.</li><li>Reserve the top title banner, application node copy, cache node copy, and database node copy boxes.</li><li>Reserve the bottom proportional-bars and summary caption region.</li><li>Spread every route label's own bounding box directly into <code>textExclusions</code> so label positions and collision zones cannot drift apart.</li></ol></details>

## Rendering directly from the geometry model

Separating the geometry model from the Motion Canvas scene only works if the scene actually reads from that model instead of hardcoding duplicate coordinates or literal labels. In <code class="tok-path">quantity-reference.tsx</code>, the scene maps over `model.connectors`, `model.nodes`, `model.routeLabels`, and `model.bars` directly, and the unit test explicitly asserts that hardcoded literal labels such as `text={'Key A'}` do not appear in the TSX source.

Equally important is *when* the scene pauses and transitions. Without deterministic keyframe markers, an animation can rush past its peak visual density or hold too briefly for a reader to register the numbers. The skill contract requires five explicit timeline checkpoints before scene code is written: **start**, **first relationship**, **busiest**, **result formation**, and **final hold**. In <code class="tok-path">quantity-reference.tsx</code>, those five stages are written directly into the generator timeline (`waitFor(0.4)` between relationship bursts, `waitFor(0.55)` after the proportional bars appear, and `waitFor(2.2)` on the final hold) so automated frame checks know exactly which frame windows correspond to steady visual anchors versus active transitions.

If you look at how a baseline run failed before those checkpoints existed, the pattern is easy to spot. Without named ports and timeline phases, a model-generated scene often draws labels at arbitrary coordinates, routes connectors across them diagonally, and fades in summary numbers only in the final few frames. By tying both spatial layout (`model.textExclusions`) and temporal pacing (`// frame: busiest`, `// frame: final hold`) to explicit contract primitives, the scene becomes inspectable before a human ever opens the browser.

**Verified skill template excerpt.** <code class="tok-path">assets/motion-canvas-template/src/scenes/quantity-reference.tsx</code>, lines 14–23 (VW-1458 — Visual Explainer Skill Validation).

```tsx
  view.add(<>
    <SafeFrame/>
    <Txt y={-790} text={'1,000 READS → 3 DATABASE HITS'} fill={colors.text} fontSize={39} fontWeight={900}/>
    <Txt y={-732} text={'A warmed cache keeps three distinct keys close to the application.'} fill={colors.muted} fontSize={22}/>
    {model.connectors.map((connector, index) => <DashedConnector key={connector.id} connector={connector} lineRef={connectorRefs[index]}/>)}
    {model.nodes.map((node, index) => <VisualNode key={node.id} node={node} title={node.id === 'application' ? 'APPLICATION' : node.id.toUpperCase()} detail={node.id === 'application' ? '1,000 reads arrive' : node.id === 'cache' ? 'three warmed keys' : 'only cold misses'} accent={node.id === 'application' ? 'cyan' : node.id === 'cache' ? 'green' : 'amber'} nodeRef={nodeRefs[index]}/>)}
    {model.routeLabels.map((label) => <Txt key={label.id} x={label.x} y={label.y} text={label.text} fill={colors.amber} fontSize={19} fontWeight={800}/>)}
    {model.bars.map((bar, index) => <QuantityBar key={bar.id} bar={bar} y={610 + index * 65} accent={index === 2 ? 'amber' : index === 1 ? 'green' : 'cyan'} barRef={barRefs[index]}/>)}
    <Txt y={815} text={'1,000 reads = 3 first misses + 997 cache-served reads'} fill={colors.text} fontSize={25} fontWeight={900}/>
  </>);
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Mount the safe portrait frame boundary and header title/subtitle text nodes.</li><li>Render every dashed connector directly from <code>model.connectors</code> so paths always terminate at named node ports.</li><li>Render the Application, Cache, and Database nodes from <code>model.nodes</code> with consistent accent styling.</li><li>Render each route label from <code>model.routeLabels</code> so drawn text stays bound to its exclusion box.</li><li>Render each proportional bar via <code>&lt;QuantityBar /&gt;</code> from <code>model.bars</code> at the shared scale.</li><li>Render the bottom equation summary tying the three bars back to 1,000 reads.</li></ol></details>

## Turning both visual bugs into permanent automated gates

Because the original defects came from geometry overlap and missing rendered marks, the fix added two layers of automated verification that run before any explainer is considered ready.

First, <code class="tok-path">quantity-reference.test.mjs</code> samples every segment of every connector across 48 intermediate steps and verifies that no point enters the interior of any box in `model.textExclusions`. If someone shifts a route label or bends a connector through a copy block, the layout test fails before Motion Canvas even opens a browser.

**Verified skill template excerpt.** <code class="tok-path">assets/motion-canvas-template/test/quantity-reference.test.mjs</code>, lines 32–45 (VW-1458 — Visual Explainer Skill Validation).

```javascript
test('route labels are model-backed exclusions and no connector crosses them', () => {
  const model = createQuantityReferenceModel();
  for (const label of model.routeLabels) {
    assert.deepEqual(model.textExclusions.find(({id}) => id === label.id), {id: label.id, ...label.bounds});
  }
  for (const connector of model.connectors) {
    const segments = connector.points.slice(1).map((to, index) => ({from: connector.points[index], to}));
    for (const segment of segments) {
      for (const exclusion of model.textExclusions) {
        assert.equal(intersectsInterior(segment, exclusion), false, `${connector.id} crosses ${exclusion.id}`);
      }
    }
  }
});
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Load the shared geometry model consumed by the scene.</li><li>Assert that every route label has a matching entry in <code>model.textExclusions</code> with identical bounds.</li><li>Decompose each connector polyline into individual line segments.</li><li>Test every segment against every exclusion box using 48-step interior sampling, failing with the exact connector and exclusion IDs on any collision.</li></ol></details>

![At a sunlit birchwood proofing table overlooking silver birch trees and a bright lake, the protagonist adjusts a brass optical lantern projector casting a crisp geometric diagram onto a pale linen screen.](/images/blog/s6e08/inline.png)

Second, <code class="tok-path">render-integrity.test.mjs</code> checks the actual exported MP4 video rather than trusting the TypeScript scene. It pipes <code class="tok-path">output/project.mp4</code> through `ffmpeg` as raw grayscale `1080×1920` frames, counts dark/readable pixels inside fixed bounding boxes on every single decoded frame, and requires the final frames to retain the evidence region.

**Verified skill template excerpt.** <code class="tok-path">assets/motion-canvas-template/test/render-integrity.test.mjs</code>, lines 1–5 (VW-1458 — Visual Explainer Skill Validation).

```javascript
import assert from 'node:assert/strict';import {spawn} from 'node:child_process';import test from 'node:test';
// Adapt these literal regions when changing the scene; preserve full-frame checks.
const anchors=[{name:'title',box:[140,140,950,220],min:3500},{name:'question',box:[350,425,780,475],min:700},{name:'keywords',box:[210,735,425,780],min:500},{name:'meaning',box:[690,735,885,780],min:450},{name:'merge',box:[365,1085,800,1145],min:900},{name:'evidence',box:[300,1390,850,1455],min:900}];
const count=(f,b,th=150)=>{let n=0;for(let y=b[1];y<b[3];y++)for(let x=b[0];x<b[2];x++)if(f[y*1080+x]<th)n++;return n;};
test('all decoded frames retain readable anchors and the final evidence marks',async()=>{await new Promise((resolve,reject)=>{const d=spawn('ffmpeg',['-v','error','-i','output/project.mp4','-f','rawvideo','-pix_fmt','gray','-']);let pending=Buffer.alloc(0),frame=0,failure;d.stdout.on('data',chunk=>{pending=Buffer.concat([pending,chunk]);while(pending.length>=2073600){const f=pending.subarray(0,2073600);pending=pending.subarray(2073600);try{for(const a of anchors)assert.ok(count(f,a.box)>=a.min,`frame ${frame} lost ${a.name}`);if(frame>=285)assert.ok(count(f,[250,1500,840,1540],150)>400,`frame ${frame} missing evidence fields`);}catch(e){failure??=e;}frame++;}});d.on('error',reject);d.on('close',code=>{try{assert.equal(code,0);assert.equal(pending.length,0);assert.ok(frame>=360);if(failure)throw failure;console.log(`Inspected ${frame} decoded frames`);resolve();}catch(e){reject(e);}});});});
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Define named pixel bounding boxes and minimum foreground pixel counts for each visual anchor in the <code>1080×1920</code> portrait frame.</li><li>Define a pixel counter over raw 8-bit grayscale frame buffers.</li><li>Spawn <code>ffmpeg</code> to decode <code>output/project.mp4</code> into raw grayscale frames of <code>2,073,600</code> bytes each.</li><li>Assert on every decoded frame that all required anchors remain above their minimum pixel threshold, and check the final evidence region from frame 285 onward.</li><li>Verify <code>ffmpeg</code> exited cleanly with zero trailing bytes and at least 360 decoded frames in the reference fixture.</li></ol></details>

## What the verification actually established

The historical validation report records four distinct checks on 3 August 2026, each answering a different question:

| Check | Historical scope | Recorded outcome |
| --- | --- | --- |
| Baseline dry run | Fresh Terra Medium without skill | Omitted ports, exclusions, keyframes, and every-frame pixel checks |
| Trigger tests | 3 ordinary "show me" prompts | Selected merge, loop, and quantity grammars; follow-up session selected <code class="tok-path">quantity-reference.tsx</code> |
| Quantity render | Repaired <code class="tok-path">quantity-reference.tsx</code> export (`1080×1920`, `60` fps) | `341` decoded frames; fixed anchors and all 3 final colour regions verified; clean Chrome log |
| Fresh skill scaffold | Clean installed-skill merge scene (`1080×1920`, `60` fps) | <code class="tok-path">6/6</code> tooling tests, `231` decoded frames, `4` live endpoints, clean [Chrome](https://developer.chrome.com/docs/devtools/) log |

![Live animated hybrid-search merge diagram rendered from reference-fixture-geometry.mjs showing BM25 and vector outputs routing cleanly into RRF and Rerank.](/images/blog/s6e08/hybrid-search-merge-live.svg)

I want to keep the scope limit explicit. Only **merge** (<code class="tok-path">reference-fixture.tsx</code>) and **quantity reduction** (<code class="tok-path">quantity-reference.tsx</code>) had completed, pixel-verified rendered fixtures at the time of the report. Seven other grammars documented in the skill — loop, branch, transform, comparison, hierarchy, timeline, and ripple — selected cleanly at planning time, yet still needed their own full-render reference fixtures before claiming the same first-pass repeatability.

Finally, the validation workflow keeps internal correction passes behind a fail-closed handoff contract (<code class="tok-path">validate_explainer.py</code>). Before any playable URL is handed to the user in Chrome, the validator checks PNG headers and `1080×1920` dimensions, verifies SVG `viewBox` geometry if SVG outputs are used, executes the Node contract suite, and checks all four live local endpoints so broken intermediate renders are caught and repaired before presentation rather than silently handed over.

## Practical lessons and what came next

Three habits from this validation carried forward:

1. **Test decoded pixels, not just scene source.** Five passing source tests did not stop labels from colliding with connectors or bars from disappearing in the rendered MP4.
2. **Derive exclusion zones from the same model that places the text.** Sharing one geometry source prevents manual coordinate tweaks from drifting out of sync.
3. **Treat quantities as scaled data.** Rendering proportional bars from one declared scale keeps `3` in `1,000` visually honest without hiding it.

The next episode asks a similar question about numbers in CI: two build systems both reported pipeline durations, and comparing them fairly required looking past the stopwatch to what each system was actually measuring.

<details class="glossary" data-glossary><summary>Glossary and primary references</summary><label hidden data-search>Find a term <input type="search" aria-label="Search glossary"> <button type="button" data-clear>Clear</button></label><p role="status"></p><section class="term"><h3>Motion Canvas</h3><p>A TypeScript-based animation toolkit that turns timed scenes into rendered frames.</p><a href="https://motioncanvas.io/docs/">Motion Canvas documentation</a></section><section class="term"><h3>Text exclusion area</h3><p>A bounding box derived from the shared geometry model that connector segments must not cross.</p></section><section class="term"><h3>Visual grammar</h3><p>The structural pattern chosen to match an explanation's core relationship, such as merge or quantity reduction.</p><a href="https://developer.chrome.com/docs/devtools/">Chrome DevTools documentation</a></section></details>

<style>
.s6e08-flow{background:#121318;border:1px solid #2b2d37;border-radius:10px;padding:16px}
.s6e08-flow figcaption{color:#aab0bc}
.s6e08-flow .flow-track{display:grid;grid-template-columns:1fr minmax(35px,74px) 1fr minmax(35px,74px) 1fr;align-items:center;justify-items:center;text-align:center;min-height:100px}
.s6e08-flow .flow-node{display:grid;justify-items:center;font-size:.86rem}
.s6e08-flow .flow-node svg{width:36px;height:36px;padding:8px;fill:none;stroke:#e9eaee;stroke-width:1.5;background:#1c1e24;border-radius:50%;margin:8px}
.s6e08-flow .flow-arrow{width:100%;max-width:78px;overflow:visible}
.s6e08-flow .flow-arrow path{fill:none;stroke:#aa91ff;stroke-width:1.5;stroke-dasharray:3 7}
.s6e08-flow .flow-arrow circle{fill:#d5c6ff;animation:s6e08-flow 1.4s linear infinite}
.s6e08-flow.paused circle{animation-play-state:paused}
@keyframes s6e08-flow{to{transform:translateX(68px)}}
.s6e08-flow .motion-button{background:#22232c;border:1px solid #56516b;color:#eee;padding:5px 9px;border-radius:5px}
details[data-glossary] .term[hidden]{display:none}
@media(max-width:600px){.s6e08-flow .flow-track{grid-template-columns:1fr;gap:1px}.s6e08-flow .flow-arrow{width:46px;max-height:22px;transform:rotate(90deg);margin:10px 0}details[data-glossary] input{font-size:16px;max-width:100%}}
@media(prefers-reduced-motion:reduce){.s6e08-flow .flow-arrow circle{animation:none}}
</style>
<script is:inline src="/images/blog/s6e08/flow-motion.js"></script>
