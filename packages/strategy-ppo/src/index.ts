import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const FEATURE_DIM = 8;
const ALGORITHM = "ppo";
const DEFAULT_ARTIFACT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..", "artifacts");
const STRATEGY_REGISTRY_SYMBOL = Symbol.for("acl27.harness.strategyRegistry");

function zeros(n = FEATURE_DIM): number[] {
  return new Array(n).fill(0);
}

function ensureVec(map: Record<string, number[]>, key: string, dim = FEATURE_DIM): number[] {
  if (!Array.isArray(map[key]) || map[key]!.length !== dim || map[key]!.some((v) => !Number.isFinite(v))) {
    map[key] = zeros(dim);
  }
  return map[key]!;
}

function dot(a: number[], b: number[]): number {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) s += a[i]! * b[i]!;
  return s;
}

function softmax(logits: number[]): number[] {
  if (logits.length === 0) return [];
  const max = Math.max(...logits);
  const exps = logits.map((x) => Math.exp(Math.max(-50, Math.min(50, x - max))));
  const sum = exps.reduce((a, b) => a + b, 0) || 1;
  return exps.map((x) => x / sum);
}

function sampleCategorical(probs: number[], rng: () => number): number {
  let r = Math.max(0, Math.min(1, rng()));
  let acc = 0;
  for (let i = 0; i < probs.length; i++) {
    acc += probs[i]!;
    if (r <= acc) return i;
  }
  return probs.length - 1;
}

function entropyOf(probs: number[]): number {
  let h = 0;
  for (const p of probs) if (p > 1e-12) h -= p * Math.log(p);
  return h;
}

function defaultPolicy(): any {
  return {
    version: 1,
    algorithm: ALGORITHM,
    featureDim: FEATURE_DIM,
    sel: {},
    op: {},
    m: {},
    critic: zeros(),
    updates: 0,
    createdAt: new Date().toISOString(),
  };
}

function normalizePolicy(raw: any): any {
  const base = defaultPolicy();
  if (!raw || typeof raw !== "object") return base;
  const out = { ...base, ...raw };
  out.algorithm = raw.algorithm ?? ALGORITHM;
  out.featureDim = FEATURE_DIM;
  out.sel = raw.sel && typeof raw.sel === "object" ? raw.sel : {};
  out.op = raw.op && typeof raw.op === "object" ? raw.op : {};
  out.m = raw.m && typeof raw.m === "object" ? raw.m : {};
  if (!Array.isArray(raw.critic) || raw.critic.length !== FEATURE_DIM) out.critic = zeros();
  out.updates = Number(raw.updates ?? 0) || 0;
  return out;
}

function artifactPath(options?: { artifactDir?: string }): string {
  const dir = options?.artifactDir ? resolve(options.artifactDir) : DEFAULT_ARTIFACT_DIR;
  return join(dir, "policy.json");
}

function loadPolicy(options?: { artifactDir?: string }): any {
  const path = artifactPath(options);
  if (!existsSync(path)) return defaultPolicy();
  try {
    return normalizePolicy(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    return defaultPolicy();
  }
}

function savePolicy(policy: any, options?: { artifactDir?: string }): string {
  const path = artifactPath(options);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(normalizePolicy(policy), null, 2), "utf8");
  renameSync(tmp, path);
  return path;
}

interface PluginInfo {
  id: string;
  role: string;
  domains: string[];
  capabilities: string[];
  versions: string[];
}

interface StateContext {
  plugins: PluginInfo[];
  pluginMap: Record<string, PluginInfo>;
  profileMap: Record<string, { version: string }>;
  activeCount: number;
}

