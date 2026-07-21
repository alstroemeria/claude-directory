import { NextResponse } from "next/server";

type NodeErr = Error & { code?: string };

// Validation/sandbox errors thrown by lib code. Their messages are curated and
// path-free, so they're safe to surface to the client verbatim (as 400s).
const VALIDATION_MESSAGES = new Set([
  "invalid id",
  "invalid hash",
  "invalid path",
  "invalid name",
  "not a file",
  "path is outside allowed roots",
]);

/**
 * Map an internal error to a client-safe JSON response for the read-only API.
 *
 * Raw Node fs errors (`ENOENT: … open '/Users/you/.claude/…'`) embed absolute
 * paths and internal layout, so we never echo them: not-found → 404,
 * validation/sandbox → 400, path-bearing fs errors → generic 400, and anything
 * unrecognised → 500 with a generic message (details logged server-side only).
 */
export function apiError(err: unknown): NextResponse {
  const e = err as NodeErr;
  const code = typeof e?.code === "string" ? e.code : undefined;
  const message = e instanceof Error ? e.message : "";

  if (code === "ENOENT") {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  if (VALIDATION_MESSAGES.has(message)) {
    return NextResponse.json({ error: message }, { status: 400 });
  }
  // fs errors whose raw .message embeds an absolute path — client error, but
  // don't leak the path.
  if (
    code === "ENOTDIR" ||
    code === "EISDIR" ||
    code === "ENAMETOOLONG" ||
    code === "EINVAL"
  ) {
    return NextResponse.json({ error: "invalid path" }, { status: 400 });
  }
  console.error("[api] unhandled error:", err);
  return NextResponse.json({ error: "internal error" }, { status: 500 });
}
