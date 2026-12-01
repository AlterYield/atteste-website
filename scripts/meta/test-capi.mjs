#!/usr/bin/env node
// node --test scripts/meta/test-capi.mjs
// The Conversions API sender: payload shape, hashing, consent/flag/token gates,
// and the browser and server Lead sharing one event id. Only an injected fetch:
// nothing here can reach Meta.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createHash } from "node:crypto";
import { LEAD_FORMS, PIXEL_ID, GRAPH_VERSION, sendLead, buildEvent, blocked, sourceUrl, fbcFrom, normEmail, normPhone } from "./capi.mjs";
import handler from "../../netlify/functions/submission-created.mjs";

const ID = "3f2b8a4e-6c1d-4e7a-9b0f-2a5c8d7e1f00";
const NOW = Date.parse("2026-12-01T10:00:00Z");
const ON = { META_CAPI: "on", META_CAPI_TOKEN: "EAAtesttoken-not-real", META_CAPI_USER_DATA: "", META_CAPI_TEST_CODE: "" };
const sha = (s) => createHash("sha256").update(s).digest("hex");

// The shape Netlify posts to submission-created (payload.data holds the fields plus ip/user_agent/referrer).
function submission(data = {}, extra = {}) {
  return {
    form_name: "gallery-demo-request",
    created_at: "2026-12-01T09:59:58.000Z",
    data: {
      "form-name": "gallery-demo-request",
      name: "Sarah Example", gallery: "Example Gallery", email: "  Sarah@Example.COM ", message: "hello",
      meta_event_id: ID, meta_consent: "yes", meta_fbp: "fb.1.1764583198000.123456789", meta_fbc: "",
      ip: "198.51.100.7", user_agent: "Mozilla/5.0 Test", referrer: "https://atteste.art/galleries.html?utm_source=fb&fbclid=IwAR0abc#contact",
      ...data,
    },
    ...extra,
  };
}

function fakeFetch(status = 200, json = { events_received: 1 }) {
  const calls = [];
  const fn = async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); return { ok: status < 300, status, json: async () => json }; };
  fn.calls = calls;
  return fn;
}

test("payload shape: one website Lead, same id, clean URL, fixed label, no typed text", async () => {
  const f = fakeFetch();
  const r = await sendLead(submission(), ON, { fetchImpl: f, nowMs: NOW });
  assert.deepEqual(r, { sent: true });
  assert.equal(f.calls.length, 1);
  const { url, init, body } = f.calls[0];
  assert.equal(url, `https://graph.facebook.com/${GRAPH_VERSION}/${PIXEL_ID}/events?access_token=EAAtesttoken-not-real`);
  assert.equal(PIXEL_ID, "2040419150235877");
  assert.equal(init.method, "POST");
  assert.ok(init.signal, "has a timeout signal");
  assert.equal(body.test_event_code, undefined);
  assert.deepEqual(body.data, [{
    event_name: "Lead",
    event_time: Math.floor(Date.parse("2026-12-01T09:59:58Z") / 1000),
    event_id: ID,
    action_source: "website",
    event_source_url: "https://atteste.art/galleries.html",
    user_data: {
      client_user_agent: "Mozilla/5.0 Test",
      client_ip_address: "198.51.100.7",
      fbp: "fb.1.1764583198000.123456789",
      fbc: `fb.1.${Date.parse("2026-12-01T09:59:58Z")}.IwAR0abc`,
    },
    custom_data: { content_name: "gallery-demo" },
  }]);
  const raw = init.body;
  for (const typed of ["Sarah", "sarah@example.com", "Example Gallery", "hello"]) assert.ok(!raw.toLowerCase().includes(typed.toLowerCase()), `leaked ${typed}`);
});

