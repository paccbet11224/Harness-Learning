# Benchmark Study: HarnessTTT vs PluginRSI

Research snapshot: 2026-12-21. This note focuses only on **what benchmarks/tasks each project uses, how they split and score them, and what we should borrow** (methods are summarized in [RELATED_WORK.md](RELATED_WORK.md)).

## 1. PluginRSI benchmarks (Meituan / USTC)

PluginRSI evaluates harness optimization on three fixed task tracks: code repair, terminal tasks, and cross-domain QA. The repository publishes the **exact split ID files** and **pinned HF source revisions** under [github.com/syr-cn/PluginRSI/datasets](https://github.com/syr-cn/PluginRSI/tree/main/datasets).

### 1.1 SWE-bench Verified — 400 held-in / 100 held-out

- **Source:** `SWE-bench/SWE-bench_Verified` on Hugging Face, pinned to commit `78f471bf655a3137b2e8a75af1501690ec009ec3` (`scripts/prepare_hf_data.py`).
- **Split:** 500 official test tasks partitioned into **400 held-in** (`datasets/swe/heldin400.jsonl`) and **100 held-out** (`datasets/swe/heldout.jsonl`), chosen as disjoint instance-ID lists. No overlap. Held-in covers all 12 repositories; held-out covers 10; Django is ~45% of held-in and ~50% of held-out.
- **Task materialization:** each task becomes a Harbor-style directory:
  - `instruction.md` = `problem_statement`
  - `task.toml` = Docker image from the dataset, timeout 3600s, verifier 1800s, `cpus=1`, `memory_mb=1024`, `storage_mb=10240`, no GPU, `allow_internet=true`
  - `tests/test.sh` = original SWE-bench eval script, instrumented to write reward `1`/`0` from the test-process exit code *before* cleanup (`/logs/verifier/reward.txt`)
- **Solver budget:** max 20 interaction turns, timeout 360s, 8192 output tokens, reasoning disabled; 100 max calls in config; concurrency up to 128.
- **Scoring:** resolve rate (%), binary per task from the verifier reward.
- **Evaluation policy:** optimize/select harness on held-in (`selection`), then fix harness and report held-out. Cross-model transfer is evaluated by running the fixed harness on GPT-5.6 Terra, Kimi-K3, and GLM-5.2.
- **Minibatch protocol:** every iteration evaluates one recomposed candidate on all 400 held-in tasks and 8 plugin mutations on independently sampled minibatches of 20 tasks (**10 solved by current harness + 10 unsolved**). Budget: 400 + 8×20 = **560 solver rollouts per iteration**; 15 iterations, seed 42.

### 1.2 Terminal-Bench 2.1 — 59 held-in / 30 held-out

- **Source:** Hugging Face dataset `harborframework/terminal-bench-2.1`, pinned to commit `3e235dff6880252a587fa479c09bcb1e16edf2eb`.
- **Split:** fixed ID lists `heldin59.jsonl` / `heldout30.jsonl` (59 + 30 = 89 tasks); tasks are copied from `tasks/<id>/` (`task.toml`, `instruction.md`, `tests/test.sh`).
- **Task type:** command-line / terminal tasks in Docker; solver max calls 100, solver timeout 180s, task timeout 1200s, verifier timeout 600s; evaluation concurrency up to 128.
- **Scoring:** resolve rate (%); binary verifier outcome. PluginRSI reports 69.5 held-in / 73.3 held-out with Kimi-K3, vs Meta-Harness 64.4 / 66.7.

### 1.3 QA transfer — 150 held-in / 250 held-out across 8 domains

A custom multi-source QA suite designed to test **cross-domain harness transfer**. It samples **50 tasks per domain** with random seed 50, pins HF dataset revisions, performs a near-duplicate audit across splits, and stores compact records with `id`, `task`, `task_type`, `answer_mode`, `subject`, `input` (`question`, `context`, `choices`), `target` (`answers`, `answer_key`), `grading`, `source`, and `attributes` (`datasets/qa_transfer_v1/schema.json`).

| Role | Domain | Dataset source | Size |
|---|---|---|---:|
| Held-in (optimize) | Olympiad-Math | `Hothan/OlympiadBench` (`OE_TO_maths_en_COMP`) | 50 |
| Held-in | SciCite (citation-intent classification) | `allenai/scicite` | 50 |
| Held-in | SuperGPQA-Economics | `m-a-p/SuperGPQA` | 50 |
| Held-out | FinanceQA | `AfterQuery/FinanceQA` | 50 |
| Held-out | FrontierScience Olympiad | `openai/frontierscience` | 50 |
| Held-out | Olympiad-Physics | `Hothan/OlympiadBench` (`OE_TO_physics_en_COMP`) | 50 |
| Held-out | SuperGPQA-Law | `m-a-p/SuperGPQA` | 50 |
| Held-out | SuperGPQA-Medicine | `m-a-p/SuperGPQA` | 50 |

- **Grading methods** in schema: `exact_choice`, `exact_label`, `olympiadbench` (answer extraction/equivalence), `reference_judge` (LLM judge configured via `QA_JUDGE_*` env; max 3 calls, 120s timeout).
- **Solver:** Kimi-K3 for both optimization and held-out evaluation; accuracy rounded to 3 decimals.
- **Result:** held-in average 0.820, held-out average 0.588, overall 0.675 vs Meta-Harness 0.568 held-out. Transfer gains are smaller than SWE-bench because held-out domains differ substantially.

### PluginRSI benchmark-design lessons

1. **Pinned reproducibility:** pin HF dataset repo + exact commit SHA, publish split ID files, validate disjointness/sizes, and audit near-duplicates across splits.
2. **Held-in vs locked held-out:** optimize and select on held-in, never leak held-out; report both and cross-solver transfer.
3. **Balanced minibatches:** cheap mutation screening uses 10 solved + 10 unsolved tasks sampled independently per branch, reducing variance and focusing on failure modes.
4. **Two-tier evaluation:** full held-in validation for expensive recomposition, small balanced batches for many parallel mutations.
5. **Explicit environment budgets:** solver turns/tokens/timeout, task/verifier timeouts, Docker resource limits, concurrency, and max rollouts are part of the benchmark configuration.
6. **Transfer track:** a deliberately cross-domain split (optimize on math/economics/citation, test on finance/law/medicine/physics/science) tests whether harness gains are transferable mechanisms rather than domain-tuned prompts.

## 2. HarnessTTT benchmark suite (UW–Madison / NVIDIA / JHU / Stanford)

HarnessTTT does **not** use a standard QA benchmark. It evaluates harness optimization on **14 open-ended discovery / optimization tasks**, each framed as a black-box program-improvement campaign. Task descriptions, seed programs, and evaluators are largely inherited from the Finch/Evolution fine-tuning work (Lee et al., arXiv:2606.29082) and prior optimization suites; the paper reports no train/dev/test split.

### 2.1 The 14 tasks

| Task | Category | Native metric | Direction | Source / protocol |
|---|---|---|---|---|
| Erdős minimum overlap | Math construction | c₅ | ↓ | AlphaEvolve / OpenEvolve / Finch |
| AC1 (autocorrelation I) | Math construction | c₁ | ↓ | same |
| AC2 (autocorrelation II) | Math construction | c₂ | ↑ | same |
| CP26 (circle packing, n=26) | Math construction | sum of radii | ↑ | same |
| Hadamard | Math construction | determinant ratio | ↑ | same |
| AHC039 | Heuristic programming | contest total score | ↑ | AtCoder; ALE-Bench; 150-case official protocol |
| AHC058 (M) | Heuristic programming | contest total score | ↑ | same |
| EPLB | Systems algorithm design | balancedness | ↑ | ADRS suite (Cheng et al., arXiv:2510.06189) |
| PRISM | Systems algorithm design | combined score | ↑ | ADRS |
| LLM-SQL | Systems algorithm design | combined score | ↑ | ADRS |
| Txn | Systems algorithm design | combined score | ↑ | ADRS |
| TriMul | GPU kernel engineering | geometric-mean latency (µs) | ↓ | GPU MODE kernelbot; 7 fixed input shapes on H100 |
| V2 | Astrodynamics | evaluator score | ↓ | Finch/Evolution prior suite |
| scRNA | Biology denoising | evaluator score | ↑ | Finch/Evolution prior suite |

- Subsets: 11 tasks with published Finch-9B results; 13 tasks for ablations (adds V2, scRNA); all 14 for all-prior-method comparison (adds TriMul).
- No public task dataset/repo URL is explicitly given in the paper; links point to the source suites (AtCoder, ADRS, GPU MODE, Finch, OpenEvolve) and NexAU runtime.

### 2.2 Task interface and evaluation protocol

- **Each task provides:** a description `d_τ`, a **seed program** `x₀` with a marked editable region, and a **black-box evaluator** `m_τ`. The agent never sees evaluator code or ground truth.
- **Executor interface (`ctx`):** `get_program`, `get_best_program`, `best_score`, `stage_edit(code)`, `evaluate()`, `probe()` (subsampled score, ~8× cheaper, separately capped), `budget_left`, `list_task_inputs`, `read_input_sample`, `read_input_df`, scratch read/write, `log`.
- **Sandbox:** generated tools run with no network, general filesystem, or subprocess access; path resolution refuses evaluator/ground-truth locations; static import and self-test gates before execution.
- **Budgets:**
  - 9B executor: 20 outer rounds, `K=32` harness proposals/round, `B=20` evaluator calls per rollout, 600s per evaluation, 3h wall-clock per rollout → 640 candidate rollouts.
  - 27B executor: 20 rounds, `K=8`, `B=5`, 420s per evaluation → 160 candidate rollouts.
  - Each rollout score = best valid program score found; invalid/no valid program = failed (reward `-1`).
- **Scoring / normalization:** per-task native metric with explicit direction; for proposer reward, convert to combined score `f(x)` and normalize against incumbent `b_τ` and a hidden reference `u_τ` (reference used only for reward, never exposed to executor; leak guard rejects proposals containing it). Reward shaping + RLOO + max-sharpening are used for proposer RL.
- **Aggregation:** each task is a separate single search campaign; results are the selected valid outcome of one campaign, not across-campaign mean. A few tasks have caveats: LLM-SQL and Txn quarantined in some transfer comparisons; TriMul re-measured on one H100 in interleaved passes; V2/scRNA/TriMul lack external comparators under open-model scale.
- **Transfer evaluation:** freeze the learned harness and run it on GPT-5.5 (and cross-executor replay on five executors) to test transfer.

### HarnessTTT benchmark-design lessons

1. **Open-ended executable tasks are a different benchmark genre:** task = program + black-box evaluator + editable region, not prompt → single answer. Scalar metric can be continuous and direction-dependent.
2. **Budgeted evaluator calls:** `evaluate()` is expensive, `probe()` is a cheap subsample; both are capped. This controls search cost and forces efficient exploration.
3. **Hidden reference and leak guard:** reference `u_τ` is used only for reward normalization; agent cannot see evaluator code, ground truth, or reference in proposals.
4. **Incumbent-centric campaigns:** all candidates in a round start from the same incumbent program; only strict improvements advance it.
5. **Weakness to avoid in our setup:** no train/test split and single-campaign selected outcome make generalization claims weak. We should keep fixed held-in/held-out task splits (as PluginRSI does) and evaluate harness transfer across tasks and solvers.

## 3. How to use these designs for our 4-domain benchmark

| Domain | What PluginRSI gives us | What HarnessTTT gives us | Recommended adaptation |
|---|---|---|---|
| Coding | Proven fixed split + Docker setup for SWE-bench Verified (400/100) and Terminal-Bench 2.1 (59/30); command-line agent interface and verifier exit-code rewards | Seed program + editable region + evaluator-call budget paradigm for code/GPU-kernel optimization tasks | Use PluginRSI-style fixed held-in/held-out split (400/100 or 59/30) with pinned dataset revisions; borrow balanced minibatch from held-in (10 solved/10 unsolved). Optionally add executable optimization tasks if we want open-ended coding search |
| Robot | Two-tier evaluation (balanced mutation mini-batch + full held-in selection), cross-domain transfer track | Black-box environment evaluator with call budget; per-task success metric | ALFWorld: held-in = `valid_seen` subset, held-out = `valid_unseen`; balanced batches by solved/unsolved episodes; lock held-out; cap steps/time; log episode rollouts |
| 3D | Pinned split IDs, near-duplicate audit, held-in/held-out separation, cross-solver transfer | Executable artifact + hidden rubric/evaluator; reference used only for reward; budget per rollout | BlenderWorld has no official split: freeze stratified held-in/held-out IDs (e.g. start text-only 78), keep rubric hidden, budget judge calls, log evaluator version/model; do final full-223 locked evaluation |
| Math | QA transfer schema/grading: exact choice/label, olympiadbench symbolic grader, reference LLM judge; held-in Olympiad-Math vs held-out Olympiad-Physics | 5 math construction optimization tasks (Erdős, AC1/AC2, CP26, Hadamard) with scalar metrics and evaluator budget | Keep MATH-500 dev + AIME locked test with `math_verify`; optionally add a HarnessTTT-style "math optimization" track (executable seed program + scalar evaluator) if we want open-ended discovery in addition to QA |

### Concrete benchmark rules to adopt now

- Freeze dataset revisions and split ID files in the repo (like `datasets/swe/heldin400.jsonl`, `heldout.jsonl`); validate counts/disjointness and near-duplicate leakage.
- Maintain three splits per domain: held-in optimization set, held-in validation/selection set (can be same if large enough, split further if needed), locked held-out set; never expose held-out to proposer or selection.
- For plugin mutation screening, sample balanced minibatches of solved + unsolved tasks from held-in (e.g. 10 + 10), rotated per branch.
- Make solver budgets explicit per task (turns, tokens, timeout, tool-call limits, concurrency) and per benchmark run (max rollouts, wall-clock); record all costs.
- Define reward as task-native score (0..1 or normalized), with fixed direction; log raw metric and normalized reward separately.
- Include cross-solver transfer and cross-domain held-out evaluation (PluginRSI QA track) in final reports; run repeated seeds for variance.
- Keep harness/evaluator hidden from the agent; validate generated plugins in a sandbox (CPU/memory limits, restricted imports, no hidden-test access, leak guard).

## Sources

- PluginRSI: [arXiv:2609.32423](https://arxiv.org/abs/2609.32423) · [GitHub](https://github.com/syr-cn/PluginRSI) · [datasets directory](https://github.com/syr-cn/PluginRSI/tree/main/datasets) · [prepare_hf_data.py](https://github.com/syr-cn/PluginRSI/blob/main/scripts/prepare_hf_data.py) · [qa_transfer schema](https://github.com/syr-cn/PluginRSI/blob/main/datasets/qa_transfer_v1/schema.json)
- HarnessTTT: [arXiv:2610.17370](https://arxiv.org/abs/2610.17370) · [HTML](https://arxiv.org/html/2610.17370) · [HF Papers](https://huggingface.co/papers/2610.17370)
- Source suites referenced: [Finch/Evolution fine-tuning (Lee et al., arXiv:2606.29082)](https://arxiv.org/abs/2606.29082) · [ADRS systems tasks (Cheng et al., arXiv:2510.06189)](https://arxiv.org/abs/2510.06189) · [SWE-bench Verified](https://huggingface.co/datasets/SWE-bench/SWE-bench_Verified)
