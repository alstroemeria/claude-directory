"use client";

import path from "path";
import { useEffect, useMemo, useRef, useState } from "react";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import type { PanelImperativeHandle } from "react-resizable-panels";
import { Menu, PanelLeftClose, Search, Settings2, X } from "lucide-react";
import {
  activeProjectAtom,
  explainModeAtom,
  mobileTopBarHiddenAtom,
  navCollapsedAtom,
  recentsAtom,
  scopeAtom,
  type RecentVisit,
  type Scope,
} from "@/store/atoms";
import { useIsMobile } from "@/hooks/use-is-mobile";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { ClaudeSpark } from "@/components/ui/claude-spark";
import { FlowerMark } from "@/components/ui/flower-mark";
import { Separator } from "@/components/ui/separator";
import { ThemeToggle } from "@/components/theme-toggle";
import { PaletteToggle } from "@/components/palette-toggle";
import { IndexStatusIndicator } from "@/components/index-status-indicator";
import { SettingsDialog } from "@/components/settings-dialog";
import { CommandPalette, NAV_ITEMS } from "@/components/command-palette";
import { FileTree, type TreeMode } from "@/components/file-tree";
import { DirView, FileView, ProjectHome } from "@/components/path-views";
import { GhostView } from "@/components/catalog-panel";
import { MemoryView } from "@/components/memory-view";
import { SessionsView } from "@/components/sessions-view";
import { SettingsView } from "@/components/settings-view";
import { ClaudeMdView } from "@/components/claude-md-view";
import { AgentsView } from "@/components/agents-view";
import { SkillsView } from "@/components/skills-view";
import { HooksView } from "@/components/hooks-view";
import { PlansView } from "@/components/plans-view";
import { TeamsView } from "@/components/teams-view";
import { TodosView } from "@/components/todos-view";
import { TasksView } from "@/components/tasks-view";
import { HistoryView } from "@/components/history-view";
import { PluginsView } from "@/components/plugins-view";
import { CommandsView } from "@/components/commands-view";
import { JobsView } from "@/components/jobs-view";
import { StatsView } from "@/components/stats-view";
import { SearchView } from "@/components/search-view";
import { SpendTicker } from "@/components/spend-ticker";
import { buildCatalogIndex, parseGhostPath } from "@/lib/catalog-tree";
import { findCatalogNode } from "@/lib/claude-catalog";
import type { TreeEntry } from "@/lib/tree";
import type { ProjectRootInfo } from "@/lib/project-scope";
import type { MemoryData } from "@/lib/memory";
import type { SessionsData } from "@/lib/sessions";
import type { SettingsData } from "@/lib/settings";
import type { ClaudeMdData } from "@/lib/claude-md";
import type { AgentsData } from "@/lib/agents";
import type { SkillsData } from "@/lib/skills";
import type { HooksData } from "@/lib/hooks";
import type { PlanMeta } from "@/lib/plans";
import type { TeamsData } from "@/lib/teams";
import type { TodosData } from "@/lib/todos";
import type { TasksData } from "@/lib/tasks";
import type { HistoryData } from "@/lib/history";
import type { PluginsData } from "@/lib/plugins";
import type { CommandsData } from "@/lib/commands";
import type { JobsData } from "@/lib/jobs";
import type { StatsData } from "@/lib/stats";

type Selection = { path: string; isDir: boolean };
type AdoptedSelection = Selection & { scope: Scope; project?: string };

function Wordmark() {
  // The logomark follows the palette: the Claude spark in the Claude palette,
  // the alstroemeria flower in the default/monochrome one. Both render; CSS
  // shows the right one per [data-palette] (globals.css). No JS and no
  // hydration flash — the palette attribute is set before paint.
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <ClaudeSpark className="logo-mark-claude size-3.5 shrink-0 text-brand" />
      <FlowerMark className="logo-mark-generic size-3.5 shrink-0 text-foreground" />
      <span className="wordmark-text truncate font-pixel text-[13px] font-medium tracking-[0.02em] text-foreground">
        Claude Directory
      </span>
    </span>
  );
}

