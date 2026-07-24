import { createHash } from "crypto";
import { homedir } from "os";
import path from "path";

export const claudeDir = process.env.CLAUDE_CONFIG_DIR
  ? path.resolve(process.env.CLAUDE_CONFIG_DIR)
  : path.join(homedir(), ".claude");

/**
 * "" for the default ~/.claude, "-<hash8>" when CLAUDE_CONFIG_DIR points
 * elsewhere. Mirrors STATE_SUFFIX in bin/claude-directory.js so per-config
 * state (dashboard pid/port, search cache) shares one namespace — without it
 * a fixture run would read/write the search index built from the real home.
 */
export const claudeDirSuffix = process.env.CLAUDE_CONFIG_DIR
  ? `-${createHash("sha256").update(claudeDir).digest("hex").slice(0, 8)}`
  : "";
