"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import WaveformEditor from "./WaveformEditor";
import DrivePanel from "./DrivePanel";
import SpeakerAnalyzer from "./SpeakerAnalyzer";
import { audioFileName, canShareAudio, prefetchAudio, shareAudio } from "@/lib/share";
import { fetchDriveStatus, uploadClip, uploadTrackPackage } from "@/lib/driveClient";
import { useSearchParams } from "next/navigation";
import type { ClipDTO, TrackDTO } from "@/lib/dto";
import {
  formatBytes,
  formatClock,
  formatDuration,
  formatRelative,
  parseClock,
} from "@/lib/format";

type ToolInfo = {
  allOk: boolean;
  ytDlp: { ok: boolean; version?: string };
  ffmpeg: { ok: boolean; version?: string };
};

const DEMO_URL = "https://www.youtube.com/watch?v=jNQXAC9IVRw";

const PIPELINE_STEPS = [
  { key: "link", label: "Link received", statuses: ["queued", "fetching"] },
  { key: "downloading", label: "Downloading", statuses: ["downloading"] },
  { key: "extracting", label: "Extracting audio", statuses: ["converting"] },
  { key: "transcribing", label: "Transcribing", statuses: ["transcribing"] },
  { key: "diarizing", label: "Detecting speakers", statuses: ["diarizing"] },
  { key: "clipping", label: "Generating clips", statuses: ["clipping"] },
  { key: "uploading", label: "Uploading to Drive", statuses: ["uploading"] },
  { key: "completed", label: "Completed", statuses: ["completed"] },
] as const;

function stepRank(status: string): number {
  const index = PIPELINE_STEPS.findIndex((step) => (step.statuses as readonly string[]).includes(status));
  if (index >= 0) return index;
  if (status === "failed") return -2;
  if (status === "ready") return 2; // manual pipeline: audio extracted, later stages skipped/optional
  return 0;
}

function PipelineSteps({ status, stageLabel }: { status: string; stageLabel: string }) {
  const rank = stepRank(status);
  const failed = status === "failed";
  const done = status === "completed" || status === "ready";
  return (
    <ol className="flex flex-wrap items-center gap-1.5 text-[10px]" aria-label={stageLabel}>
      {PIPELINE_STEPS.map((step, index) => {
        const state = failed
          ? index === 0
            ? "failed"
            : "pending"
          : done
            ? "done"
            : index < rank
              ? "done"
              : index === rank
                ? "current"
                : "pending";
        const cls =
          state === "done"
            ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
            : state === "current"
              ? "border-amber-400/40 bg-amber-400/15 text-amber-300"
              : state === "failed"
                ? "border-rose-500/40 bg-rose-500/15 text-rose-300"
                : "border-slate-800 bg-slate-900 text-slate-600";
        return (
          <li key={step.key} className={`rounded-full border px-2 py-0.5 font-medium ${cls}`}>
            <span className="mr-1">{state === "done" ? "✓" : index + 1}</span>
            {step.label}
          </li>
        );
      })}
    </ol>
  );
}

/** Reads ?track=<id> (set by the share redirect) and selects that track once. */
function ShareTrackParam({ onSelect }: { onSelect: (id: number) => void }) {
  const params = useSearchParams();
  useEffect(() => {
    const raw = params.get("track");
    const id = raw ? Number(raw) : NaN;
    if (Number.isInteger(id) && id > 0) onSelect(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);
  return null;
}

function TimeField({
  label,
  ms,
  maxMs,
  onCommit,
}: {
  label: string;
  ms: number;
  maxMs: number;
  onCommit: (ms: number) => void;
}) {
  const [text, setText] = useState(formatClock(ms / 1000));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setText(formatClock(ms / 1000));
  }, [ms, focused]);

  const commit = () => {
    const parsed = parseClock(text);
    if (parsed === null) {
      setText(formatClock(ms / 1000));
      return;
    }
    const clamped = Math.min(maxMs, Math.max(0, Math.round(parsed * 1000)));
    onCommit(clamped);
    setText(formatClock(clamped / 1000));
  };

  return (
    <label className="flex flex-col gap-1">
      <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</span>
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          commit();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
        className="w-32 rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 font-mono text-sm text-slate-100 outline-none focus:border-emerald-500/70 focus:ring-2 focus:ring-emerald-500/20"
        inputMode="decimal"
        spellCheck={false}
      />
    </label>
  );
}

function NumberField({
  label,
  value,
  min,
  max,
  step = 1,
  suffix,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</span>
      <div className="flex items-center rounded-md border border-slate-700 bg-slate-900">
        <input
          type="number"
          value={value}
          min={min}
          max={max}
          step={step}
          onChange={(e) => onChange(Number(e.target.value))}
          className="w-24 bg-transparent px-2 py-1.5 font-mono text-sm text-slate-100 outline-none"
        />
        {suffix && <span className="pr-2 text-[10px] text-slate-500">{suffix}</span>}
      </div>
    </label>
  );
}

