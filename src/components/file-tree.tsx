"use client";

import path from "path";
import { useEffect, useState, useMemo, type ReactNode } from "react";
import { BookOpen, ChevronDown, ChevronRight, FolderGit2, Settings } from "lucide-react";
import { Separator } from "@/components/ui/separator";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CatalogIcon, CatalogBadgeDot } from "@/components/ui/catalog-icon";
import { cn } from "@/lib/utils";
import { BADGE_STYLES, badgeKeyFor, type CatalogNode, type CatalogScope } from "@/lib/claude-catalog";
import {
  buildCatalogIndex,
  candidatesFor,
  ghostItem,
  ghostPathFor,
  mergeAndSort,
  type TreeItem,
} from "@/lib/catalog-tree";
import type { TreeEntry } from "@/lib/tree";
import type { ProjectRootInfo, ProjectRootListing } from "@/lib/project-scope";

const SPECIAL_PANE_DIRS = new Set([
  "memory",
  "agents",
  "skills",
  "commands",
  "hooks",
  "plans",
  "teams",
  "projects",
  "todos",
  "tasks",
  "plugins",
  "jobs",
]);

export const HIGHLIGHTED_ROOT = new Set([
  ...SPECIAL_PANE_DIRS,
  "CLAUDE.md",
  "settings.json",
  "history.jsonl",
  "stats-cache.json",
]);

export type TreeMode = "highlights" | "raw";

/** Badge dot for a catalog-known (or ghost) entry, honoring "Claude writes" > commit status. */
function BadgeDot({ node }: { node: CatalogNode }) {
  const key = badgeKeyFor(node);
  if (!key) return null;
  const style = BADGE_STYLES[key];
  return <CatalogBadgeDot cssVar={style.cssVar} title={style.label} />;
}

type TreeNodeProps = {
  entry: TreeItem;
  depth: number;
  selected: string | null;
  onSelect: (path: string, isDir: boolean) => void;
  explain: boolean;
  catalogIndex: Map<string, CatalogNode>;
  /** Extra ghost items to fold into this folder's children once they load. */
  ghostChildrenFor?: (entry: TreeEntry, children: TreeEntry[]) => TreeItem[];
};

