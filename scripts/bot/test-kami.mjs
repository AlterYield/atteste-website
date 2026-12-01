#!/usr/bin/env node
/**
 * Kami's no-key unit tests: same-origin, fail-closed, caps (including a race),
 * the voice token body, the voice transcript record, the reply tidy, the
 * prompt, the panel's fixed lines and note, the WhatsApp switch, and the
 * headers the browser needs. No network, no key, no Netlify.
 *
 *   node scripts/bot/test-kami.mjs
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { takeCap, bump, prune, hashIp, CAPS, dayOf } from "./lib/caps.mjs";
import { gate, originAllowed, FIXED as SERVER_FIXED } from "./lib/gate.mjs";
import { tokenBody, mintVoiceToken, VOICE_SECONDS, VOICE_MODEL } from "./lib/live.mjs";
import { tidy } from "./lib/tidy.mjs";
import { buildSystemPrompt, buildVoicePrompt, KAMI } from "./lib/prompt.mjs";
import { selectChunks } from "./lib/knowledge.mjs";
import pack from "./knowledge.json" with { type: "json" };

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const read = (p) => readFileSync(ROOT + p, "utf8");

// ── a Netlify Blobs stand-in with real etag semantics and async gaps ─────────
function fakeStore({ failGet = false } = {}) {
  const data = new Map();
  let tag = 0;
  const tick = () => new Promise((r) => setTimeout(r, Math.random() * 3));
  return {
    data,
    async getWithMetadata(key) {
      await tick();
      if (failGet) throw new Error("blobs down");
      const v = data.get(key);
      return v ? { data: JSON.parse(v.body), etag: v.etag, metadata: {} } : null;
    },
    async setJSON(key, value, opts = {}) {
      await tick();
      const cur = data.get(key);
      if (opts.onlyIfNew && cur) return { modified: false };
      if (opts.onlyIfMatch && (!cur || cur.etag !== opts.onlyIfMatch)) return { modified: false };
      const etag = `e${++tag}`;
      data.set(key, { body: JSON.stringify(value), etag });
      return { modified: true, etag };
    },
    async list() { return { blobs: [...data.keys()].map((key) => ({ key, etag: data.get(key).etag })), directories: [] }; },
    async delete(key) { data.delete(key); },
  };
}

function req({ method = "POST", origin = "https://atteste.art", site = "same-origin", body = { action: "token" }, ip = "198.51.100.7" } = {}) {
  const headers = { "content-type": "application/json", "x-nf-client-connection-ip": ip };
  if (origin) headers.origin = origin;
  if (site) headers["sec-fetch-site"] = site;
  return new Request("https://atteste.art/api/voice", { method, headers, ...(method === "POST" ? { body: JSON.stringify(body) } : {}) });
}

function withEnv(env, fn) {
  const saved = {};
  for (const k of Object.keys(env)) { saved[k] = process.env[k]; if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k]; }
  return Promise.resolve(fn()).finally(() => {
    for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  });
}
const KEYED = { GEMINI_API_KEY: "test-key-not-real", SITE_CHAT_ENABLED: undefined };

// ── same origin ─────────────────────────────────────────────────────────────
test("origin allowlist: ours and our previews yes, anyone else no", () => {
  assert.ok(originAllowed("https://atteste.art"));
  assert.ok(originAllowed("https://deploy-preview-60--atteste-website.netlify.app"));
  assert.ok(originAllowed("http://localhost:8888"));
  assert.ok(!originAllowed("https://evil.example"));
  assert.ok(!originAllowed("https://x--other-site.netlify.app"));
  assert.ok(!originAllowed("https://atteste.art.evil.example"));
});

test("gate refuses cross-site, wrong method, kill switch, no key, no store", async () => {
  await withEnv(KEYED, async () => {
    const store = fakeStore();
    assert.equal((await gate(req({ origin: "https://evil.example" }), {}, "voice", { store })).stop.status, 403);
    assert.equal((await gate(req({ origin: null, site: "cross-site" }), {}, "voice", { store })).stop.status, 403);
    assert.equal((await gate(req({ method: "GET" }), {}, "voice", { store })).stop.status, 405);
  });
  await withEnv({ ...KEYED, SITE_CHAT_ENABLED: "false" }, async () => {
    const r = (await gate(req(), {}, "voice", { store: fakeStore() })).stop;
    assert.equal(r.status, 503);
    assert.equal((await r.json()).fixed, "offline");
  });
  await withEnv({ GEMINI_API_KEY: undefined }, async () => {
    const r = (await gate(req(), {}, "voice", { store: fakeStore() })).stop;
    assert.equal(r.status, 503);
    const b = await r.json();
    assert.equal(b.fixed, "unavailable");
    assert.match(b.reply, /help\/contact/, "a refusal always carries a way to a person");
  });
  await withEnv(KEYED, async () => {
    assert.equal((await gate(req(), {}, "voice", { store: null })).stop.status, 503, "no counter store: closed");
    assert.equal((await gate(req(), {}, "voice", { store: fakeStore({ failGet: true }) })).stop.status, 503, "store error: closed");
    assert.equal((await gate(req(), {}, "voice", { store: fakeStore() })).stop, undefined, "all good: open");
  });
});

// ── caps ────────────────────────────────────────────────────────────────────
test("voice cap: 4 per visitor per hour, then a friendly 429; refusals still count", async () => {
  await withEnv(KEYED, async () => {
    const store = fakeStore();
    const now = Date.parse("2026-11-29T10:00:00Z");
    const codes = [];
    for (let i = 0; i < 6; i++) {
      const { stop } = await gate(req(), {}, "voice", { store, nowMs: now + i * 1000 });
      codes.push(stop ? stop.status : 200);
    }
    assert.deepEqual(codes, [200, 200, 200, 200, 429, 429]);
    const ipKey = [...store.data.keys()].find((k) => k.includes("/ip/"));
    assert.equal(JSON.parse(store.data.get(ipKey).body).n, 6, "count first, then refuse");
    // another visitor is unaffected; the same visitor is fine an hour later
    assert.equal((await gate(req({ ip: "203.0.113.9" }), {}, "voice", { store, nowMs: now })).stop, undefined);
    assert.equal((await gate(req(), {}, "voice", { store, nowMs: now + 3601_000 })).stop, undefined);
  });
});

test("site-wide day cap trips across many visitors", async () => {
  const store = fakeStore();
  const now = Date.parse("2026-11-29T10:00:00Z");
  let refused = 0;
  for (let i = 0; i < CAPS.voice.perDay + 3; i++) {
    const r = await takeCap(store, "voice", `10.0.${i >> 8}.${i & 255}`, { nowMs: now, random: () => 1 });
    if (!r.ok) { refused++; assert.equal(r.reason, "day"); }
  }
  assert.equal(refused, 3);
});

test("a parallel burst cannot under-count (compare-and-swap)", async () => {
  const store = fakeStore();
  const now = Date.now();
  const results = await Promise.all(Array.from({ length: 25 }, () => bump(store, "voice/x/all", now, 86400, 60)));
  assert.deepEqual([...results].sort((a, b) => a - b), Array.from({ length: 25 }, (_, i) => i + 1));
});

test("the stored key never holds the raw IP, and old days are pruned", async () => {
  const store = fakeStore();
  const now = Date.parse("2026-11-29T10:00:00Z");
  await takeCap(store, "chat", "198.51.100.7", { nowMs: now - 3 * 86400000, random: () => 1 });
  await takeCap(store, "chat", "198.51.100.7", { nowMs: now, random: () => 1 });
  for (const k of store.data.keys()) assert.ok(!k.includes("198.51.100.7"), k);
  assert.equal(hashIp("198.51.100.7", "s").length, 24);
  const removed = await prune(store, now);
  assert.equal(removed, 2);
  assert.ok([...store.data.keys()].every((k) => k.includes(dayOf(now))));
});

// ── voice token ─────────────────────────────────────────────────────────────
test("token body: one use, setup directly under bidiGenerateContentSetup, Kami locked in", () => {
  const now = Date.parse("2026-11-29T10:00:00Z");
  const b = tokenBody({ system: "SYSTEM TEXT", nowMs: now });
  assert.equal(b.uses, 1);
  assert.ok(!("setup" in b.bidiGenerateContentSetup), "a nested {setup} returns 400");
  assert.equal(b.bidiGenerateContentSetup.model, `models/${VOICE_MODEL}`);
  assert.equal(b.bidiGenerateContentSetup.systemInstruction.parts[0].text, "SYSTEM TEXT");
  assert.deepEqual(b.bidiGenerateContentSetup.generationConfig.responseModalities, ["AUDIO"]);
  assert.ok(b.bidiGenerateContentSetup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName);
  assert.equal(Date.parse(b.expireTime) - now, (VOICE_SECONDS + 30) * 1000);
  assert.equal(Date.parse(b.newSessionExpireTime) - now, 60_000);
});

test("mint sends the key in a header, never the URL, and returns only the token name", async () => {
  let seen;
  const fetchImpl = async (url, init) => { seen = { url, init }; return new Response(JSON.stringify({ name: "auth_tokens/abc" })); };
  const t = await mintVoiceToken({ key: "SECRET", system: "S", fetchImpl });
  assert.equal(t, "auth_tokens/abc");
  assert.ok(!seen.url.includes("SECRET"));
  assert.equal(seen.init.headers["x-goog-api-key"], "SECRET");
  await assert.rejects(mintVoiceToken({ key: "k", system: "S", fetchImpl: async () => new Response("no", { status: 403 }) }));
});

test("voice endpoint: token on success, friendly 502 on provider failure, no key in the reply", async () => {
  const { default: handler } = await import("../../netlify/functions/voice.mjs");
  await withEnv(KEYED, async () => {
    const ok = await handler(req(), {}, { store: fakeStore(), fetchImpl: async () => new Response(JSON.stringify({ name: "auth_tokens/xyz" })) });
    const body = await ok.json();
    assert.equal(ok.status, 200);
    assert.equal(body.token, "auth_tokens/xyz");
    assert.equal(body.seconds, VOICE_SECONDS);
    assert.ok(!JSON.stringify(body).includes("test-key-not-real"));
    const bad = await handler(req(), {}, { store: fakeStore(), fetchImpl: async () => new Response("x", { status: 500 }) });
    assert.equal(bad.status, 502);
    assert.equal((await bad.json()).fixed, "unavailable");
  });
});

test("voice transcript record: redacted, marked voice, capped separately, never audio", async () => {
  const { default: handler } = await import("../../netlify/functions/voice.mjs");
  const logged = [];
  const orig = console.log;
  console.log = (line) => logged.push(line);
  try {
    await withEnv({ ...KEYED, SITE_CHAT_LOG_WEBHOOK: undefined }, async () => {
      const store = fakeStore();
      const r = await handler(req({ body: { action: "log", q: "my email is jo@example.com and cell 082 555 0134", a: "Sure.", cid: "abc123", page: "/galleries", turn: 2 } }), {}, { store });
      assert.equal(r.status, 200);
      assert.ok([...store.data.keys()].some((k) => k.startsWith("vlog/")), "uses the vlog cap, not the voice-token cap");
      assert.ok(![...store.data.keys()].some((k) => k.startsWith("voice/")));
    });
  } finally { console.log = orig; }
  const rec = JSON.parse(logged.find((l) => String(l).includes('"evt":"voice"')));
  assert.equal(rec.evt, "voice");
  assert.ok(!rec.q.includes("jo@example.com") && rec.q.includes("[email]"));
  assert.ok(rec.q.includes("[phone]"));
  assert.equal(rec.page, "/galleries");
  assert.ok(!("audio" in rec));
});

// ── typed reply tidy ────────────────────────────────────────────────────────
test("tidy strips markdown and dashes, keeps the words and our links", () => {
  assert.equal(tidy("**Collector** is $9.99 — a month."), "Collector is $9.99, a month.");
  assert.equal(tidy("## Plans\n- Studio\n- Professional"), "Plans\nStudio\nProfessional");
  assert.equal(tidy("Ages 5–10 work"), "Ages 5 to 10 work");
  assert.equal(tidy("See [contact](https://atteste.art/help/contact)."), "See contact (https://atteste.art/help/contact).");
  assert.equal(tidy("Use `the app`, *really*."), "Use the app, really.");
});

// ── prompt ──────────────────────────────────────────────────────────────────
test("Kami's character is in both prompts; the guard rails outrank it", () => {
  const typed = buildSystemPrompt(pack);
  const voice = buildVoicePrompt(pack, selectChunks);
  for (const p of [typed, voice]) {
    assert.ok(p.startsWith(KAMI));
    assert.match(p, /NEVER mocks working artists/);
    assert.match(p, /never bought, sold, owned, collected/);
    assert.match(p, /say plainly that you are\s+an AI/);
    assert.match(p, /NEVER CLAIM/);
    assert.match(p, /HARD REFUSALS/);
    assert.match(p, /LEDGER FACTS/);
  }
  assert.match(typed, /Sources: https:\/\/atteste\.art/);
  assert.ok(!/Sources:/.test(voice), "voice says no URL list");
  assert.match(voice, /SPEAKING/);
  assert.match(voice, /SOURCE MATERIAL/);
  assert.match(voice, /Attesté as "ah-tess-TAY"/, "voice says the name the same way every time");
  assert.ok(!/ah-tess-TAY/.test(typed), "the typed bot never prints the respelling");
});

// ── the panel ───────────────────────────────────────────────────────────────
test("panel fixed lines equal the server's; links only to our own site", async () => {
  globalThis.sessionStorage ??= { getItem: () => null, setItem: () => {} };
  const kami = await import("../../assets/kami/kami.js");
  assert.deepEqual(kami.FIXED, SERVER_FIXED);
  const segs = kami.segments("Ask at https://atteste.art/help/contact. Or https://evil.example/x or galleries@atteste.art!");
  const links = segs.filter((s) => s.href).map((s) => s.href);
  assert.deepEqual(links, ["https://atteste.art/help/contact", "mailto:galleries@atteste.art"]);
  assert.equal(segs.map((s) => s.text).join(""), "Ask at atteste.art/help/contact. Or https://evil.example/x or galleries@atteste.art!");
  assert.ok(!/<script/i.test(segs.map((s) => s.text).join("")));
  assert.deepEqual(kami.segments("<img src=x onerror=alert(1)>").map((s) => s.href), [undefined], "markup stays text");
});

test("panel note and the notice say the same thing", async () => {
  const kami = await import("../../assets/kami/kami.js");
  const notice = read("ai-disclosure.html");
  assert.match(notice, /id="website-assistant"/, "the panel's Privacy link has a target");
  assert.match(kami.NOTE, /is an AI/);
  assert.match(kami.NOTE, /goes to Google/);
  assert.match(kami.NOTE, /never your voice recording/);
  assert.match(notice, /never receives or keeps the audio/);
  assert.match(notice, /typed and spoken alike/);
  assert.match(notice, /hash of your IP address/);
  assert.match(notice, /three minutes/);
  // Kami answers "do you record me?" from the same facts, about this panel.
  assert.match(KAMI, /never receives or keeps the\s+audio/);
  assert.match(KAMI, /typed and spoken\s+alike/);
  assert.match(KAMI, /three minutes/);
  assert.match(KAMI, /180 days/);
  assert.match(notice, /180 days/);
  assert.match(KAMI, /ai-disclosure#website-assistant/);
});

// ── WhatsApp switch ─────────────────────────────────────────────────────────
test("WhatsApp is off, and can only be switched on with Attesté's own number and a notice", () => {
  const w = read("assets/js/chat-widget.js");
  const m = w.match(/var WHATSAPP = \{ NUMBER: '([^']*)'/);
  assert.ok(m, "WHATSAPP.NUMBER config present");
  const n = m[1];
  const ALTER_DEMO = "27607990753"; // +27 60 799 0753, the Alter demo line: never Attesté's
  assert.notEqual(n.replace(/\D/g, ""), ALTER_DEMO);
  if (n) {
    assert.match(n, /^[1-9][0-9]{7,14}$/);
    assert.match(read("ai-disclosure.html"), /id="whatsapp"/, "switching WhatsApp on needs the notice paragraph");
  }
  // the official glyph, unmodified (Simple Icons "whatsapp")
  assert.match(w, /var WHATSAPP_PATH = 'M17\.472 14\.382c-\.297-\.149-1\.758-\.867-2\.03-\.967/);
});

// ── what the browser needs ──────────────────────────────────────────────────
test("headers allow our mic and Google's socket, and nothing else new", () => {
  const h = read("_headers");
  assert.match(h, /Permissions-Policy: camera=\(\), microphone=\(self\), geolocation=\(\)/);
  // Kami's GLB embeds its paint texture; three.js decodes embedded images via
  // blob: URLs the page itself creates (img-src for <img>, connect-src for the
  // createImageBitmap fetch). Nothing else gains blob:.
  assert.match(h, /img-src 'self' data: blob: /);
  assert.match(h, /connect-src 'self' blob: wss:\/\/generativelanguage\.googleapis\.com /);
  assert.ok(!/(script-src|frame-src|worker-src)[^;]*blob:/.test(h), "no blob: scripts, frames or workers");
  // model-viewer instantiates its meshopt decoder (WebAssembly) at load. This
  // allows compiling WebAssembly only; JS eval() stays blocked.
  assert.match(h, /script-src 'self' 'wasm-unsafe-eval' /);
  assert.ok(!/'unsafe-eval'/.test(h));
  const r = read("_redirects");
  assert.match(r, /^\/api\/voice\s+\/\.netlify\/functions\/voice\s+200$/m);
  assert.match(r, /^\/node_modules\/\*\s+\/404\.html\s+404!$/m);
});

test("no API key or key header in anything the browser loads", () => {
  for (const f of ["assets/js/chat-widget.js", "assets/kami/kami.js", "assets/kami/mic-worklet.js"]) {
    const s = read(f);
    assert.ok(!/x-goog-api-key|GEMINI_API_KEY|AIza[0-9A-Za-z_-]{20,}/.test(s), f);
  }
});

test("panel colours meet WCAG AA", () => {
  const lum = (hex) => {
    const c = hex.match(/\w\w/g).map((x) => parseInt(x, 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const pairs = [["1A1A2E", "FAF8F5"], ["1A1A2E", "FFFFFF"], ["5A5A6E", "FAF8F5"], ["5A5A6E", "FFFFFF"], ["7A5C26", "FFFFFF"], ["1A1A2E", "C9A96E"], ["C9A96E", "1A1A2E"], ["FAF8F5", "1A1A2E"]];
  for (const [fg, bg] of pairs) assert.ok(ratio(fg, bg) >= 4.5, `${fg} on ${bg}: ${ratio(fg, bg).toFixed(2)}`);
});
