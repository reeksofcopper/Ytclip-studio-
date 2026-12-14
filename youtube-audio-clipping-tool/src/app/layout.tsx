import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "YTClip Studio — YouTube audio → MP3 clip cutter",
  description:
    "Download audio from a YouTube link, convert it to MP3 and cut the exact section you need on a waveform editor.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-slate-950 text-slate-100 antialiased">{children}</body>
    </html>
  );
}
