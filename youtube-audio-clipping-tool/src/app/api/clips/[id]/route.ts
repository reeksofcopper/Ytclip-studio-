import { eq } from "drizzle-orm";
import { db } from "@/db";
import { clips } from "@/db/schema";
import { toClipDTO } from "@/lib/dto";
import { removeQuietly, clipFile } from "@/lib/store";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

async function load(id: number) {
  const rows = await db.select().from(clips).where(eq(clips.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function PATCH(request: Request, ctx: Ctx) {
  const { id: rawId } = await ctx.params;
  const id = Number(rawId);
  if (!Number.isInteger(id) || id <= 0) {
    return Response.json({ error: "Unknown clip." }, { status: 404 });
  }
  const existing = await load(id);
  if (!existing) return Response.json({ error: "Unknown clip." }, { status: 404 });

  let body: { title?: unknown };
  try {
    body = (await request.json()) as { title?: unknown };
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }
  const title = typeof body.title === "string" ? body.title.trim().slice(0, 120) : "";
  if (!title) return Response.json({ error: "Title cannot be empty." }, { status: 400 });

  const [updated] = await db.update(clips).set({ title }).where(eq(clips.id, id)).returning();
  return Response.json({ clip: toClipDTO(updated) });
}

export async function DELETE(_request: Request, ctx: Ctx) {
  const { id: rawId } = await ctx.params;
  const id = Number(rawId);
  if (!Number.isInteger(id) || id <= 0) {
    return Response.json({ error: "Unknown clip." }, { status: 404 });
  }
  const existing = await load(id);
  if (!existing) return Response.json({ error: "Unknown clip." }, { status: 404 });

  removeQuietly(clipFile(id));
  await db.delete(clips).where(eq(clips.id, id));
  return Response.json({ ok: true });
}
