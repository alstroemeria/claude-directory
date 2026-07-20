import { NextResponse } from "next/server";
import { readHistory } from "@/lib/history";

export const dynamic = "force-dynamic";

const DEFAULT_LIMIT = 500;
const MAX_LIMIT = 5000;

export async function GET(req: Request) {
  const url = new URL(req.url);
  const limitParam = url.searchParams.get("limit");
  let limit = DEFAULT_LIMIT;
  if (limitParam) {
    const n = Number(limitParam);
    if (Number.isFinite(n) && n > 0) {
      limit = Math.min(Math.floor(n), MAX_LIMIT);
    }
  }
  try {
    const data = await readHistory(limit);
    return NextResponse.json(data);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "read failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