function stateContext(state: any): StateContext {
  const profileMap: Record<string, { version: string }> = {};
  for (const [id, v] of Object.entries(state?.profile?.plugins ?? {})) {
    if (v && typeof v === "object" && typeof (v as any).version === "string") profileMap[id] = { version: (v as any).version };
  }
  const plugins: PluginInfo[] = (state?.catalog ?? []).map((p: any) => ({
    id: String(p.id),
    role: String(p.role ?? "shared"),
    domains: Array.isArray(p.domains) ? p.domains.map(String) : [],
    capabilities: Array.isArray(p.capabilities) ? p.capabilities.map(String) : [],
    versions: Array.isArray(p.versions) ? p.versions.map(String) : [],
  }));
  plugins.sort((a, b) => a.id.localeCompare(b.id));
  const pluginMap: Record<string, PluginInfo> = {};
  for (const p of plugins) pluginMap[p.id] = p;
  return { plugins, pluginMap, profileMap, activeCount: Object.keys(profileMap).length };
}

function pluginFeature(state: any, plugin: PluginInfo, ctx: StateContext): number[] {
  const active = ctx.profileMap[plugin.id] ? 1 : 0;
  const domainScores = state?.domainScores ?? {};
  const domains = plugin.domains.length > 0 ? plugin.domains : (state?.domains ?? []);
  let sum = 0;
  let count = 0;
  for (const domain of domains) {
    if (typeof domainScores[domain] === "number") {
      sum += domainScores[domain];
      count += 1;
    }
  }
  const pluginDomainAvg = count > 0 ? sum / count : Number(state?.lastOverall ?? 0);
  const roundProgress = state?.rounds > 0 ? Math.min(1, Number(state.round ?? 0) / Number(state.rounds)) : 0;
  const activeRatio = ctx.plugins.length > 0 ? ctx.activeCount / ctx.plugins.length : 0;
  const isDomainSpecific = plugin.role === "domain" && plugin.domains.length === 1 ? 1 : 0;
  return [
    1,
    active,
    plugin.role === "shared" ? 1 : 0,
    pluginDomainAvg,
    Number(state?.lastOverall ?? 0),
    roundProgress,
    activeRatio,
    isDomainSpecific,
  ];
}

function globalFeature(state: any, ctx: StateContext): number[] {
  const domainScores = state?.domainScores ?? {};
  const domainValues = Object.values(domainScores).filter((v): v is number => typeof v === "number");
  const domainAvg = domainValues.length > 0 ? domainValues.reduce((a, b) => a + b, 0) / domainValues.length : 0;
  const roundProgress = state?.rounds > 0 ? Math.min(1, Number(state.round ?? 0) / Number(state.rounds)) : 0;
  const activeRatio = ctx.plugins.length > 0 ? ctx.activeCount / ctx.plugins.length : 0;
  return [
    1,
    0,
    0,
    domainAvg,
    Number(state?.lastOverall ?? 0),
    roundProgress,
    activeRatio,
    0,
  ];
}

interface LegalOp {
  op: "CREATE" | "DELETE" | "UPGRADE";
  version?: string;
  key: string;
}

function legalOps(plugin: PluginInfo, ctx: StateContext): LegalOp[] {
  const active = ctx.profileMap[plugin.id]?.version;
  const ops: LegalOp[] = [];
  if (!active) {
    for (const version of plugin.versions) ops.push({ op: "CREATE", version, key: `CREATE|${version}` });
    if (ops.length === 0) ops.push({ op: "CREATE", version: "0.0.0", key: "CREATE|0.0.0" });
  } else {
    ops.push({ op: "DELETE", key: "DELETE" });
    for (const version of plugin.versions) {
      if (version !== active) ops.push({ op: "UPGRADE", version, key: `UPGRADE|${version}` });
    }
  }
  return ops;
}

function mChoicesFor(n: number): number[] {
  if (n <= 1) return [1];
  const out: number[] = [];
  for (let m = 1; m < n; m++) out.push(m);
  return out;
}

function ensureOpMap(policy: any, pluginId: string): Record<string, number[]> {
  if (!policy.op[pluginId] || typeof policy.op[pluginId] !== "object") policy.op[pluginId] = {};
  return policy.op[pluginId];
}

