/* YT Clipper service worker — network passthrough.
 * Exists so the app is installable as a PWA (required for the Android share
 * target). No responses are cached, so the app always talks to the live server.
 */
self.addEventListener("install", (event) => {
  self.skipWaiting();
});
self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});
self.addEventListener("fetch", (event) => {
  // Intentionally do nothing: the browser falls back to the network.
});
