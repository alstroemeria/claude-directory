// ── token-audit schema & shared constants ──────────────────────────────────
//
// The on-disk shape of the audit dataset produced by collect.ts and consumed by
// analyze.ts / report.ts. Bump SCHEMA_VERSION whenever a field's meaning changes
// so a stale cache is rebuilt from scratch rather than silently mis-read.
//
// All USD figures are ESTIMATES from the illustrative pricing table in
// src/lib/context-pricing.ts. Rankings and relative shares are the robust claims;
// absolute dollars are directional.

import os from "os";
import path from "path";

/**
 * Dataset format version. A mismatch forces a full re-collect (the manifest and
 * every per-session JSON are keyed by it). Bump whenever collected content changes.
 *   v2: firstPrompt now skips local-command / caveat wrapper noise.
 *   v3: TokenClass splits cache writes by TTL (cw5m/cw1h; cw stays as their sum).
 */
export const SCHEMA_VERSION = 3;

/** Root of the audit dataset cache: ~/.cache/claude-directory/audit/. */
export const auditCacheDir = path.join(os.homedir(), ".cache", "claude-directory", "audit");
export const manifestFile = path.join(auditCacheDir, "manifest.json");
export const sessionsDir = path.join(auditCacheDir, "sessions");
export const sessionsJsonl = path.join(auditCacheDir, "sessions.jsonl");
export const summaryFile = path.join(auditCacheDir, "summary.json");
export const clustersFile = path.join(auditCacheDir, "clusters.json");
export const wasteFile = path.join(auditCacheDir, "waste.json");

/** Report destination — repo root, gitignored (contains personal data). */
export const reportFile = path.join(process.cwd(), "TOKEN-AUDIT.md");

/** Builtin slash commands with no analytical value — excluded from cost attribution. */
export const BUILTIN_SLASH = new Set<string>([
  "/clear",
  "/model",
  "/config",
  "/login",
  "/logout",
  "/mcp",
  "/usage",
  "/cost",
  "/color",
  "/status",
  "/help",
  "/doctor",
  "/exit",
  "/quit",
  "/resume",
  "/vim",
  "/terminal-setup",
  "/release-notes",
  "/permissions",
  "/hooks",
  "/agents",
  "/theme",
  "/fork",
  "/remote-control",
  "/stickers",
  "/reload-plugins",
  "/ide",
  "/privacy-settings",
  "/login-token",
  "/bug",
]);

/** Tool-result payload above this many bytes is treated as a "giant" carried-context result. */
export const GIANT_RESULT_BYTES = 40 * 1024;

/** A normalized bash template repeated at least this many times in one session is a retry loop. */
export const RETRY_LOOP_MIN = 3;

/** How many of the first Read/Grep/Glob targets to record for re-exploration analysis. */
export const EARLY_READS_LIMIT = 15;

/** How many largest tool results to keep per session. */
export const LARGEST_RESULTS_LIMIT = 5;

// ── per-session record types ────────────────────────────────────────────────

/** Token counts by billing class. */
export type TokenClass = {
  /** fresh (uncached) input tokens */
  inp: number;
  /** cache creation (write) tokens = cw5m + cw1h */
  cw: number;
  /** 5-minute-TTL cache-write tokens (billed at 1.25× base input) */
  cw5m: number;
  /** 1-hour-TTL cache-write tokens (billed at 2× base input) */
  cw1h: number;
  /** cache read tokens */
  cr: number;
  /** output tokens */
  out: number;
};

export type CompactionInfo = {
  trigger: string | null;
  preTokens: number | null;
  postTokens: number | null;
};

export type LargeResult = {
  tool: string;
  bytes: number;
  /** first ~120 chars of the result, for the report */
  preview: string;
};

/** Sub-agent (sidechain) spend aggregated per agent type. */
export type SubagentAgg = {
  agentType: string;
  /** USD by pricing family, e.g. { fable: 1.2, haiku: 0.1 } */
  costByFamily: Record<string, number>;
  costUSD: number;
  turns: number;
  tokens: TokenClass;
};

