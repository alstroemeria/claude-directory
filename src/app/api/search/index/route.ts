import { NextResponse } from "next/server";
import { getIndexJob, getSearchStatus, startIndexBuild } from "@/lib/search";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [status, job] = [await getSearchStatus(), getIndexJob()];
    return NextResponse.json({ status, job });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "status failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function POST(req: Request) {
  let embed = true;
  try {
    const body = (await req.json()) as { embed?: boolean };
    if (typeof body.embed === "boolean") embed = body.embed;
  } catch {
    // no body — default
  }
  const { started, job } = startIndexBuild({ embed });
  return NextResponse.json({ started, job }, { status: started ? 202 : 409 });
}
