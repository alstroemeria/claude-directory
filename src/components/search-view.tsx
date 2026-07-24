"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { EmptyDetail, Toggle, formatDate } from "@/components/file-browser";
import { cn } from "@/lib/utils";
import type { IndexJob, SearchHit, SearchMode, SearchStatus } from "@/lib/search";

type IndexInfo = { status: SearchStatus; job: IndexJob };

type ResultState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "ok"; hits: SearchHit[]; tookMs: number; mode: SearchMode }
  | { kind: "error"; message: string };

/**
 * Ordering applied client-side to the returned hits — pure math over `score`
 * and `mtimeMs`, so toggling never re-runs the (expensive) semantic pipeline.
 * "best" blends relevance with recency; the other two are the pure extremes.
 */
type SortMode = "best" | "relevance" | "recent";

const SORTS: { key: SortMode; label: string; title: string }[] = [
  { key: "best", label: "best", title: "Blend relevance with recency" },
  { key: "recent", label: "recent", title: "Most recent first" },
  { key: "relevance", label: "relevance", title: "Best match first" },
];

// Recency half-life: a hit loses half its recency weight every ~30 days.
const RECENCY_HALFLIFE_MS = 30 * 24 * 60 * 60 * 1000;
const RECENCY_WEIGHT = 0.3;

/** Reorder hits for the chosen sort; `pct` is the 0..1 value shown as "match %". */
function rankHits(hits: SearchHit[], sort: SortMode): { hit: SearchHit; pct: number }[] {
  if (hits.length === 0) return [];
  if (sort === "recent") {
    return [...hits]
      .sort((a, b) => (b.mtimeMs ?? 0) - (a.mtimeMs ?? 0))
      .map((hit) => ({ hit, pct: hit.score }));
  }
  if (sort === "relevance") {
    return [...hits].sort((a, b) => b.score - a.score).map((hit) => ({ hit, pct: hit.score }));
  }
  // best: normalize relevance across the result set, decay recency, combine so
  // a slightly-weaker-but-recent hit can outrank a strong-but-stale one.
  const scores = hits.map((h) => h.score);
  const min = Math.min(...scores);
  const span = Math.max(...scores) - min || 1;
  const now = Date.now();
  return hits
    .map((hit) => {
      const rel = (hit.score - min) / span;
      const rec = hit.mtimeMs ? Math.pow(0.5, (now - hit.mtimeMs) / RECENCY_HALFLIFE_MS) : 0;
      return { hit, pct: (1 - RECENCY_WEIGHT) * rel + RECENCY_WEIGHT * rec };
    })
    .sort((a, b) => b.pct - a.pct);
}

function highlight(text: string, query: string) {
  const terms = query
    .split(/\s+/)
    .filter((t) => t.length >= 3)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (terms.length === 0) return text;
  const re = new RegExp(`(${terms.join("|")})`, "gi");
  // With a capturing group, split() interleaves: even indices are
  // non-matching text, odd indices are the matches.
  return text.split(re).map((part, i) =>
    i % 2 === 1 ? (
      <mark key={i} className="rounded-[2px] bg-primary/20 text-foreground">
        {part}
      </mark>
    ) : (
      part
    ),
  );
}

function formatInterval(seconds: number): string {
  return seconds % 60 === 0 ? `${seconds / 60}m` : `${seconds}s`;
}

function agoLabel(ms: number): string {
  const delta = Date.now() - ms;
  if (delta < 60_000) return "just now";
  const mins = Math.floor(delta / 60_000);
  if (mins < 60) return `${mins}m ago`;
  return `${Math.floor(mins / 60)}h ago`;
}

