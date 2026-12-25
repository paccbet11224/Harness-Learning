import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { activePluginIds, pluginsForDomain, profileSignature } from "./profile.ts";
import { unitNoise } from "./rng.ts";
import { scoreTaskOutput } from "./tasks.ts";
import type {
  DomainEvaluation,
  EvaluationResult,
  HarnessProfile,
  PluginCatalog,
  TaskScore,
  TaskSpec,
} from "./types.ts";

export interface BackendOptions {
  stateDir: string;
  piBin?: string;
  model?: string;
  parallel?: number;
  workspace?: string;
  timeoutMs?: number;
}

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
}

function aggregate(
  domains: string[],
  tasksByDomain: Record<string, TaskSpec[]>,
  scoresByDomain: Record<string, TaskScore[]>,
  cost: { runs: number; inputTokens?: number; outputTokens?: number; wallMs: number },
): EvaluationResult {
  const out: Record<string, DomainEvaluation> = {};
  let sumDomain = 0;
  let countDomain = 0;
  for (const domain of domains) {
    const tasks = tasksByDomain[domain] ?? [];
    const taskScores = scoresByDomain[domain] ?? [];
    let totalWeight = 0;
    let weighted = 0;
    for (let i = 0; i < tasks.length; i++) {
      const weight = typeof tasks[i]!.weight === "number" ? tasks[i]!.weight! : 1;
      const score = taskScores[i]?.score ?? 0;
      weighted += score * weight;
      totalWeight += weight;
    }
    const score = totalWeight > 0 ? weighted / totalWeight : 0;
    out[domain] = { score, taskScores, runs: tasks.length };
    if (tasks.length > 0) {
      sumDomain += score;
      countDomain += 1;
    }
  }
  return {
    overall: countDomain > 0 ? sumDomain / countDomain : 0,
    domains: out,
    cost,
  };
}

export function mockTaskScore(
  task: TaskSpec,
  domain: string,
  profile: HarnessProfile,
  catalog: PluginCatalog,
): number {
  const active = new Map<string, { version: string; mock?: any }>();
  for (const plugin of catalog.plugins) {
    const version = profile.plugins?.[plugin.id]?.version;
    if (!version) continue;
    const v = plugin.versions.find((item) => item.version === version);
    if (v) active.set(plugin.id, { version, mock: v.mock });
  }
  let score = 0.30;
  for (const plugin of catalog.plugins) {
    const state = active.get(plugin.id);
    if (!state) continue;
    const applies = plugin.role === "shared" || plugin.domains.includes(domain) || plugin.domains.length === 0;
    if (!applies) continue;
    score += Number(state.mock?.weights?.[domain] ?? 0);
    for (const [otherId, synergy] of Object.entries(state.mock?.synergies ?? {})) {
      if (active.has(otherId)) score += Number((synergy as any)?.[domain] ?? 0);
    }
  }
  score += unitNoise(`${task.id}|${domain}|${profileSignature(profile)}`) * 0.025;
  return clamp01(score);
}

export async function evaluateMock(
  profile: HarnessProfile,
  catalog: PluginCatalog,
  tasksByDomain: Record<string, TaskSpec[]>,
  domains: string[],
): Promise<EvaluationResult> {
  const start = Date.now();
  const scoresByDomain: Record<string, TaskScore[]> = {};
  let runs = 0;
  for (const domain of domains) {
    const tasks = tasksByDomain[domain] ?? [];
    const out: TaskScore[] = [];
    for (const task of tasks) {
      out.push({ taskId: task.id, score: mockTaskScore(task, domain, profile, catalog) });
      runs += 1;
    }
    scoresByDomain[domain] = out;
  }
  return aggregate(domains, tasksByDomain, scoresByDomain, { runs, wallMs: Date.now() - start });
}

function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const block of content) {
    if (!block || typeof block !== "object") continue;
    const b = block as Record<string, unknown>;
    if (b.type === "text" && typeof b.text === "string") parts.push(b.text);
  }
  return parts.join("\n");
}

export interface PiTaskResult {
  output: string;
  inputTokens: number;
  outputTokens: number;
  wallMs: number;
  aborted: boolean;
}

