import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { hashString } from "./rng.ts";
import type { ScoringSpec, TaskSpec } from "./types.ts";

function sanitizeId(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]/g, "-").replace(/-+/g, "-").slice(0, 64) || "reward";
}

export function rewardPluginDir(stateDir: string, pluginId: string): string {
  return join(stateDir, "reward-plugins", sanitizeId(pluginId));
}

export function rewardPluginEntryPath(stateDir: string, pluginId: string): string {
  return join(rewardPluginDir(stateDir, pluginId), "src", "index.ts");
}

function inferSpec(task: TaskSpec): ScoringSpec {
  if (task.scoring && task.scoring.type !== "reward-plugin") return task.scoring;
  if (task.expected !== undefined) {
    return typeof task.expected === "number"
      ? { type: "numeric", expected: task.expected }
      : { type: "exact", expected: String(task.expected) };
  }
  const meta = task.metadata ?? {};
  if (typeof meta.regex === "string") return { type: "regex", pattern: meta.regex };
  if (typeof meta.contains === "string") return { type: "contains", expected: meta.contains };
  throw new Error(`Task ${task.id} has no scorer and no expected/validation hint; add a scoring spec or reward plugin`);
}

function scorerBody(spec: ScoringSpec, task: TaskSpec): string {
  const expected = JSON.stringify(String(spec.expected ?? task.expected ?? ""));
  const pattern = JSON.stringify(String(spec.pattern ?? ""));
  const tolerance = Number(spec.tolerance ?? 1e-6);
  const caseSensitive = spec.caseSensitive === true;
  return `export function score(task, output) {
  const text = String(output ?? "");
  const norm = (s) => ${caseSensitive ? "String(s).trim()" : "String(s).trim().toLowerCase()"};
  const type = ${JSON.stringify(spec.type ?? "exact")};
  const expected = ${expected};
  if (type === "exact") return norm(text) === norm(expected) ? 1 : 0;
  if (type === "contains") return norm(text).includes(norm(expected)) ? 1 : 0;
  if (type === "regex") {
    try { return new RegExp(${pattern}, ${caseSensitive ? '""' : '"i"'}).test(text) ? 1 : 0; } catch { return 0; }
  }
  if (type === "numeric") {
    const target = Number(expected);
    if (!Number.isFinite(target)) return 0;
    const matches = text.match(/-?\\d+(?:\\.\\d+)?/g) || [];
    for (const m of matches) {
      if (Math.abs(Number(m) - target) <= ${tolerance}) return 1;
    }
    return 0;
  }
  return 0;
}
export default { score };
`;
}

function validateRewardPlugin(task: TaskSpec, spec: ScoringSpec, pluginDir: string): void {
  const validation = Array.isArray(task.validation) ? task.validation : [];
  if (validation.length === 0) return;
  for (const sample of validation) {
    const out = String(sample.output ?? "");
    const expectedPass = sample.shouldPass !== undefined ? (sample.shouldPass ? 1 : 0) : Number(sample.expectedScore ?? 0);
    const actual = runGeneratedScore(spec, out, task);
    if (Math.abs(actual - expectedPass) > 1e-6) {
      throw new Error(
        `Generated reward plugin for ${task.id} failed validation on output ${JSON.stringify(out)}: expected ${expectedPass}, got ${actual}`,
      );
    }
  }
}

function runGeneratedScore(spec: ScoringSpec, output: string, task: TaskSpec): number {
  // Local copy of the generated simple scorer logic for validation without importing.
  const text = String(output ?? "");
  const caseSensitive = spec.caseSensitive === true;
  const norm = (s: string) => (caseSensitive ? s.trim() : s.trim().toLowerCase());
  const expected = String(spec.expected ?? task.expected ?? "");
  if (spec.type === "exact") return norm(text) === norm(expected) ? 1 : 0;
  if (spec.type === "contains") return norm(text).includes(norm(expected)) ? 1 : 0;
  if (spec.type === "regex") {
    try {
      return new RegExp(spec.pattern ?? "", caseSensitive ? "" : "i").test(text) ? 1 : 0;
    } catch {
      return 0;
    }
  }
  if (spec.type === "numeric") {
    const target = Number(expected);
    const tolerance = Number(spec.tolerance ?? 1e-6);
    const matches = text.match(/-?\d+(?:\.\d+)?/g) ?? [];
    return matches.some((m) => Math.abs(Number(m) - target) <= tolerance) ? 1 : 0;
  }
  return 0;
}

export interface EnsureScoringResult {
  task: TaskSpec;
  generated: boolean;
  pluginId?: string;
  pluginPath?: string;
}

/**
 * Ensure a task has a usable scorer. If the task lacks native scoring (or asks
 * for a reward plugin that does not exist yet), synthesize a reward plugin pi
 * package under <stateDir>/reward-plugins and validate it.
 */
export function ensureTaskScoring(task: TaskSpec, stateDir: string): EnsureScoringResult {
  if (task.scoring && task.scoring.type !== "reward-plugin") {
    return { task, generated: false };
  }
  const existingId = task.scoring?.type === "reward-plugin" ? task.scoring.pluginId : undefined;
  const spec = inferSpec(task);
  const pluginId = sanitizeId(
    existingId ?? `reward-${task.domain}-${hashString(`${task.id}|${JSON.stringify(spec)}`).toString(16).slice(0, 8)}`,
  );
  const entry = rewardPluginEntryPath(stateDir, pluginId);
  const pluginPath = rewardPluginDir(stateDir, pluginId);
  if (existsSync(entry)) {
    return {
      task: { ...task, scoring: { type: "reward-plugin", pluginId } },
      generated: false,
      pluginId,
      pluginPath,
    };
  }
  mkdirSync(join(pluginPath, "src"), { recursive: true });
  const pkg = {
    name: `@acl27/reward-${pluginId}`,
    version: "1.0.0",
    type: "module",
    description: `Synthesized reward plugin for ${task.domain} task ${task.id}`,
    pi: {
      extensions: ["./src/index.ts"],
      harness: {
        id: pluginId,
        role: "scorer",
        domains: [task.domain],
        capabilities: ["reward-scoring"],
        description: `Reward plugin for ${task.id}`,
      },
    },
  };
  writeFileSync(join(pluginPath, "package.json"), JSON.stringify(pkg, null, 2), "utf8");
  writeFileSync(join(pluginPath, "src", "index.ts"), scorerBody(spec, task), "utf8");
  validateRewardPlugin(task, spec, pluginPath);
  return {
    task: { ...task, scoring: { type: "reward-plugin", pluginId } },
    generated: true,
    pluginId,
    pluginPath,
  };
}

export async function loadRewardPluginScore(pluginPath: string, task: TaskSpec, output: string): Promise<number> {
  const entry = join(pluginPath, "src", "index.ts");
  try {
    const mod: any = await import(`${pathToFileURL(entry).href}?t=${Date.now()}`);
    const fn = mod.score ?? mod.default?.score;
    if (typeof fn !== "function") return 0;
    const value = await fn(task, output);
    const score = typeof value === "number" ? value : Number(value?.score ?? 0);
    return Number.isFinite(score) ? Math.max(0, Math.min(1, score)) : 0;
  } catch {
    return 0;
  }
}
