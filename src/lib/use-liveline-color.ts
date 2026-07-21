"use client";

import { useEffect, useState } from "react";
import { useTheme } from "next-themes";
import { useAtomValue } from "jotai";
import { paletteAtom } from "@/store/atoms";

// Liveline paints to a <canvas> and its colour parser only understands #hex / rgb() — it greys out
// anything else — so CSS variables (and the light theme's oklch) must be resolved and normalised to
// a concrete string here. Pass any CSS colour value (e.g. "var(--foreground)", "var(--info)").
// Re-runs when the theme (next-themes' .dark class) or palette (data-palette) changes so the line
// tracks chrome.
export function useLivelineColor(cssColor: string): {
  color: string;
  theme: "light" | "dark";
} {
  const { resolvedTheme } = useTheme();
  const palette = useAtomValue(paletteAtom);
  const [color, setColor] = useState("#888888");
  useEffect(() => {
    const probe = document.createElement("span");
    probe.style.cssText = `position:absolute;visibility:hidden;color:${cssColor}`;
    document.body.appendChild(probe);
    const resolved = getComputedStyle(probe).color; // var → rgb() (or oklch, per browser)
    probe.remove();
    // Canvas round-trip normalises whatever the browser returned (incl. oklch) to #hex / rgba().
    const ctx = document.createElement("canvas").getContext("2d");
    if (ctx) {
      ctx.fillStyle = "#888888";
      ctx.fillStyle = resolved;
      setColor(ctx.fillStyle);
    } else if (resolved) {
      setColor(resolved);
    }
  }, [resolvedTheme, palette, cssColor]);
  return { color, theme: resolvedTheme === "light" ? "light" : "dark" };
}
