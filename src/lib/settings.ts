import { promises as fs } from "fs";
import path from "path";
import { claudeDir } from "./claude-paths";

export type SettingsBackup = {
  file: string;
  size: number;
  mtimeMs: number;
};

export type SettingsData = {
  raw: string | null;
  parsed: Record<string, unknown> | null;
  parseError: string | null;
  mtimeMs: number | null;
  size: number | null;
  backups: SettingsBackup[];
};

const settingsPath = path.join(claudeDir, "settings.json");

export async function readSettings(): Promise<SettingsData> {
  let raw: string | null = null;
  let parsed: Record<string, unknown> | null = null;
  let parseError: string | null = null;
  let mtimeMs: number | null = null;
  let size: number | null = null;
  try {
    raw = await fs.readFile(settingsPath, "utf8");
    const stat = await fs.stat(settingsPath);
    mtimeMs = stat.mtimeMs;
    size = stat.size;
    try {
      const json = JSON.parse(raw);
      if (json && typeof json === "object" && !Array.isArray(json)) {
        parsed = json as Record<string, unknown>;
      } else {
        parseError = "settings.json is not a JSON object";
      }
    } catch (e) {
      parseError = e instanceof Error ? e.message : String(e);
    }
  } catch {
    // missing — leave nulls
  }

  let backups: SettingsBackup[] = [];
  try {
    const names = await fs.readdir(claudeDir);
    const reads = await Promise.all(
      names
        .filter((n) => n.startsWith("settings.json.bak."))
        .map(async (file) => {
          try {
            const s = await fs.stat(path.join(claudeDir, file));
            return { file, size: s.size, mtimeMs: s.mtimeMs } satisfies SettingsBackup;
          } catch {
            return null;
          }
        }),
    );
    backups = reads.filter((b): b is SettingsBackup => b !== null);
    backups.sort((a, b) => b.mtimeMs - a.mtimeMs);
  } catch {
    // ignore
  }

  return { raw, parsed, parseError, mtimeMs, size, backups };
}
