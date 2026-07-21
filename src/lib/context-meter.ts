import { promises as fs } from "fs";
import path from "path";
import { claudeDir } from "./claude-paths";
import { turnCost } from "./context-pricing";

const projectsDir = path.join(claudeDir, "projects");
const SAFE_ID = /^[A-Za-z0-9_-]+$/;

// One assistant API response, reduced to what the cost/context meter needs.
export type ContextTurn = {
  min: number; // minutes since the session's first turn
  ctx: number; // total input tokens sent this turn = inp + cw + cr
  cr: number; // cache read tokens
  cw: number; // cache creation (write) tokens = cw5m + cw1h
  cw5m: number; // 5-minute-TTL cache-write tokens
  cw1h: number; // 1-hour-TTL cache-write tokens
  inp: number; // fresh (uncached) input tokens
  out: number; // output tokens
  user: string | null; // the genuine user prompt that preceded this turn, if any
  text: string; // short snippet of the assistant's visible text
  tools: string[]; // formatted tool-call labels
  model: string; // raw model id for this turn
  subagentCost: number; // USD of sub-agent (sidechain) spend attributed to this turn; not in ctx
  subagentTokens: number; // fresh tokens processed in sub-agent contexts, attributed here; not in ctx
};

// A compaction boundary in the transcript, attributed to the main turn it follows.
export type CompactionEvent = {
  afterTurn: number; // index into turns[] of the last main turn at/before the boundary; 0 if none precede
  min: number; // minutes since the session's first turn, rounded like ContextTurn.min
  trigger: string; // "auto" or "manual"
  preTokens: number; // context size just before compaction
  postTokens: number; // context size just after compaction
};

// Estimated decomposition of the fixed startup "floor" — the context present on every turn
// before the conversation grows. Only `floor` is exact (measured from turn-0 usage); the
// category splits are char/4 token estimates of the raw text we CAN see (attachment listings,
// CLAUDE.md files), with the unmeasurable base system prompt + tool JSON schemas backed out as
// the `systemAndTools` remainder. The six category fields sum to `floor`.
export type StartupBreakdown = {
  floor: number; // turn-0 input context = the fixed prefix cached on every turn — exact
  systemAndTools: number; // remainder (est.): base system prompt + tool JSON schemas (not on disk)
  memory: number; // CLAUDE.md (global + project) — est.
  skills: number; // skill listing — est.
  toolListing: number; // deferred tool-name listing — est.
  agents: number; // custom-agent listing — est.
  mcp: number; // MCP server instructions — est.
};

export type ContextUsage = {
  turns: ContextTurn[];
  model: string; // model id of the last turn (used to pick pricing)
  compactions: CompactionEvent[];
  startup: StartupBreakdown | null; // null when the session has no turns
};

export type Usage = {
  input_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation?: { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number };
  output_tokens?: number;
};

const TEXT_LIMIT = 200;

function truncate(s: string, n: number): string {
  const oneline = s.replace(/\s+/g, " ").trim();
  return oneline.length > n ? oneline.slice(0, n) + "…" : oneline;
}

// Rough token estimate for text we can see but that carries no separate billed count.
// ~4 chars/token is the usual English heuristic — plenty for a visual breakdown.
const estTokens = (s: string) => Math.round(s.length / 4);

// Flatten an attachment payload field (string[] of reminder lines, or block objects) to text.
function attachText(v: unknown): string {
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join("\n");
  return "";
}

// "computer · screenshot", "Write · MEMORY.md", "tabs_context", …
function formatToolLabel(name: string, input: unknown): string {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  if (name === "computer" && typeof o.action === "string") return `computer · ${o.action}`;
  if (["Write", "Edit", "Read", "NotebookEdit"].includes(name) && typeof o.file_path === "string") {
    return `${name} · ${path.basename(o.file_path)}`;
  }
  // strip mcp__server__tool → tool, and a trailing _mcp suffix
  const short = name.includes("__") ? name.split("__").pop()! : name;
  return short.replace(/_mcp$/, "");
}

// A "genuine" user prompt is typed text — not a tool_result message bounced back to the model.
function genuineUserPrompt(message: unknown): string | null {
  const content = (message as { content?: unknown } | undefined)?.content;
  if (typeof content === "string") return content.trim() ? truncate(content, TEXT_LIMIT) : null;
  if (!Array.isArray(content)) return null;
  const parts = content as Array<Record<string, unknown>>;
  if (parts.some((p) => p.type === "tool_result")) return null;
  const text = parts
    .filter((p) => p.type === "text")
    .map((p) => String(p.text ?? ""))
    .join(" ");
  return text.trim() ? truncate(text, TEXT_LIMIT) : null;
}

