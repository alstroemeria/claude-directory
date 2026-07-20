import { NextResponse } from "next/server";
import { readProjectRootEntries } from "@/lib/project-scope";

export const dynamic = "force-dynamic";

/**
 * Curated root of a project's tree (root files + `.claude/`). The project is
 * identified by its encoded ~/.claude/projects dir name — the server resolves
 * that to a real root from the on-disk allowlist, so no client path is trusted.
 */
export async function GET(req: Request) {
  const name = new URL(req.url).searchParams.get("name");
  if (!name) {
    return NextResponse.json({ error: "missing name" }, { status: 400 });
  }
  try {
    const listing = await readProjectRootEntries(name);
    if (!listing) {
      return NextResponse.json({ error: "unknown project" }, { status: 404 });
    }
    return NextResponse.json(listing);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "read failed";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
