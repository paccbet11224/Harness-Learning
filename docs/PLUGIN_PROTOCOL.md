# Plugin Protocol & Strategy Contract

## 1. Plugin = pi package

A candidate harness plugin is a standard pi package. Its `package.json` declares:

```json
{
  "name": "@example/coding-tests",
  "version": "1.0.0",
  "type": "module",
  "pi": {
    "extensions": ["./src/index.ts"],
    "harness": {
      "id": "coding-tests",
      "role": "domain",
      "domains": ["coding"],
      "capabilities": ["test-generation", "unit-testing"],
      "description": "Generate and run tests for coding tasks"
    }
  }
}
```

The harness metadata is mirrored in a **catalog** consumed by the meta plugin so multiple versions of the same plugin id can coexist:

```json
{
  "plugins": [
    {
      "id": "coding-tests",
      "role": "domain",
      "domains": ["coding"],
      "capabilities": ["test-generation", "unit-testing"],
      "versions": [
        { "version": "1.0.0", "source": "./plugins/coding-tests-v1" },
        { "version": "1.1.0", "source": "./plugins/coding-tests-v2" }
      ],
      "mock": { "weights": { "coding": 0.08 }, "synergies": {} }
    }
  ]
}
```

`source` points to a pi package directory; its extension entry comes from `pi.extensions[0]`.

Roles:

- `shared`: active across all domains;
- `domain`: active for matching domains;
- `meta`: the harness-learning meta plugin itself (not a candidate edit target in first version);
- `scorer` / reward plugin: evaluation-side only, never exposed to the solver agent.

## 2. Harness profile

```json
{
  "version": 1,
  "plugins": {
    "coding-tests": { "version": "1.0.0" },
    "shared-verifier": { "version": "1.1.0" }
  }
}
```

A domain evaluation backend builds the task environment from the profile by selecting:

- all active `shared` plugins;
- active `domain` plugins whose `domains` include the current domain.

## 3. Joint plugin action

```json
{
  "subset": ["coding-tests", "shared-verifier"],
  "operations": [
    { "pluginId": "coding-tests", "op": "CREATE", "version": "1.0.0" },
    { "pluginId": "shared-verifier", "op": "UPGRADE", "version": "1.1.0" }
  ]
}
```

Constraints follow the theoretical model: $1 \le |S_t| < n$, one operation per selected plugin, unselected plugins unchanged, mixed CREATE/DELETE/UPGRADE allowed in one round.

## 4. Strategy plugin contract

Meta plugin discovers strategies registered in-process:

```ts
const REGISTRY = Symbol.for("acl27.harness.strategyRegistry");
```

Each strategy plugin's pi extension factory registers a provider:

```ts
interface HarnessStrategy {
  id: string;                 // "ppo" | "grpo"
  label: string;
  algorithm: "ppo" | "grpo";
  defaultArtifactDir: string; // package-local artifacts/
  batchSize?: number;         // PPO rollout batch (default 4)
  loadPolicy(opts?: { artifactDir?: string }): PolicyArtifact;
  savePolicy(policy: PolicyArtifact, opts?: { artifactDir?: string }): string;
  sampleActions(policy, state, options): SampledAction[];
  updateBatch(policy, transitions, options): PolicyUpdateResult; // PPO
  updateGroup?(policy, group, options): PolicyUpdateResult;       // GRPO
}
```

CLI loads a strategy plugin file directly and uses its exported `strategy` object.

`φ` is the policy artifact JSON owned by the strategy plugin package (`packages/strategy-*/artifacts/policy.json` by default, override via `PI_HARNESS_POLICY_DIR` or `--policy-dir`).

## 5. Reward / scoring plugins

Task spec:

```json
{
  "id": "math-001",
  "domain": "math",
  "prompt": "...",
  "scoring": { "type": "exact", "expected": "42" },
  "weight": 1
}
```

Supported built-in scoring types: `exact`, `contains`, `regex`, `numeric`, `command` (runs an external command with task/output via env/stdin), and `reward-plugin` (uses a synthesized package under `<stateDir>/reward-plugins/`).

When a task has no `scoring` or references a missing reward plugin, meta plugin synthesizes a reward plugin package (`package.json` with `pi.harness.role = "scorer"` + `src/index.ts` exporting `score(task, output)`) from templates and validates it against optional `validation` pairs before use.

## 6. State passed to strategies

```ts
interface EvolutionState {
  round: number;
  rounds: number;
  profile: HarnessProfile;
  catalog: CatalogPlugin[];
  domains: string[];
  domainScores: Record<string, number>;
  lastOverall: number;
  history: Array<{ round: number; overall: number; domains: Record<string, number> }>;
  budget: { hours: number; elapsedMs: number };
}
```

## 7. Evaluation output

```ts
interface EvaluationResult {
  overall: number;                      // macro average over domains (0..1)
  domains: Record<string, {
    score: number;
    taskScores: Array<{ taskId: string; score: number; error?: string }>;
    runs: number;
  }>;
  cost: { runs: number; inputTokens?: number; outputTokens?: number; wallMs: number };
}
```
