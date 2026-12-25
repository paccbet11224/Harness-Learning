# Benchmarks & Tasks

> Research snapshot: 2026-12-21. Benchmark versions, task counts, and evaluator pins change; pin dataset revisions/container tags when running experiments.

## Recommended real benchmarks

| Domain | Primary recommendation | Size / splits | Native scoring | Lightweight / alternative | Runtime |
|---|---|---|---|---|---|
| Coding | **Terminal-Bench 2.0** (`terminal-bench@2.0`) | 89 curated Docker tasks | per-task `tests/test.sh` + pytest, binary pass/fail | SWE-bench Verified (500, FAIL_TO_PASS tests); Aider Polyglot (225, pass@2); SWE-bench Pro (1,865 total; 731 public v1 / 642 public v2) | Docker + `uv` / Harbor |
| Robot | **ALFWorld** | 3,553 train / 140 `valid_seen` / 134 `valid_unseen`; 6 task families | environment success predicate `infos["won"]` (0/1), 30–50 step cap | LIBERO + LIBERO-Plus (130 / 10,030 perturbed); ManiSkill3 (~62 tasks / 12 domains); EmbodiedBench (1,128 tasks, 4 envs) | ALFWorld: CPU Python; others: GPU simulator |
| 3D | **BlenderWorld** | 223 tasks: 78 text-only, 130 image+text, 15 video+text; 2,651 binary rubrics; 9 categories / 22 subcategories | public `bw evaluate`: 0.5 × weighted rubric score + 0.5 × 8-dimension VLM rating; missing/invalid `.blend` = 0 | BlenderArena / custom Blender scene checks | Linux, Blender 4.2.10, Node 22.17.0, ffmpeg, Claude Code 2.1.220 CLI, vision endpoint; GPU Cycles recommended (CPU supported) |
| Math | **MATH-500 + AIME 2024/2025** | MATH-500: 500 problems, 7 subjects, levels 1–5; AIME: 30 integer problems per year | answer extraction (last `\boxed{}`) + symbolic/numeric equivalence via `math_verify`; AIME exact integer | OlympiadBench (674 English text-only math problems) | CPU Python; no simulator |

### Coding details

