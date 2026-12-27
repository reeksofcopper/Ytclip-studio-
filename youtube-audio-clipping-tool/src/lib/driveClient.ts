/**
 * Browser-side helpers for the server-side Google Drive connection.
 * No Google credentials ever pass through the browser in this flow — the
 * server holds the OAuth refresh token. These helpers just call our API.
 */

export type DriveStatus = {
  ok: boolean;
  configured: boolean;
  connected: boolean;
  email: string | null;
  displayName: string | null;
  rootFolderName: string;
  destinationFolderId: string | null;
  destinationFolderName: string | null;
};

export async function fetchDriveStatus(): Promise<DriveStatus> {
  const res = await fetch("/api/drive/status", { cache: "no-store" });
  if (!res.ok) throw new Error("Could not read the Drive connection status.");
  return (await res.json()) as DriveStatus;
}

export type DriveItemResult = {
  kind: string;
  name: string;
  status: "uploaded" | "skipped" | "failed";
  bytes: number;
  webViewLink?: string;
  error?: string;
};

export type DriveUploadResponse = {
  ok: boolean;
  folderId?: string | null;
  items: DriveItemResult[];
  uploaded?: number;
  skipped?: number;
  failed?: number;
  error?: string;
};

/** Upload the full package for a track (audio + clips + metadata + transcript). */
export async function uploadTrackPackage(id: number): Promise<DriveUploadResponse> {
  const res = await fetch("/api/drive/upload", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ kind: "package", id }),
  });
  const data = (await res.json().catch(() => null)) as DriveUploadResponse | null;
  if (!data) throw new Error("The server returned an unreadable response.");
  if (!res.ok && !data.items) throw new Error(data.error ?? "The upload to Google Drive failed.");
  return data;
}

/** Upload one clip. */
export async function uploadClip(id: number): Promise<DriveUploadResponse> {
  const res = await fetch("/api/drive/upload", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ kind: "clip", id }),
  });
  const data = (await res.json().catch(() => null)) as DriveUploadResponse | null;
  if (!data) throw new Error("The server returned an unreadable response.");
  if (!res.ok && !data.items) throw new Error(data.error ?? "The upload to Google Drive failed.");
  return data;
}

/** Upload a ZIP bundle of the track's clips. */
export async function uploadBundle(id: number, includeSource = false): Promise<DriveUploadResponse> {
  const res = await fetch("/api/drive/upload", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ kind: "bundle", id, includeSource }),
  });
  const data = (await res.json().catch(() => null)) as DriveUploadResponse | null;
  if (!data) throw new Error("The server returned an unreadable response.");
  if (!res.ok && !data.items) throw new Error(data.error ?? "The upload to Google Drive failed.");
  return data;
}

/** Re-attempt every asset that has no successful upload record yet. */
export async function retryFailedUploads(trackId: number): Promise<DriveUploadResponse> {
  const res = await fetch("/api/drive/uploads/retry", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ trackId }),
  });
  const data = (await res.json().catch(() => null)) as DriveUploadResponse | null;
  if (!data) throw new Error("The server returned an unreadable response.");
  if (!res.ok && !data.items) throw new Error(data.error ?? "The retry failed.");
  return data;
}

export type DriveUploadRecord = {
  id: number;
  trackId: number | null;
  clipId: number | null;
  kind: string;
  name: string;
  status: string;
  webViewLink: string | null;
  bytes: number;
  error: string | null;
  createdAt: string;
};

export async function listUploadRecords(trackId?: number): Promise<DriveUploadRecord[]> {
  const query = trackId ? `?trackId=${trackId}` : "";
  const res = await fetch(`/api/drive/uploads${query}`, { cache: "no-store" });
  if (!res.ok) return [];
  const data = (await res.json()) as { uploads: DriveUploadRecord[] };
  return data.uploads ?? [];
}

export async function saveDriveSettings(settings: {
  rootFolderName?: string;
  destinationFolderId?: string | null;
  destinationFolderName?: string | null;
}): Promise<void> {
  const res = await fetch("/api/drive/settings", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(settings),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error ?? "Could not save the Drive settings.");
  }
}

export async function disconnectDrive(): Promise<void> {
  const res = await fetch("/api/drive/disconnect", { method: "POST" });
  if (!res.ok) throw new Error("Could not disconnect Google Drive.");
}
