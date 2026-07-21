import { NextResponse } from "next/server";
import { detectEditors } from "@/lib/editors";

export const dynamic = "force-dynamic";

/**
 * Which editors this machine can open files with: GUI editors detected on PATH
 * (opened client-side via their URL scheme) plus the $VISUAL/$EDITOR default.
 * Read-only environment probe — no process is spawned, no client path trusted.
 */
export async function GET() {
  try {
    return NextResponse.json(await detectEditors());
  } catch {
    return NextResponse.json({ editors: [], terminalEditor: null });
  }
}
