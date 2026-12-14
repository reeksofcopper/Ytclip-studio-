"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { formatClock } from "@/lib/format";

const RULER_H = 24;
const WAVE_H = 168;
const HANDLE_PX = 10;
const MIN_SELECTION = 0.2;
const NICE_STEPS = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];

type Peaks = { min: Float32Array; max: Float32Array; length: number; sampleRate: number };

export type WaveformEditorProps = {
  audioUrl: string;
  durationSec: number;
  startMs: number;
  endMs: number;
  audioRef: RefObject<HTMLAudioElement | null>;
  onSelectionChange: (startMs: number, endMs: number) => void;
  onTogglePlay: () => void;
  isPlaying: boolean;
};

export default function WaveformEditor({
  audioUrl,
  durationSec,
  startMs,
  endMs,
  audioRef,
  onSelectionChange,
  onTogglePlay,
  isPlaying,
}: WaveformEditorProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const timeRef = useRef<HTMLSpanElement | null>(null);
  const bufferRef = useRef<AudioBuffer | null>(null);
  const fullPeaksRef = useRef<Peaks | null>(null);
  const drawRef = useRef<(() => void) | null>(null);
  const lastPlayheadX = useRef<number | null>(null);
  const cursorRef = useRef("crosshair");
  const dragRef = useRef<{
    mode: "new" | "start" | "end" | "scrub" | "pan";
    anchorSec: number;
    panStart: number;
    viewStart: number;
    viewEnd: number;
  } | null>(null);

  const [width, setWidth] = useState(900);
  const [analyzing, setAnalyzing] = useState(false);
  const [hasPeaks, setHasPeaks] = useState(false);
  const [view, setView] = useState<[number, number]>([0, Math.max(1, durationSec)]);
  const [hoverSec, setHoverSec] = useState<number | null>(null);
  const [cursor, setCursor] = useState("crosshair");
  const [hasWaveData, setHasWaveData] = useState(0);

  const duration = Math.max(0.1, durationSec || 0.1);
  const selectionStart = startMs / 1000;
  const selectionEnd = endMs / 1000;

  // ---------- audio decode + peaks ----------
  useEffect(() => {
    let cancelled = false;
    bufferRef.current = null;
    fullPeaksRef.current = null;
    setHasPeaks(false);
    setHasWaveData(0);

    const load = async () => {
      if (durationSec > 3600) {
        setHasPeaks(false);
        return;
      }
      setAnalyzing(true);
      try {
        const res = await fetch(audioUrl);
        if (!res.ok) throw new Error("could not fetch audio");
        const raw = await res.arrayBuffer();
        const Ctor: typeof OfflineAudioContext =
          window.OfflineAudioContext ??
          (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext })
            .webkitOfflineAudioContext;
        // A mono AudioBuffer costs duration × sampleRate × 4 bytes, so pick the
        // sample rate from a memory budget. Short files keep full 44.1 kHz; a
        // 49-minute track drops to ~11 kHz and still draws, instead of being
        // refused outright (which is what happened above 30 minutes before).
        const BUDGET = 128 * 1024 * 1024;
        const seconds = Math.max(1, durationSec);
        const rate = Math.round(Math.min(44100, Math.max(8000, BUDGET / (seconds * 4))));
        const ctx = new Ctor(1, 1, rate);
        const buffer = await ctx.decodeAudioData(raw);
        if (cancelled) return;
        bufferRef.current = buffer;

        // overview peaks: exact min/max, 8192 buckets across the whole file
        const buckets = 8192;
        const len = buffer.length;
        const min = new Float32Array(buckets);
        const max = new Float32Array(buckets);
        const per = len / buckets;
        const data = buffer.getChannelData(0);
        for (let b = 0; b < buckets; b += 1) {
          const from = Math.floor(b * per);
          const to = Math.min(len, Math.floor((b + 1) * per));
          let lo = 1;
          let hi = -1;
          for (let i = from; i < to; i += 1) {
            const v = data[i];
            if (v < lo) lo = v;
            if (v > hi) hi = v;
          }
          if (to <= from) {
            lo = 0;
            hi = 0;
          }
          min[b] = lo;
          max[b] = hi;
          // yield back to the browser so long files don't freeze the UI
          if (b % 1024 === 1023) {
            await new Promise((resolve) => setTimeout(resolve, 0));
            if (cancelled) return;
          }
        }
        fullPeaksRef.current = { min, max, length: buckets, sampleRate: buffer.sampleRate };
        if (!cancelled) {
          setHasPeaks(true);
          setHasWaveData((n) => n + 1);
        }
      } catch {
        // waveform is optional — editing still works from the duration alone
      } finally {
        if (!cancelled) setAnalyzing(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [audioUrl, durationSec]);

  // reset view when a new track is loaded
  useEffect(() => {
    setView([0, Math.max(1, durationSec)]);
  }, [durationSec, audioUrl]);

  // ---------- sizing ----------
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const next = Math.max(320, Math.floor(el.clientWidth));
      setWidth((prev) => (Math.abs(prev - next) > 1 ? next : prev));
    });
    ro.observe(el);
    setWidth(Math.max(320, Math.floor(el.clientWidth)));
    return () => ro.disconnect();
  }, []);

  const totalHeight = RULER_H + WAVE_H;

  // ---------- geometry helpers ----------
  const timeToX = useCallback(
    (t: number) => ((t - view[0]) / (view[1] - view[0])) * width,
    [view, width],
  );
  const xToTime = useCallback(
    (x: number) => view[0] + (x / Math.max(1, width)) * (view[1] - view[0]),
    [view, width],
  );

  const clampTime = useCallback((t: number) => Math.min(duration, Math.max(0, t)), [duration]);

  // ---------- draw ----------
  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = width;
    const h = totalHeight;
    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const viewSpan = view[1] - view[0];
    const waveTop = RULER_H;
    const waveBottom = h - 1;
    const mid = (waveTop + waveBottom) / 2;
    const half = (waveBottom - waveTop) / 2;

    // background
    ctx.fillStyle = "#0b1120";
    ctx.fillRect(0, 0, w, h);

    // ---- selection band ----
    const sx = timeToX(selectionStart);
    const ex = timeToX(selectionEnd);
    ctx.fillStyle = "rgba(16,185,129,0.10)";
    ctx.fillRect(sx, waveTop, Math.max(0, ex - sx), waveBottom - waveTop);

    // ---- ruler ----
    ctx.fillStyle = "#111c33";
    ctx.fillRect(0, 0, w, RULER_H - 2);
    ctx.strokeStyle = "rgba(148,163,184,0.25)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, RULER_H - 2.5);
    ctx.lineTo(w, RULER_H - 2.5);
    ctx.stroke();

    const pxPerSec = w / viewSpan;
    const step = NICE_STEPS.find((s) => s * pxPerSec >= 78) ?? NICE_STEPS[NICE_STEPS.length - 1];
    ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textBaseline = "top";
    ctx.fillStyle = "rgba(148,163,184,0.75)";
    const firstTick = Math.floor(view[0] / step) * step;
    for (let t = firstTick; t <= view[1] + step; t += step) {
      const x = Math.round(timeToX(t)) + 0.5;
      if (x < -1 || x > w + 1) continue;
      ctx.strokeStyle = "rgba(148,163,184,0.22)";
      ctx.beginPath();
      ctx.moveTo(x, RULER_H - 8);
      ctx.lineTo(x, RULER_H - 2);
      ctx.stroke();
      ctx.strokeStyle = "rgba(148,163,184,0.08)";
      ctx.beginPath();
      ctx.moveTo(x, RULER_H);
      ctx.lineTo(x, waveBottom);
      ctx.stroke();
      ctx.fillStyle = "rgba(148,163,184,0.8)";
      ctx.fillText(formatClock(Math.max(0, t), t < 60 && step < 1), x + 3, 4);
    }

    // ---- waveform ----
    const buffer = bufferRef.current;
    const full = fullPeaksRef.current;
    if (buffer && full) {
      const startSample = Math.max(0, Math.floor(view[0] * buffer.sampleRate));
      const endSample = Math.min(buffer.length, Math.ceil(view[1] * buffer.sampleRate));
      const visible = Math.max(1, endSample - startSample);
      const bars = Math.max(1, Math.floor(w));
      const useFull = visible > 2_500_000;

      let lo: Float32Array;
      let hi: Float32Array;
      let peakCount: number;

      if (useFull) {
        // merge the precomputed overview buckets into bars
        const p0 = (startSample / buffer.length) * full.length;
        const p1 = (endSample / buffer.length) * full.length;
        lo = new Float32Array(bars);
        hi = new Float32Array(bars);
        for (let b = 0; b < bars; b += 1) {
          const from = Math.floor(p0 + (b / bars) * (p1 - p0));
          const to = Math.max(from + 1, Math.floor(p0 + ((b + 1) / bars) * (p1 - p0)));
          let l = 1;
          let u = -1;
          for (let i = from; i < to && i < full.length; i += 1) {
            if (full.min[i] < l) l = full.min[i];
            if (full.max[i] > u) u = full.max[i];
          }
          lo[b] = l === 1 ? 0 : l;
          hi[b] = u === -1 ? 0 : u;
        }
        peakCount = bars;
      } else {
        const data = buffer.getChannelData(0);
        const per = visible / bars;
        lo = new Float32Array(bars);
        hi = new Float32Array(bars);
        for (let b = 0; b < bars; b += 1) {
          const from = startSample + Math.floor(b * per);
          const to = Math.min(endSample, startSample + Math.floor((b + 1) * per));
          let l = 1;
          let u = -1;
          for (let i = from; i < to; i += 1) {
            const v = data[i];
            if (v < l) l = v;
            if (v > u) u = v;
          }
          if (to <= from) {
            l = 0;
            u = 0;
          }
          lo[b] = l;
          hi[b] = u;
        }
        peakCount = bars;
      }

      for (let b = 0; b < peakCount; b += 1) {
        const x = b;
        const inSelection = x >= sx && x <= ex;
        const top = mid - Math.max(hi[b], 0.002) * half;
        const bottom = mid - Math.min(lo[b], -0.002) * half;
        ctx.fillStyle = inSelection ? "rgba(52,211,153,0.95)" : "rgba(100,116,139,0.75)";
        ctx.fillRect(x, Math.max(waveTop, top), 1, Math.max(1, Math.min(waveBottom, bottom) - Math.max(waveTop, top)));
      }
    } else {
      ctx.strokeStyle = "rgba(148,163,184,0.35)";
      ctx.beginPath();
      ctx.moveTo(0, mid);
      ctx.lineTo(w, mid);
      ctx.stroke();
    }

    // ---- hover marker ----
    if (hoverSec !== null && hoverSec >= view[0] && hoverSec <= view[1]) {
      const hx = Math.round(timeToX(hoverSec)) + 0.5;
      ctx.strokeStyle = "rgba(226,232,240,0.35)";
      ctx.beginPath();
      ctx.moveTo(hx, RULER_H);
      ctx.lineTo(hx, waveBottom);
      ctx.stroke();
    }

    // ---- selection edges ----
    for (const [x, isStart] of [
      [sx, true],
      [ex, false],
    ] as const) {
      if (x < -20 || x > w + 20) continue;
      ctx.strokeStyle = "rgba(52,211,153,0.95)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(Math.round(x) + 0.5, waveTop);
      ctx.lineTo(Math.round(x) + 0.5, waveBottom);
      ctx.stroke();
      ctx.fillStyle = "rgba(52,211,153,0.95)";
      ctx.fillRect(Math.round(x) - 4, waveTop, 8, 12);
      ctx.fillStyle = "#04140f";
      ctx.fillRect(Math.round(x) - 1, waveTop + 3, 2, 6);
      // in/out chevron on the handle
      const cx = Math.round(x);
      const dir = isStart ? -1 : 1;
      ctx.strokeStyle = "#04140f";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cx + dir * 2, waveTop + 5);
      ctx.lineTo(cx - dir * 2, waveTop + 8);
      ctx.lineTo(cx + dir * 2, waveTop + 11);
      ctx.stroke();
    }

    // ---- playhead ----
    const audio = audioRef.current;
    const current = audio ? audio.currentTime : 0;
    const px = Math.round(timeToX(Math.min(current, duration))) + 0.5;
    if (px >= -2 && px <= w + 2) {
      ctx.strokeStyle = isPlaying ? "#f8fafc" : "rgba(248,250,252,0.75)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, waveBottom);
      ctx.stroke();
      ctx.fillStyle = isPlaying ? "#f8fafc" : "rgba(248,250,252,0.8)";
      ctx.beginPath();
      ctx.moveTo(px - 5, 0);
      ctx.lineTo(px + 5, 0);
      ctx.lineTo(px, 8);
      ctx.closePath();
      ctx.fill();
    }
    lastPlayheadX.current = px;
  }, [
    audioRef,
    duration,
    hasWaveData,
    hoverSec,
    isPlaying,
    selectionEnd,
    selectionStart,
    timeToX,
    totalHeight,
    view,
    width,
  ]);

  drawRef.current = draw;

  // redraw on any state change
  useEffect(() => {
    drawRef.current?.();
  });

  // continuous playhead animation
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const audio = audioRef.current;
      if (audio) {
        const sec = Math.min(audio.currentTime, duration);
        if (timeRef.current) timeRef.current.textContent = formatClock(sec);
        const x = ((sec - view[0]) / (view[1] - view[0])) * width;
        const rounded = Math.round(x);
        if (lastPlayheadX.current !== rounded) {
          drawRef.current?.();
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [audioRef, duration, view, width]);

  // ---------- interactions ----------
  const relativeX = (event: React.PointerEvent<HTMLCanvasElement> | React.MouseEvent) => {
    const rect = (event.currentTarget as HTMLCanvasElement).getBoundingClientRect();
    return event.clientX - rect.left;
  };

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const x = relativeX(event);
    const t = clampTime(xToTime(x));
    event.currentTarget.setPointerCapture(event.pointerId);

    const sx = timeToX(selectionStart);
    const ex = timeToX(selectionEnd);

    if (event.shiftKey) {
      applyCursor("grabbing");
      dragRef.current = { mode: "pan", anchorSec: t, panStart: t, viewStart: view[0], viewEnd: view[1] };
      return;
    }
    if (event.clientY - event.currentTarget.getBoundingClientRect().top < RULER_H) {
      // ruler: scrub playhead
      dragRef.current = { mode: "scrub", anchorSec: t, panStart: t, viewStart: view[0], viewEnd: view[1] };
      const audio = audioRef.current;
      if (audio) audio.currentTime = t;
      return;
    }
    if (Math.abs(x - sx) <= HANDLE_PX) {
      dragRef.current = { mode: "start", anchorSec: t, panStart: t, viewStart: view[0], viewEnd: view[1] };
      return;
    }
    if (Math.abs(x - ex) <= HANDLE_PX) {
      dragRef.current = { mode: "end", anchorSec: t, panStart: t, viewStart: view[0], viewEnd: view[1] };
      return;
    }
    dragRef.current = { mode: "new", anchorSec: t, panStart: t, viewStart: view[0], viewEnd: view[1] };
  };

  const applyCursor = (next: string) => {
    if (cursorRef.current !== next) {
      cursorRef.current = next;
      setCursor(next);
    }
  };

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const x = relativeX(event);
    const t = clampTime(xToTime(x));
    setHoverSec(t);
    const drag = dragRef.current;
    if (!drag) {
      const rect = event.currentTarget.getBoundingClientRect();
      const y = event.clientY - rect.top;
      const nearStart = Math.abs(x - timeToX(selectionStart)) <= HANDLE_PX;
      const nearEnd = Math.abs(x - timeToX(selectionEnd)) <= HANDLE_PX;
      if (nearStart || nearEnd) applyCursor("ew-resize");
      else if (y < RULER_H) applyCursor("pointer");
      else applyCursor("crosshair");
      return;
    }

    if (drag.mode === "scrub") {
      const audio = audioRef.current;
      if (audio) audio.currentTime = t;
      return;
    }
    if (drag.mode === "pan") {
      const span = drag.viewEnd - drag.viewStart;
      const dt = t - drag.anchorSec;
      let start = drag.viewStart - dt;
      start = Math.max(0, Math.min(duration - span, start));
      setView([start, start + span]);
      return;
    }
    if (drag.mode === "start") {
      const nextStart = Math.min(Math.max(0, t), Math.max(0, selectionEnd - MIN_SELECTION));
      onSelectionChange(Math.round(nextStart * 1000), endMs);
      return;
    }
    if (drag.mode === "end") {
      const nextEnd = Math.max(Math.min(duration, t), selectionStart + MIN_SELECTION);
      onSelectionChange(startMs, Math.round(nextEnd * 1000));
      return;
    }
    if (drag.mode === "new") {
      const a = Math.min(drag.anchorSec, t);
      const b = Math.max(drag.anchorSec, t);
      const safeB = Math.max(b, a + MIN_SELECTION);
      onSelectionChange(Math.round(a * 1000), Math.round(safeB * 1000));
    }
  };

  const onPointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
    if (drag.mode === "new") {
      const x = relativeX(event);
      if (Math.abs(x - timeToX(drag.anchorSec)) < 4) {
        // A plain click only moves the playhead — the selection is preserved.
        const t = clampTime(drag.anchorSec);
        const audio = audioRef.current;
        if (audio) audio.currentTime = t;
      }
    }
  };

  const zoomAt = (x: number, factor: number) => {
    const anchor = clampTime(xToTime(x));
    const span = view[1] - view[0];
    const nextSpan = Math.min(duration, Math.max(0.25, span * factor));
    const ratio = (anchor - view[0]) / Math.max(1e-6, span);
    let start = anchor - ratio * nextSpan;
    start = Math.max(0, Math.min(Math.max(0, duration - nextSpan), start));
    if (nextSpan >= duration) setView([0, duration]);
    else setView([start, start + nextSpan]);
  };

  // Native, non-passive wheel listener so zooming never scrolls the page.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const handler = (event: WheelEvent) => {
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      zoomAtRef.current?.(event.clientX - rect.left, event.deltaY > 0 ? 1.25 : 0.8);
    };
    canvas.addEventListener("wheel", handler, { passive: false });
    return () => canvas.removeEventListener("wheel", handler);
  }, []);

  const zoomAtRef = useRef<((x: number, factor: number) => void) | null>(null);
  zoomAtRef.current = zoomAt;

  const zoom = (factor: number) => {
    const span = view[1] - view[0];
    const center = view[0] + span / 2;
    let nextSpan = Math.min(duration, Math.max(0.25, span * factor));
    let start = center - nextSpan / 2;
    start = Math.max(0, Math.min(Math.max(0, duration - nextSpan), start));
    if (nextSpan >= duration) setView([0, duration]);
    else setView([start, start + nextSpan]);
  };

  const zoomToSelection = () => {
    const pad = Math.max(0.5, (selectionEnd - selectionStart) * 0.25);
    const start = Math.max(0, selectionStart - pad);
    const end = Math.min(duration, selectionEnd + pad);
    if (end - start > 0.2) setView([start, end]);
  };

  return (
    <div ref={wrapRef} className="w-full select-none">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-slate-400">
        <button
          type="button"
          onClick={onTogglePlay}
          className="flex items-center gap-1.5 rounded-md bg-emerald-500/15 px-3 py-1.5 font-medium text-emerald-300 ring-1 ring-emerald-500/30 transition hover:bg-emerald-500/25"
        >
          {isPlaying ? "❙❙ Pause" : "▶ Play"}
        </button>
        <span className="rounded-md bg-slate-900 px-2 py-1 font-mono text-[11px] text-slate-300">
          <span ref={timeRef}>0:00.000</span>
          <span className="text-slate-600"> / {formatClock(duration)}</span>
        </span>
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => zoom(1 / 0.6)}
            className="rounded-md bg-slate-800/80 px-2 py-1 text-slate-300 ring-1 ring-slate-700 transition hover:bg-slate-700"
            title="Zoom out"
          >
            −
          </button>
          <button
            type="button"
            onClick={() => zoom(0.6)}
            className="rounded-md bg-slate-800/80 px-2 py-1 text-slate-300 ring-1 ring-slate-700 transition hover:bg-slate-700"
            title="Zoom in"
          >
            +
          </button>
          <button
            type="button"
            onClick={zoomToSelection}
            className="rounded-md bg-slate-800/80 px-2.5 py-1 text-slate-300 ring-1 ring-slate-700 transition hover:bg-slate-700"
          >
            Zoom to clip
          </button>
          <button
            type="button"
            onClick={() => setView([0, duration])}
            className="rounded-md bg-slate-800/80 px-2.5 py-1 text-slate-300 ring-1 ring-slate-700 transition hover:bg-slate-700"
          >
            Fit
          </button>
        </div>
      </div>

      <div className="relative overflow-hidden rounded-xl ring-1 ring-slate-700/70">
        <canvas
          ref={canvasRef}
          style={{ width: "100%", height: totalHeight, display: "block", cursor }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerLeave={() => setHoverSec(null)}
          onDoubleClick={onTogglePlay}
        />
        {analyzing && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-slate-950/70 text-xs text-slate-300">
            Analyzing waveform…
          </div>
        )}
        {!hasPeaks && !analyzing && (
          <div className="pointer-events-none absolute bottom-2 left-2 rounded bg-slate-950/80 px-2 py-1 text-[10px] text-slate-400">
            waveform preview unavailable — use the time fields below
          </div>
        )}
      </div>

      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500">
        <span>
          <b className="text-slate-400">Drag</b> to select
        </span>
        <span>
          <b className="text-slate-400">Drag handles</b> to trim
        </span>
        <span>
          <b className="text-slate-400">Click ruler</b> to seek
        </span>
        <span>
          <b className="text-slate-400">Scroll</b> to zoom
        </span>
        <span>
          <b className="text-slate-400">Shift+drag</b> to pan
        </span>
        <span>
          <b className="text-slate-400">Space</b> play/pause
        </span>
        <span>
          <b className="text-slate-400">[ / ]</b> set in/out at playhead
        </span>
      </div>
    </div>
  );
}
