import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { evaluateProfile } from "./backends.ts";
import { catalogSummary, loadCatalog } from "./catalog.ts";
import { resolvePolicyDir } from "./config.ts";
import { applyAction, cloneProfile, emptyProfile, profileDescription } from "./profile.ts";
import { mulberry32, seedFrom } from "./rng.ts";
import { loadAllTasks, selectBatch } from "./tasks.ts";
import type {
  EvaluationResult,
  EvolutionConfig,
  EvolutionState,
  HarnessProfile,
  HarnessStrategyProvider,
  JointAction,
  PluginCatalog,
  RunSummary,
  SampledAction,
  TaskSpec,
} from "./types.ts";

function writeJsonAtomic(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2), "utf8");
  renameSync(tmp, path);
}

function appendEvent(path: string, event: Record<string, unknown>): void {
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${JSON.stringify({ at: new Date().toISOString(), ...event })}\n`, "utf8");
}

function makeBatches(
  devTasks: Record<string, TaskSpec[]>,
  domains: string[],
  round: number,
  batchSize: number,
  seed: number,
): Record<string, TaskSpec[]> {
  const out: Record<string, TaskSpec[]> = {};
  for (const domain of domains) {
    out[domain] = selectBatch(devTasks[domain] ?? [], round, batchSize, seed, domain);
  }
  return out;
}

function batchTaskCount(batches: Record<string, TaskSpec[]>, domains: string[]): number {
  return domains.reduce((sum, d) => sum + (batches[d]?.length ?? 0), 0);
}

function opsCount(action: JointAction): number {
  return (action?.operations ?? []).filter((op) => op.op !== "KEEP").length;
}

function summarizeEval(result: EvaluationResult | undefined): Record<string, unknown> | undefined {
  if (!result) return undefined;
  return {
    overall: result.overall,
    domains: Object.fromEntries(Object.entries(result.domains).map(([d, v]) => [d, v.score])),
    runs: result.cost.runs,
    inputTokens: result.cost.inputTokens,
    outputTokens: result.cost.outputTokens,
    wallMs: result.cost.wallMs,
  };
}

function domainScoresOf(result: EvaluationResult | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [domain, ev] of Object.entries(result?.domains ?? {})) out[domain] = ev.score;
  return out;
}

function buildState(args: {
  round: number;
  rounds: number;
  profile: HarnessProfile;
  catalog: PluginCatalog;
  domains: string[];
  lastEval?: EvaluationResult;
  history: Array<{ round: number; overall: number; domains: Record<string, number> }>;
  config: EvolutionConfig;
  startedAt: number;
}): EvolutionState {
  return {
    round: args.round,
    rounds: args.rounds,
    profile: cloneProfile(args.profile),
    catalog: catalogSummary(args.catalog),
    domains: [...args.domains],
    domainScores: domainScoresOf(args.lastEval),
    lastOverall: args.lastEval?.overall ?? 0,
    history: args.history.slice(-30),
    budget: { hours: args.config.budgetHours, elapsedMs: Date.now() - args.startedAt },
  };
}

export async function evaluateFixedProfile(
  config: EvolutionConfig,
  profile: HarnessProfile,
  split: "dev" | "test" = "dev",
): Promise<EvaluationResult> {
  const catalog = loadCatalog(config.catalogPath);
  const tasks = loadAllTasks(config.benchmarksDir, config.domains, split);
  return evaluateProfile(profile, catalog, tasks, config.domains, config.backend, {
    stateDir: config.stateDir,
    piBin: config.piBin,
    model: config.model,
    parallel: config.parallel,
    workspace: config.workspace,
    timeoutMs: config.taskTimeoutMs,
  });
}

export async function runEvolution(
  config: EvolutionConfig,
  provider: HarnessStrategyProvider,
  hooks?: { onEvent?: (event: Record<string, unknown>) => void },
): Promise<RunSummary> {
  if (!provider || typeof provider.sampleActions !== "function") {
    throw new Error("A strategy plugin is required to run evolution");
  }
  if (provider.algorithm === "ppo" && typeof provider.updateBatch !== "function") {
    throw new Error(`Strategy plugin ${provider.id} is PPO but does not implement updateBatch`);
  }
  if (provider.algorithm === "grpo" && typeof provider.updateGroup !== "function") {
    throw new Error(`Strategy plugin ${provider.id} is GRPO but does not implement updateGroup`);
  }

  const catalog = loadCatalog(config.catalogPath);
  const devTasks = loadAllTasks(config.benchmarksDir, config.domains, "dev");
  const missingDomains = config.domains.filter((d) => (devTasks[d]?.length ?? 0) === 0);
  if (missingDomains.length > 0) {
    throw new Error(`No dev tasks found for domains: ${missingDomains.join(", ")} (dir ${config.benchmarksDir})`);
  }

  const startedAt = Date.now();
  const startedIso = new Date(startedAt).toISOString();
  const runStamp = startedIso.replace(/[:.]/g, "-");
  const runId = `${runStamp}-${provider.id}`;
  const runDir = join(config.stateDir, "runs", runId);
  mkdirSync(runDir, { recursive: true });
  const eventsPath = join(runDir, "events.jsonl");
  const emit = (event: Record<string, unknown>) => {
    appendEvent(eventsPath, event);
    try {
      hooks?.onEvent?.(event);
    } catch {
      // progress callbacks are best-effort
    }
  };
  const statePath = join(config.stateDir, "state.json");
  const artifactDir = resolvePolicyDir(config, provider);
  mkdirSync(artifactDir, { recursive: true });

  const rng = mulberry32(seedFrom(config.seed));
  let policy = config.resetPolicy ? null : provider.loadPolicy({ artifactDir });
  if (!policy) policy = provider.loadPolicy({ artifactDir: join(artifactDir, "__fresh__") });
  let policyArtifactPath = provider.savePolicy(policy, { artifactDir });
  let updateCounter = 0;
  const snapshotsDir = join(runDir, "policy-snapshots");
  mkdirSync(snapshotsDir, { recursive: true });

  const snapshotPolicy = () => {
    updateCounter += 1;
    const dest = join(snapshotsDir, `update-${String(updateCounter).padStart(4, "0")}.json`);
    try {
      if (existsSync(policyArtifactPath)) copyFileSync(policyArtifactPath, dest);
      else writeJsonAtomic(dest, policy);
    } catch {
      writeJsonAtomic(dest, policy);
    }
  };
  snapshotPolicy();

  const manifest = {
    runId,
    startedAt: startedIso,
    config,
    strategy: { id: provider.id, label: provider.label, algorithm: provider.algorithm },
    policyArtifact: policyArtifactPath,
    catalogPath: config.catalogPath,
    benchmarksDir: config.benchmarksDir,
    devTaskCounts: Object.fromEntries(config.domains.map((d) => [d, devTasks[d]?.length ?? 0])),
    conditionMode: "all-domains-joint",
  };
  writeJsonAtomic(join(runDir, "manifest.json"), manifest);
  emit({ type: "run_start", runId, strategy: provider.id, algorithm: provider.algorithm, backend: config.backend });

  const state: Record<string, any> = {
    updatedAt: startedIso,
    startedAt: startedIso,
    runId,
    status: "running",
    strategy: provider.id,
    algorithm: provider.algorithm,
    backend: config.backend,
    workspace: config.workspace,
    stateDir: config.stateDir,
    runDir,
    catalogPath: config.catalogPath,
    benchmarksDir: config.benchmarksDir,
    budgetHours: config.budgetHours,
    maxRounds: config.rounds,
    roundsCompleted: 0,
    elapsedMs: 0,
    policyArtifact: policyArtifactPath,
    profile: {},
    baseline: undefined,
    current: undefined,
    best: undefined,
    final: undefined,
    history: [] as Array<Record<string, unknown>>,
  };
  const writeState = () => {
    state.updatedAt = new Date().toISOString();
    state.elapsedMs = Date.now() - startedAt;
    writeJsonAtomic(statePath, state);
  };

  const backendOptions = {
    stateDir: config.stateDir,
    piBin: config.piBin,
    model: config.model,
    parallel: config.parallel,
    workspace: config.workspace,
    timeoutMs: config.taskTimeoutMs,
  };

  try {
    let profile = config.initialProfile ? cloneProfile(config.initialProfile) : emptyProfile();
    const roundsTotal = config.rounds;
    const historySummary: Array<{ round: number; overall: number; domains: Record<string, number> }> = [];

    // Baseline on the first rotated batch.
    const baselineBatches = makeBatches(devTasks, config.domains, 0, config.batchSize, config.seed);
    const baselineEval = await evaluateProfile(
      profile,
      catalog,
      baselineBatches,
      config.domains,
      config.backend,
      backendOptions,
    );
    let lastEval = baselineEval;
    let prevOverall = baselineEval.overall;
    let bestProfile = cloneProfile(profile);
    let bestScore = baselineEval.overall;
    let bestRound = 0;
    state.baseline = summarizeEval(baselineEval);
    state.profile = cloneProfile(profile);
    state.current = {
      profile: cloneProfile(profile),
      overall: baselineEval.overall,
      domains: domainScoresOf(baselineEval),
    };
    state.best = {
      round: 0,
      overall: bestScore,
      profile: cloneProfile(bestProfile),
      domains: domainScoresOf(baselineEval),
    };
    writeState();
    emit({ type: "baseline", overall: baselineEval.overall, domains: domainScoresOf(baselineEval) });

    let roundsCompleted = 0;
    let stopStatus: RunSummary["status"] = "done";
    const ppoBuffer: any[] = [];
    const ppoBatchSize = Math.max(1, config.ppoBatch || provider.batchSize || 4);

    const flushPpo = async (force = false) => {
      if (provider.algorithm !== "ppo" || !provider.updateBatch) return null;
      if (ppoBuffer.length === 0) return null;
      if (!force && ppoBuffer.length < ppoBatchSize) return null;
      const batch = ppoBuffer.splice(0, ppoBuffer.length);
      const update = provider.updateBatch(policy, batch, { config: config as any, rng });
      if (update?.policy) policy = update.policy;
      policyArtifactPath = provider.savePolicy(policy, { artifactDir });
      snapshotPolicy();
      emit({ type: "policy_update", algorithm: "ppo", batchSize: batch.length, stats: update?.stats ?? {} });
      return update?.stats ?? {};
    };

    for (let round = 1; round <= roundsTotal; round++) {
      if (Date.now() - startedAt >= config.budgetHours * 3600_000) {
        stopStatus = "budget_exhausted";
        break;
      }
      const batches = makeBatches(devTasks, config.domains, round, config.batchSize, config.seed);
      const evolutionState = buildState({
        round,
        rounds: roundsTotal,
        profile,
        catalog,
        domains: config.domains,
        lastEval,
        history: historySummary,
        config,
        startedAt,
      });

      let chosenAction: JointAction | null = null;
      let chosenProfile = profile;
      let chosenEval: EvaluationResult | undefined;
      let roundReward = 0;
      let updateStats: Record<string, unknown> | undefined;
      let candidateSummaries: Array<Record<string, unknown>> | undefined = undefined;

      if (provider.algorithm === "grpo" && provider.updateGroup) {
        const groupSize = Math.max(2, config.groupSize);
        const samples = provider.sampleActions(policy, evolutionState, { count: groupSize, rng, config: config as any });
        const candidates: Array<{ sample: SampledAction; profile: HarnessProfile; eval?: EvaluationResult; reward: number; error?: string }> = [];
        for (const sample of samples.slice(0, groupSize)) {
          const applied = applyAction(profile, sample.action, catalog);
          if (!applied.ok) {
            candidates.push({ sample, profile, reward: -1, error: applied.error });
            continue;
          }
          const evalResult = await evaluateProfile(
            applied.profile,
            catalog,
            batches,
            config.domains,
            config.backend,
            backendOptions,
          );
          const reward = evalResult.overall - config.costPenalty * opsCount(sample.action);
          candidates.push({ sample, profile: applied.profile, eval: evalResult, reward });
        }
        let best = candidates[0];
        for (const candidate of candidates) {
          if (!best || candidate.reward > best.reward) best = candidate;
        }
        const group = {
          state: evolutionState,
          samples: candidates.map((c) => ({
            action: c.sample.action,
            logProb: c.sample.logProb,
            entropy: c.sample.entropy,
            reward: c.reward,
          })),
        };
        const update = provider.updateGroup(policy, group, { config: config as any, rng });
        if (update?.policy) policy = update.policy;
        policyArtifactPath = provider.savePolicy(policy, { artifactDir });
        snapshotPolicy();
        updateStats = update?.stats ?? {};
        candidateSummaries = candidates.map((c, idx) => ({
          index: idx,
          ops: c.sample.action.operations,
          reward: c.reward,
          overall: c.eval?.overall,
          domains: c.eval ? domainScoresOf(c.eval) : undefined,
          error: c.error,
        }));
        if (best?.eval) {
          chosenAction = best.sample.action;
          chosenProfile = best.profile;
          chosenEval = best.eval;
          roundReward = best.reward;
          profile = chosenProfile;
          lastEval = chosenEval;
          prevOverall = chosenEval.overall;
        } else {
          updateStats = { ...updateStats, noValidCandidate: true };
        }
        emit({ type: "policy_update", algorithm: "grpo", groupSize: samples.length, stats: updateStats });
      } else {
        const samples = provider.sampleActions(policy, evolutionState, { count: 1, rng, config: config as any });
        const sample = samples[0];
        if (!sample) throw new Error(`Strategy ${provider.id} returned no action`);
        const applied = applyAction(profile, sample.action, catalog);
        if (!applied.ok) {
          if (provider.updateBatch) {
            ppoBuffer.push({
              state: evolutionState,
              action: sample.action,
              logProb: sample.logProb,
              value: sample.value,
              reward: -1,
              entropy: sample.entropy,
            });
          }
          roundReward = -1;
          chosenAction = sample.action;
          updateStats = { invalidAction: applied.error };
        } else {
          chosenProfile = applied.profile;
          chosenAction = sample.action;
          chosenEval = await evaluateProfile(
            chosenProfile,
            catalog,
            batches,
            config.domains,
            config.backend,
            backendOptions,
          );
          roundReward = chosenEval.overall - prevOverall - config.costPenalty * opsCount(sample.action);
          prevOverall = chosenEval.overall;
          lastEval = chosenEval;
          profile = chosenProfile;
          if (provider.updateBatch) {
            ppoBuffer.push({
              state: evolutionState,
              action: sample.action,
              logProb: sample.logProb,
              value: sample.value,
              reward: roundReward,
              entropy: sample.entropy,
            });
            const maybeUpdated = await flushPpo(false);
            if (maybeUpdated) updateStats = maybeUpdated;
          }
        }
      }

      let overallNow = chosenEval?.overall ?? prevOverall;
      let domainsNow = chosenEval ? domainScoresOf(chosenEval) : domainScoresOf(lastEval);
      if (provider.algorithm === "grpo" && !chosenEval) {
        // no valid candidate: keep current profile/state
        chosenProfile = profile;
        overallNow = prevOverall;
        domainsNow = domainScoresOf(lastEval);
      }
      historySummary.push({ round, overall: overallNow, domains: domainsNow });
      if (overallNow > bestScore && chosenEval) {
        bestScore = overallNow;
        bestProfile = cloneProfile(chosenProfile);
        bestRound = round;
      }
      const roundEntry: Record<string, unknown> = {
        round,
        overall: overallNow,
        domains: domainsNow,
        reward: roundReward,
        action: chosenAction,
        profile: cloneProfile(chosenProfile),
        ops: chosenAction ? opsCount(chosenAction) : 0,
        candidateScores: candidateSummaries,
        update: updateStats,
        elapsedMs: Date.now() - startedAt,
      };
      state.history.push(roundEntry);
      if (state.history.length > 200) state.history = state.history.slice(-200);
      state.profile = cloneProfile(chosenProfile);
      state.roundsCompleted = round;
      state.elapsedMs = Date.now() - startedAt;
      state.current = {
        profile: cloneProfile(chosenProfile),
        overall: overallNow,
        domains: domainsNow,
      };
      state.best = {
        round: bestRound,
        overall: bestScore,
        profile: cloneProfile(bestProfile),
        domains: bestRound === round ? domainsNow : state.best?.domains,
      };
      roundsCompleted = round;
      writeState();
      emit({
        type: "round",
        round,
        overall: overallNow,
        domains: domainsNow,
        reward: roundReward,
        profile: cloneProfile(chosenProfile),
        action: chosenAction,
        update: updateStats,
        candidateScores: candidateSummaries,
        elapsedMs: state.elapsedMs,
      });
      if (Date.now() - startedAt >= config.budgetHours * 3600_000) {
        stopStatus = "budget_exhausted";
        break;
      }
      void batchTaskCount;
    }

    if (provider.algorithm === "ppo") {
      const stats = await flushPpo(true);
      if (stats) {
        state.history.push({ round: roundsCompleted, policyFlush: stats });
      }
    }

    const finalProfile = cloneProfile(profile);
    let finalTest: EvaluationResult | undefined;
    if (config.evaluateTest) {
      const testTasks = loadAllTasks(config.benchmarksDir, config.domains, "test");
      const hasTest = config.domains.some((d) => (testTasks[d]?.length ?? 0) > 0);
      if (hasTest) {
        finalTest = await evaluateProfile(
          finalProfile,
          catalog,
          testTasks,
          config.domains,
          config.backend,
          backendOptions,
        );
      }
    }
    const finalBatch = lastEval;
    const finalHarness = {
      runId,
      createdAt: new Date().toISOString(),
      strategy: provider.id,
      algorithm: provider.algorithm,
      backend: config.backend,
      profile: finalProfile,
      profileSummary: profileDescription(finalProfile),
      bestProfile: cloneProfile(bestProfile),
      bestScore,
      policyArtifact: policyArtifactPath,
      devBatch: summarizeEval(finalBatch),
      test: summarizeEval(finalTest),
    };
    writeJsonAtomic(join(runDir, "final-harness.json"), finalHarness);
    writeJsonAtomic(join(config.stateDir, "final-harness.json"), finalHarness);
    state.status = stopStatus;
    state.final = finalHarness;
    state.roundsCompleted = roundsCompleted;
    writeState();
    emit({
      type: "run_end",
      status: stopStatus,
      roundsCompleted,
      baseline: summarizeEval(baselineEval),
      finalTest: summarizeEval(finalTest),
      finalProfile: finalProfile,
    });
    const summary: RunSummary = {
      runId,
      runDir,
      strategy: provider.id,
      algorithm: provider.algorithm,
      backend: config.backend,
      status: stopStatus,
      roundsCompleted,
      baseline: baselineEval,
      finalBatch,
      finalTest,
      finalProfile,
      bestProfile,
      bestScore,
      policyArtifact: policyArtifactPath,
      elapsedMs: Date.now() - startedAt,
      history: state.history,
    };
    writeJsonAtomic(join(runDir, "summary.json"), summary);
    return summary;
  } catch (err: any) {
    state.status = "error";
    state.error = String(err?.message ?? err);
    writeState();
    emit({ type: "error", error: state.error });
    throw err;
  }
}

export function currentProfileFromState(stateDir: string): HarnessProfile | undefined {
  const finalPath = join(stateDir, "final-harness.json");
  if (!existsSync(finalPath)) return undefined;
  try {
    const parsed = JSON.parse(readFileSync(finalPath, "utf8"));
    return parsed?.profile;
  } catch {
    return undefined;
  }
}
