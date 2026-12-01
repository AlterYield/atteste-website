/**
 * Spending caps for Kami's two paid doors: typed answers (/api/chat) and voice
 * tokens (/api/voice). Shared across every function instance, unlike the old
 * in-memory window in chat.mjs (which stays as a cheap first brake).
 *
 * WHERE THE COUNTS LIVE — Netlify Blobs, and why:
 *  - It is the only store that already exists for this site. Functions get its
 *    credentials injected by Netlify itself, so there is no new secret for Charl
 *    to set, nothing to provision, and deploy previews work the same way.
 *  - Firestore in atteste-b6409 would need a service-account key copied into
 *    Netlify env. Upstash/Redis would be a new vendor and account. Cloudflare D1
 *    (what Kassie uses) does not reach Netlify Functions.
 *  - Blobs is eventually consistent by default, which is wrong for a counter, so
 *    every read here is `consistency: "strong"` and every write is a
 *    compare-and-swap (`onlyIfMatch` on the etag, `onlyIfNew` for a first write),
 *    retried a few times. Two instances racing on one key cannot both win, so a
 *    parallel burst cannot slip past the cap by under-counting.
 *
 * Count first, then decide: a refused request still counts. The visitor's IP is
 * hashed (SHA-256, salted) before it is used as a key, and the keys carry the
 * UTC day so a prune can drop whole days. ai-disclosure.html §1.3 says so.
 */

import { createHash } from "node:crypto";

export const CAPS = {
  // Typed: a curious visitor asks 5–10 things. 30 an hour is generous for a
  // person and useless for a script. The day cap bounds the bill (~$0.007 a
  // turn on Flash-Lite with the full pack ≈ $6 a day at the ceiling).
  chat: { perIp: 30, ipWindowS: 3600, perDay: 800 },
  // Voice: each token is a session of up to VOICE_SECONDS on the Live model,
  // which bills while it listens. Same numbers Kassie and Henry run with.
  voice: { perIp: 4, ipWindowS: 3600, perDay: 60 },
  // Voice transcript records posted back by the browser (see voice.mjs). Not a
  // spend door, but a write door, so it is capped too.
  vlog: { perIp: 60, ipWindowS: 3600, perDay: 2000 },
};

export const STORE_NAME = "kami-caps";
const KEEP_DAYS = 2;

export function hashIp(ip, salt) {
  return createHash("sha256").update(`${salt}:${ip}`).digest("hex").slice(0, 24);
}

export const dayOf = (nowMs) => new Date(nowMs).toISOString().slice(0, 10);

/**
 * Add one to a counter whose window restarts after `windowS`. Returns the new
 * count. Compare-and-swap, retried; throws if it never lands (the caller fails
 * closed on a throw).
 */
export async function bump(store, key, nowMs, windowS, tries = 6) {
  for (let i = 0; i < tries; i++) {
    const cur = await store.getWithMetadata(key, { type: "json", consistency: "strong" });
    let next;
    if (!cur || !cur.data) {
      next = { start: nowMs, n: 1 };
      const res = await store.setJSON(key, next, { onlyIfNew: true });
      if (res?.modified !== false) return next.n;
    } else {
      const fresh = nowMs - Number(cur.data.start || 0) >= windowS * 1000;
      next = fresh ? { start: nowMs, n: 1 } : { start: cur.data.start, n: Number(cur.data.n || 0) + 1 };
      const res = await store.setJSON(key, next, { onlyIfMatch: cur.etag });
      if (res?.modified !== false) return next.n;
    }
  }
  throw new Error("cap counter contended");
}

/** Drop whole days older than KEEP_DAYS. Best effort; never throws. */
export async function prune(store, nowMs) {
  try {
    const cutoff = dayOf(nowMs - KEEP_DAYS * 86400000);
    const { blobs } = await store.list();
    const old = blobs.filter((b) => (b.key.split("/")[1] || "9999") < cutoff);
    await Promise.all(old.slice(0, 200).map((b) => store.delete(b.key)));
    return old.length;
  } catch {
    return 0;
  }
}

/**
 * @returns {{ok:true} | {ok:false, reason:"ip"|"day"}}
 * Throws when the store is unreachable — callers must treat that as "closed".
 */
export async function takeCap(store, kind, ip, { salt = "atteste-kami", nowMs = Date.now(), random = Math.random } = {}) {
  const cap = CAPS[kind];
  if (!cap) throw new Error(`unknown cap ${kind}`);
  const day = dayOf(nowMs);
  const [ipN, dayN] = await Promise.all([
    bump(store, `${kind}/${day}/ip/${hashIp(ip, salt)}`, nowMs, cap.ipWindowS),
    bump(store, `${kind}/${day}/all`, nowMs, 86400),
  ]);
  if (random() < 0.02) await prune(store, nowMs);
  if (dayN > cap.perDay) return { ok: false, reason: "day" };
  if (ipN > cap.perIp) return { ok: false, reason: "ip" };
  return { ok: true };
}

/**
 * The Netlify Blobs store, or null when this runtime has none (plain `node`,
 * CI). Imported lazily so the no-key unit tests never need the package.
 */
export async function capStore() {
  try {
    const { getStore } = await import("@netlify/blobs");
    return getStore({ name: STORE_NAME, consistency: "strong" });
  } catch (err) {
    console.error("caps_store_unavailable", err?.message ?? err);
    return null;
  }
}
