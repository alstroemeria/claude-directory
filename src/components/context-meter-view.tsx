"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Pause, Play, RotateCcw, Shrink } from "lucide-react";
import { EmptyDetail } from "@/components/file-browser";
import { Panel, PanelBody, PanelHeader, PanelTitle } from "@/components/ui/panel";
import { ScrollJump } from "@/components/ui/scroll-jump";
import { ClaudeSpark } from "@/components/ui/claude-spark";
import { Spinner } from "@/components/ui/spinner";
import { TogglePill } from "@/components/ui/toggle-pill";
import { Liveline } from "liveline";
import { cn } from "@/lib/utils";
import { useLivelineColor } from "@/lib/use-liveline-color";
import type { ContextTurn, CompactionEvent, StartupBreakdown } from "@/lib/context-meter";
import {
  PRICES,
  THR,
  MODEL_LABEL,
  resolveModel,
  turnCost,
  turnCostNoCache,
  contextWindow,
  hasLongContextPremium,
} from "@/lib/context-pricing";

const ACCENT = "var(--foreground)"; // cost identity — theme ink, no accent hue
// the current turn's feed card needs a translucent tint of this ink; var() can't
// take hex-alpha, so color-mix:
const ACCENT_TINT_SOFT = "color-mix(in oklab, var(--foreground) 5%, transparent)";
const CTX_GREEN = "var(--ctx-health-green)";
const CTX_AMBER = "var(--ctx-health-amber)";
const CTX_RED = "var(--ctx-health-red)";
// fill-fraction → health colour: green <50%, amber 50–75%, red >75%
const ctxColor = (frac: number) =>
  frac > 0.75 ? CTX_RED : frac >= 0.5 ? CTX_AMBER : CTX_GREEN;
// Conversation (the growing, user-driven content) — the salient block, drawn in theme ink so
// it reads as "your usage" against the coloured fixed-overhead categories and the empty track.
const CONVERSATION = "color-mix(in oklab, var(--foreground) 80%, transparent)";
// Startup-floor categories: a validated categorical palette (dataviz skill), themed via CSS vars
// in globals.css. Distinct hues so each fixed-overhead category is identifiable in the legend.
type StartupCat = { key: keyof StartupBreakdown; label: string; color: string };
const STARTUP_CATS: StartupCat[] = [
  { key: "systemAndTools", label: "system prompt + tools", color: "var(--ctx-system)" },
  { key: "memory", label: "CLAUDE.md + memory", color: "var(--ctx-memory)" },
  { key: "skills", label: "skills", color: "var(--ctx-skills)" },
  { key: "toolListing", label: "tool listing", color: "var(--ctx-tools)" },
  { key: "agents", label: "agents", color: "var(--ctx-agents)" },
  { key: "mcp", label: "MCP instructions", color: "var(--ctx-mcp)" },
];
// axis / window formatting derived from the real window: 1M · 250k · 0
const fmtWindow = (n: number) =>
  n === 0 ? "0" : n % 1e6 === 0 ? `${n / 1e6}M` : `${Math.round(n / 1000)}k`;

type FetchState =
  | { status: "idle" }
  | { status: "loading" }
  | {
      status: "ok";
      turns: ContextTurn[];
      model: string;
      compactions: CompactionEvent[];
      startup: StartupBreakdown | null;
    }
  | { status: "error"; message: string };

const fk = (n: number) =>
  n >= 1000 ? (n / 1000).toFixed(n >= 1e5 ? 0 : 1) + "k" : "" + n;
const usd = (n: number) =>
  "$" + (n >= 10 ? n.toFixed(2) : n >= 1 ? n.toFixed(3) : n.toFixed(4));

