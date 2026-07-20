"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Clamp long trace content to a max height with a fade + "Show more" toggle
 * instead of an inner scrollbar. Nested vertical scrollers hijack the wheel
 * while reading the transcript — this keeps the whole column as one native
 * scroll surface. Horizontal content still lives inside the child (which can
 * carry its own `overflow-x-auto`); only the vertical axis is clamped here.
 */
export function ClampBox({
  children,
  collapsedHeight = 288,
  className,
  fadeClassName = "from-background",
}: {
  children: React.ReactNode;
  /** Pixels to clamp to when collapsed. Defaults to 18rem (old max-h-72). */
  collapsedHeight?: number;
  className?: string;
  /** Tailwind `from-*` color for the bottom fade; match the child's background. */
  fadeClassName?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [overflowing, setOverflowing] = useState(false);
  const [expanded, setExpanded] = useState(false);

  // scrollHeight reflects the full content height regardless of the clamp
  // (overflow:hidden doesn't shrink it), so this measure is stable in both
  // collapsed and expanded states — "Show less" keeps showing once expanded.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setOverflowing(el.scrollHeight > collapsedHeight + 2);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [collapsedHeight, children]);

  const clamped = overflowing && !expanded;

  return (
    <div className={className}>
      <div
        ref={ref}
        className="relative"
        style={clamped ? { maxHeight: collapsedHeight, overflow: "hidden" } : undefined}
      >
        {children}
        {clamped && (
          <div
            className={cn(
              "pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t to-transparent",
              fadeClassName,
            )}
          />
        )}
      </div>
      {overflowing && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex w-full items-center justify-center gap-1 py-1.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
        >
          <ChevronDown className={cn("size-3 transition-transform", expanded && "rotate-180")} />
          {expanded ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
}
