"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

/**
 * Receives a shared URL (Android share sheet → /share?url=…), enqueues the
 * processing job with the automatic pipeline and lands the user on the
 * main screen. The server de-duplicates repeated share intents for the same
 * video, so double-taps never create duplicate jobs.
 */
export default function ShareRedirect({ sharedUrl }: { sharedUrl: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/tracks", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ url: sharedUrl, auto: true }),
        });
        const data = (await res.json().catch(() => null)) as
          | { track?: { id?: number }; reused?: boolean; error?: string }
          | null;
        if (!res.ok || !data?.track?.id) {
          throw new Error(data?.error ?? "That link could not be processed.");
        }
        if (!cancelled) {
          router.replace(`/?track=${data.track.id}`);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "That link could not be processed.");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharedUrl]);

  if (error) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-slate-950 px-6 text-center text-slate-100">
        <h1 className="text-2xl font-semibold">Couldn&apos;t start the clipper</h1>
        <p className="mt-3 max-w-md text-slate-400">{error}</p>
        <Link href="/" className="mt-6 rounded-lg bg-emerald-500 px-5 py-2.5 font-medium text-slate-950 hover:bg-emerald-400">
          Open YT Clipper
        </Link>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-950 px-6 text-center text-slate-100">
      <div className="h-10 w-10 animate-spin rounded-full border-2 border-emerald-400 border-t-transparent" />
      <h1 className="mt-6 text-xl font-semibold">Link received</h1>
      <p className="mt-2 max-w-md truncate text-sm text-slate-400">{sharedUrl}</p>
      <p className="mt-1 text-sm text-slate-500">Starting download, clipping and Drive upload…</p>
    </div>
  );
}
