import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { tracks } from "@/db/schema";
import { trackFile } from "@/lib/store";
import fs from "node:fs";

export const dynamic = "force-dynamic";
export const maxDuration = 900;
const execFileAsync = promisify(execFile);
type Ctx = { params: Promise<{ id: string }> };

/** Run local speaker diarization. Audio and model inference stay on this server. */
export async function POST(_request: Request, ctx: Ctx) {
  const { id: rawId } = await ctx.params;
  const id = Number(rawId);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return Response.json({ error: "Invalid track id." }, { status: 400 });
  }
  const rows = await db.select().from(tracks).where(eq(tracks.id, id)).limit(1);
  const track = rows[0];
  const audioReady =
    track &&
    ["ready", "completed", "transcribing", "diarizing", "clipping", "uploading"].includes(track.status);
  if (!track || !audioReady) {
    return Response.json({ error: "The track is not ready for analysis yet." }, { status: 409 });
  }
  const audioPath = trackFile(id);
  if (!fs.existsSync(audioPath)) {
    return Response.json({ error: "The source audio file is missing." }, { status: 404 });
  }
  if (!process.env.HF_TOKEN) {
    return Response.json({
      error: "LocalVoice is not configured yet. Install requirements-ai.txt, accept the pyannote Community-1 model terms on Hugging Face, and set HF_TOKEN in your local .env.local.",
      setupRequired: true,
    }, { status: 503 });
  }
  const python = process.env.PYTHON_BIN || (process.platform === "win32" ? "python" : "python3");
  const script = process.cwd() + "/scripts/analyze_speakers.py";
  try {
    const { stdout } = await execFileAsync(python, [script, audioPath], {
      cwd: process.cwd(), env: { ...process.env }, timeout: 14 * 60 * 1000,
      maxBuffer: 8 * 1024 * 1024, windowsHide: true,
    });
    const result = JSON.parse(stdout.trim()) as {
      speakers: string[];
      segments: Array<{ speaker: string; start: number; end: number }>;
    };
    if (!Array.isArray(result.speakers) || !Array.isArray(result.segments)) {
      throw new Error("The diarization worker returned an invalid response.");
    }
    return Response.json({ ...result, engine: "pyannote/speaker-diarization-community-1" });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Unknown worker error";
    const safeDetail = detail.includes("ENOENT")
      ? "Python was not found. Install Python and set PYTHON_BIN if the executable is not named python3."
      : detail.slice(0, 700);
    return Response.json({ error: safeDetail }, { status: 500 });
  }
}
