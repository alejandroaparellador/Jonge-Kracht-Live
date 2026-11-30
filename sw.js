// Jonge Kracht Live — snel openen, ook met slecht bereik.
// De app zelf (index.html + scripts) wordt op de telefoon bewaard.
// De wedstrijdgegevens komen altijd live van Firebase en worden hier NIET bewaard.
const CACHE = "jk-live-v1";
const NETWORK_TIMEOUT_MS = 3500;

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE).then((c) => c.add("/")).catch(() => {}));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Live wedstrijdgegevens nooit uit de cache
  if (url.hostname.includes("firebasedatabase.app") || url.hostname.includes("firebaseio.com")) return;

  // De pagina zelf: eerst internet (nieuwste versie), na 3,5 s of zonder bereik de bewaarde versie
  if (req.mode === "navigate") {
    event.respondWith(networkFirst(req));
    return;
  }

  // Vaste bestanden (Firebase-scripts, confetti, QR, plaatjes): bewaarde versie, anders downloaden
  if (url.origin === self.location.origin || url.hostname === "www.gstatic.com" || url.hostname === "cdn.jsdelivr.net") {
    event.respondWith(cacheFirst(req));
  }
});

async function networkFirst(req) {
  const cache = await caches.open(CACHE);
  const fromNetwork = fetch(req).then((res) => {
    if (res && res.ok) cache.put("/", res.clone());
    return res;
  });
  fromNetwork.catch(() => {});
  const timeout = new Promise((resolve) => setTimeout(resolve, NETWORK_TIMEOUT_MS, null));
  try {
    const first = await Promise.race([fromNetwork, timeout]);
    if (first) return first;
    const cached = await cache.match("/");
    return cached || fromNetwork;
  } catch (e) {
    const cached = await cache.match("/");
    if (cached) return cached;
    throw e;
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(req);
  if (cached) return cached;
  const res = await fetch(req);
  if (res && (res.ok || res.type === "opaque")) cache.put(req, res.clone());
  return res;
}
