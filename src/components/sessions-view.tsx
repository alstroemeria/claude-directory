"use client";

import path from "path";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  ResizablePanelGroup,
  ResizablePanel,
  ResizableHandle,
} from "@/components/ui/resizable";
import { Terminal } from "@/components/terminal";
import { ClampBox } from "@/components/ui/clamp-box";
import { ScrollJump } from "@/components/ui/scroll-jump";
import { MarkdownBody } from "@/components/markdown";
import { Bell, Bot, Check, ChevronRight, Copy, CornerDownRight, PanelLeftOpen, X } from "lucide-react";
import {
  EmptyDetail,
  ListButton,
  MobileBackBar,
  SidebarHeader,
  Toggle,
  formatBytes,
  formatDate,
  formatTime,
} from "@/components/file-browser";
import { useIsMobile } from "@/hooks/use-is-mobile";
import { cn } from "@/lib/utils";
import { useSetAtom } from "jotai";
import { mobileTopBarHiddenAtom, navCollapsedAtom, selectedSessionAtom } from "@/store/atoms";
import { ContextMeterView } from "@/components/context-meter-view";
import {
  TranscriptMinimap,
  type MinimapRow,
  type MinimapSpan,
} from "@/components/transcript-minimap";
import type { ProjectMeta, SessionEvent, SessionsData, Subagent } from "@/lib/sessions";

type PaneMode = "transcript" | "cli" | "timeline" | "context";

type FetchState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ok"; events: SessionEvent[]; truncated: boolean; subagents: Subagent[] }
  | { status: "error"; message: string };

type Filters = {
  hideAttachments: boolean;
  hideMeta: boolean;
  hideThinking: boolean;
  showRaw: boolean;
};

const DEFAULT_FILTERS: Filters = {
  hideAttachments: false,
  hideMeta: true,
  hideThinking: false,
  showRaw: false,
};

function stripAnsi(s: string): string {
  return s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");
}

function parseCommandText(
  text: string,
): { name: string; message: string; args: string } | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("<command-name>")) return null;

  const extract = (tag: string) =>
    trimmed.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))?.[1].trim() ?? "";

  return {
    name: extract("command-name"),
    message: extract("command-message"),
    args: extract("command-args"),
  };
}

function parseLocalCommandOutput(
  content: string,
): { stdout: string; stderr: string } | null {
  const trimmed = content.trim();
  if (
    !trimmed.startsWith("<local-command-stdout>") &&
    !trimmed.startsWith("<local-command-stderr>")
  ) {
    return null;
  }

  const extract = (tag: string) => {
    const value = content.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))?.[1] ?? "";
    return stripAnsi(value).trim();
  };

  return {
    stdout: extract("local-command-stdout"),
    stderr: extract("local-command-stderr"),
  };
}

function isLocalCommandCaveat(text: string): boolean {
  return text.trim().startsWith("<local-command-caveat>");
}

function localCommandCaveatText(text: string): string {
  const trimmed = text.trim();
  return (
    trimmed.match(
      /^<local-command-caveat>([\s\S]*?)<\/local-command-caveat>\s*$/,
    )?.[1].trim() ?? trimmed
  );
}

type TaskNotification = {
  taskId: string;
  toolUseId: string;
  status: string;
  summary: string;
  note: string;
  result: string;
  outputFile: string;
};

function parseTaskNotification(inner: string): TaskNotification {
  const get = (tag: string) =>
    inner.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))?.[1]?.trim() ?? "";
  return {
    taskId: get("task-id"),
    toolUseId: get("tool-use-id"),
    status: get("status"),
    summary: get("summary"),
    note: get("note"),
    result: get("result"),
    outputFile: get("output-file"),
  };
}

type TextSegment =
  | { kind: "text"; text: string }
  | { kind: "task"; task: TaskNotification }
  | { kind: "reminder"; text: string };

// Harness-injected pseudo-XML blocks (<task-notification>, <system-reminder>)
// get dumped verbatim into message/attachment/queue text. Split them out so
// each renders as a structured card / disclosure instead of raw angle-bracket
// noise, preserving document order so a block shows where it occurred.
const TAGGED_BLOCK_RE = /<(task-notification|system-reminder)>([\s\S]*?)<\/\1>/g;

function segmentText(text: string): TextSegment[] {
  const segs: TextSegment[] = [];
  let last = 0;
  for (const m of text.matchAll(TAGGED_BLOCK_RE)) {
    const start = m.index ?? 0;
    if (start > last) segs.push({ kind: "text", text: text.slice(last, start) });
    if (m[1] === "task-notification") {
      segs.push({ kind: "task", task: parseTaskNotification(m[2]) });
    } else {
      segs.push({ kind: "reminder", text: m[2].trim() });
    }
    last = start + m[0].length;
  }
  // No tags → hand back the original text untouched so the common case renders
  // byte-for-byte as before.
  if (segs.length === 0) return [{ kind: "text", text }];
  if (last < text.length) segs.push({ kind: "text", text: text.slice(last) });
  return segs;
}

function taskStatusClasses(status: string): string {
  const s = status.toLowerCase();
  if (s === "completed" || s === "success" || s === "done") return "bg-success/15 text-success";
  if (s === "failed" || s === "error" || s === "cancelled" || s === "canceled")
    return "bg-destructive/15 text-destructive";
  return "bg-warning/15 text-warning"; // running / in_progress / unknown
}

/**
 * "Listening for changes" status chip for the transcript toolbar. The open
 * session is polled for new turns (see the tail loop in SessionsView), so this
 * reassures that the view refreshes itself rather than being a stale snapshot. A
 * running session pulses green (fast poll); a dormant one shows a calm dot.
 */
function ListeningIndicator({ live, compact = false }: { live: boolean; compact?: boolean }) {
  return (
    <span
      title={
        live
          ? "This session is running — the transcript auto-refreshes with new messages every few seconds."
          : "Watching this transcript — it auto-refreshes if new messages are written to the session."
      }
      className="flex shrink-0 items-center gap-1.5 text-[10px] text-muted-foreground"
    >
      <span
        className={cn(
          "inline-block size-1.5 rounded-full",
          live ? "spend-livedot" : "bg-muted-foreground/40",
        )}
      />
      {!compact && "Listening for changes"}
    </span>
  );
}

