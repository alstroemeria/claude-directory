import { NextResponse } from "next/server";
import { readTodo } from "@/lib/todos";
import { apiError } from "@/lib/api-error";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const id = url.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "missing id" }, { status: 400 });
  }
  try {
    const { items } = await readTodo(id);
    return NextResponse.json({ id, items });
  } catch (err) {
    return apiError(err);
  }
}
