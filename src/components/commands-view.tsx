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
import type { CommandEntry, CommandsData } from "@/lib/commands";

export function CommandsView({ data, rootPath }: { data: CommandsData; rootPath: string }) {
  const [selected, setSelected] = useState<string | null>(
    data.entries[0]?.file ?? null,
  );

  if (data.entries.length === 0) {
    return (
      <div className="flex h-full w-full items-center justify-center">
        <EmptyDetail
          title="No commands yet"
          hint="Slash commands live in ~/.claude/commands. Add a markdown file to define one — its filename becomes the command name."
        />
      </div>
    );
  }

  const current = data.entries.find((e) => e.file === selected) ?? null;

  const items: FileBrowserItem[] = data.entries.map((e) => ({
    id: e.file,
    title: <span className="font-mono">/{e.name}</span>,
    subtitle: e.description || undefined,
  }));

  return (
    <FileBrowser
      label="Commands"
      items={items}
      selected={selected}
      onSelect={setSelected}
      filterPlaceholder="filter commands…"
      hint={
        <>
          Custom slash commands — markdown prompts you invoke with{" "}
          <span className="font-mono">/&lt;name&gt;</span>. Each lives in{" "}
          <span className="font-mono">~/.claude/commands/</span>.
        </>
      }
      detail={
        current ? (
          <CommandDetail entry={current} rootPath={rootPath} />
        ) : (
          <EmptyDetail title="Select a command" hint="Pick a file on the left." />
        )
      }
    />
  );
}

function CommandDetail({ entry, rootPath }: { entry: CommandEntry; rootPath: string }) {
  return (
    <>
      <DetailHeader
        title={<span className="font-mono">/{entry.name}</span>}
        subtitle={entry.description || undefined}
        meta={
          entry.allowedTools ? (
            <>allowed-tools: {entry.allowedTools}</>
          ) : (
            entry.file
          )
        }
        filePath={`${rootPath}/commands/${entry.file}`}
        badges={
          entry.argumentHint ? (
            <Badge variant="secondary" size="sm" className="font-mono">
              {entry.argumentHint}
            </Badge>
          ) : undefined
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
