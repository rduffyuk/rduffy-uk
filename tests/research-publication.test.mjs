import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const page = async (path) => readFile(new URL(`../dist/${path}/index.html`, import.meta.url), 'utf8');

test('published research and benchmark pages are discoverable and indexable', async () => {
  const research = await page('research/benchmarking/strata-memory-pools');
  const benchmark = await page('benchmarks/strata');
  const pg19Research = await page('research/benchmarking/pg19-living-memory');
  const pg19Benchmark = await page('benchmarks/pg19-living-memory');
  const index = await page('research');
  assert.match(index, /research\/benchmarking\/strata-memory-pools/);
  assert.match(index, /research\/benchmarking\/pg19-living-memory/);
  assert.match(research, /memory-explainer\//);
  assert.match(benchmark, /https:\/\/github\.com\/rduffyuk\/strata-context-benchmark/);
  assert.match(pg19Research, /benchmarks\/pg19-living-memory/);
  assert.match(pg19Benchmark, /SHA256SUMS/);
  for (const html of [index, research, benchmark, pg19Research, pg19Benchmark]) {
    assert.doesNotMatch(html, /name=["']robots["'][^>]*noindex/i);
    assert.doesNotMatch(html, /Unpublished review candidate|Review draft|Publication is pending review/i);
  }
});