function sampleOne(policy: any, state: any, rng: () => number): any {
  const ctx = stateContext(state);
  const n = ctx.plugins.length;
  const mChoices = mChoicesFor(n);
  const globalF = globalFeature(state, ctx);
  const mLogits = mChoices.map((m) => dot(ensureVec(policy.m, `m${m}`), globalF));
  const mProbs = softmax(mLogits);
  const mIdx = sampleCategorical(mProbs, rng);
  const m = mChoices[mIdx]!;
  let logProb = Math.log((mProbs[mIdx] ?? 0) + 1e-12);
  let entropy = entropyOf(mProbs);

  const remaining = ctx.plugins.map((p) => p.id);
  const order: string[] = [];
  const ops: Array<{ pluginId: string; op: string; version?: string }> = [];
  for (let step = 0; step < m && remaining.length > 0; step++) {
    const scores = remaining.map((id) => {
      const plugin = ctx.pluginMap[id]!;
      return dot(ensureVec(policy.sel, id), pluginFeature(state, plugin, ctx));
    });
    const probs = softmax(scores);
    const chosenIdx = sampleCategorical(probs, rng);
    const chosenId = remaining[chosenIdx]!;
    logProb += Math.log((probs[chosenIdx] ?? 0) + 1e-12);
    entropy += entropyOf(probs);
    const plugin = ctx.pluginMap[chosenId]!;
    const legal = legalOps(plugin, ctx);
    const opMap = ensureOpMap(policy, chosenId);
    const f = pluginFeature(state, plugin, ctx);
    const opLogits = legal.map((item) => dot(ensureVec(opMap, item.key), f));
    const opProbs = softmax(opLogits);
    const opIdx = sampleCategorical(opProbs, rng);
    const selectedOp = legal[opIdx]!;
    logProb += Math.log((opProbs[opIdx] ?? 0) + 1e-12);
    entropy += entropyOf(opProbs);
    const operation: { pluginId: string; op: string; version?: string } = { pluginId: chosenId, op: selectedOp.op };
    if (selectedOp.version) operation.version = selectedOp.version;
    ops.push(operation);
    order.push(chosenId);
    remaining.splice(chosenIdx, 1);
  }
  const value = dot(policy.critic ?? zeros(), globalF);
  return {
    action: { subset: order.slice(), selectionOrder: order, operations: ops },
    logProb,
    entropy,
    value,
  };
}

function sampleActions(policy: any, state: any, options: any): any[] {
  normalizeInPlace(policy);
  const count = Math.max(1, Math.floor(Number(options?.count ?? 1) || 1));
  const rng = typeof options?.rng === "function" ? options.rng : Math.random;
  const out: any[] = [];
  for (let i = 0; i < count; i++) out.push(sampleOne(policy, state, rng));
  return out;
}

function normalizeInPlace(policy: any): void {
  if (!policy.sel || typeof policy.sel !== "object") policy.sel = {};
  if (!policy.op || typeof policy.op !== "object") policy.op = {};
  if (!policy.m || typeof policy.m !== "object") policy.m = {};
  if (!Array.isArray(policy.critic) || policy.critic.length !== FEATURE_DIM) policy.critic = zeros();
}

interface GradBook {
  sel: Record<string, number[]>;
  op: Record<string, Record<string, number[]>>;
  m: Record<string, number[]>;
  critic: number[];
}

function newGradBook(): GradBook {
  return { sel: {}, op: {}, m: {}, critic: zeros() };
}

function gradVec(map: Record<string, number[]>, key: string): number[] {
  if (!Array.isArray(map[key]) || map[key]!.length !== FEATURE_DIM) map[key] = zeros();
  return map[key]!;
}

function gradOpVec(book: GradBook, pluginId: string, key: string): number[] {
  if (!book.op[pluginId]) book.op[pluginId] = {};
  return gradVec(book.op[pluginId]!, key);
}

