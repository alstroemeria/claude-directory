"use client";

import { useMediaQuery } from "./use-media-query";

/**
 * Single-column phone layout breakpoint — matches Tailwind's `md` boundary so
 * JS-driven layout switches line up with responsive utility classes.
 */
export function useIsMobile(): boolean {
  return useMediaQuery("(max-width: 767px)");
}
