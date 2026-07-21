import { NextResponse } from "next/server";
import { listDir } from "@/lib/tree";
import { claudeDir } from "@/lib/claude-paths";
import { apiError } from "@/lib/api-error";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const p = url.searchParams.get("path") ?? claudeDir;
  try {
    const entries = await listDir(p);
    return NextResponse.json({ path: p, entries });
  } catch (err) {
    return apiError(err);
  }
}
