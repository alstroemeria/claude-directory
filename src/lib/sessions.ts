import { promises as fs } from "fs";
import path from "path";
import { claudeDir } from "./claude-paths";

const projectsDir = path.join(claudeDir, "projects");

export type LiveInfo = { name: string; status: string };

export type SessionMeta = {
  id: string;
  size: number;
  mtimeMs: number;
  /** AI-generated title (last `ai-title` record), else first user prompt, else null. */
  title: string | null;
  /** Present when a running Claude Code process owns this session. */
  live?: LiveInfo;
  /** Number of subagent transcripts (`<id>/subagents/agent-*.jsonl`); 0 if none. */
  subagentCount?: number;
};

export type ProjectMeta = {
  name: string;
  decodedPath: string;
  sessions: SessionMeta[];
};

export type SessionsData = {
  projects: ProjectMeta[];
};

export type SessionEvent = {
  raw: unknown;
  type: string;
  uuid?: string;
  parentUuid?: string | null;
  timestamp?: string;
  role?: string;
  text?: string;
  thinking?: string;
  toolName?: string;
  toolInput?: unknown;
  toolUseId?: string;
  toolResult?: unknown;
  attachmentType?: string;
  attachmentSummary?: string;
  isAgentProgress?: boolean;
  agentId?: string;
  hookProgress?: { hookEvent?: string; hookName?: string; command?: string };
  queueOperation?: { operation: string; content?: string };
  lastPrompt?: string;
  permissionMode?: string;
  systemSubtype?: string;
  systemContent?: string;
  snapshotInfo?: { messageId?: string; isSnapshotUpdate?: boolean };
  /** `mode` records — mode switches (normal / plan / etc). */
  mode?: string;
  /** `ai-title` / `custom-title` records. */
  titleText?: string;
  /** `agent-name` records. */
  agentName?: string;
  /** `bridge-session` records — claude.ai bridge session id. */
  bridgeSessionId?: string;
  /** `pr-link` records. */
  prLink?: { number?: number; url?: string; repository?: string };
  /** `file-history-delta` records. */
  deltaInfo?: { trackingPath?: string; snapshotMessageId?: string };
  /** True for subagent (Task/Agent) records — never part of the main thread. */
  isSidechain?: boolean;
  raw_size: number;
};

/**
 * A subagent (Task/Agent) transcript, lifted out of the main thread. Modern
 * Claude Code writes each spawned agent to its own
 * `<id>/subagents/agent-<agentId>.jsonl` file with a `.meta.json` sidecar;
 * older builds interleaved the records into the main file with
 * `isSidechain: true`. Both are surfaced here as a sub-thread linked to the
 * spawning tool call via {@link toolUseId}.
 */
export type Subagent = {
  agentId: string;
  /** Agent type, e.g. "Explore" / "general-purpose" (null when unknown). */
  agentType: string | null;
  /** Short task description from the spawning Task/Agent call. */
  description: string | null;
  /** `id` of the Task/Agent `tool_use` that spawned this agent (the link). */
  toolUseId: string | null;
  /** 1 = spawned by the main thread, 2 = spawned by another subagent, … */
  spawnDepth: number | null;
  events: SessionEvent[];
  truncated: boolean;
  /** "file" = split `subagents/` transcript, "inline" = interleaved records. */
  source: "file" | "inline";
};

export function decodeProjectName(name: string): string {
  if (name === "-") return "/";
  return name.startsWith("-") ? name.replace(/^-/, "/").replace(/-/g, "/") : name;
}

