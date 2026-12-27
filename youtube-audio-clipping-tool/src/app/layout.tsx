import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import ServiceWorkerRegistrar from "@/components/ServiceWorkerRegistrar";

export const metadata: Metadata = {
  title: "YT Clipper — share a YouTube link, get MP3 clips on Google Drive",
  description:
    "YT Clipper downloads the audio from a YouTube link, cuts precise MP3 clips and uploads them to your Google Drive — straight from the Android share sheet.",
  applicationName: "YT Clipper",
  appleWebApp: { capable: true, title: "YT Clipper", statusBarStyle: "black-translucent" },
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  themeColor: "#020617",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-slate-950 text-slate-100 antialiased">
        <ServiceWorkerRegistrar />
        {children}
      </body>
    </html>
  );
}