function relToUrl(root: string, absPath: string): string {
  const rel = path.relative(root, absPath);
  const segments = rel.split(path.sep).filter(Boolean).map(encodeURIComponent);
  return "/" + segments.join("/");
}

/**
 * Turn an absolute path into a clean, home-relative slug ("work/acme/api")
 * by stripping the leading `/Users/<u>` or `/home/<u>`. Segments are URL-encoded.
 * Paths outside a home dir keep their (root-stripped) real segments.
 */
function homeRelSlug(abs: string): string {
  const stripped = abs.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "");
  return stripped.split("/").filter(Boolean).map(encodeURIComponent).join("/");
}

/**
 * Match a slug (possibly multi-segment) against the head of a decoded path. The
 * project part of a URL is a home-relative path — several segments long — so we
 * find the candidate whose slug is a prefix of the URL segments, longest wins
 * (a project nested under another still resolves to itself), and hand back the
 * unconsumed tail (the session id, or a file path under a project root).
 */
function matchBySlug<T>(
  segs: string[],
  candidates: { slug: string; ref: T }[],
): { ref: T; remaining: string[] } | null {
  let best: { ref: T; len: number } | null = null;
  for (const c of candidates) {
    const cs = c.slug.split("/").filter(Boolean).map(decodeURIComponent);
    if (cs.length === 0 || cs.length > segs.length) continue;
    if (cs.every((s, i) => s === segs[i]) && (!best || cs.length > best.len)) {
      best = { ref: c.ref, len: cs.length };
    }
  }
  return best ? { ref: best.ref, remaining: segs.slice(best.len) } : null;
}

/**
 * The URL path mirrors the selection so every view is deep-linkable — no `#`.
 * Session transcripts read `/projects/<home-rel project>/<session id>`; the
 * project's own `.claude` files (Project scope) use a `/project/<home-rel>/…`
 * sentinel; ghost catalog entries and everything else encode relative to
 * ~/.claude. `selected.path` stays the real fs path throughout — only this URL
 * representation changes — so the views and API calls are untouched.
 */
function selectionToUrl(
  claudeDir: string,
  sel: Selection,
  scope: Scope,
  activeName: string,
  projects: ProjectRootInfo[],
  sessions: SessionsData,
): string {
  if (parseGhostPath(claudeDir, sel.path)) return relToUrl(claudeDir, sel.path);

  if (scope === "project" && activeName) {
    const root = projects.find((p) => p.name === activeName)?.rootPath;
    if (root) {
      const rel = path.relative(root, sel.path);
      const base = "/project/" + homeRelSlug(root);
      if (rel === "") return base;
      if (!rel.startsWith("..") && !path.isAbsolute(rel)) {
        return base + "/" + rel.split(path.sep).filter(Boolean).map(encodeURIComponent).join("/");
      }
    }
  }

  const projectsDir = path.join(claudeDir, "projects");
  const relFromProjects = path.relative(projectsDir, sel.path);
  if (relFromProjects === "") return "/projects";
  if (!relFromProjects.startsWith("..") && !path.isAbsolute(relFromProjects)) {
    const parts = relFromProjects.split(path.sep).filter(Boolean);
    const proj = sessions.projects.find((p) => p.name === parts[0]);
    if (proj) {
      const slug = homeRelSlug(proj.decodedPath);
      if (parts.length === 1) return "/projects/" + slug;
      return "/projects/" + slug + "/" + encodeURIComponent(parts[1].replace(/\.jsonl$/, ""));
    }
    return "/projects/" + parts.map(encodeURIComponent).join("/");
  }

  return relToUrl(claudeDir, sel.path);
}

