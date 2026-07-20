import { promises as fs } from "fs";
import path from "path";
import { claudeDir } from "./claude-paths";

export type MemoryType = "user" | "feedback" | "project" | "reference" | "index" | "unknown";

export type MemoryEntry = {
  file: string;
  name: string;
  description: string;
  type: MemoryType;
  body: string;
  /** "" for global memory; decoded project path for per-project memory. */
  scope: string;
  /** Absolute path on disk (for editor links). */
  filePath: string;
};

export type MemoryData = {
  index: string | null;
  entries: MemoryEntry[];
};

const memoryDir = path.join(claudeDir, "memory");
const projectsDir = path.join(claudeDir, "projects");

function decodeProjectName(name: string): string {
  if (name === "-") return "/";
  return name.startsWith("-") ? name.replace(/^-/, "/").replace(/-/g, "/") : name;
}

export function parseFrontmatter(raw: string): {
  fields: Record<string, string>;
  body: string;
} {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { fields: {}, body: raw };
  const fields: Record<string, string> = {};
  const lines = match[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const inline = m[2].trim();
    if (inline === "|" || inline === ">") {
      const blockLines: string[] = [];
      let indent = -1;
      while (i + 1 < lines.length) {
        const next = lines[i + 1];
        if (next.trim() === "") {
          blockLines.push("");
          i++;
          continue;
        }
        const lead = next.match(/^(\s+)/)?.[1].length ?? 0;
        if (lead === 0) break;
        if (indent === -1) indent = lead;
        blockLines.push(next.slice(Math.min(indent, lead)));
        i++;
      }
      const joiner = inline === ">" ? " " : "\n";
      fields[key] = blockLines.join(joiner).replace(/\s+$/, "");
    } else {
      fields[key] = inline;
    }
  }
  return { fields, body: match[2].replace(/^\r?\n/, "") };
}

function asType(v: string | undefined): MemoryType {
  if (v === "user" || v === "feedback" || v === "project" || v === "reference") return v;
  return "unknown";
}

async function readMemoryDir(
  dir: string,
  scope: string,
  onIndex?: (raw: string) => void,
): Promise<MemoryEntry[]> {
  let names: string[] = [];
  try {
    names = await fs.readdir(dir);
  } catch {
    return [];
  }
  const reads = await Promise.all(
    names
      .filter((n) => n.endsWith(".md"))
      .map(async (file) => {
        try {
          const filePath = path.join(dir, file);
          const raw = await fs.readFile(filePath, "utf8");
          if (file === "MEMORY.md") {
            if (onIndex) {
              onIndex(raw);
              return null;
            }
            // per-project index — keep it as a browsable entry
            return {
              file,
              name: "MEMORY.md",
              description: "Index",
              type: "index" as const,
              body: raw,
              scope,
              filePath,
            } satisfies MemoryEntry;
          }
          const { fields, body } = parseFrontmatter(raw);
          return {
            file,
            name: fields.name ?? file.replace(/\.md$/, ""),
            description: fields.description ?? "",
            type: asType(fields.type),
            body,
            scope,
            filePath,
          } satisfies MemoryEntry;
        } catch {
          return null;
        }
      }),
  );
  const entries = reads.filter((e): e is MemoryEntry => e !== null);
  entries.sort((a, b) => {
    if (a.type === "index" !== (b.type === "index")) return a.type === "index" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return entries;
}

export async function readMemory(): Promise<MemoryData> {
  let index: string | null = null;
  const globalEntries = await readMemoryDir(memoryDir, "", (raw) => {
    index = raw;
  });

  // Per-project auto-memory: ~/.claude/projects/<project>/memory/*.md
  let projectNames: string[] = [];
  try {
    projectNames = await fs.readdir(projectsDir);
  } catch {
    // projects dir missing
  }
  const projectGroups = await Promise.all(
    projectNames.map(async (name) => {
      const dir = path.join(projectsDir, name, "memory");
      try {
        const stat = await fs.stat(dir);
        if (!stat.isDirectory()) return [];
      } catch {
        return [];
      }
      return readMemoryDir(dir, decodeProjectName(name));
    }),
  );
  const projectEntries = projectGroups
    .filter((g) => g.length > 0)
    .sort((a, b) => a[0].scope.localeCompare(b[0].scope))
    .flat();

  return { index, entries: [...globalEntries, ...projectEntries] };
}
