import { bundlePayload } from "@/lib/payloads";
import { corsPreflight, contentDisposition, CORS_HEADERS } from "@/lib/streamFile";
import { ensureDirs } from "@/lib/store";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export function OPTIONS() {
  return corsPreflight();
}

/** Download every clip of a track as a single ZIP — one upload for Drive. */
export async function GET(request: Request, ctx: Ctx) {
  ensureDirs();
  const { id: rawId } = await ctx.params;
  const id = Number(rawId);
  if (!Number.isInteger(id) || id <= 0) {
    return Response.json({ error: "Unknown track." }, { status: 404 });
  }

  const includeSource = new URL(request.url).searchParams.get("source") === "1";
  const payload = await bundlePayload(id, includeSource);
  if (!payload) {
    return Response.json(
      { error: "There is nothing to bundle yet — cut a clip first." },
      { status: 404 },
    );
  }

  return new Response(new Uint8Array(payload.data), {
    status: 200,
    headers: {
      ...CORS_HEADERS,
      "content-type": payload.mimeType,
      "content-length": String(payload.data.length),
      "content-disposition": contentDisposition(payload.name),
      "cache-control": "private, max-age=60",
    },
  });
}
