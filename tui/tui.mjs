#!/usr/bin/env node
// Zero-dependency terminal dashboard for Harness Learning runs.
// Reads <workspace>/.pi/harness/state.json, final-harness.json and catalog.
import { existsSync, readFileSync, writeSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

process.stdout.on("error", (err) => {
  if (err?.code === "EPIPE") process.exit(0);
});

const ESC = "\x1b[";
const RESET = `${ESC}0m`;
const BOLD = `${ESC}1m`;
const INV = `${ESC}7m`;
const fg = (n) => `${ESC}38;5;${n}m`;
const bg = (n) => `${ESC}48;5;${n}m`;
const COLORS = {
  cyan: 45,
  blue: 75,
  violet: 141,
  green: 78,
  amber: 220,
  red: 203,
  muted: 245,
  faint: 240,
  text: 252,
};
const NO_COLOR = Boolean(process.env.NO_COLOR);
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, "..");

function paint(text, ...codes) {
  if (NO_COLOR || codes.length === 0) return text;
  return `${codes.join("")}${text}${RESET}`;
}
function sanitize(text) {
  return String(text ?? "").replace(/\t/g, "  ").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "");
}
function charWidth(cp) {
  if (cp === 0) return 0;
  if (cp < 32 || (cp >= 0x7f && cp < 0xa0)) return 0;
  if ((cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0xa4cf) || (cp >= 0xac00 && cp <= 0xd7a3) || (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xfe30 && cp <= 0xfe6f) || (cp >= 0xff00 && cp <= 0xff60) || (cp >= 0xffe0 && cp <= 0xffe6) || (cp >= 0x1f300 && cp <= 0x1faff)) return 2;
  return 1;
}
function displayWidth(text) {
  let w = 0;
  for (const ch of String(text ?? "")) w += charWidth(ch.codePointAt(0) ?? 0);
  return w;
}
function clip(text, width) {
  const s = sanitize(text).replace(/\r?\n/g, " ");
  if (width <= 0) return "";
  if (displayWidth(s) <= width) return s;
  let out = "";
  let used = 0;
  for (const ch of s) {
    const w = charWidth(ch.codePointAt(0) ?? 0);
    if (used + w > width - 1) break;
    out += ch;
    used += w;
  }
  return `${out}…`;
}
function padEnd(text, width) {
  const s = String(text ?? "");
  const pad = width - displayWidth(s);
  return pad > 0 ? s + " ".repeat(pad) : s;
}
function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
}
function fmt(n, digits = 4) {
  const v = Number(n);
  return Number.isFinite(v) ? v.toFixed(digits) : "-";
}
function formatDuration(ms) {
  const s = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${sec}s`;
  return `${sec}s`;
}

function resolvePaths(opts) {
  const workspace = resolve(opts.workspace ?? process.cwd());
  const envState = opts.stateDir ?? process.env.PI_HARNESS_DIR;
  const stateDir = envState ? (isAbsolute(envState) ? resolve(envState) : resolve(workspace, envState)) : join(workspace, ".pi", "harness");
  let catalogPath = opts.catalog ?? process.env.PI_HARNESS_CATALOG;
  if (catalogPath) catalogPath = isAbsolute(catalogPath) ? resolve(catalogPath) : resolve(workspace, catalogPath);
  else if (existsSync(join(stateDir, "catalog.json"))) catalogPath = join(stateDir, "catalog.json");
  else catalogPath = join(REPO_ROOT, "packages", "meta-plugin", "fixtures", "catalog.json");
  return { workspace, stateDir, catalogPath };
}

export function buildSnapshot(paths) {
  const state = readJson(join(paths.stateDir, "state.json"));
  const finalHarness = readJson(join(paths.stateDir, "final-harness.json"));
  const catalogRaw = readJson(paths.catalogPath);
  const profile = finalHarness?.profile ?? state?.current?.profile ?? state?.profile ?? { version: 1, plugins: {} };
  const active = profile?.plugins ?? {};
  const plugins = (catalogRaw?.plugins ?? []).map((p) => ({
    id: p.id,
    role: p.role,
    domains: p.domains ?? [],
    capabilities: p.capabilities ?? [],
    description: p.description ?? "",
    versions: (p.versions ?? []).map((v) => v.version),
    activeVersion: active[p.id]?.version ?? null,
  }));
  const strategyDirs = ["ppo", "grpo"].map((id) => ({
    id,
    available: existsSync(join(REPO_ROOT, "packages", `strategy-${id}`, "package.json")),
  }));
  return {
    workspace: paths.workspace,
    stateDir: paths.stateDir,
    catalogPath: paths.catalogPath,
    hasState: Boolean(state),
    runId: state?.runId ?? null,
    status: state?.status ?? "idle",
    strategy: state?.strategy ?? "—",
    algorithm: state?.algorithm ?? "—",
    backend: state?.backend ?? "—",
    budgetHours: state?.budgetHours ?? 10,
    maxRounds: state?.maxRounds ?? 0,
    roundsCompleted: state?.roundsCompleted ?? 0,
    elapsedMs: state?.elapsedMs ?? 0,
    baseline: state?.baseline ?? null,
    current: state?.current ?? null,
    best: state?.best ?? null,
    final: state?.final ?? finalHarness ?? null,
    finalTest: finalHarness?.test ?? state?.final?.test ?? null,
    profile,
    history: state?.history ?? [],
    policyArtifact: state?.policyArtifact ?? finalHarness?.policyArtifact ?? null,
    plugins,
    strategies: strategyDirs,
  };
}

function renderOnce(snap) {
  const lines = [];
  lines.push("Harness Learning");
  lines.push(`workspace: ${snap.workspace}`);
  lines.push(`state dir: ${snap.stateDir}`);
  lines.push(`catalog:   ${snap.catalogPath} (${snap.plugins.length} plugins)`);
  lines.push(`strategies available: ${snap.strategies.filter((s) => s.available).map((s) => s.id).join(", ") || "(none)"}`);
  lines.push("");
  if (!snap.hasState) {
    lines.push("No evolution run yet. Run: npm run harness -- evolve --strategy ppo --backend mock --rounds 20");
    return lines.join("\n");
  }
  lines.push(`run: ${snap.runId} · status=${snap.status} · strategy=${snap.strategy} (${snap.algorithm}) · backend=${snap.backend}`);
  lines.push(`rounds: ${snap.roundsCompleted}/${snap.maxRounds} · elapsed ${formatDuration(snap.elapsedMs)} / budget ${snap.budgetHours}h`);
  lines.push(`baseline: overall=${fmt(snap.baseline?.overall)}`);
  lines.push(`current:  overall=${fmt(snap.current?.overall)} · best round=${snap.best?.round ?? "-"} overall=${fmt(snap.best?.overall)}`);
  lines.push(`final profile: ${Object.entries(snap.profile?.plugins ?? {}).map(([id, v]) => `${id}@${v.version}`).join(", ") || "(empty / bare pi)"}`);
  if (snap.finalTest) {
    const domains = Object.entries(snap.finalTest.domains ?? {}).map(([d, v]) => `${d}=${fmt(v, 3)}`).join(" ");
    lines.push(`final test: overall=${fmt(snap.finalTest.overall)} (${domains})`);
  }
  if (snap.policyArtifact) lines.push(`policy artifact: ${snap.policyArtifact}`);
  lines.push("");
  lines.push("Plugins:");
  for (const p of snap.plugins) {
    lines.push(`  ${p.activeVersion ? "●" : "○"} ${p.id} [${p.role}] versions=${p.versions.join(",")} capabilities=${p.capabilities.join(",")}${p.activeVersion ? ` active=${p.activeVersion}` : ""}`);
  }
  lines.push("");
  lines.push(`History (${snap.history.length}):`);
  for (const h of snap.history.slice(-20)) {
    if (h.policyFlush) continue;
    const domains = Object.entries(h.domains ?? {}).map(([d, v]) => `${d}=${fmt(v, 3)}`).join(" ");
    const ops = (h.action?.operations ?? []).map((o) => `${o.op}:${o.pluginId}${o.version ? "@" + o.version : ""}`).join(", ");
    lines.push(`  round ${h.round}: overall=${fmt(h.overall)} reward=${fmt(h.reward)} ${domains} · ${ops || "(no ops)"}`);
  }
  return lines.join("\n");
}

function headerLine(snap, cols) {
  const left = ` ⚙ Harness Learning  ·  ${basename(snap.workspace)}`;
  const right = `${snap.strategy}/${snap.algorithm} · ${snap.status} `;
  const gap = Math.max(1, cols - displayWidth(left) - displayWidth(right));
  const plain = left + " ".repeat(gap) + clip(right, Math.max(0, cols - displayWidth(left) - gap));
  return paint(padEnd(clip(plain, cols), cols), BOLD, fg(COLORS.cyan), bg(235));
}

function statsLine(snap, cols) {
  const baseline = fmt(snap.baseline?.overall, 3);
  const best = fmt(snap.best?.overall, 3);
  const test = snap.finalTest ? fmt(snap.finalTest.overall, 3) : "-";
  const text = ` baseline ${baseline}  ·  best ${best}  ·  final test ${test}  ·  rounds ${snap.roundsCompleted}/${snap.maxRounds}  ·  elapsed ${formatDuration(snap.elapsedMs)}/${snap.budgetHours}h  ·  backend ${snap.backend}`;
  return paint(padEnd(clip(text, cols), cols), fg(COLORS.muted));
}

function renderProfilePane(snap, width, height) {
  const lines = [];
  lines.push(paint(padEnd(" HARNESS PROFILE", width), BOLD, fg(COLORS.muted)));
  const active = snap.profile?.plugins ?? {};
  const activeIds = Object.keys(active).sort();
  if (activeIds.length === 0) {
    lines.push(paint(padEnd("  (empty / bare pi)", width), fg(COLORS.faint)));
  } else {
    for (const id of activeIds) {
      if (lines.length >= height) break;
      const plugin = snap.plugins.find((p) => p.id === id);
      const role = plugin?.role ?? "?";
      const color = role === "shared" ? COLORS.violet : role === "domain" ? COLORS.cyan : COLORS.text;
      lines.push(paint(padEnd(clip(`  ● ${id}@${active[id].version}  ${role}${plugin?.domains?.length ? " [" + plugin.domains.join(",") + "]" : ""}`, width), width), fg(color)));
    }
  }
  if (lines.length < height) lines.push("");
  if (lines.length < height) lines.push(paint(padEnd(" PLUGIN CAPABILITIES", width), BOLD, fg(COLORS.muted)));
  for (const p of snap.plugins) {
    if (lines.length >= height) break;
    const isActive = Boolean(p.activeVersion);
    const text = clip(` ${isActive ? "●" : "○"} ${p.id} · ${p.role} · ${p.domains.join("|") || "-"} · ${p.capabilities.join(",") || "-"}`, width);
    lines.push(paint(padEnd(text, width), isActive ? fg(COLORS.green) : fg(COLORS.muted)));
  }
  while (lines.length < height) lines.push(" ".repeat(width));
  return lines.slice(0, height);
}

function renderHistoryPane(snap, width, height) {
  const lines = [];
  const testOverall = snap.finalTest ? ` · test ${fmt(snap.finalTest.overall, 3)}` : "";
  lines.push(paint(padEnd(clip(` EVOLUTION · ${snap.runId ?? "no run"}${testOverall}`, width), width), BOLD, fg(COLORS.muted)));
  const rows = [];
  for (const h of snap.history) {
    if (h.policyFlush) continue;
    const domains = Object.entries(h.domains ?? {}).map(([d, v]) => `${d}:${fmt(v, 2)}`).join(" ");
    const ops = (h.action?.operations ?? []).map((o) => `${o.op.toLowerCase()} ${o.pluginId}${o.version ? "@" + o.version : ""}`).join(", ");
    rows.push({ round: h.round, overall: h.overall, reward: h.reward, domains, ops });
  }
  const visibleHeight = Math.max(1, height - 1);
  const shown = rows.slice(-visibleHeight);
  if (rows.length === 0) {
    lines.push(paint(padEnd("  waiting for evolution rounds…", width), fg(COLORS.faint)));
  }
  for (const row of shown) {
    const text = clip(` r${String(row.round).padStart(3, " ")}  overall ${fmt(row.overall, 3)}  Δ ${fmt(row.reward, 3)}  ${row.domains}  ${row.ops}`, width);
    lines.push(paint(padEnd(text, width), fg(COLORS.text)));
  }
  while (lines.length < height) lines.push(" ".repeat(width));
  return lines.slice(0, height);
}

function renderFrame(snap, cols, rows) {
  const lines = [];
  lines.push(headerLine(snap, cols));
  lines.push(statsLine(snap, cols));
  const bodyRows = Math.max(4, rows - 4);
  const split = cols >= 100;
  const leftW = split ? Math.min(46, Math.max(32, Math.floor(cols * 0.38))) : cols;
  if (split) {
    const left = renderProfilePane(snap, leftW, bodyRows);
    const right = renderHistoryPane(snap, cols - leftW - 3, bodyRows);
    const sep = paint("│", fg(COLORS.faint));
    for (let i = 0; i < bodyRows; i++) lines.push(`${left[i]} ${sep} ${right[i]}`);
  } else {
    lines.push(...renderHistoryPane(snap, cols, bodyRows));
  }
  lines.push(paint(padEnd(` r refresh  ·  q quit  ·  state ${snap.stateDir}`, cols), fg(COLORS.faint)));
  return lines.join("\n");
}

function parseArgs(argv) {
  const opts = { workspace: process.cwd(), stateDir: null, catalog: null, once: false, json: false, poll: 500 };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--workspace") opts.workspace = argv[++i] ?? opts.workspace;
    else if (arg === "--state-dir") opts.stateDir = argv[++i] ?? opts.stateDir;
    else if (arg === "--catalog") opts.catalog = argv[++i] ?? opts.catalog;
    else if (arg === "--once") opts.once = true;
    else if (arg === "--json") opts.json = true;
    else if (arg === "--poll") opts.poll = Number(argv[++i]);
    else if (arg === "--help" || arg === "-h") {
      console.log("Usage: node tui/tui.mjs [--workspace <dir>] [--state-dir <dir>] [--catalog <file>] [--once] [--json] [--poll 500]");
      process.exit(0);
    }
  }
  if (!Number.isFinite(opts.poll) || opts.poll <= 0) opts.poll = 500;
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const paths = resolvePaths(opts);
  if (opts.json) {
    process.stdout.write(`${JSON.stringify(buildSnapshot(paths), null, 2)}\n`);
    return;
  }
  if (opts.once || !process.stdout.isTTY || !process.stdin.isTTY) {
    process.stdout.write(`${renderOnce(buildSnapshot(paths))}\n`);
    return;
  }
  let snap = buildSnapshot(paths);
  let lastJson = JSON.stringify(snap);
  let timer = null;
  let started = false;
  const draw = () => {
    const cols = Math.max(60, process.stdout.columns || 120);
    const rows = Math.max(12, process.stdout.rows || 32);
    process.stdout.write(`${ESC}?2026h${ESC}2J${ESC}H${renderFrame(snap, cols, rows)}${ESC}?2026l`);
  };
  const stop = () => {
    if (!started) return;
    started = false;
    if (timer) clearInterval(timer);
    try {
      process.stdin.off("data", onData);
      process.stdout.off("resize", onResize);
      if (process.stdin.isTTY) process.stdin.setRawMode(false);
      process.stdin.pause();
    } catch {
      // ignore
    }
    try {
      writeSync(1, `${ESC}?25h${ESC}?1049l`);
    } catch {
      process.stdout.write(`${ESC}?25h${ESC}?1049l`);
    }
  };
  const onResize = () => draw();
  const onData = (data) => {
    const key = String(data);
    if (key === "q" || key === "Q" || key === "\x03" || key === "\x04") {
      stop();
      process.exit(0);
    }
    if (key === "r") {
      snap = buildSnapshot(paths);
      lastJson = JSON.stringify(snap);
      draw();
    }
  };
  started = true;
  process.stdout.write(`${ESC}?1049h${ESC}?25l`);
  if (process.stdin.isTTY) {
    try {
      process.stdin.setRawMode(true);
    } catch {
      // ignore
    }
  }
  process.stdin.resume();
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", onData);
  process.stdout.on("resize", onResize);
  draw();
  timer = setInterval(() => {
    const next = buildSnapshot(paths);
    const json = JSON.stringify(next);
    if (json !== lastJson) {
      lastJson = json;
      snap = next;
      draw();
    }
  }, opts.poll);
  timer.unref?.();
}

const isMain = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  main().catch((err) => {
    console.error(`[harness tui] ${err?.message ?? err}`);
    process.exit(1);
  });
}
