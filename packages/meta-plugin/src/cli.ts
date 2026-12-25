#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildConfig, REPO_ROOT, type ConfigOverrides } from "./config.ts";
import { formatPluginCapability, loadCatalog } from "./catalog.ts";
import { evaluateFixedProfile, runEvolution } from "./evolution.ts";
import { loadProjectEnv } from "./dotenv.ts";
import { profileDescription } from "./profile.ts";
import { loadStrategyPlugin, STRATEGY_REGISTRY_SYMBOL } from "./strategies.ts";
import type { EvaluationResult, HarnessProfile, HarnessStrategyProvider } from "./types.ts";

function usage(): string {
  return `Harness Learning CLI

Usage:
  npm run harness -- <command> [options]

Commands:
  evolve       Run harness evolution with a strategy plugin (required)
  evaluate     Evaluate a harness profile on dev or test tasks
  plugins      List catalog plugins and capabilities
  strategies   Show available strategy plugin packages
  status       Show harness-learning state for a workspace
  help         Show this help

Common options:
  --workspace <dir>       Workspace root (default: current dir)
  --catalog <file>        Plugin catalog JSON (default: bundled fixtures/catalog.json)
  --benchmarks <dir>      Benchmark directory (default: <workspace>/benchmarks or repo benchmarks)
  --state-dir <dir>       State directory (default: <workspace>/.pi/harness)
  --backend <mock|pi>     Evaluation backend (default: env PI_HARNESS_BACKEND or mock)
  --model <pattern>       Model for the real pi backend
  --policy-dir <dir>      Override strategy policy artifact directory

evolve options:
  --strategy <ppo|grpo|path>   Strategy plugin (default: env PI_HARNESS_STRATEGY or ppo)
  --rounds <n>                 Max evolution rounds (default: 20)
  --hours <n>                  Wall-clock budget in hours (default: 10)
  --batch-size <n>             Rotating dev batch per domain per round (default: 4)
  --group-size <n>             GRPO group size (default: 4)
  --ppo-batch <n>              PPO rollout batch size (default: 4)
  --seed <n>                   RNG seed (default: 42)
  --reset-policy               Start from a fresh policy artifact
  --no-test                    Skip locked test evaluation

evaluate options:
  --split <dev|test>           Task split (default: dev)
  --profile <file>             Harness profile JSON (default: .pi/harness/final-harness.json)

Examples:
  npm run harness -- evolve --strategy ppo --backend mock --rounds 20
  npm run harness -- evolve --strategy grpo --backend mock --rounds 20
  npm run harness -- evolve --strategy ppo --backend pi --hours 10 --rounds 100 --model provider/model
  npm run harness -- status
`;
}

function parseOptions(argv: string[]): { command: string; flags: Record<string, any>; rest: string[] } {
  const command = argv[0] ?? "help";
  const flags: Record<string, any> = {};
  const rest: string[] = [];
  const valueFlags = new Set([
    "workspace",
    "catalog",
    "benchmarks",
    "state-dir",
    "backend",
    "model",
    "policy-dir",
    "strategy",
    "rounds",
    "hours",
    "batch-size",
    "group-size",
    "ppo-batch",
    "seed",
    "split",
    "profile",
    "pi-bin",
    "parallel",
    "domains",
    "cost-penalty",
    "task-timeout-ms",
  ]);
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--help" || arg === "-h") {
      flags.help = true;
      continue;
    }
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      if (valueFlags.has(key)) {
        flags[key] = argv[++i];
      } else if (key === "no-test") {
        flags["no-test"] = true;
      } else if (key === "reset-policy") {
        flags["reset-policy"] = true;
      } else {
        flags[key] = true;
      }
    } else {
      rest.push(arg);
    }
  }
  return { command, flags, rest };
}

function overridesFromFlags(flags: Record<string, any>): ConfigOverrides {
  const o: ConfigOverrides = {};
  if (flags["state-dir"]) o.stateDir = flags["state-dir"];
  if (flags.catalog) o.catalogPath = flags.catalog;
  if (flags.benchmarks) o.benchmarksDir = flags.benchmarks;
  if (flags.backend) o.backend = flags.backend === "pi" ? "pi" : "mock";
  if (flags.model) o.model = flags.model;
  if (flags["policy-dir"]) o.policyDir = flags["policy-dir"];
  if (flags.rounds !== undefined) o.rounds = Number(flags.rounds);
  if (flags.hours !== undefined) o.budgetHours = Number(flags.hours);
  if (flags["batch-size"] !== undefined) o.batchSize = Number(flags["batch-size"]);
  if (flags["group-size"] !== undefined) o.groupSize = Number(flags["group-size"]);
  if (flags["ppo-batch"] !== undefined) o.ppoBatch = Number(flags["ppo-batch"]);
  if (flags.seed !== undefined) o.seed = Number(flags.seed);
  if (flags["pi-bin"]) o.piBin = flags["pi-bin"];
  if (flags.parallel !== undefined) o.parallel = Number(flags.parallel);
  if (flags["cost-penalty"] !== undefined) o.costPenalty = Number(flags["cost-penalty"]);
  if (flags["task-timeout-ms"] !== undefined) o.taskTimeoutMs = Number(flags["task-timeout-ms"]);
  if (flags.domains) o.domains = String(flags.domains).split(",").map((s) => s.trim()).filter(Boolean);
  if (flags["no-test"]) o.evaluateTest = false;
  if (flags["reset-policy"]) o.resetPolicy = true;
  return o;
}