export async function runPiTask(
  task: TaskSpec,
  profile: HarnessProfile,
  catalog: PluginCatalog,
  options: BackendOptions,
): Promise<PiTaskResult> {
  const start = Date.now();
  const workspace = mkdtempSync(join(tmpdir(), "harness-pi-"));
  const pluginEntries = pluginsForDomain(profile, catalog, task.domain)
    .map((entry) => entry.version.extensionPath)
    .filter((p): p is string => Boolean(p));
  const args = ["--mode", "rpc", "--no-extensions", "--no-skills", "--no-prompt-templates", "--no-context-files", "--no-session", "--approve"];
  for (const entry of pluginEntries) args.push("-e", entry);
  if (options.model) args.push("--model", options.model);
  const bin = options.piBin || process.env.PI_HARNESS_PI_BIN || "pi";
  const timeoutMs = options.timeoutMs ?? 180000;

  return await new Promise<PiTaskResult>((resolvePromise, rejectPromise) => {
    let settled = false;
    let child: ReturnType<typeof spawn>;
    let buffer = "";
    let output = "";
    let inputTokens = 0;
    let outputTokens = 0;
    let aborted = false;
    let stderr = "";

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) {
        try {
          child?.kill("SIGKILL");
        } catch {
          // ignore
        }
        rmSync(workspace, { recursive: true, force: true });
        rejectPromise(err);
        return;
      }
      try {
        child?.stdin?.end();
      } catch {
        // ignore
      }
      setTimeout(() => {
        try {
          child?.kill("SIGTERM");
        } catch {
          // ignore
        }
      }, 200).unref?.();
      setTimeout(() => {
        try {
          child?.kill("SIGKILL");
        } catch {
          // ignore
        }
        rmSync(workspace, { recursive: true, force: true });
      }, 1500).unref?.();
      resolvePromise({ output, inputTokens, outputTokens, wallMs: Date.now() - start, aborted });
    };

    const timer = setTimeout(() => {
      finish(new Error(`pi task ${task.id} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    timer.unref?.();

    try {
      child = spawn(bin, args, { cwd: workspace, env: { ...process.env }, stdio: ["pipe", "pipe", "pipe"] });
    } catch (err: any) {
      finish(new Error(`failed to spawn pi (${bin}): ${err?.message ?? err}`));
      return;
    }
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk) => {
      stderr = (stderr + String(chunk)).slice(-2000);
    });
    child.stdin?.on("error", () => {});
    child.on("error", (err) => {
      finish(new Error(`pi process error: ${err?.message ?? err}${stderr ? ` · ${stderr.slice(-200)}` : ""}`));
    });
    child.on("exit", (code) => {
      if (!settled) finish(new Error(`pi exited before settling (code ${code ?? "?"})${stderr ? ` · ${stderr.slice(-200)}` : ""}`));
    });
    child.stdout?.on("data", (chunk) => {
      buffer += String(chunk);
      let newline: number;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        let line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (line.endsWith("\r")) line = line.slice(0, -1);
        if (!line.trim()) continue;
        let record: any;
        try {
          record = JSON.parse(line);
        } catch {
          continue;
        }
        if (record.type === "response" && record.success === false) {
          finish(new Error(`pi rpc error: ${record.error ?? "unknown"}`));
          return;
        }
        if (record.type === "message_end" && record.message?.role === "assistant") {
          const text = contentText(record.message.content);
          if (text.trim()) output = text;
          const usage = record.message.usage;
          if (usage && typeof usage === "object") {
            inputTokens = Number(usage.input ?? usage.prompt_tokens ?? 0) || 0;
            outputTokens = Number(usage.output ?? usage.completion_tokens ?? 0) || 0;
          }
        }
        if (record.type === "agent_settled") {
          aborted = Boolean(record.aborted);
          finish();
          return;
        }
      }
    });
    try {
      child.stdin?.write(`${JSON.stringify({ id: "prompt-1", type: "prompt", message: task.prompt })}\n`);
    } catch (err: any) {
      finish(new Error(`failed to send prompt: ${err?.message ?? err}`));
    }
  });
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length || 1)) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await fn(items[index]!, index);
    }
  });
  await Promise.all(workers);
  return results;
}

export async function evaluatePi(
  profile: HarnessProfile,
  catalog: PluginCatalog,
  tasksByDomain: Record<string, TaskSpec[]>,
  domains: string[],
  options: BackendOptions,
): Promise<EvaluationResult> {
  const start = Date.now();
  const jobs: Array<{ domain: string; index: number; task: TaskSpec }> = [];
  for (const domain of domains) {
    const tasks = tasksByDomain[domain] ?? [];
    tasks.forEach((task, index) => jobs.push({ domain, index, task }));
  }
  const parallel = options.parallel ?? 4;
  let totalInput = 0;
  let totalOutput = 0;
  let runs = 0;
  const scoresByDomain: Record<string, TaskScore[]> = {};
  for (const domain of domains) {
    scoresByDomain[domain] = (tasksByDomain[domain] ?? []).map((task) => ({ taskId: task.id, score: 0 }));
  }
  await mapLimit(jobs, parallel, async (job) => {
    try {
      const result = await runPiTask(job.task, profile, catalog, options);
      const scored = await scoreTaskOutput(job.task, result.output, options.stateDir);
      scoresByDomain[job.domain]![job.index] = { taskId: job.task.id, score: scored.score };
      totalInput += result.inputTokens;
      totalOutput += result.outputTokens;
      runs += 1;
    } catch (err: any) {
      scoresByDomain[job.domain]![job.index] = {
        taskId: job.task.id,
        score: 0,
        error: String(err?.message ?? err),
      };
      runs += 1;
    }
  });
  return aggregate(domains, tasksByDomain, scoresByDomain, {
    runs,
    inputTokens: totalInput,
    outputTokens: totalOutput,
    wallMs: Date.now() - start,
  });
}

export async function evaluateProfile(
  profile: HarnessProfile,
  catalog: PluginCatalog,
  tasksByDomain: Record<string, TaskSpec[]>,
  domains: string[],
  backend: "mock" | "pi",
  options: BackendOptions,
): Promise<EvaluationResult> {
  if (backend === "mock") return evaluateMock(profile, catalog, tasksByDomain, domains);
  return evaluatePi(profile, catalog, tasksByDomain, domains, options);
}
