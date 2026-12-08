// Jonge Kracht Live — pushmeldingen versturen (Vercel serverless functie)
// Geen extra pakketten nodig: versleuteling (RFC 8291) en VAPID (RFC 8292) met de ingebouwde crypto van Node.
//
// Instellen in Vercel → Project → Settings → Environment Variables:
//   VAPID_PUBLIC_KEY   = (publieke sleutel, staat ook in index.html)
//   VAPID_PRIVATE_KEY  = (geheime sleutel, NOOIT in GitHub zetten)
//   VAPID_SUBJECT      = mailto:jouw@email.nl   (optioneel)
const crypto = require("crypto");

const DB_URL = "https://jongekrachtjo1102jm-default-rtdb.europe-west1.firebasedatabase.app";
const CODE_RE = /^[A-Za-z0-9_-]{16,64}$/;
const KINDS = new Set(["goal_home", "goal_away", "kickoff", "rust", "end_win", "end_draw", "end_loss", "test"]);

const b64u = (buf) => Buffer.from(buf).toString("base64url");
const unb64u = (s) => Buffer.from(String(s || ""), "base64url");
const hmac = (key, data) => crypto.createHmac("sha256", key).update(data).digest();

// ---------- payload versleutelen (aes128gcm) ----------
function encryptPayload(sub, payloadBuf) {
  const uaPublic = unb64u(sub.keys && sub.keys.p256dh);
  const authSecret = unb64u(sub.keys && sub.keys.auth);
  if (uaPublic.length !== 65 || authSecret.length < 16) throw new Error("bad subscription keys");

  const as = crypto.createECDH("prime256v1");
  as.generateKeys();
  const asPublic = as.getPublicKey();
  const ecdhSecret = as.computeSecret(uaPublic);

  const prkKey = hmac(authSecret, ecdhSecret);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic, Buffer.from([1])]);
  const ikm = hmac(prkKey, keyInfo);

  const salt = crypto.randomBytes(16);
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.concat([Buffer.from("Content-Encoding: aes128gcm\0"), Buffer.from([1])])).subarray(0, 16);
  const nonce = hmac(prk, Buffer.concat([Buffer.from("Content-Encoding: nonce\0"), Buffer.from([1])])).subarray(0, 12);

  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const ct = Buffer.concat([cipher.update(Buffer.concat([payloadBuf, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);

  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, ct]);
}

// ---------- VAPID (JWT met ES256) ----------
function vapidHeader(endpoint, pub, priv, subject) {
  const aud = new URL(endpoint).origin;
  const header = b64u(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const claims = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject }));
  const pubRaw = unb64u(pub);
  const key = crypto.createPrivateKey({
    format: "jwk",
    key: { kty: "EC", crv: "P-256", d: priv, x: b64u(pubRaw.subarray(1, 33)), y: b64u(pubRaw.subarray(33, 65)) }
  });
  const sig = crypto.sign("sha256", Buffer.from(`${header}.${claims}`), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${header}.${claims}.${b64u(sig)}, k=${pub}`;
}

async function sendOne(sub, payloadBuf, opts) {
  const body = encryptPayload(sub, payloadBuf);
  const res = await fetch(sub.endpoint, {
    method: "POST",
    headers: {
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: String(opts.ttl),
      Urgency: "high",
      Topic: opts.topic,
      Authorization: vapidHeader(sub.endpoint, opts.pub, opts.priv, opts.subject)
    },
    body
  });
  return res.status;
}

function clip(s, n) { return String(s == null ? "" : s).slice(0, n); }

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "GET") {
    res.status(200).json({ ok: true, ready: Boolean(process.env.VAPID_PRIVATE_KEY && process.env.VAPID_PUBLIC_KEY) });
    return;
  }
  if (req.method !== "POST") { res.status(405).json({ error: "method" }); return; }

  const pub = process.env.VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) { res.status(500).json({ error: "VAPID sleutels ontbreken in Vercel" }); return; }

  let b = req.body;
  if (typeof b === "string") { try { b = JSON.parse(b); } catch (e) { b = null; } }
  if (!b || !CODE_RE.test(String(b.code || ""))) { res.status(400).json({ error: "code" }); return; }
  const kind = KINDS.has(b.kind) ? b.kind : "test";

  const payload = Buffer.from(JSON.stringify({
    title: clip(b.title, 120),
    body: clip(b.body, 300),
    kind,
    tag: "jk-" + String(b.code).slice(0, 8),
    ts: Date.now()
  }));

  const base = `${DB_URL}/wedstrijden/${b.code}_push`;
  let subs = {};
  try {
    const r = await fetch(`${base}.json`);
    subs = (await r.json()) || {};
  } catch (e) { res.status(502).json({ error: "database" }); return; }

  const opts = {
    pub, priv,
    subject: process.env.VAPID_SUBJECT || "mailto:jongekrachtlive@example.com",
    ttl: kind.startsWith("goal") ? 900 : 3600,
    topic: "jk" + String(b.code).replace(/[^A-Za-z0-9]/g, "").slice(0, 20)
  };
  const except = String(b.except || "");
  let sent = 0, removed = 0, failed = 0;
  await Promise.all(Object.entries(subs).map(async ([id, sub]) => {
    if (!sub || !sub.endpoint || id === except) return;
    try {
      const status = await sendOne(sub, payload, opts);
      if (status === 404 || status === 410) {
        removed++;
        await fetch(`${base}/${encodeURIComponent(id)}.json`, { method: "DELETE" }).catch(() => {});
      } else if (status >= 200 && status < 300) sent++;
      else failed++;
    } catch (e) { failed++; }
  }));
  res.status(200).json({ sent, removed, failed });
};

module.exports.encryptPayload = encryptPayload;
module.exports.vapidHeader = vapidHeader;
