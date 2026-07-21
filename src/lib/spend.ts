// Aggregate USD spend across the Claude Code sessions under ~/.claude/projects, so the dashboard
// can show a live "spend today" ticker that climbs as background sessions burn tokens.
//
// Scope is TODAY (local calendar day) on purpose. A live ticker wants a figure that moves in real
// time and is cheap to poll — and a full lifetime scan of every transcript is neither (some homes
// have thousands of large files). So we stat every file (cheap) but only parse the ones modified
// today; the whole back-catalogue is skipped without a read. A session that ran across midnight is
// still parsed (its mtime is now) and its cost is split by day, so only today's turns count.
//
// Pricing reuses the exact per-turn model from the context meter (deduped by message id, priced by
// each turn's own model family). Every `.jsonl` — main sessions AND split subagent transcripts —
// is summed uniformly: modern subagents live in their own files, legacy inline sidechains are
// already inside the main file, so a flat sum counts each API response once.
//
// The parse is cached per file keyed on mtime+size. Transcripts are append-only, so a poll only
// re-reads the handful of active files that actually grew; everything else is served from cache.

import { promises as fs } from "fs";
import path from "path";
import type { Dirent } from "fs";
import { claudeDir } from "./claude-paths";
import { turnCost } from "./context-pricing";
import { dedupeKey, usageTokens, type AsstRecord, type Usage } from "./context-meter";
import { readLiveSessions } from "./sessions";

const projectsDir = path.join(claudeDir, "projects");

export type SpendSnapshot = {
  /** Estimated API list-price cost billed today (local calendar day), in USD. */
  today: number;
  /** Total tokens billed today (fresh input + cache writes + cache reads + output). */
  todayTokens: number;
  /** Number of Claude Code sessions with a live process right now. */
  live: number;
  /** Sessions with activity today (main transcripts touched since local midnight). */
  activeToday: number;
};

// Local calendar day key (YYYY-MM-DD).
function dayKey(ts: number): string {
  const d = new Date(ts);
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

// Epoch ms at local midnight today — the cutoff for "modified today".
function startOfTodayMs(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let i = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]);
  });
  await Promise.all(runners);
}

// One transcript's cost, deduped by message id and bucketed by local day. Mirrors the accumulation
// in context-meter.ts, minus the context/breakdown bookkeeping the ticker doesn't need.
function costOfLines(lines: string[]): {
  total: number;
  tokens: number;
  byDay: Record<string, number>;
  tokensByDay: Record<string, number>;
} {
  type Agg = { inp: number; cw5m: number; cw1h: number; cr: number; out: number; model: string; ts: number };
  const agg = new Map<string, Agg>();
  const order: string[] = [];
  let seq = 0;
  let lastModel = "";

  for (const ln of lines) {
    if (!ln) continue;
    let rec: Record<string, unknown>;
    try {
      rec = JSON.parse(ln);
    } catch {
      continue;
    }
    if (rec.type !== "assistant") continue;
    const asst = rec as AsstRecord;
    const usage = asst.message?.usage;
    if (!usage) continue;

    const key = dedupeKey(asst, seq++);
    const { inp, cw5m, cw1h, cr, out } = usageTokens(usage as Usage);
    const model = typeof asst.message?.model === "string" ? asst.message.model : lastModel;
    if (model) lastModel = model;
    const tsRaw = typeof rec.timestamp === "string" ? Date.parse(rec.timestamp) : NaN;
    const ts = Number.isNaN(tsRaw) ? 0 : tsRaw;

    const a = agg.get(key);
    if (!a) {
      agg.set(key, { inp, cw5m, cw1h, cr, out, model, ts });
      order.push(key);
    } else {
      // same API response, later content line — last line's usage wins (output grows across lines)
      a.inp = inp;
      a.cw5m = cw5m;
      a.cw1h = cw1h;
      a.cr = cr;
      a.out = out;
      if (model) a.model = model;
    }
  }

  let total = 0;
  let tokens = 0;
  const byDay: Record<string, number> = {};
  const tokensByDay: Record<string, number> = {};
  for (const key of order) {
    const a = agg.get(key)!;
    const cw = a.cw5m + a.cw1h;
    const cost = turnCost(
      { ctx: a.inp + cw + a.cr, cr: a.cr, cw5m: a.cw5m, cw1h: a.cw1h, inp: a.inp, out: a.out },
      a.model || lastModel,
    );
    // Total tokens billed this response — fresh input + cache writes + cache reads + output.
    const tok = a.inp + a.cw5m + a.cw1h + a.cr + a.out;
    total += cost;
    tokens += tok;
    if (a.ts) {
      const day = dayKey(a.ts);
      byDay[day] = (byDay[day] ?? 0) + cost;
      tokensByDay[day] = (tokensByDay[day] ?? 0) + tok;
    }
  }
  return { total, tokens, byDay, tokensByDay };
}

type FileCost = {
  mtimeMs: number;
  size: number;
  total: number;
  tokens: number;
  byDay: Record<string, number>;
  tokensByDay: Record<string, number>;
};
// Module-level cache, persists across requests for the server process's lifetime.
const cache = new Map<string, FileCost>();

