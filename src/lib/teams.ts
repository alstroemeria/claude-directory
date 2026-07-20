import { promises as fs } from "fs";
import path from "path";
import { claudeDir } from "./claude-paths";

const teamsDir = path.join(claudeDir, "teams");

export type TeamMember = {
  agentId?: string;
  name?: string;
  agentType?: string;
  model?: string;
  cwd?: string;
  joinedAt?: number;
  color?: string;
  tmuxPaneId?: string;
  backendType?: string;
  subscriptions?: unknown[];
  prompt?: string;
};

export type TeamEntry = {
  id: string;
  name: string;
  description?: string;
  createdAt?: number;
  leadAgentId?: string;
  leadSessionId?: string;
  members: TeamMember[];
  inboxesCount: number;
};

export type TeamsData = {
  entries: TeamEntry[];
};

function asString(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

function asNumber(v: unknown): number | undefined {
  return typeof v === "number" ? v : undefined;
}

function parseMember(raw: unknown): TeamMember {
  if (typeof raw !== "object" || raw === null) return {};
  const o = raw as Record<string, unknown>;
  return {
    agentId: asString(o.agentId),
    name: asString(o.name),
    agentType: asString(o.agentType),
    model: asString(o.model),
    cwd: asString(o.cwd),
    joinedAt: asNumber(o.joinedAt),
    color: asString(o.color),
    tmuxPaneId: asString(o.tmuxPaneId),
    backendType: asString(o.backendType),
    subscriptions: Array.isArray(o.subscriptions) ? o.subscriptions : undefined,
    prompt: asString(o.prompt),
  };
}

async function countInboxes(dir: string): Promise<number> {
  try {
    const entries = await fs.readdir(dir);
    return entries.filter((n) => !n.startsWith(".")).length;
  } catch {
    return 0;
  }
}

export async function readTeams(): Promise<TeamsData> {
  let names: string[] = [];
  try {
    names = await fs.readdir(teamsDir);
  } catch {
    return { entries: [] };
  }
  const reads = await Promise.all(
    names.map(async (id) => {
      const dir = path.join(teamsDir, id);
      try {
        const stat = await fs.stat(dir);
        if (!stat.isDirectory()) return null;
      } catch {
        return null;
      }

      const inboxesCount = await countInboxes(path.join(dir, "inboxes"));

      let cfg: Record<string, unknown> = {};
      try {
        const raw = await fs.readFile(path.join(dir, "config.json"), "utf8");
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          cfg = parsed as Record<string, unknown>;
        }
      } catch {
        // no config — keep defaults
      }

      const members = Array.isArray(cfg.members)
        ? (cfg.members as unknown[]).map(parseMember)
        : [];

      const entry: TeamEntry = {
        id,
        name: asString(cfg.name) ?? id,
        description: asString(cfg.description),
        createdAt: asNumber(cfg.createdAt),
        leadAgentId: asString(cfg.leadAgentId),
        leadSessionId: asString(cfg.leadSessionId),
        members,
        inboxesCount,
      };
      return entry;
    }),
  );
  const entries = reads.filter((e): e is TeamEntry => e !== null);
  entries.sort((a, b) => {
    const ta = a.createdAt ?? 0;
    const tb = b.createdAt ?? 0;
    if (ta !== tb) return tb - ta;
    return a.name.localeCompare(b.name);
  });
  return { entries };
}
