"use client";

import { useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import {
  DetailHeader,
  EmptyDetail,
  FileBrowser,
  formatDate,
  type FileBrowserItem,
} from "@/components/file-browser";
import { cn } from "@/lib/utils";
import type { TaskItem, TaskListMeta, TasksData, TaskStatus } from "@/lib/tasks";

type FetchState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ok"; items: TaskItem[] }
  | { status: "error"; message: string };

const STATUS_STYLES: Record<TaskStatus, string> = {
  completed: "bg-success/15 text-success",
  in_progress: "bg-warning/15 text-warning",
  pending: "bg-muted text-muted-foreground",
};

const STATUS_LABEL: Record<TaskStatus, string> = {
  completed: "completed",
  in_progress: "in progress",
  pending: "pending",
};

function shortId(s: string): string {
  if (s.length <= 12) return s;
  return `${s.slice(0, 12)}…`;
}

function truncate(s: string, n: number): string {
  if (s.length <= n) return s;
  return `${s.slice(0, n)}…`;
}

export function TasksView({ data, rootPath }: { data: TasksData; rootPath: string }) {
  const [selected, setSelected] = useState<string | null>(
    data.entries[0]?.id ?? null,
  );
  const [fetchState, setFetchState] = useState<FetchState>({ status: "idle" });

  useEffect(() => {
    if (!selected) {
      setFetchState({ status: "idle" });
      return;
    }
    let cancelled = false;
    setFetchState({ status: "loading" });
    fetch(`/api/task?id=${encodeURIComponent(selected)}`)
      .then(async (r) => {
        const body = await r.json();
        if (cancelled) return;
        if (!r.ok) {
          setFetchState({ status: "error", message: body?.error ?? r.statusText });
        } else {
          setFetchState({ status: "ok", items: body.items ?? [] });
        }
      })
      .catch((e) => {
        if (cancelled) return;
        setFetchState({ status: "error", message: String(e) });
      });
    return () => {
      cancelled = true;
    };
  }, [selected]);

  const current = useMemo(
    () => data.entries.find((e) => e.id === selected) ?? null,
    [data.entries, selected],
  );

  if (data.entries.length === 0) {
    return (
      <div className="flex h-full w-full items-center justify-center">
        <EmptyDetail
          title="No tasks yet"
          hint="Task lists live in ~/.claude/tasks, one directory per session. They'll show up here when Claude Code writes them."
        />
      </div>
    );
  }

  const items: FileBrowserItem[] = data.entries.map((e) => ({
    id: e.id,
    title: truncate(e.headline || "(untitled)", 80),
    subtitle: shortId(e.id),
    meta: (
      <span className="font-mono text-[10px]">
        {e.completedCount}/{e.totalCount} · {formatDate(e.mtimeMs)}
      </span>
    ),
  }));

  return (
    <FileBrowser
      label="Tasks"
      items={items}
      selected={selected}
      onSelect={setSelected}
      width="w-80"
      filterPlaceholder="filter tasks…"
      hint={
        <>
          Task lists are the newer per-session tracker (TaskCreate/TaskUpdate) with dependencies. One
          directory of numbered <span className="font-mono">.json</span> files per session under{" "}
          <span className="font-mono">~/.claude/tasks/</span>.
        </>
      }
      detail={
        current ? (
          <TaskListDetail entry={current} state={fetchState} rootPath={rootPath} />
        ) : (
          <EmptyDetail title="Select a task list" hint="Pick a session on the left." />
        )
      }
    />
  );
}

function TaskListDetail({
  entry,
  state,
  rootPath,
}: {
  entry: TaskListMeta;
  state: FetchState;
  rootPath: string;
}) {
  return (
    <>
      <DetailHeader
        title={truncate(entry.headline || "(untitled)", 100)}
        subtitle={<span className="font-mono">session {entry.id}</span>}
        meta={`${entry.completedCount}/${entry.totalCount} completed${
          entry.inProgressCount ? ` · ${entry.inProgressCount} in progress` : ""
        } · ${formatDate(entry.mtimeMs)}`}
        filePath={`${rootPath}/tasks/${entry.id}`}
      />
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3">
        {state.status === "loading" && (
          <div className="text-xs text-muted-foreground">Loading…</div>
        )}
        {state.status === "error" && (
          <div className="text-xs text-destructive">Error: {state.message}</div>
        )}
        {state.status === "ok" && <TaskList items={state.items} />}
      </div>
    </>
  );
}

function TaskList({ items }: { items: TaskItem[] }) {
  if (items.length === 0) {
    return <div className="text-xs text-muted-foreground italic">(empty)</div>;
  }
  const subjectById = new Map(items.map((t) => [t.id, t.subject]));
  return (
    <ol className="space-y-1.5">
      {items.map((t) => (
        <li
          key={t.id}
          className="flex items-start gap-2.5 rounded border border-border/60 px-2.5 py-1.5"
        >
          <span className="mt-0.5 shrink-0 w-6 text-right font-mono text-[10px] text-muted-foreground tabular-nums">
            #{t.id}
          </span>
          <Badge
            variant="secondary"
            size="sm"
            className={cn("mt-0.5 shrink-0", STATUS_STYLES[t.status])}
          >
            {STATUS_LABEL[t.status]}
          </Badge>
          <div className="min-w-0 flex-1">
            <div
              className={cn(
                "text-xs leading-relaxed",
                t.status === "completed" && "line-through text-muted-foreground",
              )}
            >
              {t.subject || "(no subject)"}
            </div>
            {t.description && t.description !== t.subject && (
              <div className="text-[11px] text-muted-foreground mt-0.5 whitespace-pre-wrap">
                {t.description}
              </div>
            )}
            {(t.blockedBy.length > 0 || t.blocks.length > 0) && (
              <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] font-mono text-muted-foreground">
                {t.blockedBy.length > 0 && (
                  <span title={t.blockedBy.map((id) => subjectById.get(id) ?? id).join(", ")}>
                    <span className="opacity-60">blocked by </span>
                    {t.blockedBy.map((id) => `#${id}`).join(" ")}
                  </span>
                )}
                {t.blocks.length > 0 && (
                  <span title={t.blocks.map((id) => subjectById.get(id) ?? id).join(", ")}>
                    <span className="opacity-60">blocks </span>
                    {t.blocks.map((id) => `#${id}`).join(" ")}
                  </span>
                )}
              </div>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}
