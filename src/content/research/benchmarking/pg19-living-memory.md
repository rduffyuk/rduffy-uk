---
title: "Running a 92.6% LongMemEval_S memory engine inside a single PostgreSQL 19 container"
description: "Full N=500 LongMemEval_S verification executed end-to-end on live PostgreSQL 19.0 (pgvector, pg_textsearch, Apache AGE, FORCE RLS) with separated ingest vs serving compute, generic-prompt sensitivity proof, and 7.9k avg prompt tokens."
category: benchmarking
pubDate: 2026-12-27
---

Most competitive scores on long-term AI agent memory benchmarks assume either a managed cloud graph service, a multi-database stack (vector store + graph database + KV store), or stuffing `24k–115k` tokens of raw observation logs into every prompt. This benchmark tests a different question: **can a single, low-compute PostgreSQL 19.0 container serve SOTA-class multi-session recall, bitemporal updates, and strict tenant isolation — with zero GPU at query time and no extra databases?**

Across all 500 questions of `LongMemEval_S` (`longmemeval_s_cleaned.json`), executed for retrieval inside an isolated **PostgreSQL 19.0** container (`pgvector 0.8.7`, `pg_textsearch 1.6.1`, `Apache AGE 1.8.0`, and `FORCE RLS`) and scored with the official `gpt-4o-2024-08-06` judge and unmodified `print_qa_metrics.py`, all three runs cleared 91%–92.7% at 7.9k average prompt tokens:

| Reader | Prompt | 6-Cat Macro | Micro (N=500) | Abstention (30) | Replay + Judge |
|---|---|---:|---:|---:|---:|
| **`gpt-6-luna`** | **Zero-example (cleanest proof)** | **92.66%** | **91.20%** (456/500) | **93.33%** (28/30) | $0.75 uncached / $0.31 cached* |
| `gpt-6-luna` | 3-example (error-analysis) | 92.61% | 91.00% (455/500) | 90.00% (27/30) | $0.82 ($0.55 + $0.27) |
| `gpt-5-mini` | 3-example (Mastra comparator) | 92.51% | **92.40%** (462/500) | 90.00% (27/30) | $2.54 (rounded)** |

*\*95% Wilson CIs: [88.39%, 93.38%] (generic), [88.17%, 93.21%] (3-example), [89.74%, 94.41%] (`gpt-5-mini`). Generic vs. 3-example `gpt-6-luna`: 14 wins vs. 13 losses, McNemar exact `p = 1.000`. OpenRouter prompt caching served 3,852,219 / 3,853,719 tokens on Pass 2. \*\*$2.051176 reader + $0.463510 judge + $0.021823 superseded retry delta = $2.536509 ($2.536528 observed spend; 498/500 clean first pass, 2 recovered at `max_tokens=12288`).*

<figure class="benchmark-result">
<img src="/benchmarks/pg19-living-memory/architecture-flow.svg" alt="Animated architecture diagram showing one-time question-blind ingest flowing into a single PostgreSQL 19.0 container with FORCE RLS, pgvector, pg_textsearch BM25, and Apache AGE QC-PPR, outputting a bounded 7.9k-token packet." />
<figcaption>Single-engine architecture: one-time question-blind ingest ($4.73 LLM total) feeds one 2 vCPU / 4 GiB PostgreSQL 19.0 container (0 GPU at query time) running dense vector, native BM25, and AGE graph PPR inside a FORCE RLS tenant boundary.</figcaption>
</figure>

The full sanitized proof bundle (including `*_audit.jsonl`, `upstream_print_qa_metrics.py`, and `SHA256SUMS`), verbatim upstream metrics receipts, and tables live on the companion [PG19 Living Memory benchmark page](/benchmarks/pg19-living-memory/).

