"use client";

import path from "path";
import { useEffect, useMemo, useRef, useState } from "react";
import { useAtom, useAtomValue } from "jotai";
import type { PanelImperativeHandle } from "react-resizable-panels";
import { Menu, PanelLeftClose, Search, X } from "lucide-react";
import {
  activeProjectAtom,
  explainModeAtom,
  mobileTopBarHiddenAtom,
  navCollapsedAtom,
  scopeAtom,
  type Scope,
} from "@/store/atoms";
import { useIsMobile } from "@/hooks/use-is-mobile";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { ClaudeSpark } from "@/components/ui/claude-spark";
import { FlowerMark } from "@/components/ui/flower-mark";
import { Separator } from "@/components/ui/separator";
import { ThemeToggle } from "@/components/theme-toggle";
import { PaletteToggle } from "@/components/palette-toggle";
import { CommandPalette } from "@/components/command-palette";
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

function relToHash(root: string, absPath: string): string {
  const rel = path.relative(root, absPath);
  const segments = rel.split(path.sep).filter(Boolean).map(encodeURIComponent);
  return "#/" + segments.join("/");
}

/**
 * The URL hash mirrors the selection so every view is deep-linkable. Global
 * paths encode relative to ~/.claude; ghost entries live under a virtual
 * `__catalog__/…` there too; project paths use a `@project/<name>/…` sentinel
 * so back/forward and reload restore the project tab and file.
 */
function selectionToHash(
  claudeDir: string,
  sel: Selection,
  scope: Scope,
  activeName: string,
  projects: ProjectRootInfo[],
): string {
  if (parseGhostPath(claudeDir, sel.path)) return relToHash(claudeDir, sel.path);
  if (scope === "project" && activeName) {
    const root = projects.find((p) => p.name === activeName)?.rootPath;
    if (root) {
      const rel = path.relative(root, sel.path);
      if (rel === "") return "#/@project/" + encodeURIComponent(activeName);
      if (!rel.startsWith("..") && !path.isAbsolute(rel)) {
        const segs = rel.split(path.sep).filter(Boolean).map(encodeURIComponent);
        return "#/@project/" + encodeURIComponent(activeName) + "/" + segs.join("/");
      }
    }
  }
  return relToHash(claudeDir, sel.path);
}

function hashToSelection(
  claudeDir: string,
  hash: string,
  projects: ProjectRootInfo[],
): AdoptedSelection | null {
  const raw = hash.replace(/^#\/?/, "");
  const segs = raw.split("/").filter(Boolean).map(decodeURIComponent);
  if (segs.length === 0) return null;

  if (segs[0] === "@project") {
    const name = segs[1];
    const root = name ? projects.find((p) => p.name === name)?.rootPath : undefined;
    if (!root) return null; // stale/unknown project — caller keeps the default
    const rest = segs.slice(2);
    const abs = rest.length ? path.join(root, ...rest) : root;
    const isDir = rest.length === 0 || !path.basename(abs).includes(".");
    return { path: abs, isDir, scope: "project", project: name };
  }

  const abs = path.join(claudeDir, ...segs);
  const ghost = parseGhostPath(claudeDir, abs);
  if (ghost) return { path: abs, isDir: false, scope: ghost.scope };
  const isDir = !path.basename(abs).includes(".");
  return { path: abs, isDir, scope: "global" };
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
    if (window.location.hash.replace(/^#\/?/, "")) return; // deep link — adopt handles it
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

  // Hash ⇄ selection sync (deep-linking), now scope-aware. `urlReady` gates the
  // writer until the initial hash is adopted so a deep link isn't clobbered by
  // the default selection, and stays correct under Strict Mode's double effects.
  const [urlReady, setUrlReady] = useState(false);
  const hasPushed = useRef(false);
  useEffect(() => {
    const adopt = () => {
      const next = hashToSelection(rootPath, window.location.hash, projectRoots);
      if (!next) return;
      setSelected((cur) => (cur.path === next.path ? cur : { path: next.path, isDir: next.isDir }));
      setScope(next.scope);
      if (next.project) setActiveProject(next.project);
    };
    adopt();
    setUrlReady(true);
    window.addEventListener("hashchange", adopt);
    return () => window.removeEventListener("hashchange", adopt);
  }, [rootPath, projectRoots, setScope, setActiveProject]);
  useEffect(() => {
    if (!urlReady) return;
    const target = selectionToHash(rootPath, selected, scope, activeName, projectRoots);
    if (window.location.hash === target) return;
    if (hasPushed.current) window.history.pushState(null, "", target);
    else window.history.replaceState(null, "", target);
    hasPushed.current = true;
  }, [urlReady, rootPath, selected, scope, activeName, projectRoots]);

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
    />
  );

  if (isMobile) {
    return (
      <div className="flex h-dvh w-full flex-col overflow-hidden bg-background text-foreground pt-[env(safe-area-inset-top)]">
        {!topBarHidden && (
          <>
            <header className="flex h-11 shrink-0 items-center gap-1 px-1.5">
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
              <header className="flex h-11 shrink-0 items-center gap-1 px-3">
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
          onSelect={(p, isDir) => setSelected({ path: p, isDir })}
        />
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
              className="flex h-10 w-full items-center justify-center text-muted-foreground transition-colors hover:text-foreground"
            >
              <ClaudeSpark className="logo-mark-claude size-4 shrink-0 text-brand" />
              <FlowerMark className="logo-mark-generic size-4 shrink-0 text-foreground" />
            </button>
          ) : (
            <>
              <header className="flex shrink-0 h-10 items-center gap-1 px-3">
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
                  <PaletteToggle />
                  <ThemeToggle />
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
              <footer className="flex shrink-0 items-center justify-between px-3 py-2 text-[11px] text-muted-foreground">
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
                <span className="font-mono tabular-nums text-muted-foreground/60">v0.1</span>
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
        onSelect={(p, isDir) => setSelected({ path: p, isDir })}
      />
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
}: {
  absPath: string;
  isDir: boolean;
  rootPath: string;
  explain: boolean;
  scope: Scope;
  activeRoot?: string;
  onSelect: (p: string, isDir: boolean) => void;
  data: ShellProps;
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
