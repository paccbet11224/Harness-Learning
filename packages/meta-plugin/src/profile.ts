import type {
  HarnessProfile,
  JointAction,
  PluginCatalog,
  PluginOperation,
  ResolvedCatalogPlugin,
  ResolvedCatalogVersion,
} from "./types.ts";

export function emptyProfile(): HarnessProfile {
  return { version: 1, plugins: {} };
}

export function cloneProfile(profile: HarnessProfile): HarnessProfile {
  const plugins: Record<string, { version: string }> = {};
  for (const [id, value] of Object.entries(profile?.plugins ?? {})) {
    plugins[id] = { version: value.version };
  }
  return { version: 1, plugins };
}

export function activePluginIds(profile: HarnessProfile): string[] {
  return Object.keys(profile.plugins ?? {}).sort();
}

export function activeVersion(profile: HarnessProfile, pluginId: string): string | undefined {
  return profile.plugins?.[pluginId]?.version;
}

export function profileSignature(profile: HarnessProfile): string {
  return activePluginIds(profile)
    .map((id) => `${id}@${profile.plugins[id]!.version}`)
    .join("|");
}

export interface ApplyActionResult {
  ok: boolean;
  profile: HarnessProfile;
  applied: PluginOperation[];
  error?: string;
}

function resolveVersionVersion(plugin: ResolvedCatalogPlugin, requested?: string): ResolvedCatalogVersion | undefined {
  if (requested) return plugin.versions.find((v) => v.version === requested);
  return plugin.versions[plugin.versions.length - 1];
}

export function applyAction(profile: HarnessProfile, action: JointAction, catalog: PluginCatalog): ApplyActionResult {
  const next = cloneProfile(profile);
  if (!action || !Array.isArray(action.operations)) {
    return { ok: false, profile: next, applied: [], error: "action.operations must be an array" };
  }
  const operations = action.operations;
  const n = catalog.plugins.length;
  if (operations.length === 0) {
    return { ok: false, profile: next, applied: [], error: "joint action must change at least one plugin" };
  }
  if (n > 1 && operations.length >= n) {
    return { ok: false, profile: next, applied: [], error: `joint action cannot modify all ${n} candidate plugins` };
  }
  const seen = new Set<string>();
  const applied: PluginOperation[] = [];
  for (const operation of operations) {
    if (!operation || typeof operation.pluginId !== "string") {
      return { ok: false, profile: next, applied: [], error: "invalid plugin operation" };
    }
    if (seen.has(operation.pluginId)) {
      return { ok: false, profile: next, applied: [], error: `duplicate operation for plugin ${operation.pluginId}` };
    }
    seen.add(operation.pluginId);
    const plugin = catalog.plugins.find((p) => p.id === operation.pluginId);
    if (!plugin) {
      return { ok: false, profile: next, applied: [], error: `unknown plugin ${operation.pluginId}` };
    }
    const current = next.plugins[operation.pluginId]?.version;
    const op = operation.op;
    if (op === "KEEP") {
      applied.push(operation);
      continue;
    }
    if (op === "CREATE") {
      if (current) {
        return { ok: false, profile: next, applied: [], error: `plugin ${operation.pluginId} already active at ${current}` };
      }
      const target = resolveVersionVersion(plugin, operation.version);
      if (!target) {
        return { ok: false, profile: next, applied: [], error: `unknown version ${operation.version ?? "(latest)"} for ${operation.pluginId}` };
      }
      next.plugins[operation.pluginId] = { version: target.version };
      applied.push({ ...operation, version: target.version });
      continue;
    }
    if (op === "DELETE") {
      if (!current) {
        return { ok: false, profile: next, applied: [], error: `plugin ${operation.pluginId} is not active` };
      }
      delete next.plugins[operation.pluginId];
      applied.push(operation);
      continue;
    }
    if (op === "UPGRADE") {
      if (!current) {
        return { ok: false, profile: next, applied: [], error: `cannot upgrade inactive plugin ${operation.pluginId}` };
      }
      const target = resolveVersionVersion(plugin, operation.version);
      if (!target) {
        return { ok: false, profile: next, applied: [], error: `unknown upgrade version ${operation.version ?? "(latest)"} for ${operation.pluginId}` };
      }
      if (target.version === current) {
        return { ok: false, profile: next, applied: [], error: `plugin ${operation.pluginId} is already at ${current}` };
      }
      next.plugins[operation.pluginId] = { version: target.version };
      applied.push(operation);
      continue;
    }
    return { ok: false, profile: next, applied: [], error: `unknown plugin operation: ${String(op)}` };
  }
  return { ok: true, profile: next, applied };
}

/** Active plugins applied to a specific domain: all shared + matching domain plugins. */
export function pluginsForDomain(
  profile: HarnessProfile,
  catalog: PluginCatalog,
  domain: string,
): Array<{ plugin: ResolvedCatalogPlugin; version: ResolvedCatalogVersion }> {
  const out: Array<{ plugin: ResolvedCatalogPlugin; version: ResolvedCatalogVersion }> = [];
  for (const plugin of catalog.plugins) {
    const active = profile.plugins?.[plugin.id]?.version;
    if (!active) continue;
    const applies = plugin.role === "shared" || plugin.domains.includes(domain) || plugin.domains.length === 0;
    if (!applies) continue;
    const version = plugin.versions.find((v) => v.version === active);
    if (version) out.push({ plugin, version });
  }
  return out;
}

export function profileDescription(profile: HarnessProfile): string {
  const entries = activePluginIds(profile);
  if (entries.length === 0) return "(empty / bare pi)";
  return entries.map((id) => `${id}@${profile.plugins[id]!.version}`).join(", ");
}