export function ContextMeterView({
  project,
  id,
  live = false,
  onOpenTranscript,
}: {
  project: string;
  id: string;
  /** When the session has a running process, poll so the cost/context climbs live. */
  live?: boolean;
  /** Jump back to the transcript pane (the per-turn cards link to it). */
  onOpenTranscript?: () => void;
}) {
  const [state, setState] = useState<FetchState>({ status: "idle" });

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let sig = "";

    // `silent` refetches skip the loading flash and only setState when the tail actually moved.
    const load = async (silent: boolean) => {
      if (!silent) setState({ status: "loading" });
      try {
        const r = await fetch(
          `/api/context?project=${encodeURIComponent(project)}&id=${encodeURIComponent(id)}`,
          { cache: "no-store" },
        );
        const body = await r.json();
        if (cancelled) return;
        if (!r.ok) {
          if (!silent) setState({ status: "error", message: body?.error ?? r.statusText });
          return;
        }
        const turns: ContextTurn[] = body.turns ?? [];
        const compactions: CompactionEvent[] = body.compactions ?? [];
        const t = turns[turns.length - 1];
        const next = `${turns.length}:${t?.out ?? 0}:${t?.ctx ?? 0}:${t?.subagentCost ?? 0}:${compactions.length}`;
        if (silent && next === sig) return; // no new turns — don't disturb the scrubber
        sig = next;
        setState({
          status: "ok",
          turns,
          model: body.model ?? "",
          compactions,
          startup: body.startup ?? null,
        });
      } catch (e) {
        if (!cancelled && !silent) setState({ status: "error", message: String(e) });
      }
    };

    const schedule = () => {
      if (!cancelled && live && !document.hidden) {
        timer = setTimeout(async () => {
          await load(true);
          schedule();
        }, 4000);
      }
    };
    load(false).finally(schedule);

    const onVisible = () => {
      if (!document.hidden) {
        clearTimeout(timer);
        void load(true).finally(schedule);
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [project, id, live]);

  if (state.status === "loading")
    return (
      <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground">
        <Spinner />
        Computing context &amp; cost…
      </div>
    );
  if (state.status === "error")
    return <div className="p-6 text-sm text-destructive">Error: {state.message}</div>;
  if (state.status === "idle") return null;
  if (state.turns.length === 0)
    return (
      <EmptyDetail
        title="No usage data"
        hint="This session has no assistant turns with token usage to chart."
      />
    );

  // Key by session so a fresh <Meter> mounts per session — its initial idx (last turn) then
  // re-runs, landing each newly loaded session on its own total rather than turn 1.
  return (
    <Meter
      key={`${project}::${id}`}
      turns={state.turns}
      model={state.model}
      compactions={state.compactions}
      startup={state.startup}
      onOpenTranscript={onOpenTranscript}
    />
  );
}

function Meter({
  turns,
  model,
  compactions,
  startup,
  onOpenTranscript,
}: {
  turns: ContextTurn[];
  model: string;
  compactions: CompactionEvent[];
  startup: StartupBreakdown | null;
  onOpenTranscript?: () => void;
}) {
  const family = resolveModel(model); // session-level family, for the header label
  const windowMax = contextWindow(model); // real context window for this model
  // axis ticks derive from the real window (quarter-steps): 0 · 250k · 500k · 750k · 1M
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * windowMax);

  // session-wide cache-write split drives the per-TTL bars and the cache-expiry insight
  const { sumCw5m, sumCw1h } = useMemo(() => {
    let a = 0;
    let b = 0;
    for (const tt of turns) {
      a += tt.cw5m || 0;
      b += tt.cw1h || 0;
    }
    return { sumCw5m: a, sumCw1h: b };
  }, [turns]);
  const dominantTtlMin = sumCw1h > sumCw5m ? 60 : 5; // dominant cache TTL, in minutes

  // per-turn + cumulative cost series. Each turn is priced by its own model family (falling
  // back to the session family), so mid-session model switches don't mis-price. Sub-agent
  // spend is tracked as a separate additive series — real cost, but off the context window.
  const { pc, sub, cumMain, cumNo, cumSub, cumTotal, pcMax } = useMemo(() => {
    const pc = turns.map((t) => turnCost(t, t.model || model));
    const sub = turns.map((t) => t.subagentCost || 0);
    const cumMain: number[] = [];
    const cumNo: number[] = [];
    const cumSub: number[] = [];
    const cumTotal: number[] = [];
    let a = 0;
    let b = 0;
    let c = 0;
    turns.forEach((t, i) => {
      a += pc[i];
      b += turnCostNoCache(t, t.model || model);
      c += sub[i];
      cumMain.push(a);
      cumNo.push(b);
      cumSub.push(c);
      cumTotal.push(a + c);
    });
    return {
      pc,
      sub,
      cumMain,
      cumNo,
      cumSub,
      cumTotal,
      pcMax: Math.max(...pc, 1e-9),
    };
  }, [turns, model]);

  const last = turns.length - 1;
  // open on the whole thread (last turn) so the header shows the full session cost immediately
  const [idx, setIdx] = useState(last);
  const [playing, setPlaying] = useState(false);
  const [showFloor, setShowFloor] = useState(false); // startup-floor composition, hidden until toggled

  // When new turns stream in on a live session: if the scrubber was parked at the end, follow the
  // newest turn so the cost keeps climbing in view; otherwise just clamp (session got shorter).
  const prevLastRef = useRef(last);
  useEffect(() => {
    const prevLast = prevLastRef.current;
    prevLastRef.current = last;
    setIdx((i) => (i >= prevLast ? last : Math.min(i, last)));
  }, [last]);

  useEffect(() => {
    if (!playing) return;
    const h = setInterval(() => {
      setIdx((i) => {
        if (i >= last) {
          setPlaying(false);
          return i;
        }
        return i + 1;
      });
    }, 120);
    return () => clearInterval(h);
  }, [playing, last]);

  // Play acts as replay: from the end it rewinds to 0 and animates; mid-way it toggles pause.
  const togglePlay = () => {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (idx >= last) setIdx(0);
    setPlaying(true);
  };

  const t = turns[idx];
  const ratio = cumMain[idx] > 0 ? cumNo[idx] / cumMain[idx] : 1;
  const ctxFrac = t.ctx / windowMax;
  const ctxPct = ctxFrac * 100;

  // Startup-floor decomposition for the segmented context bar. The floor is fixed per session;
  // after a compaction ctx can dip below it, so clamp the rendered floor to the current fill.
  const floorTot = startup?.floor ?? 0;
  const shownFloor = Math.min(floorTot, t.ctx);
  const floorScale = floorTot > 0 ? shownFloor / floorTot : 0;
  const startupSegs = startup
    ? STARTUP_CATS.map((c) => ({ ...c, tok: startup[c.key] })).filter((s) => s.tok > 0)
    : [];
  const convTok = Math.max(0, t.ctx - shownFloor); // live conversation tokens (exact)
  // Per-turn subdivision of the conversation block: each turn's positive context
  // growth up to the scrubbed turn, so the fill reads turn-by-turn rather than as
  // one flat slab. flex-grow distributes the block proportionally; widths are
  // relative (compactions can drop ctx, so only positive deltas count).
  const convSegs = useMemo(() => {
    const segs: { k: number; delta: number }[] = [];
    for (let k = 1; k <= idx; k++) {
      const d = turns[k].ctx - turns[k - 1].ctx;
      if (d > 0) segs.push({ k, delta: d });
    }
    return segs;
  }, [turns, idx]);

  // per-TTL write rows: collapse to the single active tier when the other is unused all session
  const splitWrites = sumCw5m > 0 && sumCw1h > 0;
  const writeRows = splitWrites
    ? [
        { n: "1h cache write", v: t.cw1h, c: "color-mix(in oklab, var(--foreground) 52%, transparent)" },
        { n: "5m cache write", v: t.cw5m, c: "color-mix(in oklab, var(--foreground) 40%, transparent)" },
      ]
    : [
        {
          n: sumCw1h > 0 ? "cache write · 1h" : sumCw5m > 0 ? "cache write · 5m" : "cache write",
          v: t.cw,
          c: "color-mix(in oklab, var(--foreground) 48%, transparent)",
        },
      ];
  const billMax = Math.max(t.cr, t.inp, t.out, ...writeRows.map((r) => r.v), 1);

  // cache-expiry insight: idle gap ≥ dominant TTL plus a large re-write signals a cold cache
  const idleGap = idx > 0 ? t.min - turns[idx - 1].min : 0;
  const R = PRICES[resolveModel(t.model || model)];
  const turnWriteCost = (t.cw5m * R.cw5m + t.cw1h * R.cw1h) / 1e6;
  const cacheExpired = idx > 0 && idleGap >= dominantTtlMin && t.cw > 10_000;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* header + scrubber */}
      <header className="shrink-0 px-3 pt-3 pb-2 border-b border-border">
        <div className="flex items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-1.5 text-sm font-medium">
              <span>Context &amp; cost over this session</span>
              <span className="rounded-full border border-border bg-muted/40 px-2 py-0.5 text-[10px] text-muted-foreground">
                {MODEL_LABEL[family]} · {turns.length} turns
              </span>
            </div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              Scrub to replay the conversation — watch the context fill toward{" "}
              {fmtWindow(windowMax)} and the cumulative cost grow.
            </div>
          </div>
          <div className="font-mono text-[11px] text-muted-foreground tabular-nums whitespace-nowrap">
            {usd(cumTotal[idx])} · <span>{fk(t.ctx)} ctx</span>
            {cumSub[idx] > 0 && (
              <span style={{ color: ACCENT }}> · +{usd(cumSub[idx])} subagents</span>
            )}
          </div>
        </div>
        <div className="mt-3 flex items-center gap-3">
          <TogglePill active={playing} onClick={togglePlay} className="shrink-0">
            {playing ? (
              <>
                <Pause className="size-3" /> Pause
              </>
            ) : idx >= last ? (
              <>
                <RotateCcw className="size-3" /> Replay
              </>
            ) : (
              <>
                <Play className="size-3" /> Play
              </>
            )}
          </TogglePill>
          <input
            type="range"
            min={0}
            max={last}
            value={idx}
            onChange={(e) => setIdx(+e.target.value)}
            className="meter-slider flex-1 cursor-pointer"
            style={{ "--meter-accent": ACCENT } as React.CSSProperties}
          />
          <div className="min-w-[96px] text-right font-mono text-[11px] text-muted-foreground tabular-nums">
            turn {idx + 1} / {turns.length}
          </div>
        </div>
      </header>

      {/* body — fills height; two columns when wide, two rows when narrow */}
      <div className="@container flex-1 min-h-0">
        <div className="grid h-full min-h-0 grid-cols-1 grid-rows-[auto_minmax(0,1fr)] gap-0 @2xl:grid-cols-[1.05fr_.95fr] @2xl:grid-rows-1">
          {/* left column / top row */}
          <div className="min-h-0 min-w-0 overflow-y-auto @2xl:border-r @2xl:border-border">
            <div className="grid grid-cols-3 divide-x divide-border border-b border-border">
              <Stat label="Cost so far" value={usd(cumTotal[idx])} accent={ACCENT}>
                {ratio.toFixed(1)}× vs no-cache
                {cumSub[idx] > 0 && ` · +${usd(cumSub[idx])} subagents`}
              </Stat>
              <Stat label="Context" value={t.ctx.toLocaleString("en-US")}>
                / {fmtWindow(windowMax)} tokens
              </Stat>
              <Stat label="Elapsed" value={`${t.min}m`}>since turn 1</Stat>
            </div>

            <Section title="Cumulative cost across turns">
              <CostChart cum={cumTotal} idx={idx} playing={playing} />
            </Section>

            <Section title={`Context window · 0 → ${windowMax.toLocaleString("en-US")}`}>
              <div
                className="relative h-8 cursor-pointer overflow-hidden rounded-none border border-border bg-foreground/10"
                onMouseMove={(e) => {
                  // hover-scrub: cursor x → context level → the turn that reached it,
                  // so hovering the bar scrolls the whole meter (fill, stats, scrubber)
                  // to that turn. Anchored to this fixed-width container — not the
                  // reflowing fill — so scrubbing can't cascade.
                  const r = e.currentTarget.getBoundingClientRect();
                  const target = ((e.clientX - r.left) / r.width) * windowMax;
                  let k = 0;
                  while (k < last && turns[k].ctx < target) k++;
                  if (k !== idx) setIdx(k);
                }}
              >
                {startup ? (
                  // segmented fill: fixed startup categories, then the growing conversation
                  <div className="absolute inset-y-0 left-0 flex transition-[width] duration-100" style={{ width: `${ctxPct}%` }}>
                    {startupSegs.map((s) => (
                      <div
                        key={s.key}
                        title={`${s.label} · ${fk(s.tok)} tok`}
                        style={{ width: `${(s.tok * floorScale) / Math.max(1, t.ctx) * 100}%`, background: s.color }}
                      />
                    ))}
                    {convSegs.length > 0 ? (
                      // conversation, split per turn — alternating shade marks each turn's growth
                      convSegs.map((s, i) => (
                        <div
                          key={s.k}
                          title={`turn ${s.k + 1} · +${fk(s.delta)} tok`}
                          style={{
                            flexGrow: s.delta,
                            flexBasis: 0,
                            background:
                              i % 2 === 0
                                ? "color-mix(in oklab, var(--foreground) 80%, transparent)"
                                : "color-mix(in oklab, var(--foreground) 62%, transparent)",
                            boxShadow: i === 0 ? "inset 1.5px 0 0 var(--card)" : undefined,
                          }}
                        />
                      ))
                    ) : (
                      <div
                        title={`conversation · ${fk(convTok)} tok`}
                        className="flex-1"
                        style={{ background: CONVERSATION, boxShadow: "inset 1.5px 0 0 var(--card)" }}
                      />
                    )}
                  </div>
                ) : (
                  <div
                    className="absolute inset-y-0 left-0 transition-[width] duration-100"
                    style={{ width: `${ctxPct}%`, background: ctxColor(ctxFrac) }}
                  />
                )}
                {/* legacy long-context premium marker — only where it actually applies */}
                {hasLongContextPremium(model) && windowMax > THR && (
                  <div
                    className="absolute inset-y-0 w-px bg-foreground/40"
                    style={{ left: `${(THR / windowMax) * 100}%` }}
                  >
                    <b className="absolute left-1 top-1.5 whitespace-nowrap font-mono text-[10px] font-normal text-muted-foreground">
                      200k · 2× input
                    </b>
                  </div>
                )}
                <div className="absolute right-2 top-1/2 -translate-y-1/2 font-mono text-xs font-semibold text-foreground">
                  {ctxPct.toFixed(1)}%
                </div>
              </div>
              <div className="mt-1.5 flex justify-between font-mono text-[10px] text-muted-foreground/60">
                {ticks.map((n, i) => (
                  <span key={i}>{fmtWindow(n)}</span>
                ))}
              </div>

              {/* startup-floor composition — the floor expanded to full width so the tiny slices
                  are legible; totals are exact, the split within the floor is estimated */}
              {startup && floorTot > 0 && (
                <div className="mt-3.5">
                  <button
                    type="button"
                    onClick={() => setShowFloor((v) => !v)}
                    className="flex w-full items-baseline justify-between text-[10px] text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <span className="flex items-center gap-1 uppercase tracking-wide">
                      <ChevronRight
                        className="size-3 transition-transform"
                        style={{ transform: showFloor ? "rotate(90deg)" : "none" }}
                      />
                      Startup floor · {fk(floorTot)} tok
                    </span>
                    <span className="text-muted-foreground/60">split estimated</span>
                  </button>
                  {showFloor && (
                    <>
                      <div className="mt-1 flex h-2.5 overflow-hidden rounded-full">
                        {startupSegs.map((s, i) => (
                          <div
                            key={s.key}
                            title={`${s.label} · ${fk(s.tok)} tok`}
                            style={{
                              width: `${(s.tok / floorTot) * 100}%`,
                              background: s.color,
                              // 1.5px surface gap between fills (dataviz mark spec)
                              boxShadow: i > 0 ? "inset 1.5px 0 0 var(--card)" : undefined,
                            }}
                          />
                        ))}
                      </div>
                      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-muted-foreground">
                        {startupSegs.map((s) => (
                          <span key={s.key} className="inline-flex items-center gap-1">
                            <span className="inline-block size-2 rounded-sm" style={{ background: s.color }} />
                            {s.label}{" "}
                            <span className="font-mono tabular-nums text-muted-foreground/70">{fk(s.tok)}</span>
                          </span>
                        ))}
                        <span className="inline-flex items-center gap-1">
                          <span className="inline-block size-2 rounded-sm" style={{ background: CONVERSATION }} />
                          conversation{" "}
                          <span className="font-mono tabular-nums text-muted-foreground/70">{fk(convTok)}</span>
                        </span>
                      </div>
                    </>
                  )}
                </div>
              )}
            </Section>

            <Section title="This turn — tokens billed">
              <Bar n="cache read" v={t.cr} mx={billMax} c="color-mix(in oklab, var(--foreground) 70%, transparent)" />
              {writeRows.map((r) => (
                <Bar key={r.n} n={r.n} v={r.v} mx={billMax} c={r.c} />
              ))}
              <Bar n="fresh input" v={t.inp} mx={billMax} c="color-mix(in oklab, var(--foreground) 30%, transparent)" />
              <Bar n="output" v={t.out} mx={billMax} c={ACCENT} />
              {idx === 0 && (
                <div className="mt-2 text-[10px] leading-snug text-muted-foreground">
                  includes startup content: system prompt, CLAUDE.md, memory, tool listings
                </div>
              )}
              {cacheExpired && (
                <div
                  className="mt-2 rounded-sm px-2 py-1 text-[11px] leading-snug"
                  style={{
                    color: CTX_AMBER,
                    background: "color-mix(in oklab, var(--ctx-health-amber) 8%, transparent)",
                    border: "1px solid color-mix(in oklab, var(--ctx-health-amber) 20%, transparent)",
                  }}
                >
                  cache expired after {idleGap.toFixed(1)}m idle — re-wrote {fk(t.cw)} tokens (~{usd(turnWriteCost)})
                </div>
              )}
            </Section>

            <Section title="Cumulative · cache vs none">
              <div className="grid grid-cols-3 divide-x divide-border">
                <CostCell label="with cache" value={usd(cumMain[idx])} color="var(--foreground)" />
                <CostCell label="no cache*" value={usd(cumNo[idx])} color="var(--muted-foreground)" />
                <CostCell label="saved" value={`${ratio.toFixed(1)}×`} color={ACCENT} />
              </div>
              <p className="mt-3 border-t border-border pt-2.5 text-[11px] leading-relaxed text-muted-foreground">
                Cache <b className="text-foreground">reads</b> resend the warm prefix at ~0.1× — most
                tokens, little cost. <b className="text-foreground">*No-cache</b> = every turn re-bills
                the whole context at full rate (also what a <b className="text-foreground">cache miss</b>{" "}
                on idle/restart costs). Main thread only{cumSub[last] > 0 && "; subagent spend shown separately"}.
                {MODEL_LABEL[family]}-class API list rates; writes 1.25× (5m) / 2× (1h) of input,
                reads ~0.1×{hasLongContextPremium(model) && "; above 200k: 2× input, 1.5× output"}.
              </p>
            </Section>
          </div>

          {/* right column / bottom row — conversation replay */}
          <Panel className="relative min-h-0 min-w-0">
            <PanelHeader className="border-b border-border">
              <PanelTitle className="text-[10px] uppercase tracking-wide">
                Conversation · cost per turn
              </PanelTitle>
            </PanelHeader>
            <Feed
              turns={turns}
              pc={pc}
              sub={sub}
              cumWith={cumTotal}
              pcMax={pcMax}
              idx={idx}
              compactions={compactions}
              onOpenTranscript={onOpenTranscript}
            />
          </Panel>
        </div>
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  accent,
  children,
}: {
  label: string;
  value: string;
  accent?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="px-3 py-2.5">
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div
        className="mt-1 truncate font-mono text-lg font-semibold tabular-nums"
        style={accent ? { color: accent } : undefined}
      >
        {value}
      </div>
      <div className="mt-0.5 text-[11px] text-muted-foreground">{children}</div>
    </div>
  );
}

