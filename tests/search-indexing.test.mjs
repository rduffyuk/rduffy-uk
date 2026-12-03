import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const output = (path) => readFile(new URL(`../dist/${path}`, import.meta.url), "utf8");
const origin = "https://rduffy.uk";

test("the published sitemap lists clean canonical HTML routes", async () => {
  const index = await output("sitemap-index.xml");
  const robots = await output("robots.txt");
  assert.match(index, /<loc>https:\/\/rduffy\.uk\/sitemap-0\.xml<\/loc>/);
  assert.match(robots, /^Sitemap: https:\/\/rduffy\.uk\/sitemap-index\.xml$/m);

  const sitemap = await output("sitemap-0.xml");
  const urls = Array.from(sitemap.matchAll(/<loc>([^<]+)<\/loc>/g), ([, url]) => url);
  assert.equal(new Set(urls).size, urls.length, "sitemap URLs must be unique");
  for (const path of ["/", "/writing/", "/writing/season-1-episode-7-diagram-automation/", "/adrs/", "/journey/", "/benchmarks/strata/"]) {
    assert.ok(urls.includes(origin + path), `Missing sitemap URL ${path}`);
  }
  for (const url of urls) {
    const { origin: host, pathname, search, hash } = new URL(url);
    assert.equal(host, origin);
    assert.equal(search + hash, "", url);
    assert.ok(pathname.endsWith("/") && !pathname.startsWith("/demo/"), url);
    const page = await output(`${pathname.slice(1)}index.html`);
    assert.ok(page.includes(`<link rel="canonical" href="${url}">`), url);
    assert.doesNotMatch(page, /<meta[^>]+name="(?:robots|googlebot)"[^>]+content="[^"]*noindex/i, url);
  }
});

test("legacy links in articles point directly to their canonical destinations", async () => {
  const archive = await output("writing/index.html");
  assert.match(archive, /<details[^>]*id="season-2"/);
  const links = [
    ["season-2-episode-2-validation-to-velocity", ["/writing/#season-2"]],
    ["season-2-episode-3-54-minutes-six-systems", ["/writing/#season-2"]],
    ["season-2-episode-5-anthropic-patterns", ["/writing/#season-2", "/writing/season-2-episode-4-three-systems-parallel-testing/"]],
    ["season-3-episode-1-from-side-project-to-platform", ["/writing/season-2-episode-5-anthropic-patterns/", "/writing/season-3-episode-2-streaming-journals/"]],
    ["season-3-episode-3-the-day-everything-got-sealed", ["/writing/season-3-episode-2-streaming-journals/"]],
  ];
  for (const [slug, expected] of links) {
    const page = await output(`writing/${slug}/index.html`);
    for (const href of expected) {
      assert.ok(page.includes(`href="${href}"`), `${slug}: missing ${href}`);
    }
    assert.doesNotMatch(page, /href="\/(?:posts\/season-(?:2-episode-[45]|3-episode-2)[^"]*|tags\/season-2\/?)(?=")/, slug);
  }
});
