"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { EmptyDetail } from "@/components/file-browser";
import { Panel, PanelBody, PanelHeader, PanelTitle } from "@/components/ui/panel";
import { Spinner } from "@/components/ui/spinner";
import { TogglePill } from "@/components/ui/toggle-pill";
import { cn } from "@/lib/utils";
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
// context-health thresholds mirror the official docs viewer; cost reads in theme ink
// two sites need a translucent tint of this ink; var() can't take hex-alpha, so color-mix:
const ACCENT_BORDER = "color-mix(in oklab, var(--foreground) 27%, transparent)";
const ACCENT_TINT = "color-mix(in oklab, var(--foreground) 7%, transparent)";
const ACCENT_TINT_SOFT = "color-mix(in oklab, var(--foreground) 5%, transparent)";
const CTX_GREEN = "#558A42";
const CTX_AMBER = "#B8860B";
const CTX_RED = "#D97757";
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

export function ContextMeterView({ project, id }: { project: string; id: string }) {
  const [state, setState] = useState<FetchState>({ status: "idle" });

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    fetch(`/api/context?project=${encodeURIComponent(project)}&id=${encodeURIComponent(id)}`)
      .then(async (r) => {
        const body = await r.json();
        if (cancelled) return;
        if (!r.ok) setState({ status: "error", message: body?.error ?? r.statusText });
        else
          setState({
            status: "ok",
            turns: body.turns ?? [],
            model: body.model ?? "",
            compactions: body.compactions ?? [],
            startup: body.startup ?? null,
          });
      })
      .catch((e) => {
        if (!cancelled) setState({ status: "error", message: String(e) });
      });
    return () => {
      cancelled = true;
    };
  }, [project, id]);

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
    />
  );
}

