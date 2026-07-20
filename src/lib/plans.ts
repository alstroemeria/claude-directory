import { promises as fs } from "fs";
import path from "path";
import { claudeDir } from "./claude-paths";

const plansDir = path.join(claudeDir, "plans");

export type PlanMeta = {
  id: string;
  title: string;
  firstLine: string;
  mtimeMs: number;
  size: number;
};

export type PlanData = {
  id: string;
  body: string;
  mtimeMs: number;
  size: number;
};

const ID_RE = /^[A-Za-z0-9_.-]+$/;

function extractTitleAndFirstLine(body: string, fallback: string): { title: string; firstLine: string } {
  const head = body.slice(0, 2000);
  const lines = head.split(/\r?\n/);
  let title = "";
  let firstLine = "";
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#")) {
      if (!title) title = line.replace(/^#+\s*/, "").trim();
      continue;
    }
    if (!firstLine) {
      firstLine = line;
      break;
    }
  }
  return {
    title: title || fallback,
    firstLine: firstLine.slice(0, 200),
  };
}

export async function readPlans(): Promise<{ entries: PlanMeta[] }> {
  let names: string[] = [];
  try {
    names = await fs.readdir(plansDir);
  } catch {
    return { entries: [] };
  }
  const reads = await Promise.all(
    names
      .filter((n) => n.endsWith(".md"))
      .map(async (file) => {
        const id = file.replace(/\.md$/, "");
        const full = path.join(plansDir, file);
        try {
          const [stat, raw] = await Promise.all([
            fs.stat(full),
            fs.readFile(full, "utf8"),
          ]);
          const { title, firstLine } = extractTitleAndFirstLine(raw, id);
          return {
            id,
            title,
            firstLine,
            mtimeMs: stat.mtimeMs,
            size: stat.size,
          } satisfies PlanMeta;
        } catch {
          return null;
        }
      }),
  );
  const entries = reads.filter((e): e is PlanMeta => e !== null);
  entries.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return { entries };
}

export async function readPlan(id: string): Promise<PlanData> {
  if (!ID_RE.test(id)) throw new Error("invalid id");
  const file = path.join(plansDir, `${id}.md`);
  const [stat, body] = await Promise.all([fs.stat(file), fs.readFile(file, "utf8")]);
  return { id, body, mtimeMs: stat.mtimeMs, size: stat.size };
}
