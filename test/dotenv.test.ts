import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadProjectEnv, parseDotEnv } from "../packages/meta-plugin/src/dotenv.ts";

test("parseDotEnv handles comments, exports, quotes and inline comments", () => {
  const parsed = parseDotEnv(
    [
      "# comment",
      "PLAIN=value",
      "export EXPORTED=42",
      'QUOTED="hello # not a comment"',
      "SINGLE='raw value'",
      "INLINE=abc # trailing",
    ].join("\n"),
  );
  assert.equal(parsed.PLAIN, "value");
  assert.equal(parsed.EXPORTED, "42");
  assert.equal(parsed.QUOTED, "hello # not a comment");
  assert.equal(parsed.SINGLE, "raw value");
  assert.equal(parsed.INLINE, "abc");
});

test("loadProjectEnv precedence: real env > later dir > earlier dir", () => {
  const root = mkdtempSync(join(tmpdir(), "hl-dotenv-"));
  const sub = mkdtempSync(join(tmpdir(), "hl-dotenv-sub-"));
  const keys = ["HL_TEST_A", "HL_TEST_B", "HL_TEST_REAL"];
  const prev = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  try {
    for (const k of keys) delete process.env[k];
    writeFileSync(join(root, ".env"), "HL_TEST_A=root\nHL_TEST_B=root\n");
    writeFileSync(join(sub, ".env"), "HL_TEST_B=sub\nHL_TEST_REAL=file\n");
    process.env.HL_TEST_REAL = "process";
    loadProjectEnv([root, sub]);
    assert.equal(process.env.HL_TEST_A, "root");
    assert.equal(process.env.HL_TEST_B, "sub");
    assert.equal(process.env.HL_TEST_REAL, "process");
  } finally {
    for (const k of keys) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k]!;
    }
    rmSync(root, { recursive: true, force: true });
    rmSync(sub, { recursive: true, force: true });
  }
});
