import { promises as fs } from "fs";
import path from "path";
import { claudeDir } from "./claude-paths";

const jobsDir = path.join(claudeDir, "jobs");

export type JobTimelineEntry = {
  at: string;
  state: string;
  detail: string;
  text: string;
};

export type JobEntry = {
  id: string;
  name: string;
  state: string;
  detail: string;
  tempo: string;
  cwd: string;
  sessionId: string;
  tokens: number | null;
  createdAt: string;
  updatedAt: string;
  inFlight: { tasks: number; queued: number } | null;
  timeline: JobTimelineEntry[];
};

export type JobsData = {
  entries: JobEntry[];
};

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

export async function readJobs(): Promise<JobsData> {
  let names: string[] = [];
  try {
    names = await fs.readdir(jobsDir);
  } catch {
    return { entries: [] };
  }

  const entries = await Promise.all(
    names.map(async (id) => {
      const dir = path.join(jobsDir, id);
      try {
        const stat = await fs.stat(dir);
        if (!stat.isDirectory()) return null;
        const raw = await fs.readFile(path.join(dir, "state.json"), "utf8");
        const s = JSON.parse(raw) as Record<string, unknown>;
        const inFlight =
          s.inFlight && typeof s.inFlight === "object"
            ? {
                tasks: Number((s.inFlight as Record<string, unknown>).tasks ?? 0),
                queued: Number((s.inFlight as Record<string, unknown>).queued ?? 0),
              }
            : null;

        let timeline: JobTimelineEntry[] = [];
        try {
          const tl = await fs.readFile(path.join(dir, "timeline.jsonl"), "utf8");
          timeline = tl
            .split("\n")
            .filter(Boolean)
            .map((line) => {
              try {
                const e = JSON.parse(line) as Record<string, unknown>;
                return { at: str(e.at), state: str(e.state), detail: str(e.detail), text: str(e.text) };
              } catch {
                return null;
              }
            })
            .filter((e): e is JobTimelineEntry => e !== null);
        } catch {
          // no timeline
        }

        return {
          id,
          name: str(s.name),
          state: str(s.state),
          detail: str(s.detail),
          tempo: str(s.tempo),
          cwd: str(s.cwd),
          sessionId: str(s.sessionId),
          tokens: typeof s.tokens === "number" ? s.tokens : null,
          createdAt: str(s.createdAt),
          updatedAt: str(s.updatedAt),
          inFlight,
          timeline,
        } satisfies JobEntry;
      } catch {
        return null;
      }
    }),
  );

  const result = entries
    .filter((e): e is JobEntry => e !== null)
    .sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
  return { entries: result };
}
