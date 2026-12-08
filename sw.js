// Jonge Kracht Live — snel openen, ook met slecht bereik, en pushmeldingen.
// De app zelf (index.html + scripts) wordt op de telefoon bewaard.
// De wedstrijdgegevens komen altijd live van Firebase en worden hier NIET bewaard.
const CACHE = "jk-live-v3";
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

  // Live wedstrijdgegevens en de server-functies nooit uit de cache
  if (url.hostname.includes("firebasedatabase.app") || url.hostname.includes("firebaseio.com")) return;
  if (url.origin === self.location.origin && url.pathname.startsWith("/api/")) return;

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

// ================= PUSHMELDINGEN =================
const IS_IOS = /iphone|ipad|ipod/i.test(self.navigator.userAgent) ||
  (/macintosh/i.test(self.navigator.userAgent) && "standalone" in self.navigator);

const LOOK = {
  goal_home: { image: "/push-goal.png", vibrate: [120, 60, 120, 60, 120, 60, 500], sticky: true },
  goal_away: { vibrate: [300, 120, 300] },
  kickoff:   { vibrate: [200, 100, 200] },
  rust:      { vibrate: [200] },
  end_win:   { image: "/push-win.png", vibrate: [120, 60, 120, 60, 120, 60, 700], sticky: true },
  end_draw:  { vibrate: [300, 150, 300] },
  end_loss:  { vibrate: [400] },
  test:      { image: "/push-goal.png", vibrate: [120, 60, 120, 60, 400] }
};

self.addEventListener("push", (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = { body: event.data ? event.data.text() : "" }; }
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const appOpen = wins.some((c) => c.visibilityState === "visible");
    // App staat open op het scherm: daar zie je de animatie al, dus geen dubbele melding.
    // (iPhone eist bij elke push een melding, daarom daar altijd tonen.)
    if (appOpen && !IS_IOS && d.kind !== "test") {
      wins.forEach((c) => c.postMessage({ type: "jk-push", data: d }));
      return;
    }
    const look = LOOK[d.kind] || {};
    // Elke melding is NIEUW (anders laat Android hem niet bovenin het scherm "poppen"),
    // daarna worden de oudere van deze wedstrijd weggehaald: er blijft er dus altijd maar één staan.
    const base = d.tag || "jk-live";
    const old = await self.registration.getNotifications().catch(() => []);
    await self.registration.showNotification(d.title || "Jonge Kracht Live", {
      body: d.body || "",
      tag: base + "-" + (d.ts || Date.now()),
      icon: "/icon-192.png",
      badge: "/push-badge.png",
      image: look.image,
      vibrate: look.vibrate || [200, 100, 200],
      requireInteraction: Boolean(look.sticky),
      timestamp: d.ts || Date.now(),
      data: { url: "/" },
      actions: [{ action: "open", title: "📺 Live volgen" }]
    });
    old.forEach((n) => { if (n.tag && (n.tag === base || n.tag.indexOf(base + "-") === 0)) n.close(); });
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of wins) {
      if ("focus" in c) { try { return await c.focus(); } catch (e) {} }
    }
    return self.clients.openWindow("/");
  })());
});
