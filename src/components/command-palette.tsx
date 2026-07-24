"use client";

import path from "path";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAtomValue } from "jotai";
import { ArrowRight, History, Loader2, Search } from "lucide-react";
import { recentsAtom, type RecentVisit } from "@/store/atoms";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import { Separator } from "@/components/ui/separator";
import type { SearchHit } from "@/lib/search";
import type { SessionsData } from "@/lib/sessions";

/** Views reachable from the sidebar, addressed by their path relative to root. */
type NavItem = { rel: string; label: string; isDir: boolean };

export const NAV_ITEMS: NavItem[] = [
  { rel: "projects", label: "Sessions", isDir: true },
  { rel: "search", label: "Search", isDir: false },
  { rel: "memory", label: "Memory", isDir: true },
  { rel: "agents", label: "Agents", isDir: true },
  { rel: "skills", label: "Skills", isDir: true },
  { rel: "commands", label: "Commands", isDir: true },
  { rel: "hooks", label: "Hooks", isDir: true },
  { rel: "plugins", label: "Plugins", isDir: true },
  { rel: "plans", label: "Plans", isDir: true },
  { rel: "teams", label: "Teams", isDir: true },
  { rel: "todos", label: "Todos", isDir: true },
  { rel: "tasks", label: "Tasks", isDir: true },
  { rel: "jobs", label: "Jobs", isDir: true },
  { rel: "history.jsonl", label: "History", isDir: false },
  { rel: "stats-cache.json", label: "Stats", isDir: false },
  { rel: "CLAUDE.md", label: "CLAUDE.md", isDir: false },
  { rel: "settings.json", label: "Settings", isDir: false },
];

type ResultState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "ok"; hits: SearchHit[] }
  | { kind: "error"; message: string };

