export type PluginRole = "shared" | "domain" | "meta" | "scorer" | "strategy" | string;

export interface MockPluginVersionMeta {
  weights?: Record<string, number>;
  synergies?: Record<string, Record<string, number>>;
}

export interface CatalogVersionInput {
  version: string;
  source: string;
  mock?: MockPluginVersionMeta;
}

export interface CatalogPluginInput {
  id: string;
  role: PluginRole;
  domains: string[];
  capabilities: string[];
  description?: string;
  versions: CatalogVersionInput[];
}

export interface ResolvedCatalogVersion extends CatalogVersionInput {
  sourcePath: string;
  extensionPath?: string;
}

export interface ResolvedCatalogPlugin {
  id: string;
  role: PluginRole;
  domains: string[];
  capabilities: string[];
  description?: string;
  versions: ResolvedCatalogVersion[];
}

export interface PluginCatalog {
  catalogPath: string;
  plugins: ResolvedCatalogPlugin[];
}

export interface CatalogSummaryPlugin {
  id: string;
  role: PluginRole;
  domains: string[];
  capabilities: string[];
  description?: string;
  versions: string[];
}

export interface HarnessProfile {
  version: 1;
  plugins: Record<string, { version: string }>;
}

export interface PluginOperation {
  pluginId: string;
  op: "CREATE" | "DELETE" | "UPGRADE" | "KEEP";
  version?: string;
}

export interface JointAction {
  subset: string[];
  selectionOrder?: string[];
  operations: PluginOperation[];
}

export interface ScoringSpec {
  type: "exact" | "contains" | "regex" | "numeric" | "command" | "reward-plugin" | string;
  expected?: string | number;
  pattern?: string;
  tolerance?: number;
  command?: string;
  pluginId?: string;
  caseSensitive?: boolean;
}

export interface TaskSpec {
  id: string;
  domain: string;
  prompt: string;
  scoring?: ScoringSpec;
  weight?: number;
  expected?: string | number;
  validation?: Array<{ output: string; expectedScore?: number; shouldPass?: boolean }>;
  metadata?: Record<string, unknown>;
}

export interface TaskScore {
  taskId: string;
  score: number;
  error?: string;
}

export interface DomainEvaluation {
  score: number;
  taskScores: TaskScore[];
  runs: number;
}

export interface EvaluationCost {
  runs: number;
  inputTokens?: number;
  outputTokens?: number;
  wallMs: number;
}

export interface EvaluationResult {
  overall: number;
  domains: Record<string, DomainEvaluation>;
  cost: EvaluationCost;
}

export interface EvolutionState {
  round: number;
  rounds: number;
  profile: HarnessProfile;
  catalog: CatalogSummaryPlugin[];
  domains: string[];
  domainScores: Record<string, number>;
  lastOverall: number;
  history: Array<{ round: number; overall: number; domains: Record<string, number> }>;
  budget: { hours: number; elapsedMs: number };
}

export interface SampledAction {
  action: JointAction;
  logProb: number;
  entropy?: number;
  value?: number;
}

export interface PolicyTransition {
  state: EvolutionState;
  action: JointAction;
  logProb: number;
  value?: number;
  reward: number;
  entropy?: number;
}

export interface GroupRollout {
  state: EvolutionState;
  samples: Array<{ action: JointAction; logProb: number; entropy?: number; reward: number }>;
}

export interface PolicyUpdateResult {
  policy: any;
  stats: Record<string, unknown>;
}

export interface HarnessStrategyProvider {
  id: string;
  label: string;
  algorithm: "ppo" | "grpo";
  defaultArtifactDir: string;
  batchSize?: number;
  loadPolicy(options?: { artifactDir?: string }): any;
  savePolicy(policy: any, options?: { artifactDir?: string }): string;
  sampleActions(
    policy: any,
    state: EvolutionState,
    options: { count: number; rng: () => number; config?: Record<string, unknown> },
  ): SampledAction[];
  updateBatch?(
    policy: any,
    transitions: PolicyTransition[],
    options: { config?: Record<string, unknown>; rng?: () => number },
  ): PolicyUpdateResult;
  updateGroup?(
    policy: any,
    group: GroupRollout,
    options: { config?: Record<string, unknown>; rng?: () => number },
  ): PolicyUpdateResult;
}

export interface EvolutionConfig {
  workspace: string;
  stateDir: string;
  catalogPath: string;
  benchmarksDir: string;
  backend: "mock" | "pi";
  strategyId?: string;
  rounds: number;
  budgetHours: number;
  batchSize: number;
  groupSize: number;
  ppoBatch: number;
  seed: number;
  domains: string[];
  costPenalty: number;
  policyDir?: string;
  model?: string;
  piBin: string;
  parallel: number;
  evaluateTest: boolean;
  resetPolicy?: boolean;
  initialProfile?: HarnessProfile;
  taskTimeoutMs?: number;
}

export interface RunSummary {
  runId: string;
  runDir: string;
  strategy: string;
  algorithm: string;
  backend: string;
  status: "done" | "budget_exhausted" | "error";
  roundsCompleted: number;
  baseline?: EvaluationResult;
  finalBatch?: EvaluationResult;
  finalTest?: EvaluationResult;
  finalProfile: HarnessProfile;
  bestProfile: HarnessProfile;
  bestScore: number;
  policyArtifact: string;
  elapsedMs: number;
  history: Array<Record<string, unknown>>;
}
