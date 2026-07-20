"use client";

import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Terminal } from "@/components/terminal";
import {
  DetailBody,
  DetailHeader,
  EmptyDetail,
  ListButton,
  MasterDetail,
  SidebarHeader,
  formatBytes,
  formatDate,
} from "@/components/file-browser";
import { cn } from "@/lib/utils";
import type { HookConfig, HookFile, HooksData } from "@/lib/hooks";

type Selection =
  | { kind: "configured"; index: number }
  | { kind: "file"; file: string }
  | null;

export function HooksView({ data, rootPath }: { data: HooksData; rootPath: string }) {
  const initial: Selection = useMemo(() => {
    if (data.configured.length > 0) return { kind: "configured", index: 0 };
    if (data.files.length > 0) return { kind: "file", file: data.files[0].file };
    return null;
  }, [data]);
  const [selected, setSelected] = useState<Selection>(initial);

  if (data.configured.length === 0 && data.files.length === 0) {
    return (
      <EmptyDetail
        title="No hooks"
        hint="No configured hooks in settings.json and ~/.claude/hooks/ is empty."
      />
    );
  }

  const grouped = groupByEvent(data.configured);

  const current =
    selected?.kind === "configured"
      ? data.configured[selected.index] ?? null
      : null;
  const currentFile =
    selected?.kind === "file"
      ? data.files.find((f) => f.file === selected.file) ?? null
      : null;

  return (
    <MasterDetail
      backLabel="Hooks"
      asideWidth="w-80"
      aside={
        <>
        <SidebarHeader label="Configured" count={data.configured.length} />
        <div className="overflow-y-auto py-1 max-h-[50%] shrink-0">
          {data.configured.length === 0 ? (
            <div className="px-3 py-4 text-xs text-muted-foreground">
              None configured in settings.json.
            </div>
          ) : (
            grouped.map(([event, items]) => (
              <div key={event} className="mb-1">
                <div className="px-3 py-1 text-[10px] text-muted-foreground/80 font-semibold">
                  {event}
                </div>
                {items.map(({ index, hook }) => (
                  <ListButton
                    key={index}
                    selected={selected?.kind === "configured" && selected.index === index}
                    onClick={() => setSelected({ kind: "configured", index })}
                  >
                    <div className="font-mono truncate">{hook.command}</div>
                    <div className="text-[11px] text-muted-foreground/80 mt-0.5 flex gap-2 flex-wrap">
                      <span>matcher: {hook.matcher || "(any)"}</span>
                      {hook.timeout !== undefined && <span>· {hook.timeout}s</span>}
                    </div>
                  </ListButton>
                ))}
              </div>
            ))
          )}
        </div>
        <SidebarHeader label="Files" count={data.files.length} />
        <div className="flex-1 min-h-0 overflow-y-auto py-1">
          {data.files.length === 0 ? (
            <div className="px-3 py-4 text-xs text-muted-foreground">
              ~/.claude/hooks/ is empty.
            </div>
          ) : (
            data.files.map((f) => (
              <ListButton
                key={f.file}
                selected={selected?.kind === "file" && selected.file === f.file}
                onClick={() => setSelected({ kind: "file", file: f.file })}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono truncate">{f.file}</span>
                  <Badge variant="secondary" size="sm" className={cn("shrink-0", kindStyle(f.kind))}>
                    {f.kind}
                  </Badge>
                </div>
                <div className="text-[11px] text-muted-foreground/80 mt-0.5 flex justify-between gap-2 tabular-nums">
                  <span>{formatDate(f.mtimeMs)}</span>
                  <span>{formatBytes(f.size)}</span>
                </div>
              </ListButton>
            ))
          )}
        </div>
        </>
      }
      detail={
        <>
          <div className="flex h-10 items-center px-4 border-b text-[11px] text-muted-foreground shrink-0">
            <span className="truncate">
              Hooks are shell commands Claude Code runs around tool calls (e.g. <span className="font-mono">PreToolUse</span>,{" "}
              <span className="font-mono">PostToolUse</span>). Configured in <span className="font-mono">settings.json</span>; scripts and logs sit in <span className="font-mono">~/.claude/hooks/</span>.
            </span>
          </div>
          {current ? (
            <ConfiguredDetail hook={current} files={data.files} rootPath={rootPath} />
          ) : currentFile ? (
            <FileDetail file={currentFile} rootPath={rootPath} />
          ) : (
            <EmptyDetail title="Select a hook" hint="Pick something on the left." />
          )}
        </>
      }
    />
  );
}