/** Recompute current logProb of an action and accumulate coeff * grad(logProb). */
function scoreAction(
  policy: any,
  state: any,
  action: any,
  coeff = 0,
  grads?: GradBook,
): { logProb: number; entropy: number } {
  normalizeInPlace(policy);
  const ctx = stateContext(state);
  const globalF = globalFeature(state, ctx);
  const n = ctx.plugins.length;
  const mChoices = mChoicesFor(n);
  const order: string[] = Array.isArray(action?.selectionOrder)
    ? action.selectionOrder
    : Array.isArray(action?.subset)
      ? action.subset
      : (action?.operations ?? []).map((o: any) => o.pluginId);
  const m = Math.max(1, order.length);
  const mIdx = mChoices.indexOf(m);
  let logProb = 0;
  let entropy = 0;
  if (mIdx >= 0) {
    const mLogits = mChoices.map((choice) => dot(ensureVec(policy.m, `m${choice}`), globalF));
    const mProbs = softmax(mLogits);
    logProb += Math.log((mProbs[mIdx] ?? 0) + 1e-12);
    entropy += entropyOf(mProbs);
    if (grads && coeff !== 0) {
      for (let i = 0; i < mChoices.length; i++) {
        const g = gradVec(grads.m, `m${mChoices[i]}`);
        const factor = coeff * ((i === mIdx ? 1 : 0) - mProbs[i]!);
        for (let f = 0; f < FEATURE_DIM; f++) g[f]! += factor * globalF[f]!;
      }
    }
  }
  const remaining = ctx.plugins.map((p) => p.id);
  const opByPlugin: Record<string, { op: string; version?: string }> = {};
  for (const op of action?.operations ?? []) opByPlugin[String(op.pluginId)] = { op: String(op.op), version: op.version };
  for (const chosenId of order) {
    const idx = remaining.indexOf(chosenId);
    if (idx < 0) continue;
    const features: Record<string, number[]> = {};
    for (const id of remaining) {
      const plugin = ctx.pluginMap[id]!;
      features[id] = pluginFeature(state, plugin, ctx);
    }
    const scores = remaining.map((id) => dot(ensureVec(policy.sel, id), features[id]!));
    const probs = softmax(scores);
    logProb += Math.log((probs[idx] ?? 0) + 1e-12);
    entropy += entropyOf(probs);
    if (grads && coeff !== 0) {
      for (let i = 0; i < remaining.length; i++) {
        const id = remaining[i]!;
        const g = gradVec(grads.sel, id);
        const factor = coeff * ((i === idx ? 1 : 0) - probs[i]!);
        const f = features[id]!;
        for (let d = 0; d < FEATURE_DIM; d++) g[d]! += factor * f[d]!;
      }
    }
    const plugin = ctx.pluginMap[chosenId]!;
    const legal = legalOps(plugin, ctx);
    const chosenOp = opByPlugin[chosenId];
    if (chosenOp) {
      const key =
        chosenOp.op === "CREATE" || chosenOp.op === "UPGRADE"
          ? `${chosenOp.op}|${chosenOp.version ?? ""}`
          : "DELETE";
      let keyIdx = legal.findIndex((item) => item.key === key);
      if (keyIdx < 0) {
        // Fallback if operation representation uses version omitted / mismatch
        keyIdx = legal.findIndex((item) => item.op === chosenOp.op && (!chosenOp.version || item.version === chosenOp.version));
      }
      if (keyIdx >= 0) {
        const f = features[chosenId]!;
        const opMap = ensureOpMap(policy, chosenId);
        const opLogits = legal.map((item) => dot(ensureVec(opMap, item.key), f));
        const opProbs = softmax(opLogits);
        logProb += Math.log((opProbs[keyIdx] ?? 0) + 1e-12);
        entropy += entropyOf(opProbs);
        if (grads && coeff !== 0) {
          for (let i = 0; i < legal.length; i++) {
            const g = gradOpVec(grads, chosenId, legal[i]!.key);
            const factor = coeff * ((i === keyIdx ? 1 : 0) - opProbs[i]!);
            for (let d = 0; d < FEATURE_DIM; d++) g[d]! += factor * f[d]!;
          }
        }
      }
    }
    remaining.splice(idx, 1);
  }
  return { logProb, entropy };
}

