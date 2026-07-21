import { NextResponse } from "next/server";
import { readPlan } from "@/lib/plans";
import { apiError } from "@/lib/api-error";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const id = url.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "missing id" }, { status: 400 });
  }
  try {
    const data = await readPlan(id);
    return NextResponse.json(data);
  } catch (err) {
    return apiError(err);
  }
}
