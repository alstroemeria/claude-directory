import { promises as fs } from "fs";
import os from "os";
import path from "path";
import type { QMDStore } from "@tobilu/qmd";
import { claudeDir, claudeDirSuffix } from "./claude-paths";
import { decodeProjectName } from "./sessions";

/**
 * Transcript search, powered by qmd (BM25 + vectors + LLM rerank, all local).
 *
 * Session JSONLs are noise-heavy (tool calls, progress records), so we derive
 * a markdown corpus — one file per session, `## User` / `## Claude` turn
 * headings that double as qmd chunk boundaries — and index that. Result
 * mapping goes through a manifest keyed by session id because qmd rewrites
 * display paths (handelize) and the encoded project dir names don't survive.
 *
 * Set CLAUDE_DIRECTORY_SEARCH_URL to search a remote `qmd mcp --http` server
 * (e.g. a CUDA box over an SSH tunnel) instead of the in-process store.
 */

const projectsDir = path.join(claudeDir, "projects");
const cacheRoot = path.join(os.homedir(), ".cache", "claude-directory", `search${claudeDirSuffix}`);
const corpusDir = path.join(cacheRoot, "corpus");
const manifestFile = path.join(cacheRoot, "manifest.json");
const dbPath = path.join(cacheRoot, "index.sqlite");
const versionFile = path.join(cacheRoot, "corpus-version");

// App-level search config, shared with the CLI (bin/claude-directory.js reads
// and writes the same file). Lives outside the cache so it survives a purge.
const stateDir = path.join(os.homedir(), ".claude-directory");
const searchConfigFile = path.join(stateDir, "search.json");
// Embedding models are shared across every qmd usage (not per-dashboard).
const modelsDir = path.join(os.homedir(), ".cache", "qmd", "models");

const COLLECTION = "sessions";
const MAX_MESSAGE_CHARS = 50_000;
const MAX_COMMAND_CHARS = 1_000;
/**
 * Bump when transcriptToMarkdown's output format changes — forces a one-time
 * full corpus re-export so existing sessions pick up the new shape. v2 added
 * indexed shell commands (Bash tool calls).
 */
const CORPUS_VERSION = 2;

export type SearchMode = "keyword" | "semantic";

/** On-disk locations + sizes so the UI can show where the index lives. */
export type SearchStorage = {
  /** ~-relative dir holding index.sqlite + corpus + manifest. */
  indexDir: string;
  /** index.sqlite (+ wal/shm) bytes. */
  indexBytes: number;
  /** Derived markdown corpus bytes. */
  corpusBytes: number;
  /** ~-relative shared models dir. */
  modelsDir: string;
  /** Downloaded embedding/rerank model bytes (0 until first semantic search). */
  modelsBytes: number;
  /** ~-relative opt-in config file. */
  configFile: string;
};

export type SearchHit = {
  sessionId: string;
  /** Encoded project dir name (for /api/session). */
  project: string;
  /** Decoded path for display. */
  projectPath: string;
  title: string;
  snippet: string;
  /** 1-based line in the derived markdown doc. */
  line: number;
  score: number;
  docid: string;
  mtimeMs: number | null;
};

export type SearchStatus = {
  qmdAvailable: boolean;
  qmdError: string | null;
  remoteUrl: string | null;
  /**
   * True when keyword search is served by the built-in JS fallback because the
   * qmd engine isn't loaded (opt-in off, not installed, or failed to load) and
   * there's no remote index. Keyword still works against the exported corpus;
   * only semantic search is unavailable.
   */
  fallback: boolean;
  /** Opt-in flag: is semantic search (qmd) turned on for this dashboard? */
  enabled: boolean;
  /** Is the qmd engine present on disk (installed sidecar or repo dep)? */
  engineInstalled: boolean;
  /** Where the index/corpus/models live, with sizes. */
  storage: SearchStorage;
  corpusFiles: number;
  /** Background refresh cadence in seconds; 0 when auto-indexing is off. */
  autoIndexSeconds: number;
  index: {
    totalDocuments: number;
    needsEmbedding: number;
    hasVectorIndex: boolean;
  } | null;
};

export type IndexJob = {
  running: boolean;
  phase: "idle" | "export" | "index" | "embed" | "done" | "error";
  detail: string;
  current: number;
  total: number;
  startedAt: number | null;
  finishedAt: number | null;
  error: string | null;
};

