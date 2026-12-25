# Related Work: HarnessTTT and PluginRSI

Research snapshot: 2026-12-21. See [BENCHMARK_STUDY.md](BENCHMARK_STUDY.md) for a focused breakdown of the task suites, splits, grading, and budgets used by both papers.

Both papers keep the executor model frozen and optimize the harness, but they make different choices about what a harness is, how candidates are proposed, and how they are retained.

| | **HarnessTTT** | **PluginRSI** |
|---|---|---|
| Paper | *HarnessTTT: Learn to Optimize Harness at Test-Time for Scientific Discovery* ([arXiv:2610.17370](https://arxiv.org/abs/2610.17370)) | *PluginRSI: Recursive Improvement of Agent Harnesses with Reusable Plugins* ([arXiv:2609.32423](https://arxiv.org/abs/2609.32423), [code](https://github.com/syr-cn/PluginRSI), MIT) |
| Authors / org | UW–Madison, NVIDIA, JHU, Stanford | USTC & Meituan |
| Harness representation | Partial executable YAML spec compiled over NexAU: system prompt, skills (card + playbook), generated Python tools, middleware hooks, control params (sampling, iteration caps, thresholds) | `H = ℋ(W, P)`: selected plugin set `P` (roles, tools, skills, memory) plus workflow `W`; plugins are versioned YAML + Python packages under `<library>/<kind>/<name>/<version>/` |
| What changes | LLM **proposer** policy weights φ (rank-64 LoRA) generate partial harness specs; executor frozen | A proposer LLM mutates one plugin or rewrites the workflow; executor frozen; no proposer weight updates |
| Search loop | Rounds over `K` proposals; each harness drives a budgeted discovery rollout; RL update on proposer | Per iteration: `N=8` parallel single-plugin mutations, then one recomposition from the updated plugin library |
| Key mechanism | Gap-normalized reward + RLOO + max-sharpening, clipped policy loss + KL; incumbent solution/harness retention; two-parent beam | Balanced minibatch (10 solved / 10 unsolved) comparative acceptance into a shared plugin library; full-validation acceptance for recomposed harness |
| Benchmarks | 14 discovery tasks: math (Erdős, AC1/AC2, CP26, Hadamard), heuristics (AHC039/AHC058), systems (EPLB, PRISM, LLM-SQL, Txn), astro/biology (V2, scRNA), GPU kernel (TriMul) | SWE-bench Verified (400 held-in / 100 held-out), Terminal-Bench-2.1 (59/30), QA (150 optimize / 250 held-out) |
| Main result | Frozen 9B executor beats OpenEvolve on all 11 Finch tasks; learned harness transfers to GPT-5.5 and matches/beats strongest reported system on 9/14 tasks | Held-out SWE-bench Verified: 65/60/52 across GPT/Kimi/GLM solvers (vs Meta-Harness 55/53/44) when optimized by GPT-5.6 Terra; mutation + recomposition ablations both hurt substantially |

## HarnessTTT

### Method

- **Executor frozen; proposer trained at test time.** Executor `M_0` is Qwen3.5-9B or 27B. Proposer `π_φ` has a persistent rank-64 LoRA adapter; its base weights are the KL reference. Only proposer-generated tokens receive gradients.
- **Executable harness spec.** A proposal is a *partial* YAML spec merged into the parent harness, so changing one component still yields a complete harness. Editable components: system prompt, skills, tools (Python functions with JSON schema), middleware (budget reminders, stall restarts, truncation), and control parameters (temperature, top-p/k, max tokens, iteration cap, middleware thresholds).
- **Validation and sandbox.** Schema/code validation, static import and forbidden-access checks, sandboxed self-test with `RLIMIT_CPU=20s` and `RLIMIT_AS=6GB`, at most two repair attempts, leak guard against reference scores. Invalid candidates are fail-closed; a round needs at least 6 valid proposals.
- **Rollout and score.** Each candidate harness guides one budgeted discovery rollout from the incumbent program; score is the best valid score found within `B` evaluator calls. Standard 9B setup: 20 outer rounds, `K=32`, `B=20` (27B: `K=8`, `B=5`). Each round launches `2K` trajectories (proposer episode + executor rollout per candidate).
- **Reward shaping.**
  - Gap-normalized gain `g_k = (s_k - b_τ) / Z_τ`, where `b_τ` is the incumbent score and `Z_τ = u_τ - b_τ` below a reference `u_τ`, otherwise `|b_τ| + ε`.
  - Shaped reward: `3 tanh(g_k/3)` for positive gains below reference, `max(-1, g_k)` for non-positive gains, `clip(g_k, -1, 5)` otherwise; invalid/failed candidates get `-1`; rewards within `1e-3` are collapsed to their mean.
  - RLOO advantage: `A_k = r̃_k - mean_{j≠k} r̃_j` (no group-std division).
  - **Max-sharpening**: interpolate RLOO with a sharpened softmax term `softmax(r̃/T)_k - 1/K` using `T = max(range/4, ε)` and `α = 0.3`.
  - Clipped PPO-like surrogate over proposer tokens plus low-variance KL (`β = 0.1`).
- **Retention and exploration.**
  - Only the best valid program in a round replaces the incumbent (strict improvement); incumbent harness is promoted only when the round's best beats historical best.
  - The proposer sees a compact digest (incumbent harness, truncated program, scores, stall flag), not full candidate history.
  - Two-parent beam: incumbent + a diversity-preserving runner-up (best candidate within 2% of top that adds a new component, else second-highest), with proposal slots dealt round-robin.

### Results and caveats

- Beats OpenEvolve on all 11 shared tasks with the same frozen 9B executor; circle packing 1.173 → 2.636; Erdős 0.380919 vs human reference 0.380927; beats fine-tuned Finch-9B on all 11.
- Tests transfer to GPT-5.5 (matches/exceeds strongest reported system on 9/14 tasks) and cross-executor replay of a fixed learned harness gives +1.2 to +13.4 mean normalized points across five executors.
- Ablations: RLOO dominates GRPO in this setting (GRPO reaches ~0.38 / 0.26 normalized vs RLOO endpoint 1.0 on CP26 / Hadamard); training proposer weights beats context-only editing; wider `K=32` scales better than smaller `K`.
- Contrast with **TTT-Discover**, which updates executor weights and needs ~25,600 rollouts/problem (50 × 512); HarnessTTT keeps adaptation explicit and transferable as harness artifacts.
- Caveats: single-campaign selected outcomes; reward/advantage is a heuristic, not an unbiased gradient; sandbox controls are protocol claims, not independently verified; initial program still affects final score; no public code repository link found in the paper.

## PluginRSI

### Method

- **Harness = workflow over atomized plugins.** `H = ℋ(W, P)`: deterministic compiler `ℋ` combines workflow `W` and plugin set `P`. Seed library has **75 plugins**: 20 roles, 16 tools, 31 skills, 8 memory mechanisms. Each plugin package has `plugin.yaml` (interface/config/input-output schema, prompts, rubrics, provenance) and Python code; references look like `tool/terminal/v0001`. Plugins are stored in a versioned shared **plugin library** (read-only during mutation).
- **Iteration (Algorithm 1):**
  1. **Plugin mutation**: `N=8` parallel branches. Each branch samples its own balanced minibatch `M` of `b=20` validation tasks (10 solved + 10 unsolved). The proposer sees `H`, minibatch score/traces, and writes one mutated plugin `p_i'` with the same kind/name, new version, compatible interface/config; everything else stays fixed. `p_i'` enters the library only if `S_M[H_i] > S_M[H]` on the *same* minibatch.
  2. **Harness recomposition**: one candidate per iteration. The proposer selects a plugin subset `P'` from the updated library and rewrites workflow `W → W'` (timing, information flow, context building, composition). Plugin implementations are frozen in this stage. Compile `H' = ℋ(W', P')`, score on all held-in validation `D_val`, accept only if `S[H'] > S[H]`.
  - The proposer is told: keep workflow files byte-for-byte unchanged during mutation except the selected reference; no dependency installation or hidden-test inspection; prefer transferable mechanisms over task-specific hacks; use direct string equality for dedup; record provenance.
- **Setup:** 15 optimization iterations (baselines 25), 400 full-validation solver rollouts + 8 × 20 mutation rollouts = **560 solver rollouts/iteration**, proposer max 40 turns, solver max 20 turns, timeout 360 s. Proposers: GPT-5.6 Terra or Kimi-K3; solvers: GPT-5.6 Terra, Kimi-K3, GLM-5.2. SWE-bench Verified split: 400 held-in / 100 held-out.
- **Growth pattern:** library grows 75 → 132 plugins over 15 steps across all four categories; final candidates ~1,300 LoC vs ~400 for Meta-Harness, with workflow staying below 300 LoC.

### Results, ablations, caveats

- SWE-bench Verified held-out resolve (GPT / Kimi / GLM solvers): Meta-Harness 55/53/44 vs PluginRSI 65/60/52 with GPT-5.6 Terra optimizer; Kimi-K3 optimizer: 60/63/59 vs 64/69/64. Terminal-Bench-2.1: 69.5 held-in / 73.3 held-out vs 64.4 / 66.7.
- Transfer: GPT-optimized harness retains gains on Kimi (60) and GLM (52) without reoptimization; Kimi-optimized retains 64 on both.
- Ablations (Kimi-optimized, held-out GPT/Kimi/GLM): remove plugin mutation → 49/57/50; remove recomposition → 57/59/60; Meta-Harness + plugin library gives little gain — mutation and recomposition are complementary.
- Reuse experiment: starting from the initial harness with the evolved library reaches 69% held-out after two evolution steps vs 65% without reuse (and ~70% after three steps from the evolved harness).
- Caveats: single-plugin mutation misses mechanisms requiring coordinated changes; gains shrink on dissimilar QA domains; library governance over long runs is open; balanced minibatch acceptance is noisy.

## Implications for our Harness Learning design

| Dimension | Current repo | What these papers suggest |
|---|---|---|
| Plugin representation | pi packages with static `pi.harness` metadata; 11 fixture plugins; actions only select/upgrade/delete existing plugins | Add versioned executable plugins with provenance and mutable/generated implementations; separate `workflow` from plugins; support roles/skills/tools/memory kinds |
| What evolves | Linear-softmax PPO/GRPO outer policy over plugin subset + operation + version | Add an LLM-proposer strategy (mutate one plugin; recompose workflow) alongside our PPO/GRPO policies; HarnessTTT shows RL-trained proposer with RLOO/max-sharpening can outperform context-only editing |
| Search granularity | Joint action over subset across all domains each round | PluginRSI's two-stage loop: single-plugin mutation on balanced solved/unsolved minibatches, then full-dev recomposition; avoids overwriting working mechanisms |
| Acceptance/filtering | Candidate evaluated on rotating dev batches, score advances profile | Add balanced minibatch test (`10 solved / 10 unsolved` or domain equivalent) + strict parent improvement before library admission; full-dev validation before workflow replacement |
| Memory of mechanisms | No persistent library beyond catalog; policy artifact stores weights only | Shared versioned plugin library with dedup, provenance, and reuse across runs; archived candidates/attempts to avoid repeated failures |
| Exploration/retention | PPO buffer / GRPO group best-candidate | HarnessTTT-style incumbent solution/harness retention, two-parent beam (incumbent + diversity runner-up), compact experience digest, validation gate |
| Reward design | `overall - costPenalty × ops`; GRPO group-relative advantage; PPO critic | Gap-normalized reward to reference, invalid `-1`, RLOO over group, max-sharpening; KL to frozen proposer reference; no parameter updates to executor |
| Validation/safety | Task schema + generated reward plugin validation | Executable harness validation: schema/code checks, restricted imports, sandbox self-test with CPU/memory limits, leak guard, deterministic materialization/compilation |
| Evaluation protocol | Locked test split after evolution; mock or pi backend | Report held-out score and cross-solver transfer; pin splits (e.g. 400/100) and budgets; repeat trials to quantify variance; evaluate workflow vs plugin contributions via ablations |
| Budgeting | 10h wall-clock, logged tokens/cost | Budget per rollout and count of evaluator calls explicitly; compare methods at matched rollouts/evals; PluginRSI logs 560 rollouts/iteration |

### Practical next steps (smallest first)

1. **Extend the catalog/profile schema** with plugin kind (`role`, `skill`, `tool`, `memory`, `workflow`), provenance/version refs, and a persistent library directory under `<stateDir>/plugin-library/`; keep existing fixture plugins backward-compatible.
2. **Add library-aware evaluation in meta plugin**: balanced minibatch selection from task trace history (solved vs unsolved), strict parent comparison on identical minibatch, full-dev recomposition acceptance, dedup by canonical effective harness hash.
3. **Add a `strategy-pluginrsi` provider** registering the mutation/recomposition prompts and loop, while retaining Plugin-PPO/GRPO as alternative strategies. Because our meta plugin owns registry/eval/runner, it can host the library and validation sandbox; the strategy plugin owns proposal generation and acceptance policy.
4. **Add a `strategy-harnessttt`-style RL proposer option later**: partial harness spec proposals, executable validation, gap-normalized shaped reward, RLOO + max-sharpening, two-parent beam; keep the linear PPO/GRPO policies as cheap ablations.
5. **Adopt PluginRSI-style benchmark splits** for our real benchmark adapters: e.g. SWE-bench Verified 400/100 or Terminal-Bench 2.1 59/30; report cross-solver transfer and budget-matched comparisons.

## Sources

- HarnessTTT: [arXiv:2610.17370](https://arxiv.org/abs/2610.17370) · [HTML](https://arxiv.org/html/2610.17370) · [HF Papers](https://huggingface.co/papers/2610.17370) · [project page](https://gray311.github.io/harnessrl/)
- PluginRSI: [arXiv:2609.32423](https://arxiv.org/abs/2609.32423) · [HTML](https://arxiv.org/html/2609.32423v2) · [GitHub](https://github.com/syr-cn/PluginRSI) · [project page](https://syr-cn.github.io/PluginRSI/)
- Related: [Harness Learning Enables Generalizable Test-Time Adaptation](https://arxiv.org/abs/2609.35738) · [TTT-Discover](https://arxiv.org/abs/2607.18235) · [Meituan CARE RSI](https://arxiv.org/abs/2611.02839)