test("em/ph only behind META_CAPI_USER_DATA=on, SHA-256 of the normalised value", async () => {
  assert.equal(normEmail("  Sarah@Example.COM "), "sarah@example.com");
  assert.equal(normPhone("+27 (82) 555-0101"), "27825550101");
  const off = buildEvent(submission({ phone: "+27 82 555 0101" }), ON, NOW);
  assert.equal(off.user_data.em, undefined);
  assert.equal(off.user_data.ph, undefined);
  const on = buildEvent(submission({ phone: "+27 82 555 0101" }), { ...ON, META_CAPI_USER_DATA: "on" }, NOW);
  assert.deepEqual(on.user_data.em, [sha("sarah@example.com")]);
  assert.deepEqual(on.user_data.ph, [sha("27825550101")]);
  assert.match(on.user_data.em[0], /^[0-9a-f]{64}$/);
});

test("nothing is sent without consent, flag, token, a lead form, an id or a user agent", async () => {
  const cases = [
    ["off", submission(), { ...ON, META_CAPI: "" }],
    ["off", submission(), { ...ON, META_CAPI: "true" }],
    ["no_token", submission(), { ...ON, META_CAPI_TOKEN: "" }],
    ["no_token", submission(), { ...ON, META_CAPI_TOKEN: "   " }],
    ["no_consent", submission({ meta_consent: "" }), ON],
    ["no_consent", submission({ meta_consent: "no" }), ON],
    ["no_event_id", submission({ meta_event_id: "" }), ON],
    ["no_event_id", submission({ meta_event_id: "<script>" }), ON],
    ["not_a_lead_form", submission({ "form-name": "other" }, { form_name: "other" }), ON],
    ["no_user_agent", submission({ user_agent: "" }), ON],
  ];
  for (const [reason, payload, env] of cases) {
    const f = fakeFetch();
    assert.deepEqual(await sendLead(payload, env, { fetchImpl: f, nowMs: NOW }), { sent: false, reason }, reason);
    assert.equal(f.calls.length, 0, `${reason}: fetched`);
  }
  assert.equal(blocked(submission(), ON), null);
});

test("never throws and never fails the submission: Meta error, network error, timeout", async () => {
  const bad = fakeFetch(400, { error: { code: 100, error_subcode: 2804003, message: "echo of the request" } });
  assert.deepEqual(await sendLead(submission(), ON, { fetchImpl: bad, nowMs: NOW }), { sent: false, reason: "http_error", status: 400 });
  const boom = async () => { throw new TypeError("fetch failed"); };
  assert.deepEqual(await sendLead(submission(), ON, { fetchImpl: boom, nowMs: NOW }), { sent: false, reason: "error" });
  const hang = (url, init) => new Promise((_, rej) => init.signal.addEventListener("abort", () => rej(init.signal.reason)));
  const t0 = Date.now();
  assert.deepEqual(await sendLead(submission(), ON, { fetchImpl: hang, nowMs: NOW, timeoutMs: 50 }), { sent: false, reason: "error" });
  assert.ok(Date.now() - t0 < 2000);
});

test("test_event_code passes through when META_CAPI_TEST_CODE is set", async () => {
  const f = fakeFetch();
  await sendLead(submission(), { ...ON, META_CAPI_TEST_CODE: "TEST12345" }, { fetchImpl: f, nowMs: NOW });
  assert.equal(f.calls[0].body.test_event_code, "TEST12345");
});

test("event_source_url: own site only, no query or hash; fbc only in Meta's format", () => {
  assert.equal(sourceUrl("https://www.atteste.art/artists.html?email=x@y.z#form"), "https://atteste.art/artists.html");
  assert.equal(sourceUrl("https://evil.example/galleries.html"), "https://atteste.art/");
  assert.equal(sourceUrl(""), "https://atteste.art/");
  assert.equal(fbcFrom("fb.1.1764583198000.AbC", "", NOW), "fb.1.1764583198000.AbC");
  assert.equal(fbcFrom("not-an-fbc", "https://atteste.art/?fbclid=Zz9", NOW), `fb.1.${NOW}.Zz9`);
  assert.equal(fbcFrom("", "https://atteste.art/", NOW), "");
  const e = buildEvent(submission({ meta_fbp: "x; drop table" }), ON, NOW);
  assert.equal(e.user_data.fbp, undefined);
});

