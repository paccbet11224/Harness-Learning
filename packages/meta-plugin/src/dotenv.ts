import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

interface CachedEnvFile {
  mtimeMs: number;
  size: number;
  parsed: Record<string, string>;
}

const envCache = new Map<string, CachedEnvFile>();

export function parseDotEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("export ")) line = line.slice(7).trim();
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = line.slice(eq + 1).trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))
    ) {
      const quote = value[0];
      value = value.slice(1, -1);
      if (quote === '"') {
        value = value
          .replace(/\\n/g, "\n")
          .replace(/\\r/g, "\r")
          .replace(/\\t/g, "\t")
          .replace(/\\"/g, '"')
          .replace(/\\\\/g, "\\");
      }
    } else {
      const hash = value.indexOf(" #");
      if (hash >= 0) value = value.slice(0, hash).trim();
    }
    out[key] = value;
  }
  return out;
}

function readParsedCached(file: string): Record<string, string> | undefined {
  try {
    const stat = statSync(file);
    const cached = envCache.get(file);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.parsed;
    const parsed = parseDotEnv(readFileSync(file, "utf8"));
    envCache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, parsed });
    return parsed;
  } catch {
    return undefined;
  }
}

const loaderOwnedKeys = new Set<string>();

export function loadProjectEnv(dirs: Array<string | undefined | null>): string[] {
  const loadedFiles: string[] = [];
  for (const dir of dirs) {
    if (!dir) continue;
    const file = join(dir, ".env");
    if (!existsSync(file)) continue;
    const parsed = readParsedCached(file);
    if (!parsed) continue;
    loadedFiles.push(file);
    for (const [key, value] of Object.entries(parsed)) {
      if (process.env[key] !== undefined && !loaderOwnedKeys.has(key)) continue;
      process.env[key] = value;
      loaderOwnedKeys.add(key);
    }
  }
  return loadedFiles;
}
