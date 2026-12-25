import { existsSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_DOMAINS } from "./catalog.ts";
import { loadProjectEnv } from "./dotenv.ts";
import type { EvolutionConfig, HarnessProfile } from "./types.ts";

export const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const REPO_ROOT = resolve(PACKAGE_ROOT, "..", "..");

export function bundledCatalogPath(): string {
  return join(PACKAGE_ROOT, "fixtures", "catalog.json");
}

export function bundledBenchmarksDir(): string {
  const inRepo = join(REPO_ROOT, "benchmarks");
  if (existsSync(inRepo)) return inRepo;
  const inPkg = join(PACKAGE_ROOT, "fixtures", "benchmarks");
  if (existsSync(inPkg)) return inPkg;
  return join(REPO_ROOT, "benchmarks");
}

function envNumber(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) ? raw : fallback;
}

function envBool(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  return !["0", "false", "no", "off"].includes(raw.toLowerCase());
}

function resolveMaybeRelative(base: string, value: string | undefined | null): string | undefined {
  if (!value) return undefined;
  return isAbsolute(value) ? resolve(value) : resolve(base, value);
}

export function resolveStateDir(workspace: string, override?: string | null): string {
  const envDir = override ?? process.env.PI_HARNESS_DIR;
  if (envDir) return resolve(isAbsolute(envDir) ? envDir : resolve(workspace, envDir));
  return join(workspace, ".pi", "harness");
}

export function resolveCatalogPath(workspace: string, stateDir: string, override?: string | null): string {
  const explicit = override ?? process.env.PI_HARNESS_CATALOG;
  if (explicit) return resolve(isAbsolute(explicit) ? explicit : resolve(workspace, explicit));
  const workspaceCatalog = join(stateDir, "catalog.json");
  if (existsSync(workspaceCatalog)) return workspaceCatalog;
  return bundledCatalogPath();
}

export function resolveBenchmarksDir(workspace: string, override?: string | null): string {
  const explicit = override ?? process.env.PI_HARNESS_BENCHMARKS_DIR;
  if (explicit) return resolve(isAbsolute(explicit) ? explicit : resolve(workspace, explicit));
  const workspaceBenchmarks = join(workspace, "benchmarks");
  if (existsSync(workspaceBenchmarks)) return workspaceBenchmarks;
  return bundledBenchmarksDir();
}

export interface ConfigOverrides {
  stateDir?: string;
  catalogPath?: string;
  benchmarksDir?: string;
  backend?: "mock" | "pi";
  strategyId?: string;
  rounds?: number;
  budgetHours?: number;
  batchSize?: number;
  groupSize?: number;
  ppoBatch?: number;
  seed?: number;
  domains?: string[];
  costPenalty?: number;
  policyDir?: string;
  model?: string;
  piBin?: string;
  parallel?: number;
  evaluateTest?: boolean;
  resetPolicy?: boolean;
  initialProfile?: HarnessProfile;
  taskTimeoutMs?: number;
}

export function buildConfig(workspaceInput: string | undefined, overrides: ConfigOverrides = {}): EvolutionConfig {
  const workspace = resolve(workspaceInput ?? process.cwd());
  loadProjectEnv([PACKAGE_ROOT, REPO_ROOT, workspace]);
  const stateDir = resolveStateDir(workspace, overrides.stateDir);
  const catalogPath = resolveCatalogPath(workspace, stateDir, overrides.catalogPath);
  const benchmarksDir = resolveBenchmarksDir(workspace, overrides.benchmarksDir);
  const envBackend = (process.env.PI_HARNESS_BACKEND ?? "mock").toLowerCase();
  const backend = overrides.backend ?? (envBackend === "pi" ? "pi" : "mock");
  const domains = (overrides.domains && overrides.domains.length > 0
    ? overrides.domains
    : (process.env.PI_HARNESS_DOMAINS?.split(",").map((d) => d.trim()).filter(Boolean) ?? DEFAULT_DOMAINS)
  ).slice();
  const envPolicyDir = resolveMaybeRelative(workspace, process.env.PI_HARNESS_POLICY_DIR);
  const policyDir = overrides.policyDir
    ? resolveMaybeRelative(workspace, overrides.policyDir)
    : envPolicyDir;
  const roundsOverride = overrides.rounds;
  const envRounds = envNumber("PI_HARNESS_MAX_ROUNDS", 20);
  return {
    workspace,
    stateDir,
    catalogPath,
    benchmarksDir,
    backend,
    strategyId: overrides.strategyId ?? process.env.PI_HARNESS_STRATEGY ?? "ppo",
    rounds: Math.max(1, Math.floor(roundsOverride ?? envRounds)),
    budgetHours: Math.max(0.001, overrides.budgetHours ?? envNumber("PI_HARNESS_BUDGET_HOURS", 10)),
    batchSize: Math.max(1, Math.floor(overrides.batchSize ?? envNumber("PI_HARNESS_BATCH_SIZE", 4))),
    groupSize: Math.max(2, Math.floor(overrides.groupSize ?? envNumber("PI_HARNESS_GROUP_SIZE", 4))),
    ppoBatch: Math.max(1, Math.floor(overrides.ppoBatch ?? envNumber("PI_HARNESS_PPO_BATCH", 4))),
    seed: overrides.seed ?? envNumber("PI_HARNESS_SEED", 42),
    domains,
    costPenalty: Math.max(0, overrides.costPenalty ?? envNumber("PI_HARNESS_COST_PENALTY", 0.002)),
    policyDir,
    model:
      overrides.model ??
      process.env.PI_HARNESS_MODEL ??
      (process.env.DEEPSEEK_API_KEY ? "deepseek/deepseek-flash" : undefined),
    piBin: overrides.piBin ?? process.env.PI_HARNESS_PI_BIN ?? "pi",
    parallel: Math.max(1, Math.floor(overrides.parallel ?? envNumber("PI_HARNESS_PARALLEL", 4))),
    evaluateTest: overrides.evaluateTest ?? envBool("PI_HARNESS_EVALUATE_TEST", true),
    resetPolicy: overrides.resetPolicy ?? false,
    initialProfile: overrides.initialProfile,
    taskTimeoutMs: overrides.taskTimeoutMs ?? envNumber("PI_HARNESS_TASK_TIMEOUT_MS", 180000),
  };
}

export function resolvePolicyDir(config: EvolutionConfig, provider: { defaultArtifactDir?: string }): string {
  if (config.policyDir) return resolve(config.workspace, config.policyDir);
  if (process.env.PI_HARNESS_POLICY_DIR) {
    return resolve(config.workspace, process.env.PI_HARNESS_POLICY_DIR);
  }
  return provider.defaultArtifactDir ?? join(config.stateDir, "strategies");
}
