import { desc } from "drizzle-orm";
import { db } from "@/db";
import { clips, tracks } from "@/db/schema";
import Studio from "@/components/Studio";
import { toTrackDTO, type TrackDTO } from "@/lib/dto";
import { reconcileStale } from "@/lib/jobs";
import { ensureDirs } from "@/lib/store";

export const dynamic = "force-dynamic";

export default async function Page() {
  let initialTracks: TrackDTO[] = [];
  try {
    ensureDirs();
    const [rows, clipRows] = await Promise.all([
      db.select().from(tracks).orderBy(desc(tracks.createdAt)).limit(50),
      db.select({ trackId: clips.trackId }).from(clips),
    ]);
    await reconcileStale(rows);
    const counts = new Map<number, number>();
    for (const clip of clipRows) {
      counts.set(clip.trackId, (counts.get(clip.trackId) ?? 0) + 1);
    }
    initialTracks = rows.map((row) => ({
      ...toTrackDTO(row, undefined, counts.get(row.id) ?? 0),
      log: [],
    }));
  } catch {
    initialTracks = [];
  }

  return (
    <div className="min-h-screen bg-slate-950">
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(60%_50%_at_50%_0%,rgba(16,185,129,0.10),transparent_70%)]" />
      <div className="relative">
        <Studio initialTracks={initialTracks} />
      </div>
    </div>
  );
}
