"use client";

import { useMemo, useState, useRef } from "react";
import { EmptyDetail } from "@/components/file-browser";
import { cn } from "@/lib/utils";
import type { DailyActivity, StatsData } from "@/lib/stats";

const ACCENT = "var(--info)";

// Proportional figures for standalone values; tabular only in aligned columns.
function compact(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}K`;
  if (n < 1_000_000_000) return `${(n / 1_000_000).toFixed(n >= 100_000_000 ? 0 : 1)}M`;
  return `${(n / 1_000_000_000).toFixed(1)}B`;
}

function comma(n: number): string {
  return n.toLocaleString("en-US");
}

function shortModel(id: string): string {
  return id
    .replace(/^claude-/, "")
    .replace(/-\d{8}$/, "")
    .replace(/-/g, " ");
}

type Metric = "messageCount" | "sessionCount" | "toolCallCount";

const METRICS: { key: Metric; label: string }[] = [
  { key: "messageCount", label: "messages" },
  { key: "sessionCount", label: "sessions" },
  { key: "toolCallCount", label: "tool calls" },
];

export function StatsView({ data }: { data: StatsData | null }) {
  if (!data) {
    return (
      <div className="flex h-full w-full items-center justify-center">
        <EmptyDetail
          title="No stats yet"
          hint="Usage stats are computed into ~/.claude/stats-cache.json. They'll appear here once Claude Code has aggregated some activity."
        />
      </div>
    );
  }

  const activeDays = data.dailyActivity.filter((d) => d.messageCount > 0).length;
  const longestMin = data.longestSession
    ? Math.round(data.longestSession.durationMs / 60000)
    : 0;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 flex h-10 items-center gap-2 px-4 border-b border-border">
        <span className="text-sm font-medium">Usage stats</span>
        <span className="text-[11px] text-muted-foreground truncate">
          aggregated from <span className="font-mono">~/.claude/stats-cache.json</span>
          {data.lastComputedDate && ` · through ${data.lastComputedDate}`}
        </span>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto">
        {/* KPI row */}
        <div className="grid grid-cols-2 divide-x divide-border border-b border-border sm:grid-cols-4">
          <Kpi label="Sessions" value={compact(data.totalSessions)} sub={comma(data.totalSessions)} />
          <Kpi label="Messages" value={compact(data.totalMessages)} sub={comma(data.totalMessages)} />
          <Kpi
            label="Active days"
            value={String(activeDays)}
            sub={data.firstSessionDate ? `since ${data.firstSessionDate.slice(0, 10)}` : ""}
          />
          <Kpi
            label="Longest session"
            value={longestMin >= 60 ? `${Math.floor(longestMin / 60)}h ${longestMin % 60}m` : `${longestMin}m`}
            sub={data.longestSession ? `${comma(data.longestSession.messageCount)} msgs` : ""}
          />
        </div>

        <ActivitySection daily={data.dailyActivity} />

        <HourSection hourCounts={data.hourCounts} />

        <ModelSection modelUsage={data.modelUsage} dailyModelTokens={data.dailyModelTokens} />
      </div>
    </div>
  );
}

function Kpi({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="px-4 py-3">
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</div>
      {/* proportional figures — not tabular — for a large standalone value */}
      <div className="mt-1 text-2xl font-semibold leading-none">{value}</div>
      {sub && <div className="mt-1 text-[11px] text-muted-foreground tabular-nums">{sub}</div>}
    </div>
  );
}

function Section({
  title,
  right,
  children,
}: {
  title: string;
  right?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="border-b border-border">
      <div className="flex items-center gap-2 px-4 pt-3">
        <span className="text-[10px] uppercase tracking-wide text-muted-foreground">{title}</span>
        {right && <div className="ml-auto flex items-center gap-1.5">{right}</div>}
      </div>
      <div className="px-4 pb-4 pt-2">{children}</div>
    </section>
  );
}

function Pill({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "rounded px-1.5 py-0.5 text-[10px] transition-colors",
        active ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

/* ---------- Activity over time (area + crosshair) ---------- */

const AW = 720;
const AH = 180;
const APAD = 6;

function ActivitySection({ daily }: { daily: DailyActivity[] }) {
  const [metric, setMetric] = useState<Metric>("messageCount");
  const [hover, setHover] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  if (daily.length === 0) {
    return (
      <Section title="Activity over time">
        <div className="text-xs text-muted-foreground italic">(no daily activity)</div>
      </Section>
    );
  }

  const values = daily.map((d) => d[metric]);
  const max = Math.max(...values, 1);
  const n = daily.length;
  const xpx = (i: number) => (n === 1 ? AW / 2 : (i / (n - 1)) * (AW - 2 * APAD) + APAD);
  const ypx = (v: number) => AH - APAD - (v / max) * (AH - 2 * APAD);

  let area = `M${xpx(0)} ${AH - APAD}`;
  let line = "";
  daily.forEach((d, i) => {
    const x = xpx(i).toFixed(1);
    const y = ypx(d[metric]).toFixed(1);
    area += ` L${x} ${y}`;
    line += `${i === 0 ? "M" : "L"}${x} ${y}`;
  });
  area += ` L${xpx(n - 1)} ${AH - APAD} Z`;

  const grid = [0.25, 0.5, 0.75, 1];

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const frac = (e.clientX - rect.left) / rect.width;
    const i = Math.round(frac * (n - 1));
    setHover(Math.max(0, Math.min(n - 1, i)));
  };

  const hv = hover !== null ? daily[hover] : null;

  return (
    <Section
      title="Activity over time"
      right={METRICS.map((m) => (
        <Pill key={m.key} active={metric === m.key} onClick={() => setMetric(m.key)}>
          {m.label}
        </Pill>
      ))}
    >
      <div className="relative">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${AW} ${AH}`}
          preserveAspectRatio="none"
          className="block h-[180px] w-full touch-none"
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
        >
          <defs>
            <linearGradient id="stats-area" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={ACCENT} stopOpacity="0.28" />
              <stop offset="1" stopColor={ACCENT} stopOpacity="0.02" />
            </linearGradient>
          </defs>
          {grid.map((g) => (
            <line
              key={g}
              x1={0}
              y1={AH - APAD - g * (AH - 2 * APAD)}
              x2={AW}
              y2={AH - APAD - g * (AH - 2 * APAD)}
              stroke="currentColor"
              className="text-foreground/[0.06]"
            />
          ))}
          <path d={area} fill="url(#stats-area)" />
          <path d={line} fill="none" stroke={ACCENT} strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
          {hover !== null && (
            <>
              <line
                x1={xpx(hover)}
                y1={0}
                x2={xpx(hover)}
                y2={AH}
                stroke="currentColor"
                className="text-foreground/30"
                vectorEffect="non-scaling-stroke"
              />
              <circle cx={xpx(hover)} cy={ypx(daily[hover][metric])} r="3.5" fill={ACCENT} stroke="var(--background)" strokeWidth="1.5" />
            </>
          )}
        </svg>
        {hv && (
          <div
            className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded border border-border bg-background/95 px-2 py-1 text-[11px] shadow-sm backdrop-blur"
            style={{ left: `${(xpx(hover!) / AW) * 100}%` }}
          >
            <div className="font-mono text-muted-foreground">{hv.date}</div>
            <div className="font-semibold tabular-nums">
              {comma(hv[metric])} <span className="font-normal text-muted-foreground">{METRICS.find((m) => m.key === metric)!.label}</span>
            </div>
          </div>
        )}
      </div>
      <div className="mt-1 flex justify-between font-mono text-[10px] text-muted-foreground/60 tabular-nums">
        <span>{daily[0].date}</span>
        <span>peak {comma(max)}</span>
        <span>{daily[n - 1].date}</span>
      </div>
    </Section>
  );
}

