import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bundledBenchmarksDir } from "../packages/meta-plugin/src/config.ts";
import { ensureTaskScoring, rewardPluginEntryPath } from "../packages/meta-plugin/src/rewards.ts";
import { loadAllTasks, scoreBuiltin, scoreTaskOutput, selectBatch } from "../packages/meta-plugin/src/tasks.ts";
import type { TaskSpec } from "../packages/meta-plugin/src/types.ts";

test("sample benchmarks load for all four domains and rotate batches deterministically", () => {
  const dir = bundledBenchmarksDir();
  const tasks = loadAllTasks(dir, ["coding", "robot", "3d", "math"], "dev");
  for (const domain of ["coding", "robot", "3d", "math"]) {
    assert.ok(tasks[domain]!.length >= 4, `${domain} dev tasks`);
    const batch1 = selectBatch(tasks[domain]!, 0, 4, 42, domain);
    const batch2 = selectBatch(tasks[domain]!, 0, 4, 42, domain);
    assert.deepEqual(batch1.map((t) => t.id), batch2.map((t) => t.id));
    assert.equal(batch1.length, 4);
    const batchNext = selectBatch(tasks[domain]!, 1, 4, 42, domain);
    assert.notDeepEqual(batch1.map((t) => t.id), batchNext.map((t) => t.id));
    const testTasks = loadAllTasks(dir, [domain], "test")[domain]!;
    assert.ok(testTasks.length >= 4);
  }
});

test("built-in scoring supports exact/contains/regex/numeric", () => {
  assert.equal(scoreBuiltin({ type: "exact", expected: "5" }, " 5 \n"), 1);
  assert.equal(scoreBuiltin({ type: "exact", expected: "ABC" }, "abc"), 1);
  assert.equal(scoreBuiltin({ type: "contains", expected: "ok" }, "result: OK done"), 1);
  assert.equal(scoreBuiltin({ type: "regex", pattern: "\\d+," }, "answer 5,"), 1);
  assert.equal(scoreBuiltin({ type: "numeric", expected: 6, tolerance: 1e-6 }, "the answer is 6.0"), 1);
  assert.equal(scoreBuiltin({ type: "numeric", expected: 6 }, "the answer is 5"), 0);
});

test("missing scorer is synthesized as a reward plugin package and used for scoring", async () => {
  const stateDir = mkdtempSync(join(tmpdir(), "hl-rewards-"));
  try {
    assert.equal(existsSync(join(stateDir, "reward-plugins")), false);
    const task: TaskSpec = {
      id: "custom-math-1",
      domain: "math",
      prompt: "Answer 42",
      expected: 42,
      validation: [
        { output: "the answer is 42", shouldPass: true },
        { output: "the answer is 41", shouldPass: false },
      ],
    };
    const scored = await scoreTaskOutput(task, "It is 42.0", stateDir);
    assert.equal(scored.score, 1);
    assert.ok(scored.generatedRewardPlugin);
    assert.equal(scored.task.scoring?.type, "reward-plugin");
    const ensured = ensureTaskScoring(scored.task, stateDir);
    assert.equal(ensured.generated, false, "existing generated reward plugin is reused");
    assert.ok(ensured.pluginId);
    assert.equal(existsSync(rewardPluginEntryPath(stateDir, ensured.pluginId!)), true);
    const again = await scoreTaskOutput(task, "the answer is 7", stateDir);
    assert.equal(again.score, 0);
    assert.equal(again.generatedRewardPlugin, undefined);
  } finally {
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test("validation failure for a generated reward plugin raises an error", () => {
  const stateDir = mkdtempSync(join(tmpdir(), "hl-rewards-invalid-"));
  try {
    const task: TaskSpec = {
      id: "invalid-1",
      domain: "math",
      prompt: "x",
      expected: "42",
      validation: [{ output: "wrong", shouldPass: true }],
    };
    assert.throws(() => ensureTaskScoring(task, stateDir), /failed validation/);
  } finally {
    rmSync(stateDir, { recursive: true, force: true });
  }
});