type ManifestEntry = {
  project: string;
  projectPath: string;
  title: string;
  mtimeMs: number;
};

type Manifest = Record<string, ManifestEntry>;

// ── globals that must survive Next dev HMR ─────────────────────────────────

type SearchGlobals = {
  store?: QMDStore | null;
  storePromise?: Promise<QMDStore | null>;
  storeError?: string | null;
  job?: IndexJob;
  autoIndexTimer?: NodeJS.Timeout | null;
  fallbackIndex?: FallbackIndex | null;
  fallbackPromise?: Promise<FallbackIndex> | null;
  storageCache?: { at: number; value: SearchStorage } | null;
};

const g = globalThis as typeof globalThis & { __claudeDashSearch?: SearchGlobals };
const globals: SearchGlobals = (g.__claudeDashSearch ??= {});

function job(): IndexJob {
  return (globals.job ??= {
    running: false,
    phase: "idle",
    detail: "",
    current: 0,
    total: 0,
    startedAt: null,
    finishedAt: null,
    error: null,
  });
}

// ── corpus export: session jsonl → markdown ────────────────────────────────

function stripSystemTags(text: string): string {
  return text
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "")
    .trim();
}

function isNoiseUserText(text: string): boolean {
  const t = text.trimStart();
  return (
    t.length === 0 ||
    t.startsWith("<command-name>") ||
    t.startsWith("<local-command-") ||
    t.startsWith("<command-message>") ||
    t.startsWith("Caveat: The messages below were generated by the user")
  );
}