export function SessionsView({
  data,
  projectsPath,
  focus,
  onSelect,
  deepLinkTurn,
  onTurnConsumed,
}: {
  data: SessionsData;
  /** Absolute path of ~/.claude/projects — session paths are built under it. */
  projectsPath: string;
  /** Path under projects/: "" | "<project>" | "<project>/<id>.jsonl". */
  focus: string;
  onSelect: (path: string, isDir: boolean) => void;
  /** One-shot "scroll to turn n" hint from a `?t=<n>` deep link. */
  deepLinkTurn?: { turn: number } | null;
  onTurnConsumed?: () => void;
}) {
  // Selection mirrors the files on disk: the shell's selected path names a
  // project dir and optionally a session jsonl. On desktop, missing segments
  // fall back to the first entry, so a fresh open lands on the most recent
  // session. On phones there's no room for auto-drilling — each level renders
  // alone, so only an explicit segment advances to the next column.
  const isMobile = useIsMobile();
  const [focusProject, focusFile] = focus.split("/");
  const projectName = focusProject || (isMobile ? null : data.projects[0]?.name || null);
  const project = useMemo(
    () => data.projects.find((p) => p.name === projectName) ?? null,
    [data.projects, projectName],
  );
  const sessionId = focusFile
    ? focusFile.replace(/\.jsonl$/, "")
    : isMobile
      ? null
      : project?.sessions[0]?.id ?? null;
  const selectProject = (name: string) => onSelect(path.join(projectsPath, name), true);
  const selectSession = (id: string) => {
    if (projectName) onSelect(path.join(projectsPath, projectName, `${id}.jsonl`), false);
  };
  const [fetchState, setFetchState] = useState<FetchState>({ status: "idle" });
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [paneMode, setPaneMode] = useState<PaneMode>("transcript");
  // Focused-subagent breadcrumb trail: [top-level sub, …, deepest]. Lives here
  // (not in Transcript) so the timeline pane can drive it too.
  const [subFocus, setSubFocus] = useState<Subagent[]>([]);

  // Collapsible nav rails, driven by the `layout` below.
  const [projectsOpen, setProjectsOpen] = useState(true);
  const [sessionsOpen, setSessionsOpen] = useState(true);
  const setNavCollapsed = useSetAtom(navCollapsedAtom);
  const setMobileTopBarHidden = useSetAtom(mobileTopBarHiddenAtom);
  const setSelectedSession = useSetAtom(selectedSessionAtom);

  useEffect(() => {
    setMobileTopBarHidden(isMobile && !!sessionId && !!projectName);
    return () => setMobileTopBarHidden(false);
  }, [isMobile, sessionId, projectName, setMobileTopBarHidden]);

  // Publish the focused session so the top-right spend ticker can price it in
  // "session" scope. Cleared on unmount (navigating away from the sessions view).
  useEffect(() => {
    setSelectedSession(projectName && sessionId ? { project: projectName, id: sessionId } : null);
    return () => setSelectedSession(null);
  }, [projectName, sessionId, setSelectedSession]);

  // Sliding columns (Finder-style): keep at most three columns open at once by
  // sliding the least-relevant one away as the user drills deeper —
  //   · browsing (no session picked) → nav + Projects + Sessions
  //   · reading a session            → Projects + Sessions + detail (nav slides away)
  // Re-applied on mount and on every layout change; a manual chevron/nav toggle
  // then acts as a temporary override until the next layout change. The Context
  // pane is just another tab within "reading" — switching to it deliberately
  // leaves the rails where they are (no auto-collapse), since the layout key
  // doesn't change so this effect never re-fires on transcript ⇄ context.
  const layout: "reading" | "browsing" = sessionId ? "reading" : "browsing";
  const prevLayout = useRef<typeof layout | null>(null);
  useEffect(() => {
    // Phones don't have sliding rails — the drawer/back-bar navigation below
    // replaces them, so leave the shared nav atom alone.
    if (isMobile) return;
    if (prevLayout.current === layout) return;
    const firstRun = prevLayout.current === null;
    prevLayout.current = layout;
    // Don't yank the sidebar shut on first load: a fresh visit lands in "reading"
    // (newest session auto-selected), and users expect the nav to stay put. The
    // Finder-style slide still kicks in when they actively drill in afterward.
    if (!firstRun) setNavCollapsed(layout !== "browsing");
    setProjectsOpen(true);
    setSessionsOpen(true);
  }, [isMobile, layout, setNavCollapsed]);

  // Is the focused session owned by a running process? Drives the poll cadence
  // below: the transcript/terminal/meter tail new turns as Claude Code writes
  // them — fast for known-live sessions, on a slower beat for the rest.
  const focusedLive = !!project?.sessions.find((s) => s.id === sessionId)?.live;
  const sessionSigRef = useRef("");

  useEffect(() => {
    setSubFocus([]);
    if (!projectName || !sessionId) {
      setFetchState({ status: "idle" });
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    sessionSigRef.current = "";

    // `silent` refetches don't flash the loading state or churn React when nothing changed —
    // a signature (event count + last event + subagent count) gates the setState.
    const load = async (silent: boolean) => {
      if (!silent) setFetchState({ status: "loading" });
      try {
        const r = await fetch(
          `/api/session?project=${encodeURIComponent(projectName)}&id=${encodeURIComponent(sessionId)}`,
          { cache: "no-store" },
        );
        const body = await r.json();
        if (cancelled) return;
        if (!r.ok) {
          if (!silent) setFetchState({ status: "error", message: body?.error ?? r.statusText });
          return;
        }
        const events = body.events ?? [];
        const subagents = body.subagents ?? [];
        const last = events[events.length - 1];
        const sig = `${events.length}:${last?.uuid ?? last?.timestamp ?? ""}:${subagents.length}`;
        if (silent && sig === sessionSigRef.current) return; // nothing new — leave state untouched
        sessionSigRef.current = sig;
        setFetchState({ status: "ok", events, truncated: !!body.truncated, subagents });
      } catch (e) {
        if (!cancelled && !silent) setFetchState({ status: "error", message: String(e) });
      }
    };

    // Always tail the open session while the tab is visible. Known-live sessions
    // poll fast; the rest poll on a slower beat so a session that goes live *after*
    // page-load — when its `live` flag was still a stale server snapshot — starts
    // tailing without a manual reload. The signature gate in `load` keeps unchanged
    // polls from re-rendering, so idle sessions cost only a cheap fetch.
    const schedule = () => {
      if (cancelled || document.hidden) return;
      timer = setTimeout(async () => {
        await load(true);
        schedule();
      }, focusedLive ? 4000 : 12000);
    };
    load(false).finally(schedule);

    const onVisible = () => {
      if (!document.hidden) {
        clearTimeout(timer);
        void load(true).finally(schedule);
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [projectName, sessionId, focusedLive]);

  // The timeline is a subagent branch graph — it has nothing to plot without
  // subagents, so its tab only appears once the loaded session has some. When a
  // session without subagents is opened while "timeline" is selected, fall back
  // to the transcript rather than showing an empty graph.
  const hasSubagents = fetchState.status === "ok" && fetchState.subagents.length > 0;
  const effectivePaneMode: PaneMode =
    paneMode === "timeline" && !hasSubagents ? "transcript" : paneMode;

  if (data.projects.length === 0) {
    return <EmptyDetail title="No projects" hint="No sessions found in ~/.claude/projects." />;
  }

  if (isMobile) {
    // One column at a time: projects → sessions → transcript, with back bars.
    // The focus path already encodes the depth, so back/forward and deep links
    // keep working — back bars just re-select the parent path.
    const step = sessionId ? "transcript" : projectName ? "sessions" : "projects";
    const selectedSession = project?.sessions.find((s) => s.id === sessionId);
    return (
      <div className="flex h-full min-h-0 w-full flex-col">
        {step === "projects" && (
          <ProjectList
            projects={data.projects}
            selected={projectName}
            onSelect={selectProject}
            open
            onToggle={() => {}}
            fullWidth
          />
        )}
        {step === "sessions" && (
          <>
            <MobileBackBar label="Projects" onBack={() => onSelect(projectsPath, true)} />
            <SessionList
              project={project}
              selected={sessionId}
              onSelect={selectSession}
              open
              onToggle={() => {}}
              fullWidth
            />
          </>
        )}
        {step === "transcript" && (
          <>
            <MobileBackBar
              label={selectedSession?.title ?? sessionId ?? "Sessions"}
              onBack={() => projectName && onSelect(path.join(projectsPath, projectName), true)}
            >
              <Toggle
                active={effectivePaneMode === "transcript"}
                onClick={() => setPaneMode("transcript")}
              >
                Transcript
              </Toggle>
              {hasSubagents && (
                <Toggle
                  active={effectivePaneMode === "timeline"}
                  onClick={() => setPaneMode("timeline")}
                >
                  Subagent
                </Toggle>
              )}
              <Toggle active={effectivePaneMode === "context"} onClick={() => setPaneMode("context")}>
                Context
              </Toggle>
              <Toggle active={effectivePaneMode === "cli"} onClick={() => setPaneMode("cli")}>
                Terminal
              </Toggle>
              {sessionId && <ListeningIndicator live={focusedLive} compact />}
            </MobileBackBar>
            {effectivePaneMode === "context" ? (
              projectName && sessionId ? (
                <ContextMeterView
                  project={projectName}
                  id={sessionId}
                  live={focusedLive}
                  onOpenTranscript={() => setPaneMode("transcript")}
                />
              ) : (
                <EmptyDetail title="Pick a session" hint="Choose a session first." />
              )
            ) : effectivePaneMode === "timeline" ? (
              <SessionTimeline
                state={fetchState}
                focus={subFocus}
                onPick={(trail) => {
                  setSubFocus(trail);
                  setPaneMode("transcript");
                }}
              />
            ) : effectivePaneMode === "cli" ? (
              <CliTranscript
                state={fetchState}
                onOpenSub={(s) => {
                  setSubFocus([s]);
                  setPaneMode("transcript");
                }}
              />
            ) : (
              <Transcript
                state={fetchState}
                sessionId={sessionId}
                filters={filters}
                setFilters={setFilters}
                focus={subFocus}
                onFocusChange={setSubFocus}
                deepLinkTurn={deepLinkTurn}
                onTurnConsumed={onTurnConsumed}
              />
            )}
          </>
        )}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 w-full">
      <ProjectList
        projects={data.projects}
        selected={projectName}
        onSelect={selectProject}
        open={projectsOpen}
        onToggle={() => setProjectsOpen((o) => !o)}
      />
      <SessionList
        project={project}
        selected={sessionId}
        onSelect={selectSession}
        open={sessionsOpen}
        onToggle={() => setSessionsOpen((o) => !o)}
      />
      <section className="flex-1 min-w-0 min-h-0 flex flex-col">
        <header className="flex shrink-0 h-row items-center gap-1.5 px-3">
          <Toggle
            active={effectivePaneMode === "transcript"}
            onClick={() => setPaneMode("transcript")}
          >
            Transcript
          </Toggle>
          {hasSubagents && (
            <Toggle
              active={effectivePaneMode === "timeline"}
              onClick={() => setPaneMode("timeline")}
            >
              Subagent
            </Toggle>
          )}
          <Toggle active={effectivePaneMode === "context"} onClick={() => setPaneMode("context")}>
            Context
          </Toggle>
          <Toggle active={effectivePaneMode === "cli"} onClick={() => setPaneMode("cli")}>
            Terminal
          </Toggle>
          {sessionId && (
            <>
              <span className="mx-1 h-3.5 w-px shrink-0 bg-border" aria-hidden />
              <ListeningIndicator live={focusedLive} />
            </>
          )}
        </header>
        <Separator />
        {effectivePaneMode === "context" ? (
          projectName && sessionId ? (
            <ContextMeterView
                  project={projectName}
                  id={sessionId}
                  live={focusedLive}
                  onOpenTranscript={() => setPaneMode("transcript")}
                />
          ) : (
            <EmptyDetail title="Pick a session" hint="Choose a session on the left." />
          )
        ) : effectivePaneMode === "timeline" ? (
          <SessionTimeline
            state={fetchState}
            focus={subFocus}
            onPick={(trail) => {
              setSubFocus(trail);
              setPaneMode("transcript");
            }}
          />
        ) : effectivePaneMode === "cli" ? (
          <CliTranscript
            state={fetchState}
            onOpenSub={(s) => {
              setSubFocus([s]);
              setPaneMode("transcript");
            }}
          />
        ) : (
          <Transcript
            state={fetchState}
            sessionId={sessionId}
            filters={filters}
            setFilters={setFilters}
            focus={subFocus}
            onFocusChange={setSubFocus}
            deepLinkTurn={deepLinkTurn}
            onTurnConsumed={onTurnConsumed}
          />
        )}
      </section>
    </div>
  );
}

function CollapsedRail({ label, onToggle }: { label: string; onToggle: () => void }) {
  return (
    <>
      <aside className="w-9 shrink-0 flex flex-col items-center min-h-0">
        <button
          type="button"
          onClick={onToggle}
          title={`Expand ${label}`}
          className="flex h-row w-full items-center justify-center text-muted-foreground transition-colors hover:text-foreground"
        >
          <PanelLeftOpen className="size-4" />
        </button>
        <Separator />
        <button
          type="button"
          onClick={onToggle}
          title={`Expand ${label}`}
          className="mt-2 text-xs text-muted-foreground transition-colors hover:text-foreground [writing-mode:vertical-rl]"
        >
          {label}
        </button>
      </aside>
      <Separator orientation="vertical" />
    </>
  );
}

/** Split a project path into its folder name and a `~`-shortened parent dir. */
function splitProjectPath(decodedPath: string): { name: string; parent: string } {
  const short = decodedPath.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~");
  const i = short.lastIndexOf("/");
  if (i <= 0) return { name: short, parent: "" };
  return { name: short.slice(i + 1), parent: short.slice(0, i) };
}

function ProjectList({
  projects,
  selected,
  onSelect,
  open,
  onToggle,
  fullWidth,
}: {
  projects: ProjectMeta[];
  selected: string | null;
  onSelect: (name: string) => void;
  open: boolean;
  onToggle: () => void;
  fullWidth?: boolean;
}) {
  const [filter, setFilter] = useState("");
  const visible = filter.trim()
    ? projects.filter((p) => p.decodedPath.toLowerCase().includes(filter.trim().toLowerCase()))
    : projects;
  if (!open) return <CollapsedRail label="Projects" onToggle={onToggle} />;
  return (
    <>
      <aside className={cn(fullWidth ? "w-full flex-1" : "w-72 shrink-0", "flex flex-col min-h-0")}>
        <SidebarHeader
          label="Projects"
          count={filter ? visible.length : projects.length}
          filter={filter}
          onFilterChange={setFilter}
          filterPlaceholder="filter projects…"
          onToggleCollapse={fullWidth ? undefined : onToggle}
        />
        <div className="flex-1 min-h-0 overflow-y-auto py-1">
          {visible.map((p) => {
            const last = p.sessions[0];
            const { name, parent } = splitProjectPath(p.decodedPath);
            // Hoist the per-session live dot up to the project: lit if any session
            // in this directory is live, pulsing if any is actively busy. Mirrors
            // the dot in SessionList so the two rails read the same at a glance.
            const liveSessions = p.sessions.filter((s) => s.live);
            const anyBusy = liveSessions.some((s) => s.live?.status === "busy");
            return (
              <ListButton
                key={p.name}
                selected={selected === p.name}
                onClick={() => onSelect(p.name)}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  {liveSessions.length > 0 && (
                    <span
                      title={`${liveSessions.length} live session${liveSessions.length === 1 ? "" : "s"}${anyBusy ? " · busy" : ""}`}
                      className={cn(
                        "size-1.5 rounded-full shrink-0",
                        anyBusy ? "bg-success animate-pulse" : "bg-success/50",
                      )}
                    />
                  )}
                  <div className="truncate font-mono min-w-0" title={p.decodedPath}>
                    {name}
                    {parent && (
                      <span className="text-muted-foreground/60"> {parent}</span>
                    )}
                  </div>
                </div>
                <div className="text-[11px] text-muted-foreground/80 mt-0.5 flex justify-between gap-2">
                  <span>{p.sessions.length} session{p.sessions.length === 1 ? "" : "s"}</span>
                  {last && <span className="tabular-nums">{formatDate(last.mtimeMs)}</span>}
                </div>
              </ListButton>
            );
          })}
        </div>
      </aside>
      {!fullWidth && <Separator orientation="vertical" />}
    </>
  );
}

function SessionList({
  project,
  selected,
  onSelect,
  open,
  onToggle,
  fullWidth,
}: {
  project: ProjectMeta | null;
  selected: string | null;
  onSelect: (id: string) => void;
  open: boolean;
  onToggle: () => void;
  fullWidth?: boolean;
}) {
  if (!open) return <CollapsedRail label="Sessions" onToggle={onToggle} />;
  return (
    <>
      <aside className={cn(fullWidth ? "w-full flex-1" : "w-72 shrink-0", "flex flex-col min-h-0")}>
        <SidebarHeader
          label="Sessions"
          count={project?.sessions.length}
          onToggleCollapse={fullWidth ? undefined : onToggle}
        />
        <div className="flex-1 min-h-0 overflow-y-auto py-1">
          {!project && (
            <div className="px-3 py-4 text-xs text-muted-foreground">Select a project.</div>
          )}
          {project?.sessions.map((s) => (
            <ListButton
              key={s.id}
              selected={selected === s.id}
              onClick={() => onSelect(s.id)}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                {s.live && (
                  <span
                    title={`live · ${s.live.status}${s.live.name ? ` · ${s.live.name}` : ""}`}
                    className={cn(
                      "size-1.5 rounded-full shrink-0",
                      s.live.status === "busy" ? "bg-success animate-pulse" : "bg-success/50",
                    )}
                  />
                )}
                <div className={cn("truncate", !s.title && "font-mono")}>{s.title ?? s.id}</div>
                {s.subagentCount ? (
                  <span
                    title={`${s.subagentCount} subagent${s.subagentCount === 1 ? "" : "s"}`}
                    className="ml-auto shrink-0 rounded bg-violet/15 px-1 text-[10px] font-medium tabular-nums text-violet"
                  >
                    {s.subagentCount} sub
                  </span>
                ) : null}
              </div>
              <div className="text-[11px] text-muted-foreground/80 mt-0.5 flex justify-between gap-2 tabular-nums">
                <span className="font-mono truncate">
                  {s.id.slice(0, 8)}
                  {s.live?.name ? ` · ${s.live.name}` : ""}
                </span>
                <span className="shrink-0">
                  {formatDate(s.mtimeMs)} · {formatBytes(s.size)}
                </span>
              </div>
            </ListButton>
          ))}
        </div>
      </aside>
      {!fullWidth && <Separator orientation="vertical" />}
    </>
  );
}

function filterEvents(events: SessionEvent[], filters: Filters): SessionEvent[] {
  return events.filter((e) => {
    const k = classifyEvent(e);
    if (filters.hideAttachments && k === "attachment") return false;
    if (filters.hideMeta && (k === "meta" || k === "title" || k === "snapshot")) return false;
    if (filters.hideThinking && k === "thinking-only") return false;
    return true;
  });
}

function isAgentToolUse(e: SessionEvent): boolean {
  return (
    e.type === "assistant" && (e.toolName === "Agent" || e.toolName === "Task") && !!e.toolUseId
  );
}

/**
 * Index subagents by the tool_use id that spawned them. A subagent is only
 * "attached" (rendered inline under its Task/Agent call) if that call is
 * reachable in the transcript — main thread or a parent subagent. Anything
 * else (e.g. the spawning call scrolled past the truncation window) is an
 * orphan, listed at the end so its work is still visible.
 */
function buildSubagentIndex(events: SessionEvent[], subagents: Subagent[]) {
  const attachIds = new Set<string>();
  const collect = (evs: SessionEvent[]) => {
    for (const e of evs) if (isAgentToolUse(e)) attachIds.add(e.toolUseId!);
  };
  collect(events);
  for (const s of subagents) collect(s.events);

  const byToolUse = new Map<string, Subagent>();
  const orphans: Subagent[] = [];
  for (const s of subagents) {
    if (s.toolUseId && attachIds.has(s.toolUseId)) byToolUse.set(s.toolUseId, s);
    else orphans.push(s);
  }
  return { byToolUse, orphans };
}

function CopyControl({
  value,
  title,
  children,
  copiedLabel,
  icon = false,
  className,
}: {
  /** A string, or a thunk resolved at click time (e.g. the live page URL). */
  value: string | (() => string);
  title: string;
  children: React.ReactNode;
  copiedLabel?: React.ReactNode;
  icon?: boolean;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timeout = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timeout);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(typeof value === "function" ? value() : value);
      setCopied(true);
    } catch {
      // Clipboard access can be denied outside a secure context; only show
      // success feedback after the browser confirms the write.
    }
  };

  return (
    <button
      type="button"
      title={title}
      onClick={() => void copy()}
      className={cn(
        "rounded px-1.5 py-0.5 text-[10px] text-muted-foreground transition-colors hover:text-foreground",
        className,
      )}
    >
      {icon ? (
        <>
          {children}
          {copied ? <Check className="size-3 text-success" /> : <Copy className="size-3" />}
        </>
      ) : copied ? (
        copiedLabel ?? children
      ) : (
        children
      )}
    </button>
  );
}

function Transcript({
  state,
  sessionId,
  filters,
  setFilters,
  focus,
  onFocusChange,
  deepLinkTurn,
  onTurnConsumed,
}: {
  state: FetchState;
  sessionId?: string | null;
  filters: Filters;
  setFilters: (f: Filters) => void;
  /**
   * The right-hand pane shows a focused subagent's own transcript. `focus` is a
   * breadcrumb trail: [top-level sub, …, deepest]. Empty = no pane, list runs
   * full width. A sub is pushed by clicking its spawn card; the breadcrumb pops
   * back up the chain, so nested (depth > 1) agents chain naturally.
   */
  focus: Subagent[];
  onFocusChange: (trail: Subagent[]) => void;
  /** One-shot "scroll to turn n" hint from a `?t=<n>` deep link. */
  deepLinkTurn?: { turn: number } | null;
  onTurnConsumed?: () => void;
}) {
  const isMobile = useIsMobile();
  const events = state.status === "ok" ? state.events : [];
  const subagents = state.status === "ok" ? state.subagents : [];
  const visible = useMemo(() => filterEvents(events, filters), [events, filters]);
  const { byToolUse, orphans } = useMemo(
    () => buildSubagentIndex(events, subagents),
    [events, subagents],
  );

  // A card in the main list is a top-level spawn — it starts a fresh trail
  // (appending would fabricate "Main › A › B" for sibling agents). Cards
  // inside the pane chain deeper; re-opening a sub already on the trail pops
  // back to it instead of appending a duplicate ("Main › A › A", dup keys).
  const openSubFromMain = (s: Subagent) => onFocusChange([s]);
  const openSubFromPane = (s: Subagent) => {
    const i = focus.findIndex((f) => f.agentId === s.agentId);
    onFocusChange(i === -1 ? [...focus, s] : focus.slice(0, i + 1));
  };
  const activeIds = useMemo(
    () => new Set(focus.map((s) => s.toolUseId).filter(Boolean) as string[]),
    [focus],
  );

  // Rail spans double as the minimap's subagent bars; the minimap also needs
  // the scroller + row list to measure pixel offsets from.
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLOListElement | null>(null);

  // Toggling Raw JSON reflows every row's height at once (rich preview ⇄ full
  // JSON), so a plain scroll-offset restore lands wrong — ClampBox re-measures a
  // frame later and shoves everything again. Instead, lock onto the row the user
  // is reading: capture it + its offset from the viewport top, flag it for a
  // brief focus highlight, then re-pin it to that same offset across a short
  // settle window so late height changes don't fling the transcript. `showRaw`
  // never changes which rows are visible (that's the Meta/Hooks/Thinking
  // filters), so the captured row index stays valid.
  const anchorRef = useRef<{ idx: number; delta: number } | null>(null);
  const [focusIdx, setFocusIdx] = useState<number | null>(null);
  const captureRawAnchor = () => {
    const sc = scrollRef.current;
    const ol = listRef.current;
    if (!sc || !ol) return;
    const scTop = sc.getBoundingClientRect().top;
    // First row still crossing the top edge — the one the eye is anchored to.
    for (const el of ol.querySelectorAll<HTMLElement>("li[data-ev-idx]")) {
      const r = el.getBoundingClientRect();
      if (r.bottom > scTop + 1) {
        anchorRef.current = { idx: Number(el.dataset.evIdx), delta: r.top - scTop };
        setFocusIdx(anchorRef.current.idx);
        return;
      }
    }
    anchorRef.current = null;
  };
  useLayoutEffect(() => {
    const a = anchorRef.current;
    anchorRef.current = null;
    const sc = scrollRef.current;
    const ol = listRef.current;
    if (!a || !sc || !ol) return;
    let raf = 0;
    let frames = 0;
    // Re-pin every frame through a short window: ClampBox clamps tall JSON one
    // commit after mount, so a one-shot restore would already be a frame stale.
    const pin = () => {
      const el = ol.querySelector<HTMLElement>(`li[data-ev-idx="${a.idx}"]`);
      if (el) {
        const cur = el.getBoundingClientRect().top - sc.getBoundingClientRect().top;
        const diff = cur - a.delta;
        if (Math.abs(diff) > 0.5) sc.scrollTop += diff;
      }
      if (frames++ < 24) raf = requestAnimationFrame(pin);
    };
    pin();
    return () => cancelAnimationFrame(raf);
  }, [filters.showRaw]);
  // Fade the focus highlight out once the toggle has settled.
  useEffect(() => {
    if (focusIdx === null) return;
    const t = setTimeout(() => setFocusIdx(null), 1400);
    return () => clearTimeout(t);
  }, [focusIdx]);

  // Deep link: a `?t=<n>` URL scrolls this transcript to turn n (absolute
  // position in the full stream) once the session loads, then highlights it.
  // If turn n is hidden by the active filters we land on the nearest visible
  // row instead. The rAF lets the target row paint before we scroll; we consume
  // the hint *after* scrolling (consuming first would flip the dep and let this
  // effect's cleanup cancel the pending rAF), so it fires exactly once.
  useEffect(() => {
    if (!deepLinkTurn || state.status !== "ok") return;
    const target = deepLinkTurn.turn - 1;
    let idx = visible.indexOf(events[target]);
    if (idx === -1) {
      // Turn hidden by the active filters — land on the nearest visible row.
      let bestDist = Infinity;
      for (let i = 0; i < visible.length; i++) {
        const d = Math.abs(events.indexOf(visible[i]) - target);
        if (d < bestDist) {
          bestDist = d;
          idx = i;
        }
      }
    }
    if (idx === -1) {
      onTurnConsumed?.();
      return;
    }
    const scrollToRow = () =>
      listRef.current
        ?.querySelector<HTMLElement>(`li[data-ev-idx="${idx}"]`)
        ?.scrollIntoView({ block: "center" });
    // Direct (not rAF — rAF is throttled in a background tab, and a shared turn
    // link often opens in one). One re-scroll absorbs late markdown/ClampBox
    // reflow; consuming inside the timeout keeps it from cancelling itself.
    scrollToRow();
    setFocusIdx(idx);
    const t = setTimeout(() => {
      scrollToRow();
      onTurnConsumed?.();
    }, 250);
    return () => clearTimeout(t);
  }, [deepLinkTurn, state.status]);

  const rail = useMemo(() => buildRail(visible, byToolUse), [visible, byToolUse]);
  const minimapRows = useMemo<MinimapRow[]>(
    () => visible.map((e) => MINIMAP_STYLE[classifyEvent(e)] ?? MINIMAP_DEFAULT),
    [visible],
  );
  const minimapSpans = useMemo<MinimapSpan[]>(
    () =>
      (rail?.spans ?? []).map((s) => ({
        startIdx: s.startIdx,
        endIdx: s.endIdx,
        lane: s.lane,
        active: activeIds.has(s.sub.toolUseId ?? ""),
      })),
    [rail, activeIds],
  );

  const list = (
    <div className="flex min-h-0 flex-1">
      <div className="relative flex min-w-0 flex-1 min-h-0">
        <div
          ref={scrollRef}
          className="min-w-0 flex-1 min-h-0 overflow-y-auto"
        >
          <EventList
            events={events}
            byToolUse={byToolUse}
            filters={filters}
            showRaw={filters.showRaw}
            onOpenSub={openSubFromMain}
            activeIds={activeIds}
            listRef={listRef}
            focusIdx={focusIdx}
            linkTurns
          />
          {orphans.length > 0 && (
            <div className="border-t">
              <div className="px-3 py-2 text-[11px] uppercase tracking-wide text-muted-foreground">
                {orphans.length} unlinked subagent{orphans.length === 1 ? "" : "s"}
              </div>
              <ol className="divide-y">
                {orphans.map((s) => (
                  <li key={s.agentId} className="px-3 py-1.5">
                    <SubagentCard
                      sub={s}
                      active={activeIds.has(s.toolUseId ?? "")}
                      onOpen={() => openSubFromMain(s)}
                    />
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>
        <ScrollJump scrollRef={scrollRef} itemCount={events.length} resetKey={sessionId ?? undefined} />
      </div>
      {!isMobile && visible.length > 30 && (
        <TranscriptMinimap
          scrollRef={scrollRef}
          listRef={listRef}
          rows={minimapRows}
          spans={minimapSpans}
          laneCount={rail?.laneCount ?? 0}
        />
      )}
    </div>
  );

  const pane = focus.length > 0 && (
    <SubagentPane
      trail={focus}
      byToolUse={byToolUse}
      filters={filters}
      showRaw={filters.showRaw}
      onOpenSub={openSubFromPane}
      onTrail={(depth) => onFocusChange(focus.slice(0, depth))}
      onClose={() => onFocusChange([])}
    />
  );

  return (
    <section className="flex-1 min-w-0 min-h-0 flex flex-col">
      {state.status === "idle" && <EmptyDetail title="Pick a session" hint="Choose a session on the left." />}
      {state.status === "loading" && (
        <div className="flex items-center justify-center h-full text-sm text-muted-foreground">
          Loading transcript…
        </div>
      )}
      {state.status === "error" && (
        <div className="p-6 text-sm text-destructive">Error: {state.message}</div>
      )}
      {state.status === "ok" && (
        <>
          <header className="flex shrink-0 min-h-row flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1.5 text-xs">
            <span className="text-muted-foreground">
              <span className="font-medium text-foreground tabular-nums">{visible.length}</span>
              <span> / {state.events.length} events</span>
            </span>
            {state.truncated && (
              <Badge variant="secondary" size="sm">
                truncated to last 2000
              </Badge>
            )}
            {subagents.length > 0 && (
              <Badge variant="secondary" size="sm" className="bg-violet/15 text-violet">
                {subagents.length} subagent{subagents.length === 1 ? "" : "s"}
              </Badge>
            )}
            <div className="ml-auto flex items-center gap-1.5">
              {sessionId && (
                <CopyControl
                  value={sessionId}
                  title="Copy session id"
                  className="inline-flex items-center gap-1 font-mono"
                  icon
                >
                  {sessionId.slice(0, 8)}
                </CopyControl>
              )}
              <Toggle
                active={!filters.hideAttachments}
                onClick={() => setFilters({ ...filters, hideAttachments: !filters.hideAttachments })}
              >
                Hooks
              </Toggle>
              <Toggle
                active={!filters.hideMeta}
                onClick={() => setFilters({ ...filters, hideMeta: !filters.hideMeta })}
              >
                Meta
              </Toggle>
              <Toggle
                active={!filters.hideThinking}
                onClick={() => setFilters({ ...filters, hideThinking: !filters.hideThinking })}
              >
                Thinking
              </Toggle>
              <Toggle
                active={filters.showRaw}
                onClick={() => {
                  captureRawAnchor();
                  setFilters({ ...filters, showRaw: !filters.showRaw });
                }}
              >
                Raw JSON
              </Toggle>
            </div>
          </header>
          <Separator />
          {!pane ? (
            list
          ) : isMobile ? (
            // No room for two columns on a phone — the pane replaces the list.
            pane
          ) : (
            <ResizablePanelGroup orientation="horizontal" className="flex-1 min-h-0">
              <ResizablePanel defaultSize="55%" minSize="30%" className="flex min-h-0 flex-col">
                {list}
              </ResizablePanel>
              <ResizableHandle withHandle />
              <ResizablePanel defaultSize="45%" minSize="25%" className="flex min-h-0 flex-col">
                {pane}
              </ResizablePanel>
            </ResizablePanelGroup>
          )}
        </>
      )}
    </section>
  );
}

// ── CLI view ────────────────────────────────────────────────────────────────
// A reduced, terminal-style replay of the session that mirrors the Claude Code
// CLI: user prompts as `>` lines, assistant turns and tool calls under a `⏺`
// bullet with their results folded into a short `⎿` preview, thinking dimmed.
// Opens pinned to the latest message and scrolls up into history — the way the
// live CLI reads — and drops the meta/hook/system noise the full transcript keeps.

/** Kinds that survive into the reduced CLI stream (tool results fold in separately). */
const CLI_KINDS = new Set<Kind>(["user", "command", "assistant", "thinking-only", "tool"]);
const CLI_MAX_RESULT_LINES = 6;

/** Short, parens-ready argument for a tool call — the CLI's `Tool(arg)` label. */
function cliToolArg(name: string, input: unknown): string {
  if (typeof input !== "object" || input === null) return "";
  const o = input as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  switch (name) {
    case "Bash":
      return truncate(str(o.command), 120);
    case "Read":
    case "Write":
    case "Edit":
      return str(o.file_path);
    case "Glob":
    case "Grep":
      return str(o.pattern);
    case "Skill":
      return str(o.skill);
    case "Task":
    case "Agent":
      return truncate(str(o.description), 100);
    case "WebFetch":
      return str(o.url);
    case "WebSearch":
      return truncate(str(o.query), 100);
    default: {
      const first = Object.values(o).find((v) => typeof v === "string");
      return truncate(typeof first === "string" ? first : "", 100);
    }
  }
}

/** The folded `⎿` result preview under a tool call — first few lines, rest counted. */
function CliResult({ result }: { result: unknown }) {
  const text = toolResultText(result);
  if (text === null) return null;
  const lines = text.replace(/\s+$/, "").split("\n");
  const shown = lines.slice(0, CLI_MAX_RESULT_LINES).join("\n");
  if (!shown.trim()) return null;
  const hidden = Math.max(0, lines.length - CLI_MAX_RESULT_LINES);
  return (
    <div className="mt-0.5 flex gap-1.5 text-muted-foreground">
      <span aria-hidden className="shrink-0 select-none">
        ⎿
      </span>
      <div className="min-w-0 flex-1 overflow-x-auto">
        <pre className="whitespace-pre">{shown}</pre>
        {hidden > 0 && (
          <div className="opacity-60">
            … +{hidden} line{hidden === 1 ? "" : "s"}
          </div>
        )}
      </div>
    </div>
  );
}

// User turns can carry harness-injected <task-notification> / <system-reminder>
// blocks (subagent-completion pings arrive as user messages). Dumped raw they
// fill the reduced CLI stream with angle-bracket noise, so split them out: real
// prompt text renders as the `>` line, task notifications collapse to a compact
// `⎿` line, and system-reminder noise is dropped — matching the CLI's meta-strip.
function CliUserRow({ text }: { text: string }) {
  const segments = useMemo(() => segmentText(text), [text]);
  const prompt = segments
    .filter((s): s is Extract<TextSegment, { kind: "text" }> => s.kind === "text")
    .map((s) => s.text)
    .join("")
    .trim();
  const tasks = segments.filter(
    (s): s is Extract<TextSegment, { kind: "task" }> => s.kind === "task",
  );
  if (!prompt && tasks.length === 0) return null;
  return (
    <div className="my-3">
      {prompt && (
        <div>
          <span className="select-none text-info">&gt; </span>
          <span className="whitespace-pre-wrap break-words text-foreground">{prompt}</span>
        </div>
      )}
      {tasks.map((t, i) => (
        <CliTaskLine key={i} task={t.task} />
      ))}
    </div>
  );
}

/** A task-notification folded to one dim `⎿` line: status + agent summary. */
function CliTaskLine({ task }: { task: TaskNotification }) {
  const label = [task.status, task.summary].filter(Boolean).join(" · ");
  return (
    <div className="mt-1 flex gap-1.5 text-muted-foreground">
      <span aria-hidden className="shrink-0 select-none">
        ⎿
      </span>
      <div className="min-w-0 flex-1 break-words">
        <span className="text-foreground/80">task notification</span>
        {label && <span> · {label}</span>}
      </div>
    </div>
  );
}

function CliRow({
  ev,
  result,
  sub,
  onOpenSub,
}: {
  ev: SessionEvent;
  result?: SessionEvent;
  sub?: Subagent;
  onOpenSub?: (s: Subagent) => void;
}) {
  const kind = classifyEvent(ev);

  if (kind === "user") {
    return <CliUserRow text={ev.text ?? ""} />;
  }

  if (kind === "command") {
    const cmd = parseCommandText(ev.text ?? "");
    const label = cmd
      ? `${cmd.name.startsWith("/") ? "" : "/"}${cmd.name}${cmd.args ? ` ${cmd.args}` : ""}`
      : ev.text?.trim();
    if (!label) return null;
    return (
      <div className="my-3">
        <span className="select-none text-info">&gt; </span>
        <span className="text-info">{label}</span>
      </div>
    );
  }

  if (kind === "thinking-only") {
    return (
      <div className="my-2 flex gap-2 italic text-muted-foreground">
        <span aria-hidden className="shrink-0 select-none text-violet">
          ✻
        </span>
        <div className="line-clamp-3 min-w-0 flex-1 whitespace-pre-wrap break-words">
          {ev.thinking}
        </div>
      </div>
    );
  }

  if (kind === "assistant") {
    if (!ev.text) return null;
    return (
      <div className="my-2 flex gap-2">
        <span aria-hidden className="shrink-0 select-none text-success">
          ⏺
        </span>
        <div className="min-w-0 flex-1 overflow-x-auto">
          <pre className="whitespace-pre-wrap text-foreground">{ev.text}</pre>
        </div>
      </div>
    );
  }

  if (kind === "tool") {
    const name = ev.toolName ?? "tool";
    const arg = cliToolArg(name, ev.toolInput);
    return (
      <div className="my-2 flex gap-2">
        <span aria-hidden className="shrink-0 select-none text-success">
          ⏺
        </span>
        <div className="min-w-0 flex-1">
          <div className="break-words">
            <span className="font-medium text-foreground">{name}</span>
            {arg && <span className="text-muted-foreground">({arg})</span>}
          </div>
          {sub ? (
            <button
              type="button"
              onClick={() => onOpenSub?.(sub)}
              className="mt-0.5 flex gap-1.5 text-left text-violet hover:underline"
            >
              <span aria-hidden className="shrink-0 select-none">
                ⎿
              </span>
              <span>
                {sub.agentType ?? "subagent"} · {sub.events.length} event
                {sub.events.length === 1 ? "" : "s"}
                {sub.truncated ? "+" : ""} · open
              </span>
            </button>
          ) : (
            result && <CliResult result={result.toolResult} />
          )}
        </div>
      </div>
    );
  }

  return null;
}

function CliTranscript({
  state,
  onOpenSub,
}: {
  state: FetchState;
  onOpenSub?: (s: Subagent) => void;
}) {
  const events = state.status === "ok" ? state.events : [];
  const subagents = state.status === "ok" ? state.subagents : [];
  const { byToolUse } = useMemo(
    () => buildSubagentIndex(events, subagents),
    [events, subagents],
  );

  // Pair each tool_use with the user event carrying its result, so the result
  // folds in under the call and its standalone row drops out of the stream.
  const resultByToolUse = useMemo(() => {
    const m = new Map<string, SessionEvent>();
    for (const e of events) if (e.type === "user" && e.toolUseId) m.set(e.toolUseId, e);
    return m;
  }, [events]);

  const rows = useMemo(
    () =>
      events.filter((e) => {
        const k = classifyEvent(e);
        if (k === "tool-result") return false; // folded under its tool call
        return CLI_KINDS.has(k);
      }),
    [events],
  );

  // Open pinned to the latest message and stay glued there as markdown/late
  // content reflows the list taller — until the user scrolls up into history.
  // A one-shot pin lands short on tall sessions because rows keep growing after
  // the initial scroll, so a ResizeObserver re-pins on every content resize while
  // still stuck to the bottom. The pin only ever scrolls *down*, so a decreasing
  // scrollTop is the one unambiguous "user scrolled up" signal — position deltas
  // from our own re-pins never trip it, which a distance-from-bottom check would.
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const stuck = useRef(true);
  const lastTop = useRef(0);
  const syncJump = () => {
    const el = scrollRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (el.scrollTop < lastTop.current - 2) stuck.current = false; // user scrolled up
    else if (dist < 8) stuck.current = true; // rode back down to the bottom
    lastTop.current = el.scrollTop;
  };
  useEffect(() => {
    stuck.current = true;
    const el = scrollRef.current;
    const content = contentRef.current;
    if (!el) return;
    // Markdown mounts, images decode, and Chrome's scroll-anchoring all nudge the
    // scroll after the first paint, so a one-shot pin drifts off the bottom. Keep
    // re-pinning every frame through a short settle window (unless the user has
    // scrolled up), then let the ResizeObserver catch any later reflow.
    let raf = 0;
    let frames = 0;
    const pin = () => {
      if (!stuck.current) return;
      el.scrollTop = el.scrollHeight;
      lastTop.current = el.scrollTop;
      if (frames++ < 60) raf = requestAnimationFrame(pin);
    };
    raf = requestAnimationFrame(pin);
    const ro = content
      ? new ResizeObserver(() => {
          if (stuck.current) {
            el.scrollTop = el.scrollHeight;
            lastTop.current = el.scrollTop;
          }
        })
      : null;
    if (ro && content) ro.observe(content);
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
    };
  }, [state.status, rows.length]);

  if (state.status === "idle")
    return <EmptyDetail title="Pick a session" hint="Choose a session on the left." />;
  if (state.status === "loading")
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        Loading transcript…
      </div>
    );
  if (state.status === "error")
    return <div className="p-6 text-sm text-destructive">Error: {state.message}</div>;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        onScroll={syncJump}
        className="min-h-0 flex-1 overflow-y-auto bg-background px-4 py-3 font-mono text-[12.5px] leading-relaxed"
      >
        <div ref={contentRef}>
          {rows.length === 0 ? (
            <div className="text-sm text-muted-foreground">Nothing to replay in this session.</div>
          ) : (
            rows.map((e, i) => (
              <CliRow
                key={e.uuid ?? i}
                ev={e}
                result={e.toolUseId ? resultByToolUse.get(e.toolUseId) : undefined}
                sub={e.toolUseId ? byToolUse.get(e.toolUseId) : undefined}
                onOpenSub={onOpenSub}
              />
            ))
          )}
        </div>
      </div>
      <ScrollJump
        scrollRef={scrollRef}
        itemCount={rows.length}
        resetKey={rows[0]?.uuid ?? state.status}
        onJump={(d) => {
          stuck.current = d === "bottom";
        }}
      />
    </div>
  );
}

// ── Branch rail (transcript gutter) ─────────────────────────────────────────
// Git-graph gutter for the event list: each linked subagent forks off the main
// trunk at its Task/Agent row and merges back at the tool_result row where its
// work landed, so "which rows ran while this agent was out" reads in place.
// Row-anchored, unlike the Timeline pane which plots the same in wall-clock.

type RailSpan = {
  sub: Subagent;
  startIdx: number;
  /** Last visible row of the span — the result row, or the list end when open. */
  endIdx: number;
  /** No tool_result in view: still running, or the result got truncated away. */
  open: boolean;
  lane: number;
};

type Rail = { spans: RailSpan[]; laneCount: number; laneW: number; width: number };

const RAIL_TRUNK_X = 7;
const RAIL_ANCHOR_Y = 18; // fork/merge height — aligns with the row's badge line

function buildRail(visible: SessionEvent[], byToolUse: Map<string, Subagent>): Rail | null {
  const raw: Array<Omit<RailSpan, "lane">> = [];
  for (const [toolUseId, sub] of byToolUse) {
    const startIdx = visible.findIndex((e) => isAgentToolUse(e) && e.toolUseId === toolUseId);
    if (startIdx === -1) continue; // spawned inside another sub — not this list
    let endIdx = -1;
    for (let i = startIdx + 1; i < visible.length; i++) {
      if (visible[i].type === "user" && visible[i].toolUseId === toolUseId) {
        endIdx = i;
        break;
      }
    }
    const open = endIdx === -1;
    raw.push({ sub, startIdx, endIdx: open ? visible.length - 1 : endIdx, open });
  }
  if (raw.length === 0) return null;
  raw.sort((a, b) => a.startIdx - b.startIdx || b.endIdx - a.endIdx);
  // Greedy lane packing: reuse a lane once its previous span has merged.
  const laneEnds: number[] = [];
  const spans = raw.map((s) => {
    let lane = laneEnds.findIndex((end) => end < s.startIdx);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(s.endIdx);
    } else {
      laneEnds[lane] = s.endIdx;
    }
    return { ...s, lane };
  });
  const laneW = laneEnds.length > 6 ? 6 : 10; // squeeze when very parallel
  return {
    spans,
    laneCount: laneEnds.length,
    laneW,
    width: RAIL_TRUNK_X + laneEnds.length * laneW + 9,
  };
}

/** One row's slice of the rail: pass-through lines, fork/merge connectors, dots. */
function RailGutter({
  rail,
  index,
  activeIds,
  onOpenSub,
}: {
  rail: Rail;
  index: number;
  activeIds: Set<string>;
  onOpenSub: (s: Subagent) => void;
}) {
  const marks = rail.spans.filter((s) => index >= s.startIdx && index <= s.endIdx);
  const dot = rail.laneW === 10 ? 8 : 6;
  return (
    <div className="relative shrink-0" style={{ width: rail.width }}>
      {marks.map((s) => {
        const x = RAIL_TRUNK_X + (s.lane + 1) * rail.laneW;
        const active = activeIds.has(s.sub.toolUseId ?? "");
        const isStart = index === s.startIdx;
        const isEnd = index === s.endIdx && !s.open;
        const count = s.sub.events.length;
        const title = `${s.sub.agentType ?? "subagent"}${
          s.sub.description ? `: ${s.sub.description}` : ""
        } · ${count} event${count === 1 ? "" : "s"}${s.open ? " · no result in view" : ""}`;
        return (
          <span key={s.sub.agentId} className="contents">
            {(isStart || isEnd) && (
              <span
                aria-hidden
                className={cn(
                  "pointer-events-none absolute h-[2px]",
                  active ? "bg-violet" : "bg-violet/45",
                )}
                style={{ left: RAIL_TRUNK_X - 1, width: x - RAIL_TRUNK_X + 2, top: RAIL_ANCHOR_Y }}
              />
            )}
            <button
              type="button"
              onClick={() => onOpenSub(s.sub)}
              title={title}
              aria-label={title}
              className="group/lane absolute inset-y-0 z-[1] cursor-pointer"
              style={{ left: x - rail.laneW / 2 - 1, width: rail.laneW + 2 }}
            >
              <span
                className={cn(
                  "absolute left-1/2 w-[2px] -translate-x-1/2",
                  active ? "bg-violet" : "bg-violet/45 group-hover/lane:bg-violet/80",
                )}
                style={
                  isStart
                    ? { top: RAIL_ANCHOR_Y, bottom: 0 }
                    : isEnd
                      ? { top: 0, height: RAIL_ANCHOR_Y + 2 }
                      : { top: 0, bottom: 0 }
                }
              />
            </button>
            {isStart && (
              <span
                aria-hidden
                className={cn(
                  "pointer-events-none absolute z-[1] rounded-full ring-2 ring-background",
                  active ? "bg-violet" : "bg-violet/70",
                )}
                style={{
                  left: x - dot / 2,
                  top: RAIL_ANCHOR_Y + 1 - dot / 2,
                  width: dot,
                  height: dot,
                }}
              />
            )}
            {isEnd && (
              <span
                aria-hidden
                className="pointer-events-none absolute z-[1] rounded-full bg-violet/70 ring-2 ring-background"
                style={{ left: RAIL_TRUNK_X - 3, top: RAIL_ANCHOR_Y - 2, width: 6, height: 6 }}
              />
            )}
          </span>
        );
      })}
    </div>
  );
}

// Minimap tick styling per event kind — resolved to theme colors at draw time.
const MINIMAP_DEFAULT: MinimapRow = { colorVar: "--muted-foreground", emphasis: 0.25 };
const MINIMAP_STYLE: Partial<Record<Kind, MinimapRow>> = {
  user: { colorVar: "--info", emphasis: 1 },
  command: { colorVar: "--info", emphasis: 0.8 },
  "queued-prompt": { colorVar: "--info", emphasis: 0.8 },
  assistant: { colorVar: "--success", emphasis: 0.7 },
  "thinking-only": { colorVar: "--violet", emphasis: 0.45 },
  tool: { colorVar: "--warning", emphasis: 0.55 },
  "tool-result": { colorVar: "--warning", emphasis: 0.35 },
};

function EventList({
  events,
  byToolUse,
  filters,
  showRaw,
  onOpenSub,
  activeIds,
  listRef,
  focusIdx = null,
  linkTurns = false,
}: {
  events: SessionEvent[];
  byToolUse: Map<string, Subagent>;
  filters: Filters;
  showRaw: boolean;
  onOpenSub: (s: Subagent) => void;
  activeIds: Set<string>;
  listRef?: React.Ref<HTMLOListElement>;
  /** Index of the row to briefly highlight after a Raw JSON toggle. */
  focusIdx?: number | null;
  /** Main transcript only: the #n chip copies a `?t=<turn>` deep link. */
  linkTurns?: boolean;
}) {
  const visible = useMemo(() => filterEvents(events, filters), [events, filters]);
  const rail = useMemo(() => buildRail(visible, byToolUse), [visible, byToolUse]);
  // Turn number = absolute position in the full stream (not the filtered view),
  // so a given row keeps its number as the Meta/Hooks/Thinking filters hide and
  // show siblings — "turn 88" stays turn 88.
  const turnOf = useMemo(() => {
    const m = new Map<SessionEvent, number>();
    events.forEach((e, i) => m.set(e, i + 1));
    return m;
  }, [events]);
  return (
    <ol ref={listRef} className={cn("divide-y", rail && "relative")}>
      {rail && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 w-[2px] bg-muted-foreground/25"
          style={{ left: RAIL_TRUNK_X - 1 }}
        />
      )}
      {visible.map((e, i) => {
        const sub = isAgentToolUse(e) ? byToolUse.get(e.toolUseId!) : undefined;
        return (
          <li key={e.uuid ?? i} data-ev-idx={i} className={cn(rail && "flex")}>
            {rail && (
              <RailGutter rail={rail} index={i} activeIds={activeIds} onOpenSub={onOpenSub} />
            )}
            <div className={cn(rail && "min-w-0 flex-1")}>
              <EventRow
                ev={e}
                showRaw={showRaw}
                focused={i === focusIdx}
                turn={turnOf.get(e)}
                linkTurn={linkTurns}
              />
              {sub && (
                <div className="px-3 pb-2">
                  <SubagentCard
                    sub={sub}
                    active={activeIds.has(sub.toolUseId ?? "")}
                    onOpen={() => onOpenSub(sub)}
                  />
                </div>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * The spawn-point affordance under a Task/Agent row: a clickable card that
 * opens the subagent's full transcript in the adjacent pane. `active` marks the
 * sub currently on the focus trail so the rollup point stays legible.
 */
function SubagentCard({
  sub,
  active,
  onOpen,
}: {
  sub: Subagent;
  active: boolean;
  onOpen: () => void;
}) {
  const count = sub.events.length;
  return (
    <button
      onClick={onOpen}
      className={cn(
        "group flex w-full items-center gap-2 rounded-md border px-2.5 py-1.5 text-left text-xs transition-colors",
        active
          ? "border-violet/60 bg-violet/10"
          : "border-violet/30 bg-violet/[0.03] hover:bg-violet/10",
      )}
    >
      <CornerDownRight className="size-3.5 shrink-0 text-violet/70" />
      <Badge variant="secondary" className="text-[10px] bg-violet/15 text-violet shrink-0">
        subagent
      </Badge>
      {sub.agentType && (
        <span className="font-mono text-foreground shrink-0">{sub.agentType}</span>
      )}
      {sub.description && (
        <span className="truncate text-muted-foreground">{sub.description}</span>
      )}
      <span className="ml-auto flex shrink-0 items-center gap-2 tabular-nums text-muted-foreground">
        <span>
          {count} event{count === 1 ? "" : "s"}
          {sub.truncated ? "+" : ""}
        </span>
        <span className="flex items-center gap-0.5 text-violet group-hover:underline">
          {active ? "viewing" : "open"}
          <ChevronRight className="size-3" />
        </span>
      </span>
    </button>
  );
}

/**
 * The adjacent detail pane: renders the deepest sub on the trail with the same
 * transcript renderer as the main thread. The breadcrumb walks Main › … › here,
 * and Agent rows inside push deeper onto the trail (depth > 1 chaining).
 */
function SubagentPane({
  trail,
  byToolUse,
  filters,
  showRaw,
  onOpenSub,
  onTrail,
  onClose,
}: {
  trail: Subagent[];
  byToolUse: Map<string, Subagent>;
  filters: Filters;
  showRaw: boolean;
  onOpenSub: (s: Subagent) => void;
  onTrail: (depth: number) => void;
  onClose: () => void;
}) {
  const sub = trail[trail.length - 1];
  const count = sub.events.length;
  const activeIds = new Set(trail.map((s) => s.toolUseId).filter(Boolean) as string[]);
  return (
    <div className="flex min-h-0 flex-1 flex-col border-l border-violet/20 bg-violet/[0.02]">
      <header className="flex min-h-row shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 px-3 py-2 text-xs">
        <Bot className="size-3.5 shrink-0 text-violet" />
        <button
          className="text-muted-foreground hover:text-foreground"
          onClick={() => onTrail(0)}
        >
          Main
        </button>
        {trail.map((s, i) => (
          <span key={s.agentId} className="flex items-center gap-1.5">
            <ChevronRight className="size-3 shrink-0 text-muted-foreground/60" />
            <button
              className={cn(
                "max-w-[18rem] truncate",
                i === trail.length - 1
                  ? "font-medium text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
              onClick={() => onTrail(i + 1)}
              title={s.description ?? s.agentType ?? s.agentId}
            >
              {s.agentType ?? "subagent"}
              {s.description ? `: ${s.description}` : ""}
            </button>
          </span>
        ))}
        <span className="ml-auto flex shrink-0 items-center gap-2">
          <span className="tabular-nums text-muted-foreground">
            {count} event{count === 1 ? "" : "s"}
            {sub.truncated ? "+" : ""}
          </span>
          <button
            className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={onClose}
            title="Close subagent pane"
          >
            <X className="size-3.5" />
          </button>
        </span>
      </header>
      <Separator className="bg-violet/20" />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <EventList
          key={sub.agentId}
          events={sub.events}
          byToolUse={byToolUse}
          filters={filters}
          showRaw={showRaw}
          onOpenSub={onOpenSub}
          activeIds={activeIds}
        />
      </div>
    </div>
  );
}

// ── Timeline (git-branch graph) ─────────────────────────────────────────────
// Depicts subagents as branches off the main trunk: fork at the spawning
// tool_use's timestamp, run for their own span (length ∝ duration), merge back
// when the last event lands. Answers "from when" and "how long" — which the
// linear transcript can't show — and each branch clicks through to focus it.

/** Top-level timeline pane: fetch-state shell around {@link TimelineView}. */
function SessionTimeline({
  state,
  focus,
  onPick,
}: {
  state: FetchState;
  focus: Subagent[];
  onPick: (trail: Subagent[]) => void;
}) {
  if (state.status === "idle") {
    return <EmptyDetail title="Pick a session" hint="Choose a session on the left." />;
  }
  if (state.status === "loading") {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        Loading subagents…
      </div>
    );
  }
  if (state.status === "error") {
    return <div className="p-6 text-sm text-destructive">Error: {state.message}</div>;
  }
  return (
    <TimelineView
      mainEvents={state.events}
      subagents={state.subagents}
      trailIds={new Set(focus.map((s) => s.agentId))}
      onSelect={onPick}
    />
  );
}

type Branch = {
  sub: Subagent;
  parentId: string; // "main" or the parent subagent's agentId
  chain: Subagent[]; // ancestors incl. self, top-level first (the focus trail)
  forkMs: number;
  endMs: number;
  lane: number;
};

function toMs(ts?: string): number | null {
  if (!ts) return null;
  const n = Date.parse(ts);
  return Number.isNaN(n) ? null : n;
}

function spanMs(events: SessionEvent[]): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (const e of events) {
    const m = toMs(e.timestamp);
    if (m == null) continue;
    if (m < lo) lo = m;
    if (m > hi) hi = m;
  }
  return lo === Infinity ? null : [lo, hi];
}

function fmtClock(ms: number): string {
  return new Date(ms).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function fmtDur(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m}m ${s % 60}s` : `${m}m`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
}

function buildTimeline(mainEvents: SessionEvent[], subagents: Subagent[]) {
  // Index every Task/Agent spawn across the main thread and all subagents, so a
  // subagent can be linked to the exact call (and container) that spawned it.
  const spawnTs = new Map<string, number>(); // toolUseId → fork timestamp
  const spawnParent = new Map<string, string>(); // toolUseId → container id
  const indexContainer = (id: string, evs: SessionEvent[]) => {
    for (const e of evs) {
      if (
        e.type === "assistant" &&
        (e.toolName === "Agent" || e.toolName === "Task") &&
        e.toolUseId
      ) {
        const m = toMs(e.timestamp);
        if (m != null) spawnTs.set(e.toolUseId, m);
        spawnParent.set(e.toolUseId, id);
      }
    }
  };
  indexContainer("main", mainEvents);
  for (const s of subagents) indexContainer(s.agentId, s.events);

  const byId = new Map(subagents.map((s) => [s.agentId, s]));
  const parentOf = (s: Subagent): string =>
    (s.toolUseId && spawnParent.get(s.toolUseId)) || "main";
  const chainOf = (s: Subagent): Subagent[] => {
    const chain: Subagent[] = [];
    const seen = new Set<string>();
    let cur: Subagent | undefined = s;
    while (cur && !seen.has(cur.agentId)) {
      seen.add(cur.agentId);
      chain.unshift(cur);
      const pid = parentOf(cur);
      cur = pid === "main" ? undefined : byId.get(pid);
    }
    return chain;
  };

  const main = spanMs(mainEvents);
  let t0 = main ? main[0] : Infinity;
  let t1 = main ? main[1] : -Infinity;

  const raw = subagents
    .map((s): Omit<Branch, "lane"> | null => {
      const span = spanMs(s.events);
      if (!span) return null;
      const [startMs, endMs] = span;
      const forkMs = (s.toolUseId ? spawnTs.get(s.toolUseId) : undefined) ?? startMs;
      t0 = Math.min(t0, forkMs);
      t1 = Math.max(t1, endMs);
      return { sub: s, parentId: parentOf(s), chain: chainOf(s), forkMs, endMs };
    })
    .filter((b): b is Omit<Branch, "lane"> => b !== null)
    .sort((a, b) => a.forkMs - b.forkMs);

  // Greedy lane packing: reuse a lane once its previous branch has merged.
  const laneEnds: number[] = [];
  const branches: Branch[] = raw.map((b) => {
    let lane = laneEnds.findIndex((end) => end <= b.forkMs);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(b.endMs);
    } else {
      laneEnds[lane] = b.endMs;
    }
    return { ...b, lane };
  });

  if (t0 === Infinity) return null;
  return { t0, t1: Math.max(t1, t0 + 1000), branches, laneCount: laneEnds.length };
}

function TimelineView({
  mainEvents,
  subagents,
  trailIds,
  onSelect,
}: {
  mainEvents: SessionEvent[];
  subagents: Subagent[];
  trailIds: Set<string>;
  onSelect: (trail: Subagent[]) => void;
}) {
  const tl = useMemo(() => buildTimeline(mainEvents, subagents), [mainEvents, subagents]);
  if (!tl || tl.branches.length === 0) {
    return (
      <EmptyDetail
        title="No timeline"
        hint="No timestamped subagent activity to plot for this session."
      />
    );
  }
  const { t0, t1, branches, laneCount } = tl;

  // Geometry. Time flows downward; length is proportional to wall-clock so a
  // long-running branch reads as a long line.
  const GUTTER = 52; // left column for clock labels
  const TRUNK_X = GUTTER + 12;
  const LANE_W = 22;
  const R = 14; // fork/merge curve radius
  const PAD_T = 20;
  const PAD_B = 28;
  const durMin = (t1 - t0) / 60000;
  const innerH = Math.max(240, Math.min(2400, durMin * 10));
  const H = innerH + PAD_T + PAD_B;
  const yOf = (ms: number) => PAD_T + ((ms - t0) / (t1 - t0)) * innerH;
  const laneX = (lane: number) => TRUNK_X + (lane + 1) * LANE_W;
  const laneByAgent = new Map(branches.map((b) => [b.sub.agentId, b.lane]));
  const parentX = (b: Branch) =>
    b.parentId === "main" ? TRUNK_X : laneX(laneByAgent.get(b.parentId) ?? -1);
  const graphRight = laneX(laneCount - 1) + LANE_W;
  const labelX = graphRight + 12;

  // Branches forked at (nearly) the same moment would stack their labels on
  // top of each other — push each label below the previous one's box.
  // `branches` is already sorted by forkMs.
  const LABEL_H = 52;
  const labelY = new Map<string, number>();
  let prevBottom = -Infinity;
  for (const b of branches) {
    const y = Math.max(yOf(b.forkMs) - 8, prevBottom);
    labelY.set(b.sub.agentId, y);
    prevBottom = y + LABEL_H;
  }
  const contentH = Math.max(H, prevBottom + PAD_B);

  const gridN = Math.min(6, Math.max(2, Math.round(durMin / 12)));
  const grid = Array.from({ length: gridN + 1 }, (_, i) => t0 + ((t1 - t0) * i) / gridN);

  return (
    <div className="min-h-0 flex-1 overflow-auto p-2">
      <div className="relative" style={{ height: contentH, minWidth: labelX + 240 }}>
        {/* clock gridlines */}
        {grid.map((ms, i) => (
          <div
            key={i}
            className="pointer-events-none absolute inset-x-0 flex items-center"
            style={{ top: yOf(ms) }}
          >
            <span className="w-[46px] shrink-0 pr-1 text-right font-mono text-[10px] text-muted-foreground/70">
              {fmtClock(ms)}
            </span>
            <div className="h-px flex-1 bg-border/40" />
          </div>
        ))}

        <svg
          className="absolute inset-0 pointer-events-none"
          width="100%"
          height={H}
          style={{ overflow: "visible" }}
          aria-hidden
        >
          {/* main trunk */}
          <line
            x1={TRUNK_X}
            y1={yOf(t0)}
            x2={TRUNK_X}
            y2={yOf(t1)}
            className="stroke-muted-foreground/50"
            strokeWidth={2}
          />
          {branches.map((b) => {
            const px = parentX(b);
            const bx = laneX(b.lane);
            const fy = yOf(b.forkMs);
            const ey = yOf(b.endMs);
            const on = trailIds.has(b.sub.agentId);
            const stroke = on ? "stroke-violet" : "stroke-violet/45";
            const w = on ? 2.5 : 1.75;
            return (
              <g key={b.sub.agentId} className={cn(stroke, "fill-none")} strokeWidth={w}>
                {/* fork in */}
                <path d={`M ${px} ${fy} C ${px} ${fy + R}, ${bx} ${fy}, ${bx} ${fy + R}`} />
                {/* branch body */}
                <line x1={bx} y1={fy + R} x2={bx} y2={ey} />
                {/* merge back */}
                <path d={`M ${bx} ${ey} C ${bx} ${ey + R}, ${px} ${ey}, ${px} ${ey + R}`} />
              </g>
            );
          })}
        </svg>

        {/* session end/start nodes on trunk */}
        <TimelineNode x={TRUNK_X} y={yOf(t0)} tone="muted" />
        <TimelineNode x={TRUNK_X} y={yOf(t1)} tone="muted" />

        {/* branch nodes + clickable labels */}
        {branches.map((b) => {
          const bx = laneX(b.lane);
          const fy = yOf(b.forkMs);
          const ey = yOf(b.endMs);
          const on = trailIds.has(b.sub.agentId);
          return (
            <div key={b.sub.agentId}>
              <TimelineNode x={parentX(b)} y={fy} tone={on ? "on" : "off"} />
              <TimelineNode x={bx} y={ey} tone={on ? "on" : "off"} />
              <button
                onClick={() => onSelect(b.chain)}
                className={cn(
                  "absolute flex max-w-[230px] flex-col rounded-md border px-2 py-1 text-left text-[11px] leading-tight transition-colors",
                  on
                    ? "border-violet/60 bg-violet/10"
                    : "border-transparent hover:border-violet/40 hover:bg-violet/[0.06]",
                )}
                style={{ left: labelX, top: labelY.get(b.sub.agentId) ?? fy - 8 }}
                title={b.sub.description ?? b.sub.agentType ?? b.sub.agentId}
              >
                <span className="flex items-center gap-1.5">
                  <span className="font-mono text-foreground">
                    {b.sub.agentType ?? "subagent"}
                  </span>
                  {b.sub.spawnDepth && b.sub.spawnDepth > 1 && (
                    <Badge variant="secondary" className="text-[9px] bg-violet/15 text-violet">
                      d{b.sub.spawnDepth}
                    </Badge>
                  )}
                </span>
                {b.sub.description && (
                  <span className="truncate text-muted-foreground">{b.sub.description}</span>
                )}
                <span className="font-mono text-[10px] text-muted-foreground/80">
                  {fmtClock(b.forkMs)} · {fmtDur(b.endMs - b.forkMs)} · {b.sub.events.length} ev
                  {b.sub.truncated ? "+" : ""}
                </span>
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function TimelineNode({
  x,
  y,
  tone,
}: {
  x: number;
  y: number;
  tone: "on" | "off" | "muted";
}) {
  return (
    <span
      className={cn(
        "absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-background",
        tone === "on"
          ? "bg-violet"
          : tone === "off"
            ? "bg-violet/60"
            : "bg-muted-foreground/50",
      )}
      style={{ left: x, top: y }}
    />
  );
}

type Kind =
  | "user"
  | "command"
  | "command-output"
  | "caveat"
  | "assistant"
  | "thinking-only"
  | "tool"
  | "tool-result"
  | "attachment"
  | "system"
  | "queue"
  | "queued-prompt"
  | "mode"
  | "hook"
  | "snapshot"
  | "title"
  | "pr"
  | "meta";

const KIND_STYLES: Record<Kind, string> = {
  user: "bg-info/15 text-info",
  command: "bg-info/15 text-info",
  "command-output": "bg-muted text-muted-foreground",
  caveat: "bg-muted text-muted-foreground",
  assistant: "bg-success/15 text-success",
  "thinking-only": "bg-violet/15 text-violet",
  tool: "bg-warning/15 text-warning",
  "tool-result": "bg-warning/10 text-warning",
  attachment: "bg-muted text-muted-foreground",
  system: "bg-muted text-muted-foreground",
  queue: "bg-info/10 text-info",
  "queued-prompt": "bg-info/15 text-info",
  mode: "bg-muted text-muted-foreground",
  hook: "bg-muted text-muted-foreground",
  snapshot: "bg-muted text-muted-foreground",
  title: "bg-muted text-muted-foreground",
  pr: "bg-info/15 text-info",
  meta: "bg-muted text-muted-foreground",
};

function classifyEvent(ev: SessionEvent): Kind {
  if (ev.type === "user") {
    if (ev.toolUseId) return "tool-result";
    if (ev.text && parseCommandText(ev.text)) return "command";
    if (ev.text && parseLocalCommandOutput(ev.text)) return "command-output";
    if (ev.text && isLocalCommandCaveat(ev.text)) return "caveat";
    return "user";
  }
  if (ev.type === "assistant") {
    if (ev.toolName) return "tool";
    if (!ev.text && ev.thinking) return "thinking-only";
    return "assistant";
  }
  if (ev.type === "attachment") return "attachment";
  if (ev.type === "system") return "system";
  if (ev.type === "queue-operation") return "queue";
  if (ev.type === "last-prompt") return "queued-prompt";
  if (ev.type === "permission-mode" || ev.type === "mode") return "mode";
  if (ev.type === "progress" && ev.hookProgress) return "hook";
  if (ev.type === "file-history-snapshot" || ev.type === "file-history-delta") return "snapshot";
  if (ev.type === "ai-title" || ev.type === "custom-title" || ev.type === "agent-name") return "title";
  if (ev.type === "pr-link") return "pr";
  return "meta";
}

function EventRow({
  ev,
  showRaw,
  focused = false,
  turn,
  linkTurn = false,
}: {
  ev: SessionEvent;
  showRaw: boolean;
  focused?: boolean;
  /** 1-based turn number for this row. */
  turn?: number;
  /** When set, the #n chip copies a `?t=<turn>` deep link; else the uuid. */
  linkTurn?: boolean;
}) {
  const kind = classifyEvent(ev);
  return (
    <div
      className={cn(
        // Ring/tint fade out via transition once the post-toggle highlight
        // clears; ring uses box-shadow so it never nudges layout.
        "px-3 py-2 hover:bg-muted/40 transition-[background-color,box-shadow] duration-700",
        ev.isAgentProgress && "border-l-2 border-violet/50 bg-violet/[0.03]",
        focused && "bg-info/10 ring-2 ring-inset ring-info duration-150",
      )}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground mb-1">
        {turn !== undefined && (
          <CopyControl
            value={
              linkTurn
                ? () => `${window.location.origin}${window.location.pathname}?t=${turn}`
                : ev.uuid ?? String(turn)
            }
            title={
              linkTurn
                ? "Copy link to this turn"
                : ev.uuid
                  ? `Copy id · ${ev.uuid}`
                  : "Copy turn number"
            }
            copiedLabel="copied"
            className="-ml-1.5 font-mono tabular-nums text-muted-foreground/60"
          >
            #{turn}
          </CopyControl>
        )}
        <Badge variant="secondary" className={cn("text-[10px]", KIND_STYLES[kind])}>
          {kind}
        </Badge>
        {ev.isAgentProgress && (
          <Badge variant="secondary" className="text-[10px] bg-violet/15 text-violet">
            sub-agent{ev.agentId ? ` ${ev.agentId.slice(0, 8)}` : ""}
          </Badge>
        )}
        {ev.timestamp && <span className="font-mono">{formatTime(ev.timestamp, true)}</span>}
        {ev.toolName && <span className="font-mono text-foreground">{ev.toolName}</span>}
        {ev.attachmentType && <span className="font-mono">{ev.attachmentType}</span>}
        {ev.type !== "user" && ev.type !== "assistant" && (
          <span className="font-mono">{ev.type}</span>
        )}
        <span className="ml-auto font-mono">{formatBytes(ev.raw_size)}</span>
      </div>
      {showRaw ? <RawJson value={ev.raw} /> : <EventBody ev={ev} kind={kind} />}
    </div>
  );
}

function EventBody({ ev, kind }: { ev: SessionEvent; kind: Kind }) {
  if (kind === "command") {
    const command = parseCommandText(ev.text ?? "");
    if (!command) return null;
    const name = command.name.startsWith("/") ? command.name : `/${command.name}`;
    const normalizeName = (value: string) => value.replace(/^\/+/, "");
    const showMessage =
      command.message && normalizeName(command.message) !== normalizeName(command.name);
    return (
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <span className="rounded border border-border bg-muted/40 px-1.5 py-0.5 text-xs font-mono">
            {name}
          </span>
          {command.args && <span className="font-mono text-sm">{command.args}</span>}
        </div>
        {showMessage && (
          <div className="text-xs text-muted-foreground">{command.message}</div>
        )}
      </div>
    );
  }
  if (kind === "command-output") {
    const out = parseLocalCommandOutput(ev.text ?? "");
    if (out) return <LocalCommandOutputBody out={out} />;
  }
  if (kind === "caveat") {
    return (
      <Disclosure
        label={
          <span className="text-xs text-muted-foreground italic">local command caveat</span>
        }
      >
        <pre className="mt-1 whitespace-pre-wrap text-muted-foreground px-3 py-2 bg-muted/30 rounded">
          {localCommandCaveatText(ev.text ?? "")}
        </pre>
      </Disclosure>
    );
  }
  if (kind === "assistant") {
    return (
      <div className="space-y-2">
        {ev.text && <SegmentedText text={ev.text} />}
        {ev.thinking && (
          <Disclosure
            label={
              <span className="italic">
                thinking ({ev.thinking.length.toLocaleString("en-US")} chars)
              </span>
            }
          >
            <pre className="mt-1 whitespace-pre-wrap text-muted-foreground italic px-3 py-2 bg-muted/30 rounded">
              {ev.thinking}
            </pre>
          </Disclosure>
        )}
        {!ev.text && !ev.thinking && (
          <span className="text-xs text-muted-foreground italic">(no text content)</span>
        )}
      </div>
    );
  }
  if (kind === "user") {
    return (
      <div className="space-y-2">
        {ev.text && <SegmentedText text={ev.text} plain />}
        {ev.thinking && (
          <Disclosure
            label={
              <span className="italic">
                thinking ({ev.thinking.length.toLocaleString("en-US")} chars)
              </span>
            }
          >
            <pre className="mt-1 whitespace-pre-wrap text-muted-foreground italic px-3 py-2 bg-muted/30 rounded">
              {ev.thinking}
            </pre>
          </Disclosure>
        )}
        {!ev.text && !ev.thinking && (
          <span className="text-xs text-muted-foreground italic">(no text content)</span>
        )}
      </div>
    );
  }
  if (kind === "thinking-only") {
    return (
      <pre className="text-xs whitespace-pre-wrap text-muted-foreground italic px-3 py-2 bg-muted/30 rounded leading-relaxed">
        {ev.thinking}
      </pre>
    );
  }
  if (kind === "tool") {
    return <ToolUseBody name={ev.toolName ?? ""} input={ev.toolInput} />;
  }
  if (kind === "tool-result") {
    return <ToolResultBody toolName={ev.toolName} result={ev.toolResult} />;
  }
  if (kind === "attachment") {
    return <AttachmentBody ev={ev} />;
  }
  if (kind === "queue") {
    return <QueueOpBody ev={ev} />;
  }
  if (kind === "queued-prompt") {
    return <SegmentedText text={ev.lastPrompt ?? "(no prompt)"} plain />;
  }
  if (kind === "mode") {
    return (
      <div className="text-sm font-mono">
        {ev.type === "permission-mode" ? "permission mode" : "mode"} →{" "}
        <span className="text-foreground">{ev.permissionMode ?? ev.mode ?? "?"}</span>
      </div>
    );
  }
  if (kind === "title") {
    const label =
      ev.type === "agent-name" ? "agent name" : ev.type === "custom-title" ? "title (user)" : "title (ai)";
    return (
      <div className="text-sm font-mono">
        <span className="text-muted-foreground">{label} → </span>
        <span className="text-foreground">{ev.titleText ?? ev.agentName ?? "?"}</span>
      </div>
    );
  }
  if (kind === "pr") {
    const pr = ev.prLink;
    if (!pr) return null;
    return (
      <div className="text-sm font-mono">
        <span className="text-muted-foreground">pull request → </span>
        {pr.url ? (
          <a
            href={pr.url}
            target="_blank"
            rel="noreferrer"
            className="text-info hover:underline"
          >
            {pr.repository ?? ""}#{pr.number ?? "?"}
          </a>
        ) : (
          <span className="text-foreground">
            {pr.repository ?? ""}#{pr.number ?? "?"}
          </span>
        )}
      </div>
    );
  }
  if (kind === "hook") {
    return <HookProgressBody ev={ev} />;
  }
  if (kind === "system") {
    return <SystemBody ev={ev} />;
  }
  if (kind === "snapshot") {
    if (ev.type === "file-history-delta") {
      return (
        <div className="text-xs text-muted-foreground font-mono">
          file backup delta
          {ev.deltaInfo?.trackingPath ? ` · ${ev.deltaInfo.trackingPath}` : ""}
          {ev.deltaInfo?.snapshotMessageId
            ? ` · ${ev.deltaInfo.snapshotMessageId.slice(0, 8)}`
            : ""}
        </div>
      );
    }
    const id = ev.snapshotInfo?.messageId;
    return (
      <div className="text-xs text-muted-foreground font-mono">
        file backup snapshot
        {id ? ` · ${id.slice(0, 8)}` : ""}
        {ev.snapshotInfo?.isSnapshotUpdate ? " · update" : ""}
      </div>
    );
  }
  // meta — show structured fields
  return <MetaBody ev={ev} />;
}

function QueueOpBody({ ev }: { ev: SessionEvent }) {
  const op = ev.queueOperation;
  if (!op) return null;
  return (
    <div className="space-y-1.5">
      <div className="text-xs font-mono text-muted-foreground">
        <span className="text-foreground">{op.operation}</span>
      </div>
      {op.content && (
        <Disclosure
          label={`content (${op.content.length.toLocaleString("en-US")} chars)`}
          defaultOpen={op.content.length < 400}
        >
          <ClampBox className="mt-1">
            <SegmentedText
              text={op.content}
              plain
              preClassName="whitespace-pre-wrap text-sm bg-muted/30 rounded px-3 py-2"
            />
          </ClampBox>
        </Disclosure>
      )}
    </div>
  );
}

function HookProgressBody({ ev }: { ev: SessionEvent }) {
  const h = ev.hookProgress;
  if (!h) return null;
  return (
    <div className="text-xs font-mono text-muted-foreground flex flex-wrap gap-x-3">
      {h.hookEvent && (
        <span>
          <span className="opacity-60">event=</span>
          {h.hookEvent}
        </span>
      )}
      {h.hookName && (
        <span>
          <span className="opacity-60">hook=</span>
          {h.hookName}
        </span>
      )}
      {h.command && (
        <span>
          <span className="opacity-60">cmd=</span>
          {h.command}
        </span>
      )}
    </div>
  );
}

function LocalCommandOutputBody({ out }: { out: { stdout: string; stderr: string } }) {
  if (!out.stdout && !out.stderr) {
    return <span className="text-xs text-muted-foreground italic">(no output)</span>;
  }
  return (
    <div className="space-y-1.5">
      {out.stdout && (
        <div>
          <div className="text-[10px] uppercase tracking-wide text-muted-foreground">stdout</div>
          <ClampBox>
            <pre className="text-xs whitespace-pre-wrap bg-muted/30 rounded px-3 py-2 font-mono">
              {out.stdout}
            </pre>
          </ClampBox>
        </div>
      )}
      {out.stderr && (
        <div>
          <div className="text-[10px] uppercase tracking-wide text-muted-foreground">stderr</div>
          <ClampBox>
            <pre className="text-xs text-destructive whitespace-pre-wrap bg-muted/30 rounded px-3 py-2 font-mono">
              {out.stderr}
            </pre>
          </ClampBox>
        </div>
      )}
    </div>
  );
}

function SystemBody({ ev }: { ev: SessionEvent }) {
  const subtype = ev.systemSubtype;
  const content = ev.systemContent;
  const localCommandOutput = content ? parseLocalCommandOutput(content) : null;
  return (
    <div className="space-y-1.5">
      {subtype && (
        <div className="text-[11px] font-mono text-muted-foreground">
          <span className="opacity-60">subtype=</span>
          {subtype}
        </div>
      )}
      {localCommandOutput ? (
        <LocalCommandOutputBody out={localCommandOutput} />
      ) : content ? (
        <ClampBox>
          <pre className="text-xs whitespace-pre-wrap bg-muted/30 rounded px-3 py-2 font-mono">
            {stripAnsi(content)}
          </pre>
        </ClampBox>
      ) : (
        <MetaBody ev={ev} />
      )}
    </div>
  );
}

function ToolUseBody({ name, input }: { name: string; input: unknown }) {
  if (typeof input !== "object" || input === null) {
    return (
      <pre className="text-xs bg-muted/40 rounded px-3 py-2 overflow-x-auto font-mono">
        {String(input)}
      </pre>
    );
  }
  const obj = input as Record<string, unknown>;

  // Bash gets a real terminal block
  if (name === "Bash" && typeof obj.command === "string") {
    return (
      <div className="space-y-1.5">
        <Terminal command={obj.command} />
        {Boolean(obj.description || obj.run_in_background || obj.timeout) && (
          <div className="text-[11px] text-muted-foreground font-mono flex flex-wrap gap-x-3">
            {typeof obj.description === "string" && <span>{obj.description}</span>}
            {obj.run_in_background ? <span>· background</span> : null}
            {obj.timeout ? <span>· timeout {String(obj.timeout)}ms</span> : null}
          </div>
        )}
      </div>
    );
  }

  const summary = summarizeToolInput(name, input);
  return (
    <div className="space-y-1.5">
      {summary && (
        <div className="text-sm font-mono whitespace-pre-wrap break-all">{summary}</div>
      )}
      <Disclosure
        label={summary ? "all parameters" : "input"}
        defaultOpen={!summary}
      >
        <KeyValueGrid obj={obj} />
      </Disclosure>
    </div>
  );
}

function summarizeToolInput(name: string, input: unknown): string | null {
  if (typeof input !== "object" || input === null) return null;
  const o = input as Record<string, unknown>;
  switch (name) {
    case "Bash":
      return typeof o.command === "string" ? `$ ${o.command}` : null;
    case "Read":
      return typeof o.file_path === "string" ? `read ${o.file_path}` : null;
    case "Write":
      return typeof o.file_path === "string" ? `write ${o.file_path}` : null;
    case "Edit": {
      const fp = typeof o.file_path === "string" ? o.file_path : null;
      const old = typeof o.old_string === "string" ? o.old_string : null;
      const nw = typeof o.new_string === "string" ? o.new_string : null;
      return fp ? `edit ${fp}\n  - ${truncate(old, 80)}\n  + ${truncate(nw, 80)}` : null;
    }
    case "Glob":
      return typeof o.pattern === "string" ? `glob ${o.pattern}` : null;
    case "Grep":
      return typeof o.pattern === "string"
        ? `grep "${o.pattern}"${o.path ? ` in ${o.path}` : ""}`
        : null;
    case "Skill":
      return typeof o.skill === "string" ? `skill ${o.skill}` : null;
    case "Agent":
      return typeof o.description === "string"
        ? `agent: ${o.description}${o.subagent_type ? ` [${o.subagent_type}]` : ""}`
        : null;
    case "WebFetch":
      return typeof o.url === "string" ? `fetch ${o.url}` : null;
    case "WebSearch":
      return typeof o.query === "string" ? `search "${o.query}"` : null;
    case "TaskCreate":
      return typeof o.title === "string" ? `task: ${o.title}` : null;
    case "TaskUpdate":
      return o.id ? `update task ${o.id}${o.status ? ` → ${o.status}` : ""}` : null;
    default:
      return null;
  }
}

function truncate(s: string | null, n: number): string {
  if (!s) return "";
  const oneline = s.replace(/\s+/g, " ");
  return oneline.length > n ? oneline.slice(0, n) + "…" : oneline;
}

function ToolResultBody({ toolName, result }: { toolName?: string; result: unknown }) {
  const text = toolResultText(result);
  if (text === null) {
    return (
      <ClampBox collapsedHeight={384}>
        <pre className="text-xs bg-muted/30 rounded px-3 py-2 whitespace-pre-wrap font-mono">
          {JSON.stringify(result, null, 2)}
        </pre>
      </ClampBox>
    );
  }
  if (toolName === "Bash") {
    return <Terminal output={text} bare />;
  }
  return (
    <Terminal output={text} bare language={toolName?.toLowerCase()} />
  );
}

function toolResultText(result: unknown): string | null {
  if (typeof result === "string") return result;
  if (Array.isArray(result)) {
    return (result as Array<Record<string, unknown>>)
      .map((p) => (p.type === "text" ? String(p.text ?? "") : `[${p.type}]`))
      .join("\n");
  }
  return null;
}

function AttachmentBody({ ev }: { ev: SessionEvent }) {
  const att = (ev.raw as { attachment?: Record<string, unknown> })?.attachment;
  if (!att) return <div className="text-xs text-muted-foreground">{ev.attachmentSummary}</div>;
  const hookName = typeof att.hookName === "string" ? att.hookName : null;
  const hookEvent = typeof att.hookEvent === "string" ? att.hookEvent : null;
  const command = typeof att.command === "string" ? att.command : undefined;
  const exitCode = typeof att.exitCode === "number" ? att.exitCode : undefined;
  const durationMs = typeof att.durationMs === "number" ? att.durationMs : undefined;
  const content = typeof att.content === "string" ? att.content : "";
  const stdout = typeof att.stdout === "string" ? att.stdout : "";
  const stderr = typeof att.stderr === "string" ? att.stderr : "";
  const body = content || stdout || "";

  const isHook = command !== undefined || hookName !== null;
  if (isHook) {
    return (
      <div className="space-y-2">
        {(hookName || hookEvent || durationMs !== undefined) && (
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] font-mono text-muted-foreground">
            {hookName && (
              <span>
                <span className="opacity-60">hook=</span>
                {hookName}
              </span>
            )}
            {hookEvent && (
              <span>
                <span className="opacity-60">event=</span>
                {hookEvent}
              </span>
            )}
            {durationMs !== undefined && (
              <span>
                <span className="opacity-60">took=</span>
                {durationMs}ms
              </span>
            )}
          </div>
        )}
        <Terminal command={command} output={body} exitCode={exitCode} />
        {stderr && body !== stderr && (
          <Terminal output={stderr} bare className="border-destructive/40" />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {body && (
        <ClampBox>
          <SegmentedText
            text={body}
            plain
            preClassName="text-xs bg-muted/30 rounded px-3 py-2 whitespace-pre-wrap font-mono"
          />
        </ClampBox>
      )}
    </div>
  );
}

function MetaBody({ ev }: { ev: SessionEvent }) {
  const r = ev.raw as Record<string, unknown>;
  const skipped = new Set([
    "type",
    "uuid",
    "parentUuid",
    "timestamp",
    "sessionId",
    "version",
    "userType",
    "entrypoint",
    "cwd",
    "gitBranch",
    "isSidechain",
    "permissionMode",
  ]);
  const interesting = Object.entries(r).filter(([k]) => !skipped.has(k));
  if (interesting.length === 0) {
    return <div className="text-xs text-muted-foreground italic">(no extra fields)</div>;
  }
  return <KeyValueGrid obj={Object.fromEntries(interesting)} />;
}

function KeyValueGrid({ obj }: { obj: Record<string, unknown> }) {
  return (
    <div className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 text-xs font-mono mt-1">
      {Object.entries(obj).map(([k, v]) => (
        <ValueRow key={k} k={k} v={v} />
      ))}
    </div>
  );
}

function ValueRow({ k, v }: { k: string; v: unknown }) {
  const isLong = typeof v === "string" && (v.length > 120 || v.includes("\n"));
  const isObject = v !== null && typeof v === "object";
  return (
    <>
      <div className="text-muted-foreground">{k}</div>
      <div className="min-w-0">
        {isLong ? (
          <ClampBox>
            <pre className="whitespace-pre-wrap bg-muted/30 rounded px-2 py-1">
              {String(v)}
            </pre>
          </ClampBox>
        ) : isObject ? (
          <ClampBox>
            <pre className="whitespace-pre-wrap bg-muted/30 rounded px-2 py-1">
              {JSON.stringify(v, null, 2)}
            </pre>
          </ClampBox>
        ) : (
          <div className="break-all">{formatScalar(v)}</div>
        )}
      </div>
    </>
  );
}

function formatScalar(v: unknown): string {
  if (v === null) return "null";
  if (v === undefined) return "undefined";
  if (typeof v === "string") return v;
  return JSON.stringify(v);
}

function RawJson({ value }: { value: unknown }) {
  return (
    <ClampBox className="mt-1" collapsedHeight={384}>
      <pre className="px-3 py-2 bg-muted/40 rounded whitespace-pre-wrap font-mono text-xs">
        {JSON.stringify(value, null, 2)}
      </pre>
    </ClampBox>
  );
}

function Disclosure({
  label,
  defaultOpen,
  className,
  children,
}: {
  label: React.ReactNode;
  defaultOpen?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Collapsible defaultOpen={defaultOpen} className={cn("text-xs", className)}>
      <CollapsibleTrigger className="group flex items-center gap-1 text-muted-foreground hover:text-foreground transition-colors">
        <ChevronRight className="size-3 shrink-0 transition-transform group-data-[state=open]:rotate-90" />
        {label}
      </CollapsibleTrigger>
      <CollapsibleContent>{children}</CollapsibleContent>
    </Collapsible>
  );
}

// Renders message/attachment/queue text, lifting <task-notification> and
// <system-reminder> blocks out of the raw stream into structured cards. Plain
// runs render as-before: a <pre> (plain) or markdown (assistant). preClassName
// keeps each call site's original <pre> styling for the no-tag fast path.
function SegmentedText({
  text,
  plain,
  preClassName = "text-sm whitespace-pre-wrap font-sans leading-relaxed",
}: {
  text: string;
  plain?: boolean;
  preClassName?: string;
}) {
  const segments = useMemo(() => segmentText(text), [text]);
  const renderPlain = (t: string, key?: number) =>
    plain ? (
      <pre key={key} className={preClassName}>
        {t}
      </pre>
    ) : (
      <MarkdownBody key={key} className="text-sm leading-relaxed">
        {t}
      </MarkdownBody>
    );

  // Fast path: no tag blocks — render exactly as the original branch did.
  if (segments.length === 1 && segments[0].kind === "text") return renderPlain(text);

  return (
    <div className="space-y-2">
      {segments.map((seg, i) => {
        if (seg.kind === "task") return <TaskNotificationCard key={i} task={seg.task} />;
        if (seg.kind === "reminder") return <SystemReminderBlock key={i} text={seg.text} />;
        const trimmed = seg.text.trim();
        return trimmed ? renderPlain(trimmed, i) : null;
      })}
    </div>
  );
}

function TaskNotificationCard({ task }: { task: TaskNotification }) {
  const shortId = task.taskId ? task.taskId.slice(0, 12) : "";
  return (
    <div className="rounded-md border border-border bg-muted/20 px-3 py-2 space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
          <Bell className="size-3" /> task notification
        </span>
        {task.status && (
          <span
            className={cn(
              "rounded px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide",
              taskStatusClasses(task.status),
            )}
          >
            {task.status}
          </span>
        )}
        {shortId && <span className="font-mono text-[10px] text-muted-foreground">{shortId}</span>}
      </div>
      {task.summary && <div className="text-sm leading-relaxed">{task.summary}</div>}
      {task.result && (
        <Disclosure
          label={
            <span className="italic">
              result ({task.result.length.toLocaleString("en-US")} chars)
            </span>
          }
          defaultOpen={task.result.length < 600}
        >
          <div className="mt-1 rounded bg-muted/30 px-3 py-2">
            <MarkdownBody className="text-sm leading-relaxed">{task.result}</MarkdownBody>
          </div>
        </Disclosure>
      )}
      {task.outputFile && (
        <div
          className="font-mono text-[10px] text-muted-foreground truncate"
          title={task.outputFile}
        >
          {task.outputFile}
        </div>
      )}
    </div>
  );
}

function SystemReminderBlock({ text }: { text: string }) {
  return (
    <Disclosure
      className="rounded-md border border-dashed border-border bg-muted/10 px-3 py-1.5"
      label={
        <span className="italic">
          system reminder ({text.length.toLocaleString("en-US")} chars)
        </span>
      }
    >
      <pre className="mt-1 whitespace-pre-wrap text-muted-foreground text-xs bg-muted/30 rounded px-3 py-2">
        {text}
      </pre>
    </Disclosure>
  );
}
