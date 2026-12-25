import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TUI = join(ROOT, "tui", "tui.mjs");

test("TUI renders snapshot in --json and --once modes", () => {
  const root = mkdtempSync(join(tmpdir(), "hl-tui-"));
  try {
    const stateDir = join(root, ".pi", "harness");
    mkdirSync(stateDir, { recursive: true });
    const workspace = root;
    const profile = { version: 1, plugins: { "shared-verifier": { version: "1.1.0" } } };
    const state = {
      runId: "test-run",
      status: "done",
      strategy: "ppo",
      algorithm: "ppo",
      backend: "mock",
      budgetHours: 10,
      maxRounds: 4,
      roundsCompleted: 4,
      elapsedMs: 1200,
      baseline: { overall: 0.3, domains: { coding: 0.3 } },
      current: { overall: 0.5, domains: { coding: 0.5 }, profile },
      best: { round: 3, overall: 0.6, domains: { coding: 0.6 }, profile },
      history: [
        {
          round: 1,
          overall: 0.5,
          domains: { coding: 0.5 },
          reward: 0.2,
          action: { operations: [{ pluginId: "shared-verifier", op: "CREATE", version: "1.1.0" }] },
        },
      ],
      final: { profile, profileSummary: "shared-verifier@1.1.0", test: { overall: 0.55, domains: { coding: 0.55 } } },
    };
    writeFileSync(join(stateDir, "state.json"), JSON.stringify(state));
    writeFileSync(join(stateDir, "final-harness.json"), JSON.stringify({ profile, test: { overall: 0.55, domains: { coding: 0.55 } } }));

    const jsonRes = spawnSync(process.execPath, [TUI, "--workspace", workspace, "--json"], { encoding: "utf8", timeout: 8000 });
    assert.equal(jsonRes.status, 0, jsonRes.stderr);
    const snap = JSON.parse(jsonRes.stdout) as any;
    assert.equal(snap.hasState, true);
    assert.equal(snap.strategy, "ppo");
    assert.equal(snap.plugins.length, 11);
    assert.equal(snap.plugins.find((p: any) => p.id === "shared-verifier").activeVersion, "1.1.0");
    assert.equal(snap.history.length, 1);

    const onceRes = spawnSync(process.execPath, [TUI, "--workspace", workspace, "--once"], { encoding: "utf8", timeout: 8000 });
    assert.equal(onceRes.status, 0, onceRes.stderr);
    assert.match(onceRes.stdout, /Harness Learning/);
    assert.match(onceRes.stdout, /shared-verifier@1\.1\.0/);
    assert.match(onceRes.stdout, /round 1/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
