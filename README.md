<div align="center">

# ACL27-Harness-Learning

**Modular harness evolution for the [pi](https://github.com/earendil-works/pi) coding agent.**

A harness is a composition of pi packages — shared plugins, domain plugins, and a meta plugin. Evolution searches over plugin compositions across coding, robot, 3D (Blender), and math domains using pluggable PPO-style / GRPO-style outer strategies.

![Node](https://img.shields.io/badge/node-%E2%89%A522.19-339933?logo=node.js&logoColor=white)
![pi packages](https://img.shields.io/badge/pi%20packages-meta%20%2B%20strategies-8b5cf6)
![runtime deps](https://img.shields.io/badge/runtime%20deps-0-0ea5e9)
![tests](https://img.shields.io/badge/tests-15%20passing-22c55e)
![license](https://img.shields.io/badge/license-MIT-blue)

English | [简体中文](README.zh-CN.md)

</div>

---

## Why Harness Learning?

Most agent work fixes the model and tunes the prompt by hand. Here the **model weights θ stay frozen** and the **harness H is learned**: which pi plugins are installed, at which versions, and in which combination. Plugins are fine-grained, reusable pi third-party packages; a harness is the subset of plugins routed to a task.

- **Modular plugins = pi packages** — every candidate `s_i = (z_i, c_i)` is an installable pi package with `pi.harness` metadata (role, domains, capabilities, versions).
- **Harness = shared + domain + meta** — shared plugins serve every domain, domain plugins activate only for matching tasks, and the meta plugin orchestrates everything except the evolution strategy.
- **Strategy plugins are separate** — meta plugin and one strategy plugin (Plugin-PPO or Plugin-GRPO) are required together; the policy parameters φ live as a JSON artifact inside the strategy plugin package.
- **Joint cross-domain evolution** — each round samples one joint plugin action (CREATE / DELETE / UPGRADE on a proper subset of plugins) and evaluates it across all four domains on fixed, rotating dev batches.
- **Two self-developed outer strategies** — modeled on the PPO and GRPO narratives (clipping, critic/baseline, group-relative advantages), but operating on plugin-composition actions, not LLM tokens or real LLM RL.
- **Benchmark-native rewards first** — tasks prefer their own scoring; when a task lacks one, the meta plugin synthesizes and validates a reward-scoring plugin on the spot.
- **Real pi or offline mock** — deterministic mock backend for smoke tests, real `pi --mode rpc` backend with the selected plugin extensions loaded for actual evaluation.

## Architecture

```text
┌────────────────────────────── pi workspace ──────────────────────────────┐
│  task prompt + task workspace                                            │
│       │                                                                  │
│       ▼                                                                  │
│  meta plugin  @acl27/pi-harness-meta          (install separately)       │
│   ├─ catalog / capability registry                                       │
│   ├─ harness profile + joint action executor (CREATE/DELETE/UPGRADE)     │
│   ├─ domain router  → shared plugins + matching domain plugins           │
│   ├─ evaluation runner  (mock | pi RPC) + rotating dev batches           │
│   ├─ tasks, native scoring, reward-plugin synthesis & validation         │
│   ├─ trace/state store, final-harness export, CLI, TUI, pi tools         │
│   └─ strategy registry lookup ───────────────┐                           │
│                                              │ requires one              │
│  strategy plugin (choose one)                ▼                           │
│   ├─ @acl27/pi-harness-strategy-ppo   (Plugin-PPO: critic + clip)        │
│   └─ @acl27/pi-harness-strategy-grpo  (Plugin-GRPO: group rel. adv.)     │
│        └─ φ = artifacts/policy.json (inside the strategy package)        │
└──────────────────────────────────────────────────────────────────────────┘
```

The meta plugin never contains an evolution algorithm, and a strategy plugin never contains registry, evaluation, or routing. Without a loaded strategy plugin, `harness_evolve` fails with an explicit error.

## Requirements

- **Node.js ≥ 22.19** (`.nvmrc` pins Node 22)
- **pi CLI** (`@earendil-works/pi-coding-agent`; `scripts/setup.sh` installs it if missing)
- Optional: a DeepSeek / OpenAI-compatible API key for real pi evaluation

## Installation

### One command (clone anywhere)

```bash
git clone <this repo> harness-learning
cd harness-learning
bash scripts/setup.sh
```

`scripts/setup.sh` installs nvm if missing, selects Node 22, installs workspace deps, installs the `pi` CLI if missing, and registers the meta plugin with `pi install`.

Strategy plugins must be installed separately:

```bash
pi install "$PWD/packages/strategy-ppo"     # or
pi install "$PWD/packages/strategy-grpo"
```

Or let setup register everything: `bash scripts/setup.sh --with-strategies`. Use `--no-register` to skip pi registration.

### Manual setup

```bash
nvm use                          # Node >= 22.19
npm install --ignore-scripts
pi install packages/meta-plugin
pi install packages/strategy-ppo # required pairing
```

### Environment

Copy `.env.example` to `.env` in the repository root or your pi workspace root:

```bash
cp .env.example .env
```

Precedence: real process environment > workspace `.env` > repo-root `.env` > package-root `.env`. `.env` is gitignored; never commit keys.

## Quick start

### 1. Inspect plugins and strategies

```bash
npm run harness -- status
npm run harness -- plugins
npm run harness -- strategies
```

### 2. Run a fast offline evolution (mock backend)

```bash
npm run harness -- evolve --strategy ppo  --backend mock --rounds 20
npm run harness -- evolve --strategy grpo --backend mock --rounds 20
```

The mock backend is deterministic and requires no API key. It runs the complete loop: bare-pi baseline, rotating four-domain dev batches, joint plugin actions, strategy updates, locked test evaluation, and final harness export.

### 3. Evolve with real pi executions

```bash
# Put DEEPSEEK_API_KEY / OPENAI_API_KEY in .env first
npm run harness -- evolve --strategy ppo --backend pi \
  --rounds 100 --hours 10 --batch-size 4 --model deepseek/deepseek-flash
```

Each task launches a fresh `pi --mode rpc` session with the candidate profile's routed plugin extensions loaded (`-e <plugin extension>`). The selected fixture plugins inject domain-specific guidance through pi's `before_agent_start` hook, so different compositions produce genuinely different agent behavior and token usage.

### 4. Evaluate a saved harness explicitly

```bash
npm run harness -- evaluate --split test --backend mock
npm run harness -- evaluate --split dev  --backend pi --profile .pi/harness/final-harness.json
```

### 5. TUI dashboard

```bash
npm run tui -- --workspace .          # interactive
npm run tui -- --workspace . --once   # human-readable snapshot
npm run tui -- --workspace . --json   # machine-readable snapshot
```

The zero-dependency TUI shows budget/round status, the active profile and capability catalog, per-domain history, and live refreshes as `state.json` changes. Keys: `r` refresh, `q` / `Ctrl+C` / `Ctrl+D` quit. Options: `--workspace`, `--state-dir`, `--catalog`, `--poll <ms>`, `--once`, `--json`. Honors `NO_COLOR`.

### 6. Inside pi

With meta + one strategy plugin installed (or explicitly loaded):

```bash
pi -e packages/meta-plugin/src/index.ts -e packages/strategy-ppo/src/index.ts
```

| Tool / command | Purpose |
|---|---|
| `harness_status` | Workspace, catalog, loaded strategies, last run scores and final profile |
| `harness_plugins` | Candidate plugins with role, domains, capabilities, versions, active version |
| `harness_evolve` | Run evolution with the separately installed strategy plugin (`strategy`, `rounds`, `budget_hours`, `backend`, `batch_size`, `group_size`, `seed`, `reset_policy`) |
| `harness_evaluate` | Evaluate the current final profile or bare-pi baseline (`split`, `backend`, `empty`) |
| `/harness` | Print the status summary in the pi UI |
| `/harness-ppo`, `/harness-grpo` | Strategy plugin commands showing policy artifact status and update count |

Without a strategy plugin loaded, `harness_status` lists strategies as `(none — install a strategy plugin separately)` and `harness_evolve` returns an explicit error.

## How a round works

```text
                     ┌─ baseline: empty profile (bare pi) on round-0 dev batch
start ──► evaluate ──┤
                     └─ candidate profile(s) from strategy plugin
                               │
                               ▼
         joint action: CREATE / DELETE / UPGRADE over subset S
         (1 ≤ |S| < n; applied across all domains)
                               │
                               ▼
         evaluate on fixed rotating dev batches for every domain
         reward = overall score − costPenalty × |operations|
                               │
                               ▼
         strategy plugin updates φ and persists artifacts/policy.json
                               │
                               ▼
         repeat until rounds or 10h wall-clock budget is exhausted
                               │
                               ▼
   locked test split evaluation → final-harness.json + summary.json
```

- **All domains every round**: coding, robot, 3d, math.
- **Rotating dev batches**: deterministic selection seeded per domain and round, so fixed small batches rotate over time.
- **Actions**: `subsets` must be non-empty and, when more than one plugin exists, a proper subset (`1 ≤ m < n`); duplicate operations and illegal version transitions are rejected.
- **Final export**: `<stateDir>/final-harness.json` and `<runDir>/final-harness.json` contain the winning profile, per-domain test scores, and run metadata.

### The two strategies

| | Plugin-PPO | Plugin-GRPO |
|---|---|---|
| Policy | Factorized categorical: subset selection, per-plugin operation, version choice | Same factorized policy |
| Learning signal | Clipped surrogate objective with critic baseline and GAE-style returns | Group-relative advantage, no critic |
| Sampling | One rollout per round; updates when rollout buffer fills | G group candidates on the same dev batch; best candidate advances the profile |
| Artifact | `{ algorithm: "ppo", featureDim: 8, sel, op, m, critic, updates, ... }` | `{ algorithm: "grpo", featureDim: 8, sel, op, m, updates, ... }` |
| Provider hooks | `sampleActions`, `updateBatch`, `loadPolicy`, `savePolicy` | `sampleActions`, `updateGroup`, `loadPolicy`, `savePolicy` |

Both are linear-softmax outer policies over hand-engineered features of the profile, action, and state; no LLM is trained. Policy artifacts live inside the strategy plugin (`packages/strategy-<id>/artifacts/policy.json`), overridable with `--policy-dir` or `PI_HARNESS_POLICY_DIR`. Use `--reset-policy` to start fresh.

## Plugins and catalog

Candidate plugins are described by a catalog JSON (default: `packages/meta-plugin/fixtures/catalog.json`) that points at real pi package directories. Each package carries `pi.harness` metadata:

```json
{
  "name": "@fixture/shared-verifier-v1",
  "version": "1.0.0",
  "pi": {
    "extensions": ["./src/index.ts"],
    "harness": {
      "id": "shared-verifier",
      "role": "shared",
      "domains": ["coding", "robot", "3d", "math"],
      "capabilities": ["verification", "self-check"],
      "description": "Cross-domain answer verification and self-check"
    }
  }
}
```

The bundled fixture catalog has **11 plugin ids / 16 pi packages** across `shared`, `coding`, `robot`, `3d`, and `math`, including upgrade paths (`1.0.0` → `1.1.0`). The meta plugin maintains a capability view of every plugin so task routing and policy features can reason about what each plugin provides.

See [docs/PLUGIN_PROTOCOL.md](docs/PLUGIN_PROTOCOL.md) for the full catalog/profile/action/strategy/reward-plugin schemas.

### Reward plugins

Tasks may declare native `scoring` (`exact`, `contains`, `regex`, `numeric`, `command`) or reference a `reward-plugin`. If a task has no scorer (`scoring` missing or `reward-plugin` without an existing package), the meta plugin synthesizes a pi package under `<stateDir>/reward-plugins/<pluginId>/`:

```text
reward-plugins/reward-<domain>-<hash>/
├── package.json        # pi.harness role: "scorer"
└── src/index.ts        # export function score(task, output): number
```

The synthesized scorer is validated against the task's `validation` examples (`shouldPass` / `expectedScore`) before use; invalid scorers raise an error.

## Benchmarks

The repo ships lightweight smoke benchmarks under `benchmarks/<domain>/{dev,test}.json` for coding, robot, 3d, and math (6 dev + 4 test tasks per domain, native exact/contains/numeric scoring) so the full loop runs immediately.

For real research runs, replace them with the benchmarks recommended in [docs/BENCHMARKS.md](docs/BENCHMARKS.md) (SWE-bench Verified / Aider for coding, ALFWorld / ManiSkill for robot, BlenderWorld for 3d, MATH-500 / AIME for math) or point `--benchmarks` at your own directory with the task schema described there.

## CLI reference

```bash
npm run harness -- <command> [options]
```

| Command | Description |
|---|---|
| `evolve` | Run evolution with a strategy plugin (`ppo`, `grpo`, or path) |
| `evaluate` | Evaluate the final/selected harness on dev or test tasks |
| `plugins` | List catalog plugins, versions, and capabilities |
| `strategies` | Show available strategy plugin packages |
| `status` | Show saved state for a workspace |
| `help` | Show usage |

Common options: `--workspace <dir>`, `--catalog <file>`, `--benchmarks <dir>`, `--state-dir <dir>`, `--backend <mock|pi>`, `--model <pattern>`, `--policy-dir <dir>`, `--domains <a,b,c>`, `--parallel <n>`, `--task-timeout-ms <n>`, `--pi-bin <path>`.

`evolve` options: `--strategy <ppo|grpo|path>`, `--rounds <n>`, `--hours <n>`, `--batch-size <n>`, `--group-size <n>`, `--ppo-batch <n>`, `--seed <n>`, `--cost-penalty <n>`, `--reset-policy`, `--no-test`.

`evaluate` options: `--split <dev|test>`, `--profile <file>`.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `PI_HARNESS_DIR` | `<workspace>/.pi/harness` | State, traces, reward plugins, final harness |
| `PI_HARNESS_BACKEND` | `mock` | `mock` or `pi` |
| `PI_HARNESS_BUDGET_HOURS` | `10` | Wall-clock training budget |
| `PI_HARNESS_STRATEGY` | `ppo` | Default strategy id |
| `PI_HARNESS_CATALOG` | bundled fixtures | Candidate plugin catalog path |
| `PI_HARNESS_BENCHMARKS_DIR` | `<workspace>/benchmarks` or bundled | Benchmark root with `<domain>/dev.json` and `test.json` |
| `PI_HARNESS_BATCH_SIZE` | `4` | Rotating dev batch size per domain per round |
| `PI_HARNESS_GROUP_SIZE` | `4` | GRPO group size |
| `PI_HARNESS_PPO_BATCH` | `4` | PPO rollout batch size before update |
| `PI_HARNESS_MAX_ROUNDS` | `20` | Maximum rounds |
| `PI_HARNESS_SEED` | `42` | Deterministic selection/sampling seed |
| `PI_HARNESS_COST_PENALTY` | `0.002` | Per-operation reward penalty |
| `PI_HARNESS_PARALLEL` | `4` | Parallel evaluation workers |
| `PI_HARNESS_POLICY_DIR` | strategy `artifacts/` | Policy artifact directory override |
| `PI_HARNESS_MODEL` | `deepseek/deepseek-flash` if `DEEPSEEK_API_KEY` is set | Model passed to pi for real backend |
| `PI_HARNESS_PI_BIN` | `pi` | pi executable |
| `PI_HARNESS_TASK_TIMEOUT_MS` | `180000` | Per-task pi timeout |

## Data layout

```text
<workspace>/.pi/harness/
├── state.json                   # latest run status/profile/history for TUI + status
├── final-harness.json           # exported final harness profile + test summary
├── reward-plugins/              # synthesized reward pi packages
├── runs/<timestamp>-<strategy>/
│   ├── manifest.json
│   ├── events.jsonl             # run_start, baseline, round, policy_update, run_end...
│   ├── summary.json
│   ├── policy-snapshots/        # per-update policy artifacts
│   └── final-harness.json
└── ...
```

Strategy policy artifacts are owned by the strategy packages:

```text
packages/strategy-ppo/artifacts/policy.json
packages/strategy-grpo/artifacts/policy.json
```

## Testing and development

```bash
npm test            # 15 tests: env, catalog/profile, tasks/rewards, strategies, evolution, TUI
npm run typecheck   # tsc --noEmit
```

The project uses only Node's built-in test runner and TypeScript dev tooling; there is no build step. pi loads the TypeScript sources directly via jiti.

## Documentation

- [docs/UNDERSTANDING.md](docs/UNDERSTANDING.md) — Harness Learning theory, contributions, architecture, and design decisions
- [docs/PLUGIN_PROTOCOL.md](docs/PLUGIN_PROTOCOL.md) — plugin metadata, catalog, profile, joint action, scoring/reward-plugin, strategy contracts
- [docs/BENCHMARKS.md](docs/BENCHMARKS.md) — recommended real benchmarks, task schema, mock backend notes
- [docs/ROADMAP.md](docs/ROADMAP.md) — milestones and next research experiments
- [docs/RELATED_WORK.md](docs/RELATED_WORK.md) — HarnessTTT and Meituan PluginRSI methods, results, and design implications
- [docs/BENCHMARK_STUDY.md](docs/BENCHMARK_STUDY.md) — benchmark suites, splits, grading, and budgets used by HarnessTTT and PluginRSI

The `.env` precedence, setup script, interactive TUI conventions, and bilingual README layout follow the sibling projects `ACL27-Block-Context` and `ACL27-Hierarchy-Session`.

## License

MIT