/** Compact recency label — how long ago the session was last touched. */
function formatAge(ms: number): string {
  const delta = Date.now() - ms;
  const min = 60_000;
  const hour = 60 * min;
  const day = 24 * hour;
  if (delta < min) return "just now";
  if (delta < hour) return `${Math.floor(delta / min)}m ago`;
  if (delta < day) return `${Math.floor(delta / hour)}h ago`;
  const days = Math.floor(delta / day);
  if (days < 7) return `${days}d ago`;
  if (days < 30) return `${Math.floor(days / 7)}w ago`;
  if (days < 365) return `${Math.floor(days / 30)}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}

function highlight(text: string, query: string) {
  const terms = query
    .split(/\s+/)
    .filter((t) => t.length >= 3)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (terms.length === 0) return text;
  const re = new RegExp(`(${terms.join("|")})`, "gi");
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

/**
 * Global ⌘K palette: keyword search across every indexed session (prose the
 * agent wrote and commands it ran) plus quick jumps to any sidebar view.
 * Results come from the server, so cmdk's own filtering is off.
 */
export function CommandPalette({
  open,
  onOpenChange,
  rootPath,
  sessions,
  currentPath,
  onSelect,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  rootPath: string;
  sessions: SessionsData;
  /** The selection currently on screen — filtered out of Recent (no point offering it). */
  currentPath?: string;
  onSelect: (path: string, isDir: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ResultState>({ kind: "idle" });
  const seq = useRef(0);
  const recents = useAtomValue(recentsAtom);

  // Fresh state each time the palette opens.
  useEffect(() => {
    if (!open) {
      setQuery("");
      setResults({ kind: "idle" });
    }
  }, [open]);

  const runSearch = useCallback(async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed) {
      setResults({ kind: "idle" });
      return;
    }
    const id = ++seq.current;
    setResults({ kind: "loading" });
    try {
      const r = await fetch(
        `/api/search?q=${encodeURIComponent(trimmed)}&mode=keyword&limit=20`,
      );
      const j = await r.json();
      if (seq.current !== id) return;
      if (!r.ok) setResults({ kind: "error", message: j.error ?? r.statusText });
      else setResults({ kind: "ok", hits: j.hits });
    } catch (e) {
      if (seq.current === id) setResults({ kind: "error", message: String(e) });
    }
  }, []);

  // Keyword search is a few ms — run it as you type.
  useEffect(() => {
    const t = setTimeout(() => runSearch(query), 200);
    return () => clearTimeout(t);
  }, [query, runSearch]);

  // Idle state leads with recency: what you visited last, padded with the
  // most recently active sessions so the list is useful even with no history.
  // Session labels are refreshed from live data (ai-titles often land late).
  const recentItems = useMemo<RecentVisit[]>(() => {
    if (query.trim()) return [];
    const liveSessions = new Map<string, RecentVisit>();
    for (const p of sessions.projects) {
      for (const s of p.sessions) {
        const abs = path.join(rootPath, "projects", p.name, `${s.id}.jsonl`);
        liveSessions.set(abs, {
          path: abs,
          isDir: false,
          label: s.title ?? s.id,
          detail: p.decodedPath,
          visitedAt: s.mtimeMs,
        });
      }
    }
    const visited = recents
      .filter((r) => r.path !== currentPath)
      .map((r) => {
        const live = liveSessions.get(r.path);
        return live ? { ...live, visitedAt: r.visitedAt } : r;
      });
    const seen = new Set(visited.map((r) => r.path));
    if (currentPath) seen.add(currentPath);
    const fill = [...liveSessions.values()]
      .filter((s) => !seen.has(s.path))
      .sort((a, b) => b.visitedAt - a.visitedAt);
    return [...visited, ...fill].slice(0, 8);
  }, [query, recents, sessions, rootPath, currentPath]);

  // With recents on top, the idle "Go to" list shrinks to the essentials —
  // every view is still one keystroke away, and the sidebar lists them all.
  const navMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return recentItems.length > 0 ? NAV_ITEMS.slice(0, 5) : NAV_ITEMS;
    return NAV_ITEMS.filter(
      (n) => n.label.toLowerCase().includes(q) || n.rel.toLowerCase().includes(q),
    ).slice(0, 4);
  }, [query, recentItems.length]);

  const openHit = useCallback(
    (hit: SearchHit) => {
      // A session hit is just its file on disk — navigate straight to it.
      onSelect(
        path.join(rootPath, "projects", hit.project, `${hit.sessionId}.jsonl`),
        false,
      );
      onOpenChange(false);
    },
    [onSelect, onOpenChange, rootPath],
  );

  const navigate = useCallback(
    (item: NavItem) => {
      onSelect(path.join(rootPath, item.rel), item.isDir);
      onOpenChange(false);
    },
    [onSelect, onOpenChange, rootPath],
  );

  const hits = results.kind === "ok" ? results.hits : [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        className="top-[12%] w-full max-w-lg translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-lg"
      >
        <DialogTitle className="sr-only">Search and navigate</DialogTitle>
        <Command shouldFilter={false}>
          <div className="flex h-bar shrink-0 items-center gap-2 px-3">
            <Search className="size-3.5 shrink-0 text-muted-foreground" />
            <CommandInput
              autoFocus
              value={query}
              onValueChange={setQuery}
              placeholder="Search sessions & commands, or jump to a view…"
            />
            {results.kind === "loading" ? (
              <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
            ) : (
              <Kbd className="shrink-0">esc</Kbd>
            )}
          </div>
          <Separator />
          <CommandList>
            <CommandEmpty>
              {results.kind === "loading"
                ? "Searching…"
                : results.kind === "error"
                  ? results.message
                  : "No matches."}
            </CommandEmpty>

            {recentItems.length > 0 && (
              <CommandGroup heading="Recent">
                {recentItems.map((item) => (
                  <CommandItem
                    key={item.path}
                    value={`recent:${item.path}`}
                    onSelect={() => {
                      onSelect(item.path, item.isDir);
                      onOpenChange(false);
                    }}
                  >
                    <History className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate">{item.label}</span>
                    {item.detail && (
                      <span className="min-w-0 flex-1 truncate text-right font-mono text-[10px] text-muted-foreground">
                        {item.detail.replace(/^\/(?:Users|home)\/[^/]+\//, "")}
                      </span>
                    )}
                    <span
                      className="ml-auto shrink-0 text-[10px] tabular-nums text-muted-foreground"
                      title={new Date(item.visitedAt).toLocaleString()}
                    >
                      {formatAge(item.visitedAt)}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}

            {navMatches.length > 0 && (
              <CommandGroup heading="Go to">
                {navMatches.map((item) => (
                  <CommandItem
                    key={item.rel}
                    value={`nav:${item.rel}`}
                    onSelect={() => navigate(item)}
                  >
                    <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" />
                    <span>{item.label}</span>
                    <span className="ml-auto font-mono text-[10px] text-muted-foreground">
                      {item.rel}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}

            {hits.length > 0 && (
              <CommandGroup heading="Sessions">
                {hits.map((hit, i) => (
                  <CommandItem
                    key={`${hit.docid}-${i}`}
                    value={`hit:${hit.docid}-${i}`}
                    onSelect={() => openHit(hit)}
                    className="flex-col items-stretch gap-1 py-2"
                  >
                    <div className="flex w-full items-baseline gap-2">
                      <span className="truncate font-medium text-foreground">
                        {highlight(hit.title, query)}
                      </span>
                      <span className="ml-auto flex shrink-0 items-baseline gap-1.5 text-[10px] tabular-nums text-muted-foreground">
                        {hit.mtimeMs != null && (
                          <>
                            <span title={new Date(hit.mtimeMs).toLocaleString()}>
                              {formatAge(hit.mtimeMs)}
                            </span>
                            <span className="text-muted-foreground/50">·</span>
                          </>
                        )}
                        <span>{Math.round(hit.score * 100)}%</span>
                      </span>
                    </div>
                    <span className="truncate font-mono text-[10px] text-muted-foreground">
                      {hit.projectPath}
                    </span>
                    <p className="line-clamp-2 w-full text-[11px] leading-relaxed whitespace-pre-wrap text-muted-foreground">
                      {highlight(hit.snippet, query)}
                    </p>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