function hyper(options: any): Record<string, number> {
  const cfg = options?.config ?? {};
  const t = cfg.training ?? cfg;
  const env = (name: string, fallback: number) => {
    const v = Number(process.env[name]);
    return Number.isFinite(v) ? v : fallback;
  };
  return {
    lr: Number(t.lr ?? env("PI_HARNESS_LR", 0.05)),
    clipEps: Number(t.clipEps ?? env("PI_HARNESS_CLIP_EPS", 0.2)),
    gamma: Number(t.gamma ?? env("PI_HARNESS_GAMMA", 1.0)),
    lambda: Number(t.lambda ?? env("PI_HARNESS_GAE_LAMBDA", 0.95)),
    epochs: Math.max(1, Math.floor(Number(t.epochs ?? env("PI_HARNESS_PPO_EPOCHS", 3)))),
    valueCoef: Number(t.valueCoef ?? env("PI_HARNESS_VALUE_COEF", 0.5)),
    weightDecay: Number(t.weightDecay ?? env("PI_HARNESS_WEIGHT_DECAY", 0.0001)),
    maxGradNorm: Number(t.maxGradNorm ?? env("PI_HARNESS_MAX_GRAD_NORM", 5.0)),
  };
}

function applyGradBook(policy: any, grads: GradBook, lr: number, weightDecay: number, maxGradNorm: number): void {
  let normSq = 0;
  for (const g of Object.values(grads.sel)) for (const v of g) normSq += v * v;
  for (const opMap of Object.values(grads.op)) for (const g of Object.values(opMap)) for (const v of g) normSq += v * v;
  for (const g of Object.values(grads.m)) for (const v of g) normSq += v * v;
  const scale = normSq > 0 && Math.sqrt(normSq) > maxGradNorm ? maxGradNorm / Math.sqrt(normSq) : 1;

  const updateMap = (target: Record<string, number[]>, gradMap: Record<string, number[]>) => {
    for (const [key, g] of Object.entries(gradMap)) {
      const w = ensureVec(target, key);
      for (let i = 0; i < FEATURE_DIM; i++) {
        w[i] = w[i]! * (1 - weightDecay) + lr * scale * g[i]!;
      }
    }
  };
  updateMap(policy.sel, grads.sel);
  updateMap(policy.m, grads.m);
  for (const [pluginId, opGradMap] of Object.entries(grads.op)) {
    const target = ensureOpMap(policy, pluginId);
    updateMap(target, opGradMap);
  }
}

