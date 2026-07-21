import { NextResponse } from "next/server";
import { readSessionSpend, readTotalSpend } from "@/lib/spend";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const project = url.searchParams.get("project");
  const id = url.searchParams.get("id");
  try {
    // Per-session total when a session is named; otherwise today's all-sessions snapshot.
    if (project && id) {
      const session = await readSessionSpend(project, id);
      return NextResponse.json(session, { headers: { "Cache-Control": "no-store" } });
    }
    const snapshot = await readTotalSpend();
    return NextResponse.json(snapshot, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "read failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