export function SearchView({
  rootPath,
  onSelect,
}: {
  rootPath: string;
  onSelect: (path: string, isDir: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<SearchMode>("keyword");
  const [sort, setSort] = useState<SortMode>("best");
  const [results, setResults] = useState<ResultState>({ kind: "idle" });
  const [info, setInfo] = useState<IndexInfo | null>(null);
  const seq = useRef(0);

  const loadInfo = useCallback(async () => {
    try {
      const r = await fetch("/api/search/index");
      const j = await r.json();
      if (r.ok) setInfo(j as IndexInfo);
    } catch {
      // dev server restart etc — next poll retries
    }
  }, []);

  useEffect(() => {
    loadInfo();
  }, [loadInfo]);

  // Fast polling while a build runs; slow polling otherwise so the
  // auto-index freshness stays roughly current.
  const jobRunning = info?.job.running ?? false;
  useEffect(() => {
    const t = setInterval(loadInfo, jobRunning ? 2000 : 30000);
    return () => clearInterval(t);
  }, [jobRunning, loadInfo]);

  const runSearch = useCallback(
    async (q: string, m: SearchMode) => {
      const trimmed = q.trim();
      if (!trimmed) {
        setResults({ kind: "idle" });
        return;
      }
      const id = ++seq.current;
      setResults({ kind: "loading" });
      try {
        const r = await fetch(
          `/api/search?q=${encodeURIComponent(trimmed)}&mode=${m}&limit=30`,
        );
        const j = await r.json();
        if (seq.current !== id) return;
        if (!r.ok) {
          setResults({ kind: "error", message: j.error ?? r.statusText });
        } else {
          setResults({ kind: "ok", hits: j.hits, tookMs: j.tookMs, mode: j.mode });
        }
      } catch (e) {
        if (seq.current === id) setResults({ kind: "error", message: String(e) });
      }
    },
    [],
  );

  // Keyword search is a few ms — run it as you type. Semantic runs the full
  // LLM pipeline (seconds), so it only fires on Enter.
  useEffect(() => {
    if (mode !== "keyword") return;
    const t = setTimeout(() => runSearch(query, "keyword"), 250);
    return () => clearTimeout(t);
  }, [query, mode, runSearch]);

  const startBuild = useCallback(
    async (embed: boolean) => {
      await fetch("/api/search/index", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ embed }),
      });
      loadInfo();
    },
    [loadInfo],
  );

  const openHit = useCallback(
    (hit: SearchHit) => {
      // A session hit is just its file on disk — navigate straight to it.
      onSelect(`${rootPath}/projects/${hit.project}/${hit.sessionId}.jsonl`, false);
    },
    [onSelect, rootPath],
  );

  const status = info?.status ?? null;
  const job = info?.job ?? null;
  const indexed = status?.index?.totalDocuments ?? 0;
  const needsEmbedding = status?.index?.needsEmbedding ?? 0;
  const semanticReady = status?.remoteUrl !== null || (status?.index?.hasVectorIndex ?? false);

  const lastFinished = info?.job.finishedAt ?? null;
  const statusLine = useMemo(() => {
    if (!status) return "…";
    const parts: string[] = [];
    if (status.remoteUrl) {
      parts.push(`remote index · ${status.remoteUrl}`, `${status.corpusFiles} sessions exported`);
    } else if (status.fallback) {
      parts.push(`keyword only · ${status.corpusFiles} sessions · semantic needs qmd`);
    } else if (indexed === 0) {
      parts.push("no index yet");
    } else {
      parts.push(`${indexed} sessions indexed · embeddings ${indexed - needsEmbedding}/${indexed}`);
    }
    if (status.autoIndexSeconds > 0) {
      parts.push(`auto-refresh ${formatInterval(status.autoIndexSeconds)}`);
    }
    if (lastFinished) parts.push(`updated ${agoLabel(lastFinished)}`);
    return parts.join(" · ");
  }, [status, indexed, needsEmbedding, lastFinished]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-row shrink-0 items-center gap-2 px-3">
        <Search className="size-3.5 shrink-0 text-muted-foreground" />
        <input
          autoFocus
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") runSearch(query, mode);
          }}
          placeholder={
            mode === "keyword"
              ? "search all sessions…"
              : "semantic search — press enter…"
          }
          className="min-w-0 flex-1 bg-transparent font-mono text-xs outline-none placeholder:text-muted-foreground/60"
        />
        <Toggle active={mode === "keyword"} onClick={() => setMode("keyword")}>
          keyword
        </Toggle>
        <Toggle
          active={mode === "semantic"}
          onClick={() => setMode("semantic")}
          disabled={!semanticReady}
          title={
            semanticReady
              ? undefined
              : status?.fallback
                ? "qmd unavailable — semantic search is off"
                : "build embeddings first"
          }
        >
          semantic
        </Toggle>
        <span className="mx-0.5 h-3.5 w-px shrink-0 bg-border" aria-hidden />
        {SORTS.map((s) => (
          <Toggle key={s.key} active={sort === s.key} onClick={() => setSort(s.key)} title={s.title}>
            {s.label}
          </Toggle>
        ))}
        {results.kind === "ok" && (
          <Badge variant="secondary" size="sm" className="tabular-nums shrink-0">
            {results.hits.length} · {results.tookMs}ms
          </Badge>
        )}
      </header>
      <Separator />

      <div className="flex h-8 shrink-0 items-center gap-2 px-3 text-[11px] text-muted-foreground">
        {job?.running ? (
          <>
            <Loader2 className="size-3 animate-spin" />
            <span className="tabular-nums">
              {job.phase} {job.total > 0 ? `${job.current}/${job.total}` : ""}
            </span>
            <span className="truncate font-mono">{job.detail}</span>
          </>
        ) : (
          <>
            <span className="truncate">{statusLine}</span>
            {job?.phase === "error" && (
              <span className="truncate text-destructive">build failed: {job.error}</span>
            )}
            {status?.qmdAvailable && !status.remoteUrl && (
              <button
                type="button"
                onClick={() => startBuild(true)}
                className="ml-auto shrink-0 rounded px-1.5 py-0.5 transition-colors hover:bg-muted hover:text-foreground"
              >
                {indexed === 0 ? "build index" : needsEmbedding > 0 ? "update index + embed" : "update index"}
              </button>
            )}
          </>
        )}
      </div>
      <Separator />

      <div className="min-h-0 flex-1 overflow-y-auto">
        <SearchResults
          results={results}
          query={query}
          sort={sort}
          status={status}
          indexed={indexed}
          jobRunning={jobRunning}
          onOpen={openHit}
          onBuild={() => startBuild(true)}
        />
      </div>
    </div>
  );
}

