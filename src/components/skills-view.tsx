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
import type { SkillEntry, SkillsData } from "@/lib/skills";

export function SkillsView({ data, rootPath }: { data: SkillsData; rootPath: string }) {
  const [selected, setSelected] = useState<string | null>(
    data.entries[0]?.id ?? null,
  );

  if (data.entries.length === 0) {
    return (
      <div className="flex h-full w-full items-center justify-center">
        <EmptyDetail
          title="No skills yet"
          hint="Skills live in ~/.claude/skills. Each skill is a directory containing SKILL.md."
        />
      </div>
    );
  }

  const current = data.entries.find((e) => e.id === selected) ?? null;

  const items: FileBrowserItem[] = data.entries.map((e) => ({
    id: e.id,
    title: e.name,
    subtitle: e.description || undefined,
  }));

  return (
    <FileBrowser
      label="Skills"
      items={items}
      selected={selected}
      onSelect={setSelected}
      filterPlaceholder="filter skills…"
      hint={
        <>
          Skills extend Claude with reusable capabilities. Each is a directory in{" "}
          <span className="font-mono">~/.claude/skills/</span> with a <span className="font-mono">SKILL.md</span> describing when to trigger.
        </>
      }
      detail={
        current ? (
          <SkillDetail entry={current} rootPath={rootPath} />
        ) : (
          <EmptyDetail title="Select a skill" hint="Pick a skill on the left." />
        )
      }
    />
  );
}

function SkillDetail({ entry, rootPath }: { entry: SkillEntry; rootPath: string }) {
  return (
    <>
      <DetailHeader
        title={entry.name}
        subtitle={entry.description || undefined}
        meta={`${entry.id}/SKILL.md`}
        filePath={`${rootPath}/skills/${entry.id}/SKILL.md`}
      />
      {(entry.allowedTools || entry.extraFiles.length > 0) && (
        <div className="px-4 py-2 border-b shrink-0 space-y-2">
          {entry.allowedTools && (
            <div className="text-xs">
              <span className="text-muted-foreground mr-2">allowed-tools:</span>
              <span className="font-mono break-all">{entry.allowedTools}</span>
            </div>
          )}
          {entry.extraFiles.length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-xs text-muted-foreground mr-1">files:</span>
              {entry.extraFiles.map((f) => (
                <Badge key={f} variant="secondary" size="sm" className="font-mono">
                  {f}
                </Badge>
              ))}
            </div>
          )}
        </div>
      )}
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
