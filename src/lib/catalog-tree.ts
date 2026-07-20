import path from "path";
import {
  globalCatalog,
  projectCatalog,
  type CatalogNode,
  type CatalogScope,
} from "./claude-catalog";
import type { TreeEntry } from "./tree";

/**
 * Client-side glue between the on-disk tree and the vendored catalog: build a
 * path→node index (so real entries can show catalog color/badge), and compute
 * "ghost" entries for catalog nodes with no file on disk. Pure functions — no
 * filesystem, safe in the browser bundle.
 */

export const GHOST_SEGMENT = "__catalog__";

export type TreeItem = TreeEntry & { ghostNode?: CatalogNode; catalogNode?: CatalogNode };

const dotClaudeNode = projectCatalog.find((n) => n.id === "dot-claude");
const projectDotClaudeChildren = dotClaudeNode?.children ?? [];

/** Virtual absolute path for a ghost, rooted under ~/.claude so it deep-links cleanly. */
export function ghostPathFor(claudeDir: string, scope: CatalogScope, id: string): string {
  return path.join(claudeDir, GHOST_SEGMENT, scope, id);
}

/** Parse a ghost virtual path back into scope + node id, or null if it isn't one. */
export function parseGhostPath(
  claudeDir: string,
  absPath: string,
): { scope: CatalogScope; id: string } | null {
  const rel = path.relative(path.join(claudeDir, GHOST_SEGMENT), absPath);
  if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) return null;
  const [scope, id] = rel.split(path.sep);
  if ((scope === "global" || scope === "project") && id) return { scope, id };
  return null;
}

/** Map absolute path → catalog node for the active scope, so real entries can be annotated. */
export function buildCatalogIndex(
  scope: CatalogScope,
  opts: { claudeDir: string; projectRoot?: string },
): Map<string, CatalogNode> {
  const map = new Map<string, CatalogNode>();
  if (scope === "global") {
    for (const n of globalCatalog) map.set(path.join(opts.claudeDir, n.name), n);
    return map;
  }
  if (opts.projectRoot) {
    for (const n of projectCatalog) {
      if (n.id === "dot-claude") {
        map.set(path.join(opts.projectRoot, ".claude"), n);
        for (const c of n.children ?? []) map.set(path.join(opts.projectRoot, ".claude", c.name), c);
      } else {
        map.set(path.join(opts.projectRoot, n.name), n);
      }
    }
  }
  return map;
}

/** Catalog nodes eligible to appear directly under the given tree location. */
export function candidatesFor(
  scope: CatalogScope,
  where: "root" | "dot-claude",
): CatalogNode[] {
  if (scope === "global") return where === "root" ? globalCatalog : [];
  return where === "root" ? projectCatalog : projectDotClaudeChildren;
}

/** Turn a catalog node into a dimmed ghost tree item at the given virtual path. */
export function ghostItem(node: CatalogNode, ghostPath: string): TreeItem {
  return {
    name: node.name,
    path: ghostPath,
    isDir: node.type === "folder",
    isSymlink: false,
    size: 0,
    mtime: 0,
    ghostNode: node,
  };
}

/** Merge real entries with ghost items and sort dirs-first, then by name — the same order the API uses. */
export function mergeAndSort(real: TreeEntry[], ghosts: TreeItem[]): TreeItem[] {
  return [...real, ...ghosts].sort((a, b) =>
    a.isDir !== b.isDir ? (a.isDir ? -1 : 1) : a.name.localeCompare(b.name),
  );
}