function Section({
  title,
  children,
  bodyClassName,
  className,
}: {
  title: string;
  children: React.ReactNode;
  bodyClassName?: string;
  className?: string;
}) {
  return (
    <section className={cn("flex min-h-0 flex-col border-b border-border", className)}>
      <div className="px-3 pt-2.5 text-[10px] uppercase tracking-wide text-muted-foreground">
        {title}
      </div>
      <div className={cn("min-h-0 flex-1 px-3 pb-3 pt-1.5", bodyClassName)}>{children}</div>
    </section>
  );
}

// Synthetic seconds between turns on Liveline's (wall-clock) time axis.
const TURN_SPACING_SEC = 4;

// The pricing chart, now a Liveline. Cumulative cache-aware spend is drawn as an animated line the
// scrubber drives: `idx` reveals turns 0…idx and the value lerps as you scrub or replay. Liveline
// anchors its right edge to real wall-clock time and scrolls old points off the left, so we re-anchor
// the synthetic axis to `now` and hold the latest revealed turn at the right edge. Single-series by
// design: the cache-vs-none comparison keeps its own dedicated section below.
function CostChart({ cum, idx, playing }: { cum: number[]; idx: number; playing: boolean }) {
  const { color, theme } = useLivelineColor("var(--foreground)");
  const last = cum.length - 1;
  // A resting chart would slowly slide off Liveline's wall-clock right edge, so a light beat
  // re-anchors it. During replay the per-step `idx` change already re-anchors every frame — a second
  // beat on a different cadence is exactly what made replay judder — so the beat pauses while playing.
  // (The latest revealed turn must stay at ~now: anchoring it into the past to get a left→right
  // playhead makes Liveline treat the data as stale and blank the chart, so it stays pinned right.)
  const [beat, setBeat] = useState(0);
  useEffect(() => {
    if (playing) return;
    const h = setInterval(() => setBeat((n) => n + 1), 200);
    return () => clearInterval(h);
  }, [playing]);
  const data = useMemo(() => {
    const anchor = Date.now() / 1000;
    return cum
      .slice(0, idx + 1)
      .map((value, k) => ({ time: anchor - (idx - k) * TURN_SPACING_SEC, value }));
    // `beat` re-anchors the axis to `now`; `cum`/`idx` change the series itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cum, idx, beat]);
  // At rest the window hugs the revealed range so the line fills the width as you scrub. During
  // replay it's frozen to the full span so the x-scale can't rescale on every 120ms step — the line
  // fills in toward the pinned right edge smoothly instead of squishing each frame.
  const windowSecs = ((playing ? last : idx) + 1.5) * TURN_SPACING_SEC;
  return (
    <div className="h-[168px] w-full">
      <Liveline
        data={data}
        value={cum[idx] ?? 0}
        window={windowSecs}
        color={color}
        theme={theme}
        momentum="flat"
        badge={false}
        grid
        fill
        pulse
        lineWidth={3}
        emptyText=" "
        lerpSpeed={0.16}
        formatValue={usd}
        formatTime={(t) =>
          `#${Math.round((t - Date.now() / 1000) / TURN_SPACING_SEC) + idx + 1}`
        }
        padding={{ top: 8, right: 10, bottom: 6, left: 6 }}
        className="block h-full w-full"
      />
    </div>
  );
}

function Bar({ n, v, mx, c }: { n: string; v: number; mx: number; c: string }) {
  return (
    <div className="my-1.5 flex items-center gap-2 text-xs">
      <span className="w-20 text-muted-foreground">{n}</span>
      <span className="h-2 flex-1 overflow-hidden rounded-full bg-foreground/10">
        <span
          className="block h-full rounded-full"
          style={{ width: `${Math.max(1.5, (v / mx) * 100)}%`, background: c }}
        />
      </span>
      <span className="w-20 text-right font-mono text-[11px] tabular-nums text-muted-foreground">
        {v.toLocaleString("en-US")}
      </span>
    </div>
  );
}

function CostCell({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <div className="px-3 py-2.5 text-center">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className="mt-1 font-mono text-lg font-semibold tabular-nums" style={{ color }}>
        {value}
      </div>
    </div>
  );
}

function Feed({
  turns,
  pc,
  sub,
  cumWith,
  pcMax,
  idx,
  compactions,
  onOpenTranscript,
}: {
  turns: ContextTurn[];
  pc: number[];
  sub: number[];
  cumWith: number[];
  pcMax: number;
  idx: number;
  compactions: CompactionEvent[];
  onOpenTranscript?: () => void;
}) {
  const feedRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLDivElement | null)[]>([]);
  // The feed opens pinned to the last turn: land there instantly on first paint,
  // then animate only when the user actually scrubs — so it doesn't self-scroll on
  // open.
  const firstScroll = useRef(true);

  // compaction callouts render between turn afterTurn and the next turn
  const compByTurn = new Map<number, CompactionEvent[]>();
  for (const c of compactions) {
    const arr = compByTurn.get(c.afterTurn) ?? [];
    arr.push(c);
    compByTurn.set(c.afterTurn, arr);
  }

  useEffect(() => {
    const feed = feedRef.current;
    const item = itemRefs.current[idx];
    if (!feed || !item) return;
    feed.scrollTo({
      top: Math.max(0, item.offsetTop - feed.clientHeight * 0.5),
      behavior: firstScroll.current ? "auto" : "smooth",
    });
    firstScroll.current = false;
  }, [idx]);

  return (
    <>
    <PanelBody ref={feedRef} className="relative min-h-[280px]">
      {turns.map((t, i) => {
        const phase = i < idx ? "past" : i > idx ? "future" : "cur";
        const callouts = compByTurn.get(i) ?? [];
        return (
          <Fragment key={i}>
          <div
            ref={(el) => {
              itemRefs.current[i] = el;
            }}
            className={cn(
              "border-b border-border/50 px-3 py-2 transition-all hover:bg-muted/50",
              phase === "future" && "opacity-40 saturate-50",
            )}
            style={
              phase === "cur"
                ? { borderLeft: `2px solid ${ACCENT}`, background: ACCENT_TINT_SOFT }
                : undefined
            }
          >
            {t.user && (
              <div className="mb-1.5 break-words rounded-sm bg-muted/30 px-2.5 py-1.5 text-xs text-foreground">
                <b>You</b> · {t.user}
              </div>
            )}
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[11px] font-semibold" style={{ color: ACCENT }}>
                <ClaudeSpark className="size-3" />
                {onOpenTranscript ? (
                  <button
                    type="button"
                    onClick={onOpenTranscript}
                    title="Back to transcript"
                    className="font-mono tabular-nums underline-offset-2 hover:underline"
                  >
                    #{i + 1}
                  </button>
                ) : (
                  <span className="font-mono tabular-nums">#{i + 1}</span>
                )}
                {i === 0 && (
                  <span className="rounded-full border border-border px-1.5 py-0 text-[9px] font-normal uppercase tracking-wide text-muted-foreground">
                    startup
                  </span>
                )}
              </span>
              <span className="flex items-center gap-2">
                <span className="font-mono text-[10px] text-muted-foreground">t+{t.min}m</span>
                {sub[i] > 0 && (
                  <span
                    className="rounded border border-dashed border-border px-1.5 py-0.5 font-mono text-[10px] tabular-nums"
                    style={{ color: ACCENT }}
                    title={`≈${fk(t.subagentTokens || 0)} tok stayed in subagent context — only the summary returned`}
                  >
                    +{usd(sub[i])} sub
                  </span>
                )}
                <span
                  className="min-w-[62px] rounded border border-border px-1.5 py-0.5 text-right font-mono text-[11px] font-semibold tabular-nums"
                  style={{ color: ACCENT }}
                >
                  +{usd(pc[i])}
                </span>
              </span>
            </div>
            {t.text && (
              <div className="text-xs text-muted-foreground break-words">{t.text}</div>
            )}
            {t.tools.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {t.tools.map((x, j) => {
                  const cam = /computer|browser_batch|navigate|read_page|find/.test(x);
                  return (
                    <span
                      key={j}
                      className={cn(
                        "rounded border border-border px-1.5 py-0.5 font-mono text-[10px]",
                        cam ? "text-foreground" : "text-muted-foreground",
                      )}
                    >
                      {x}
                    </span>
                  );
                })}
              </div>
            )}
            <div className="mt-1.5 h-[3px] overflow-hidden rounded-full bg-foreground/10">
              <span
                className="block h-full"
                style={{
                  width: `${Math.max(2, (pc[i] / pcMax) * 100)}%`,
                  background: ACCENT,
                }}
              />
            </div>
            <div className="mt-1.5 flex justify-between font-mono text-[10px] text-muted-foreground/60">
              <span>
                read {fk(t.cr)} · write {fk(t.cw)} · out {fk(t.out)}
              </span>
              <span>running {usd(cumWith[i])}</span>
            </div>
          </div>
          {/* system divider between turns — distinct from turn cards, joins the replay dimming */}
          {callouts.map((c, j) => {
            const cphase = idx > i ? "past" : "future";
            return (
              <div
                key={`comp-${i}-${j}`}
                className={cn(
                  "flex flex-wrap items-center gap-x-1.5 border-y border-dashed border-border bg-muted/25 px-3 py-1.5 font-mono text-[10px] text-muted-foreground",
                  cphase === "future" && "opacity-40 saturate-50",
                )}
              >
                <Shrink className="size-3 shrink-0" style={{ color: ACCENT }} /> Compacted ({c.trigger}) ·{" "}
                {fk(c.preTokens)} → {fk(c.postTokens)} tokens · freed{" "}
                {fk(c.preTokens - c.postTokens)}
              </div>
            );
          })}
          </Fragment>
        );
      })}
    </PanelBody>
    <ScrollJump scrollRef={feedRef} />
    </>
  );
}
