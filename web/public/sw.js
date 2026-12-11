// ElectronIx Cloud service worker (WEB-PLAN.md §6.3: an installable phone app).
//
// What it does, and — more important — what it never does:
//
// * The app shell (index.html) is fetched from the network first and kept as a
//   fallback, so the app opens on a shop floor with no signal and shows the
//   "cannot reach the server" sentence instead of the browser's error page. A
//   network answer always wins: a deploy reaches phones on their next open.
// * Built files under /assets/ have a content hash in their names, so a cached
//   copy can never be stale: served from the cache, fetched once.
// * /api/* is NEVER cached or touched. It carries a shop's programs and people,
//   and must always be live — an offline phone must not show yesterday's
//   "released" revision as current.
// * Other sites (the sign-in service, WhatsApp) are never touched.
//
// Change VERSION whenever this file's behaviour changes; old caches are deleted
// when the new worker takes over.

const VERSION = "1";
const SHELL = `ex-shell-${VERSION}`;
const ASSETS = `ex-assets-${VERSION}`;
const MAX_ASSETS = 80;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((c) => c.addAll(["/", "/manifest.webmanifest", "/icons/icon-192.png"]))
      // A first install takes over at once; an update waits for the page to say
      // so (the "new version" banner), so a screen is never swapped mid-task.
      .then(() => (self.registration.active ? undefined : self.skipWaiting())),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key !== SHELL && key !== ASSETS) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "skip-waiting") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname === "/healthz") return;

  if (req.mode === "navigate") {
    event.respondWith(shellNetworkFirst(req));
  } else if (url.pathname.startsWith("/assets/") || url.pathname.startsWith("/icons/")) {
    event.respondWith(cacheFirst(req));
  }
});

async function shellNetworkFirst(req) {
  const cache = await caches.open(SHELL);
  try {
    const res = await fetch(req);
    // Every app path answers with index.html (single-page app), stored as "/".
    if (res.ok && (res.headers.get("content-type") || "").includes("text/html")) {
      await cache.put("/", res.clone());
    }
    return res;
  } catch {
    return (await cache.match("/")) || Response.error();
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(ASSETS);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) {
    await cache.put(req, res.clone());
    // Keep the cache bounded: drop the oldest entries (keys are in insertion order).
    const keys = await cache.keys();
    for (const old of keys.slice(0, Math.max(0, keys.length - MAX_ASSETS))) await cache.delete(old);
  }
  return res;
}
