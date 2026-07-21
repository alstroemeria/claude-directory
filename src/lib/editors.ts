import { access, constants } from "node:fs/promises";
import path from "node:path";

// GUI editors that register an OS URL scheme a browser can deep-link into.
// Terminal editors (vim, nvim, emacs -nw) have no scheme, so they are surfaced
// separately as a copy-able shell command instead of a dead link.
const KNOWN_GUI_EDITORS: { bins: string[]; label: string; scheme: string }[] = [
  { bins: ["code"], label: "VS Code", scheme: "vscode://file{path}" },
  { bins: ["code-insiders"], label: "VS Code Insiders", scheme: "vscode-insiders://file{path}" },
  { bins: ["cursor"], label: "Cursor", scheme: "cursor://file{path}" },
  { bins: ["windsurf"], label: "Windsurf", scheme: "windsurf://file{path}" },
  { bins: ["zed"], label: "Zed", scheme: "zed://file{path}" },
];

export interface EditorLink {
  label: string;
  scheme: string;
}

export interface DetectedEditors {
  /** GUI editors found on PATH, with the $VISUAL/$EDITOR default sorted first. */
  editors: EditorLink[];
  /** basename of $VISUAL/$EDITOR when it is NOT one of the GUI editors above. */
  terminalEditor: string | null;
}

async function onPath(bin: string, dirs: string[]): Promise<boolean> {
  for (const dir of dirs) {
    try {
      await access(path.join(dir, bin), constants.X_OK);
      return true;
    } catch {
      // not in this dir; keep scanning
    }
  }
  return false;
}

// Read-only probe of the server's own environment: scans PATH for known GUI
// editor binaries and reads $VISUAL/$EDITOR. Spawns nothing and trusts no
// client input, so it is safe even when the dashboard is exposed via `--lan`.
export async function detectEditors(): Promise<DetectedEditors> {
  const dirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  // npm/npx inject EDITOR (defaults to "vi") into child processes, so a server
  // started via an npm script would report a terminal editor the user never
  // chose. VISUAL is never injected — prefer it, and only trust EDITOR when we
  // are NOT running under npm.
  const underNpm = Boolean(process.env.npm_execpath || process.env.npm_lifecycle_event);
  const envEditor = (process.env.VISUAL || (underNpm ? "" : process.env.EDITOR) || "").trim();
  const defaultEditor = envEditor ? path.basename(envEditor.split(/\s+/)[0]) : null;

  const editors: EditorLink[] = [];
  for (const ed of KNOWN_GUI_EDITORS) {
    let present = false;
    for (const bin of ed.bins) {
      if (await onPath(bin, dirs)) {
        present = true;
        break;
      }
    }
    if (present) editors.push({ label: ed.label, scheme: ed.scheme });
  }

  const guiMatch = defaultEditor
    ? KNOWN_GUI_EDITORS.find((e) => e.bins.includes(defaultEditor))
    : undefined;

  // Float the user's configured editor to the front when it's a detected GUI one.
  if (guiMatch) {
    editors.sort((a, b) =>
      a.label === guiMatch.label ? -1 : b.label === guiMatch.label ? 1 : 0,
    );
  }

  return {
    editors,
    terminalEditor: defaultEditor && !guiMatch ? defaultEditor : null,
  };
}
