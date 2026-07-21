"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A floating pill, centered horizontally in a scroll column, that jumps to the
 * far edge of a long list: "Jump to bottom" (anchored to the bottom edge) while
 * content still sits below, flipping to "Jump to top" (anchored to the top edge)
 * once the end is in view. Shared by the transcript, CLI replay, and context
 * feeds so every long column scrolls the same way.
 *
 * Owns its own scroll/resize listener off `scrollRef`; callers keep whatever
 * other scroll bookkeeping they need. `onJump` fires just before the scroll so a
 * caller can sync its own pin state (e.g. the CLI's auto-stick-to-bottom).
 *
 * Pass `itemCount` to make it live-tail-aware: items that land while the user is
 * scrolled up are counted, and the neutral "Jump to bottom" becomes an emphasized
 * "N new" call-to-action. Nothing ever scrolls the user — arriving content just
 * offers the jump — and reaching the bottom clears the count.
 */
export function ScrollJump({
  scrollRef,
  threshold = 200,
  itemCount,
  resetKey,
  onJump,
  className,
}: {
  scrollRef: React.RefObject<HTMLDivElement | null>;
  /** px from an edge before the pill appears / flips direction. */
  threshold?: number;
  /** Total items in the list. Enables the "N new" badge when supplied. */
  itemCount?: number;
  /** Changing this (e.g. the session id) rebaselines the "new" count from scratch. */
  resetKey?: string | number | null;
  /** Fired just before the scroll, so callers can sync their own pin state. */
  onJump?: (dir: "top" | "bottom") => void;
  className?: string;
}) {
  // "bottom" = content below → offer jump-to-bottom; "top" = end in view → offer
  // jump-to-top; null = short column near the top, nothing worth jumping to.
  const [dir, setDir] = useState<"top" | "bottom" | null>(null);
  const [newCount, setNewCount] = useState(0);

  // Whether the bottom is in view, and the item count the user has "caught up" to
  // (re-baselined every time they're at the bottom). Refs so the scroll listener
  // and the item-count effect coordinate without re-subscribing on every render.
  const atBottom = useRef(true);
  const seen = useRef(itemCount ?? 0);
  const countRef = useRef(itemCount ?? 0);
  countRef.current = itemCount ?? 0;

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const sync = () => {
      const below = el.scrollHeight - el.scrollTop - el.clientHeight;
      if (below > threshold) setDir("bottom");
      else if (el.scrollTop > threshold) setDir("top");
      else setDir(null);
      // At the bottom (small slack for sub-pixel rounding): everything's seen.
      const bottom = below <= 8;
      atBottom.current = bottom;
      if (bottom) {
        seen.current = countRef.current;
        setNewCount(0);
      }
    };
    sync();
    el.addEventListener("scroll", sync, { passive: true });
    // content can grow/shrink (filters, session switch, images decoding) with no
    // scroll event, so re-evaluate on resize too.
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", sync);
      ro.disconnect();
    };
  }, [scrollRef, threshold]);

  // New items below the fold → count them; if the user's at the bottom, they're
  // already caught up so it stays cleared (nothing scrolls them there — the CLI's
  // own pin does that when it's tailing; here we only surface the affordance).
  useEffect(() => {
    if (itemCount === undefined) return;
    if (atBottom.current) {
      seen.current = itemCount;
      setNewCount(0);
    } else {
      setNewCount(Math.max(0, itemCount - seen.current));
    }
  }, [itemCount]);

  // A fresh list (e.g. switching sessions): rebaseline so the previous list's
  // tail doesn't read as "new" against the next one.
  useEffect(() => {
    seen.current = countRef.current;
    setNewCount(0);
  }, [resetKey]);

  const jump = () => {
    const el = scrollRef.current;
    if (!el || !dir) return;
    onJump?.(dir);
    el.scrollTo({ top: dir === "top" ? 0 : el.scrollHeight, behavior: "smooth" });
  };

  const showNew = dir === "bottom" && newCount > 0;

  return (
    <button
      type="button"
      onClick={jump}
      aria-label={
        dir === "top"
          ? "Jump to top"
          : showNew
            ? `Jump to ${newCount} new message${newCount === 1 ? "" : "s"}`
            : "Jump to bottom"
      }
      className={cn(
        "absolute left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-full border px-2.5 py-1 font-mono text-[10.5px] shadow-sm backdrop-blur transition-all",
        showNew
          ? "jump-new"
          : "bg-background/85 text-muted-foreground hover:border-foreground/30 hover:text-foreground",
        // anchor the pill to the edge it jumps toward: top-3 for "Jump to top",
        // bottom-3 for "Jump to bottom" (and while fading out).
        dir === "top" ? "top-3" : "bottom-3",
        dir ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-1 opacity-0",
        className,
      )}
    >
      {dir === "top" ? (
        <>
          <ArrowUp className="size-3" aria-hidden /> Jump to top
        </>
      ) : showNew ? (
        <>
          <ArrowDown className="size-3" aria-hidden /> {newCount} new
        </>
      ) : (
        <>
          <ArrowDown className="size-3" aria-hidden /> Jump to bottom
        </>
      )}
    </button>
  );
}
