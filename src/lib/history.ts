import { promises as fs } from "fs";
import path from "path";
import { claudeDir } from "./claude-paths";

const historyFile = path.join(claudeDir, "history.jsonl");
const pasteCacheDir = path.join(claudeDir, "paste-cache");

export type PastedRef = {
  key: string;
  /** Present when the body lives in ~/.claude/paste-cache/<hash>.txt. */
  hash?: string;
  /** Present when the body is stored inline in history.jsonl (older format). */
  content?: string;
  contentTruncated?: boolean;
};

export type HistoryEntry = {
  display: string;
  timestamp: number;
  project: string;
  sessionId?: string;
  pasted: PastedRef[];
};

export type HistoryData = {
  entries: HistoryEntry[];
  total: number;
  truncated: boolean;
};

const INLINE_CAP = 10_000;

function parsePasted(pasted: unknown): PastedRef[] {
  if (!pasted || typeof pasted !== "object" || Array.isArray(pasted)) return [];
  const out: PastedRef[] = [];
  for (const [key, value] of Object.entries(pasted as Record<string, unknown>)) {
    if (!value || typeof value !== "object") {
      out.push({ key });
      continue;
    }
    const v = value as Record<string, unknown>;
    if (typeof v.contentHash === "string") {
      out.push({ key, hash: v.contentHash });
    } else if (typeof v.content === "string") {
      out.push({
        key,
        content: v.content.slice(0, INLINE_CAP),
        contentTruncated: v.content.length > INLINE_CAP,
      });
    } else {
      out.push({ key });
    }
  }
  return out;
}

export async function readHistory(limit = 500): Promise<HistoryData> {
  let raw: string;
  try {
    raw = await fs.readFile(historyFile, "utf8");
  } catch {
    return { entries: [], total: 0, truncated: false };
  }
  const lines = raw.split("\n").filter((l) => l.length > 0);
  const total = lines.length;
  const sliced = lines.slice(-limit);
  const entries: HistoryEntry[] = [];
  for (const ln of sliced) {
    try {
      const obj = JSON.parse(ln) as Record<string, unknown>;
      const display = typeof obj.display === "string" ? obj.display : "";
      const timestamp =
        typeof obj.timestamp === "number" ? obj.timestamp : 0;
      const project = typeof obj.project === "string" ? obj.project : "";
      const sessionId = typeof obj.sessionId === "string" ? obj.sessionId : undefined;
      entries.push({
        display,
        timestamp,
        project,
        sessionId,
        pasted: parsePasted(obj.pastedContents),
      });
    } catch {
      // skip malformed
    }
  }
  entries.sort((a, b) => b.timestamp - a.timestamp);
  return { entries, total, truncated: total > sliced.length };
}

const PASTE_CAP = 2 * 1024 * 1024;

export async function readPaste(
  hash: string,
): Promise<{ content: string; truncated: boolean }> {
  if (!/^[A-Za-z0-9]+$/.test(hash)) {
    throw new Error("invalid hash");
  }
  const raw = await fs.readFile(path.join(pasteCacheDir, `${hash}.txt`), "utf8");
  return {
    content: raw.slice(0, PASTE_CAP),
    truncated: raw.length > PASTE_CAP,
  };
}