function fmtTs(iso: string | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

type Turn = {
  role: "user" | "assistant";
  ts: string;
  text: string;
  commands: string[];
};

/** Pull prose text and any shell commands (Bash tool calls) from a message. */
function extractContent(content: unknown): { text: string; commands: string[] } {
  if (typeof content === "string") return { text: content, commands: [] };
  if (!Array.isArray(content)) return { text: "", commands: [] };
  const parts: string[] = [];
  const commands: string[] = [];
  for (const block of content) {
    if (!block || typeof block !== "object") continue;
    const b = block as {
      type?: unknown;
      text?: unknown;
      name?: unknown;
      input?: unknown;
    };
    if (b.type === "text" && typeof b.text === "string") {
      parts.push(b.text);
    } else if (b.type === "tool_use" && b.name === "Bash") {
      const input = b.input as { command?: unknown } | undefined;
      if (input && typeof input.command === "string" && input.command.trim()) {
        let cmd = input.command.trim();
        if (cmd.length > MAX_COMMAND_CHARS) {
          cmd = `${cmd.slice(0, MAX_COMMAND_CHARS)} …`;
        }
        commands.push(cmd);
      }
    }
  }
  return { text: parts.join("\n\n"), commands };
}

/** Convert one session transcript to searchable markdown. Null if empty. */
function transcriptToMarkdown(
  raw: string,
  projectPath: string,
  sessionId: string,
): { markdown: string; title: string } | null {
  const turns: Turn[] = [];
  let customTitle: string | null = null;
  let aiTitle: string | null = null;

  for (const line of raw.split("\n")) {
    if (!line) continue;
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    const type = obj.type;
    if (type === "custom-title" && typeof obj.customTitle === "string") {
      customTitle = obj.customTitle;
      continue;
    }
    if (type === "ai-title" && typeof obj.aiTitle === "string") {
      aiTitle = obj.aiTitle;
      continue;
    }
    if (type !== "user" && type !== "assistant") continue;
    if (obj.isMeta === true || obj.isSidechain === true) continue;
    const message = obj.message as { content?: unknown } | undefined;
    if (!message) continue;

    const extracted = extractContent(message.content);
    let text = stripSystemTags(extracted.text);
    if (type === "user" && isNoiseUserText(text)) continue;
    if (!text.trim() && extracted.commands.length === 0) continue;
    if (text.length > MAX_MESSAGE_CHARS) {
      text = `${text.slice(0, MAX_MESSAGE_CHARS)}\n…[truncated]`;
    }
    turns.push({
      role: type as Turn["role"],
      ts: typeof obj.timestamp === "string" ? obj.timestamp : "",
      text,
      commands: extracted.commands,
    });
  }

  if (turns.length === 0) return null;

  // Merge consecutive same-role records (streamed assistant chunks, queued
  // user messages) into single sections.
  const merged: Turn[] = [];
  for (const t of turns) {
    const prev = merged[merged.length - 1];
    if (prev && prev.role === t.role) {
      if (t.text) prev.text += prev.text ? `\n\n${t.text}` : t.text;
      prev.commands.push(...t.commands);
    } else {
      merged.push({ ...t, commands: [...t.commands] });
    }
  }

  const firstUser = merged.find((t) => t.role === "user");
  const title =
    customTitle ??
    aiTitle ??
    (firstUser ? firstUser.text.replace(/\s+/g, " ").slice(0, 80) : sessionId);

  const out: string[] = [
    `# ${title}`,
    "",
    `- Project: ${projectPath}`,
    `- Session: ${sessionId}`,
    merged[0].ts ? `- Date: ${fmtTs(merged[0].ts)}` : null,
    "",
  ].filter((l): l is string => l !== null);

  for (const t of merged) {
    const label = t.role === "user" ? "User" : "Claude";
    const ts = fmtTs(t.ts);
    out.push(`## ${label}${ts ? ` · ${ts}` : ""}`, "");
    if (t.text.trim()) out.push(t.text, "");
    if (t.commands.length > 0) {
      out.push("Commands run:", "", "```sh", ...t.commands.map((c) => `$ ${c}`), "```", "");
    }
  }
  return { markdown: out.join("\n"), title };
}

async function readManifest(): Promise<Manifest> {
  try {
    return JSON.parse(await fs.readFile(manifestFile, "utf8")) as Manifest;
  } catch {
    return {};
  }
}

export type ExportProgress = { current: number; total: number; detail: string };

export type ExportResult = {
  written: number;
  unchanged: number;
  skippedEmpty: number;
  removed: number;
};

/** Incrementally derive the markdown corpus from ~/.claude/projects. */
export async function exportCorpus(
  onProgress?: (p: ExportProgress) => void,
): Promise<ExportResult> {
  await fs.mkdir(corpusDir, { recursive: true });
  // A corpus format bump invalidates every cached .md so existing sessions get
  // re-derived with the new shape (e.g. v2's indexed commands).
  let corpusVersion = 0;
  try {
    corpusVersion = Number((await fs.readFile(versionFile, "utf8")).trim()) || 0;
  } catch {
    // no marker yet — treat as version 0
  }
  const manifest: Manifest =
    corpusVersion === CORPUS_VERSION ? await readManifest() : {};
  const next: Manifest = {};
  const result: ExportResult = { written: 0, unchanged: 0, skippedEmpty: 0, removed: 0 };

  let projectDirs: string[] = [];
  try {
    projectDirs = (await fs.readdir(projectsDir, { withFileTypes: true }))
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  } catch {
    // no projects dir — empty corpus
  }

  // Collect (project, sessionId, jsonlPath) for top-level session files.
  const files: { project: string; id: string; file: string }[] = [];
  for (const project of projectDirs) {
    let entries;
    try {
      entries = await fs.readdir(path.join(projectsDir, project), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (!e.isFile() || !e.name.endsWith(".jsonl")) continue;
      files.push({
        project,
        id: e.name.slice(0, -".jsonl".length),
        file: path.join(projectsDir, project, e.name),
      });
    }
  }

  const expected = new Set<string>();
  for (let i = 0; i < files.length; i++) {
    const { project, id, file } = files[i];
    onProgress?.({ current: i + 1, total: files.length, detail: `${project}/${id}` });
    let stat;
    try {
      stat = await fs.stat(file);
    } catch {
      continue;
    }
    const mdRel = path.join(project, `${id}.md`);
    const mdPath = path.join(corpusDir, mdRel);
    const prev = manifest[id];

    if (prev && prev.mtimeMs === stat.mtimeMs) {
      try {
        await fs.access(mdPath);
        next[id] = prev;
        expected.add(mdRel);
        result.unchanged++;
        continue;
      } catch {
        // md missing — fall through and regenerate
      }
    }

    let raw: string;
    try {
      raw = await fs.readFile(file, "utf8");
    } catch {
      continue;
    }
    const projectPath = decodeProjectName(project);
    const converted = transcriptToMarkdown(raw, projectPath, id);
    if (!converted) {
      result.skippedEmpty++;
      continue;
    }
    await fs.mkdir(path.dirname(mdPath), { recursive: true });
    await fs.writeFile(mdPath, converted.markdown, "utf8");
    next[id] = { project, projectPath, title: converted.title, mtimeMs: stat.mtimeMs };
    expected.add(mdRel);
    result.written++;
  }

  // Drop corpus files whose session jsonl no longer exists.
  for (const project of await fs.readdir(corpusDir).catch(() => [] as string[])) {
    const dir = path.join(corpusDir, project);
    let entries;
    try {
      entries = await fs.readdir(dir);
    } catch {
      continue;
    }
    for (const name of entries) {
      if (!name.endsWith(".md")) continue;
      if (!expected.has(path.join(project, name))) {
        await fs.rm(path.join(dir, name), { force: true });
        result.removed++;
      }
    }
  }

  await fs.writeFile(manifestFile, JSON.stringify(next), "utf8");
  await fs.writeFile(versionFile, String(CORPUS_VERSION), "utf8");
  return result;
}

// ── opt-in config ───────────────────────────────────────────────────────────
//
// Semantic search (qmd) is an advanced, opt-in feature: it loads a native
// engine sidecar and downloads ~300MB of models. `enabled` (in
// ~/.claude-directory/search.json, shared with the CLI) gates whether the
// dashboard loads qmd at all — default OFF, so a plain user gets the zero-setup
// keyword fallback and nothing heavy loads unless they turn it on.

type SearchConfig = { enabled?: boolean; remoteUrl?: string };

async function readSearchConfig(): Promise<SearchConfig> {
  try {
    return JSON.parse(await fs.readFile(searchConfigFile, "utf8")) as SearchConfig;
  } catch {
    return {};
  }
}

/** Opt-in flag; default off. A remote index counts as enabled (needs no engine). */
async function searchEnabled(): Promise<boolean> {
  if (remoteUrl()) return true;
  return (await readSearchConfig()).enabled === true;
}

/** Flip the opt-in flag and reset the store cache so getStore() re-decides live. */
export async function setSearchEnabled(enabled: boolean): Promise<void> {
  const cur = await readSearchConfig();
  await fs.mkdir(stateDir, { recursive: true });
  await fs.writeFile(searchConfigFile, JSON.stringify({ ...cur, enabled }, null, 2));
  globals.store = undefined;
  globals.storePromise = undefined;
  globals.storeError = null;
}

// ── storage sizes ────────────────────────────────────────────────────────────

function tildify(p: string): string {
  const home = os.homedir();
  return p.startsWith(home) ? `~${p.slice(home.length)}` : p;
}

async function fileBytes(p: string): Promise<number> {
  try {
    return (await fs.stat(p)).size;
  } catch {
    return 0;
  }
}

/** Recursive byte sum for a directory (corpus is 2 levels; models is flat). */
async function dirBytes(dir: string): Promise<number> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  let total = 0;
  for (const e of entries) {
    const full = path.join(dir, e.name);
    total += e.isDirectory() ? await dirBytes(full) : await fileBytes(full);
  }
  return total;
}

/** Where the index/corpus/models live + sizes. Cached 15s — polled by status. */
async function getStorage(): Promise<SearchStorage> {
  const now = Date.now();
  const cached = globals.storageCache;
  if (cached && now - cached.at < 15_000) return cached.value;
  const [idx, wal, shm, corpusBytes, modelsBytes] = await Promise.all([
    fileBytes(dbPath),
    fileBytes(`${dbPath}-wal`),
    fileBytes(`${dbPath}-shm`),
    dirBytes(corpusDir),
    dirBytes(modelsDir),
  ]);
  const value: SearchStorage = {
    indexDir: tildify(cacheRoot),
    indexBytes: idx + wal + shm,
    corpusBytes,
    modelsDir: tildify(modelsDir),
    modelsBytes,
    configFile: tildify(searchConfigFile),
  };
  globals.storageCache = { at: now, value };
  return value;
}

/** Cheap fs probe: is the qmd engine present (installed sidecar or repo dep)? */
async function engineInstalled(): Promise<boolean> {
  const candidates = [
    path.join(stateDir, "engine", "node_modules", "@tobilu", "qmd", "package.json"),
    path.join(process.cwd(), "node_modules", "@tobilu", "qmd", "package.json"),
  ];
  for (const p of candidates) {
    try {
      await fs.access(p);
      return true;
    } catch {
      // try next candidate
    }
  }
  return false;
}

// ── qmd store ──────────────────────────────────────────────────────────────

async function getStore(): Promise<QMDStore | null> {
  // Opt-in gate: never load the native engine unless the user turned it on.
  // Checked before the cache so toggling off drops an already-loaded store.
  if (!(await searchEnabled())) return null;
  if (globals.store !== undefined) return globals.store;
  globals.storePromise ??= (async () => {
    try {
      const qmd = await import("@tobilu/qmd");
      await fs.mkdir(corpusDir, { recursive: true });
      const store = await qmd.createStore({
        dbPath,
        config: {
          collections: {
            [COLLECTION]: { path: corpusDir, pattern: "**/*.md" },
          },
        },
      });
      globals.store = store;
      globals.storeError = null;
      return store;
    } catch (err) {
      globals.store = null;
      globals.storeError = err instanceof Error ? err.message : String(err);
      return null;
    }
  })();
  return globals.storePromise;
}

// ── non-qmd keyword fallback ────────────────────────────────────────────────
//
// When the qmd engine can't load (native deps, unsupported platform) and no
// remote index is configured, keyword search still works: a small in-memory
// BM25 index over the exported markdown corpus. No native deps, no model
// download. Rebuilt lazily whenever the corpus manifest changes (by mtime), so
// it tracks the background auto-index refresher for free.

type FallbackDoc = { sessionId: string; tf: Map<string, number>; len: number; text: string };
type FallbackIndex = {
  docs: FallbackDoc[];
  df: Map<string, number>;
  avgdl: number;
  manifestMtime: number;
};

function tokenize(s: string): string[] {
  return s.toLowerCase().match(/[a-z0-9]+/g) ?? [];
}

async function manifestMtime(): Promise<number> {
  try {
    return (await fs.stat(manifestFile)).mtimeMs;
  } catch {
    return 0;
  }
}

async function buildFallbackIndex(): Promise<FallbackIndex> {
  const manifest = await readManifest();
  const mtime = await manifestMtime();
  const docs: FallbackDoc[] = [];
  const df = new Map<string, number>();
  let totalLen = 0;
  for (const [sessionId, entry] of Object.entries(manifest)) {
    const mdPath = path.join(corpusDir, entry.project, `${sessionId}.md`);
    let text: string;
    try {
      text = await fs.readFile(mdPath, "utf8");
    } catch {
      continue;
    }
    const tokens = tokenize(text);
    const tf = new Map<string, number>();
    for (const tk of tokens) tf.set(tk, (tf.get(tk) ?? 0) + 1);
    for (const term of tf.keys()) df.set(term, (df.get(term) ?? 0) + 1);
    docs.push({ sessionId, tf, len: tokens.length, text });
    totalLen += tokens.length;
  }
  return { docs, df, avgdl: docs.length ? totalLen / docs.length : 0, manifestMtime: mtime };
}

async function getFallbackIndex(): Promise<FallbackIndex> {
  const mtime = await manifestMtime();
  const cached = globals.fallbackIndex;
  if (cached && cached.manifestMtime === mtime) return cached;
  // De-dupe concurrent builds; result is re-checked against mtime by callers.
  globals.fallbackPromise ??= buildFallbackIndex().finally(() => {
    globals.fallbackPromise = null;
  });
  const idx = await globals.fallbackPromise;
  globals.fallbackIndex = idx;
  return idx;
}

/** Snippet line = the corpus line hitting the most query terms (skip headings). */
function fallbackSnippet(text: string, terms: string[]): { line: number; snippet: string } {
  const lines = text.split("\n");
  let bestLine = 0;
  let bestHits = 0;
  for (let i = 0; i < lines.length; i++) {
    const lower = lines[i].toLowerCase();
    if (lower.startsWith("#") || lower.startsWith("- ")) continue;
    let hits = 0;
    for (const t of terms) if (lower.includes(t)) hits++;
    if (hits > bestHits) {
      bestHits = hits;
      bestLine = i;
    }
  }
  const start = Math.max(0, bestLine - 1);
  const snippet = lines.slice(start, bestLine + 3).join("\n").trim().slice(0, 300);
  return { line: bestLine + 1, snippet };
}

async function searchFallback(q: string, limit: number): Promise<SearchHit[]> {
  const terms = [...new Set(tokenize(q))].filter((t) => t.length >= 2);
  if (terms.length === 0) return [];
  const idx = await getFallbackIndex();
  const manifest = await readManifest();
  const N = idx.docs.length || 1;
  const avgdl = idx.avgdl || 1;
  const k1 = 1.5;
  const b = 0.75;
  const scored: { sessionId: string; score: number; text: string }[] = [];
  for (const doc of idx.docs) {
    let score = 0;
    for (const term of terms) {
      const tf = doc.tf.get(term);
      if (!tf) continue;
      const dfv = idx.df.get(term) ?? 1;
      const idf = Math.log(1 + (N - dfv + 0.5) / (dfv + 0.5));
      score += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * doc.len) / avgdl)));
    }
    if (score > 0) scored.push({ sessionId: doc.sessionId, score, text: doc.text });
  }
  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, limit);
  const maxScore = top[0]?.score || 1;
  const hits: SearchHit[] = [];
  for (const s of top) {
    const { line, snippet } = fallbackSnippet(s.text, terms);
    const hit = await hitFromDoc({
      sessionId: s.sessionId,
      title: manifest[s.sessionId]?.title ?? s.sessionId,
      snippet,
      line,
      // Normalize to 0..1 so the UI's "match %" reads sensibly (top hit = 100%).
      score: s.score / maxScore,
      docid: s.sessionId,
      manifest,
    });
    if (hit) hits.push(hit);
  }
  return hits;
}

