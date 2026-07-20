import { promises as fs } from "fs";
import path from "path";
import { claudeDir } from "./claude-paths";

const tasksDir = path.join(claudeDir, "tasks");

export type TaskStatus = "pending" | "in_progress" | "completed";

export type TaskItem = {
  id: string;
  subject: string;
  description: string;
  activeForm: string;
  status: TaskStatus;
  blocks: string[];
  blockedBy: string[];
};

export type TaskListMeta = {
  /** Directory name — a session id or `session-<short>`. */
  id: string;
  mtimeMs: number;
  totalCount: number;
  completedCount: number;
  inProgressCount: number;
  /** Subject of the first in-progress task, else the first task. */
  headline: string;
};

export type TasksData = {
  entries: TaskListMeta[];
};

function asStatus(v: unknown): TaskStatus {
  if (v === "pending" || v === "in_progress" || v === "completed") return v;
  return "pending";
}

function asStringArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

function parseTask(raw: string): TaskItem | null {
  try {
    const t = JSON.parse(raw) as Record<string, unknown>;
    return {
      id: typeof t.id === "string" ? t.id : "",
      subject: typeof t.subject === "string" ? t.subject : "",
      description: typeof t.description === "string" ? t.description : "",
      activeForm: typeof t.activeForm === "string" ? t.activeForm : "",
      status: asStatus(t.status),
      blocks: asStringArray(t.blocks),
      blockedBy: asStringArray(t.blockedBy),
    };
  } catch {
    return null;
  }
}

async function readTaskDir(dir: string): Promise<TaskItem[]> {
  const names = await fs.readdir(dir);
  const files = names.filter((n) => /^\d+\.json$/.test(n));
  const items = await Promise.all(
    files.map(async (n) => {
      try {
        return parseTask(await fs.readFile(path.join(dir, n), "utf8"));
      } catch {
        return null;
      }
    }),
  );
  return items
    .filter((t): t is TaskItem => t !== null)
    .sort((a, b) => Number(a.id) - Number(b.id));
}

export async function readTaskLists(): Promise<TasksData> {
  let names: string[] = [];
  try {
    names = await fs.readdir(tasksDir);
  } catch {
    return { entries: [] };
  }

  const entries = await Promise.all(
    names.map(async (name) => {
      const dir = path.join(tasksDir, name);
      try {
        const stat = await fs.stat(dir);
        if (!stat.isDirectory()) return null;
        const items = await readTaskDir(dir);
        if (items.length === 0) return null;
        const headline =
          items.find((t) => t.status === "in_progress")?.subject ||
          items[0]?.subject ||
          "";
        return {
          id: name,
          mtimeMs: stat.mtimeMs,
          totalCount: items.length,
          completedCount: items.filter((t) => t.status === "completed").length,
          inProgressCount: items.filter((t) => t.status === "in_progress").length,
          headline,
        } satisfies TaskListMeta;
      } catch {
        return null;
      }
    }),
  );

  const result = entries
    .filter((e): e is TaskListMeta => e !== null)
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
  return { entries: result };
}

export async function readTaskList(
  id: string,
): Promise<{ id: string; items: TaskItem[] }> {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) {
    throw new Error("invalid id");
  }
  const items = await readTaskDir(path.join(tasksDir, id));
  return { id, items };
}