/** One unique assistant turn's identity + billed token weight (collision detection). */
export type TurnRef = { id: string; tok: number };

export type SessionAudit = {
  schema: number;
  /** `${project}/${sessionId}` */
  key: string;
  /** encoded project dir name (as under ~/.claude/projects) */
  project: string;
  /** decoded filesystem path of the project */
  projectPath: string;
  sessionId: string;
  /** absolute path to the session .jsonl */
  file: string;
  mtimeMs: number;
  sizeBytes: number;
  title: string | null;
  /** first genuine user prompt, up to 500 chars */
  firstPrompt: string | null;
  /** raw model id of the last main turn */
  model: string;
  /** distinct raw model ids seen on the main thread */
  models: string[];
  startTs: number | null;
  endTs: number | null;
  durationMin: number;
  /** ISO-week label of the start, e.g. "2026-W29" */
  week: string | null;
  /** YYYY-MM-DD of the start */
  day: string | null;
  gitBranch: string | null;
  cwd: string | null;
  /** count of unique main-thread turns (dedupe keys) */
  turns: number;
  /** main-thread token totals */
  tokens: TokenClass;
  /** main-thread tokens per raw model id */
  perModel: Record<string, TokenClass>;
  /** main-thread cache-aware cost (USD estimate) */
  costUSD: number;
  /** main-thread cost if the whole context were re-billed uncached every turn (USD estimate) */
  costNoCacheUSD: number;
  /** portion of costUSD attributable to the >200k long-context premium (USD estimate) */
  premiumUSD: number;
  /** total sub-agent spend (USD estimate) */
  sidechainCostUSD: number;
  /** sub-agent spend by agent type */
  sidechainByAgentType: Record<string, SubagentAgg>;
  /** Skill tool_use invocations, keyed by input.skill */
  skillsInvoked: Record<string, number>;
  /** top-level attributionSkill counts (assistant records) */
  attributionSkills: Record<string, number>;
  /** non-builtin slash commands, keyed by name */
  slashCommands: Record<string, number>;
  /** collapsed tool-use counts (mcp__x__y → y) */
  toolCounts: Record<string, number>;
  /** total bytes of tool_result payloads carried back to the model */
  toolResultBytes: number;
  /** top-5 largest tool results */
  largestResults: LargeResult[];
  /** coarse bash command bigrams (first two non-flag tokens) → count */
  bashBigrams: Record<string, number>;
  /** normalized bash templates repeated >= RETRY_LOOP_MIN times */
  retryLoops: { template: string; count: number }[];
  /** first EARLY_READS_LIMIT Read/Grep/Glob targets, repo-relative */
  earlyReads: string[];
  interruptions: number;
  compactions: CompactionInfo[];
  /** all-thread (main + sidechain) tokens bucketed by YYYY-MM-DD, for readout validation */
  tokensByDay: Record<string, TokenClass>;
  /** unique main-thread turns with a real message.id — for cross-file collision detection */
  turnRefs: TurnRef[];
};

/** The lean per-line record written to sessions.jsonl (heavy fields stripped). */
export type SessionAuditLean = Omit<SessionAudit, "turnRefs">;

// ── corpus-level aggregate types ─────────────────────────────────────────────

export type CollisionSummary = {
  /** number of message.ids seen in more than one session file (same project) */
  count: number;
  /** summed token weight of the colliding turns */
  tokens: number;
  /** total unique turn refs examined */
  totalTurnRefs: number;
  /** per-project breakdown for the appendix */
  byProject: Record<string, { count: number; tokens: number }>;
};

export type CollectSummary = {
  schema: number;
  generatedAt: string;
  /** wall-clock seconds of the collect pass */
  elapsedSec: number;
  sessionsProcessed: number;
  sessionsCached: number;
  sessionsTotal: number;
  bytesRead: number;
  totals: {
    tokens: TokenClass;
    costUSD: number;
    costNoCacheUSD: number;
    premiumUSD: number;
    sidechainCostUSD: number;
    turns: number;
  };
  window: { firstDay: string | null; lastDay: string | null };
  collisions: CollisionSummary;
  verify?: VerifyResult;
};

