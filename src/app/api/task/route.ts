import { NextResponse } from "next/server";
import { readTaskList } from "@/lib/tasks";
import { apiError } from "@/lib/api-error";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const id = url.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "missing id" }, { status: 400 });
  }
  try {
    const { items } = await readTaskList(id);
    return NextResponse.json({ id, items });
  } catch (err) {
    return apiError(err);
  }
}