function resolveWorkspaceOption(flags: Record<string, any>): string {
  return resolve(flags.workspace ?? process.cwd());
}

function loadState(workspace: string, stateDir: string): any {
  const path = join(stateDir, "state.json");
  if (!existsSync(path)) return undefined;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
}

function formatEval(result: EvaluationResult | undefined): string {
  if (!result) return "(not evaluated)";
  const parts = Object.entries(result.domains).map(([d, v]) => `${d}=${v.score.toFixed(3)}`);
  return `overall=${result.overall.toFixed(4)} (${parts.join(", ")}; runs=${result.cost.runs})`;
}

async function cmdPlugins(flags: Record<string, any>): Promise<number> {
  const workspace = resolveWorkspaceOption(flags);
  const config = buildConfig(workspace, overridesFromFlags(flags));
  const catalog = loadCatalog(config.catalogPath);
  const state = loadState(workspace, config.stateDir);
  const active: Record<string, { version: string }> = state?.final?.profile?.plugins ?? state?.profile?.plugins ?? {};
  console.log(`Catalog: ${config.catalogPath}`);
  for (const plugin of catalog.plugins) {
    const activeText = active[plugin.id]?.version ? `  [active ${active[plugin.id].version}]` : "";
    console.log(`- ${formatPluginCapability(plugin)}${activeText}`);
  }
  return 0;
}

async function cmdStrategies(): Promise<number> {
  console.log("Strategy plugin packages (install separately with pi install):");
  for (const id of ["ppo", "grpo"]) {
    const pkg = join(REPO_ROOT, "packages", `strategy-${id}`, "package.json");
    const pkgJson = existsSync(pkg) ? JSON.parse(readFileSync(pkg, "utf8")) : undefined;
    console.log(
      `- ${id}: ${existsSync(join(REPO_ROOT, "packages", `strategy-${id}`)) ? "available" : "missing"} ` +
        `(${pkgJson?.name ?? "@acl27/pi-harness-strategy-" + id})`,
    );
  }
  return 0;
}

async function cmdStatus(flags: Record<string, any>): Promise<number> {
  const workspace = resolveWorkspaceOption(flags);
  const config = buildConfig(workspace, overridesFromFlags(flags));
  const state = loadState(workspace, config.stateDir);
  const catalog = loadCatalog(config.catalogPath);
  console.log("Harness Learning status");
  console.log(`workspace:   ${config.workspace}`);
  console.log(`state dir:   ${config.stateDir}`);
  console.log(`catalog:     ${config.catalogPath} (${catalog.plugins.length} plugins)`);
  console.log(`benchmarks:  ${config.benchmarksDir}`);
  console.log(`backend:     ${config.backend}`);
  console.log(`strategy:    ${config.strategyId}`);
  console.log("strategies:  load one separately: ppo | grpo");
  if (!state) {
    console.log("state:       no evolution run yet");
    return 0;
  }
  console.log(`run:         ${state.runId ?? "-"} · status=${state.status} · strategy=${state.strategy} · rounds=${state.roundsCompleted ?? 0}/${state.maxRounds ?? "?"}`);
  console.log(`elapsed:     ${((state.elapsedMs ?? 0) / 1000).toFixed(1)}s / budget ${state.budgetHours}h`);
  if (state.baseline) {
    const domains = Object.entries(state.baseline.domains ?? {}).map(([d, v]: [string, any]) => `${d}=${Number(v).toFixed(3)}`).join(", ");
    console.log(`baseline:    overall=${Number(state.baseline.overall ?? 0).toFixed(4)}${domains ? ` (${domains})` : ""}`);
  }
  if (state.current) console.log(`current:     overall=${Number(state.current.overall ?? 0).toFixed(4)} profile=${profileDescription(state.current.profile ?? { version: 1, plugins: {} })}`);
  if (state.best) console.log(`best:        round=${state.best.round} overall=${Number(state.best.overall ?? 0).toFixed(4)}`);
  if (state.final) {
    console.log(`final:       profile=${state.final.profileSummary ?? profileDescription(state.final.profile)}`);
    if (state.final.test) console.log(`test:        overall=${state.final.test.overall} (${JSON.stringify(state.final.test.domains)})`);
  }
  return 0;
}

