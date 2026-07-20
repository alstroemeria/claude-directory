import { promises as fs } from "fs";
import path from "path";
import { claudeDir } from "./claude-paths";

export type HookConfig = {
  event: string;
  matcher: string;
  type: string;
  command: string;
  timeout?: number;
};

export type HookFile = {
  file: string;
  path: string;
  size: number;
  mtimeMs: number;
  kind: "script" | "log" | "other";
  body?: string;
  truncated?: boolean;
};

export type HooksData = {
  configured: HookConfig[];
  files: HookFile[];
};

const settingsPath = path.join(claudeDir, "settings.json");
const hooksDir = path.join(claudeDir, "hooks");

const SCRIPT_MAX = 50 * 1024;
const LOG_TAIL_LINES = 100;

async function readConfigured(): Promise<HookConfig[]> {
  try {
    const raw = await fs.readFile(settingsPath, "utf8");
    const json = JSON.parse(raw);
    const hooks = json?.hooks;
    if (!hooks || typeof hooks !== "object") return [];
    const out: HookConfig[] = [];
    for (const [event, list] of Object.entries(hooks as Record<string, unknown>)) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (!item || typeof item !== "object") continue;
        const matcher = String((item as Record<string, unknown>).matcher ?? "");
        const inner = (item as Record<string, unknown>).hooks;
        if (!Array.isArray(inner)) continue;
        for (const h of inner) {
          if (!h || typeof h !== "object") continue;
          const o = h as Record<string, unknown>;
          out.push({
            event,
            matcher,
            type: String(o.type ?? "command"),
            command: String(o.command ?? ""),
            timeout: typeof o.timeout === "number" ? o.timeout : undefined,
          });
        }
      }
    }
    return out;
  } catch {
    return [];
  }
}

function classify(file: string): "script" | "log" | "other" {
  if (file.endsWith(".sh") || file.endsWith(".bash") || file.endsWith(".zsh")) return "script";
  if (file.endsWith(".log")) return "log";
  return "other";
}

async function tailLines(filePath: string, lines: number): Promise<string> {
  const buf = await fs.readFile(filePath, "utf8");
  const all = buf.split(/\r?\n/);
  return all.slice(Math.max(0, all.length - lines)).join("\n");
}

async function readFiles(): Promise<HookFile[]> {
  let names: string[] = [];
  try {
    names = await fs.readdir(hooksDir);
  } catch {
    return [];
  }
  const reads = await Promise.all(
    names
      .filter((n) => !n.startsWith("."))
      .map(async (file) => {
        const full = path.join(hooksDir, file);
        try {
          const stat = await fs.stat(full);
          if (!stat.isFile()) return null;
          const kind = classify(file);
          let body: string | undefined;
          let truncated = false;
          if (kind === "script") {
            if (stat.size <= SCRIPT_MAX) {
              body = await fs.readFile(full, "utf8");
            } else {
              const fh = await fs.open(full, "r");
              try {
                const buffer = Buffer.alloc(SCRIPT_MAX);
                await fh.read(buffer, 0, SCRIPT_MAX, 0);
                body = buffer.toString("utf8");
                truncated = true;
              } finally {
                await fh.close();
              }
            }
          } else if (kind === "log") {
            try {
              body = await tailLines(full, LOG_TAIL_LINES);
              if (stat.size > body.length) truncated = true;
            } catch {
              body = undefined;
            }
          }
          const hf: HookFile = {
            file,
            path: full,
            size: stat.size,
            mtimeMs: stat.mtimeMs,
            kind,
            body,
            truncated,
          };
          return hf;
        } catch {
          return null;
        }
      }),
  );
  const files = reads.filter((f): f is HookFile => f !== null);
  files.sort((a, b) => a.file.localeCompare(b.file));
  return files;
}

export async function readHooks(): Promise<HooksData> {
  const [configured, files] = await Promise.all([readConfigured(), readFiles()]);
  return { configured, files };
}
