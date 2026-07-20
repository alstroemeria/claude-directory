import { atom } from "jotai";
import { atomWithStorage } from "jotai/utils";

/**
 * Desired collapsed state of the nav sidebar. Shell owns the resizable panel
 * and syncs this atom both ways (drag/handle → atom, atom → panel); views can
 * set it to slide the nav away as the user drills deeper into a column chain
 * (Finder-style — see SessionsView's `layout`).
 */
export const navCollapsedAtom = atom(false);

/**
 * Deep mobile drill-downs (e.g. reading a transcript) set this to reclaim
 * vertical space: the shell hides its app header and the view's own back bar
 * carries navigation.
 */
export const mobileTopBarHiddenAtom = atom(false);

export type Scope = "global" | "project";

/**
 * Explain mode annotates the tree with the docs' colors, badges, and "what
 * could live here" ghosts, and shows education panels in the detail pane. Off
 * by default (first-run onboarding flips it on once — see the shell), persisted
 * so the choice sticks. `getOnInit` reads localStorage during store init so a
 * returning user doesn't flash the wrong state. When off, the tree is
 * pixel-identical to the pre-Explain behavior.
 */
export const explainModeAtom = atomWithStorage<boolean>("claude-directory-explain-mode", false, undefined, {
  getOnInit: true,
});

/** Which scope the tree shows: the global ~/.claude, or a picked project. */
export const scopeAtom = atomWithStorage<Scope>("claude-directory-scope", "global", undefined, {
  getOnInit: true,
});

/** Last-picked project (encoded ~/.claude/projects dir name); "" = default to newest. */
export const activeProjectAtom = atomWithStorage<string>("claude-directory-project", "", undefined, {
  getOnInit: true,
});

export type Palette = "mono" | "claude";

/**
 * Color palette for the base chrome: the default near-monochrome dev-tool look,
 * or the warm "Claude"/Anthropic docs palette. Orthogonal to light/dark, which
 * next-themes owns via the `.dark` class. The value drives a `data-palette`
 * attribute on <html> (mono = no attribute); a no-FOUC inline script in the
 * root layout applies the saved choice before paint. Persisted.
 */
export const paletteAtom = atomWithStorage<Palette>("claude-directory-palette", "mono", undefined, {
  getOnInit: true,
});