// Append the assistant text / tool labels from one JSONL line into shared accumulators.
// Claude Code writes one line per content block, so a full response is spread across lines.
function collectParts(message: unknown, textParts: string[], tools: string[]): void {
  const content = (message as { content?: unknown } | undefined)?.content;
  if (!Array.isArray(content)) return;
  for (const p of content as Array<Record<string, unknown>>) {
    if (p.type === "text") textParts.push(String(p.text ?? ""));
    else if (p.type === "tool_use") tools.push(formatToolLabel(String(p.name ?? ""), p.input));
  }
}

export type AsstRecord = { message?: { id?: string; usage?: Usage; model?: string }; requestId?: string };

// One API response is emitted as several JSONL lines sharing message.id — collapse them.
// The fallback chain (message.id → requestId → per-line unique) keeps records without an id
// from being merged together.
export function dedupeKey(rec: AsstRecord, seq: number): string {
  const id = rec.message?.id;
  if (typeof id === "string" && id) return `id:${id}`;
  if (typeof rec.requestId === "string" && rec.requestId) return `req:${rec.requestId}`;
  return `seq:${seq}`;
}

export function usageTokens(u: Usage) {
  const inp = u.input_tokens ?? 0;
  const cr = u.cache_read_input_tokens ?? 0;
  const out = u.output_tokens ?? 0;
  // Split cache writes by TTL. The `cache_creation` breakdown exists in ~95% of files; older
  // transcripts predate the 1h TTL, so treat the whole aggregate as 5m-tier when it's absent.
  const brk = u.cache_creation;
  const cw5m = brk ? brk.ephemeral_5m_input_tokens ?? 0 : u.cache_creation_input_tokens ?? 0;
  const cw1h = brk ? brk.ephemeral_1h_input_tokens ?? 0 : 0;
  const cw = cw5m + cw1h;
  return { inp, cw, cr, out, cw5m, cw1h };
}

// A sidechain (sub-agent) message deduped to its billed cost and fresh-token count. Cost-only
// for the context window (never fills it), so we keep just a timestamp (for attribution), a
// USD figure, and the fresh tokens the sub-agent processed in its own context.
type SideCost = { ts: number; cost: number; tokens: number };

// Dedupe the assistant records of a sub-agent transcript and price each by its own model,
// pushing one {ts, cost, tokens} per unique message into `out`. `seen` is shared across all
// sidechain sources so a message counted once is never double-counted.
function accumulateSidechain(
  lines: string[],
  out: SideCost[],
  seen: Set<string>,
  fallbackModel: string,
): void {
  type Agg = { ts: number; inp: number; cw5m: number; cw1h: number; cr: number; out: number; model: string };
  const agg = new Map<string, Agg>();
  const order: string[] = [];
  let seq = 0;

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
    if (seen.has(key)) continue;

    const { inp, cw5m, cw1h, cr, out: o } = usageTokens(usage);
    const ts = typeof rec.timestamp === "string" ? Date.parse(rec.timestamp) : NaN;
    const model = typeof asst.message?.model === "string" ? asst.message.model : "";

    let a = agg.get(key);
    if (!a) {
      a = { ts: Number.isNaN(ts) ? 0 : ts, inp, cw5m, cw1h, cr, out: o, model };
      agg.set(key, a);
      order.push(key);
    } else {
      a.inp = inp; // last line wins (output_tokens grows across lines)
      a.cw5m = cw5m;
      a.cw1h = cw1h;
      a.cr = cr;
      a.out = o;
      if (model) a.model = model;
    }
  }

  for (const key of order) {
    seen.add(key);
    const a = agg.get(key)!;
    const cw = a.cw5m + a.cw1h;
    const cost = turnCost(
      { ctx: a.inp + cw + a.cr, cr: a.cr, cw5m: a.cw5m, cw1h: a.cw1h, inp: a.inp, out: a.out },
      a.model || fallbackModel,
    );
    // Fresh content processed in the sub-agent's own context; excludes cache re-reads so the
    // same tokens aren't double-counted across the main turns that later re-read them.
    const tokens = a.inp + a.cw5m + a.cw1h + a.out;
    out.push({ ts: a.ts, cost, tokens });
  }
}

