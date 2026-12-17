/**
 * KZZI M HUB Web — Offline-capable PWA Service Worker
 *
 * Strategy: Network-first with cache fallback for same-origin static assets.
 * Local API endpoints (`/api/*`) always bypass the cache.
 */

const CACHE_NAME = "kzzi-mhub-k68-v2";
const PRECACHE_URLS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./src/styles/main.css",
  "./src/app.js",
  "./src/data/index.js",
  "./src/data/devices.js",
  "./src/data/layouts.js",
  "./src/data/i18n.js",
  "./src/data/keyActionsCatalog.js",
  "./src/protocol/index.js",
  "./src/protocol/constants.js",
  "./src/protocol/actions.js",
  "./src/protocol/macro.js",
  "./src/protocol/lighting.js",
  "./src/protocol/dct.js",
  "./src/protocol/transport.js",
  "./src/protocol/virtualDevice.js",
  "./src/protocol/client.js",
  "./src/ui/i18nHelper.js",
  "./src/ui/keyboardCanvas.js",
  "./src/ui/keymapPanel.js",
  "./src/ui/lightingPanel.js",
  "./src/ui/macroPanel.js",
  "./src/ui/settingsPanel.js",
  "./src/ui/protocolInspector.js",
  "./src/ui/protocolBridge.js",
  "./src/ui/snapshotStore.js",
  "./assets/icons/brand-mark.png",
  "./assets/icons/icon-192.png",
  "./assets/icons/icon-512.png",
  "./assets/icons/nav-keymap.png",
  "./assets/icons/nav-lighting.png",
  "./assets/icons/nav-macro.png",
  "./assets/icons/nav-settings.png",
  "./assets/icons/cat-media.png",
  "./assets/icons/cat-mouse.png",
  "./assets/icons/cat-control.png",
  "./assets/icons/set-sleep.png",
  "./assets/icons/set-tap.png",
  "./assets/icons/set-backup.png",
  "./assets/icons/set-os.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok && res.type === "basic") {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || caches.match("./index.html")))
  );
});
