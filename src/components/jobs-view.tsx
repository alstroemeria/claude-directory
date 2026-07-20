"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import {
  DetailHeader,
  EmptyDetail,
  FileBrowser,
  formatTime,
  type FileBrowserItem,
} from "@/components/file-browser";
import { cn } from "@/lib/utils";
import type { JobEntry, JobsData } from "@/lib/jobs";

const STATE_STYLES: Record<string, string> = {
  working: "bg-warning/15 text-warning",
  blocked: "bg-destructive/15 text-destructive",
  done: "bg-success/15 text-success",
};

function stateStyle(state: string): string {
  return STATE_STYLES[state] ?? "bg-muted text-muted-foreground";
}

function formatIso(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.valueOf())) return iso;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function JobsView({ data, rootPath }: { data: JobsData; rootPath: string }) {
  const [selected, setSelected] = useState<string | null>(
    data.entries[0]?.id ?? null,
  );

  if (data.entries.length === 0) {
    return (
      <div className="flex h-full w-full items-center justify-center">
        <EmptyDetail
          title="No jobs yet"
          hint="Background jobs live in ~/.claude/jobs, one directory per job with a state.json and timeline.jsonl."
        />
      </div>
    );
  }

  const current = data.entries.find((e) => e.id === selected) ?? null;

  const items: FileBrowserItem[] = data.entries.map((e) => ({
    id: e.id,
    title: e.name || e.id,
    subtitle: e.detail || undefined,
    meta: (
      <span className="flex items-center gap-1.5">
        <Badge variant="secondary" size="sm" className={stateStyle(e.state)}>
          {e.state || "?"}
        </Badge>
      </span>
    ),
  }));

  return (
    <FileBrowser
      label="Jobs"
      items={items}
      selected={selected}
      onSelect={setSelected}
      width="w-80"
      filterPlaceholder="filter jobs…"
      hint={
        <>
          Background jobs are long-running agent sessions Claude Code tracks under{" "}
          <span className="font-mono">~/.claude/jobs/</span> — state plus an event timeline.
        </>
      }
      detail={
        current ? (
          <JobDetail entry={current} rootPath={rootPath} />
        ) : (
          <EmptyDetail title="Select a job" hint="Pick one on the left." />
        )
      }
    />
  );
}

function JobDetail({ entry, rootPath }: { entry: JobEntry; rootPath: string }) {
  return (
    <>
      <DetailHeader
        title={entry.name || entry.id}
        subtitle={entry.detail || undefined}
        meta={
          <>
            {entry.cwd}
            {entry.sessionId ? ` · session ${entry.sessionId.slice(0, 8)}` : ""}
            {entry.tokens !== null ? ` · ${entry.tokens.toLocaleString("en-US")} tokens` : ""}
            {entry.createdAt ? ` · ${formatIso(entry.createdAt)} → ${formatIso(entry.updatedAt)}` : ""}
          </>
        }
        filePath={`${rootPath}/jobs/${entry.id}/state.json`}
        badges={
          <>
            <Badge variant="secondary" size="sm" className={stateStyle(entry.state)}>
              {entry.state || "?"}
            </Badge>
            {entry.tempo && (
              <Badge variant="secondary" size="sm">
                {entry.tempo}
              </Badge>
            )}
            {entry.inFlight && entry.inFlight.tasks > 0 && (
              <Badge variant="secondary" size="sm" className="bg-warning/15 text-warning">
                {entry.inFlight.tasks} in flight
              </Badge>
            )}
          </>
        }
      />
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3">
        {entry.timeline.length === 0 ? (
          <div className="text-xs text-muted-foreground italic">(no timeline)</div>
        ) : (
          <ol className="space-y-0">
            {entry.timeline.map((t, i) => (
              <li
                key={i}
                className="flex items-start gap-2.5 border-b border-border/50 py-1.5 last:border-b-0"
              >
                <span className="shrink-0 w-24 font-mono text-[10px] text-muted-foreground tabular-nums pt-0.5">
                  {t.at ? `${formatIso(t.at)} ${formatTime(t.at)}` : ""}
                </span>
                <Badge
                  variant="secondary"
                  size="sm"
                  className={cn("shrink-0", stateStyle(t.state))}
                >
                  {t.state || "?"}
                </Badge>
                <div className="min-w-0 flex-1 text-xs leading-relaxed">
                  {t.detail || <span className="text-muted-foreground italic">(no detail)</span>}
                  {t.text && (
                    <div className="mt-0.5 text-[11px] text-muted-foreground line-clamp-3">
                      {t.text}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </>
  );
}
