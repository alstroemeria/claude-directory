import { NextResponse } from "next/server";
import {
  searchTranscripts,
  SearchUnavailableError,
  type SearchMode,
} from "@/lib/search";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const q = url.searchParams.get("q")?.trim();
  if (!q) {
    return NextResponse.json({ error: "missing q" }, { status: 400 });
  }
  const mode: SearchMode = url.searchParams.get("mode") === "semantic" ? "semantic" : "keyword";
  const limit = Math.min(Number(url.searchParams.get("limit")) || 20, 50);
  try {
    const { hits, tookMs } = await searchTranscripts(q, mode, limit);
    return NextResponse.json({ hits, tookMs, mode });
  } catch (err) {
    if (err instanceof SearchUnavailableError) {
      return NextResponse.json({ error: err.message, code: "unavailable" }, { status: 503 });
    }
    const msg = err instanceof Error ? err.message : "search failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
