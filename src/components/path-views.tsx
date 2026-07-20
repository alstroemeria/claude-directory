"use client";

import { useEffect, useState } from "react";
import path from "path";
import { DetailHeader, DetailBody, EmptyDetail, formatBytes, formatDate } from "@/components/file-browser";
import { Markdown } from "@/components/markdown";
import { AboutStrip } from "@/components/catalog-panel";
import { cn } from "@/lib/utils";
import type { CatalogNode } from "@/lib/claude-catalog";
import type { TreeEntry, FileRead } from "@/lib/tree";

export function DirView({
  absPath,
  rootPath,
  onSelect,
  displayPrefix = "~/.claude/",
  about,
}: {
  absPath: string;
  rootPath: string;
  onSelect: (p: string, isDir: boolean) => void;
  displayPrefix?: string;
  about?: CatalogNode;
}) {
  const [entries, setEntries] = useState<TreeEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setEntries(null);
    setError(null);
    fetch(`/api/tree?path=${encodeURIComponent(absPath)}`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || "failed");
        setEntries(j.entries as TreeEntry[]);
      })
      .catch((e) => setError(e.message));
  }, [absPath]);

  const rel = path.relative(rootPath, absPath) || ".";
  const isRoot = rel === ".";

  return (
    <div className="flex flex-col h-full min-h-0">
      <DetailHeader
        title={path.basename(absPath) + "/"}
        meta={`${displayPrefix}${rel === "." ? "" : rel + "/"}`}
        subtitle={entries ? `${entries.length} entries` : null}
      />
      {about && <AboutStrip node={about} />}
      {isRoot && <WelcomeCard />}
      <div className="flex-1 min-h-0 overflow-y-auto">
        {error && <div className="px-4 py-3 text-xs text-destructive">{error}</div>}
        {!entries && !error && (
          <div className="px-4 py-3 text-xs text-muted-foreground">loading…</div>
        )}
        {entries && entries.length === 0 && (
          <div className="px-4 py-3 text-xs text-muted-foreground">empty directory</div>
        )}
        {entries && entries.length > 0 && (
          <table className="w-full text-xs">
            <tbody>
              {entries.map((e) => (
                <tr
                  key={e.path}
                  className="hover:bg-muted/40 cursor-pointer border-b last:border-0"
                  onClick={() => onSelect(e.path, e.isDir)}
                >
                  <td className="px-4 py-1.5 font-mono">
                    <span className={cn(e.isDir && "font-semibold")}>
                      {e.name}
                      {e.isDir && "/"}
                      {e.isSymlink && " ↪"}
                    </span>
                  </td>
                  <td className="px-4 py-1.5 text-right text-muted-foreground tabular-nums w-24">
                    {e.isDir ? "" : formatBytes(e.size)}
                  </td>
                  <td className="px-4 py-1.5 text-right text-muted-foreground tabular-nums w-24">
                    {formatDate(e.mtime)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function isMarkdown(p: string) {
  return p.toLowerCase().endsWith(".md");
}

function WelcomeCard() {
  return (
    <div className="px-4 py-3 border-b text-xs text-muted-foreground space-y-1.5">
      <p>
        Local read-only viewer for <span className="font-mono">~/.claude/</span> — sessions, agents, skills,
        hooks, settings, memory, todos, plans, teams, CLAUDE.md. Nothing leaves this machine.
      </p>
      <p>
        Use the sidebar to jump between sections. <span className="font-mono">highlights</span> hides
        files that aren't part of Claude Code's core surfaces; <span className="font-mono">raw</span> shows
        everything.
      </p>
      <p>
        Toggle the book icon for <span className="font-medium text-foreground">Explain mode</span> —
        it annotates each file with what it does and shows what could live here — and switch to the{" "}
        <span className="font-medium text-foreground">Project</span> tab to browse a repo&rsquo;s{" "}
        <span className="font-mono">.claude/</span>. Based on the official{" "}
        <a
          href="https://code.claude.com/docs/en/claude-directory"
          target="_blank"
          rel="noopener noreferrer"
          className="text-info underline underline-offset-2 hover:no-underline"
        >
          .claude directory guide
        </a>
        .
      </p>
    </div>
  );
}

/** Landing pane for the Project scope before a file is picked. */
export function ProjectHome({
  root,
  label,
  explain,
}: {
  root?: string;
  label: string;
  explain: boolean;
}) {
  if (!root) {
    return <EmptyDetail title="No project selected" hint="No projects found in ~/.claude/projects." />;
  }
  return (
    <div className="flex flex-col h-full min-h-0">
      <DetailHeader title={`${label}/`} meta={root} subtitle="Project scope" />
      <div className="px-4 py-4 text-sm text-muted-foreground space-y-2 overflow-y-auto">
        <p>
          Browsing Claude Code files in this project. The sidebar shows the root files it reads
          (<span className="font-mono">CLAUDE.md</span>, <span className="font-mono">.mcp.json</span>,
          <span className="font-mono"> .worktreeinclude</span>) and the{" "}
          <span className="font-mono">.claude/</span> directory.
        </p>
        {explain ? (
          <p>Dimmed entries are catalog files that could live here — click one to learn what it does.</p>
        ) : (
          <p>Turn on Explain mode (book icon) to see what could live here.</p>
        )}
        <p>Pick a file on the left to view it. Everything stays read-only and on this machine.</p>
      </div>
    </div>
  );
}

export function FileView({
  absPath,
  rootPath,
  displayPrefix = "~/.claude/",
  about,
}: {
  absPath: string;
  rootPath: string;
  displayPrefix?: string;
  about?: CatalogNode;
}) {
  const [data, setData] = useState<FileRead | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setData(null);
    setError(null);
    fetch(`/api/file?path=${encodeURIComponent(absPath)}`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || "failed");
        setData(j as FileRead);
      })
      .catch((e) => setError(e.message));
  }, [absPath]);

  const rel = path.relative(rootPath, absPath);
  const meta = data
    ? `${displayPrefix}${rel} · ${formatBytes(data.size)}${data.truncated ? " · truncated" : ""}`
    : `${displayPrefix}${rel}`;

  return (
    <div className="flex flex-col h-full min-h-0">
      <DetailHeader title={path.basename(absPath)} meta={meta} filePath={absPath} />
      {about && <AboutStrip node={about} />}
      {error && <div className="px-4 py-3 text-xs text-destructive">{error}</div>}
      {!data && !error && (
        <div className="px-4 py-3 text-xs text-muted-foreground">loading…</div>
      )}
      {data && data.binary && (
        <EmptyDetail title="Binary file" hint="This file's contents aren't shown." />
      )}
      {data && !data.binary && isMarkdown(absPath) && (
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3">
          <Markdown>{data.content}</Markdown>
        </div>
      )}
      {data && !data.binary && !isMarkdown(absPath) && (
        <DetailBody mono>{data.content}</DetailBody>
      )}
    </div>
  );
}
