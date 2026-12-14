import type { Clip, Track } from "@/db/schema";
import type { JobState } from "./jobs";

export type TrackDTO = {
  id: number;
  sourceUrl: string;
  videoId: string | null;
  title: string;
  channel: string | null;
  thumbnailUrl: string | null;
  durationSec: number | null;
  status: string;
  progress: number;
  stage: string;
  log: string[];
  error: string | null;
  fileSize: number | null;
  bitrateKbps: number | null;
  source: string;
  ready: boolean;
  busy: boolean;
  audioUrl: string | null;
  clipCount: number;
  createdAt: string;
};

export type ClipDTO = {
  id: number;
  trackId: number;
  title: string;
  startMs: number;
  endMs: number;
  durationMs: number;
  fadeInMs: number;
  fadeOutMs: number;
  gainDb: number;
  normalized: boolean;
  bitrateKbps: number;
  fileSize: number;
  audioUrl: string;
  downloadUrl: string;
  createdAt: string;
};

export function toTrackDTO(
  track: Track,
  job?: JobState,
  clipCount = 0,
): TrackDTO {
  const status = job?.status ?? track.status;
  const busy = ["queued", "fetching", "downloading", "converting"].includes(status);
  const ready = status === "ready";
  return {
    id: track.id,
    sourceUrl: track.sourceUrl,
    videoId: track.videoId,
    title: track.title,
    channel: track.channel,
    thumbnailUrl: track.thumbnailUrl,
    durationSec: track.durationSec,
    status,
    progress: job?.progress ?? track.progress,
    stage: job?.stage ?? track.stage,
    log: (job?.log ?? (track.logText ? track.logText.split("\n") : [])).slice(-25),
    error: job?.error ?? track.error,
    fileSize: track.fileSize,
    bitrateKbps: track.bitrateKbps,
    source: track.source,
    ready,
    busy,
    audioUrl: ready ? `/api/tracks/${track.id}/audio` : null,
    clipCount,
    createdAt: track.createdAt.toISOString(),
  };
}

export function toClipDTO(clip: Clip): ClipDTO {
  return {
    id: clip.id,
    trackId: clip.trackId,
    title: clip.title,
    startMs: clip.startMs,
    endMs: clip.endMs,
    durationMs: clip.durationMs,
    fadeInMs: clip.fadeInMs,
    fadeOutMs: clip.fadeOutMs,
    gainDb: clip.gainDb,
    normalized: clip.normalized,
    bitrateKbps: clip.bitrateKbps,
    fileSize: clip.fileSize,
    audioUrl: `/api/clips/${clip.id}/audio`,
    downloadUrl: `/api/clips/${clip.id}/audio?download=1`,
    createdAt: clip.createdAt.toISOString(),
  };
}
