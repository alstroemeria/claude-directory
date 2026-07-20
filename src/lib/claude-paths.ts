import { homedir } from "os";
import path from "path";

export const claudeDir = process.env.CLAUDE_CONFIG_DIR
  ? path.resolve(process.env.CLAUDE_CONFIG_DIR)
  : path.join(homedir(), ".claude");
