import { promises as fs } from "fs";
import path from "path";
import { claudeDir } from "./claude-paths";

const statsFile = path.join(claudeDir, "stats-cache.json");

export type DailyActivity = {
  date: string;
  messageCount: number;
  sessionCount: number;
  toolCallCount: number;
};

export type DailyModelTokens = {
  date: string;
  tokensByModel: Record<string, number>;
};

export type ModelUsage = {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
};

export type StatsData = {
  lastComputedDate: string;
  firstSessionDate: string;
  totalSessions: number;
  totalMessages: number;
  dailyActivity: DailyActivity[];
  dailyModelTokens: DailyModelTokens[];
  /** Keys "0"–"23" → prompt counts by local hour. */
  hourCounts: Record<string, number>;
  modelUsage: ModelUsage[];
  longestSession: {
    sessionId: string;
    durationMs: number;
    messageCount: number;
    timestamp: string;
  } | null;
};

function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

export async function readStats(): Promise<StatsData | null> {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(await fs.readFile(statsFile, "utf8"));
  } catch {
    return null;
  }

  const dailyActivity = (Array.isArray(parsed.dailyActivity) ? parsed.dailyActivity : [])
    .filter((d): d is Record<string, unknown> => d !== null && typeof d === "object")
    .map((d) => ({
      date: str(d.date),
      messageCount: num(d.messageCount),
      sessionCount: num(d.sessionCount),
      toolCallCount: num(d.toolCallCount),
    }))
    .filter((d) => d.date)
    .sort((a, b) => a.date.localeCompare(b.date));

  const dailyModelTokens = (Array.isArray(parsed.dailyModelTokens) ? parsed.dailyModelTokens : [])
    .filter((d): d is Record<string, unknown> => d !== null && typeof d === "object")
    .map((d) => {
      const tokensByModel: Record<string, number> = {};
      if (d.tokensByModel && typeof d.tokensByModel === "object") {
        for (const [k, v] of Object.entries(d.tokensByModel as Record<string, unknown>)) {
          tokensByModel[k] = num(v);
        }
      }
      return { date: str(d.date), tokensByModel };
    })
    .filter((d) => d.date)
    .sort((a, b) => a.date.localeCompare(b.date));

  const hourCounts: Record<string, number> = {};
  if (parsed.hourCounts && typeof parsed.hourCounts === "object") {
    for (const [k, v] of Object.entries(parsed.hourCounts as Record<string, unknown>)) {
      hourCounts[k] = num(v);
    }
  }

  const modelUsage: ModelUsage[] = [];
  if (parsed.modelUsage && typeof parsed.modelUsage === "object") {
    for (const [model, v] of Object.entries(parsed.modelUsage as Record<string, unknown>)) {
      if (!v || typeof v !== "object") continue;
      const u = v as Record<string, unknown>;
      modelUsage.push({
        model,
        inputTokens: num(u.inputTokens),
        outputTokens: num(u.outputTokens),
        cacheReadInputTokens: num(u.cacheReadInputTokens),
        cacheCreationInputTokens: num(u.cacheCreationInputTokens),
      });
    }
    modelUsage.sort((a, b) => b.outputTokens - a.outputTokens);
  }

  const ls = parsed.longestSession as Record<string, unknown> | undefined;
  const longestSession =
    ls && typeof ls === "object"
      ? {
          sessionId: str(ls.sessionId),
          durationMs: num(ls.duration),
          messageCount: num(ls.messageCount),
          timestamp: str(ls.timestamp),
        }
      : null;

  return {
    lastComputedDate: str(parsed.lastComputedDate),
    firstSessionDate: str(parsed.firstSessionDate),
    totalSessions: num(parsed.totalSessions),
    totalMessages: num(parsed.totalMessages),
    dailyActivity,
    dailyModelTokens,
    hourCounts,
    modelUsage,
    longestSession,
  };
}
