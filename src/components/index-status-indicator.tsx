"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { StatusDot } from "@/components/ui/status-dot";
import { Spinner } from "@/components/ui/spinner";
import type { IndexJob, SearchStatus } from "@/lib/search";

type IndexInfo = { status: SearchStatus; job: IndexJob };

function agoLabel(ms: number): string {
  const delta = Date.now() - ms;
  if (delta < 60_000) return "just now";
  const mins = Math.floor(delta / 60_000);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function formatInterval(seconds: number): string {
  return seconds % 60 === 0 ? `${seconds / 60}m` : `${seconds}s`;
}

/** Engine label + summary line for the current search backend. */
function describe(status: SearchStatus): { engine: string; ready: boolean } {
  if (status.remoteUrl) return { engine: `Remote · ${status.remoteUrl}`, ready: true };
  if (status.qmdAvailable)
    return { engine: "Local (qmd)", ready: (status.index?.totalDocuments ?? 0) > 0 };
  // qmd not loaded → keyword fallback. Say why.
  const ready = status.corpusFiles > 0;
  if (!status.enabled) return { engine: "Keyword (semantic off)", ready };
  if (!status.engineInstalled) return { engine: "Keyword (engine not installed)", ready };
  return { engine: "Keyword only", ready };
}

/**
 * Footer-level view into the search index the tree can't show — it lives in
 * ~/.cache, not ~/.claude, so it has no browsable node. A compact dot (spinner
 * while building) opens a dialog with corpus/index/embedding state and manual
 * (re)build + backfill controls.
 */
export function IndexStatusIndicator() {
  const [info, setInfo] = useState<IndexInfo | null>(null);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/search/index");
      const j = await r.json();
      if (r.ok) setInfo(j as IndexInfo);
    } catch {
      // dev restart etc — next poll retries
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const running = info?.job.running ?? false;
  // Poll fast while a build runs (or the dialog is open); slow otherwise.
  useEffect(() => {
    const t = setInterval(load, running || open ? 2000 : 30000);
    return () => clearInterval(t);
  }, [running, open, load]);

  const startBuild = useCallback(
    async (embed: boolean) => {
      await fetch("/api/search/index", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ embed }),
      });
      load();
    },
    [load],
  );

  const status = info?.status ?? null;
  const job = info?.job ?? null;

  const tone = useMemo<"success" | "warning" | "error" | "neutral">(() => {
    if (!status) return "neutral";
    if (job?.phase === "error") return "error";
    const { ready } = describe(status);
    if (ready) return "success";
    return status.qmdAvailable || status.fallback ? "warning" : "neutral";
  }, [status, job]);

  const title = status
    ? `Search index — ${describe(status).engine}${running ? ` · ${job?.phase}…` : ""}`
    : "Search index";

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={title}
        className="flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        {running ? <Spinner className="size-3" /> : <StatusDot tone={tone} size="sm" />}
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Search index</DialogTitle>
            <DialogDescription>
              Full-text and semantic index over your Claude Code session transcripts.
            </DialogDescription>
          </DialogHeader>

          {!status ? (
            <p className="text-xs text-muted-foreground">Loading…</p>
          ) : (
            <IndexDetail status={status} job={job} onBuild={startBuild} />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-mono tabular-nums text-foreground">{value}</span>
    </div>
  );
}

function fmtBytes(n: number): string {
  if (!n) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i ? 1 : 0)} ${units[i]}`;
}

/** A storage location: label + size on one line, the (copyable) path below. */
function StorePath({ label, size, path }: { label: string; size?: string; path: string }) {
  return (
    <div className="text-[11px]">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-muted-foreground">{label}</span>
        {size && <span className="tabular-nums text-muted-foreground/80">{size}</span>}
      </div>
      <div className="truncate font-mono text-[10px] text-foreground/70" title={path}>
        {path}
      </div>
    </div>
  );
}

function IndexDetail({
  status,
  job,
  onBuild,
}: {
  status: SearchStatus;
  job: IndexJob | null;
  onBuild: (embed: boolean) => void;
}) {
  const { engine } = describe(status);
  const indexed = status.index?.totalDocuments ?? 0;
  const needsEmbedding = status.index?.needsEmbedding ?? 0;
  const embedded = indexed - needsEmbedding;
  const running = job?.running ?? false;
  const canBuild = !status.remoteUrl; // remote indexes on the server

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <Row label="Engine" value={engine} />
        <Row label="Corpus" value={`${status.corpusFiles} sessions`} />
        {status.qmdAvailable && !status.remoteUrl && (
          <>
            <Row label="Indexed" value={`${indexed} docs`} />
            <Row
              label="Embeddings"
              value={indexed ? `${embedded}/${indexed}` : "—"}
            />
          </>
        )}
        <Row
          label="Auto-refresh"
          value={status.autoIndexSeconds > 0 ? formatInterval(status.autoIndexSeconds) : "off"}
        />
        {job?.finishedAt && <Row label="Updated" value={agoLabel(job.finishedAt)} />}
      </div>

      <div className="flex flex-col gap-1 border-t pt-2.5">
        <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground/80">
          Stored on disk
        </p>
        <StorePath
          label="Index + corpus"
          size={fmtBytes(status.storage.indexBytes + status.storage.corpusBytes)}
          path={status.storage.indexDir}
        />
        <StorePath
          label="Models"
          size={status.storage.modelsBytes ? fmtBytes(status.storage.modelsBytes) : "not downloaded"}
          path={status.storage.modelsDir}
        />
        <StorePath label="Config" path={status.storage.configFile} />
      </div>

      {running && (
        <div className="flex items-center gap-2 rounded border bg-muted/40 px-2.5 py-2 text-xs">
          <Spinner className="size-3" />
          <span className="tabular-nums">
            {job?.phase} {job && job.total > 0 ? `${job.current}/${job.total}` : ""}
          </span>
          {job?.detail && <span className="truncate font-mono text-muted-foreground">{job.detail}</span>}
        </div>
      )}

      {job?.phase === "error" && !running && (
        <p className="rounded border border-destructive/40 bg-destructive/10 px-2.5 py-2 text-xs text-destructive">
          Build failed: {job.error}
        </p>
      )}

      {status.fallback && (
        <p className="rounded border bg-muted/40 px-2.5 py-2 text-[11px] leading-relaxed text-muted-foreground">
          {!status.enabled ? (
            <>
              Keyword fallback. Semantic search is off — turn it on in{" "}
              <span className="font-medium text-foreground">Settings</span>.
            </>
          ) : !status.engineInstalled ? (
            <>
              Keyword fallback. Install the engine with{" "}
              <span className="font-mono text-foreground">claude-directory search enable</span> for
              semantic search.
            </>
          ) : (
            <>Keyword fallback — the qmd engine failed to load.</>
          )}
        </p>
      )}

      {canBuild && (
        <div className="flex gap-2">
          <button
            type="button"
            disabled={running}
            onClick={() => onBuild(false)}
            className="flex-1 rounded border px-2 py-1.5 text-xs transition-colors hover:bg-muted disabled:opacity-50"
          >
            {status.corpusFiles === 0 ? "Build index" : "Refresh index"}
          </button>
          {status.qmdAvailable && (
            <button
              type="button"
              disabled={running}
              onClick={() => onBuild(true)}
              className="flex-1 rounded border px-2 py-1.5 text-xs transition-colors hover:bg-muted disabled:opacity-50"
            >
              {needsEmbedding > 0 ? `Backfill embeddings (${needsEmbedding})` : "Refresh + embed"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