*New to terms like macro vs. micro, Wilson CI, McNemar `p`-value, HNSW, PPR, or `FORCE RLS`? Jump to the [plain-English glossary](#glossary).*

## Compute & cost split: one-time ingest vs. zero-GPU serving

A common flaw in agent-memory benchmarks is hiding offline extraction and embedding costs behind a cheap replay score. Below, compute and spend are separated strictly into **(a) one-time question-blind ingest** and **(b) live PostgreSQL 19.0 serving & retrieval**.

| Stage / Resource | Measured Configuration | Practical Takeaway |
|---|---|---|
| **One-time Ingest — Observer LLM** | `openai/gpt-6-luna` over `23,867` unique sessions | **`$3.85` total** (`$3.848023`) · question-blind, cached once across readers |
| **One-time Ingest — Reflector LLM** | `openai/gpt-6-luna` over `500` user histories | **`$0.89` total** (`$0.886742`) · total ingest LLM **`$4.73`** (`~$0.0095/user`) |
| **One-time Ingest — Embeddings** | `Qwen/Qwen3-Embedding-8B` (`halfvec(4096)` FP16 storage + `halfvec(2560)` HNSW) | Computed once on GPU or via API / CPU-only alternative; **not required at query time** |
| **Serving Engine** | 1× `PostgreSQL 19.0` container (`pgvector 0.8.7`, `pg_textsearch 1.6.1`, `age 1.8.0`, `pg_trgm 1.6`) | Single backup/PITR target, single operational domain |
| **Serving CPU & RAM** | `500m` CPU / `1 GiB` RAM requested · **`2 vCPU / 4 GiB` RAM cap** (`shared_buffers=512MB`, `work_mem=32MB`, `max_parallel_maintenance_workers=0`) | Runs comfortably on a standard laptop or small `$10–$20/mo` VPS |
| **Serving GPU Requirement** | **None (0 GPUs at query time)** | Zero local VRAM needed for storage, HNSW, BM25, or AGE graph reads |
| **Corpus Scale Loaded** | `500` isolated tenants (`FORCE RLS`), `23,867` sessions, `68,619` observations, `377,455` spans, `1,491,021` AGE vertices, `1,884,524` AGE edges | Holds the entire 500-user benchmark simultaneously |
| **Bulk Ingest & Indexing** | Bulk SQL load `424 s` (~7 min) · All 4 index builds **`61 s`** (`halfvec(2560)` HNSW + 2× `pg_textsearch` BM25 + AGE tenant B-tree) | Single-worker index build avoids `/dev/shm` parallel DSM limits; on-disk DB size was not captured before pod teardown |
| **Retrieval Latency (`N=500`, warm pre-ingested corpus)** | **`p50 = 269.0 ms` · `p95 = 378.3 ms` · `p99 = 488.0 ms`** (mean `274.8 ms`, `0` BM25 errors) | Retrieval-only; includes `FORCE RLS`, FP16 cosine, HNSW diagnostic, 2× BM25, and AGE edge read |
| **Prompt Context Size** | **`7,858.5` avg prompt tokens** (`31,517` avg chars) | **3×–14× smaller** than `24k–115k` stuffed-context observation logs |
| **Replay + Judge Spend (`N=500`)** | **`$0.82`** (`gpt-6-luna`: `$0.55 + $0.27`) · **`$2.54`** (`gpt-5-mini`: `$2.05 + $0.46 + $0.02` retry delta) | Replay + judge only; excludes the `$4.73` one-time ingest LLM cost above |

**Vector ranking note:** Live PostgreSQL 19.0 ranking scored full-dimension FP16 `halfvec(4096)` cosine similarity directly inside PG19.0, while a Matryoshka-truncated, L2-normalized `halfvec(2560)` HNSW index (`m=16, ef_construction=64`) ran alongside it as a parallel ANN diagnostic staying under `pgvector 0.8.7`'s 4,000-dimension `halfvec` HNSW cap (**`91.30%` top-6 overlap** vs. the FP16 4096-dim reference).

## 2026 `LongMemEval_S` comparison (non-ordinal)

At `N=500`, the 95% Wilson confidence interval width is roughly **`±2.3–2.5 pp`**, so differences of `0.10–0.40 pp` sit squarely inside sampling noise. The table below avoids artificial rank ordering across systems that use different readers, judges, and context budgets.

<figure class="benchmark-result">
<img src="/benchmarks/pg19-living-memory/leaderboard-comparison.svg" alt="Horizontal bar chart comparing 2026 LongMemEval_S N=500 scores across cloud, specialized, and self-hosted PostgreSQL 19.0 systems." />
<figcaption>Published 2025–2026 LongMemEval_S (N=500) disclosures vs. Rootweaver live PostgreSQL 19.0 runs (green). External rows are vendor-reported as of December 2026; reader models, judges, and token budgets vary.</figcaption>
</figure>

| System | Reader | Judge | Score (95% Wilson CI where measured) | Avg Context / Hosting |
|---|---|---|---|---|
| Mastra Obs. | `gpt-5-mini` | `gpt-4o` | `94.87%` | `24k–115k` stuffed log (vendor-reported) |
| Zep Cloud KG | `gpt-5.4` | vendor-reported | `94.70%` | Managed cloud KG (vendor-reported) |
| Mem0 Cloud | — | vendor-reported | `94.40%` | Managed cloud (`OSS: 56.0%`, vendor-reported) |
| **Rootweaver Live PG19 (`gpt-6-luna`, generic)** | **`gpt-6-luna`** | **`gpt-4o-2024-08-06`** | **`92.66%` macro / `91.20%` micro** (`[88.39%, 93.38%]`) | **`7.9k` tok · 1× PG19.0 (0 GPU serve)** |
| **Rootweaver Live PG19 (`gpt-6-luna`, dev prompt)** | **`gpt-6-luna`** | **`gpt-4o-2024-08-06`** | **`92.61%` macro / `91.00%` micro** (`[88.17%, 93.21%]`) | **`7.9k` tok · 1× PG19.0 (0 GPU serve)** |
| **Rootweaver Live PG19 (`gpt-5-mini`)** | **`gpt-5-mini`** | **`gpt-4o-2024-08-06`** | **`92.51%` macro / `92.40%` micro** (`[89.74%, 94.41%]`) | **`7.9k` tok · 1× PG19.0 (0 GPU serve)** |
| Lychee V2 | `gpt-4.1-mini` | `gpt-4o-mini` | `92.20%` | Specialized (vendor-reported) |
| Hindsight | Gemini 3 Pro | vendor-reported | `91.40%` | `24k–44k` tokens (vendor-reported) |
| Hindsight OSS | — | vendor-reported | `89.00%` | Published baseline |
| Letta (`MemFS`) | — | vendor-reported | `83.20%` | Filesystem-curated |
| Mem0 OSS | — | vendor-reported | `56.00%` | Published baseline |

On the **matched `gpt-5-mini` reader comparison**, the single-container PG19 system sits within **`2.36 pp`** of Mastra (`94.87%` → `92.51%` macro / `92.40%` micro) while sending **3×–14× fewer prompt tokens** per question.

## How the single-engine architecture works

Five retrieval/memory mechanisms run directly inside PostgreSQL 19.0, separated from **`FORCE RLS`** as a multi-tenant security boundary:

1. **Question-blind ingest observer:** Extracts dated, typed user/event observations at ingest time with zero visibility into future evaluation questions (`openai/gpt-6-luna`, shared cache across readers).
2. **Bitemporal supersession reflector:** Orders observations chronologically so newer values cleanly supersede conflicting singular attributes (`latest session_date wins`), annotating replaced items as `(SUPERSEDED)` instead of dropping history.
3. **Hybrid FP16 `halfvec` + `pg_textsearch` BM25 scoring:** Combines dense cosine similarity (`pgvector 0.8.7`) with native PostgreSQL BM25 (`pg_textsearch 1.6.1`, `k1=1.20, b=0.75`) over both verbatim spans (`377,455` rows) and observation bullets (`68,619` rows).
4. **Pure-SQL CTE projection into Apache AGE:** Writes vertices and edges directly to `Entity` and `RELATES` tables via `agtype` SQL projections instead of `cypher() MERGE`, avoiding runtime crashes while keeping graph projection idempotent and fast.
5. **Query-Conditioned Row-Stochastic PPR:** Weights graph edges by query-conditioned dense + lexical affinity squared × relative recency (`[0.95, 1.05]`, damping `α = 0.15`), preventing dense off-topic hubs from drowning out relevant 2-hop bridge sessions.

**Multi-tenant security boundary (`FORCE RLS`, not an accuracy mechanism):** Every table enforces `tenant_id = current_setting('app.current_tenant_id', true)` under a non-superuser reader role (`NOBYPASSRLS`). A negative verification check against `__nonexistent_tenant__` confirmed `0 / 0 / 0` rows visible across sessions, observations, and spans. Positive cross-tenant ID probing (Tenant A requesting Tenant B's session IDs) is verified separately in production rather than in this ephemeral run.

**Baseline ablation (hybrid-only vs. Living Memory):** On the same `N=500` `gpt-6-luna` harness, adding the crystallized bitemporal ledger + QC-PPR layer over the hybrid-only baseline was **directionally positive (`+2.00 pp`, `89.0%` → `91.0%` micro; `25` wins vs `15` losses, `430` both correct, `30` both wrong), but not statistically significant at `α = 0.05` (`p = 0.154`) at `N=500`**; per-category gains were concentrated in `multi-session` (`+3.76 pp`), `single-session-preference` (`+3.33 pp`), `temporal-reasoning` (`+2.26 pp`), and `knowledge-update` (`+1.28 pp`). A full leave-one-out ablation isolating ledger vs. verbatim vs. BM25 vs. AGE PPR individually remains future work.

## Per-category accuracy, prompt sensitivity & parity

<figure class="benchmark-result">
<img src="/benchmarks/pg19-living-memory/category-and-latency.svg" alt="Two-panel SVG showing per-category LongMemEval_S accuracy for gpt-5-mini and gpt-6-luna alongside live PostgreSQL 19.0 query latency percentiles." loading="lazy" />
<figcaption>Left: per-category accuracy on N=500 live PG19.0 packets (official gpt-4o-2024-08-06 judge). Right: retrieval-only latency percentiles over 1.88M AGE edges on a 2 vCPU / 4 GiB RAM CPU-only container.</figcaption>
</figure>

| Category (`n`) | Live PG19 + `gpt-5-mini` | Live PG19 + `gpt-6-luna` (dev prompt) | Live PG19 + `gpt-6-luna` (generic prompt) |
|---|---:|---:|---:|
| `single-session-assistant` (`56`) | **`100.00%`** (`56/56`) | `98.21%` (`55/56`) | **`100.00%`** (`56/56`) |
| `single-session-user` (`70`) | **`97.14%`** (`68/70`) | `94.29%` (`66/70`) | `94.29%` (`66/70`) |
| `knowledge-update` (`78`) | `94.87%` (`74/78`) | `96.15%` (`75/78`) | **`98.72%`** (`77/78`) |
| `temporal-reasoning` (`133`) | **`93.23%`** (`124/133`) | `90.98%` (`121/133`) | `89.47%` (`119/133`) |
| `multi-session` (`133`) | **`86.47%`** (`115/133`) | `82.71%` (`110/133`) | `83.46%` (`111/133`) |
| `single-session-preference` (`30`) | `83.33%` (`25/30`) | **`93.33%`** (`28/30`) | `90.00%` (`27/30`) |
| **Task-averaged (6-Cat Macro)** | **`92.51%`** | **`92.61%`** | **`92.66%`** |
| **Overall (Micro, `N=500`)** | **`92.40%`** (`462/500`) | **`91.00%`** (`455/500`) | **`91.20%`** (`456/500`) |
| **Abstention (`30`, `_abs` subset)** | `90.00%` (`27/30`) | `90.00%` (`27/30`) | **`93.33%`** (`28/30`) |

**Abstention misses are not identical:** Both primary runs scored `27/30`, sharing 2 misses (`031748ae_abs`, `09ba9854_abs`) with 1 distinct miss each (`a96c20ee_abs` for `gpt-5-mini`, `eeda8a6d_abs` for `gpt-6-luna`).

**Live PG19 vs. offline Python parity (`$0.00` check):** Here, *"offline Python"* refers to the in-memory NumPy + Python BM25 reference harness. Moving retrieval into real PostgreSQL 19.0 preserved near-identical recall while cutting average context size by `7.7%` (`34,142 → 31,517` chars):
- **`rendered_answer_coverage` (micro):** `75.76%` live vs `75.81%` offline (`-0.05 pp`)
- **`gold_turn_recall` (micro):** `96.87%` live vs `97.25%` offline (`-0.38 pp`)
- **`gold_session_recall` (micro):** `96.73%` live vs `97.51%` offline (`-0.78 pp`)
- **`gpt-6-luna` 6-cat macro:** **`92.61%` live** vs `92.55%` offline (`+0.06 pp`)

## Scope, honest caveats & reproducibility

- **Prompt-leakage sensitivity check:** The earlier `gpt-5-mini` and `gpt-6-luna` runs used a reader prompt informed by `LongMemEval_S` error analysis (not a separate held-out dev split) containing 3 concrete examples. That makes the **zero-example generic prompt run (`92.66%` macro / `91.20%` micro)** on `openai/gpt-6-luna` the cleanest headline proof: Pass 1 (uncached, `$0.751103`) scored **`92.31%` macro / `91.20%` micro**; Pass 2 (full 500-row JSONL retained, `$0.310671` billed with OpenRouter prompt caching serving `3,852,219 / 3,853,719` tokens) scored **`92.66%` macro / `91.20%` micro (`456/500`, `14` wins vs `13` losses, McNemar exact `p = 1.000`)**.
- **Retry, rounding & reasoning-token disclosure:** On `gpt-5-mini` (`max_tokens=4096`), `498/500` rows completed cleanly on first pass; 2 rows (`gpt4_372c3eed`, `gpt4_7abb270c`) hit the length cap and were retried at `max_tokens=12288` (`$0.023337`). From unrounded subtotals, `$2.051176` reader + `$0.463510` judge + `$0.021823` superseded retry delta = `$2.536509` (`$2.536528` observed spend, rounding to `$2.54` — displayed rounded cents `$2.05 + $0.46 + $0.02 = $2.53` differ by `$0.01` solely from rounding). Both retried rows finished cleanly with unchanged verdicts (`True` and `False`). `gpt-5-mini`'s higher average completion tokens (`1,068.9` vs. `215.8` on `gpt-6-luna`) reflect internal reasoning tokens. Both `gpt-6-luna` runs finished `500/500` cleanly on first pass.
- **Cached ingest & reader independence:** Observer observations, bitemporal reflector ledgers, and `Qwen/Qwen3-Embedding-8B` embeddings were computed **question-blind once** and reused identically across all three reader replays.
- **What `LongMemEval_S` does not prove:** This benchmark evaluates multi-session conversational recall, temporal updates, and abstention — it does not measure autonomous coding/tool-loop reliability or unattended self-modification.
- **Public proof bundle (Tier 2 — no proprietary platform code required):** Download the sanitized hypothesis JSONLs, `evaluate_qa.py`-format verdict logs, `print_qa_metrics.py` stdout receipts, `*_audit.jsonl` logs, unmodified `upstream_print_qa_metrics.py`, exact prompts/cost reconciliation JSON, and `SHA256SUMS` from the [benchmark page](/benchmarks/pg19-living-memory/).

## Glossary

Plain-English guide to the benchmark, statistics, and PostgreSQL terms used on this page:

- **Macro vs. Micro accuracy:** *Micro* counts every question equally (`correct ÷ 500`). *Macro* averages the 6 category scores equally, so a small category (like 30 preference questions) counts just as much as a big one (like 133 multi-session questions).
- **Abstention (`_abs`):** Questions where the requested fact was never mentioned in the chat history. The right answer is *"I don't have that information"* — not guessing or saying `0`.
- **95% Wilson CI (Confidence Interval):** The margin of error around a score from 500 questions. At `N=500`, it is roughly `±2.3–2.5` percentage points, so tiny gaps like `0.10 pp` are random noise rather than real differences.
- **McNemar exact test (`p`-value):** A paired statistical check comparing two runs on the exact same 500 questions, counting only the questions where they disagreed. A high `p`-value (like `p = 1.000`) means there is no real difference; below `0.05` is the usual bar for *"statistically significant."*
- **Zero-example ("generic") vs. 3-example ("dev / error-analysis-informed") prompt:** While debugging earlier mistakes, 3 concrete examples were added to the system prompt. Critics can view examples as hints (*"teaching to the test"*). Removing all 3 examples and re-running all 500 questions produced virtually the same score (`92.66%` vs `92.61%`, `p = 1.000`), proving the engine works without hints.
- **Question-blind ingest (Observer & Bitemporal Reflector):** Processing chat histories *before* seeing any test questions. The *observer* extracts short dated facts per session; the *bitemporal reflector* merges them into a timeline so newer facts replace older ones while marking old entries `(SUPERSEDED)` instead of deleting them.
- **`halfvec(4096)` vs. `halfvec(2560)` HNSW (Matryoshka):** Each text chunk is turned into a list of 4,096 numbers (*embeddings*, stored in compact 16-bit `halfvec`). `pgvector`'s fast approximate search index (*HNSW*) caps `halfvec` at 4,000 dimensions, so the first 2,560 numbers (*Matryoshka prefix*) are indexed separately as a speed diagnostic while exact `4096`-dim cosine scoring runs inside PG19.0.
- **BM25 (`pg_textsearch`):** Classic keyword-matching search ranking built straight into PostgreSQL, rewarding exact word matches (names, dates, brands) that vector search can sometimes miss.
- **Apache AGE & Query-Conditioned PPR:** *Apache AGE* adds graph database storage (entities and relationships) inside PostgreSQL. *Query-Conditioned Personalized PageRank (PPR)* walks those links starting from the question's best matches to pull in indirect *"2-hop"* context from other sessions.
- **`FORCE RLS` (Row-Level Security):** A strict PostgreSQL firewall that forces every query to see only one user's (`tenant_id`) rows. It is a security boundary, not an accuracy trick.
- **Baseline ablation:** Turning off part of the system (here, running hybrid vector+BM25 search without the timeline ledger and graph walk) to measure how much the extra pieces actually help.
- **`p50` / `p95` / `p99` latency:** Query response time percentiles — `p50` is the typical middle query (`269 ms`), `p95` means 95% of queries finished faster than `378 ms`, and `p99` captures the slowest 1% (`488 ms`).

## Citation (Zenodo DOI)

Archived as a permanent open-access technical report (PDF + proof bundle) on Zenodo:

- **DOI:** [`10.5281/zenodo.25684421`](https://doi.org/10.5281/zenodo.25684421)
- **Zenodo record:** [https://zenodo.org/records/25684421](https://zenodo.org/records/25684421)
- **Author ORCID:** [`0009-0009-6464-0617`](https://orcid.org/0009-0009-6464-0617)

```bibtex
@techreport{duffy2026pg19livingmemory,
  author      = {Duffy, Ryan G.},
  title       = {Running a 92.6\% LongMemEval\_S Memory Engine Inside a Single PostgreSQL 19 Container},
  institution = {Rootweaver},
  year        = {2026},
  month       = dec,
  doi         = {10.5281/zenodo.25684421},
  url         = {https://doi.org/10.5281/zenodo.25684421}
}
```

## References

1. Wu, D., Wang, H., Yu, W., Zhang, Y., Chang, K.-W., & Yu, D. (ICLR 2025). *LongMemEval: Benchmarking Chat Assistants on Long-Term Interactive Memory*. [arXiv:2410.10813](https://arxiv.org/abs/2410.10813) · [GitHub (`xiaowu0162/LongMemEval`)](https://github.com/xiaowu0162/LongMemEval).
2. `pgvector` — Open-source vector similarity search for Postgres. [GitHub (`pgvector/pgvector`)](https://github.com/pgvector/pgvector).
3. `pg_textsearch` — Native BM25 full-text search extension for Postgres. [GitHub (`timescale/pg_textsearch`)](https://github.com/timescale/pg_textsearch).
4. Apache AGE — Graph database extension for PostgreSQL. [age.apache.org](https://age.apache.org/).
5. Qwen Team. *Qwen3-Embedding-8B*. [Hugging Face (`Qwen/Qwen3-Embedding-8B`)](https://huggingface.co/Qwen/Qwen3-Embedding-8B).
6. External vendor-reported `LongMemEval_S` disclosures (as of December 2026): Mastra Observational Memory, Zep Cloud KG, Mem0, Hindsight, and Letta (`MemFS`). Reader models, judges, and token budgets differ across disclosures and are not directly standardized against this run.

## Licences and credits

Authored benchmark prose, measurements, and SVG figures are released under **CC BY 4.0**. Upstream `LongMemEval` dataset and evaluation scripts remain under their respective upstream licences. Ryan Duffy designed the architecture, evaluation protocol, and acceptance checks; agent-assisted tooling executed the isolated PostgreSQL 19.0 harness, verification scripts, and chart generation.
