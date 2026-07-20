import { promises as fs } from "fs";
import path from "path";
import { claudeDir } from "./claude-paths";
import { parseFrontmatter } from "./memory";

export type SkillEntry = {
  id: string;
  name: string;
  description: string;
  body: string;
  allowedTools?: string;
  extraFiles: string[];
};

export type SkillsData = {
  entries: SkillEntry[];
};

const skillsDir = path.join(claudeDir, "skills");

export async function readSkills(): Promise<SkillsData> {
  let entries: SkillEntry[] = [];
  try {
    const names = await fs.readdir(skillsDir);
    const reads = await Promise.all(
      names.map(async (id) => {
        const dir = path.join(skillsDir, id);
        try {
          const stat = await fs.stat(dir);
          if (!stat.isDirectory()) return null;
          const skillFile = path.join(dir, "SKILL.md");
          let raw: string;
          try {
            raw = await fs.readFile(skillFile, "utf8");
          } catch {
            return null;
          }
          const { fields, body } = parseFrontmatter(raw);
          const dirEntries = await fs.readdir(dir);
          const extraFiles = dirEntries.filter((n) => n !== "SKILL.md").sort();
          const entry: SkillEntry = {
            id,
            name: fields.name ?? id,
            description: fields.description ?? "",
            body,
            extraFiles,
          };
          if (fields["allowed-tools"]) entry.allowedTools = fields["allowed-tools"];
          return entry;
        } catch {
          return null;
        }
      }),
    );
    entries = reads.filter((e): e is SkillEntry => e !== null);
    entries.sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    // skills dir missing — return empty
  }
  return { entries };
}