function kindStyle(kind: HookFile["kind"]): string {
  if (kind === "script") return "bg-success/15 text-success";
  if (kind === "log") return "bg-warning/15 text-warning";
  return "bg-muted text-muted-foreground";
}

function groupByEvent(
  configured: HookConfig[],
): Array<[string, Array<{ index: number; hook: HookConfig }>]> {
  const map = new Map<string, Array<{ index: number; hook: HookConfig }>>();
  configured.forEach((hook, index) => {
    const list = map.get(hook.event) ?? [];
    list.push({ index, hook });
    map.set(hook.event, list);
  });
  return Array.from(map.entries());
}

function ConfiguredDetail({
  hook,
  files,
  rootPath,
}: {
  hook: HookConfig;
  files: HookFile[];
  rootPath: string;
}) {
  const matched = matchScriptFile(hook.command, files);
  const matchedPath = matched ? `${rootPath}/hooks/${matched.file}` : undefined;
  return (
    <>
      <DetailHeader
        title={hook.event}
        subtitle={`matcher: ${hook.matcher || "(any)"}`}
        meta={hook.command}
        filePath={matchedPath}
        badges={
          <>
            <Badge variant="secondary" size="sm">{hook.type}</Badge>
            {hook.timeout !== undefined && (
              <Badge variant="secondary" size="sm">
                timeout {hook.timeout}s
              </Badge>
            )}
          </>
        }
      />
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-4">
        <div>
          <div className="text-xs text-muted-foreground mb-1.5">
            command
          </div>
          <Terminal command={hook.command} />
        </div>
        {matched && matched.body !== undefined && (
          <div>
            <div className="text-xs text-muted-foreground mb-1.5 flex items-center gap-2">
              <span>script: {matched.file}</span>
              {matched.truncated && (
                <Badge variant="secondary" size="sm">truncated</Badge>
              )}
            </div>
            <Terminal output={matched.body} language="bash" />
          </div>
        )}
      </div>
    </>
  );
}

function matchScriptFile(command: string, files: HookFile[]): HookFile | null {
  for (const f of files) {
    if (f.kind !== "script") continue;
    if (command.includes(f.file)) return f;
  }
  return null;
}

function FileDetail({ file, rootPath }: { file: HookFile; rootPath: string }) {
  return (
    <>
      <DetailHeader
        title={file.file}
        subtitle={file.path}
        filePath={`${rootPath}/hooks/${file.file}`}
        badges={
          <>
            <Badge variant="secondary" size="sm" className={kindStyle(file.kind)}>
              {file.kind}
            </Badge>
            <Badge variant="secondary" size="sm" className="tabular-nums">
              {formatBytes(file.size)}
            </Badge>
            <Badge variant="secondary" size="sm" className="tabular-nums">
              {formatDate(file.mtimeMs)}
            </Badge>
            {file.truncated && (
              <Badge variant="secondary" size="sm">truncated</Badge>
            )}
          </>
        }
      />
      {file.kind === "script" && file.body !== undefined ? (
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3">
          <Terminal output={file.body} language="bash" maxHeight="none" />
        </div>
      ) : file.kind === "log" && file.body !== undefined ? (
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3">
          <div className="text-xs text-muted-foreground mb-1.5">
            tail (last 100 lines)
          </div>
          <Terminal output={file.body} language="log" maxHeight="none" bare />
        </div>
      ) : (
        <DetailBody>
          <span className="text-muted-foreground italic">
            (no preview for this file type)
          </span>
        </DetailBody>
      )}
    </>
  );
}
