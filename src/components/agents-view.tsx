"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import {
  DetailHeader,
  EmptyDetail,
  FileBrowser,
  MarkdownScroll,
  type FileBrowserItem,
} from "@/components/file-browser";
import { Markdown } from "@/components/markdown";
import { cn } from "@/lib/utils";
import type { AgentEntry, AgentsData } from "@/lib/agents";

export function AgentsView({ data, rootPath }: { data: AgentsData; rootPath: string }) {
  const [selected, setSelected] = useState<string | null>(
    data.entries[0]?.file ?? null,
  );

  if (data.entries.length === 0) {
    return (
      <div className="flex h-full w-full items-center justify-center">
        <EmptyDetail
          title="No agents yet"
          hint="Agent files live in ~/.claude/agents. Add a markdown file with frontmatter to define one."
        />
      </div>
    );
  }

  const current = data.entries.find((e) => e.file === selected) ?? null;

  const items: FileBrowserItem[] = data.entries.map((e) => ({
    id: e.file,
    title: e.name,
    subtitle: e.description || undefined,
    meta: e.model ? (
      <Badge variant="secondary" size="sm">
        {e.model}
      </Badge>
    ) : undefined,
  }));

  return (
    <FileBrowser
      label="Agents"
      items={items}
      selected={selected}
      onSelect={setSelected}
      filterPlaceholder="filter agents…"
      hint={
        <>
          Agents are specialized sub-Claudes you can dispatch from the main session. Each lives in{" "}
          <span className="font-mono">~/.claude/agents/</span> as a markdown file with frontmatter (name, description, model).
        </>
      }
      detail={
        current ? (
          <AgentDetail entry={current} rootPath={rootPath} />
        ) : (
          <EmptyDetail title="Select an agent" hint="Pick a file on the left." />
        )
      }
    />
  );
}

function AgentDetail({ entry, rootPath }: { entry: AgentEntry; rootPath: string }) {
  return (
    <>
      <DetailHeader
        title={entry.name}
        subtitle={entry.description || undefined}
        meta={entry.file}
        filePath={`${rootPath}/agents/${entry.file}`}
        badges={
          <>
            {entry.model && (
              <Badge variant="secondary" size="sm">
                {entry.model}
              </Badge>
            )}
            {entry.color && (
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                <span
                  aria-hidden
                  className={cn(
                    "inline-block h-3 w-3 rounded-full border border-border",
                  )}
                  style={{ backgroundColor: entry.color }}
                />
                {entry.color}
              </span>
            )}
          </>
        }
      />
      <MarkdownScroll>
        {entry.body ? (
          <Markdown>{entry.body}</Markdown>
        ) : (
          <span className="text-sm text-muted-foreground italic">(empty body)</span>
        )}
      </MarkdownScroll>
    </>
  );
}