function TreeNode({
  entry,
  depth,
  selected,
  onSelect,
  explain,
  catalogIndex,
  ghostChildrenFor,
}: TreeNodeProps) {
  const [open, setOpen] = useState(false);
  const [children, setChildren] = useState<TreeEntry[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isGhost = !!entry.ghostNode;
  const catalog = isGhost ? entry.ghostNode : explain ? catalogIndex.get(entry.path) : undefined;

  const isSpecialPaneDir =
    depth === 1 && entry.isDir && SPECIAL_PANE_DIRS.has(entry.name);
  // Ghosts aren't on disk, so they never expand — clicking one opens its panel.
  const expandable = entry.isDir && !isSpecialPaneDir && !isGhost;

  useEffect(() => {
    if (!open || !expandable || children !== null || loading) return;
    setLoading(true);
    fetch(`/api/tree?path=${encodeURIComponent(entry.path)}`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || "failed");
        setChildren(j.entries as TreeEntry[]);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [open, expandable, entry.path, children, loading]);

  const items = useMemo<TreeItem[]>(() => {
    if (!children) return [];
    const ghosts = explain && ghostChildrenFor ? ghostChildrenFor(entry, children) : [];
    return ghosts.length ? mergeAndSort(children, ghosts) : children;
  }, [children, explain, ghostChildrenFor, entry]);

  const isSelected =
    selected === entry.path ||
    (isSpecialPaneDir && !!selected?.startsWith(entry.path + "/"));

  return (
    <div>
      <button
        type="button"
        onClick={() => {
          if (expandable) setOpen((o) => !o);
          onSelect(entry.path, entry.isDir);
        }}
        className={cn(
          "w-full flex items-center gap-1 py-2 md:py-1 pr-2 text-xs text-left transition-colors",
          isSelected
            ? "bg-muted text-foreground"
            : "text-muted-foreground hover:text-foreground",
          isGhost && "opacity-55",
        )}
        style={{ paddingLeft: `${depth * 12 + 4}px` }}
      >
        <span className="w-3 shrink-0">
          {expandable ? (
            <ChevronRight
              className={cn("size-3 transition-transform", open && "rotate-90")}
            />
          ) : null}
        </span>
        {catalog && (
          <span className="flex shrink-0 items-center">
            <CatalogIcon icon={catalog.icon} color={catalog.color} ghost={isGhost} />
          </span>
        )}
        <span className={cn("truncate font-mono flex-1", entry.isDir && "font-semibold")}>
          {entry.name}
          {entry.isDir && "/"}
          {entry.isSymlink && " ↪"}
        </span>
        {catalog && <BadgeDot node={catalog} />}
        {entry.count !== undefined && (
          <span className="text-[10px] text-muted-foreground tabular-nums shrink-0">
            {entry.count}
          </span>
        )}
      </button>
      {open && expandable && (
        <div>
          {loading && (
            <div
              className="text-[11px] text-muted-foreground py-0.5"
              style={{ paddingLeft: `${(depth + 1) * 12 + 4}px` }}
            >
              loading…
            </div>
          )}
          {error && (
            <div
              className="text-[11px] text-destructive py-0.5"
              style={{ paddingLeft: `${(depth + 1) * 12 + 4}px` }}
            >
              {error}
            </div>
          )}
          {items.map((c) => (
            <TreeNode
              key={c.path}
              entry={c}
              depth={depth + 1}
              selected={selected}
              onSelect={onSelect}
              explain={explain}
              catalogIndex={catalogIndex}
              ghostChildrenFor={ghostChildrenFor}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function ScopeTab({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex-1 rounded px-2 py-1 text-[11px] font-medium transition-colors",
        active
          ? "bg-muted text-foreground font-semibold"
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

function ProjectPicker({
  projects,
  activeName,
  onChange,
}: {
  projects: ProjectRootInfo[];
  activeName: string;
  onChange: (name: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const active = projects.find((p) => p.name === activeName) ?? projects[0] ?? null;
  if (projects.length === 0) {
    return (
      <div className="px-1 py-1 text-[11px] text-muted-foreground">
        No projects found in ~/.claude/projects.
      </div>
    );
  }
  return (
    <div className="relative min-w-0 flex-1">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-1 rounded border px-2 py-1 text-[11px] transition-colors hover:bg-muted"
      >
        <FolderGit2 className="size-3 shrink-0 text-muted-foreground" />
        <span className="truncate font-medium">{active?.label ?? "select project"}</span>
        <ChevronDown className={cn("ml-auto size-3 shrink-0 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute inset-x-0 top-full z-50 mt-1 max-h-72 overflow-y-auto rounded-md border bg-popover p-1 shadow-md ring-1 ring-foreground/10">
            {projects.map((p) => (
              <button
                key={p.name}
                type="button"
                onClick={() => {
                  onChange(p.name);
                  setOpen(false);
                }}
                className={cn(
                  "block w-full rounded px-2 py-1 text-left transition-colors hover:bg-muted",
                  p.name === active?.name && "bg-muted",
                )}
              >
                <div className="truncate text-xs font-medium">{p.label}</div>
                <div className="truncate font-mono text-[10px] text-muted-foreground">{p.decodedPath}</div>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Settings menu for the tree's secondary view controls — the highlights/raw
 * filter and Explain mode — folded behind a single gear so the toolbar stays
 * one row. onSelect is prevented on the toggles so the menu stays open while
 * you flip several at once. The gear tints when Explain is on, preserving the
 * at-a-glance "this is active" signal the standalone book button used to give.
 */
type ViewSettingsProps = {
  scope: CatalogScope;
  mode: TreeMode;
  onModeChange: (m: TreeMode) => void;
  explain: boolean;
  onExplainChange: (v: boolean) => void;
};

function ViewSettingsContent({
  scope,
  mode,
  onModeChange,
  explain,
  onExplainChange,
  align = "end",
}: ViewSettingsProps & { align?: "start" | "end" }) {
  return (
    <DropdownMenuContent align={align} className="w-52">
      {scope === "global" && (
        <>
          <DropdownMenuLabel>View</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={mode}
            onValueChange={(v) => onModeChange(v as TreeMode)}
          >
            <DropdownMenuRadioItem value="highlights" onSelect={(e) => e.preventDefault()}>
              Highlights
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="raw" onSelect={(e) => e.preventDefault()}>
              Raw
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
        </>
      )}
      <DropdownMenuCheckboxItem
        checked={explain}
        onCheckedChange={onExplainChange}
        onSelect={(e) => e.preventDefault()}
      >
        <BookOpen className="size-3.5" />
        Explain mode
      </DropdownMenuCheckboxItem>
      <p className="px-2 pt-0.5 pb-1 text-[11px] leading-snug text-muted-foreground">
        Annotate files and show what could live here.
      </p>
    </DropdownMenuContent>
  );
}

function ViewSettingsMenu(props: ViewSettingsProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          title="View settings"
          aria-label="View settings"
          className={cn(
            "flex size-6 shrink-0 items-center justify-center rounded transition-colors",
            "text-muted-foreground hover:bg-muted hover:text-foreground",
            "data-[state=open]:bg-muted data-[state=open]:text-foreground",
          )}
        >
          <Settings className="size-3.5" />
        </button>
      </DropdownMenuTrigger>
      <ViewSettingsContent {...props} />
    </DropdownMenu>
  );
}

/**
 * The "+N hidden" hint shown beside `~/.claude/`. Clicking it opens the same
 * view-settings menu so people can flip to Raw and see everything.
 */
function HiddenCountMenu({ count, ...props }: ViewSettingsProps & { count: number }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          title={`${count} more hidden — open view settings`}
          className={cn(
            "shrink-0 rounded px-1 text-[11px] tabular-nums transition-colors",
            "text-muted-foreground hover:text-foreground hover:underline",
            "data-[state=open]:text-foreground",
          )}
        >
          +{count} hidden
        </button>
      </DropdownMenuTrigger>
      <ViewSettingsContent align="start" {...props} />
    </DropdownMenu>
  );
}

export function FileTree({
  rootPath,
  rootEntries,
  selected,
  onSelect,
  mode,
  onModeChange,
  explain,
  onExplainChange,
  scope,
  onScopeChange,
  projects,
  activeProject,
  onActiveProjectChange,
}: {
  rootPath: string;
  rootEntries: TreeEntry[];
  selected: string | null;
  onSelect: (path: string, isDir: boolean) => void;
  mode: TreeMode;
  onModeChange: (m: TreeMode) => void;
  explain: boolean;
  onExplainChange: (v: boolean) => void;
  scope: CatalogScope;
  onScopeChange: (s: CatalogScope) => void;
  projects: ProjectRootInfo[];
  activeProject: string;
  onActiveProjectChange: (name: string) => void;
}) {
  const activeName = activeProject && projects.some((p) => p.name === activeProject)
    ? activeProject
    : projects[0]?.name ?? "";

  // Project scope fetches its curated root (root files + .claude/) on demand.
  const [listing, setListing] = useState<ProjectRootListing | null>(null);
  const [listErr, setListErr] = useState<string | null>(null);
  useEffect(() => {
    if (scope !== "project" || !activeName) {
      setListing(null);
      return;
    }
    let cancelled = false;
    setListing(null);
    setListErr(null);
    fetch(`/api/project-root?name=${encodeURIComponent(activeName)}`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || "failed");
        if (!cancelled) setListing(j as ProjectRootListing);
      })
      .catch((e) => !cancelled && setListErr(e.message));
    return () => {
      cancelled = true;
    };
  }, [scope, activeName]);

  const projectRoot = listing?.rootPath;

  const catalogIndex = useMemo(
    () => (explain ? buildCatalogIndex(scope, { claudeDir: rootPath, projectRoot }) : new Map<string, CatalogNode>()),
    [explain, scope, rootPath, projectRoot],
  );

  const catalogNames = useMemo(
    () => new Set(candidatesFor(scope, "root").map((n) => n.name)),
    [scope],
  );

  // Ghosts for a project's `.claude/` children, injected once they load.
  const ghostDotClaudeChildren = useMemo(() => {
    if (scope !== "project" || !projectRoot) return undefined;
    const dotClaudePath = path.join(projectRoot, ".claude");
    return (entry: TreeEntry, children: TreeEntry[]): TreeItem[] => {
      if (entry.path !== dotClaudePath) return [];
      const present = new Set(children.map((c) => c.name));
      return candidatesFor("project", "dot-claude")
        .filter((n) => !present.has(n.name))
        .map((n) => ghostItem(n, ghostPathFor(rootPath, "project", n.id)));
    };
  }, [scope, projectRoot, rootPath]);

  // Global-scope root list: mode filter, plus catalog entries stay visible in
  // Explain mode, plus ghosts for missing catalog entries.
  const globalItems = useMemo<TreeItem[]>(() => {
    const present = new Set(rootEntries.map((e) => e.name));
    const visible =
      mode === "highlights"
        ? rootEntries.filter((e) => HIGHLIGHTED_ROOT.has(e.name) || (explain && catalogNames.has(e.name)))
        : rootEntries;
    if (!explain) return visible;
    const ghosts = candidatesFor("global", "root")
      .filter((n) => !present.has(n.name))
      .map((n) => ghostItem(n, ghostPathFor(rootPath, "global", n.id)));
    return ghosts.length ? mergeAndSort(visible, ghosts) : visible;
  }, [rootEntries, mode, explain, catalogNames, rootPath]);

  const projectItems = useMemo<TreeItem[]>(() => {
    if (!listing) return [];
    if (!explain) return listing.entries;
    const present = new Set(listing.entries.map((e) => e.name));
    const ghosts = candidatesFor("project", "root")
      .filter((n) => !present.has(n.name))
      .map((n) => ghostItem(n, ghostPathFor(rootPath, "project", n.id)));
    return ghosts.length ? mergeAndSort(listing.entries, ghosts) : listing.entries;
  }, [listing, explain, rootPath]);

  const hiddenCount =
    scope === "global" && mode === "highlights"
      ? rootEntries.length - rootEntries.filter((e) => HIGHLIGHTED_ROOT.has(e.name) || (explain && catalogNames.has(e.name))).length
      : 0;

  return (
    <div className="flex h-full flex-col min-h-0">
      <div className="flex items-center gap-1 px-2 py-1.5 shrink-0">
        <div className="flex flex-1 gap-0.5">
          <ScopeTab active={scope === "global"} onClick={() => onScopeChange("global")}>
            Global
          </ScopeTab>
          <ScopeTab active={scope === "project"} onClick={() => onScopeChange("project")}>
            Project
          </ScopeTab>
        </div>
        <ViewSettingsMenu
          scope={scope}
          mode={mode}
          onModeChange={onModeChange}
          explain={explain}
          onExplainChange={onExplainChange}
        />
      </div>

      {scope === "project" && (
        <div className="flex items-center gap-1 px-3 pb-1.5 shrink-0">
          <ProjectPicker projects={projects} activeName={activeName} onChange={onActiveProjectChange} />
        </div>
      )}

      <Separator />

      <div className="flex-1 min-h-0 overflow-y-auto py-1">
        {scope === "global" ? (
          <>
            <div
              className={cn(
                "w-full flex items-center gap-1.5 px-3 py-2 md:py-1 text-xs",
                selected === rootPath && "bg-muted",
              )}
            >
              <button
                type="button"
                onClick={() => onSelect(rootPath, true)}
                className={cn(
                  "flex min-w-0 items-center gap-1 text-left transition-colors",
                  selected === rootPath
                    ? "text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <span className="font-mono font-semibold truncate">~/.claude/</span>
              </button>
              {mode === "highlights" && hiddenCount > 0 && (
                <HiddenCountMenu
                  count={hiddenCount}
                  scope={scope}
                  mode={mode}
                  onModeChange={onModeChange}
                  explain={explain}
                  onExplainChange={onExplainChange}
                />
              )}
            </div>
            {globalItems.map((e) => (
              <TreeNode
                key={e.path}
                entry={e}
                depth={1}
                selected={selected}
                onSelect={onSelect}
                explain={explain}
                catalogIndex={catalogIndex}
              />
            ))}
          </>
        ) : listErr ? (
          <div className="px-3 py-3 text-xs text-destructive">{listErr}</div>
        ) : !listing ? (
          <div className="px-3 py-3 text-xs text-muted-foreground">
            {projects.length === 0 ? "No projects found." : "loading…"}
          </div>
        ) : (
          <>
            <button
              type="button"
              onClick={() => onSelect(listing.rootPath, true)}
              className={cn(
                "w-full flex items-center gap-1 px-3 py-2 md:py-1 text-left text-xs transition-colors",
                selected === listing.rootPath
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
              title={listing.rootPath}
            >
              <span className="truncate font-mono font-semibold">{listing.label}/</span>
            </button>
            {projectItems.length === 0 ? (
              <div className="px-3 py-2 text-[11px] text-muted-foreground">
                No Claude Code files here yet.{" "}
                {!explain && "Turn on Explain mode to see what could live here."}
              </div>
            ) : (
              projectItems.map((e) => (
                <TreeNode
                  key={e.path}
                  entry={e}
                  depth={1}
                  selected={selected}
                  onSelect={onSelect}
                  explain={explain}
                  catalogIndex={catalogIndex}
                  ghostChildrenFor={ghostDotClaudeChildren}
                />
              ))
            )}
          </>
        )}
      </div>
    </div>
  );
}
