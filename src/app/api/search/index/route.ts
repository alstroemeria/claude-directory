import { NextResponse } from "next/server";
import {
  getIndexJob,
  getSearchStatus,
  setSearchEnabled,
  startIndexBuild,
} from "@/lib/search";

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
  let body: { embed?: boolean; enabled?: boolean } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    // no body — defaults below
  }

  // Opt-in toggle: flip the flag, then (on enable) kick off a build so the
  // index catches up immediately. Return fresh status for the caller.
  if (typeof body.enabled === "boolean") {
    await setSearchEnabled(body.enabled);
    if (body.enabled) startIndexBuild({ embed: true });
    return NextResponse.json({ status: await getSearchStatus(), job: getIndexJob() });
  }

  const embed = typeof body.embed === "boolean" ? body.embed : true;
  const { started, job } = startIndexBuild({ embed });
  return NextResponse.json({ started, job }, { status: started ? 202 : 409 });
}
