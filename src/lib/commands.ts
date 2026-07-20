import { promises as fs } from "fs";
import path from "path";
import { claudeDir } from "./claude-paths";
import { parseFrontmatter } from "./memory";

const commandsDir = path.join(claudeDir, "commands");

export type CommandEntry = {
  file: string;
  /** Slash-command name derived from the filename, e.g. "edit" → /edit. */
  name: string;
  description: string;
  allowedTools: string;
  argumentHint: string;
  body: string;
};

export type CommandsData = {
  entries: CommandEntry[];
};

export async function readCommands(): Promise<CommandsData> {
  let names: string[] = [];
  try {
    names = await fs.readdir(commandsDir);
  } catch {
    return { entries: [] };
  }
  const reads = await Promise.all(
    names
      .filter((n) => n.endsWith(".md"))
      .map(async (file) => {
        try {
          const raw = await fs.readFile(path.join(commandsDir, file), "utf8");
          const { fields, body } = parseFrontmatter(raw);
          return {
            file,
            name: file.replace(/\.md$/, ""),
            description: fields.description ?? "",
            allowedTools: fields["allowed-tools"] ?? "",
            argumentHint: fields["argument-hint"] ?? "",
            body,
          } satisfies CommandEntry;
        } catch {
          return null;
        }
      }),
  );
  const entries = reads.filter((e): e is CommandEntry => e !== null);
  entries.sort((a, b) => a.name.localeCompare(b.name));
  return { entries };
}