- **Terminal-Bench 2.0** — [repo](https://github.com/harbor-framework/terminal-bench-2) (Apache-2.0) · run with [Harbor](https://github.com/laude-institute/harbor):
  ```bash
  uv tool install harbor
  uv run harbor run --dataset terminal-bench@2.0 --agent oracle --n-concurrent 4
  ```
  Each task is a Docker environment with hidden verifier tests (`tests/test.sh` / pytest); reward is binary. Harbor is the supported harness, with `terminus-2`, `claude-code`, `codex`, `openhands`, `mini-swe-agent` and others as agent adapters. Recommended primary for a 10-hour evolution budget because tasks are self-contained, fast, and strongly harness/scaffold-sensitive.
- **SWE-bench Verified** — [repo](https://github.com/SWE-bench/SWE-bench) (MIT) · [dataset card](https://huggingface.co/datasets/princeton-nlp/SWE-bench_Verified): 500 human-validated issues over 12 Python repos; evaluation is Dockerized and uses `FAIL_TO_PASS` / `PASS_TO_PASS` tests. Use a frozen stratified subset (e.g. 50 dev / 50 locked test) as a recognizable headline. By 2026 there are public contamination concerns; report alongside a newer benchmark.
- **SWE-bench Pro** — [repo](https://github.com/scaleapi/SWE-bench_Pro-os) · [public dataset](https://huggingface.co/datasets/ScaleAI/SWE-bench_Pro): 1,865 total tasks across 41 repos; public v1 has 731 tasks and the revised v2 public set has 642 tasks with a 51-task `hard` subset. Heavier and more contamination-resistant; use for the final headline table if budget allows.
- **Aider Polyglot** — 225 hardest Exercism exercises across C++, Go, Java, JS, Python, Rust; scored with unit tests (pass@2). Good lightweight edit-strategy signal, though upstream updates have slowed; use as a fallback, not the main 2026 headline.

### Robot details

- **ALFWorld** — [repo](https://github.com/alfworld/alfworld) (MIT; ICLR 2021) · [paper](https://arxiv.org/abs/2010.03768):
  ```bash
  pip install alfworld[full]
  alfworld-download
  ```
  Text-based household tasks aligned with ALFRED; the agent emits admissible text actions, receives text observations, and is scored by the environment's binary success signal. `valid_seen` (140) is suitable for dev batches and `valid_unseen` (134) is the standard locked test split; use a fixed step cap (commonly 30–50) and report mean success. Best fit for pi-based harness evolution because it is CPU-only, deterministic, and has native reward.
- **LIBERO / LIBERO-Plus** — [repo](https://github.com/Lifelong-Robot-Learning/LIBERO) (code MIT, datasets CC BY 4.0) · [LIBERO-Plus paper](https://arxiv.org/abs/2510.13626): original 130 tasks in 4 suites (Spatial/Object/Goal × 10 + LIBERO-100 split 90/10); LIBERO-Plus adds 10,030 perturbed tasks over 7 axes. Original LIBERO is near-saturated in 2026; GPU/RoboSuite/MuJoCo required and the agent must act through a control wrapper.
- **ManiSkill3** — [repo](https://github.com/mani-skill/ManiSkill) (Apache-2.0): ~62 tasks / 12 domains, GPU-parallel SAPIEN simulator; good for low-level manipulation but not a text-first agent interface.
- **EmbodiedBench** — [repo](https://github.com/EmbodiedBench/EmbodiedBench) (ICML 2025 Oral): 1,128 test tasks across EB-ALFRED, EB-Habitat, EB-Navigation, EB-Manipulation; supports text-only (`language_only`) and multimodal LLM agents, but requires three conda environments and heavy simulators (AI2-THOR, Habitat, CoppeliaSim).

### 3D details — BlenderWorld

- Official links: [GitHub `QwenLM/BlenderWorld`](https://github.com/QwenLM/BlenderWorld) (MIT) · [paper arXiv:2610.23986](https://arxiv.org/html/2610.23986) · [dataset on Hugging Face `Qwen/BlenderWorld`](https://huggingface.co/datasets/Qwen/BlenderWorld) · [ModelScope mirror](https://modelscope.cn/datasets/Qwen/BlenderWorld) · [project page](https://blenderworld.github.io/).
- 223 neutral tasks (`bw_0001`–`bw_0223`), 2,651 weighted binary criteria (weights 1/2/3; 1,107 render criteria + 1,544 Blender scene-inspection criteria), 145 multimodal tasks (130 image, 15 video), 59 with spec attachments.
- Submission is a ZIP with `final.blend` at the root plus requested renders/videos/textures. No `.blend` → score 0.
- Public CLI:
  ```bash
  python -m pip install -e .
  bw download --output data/BlenderWorld
  bw verify data/BlenderWorld
  bw prepare --dataset data/BlenderWorld --task-id bw_0001 --output work/bw_0001
  bw pack-submission --source model-output --task-id bw_0001 --output submissions/bw_0001.zip
  bw evaluate --dataset data/BlenderWorld --submissions submissions \
    --task-id bw_0001 --output runs/one-task --dry-run
  bw evaluate --dataset data/BlenderWorld --submissions submissions \
    --task-id bw_0001 --output runs/one-task --resume
  ```
- Evaluation requires Linux, Python 3.10+, Blender 4.2.10, Node.js 22.17.0, ffmpeg/ffprobe, and Claude Code 2.1.220 CLI credited to your Anthropic-compatible endpoint; the vision judge uses `JUDGE_API_ENDPOINT`, `JUDGE_API_KEY`, `JUDGE_MODEL`. A GPU with Cycles support is recommended; CPU Cycles works at the same resolution/samples.
- There is no official train/test split. Freeze our own split file in the repo (for example stratified dev/test over the 78 text-only tasks, with hidden rubrics), and use `--dry-run` before spending judge calls. Evaluate the full 223 tasks only for the final locked benchmark if budget permits.

### Math details

- **MATH-500** — [dataset card `HuggingFaceH4/MATH-500`](https://huggingface.co/datasets/HuggingFaceH4/MATH-500): 500 competition math problems with `problem`, `answer`, `solution`, `subject`, `level` fields; answers are expressions/LaTeX, not only integers.
- **AIME 2024/2025** — [AIME 2024 (`HuggingFaceH4/aime_2024`)](https://huggingface.co/datasets/HuggingFaceH4/aime_2024), [AIME 2025 (`yentinglin/aime_2025` / `math-ai/aime25`)](https://huggingface.co/datasets/yentinglin/aime_2025): 30 problems per year, integer answers 0–999. Because AIME is small, report average over multiple samples/seeds to reduce variance.
- **Grading** — use [`huggingface/Math-Verify`](https://github.com/huggingface/Math-Verify) (Apache-2.0) to extract the final answer and check symbolic/numeric equivalence; keep a rule-only fallback for integer AIME answers. Do not use plain string exact match for MATH-500.
- **OlympiadBench** — 674 English text-only math problems; harder fallback if MATH-500 saturates.

## Fitting real benchmarks into this repo

Current `benchmarks/<domain>/{dev,test}.json` files are lightweight smoke fixtures. Real adapters should preserve the same `TaskSpec` contract and add one of:

- `scoring: { "type": "command", "command": "..." }` for external verifiers (e.g. `math_verify`, Harbor verifier, ALFWorld episode scorer, `bw evaluate` JSON wrapper), or
- a `reward-plugin` / synthesized scorer when the benchmark exposes a per-task verdict, or
- a domain runner that executes the agent inside the benchmark's environment and returns a 0..1 score.

Suggested first real protocol under the 10h budget:

1. **Coding**: Terminal-Bench 2.0 with a pinned dataset version; rotating dev batches of 4–8 tasks, locked test subset of 20–30 tasks; fallback SWE-bench Verified 50/50.
2. **Robot**: ALFWorld dev batches of 4–8 from `valid_seen`, locked test subset from `valid_unseen`; fixed step cap and deterministic seeds.
3. **3D**: BlenderWorld text-only subset first (stratified dev/test), hidden rubrics; full 223-task evaluation only at the end. Log judge model/endpoint and evaluator version.
4. **Math**: MATH-500 dev split (e.g. 400 dev / 100 held-out) with AIME 2025 as an additional locked test; `math_verify` scoring.

Pin dataset revisions, container tags, judge models, and evaluation seeds; run repeated rollouts because harness effects interact with stochastic model/tool execution.

## Task schema

Benchmark directories follow `benchmarks/<domain>/dev.json` and `benchmarks/<domain>/test.json`:

```json
[
  {
    "id": "coding-001",
    "domain": "coding",
    "prompt": "Write `add(a, b)` and reply with the output for add(2, 3).",
    "scoring": { "type": "exact", "expected": "5" },
    "validation": []
  }
]
```

Scoring types:

- `exact`: trimmed lowercase exact match
- `contains`: substring match (case-insensitive)
- `regex`: regex match
- `numeric`: numeric tolerance / absolute difference
- `command`: external command specified in `scoring.command`; receives `PI_HARNESS_TASK_ID`, `PI_HARNESS_OUTPUT`, `PI_HARNESS_OUTPUT_FILE` and prints a score 0..1
- `reward-plugin`: load `<stateDir>/reward-plugins/<pluginId>/src/index.ts` and call its `score(task, output)`

If `scoring` is absent, the meta plugin creates a reward plugin package from the task `expected` / validation hints or a template, then uses it for scoring.

## Fixture mock backend

For offline development and tests, `PI_HARNESS_BACKEND=mock` evaluates the fixture catalog analytically using the `mock` metadata in `packages/meta-plugin/fixtures/catalog.json`:

- per-plugin/version domain weights,
- simple synergy pairs,
- deterministic per-task noise from hash(taskId, profile).

This backend is not a model; it exists so PPO/GRPO evolution loops, traces, TUI and budget logic can be verified quickly.

## Sources

- [BlenderWorld GitHub](https://github.com/QwenLM/BlenderWorld) and [arXiv:2610.23986](https://arxiv.org/html/2610.23986)
- [Terminal-Bench 2.0 GitHub](https://github.com/harbor-framework/terminal-bench-2) and [Harbor](https://github.com/laude-institute/harbor)
- [SWE-bench GitHub](https://github.com/SWE-bench/SWE-bench) and [SWE-bench Pro](https://huggingface.co/datasets/ScaleAI/SWE-bench_Pro)
- [ALFWorld GitHub](https://github.com/alfworld/alfworld)
- [LIBERO GitHub](https://github.com/Lifelong-Robot-Learning/LIBERO), [LIBERO-Plus](https://arxiv.org/abs/2510.13626), [ManiSkill](https://github.com/mani-skill/ManiSkill), [EmbodiedBench](https://github.com/EmbodiedBench/EmbodiedBench)
- [MATH-500](https://huggingface.co/datasets/HuggingFaceH4/MATH-500), [AIME 2025](https://huggingface.co/datasets/yentinglin/aime_2025), [Math-Verify](https://github.com/huggingface/Math-Verify)