function SearchResults({
  results,
  query,
  sort,
  status,
  indexed,
  jobRunning,
  onOpen,
  onBuild,
}: {
  results: ResultState;
  query: string;
  sort: SortMode;
  status: SearchStatus | null;
  indexed: number;
  jobRunning: boolean;
  onOpen: (hit: SearchHit) => void;
  onBuild: () => void;
}) {
  // "Searchable docs": remote/qmd count when there's an engine, else the
  // exported corpus that powers the keyword fallback.
  const docs = status
    ? status.remoteUrl
      ? status.corpusFiles
      : status.qmdAvailable
        ? indexed
        : status.corpusFiles
    : 0;
  if (status && !status.remoteUrl && docs === 0 && !jobRunning) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
        <p className="text-sm text-muted-foreground">No search index yet.</p>
        <p className="max-w-md text-xs text-muted-foreground/70">
          Builds a searchable copy of every session transcript in ~/.claude/projects.
          {status.fallback
            ? " Keyword search runs with no setup; semantic search needs qmd (claude-directory search enable)."
            : " Keyword search is ready in seconds; embeddings for semantic search keep building in the background."}
        </p>
        <button
          type="button"
          onClick={onBuild}
          className="mt-1 rounded border px-2 py-1 text-xs transition-colors hover:bg-muted"
        >
          build index
        </button>
      </div>
    );
  }
  switch (results.kind) {
    case "idle":
      return (
        <EmptyDetail
          title="Search your sessions"
          hint={`Full-text and semantic search across ${docs || "your"} indexed Claude Code sessions.`}
        />
      );
    case "loading":
      return (
        <div className="flex items-center gap-2 px-3 py-3 text-xs text-muted-foreground">
          <Loader2 className="size-3 animate-spin" /> searching…
        </div>
      );
    case "error":
      return <EmptyDetail title="Search failed" hint={results.message} />;
    case "ok":
      if (results.hits.length === 0) {
        return <EmptyDetail title="No matches" hint="Try different terms or semantic mode." />;
      }
      return (
        <div>
          {rankHits(results.hits, sort).map(({ hit, pct }, i) => (
            <div key={`${hit.docid}-${i}`}>
              {i > 0 && <Separator />}
              <button
                type="button"
                onClick={() => onOpen(hit)}
                className="block w-full px-3 py-2 text-left transition-colors hover:bg-muted/50"
              >
                <div className="flex items-baseline gap-2">
                  <span className="truncate text-xs font-medium text-foreground">
                    {highlight(hit.title, query)}
                  </span>
                  <span className="ml-auto shrink-0 text-[10px] tabular-nums text-muted-foreground">
                    {Math.round(pct * 100)}%
                  </span>
                </div>
                <div className="mt-0.5 flex items-baseline gap-2 text-[11px] text-muted-foreground">
                  <span className="truncate font-mono">{hit.projectPath}</span>
                  {hit.mtimeMs && (
                    <span className="shrink-0 tabular-nums">{formatDate(hit.mtimeMs)}</span>
                  )}
                </div>
                <p
                  className={cn(
                    "mt-1 whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-muted-foreground",
                    "line-clamp-3",
                  )}
                >
                  {highlight(hit.snippet, query)}
                </p>
              </button>
            </div>
          ))}
        </div>
      );
  }
}