// ── search ─────────────────────────────────────────────────────────────────

function remoteUrl(): string | null {
  // CLAUDE_DIRECTORY_SEARCH_URL is the public name; the older
  // CLAUDE_DIRECTORY_QMD_URL still works so existing setups don't break.
  const url =
    process.env.CLAUDE_DIRECTORY_SEARCH_URL ?? process.env.CLAUDE_DIRECTORY_QMD_URL;
  return url ? url.replace(/\/$/, "") : null;
}

async function hitFromDoc(opts: {
  sessionId: string;
  title: string;
  snippet: string;
  line: number;
  score: number;
  docid: string;
  manifest: Manifest;
}): Promise<SearchHit | null> {
  const entry = opts.manifest[opts.sessionId];
  if (!entry) return null;
  return {
    sessionId: opts.sessionId,
    project: entry.project,
    projectPath: entry.projectPath,
    title: opts.title,
    snippet: cleanSnippet(opts.snippet),
    line: opts.line,
    score: opts.score,
    docid: opts.docid,
    mtimeMs: entry.mtimeMs,
  };
}

/** Drop extractSnippet's diff-hunk position header — `line` carries that. */
function cleanSnippet(snippet: string): string {
  return snippet.replace(/^@@[^\n]*\n+/, "").trim();
}