/* ---------- Prompts by hour of day (bars) ---------- */

function HourSection({ hourCounts }: { hourCounts: Record<string, number> }) {
  const hours = useMemo(
    () => Array.from({ length: 24 }, (_, h) => ({ h, count: hourCounts[String(h)] ?? 0 })),
    [hourCounts],
  );
  const max = Math.max(...hours.map((h) => h.count), 1);
  const total = hours.reduce((s, h) => s + h.count, 0);
  const [hover, setHover] = useState<number | null>(null);

  if (total === 0) {
    return (
      <Section title="Prompts by hour of day">
        <div className="text-xs text-muted-foreground italic">(no hourly data)</div>
      </Section>
    );
  }

  const fmtHour = (h: number) => {
    const ampm = h < 12 ? "am" : "pm";
    const base = h % 12 === 0 ? 12 : h % 12;
    return `${base}${ampm}`;
  };

  return (
    <Section title="Prompts by hour of day">
      <div className="relative flex h-[132px] items-end gap-[3px]">
        {hours.map(({ h, count }) => (
          <div
            key={h}
            className="group relative flex h-full flex-1 items-end"
            onPointerEnter={() => setHover(h)}
            onPointerLeave={() => setHover((v) => (v === h ? null : v))}
          >
            {/* transparent full-height hit target already provided by parent */}
            <div
              className="w-full rounded-t-[2px] transition-colors"
              style={{
                height: `${Math.max(count > 0 ? 3 : 0, (count / max) * 100)}%`,
                background: hover === h ? ACCENT : "color-mix(in oklab, var(--info) 55%, transparent)",
              }}
            />
            {hover === h && (
              <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 -translate-x-1/2 whitespace-nowrap rounded border border-border bg-background/95 px-2 py-1 text-[11px] shadow-sm backdrop-blur">
                <span className="font-mono text-muted-foreground">{fmtHour(h)}</span>{" "}
                <span className="font-semibold tabular-nums">{comma(count)}</span>
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between font-mono text-[10px] text-muted-foreground/60">
        <span>12am</span>
        <span>6am</span>
        <span>12pm</span>
        <span>6pm</span>
        <span>11pm</span>
      </div>
    </Section>
  );
}

/* ---------- Model token usage (bars + table) ---------- */

function ModelSection({
  modelUsage,
  dailyModelTokens: _dailyModelTokens,
}: {
  modelUsage: StatsData["modelUsage"];
  dailyModelTokens: StatsData["dailyModelTokens"];
}) {
  const [showTable, setShowTable] = useState(false);
  if (modelUsage.length === 0) {
    return (
      <Section title="Tokens by model">
        <div className="text-xs text-muted-foreground italic">(no model usage)</div>
      </Section>
    );
  }
  const maxOut = Math.max(...modelUsage.map((m) => m.outputTokens), 1);

  return (
    <Section
      title="Output tokens by model"
      right={
        <>
          <Pill active={!showTable} onClick={() => setShowTable(false)}>
            chart
          </Pill>
          <Pill active={showTable} onClick={() => setShowTable(true)}>
            table
          </Pill>
        </>
      }
    >
      {showTable ? (
        <div className="overflow-x-auto">
          <table className="w-full text-[11px] tabular-nums">
            <thead>
              <tr className="text-left text-muted-foreground">
                <th className="py-1 pr-3 font-normal">model</th>
                <th className="py-1 px-3 font-normal text-right">output</th>
                <th className="py-1 px-3 font-normal text-right">input</th>
                <th className="py-1 px-3 font-normal text-right">cache read</th>
                <th className="py-1 pl-3 font-normal text-right">cache write</th>
              </tr>
            </thead>
            <tbody>
              {modelUsage.map((m) => (
                <tr key={m.model} className="border-t border-border/50">
                  <td className="py-1 pr-3 font-mono">{shortModel(m.model)}</td>
                  <td className="py-1 px-3 text-right">{comma(m.outputTokens)}</td>
                  <td className="py-1 px-3 text-right">{comma(m.inputTokens)}</td>
                  <td className="py-1 px-3 text-right">{comma(m.cacheReadInputTokens)}</td>
                  <td className="py-1 pl-3 text-right">{comma(m.cacheCreationInputTokens)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="space-y-2">
          {modelUsage.map((m) => (
            <div key={m.model} className="flex items-center gap-2 text-xs">
              <span className="w-32 shrink-0 truncate font-mono text-[11px] text-muted-foreground" title={m.model}>
                {shortModel(m.model)}
              </span>
              <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-foreground/[0.07]">
                <span
                  className="block h-full rounded-full"
                  style={{
                    width: `${Math.max(1.5, (m.outputTokens / maxOut) * 100)}%`,
                    background: ACCENT,
                  }}
                />
              </span>
              <span className="w-16 shrink-0 text-right font-mono text-[11px] tabular-nums">
                {compact(m.outputTokens)}
              </span>
            </div>
          ))}
          <p className="pt-1 text-[11px] text-muted-foreground">
            Output tokens only — the billable generation. Switch to the table for input and cache
            columns.
          </p>
        </div>
      )}
    </Section>
  );
}
