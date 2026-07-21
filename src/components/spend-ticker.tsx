"use client";

import { useEffect, useRef, useState } from "react";
import { useAtom, useAtomValue } from "jotai";
import { selectedSessionAtom, spendScopeAtom } from "@/store/atoms";
import { cn } from "@/lib/utils";

type Snapshot = { today: number; todayTokens: number; live: number; activeToday: number };

const POLL_MS = 4000;

const fmtTotal = (n: number) =>
  "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// Compact token count: 987 · 12.3k · 4.5M · 1.2B.
const fmtTok = (n: number) => {
  if (n >= 1e9) return (n / 1e9).toFixed(1).replace(/\.0$/, "") + "B";
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, "") + "M";
  if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "k";
  return String(Math.round(n));
};
// Deltas span cents to dollars — keep enough precision to read the small ones.
const fmtDelta = (n: number) =>
  "+$" +
  (n >= 1
    ? n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : n.toFixed(n >= 0.01 ? 3 : 4));

// Shared poll loop: fetch `url` every `pollMs` while `enabled`, backing off when the tab is
// hidden and refreshing on refocus. Returns the latest parsed JSON (or null before the first).
function usePoll<T>(url: string | null, enabled: boolean, pollMs = POLL_MS): T | null {
  const [data, setData] = useState<T | null>(null);
  useEffect(() => {
    if (!enabled || !url) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const r = await fetch(url, { cache: "no-store" });
        if (!cancelled && r.ok) setData((await r.json()) as T);
      } catch {
        // transient — keep the last value and retry
      }
      if (!cancelled) {
        timer = setTimeout(tick, typeof document !== "undefined" && document.hidden ? pollMs * 4 : pollMs);
      }
    };
    tick();
    const onVisible = () => {
      if (!document.hidden) {
        clearTimeout(timer);
        tick();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [url, enabled, pollMs]);
  return data;
}

/**
 * rAF count-up toward `target`; re-targeting mid-tween resumes from the current value. When
 * `series` changes (a different session or scope), it snaps instead of rolling between two
 * unrelated figures — a switch shouldn't look like spend jumped or dropped.
 */
function useCountUp(target: number, series: string, ms = 900) {
  const [val, setVal] = useState(target);
  const valRef = useRef(target);
  valRef.current = val;
  const seriesRef = useRef(series);

  useEffect(() => {
    if (seriesRef.current !== series) {
      seriesRef.current = series;
      valRef.current = target;
      setVal(target);
      return;
    }
    const from = valRef.current;
    const delta = target - from;
    if (Math.abs(delta) < 1e-9) {
      if (from !== target) setVal(target);
      return;
    }
    let raf = 0;
    let start: number | null = null;
    const step = (t: number) => {
      if (start === null) start = t;
      const p = Math.min(1, (t - start) / ms);
      const eased = 1 - Math.pow(1 - p, 3); // easeOutCubic
      setVal(from + delta * eased);
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, series, ms]);

  return val;
}

/**
 * Live spend ticker. Two scopes, toggled by the mode chip:
 *   · "session" (default) — the currently selected session's total cost
 *   · "all"               — today's spend across every session (+ live-session count)
 * The value count-up tweens between polls so the digits roll like a stock ticker; each increase
 * flashes green and floats a green `+$…` increment just left of the number. `inline` drops the pill into the mobile header;
 * otherwise it floats fixed in the top-right corner (desktop).
 */
export function SpendTicker({ inline = false }: { inline?: boolean }) {
  const [scope, setScope] = useAtom(spendScopeAtom);
  const sel = useAtomValue(selectedSessionAtom);

  const snap = usePoll<Snapshot>("/api/spend", scope === "all");
  const sessionUrl =
    sel != null
      ? `/api/spend?project=${encodeURIComponent(sel.project)}&id=${encodeURIComponent(sel.id)}`
      : null;
  const session = usePoll<{ total: number; tokens: number }>(sessionUrl, scope === "session");

  const noSession = scope === "session" && sel == null;
  const ready = scope === "all" ? snap != null : session != null;
  const value = scope === "all" ? snap?.today ?? 0 : session?.total ?? 0;
  const tokens = scope === "all" ? snap?.todayTokens ?? 0 : session?.tokens ?? 0;

  // A change of scope or selected session starts a fresh series: the count-up snaps instead of
  // rolling between unrelated figures, and the delta/flash logic below skips the switch.
  const seriesKey = scope === "all" ? "all" : `s:${sel?.project ?? ""}/${sel?.id ?? ""}`;
  const display = useCountUp(value, seriesKey);

  const seriesRef = useRef<string | null>(null);
  const prevRef = useRef<number | null>(null);
  const [delta, setDelta] = useState(0);
  const [flashId, setFlashId] = useState(0);
  useEffect(() => {
    if (!ready) return;
    if (seriesRef.current !== seriesKey) {
      seriesRef.current = seriesKey;
      prevRef.current = value;
      setDelta(0);
      return;
    }
    const prev = prevRef.current;
    prevRef.current = value;
    if (prev != null && value - prev > 1e-6) {
      setDelta(value - prev);
      setFlashId((n) => n + 1);
    }
  }, [value, ready, seriesKey]);

  const live = snap?.live ?? 0;

  // In session scope with nothing selected, the ticker has nothing to show — hide it entirely
  // (the "all" scope stays visible off-session since it's global). All hooks ran above this.
  if (noSession) return null;

  const title =
    scope === "all"
      ? ready
        ? `Estimated API cost today across all sessions · ${fmtTok(tokens)} tokens · ${live} live session${
            live === 1 ? "" : "s"
          } · ${snap!.activeToday} active today · click to show the selected session`
        : "Computing today's spend…"
      : `Estimated total cost of the selected session · ${fmtTok(tokens)} tokens · click to show all sessions today`;

  return (
    <div
      title={title}
      className={cn(
        "relative flex items-center gap-2 text-[11px] tabular-nums",
        inline ? "" : "fixed right-3 top-3 z-40",
      )}
    >
      <span
        key={flashId}
        className={cn("relative font-semibold text-foreground", delta > 0 && "spend-up")}
      >
        {/* increment indicator — a green +$… floats just left of the number, then fades as the
            digits roll up to the new count. Absolute so it never reflows the number's position. */}
        {delta > 0 && (
          <span
            key={`d${flashId}`}
            onAnimationEnd={() => setDelta(0)}
            className="spend-delta-left pointer-events-none absolute right-full top-0 mr-1.5 whitespace-nowrap font-semibold"
          >
            {fmtDelta(delta)}
          </span>
        )}
        {ready ? fmtTotal(display) : "$·····"}
      </span>
      {/* token readout — secondary to the price */}
      {ready && tokens > 0 && (
        <span className="text-muted-foreground">{fmtTok(tokens)} tok</span>
      )}

      {/* scope toggle — click to flip session ⇄ all */}
      <button
        type="button"
        onClick={() => setScope(scope === "session" ? "all" : "session")}
        className="text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline"
      >
        {scope === "all" ? "all · today" : "session"}
      </button>

      {/* live-session pulse — only meaningful in the all-sessions scope */}
      {scope === "all" && (
        <span className="flex items-center gap-1 text-muted-foreground">
          <span
            className={cn(
              "inline-block size-1.5 rounded-full",
              live > 0 ? "spend-livedot" : "bg-muted-foreground/40",
            )}
          />
          {live}
        </span>
      )}
    </div>
  );
}
