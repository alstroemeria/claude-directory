"use client";

import path from "path";
import { useEffect, useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { EmptyDetail, Toggle, formatTime } from "@/components/file-browser";
import type { HistoryData, HistoryEntry, PastedRef } from "@/lib/history";
import type { ProjectMeta } from "@/lib/sessions";

type FetchState =
  | { status: "loading" }
  | { status: "ok"; data: HistoryData }
  | { status: "error"; message: string };

const PAGE_STEP = 500;

type HistoryViewProps = {
  initial: HistoryData;
  rootPath: string;
  projects: ProjectMeta[];
  projectsPath: string;
  onSelect: (path: string, isDir: boolean) => void;
};

export function HistoryView({
  initial,
  rootPath: _rootPath,
  projects,
  projectsPath,
  onSelect,
}: HistoryViewProps) {
  const [limit, setLimit] = useState<number>(
    Math.max(initial.entries.length, PAGE_STEP),
  );
  const [state, setState] = useState<FetchState>({
    status: "ok",
    data: initial,
  });

  useEffect(() => {
    let cancelled = false;
    if (limit === Math.max(initial.entries.length, PAGE_STEP)) {
      // first render — already have initial data
      return;
    }
    setState((s) =>
      s.status === "ok" ? s : { status: "loading" },
    );
    fetch(`/api/history?limit=${limit}`)
      .then(async (r) => {
        const body = await r.json();
        if (cancelled) return;
        if (!r.ok) {
          setState({ status: "error", message: body?.error ?? r.statusText });
        } else {
          setState({ status: "ok", data: body });
        }
      })
      .catch((e) => {
        if (cancelled) return;
        setState({ status: "error", message: String(e) });
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [limit]);

  const data = state.status === "ok" ? state.data : null;
  const [filter, setFilter] = useState("");
  const filteredEntries = useMemo(() => {
    if (!data) return [];
    const needle = filter.trim().toLowerCase();
    if (!needle) return data.entries;
    return data.entries.filter((e) => {
      return (
        e.display.toLowerCase().includes(needle) ||
        (e.project ?? "").toLowerCase().includes(needle)
      );
    });
  }, [data, filter]);
  const groups = useMemo(() => groupByDate(filteredEntries), [filteredEntries]);
  const projectByPath = useMemo(
    () => new Map(projects.map((project) => [project.decodedPath, project])),
    [projects],
  );
  const canLoadMore = data ? data.entries.length < data.total : false;

  if (state.status === "ok" && state.data.entries.length === 0) {
    return (
      <div className="flex h-full w-full items-center justify-center">
        <EmptyDetail
          title="No history yet"
          hint="History lives in ~/.claude/history.jsonl. It'll fill up as you use Claude Code."
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full min-h-0 w-full">
      <div className="border-b px-4 py-1.5 flex items-center gap-3 shrink-0">
        <span className="text-[11px] text-muted-foreground">
          User prompts (the inputs you typed) from{" "}
          <span className="font-mono">~/.claude/history.jsonl</span>.
        </span>
        <input
          type="text"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="filter prompts…"
          className="ml-auto bg-transparent text-xs outline-none placeholder:text-muted-foreground/60 border-b border-transparent focus:border-border w-48"
        />
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto">
        {state.status === "loading" && !data && (
          <div className="p-4 text-xs text-muted-foreground">Loading…</div>
        )}
        {state.status === "error" && (
          <div className="p-4 text-xs text-destructive">Error: {state.message}</div>
        )}
        {data &&
          groups.map((g) => (
            <section key={g.label}>
              <div className="sticky top-0 z-10 bg-background/95 backdrop-blur px-4 py-1.5 border-b text-xs text-muted-foreground">
                {g.label}
              </div>
              <ul className="divide-y">
                {g.entries.map((e, i) => (
                  <li key={`${e.timestamp}-${i}`}>
                    <HistoryRow
                      entry={e}
                      project={projectByPath.get(e.project)}
                      projectsPath={projectsPath}
                      onSelect={onSelect}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ))}
      </div>
      {data && (
        <footer className="border-t px-4 py-2 flex items-center justify-between gap-3 shrink-0 text-xs">
          <div className="text-muted-foreground">
            showing{" "}
            <span className="font-medium text-foreground tabular-nums">{filteredEntries.length}</span>
            {filter && (
              <>
                {" "}of <span className="font-medium text-foreground tabular-nums">{data.entries.length}</span> loaded
              </>
            )}
            {" "}/ <span className="font-medium text-foreground tabular-nums">{data.total}</span> total
          </div>
          <div className="flex items-center gap-2">
            {state.status === "loading" && (
              <span className="text-muted-foreground">loading…</span>
            )}
            {canLoadMore && (
              <Toggle
                active={false}
                onClick={() => setLimit((l) => Math.min(l + PAGE_STEP, 5000))}
                disabled={state.status === "loading"}
              >
                load more (+{PAGE_STEP})
              </Toggle>
            )}
          </div>
        </footer>
      )}
    </div>
  );
}

function HistoryRow({
  entry,
  project,
  projectsPath,
  onSelect,
}: {
  entry: HistoryEntry;
  project?: ProjectMeta;
  projectsPath: string;
  onSelect: (path: string, isDir: boolean) => void;
}) {
  const sessionId =
    project &&
    entry.sessionId &&
    project.sessions.some((session) => session.id === entry.sessionId)
      ? entry.sessionId
      : null;

  return (
    <div className="px-4 py-2.5 hover:bg-muted/40">
      <div className="text-xs whitespace-pre-wrap leading-relaxed break-words">
        {entry.display}
      </div>
      {entry.pasted.length > 0 && (
        <div className="mt-1 space-y-1">
          {entry.pasted.map((p) => (
            <PasteBlock key={p.key} paste={p} />
          ))}
        </div>
      )}
      <div className="mt-1.5 flex items-center gap-3 text-[11px] text-muted-foreground flex-wrap">
        {entry.project &&
          (project ? (
            <>
              <button
                type="button"
                className="font-mono truncate transition-colors hover:text-foreground hover:underline"
                title="Open project sessions"
                onClick={() => onSelect(path.join(projectsPath, project.name), true)}
              >
                {entry.project}
              </button>
              {sessionId && (
                <button
                  type="button"
                  className="font-mono truncate transition-colors hover:text-foreground hover:underline"
                  title="Open session transcript"
                  onClick={() =>
                    onSelect(path.join(projectsPath, project.name, `${sessionId}.jsonl`), false)
                  }
                >
                  session {sessionId.slice(0, 8)}
                </button>
              )}
            </>
          ) : (
            <span className="font-mono truncate">{entry.project}</span>
          ))}
        <span className="font-mono ml-auto tabular-nums">{entry.timestamp ? formatTime(entry.timestamp) : ""}</span>
      </div>
    </div>
  );
}

function stripAnsi(s: string): string {
  return s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");
}

type PasteFetch =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ok"; content: string; truncated: boolean }
  | { status: "error"; message: string };

function PasteBlock({ paste }: { paste: PastedRef }) {
  const [open, setOpen] = useState(false);
  const [fetched, setFetched] = useState<PasteFetch>({ status: "idle" });

  useEffect(() => {
    if (!open || !paste.hash || fetched.status !== "idle") return;
    let cancelled = false;
    setFetched({ status: "loading" });
    fetch(`/api/paste?hash=${encodeURIComponent(paste.hash)}`)
      .then(async (r) => {
        const body = await r.json();
        if (cancelled) return;
        if (!r.ok) {
          setFetched({ status: "error", message: body?.error ?? r.statusText });
        } else {
          setFetched({ status: "ok", content: body.content ?? "", truncated: !!body.truncated });
        }
      })
      .catch((e) => {
        if (cancelled) return;
        setFetched({ status: "error", message: String(e) });
      });
    return () => {
      cancelled = true;
    };
  }, [open, paste.hash, fetched.status]);

  const inline = paste.content != null;
  const body =
    inline
      ? { status: "ok" as const, content: paste.content ?? "", truncated: !!paste.contentTruncated }
      : fetched;

  return (
    <div className="text-xs">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="group flex items-center gap-1 text-muted-foreground hover:text-foreground transition-colors"
      >
        <ChevronRight className={cn("size-3 shrink-0 transition-transform", open && "rotate-90")} />
        <span className="font-mono text-[11px]">
          pasted #{paste.key}
          {paste.hash ? ` · ${paste.hash.slice(0, 8)}` : ""}
        </span>
      </button>
      {open && (
        <div className="mt-1">
          {body.status === "loading" && (
            <div className="text-[11px] text-muted-foreground">Loading…</div>
          )}
          {body.status === "error" && (
            <div className="text-[11px] text-destructive">Error: {body.message}</div>
          )}
          {body.status === "ok" && (
            <pre className="whitespace-pre-wrap font-mono text-[11px] bg-muted/30 rounded px-3 py-2 max-h-72 overflow-auto">
              {stripAnsi(body.content) || "(empty)"}
              {body.truncated ? "\n… (truncated)" : ""}
            </pre>
          )}
          {body.status === "idle" && !paste.hash && (
            <div className="text-[11px] text-muted-foreground italic">(no content recorded)</div>
          )}
        </div>
      )}
    </div>
  );
}

type Group = { label: string; entries: HistoryEntry[] };

function groupByDate(entries: HistoryEntry[]): Group[] {
  const groups: Group[] = [];
  let current: Group | null = null;
  for (const e of entries) {
    const label = dateLabel(e.timestamp);
    if (!current || current.label !== label) {
      current = { label, entries: [] };
      groups.push(current);
    }
    current.entries.push(e);
  }
  return groups;
}

function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.valueOf();
}

function dateLabel(ms: number): string {
  if (!ms) return "Unknown";
  const today = startOfDay(Date.now());
  const that = startOfDay(ms);
  const day = 24 * 60 * 60 * 1000;
  if (that === today) return "Today";
  if (that === today - day) return "Yesterday";
  const d = new Date(ms);
  const sameYear = new Date().getFullYear() === d.getFullYear();
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: sameYear ? undefined : "numeric",
  });
}
