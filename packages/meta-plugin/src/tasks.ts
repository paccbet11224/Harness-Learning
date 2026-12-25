import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { ensureTaskScoring, rewardPluginEntryPath } from "./rewards.ts";
import { hashString } from "./rng.ts";
import type { ScoringSpec, TaskSpec } from "./types.ts";

export function loadTasks(benchmarksDir: string, domain: string, split: "dev" | "test"): TaskSpec[] {
  const path = join(benchmarksDir, domain, `${split}.json`);
  if (!existsSync(path)) return [];
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((t: any) => t && typeof t.id === "string" && typeof t.prompt === "string")
      .map((t: any) => ({
        ...t,
        domain: typeof t.domain === "string" ? t.domain : domain,
        weight: typeof t.weight === "number" ? t.weight : 1,
      })) as TaskSpec[];
  } catch {
    return [];
  }
}

export function loadAllTasks(
  benchmarksDir: string,
  domains: string[],
  split: "dev" | "test",
): Record<string, TaskSpec[]> {
  const out: Record<string, TaskSpec[]> = {};
  for (const domain of domains) out[domain] = loadTasks(benchmarksDir, domain, split);
  return out;
}

export function selectBatch(
  tasks: TaskSpec[],
  round: number,
  batchSize: number,
  seed: number | string,
  domain: string,
): TaskSpec[] {
  if (tasks.length === 0) return [];
  const size = Math.max(1, Math.min(Math.floor(batchSize), tasks.length));
  const offset = hashString(`${String(seed)}:${domain}`) % tasks.length;
  const start = (round * size + offset) % tasks.length;
  const out: TaskSpec[] = [];
  for (let i = 0; i < size; i++) out.push(tasks[(start + i) % tasks.length]!);
  return out;
}

function normalized(text: string, caseSensitive: boolean): string {
  const trimmed = String(text ?? "").trim();
  return caseSensitive ? trimmed : trimmed.toLowerCase();
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function parseExpectedNumber(value: string | number | undefined): number | undefined {
  if (typeof value === "number") return value;
  if (typeof value === "string") {
    const n = Number(value.trim());
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

export function scoreBuiltin(scoring: ScoringSpec | undefined, output: string, task?: TaskSpec): number {
  if (!scoring) {
    if (task?.expected !== undefined) scoring = { type: "exact", expected: task.expected };
    else return 0;
  }
  const text = String(output ?? "");
  const caseSensitive = scoring.caseSensitive === true;
  if (scoring.type === "exact") {
    return normalized(text, caseSensitive) === normalized(String(scoring.expected ?? task?.expected ?? ""), caseSensitive) ? 1 : 0;
  }
  if (scoring.type === "contains") {
    const needle = normalized(String(scoring.expected ?? task?.expected ?? ""), caseSensitive);
    return needle && normalized(text, caseSensitive).includes(needle) ? 1 : 0;
  }
  if (scoring.type === "regex") {
    if (!scoring.pattern) return 0;
    try {
      const re = new RegExp(scoring.pattern, caseSensitive ? "" : "i");
      return re.test(text) ? 1 : 0;
    } catch {
      return 0;
    }
  }
  if (scoring.type === "numeric") {
    const expected = parseExpectedNumber(scoring.expected ?? task?.expected);
    if (expected === undefined) return 0;
    const tolerance = typeof scoring.tolerance === "number" && scoring.tolerance >= 0 ? scoring.tolerance : 1e-6;
    const matches = text.match(/-?\d+(?:\.\d+)?/g) ?? [];
    for (const match of matches) {
      const value = Number(match);
      if (Number.isFinite(value) && Math.abs(value - expected) <= tolerance) return 1;
    }
    return 0;
  }
  if (scoring.type === "command") {
    if (!scoring.command) return 0;
    const dir = mkdtempSync(join(tmpdir(), "harness-score-"));
    try {
      const outputFile = join(dir, "output.txt");
      writeFileSync(outputFile, text, "utf8");
      const stdout = execFileSync("bash", ["-lc", scoring.command], {
        encoding: "utf8",
        timeout: 30000,
        env: {
          ...process.env,
          PI_HARNESS_TASK_ID: task?.id ?? "",
          PI_HARNESS_OUTPUT: text.slice(0, 8000),
          PI_HARNESS_OUTPUT_FILE: outputFile,
        },
      });
      const parsed = Number(String(stdout).trim().split(/\s+/).pop());
      return Number.isFinite(parsed) ? clamp01(parsed) : 0;
    } catch {
      return 0;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  return 0;
}

export async function scoreTaskOutput(
  task: TaskSpec,
  output: string,
  stateDir: string,
): Promise<{ score: number; task: TaskSpec; generatedRewardPlugin?: string }> {
  const ensured = ensureTaskScoring(task, stateDir);
  const scoring = ensured.task.scoring;
  const score = await scoreTaskWithScoring(ensured.task, output, stateDir, scoring);
  return { score, task: ensured.task, generatedRewardPlugin: ensured.generated ? ensured.pluginPath : undefined };
}

export async function scoreTaskWithScoring(
  task: TaskSpec,
  output: string,
  stateDir: string,
  scoring?: ScoringSpec,
): Promise<number> {
  const spec = scoring ?? task.scoring;
  if (!spec) return scoreBuiltin({ type: "exact", expected: task.expected }, output, task);
  if (spec.type === "reward-plugin") {
    const pluginId = spec.pluginId ?? `reward-${task.domain}-${hashString(task.id).toString(16).slice(0, 8)}`;
    const entry = rewardPluginEntryPath(stateDir, pluginId);
    if (existsSync(entry)) {
      try {
        const mod: any = await import(`${pathToFileURL(entry).href}?t=${Date.now()}`);
        const fn = mod.score ?? mod.default?.score;
        if (typeof fn === "function") {
          const value = await fn(task, output);
          return clamp01(typeof value === "number" ? value : Number(value?.score ?? 0));
        }
      } catch {
        return 0;
      }
    }
    return 0;
  }
  return scoreBuiltin(spec, output, task);
}
