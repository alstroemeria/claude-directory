"use client";

import { useEffect, useRef } from "react";

/** One tick per visible transcript row: a theme color var + relative width. */
export type MinimapRow = { colorVar: string; emphasis: number };

/** A subagent's span over visible row indices, pre-packed into lanes. */
export type MinimapSpan = {
  startIdx: number;
  endIdx: number;
  lane: number;
  active: boolean;
};

const SPAN_W = 3;

/**
 * VS Code-style overview strip for the transcript scroller: kind-colored ticks
 * for every row, violet bars along the right edge for subagent spans, and a
 * draggable viewport. Drawn on canvas from measured row offsets so the map is
 * pixel-proportional to the real scroll height (rows vary wildly in height).
 */
export function TranscriptMinimap({
  scrollRef,
  listRef,
  rows,
  spans,
  laneCount,
}: {
  scrollRef: React.RefObject<HTMLDivElement | null>;
  listRef: React.RefObject<HTMLOListElement | null>;
  rows: MinimapRow[];
  spans: MinimapSpan[];
  laneCount: number;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  useEffect(() => {
    const scroller = scrollRef.current;
    const list = listRef.current;
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    const viewport = viewportRef.current;
    if (!scroller || !list || !canvas || !wrap || !viewport) return;

    let tops: number[] = [];
    let heights: number[] = [];
    let raf = 0;

    const scaleOf = () =>
      Math.min(wrap.clientHeight / Math.max(scroller.scrollHeight, 1), 1);

    const measure = () => {
      // Row offsets relative to the scroller's content box. Only <li> rows —
      // the list also holds the absolutely-positioned rail trunk overlay.
      const base = scroller.getBoundingClientRect().top - scroller.scrollTop;
      tops = [];
      heights = [];
      for (const el of list.querySelectorAll(":scope > li")) {
        const r = (el as HTMLElement).getBoundingClientRect();
        tops.push(r.top - base);
        heights.push(r.height);
      }
    };

    const syncViewport = () => {
      const scale = scaleOf();
      viewport.style.top = `${scroller.scrollTop * scale}px`;
      viewport.style.height = `${Math.max(scroller.clientHeight * scale, 10)}px`;
    };

    const draw = () => {
      const W = wrap.clientWidth;
      const H = wrap.clientHeight;
      if (W === 0 || H === 0) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const scale = scaleOf();
      const css = getComputedStyle(document.documentElement);
      const color = (v: string) => css.getPropertyValue(v).trim() || "#888888";
      const laneArea = laneCount > 0 ? laneCount * SPAN_W + 3 : 0;
      const tickW = Math.max(6, W - 6 - laneArea);
      const n = Math.min(rows.length, tops.length);
      ctx.globalAlpha = 0.55;
      for (let i = 0; i < n; i++) {
        ctx.fillStyle = color(rows[i].colorVar);
        ctx.fillRect(
          3,
          tops[i] * scale,
          tickW * rows[i].emphasis,
          Math.max(1, heights[i] * scale - 0.4),
        );
      }
      const violet = color("--violet");
      for (const s of spans) {
        if (s.startIdx >= tops.length || s.endIdx >= tops.length) continue;
        const y1 = tops[s.startIdx] * scale;
        const y2 = (tops[s.endIdx] + heights[s.endIdx]) * scale;
        ctx.globalAlpha = s.active ? 1 : 0.75;
        ctx.fillStyle = violet;
        ctx.fillRect(W - 2 - (s.lane + 1) * SPAN_W, y1, 2, Math.max(2, y2 - y1));
      }
      ctx.globalAlpha = 1;
      syncViewport();
    };

    const refresh = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        measure();
        draw();
      });
    };

    refresh();
    // Content height moves when disclosures/clamps open; wrap resize changes
    // the scale; a theme flip changes every resolved color.
    const ro = new ResizeObserver(refresh);
    ro.observe(list);
    ro.observe(wrap);
    scroller.addEventListener("scroll", syncViewport, { passive: true });
    const mo = new MutationObserver(refresh);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      mo.disconnect();
      scroller.removeEventListener("scroll", syncViewport);
    };
  }, [scrollRef, listRef, rows, spans, laneCount]);

  const scrollTo = (clientY: number) => {
    const scroller = scrollRef.current;
    const wrap = wrapRef.current;
    if (!scroller || !wrap) return;
    const rect = wrap.getBoundingClientRect();
    const scale = Math.min(rect.height / Math.max(scroller.scrollHeight, 1), 1);
    scroller.scrollTo({ top: (clientY - rect.top) / scale - scroller.clientHeight / 2 });
  };

  return (
    <div
      ref={wrapRef}
      className="relative w-14 shrink-0 cursor-pointer touch-none select-none border-l bg-muted/20"
      title="Session minimap — violet bars are subagent spans"
      onPointerDown={(e) => {
        draggingRef.current = true;
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // synthetic pointers (tests, automation) may have no capturable id
        }
        scrollTo(e.clientY);
      }}
      onPointerMove={(e) => {
        if (draggingRef.current) scrollTo(e.clientY);
      }}
      onPointerUp={(e) => {
        draggingRef.current = false;
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      }}
    >
      <canvas ref={canvasRef} className="absolute inset-0 size-full" />
      <div
        ref={viewportRef}
        className="pointer-events-none absolute inset-x-0 rounded-[2px] border border-foreground/20 bg-foreground/10"
      />
    </div>
  );
}