function sessionIdFromQmdPath(qmdPath: string): string {
  // "qmd://sessions/<project>/<id>.md" or "sessions/<project>/<id>.md"
  const base = qmdPath.split("/").pop() ?? "";
  return base.endsWith(".md") ? base.slice(0, -3) : base;
}

function stripLineNumbers(snippet: string): string {
  return snippet
    .split("\n")
    .map((l) => l.replace(/^\d+: /, ""))
    .join("\n");
}

async function searchRemote(
  q: string,
  mode: SearchMode,
  limit: number,
): Promise<SearchHit[]> {
  const base = remoteUrl();
  if (!base) return [];
  const searches =
    mode === "keyword"
      ? [{ type: "lex", query: q }]
      : [
          { type: "lex", query: q },
          { type: "vec", query: q },
        ];
  const res = await fetch(`${base}/query`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      searches,
      collections: [COLLECTION],
      limit,
      rerank: mode === "semantic",
    }),
  });
  if (!res.ok) throw new Error(`remote qmd: HTTP ${res.status}`);
  const data = (await res.json()) as {
    results: {
      docid: string;
      file: string;
      title: string;
      score: number;
      line: number;
      snippet: string;
    }[];
  };
  const manifest = await readManifest();
  const hits: SearchHit[] = [];
  for (const r of data.results) {
    const hit = await hitFromDoc({
      sessionId: sessionIdFromQmdPath(r.file),
      title: r.title,
      snippet: stripLineNumbers(r.snippet),
      line: r.line,
      score: r.score,
      docid: r.docid.replace(/^#/, ""),
      manifest,
    });
    if (hit) hits.push(hit);
  }
  return hits;
}

