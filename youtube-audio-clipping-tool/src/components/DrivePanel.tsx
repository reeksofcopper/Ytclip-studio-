"use client";

/**
 * Google Drive settings panel.
 *
 * The browser never sees Google credentials: connecting goes through the
 * server-side OAuth flow (/api/drive/auth → Google → /api/drive/callback),
 * which stores the refresh token in the server database. This panel shows the
 * connection status, lets you choose where uploads land, and can re-run failed
 * uploads for the current track.
 */
import { useCallback, useEffect, useState } from "react";
import type { ClipDTO, TrackDTO } from "@/lib/dto";
import { formatBytes, formatDuration } from "@/lib/format";
import {
  disconnectDrive,
  fetchDriveStatus,
  listUploadRecords,
  retryFailedUploads,
  saveDriveSettings,
  uploadTrackPackage,
  type DriveStatus,
  type DriveUploadRecord,
} from "@/lib/driveClient";

const CONSOLE = "https://console.cloud.google.com/apis/credentials";

export default function DrivePanel({
  track,
  clips,
  open: controlledOpen,
  onOpenChange,
}: {
  track: TrackDTO | null;
  clips: ClipDTO[];
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpen = (next: boolean) => {
    if (onOpenChange) onOpenChange(next);
    else setInternalOpen(next);
  };

  const [status, setStatus] = useState<DriveStatus | null>(null);
  const [rootName, setRootName] = useState("YT Clipper");
  const [destinationId, setDestinationId] = useState("");
  const [records, setRecords] = useState<DriveUploadRecord[]>([]);
  const [busy, setBusy] = useState<"idle" | "saving" | "uploading" | "retrying" | "disconnecting">("idle");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const next = await fetchDriveStatus();
      setStatus(next);
      setRootName(next.rootFolderName || "YT Clipper");
      setDestinationId(next.destinationFolderId ?? "");
      if (track) setRecords(await listUploadRecords(track.id));
    } catch {
      /* keep whatever we had */
    }
  }, [track]);

  useEffect(() => {
    const timer = window.setTimeout(() => void refresh(), 0);
    return () => window.clearTimeout(timer);
  }, [refresh]);

  const connected = status?.connected === true;
  const configured = status?.configured !== false;

  const saveSettings = async () => {
    setBusy("saving");
    setError(null);
    setMessage(null);
    try {
      await saveDriveSettings({
        rootFolderName: rootName.trim() || "YT Clipper",
        destinationFolderId: destinationId.trim() ? destinationId.trim() : null,
        destinationFolderName: destinationId.trim() ? "Destination folder" : null,
      });
      setMessage("Drive settings saved.");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the settings.");
    } finally {
      setBusy("idle");
    }
  };

  const disconnect = async () => {
    if (!window.confirm("Disconnect Google Drive? Files already on Drive stay there; uploads stop until you reconnect.")) {
      return;
    }
    setBusy("disconnecting");
    setError(null);
    try {
      await disconnectDrive();
      setMessage("Google Drive disconnected.");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not disconnect.");
    } finally {
      setBusy("idle");
    }
  };

  const uploadEverything = async () => {
    if (!track) return;
    setBusy("uploading");
    setError(null);
    setMessage(null);
    try {
      const result = await uploadTrackPackage(track.id);
      setMessage(
        `Drive: ${result.uploaded ?? 0} uploaded, ${result.skipped ?? 0} already on Drive, ${result.failed ?? 0} failed.`,
      );
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The upload failed.");
    } finally {
      setBusy("idle");
    }
  };

  const retryFailed = async () => {
    if (!track) return;
    setBusy("retrying");
    setError(null);
    setMessage(null);
    try {
      const result = await retryFailedUploads(track.id);
      setMessage(
        `Retry finished — ${result.uploaded ?? 0} uploaded, ${result.skipped ?? 0} already on Drive, ${result.failed ?? 0} failed.`,
      );
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The retry failed.");
    } finally {
      setBusy("idle");
    }
  };

  const failedCount = records.filter((record) => record.status === "failed").length;

  return (
    <section className="mt-6 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-200">Google Drive</h2>
          <p className="text-[11px] text-slate-500">
            {connected
              ? `Connected${status?.email ? ` as ${status.email}` : ""} — clips upload to “${status?.destinationFolderName ?? status?.rootFolderName ?? "YT Clipper"}/<Channel>/<Video title>/”.`
              : "Not connected — link your account once and uploads happen automatically."}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {connected && track && (
            <>
              <button
                type="button"
                onClick={() => void uploadEverything()}
                disabled={busy !== "idle" || !track.ready}
                className="rounded-lg bg-emerald-500 px-3 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy === "uploading" ? "Uploading…" : "Upload to Drive"}
              </button>
              {failedCount > 0 && (
                <button
                  type="button"
                  onClick={() => void retryFailed()}
                  disabled={busy !== "idle"}
                  className="rounded-lg border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-xs font-semibold text-amber-300 transition hover:bg-amber-400/20 disabled:opacity-50"
                >
                  {busy === "retrying" ? "Retrying…" : `Retry failed (${failedCount})`}
                </button>
              )}
            </>
          )}
          <button
            type="button"
            onClick={() => setOpen(!open)}
            className="rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-300 transition hover:text-slate-100"
          >
            {open ? "Close" : connected ? "Drive settings" : "Set up Drive"}
          </button>
        </div>
      </div>

      {open && (
        <div className="mt-4 border-t border-slate-800 pt-4">
          {!configured && (
            <p className="mb-3 rounded-lg bg-amber-500/10 px-3 py-2 text-[11px] text-amber-300 ring-1 ring-amber-500/30">
              The server is missing <code>GOOGLE_CLIENT_ID</code> / <code>GOOGLE_CLIENT_SECRET</code>. Create an
              OAuth “Web application” credential in{" "}
              <a href={CONSOLE} className="underline" target="_blank" rel="noreferrer">
                Google Cloud Console
              </a>{" "}
              with redirect URI <code>&lt;your origin&gt;/api/drive/callback</code>, set the two variables, and
              restart.{" "}
              <a href="https://console.cloud.google.com/apis/library/drive.googleapis.com" className="underline" target="_blank" rel="noreferrer">
                Enable the Drive API
              </a>{" "}
              too.
            </p>
          )}

          {connected ? (
            <div className="flex flex-col gap-3">
              <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-xs text-emerald-200">
                Connected{status?.email ? ` as ${status.email}` : ""}. Uploads reuse a folder structure like{" "}
                <code>YT Clipper / &lt;Channel&gt; / &lt;Video title&gt; / (audio|clips|metadata|transcript)</code>.
                Existing files are never overwritten — identical uploads are skipped automatically.
              </div>
              <label className="flex flex-col gap-1">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Root folder name (top of Drive)
                </span>
                <input
                  value={rootName}
                  onChange={(e) => setRootName(e.target.value)}
                  spellCheck={false}
                  className="rounded-md border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100 outline-none focus:border-emerald-500/70"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Custom destination folder ID <span className="font-normal normal-case text-slate-600">(optional — overrides the root folder; paste the id from the folder’s URL in Drive)</span>
                </span>
                <input
                  value={destinationId}
                  onChange={(e) => setDestinationId(e.target.value)}
                  placeholder="e.g. 1AbCdEfGhIjKlMnOpQrStUvWxYz"
                  spellCheck={false}
                  autoComplete="off"
                  className="rounded-md border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-xs text-slate-100 outline-none focus:border-emerald-500/70"
                />
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void saveSettings()}
                  disabled={busy !== "idle"}
                  className="rounded-lg bg-emerald-500 px-3 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
                >
                  {busy === "saving" ? "Saving…" : "Save settings"}
                </button>
                <button
                  type="button"
                  onClick={() => void disconnect()}
                  disabled={busy !== "idle"}
                  className="rounded-lg border border-rose-500/40 px-3 py-2 text-xs font-medium text-rose-300 transition hover:bg-rose-500/10 disabled:opacity-50"
                >
                  {busy === "disconnecting" ? "Disconnecting…" : "Disconnect Drive"}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <p className="text-xs text-slate-400">
                Connecting uses Google OAuth — the server stores the refresh token locally and uses the{" "}
                <code>drive.file</code> scope, which only allows files this app creates or opens. Your tokens
                never touch the browser.
              </p>
              <a
                href="/api/drive/auth"
                className="inline-flex w-fit items-center gap-2 rounded-lg bg-white px-4 py-2.5 text-sm font-medium text-slate-900 shadow transition hover:bg-slate-100"
              >
                <svg width="18" height="18" viewBox="0 0 87.3 78" aria-hidden="true">
                  <path fill="#0066da" d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8H0c0 1.55.4 3.1 1.2 4.5z"/>
                  <path fill="#00ac47" d="M43.65 25 29.9 1.2C28.55 2 27.4 3.1 26.6 4.5L1.2 48.4c-.8 1.4-1.2 2.95-1.2 4.5h27.5z"/>
                  <path fill="#ea4335" d="M73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5H59.78l5.85 11.3z"/>
                  <path fill="#00832d" d="M43.65 25 57.4 1.2C56.05.4 54.5 0 52.9 0H34.4c-1.6 0-3.15.45-4.5 1.2z"/>
                  <path fill="#2684fc" d="M59.8 53H27.5l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z"/>
                  <path fill="#ffba00" d="m73.4 26.5-12.6-21.8c-.8-1.4-1.95-2.5-3.3-3.3L43.65 25 59.8 53h27.45c0-1.55-.4-3.1-1.2-4.5z"/>
                </svg>
                Connect Google Drive
              </a>
            </div>
          )}

          {message && <p className="mt-3 text-[11px] text-sky-300">{message}</p>}
          {error && <p className="mt-3 text-[11px] text-rose-300">{error}</p>}

          {track && records.length > 0 && (
            <div className="mt-4">
              <h3 className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Upload activity — {track.title}
              </h3>
              <ul className="mt-2 max-h-48 space-y-1 overflow-auto text-[11px]">
                {records.slice(-30).reverse().map((record) => (
                  <li
                    key={record.id}
                    className="flex items-center justify-between gap-2 rounded-md bg-slate-950/60 px-2 py-1.5"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                          record.status === "uploaded"
                            ? "bg-emerald-400"
                            : record.status === "skipped"
                              ? "bg-sky-400"
                              : "bg-rose-400"
                        }`}
                        title={record.status}
                      />
                      <span className="truncate text-slate-300" title={record.name}>
                        {record.name}
                      </span>
                      <span className="shrink-0 text-[9px] uppercase text-slate-600">{record.kind}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <span className="font-mono text-[9px] text-slate-600">{formatBytes(record.bytes)}</span>
                      {record.webViewLink && (
                        <a
                          href={record.webViewLink}
                          target="_blank"
                          rel="noreferrer"
                          className="text-emerald-400 hover:underline"
                        >
                          open
                        </a>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {track && (
            <p className="mt-3 text-[10px] text-slate-600">
              Duration {formatDuration(track.durationSec ?? 0)} · {clips.length} clip
              {clips.length === 1 ? "" : "s"} on this track.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