function updateBatch(policyInput: any, transitions: any[], options: any): any {
  const policy = normalizePolicy(JSON.parse(JSON.stringify(policyInput ?? defaultPolicy())));
  const h = hyper(options);
  const n = transitions.length;
  if (n === 0) return { policy, stats: { updates: policy.updates, batchSize: 0 } };

  const values = transitions.map((t) => Number(t.value ?? 0));
  const rewards = transitions.map((t) => Number(t.reward ?? 0));
  const returns = new Array<number>(n).fill(0);
  const advantages = new Array<number>(n).fill(0);
  let gae = 0;
  for (let i = n - 1; i >= 0; i--) {
    const nextValue = i + 1 < n ? values[i + 1]! : 0;
    const delta = rewards[i]! + h.gamma * nextValue - values[i]!;
    gae = delta + h.gamma * h.lambda * gae;
    advantages[i] = gae;
    returns[i] = gae + values[i]!;
  }
  if (n > 1) {
    const mean = advantages.reduce((a, b) => a + b, 0) / n;
    const variance = advantages.reduce((a, b) => a + (b - mean) * (b - mean), 0) / n;
    const std = Math.sqrt(variance);
    if (std > 1e-8) {
      for (let i = 0; i < n; i++) advantages[i] = (advantages[i]! - mean) / (std + 1e-8);
    }
  } else {
    advantages[0] = rewards[0]! - values[0]!;
  }

  let lastClipFraction = 0;
  let lastValueLoss = 0;
  let lastApproxKl = 0;
  for (let epoch = 0; epoch < h.epochs; epoch++) {
    const grads = newGradBook();
    let clipCount = 0;
    let valueLossSum = 0;
    let klSum = 0;
    for (let i = 0; i < n; i++) {
      const tr = transitions[i]!;
      const oldLogProb = Number(tr.logProb ?? 0);
      const current = scoreAction(policy, tr.state, tr.action, 0);
      const ratio = Math.exp(Math.max(-20, Math.min(20, current.logProb - oldLogProb)));
      const adv = advantages[i]!;
      const clipped = Math.max(1 - h.clipEps, Math.min(1 + h.clipEps, ratio));
      const useUnclipped = adv >= 0 ? ratio <= 1 + h.clipEps : ratio >= 1 - h.clipEps;
      if (!useUnclipped) clipCount += 1;
      if (useUnclipped) {
        const coeff = (adv * ratio) / n;
        scoreAction(policy, tr.state, tr.action, coeff, grads);
      }
      // critic gradient descent on 0.5 * (v - return)^2
      const ctx = stateContext(tr.state);
      const gf = globalFeature(tr.state, ctx);
      const value = dot(policy.critic ?? zeros(), gf);
      const err = value - returns[i]!;
      valueLossSum += err * err;
      for (let d = 0; d < FEATURE_DIM; d++) grads.critic[d]! += (-h.valueCoef * err * gf[d]!) / n;
      klSum += (ratio - 1) - Math.log(Math.max(1e-8, ratio));
    }
    applyGradBook(policy, grads, h.lr, h.weightDecay, h.maxGradNorm);
    // critic update (gradient descent already signed negative error)
    for (let d = 0; d < FEATURE_DIM; d++) {
      policy.critic[d] = policy.critic[d]! * (1 - h.weightDecay) + h.lr * grads.critic[d]!;
    }
    lastClipFraction = clipCount / n;
    lastValueLoss = valueLossSum / n;
    lastApproxKl = klSum / n;
  }
  policy.updates = Number(policy.updates ?? 0) + 1;
  policy.algorithm = ALGORITHM;
  policy.lastUpdate = new Date().toISOString();
  const meanReward = rewards.reduce((a, b) => a + b, 0) / n;
  return {
    policy,
    stats: {
      updates: policy.updates,
      batchSize: n,
      meanReward,
      meanReturn: returns.reduce((a, b) => a + b, 0) / n,
      meanAdvantage: advantages.reduce((a, b) => a + b, 0) / n,
      clipFraction: lastClipFraction,
      valueLoss: lastValueLoss,
      approxKl: lastApproxKl,
      lr: h.lr,
      clipEps: h.clipEps,
      epochs: h.epochs,
    },
  };
}

export const strategy = {
  id: "ppo",
  label: "Plugin-PPO",
  algorithm: ALGORITHM,
  defaultArtifactDir: DEFAULT_ARTIFACT_DIR,
  batchSize: 4,
  loadPolicy,
  savePolicy,
  sampleActions,
  updateBatch,
} as const;

export default function ppoStrategyExtension(pi: any): void {
  const globalAny = globalThis as any;
  if (!(globalAny[STRATEGY_REGISTRY_SYMBOL] instanceof Map)) {
    globalAny[STRATEGY_REGISTRY_SYMBOL] = new Map();
  }
  globalAny[STRATEGY_REGISTRY_SYMBOL].set(strategy.id, strategy);
  if (typeof pi?.registerCommand === "function") {
    pi.registerCommand("harness-ppo", {
      description: "Show Plugin-PPO strategy plugin status",
      handler: async (_args: string, ctx: any) => {
        try {
          const policy = loadPolicy();
          ctx?.ui?.notify?.(
            `Plugin-PPO loaded · artifact ${artifactPath()} · updates ${policy.updates ?? 0}`,
            "info",
          );
        } catch {
          // ignore
        }
      },
    });
  }
}
