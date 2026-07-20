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
import type { TodoItem, TodoMeta, TodosData } from "@/lib/todos";

type TodoStatus = TodoItem["status"];

type FetchState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ok"; items: TodoItem[] }
  | { status: "error"; message: string };

const STATUS_STYLES: Record<TodoStatus, string> = {
  completed: "bg-success/15 text-success",
  in_progress: "bg-warning/15 text-warning",
  pending: "bg-muted text-muted-foreground",
};

const STATUS_LABEL: Record<TodoStatus, string> = {
  completed: "completed",
  in_progress: "in progress",
  pending: "pending",
};

function shortId(s: string): string {
  if (s.length <= 8) return s;
  return `${s.slice(0, 8)}…`;
}

function truncate(s: string, n: number): string {
  if (s.length <= n) return s;
  return `${s.slice(0, n)}…`;
}

export function TodosView({ data, rootPath }: { data: TodosData; rootPath: string }) {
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
    fetch(`/api/todo?id=${encodeURIComponent(selected)}`)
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
          title="No todos yet"
          hint="Todo files live in ~/.claude/todos. They'll show up here when Claude Code writes them."
        />
      </div>
    );
  }

  const items: FileBrowserItem[] = data.entries.map((e) => ({
    id: e.id,
    title: truncate(e.firstItem || "(untitled)", 80),
    subtitle: `${shortId(e.sessionId)} / ${shortId(e.agentId)}`,
    meta: (
      <span className="font-mono text-[10px]">
        {e.completedCount}/{e.totalCount} · {formatDate(e.mtimeMs)}
      </span>
    ),
  }));

  return (
    <FileBrowser
      label="Todos"
      items={items}
      selected={selected}
      onSelect={setSelected}
      width="w-80"
      filterPlaceholder="filter todos…"
      hint={
        <>
          Todo files are per-session task lists Claude tracks via TaskCreate/TaskUpdate. One{" "}
          <span className="font-mono">.json</span> per session under <span className="font-mono">~/.claude/todos/</span>.
        </>
      }
      detail={
        current ? (
          <TodoDetail entry={current} state={fetchState} rootPath={rootPath} />
        ) : (
          <EmptyDetail title="Select a todo" hint="Pick a file on the left." />
        )
      }
    />
  );
}

function TodoDetail({
  entry,
  state,
  rootPath,
}: {
  entry: TodoMeta;
  state: FetchState;
  rootPath: string;
}) {
  return (
    <>
      <DetailHeader
        title={truncate(entry.firstItem || "(untitled)", 100)}
        subtitle={
          <span className="font-mono">
            session {shortId(entry.sessionId)} · agent {shortId(entry.agentId)}
          </span>
        }
        meta={`${entry.completedCount}/${entry.totalCount} completed · ${formatDate(entry.mtimeMs)}`}
        filePath={`${rootPath}/todos/${entry.id}.json`}
      />
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3">
        {state.status === "loading" && (
          <div className="text-xs text-muted-foreground">Loading…</div>
        )}
        {state.status === "error" && (
          <div className="text-xs text-destructive">Error: {state.message}</div>
        )}
        {state.status === "ok" && <TodoList items={state.items} />}
      </div>
    </>
  );
}

function TodoList({ items }: { items: TodoItem[] }) {
  if (items.length === 0) {
    return <div className="text-xs text-muted-foreground italic">(empty)</div>;
  }
  return (
    <ol className="space-y-1.5">
      {items.map((it, i) => (
        <li
          key={i}
          className="flex items-start gap-2.5 rounded border border-border/60 px-2.5 py-1.5"
        >
          <Badge
            variant="secondary"
            size="sm" className={cn("mt-0.5 shrink-0", STATUS_STYLES[it.status])}
          >
            {STATUS_LABEL[it.status]}
          </Badge>
          <div className="min-w-0 flex-1">
            <div
              className={cn(
                "text-xs leading-relaxed",
                it.status === "completed" && "line-through text-muted-foreground",
              )}
            >
              {it.content}
            </div>
            {it.activeForm && it.activeForm !== it.content && (
              <div className="text-[11px] text-muted-foreground mt-0.5 italic">
                {it.activeForm}
              </div>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}
