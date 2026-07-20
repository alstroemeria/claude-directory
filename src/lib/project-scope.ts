import { promises as fs } from "fs";
import path from "path";
import { claudeDir } from "./claude-paths";
import { decodeProjectName } from "./sessions";
import type { TreeEntry } from "./tree";

/**
 * Project scope lets the read-only viewer reach outside ~/.claude into the
 * repositories you've used Claude Code in — but only the parts that belong to
 * Claude Code. The allowlist below is built server-side from the projects
 * recorded under ~/.claude/projects; a client-supplied root is never trusted.
 */

const projectsDir = path.join(claudeDir, "projects");

/** The only project-root files we expose, alongside the whole `.claude/` subtree. */
export const PROJECT_ROOT_FILES = [
  "CLAUDE.md",
  "CLAUDE.local.md",
  ".mcp.json",
  ".worktreeinclude",
];

export type ProjectRoot = {
  /** Encoded directory name under ~/.claude/projects. */
  name: string;
  /** Resolved absolute repository root. */
  rootPath: string;
  /** Recency of the newest session, for default selection + sorting. */
  mtimeMs: number;
};

/** Read the newest session's `cwd` to recover the project's real absolute root. */
async function realRootFromSessions(dir: string, fallback: string): Promise<string> {
  let files: string[] = [];
  try {
    files = await fs.readdir(dir);
  } catch {
    return fallback;
  }
  const jsonl = await Promise.all(
    files
      .filter((f) => f.endsWith(".jsonl"))
      .map(async (f) => {
        try {
          const st = await fs.stat(path.join(dir, f));
          return { file: path.join(dir, f), mtimeMs: st.mtimeMs };
        } catch {
          return null;
        }
      }),
  );
  const newest = jsonl
    .filter((x): x is { file: string; mtimeMs: number } => x !== null)
    .sort((a, b) => b.mtimeMs - a.mtimeMs)[0];
  if (!newest) return fallback;
  try {
    const handle = await fs.open(newest.file, "r");
    try {
      const buf = Buffer.alloc(64 * 1024);
      const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
      const head = buf.subarray(0, bytesRead).toString("utf8");
      for (const line of head.split("\n")) {
        if (!line.includes('"cwd"')) continue;
        try {
          const cwd = JSON.parse(line)?.cwd;
          if (typeof cwd === "string" && cwd.startsWith("/")) return cwd;
        } catch {
          // partial line at buffer boundary — skip
        }
      }
    } finally {
      await handle.close();
    }
  } catch {
    // unreadable — fall through
  }
  return fallback;
}

/** Enumerate the projects recorded under ~/.claude/projects with real roots. */
export async function readProjectRoots(): Promise<ProjectRoot[]> {
  let entries: string[] = [];
  try {
    entries = await fs.readdir(projectsDir);
  } catch {
    return [];
  }
  const roots = await Promise.all(
    entries.map(async (name): Promise<ProjectRoot | null> => {
      const dir = path.join(projectsDir, name);
      try {
        const st = await fs.stat(dir);
        if (!st.isDirectory()) return null;
        const rootPath = path.resolve(await realRootFromSessions(dir, decodeProjectName(name)));
        return { name, rootPath, mtimeMs: st.mtimeMs };
      } catch {
        return null;
      }
    }),
  );
  // De-dup by resolved root (worktrees / re-encoded names can collide), newest wins.
  const byRoot = new Map<string, ProjectRoot>();
  for (const r of roots) {
    if (!r) continue;
    const prev = byRoot.get(r.rootPath);
    if (!prev || r.mtimeMs > prev.mtimeMs) byRoot.set(r.rootPath, r);
  }
  return [...byRoot.values()].sort((a, b) => b.mtimeMs - a.mtimeMs);
}

/** True when `child` is strictly inside `parent` (proper prefix, no traversal). */
function isInsideDir(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  // A path.relative that stays inside never starts with ".." and is never
  // absolute; the empty string means child === parent. Using path.relative
  // (not startsWith) is what stops "/proj-evil" from matching "/proj".
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

// Short-lived cache so a burst of tree/file requests doesn't re-scan projects.
let cache: { roots: ProjectRoot[]; at: number } | null = null;
const CACHE_MS = 5000;

async function cachedRoots(): Promise<ProjectRoot[]> {
  const now = Date.now();
  if (cache && now - cache.at < CACHE_MS) return cache.roots;
  const roots = await readProjectRoots();
  cache = { roots, at: now };
  return roots;
}

/**
 * Is `absPath` an allowed project path? Allowed = inside some project root's
 * `.claude/` subtree, or exactly one of that root's whitelisted root files.
 * The path is resolved first so `..` segments can't smuggle it past the check.
 */
export async function isAllowedProjectPath(absPath: string): Promise<boolean> {
  const resolved = path.resolve(absPath);
  const roots = await cachedRoots();
  for (const { rootPath } of roots) {
    const dotClaude = path.join(rootPath, ".claude");
    if (resolved === dotClaude || isInsideDir(dotClaude, resolved)) return true;
    for (const file of PROJECT_ROOT_FILES) {
      if (resolved === path.join(rootPath, file)) return true;
    }
  }
  return false;
}

export type ProjectRootInfo = { name: string; rootPath: string; label: string; decodedPath: string };

/** Lightweight project list for the scope picker (no filesystem stat per file). */
export async function listProjectRoots(): Promise<ProjectRootInfo[]> {
  const roots = await cachedRoots();
  return roots.map((r) => ({
    name: r.name,
    rootPath: r.rootPath,
    label: path.basename(r.rootPath) || r.rootPath,
    decodedPath: r.rootPath,
  }));
}

export type ProjectRootListing = {
  name: string;
  rootPath: string;
  label: string;
  entries: TreeEntry[];
};

/**
 * The curated root of the project tree: whichever whitelisted root files exist,
 * plus the `.claude/` directory. The root is resolved server-side from `name`
 * (never a client path), so this can only ever surface allowed locations.
 */
export async function readProjectRootEntries(name: string): Promise<ProjectRootListing | null> {
  const roots = await cachedRoots();
  const root = roots.find((r) => r.name === name);
  if (!root) return null;
  const entries: TreeEntry[] = [];

  const dotClaude = path.join(root.rootPath, ".claude");
  try {
    const st = await fs.stat(dotClaude);
    if (st.isDirectory()) {
      let count: number | undefined;
      try {
        count = (await fs.readdir(dotClaude)).filter((n) => !n.startsWith(".")).length;
      } catch {
        count = undefined;
      }
      entries.push({
        name: ".claude",
        path: dotClaude,
        isDir: true,
        isSymlink: false,
        size: 0,
        mtime: st.mtimeMs,
        ...(count !== undefined ? { count } : {}),
      });
    }
  } catch {
    // no .claude — ghosts will offer it in Explain mode
  }

  for (const file of PROJECT_ROOT_FILES) {
    const p = path.join(root.rootPath, file);
    try {
      const st = await fs.stat(p);
      if (st.isFile()) {
        entries.push({
          name: file,
          path: p,
          isDir: false,
          isSymlink: false,
          size: st.size,
          mtime: st.mtimeMs,
        });
      }
    } catch {
      // absent — fine
    }
  }

  entries.sort((a, b) => (a.isDir !== b.isDir ? (a.isDir ? -1 : 1) : a.name.localeCompare(b.name)));
  return { name, rootPath: root.rootPath, label: path.basename(root.rootPath) || root.rootPath, entries };
}
