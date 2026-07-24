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

/**
 * The session currently in focus in the sessions view ({ project, id }), or null
 * when nothing is selected / the user has navigated away. SessionsView is the sole
 * writer; the spend ticker reads it to price the selected session in "session" scope.
 */
export type SelectedSession = { project: string; id: string } | null;
export const selectedSessionAtom = atom<SelectedSession>(null);

/**
 * Which figure the top-right spend ticker shows: the selected session's total
 * ("session", the default) or today's spend across every session ("all"). Persisted.
 */
export type SpendScope = "session" | "all";
export const spendScopeAtom = atomWithStorage<SpendScope>(
  "claude-directory-spend-scope",
  "session",
  undefined,
  { getOnInit: true },
);

/**
 * Recently visited selections, newest first, deduped by path and capped — the
 * shell records every navigation here; the ⌘K palette's idle state reads it so
 * the first items offered are "go back to what you were just doing" rather
 * than the full static nav list. Labels are captured at visit time (session
 * title, view name, or basename); the palette refreshes session titles from
 * live data when it renders.
 */
export type RecentVisit = {
  /** Absolute fs path of the selection — the identity used for dedupe. */
  path: string;
  isDir: boolean;
  label: string;
  /** Secondary line: project path or ~/.claude-relative path. */
  detail?: string;
  visitedAt: number;
};

export const recentsAtom = atomWithStorage<RecentVisit[]>("claude-directory-recents", [], undefined, {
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
