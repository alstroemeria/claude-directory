import { promises as fs } from "fs";
import path from "path";
import { claudeDir } from "./claude-paths";
import { isAllowedProjectPath } from "./project-scope";

export type TreeEntry = {
  name: string;
  path: string;
  isDir: boolean;
  isSymlink: boolean;
  size: number;
  mtime: number;
  count?: number;
};

function isUnder(root: string, absPath: string): boolean {
  const rel = path.relative(root, absPath);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export function isInsideClaude(absPath: string): boolean {
  return isUnder(claudeDir, absPath);
}

// realpath(~/.claude), resolved once. Used to prefix-check *resolved* paths so
// the symlink guard doesn't false-reject when the home itself sits behind a
// symlink (e.g. /Users vs /private/var on macOS, or a symlinked $HOME).
let realClaudeDirPromise: Promise<string> | undefined;
function realClaudeDir(): Promise<string> {
  realClaudeDirPromise ??= fs.realpath(claudeDir).catch(() => claudeDir);
  return realClaudeDirPromise;
}

/**
 * The single read guard shared by /api/tree and /api/file. Fast path: anything
 * inside ~/.claude. Otherwise it must be an allowed project path (a project's
 * `.claude/` subtree or one of its whitelisted root files), resolved and
 * prefix-checked server-side against the projects on disk.
 *
 * Both checks run twice: once on the literal path (rejects `../` traversal and
 * absolute outside paths up front) and once on its `realpath`. The second pass
 * is what stops a *symlink* that lives inside an allowed root but resolves
 * outside it — `fs.open`/`fs.stat`/`readdir` follow symlinks, so without it a
 * link under ~/.claude pointing at, say, ~/.ssh would be readable.
 */
export async function assertReadable(absPath: string): Promise<void> {
  if (!isInsideClaude(absPath) && !(await isAllowedProjectPath(absPath))) {
    throw new Error("path is outside allowed roots");
  }
  let real: string;
  try {
    real = await fs.realpath(absPath);
  } catch {
    // Doesn't exist yet — nothing to follow; the caller's stat/open surfaces
    // the ENOENT, which apiError() maps to 404.
    return;
  }
  if (real === absPath) return; // no symlink anywhere in the chain
  if (isUnder(await realClaudeDir(), real)) return;
  if (await isAllowedProjectPath(real)) return;
  throw new Error("path is outside allowed roots");
}

async function countEntries(dir: string): Promise<number | undefined> {
  try {
    const names = await fs.readdir(dir);
    return names.filter((n) => !n.startsWith(".")).length;
  } catch {
    return undefined;
  }
}

export async function listDir(absPath: string): Promise<TreeEntry[]> {
  await assertReadable(absPath);
  const names = await fs.readdir(absPath);
  const entries = await Promise.all(
    names.map(async (name) => {
      const child = path.join(absPath, name);
      try {
        const lst = await fs.lstat(child);
        const isSymlink = lst.isSymbolicLink();
        const st = isSymlink ? await fs.stat(child).catch(() => lst) : lst;
        const isDir = st.isDirectory();
        const entry: TreeEntry = {
          name,
          path: child,
          isDir,
          isSymlink,
          size: st.size,
          mtime: st.mtimeMs,
        };
        if (isDir) {
          const count = await countEntries(child);
          if (count !== undefined) entry.count = count;
        }
        return entry;
      } catch {
        return null;
      }
    }),
  );
  return entries
    .filter((e): e is TreeEntry => e !== null)
    .sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
}

const MAX_FILE_BYTES = 2 * 1024 * 1024;

export type FileRead = {
  path: string;
  size: number;
  truncated: boolean;
  content: string;
  binary: boolean;
};

export async function readFileText(absPath: string): Promise<FileRead> {
  await assertReadable(absPath);
  const st = await fs.stat(absPath);
  if (!st.isFile()) {
    throw new Error("not a file");
  }
  const truncated = st.size > MAX_FILE_BYTES;
  const fh = await fs.open(absPath, "r");
  try {
    const len = Math.min(st.size, MAX_FILE_BYTES);
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, 0);
    const sample = buf.subarray(0, Math.min(len, 4096));
    const binary = sample.includes(0);
    return {
      path: absPath,
      size: st.size,
      truncated,
      content: binary ? "" : buf.toString("utf8"),
      binary,
    };
  } finally {
    await fh.close();
  }
}