export async function searchTranscripts(
  q: string,
  mode: SearchMode = "keyword",
  limit = 20,
): Promise<{ hits: SearchHit[]; tookMs: number }> {
  const start = Date.now();
  if (remoteUrl()) {
    const hits = await searchRemote(q, mode, limit);
    return { hits, tookMs: Date.now() - start };
  }

  const store = await getStore();
  if (!store) {
    // No qmd engine: keyword still works via the in-memory fallback; semantic
    // (embeddings + rerank) genuinely needs qmd or a remote index.
    if (mode === "keyword") {
      const hits = await searchFallback(q, limit);
      return { hits, tookMs: Date.now() - start };
    }
    throw new SearchUnavailableError(globals.storeError ?? "qmd not available");
  }
  const { extractSnippet } = await import("@tobilu/qmd");
  const manifest = await readManifest();
  const hits: SearchHit[] = [];

  if (mode === "keyword") {
    const results = await store.searchLex(q, { limit, collection: COLLECTION });
    for (const r of results) {
      const body = r.body ?? "";
      const { line, snippet } = extractSnippet(body, q, 300, r.chunkPos);
      const hit = await hitFromDoc({
        sessionId: sessionIdFromQmdPath(r.displayPath),
        title: r.title,
        snippet,
        line,
        score: r.score,
        docid: r.docid,
        manifest,
      });
      if (hit) hits.push(hit);
    }
  } else {
    // Pre-expanded lex+vec sub-queries skip the 1.7B expansion model, and a
    // small candidate pool keeps qwen3 reranking interactive on Metal
    // (~40 candidates ≈ 45s warm on an M3 Pro; 12 ≈ a few seconds).
    const results = await store.search({
      queries: [
        { type: "lex", query: q },
        { type: "vec", query: q },
      ],
      limit,
      collection: COLLECTION,
      candidateLimit: 12,
    });
    for (const r of results) {
      const { line, snippet } = extractSnippet(
        r.body,
        q,
        300,
        r.bestChunkPos,
        r.bestChunk.length,
      );
      const hit = await hitFromDoc({
        sessionId: sessionIdFromQmdPath(r.displayPath),
        title: r.title,
        snippet,
        line,
        score: r.score,
        docid: r.docid,
        manifest,
      });
      if (hit) hits.push(hit);
    }
  }
  return { hits, tookMs: Date.now() - start };
}