function urlToSelection(
  claudeDir: string,
  pathname: string,
  projects: ProjectRootInfo[],
  sessions: SessionsData,
): AdoptedSelection | null {
  const segs = pathname.split("/").filter(Boolean).map(decodeURIComponent);
  if (segs.length === 0) return null;

  if (segs[0] === "project") {
    const match = matchBySlug(
      segs.slice(1),
      projects.map((p) => ({ slug: homeRelSlug(p.rootPath), ref: p })),
    );
    if (!match) return null; // stale/unknown project — caller keeps the default
    const { ref, remaining } = match;
    const abs = remaining.length ? path.join(ref.rootPath, ...remaining) : ref.rootPath;
    const isDir = remaining.length === 0 || !path.basename(abs).includes(".");
    return { path: abs, isDir, scope: "project", project: ref.name };
  }

  if (segs[0] === "projects") {
    const rest = segs.slice(1);
    if (rest.length === 0)
      return { path: path.join(claudeDir, "projects"), isDir: true, scope: "global" };
    const match = matchBySlug(
      rest,
      sessions.projects.map((p) => ({ slug: homeRelSlug(p.decodedPath), ref: p })),
    );
    if (match) {
      const base = path.join(claudeDir, "projects", match.ref.name);
      if (match.remaining.length === 0) return { path: base, isDir: true, scope: "global" };
      return { path: path.join(base, `${match.remaining[0]}.jsonl`), isDir: false, scope: "global" };
    }
    const abs = path.join(claudeDir, "projects", ...rest);
    return { path: abs, isDir: !path.basename(abs).includes("."), scope: "global" };
  }

  const abs = path.join(claudeDir, ...segs);
  const ghost = parseGhostPath(claudeDir, abs);
  if (ghost) return { path: abs, isDir: false, scope: ghost.scope };
  return { path: abs, isDir: !path.basename(abs).includes("."), scope: "global" };
}

/**
 * A human-readable identity for a selection, recorded into the recents atom so
 * the ⌘K palette can offer "go back to this". Nav views get their sidebar
 * label, sessions their title, projects their decoded path; ghost catalog
 * entries and the root itself aren't worth returning to and record nothing.
 */
function describeSelection(
  claudeDir: string,
  sel: Selection,
  sessions: SessionsData,
): Omit<RecentVisit, "visitedAt"> | null {
  if (parseGhostPath(claudeDir, sel.path)) return null;
  const rel = path.relative(claudeDir, sel.path);
  if (rel === "") return null;
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    // Project-scope selection outside ~/.claude — identify it home-relatively.
    const detail = sel.path.replace(/^\/(?:Users|home)\/[^/]+\//, "");
    return { path: sel.path, isDir: sel.isDir, label: path.basename(sel.path), detail };
  }
  const nav = NAV_ITEMS.find((n) => n.rel === rel);
  if (nav) return { path: sel.path, isDir: sel.isDir, label: nav.label };
  const parts = rel.split(path.sep);
  if (parts[0] === "projects") {
    const proj = sessions.projects.find((p) => p.name === parts[1]);
    if (proj && parts.length === 2) {
      const label = path.basename(proj.decodedPath) || proj.decodedPath;
      return { path: sel.path, isDir: sel.isDir, label, detail: proj.decodedPath };
    }
    if (proj && parts.length === 3) {
      const id = parts[2].replace(/\.jsonl$/, "");
      const meta = proj.sessions.find((s) => s.id === id);
      return { path: sel.path, isDir: sel.isDir, label: meta?.title ?? id, detail: proj.decodedPath };
    }
  }
  return { path: sel.path, isDir: sel.isDir, label: path.basename(sel.path), detail: rel };
}

type ShellProps = {
  rootPath: string;
  rootEntries: TreeEntry[];
  projectRoots: ProjectRootInfo[];
  memory: MemoryData;
  sessions: SessionsData;
  settings: SettingsData;
  claudeMd: ClaudeMdData | null;
  agents: AgentsData;
  skills: SkillsData;
  hooks: HooksData;
  plans: { entries: PlanMeta[] };
  teams: TeamsData;
  todos: TodosData;
  tasks: TasksData;
  history: HistoryData;
  plugins: PluginsData;
  commands: CommandsData;
  jobs: JobsData;
  stats: StatsData | null;
};

