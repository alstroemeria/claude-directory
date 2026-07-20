import { promises as fs } from "fs";
import path from "path";
import { claudeDir } from "./claude-paths";

export type ClaudeMdData = {
  raw: string;
  mtimeMs: number;
  size: number;
};

const claudeMdPath = path.join(claudeDir, "CLAUDE.md");

export async function readClaudeMd(): Promise<ClaudeMdData | null> {
  try {
    const raw = await fs.readFile(claudeMdPath, "utf8");
    const stat = await fs.stat(claudeMdPath);
    return { raw, mtimeMs: stat.mtimeMs, size: stat.size };
  } catch {
    return null;
  }
}

export const claudeMdLocation = claudeMdPath;
