"use client";

import { Badge } from "@/components/ui/badge";
import {
  DetailHeader,
  EmptyDetail,
  MarkdownScroll,
  formatBytes,
  formatDate,
} from "@/components/file-browser";
import { Markdown } from "@/components/markdown";
import type { ClaudeMdData } from "@/lib/claude-md";

export function ClaudeMdView({ data, rootPath }: { data: ClaudeMdData | null; rootPath: string }) {
  if (!data) {
    return (
      <EmptyDetail
        title="No CLAUDE.md"
        hint="Expected at ~/.claude/CLAUDE.md — file not found."
      />
    );
  }
  return (
    <section className="flex-1 min-w-0 min-h-0 flex flex-col h-full">
      <DetailHeader
        title="CLAUDE.md"
        subtitle="Global Claude Code memory file"
        meta="~/.claude/CLAUDE.md"
        filePath={`${rootPath}/CLAUDE.md`}
        badges={
          <>
            <Badge variant="secondary" size="sm" className="tabular-nums">
              {formatBytes(data.size)}
            </Badge>
            <Badge variant="secondary" size="sm" className="tabular-nums">
              {formatDate(data.mtimeMs)}
            </Badge>
          </>
        }
      />
      <MarkdownScroll>
        {data.raw ? (
          <Markdown>{data.raw}</Markdown>
        ) : (
          <span className="text-sm text-muted-foreground italic">(empty file)</span>
        )}
      </MarkdownScroll>
    </section>
  );
}
