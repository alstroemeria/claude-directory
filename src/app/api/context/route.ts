import { NextResponse } from "next/server";
import { readSessionUsage } from "@/lib/context-meter";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const project = url.searchParams.get("project");
  const id = url.searchParams.get("id");
  if (!project || !id) {
    return NextResponse.json({ error: "missing project or id" }, { status: 400 });
  }
  try {
    const { turns, model, compactions, startup } = await readSessionUsage(project, id);
    return NextResponse.json({ turns, model, compactions, startup });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "read failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