const EMPTY_COST = (mtimeMs: number, size: number): FileCost => ({
  mtimeMs,
  size,
  total: 0,
  tokens: 0,
  byDay: {},
  tokensByDay: {},
});

// Cost of one file, from cache when unchanged; parses only on first sight or growth.
async function fileCost(file: string, mtimeMs: number, size: number): Promise<FileCost> {
  const hit = cache.get(file);
  if (hit && hit.mtimeMs === mtimeMs && hit.size === size) return hit;
  let text: string;
  try {
    text = await fs.readFile(file, "utf8");
  } catch {
    return hit ?? EMPTY_COST(mtimeMs, size);
  }
  const { total, tokens, byDay, tokensByDay } = costOfLines(text.split("\n"));
  const fc: FileCost = { mtimeMs, size, total, tokens, byDay, tokensByDay };
  cache.set(file, fc);
  return fc;
}

// Same cost + tokens, statting the file ourselves (used by the per-session path).
async function fileCostByPath(file: string): Promise<{ total: number; tokens: number }> {
  let st;
  try {
    st = await fs.stat(file);
  } catch {
    return { total: 0, tokens: 0 };
  }
  const fc = await fileCost(file, st.mtimeMs, st.size);
  return { total: fc.total, tokens: fc.tokens };
}

type Transcript = { file: string; mtimeMs: number; size: number };

// Every transcript with its stat: projects/<proj>/<id>.jsonl and
// projects/<proj>/<id>/subagents/*.jsonl. Statting is cheap; reads happen later, today only.
async function listTranscripts(): Promise<Transcript[]> {
  const out: Transcript[] = [];
  let projects: string[] = [];
  try {
    projects = await fs.readdir(projectsDir);
  } catch {
    return out;
  }

  const statInto = async (file: string) => {
    try {
      const st = await fs.stat(file);
      out.push({ file, mtimeMs: st.mtimeMs, size: st.size });
    } catch {
      // vanished between listing and stat — skip
    }
  };

  await mapLimit(projects, 8, async (name) => {
    const dir = path.join(projectsDir, name);
    let entries: Dirent[];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.isFile() && e.name.endsWith(".jsonl")) {
        await statInto(path.join(dir, e.name));
      } else if (e.isDirectory()) {
        const subDir = path.join(dir, e.name, "subagents");
        let subs: string[];
        try {
          subs = await fs.readdir(subDir);
        } catch {
          continue; // no subagents dir
        }
        for (const s of subs) if (s.endsWith(".jsonl")) await statInto(path.join(subDir, s));
      }
    }
  });
  return out;
}

let inflight: Promise<SpendSnapshot> | null = null;

async function compute(): Promise<SpendSnapshot> {
  const files = await listTranscripts();
  const present = new Set(files.map((f) => f.file));
  for (const key of cache.keys()) if (!present.has(key)) cache.delete(key); // drop deleted sessions

  const cutoff = startOfTodayMs();
  const today = dayKey(Date.now());
  // Only files touched today can hold today's turns — everything older is skipped without a read.
  const active = files.filter((f) => f.mtimeMs >= cutoff);

  let todaySpend = 0;
  let todayTokens = 0;
  await mapLimit(active, 8, async (f) => {
    await fileCost(f.file, f.mtimeMs, f.size); // warm cache under the concurrency limit
  });
  for (const f of active) {
    const fc = cache.get(f.file);
    if (fc) {
      todaySpend += fc.byDay[today] ?? 0;
      todayTokens += fc.tokensByDay[today] ?? 0;
    }
  }

  // Sessions active today = main transcripts (not subagent files) touched since midnight.
  const activeToday = active.filter((f) => !f.file.includes(`${path.sep}subagents${path.sep}`)).length;
  const live = (await readLiveSessions()).size;
  return { today: todaySpend, todayTokens, live, activeToday };
}

const SAFE_ID = /^[A-Za-z0-9_-]+$/;

/**
 * Total estimated cost + tokens of a single session — its main transcript plus every split
 * subagent transcript. Cache-backed per file, so repeated polls of the selected session are cheap.
 */
export async function readSessionSpend(
  project: string,
  id: string,
): Promise<{ total: number; tokens: number }> {
  if (!SAFE_ID.test(project) || !SAFE_ID.test(id)) throw new Error("invalid path");
  const main = await fileCostByPath(path.join(projectsDir, project, `${id}.jsonl`));
  let total = main.total;
  let tokens = main.tokens;
  const subDir = path.join(projectsDir, project, id, "subagents");
  let subs: string[] = [];
  try {
    subs = await fs.readdir(subDir);
  } catch {
    subs = [];
  }
  for (const s of subs) {
    if (s.endsWith(".jsonl")) {
      const sub = await fileCostByPath(path.join(subDir, s));
      total += sub.total;
      tokens += sub.tokens;
    }
  }
  return { total, tokens };
}

/**
 * Today's spend across all sessions. Overlapping polls share one scan (in-flight de-dupe) so a
 * slow warm-up can't stack up concurrent full walks.
 */
export function readTotalSpend(): Promise<SpendSnapshot> {
  if (inflight) return inflight;
  inflight = compute().finally(() => {
    inflight = null;
  });
  return inflight;
}