async function extractCwdFromSession(file: string): Promise<string | null> {
  try {
    const handle = await fs.open(file, "r");
    try {
      const buf = Buffer.alloc(64 * 1024);
      const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
      const head = buf.subarray(0, bytesRead).toString("utf8");
      for (const line of head.split("\n")) {
        if (!line.includes('"cwd"')) continue;
        try {
          const parsed = JSON.parse(line);
          const cwd = parsed?.cwd;
          if (typeof cwd === "string" && cwd.startsWith("/")) return cwd;
        } catch {
          // partial line at buffer boundary — skip
        }
      }
      return null;
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

const CHUNK = 64 * 1024;

async function readChunkAt(file: string, position: number, size: number): Promise<string | null> {
  try {
    const handle = await fs.open(file, "r");
    try {
      const buf = Buffer.alloc(size);
      const { bytesRead } = await handle.read(buf, 0, size, position);
      return buf.subarray(0, bytesRead).toString("utf8");
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

type TitleScan = { custom: string | null; ai: string | null };

/** Last custom-title (user-set) and last ai-title in a chunk, scanning backwards. */
function lastTitles(chunk: string): TitleScan {
  const found: TitleScan = { custom: null, ai: null };
  const lines = chunk.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    const isCustom = !found.custom && line.includes('"custom-title"');
    const isAi = !found.ai && line.includes('"ai-title"');
    if (!isCustom && !isAi) continue;
    try {
      const parsed = JSON.parse(line);
      if (parsed?.type === "custom-title" && typeof parsed.customTitle === "string") {
        found.custom = parsed.customTitle;
      } else if (parsed?.type === "ai-title" && typeof parsed.aiTitle === "string") {
        found.ai = parsed.aiTitle;
      }
    } catch {
      // partial line at chunk boundary — skip
    }
    if (found.custom) break; // custom wins — no need to keep scanning
  }
  return found;
}

function firstUserText(chunk: string): string | null {
  for (const line of chunk.split("\n")) {
    if (!line.includes('"type":"user"')) continue;
    try {
      const parsed = JSON.parse(line);
      if (parsed?.type !== "user" || parsed?.isMeta) continue;
      const content = parsed?.message?.content;
      let text: string | null = null;
      if (typeof content === "string") text = content;
      else if (Array.isArray(content)) {
        const part = (content as Array<Record<string, unknown>>).find(
          (p) => p?.type === "text" && typeof p.text === "string",
        );
        text = part ? String(part.text) : null;
      }
      const cleaned = text?.trim();
      // skip command wrappers / caveats (<command-name>, <system-reminder>, local-command caveat)
      if (!cleaned || cleaned.startsWith("Caveat:") || cleaned.startsWith("<")) continue;
      return cleaned.slice(0, 120);
    } catch {
      // partial line — skip
    }
  }
  return null;
}

async function extractTitle(file: string, size: number): Promise<string | null> {
  // custom-title (set by the user via /title) always beats ai-title. Title
  // records are re-appended as the conversation evolves, so the freshest one
  // is almost always in the tail; the head covers titles that settled early,
  // and the first real prompt is the last resort.
  const tail = await readChunkAt(file, Math.max(0, size - CHUNK), CHUNK);
  const t = tail ? lastTitles(tail) : { custom: null, ai: null };
  if (t.custom) return t.custom;
  if (size <= CHUNK) return t.ai ?? (tail ? firstUserText(tail) : null);
  const head = await readChunkAt(file, 0, CHUNK);
  const h = head ? lastTitles(head) : { custom: null, ai: null };
  return h.custom ?? t.ai ?? h.ai ?? (head ? firstUserText(head) : null);
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** ~/.claude/sessions/<pid>.json — registry of running Claude Code processes. */
export async function readLiveSessions(): Promise<Map<string, LiveInfo>> {
  const map = new Map<string, LiveInfo>();
  const dir = path.join(claudeDir, "sessions");
  let files: string[] = [];
  try {
    files = await fs.readdir(dir);
  } catch {
    return map;
  }
  await Promise.all(
    files
      .filter((f) => f.endsWith(".json"))
      .map(async (f) => {
        try {
          const parsed = JSON.parse(await fs.readFile(path.join(dir, f), "utf8"));
          const pid = Number(parsed?.pid);
          if (!Number.isInteger(pid) || typeof parsed?.sessionId !== "string") return;
          if (!pidAlive(pid)) return; // stale registry file from a dead process
          map.set(parsed.sessionId, {
            name: typeof parsed.name === "string" ? parsed.name : "",
            status: typeof parsed.status === "string" ? parsed.status : "",
          });
        } catch {
          // unreadable registry file — skip
        }
      }),
  );
  return map;
}

const SAFE_ID = /^[A-Za-z0-9_-]+$/;

export async function readProjects(): Promise<SessionsData> {
  let entries: string[] = [];
  try {
    entries = await fs.readdir(projectsDir);
  } catch {
    return { projects: [] };
  }
  const liveMap = await readLiveSessions();
  const projects = await Promise.all(
    entries.map(async (name) => {
      const dir = path.join(projectsDir, name);
      try {
        const stat = await fs.stat(dir);
        if (!stat.isDirectory()) return null;
        const files = await fs.readdir(dir);
        const stats = await Promise.all(
          files
            .filter((f) => f.endsWith(".jsonl"))
            .map(async (f): Promise<SessionMeta | null> => {
              try {
                const file = path.join(dir, f);
                const s = await fs.stat(file);
                const id = f.replace(/\.jsonl$/, "");
                const [title, subagentCount] = await Promise.all([
                  extractTitle(file, s.size),
                  countSubagentFiles(dir, id),
                ]);
                return {
                  id,
                  size: s.size,
                  mtimeMs: s.mtimeMs,
                  title,
                  live: liveMap.get(id),
                  subagentCount: subagentCount || undefined,
                };
              } catch {
                return null;
              }
            }),
        );
        const sessions = stats
          .filter((s): s is SessionMeta => s !== null)
          .sort((a, b) => b.mtimeMs - a.mtimeMs);
        const cwd = sessions[0]
          ? await extractCwdFromSession(path.join(dir, `${sessions[0].id}.jsonl`))
          : null;
        return {
          name,
          decodedPath: cwd ?? decodeProjectName(name),
          sessions,
        } satisfies ProjectMeta;
      } catch {
        return null;
      }
    }),
  );
  const filtered = projects
    .filter((p): p is ProjectMeta => p !== null && p.sessions.length > 0)
    .sort((a, b) => {
      const ta = a.sessions[0]?.mtimeMs ?? 0;
      const tb = b.sessions[0]?.mtimeMs ?? 0;
      return tb - ta;
    });
  return { projects: filtered };
}

function summarizeAttachment(att: Record<string, unknown>): string {
  const t = String(att.type ?? "attachment");
  const hookName = att.hookName ?? "";
  const content = att.content;
  const stdout = att.stdout;
  const text =
    typeof content === "string" && content
      ? content
      : typeof stdout === "string"
        ? stdout
        : "";
  const head = text.split(/\r?\n/)[0]?.slice(0, 200) ?? "";
  return [t, hookName, head].filter(Boolean).join(" · ");
}

type UserMsg = { role?: string; content?: unknown } | undefined;
type AssistantMsg = { role?: string; content?: unknown; model?: string } | undefined;

function fillUserMessage(msg: UserMsg, base: SessionEvent): void {
  base.role = "user";
  if (!msg) return;
  if (typeof msg.content === "string") {
    base.text = msg.content;
    return;
  }
  if (!Array.isArray(msg.content)) return;
  const parts = msg.content as Array<Record<string, unknown>>;
  base.text = parts
    .map((p) => {
      if (p.type === "text") return String(p.text ?? "");
      if (p.type === "tool_result") {
        const c = p.content;
        if (typeof c === "string") return `[tool_result] ${c.slice(0, 400)}`;
        if (Array.isArray(c))
          return c
            .map((x: Record<string, unknown>) =>
              x.type === "text" ? String(x.text ?? "") : `[${x.type}]`,
            )
            .join("\n");
        return "[tool_result]";
      }
      return `[${p.type}]`;
    })
    .filter(Boolean)
    .join("\n");
  const toolResult = parts.find((p) => p.type === "tool_result");
  if (toolResult) {
    base.toolUseId = String(toolResult.tool_use_id ?? "");
    base.toolResult = toolResult.content;
  }
}

function fillAssistantMessage(msg: AssistantMsg, base: SessionEvent): void {
  base.role = msg?.role ?? "assistant";
  if (!msg || !Array.isArray(msg.content)) return;
  const parts = msg.content as Array<Record<string, unknown>>;
  const textParts: string[] = [];
  const thinkingParts: string[] = [];
  for (const p of parts) {
    if (p.type === "text") textParts.push(String(p.text ?? ""));
    else if (p.type === "thinking") {
      const t = String(p.thinking ?? "");
      thinkingParts.push(t || "(extended thinking — content redacted by Anthropic API)");
    } else if (p.type === "redacted_thinking") {
      thinkingParts.push("(redacted thinking)");
    } else if (p.type === "tool_use") {
      base.toolName = String(p.name ?? "");
      base.toolInput = p.input;
      base.toolUseId = String(p.id ?? "");
    }
  }
  if (textParts.length) base.text = textParts.join("\n");
  if (thinkingParts.length) base.thinking = thinkingParts.join("\n");
}

function flattenEvent(line: string): SessionEvent | null {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  const type = String(raw.type ?? "unknown");
  const base: SessionEvent = {
    raw,
    type,
    uuid: typeof raw.uuid === "string" ? raw.uuid : undefined,
    parentUuid:
      typeof raw.parentUuid === "string" || raw.parentUuid === null
        ? (raw.parentUuid as string | null)
        : undefined,
    timestamp: typeof raw.timestamp === "string" ? raw.timestamp : undefined,
    isSidechain: raw.isSidechain === true ? true : undefined,
    raw_size: line.length,
  };

  if (type === "user") {
    fillUserMessage(raw.message as UserMsg, base);
    return base;
  }

  if (type === "assistant") {
    fillAssistantMessage(raw.message as AssistantMsg, base);
    return base;
  }

  if (type === "attachment") {
    const att = raw.attachment as Record<string, unknown> | undefined;
    if (att) {
      base.attachmentType = String(att.type ?? "");
      base.attachmentSummary = summarizeAttachment(att);
    }
    return base;
  }

  if (type === "progress") {
    const data = raw.data as Record<string, unknown> | undefined;
    const dataType = String(data?.type ?? "");
    if (dataType === "agent_progress") {
      const inner = data?.message as Record<string, unknown> | undefined;
      const innerType = String(inner?.type ?? "");
      const innerMsg = inner?.message as Record<string, unknown> | undefined;
      const innerTs = typeof inner?.timestamp === "string" ? inner.timestamp : undefined;
      base.isAgentProgress = true;
      base.agentId = typeof data?.agentId === "string" ? data.agentId : undefined;
      if (innerTs) base.timestamp = innerTs;
      if (innerType === "user") {
        base.type = "user";
        fillUserMessage(innerMsg as UserMsg, base);
      } else if (innerType === "assistant") {
        base.type = "assistant";
        fillAssistantMessage(innerMsg as AssistantMsg, base);
      }
      return base;
    }
    if (dataType === "hook_progress") {
      base.hookProgress = {
        hookEvent: typeof data?.hookEvent === "string" ? data.hookEvent : undefined,
        hookName: typeof data?.hookName === "string" ? data.hookName : undefined,
        command: typeof data?.command === "string" ? data.command : undefined,
      };
    }
    return base;
  }

  if (type === "queue-operation") {
    base.queueOperation = {
      operation: String(raw.operation ?? ""),
      content: typeof raw.content === "string" ? raw.content : undefined,
    };
    return base;
  }

  if (type === "last-prompt") {
    if (typeof raw.lastPrompt === "string") base.lastPrompt = raw.lastPrompt;
    return base;
  }

  if (type === "permission-mode") {
    if (typeof raw.permissionMode === "string") base.permissionMode = raw.permissionMode;
    return base;
  }

  if (type === "system") {
    if (typeof raw.subtype === "string") base.systemSubtype = raw.subtype;
    if (typeof raw.content === "string") base.systemContent = raw.content;
    return base;
  }

  if (type === "mode") {
    if (typeof raw.mode === "string") base.mode = raw.mode;
    return base;
  }

  if (type === "ai-title") {
    if (typeof raw.aiTitle === "string") base.titleText = raw.aiTitle;
    return base;
  }

  if (type === "custom-title") {
    if (typeof raw.customTitle === "string") base.titleText = raw.customTitle;
    return base;
  }

  if (type === "agent-name") {
    if (typeof raw.agentName === "string") base.agentName = raw.agentName;
    return base;
  }

  if (type === "bridge-session") {
    if (typeof raw.bridgeSessionId === "string") base.bridgeSessionId = raw.bridgeSessionId;
    return base;
  }

  if (type === "pr-link") {
    base.prLink = {
      number: typeof raw.prNumber === "number" ? raw.prNumber : undefined,
      url: typeof raw.prUrl === "string" ? raw.prUrl : undefined,
      repository: typeof raw.prRepository === "string" ? raw.prRepository : undefined,
    };
    return base;
  }

  if (type === "file-history-delta") {
    base.deltaInfo = {
      trackingPath: typeof raw.trackingPath === "string" ? raw.trackingPath : undefined,
      snapshotMessageId:
        typeof raw.snapshotMessageId === "string" ? raw.snapshotMessageId : undefined,
    };
    return base;
  }

  if (type === "file-history-snapshot") {
    const snap = raw.snapshot as Record<string, unknown> | undefined;
    base.snapshotInfo = {
      messageId:
        typeof raw.messageId === "string"
          ? raw.messageId
          : typeof snap?.messageId === "string"
            ? snap.messageId
            : undefined,
      isSnapshotUpdate: typeof raw.isSnapshotUpdate === "boolean" ? raw.isSnapshotUpdate : undefined,
    };
    return base;
  }

  return base;
}

const MAX_EVENTS = 2000;
const MAX_SUBAGENT_EVENTS = 1000;

/** Parse JSONL lines into events, back-filling tool names onto tool_result rows. */
function parseLines(lines: string[]): SessionEvent[] {
  const events: SessionEvent[] = [];
  const toolUseNames = new Map<string, string>();
  for (const ln of lines) {
    const e = flattenEvent(ln);
    if (!e) continue;
    if (e.toolName && e.toolUseId && e.type === "assistant") {
      toolUseNames.set(e.toolUseId, e.toolName);
    }
    if (e.type === "user" && e.toolUseId && !e.toolName) {
      const name = toolUseNames.get(e.toolUseId);
      if (name) e.toolName = name;
    }
    events.push(e);
  }
  return events;
}

type SubagentMeta = {
  agentType?: string;
  description?: string;
  toolUseId?: string;
  spawnDepth?: number;
};

async function readSubagentMeta(file: string): Promise<SubagentMeta | null> {
  try {
    const parsed = JSON.parse(await fs.readFile(file, "utf8")) as Record<string, unknown>;
    return {
      agentType: typeof parsed.agentType === "string" ? parsed.agentType : undefined,
      description: typeof parsed.description === "string" ? parsed.description : undefined,
      toolUseId: typeof parsed.toolUseId === "string" ? parsed.toolUseId : undefined,
      spawnDepth: typeof parsed.spawnDepth === "number" ? parsed.spawnDepth : undefined,
    };
  } catch {
    return null;
  }
}

/** Count split subagent transcripts without reading their contents. */
async function countSubagentFiles(projectDir: string, sessionId: string): Promise<number> {
  try {
    const files = await fs.readdir(path.join(projectDir, sessionId, "subagents"));
    return files.filter((f) => f.startsWith("agent-") && f.endsWith(".jsonl")).length;
  } catch {
    return 0;
  }
}

function firstTimestamp(events: SessionEvent[]): number {
  for (const e of events) {
    if (e.timestamp) {
      const t = Date.parse(e.timestamp);
      if (!Number.isNaN(t)) return t;
    }
  }
  return 0;
}

/** Modern format: each subagent is its own `subagents/agent-*.jsonl` + `.meta.json`. */
async function readSplitSubagents(projectName: string, sessionId: string): Promise<Subagent[]> {
  const dir = path.join(projectsDir, projectName, sessionId, "subagents");
  let files: string[];
  try {
    files = await fs.readdir(dir);
  } catch {
    return [];
  }
  const agentFiles = files.filter((f) => f.startsWith("agent-") && f.endsWith(".jsonl"));
  const subs = await Promise.all(
    agentFiles.map(async (f): Promise<Subagent | null> => {
      try {
        const agentId = f.replace(/\.jsonl$/, "");
        const [data, meta] = await Promise.all([
          fs.readFile(path.join(dir, f), "utf8"),
          readSubagentMeta(path.join(dir, `${agentId}.meta.json`)),
        ]);
        const lines = data.split("\n").filter(Boolean);
        const truncated = lines.length > MAX_SUBAGENT_EVENTS;
        const events = parseLines(lines.slice(-MAX_SUBAGENT_EVENTS));
        return {
          agentId,
          agentType: meta?.agentType ?? null,
          description: meta?.description ?? null,
          toolUseId: meta?.toolUseId ?? null,
          spawnDepth: meta?.spawnDepth ?? null,
          events,
          truncated,
          source: "file",
        };
      } catch {
        return null;
      }
    }),
  );
  return subs.filter((s): s is Subagent => s !== null);
}

/** Task/Agent `tool_use` metadata, or null for any other assistant event. */
function agentToolInfo(
  e: SessionEvent,
): { type: string | null; description: string | null; prompt: string | null } | null {
  if (e.type !== "assistant" || (e.toolName !== "Task" && e.toolName !== "Agent")) return null;
  const input = (e.toolInput ?? {}) as Record<string, unknown>;
  return {
    type: typeof input.subagent_type === "string" ? input.subagent_type : null,
    description: typeof input.description === "string" ? input.description : null,
    prompt: typeof input.prompt === "string" ? input.prompt : null,
  };
}

function promptsMatch(a: string, b: string): boolean {
  const norm = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 100);
  const na = norm(a);
  const nb = norm(b);
  return na.length > 0 && (na === nb || na.startsWith(nb) || nb.startsWith(na));
}

/**
 * Legacy format: subagent records are interleaved into the main file with
 * `isSidechain: true`. Split them off into runs (a new run starts at each
 * root sidechain `user` record) and link each run to the spawning Task/Agent
 * call by matching its opening prompt.
 */
function splitInlineSidechains(all: SessionEvent[]): { main: SessionEvent[]; subagents: Subagent[] } {
  const main: SessionEvent[] = [];
  const runs: SessionEvent[][] = [];
  let current: SessionEvent[] | null = null;
  for (const e of all) {
    if (e.isSidechain) {
      const isRoot = e.type === "user" && (e.parentUuid === null || e.parentUuid === undefined);
      if (!current || isRoot) {
        current = [];
        runs.push(current);
      }
      current.push(e);
    } else {
      current = null;
      main.push(e);
    }
  }

  const agentCalls = main
    .map((e) => ({ e, info: agentToolInfo(e) }))
    .filter((x): x is { e: SessionEvent; info: NonNullable<ReturnType<typeof agentToolInfo>> } => x.info !== null);
  const used = new Set<string>();

  const subagents = runs.map((events, i): Subagent => {
    const prompt = events.find((e) => e.type === "user" && e.text)?.text ?? null;
    const match = prompt
      ? agentCalls.find(
          (c) => c.e.toolUseId && !used.has(c.e.toolUseId) && c.info.prompt && promptsMatch(prompt, c.info.prompt),
        )
      : undefined;
    if (match?.e.toolUseId) used.add(match.e.toolUseId);
    return {
      agentId: events[0]?.uuid ?? `inline-${i}`,
      agentType: match?.info.type ?? null,
      description: match?.info.description ?? null,
      toolUseId: match?.e.toolUseId ?? null,
      spawnDepth: match ? 1 : null,
      events,
      truncated: false,
      source: "inline",
    };
  });

  return { main, subagents };
}

export async function readSession(
  projectName: string,
  sessionId: string,
): Promise<{ events: SessionEvent[]; truncated: boolean; subagents: Subagent[] }> {
  if (!SAFE_ID.test(projectName) || !SAFE_ID.test(sessionId)) {
    throw new Error("invalid path");
  }
  const file = path.join(projectsDir, projectName, `${sessionId}.jsonl`);
  const [data, fileSubagents] = await Promise.all([
    fs.readFile(file, "utf8"),
    readSplitSubagents(projectName, sessionId),
  ]);
  const lines = data.split("\n").filter(Boolean);
  const truncated = lines.length > MAX_EVENTS;
  const parsed = parseLines(lines.slice(-MAX_EVENTS));
  const { main, subagents: inlineSubagents } = splitInlineSidechains(parsed);
  const subagents = [...fileSubagents, ...inlineSubagents].sort(
    (a, b) => firstTimestamp(a.events) - firstTimestamp(b.events),
  );
  return { events: main, truncated, subagents };
}

export function firstUserPromptOf(events: SessionEvent[]): string | null {
  for (const e of events) {
    if (e.type === "user" && e.text) return e.text.slice(0, 200);
  }
  return null;
}
