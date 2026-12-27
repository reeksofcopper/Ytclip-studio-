import { setSetting, deleteSetting } from "@/lib/settings";

export const dynamic = "force-dynamic";

/**
 * Update Drive destination preferences.
 * destinationFolderId: paste an existing Drive folder id (or the id from its URL)
 * to override where uploads go. Clear with null/empty to restore the default structure.
 */
export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }
  if (body === null || typeof body !== "object") {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }

  const clean = (v: unknown, max: number): string | undefined =>
    typeof v === "string" ? v.trim().slice(0, max) : undefined;

  const rootFolderName = clean(body.rootFolderName, 120);
  if (rootFolderName !== undefined && rootFolderName) {
    await setSetting("drive.rootFolderName", rootFolderName);
  }

  if ("destinationFolderId" in body) {
    const destId = clean(body.destinationFolderId, 200);
    const destName = clean(body.destinationFolderName, 200);
    if (destId) {
      await setSetting("drive.destinationFolderId", destId);
      await setSetting("drive.destinationFolderName", destName || "Destination folder");
    } else {
      await deleteSetting("drive.destinationFolderId");
      await deleteSetting("drive.destinationFolderName");
    }
  }
  return Response.json({ ok: true });
}
