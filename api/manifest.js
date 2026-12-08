// Jonge Kracht Live — manifest mét teamcode, zodat de app op het beginscherm van een iPhone
// meteen de juiste wedstrijd opent (en meldingen kan krijgen).
const CODE_RE = /^[A-Za-z0-9_-]{16,64}$/;

module.exports = function handler(req, res) {
  const t = String((req.query && req.query.t) || "");
  const start = CODE_RE.test(t) ? `/?t=${encodeURIComponent(t)}` : "/";
  res.setHeader("Content-Type", "application/manifest+json; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.status(200).send(JSON.stringify({
    id: "/",
    name: "Jonge Kracht Live",
    short_name: "JK Live",
    description: "Volg de wedstrijd van Jonge Kracht live: score, doelpunten, opstelling en wissels.",
    lang: "nl",
    start_url: start,
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#000000",
    theme_color: "#b91c1c",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }
    ]
  }));
};
