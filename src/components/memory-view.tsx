"use client";

import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { MemoryData, MemoryEntry, MemoryType } from "@/lib/memory";
import { Markdown } from "@/components/markdown";
import {
  DetailHeader,
  ListButton,
  MarkdownScroll,
  MasterDetail,
  SidebarHeader,
} from "@/components/file-browser";

const TYPE_STYLES: Record<MemoryType, string> = {
  user: "bg-info/15 text-info",
  feedback: "bg-warning/15 text-warning",
  project: "bg-success/15 text-success",
  reference: "bg-violet/15 text-violet",
  index: "bg-muted text-muted-foreground",
  unknown: "bg-muted text-muted-foreground",
};

type ScopeGroup = { scope: string; entries: MemoryEntry[] };

export function MemoryView({ data, rootPath }: { data: MemoryData; rootPath: string }) {
  const [selected, setSelected] = useState<string | null>(
    data.entries[0]?.filePath ?? (data.index ? "__index__" : null),
  );
  const [filter, setFilter] = useState("");

  const needle = filter.trim().toLowerCase();
  const visibleEntries = useMemo(
    () =>
      needle
        ? data.entries.filter(
            (e) =>
              e.name.toLowerCase().includes(needle) ||
              e.description.toLowerCase().includes(needle) ||
              e.type.toLowerCase().includes(needle) ||
              e.scope.toLowerCase().includes(needle),
          )
        : data.entries,
    [data.entries, needle],
  );

  const groups = useMemo(() => {
    const out: ScopeGroup[] = [];
    let current: ScopeGroup | null = null;
    for (const e of visibleEntries) {
      if (!current || current.scope !== e.scope) {
        current = { scope: e.scope, entries: [] };
        out.push(current);
      }
      current.entries.push(e);
    }
    return out;
  }, [visibleEntries]);

  if (data.entries.length === 0 && !data.index) {
    return (
      <EmptyState
        title="No memories yet"
        hint="Memory files live in ~/.claude/memory and per project in ~/.claude/projects/<project>/memory. They'll show up here once Claude Code starts saving them."
      />
    );
  }

  const current =
    selected === "__index__"
      ? null
      : data.entries.find((e) => e.filePath === selected) ?? null;
  const showIndex = selected === "__index__" && data.index;

  return (
    <MasterDetail
      backLabel="Memory"
      aside={
        <>
          <SidebarHeader
            label="Memory"
            count={needle ? visibleEntries.length : data.entries.length}
            filter={filter}
            onFilterChange={setFilter}
            filterPlaceholder="filter memories…"
          />
          <div className="flex-1 min-h-0 overflow-y-auto py-1">
            {data.index && !needle && (
              <ListButton
                selected={selected === "__index__"}
                onClick={() => setSelected("__index__")}
              >
                <span className="font-mono">MEMORY.md</span>
                <div className="text-[11px] text-muted-foreground/80 mt-0.5">Index</div>
              </ListButton>
            )}
            {groups.map((g) => (
              <section key={g.scope || "__global__"}>
                <div className="sticky top-0 z-10 bg-background/95 backdrop-blur px-3 pt-2 pb-1 text-[10px] font-mono text-muted-foreground/80 truncate border-b border-border/50">
                  {g.scope || "global"}
                </div>
                {g.entries.map((e) => (
                  <ListButton
                    key={e.filePath}
                    selected={selected === e.filePath}
                    onClick={() => setSelected(e.filePath)}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={cn("truncate", e.type === "index" && "font-mono")}>
                        {e.name}
                      </span>
                      <Badge variant="secondary" size="sm" className={cn("shrink-0", TYPE_STYLES[e.type])}>
                        {e.type}
                      </Badge>
                    </div>
                    {e.description && (
                      <div className="text-[11px] text-muted-foreground/80 line-clamp-2 mt-0.5">
                        {e.description}
                      </div>
                    )}
                  </ListButton>
                ))}
              </section>
            ))}
          </div>
        </>
      }
      detail={
        <>
          <div className="flex h-10 items-center px-4 border-b text-[11px] text-muted-foreground shrink-0">
            <span className="truncate">
              Memories are persistent notes Claude saves across sessions — global (<span className="font-mono">~/.claude/memory</span>)
              and per project (<span className="font-mono">projects/&lt;project&gt;/memory</span>):{" "}
              <span className="font-mono">user</span>, <span className="font-mono">feedback</span>,{" "}
              <span className="font-mono">project</span>, <span className="font-mono">reference</span>.
            </span>
          </div>
          {current ? (
            <MemoryDetail entry={current} />
          ) : showIndex && data.index ? (
            <IndexView raw={data.index} rootPath={rootPath} />
          ) : (
            <EmptyState title="Select a memory" hint="Pick a file on the left." />
          )}
        </>
      }
    />
  );
}

function MemoryDetail({ entry }: { entry: MemoryEntry }) {
  return (
    <>
      <DetailHeader
        title={entry.name}
        subtitle={entry.description || undefined}
        meta={entry.scope ? `${entry.scope} · ${entry.file}` : entry.file}
        filePath={entry.filePath}
        badges={
          <Badge variant="secondary" size="sm" className={TYPE_STYLES[entry.type]}>
            {entry.type}
          </Badge>
        }
      />
      <MarkdownScroll>
        {entry.body ? <Markdown>{entry.body}</Markdown> : <span className="text-sm text-muted-foreground italic">(empty body)</span>}
      </MarkdownScroll>
    </>
  );
}

function IndexView({ raw, rootPath }: { raw: string; rootPath: string }) {
  return (
    <>
      <DetailHeader
        title="MEMORY.md"
        subtitle="Top-level index of all global memories."
        filePath={`${rootPath}/memory/MEMORY.md`}
      />
      <MarkdownScroll>
        {raw ? <Markdown>{raw}</Markdown> : <span className="text-sm text-muted-foreground italic">(empty body)</span>}
      </MarkdownScroll>
    </>
  );
}

function EmptyState({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="flex flex-col items-center justify-center h-full w-full text-center px-6">
      <h2 className="text-sm font-medium">{title}</h2>
      <p className="text-xs text-muted-foreground mt-1 max-w-sm">{hint}</p>
    </div>
  );
}
