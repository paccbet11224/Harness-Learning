import { existsSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { HarnessStrategyProvider } from "./types.ts";

export const STRATEGY_REGISTRY_SYMBOL_KEY = "acl27.harness.strategyRegistry";
export const STRATEGY_REGISTRY_SYMBOL = Symbol.for(STRATEGY_REGISTRY_SYMBOL_KEY);

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = resolve(PACKAGE_ROOT, "..", "..");

export function getStrategyRegistry(): Map<string, HarnessStrategyProvider> {
  const globalAny = globalThis as any;
  if (!(globalAny[STRATEGY_REGISTRY_SYMBOL] instanceof Map)) {
    globalAny[STRATEGY_REGISTRY_SYMBOL] = new Map<string, HarnessStrategyProvider>();
  }
  return globalAny[STRATEGY_REGISTRY_SYMBOL];
}

export function registerStrategy(provider: HarnessStrategyProvider): void {
  if (!provider || typeof provider.id !== "string") {
    throw new Error("Invalid strategy provider: missing id");
  }
  getStrategyRegistry().set(provider.id, provider);
}

export function listRegisteredStrategies(): HarnessStrategyProvider[] {
  return [...getStrategyRegistry().values()];
}

export function getRegisteredStrategy(id: string): HarnessStrategyProvider | undefined {
  return getStrategyRegistry().get(id);
}

export function strategyPluginPath(spec: string): string {
  if (!spec) throw new Error("strategy id/path is required (e.g. ppo or grpo)");
  if (isAbsolute(spec) || spec.includes("/") || spec.endsWith(".ts") || spec.endsWith(".mjs") || spec.endsWith(".js")) {
    return resolve(spec);
  }
  const id = spec.toLowerCase();
  const candidate = resolve(REPO_ROOT, "packages", `strategy-${id}`, "src", "index.ts");
  if (existsSync(candidate)) return candidate;
  throw new Error(
    `Strategy plugin "${spec}" not found. Install packages/strategy-${id} (pi install <repo>/packages/strategy-${id}) or pass a path.`,
  );
}

export async function loadStrategyPlugin(spec: string): Promise<HarnessStrategyProvider> {
  const path = strategyPluginPath(spec);
  if (!existsSync(path)) {
    throw new Error(
      `Strategy plugin not found at ${path}. A strategy plugin is required: install packages/strategy-ppo or packages/strategy-grpo.`,
    );
  }
  let mod: any;
  try {
    mod = await import(pathToFileURL(path).href);
  } catch (err: any) {
    throw new Error(`Failed to load strategy plugin ${path}: ${err?.message ?? err}`);
  }
  const provider: HarnessStrategyProvider | undefined = mod.strategy ?? mod.default?.strategy;
  if (!provider || typeof provider.sampleActions !== "function") {
    throw new Error(`Module ${path} does not export a valid strategy provider`);
  }
  return provider;
}

export function requireStrategyProvider(
  id: string | undefined,
  fallbackId = "ppo",
): HarnessStrategyProvider {
  const target = (id ?? fallbackId).trim();
  const registered = getRegisteredStrategy(target);
  if (registered) return registered;
  const available = listRegisteredStrategies().map((s) => s.id);
  throw new Error(
    `Strategy plugin "${target}" is not loaded. Install and load a strategy plugin separately ` +
      `(e.g. pi install packages/strategy-ppo or packages/strategy-grpo). ` +
      `Currently registered: ${available.join(", ") || "(none)"}.`,
  );
}