export type VerifyResult = {
  sampled: number;
  /** aggregate |collect − reference| / reference across the sample */
  aggregateDriftPct: number;
  maxDriftPct: number;
  passed: boolean;
  threshold: number;
  perSession: {
    key: string;
    collectUSD: number;
    referenceUSD: number;
    driftPct: number;
  }[];
};

// ── utilities ────────────────────────────────────────────────────────────────

export const emptyTokens = (): TokenClass => ({ inp: 0, cw: 0, cw5m: 0, cw1h: 0, cr: 0, out: 0 });

export function addTokens(dst: TokenClass, src: TokenClass): void {
  dst.inp += src.inp;
  dst.cw += src.cw;
  dst.cw5m += src.cw5m;
  dst.cw1h += src.cw1h;
  dst.cr += src.cr;
  dst.out += src.out;
}

export type DedupeResult = {
  kept: SessionAuditLean[];
  excluded: SessionAuditLean[];
  excludedCount: number;
  excludedCostUSD: number;
  /** duplicate groups, for the appendix */
  groups: { sessionId: string; keptProject: string; excludedProjects: string[]; costUSD: number }[];
};

/**
 * Collapse cross-project duplicate sessions. Project dirs get renamed (e.g.
 * `-Users-…-claude-browser` → `…-claude-dash`), leaving the same session .jsonl
 * copied under both names — a cross-project double-count. Group by sessionId;
 * keep the copy under the project whose dir has the newest aggregate (max)
 * session mtime — the currently-used name — and exclude the rest from every
 * downstream total, cluster, grouping, waste metric, and report table.
 */
export function dedupeSessions(sessions: SessionAuditLean[]): DedupeResult {
  const projMtime = new Map<string, number>();
  for (const s of sessions) {
    projMtime.set(s.project, Math.max(projMtime.get(s.project) ?? 0, s.mtimeMs));
  }
  const byId = new Map<string, SessionAuditLean[]>();
  for (const s of sessions) {
    const arr = byId.get(s.sessionId);
    if (arr) arr.push(s);
    else byId.set(s.sessionId, [s]);
  }
  const kept: SessionAuditLean[] = [];
  const excluded: SessionAuditLean[] = [];
  const groups: DedupeResult["groups"] = [];
  const cost = (s: SessionAuditLean) => s.costUSD + s.sidechainCostUSD;

  for (const group of byId.values()) {
    if (group.length === 1) {
      kept.push(group[0]);
      continue;
    }
    let winner = group[0];
    for (const s of group) {
      if ((projMtime.get(s.project) ?? 0) > (projMtime.get(winner.project) ?? 0)) winner = s;
    }
    const losers = group.filter((s) => s !== winner);
    kept.push(winner);
    excluded.push(...losers);
    groups.push({
      sessionId: winner.sessionId,
      keptProject: winner.project,
      excludedProjects: losers.map((s) => s.project),
      costUSD: Math.round(losers.reduce((a, s) => a + cost(s), 0) * 100) / 100,
    });
  }

  return {
    kept,
    excluded,
    excludedCount: excluded.length,
    excludedCostUSD: Math.round(excluded.reduce((a, s) => a + cost(s), 0) * 100) / 100,
    groups: groups.sort((a, b) => b.costUSD - a.costUSD),
  };
}

/** ISO-8601 week label, e.g. "2026-W29", for a millisecond timestamp. */
export function isoWeek(ts: number): string {
  const d = new Date(ts);
  const day = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  // Thursday of the current week decides the year.
  const dayNum = (day.getUTCDay() + 6) % 7;
  day.setUTCDate(day.getUTCDate() - dayNum + 3);
  const firstThursday = new Date(Date.UTC(day.getUTCFullYear(), 0, 4));
  const firstDayNum = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDayNum + 3);
  const week = 1 + Math.round((day.getTime() - firstThursday.getTime()) / (7 * 86400000));
  return `${day.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/** YYYY-MM-DD (local time, matching how Claude Code buckets readout-cost days). */
export function dayKey(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