export async function readSessionUsage(
  projectName: string,
  sessionId: string,
): Promise<ContextUsage> {
  if (!SAFE_ID.test(projectName) || !SAFE_ID.test(sessionId)) {
    throw new Error("invalid path");
  }
  const file = path.join(projectsDir, projectName, `${sessionId}.jsonl`);
  const data = await fs.readFile(file, "utf8");
  const lines = data.split("\n");

  type Agg = { turn: ContextTurn; ts: number; textParts: string[]; tools: string[] };
  const byKey = new Map<string, Agg>();
  const order: string[] = [];
  let firstTs: number | null = null;
  let pendingUser: string | null = null;
  let lastModel = "";
  let seq = 0;

  const sideLines: string[] = []; // inline sidechain lines, deduped after the main pass
  const sideCosts: SideCost[] = [];
  const seenSide = new Set<string>();

  // Raw startup material harvested for the breakdown: the session's cwd (to locate a project
  // CLAUDE.md) and the initial listing attachments injected as system-reminders.
  let cwd = "";
  let skillsText = "";
  let toolListingText = "";
  let agentsText = "";
  let mcpText = "";

  // Compaction boundaries, recorded with their timestamp and attributed to a turn index
  // after the main pass (like sub-agent costs) once turn timestamps are known.
  type RawBoundary = { ts: number; trigger: string; preTokens: number; postTokens: number };
  const boundaries: RawBoundary[] = [];

  for (const ln of lines) {
    if (!ln) continue;
    let rec: Record<string, unknown>;
    try {
      rec = JSON.parse(ln);
    } catch {
      continue;
    }
    if (!cwd && typeof rec.cwd === "string") cwd = rec.cwd;
    if (rec.isSidechain) {
      sideLines.push(ln); // sub-agent spend — priced separately, kept off the context window
      continue;
    }
    const type = rec.type;

    // Startup listings ride in as `attachment` records; keep the first (initial) of each type.
    if (type === "attachment") {
      const a = (rec.attachment ?? {}) as Record<string, unknown>;
      switch (a.type) {
        case "skill_listing":
          if (!skillsText) skillsText = attachText(a.content);
          break;
        case "deferred_tools_delta":
          if (!toolListingText) toolListingText = attachText(a.addedLines);
          break;
        case "agent_listing_delta":
          if (!agentsText) agentsText = attachText(a.addedLines);
          break;
        case "mcp_instructions_delta":
          if (!mcpText) mcpText = attachText(a.addedBlocks);
          break;
      }
      continue;
    }

    if (type === "user") {
      const prompt = genuineUserPrompt(rec.message);
      if (prompt) pendingUser = prompt;
      continue;
    }

    if (type === "system" && rec.subtype === "compact_boundary") {
      const meta = (rec.compactMetadata ?? {}) as Record<string, unknown>;
      const num = (v: unknown) => (typeof v === "number" ? v : 0);
      const bts = typeof rec.timestamp === "string" ? Date.parse(rec.timestamp) : NaN;
      boundaries.push({
        ts: bts,
        trigger: typeof meta.trigger === "string" ? meta.trigger : "auto",
        preTokens: num(meta.preTokens),
        postTokens: num(meta.postTokens),
      });
      continue;
    }

    if (type !== "assistant") continue;
    const asst = rec as AsstRecord;
    const usage = asst.message?.usage;
    if (!usage) continue;

    const { inp, cw, cr, out, cw5m, cw1h } = usageTokens(usage);
    const ts = typeof rec.timestamp === "string" ? Date.parse(rec.timestamp) : NaN;
    if (firstTs === null && !Number.isNaN(ts)) firstTs = ts;
    const min =
      firstTs !== null && !Number.isNaN(ts)
        ? Math.round(((ts - firstTs) / 60000) * 10) / 10
        : 0;
    const model = typeof asst.message?.model === "string" ? asst.message.model : lastModel;
    if (model) lastModel = model;

    const key = dedupeKey(asst, seq++);
    let agg = byKey.get(key);
    if (!agg) {
      agg = {
        turn: { min, ctx: 0, cr, cw, cw5m, cw1h, inp, out, user: pendingUser, text: "", tools: [], model, subagentCost: 0, subagentTokens: 0 },
        ts: Number.isNaN(ts) ? min * 60000 : ts,
        textParts: [],
        tools: [],
      };
      byKey.set(key, agg);
      order.push(key);
      pendingUser = null;
    } else {
      // same API response, later content block — keep the last line's usage
      agg.turn.inp = inp;
      agg.turn.cw = cw;
      agg.turn.cw5m = cw5m;
      agg.turn.cw1h = cw1h;
      agg.turn.cr = cr;
      agg.turn.out = out;
      if (model) agg.turn.model = model;
    }
    agg.turn.ctx = agg.turn.inp + agg.turn.cw + agg.turn.cr;
    collectParts(asst.message, agg.textParts, agg.tools);
  }

  const turns: ContextTurn[] = order.map((key) => {
    const agg = byKey.get(key)!;
    agg.turn.text = truncate(agg.textParts.join(" "), TEXT_LIMIT);
    agg.turn.tools = agg.tools;
    return agg.turn;
  });
  const turnTs = order.map((key) => byKey.get(key)!.ts);

  // Sub-agent transcripts live in <sessionId>/subagents/*.jsonl; also fold in any inline
  // sidechain lines. Both are deduped the same way and priced by their own model.
  if (sideLines.length) accumulateSidechain(sideLines, sideCosts, seenSide, lastModel);
  const subDir = path.join(projectsDir, projectName, sessionId, "subagents");
  try {
    const entries = await fs.readdir(subDir);
    for (const name of entries) {
      if (!name.endsWith(".jsonl")) continue;
      const sub = await fs.readFile(path.join(subDir, name), "utf8");
      accumulateSidechain(sub.split("\n"), sideCosts, seenSide, lastModel);
    }
  } catch {
    // no subagents directory — nothing to add
  }

  // Attribute each sub-agent cost/token count to the chronologically nearest preceding main turn.
  if (turns.length) {
    for (const s of sideCosts) {
      let idx = 0;
      for (let i = 0; i < turnTs.length; i++) {
        if (turnTs[i] <= s.ts) idx = i;
        else break;
      }
      turns[idx].subagentCost += s.cost;
      turns[idx].subagentTokens += s.tokens;
    }
  }

  // Attribute each compaction boundary to the last main turn at/before its timestamp — same
  // approach as sub-agent costs; idx stays 0 when the boundary precedes all turns.
  const compactions: CompactionEvent[] = boundaries.map((b) => {
    let idx = 0;
    for (let i = 0; i < turnTs.length; i++) {
      if (turnTs[i] <= b.ts) idx = i;
      else break;
    }
    const min =
      firstTs !== null && !Number.isNaN(b.ts)
        ? Math.round(((b.ts - firstTs) / 60000) * 10) / 10
        : 0;
    return { afterTurn: idx, min, trigger: b.trigger, preTokens: b.preTokens, postTokens: b.postTokens };
  });

  // Startup breakdown: slice the fixed floor (turn-0 ctx) into categories. Everything except the
  // floor total is an estimate — label it as such in the UI.
  let startup: StartupBreakdown | null = null;
  if (turns.length) {
    const floor = turns[0].ctx;
    // Memory = the CLAUDE.md the model would have been given: global + this session's project.
    let memText = "";
    const memPaths = [path.join(claudeDir, "CLAUDE.md"), cwd ? path.join(cwd, "CLAUDE.md") : ""];
    for (const p of memPaths) {
      if (!p) continue;
      try {
        memText += await fs.readFile(p, "utf8");
      } catch {
        // no CLAUDE.md at this location — skip
      }
    }
    const raw = {
      memory: estTokens(memText),
      skills: estTokens(skillsText),
      toolListing: estTokens(toolListingText),
      agents: estTokens(agentsText),
      mcp: estTokens(mcpText),
    };
    let known = raw.memory + raw.skills + raw.toolListing + raw.agents + raw.mcp;
    // Estimates must fit inside the measured floor. If char/4 overshoots it, scale them down
    // proportionally so the category slices always sum to the exact floor.
    const scale = known > floor && known > 0 ? floor / known : 1;
    if (scale !== 1) known = floor;
    const scaled = {
      memory: Math.round(raw.memory * scale),
      skills: Math.round(raw.skills * scale),
      toolListing: Math.round(raw.toolListing * scale),
      agents: Math.round(raw.agents * scale),
      mcp: Math.round(raw.mcp * scale),
    };
    const systemAndTools = Math.max(
      0,
      floor - (scaled.memory + scaled.skills + scaled.toolListing + scaled.agents + scaled.mcp),
    );
    startup = { floor, systemAndTools, ...scaled };
  }

  return { turns, model: lastModel, compactions, startup };
}
