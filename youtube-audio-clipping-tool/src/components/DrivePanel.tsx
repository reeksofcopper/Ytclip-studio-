"use client";

import { useEffect, useState } from "react";
import type { ClipDTO, TrackDTO } from "@/lib/dto";
import { formatBytes, formatDuration } from "@/lib/format";

const STORAGE_KEY = "ytclip.drive.v1";
const PLAYGROUND = "https://developers.google.com/oauthplayground";
const CONSOLE = "https://console.cloud.google.com/apis/credentials";

type Creds = {
  accessToken: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  folderId: string;
};

const EMPTY_CREDS: Creds = {
  accessToken: "",
  clientId: "",
  clientSecret: "",
  refreshToken: "",
  folderId: "",
};

type Job = { state: "busy" | "done" | "error"; message?: string; link?: string };
type Jobs = Record<string, Job>;

function Field({
  label,
  value,
  onChange,
  placeholder,
  secret,
  hint,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  secret?: boolean;
  hint?: string;
}) {
  return (
    <label className="flex min-w-[220px] flex-1 flex-col gap-1">
      <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
        {label}
        {hint && <span className="ml-1 font-normal normal-case text-slate-600">({hint})</span>}
      </span>
      <input
        type={secret ? "password" : "text"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        className="rounded-md border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-xs text-slate-100 outline-none focus:border-emerald-500/70 focus:ring-2 focus:ring-emerald-500/20"
      />
    </label>
  );
}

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
  const [creds, setCreds] = useState<Creds>(EMPTY_CREDS);
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpen = (next: boolean) => {
    if (onOpenChange) onOpenChange(next);
    else setInternalOpen(next);
  };
  const [jobs, setJobs] = useState<Jobs>({});
  const [status, setStatus] = useState<{ state: "idle" | "busy" | "ok" | "error"; message: string }>({
    state: "idle",
    message: "",
  });

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (raw) setCreds({ ...EMPTY_CREDS, ...(JSON.parse(raw) as Partial<Creds>) });
    } catch {
      /* ignore corrupt storage */
    }
  }, []);

  const persist = (next: Creds) => {
    setCreds(next);
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* private mode */
    }
  };

  const hasRefresh =
    creds.clientId.trim() && creds.clientSecret.trim() && creds.refreshToken.trim();
  const ready = Boolean(creds.accessToken.trim() || hasRefresh);

  const credentialBody = {
    accessToken: creds.accessToken.trim() || undefined,
    clientId: creds.clientId.trim() || undefined,
    clientSecret: creds.clientSecret.trim() || undefined,
    refreshToken: creds.refreshToken.trim() || undefined,
    folderId: creds.folderId.trim() || undefined,
  };

  const test = async () => {
    setStatus({ state: "busy", message: "Checking with Google…" });
    try {
      const res = await fetch("/api/drive/token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(credentialBody),
      });
      const data = (await res.json()) as { ok?: boolean; account?: string; error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error ?? "Connection failed.");
      setStatus({ state: "ok", message: `Connected as ${data.account}` });
      // Close so any upload that was waiting on this connection runs right away.
      window.setTimeout(() => setOpen(false), 650);
    } catch (err) {
      setStatus({
        state: "error",
        message: err instanceof Error ? err.message : "Could not reach Google Drive.",
      });
    }
  };

  const upload = async (key: string, payload: Record<string, unknown>) => {
    if (!ready) {
      setOpen(true);
      setStatus({ state: "error", message: "Add your Google credentials first." });
      return;
    }
    setJobs((prev) => ({ ...prev, [key]: { state: "busy" } }));
    try {
      const res = await fetch("/api/drive/upload", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...credentialBody, ...payload }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        file?: { id: string; name: string; webViewLink: string };
      };
      if (!res.ok || !data.ok || !data.file) {
        throw new Error(data.error ?? "The upload failed.");
      }
      setJobs((prev) => ({
        ...prev,
        [key]: { state: "done", message: data.file?.name, link: data.file?.webViewLink },
      }));
    } catch (err) {
      setJobs((prev) => ({
        ...prev,
        [key]: {
          state: "error",
          message: err instanceof Error ? err.message : "The upload failed.",
        },
      }));
    }
  };

  const jobButton = (key: string, label: string, payload: Record<string, unknown>) => {
    const job = jobs[key];
    if (job?.state === "busy") {
      return (
        <span className="rounded-md bg-slate-800 px-3 py-1.5 text-[11px] text-slate-400 ring-1 ring-slate-700">
          uploading…
        </span>
      );
    }
    if (job?.state === "done" && job.link) {
      return (
        <a
          href={job.link}
          target="_blank"
          rel="noreferrer"
          className="rounded-md bg-emerald-500/15 px-3 py-1.5 text-[11px] font-medium text-emerald-300 ring-1 ring-emerald-500/30 transition hover:bg-emerald-500/25"
        >
          ✓ in Drive — open
        </a>
      );
    }
    return (
      <button
        type="button"
        onClick={() => void upload(key, payload)}
        className="rounded-md bg-slate-800 px-3 py-1.5 text-[11px] text-slate-300 ring-1 ring-slate-700 transition hover:bg-slate-700 hover:text-slate-100"
      >
        {label}
      </button>
    );
  };

  const errorFor = (key: string) => {
    const job = jobs[key];
    return job?.state === "error" && job.message ? (
      <p className="text-[10px] text-rose-300">{job.message}</p>
    ) : null;
  };

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Save to Google Drive
          </h2>
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] ring-1 ${
              status.state === "ok"
                ? "bg-emerald-500/10 text-emerald-300 ring-emerald-500/30"
                : status.state === "error"
                  ? "bg-rose-500/10 text-rose-300 ring-rose-500/30"
                  : "bg-slate-800 text-slate-400 ring-slate-700"
            }`}
          >
            {status.state === "busy"
              ? status.message
              : status.state === "ok"
                ? "connected"
                : ready
                  ? "credentials saved"
                  : "not connected"}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setOpen(!open)}
          className="rounded-md border border-slate-700 px-3 py-1.5 text-[11px] text-slate-300 transition hover:border-slate-600 hover:text-slate-100"
        >
          {open ? "Hide setup" : "Connect account"}
        </button>
      </div>

      {status.message && status.state !== "idle" && (
        <p
          className={`mt-2 text-[11px] ${
            status.state === "error"
              ? "text-rose-300"
              : status.state === "ok"
                ? "text-emerald-300"
                : "text-slate-400"
          }`}
        >
          {status.message}
        </p>
      )}

      {open && (
        <div className="mt-3 space-y-3 rounded-lg bg-slate-950/60 p-3 ring-1 ring-slate-800">
          <p className="text-[11px] leading-relaxed text-slate-400">
            Nothing is stored on the server — these credentials stay in this browser tab's session and are sent only for
            the request that uploads your file.
          </p>

          <div className="flex flex-wrap gap-3">
            <Field
              label="Access token"
              hint="quick path, expires in 1h"
              value={creds.accessToken}
              onChange={(v) => persist({ ...creds, accessToken: v })}
              placeholder="ya29.…"
              secret
            />
            <Field
              label="Client ID"
              value={creds.clientId}
              onChange={(v) => persist({ ...creds, clientId: v })}
              placeholder="….apps.googleusercontent.com"
            />
            <Field
              label="Client secret"
              value={creds.clientSecret}
              onChange={(v) => persist({ ...creds, clientSecret: v })}
              placeholder="GOCSPX-…"
              secret
            />
            <Field
              label="Refresh token"
              hint="persists"
              value={creds.refreshToken}
              onChange={(v) => persist({ ...creds, refreshToken: v })}
              placeholder="1//0g…"
              secret
            />
            <Field
              label="Folder ID"
              hint="optional"
              value={creds.folderId}
              onChange={(v) => persist({ ...creds, folderId: v })}
              placeholder="1a2B3c…"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void test()}
              disabled={status.state === "busy"}
              className="rounded-md bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-60"
            >
              Test connection
            </button>
          </div>

          <ol className="list-decimal space-y-1.5 pl-5 text-[11px] leading-relaxed text-slate-500">
            <li>
              Enable the{" "}
              <a href={CONSOLE} target="_blank" rel="noreferrer" className="text-slate-300 underline underline-offset-2">
                Drive API
              </a>{" "}
              in a Cloud project and create an OAuth client ID (Web application) with redirect URI{" "}
              <code className="text-slate-400">https://developers.google.com/oauthplayground</code>.
            </li>
            <li>
              Open the{" "}
              <a href={PLAYGROUND} target="_blank" rel="noreferrer" className="text-slate-300 underline underline-offset-2">
                OAuth 2.0 Playground
              </a>
              , click the gear → <b className="text-slate-400">Use your own OAuth credentials</b> and
              paste the client id + secret.
            </li>
            <li>
              Authorize the scope{" "}
              <code className="text-slate-400">https://www.googleapis.com/auth/drive.file</code>,
              then <b className="text-slate-400">Exchange authorization code for tokens</b> and copy
              the <b className="text-slate-400">Refresh token</b> above.
            </li>
            <li>
              Or skip all of that and paste the <b className="text-slate-400">Access token</b> from
              Step 2 — it just expires after an hour.
            </li>
          </ol>
        </div>
      )}

      {track?.ready && clips.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-800 pt-3">
          <span className="text-[11px] text-slate-500">Upload {clips.length} clip{clips.length === 1 ? "" : "s"} as one ZIP:</span>
          {jobButton("bundle", "⤓ Upload ZIP bundle", { kind: "bundle", id: track.id, includeSource: false })}
          {errorFor("bundle")}
          {jobButton("track", "Upload source MP3", { kind: "track", id: track.id })}
          {errorFor("track")}
          <a
            href={`/api/tracks/${track.id}/bundle`}
            className="text-[11px] text-slate-500 underline-offset-2 hover:text-slate-300 hover:underline"
          >
            download zip instead
          </a>
        </div>
      )}

      {clips.length > 0 && (
        <ul className="mt-3 space-y-2 border-t border-slate-800 pt-3">
          {clips.map((clip) => (
            <li key={clip.id} className="flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs text-slate-300">{clip.title}</p>
                <p className="font-mono text-[10px] text-slate-600">
                  {formatDuration(clip.durationMs / 1000)} · {formatBytes(clip.fileSize)}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {jobButton(`clip:${clip.id}`, "↑ Upload to Drive", { kind: "clip", id: clip.id })}
                {errorFor(`clip:${clip.id}`)}
              </div>
            </li>
          ))}
        </ul>
      )}

      {clips.length === 0 && (
        <p className="mt-3 border-t border-slate-800 pt-3 text-[11px] text-slate-500">
          Cut a clip first — it will show up here with its own Drive upload button.
        </p>
      )}
    </section>
  );
}
