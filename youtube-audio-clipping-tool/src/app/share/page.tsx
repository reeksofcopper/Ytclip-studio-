import type { Metadata } from "next";
import Link from "next/link";
import ShareRedirect from "./ShareRedirect";

export const metadata: Metadata = {
  title: "YT Clipper — Receiving shared link…",
  robots: { index: false },
};

export const dynamic = "force-dynamic";

type SearchParams = Promise<{ title?: string; text?: string; url?: string }>;

/** Extract the first http(s) URL from a shared payload (YouTube shares URLs inside the text). */
export function extractUrl(...candidates: Array<string | undefined>): string | null {
  for (const candidate of candidates) {
    if (!candidate) continue;
    const match = /https?:\/\/[^\s"'<>)\]]+/i.exec(candidate);
    if (match) {
      return match[0].replace(/[.,;:!?}]+$/, "");
    }
  }
  return null;
}

export default async function SharePage({ searchParams }: { searchParams: SearchParams }) {
  const { title, text, url } = await searchParams;
  const resolved = extractUrl(url, text, title);

  if (!resolved) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-slate-950 px-6 text-center text-slate-100">
        <h1 className="text-2xl font-semibold">Nothing to clip</h1>
        <p className="mt-3 max-w-md text-slate-400">
          No link was attached to the share. Open YouTube, tap Share → YT Clipper, or paste a link on the main screen.
        </p>
        <Link href="/" className="mt-6 rounded-lg bg-emerald-500 px-5 py-2.5 font-medium text-slate-950 hover:bg-emerald-400">
          Open YT Clipper
        </Link>
      </div>
    );
  }

  return <ShareRedirect sharedUrl={resolved} />;
}