/** Is the playhead somewhere we can trust enough to mark an in/out point? */
function hasPlayhead(audio: HTMLAudioElement): boolean {
  if (audio.readyState < 1 || !Number.isFinite(audio.duration)) return false;
  return audio.currentTime > 0.05 || audio.currentTime >= audio.duration - 0.1;
}

export default function Studio({ initialTracks }: { initialTracks: TrackDTO[] }) {
  const [tracks, setTracks] = useState<TrackDTO[]>(initialTracks);
  const [clips, setClips] = useState<ClipDTO[]>([]);
  const [url, setUrl] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [tools, setTools] = useState<ToolInfo | null>(null);

  const [selectedTrackId, setSelectedTrackId] = useState<number | null>(null);

  const activeTrackId = useMemo(() => {
    if (selectedTrackId !== null && tracks.some((t) => t.id === selectedTrackId)) {
      return selectedTrackId;
    }
    const ready = tracks.find((t) => t.ready);
    return ready?.id ?? null;
  }, [tracks, selectedTrackId]);
  const activeTrack = useMemo(
    () => tracks.find((t) => t.id === activeTrackId) ?? null,
    [tracks, activeTrackId],
  );

  const [startMs, setStartMs] = useState(0);
  const [endMs, setEndMs] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [clipTitle, setClipTitle] = useState("");
  const [fadeIn, setFadeIn] = useState(0);
  const [fadeOut, setFadeOut] = useState(0);
  const [gain, setGain] = useState(0);
  const [normalize, setNormalize] = useState(false);
  const [bitrate, setBitrate] = useState(192);
  const [loopSelection, setLoopSelection] = useState(true);
  const [creating, setCreating] = useState(false);
  const [shareBusy, setShareBusy] = useState<string | null>(null);
  const [lastClip, setLastClip] = useState<ClipDTO | null>(null);
  const [driveOpen, setDriveOpen] = useState(false);
  const [driveReady, setDriveReady] = useState(false);
  const [driveBusy, setDriveBusy] = useState<string | null>(null);
  const [shareCapable, setShareCapable] = useState(false);
  const [nowPlayingClip, setNowPlayingClip] = useState<number | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const clipAudioRef = useRef<HTMLAudioElement | null>(null);
  const loopRef = useRef({ loop: loopSelection, start: 0, end: 0 });
  loopRef.current = { loop: loopSelection, start: startMs, end: endMs };

  const durationSec = activeTrack?.durationSec ?? 0;

  // ---------- data loading ----------
  const refreshTracks = useCallback(async () => {
    try {
      const res = await fetch("/api/tracks", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { tracks: TrackDTO[] };
      setTracks(data.tracks);
    } catch {
      /* ignore transient network errors */
    }
  }, []);

  const refreshDriveStatus = useCallback(async () => {
    try {
      const status = await fetchDriveStatus();
      setDriveReady(status.connected);
    } catch {
      setDriveReady(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void (async () => setShareCapable(await canShareAudio()))();
      void refreshDriveStatus();
      // surface the result of the OAuth round-trip
      if (typeof window !== "undefined") {
        const params = new URLSearchParams(window.location.search);
        const drive = params.get("drive");
        if (drive === "connected") setNotice("Google Drive connected — uploads go straight to your Drive.");
        else if (drive === "error") setError(params.get("reason") ?? "Google Drive could not be connected.");
        if (drive) {
          params.delete("drive");
          params.delete("reason");
          const rest = params.toString();
          window.history.replaceState(null, "", window.location.pathname + (rest ? `?${rest}` : ""));
        }
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [refreshDriveStatus]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refreshTracks();
      void fetch("/api/tools")
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => d && setTools(d as ToolInfo))
        .catch(() => undefined);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [refreshTracks]);

  const busy = tracks.some((t) => t.busy);
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => void refreshTracks(), 1200);
    return () => clearInterval(timer);
  }, [busy, refreshTracks]);

  const loadClips = useCallback(async (trackId: number) => {
    try {
      const res = await fetch(`/api/clips?trackId=${trackId}`, { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { clips: ClipDTO[] };
      setClips(data.clips);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    if (!activeTrackId) return;
    const timer = window.setTimeout(() => void loadClips(activeTrackId), 0);
    clipAudioRef.current?.pause();
    setNowPlayingClip(null);
    return () => window.clearTimeout(timer);
  }, [activeTrackId, loadClips]);

  // reset the selection when a new track becomes ready
  const prevReadyRef = useRef<number | null>(null);
  useEffect(() => {
    if (!activeTrack) return;
    if (prevReadyRef.current === activeTrack.id) return;
    prevReadyRef.current = activeTrack.id;
    const dur = activeTrack.durationSec ?? 0;
    setStartMs(0);
    setEndMs(Math.round(Math.min(Math.max(1, dur), 30) * 1000));
    setClipTitle("");
    const audio = audioRef.current;
    if (audio) {
      audio.currentTime = 0;
      audio.pause();
    }
  }, [activeTrack]);

  // playback loop guard
  useEffect(() => {
    const timer = setInterval(() => {
      const audio = audioRef.current;
      if (!audio || audio.paused) return;
      const { loop, start, end } = loopRef.current;
      const limit = Math.max(0.05, end / 1000);
      if (audio.currentTime >= limit - 0.02) {
        if (loop) {
          try {
            audio.currentTime = Math.max(0, start / 1000);
          } catch {
            /* ignore */
          }
        } else {
          audio.pause();
          setIsPlaying(false);
        }
      }
    }, 60);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      const audio = audioRef.current;
      if (e.code === "Space") {
        e.preventDefault();
        togglePlay();
      } else if (e.key === "[" || e.key.toLowerCase() === "i") {
        // Only snap the in-point to a *meaningful* playhead — otherwise a stray
        // "[" while parked at 0:00 would silently collapse the selection to zero.
        if (!audio || !hasPlayhead(audio)) return;
        e.preventDefault();
        setStartMs((prev) => Math.min(Math.round(audio.currentTime * 1000), endMs - 100));
      } else if (e.key === "]" || e.key.toLowerCase() === "o") {
        if (!audio || !hasPlayhead(audio)) return;
        e.preventDefault();
        setEndMs((prev) => Math.max(Math.round(audio.currentTime * 1000), startMs + 100));
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  });

  // ---------- actions ----------
  /**
   * Seeking before `loadedmetadata` is silently ignored by browsers, which made
   * preview jump to 0:00 while the selection sat further in — the audio no longer
   * matched the timing shown. Wait for metadata (with a timeout) before seeking.
   */
  const seekAndPlay = useCallback((seconds: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    const target = Math.max(0, seconds);

    const go = () => {
      try {
        if (Number.isFinite(audio.duration) && target > audio.duration) return;
        audio.currentTime = target;
      } catch {
        /* ignore seek failures */
      }
      void audio
        .play()
        .then(() => setIsPlaying(true))
        .catch(() => setIsPlaying(false));
    };

    if (audio.readyState >= 1 && Number.isFinite(audio.duration)) {
      go();
      return;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      audio.removeEventListener("loadedmetadata", finish);
      go();
    };
    const timer = setTimeout(finish, 4000);
    audio.addEventListener("loadedmetadata", finish);
  }, []);

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !activeTrack?.audioUrl) return;
    if (audio.paused) {
      const start = startMs / 1000;
      const limit = endMs / 1000;
      if (audio.currentTime < start - 0.05 || audio.currentTime >= limit - 0.02) {
        seekAndPlay(start);
      } else {
        void audio
          .play()
          .then(() => setIsPlaying(true))
          .catch(() => setIsPlaying(false));
      }
    } else {
      audio.pause();
      setIsPlaying(false);
    }
  }, [activeTrack, startMs, endMs, seekAndPlay]);

  const playClip = (clip: ClipDTO) => {
    const audio = audioRef.current;
    const clipAudio = clipAudioRef.current;
    if (!clipAudio) return;
    if (audio && !audio.paused) audio.pause();
    if (nowPlayingClip === clip.id && !clipAudio.paused) {
      clipAudio.pause();
      setNowPlayingClip(null);
      return;
    }
    clipAudio.src = clip.audioUrl;
    clipAudio.currentTime = 0;
    void clipAudio.play().then(() => setNowPlayingClip(clip.id)).catch(() => setNowPlayingClip(null));
  };

  const submitUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setNotice(null);
    if (!url.trim()) {
      setError("Paste a YouTube link first.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/tracks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url, auto: true }),
      });
      const data = (await res.json()) as { track?: TrackDTO; reused?: boolean; error?: string };
      if (!res.ok || !data.track) {
        setError(data.error ?? "Could not start the download.");
        return;
      }
      setUrl("");
      if (data.reused) {
        setNotice("That video was already converted — loaded from your library.");
      } else {
        setNotice("Download started. This runs in the background, watch the progress bar.");
      }
      await refreshTracks();
    } catch {
      setError("The request failed — is the server still running?");
    } finally {
      setSubmitting(false);
    }
  };

  const createClip = async () => {
    if (!activeTrack || creating) return;
    setError(null);
    setNotice(null);
    if (endMs - startMs < 200) {
      setError("Make the selection at least 0.2 seconds long.");
      return;
    }
    setCreating(true);
    try {
      const res = await fetch("/api/clips", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          trackId: activeTrack.id,
          title: clipTitle,
          startMs,
          endMs,
          fadeInMs: fadeIn,
          fadeOutMs: fadeOut,
          gainDb: gain,
          normalized: normalize,
          bitrateKbps: bitrate,
        }),
      });
      const data = (await res.json()) as { clip?: ClipDTO; error?: string };
      if (!res.ok || !data.clip) {
        setError(data.error ?? "The clip could not be created.");
        return;
      }
      setClips((prev) => [data.clip as ClipDTO, ...prev]);
      setTracks((prev) =>
        prev.map((t) => (t.id === activeTrack.id ? { ...t, clipCount: t.clipCount + 1 } : t)),
      );
      setClipTitle("");
      setLastClip(data.clip);
      setNotice(`Clip created — ${formatDuration((data.clip.durationMs ?? 0) / 1000)} long.`);
    } catch {
      setError("The request failed while cutting the clip.");
    } finally {
      setCreating(false);
    }
  };

  const deleteClip = async (clip: ClipDTO) => {
    setClips((prev) => prev.filter((c) => c.id !== clip.id));
    if (nowPlayingClip === clip.id) setNowPlayingClip(null);
    await fetch(`/api/clips/${clip.id}`, { method: "DELETE" }).catch(() => undefined);
  };

  /** One tap: fetch the MP3 and hand it straight to the OS share sheet. */
  const doShare = async (key: string, shareUrl: string, downloadUrl: string, filename: string) => {
    if (shareBusy) return;
    setError(null);
    setNotice(null);
    setShareBusy(key);
    try {
      const outcome = await shareAudio(shareUrl, filename);
      if (outcome.status === "shared") {
        setNotice("Shared — choose Google Drive in the sheet to save it in one tap.");
      } else if (outcome.status === "unsupported") {
        const link = document.createElement("a");
        link.href = downloadUrl;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setNotice(
          "This browser has no share sheet, so the MP3 was downloaded — drop it into Drive from your downloads.",
        );
      } else if (outcome.status === "error") {
        setError(outcome.message);
      }
    } finally {
      setShareBusy(null);
    }
  };

  const runDriveUpload = async (key: string, kind: "clip" | "track" | "bundle", id: number) => {
    setDriveBusy(key);
    setError(null);
    setNotice(null);
    try {
      const result = kind === "clip" ? await uploadClip(id) : await uploadTrackPackage(id);
      if (!result.ok && (result.failed ?? 0) > 0) {
        setNotice(
          `${result.uploaded ?? 0} uploaded, ${result.failed} failed — open Settings → Retry failed uploads.`,
        );
      } else if (kind === "clip") {
        const item = result.items[0];
        setNotice(
          item?.status === "skipped"
            ? "Already on Google Drive — skipped a duplicate upload."
            : `Saved to Google Drive — ${item?.name ?? "clip"}`,
        );
        if (item?.webViewLink) window.open(item.webViewLink, "_blank", "noopener,noreferrer");
      } else {
        setNotice(
          `Drive upload finished — ${result.uploaded ?? 0} uploaded, ${result.skipped ?? 0} already on Drive${
            result.failed ? `, ${result.failed} failed` : ""
          }.`,
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "The upload to Google Drive failed.");
      setDriveOpen(true); // surface the setup so it can be corrected
    } finally {
      setDriveBusy(null);
    }
  };

  /**
   * The direct-to-Drive path. When the account is connected everything goes in
   * one tap; otherwise we open the connect panel once and the user can upload
   * right after authorizing.
   */
  const saveToDrive = (key: string, kind: "clip" | "track" | "bundle", id: number) => {
    if (driveBusy) return;
    if (!driveReady) {
      setDriveOpen(true);
      setNotice("Connect Google Drive once — after that every upload is a single tap.");
      return;
    }
    void runDriveUpload(key, kind, id);
  };

  // When the connect panel closes, pick up the fresh connection status.
  useEffect(() => {
    if (driveOpen) return;
    const timer = window.setTimeout(() => void refreshDriveStatus(), 0);
    return () => window.clearTimeout(timer);
  }, [driveOpen, refreshDriveStatus]);

  const renameClip = async (clip: ClipDTO) => {
    const next = window.prompt("Rename clip", clip.title);
    if (!next || !next.trim()) return;
    const res = await fetch(`/api/clips/${clip.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: next.trim() }),
    }).catch(() => null);
    if (res && res.ok) {
      const data = (await res.json()) as { clip: ClipDTO };
      setClips((prev) => prev.map((c) => (c.id === data.clip.id ? data.clip : c)));
    }
  };

  const deleteTrack = async (track: TrackDTO) => {
    if (!window.confirm(`Delete "${track.title}" and all of its clips?`)) return;
    setTracks((prev) => prev.filter((t) => t.id !== track.id));
    if (track.id === activeTrackId) {
      setClips([]);
      prevReadyRef.current = null;
    }
    await fetch(`/api/tracks/${track.id}`, { method: "DELETE" }).catch(() => undefined);
  };

  const busyTrack = tracks.find((t) => t.busy);
  const selectionLengthSec = Math.max(0, (endMs - startMs) / 1000);

  return (
    <div className="mx-auto w-full max-w-7xl px-4 pb-24 pt-8 sm:px-6">
      <Suspense fallback={null}>
        <ShareTrackParam onSelect={setSelectedTrackId} />
      </Suspense>
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-50 sm:text-3xl">
            YT<span className="text-emerald-400"> Clipper</span>
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-400">
            Share a YouTube video to YT Clipper (or paste a link) — it downloads the audio, detects
            speakers, generates clips and uploads everything to your Google Drive.
          </p>
        </div>
        <div className="flex items-center gap-2 text-[11px]">
          <span
            className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 ring-1 ${
              tools?.allOk
                ? "bg-emerald-500/10 text-emerald-300 ring-emerald-500/30"
                : "bg-amber-500/10 text-amber-300 ring-amber-500/30"
            }`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${tools?.allOk ? "bg-emerald-400" : "bg-amber-400"}`} />
            {tools?.allOk ? "yt-dlp + ffmpeg ready" : "checking tools…"}
          </span>
        </div>
      </header>

      {(error || notice) && (
        <div
          className={`mb-4 rounded-lg px-4 py-2.5 text-sm ring-1 ${
            error
              ? "bg-rose-500/10 text-rose-200 ring-rose-500/30"
              : "bg-sky-500/10 text-sky-200 ring-sky-500/30"
          }`}
        >
          {error ?? notice}
        </div>
      )}

      <form onSubmit={submitUrl} className="mb-6 rounded-xl border border-slate-800 bg-slate-900/60 p-3 shadow-lg shadow-black/20">
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://www.youtube.com/watch?v=…  (or a direct .mp3/.m4a link)"
            className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 outline-none focus:border-emerald-500/70 focus:ring-2 focus:ring-emerald-500/20"
            spellCheck={false}
          />
          <button
            type="submit"
            disabled={submitting}
            className="rounded-lg bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? "Starting…" : "Convert to MP3"}
          </button>
          <button
            type="button"
            onClick={() => setUrl(DEMO_URL)}
            className="rounded-lg border border-slate-700 px-3 py-2.5 text-xs text-slate-400 transition hover:text-slate-200"
          >
            try demo
          </button>
        </div>
        {busyTrack && (
          <div className="mt-3">
            <PipelineSteps status={busyTrack.status} stageLabel={busyTrack.stage} />
            <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
              <span className="truncate pr-3">
                {busyTrack.title} — {busyTrack.stage}
              </span>
              <span className="font-mono">{busyTrack.progress}%</span>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-300 transition-all duration-300"
                style={{ width: `${Math.max(4, busyTrack.progress)}%` }}
              />
            </div>
          </div>
        )}
      </form>

      <div className="grid gap-6 lg:grid-cols-[300px_minmax(0,1fr)]">
        {/* library */}
        <aside className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
          <h2 className="px-1 pb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Library ({tracks.length})
          </h2>
          {tracks.length === 0 && (
            <p className="px-1 py-6 text-center text-xs text-slate-500">
              Nothing here yet. Paste a YouTube link above to grab its audio.
            </p>
          )}
          <ul className="space-y-2">
            {tracks.map((track) => (
              <li key={track.id}>
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedTrackId(track.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") setSelectedTrackId(track.id);
                  }}
                  className={`group cursor-pointer rounded-lg border p-2.5 transition ${
                    track.id === activeTrackId
                      ? "border-emerald-500/50 bg-emerald-500/5"
                      : "border-slate-800 bg-slate-950/50 hover:border-slate-700"
                  }`}
                >
                  <div className="flex items-start gap-2">
                    {track.thumbnailUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={track.thumbnailUrl}
                        alt=""
                        className="h-10 w-16 shrink-0 rounded object-cover ring-1 ring-slate-700"
                        loading="lazy"
                      />
                    ) : (
                      <div className="flex h-10 w-16 shrink-0 items-center justify-center rounded bg-slate-800 text-[10px] text-slate-500 ring-1 ring-slate-700">
                        {track.ready ? "MP3" : "…"}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-slate-200" title={track.title}>
                        {track.title}
                      </p>
                      <p className="truncate text-[10px] text-slate-500">
                        {track.ready
                          ? `${formatDuration(track.durationSec ?? 0)} · ${formatBytes(track.fileSize)} · ${track.clipCount} clip${track.clipCount === 1 ? "" : "s"}`
                          : track.stage}
                      </p>
                      {track.busy && (
                        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-slate-800">
                          <div
                            className="h-full rounded-full bg-emerald-500/80 transition-all duration-300"
                            style={{ width: `${Math.max(4, track.progress)}%` }}
                          />
                        </div>
                      )}
                      {track.status === "failed" && (
                        <p className="mt-1 line-clamp-3 text-[10px] text-rose-300" title={track.error ?? ""}>
                          {track.error ?? "failed"}
                        </p>
                      )}
                    </div>
                  </div>
                  {track.log.length > 0 && (track.busy || track.status === "failed") && (
                    <details className="mt-2">
                      <summary className="cursor-pointer text-[10px] text-slate-500 hover:text-slate-300">
                        details
                      </summary>
                      <pre className="mt-1 max-h-32 overflow-auto rounded bg-slate-950 p-2 text-[9px] leading-tight text-slate-500">
                        {track.log.slice(-25).join("\n")}
                      </pre>
                    </details>
                  )}
                  <div className="mt-2 flex items-center gap-2 text-[10px]">
                    {track.ready && (
                      <>
                        <button
                          type="button"
                          onClick={() => saveToDrive(`track:${track.id}`, "track", track.id)}
                          disabled={driveBusy !== null || shareBusy !== null}
                          className="text-emerald-400 underline-offset-2 transition hover:text-emerald-300 hover:underline disabled:opacity-50"
                          title="Upload source MP3 + clips + metadata to Google Drive"
                        >
                          {driveBusy === `track:${track.id}` ? "uploading…" : "save to drive"}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void doShare(
                              `track:${track.id}`,
                              `/api/tracks/${track.id}/audio`,
                              `/api/tracks/${track.id}/audio?download=1`,
                              audioFileName(track.title, `track-${track.id}`),
                            )
                          }
                          disabled={shareBusy !== null}
                          onPointerDown={() =>
                            prefetchAudio(
                              `/api/tracks/${track.id}/audio`,
                              audioFileName(track.title, `track-${track.id}`),
                            )
                          }
                          className="text-emerald-400 underline-offset-2 transition hover:text-emerald-300 hover:underline disabled:opacity-50"
                          title="Open the share sheet and send this MP3 straight to Google Drive"
                        >
                          {shareBusy === `track:${track.id}` ? "opening…" : "share"}
                        </button>
                        <a
                          href={`/api/tracks/${track.id}/audio?download=1`}
                          className="text-slate-400 underline-offset-2 hover:text-emerald-300 hover:underline"
                        >
                          download
                        </a>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => void deleteTrack(track)}
                      className="ml-auto text-slate-600 transition hover:text-rose-400"
                    >
                      delete
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </aside>

        {/* editor */}
        <main className="space-y-6">
          <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="truncate text-sm font-semibold text-slate-100">
                  {activeTrack ? activeTrack.title : "No track selected"}
                </h2>
                {activeTrack && (
                  <p className="text-[11px] text-slate-500">
                    {activeTrack.channel ? `${activeTrack.channel} · ` : ""}
                    {formatClock(activeTrack.durationSec ?? 0, false)} ·{" "}
                    {activeTrack.bitrateKbps ? `${activeTrack.bitrateKbps} kbps source · ` : ""}
                    added {formatRelative(activeTrack.createdAt)}
                  </p>
                )}
              </div>
              {activeTrack && (
                <a
                  href={activeTrack.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="shrink-0 text-[11px] text-slate-500 underline-offset-2 hover:text-slate-300 hover:underline"
                >
                  open source ↗
                </a>
              )}
            </div>

            {activeTrack?.audioUrl ? (
              <>
                <WaveformEditor
                  audioUrl={activeTrack.audioUrl}
                  durationSec={activeTrack.durationSec ?? 0}
                  startMs={startMs}
                  endMs={endMs}
                  audioRef={audioRef}
                  onSelectionChange={(s, e) => {
                    setStartMs(s);
                    setEndMs(e);
                  }}
                  onTogglePlay={togglePlay}
                  isPlaying={isPlaying}
                />
                <audio
                  ref={audioRef}
                  src={activeTrack.audioUrl}
                  preload="auto"
                  onPlay={() => setIsPlaying(true)}
                  onPause={() => setIsPlaying(false)}
                  onEnded={() => setIsPlaying(false)}
                  className="hidden"
                />
              </>
            ) : (
              <div className="flex h-52 items-center justify-center rounded-xl border border-dashed border-slate-800 text-sm text-slate-500">
                {activeTrack ? "Waiting for the conversion to finish…" : "Convert a link to get started."}
              </div>
            )}

            {activeTrack?.audioUrl && <SpeakerAnalyzer trackId={activeTrack.id} onClipsCreated={() => void loadClips(activeTrack.id)} />}

            {activeTrack?.audioUrl && (
              <div className="mt-4 space-y-4 border-t border-slate-800 pt-4">
                <div className="flex flex-wrap items-end gap-3">
                  <TimeField
                    label="Start"
                    ms={startMs}
                    maxMs={Math.max(0, Math.round((activeTrack.durationSec ?? 0) * 1000))}
                    onCommit={(v) => setStartMs(Math.min(v, endMs - 100))}
                  />
                  <TimeField
                    label="End"
                    ms={endMs}
                    maxMs={Math.max(0, Math.round((activeTrack.durationSec ?? 0) * 1000))}
                    onCommit={(v) => setEndMs(Math.max(v, startMs + 100))}
                  />
                  <div className="flex flex-col gap-1">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Length
                    </span>
                    <span className="rounded-md bg-slate-950 px-2 py-1.5 font-mono text-sm text-emerald-300 ring-1 ring-slate-800">
                      {formatClock(selectionLengthSec)}
                    </span>
                  </div>
                  <div className="ml-auto flex items-center gap-2">
                    <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-400">
                      <input
                        type="checkbox"
                        checked={loopSelection}
                        onChange={(e) => setLoopSelection(e.target.checked)}
                        className="h-3.5 w-3.5 accent-emerald-500"
                      />
                      loop clip
                    </label>
                    <button
                      type="button"
                      onClick={() => seekAndPlay(startMs / 1000)}
                      className="rounded-md border border-slate-700 px-3 py-1.5 text-xs text-slate-300 transition hover:border-emerald-500/50 hover:text-emerald-300"
                    >
                      ▶ Preview clip
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setStartMs(0);
                        setEndMs(Math.round((activeTrack.durationSec ?? 0) * 1000));
                      }}
                      className="rounded-md border border-slate-700 px-3 py-1.5 text-xs text-slate-400 transition hover:text-slate-200"
                    >
                      Select all
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-end gap-3 rounded-lg bg-slate-950/60 p-3 ring-1 ring-slate-800">
                  <label className="flex min-w-[220px] flex-1 flex-col gap-1">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Clip name (optional)
                    </span>
                    <input
                      value={clipTitle}
                      onChange={(e) => setClipTitle(e.target.value)}
                      placeholder="auto: <track> [start-end]"
                      className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 text-sm text-slate-100 outline-none focus:border-emerald-500/70"
                    />
                  </label>
                  <NumberField label="Fade in" value={fadeIn} min={0} max={10000} step={100} suffix="ms" onChange={setFadeIn} />
                  <NumberField label="Fade out" value={fadeOut} min={0} max={10000} step={100} suffix="ms" onChange={setFadeOut} />
                  <NumberField label="Gain" value={gain} min={-20} max={20} step={0.5} suffix="dB" onChange={setGain} />
                  <label className="flex flex-col gap-1">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Bitrate</span>
                    <select
                      value={bitrate}
                      onChange={(e) => setBitrate(Number(e.target.value))}
                      className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 text-sm text-slate-100 outline-none focus:border-emerald-500/70"
                    >
                      {[128, 160, 192, 256, 320].map((b) => (
                        <option key={b} value={b}>
                          {b} kbps
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5 pb-1.5 text-[11px] text-slate-400">
                    <input
                      type="checkbox"
                      checked={normalize}
                      onChange={(e) => setNormalize(e.target.checked)}
                      className="h-3.5 w-3.5 accent-emerald-500"
                    />
                    normalize loudness
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => void createClip()}
                    disabled={creating}
                    className="rounded-lg bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {creating ? "Cutting…" : "✂ Cut MP3 clip"}
                  </button>
                  {lastClip && (
                    <button
                      type="button"
                      onClick={() => saveToDrive(`clip:${lastClip.id}`, "clip", lastClip.id)}
                      disabled={driveBusy !== null || shareBusy !== null}
                      className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-sm font-semibold text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-50"
                      title="Upload this MP3 straight to Google Drive"
                    >
                      {driveBusy === `clip:${lastClip.id}` ? "Uploading…" : "↑ Save to Drive"}
                    </button>
                  )}
                  {lastClip && (
                    <button
                      type="button"
                      onClick={() =>
                        void doShare(
                          `clip:${lastClip.id}`,
                          lastClip.audioUrl,
                          lastClip.downloadUrl,
                          audioFileName(lastClip.title),
                        )
                      }
                      onPointerDown={() =>
                        prefetchAudio(lastClip.audioUrl, audioFileName(lastClip.title))
                      }
                      disabled={shareBusy !== null}
                      className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-sm font-semibold text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-50"
                      title="Open the share sheet and send this MP3 straight to Google Drive"
                    >
                      {shareBusy === `clip:${lastClip.id}` ? "Opening…" : "↑ Share to Drive"}
                    </button>
                  )}
                  <p className="text-[11px] text-slate-500">
                    Cutting {formatClock(selectionLengthSec)} of audio at {bitrate} kbps
                    {normalize ? " with loudness normalization" : ""}
                    {fadeIn > 0 ? ` · ${fadeIn}ms fade-in` : ""}
                    {fadeOut > 0 ? ` · ${fadeOut}ms fade-out` : ""}
                    {Math.abs(gain) > 0.05 ? ` · ${gain > 0 ? "+" : ""}${gain}dB` : ""}
                  </p>
                </div>
              </div>
            )}
          </section>

          <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Clips ({clips.length})
              </h2>
              <span className="text-[10px] text-slate-500">
                {shareCapable
                  ? "Share opens your OS sheet — Google Drive is one tap in there."
                  : "No share sheet here — use Save to Google Drive below for a direct upload."}
              </span>
            </div>
            {clips.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                No clips yet — select a region above and hit “Cut MP3 clip”.
              </p>
            ) : (
              <ul className="space-y-2">
                {clips.map((clip) => (
                  <li
                    key={clip.id}
                    className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-800 bg-slate-950/50 p-3"
                  >
                    <button
                      type="button"
                      onClick={() => playClip(clip)}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-sm text-emerald-300 ring-1 ring-emerald-500/30 transition hover:bg-emerald-500/25"
                      title="Play clip"
                    >
                      {nowPlayingClip === clip.id ? "❙❙" : "▶"}
                    </button>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm text-slate-200">{clip.title}</p>
                      <p className="font-mono text-[10px] text-slate-500">
                        {formatClock(clip.startMs / 1000, false)} → {formatClock(clip.endMs / 1000, false)} ·{" "}
                        {formatClock(clip.durationMs / 1000)} · {formatBytes(clip.fileSize)} ·{" "}
                        {clip.bitrateKbps} kbps
                        {clip.normalized ? " · normalized" : ""}
                        {clip.fadeInMs > 0 ? ` · ↑${clip.fadeInMs}ms` : ""}
                        {clip.fadeOutMs > 0 ? ` · ↓${clip.fadeOutMs}ms` : ""}
                        {Math.abs(clip.gainDb) > 0.05 ? ` · ${clip.gainDb > 0 ? "+" : ""}${clip.gainDb}dB` : ""}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2 text-[11px]">
                      <button
                        type="button"
                        onClick={() => saveToDrive(`clip:${clip.id}`, "clip", clip.id)}
                        disabled={driveBusy !== null || shareBusy !== null}
                        className="rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
                        title="Upload this MP3 straight to Google Drive"
                      >
                        {driveBusy === `clip:${clip.id}` ? "Uploading…" : "↑ Save to Drive"}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void doShare(
                            `clip:${clip.id}`,
                            clip.audioUrl,
                            clip.downloadUrl,
                            audioFileName(clip.title),
                          )
                        }
                        disabled={shareBusy !== null}
                        onPointerDown={() => prefetchAudio(clip.audioUrl, audioFileName(clip.title))}
                        className="rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
                        title="Open the share sheet and send this MP3 straight to Google Drive"
                      >
                        {shareBusy === `clip:${clip.id}` ? "Opening…" : "Share"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setStartMs(clip.startMs);
                          setEndMs(clip.endMs);
                          window.scrollTo({ top: 0, behavior: "smooth" });
                        }}
                        className="text-slate-400 underline-offset-2 hover:text-emerald-300 hover:underline"
                      >
                        load range
                      </button>
                      <button
                        type="button"
                        onClick={() => void renameClip(clip)}
                        className="text-slate-400 underline-offset-2 hover:text-slate-200 hover:underline"
                      >
                        rename
                      </button>
                      <a
                        href={clip.downloadUrl}
                        className="rounded-md bg-slate-800 px-3 py-1.5 text-slate-200 ring-1 ring-slate-700 transition hover:bg-slate-700"
                      >
                        ⤓ mp3
                      </a>
                      <button
                        type="button"
                        onClick={() => void deleteClip(clip)}
                        className="text-slate-600 transition hover:text-rose-400"
                        title="Delete clip"
                      >
                        ✕
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <DrivePanel
            track={activeTrack}
            clips={clips}
            open={driveOpen}
            onOpenChange={setDriveOpen}
          />
        </main>
      </div>

      <audio ref={clipAudioRef} preload="none" onEnded={() => setNowPlayingClip(null)} className="hidden" />
    </div>
  );
}
