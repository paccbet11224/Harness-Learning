import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Type } from "typebox";
import { loadCatalog, formatPluginCapability } from "./catalog.ts";
import { buildConfig, PACKAGE_ROOT, REPO_ROOT, type ConfigOverrides } from "./config.ts";
import { loadProjectEnv } from "./dotenv.ts";
import { evaluateFixedProfile, runEvolution, currentProfileFromState } from "./evolution.ts";
import { profileDescription } from "./profile.ts";
import { listRegisteredStrategies, requireStrategyProvider } from "./strategies.ts";
import type { HarnessProfile } from "./types.ts";

interface PiApi {
  on(event: string, handler: (event: any, ctx: any) => any): () => void;
  registerTool(definition: any): void;
  registerCommand?(name: string, options: any): void;
}

function textResult(text: string, details: Record<string, unknown> = {}, isError = false): any {
  return {
    content: [{ type: "text", text }],
    details,
    ...(isError ? { isError: true } : {}),
  };
}

function readJson(path: string): any {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
}

function formatEvalSummary(result: any): string {
  if (!result) return "(not evaluated)";
  if (typeof result.overall !== "number") return "(invalid)";
  const domains = result.domains && typeof result.domains === "object" ? result.domains : {};
  const domainText = Object.entries(domains)
    .map(([d, v]: [string, any]) => `${d}=${Number(typeof v === "number" ? v : v?.score ?? 0).toFixed(3)}`)
    .join(", ");
  return `overall=${result.overall.toFixed(4)}${domainText ? ` (${domainText})` : ""}`;
}

function statusText(workspace: string, config: any): string {
  const statePath = join(config.stateDir, "state.json");
  const state = readJson(statePath);
  const catalog = loadCatalog(config.catalogPath);
  const strategies = listRegisteredStrategies();
  const lines: string[] = [
    "Harness Learning status",
    `workspace: ${workspace}`,
    `state dir: ${config.stateDir}`,
    `catalog: ${config.catalogPath} (${catalog.plugins.length} plugins)`,
    `benchmarks: ${config.benchmarksDir}`,
    `backend: ${config.backend} · rounds default ${config.rounds} · budget ${config.budgetHours}h`,
    `strategies loaded: ${strategies.map((s) => `${s.id} (${s.algorithm})`).join(", ") || "(none — install a strategy plugin separately)"}`,
    `catalog plugin capabilities:`,
    ...catalog.plugins.map((p) => `  ${formatPluginCapability(p)}`),
  ];
  if (!state) {
    lines.push("last run: (none)");
  } else {
    lines.push(`last run: ${state.runId ?? "-"} · status=${state.status} · strategy=${state.strategy} · rounds=${state.roundsCompleted ?? 0}/${state.maxRounds ?? "?"}`);
    if (state.baseline) lines.push(`baseline: ${formatEvalSummary(state.baseline)}`);
    if (state.current) lines.push(`current: ${formatEvalSummary(state.current)} · profile=${profileDescription(state.current.profile ?? { version: 1, plugins: {} })}`);
    if (state.best) lines.push(`best: round=${state.best.round} ${formatEvalSummary(state.best)}`);
    if (state.final) {
      lines.push(`final profile: ${state.final.profileSummary ?? profileDescription(state.final.profile)}`);
      if (state.final.test) lines.push(`final test: ${formatEvalSummary(state.final.test)}`);
    }
  }
  if (strategies.length === 0) {
    lines.push("NOTE: evolution requires a separately installed strategy plugin (packages/strategy-ppo or packages/strategy-grpo).");
  }
  return lines.join("\n");
}