async function cmdEvolve(flags: Record<string, any>): Promise<number> {
  if (flags.help) {
    console.log(usage());
    return 0;
  }
  const workspace = resolveWorkspaceOption(flags);
  const strategySpec = String(flags.strategy ?? process.env.PI_HARNESS_STRATEGY ?? "ppo");
  loadProjectEnv([workspace]);
  const provider: HarnessStrategyProvider = await loadStrategyPlugin(strategySpec);
  const overrides = overridesFromFlags(flags);
  overrides.strategyId = provider.id;
  const config = buildConfig(workspace, overrides);
  console.log(`[harness] strategy=${provider.id} (${provider.algorithm}) backend=${config.backend} rounds=${config.rounds} budget=${config.budgetHours}h`);
  console.log(`[harness] catalog=${config.catalogPath}`);
  console.log(`[harness] stateDir=${config.stateDir}`);
  const summary = await runEvolution(config, provider, {
    onEvent: (event) => {
      if (event.type === "baseline") {
        console.log(`[harness] baseline overall=${Number(event.overall ?? 0).toFixed(4)}`);
      } else if (event.type === "round") {
        const domains = event.domains && typeof event.domains === "object"
          ? Object.entries(event.domains as Record<string, number>).map(([d, v]) => `${d}=${v.toFixed(3)}`).join(" ")
          : "";
        console.log(
          `[harness] round ${event.round} overall=${Number(event.overall ?? 0).toFixed(4)} reward=${Number(event.reward ?? 0).toFixed(4)} ${domains}`,
        );
      } else if (event.type === "policy_update") {
        console.log(`[harness] ${event.algorithm} policy update: ${JSON.stringify(event.stats ?? {})}`);
      }
    },
  });
  console.log("");
  console.log(`Run ${summary.runId} finished: status=${summary.status} rounds=${summary.roundsCompleted} elapsed=${(summary.elapsedMs / 1000).toFixed(1)}s`);
  console.log(`baseline: ${formatEval(summary.baseline)}`);
  console.log(`final batch: ${formatEval(summary.finalBatch)}`);
  console.log(`final test: ${formatEval(summary.finalTest)}`);
  console.log(`final profile: ${profileDescription(summary.finalProfile)}`);
  console.log(`best profile:  ${profileDescription(summary.bestProfile)} (score=${summary.bestScore.toFixed(4)})`);
  console.log(`policy artifact: ${summary.policyArtifact}`);
  console.log(`run directory:   ${summary.runDir}`);
  return 0;
}

async function cmdEvaluate(flags: Record<string, any>): Promise<number> {
  const workspace = resolveWorkspaceOption(flags);
  const config = buildConfig(workspace, overridesFromFlags(flags));
  let profile: HarnessProfile | undefined;
  if (flags.profile) {
    const parsed = JSON.parse(readFileSync(resolve(String(flags.profile)), "utf8"));
    profile = parsed.profile ?? parsed;
  } else {
    const candidates = [join(config.stateDir, "final-harness.json"), join(config.stateDir, "state.json")];
    for (const path of candidates) {
      if (!existsSync(path)) continue;
      try {
        const parsed = JSON.parse(readFileSync(path, "utf8"));
        profile = parsed.profile ?? parsed.current?.profile ?? parsed.final?.profile;
        if (profile?.plugins) break;
      } catch {
        // ignore
      }
    }
  }
  if (!profile || !profile.plugins) {
    throw new Error("No harness profile found. Run evolution first or pass --profile <file>.");
  }
  const split = flags.split === "test" ? "test" : "dev";
  const result = await evaluateFixedProfile(config, profile, split);
  console.log(`split=${split} backend=${config.backend} profile=${profileDescription(profile)}`);
  console.log(formatEval(result));
  console.log(JSON.stringify(result, null, 2));
  return 0;
}

async function main(): Promise<number> {
  const { command, flags } = parseOptions(process.argv.slice(2));
  if (flags.help && command !== "evolve") {
    console.log(usage());
    return 0;
  }
  if (command === "help" || command === "--help" || command === "-h") {
    console.log(usage());
    return 0;
  }
  if (command === "plugins") return cmdPlugins(flags);
  if (command === "strategies") return cmdStrategies();
  if (command === "status") return cmdStatus(flags);
  if (command === "evolve") return cmdEvolve(flags);
  if (command === "evaluate") return cmdEvaluate(flags);
  console.error(`Unknown command: ${command}\n`);
  console.error(usage());
  return 1;
}

const isMain = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      console.error(`[harness] ${err?.message ?? err}`);
      process.exitCode = 1;
    });
}
