"use client";

import { useEffect, useState } from "react";
import { useAtom } from "jotai";
import { Palette as PaletteIcon } from "lucide-react";
import { paletteAtom } from "@/store/atoms";

/**
 * Flips the base-chrome palette between the default near-monochrome look and the
 * warm "Claude" palette. Orthogonal to the light/dark ThemeToggle. The choice
 * drives a `data-palette` attribute on <html> (mono = attribute removed); the
 * root layout also sets it before paint to avoid a flash. Two instances (the
 * desktop and mobile headers) share state via the jotai atom, so both stay in
 * sync and either can set the attribute idempotently.
 */
export function PaletteToggle() {
  const [palette, setPalette] = useAtom(paletteAtom);
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    const el = document.documentElement;
    if (palette === "claude") el.setAttribute("data-palette", "claude");
    else el.removeAttribute("data-palette");
  }, [palette]);

  const isClaude = mounted && palette === "claude";

  return (
    <button
      type="button"
      onClick={() => setPalette(isClaude ? "mono" : "claude")}
      className="flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
      title={isClaude ? "Switch to monochrome palette" : "Switch to Claude palette"}
      suppressHydrationWarning
    >
      {mounted ? (
        <PaletteIcon
          className="size-3"
          style={isClaude ? { color: "var(--brand)" } : undefined}
        />
      ) : (
        <span className="size-3" />
      )}
    </button>
  );
}
