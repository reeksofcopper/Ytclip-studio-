/**
 * Server-side app settings, persisted in the database (app_settings table).
 * Secrets (Google refresh token) live here — never in the browser bundle,
 * never in localStorage.
 */
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { appSettings } from "@/db/schema";

export async function getSetting(key: string): Promise<string | null> {
  const rows = await db.select().from(appSettings).where(eq(appSettings.key, key)).limit(1);
  return rows[0]?.value ?? null;
}

export async function setSetting(key: string, value: string): Promise<void> {
  await db
    .insert(appSettings)
    .values({ key, value, updatedAt: new Date() })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } });
}

export async function deleteSetting(key: string): Promise<void> {
  await db.delete(appSettings).where(eq(appSettings.key, key));
}

const DRIVE_KEYS = [
  "drive.refreshToken",
  "drive.email",
  "drive.displayName",
  "drive.rootFolderId",
  "drive.rootFolderName",
  "drive.destinationFolderId",
  "drive.destinationFolderName",
] as const;

export type DriveSettings = {
  connected: boolean;
  email: string | null;
  displayName: string | null;
  rootFolderName: string;
  destinationFolderId: string | null;
  destinationFolderName: string | null;
};

export async function getDriveSettings(): Promise<DriveSettings> {
  const [refreshToken, email, displayName, rootFolderName, destId, destName] =
    await Promise.all([
      getSetting("drive.refreshToken"),
      getSetting("drive.email"),
      getSetting("drive.displayName"),
      getSetting("drive.rootFolderName"),
      getSetting("drive.destinationFolderId"),
      getSetting("drive.destinationFolderName"),
    ]);
  return {
    connected: Boolean(refreshToken),
    email,
    displayName,
    rootFolderName: rootFolderName || "YT Clipper",
    destinationFolderId: destId,
    destinationFolderName: destName,
  };
}

export async function clearDriveSettings(): Promise<void> {
  await Promise.all(DRIVE_KEYS.map((key) => deleteSetting(key)));
}
