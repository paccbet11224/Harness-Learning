import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadCatalog, catalogSummary } from "../packages/meta-plugin/src/catalog.ts";
import { bundledCatalogPath } from "../packages/meta-plugin/src/config.ts";
import { emptyProfile } from "../packages/meta-plugin/src/profile.ts";
import { mulberry32 } from "../packages/meta-plugin/src/rng.ts";
import { loadStrategyPlugin, requireStrategyProvider } from "../packages/meta-plugin/src/strategies.ts";

function state(catalog: any) {
  return {
    round: 1,
    rounds: 10,
    profile: emptyProfile(),
    catalog: catalogSummary(catalog),
    domains: ["coding", "robot", "3d", "math"],
    domainScores: { coding: 0.3, robot: 0.3, "3d": 0.3, math: 0.3 },
    lastOverall: 0.3,
    history: [],
    budget: { hours: 10, elapsedMs: 0 },
  };
}

test("strategy plugins are separate providers and missing strategy is an explicit error", async () => {
  const ppo = await loadStrategyPlugin("ppo");
  const grpo = await loadStrategyPlugin("grpo");
  assert.equal(ppo.id, "ppo");
  assert.equal(ppo.algorithm, "ppo");
  assert.equal(grpo.id, "grpo");
  assert.equal(grpo.algorithm, "grpo");
  assert.throws(() => requireStrategyProvider("ppo"), /not loaded/i);
  await assert.rejects(() => loadStrategyPlugin("/nonexistent/strategy.ts"), /not found|Failed to load/i);
});

test("Plugin-PPO samples joint actions and updateBatch updates policy artifact", async () => {
  const ppo = await loadStrategyPlugin("ppo");
  const catalog = loadCatalog(bundledCatalogPath());
  const dir = mkdtempSync(join(tmpdir(), "hl-ppo-policy-"));
  try {
    let policy = ppo.loadPolicy({ artifactDir: dir });
    assert.equal(policy.algorithm, "ppo");
    const rng = mulberry32(7);
    const sample = ppo.sampleActions(policy, state(catalog), { count: 1, rng })[0]!;
    assert.ok(sample.action.operations.length >= 1);
    assert.ok(sample.action.operations.length < catalog.plugins.length);
    assert.ok(sample.logProb < 0);
    assert.equal(typeof sample.value, "number");
    const update = ppo.updateBatch!(
      policy,
      [{ state: state(catalog), action: sample.action, logProb: sample.logProb, value: sample.value, reward: 0.5, entropy: sample.entropy }],
      { rng },
    );
    policy = update.policy;
    assert.equal(policy.updates, 1);
    assert.ok(update.stats.clipFraction !== undefined);
    const path = ppo.savePolicy(policy, { artifactDir: dir });
    assert.equal(existsSync(path), true);
    const reloaded = ppo.loadPolicy({ artifactDir: dir });
    assert.equal(reloaded.updates, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Plugin-GRPO samples groups and updateGroup uses group-relative advantages", async () => {
  const grpo = await loadStrategyPlugin("grpo");
  const catalog = loadCatalog(bundledCatalogPath());
  const dir = mkdtempSync(join(tmpdir(), "hl-grpo-policy-"));
  try {
    let policy = grpo.loadPolicy({ artifactDir: dir });
    assert.equal(policy.algorithm, "grpo");
    const rng = mulberry32(11);
    const samples = grpo.sampleActions(policy, state(catalog), { count: 4, rng });
    assert.equal(samples.length, 4);
    const rewards = [0.1, 0.2, 0.3, 0.5];
    const update = grpo.updateGroup!(
      policy,
      {
        state: state(catalog),
        samples: samples.map((s, i) => ({ action: s.action, logProb: s.logProb, entropy: s.entropy, reward: rewards[i]! })),
      },
      { rng },
    );
    policy = update.policy;
    assert.equal(policy.updates, 1);
    const adv = update.stats.advantages as number[];
    assert.equal(adv.length, 4);
    assert.ok(adv[3]! > adv[0]!);
    assert.ok(Math.abs(adv.reduce((a, b) => a + b, 0)) < 1e-6);
    const path = grpo.savePolicy(policy, { artifactDir: dir });
    assert.equal(existsSync(path), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