function Meter({
  turns,
  model,
  compactions,
  startup,
}: {
  turns: ContextTurn[];
  model: string;
  compactions: CompactionEvent[];
  startup: StartupBreakdown | null;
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
  const { pc, sub, cumMain, cumNo, cumSub, cumTotal, pcMax, cnMax } = useMemo(() => {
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
      cnMax:
        Math.max(cumTotal[cumTotal.length - 1] ?? 0, cumNo[cumNo.length - 1] ?? 0) * 1.06 || 1e-9,
    };
  }, [turns, model]);

  const last = turns.length - 1;
  // open on the whole thread (last turn) so the header shows the full session cost immediately
  const [idx, setIdx] = useState(last);
  const [playing, setPlaying] = useState(false);
  const [showFloor, setShowFloor] = useState(false); // startup-floor composition, hidden until toggled

  // clamp when switching to a shorter session
  useEffect(() => {
    setIdx((i) => Math.min(i, last));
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

  // ▶ acts as replay: from the end it rewinds to 0 and animates; mid-way it toggles pause.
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
            <div className="text-sm font-medium">
              Context &amp; cost over this session{" "}
              <span
                className="ml-1 rounded-full px-2 py-0.5 text-[10px]"
                style={{ color: ACCENT, border: `1px solid ${ACCENT_BORDER}`, background: ACCENT_TINT }}
              >
                {MODEL_LABEL[family]} · {turns.length} turns
              </span>
            </div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              Scrub to replay the conversation — watch the context fill toward{" "}
              {fmtWindow(windowMax)} and the cumulative cost grow.
            </div>
          </div>
          <div className="font-mono text-[11px] text-muted-foreground tabular-nums whitespace-nowrap">
            {usd(cumTotal[idx])} ·{" "}
            <span style={{ color: ctxColor(ctxFrac) }}>{fk(t.ctx)} ctx</span>
            {cumSub[idx] > 0 && (
              <span style={{ color: ACCENT }}> · +{usd(cumSub[idx])} subagents</span>
            )}
          </div>
        </div>
        <div className="mt-3 flex items-center gap-3">
          <TogglePill active={playing} onClick={togglePlay} className="shrink-0">
            {playing ? "⏸ Pause" : idx >= last ? "↻ Replay" : "▶ Play"}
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
              <CostChart
                cumWith={cumTotal}
                cumNo={cumNo}
                idx={idx}
                cnMax={cnMax}
                compactions={compactions}
              />
              <Legend />
            </Section>

            <Section title={`Context window · 0 → ${windowMax.toLocaleString("en-US")}`} className="group">
              <div className="relative h-8 overflow-hidden rounded-md border border-border bg-foreground/10 transition-[border-radius] duration-150 group-hover:rounded-none">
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
                    <div
                      title={`conversation · ${fk(convTok)} tok`}
                      className="flex-1"
                      style={{ background: CONVERSATION, boxShadow: "inset 1.5px 0 0 var(--card)" }}
                    />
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
                <div
                  className="absolute right-2 top-1/2 -translate-y-1/2 font-mono text-xs font-semibold"
                  style={{ color: ctxColor(ctxFrac) }}
                >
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
                      <span
                        className="inline-block transition-transform"
                        style={{ transform: showFloor ? "rotate(90deg)" : "none" }}
                      >
                        ›
                      </span>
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
                      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10.5px] text-muted-foreground">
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
                    background: `${CTX_AMBER}14`,
                    border: `1px solid ${CTX_AMBER}33`,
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

function Legend() {
  return (
    <div className="mt-2 text-[11px] text-muted-foreground">
      <span
        className="mr-1.5 inline-block size-2 rounded-sm align-middle"
        style={{ background: ACCENT }}
      />
      cumulative spend (cached) — the no-cache figure is the upper line &amp; in the summary
    </div>
  );
}

const CW = 520;
const CH = 168;
const CP = 4;

function CostChart({
  cumWith,
  cumNo,
  idx,
  cnMax,
  compactions,
}: {
  cumWith: number[];
  cumNo: number[];
  idx: number;
  cnMax: number;
  compactions: CompactionEvent[];
}) {
  const n = cumWith.length;
  const ypx = (v: number) => CH - CP - (v / cnMax) * (CH - 2 * CP);
  const xpx = (k: number) => (k / Math.max(1, n - 1)) * CW;

  const grid = [0.25, 0.5, 0.75];

  let area = `M0 ${ypx(0)}`;
  for (let k = 0; k <= idx; k++) area += ` L${xpx(k).toFixed(1)} ${ypx(cumWith[k]).toFixed(1)}`;
  const xc = xpx(idx).toFixed(1);
  area += ` L${xc} ${ypx(0)} Z`;

  // faint full no-cache reference line
  let noLine = `M0 ${ypx(cumNo[0])}`;
  for (let k = 1; k < n; k++) noLine += ` L${xpx(k).toFixed(1)} ${ypx(cumNo[k]).toFixed(1)}`;

  return (
    <svg viewBox={`0 0 ${CW} ${CH}`} preserveAspectRatio="none" className="block h-[168px] w-full">
      {grid.map((g) => (
        <line
          key={g}
          x1={0}
          y1={CH - CP - g * (CH - 2 * CP)}
          x2={CW}
          y2={CH - CP - g * (CH - 2 * CP)}
          stroke="currentColor"
          className="text-foreground/[0.06]"
        />
      ))}
      {/* compaction boundaries — subtle dashed verticals at each afterTurn position */}
      {compactions.map((c, j) => {
        const x = xpx(c.afterTurn);
        return (
          <line
            key={`c${j}`}
            x1={x}
            y1={CP}
            x2={x}
            y2={CH - CP}
            stroke="currentColor"
            className="text-foreground/25"
            strokeWidth="1"
            strokeDasharray="2 3"
          />
        );
      })}
      <path d={noLine} fill="none" stroke="currentColor" className="text-muted-foreground/50" strokeWidth="1.2" strokeDasharray="3 3" />
      <path d={area} fill={ACCENT} fillOpacity="0.15" stroke={ACCENT} strokeWidth="1.8" />
      <circle cx={xc} cy={ypx(cumWith[idx])} r="3.5" fill="var(--foreground)" />
    </svg>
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
}: {
  turns: ContextTurn[];
  pc: number[];
  sub: number[];
  cumWith: number[];
  pcMax: number;
  idx: number;
  compactions: CompactionEvent[];
}) {
  const feedRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLDivElement | null)[]>([]);
  // these threads get long — reveal a jump-to-bottom pill once scrolled up from the latest turn
  const [showJump, setShowJump] = useState(false);

  // compaction callouts render between turn afterTurn and the next turn
  const compByTurn = new Map<number, CompactionEvent[]>();
  for (const c of compactions) {
    const arr = compByTurn.get(c.afterTurn) ?? [];
    arr.push(c);
    compByTurn.set(c.afterTurn, arr);
  }

  // toggle the pill on distance from the bottom (also fires during smooth scrolls)
  const syncJump = () => {
    const feed = feedRef.current;
    if (!feed) return;
    const distance = feed.scrollHeight - feed.scrollTop - feed.clientHeight;
    setShowJump(distance > 120);
  };
  // re-evaluate when the thread length changes (session switch / clamp)
  useEffect(syncJump, [turns.length]);

  const jumpToBottom = () =>
    feedRef.current?.scrollTo({ top: feedRef.current.scrollHeight, behavior: "smooth" });

  useEffect(() => {
    const feed = feedRef.current;
    const item = itemRefs.current[idx];
    if (!feed || !item) return;
    feed.scrollTo({
      top: Math.max(0, item.offsetTop - feed.clientHeight * 0.5),
      behavior: "smooth",
    });
  }, [idx]);

  return (
    <>
    <PanelBody ref={feedRef} onScroll={syncJump} className="relative min-h-[280px]">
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
              <div className="mb-1.5 break-words rounded-sm bg-muted/30 px-2.5 py-1.5 text-[12.5px] text-foreground">
                <b>You</b> · {t.user}
              </div>
            )}
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[11px] font-semibold" style={{ color: ACCENT }}>
                <span aria-hidden>✦</span>
                <span className="font-mono tabular-nums">#{i + 1}</span>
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
                    className="rounded border border-dashed border-border px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums"
                    style={{ color: ACCENT }}
                    title={`≈${fk(t.subagentTokens || 0)} tok stayed in subagent context — only the summary returned`}
                  >
                    +{usd(sub[i])} sub
                  </span>
                )}
                <span
                  className="min-w-[62px] rounded border border-border px-1.5 py-0.5 text-right font-mono text-[11.5px] font-semibold tabular-nums"
                  style={{ color: ACCENT }}
                >
                  +{usd(pc[i])}
                </span>
              </span>
            </div>
            {t.text && (
              <div className="text-[12.5px] text-muted-foreground break-words">{t.text}</div>
            )}
            {t.tools.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {t.tools.map((x, j) => {
                  const cam = /computer|browser_batch|navigate|read_page|find/.test(x);
                  return (
                    <span
                      key={j}
                      className={cn(
                        "rounded border border-border px-1.5 py-0.5 font-mono text-[10.5px]",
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
                  "flex flex-wrap items-center gap-x-1.5 border-y border-dashed border-border bg-muted/25 px-3 py-1.5 font-mono text-[10.5px] text-muted-foreground",
                  cphase === "future" && "opacity-40 saturate-50",
                )}
              >
                <span style={{ color: ACCENT }}>⟲</span> Compacted ({c.trigger}) ·{" "}
                {fk(c.preTokens)} → {fk(c.postTokens)} tokens · freed{" "}
                {fk(c.preTokens - c.postTokens)}
              </div>
            );
          })}
          </Fragment>
        );
      })}
    </PanelBody>
    <button
      type="button"
      onClick={jumpToBottom}
      aria-label="Jump to latest turn"
      className={cn(
        "absolute bottom-3 right-3 z-10 flex items-center gap-1 rounded-full border border-border bg-background/85 px-2.5 py-1 font-mono text-[10.5px] text-muted-foreground shadow-sm backdrop-blur transition-all hover:border-foreground/30 hover:text-foreground",
        showJump ? "opacity-100" : "pointer-events-none translate-y-1 opacity-0",
      )}
    >
      <span aria-hidden>↓</span> Jump to bottom
    </button>
    </>
  );
}
