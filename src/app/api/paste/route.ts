import { NextResponse } from "next/server";
import { readPaste } from "@/lib/history";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const hash = url.searchParams.get("hash");
  if (!hash) {
    return NextResponse.json({ error: "missing hash" }, { status: 400 });
  }
  try {
    const { content, truncated } = await readPaste(hash);
    return NextResponse.json({ hash, content, truncated });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "read failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
