import { promises as fs } from "fs";
import path from "path";
import { claudeDir } from "./claude-paths";

const todosDir = path.join(claudeDir, "todos");

export type TodoStatus = "pending" | "in_progress" | "completed";

export type TodoItem = {
  content: string;
  status: TodoStatus;
  activeForm: string;
};

export type TodoMeta = {
  id: string;
  sessionId: string;
  agentId: string;
  mtimeMs: number;
  size: number;
  totalCount: number;
  completedCount: number;
  firstItem: string;
};

export type TodosData = {
  entries: TodoMeta[];
};

function parseId(id: string): { sessionId: string; agentId: string } {
  const idx = id.indexOf("-agent-");
  if (idx === -1) return { sessionId: id, agentId: "" };
  return {
    sessionId: id.slice(0, idx),
    agentId: id.slice(idx + "-agent-".length),
  };
}

function asStatus(v: unknown): TodoStatus {
  if (v === "pending" || v === "in_progress" || v === "completed") return v;
  return "pending";
}

export async function readTodos(): Promise<TodosData> {
  let names: string[] = [];
  try {
    names = await fs.readdir(todosDir);
  } catch {
    return { entries: [] };
  }

  const candidates = await Promise.all(
    names
      .filter((n) => n.endsWith(".json"))
      .map(async (name) => {
        try {
          const stat = await fs.stat(path.join(todosDir, name));
          if (stat.size <= 2) return null;
          return { name, size: stat.size, mtimeMs: stat.mtimeMs };
        } catch {
          return null;
        }
      }),
  );

  const filtered = candidates.filter(
    (c): c is { name: string; size: number; mtimeMs: number } => c !== null,
  );

  const entries = await Promise.all(
    filtered.map(async (c) => {
      try {
        const raw = await fs.readFile(path.join(todosDir, c.name), "utf8");
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed) || parsed.length === 0) return null;
        const items = parsed as Array<Record<string, unknown>>;
        const totalCount = items.length;
        const completedCount = items.filter(
          (it) => asStatus(it.status) === "completed",
        ).length;
        const firstItem =
          typeof items[0]?.content === "string" ? items[0].content : "";
        const id = c.name.replace(/\.json$/, "");
        const { sessionId, agentId } = parseId(id);
        return {
          id,
          sessionId,
          agentId,
          mtimeMs: c.mtimeMs,
          size: c.size,
          totalCount,
          completedCount,
          firstItem,
        } satisfies TodoMeta;
      } catch {
        return null;
      }
    }),
  );

  const result = entries
    .filter((e): e is TodoMeta => e !== null)
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  return { entries: result };
}

export async function readTodo(
  id: string,
): Promise<{ id: string; items: TodoItem[] }> {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) {
    throw new Error("invalid id");
  }
  const file = path.join(todosDir, `${id}.json`);
  const raw = await fs.readFile(file, "utf8");
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error("invalid todo file");
  const items: TodoItem[] = (parsed as Array<Record<string, unknown>>).map(
    (it) => ({
      content: typeof it.content === "string" ? it.content : "",
      status: asStatus(it.status),
      activeForm: typeof it.activeForm === "string" ? it.activeForm : "",
    }),
  );
  return { id, items };
}