export default function harnessMetaExtension(pi: PiApi): void {
  let lastCtx: any = null;
  loadProjectEnv([PACKAGE_ROOT, REPO_ROOT]);

  const touch = (ctx: any): string => {
    if (ctx) lastCtx = ctx;
    const workspace = String(ctx?.cwd ?? lastCtx?.cwd ?? process.cwd());
    loadProjectEnv([PACKAGE_ROOT, REPO_ROOT, workspace]);
    return workspace;
  };

  pi.on("session_start", async (_event: any, ctx: any) => {
    touch(ctx);
  });

  pi.registerTool({
    name: "harness_status",
    label: "Harness status",
    description:
      "Show Harness Learning state: workspace, catalog capabilities, loaded strategy plugins, last run baseline/current/best/final scores. A strategy plugin must be installed separately to evolve.",
    promptSnippet: "Show Harness Learning status, plugin capabilities and loaded strategy plugins",
    parameters: Type.Object({}),
    async execute(_toolCallId: string, _params: any, _signal: any, _onUpdate: any, ctx: any) {
      try {
        const workspace = touch(ctx);
        const config = buildConfig(workspace);
        return textResult(statusText(workspace, config), {
          workspace,
          stateDir: config.stateDir,
          strategies: listRegisteredStrategies().map((s) => ({ id: s.id, algorithm: s.algorithm })),
        });
      } catch (err: any) {
        return textResult(`harness_status failed: ${err?.message ?? err}`, {}, true);
      }
    },
  });

  pi.registerTool({
    name: "harness_plugins",
    label: "Harness plugin capabilities",
    description:
      "List candidate harness plugins from the catalog with role (shared/domain), domains, capabilities, versions, source package and active version.",
    promptSnippet: "List harness candidate plugins and their capabilities",
    parameters: Type.Object({}),
    async execute(_toolCallId: string, _params: any, _signal: any, _onUpdate: any, ctx: any) {
      try {
        const workspace = touch(ctx);
        const config = buildConfig(workspace);
        const catalog = loadCatalog(config.catalogPath);
        const state = readJson(join(config.stateDir, "state.json"));
        const active: Record<string, { version: string }> = state?.final?.profile?.plugins ?? state?.current?.profile?.plugins ?? {};
        const lines = catalog.plugins.map((p) => {
          const version = active[p.id]?.version;
          return `${version ? "●" : "○"} ${formatPluginCapability(p)}${version ? `  active=${version}` : ""}`;
        });
        return textResult(lines.join("\n"), {
          catalogPath: config.catalogPath,
          plugins: catalog.plugins.map((p) => ({
            id: p.id,
            role: p.role,
            domains: p.domains,
            capabilities: p.capabilities,
            versions: p.versions.map((v) => v.version),
            activeVersion: active[p.id]?.version ?? null,
          })),
        });
      } catch (err: any) {
        return textResult(`harness_plugins failed: ${err?.message ?? err}`, {}, true);
      }
    },
  });

  pi.registerTool({
    name: "harness_evolve",
    label: "Harness evolve",
    description:
      "Run Harness Learning evolution using a separately installed strategy plugin (ppo or grpo). Each round applies one joint plugin operation across all domains, evaluates candidates on rotating dev batches, and updates the strategy policy artifact. Long real-pi runs are better started from the CLI/TUI.",
    promptSnippet: "Evolve the compositional harness with the installed strategy plugin",
    promptGuidelines: [
      "Use harness_evolve after installing a strategy plugin (packages/strategy-ppo or strategy-grpo); without one it must fail.",
      "Use backend=mock for offline smoke; backend=pi runs real pi RPC evaluations.",
    ],
    parameters: Type.Object({
      strategy: Type.Optional(Type.String({ description: "Strategy plugin id (ppo | grpo) or path" })),
      rounds: Type.Optional(Type.Number({ description: "Max evolution rounds" })),
      budget_hours: Type.Optional(Type.Number({ description: "Wall-clock budget in hours" })),
      backend: Type.Optional(Type.Union([Type.Literal("mock"), Type.Literal("pi")])),
      batch_size: Type.Optional(Type.Number({ description: "Rotating dev batch per domain per round" })),
      group_size: Type.Optional(Type.Number({ description: "GRPO group size" })),
      seed: Type.Optional(Type.Number({ description: "RNG seed" })),
      reset_policy: Type.Optional(Type.Boolean({ description: "Start from a fresh policy artifact" })),
    }),
    async execute(_toolCallId: string, params: any, _signal: any, _onUpdate: any, ctx: any) {
      try {
        const workspace = touch(ctx);
        const strategyId = String(params?.strategy ?? process.env.PI_HARNESS_STRATEGY ?? "ppo");
        const provider = requireStrategyProvider(strategyId, "ppo");
        const overrides: ConfigOverrides = { strategyId: provider.id };
        if (params?.rounds !== undefined) overrides.rounds = Number(params.rounds);
        if (params?.budget_hours !== undefined) overrides.budgetHours = Number(params.budget_hours);
        if (params?.backend) overrides.backend = params.backend;
        if (params?.batch_size !== undefined) overrides.batchSize = Number(params.batch_size);
        if (params?.group_size !== undefined) overrides.groupSize = Number(params.group_size);
        if (params?.seed !== undefined) overrides.seed = Number(params.seed);
        if (params?.reset_policy === true) overrides.resetPolicy = true;
        const config = buildConfig(workspace, overrides);
        const summary = await runEvolution(config, provider);
        const lines = [
          `Run ${summary.runId} finished: status=${summary.status} · rounds=${summary.roundsCompleted} · elapsed=${(summary.elapsedMs / 1000).toFixed(1)}s`,
          `strategy=${summary.strategy} (${summary.algorithm}) · backend=${summary.backend}`,
          `baseline: ${formatEvalSummary(summary.baseline)}`,
          `final batch: ${formatEvalSummary(summary.finalBatch)}`,
          `final test: ${formatEvalSummary(summary.finalTest)}`,
          `final profile: ${profileDescription(summary.finalProfile)}`,
          `best profile: ${profileDescription(summary.bestProfile)} (score=${summary.bestScore.toFixed(4)})`,
          `policy artifact: ${summary.policyArtifact}`,
          `run directory: ${summary.runDir}`,
        ];
        return textResult(lines.join("\n"), {
          runId: summary.runId,
          status: summary.status,
          finalProfile: summary.finalProfile,
          baseline: summary.baseline?.overall,
          finalTest: summary.finalTest?.overall,
        });
      } catch (err: any) {
        return textResult(`harness_evolve failed: ${err?.message ?? err}`, {}, true);
      }
    },
  });

  pi.registerTool({
    name: "harness_evaluate",
    label: "Harness evaluate",
    description:
      "Evaluate the current final harness profile (or an empty profile with full=false) on dev/test benchmark tasks with the configured backend.",
    promptSnippet: "Evaluate the current harness profile on dev or test tasks",
    parameters: Type.Object({
      split: Type.Optional(Type.Union([Type.Literal("dev"), Type.Literal("test")])),
      backend: Type.Optional(Type.Union([Type.Literal("mock"), Type.Literal("pi")])),
      empty: Type.Optional(Type.Boolean({ description: "Evaluate bare pi / empty profile baseline" })),
    }),
    async execute(_toolCallId: string, params: any, _signal: any, _onUpdate: any, ctx: any) {
      try {
        const workspace = touch(ctx);
        const overrides: ConfigOverrides = {};
        if (params?.backend) overrides.backend = params.backend;
        const config = buildConfig(workspace, overrides);
        let profile: HarnessProfile = { version: 1, plugins: {} };
        if (!params?.empty) {
          const found = currentProfileFromState(config.stateDir);
          if (found) profile = found;
        }
        const split = params?.split === "test" ? "test" : "dev";
        if (!existsSync(config.benchmarksDir)) {
          return textResult(`Benchmark directory not found: ${config.benchmarksDir}`, {}, true);
        }
        const result = await evaluateFixedProfile(config, profile, split);
        return textResult(`split=${split} backend=${config.backend} profile=${profileDescription(profile)}\n${formatEvalSummary(result)}`, {
          overall: result.overall,
          domains: Object.fromEntries(Object.entries(result.domains).map(([d, v]) => [d, v.score])),
          runs: result.cost.runs,
        });
      } catch (err: any) {
        return textResult(`harness_evaluate failed: ${err?.message ?? err}`, {}, true);
      }
    },
  });

  if (typeof pi.registerCommand === "function") {
    pi.registerCommand("harness", {
      description: "Show Harness Learning status, plugin capabilities and loaded strategies",
      handler: async (_args: string, ctx: any) => {
        try {
          const workspace = touch(ctx);
          const config = buildConfig(workspace);
          ctx?.ui?.notify?.(statusText(workspace, config), "info");
        } catch (err: any) {
          ctx?.ui?.notify?.(`harness failed: ${err?.message ?? err}`, "error");
        }
      },
    });
  }
}
