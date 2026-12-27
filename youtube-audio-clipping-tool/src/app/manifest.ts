import type { MetadataRoute } from "next";

/**
 * PWA manifest. The `share_target` entry is what makes "YT Clipper" appear in
 * Android's share sheet once the app is installed on the home screen — sharing
 * a YouTube link from the YouTube app opens /share with the URL attached.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "YT Clipper",
    short_name: "YT Clipper",
    description:
      "Share a YouTube video to YT Clipper — it downloads the audio, cuts clips and uploads them to Google Drive automatically.",
    start_url: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#020617",
    theme_color: "#020617",
    lang: "en",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    share_target: {
      action: "/share",
      method: "GET",
      params: { title: "title", text: "text", url: "url" },
    },
  } as MetadataRoute.Manifest;
}
