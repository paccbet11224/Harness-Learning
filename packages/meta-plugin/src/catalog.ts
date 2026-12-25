import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import type {
  CatalogPluginInput,
  CatalogSummaryPlugin,
  PluginCatalog,
  ResolvedCatalogPlugin,
  ResolvedCatalogVersion,
} from "./types.ts";

export const DEFAULT_DOMAINS = ["coding", "robot", "3d", "math"];

function readJson(path: string): any {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
}

function resolveVersion(source: string, catalogDir: string): { sourcePath: string; extensionPath?: string } {
  const sourcePath = isAbsolute(source) ? source : resolve(catalogDir, source);
  let extensionPath: string | undefined;
  const pkg = readJson(join(sourcePath, "package.json"));
  const first = pkg?.pi?.extensions?.[0];
  if (typeof first === "string") {
    const candidate = join(sourcePath, first);
    if (existsSync(candidate)) extensionPath = candidate;
  }
  return { sourcePath, extensionPath };
}

export function loadCatalog(catalogPath?: string): PluginCatalog {
  const path = catalogPath ?? "";
  if (!path || !existsSync(path)) {
    throw new Error(`Plugin catalog not found: ${path || "(empty path)"}`);
  }
  const raw = readJson(path);
  if (!raw || !Array.isArray(raw.plugins)) {
    throw new Error(`Invalid plugin catalog JSON: ${path}`);
  }
  const catalogDir = dirname(resolve(path));
  const plugins: ResolvedCatalogPlugin[] = [];
  const seen = new Set<string>();
  for (const entry of raw.plugins as CatalogPluginInput[]) {
    if (!entry || typeof entry.id !== "string" || !Array.isArray(entry.versions)) {
      throw new Error(`Invalid catalog plugin entry in ${path}`);
    }
    if (seen.has(entry.id)) throw new Error(`Duplicate catalog plugin id: ${entry.id}`);
    seen.add(entry.id);
    const versions: ResolvedCatalogVersion[] = entry.versions.map((ver) => {
      if (!ver || typeof ver.version !== "string" || typeof ver.source !== "string") {
        throw new Error(`Invalid version entry for plugin ${entry.id}`);
      }
      return {
        version: ver.version,
        source: ver.source,
        mock: ver.mock,
        ...resolveVersion(ver.source, catalogDir),
      };
    });
    if (versions.length === 0) throw new Error(`Plugin ${entry.id} has no versions`);
    plugins.push({
      id: entry.id,
      role: entry.role ?? "shared",
      domains: Array.isArray(entry.domains) ? entry.domains : [],
      capabilities: Array.isArray(entry.capabilities) ? entry.capabilities : [],
      description: entry.description ?? "",
      versions,
    });
  }
  return { catalogPath: resolve(path), plugins };
}

export function catalogSummary(catalog: PluginCatalog): CatalogSummaryPlugin[] {
  return catalog.plugins.map((p) => ({
    id: p.id,
    role: p.role,
    domains: [...p.domains],
    capabilities: [...p.capabilities],
    description: p.description,
    versions: p.versions.map((v) => v.version),
  }));
}

export function findCatalogPlugin(catalog: PluginCatalog, pluginId: string): ResolvedCatalogPlugin | undefined {
  return catalog.plugins.find((p) => p.id === pluginId);
}

export function findCatalogVersion(
  plugin: ResolvedCatalogPlugin,
  version: string,
): ResolvedCatalogVersion | undefined {
  return plugin.versions.find((v) => v.version === version);
}

export function formatPluginCapability(plugin: ResolvedCatalogPlugin): string {
  const versions = plugin.versions.map((v) => v.version).join(", ");
  const src = plugin.versions[0]?.source ?? "";
  return `${plugin.id} [${plugin.role}] domains=${plugin.domains.join("|") || "-"} capabilities=${plugin.capabilities.join(",") || "-"} versions=${versions} source=${src}`;
}
