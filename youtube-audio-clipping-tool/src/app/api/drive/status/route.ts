import { isDriveOAuthConfigured } from "@/lib/driveAuth";
import { getDriveSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

/** Public connection status — booleans and the account email only, never tokens. */
export async function GET() {
  const [settings] = await Promise.all([getDriveSettings()]);
  return Response.json({
    ok: true,
    configured: isDriveOAuthConfigured(),
    ...settings,
  });
}