export class SearchUnavailableError extends Error {}

// ── status & index job ─────────────────────────────────────────────────────

export async function getSearchStatus(): Promise<SearchStatus> {
  let corpusFiles = 0;
  try {
    for (const project of await fs.readdir(corpusDir)) {
      try {
        corpusFiles += (await fs.readdir(path.join(corpusDir, project))).filter((f) =>
          f.endsWith(".md"),
        ).length;
      } catch {
        // not a dir
      }
    }
  } catch {
    // corpus not built yet
  }

  const enabled = await searchEnabled();
  const engineOnDisk = await engineInstalled();
  const storage = await getStorage();

  const remote = remoteUrl();
  if (remote) {
    return {
      qmdAvailable: true,
      qmdError: null,
      remoteUrl: remote,
      fallback: false,
      enabled: true,
      engineInstalled: engineOnDisk,
      storage,
      corpusFiles,
      autoIndexSeconds: autoIndexIntervalSeconds(),
      index: null,
    };
  }

  const store = await getStore();
  let index: SearchStatus["index"] = null;
  if (store) {
    try {
      const s = await store.getStatus();
      index = {
        totalDocuments: s.totalDocuments,
        needsEmbedding: s.needsEmbedding,
        hasVectorIndex: s.hasVectorIndex,
      };
    } catch {
      // leave index null
    }
  }
  return {
    qmdAvailable: store !== null,
    qmdError: globals.storeError ?? null,
    remoteUrl: null,
    fallback: store === null,
    enabled,
    engineInstalled: engineOnDisk,
    storage,
    corpusFiles,
    autoIndexSeconds: autoIndexIntervalSeconds(),
    index,
  };
}

