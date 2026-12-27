import { clearDriveSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

/** Forget the stored Google tokens. Existing Drive files are untouched. */
export async function POST() {
  await clearDriveSettings();
  return Response.json({ ok: true });
}
