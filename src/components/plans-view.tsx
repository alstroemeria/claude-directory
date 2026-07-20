"use client";

import { useEffect, useState } from "react";
import {
  DetailHeader,
  EmptyDetail,
  FileBrowser,
  MarkdownScroll,
  formatBytes,
  formatDate,
  type FileBrowserItem,
} from "@/components/file-browser";
import { Markdown } from "@/components/markdown";
import type { PlanData, PlanMeta } from "@/lib/plans";

type FetchState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ok"; data: PlanData }
  | { status: "error"; message: string };

export function PlansView({ data, rootPath }: { data: { entries: PlanMeta[] }; rootPath: string }) {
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
    fetch(`/api/plan?id=${encodeURIComponent(selected)}`)
      .then(async (r) => {
        const body = await r.json();
        if (cancelled) return;
        if (!r.ok) {
          setFetchState({ status: "error", message: body?.error ?? r.statusText });
        } else {
          setFetchState({ status: "ok", data: body as PlanData });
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

  if (data.entries.length === 0) {
    return (
      <div className="flex h-full w-full items-center justify-center">
        <EmptyDetail
          title="No plans yet"
          hint="Plan files live in ~/.claude/plans. They show up here when Claude Code saves them."
        />
      </div>
    );
  }

  const current = data.entries.find((e) => e.id === selected) ?? null;

  const items: FileBrowserItem[] = data.entries.map((e) => ({
    id: e.id,
    title: e.title,
    subtitle: e.firstLine || undefined,
    meta: formatDate(e.mtimeMs),
  }));

  return (
    <FileBrowser
      label="Plans"
      items={items}
      selected={selected}
      onSelect={setSelected}
      width="w-80"
      filterPlaceholder="filter plans…"
      hint={
        <>
          Plans are markdown briefs Claude writes in plan mode and saves to{" "}
          <span className="font-mono">~/.claude/plans/</span> for later execution.
        </>
      }
      detail={
        !current ? (
          <EmptyDetail title="Select a plan" hint="Pick a plan on the left." />
        ) : (
          <PlanDetail meta={current} state={fetchState} rootPath={rootPath} />
        )
      }
    />
  );
}

function PlanDetail({
  meta,
  state,
  rootPath,
}: {
  meta: PlanMeta;
  state: FetchState;
  rootPath: string;
}) {
  return (
    <>
      <DetailHeader
        title={meta.title}
        meta={`${meta.id}.md · ${formatDate(meta.mtimeMs)} · ${formatBytes(meta.size)}`}
        filePath={`${rootPath}/plans/${meta.id}.md`}
      />
      {state.status === "loading" && (
        <div className="flex items-center justify-center flex-1 text-sm text-muted-foreground">
          Loading plan…
        </div>
      )}
      {state.status === "error" && (
        <div className="p-6 text-sm text-destructive">Error: {state.message}</div>
      )}
      {state.status === "ok" && (
        <MarkdownScroll>
          {state.data.body ? <Markdown>{state.data.body}</Markdown> : <span className="text-sm text-muted-foreground italic">(empty body)</span>}
        </MarkdownScroll>
      )}
      {state.status === "idle" && (
        <div className="flex items-center justify-center flex-1 text-sm text-muted-foreground">
          Idle.
        </div>
      )}
    </>
  );
}
