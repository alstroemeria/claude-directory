import { promises as fs } from "fs";
import path from "path";
import { claudeDir } from "./claude-paths";
import { parseFrontmatter } from "./memory";

export type AgentEntry = {
  file: string;
  name: string;
  description: string;
  model?: string;
  color?: string;
  body: string;
};

export type AgentsData = {
  entries: AgentEntry[];
};

const agentsDir = path.join(claudeDir, "agents");

export async function readAgents(): Promise<AgentsData> {
  let entries: AgentEntry[] = [];
  try {
    const names = await fs.readdir(agentsDir);
    const reads = await Promise.all(
      names
        .filter((n) => n.endsWith(".md"))
        .map(async (file) => {
          try {
            const raw = await fs.readFile(path.join(agentsDir, file), "utf8");
            const { fields, body } = parseFrontmatter(raw);
            return {
              file,
              name: fields.name ?? file.replace(/\.md$/, ""),
              description: stripQuotes(fields.description ?? ""),
              model: fields.model || undefined,
              color: fields.color || undefined,
              body,
            } satisfies AgentEntry;
          } catch {
            return null; // one unreadable agent shouldn't hide the rest
          }
        }),
    );
    entries = reads.filter((e) => e !== null);
    entries.sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    // agents dir missing — return empty
  }
  return { entries };
}

function stripQuotes(s: string): string {
  if (
    (s.startsWith('"') && s.endsWith('"')) ||
    (s.startsWith("'") && s.endsWith("'"))
  ) {
    return s.slice(1, -1);
  }
  return s;
}
