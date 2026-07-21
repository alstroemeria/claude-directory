import { NextResponse } from "next/server";
import { readFileText } from "@/lib/tree";
import { apiError } from "@/lib/api-error";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const p = url.searchParams.get("path");
  if (!p) {
    return NextResponse.json({ error: "missing path" }, { status: 400 });
  }
  try {
    const data = await readFileText(p);
    return NextResponse.json(data);
  } catch (err) {
    return apiError(err);
  }
}
