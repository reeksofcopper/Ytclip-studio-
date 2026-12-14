import { toolStatus } from "@/lib/bin";
import { ensureDirs } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET() {
  ensureDirs();
  const status = await toolStatus();
  const allOk = status.ytDlp.ok && status.ffmpeg.ok && status.ffprobe.ok;
  return Response.json({ ...status, allOk });
}