test("labels match consent.js LEAD_FORMS exactly", () => {
  const src = fs.readFileSync(new URL("../../assets/js/consent.js", import.meta.url), "utf8");
  const block = src.slice(src.indexOf("var LEAD_FORMS = {"), src.indexOf("};", src.indexOf("var LEAD_FORMS = {")));
  const browser = Object.fromEntries([...block.matchAll(/'([a-z-]+)': \{ label: '([a-z-]+)'/g)].map((m) => [m[1], m[2]]));
  assert.deepEqual(browser, LEAD_FORMS);
});

test("browser and server Lead carry the same event_id (real consent.js, real function)", async () => {
  const src = fs.readFileSync(new URL("../../assets/js/consent.js", import.meta.url), "utf8");
  const storageKey = src.match(/var STORAGE_KEY = '([^']+)'/)[1];
  const session = new Map();
  // Minimal page: just enough DOM for consent.js to boot with a stored marketing yes.
  function run(fbEvents) {
    const submits = [];
    const el = () => ({ setAttribute() {}, appendChild() {}, querySelector: () => ({ addEventListener() {} }), parentNode: { insertBefore() {} } });
    const document = {
      readyState: "complete", cookie: "_fbp=fb.1.1764583198000.42",
      currentScript: { hasAttribute: () => false, getAttribute: (n) => (n === "data-fb-events" ? fbEvents : null) },
      head: { appendChild() {} }, body: { appendChild() {} }, createElement: el,
      createRange: () => ({ createContextualFragment: () => ({}) }), getElementById: () => ({}),
      getElementsByTagName: () => [el()], querySelectorAll: () => [],
      addEventListener: (t, fn) => { if (t === "submit") submits.push(fn); },
    };
    const window = { document, crypto: { randomUUID: () => ID } };
    const kv = (m) => ({ getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) });
    vm.runInNewContext(src, { window, document, location: { search: "" }, Date, JSON,
      localStorage: kv(new Map([[storageKey, JSON.stringify({ analytics: false, marketing: true })]])), sessionStorage: kv(session) });
    return { window, submits };
  }
  const inputs = Object.fromEntries(["form-name", "meta_event_id", "meta_consent", "meta_fbp", "meta_fbc"].map((n) => [n, { value: n === "form-name" ? "gallery-demo-request" : "" }]));
  const form = { querySelector: (sel) => inputs[sel.match(/name="([^"]+)"/)[1]] };
  run("ViewContent").submits.forEach((fn) => fn({ target: form }));
  const fields = Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, v.value]));

  const browser = JSON.parse(JSON.stringify(Array.from(run("Lead").window.fbq.queue).map((a) => Array.from(a)).find((a) => a[1] === "Lead")));

  const f = fakeFetch();
  const prev = { ...process.env };
  Object.assign(process.env, ON);
  const realFetch = globalThis.fetch;
  globalThis.fetch = f;
  try {
    const res = await handler(new Request("https://atteste.art/.netlify/functions/submission-created", {
      method: "POST", body: JSON.stringify({ payload: submission(fields) }),
    }));
    assert.equal(res.status, 200);
  } finally {
    globalThis.fetch = realFetch;
    for (const k of Object.keys(ON)) if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k];
  }
  const server = f.calls[0].body.data[0];
  assert.deepEqual(browser, ["track", "Lead", { content_name: "gallery-demo" }, { eventID: ID }]);
  assert.equal(server.event_name, "Lead");
  assert.equal(server.event_id, browser[3].eventID);
  assert.equal(server.user_data.fbp, "fb.1.1764583198000.42");
});

test("the function answers 200 on garbage and with sending off", async () => {
  const res = await handler(new Request("https://x/", { method: "POST", body: "not json" }));
  assert.equal(res.status, 200);
});
