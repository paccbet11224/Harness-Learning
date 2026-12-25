import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildConfig } from "../packages/meta-plugin/src/config.ts";
import { runEvolution } from "../packages/meta-plugin/src/evolution.ts";
import { loadStrategyPlugin } from "../packages/meta-plugin/src/strategies.ts";

for (const strategyId of ["ppo", "grpo"]) {
  test(`mock evolution loop works end-to-end with ${strategyId}`, async () => {
    const root = mkdtempSync(join(tmpdir(), `hl-evo-${strategyId}-`));
    try {
      const workspace = join(root, "ws");
      const policyDir = join(root, "policy");
      const provider = await loadStrategyPlugin(strategyId);
      const config = buildConfig(workspace, {
        backend: "mock",
        rounds: strategyId === "ppo" ? 6 : 4,
        batchSize: 2,
        groupSize: 3,
        ppoBatch: 2,
        seed: 123,
        policyDir,
        resetPolicy: true,
        evaluateTest: true,
        stateDir: join(workspace, ".pi", "harness"),
      });
      const summary = await runEvolution(config, provider);
      assert.equal(summary.status, "done");
      assert.equal(summary.roundsCompleted, config.rounds);
      assert.ok(summary.baseline!.overall > 0);
      assert.ok(summary.finalTest!.overall > summary.baseline!.overall, "evolved harness should improve over empty baseline on mock");
      assert.ok(Object.keys(summary.finalProfile.plugins).length > 0);
      assert.equal(existsSync(join(config.stateDir, "state.json")), true);
      assert.equal(existsSync(join(config.stateDir, "final-harness.json")), true);
      assert.equal(existsSync(join(summary.runDir, "summary.json")), true);
      assert.equal(existsSync(join(summary.runDir, "events.jsonl")), true);
      assert.equal(existsSync(join(summary.runDir, "manifest.json")), true);
      assert.ok(existsSync(summary.policyArtifact));
      const state = JSON.parse(readFileSync(join(config.stateDir, "state.json"), "utf8"));
      assert.equal(state.strategy, strategyId);
      assert.equal(state.status, "done");
      assert.ok(state.history.length > 0);
      const policy = JSON.parse(readFileSync(summary.policyArtifact, "utf8"));
      assert.ok(Number(policy.updates) >= 1);
      const snapshots = join(summary.runDir, "policy-snapshots");
      assert.equal(existsSync(snapshots), true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
}

test("evolution requires a valid strategy plugin", async () => {
  const root = mkdtempSync(join(tmpdir(), "hl-evo-broken-"));
  try {
    const provider = await loadStrategyPlugin("ppo");
    const broken = { ...provider, algorithm: "ppo" as const, updateBatch: undefined };
    const config = buildConfig(join(root, "ws"), { backend: "mock", rounds: 1, policyDir: join(root, "policy") });
    await assert.rejects(() => runEvolution(config, broken as any), /does not implement updateBatch/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