export function Shell(props: ShellProps) {
  const { rootPath, rootEntries, projectRoots, sessions } = props;
  const [selected, setSelected] = useState<Selection>({
    path: path.join(rootPath, "projects"),
    isDir: true,
  });
  const [mode, setMode] = useState<TreeMode>("highlights");
  const [explain, setExplain] = useAtom(explainModeAtom);
  const [scope, setScope] = useAtom(scopeAtom);
  const [activeProject, setActiveProject] = useAtom(activeProjectAtom);
  const navRef = useRef<PanelImperativeHandle | null>(null);
  const [navCollapsed, setNavCollapsed] = useAtom(navCollapsedAtom);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const isMobile = useIsMobile();
  const topBarHidden = useAtomValue(mobileTopBarHiddenAtom);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const activeName =
    activeProject && projectRoots.some((p) => p.name === activeProject)
      ? activeProject
      : projectRoots[0]?.name ?? "";
  const activeRoot = projectRoots.find((p) => p.name === activeName)?.rootPath;

  // First-ever load: default Explain mode on so the annotations introduce
  // themselves. Guarded by a one-shot flag so a returning user's toggle sticks.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!window.localStorage.getItem("claude-directory-onboarded")) {
      window.localStorage.setItem("claude-directory-onboarded", "1");
      setExplain(true);
    }
  }, [setExplain]);

  // On a fresh load with no deep link, honor a persisted Project scope by
  // landing on that project's home instead of the global default selection.
  const didInitScope = useRef(false);
  useEffect(() => {
    if (didInitScope.current) return;
    didInitScope.current = true;
    if (window.location.pathname.replace(/^\/+/, "")) return; // deep link — adopt handles it
    if (scope === "project" && activeRoot) setSelected({ path: activeRoot, isDir: true });
  }, [scope, activeRoot]);

  // ⌘K / Ctrl+K toggles the global search-and-navigate palette from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === "k" || e.key === "K")) {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // URL path ⇄ selection sync (deep-linking), scope-aware. `urlReady` gates the
  // writer until the initial path is adopted so a deep link isn't clobbered by
  // the default selection, and stays correct under Strict Mode's double effects.
  // A `?t=<n>` on a session URL is a one-shot "scroll to turn n" hint: captured
  // here, applied once by the transcript, then dropped by the writer (which
  // emits a search-free URL) so the address bar stays clean afterward.
  const [urlReady, setUrlReady] = useState(false);
  const [deepLinkTurn, setDeepLinkTurn] = useState<{ turn: number } | null>(null);
  const hasPushed = useRef(false);
  useEffect(() => {
    const adopt = () => {
      const next = urlToSelection(rootPath, window.location.pathname, projectRoots, sessions);
      if (!next) return;
      setSelected((cur) => (cur.path === next.path ? cur : { path: next.path, isDir: next.isDir }));
      setScope(next.scope);
      if (next.project) setActiveProject(next.project);
      const t = Number(new URLSearchParams(window.location.search).get("t"));
      if (Number.isFinite(t) && t > 0) setDeepLinkTurn({ turn: t });
    };
    adopt();
    setUrlReady(true);
    window.addEventListener("popstate", adopt);
    return () => window.removeEventListener("popstate", adopt);
  }, [rootPath, projectRoots, sessions, setScope, setActiveProject]);
  useEffect(() => {
    if (!urlReady) return;
    const target = selectionToUrl(rootPath, selected, scope, activeName, projectRoots, sessions);
    if (window.location.pathname + window.location.search === target) return;
    if (hasPushed.current) window.history.pushState(null, "", target);
    else window.history.replaceState(null, "", target);
    hasPushed.current = true;
  }, [urlReady, rootPath, selected, scope, activeName, projectRoots, sessions]);

  // Record each visited selection for the palette's "Recent" group. Gated on
  // urlReady so the pre-adoption default doesn't shadow a deep link's target;
  // dedupe-by-path means revisits just float back to the top.
  const setRecents = useSetAtom(recentsAtom);
  useEffect(() => {
    if (!urlReady) return;
    const visit = describeSelection(rootPath, selected, sessions);
    if (!visit) return;
    setRecents((prev) =>
      [{ ...visit, visitedAt: Date.now() }, ...prev.filter((r) => r.path !== visit.path)].slice(
        0,
        12,
      ),
    );
  }, [urlReady, rootPath, selected, sessions, setRecents]);

  useEffect(() => {
    const panel = navRef.current;
    if (!panel) return;
    if (navCollapsed && !panel.isCollapsed()) panel.collapse();
    else if (!navCollapsed && panel.isCollapsed()) panel.expand();
  }, [navCollapsed]);

  const adjustedRootEntries = useMemo(
    () =>
      rootEntries.map((e) =>
        e.name === "projects" ? { ...e, count: sessions.projects.length } : e,
      ),
    [rootEntries, sessions.projects.length],
  );

  const handleScopeChange = (s: Scope) => {
    if (s === scope) return;
    setScope(s);
    if (s === "project") {
      if (activeRoot) setSelected({ path: activeRoot, isDir: true });
    } else {
      setSelected({ path: path.join(rootPath, "projects"), isDir: true });
    }
  };
  const handleProjectChange = (name: string) => {
    setActiveProject(name);
    const root = projectRoots.find((p) => p.name === name)?.rootPath;
    if (root) setSelected({ path: root, isDir: true });
  };

  const treeProps = {
    rootPath,
    rootEntries: adjustedRootEntries,
    selected: selected.path,
    mode,
    onModeChange: setMode,
    explain,
    onExplainChange: setExplain,
    scope,
    onScopeChange: handleScopeChange,
    projects: projectRoots,
    activeProject: activeName,
    onActiveProjectChange: handleProjectChange,
  };

  const content = (
    <PathContent
      absPath={selected.path}
      isDir={selected.isDir}
      rootPath={rootPath}
      explain={explain}
      scope={scope}
      activeRoot={activeRoot}
      onSelect={(p, isDir) => setSelected({ path: p, isDir })}
      data={props}
      deepLinkTurn={deepLinkTurn}
      onTurnConsumed={() => setDeepLinkTurn(null)}
    />
  );

  if (isMobile) {
    return (
      <div className="flex h-dvh w-full flex-col overflow-hidden bg-background text-foreground pt-[env(safe-area-inset-top)]">
        {!topBarHidden && (
          <>
            <header className="flex h-bar shrink-0 items-center gap-1 px-1.5">
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                title="Open navigation"
                className="rounded p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <Menu className="size-4" />
              </button>
              <Wordmark />
              <div className="ml-auto flex items-center gap-1">
                <SpendTicker inline />
                <button
                  type="button"
                  onClick={() => setPaletteOpen(true)}
                  title="Search & navigate"
                  className="rounded p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <Search className="size-4" />
                </button>
                <PaletteToggle />
                <ThemeToggle />
                <button
                  type="button"
                  onClick={() => setSettingsOpen(true)}
                  title="Settings"
                  className="rounded p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <Settings2 className="size-4" />
                </button>
              </div>
            </header>
            <Separator />
          </>
        )}
        <main className="flex-1 min-h-0 min-w-0 overflow-hidden">{content}</main>
        {drawerOpen && (
          <div className="fixed inset-0 z-50">
            <div className="absolute inset-0 bg-black/50" onClick={() => setDrawerOpen(false)} />
            <div className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col border-r bg-background pt-[env(safe-area-inset-top)]">
              <header className="flex h-bar shrink-0 items-center gap-1 px-3">
                <Wordmark />
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  title="Close navigation"
                  className="ml-auto rounded p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <X className="size-4" />
                </button>
              </header>
              <Separator />
              <div className="flex-1 min-h-0">
                <FileTree
                  {...treeProps}
                  onSelect={(p, isDir) => {
                    setSelected({ path: p, isDir });
                    setDrawerOpen(false);
                  }}
                />
              </div>
            </div>
          </div>
        )}
        <CommandPalette
          open={paletteOpen}
          onOpenChange={setPaletteOpen}
          rootPath={rootPath}
          sessions={sessions}
          currentPath={selected.path}
          onSelect={(p, isDir) => setSelected({ path: p, isDir })}
        />
        <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
      </div>
    );
  }

  return (
    <div className="h-dvh w-full overflow-hidden bg-background text-foreground">
      <ResizablePanelGroup orientation="horizontal" className="h-full">
        <ResizablePanel
          id="nav"
          panelRef={navRef}
          collapsible
          collapsedSize="44px"
          defaultSize="288px"
          minSize="160px"
          maxSize="36%"
          onResize={() => setNavCollapsed(navRef.current?.isCollapsed() ?? false)}
          className="flex flex-col min-h-0"
        >
          {navCollapsed ? (
            <button
              type="button"
              onClick={() => setNavCollapsed(false)}
              title="Expand sidebar"
              className="flex h-row w-full items-center justify-center text-muted-foreground transition-colors hover:text-foreground"
            >
              <ClaudeSpark className="logo-mark-claude size-4 shrink-0 text-brand" />
              <FlowerMark className="logo-mark-generic size-4 shrink-0 text-foreground" />
            </button>
          ) : (
            <>
              <header className="flex shrink-0 h-row items-center gap-1 px-3">
                <Wordmark />
                <div className="ml-auto flex items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => setPaletteOpen(true)}
                    title="Search & navigate (⌘K)"
                    className="rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <Search className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setNavCollapsed(true)}
                    title="Collapse sidebar"
                    className="rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <PanelLeftClose className="size-3.5" />
                  </button>
                </div>
              </header>
              <Separator />
              <div className="flex-1 min-h-0">
                <FileTree {...treeProps} onSelect={(p, isDir) => setSelected({ path: p, isDir })} />
              </div>
              <Separator />
              <footer className="flex shrink-0 items-center gap-2 px-3 py-2 text-[11px] text-muted-foreground">
                <a
                  href="https://github.com/alstroemeria"
                  target="_blank"
                  rel="noreferrer noopener"
                  title="@alstroemeria on GitHub"
                  className="inline-flex items-center gap-1 transition-colors hover:text-foreground"
                >
                  <svg
                    viewBox="0 0 16 16"
                    aria-hidden
                    className="size-3 shrink-0"
                    fill="currentColor"
                  >
                    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z" />
                  </svg>
                  @alstroemeria
                </a>
                <div className="ml-auto flex items-center gap-0.5">
                  <IndexStatusIndicator />
                  <button
                    type="button"
                    onClick={() => setSettingsOpen(true)}
                    title="Settings"
                    className="flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <Settings2 className="size-3" />
                  </button>
                  <PaletteToggle />
                  <ThemeToggle />
                  <span className="ml-1 font-mono tabular-nums text-muted-foreground/60">v0.1</span>
                </div>
              </footer>
            </>
          )}
        </ResizablePanel>
        <ResizableHandle withHandle />
        <ResizablePanel className="flex flex-col min-h-0">
          <main className="flex-1 min-h-0 min-w-0 overflow-hidden">{content}</main>
        </ResizablePanel>
      </ResizablePanelGroup>
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        rootPath={rootPath}
        sessions={sessions}
        currentPath={selected.path}
        onSelect={(p, isDir) => setSelected({ path: p, isDir })}
      />
      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
      <SpendTicker />
    </div>
  );
}

function isInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function PathContent({
  absPath,
  isDir,
  rootPath,
  explain,
  scope,
  activeRoot,
  onSelect,
  data,
  deepLinkTurn,
  onTurnConsumed,
}: {
  absPath: string;
  isDir: boolean;
  rootPath: string;
  explain: boolean;
  scope: Scope;
  activeRoot?: string;
  onSelect: (p: string, isDir: boolean) => void;
  data: ShellProps;
  deepLinkTurn?: { turn: number } | null;
  onTurnConsumed?: () => void;
}) {
  // Ghost entries (catalog nodes not on disk) render a pure education panel.
  const ghost = parseGhostPath(rootPath, absPath);
  const aboutNode = useMemo(() => {
    if (!explain) return undefined;
    const idx = buildCatalogIndex(scope, { claudeDir: rootPath, projectRoot: activeRoot });
    return idx.get(absPath);
  }, [explain, scope, rootPath, activeRoot, absPath]);

  if (ghost) {
    const node = findCatalogNode(ghost.scope, ghost.id);
    if (node) {
      return (
        <GhostView
          node={node}
          scopeLabel={ghost.scope === "project" ? "Project · not present" : "~/.claude/ · not present"}
        />
      );
    }
  }

  if (scope === "project") {
    if (!activeRoot || absPath === activeRoot || !isInside(activeRoot, absPath)) {
      return (
        <ProjectHome
          root={activeRoot}
          label={activeRoot ? path.basename(activeRoot) : ""}
          explain={explain}
        />
      );
    }
    const prefix = `${path.basename(activeRoot)}/`;
    return isDir ? (
      <DirView absPath={absPath} rootPath={activeRoot} displayPrefix={prefix} onSelect={onSelect} about={aboutNode} />
    ) : (
      <FileView absPath={absPath} rootPath={activeRoot} displayPrefix={prefix} about={aboutNode} />
    );
  }

  const rel = path.relative(rootPath, absPath);
  if (rel === "projects" || rel.startsWith("projects/")) {
    return (
      <SessionsView
        data={data.sessions}
        projectsPath={path.join(rootPath, "projects")}
        focus={rel === "projects" ? "" : rel.slice("projects/".length)}
        onSelect={onSelect}
        deepLinkTurn={deepLinkTurn}
        onTurnConsumed={onTurnConsumed}
      />
    );
  }
  switch (rel) {
    case "":
      return <DirView absPath={absPath} rootPath={rootPath} onSelect={onSelect} />;
    case "CLAUDE.md":
      return <ClaudeMdView data={data.claudeMd} rootPath={rootPath} />;
    case "settings.json":
      return <SettingsView data={data.settings} rootPath={rootPath} />;
    case "memory":
      return <MemoryView data={data.memory} rootPath={rootPath} />;
    case "agents":
      return <AgentsView data={data.agents} rootPath={rootPath} />;
    case "skills":
      return <SkillsView data={data.skills} rootPath={rootPath} />;
    case "hooks":
      return <HooksView data={data.hooks} rootPath={rootPath} />;
    case "plans":
      return <PlansView data={data.plans} rootPath={rootPath} />;
    case "teams":
      return <TeamsView data={data.teams} rootPath={rootPath} />;
    case "search":
      return <SearchView rootPath={rootPath} onSelect={onSelect} />;
    case "todos":
      return <TodosView data={data.todos} rootPath={rootPath} />;
    case "tasks":
      return <TasksView data={data.tasks} rootPath={rootPath} />;
    case "history.jsonl":
      return (
        <HistoryView
          initial={data.history}
          rootPath={rootPath}
          projects={data.sessions.projects}
          projectsPath={path.join(rootPath, "projects")}
          onSelect={onSelect}
        />
      );
    case "plugins":
      return <PluginsView data={data.plugins} rootPath={rootPath} />;
    case "commands":
      return <CommandsView data={data.commands} rootPath={rootPath} />;
    case "jobs":
      return <JobsView data={data.jobs} rootPath={rootPath} />;
    case "stats-cache.json":
      return <StatsView data={data.stats} />;
    default:
      return isDir ? (
        <DirView absPath={absPath} rootPath={rootPath} onSelect={onSelect} about={aboutNode} />
      ) : (
        <FileView absPath={absPath} rootPath={rootPath} about={aboutNode} />
      );
  }
}
