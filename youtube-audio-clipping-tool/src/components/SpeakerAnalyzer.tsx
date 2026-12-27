"use client";

import { useMemo, useRef, useState } from "react";
import { formatClock } from "@/lib/format";

type Segment = { speaker: string; start: number; end: number };
type Result = { speakers: string[]; segments: Segment[]; engine: string };

export default function SpeakerAnalyzer({ trackId, onClipsCreated }: { trackId: number; onClipsCreated: () => void }) {
  const [result, setResult] = useState<Result | null>(null);
  const [hosts, setHosts] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [message, setMessage] = useState("");
  const audioRef = useRef<HTMLAudioElement>(null);

  const localRanges = useMemo(() => {
    if (!result || hosts.length === 0) return [];
    const sorted = result.segments.filter((s) => !hosts.includes(s.speaker)).slice().sort((a, b) => a.start - b.start);
    const merged: Segment[] = [];
    for (const segment of sorted) {
      const previous = merged[merged.length - 1];
      if (previous && previous.speaker === segment.speaker && segment.start - previous.end <= 1.25) {
        previous.end = Math.max(previous.end, segment.end);
      } else merged.push({ ...segment });
    }
    return merged.filter((s) => s.end - s.start >= 1.0);
  }, [result, hosts]);

  async function analyze() {
    setBusy(true); setMessage("Loading the diarization model and analyzing audio. First run can take several minutes…");
    setResult(null); setHosts([]);
    try {
      const response = await fetch("/api/tracks/" + trackId + "/speakers", { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Speaker analysis failed.");
      setResult(data as Result);
      setMessage("Detected " + data.speakers.length + " distinct voice(s) across " + data.segments.length + " speech segments.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Speaker analysis failed."); }
    finally { setBusy(false); }
  }

  function preview(speaker: string) {
    const segment = result?.segments.find((item) => item.speaker === speaker);
    const audio = audioRef.current;
    if (!segment || !audio) return;
    const playSample = () => {
      audio.currentTime = Math.max(0, segment.start);
      void audio.play().catch(() => setMessage("Audio preview could not start."));
      const stopAt = Math.min(segment.end, segment.start + 8);
      const timer = window.setInterval(() => {
        if (!audio || audio.paused || audio.currentTime >= stopAt) {
          audio.pause();
          window.clearInterval(timer);
        }
      }, 100);
    };
    if (audio.readyState >= 1) playSample();
    else audio.addEventListener("loadedmetadata", playSample, { once: true });
  }

  async function createLocalClips() {
    if (hosts.length === 0 || !localRanges.length) return;
    setCreating(true); let created = 0;
    try {
      for (const range of localRanges.slice(0, 80)) {
        const response = await fetch("/api/clips", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ trackId, startMs: Math.round(range.start * 1000), endMs: Math.round(range.end * 1000), title: "Local " + range.speaker + " · " + formatClock(range.start, false), bitrateKbps: 192 }),
        });
        if (!response.ok) {
          const data = await response.json().catch(() => ({}));
          throw new Error(data.error || "Could not create clip at " + formatClock(range.start) + ".");
        }
        created += 1;
        setMessage("Creating local clips… " + created + "/" + Math.min(localRanges.length, 80));
      }
      setMessage("Created " + created + " local-speaker clips. Review them in the Clips library.");
      onClipsCreated();
    } catch (error) {
      setMessage("Created " + created + " clip(s) before stopping: " + (error instanceof Error ? error.message : "unknown error"));
      onClipsCreated();
    } finally { setCreating(false); }
  }

  return (
    <section className="mt-4 rounded-lg border border-emerald-500/25 bg-slate-950/70 p-4" data-pixel-panel="true">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h3 className="text-sm font-bold text-emerald-300">LOCALVOICE / SPEAKER DETECTION</h3><p className="mt-1 text-[11px] text-slate-500">Separate voices, mark one or more hosts, and keep the interviewees.</p></div>
        <button type="button" onClick={() => void analyze()} disabled={busy || creating} className="pixel-button bg-emerald-400 px-4 py-2 text-xs font-bold text-slate-950 disabled:opacity-50">{busy ? "Analyzing…" : result ? "Analyze again" : "Detect speakers"}</button>
      </div>
      <audio ref={audioRef} src={"/api/tracks/" + trackId + "/audio"} preload="metadata" className="hidden" />
      {message && <p className="mt-3 rounded border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-300">{message}</p>}
      {result && <>
        <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {result.speakers.map((speaker) => {
            const first = result.segments.find((s) => s.speaker === speaker);
            const count = result.segments.filter((s) => s.speaker === speaker).length;
            return <div key={speaker} className={"rounded border p-3 " + (hosts.includes(speaker) ? "border-orange-400/70 bg-orange-400/10" : "border-slate-800 bg-slate-900/70")}>
              <div className="flex items-center justify-between gap-2"><span className="font-mono text-xs font-bold text-slate-100">{speaker}</span>{hosts.includes(speaker) && <span className="text-[10px] font-bold text-orange-300">HOST / EXCLUDED</span>}</div>
              <p className="mt-1 text-[10px] text-slate-500">{count} speech segment(s)</p>
              {first && <button type="button" onClick={() => preview(speaker)} className="mt-2 text-[11px] text-emerald-300 underline underline-offset-2">▶ Listen from {formatClock(first.start)}</button>}
              <button type="button" onClick={() => setHosts((current) => current.includes(speaker) ? current.filter((item) => item !== speaker) : [...current, speaker])} className="mt-2 block rounded border border-slate-700 px-2 py-1 text-[10px] text-slate-300 hover:border-orange-400/60">{hosts.includes(speaker) ? "Unmark host" : "Mark as host"}</button>
            </div>;
          })}
        </div>
        {hosts.length > 0 && <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 pt-3"><p className="text-xs text-slate-400">{localRanges.length} local-speaker clip suggestion(s); {hosts.join(", ")} will be excluded.</p><button type="button" onClick={() => void createLocalClips()} disabled={creating || localRanges.length === 0} className="pixel-button bg-orange-300 px-4 py-2 text-xs font-bold text-slate-950 disabled:opacity-50">{creating ? "Creating clips…" : "Create " + localRanges.length + " local clips"}</button></div>}
        <p className="mt-3 text-[10px] leading-relaxed text-slate-500">Host selection is a human-confirmed label for this video. Diarization identifies voice turns; it does not know a person&apos;s job or role. Review clips before using them.</p>
      </>}
    </section>
  );
}