export function getIndexJob(): IndexJob {
  return { ...job() };
}

/** Kick off export → index → (optionally) embed in the background. */
export function startIndexBuild(opts: { embed?: boolean } = {}): {
  started: boolean;
  job: IndexJob;
} {
  const j = job();
  if (j.running) return { started: false, job: { ...j } };

  Object.assign(j, {
    running: true,
    phase: "export",
    detail: "",
    current: 0,
    total: 0,
    startedAt: Date.now(),
    finishedAt: null,
    error: null,
  } satisfies Partial<IndexJob> as IndexJob);

  void (async () => {
    try {
      j.phase = "export";
      const exported = await exportCorpus((p) => {
        j.current = p.current;
        j.total = p.total;
        j.detail = p.detail;
      });

      // Remote mode: indexing/embedding happen on the remote qmd server
      // against a synced copy of the corpus — local cycles only export.
      if (remoteUrl()) {
        j.phase = "done";
        j.detail = "";
        return;
      }

      const store = await getStore();
      if (!store) {
        // No qmd engine — the exported corpus alone powers keyword fallback.
        // The next fallback search picks it up via the manifest-mtime check.
        j.phase = "done";
        j.detail = `exported ${exported.written} sessions (keyword only)`;
        return;
      }

      j.phase = "index";
      j.current = 0;
      j.total = 0;
      j.detail = `exported ${exported.written} sessions`;
      await store.update({
        collections: [COLLECTION],
        onProgress: (p) => {
          j.current = p.current;
          j.total = p.total;
          j.detail = p.file;
        },
      });
      try {
        await store.setGlobalContext(
          "Claude Code session transcripts: user prompts and Claude replies, one document per session, grouped by project directory.",
        );
      } catch {
        // context is best-effort
      }

      // Only touch the embedding model when there is actually new content —
      // idle auto-index cycles stay free of GPU work.
      if (opts.embed && (await store.getStatus()).needsEmbedding > 0) {
        j.phase = "embed";
        j.current = 0;
        j.total = 0;
        j.detail = "loading embedding model…";
        await store.embed({
          collection: COLLECTION,
          onProgress: (p) => {
            j.current = p.chunksEmbedded;
            j.total = p.totalChunks;
            j.detail = `${p.chunksEmbedded}/${p.totalChunks} chunks`;
          },
        });
      }

      j.phase = "done";
      j.detail = "";
    } catch (err) {
      j.phase = "error";
      j.error = err instanceof Error ? err.message : String(err);
    } finally {
      j.running = false;
      j.finishedAt = Date.now();
    }
  })();

  return { started: true, job: { ...j } };
}

// ── auto-indexing ──────────────────────────────────────────────────────────

const AUTO_INDEX_DEFAULT_SECONDS = 180;

/** Auto-index interval in seconds (CLAUDE_DIRECTORY_INDEX_INTERVAL, 0 disables). */
export function autoIndexIntervalSeconds(): number {
  const raw = process.env.CLAUDE_DIRECTORY_INDEX_INTERVAL;
  if (raw === undefined || raw === "") return AUTO_INDEX_DEFAULT_SECONDS;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.max(60, Math.floor(n));
}

/**
 * Start the background index refresher (idempotent; called from
 * instrumentation.ts at server boot). Each tick is an incremental
 * export → update → embed-if-needed; a tick with no session changes is a
 * few seconds of mtime scanning and no model work.
 */
export function ensureAutoIndex(): void {
  if (globals.autoIndexTimer !== undefined) return;
  const seconds = autoIndexIntervalSeconds();
  if (seconds === 0) {
    globals.autoIndexTimer = null;
    return;
  }
  const tick = async () => {
    // With a remote index or a loadable qmd engine, run the full pipeline
    // (export → index → embed-if-needed). Otherwise just keep the markdown
    // corpus current — cheap, model-free, and enough for the keyword fallback.
    if (remoteUrl() || (await getStore())) {
      startIndexBuild({ embed: true });
    } else {
      await exportCorpus().catch(() => {});
    }
  };
  const timer = setInterval(tick, seconds * 1000);
  timer.unref?.();
  globals.autoIndexTimer = timer;
  // First refresh shortly after boot so a freshly opened dashboard is
  // current without waiting a full interval.
  setTimeout(tick, 3000).unref?.();
}
