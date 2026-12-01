// Meta Conversions API for atteste.art: the server copy of the browser Lead.
//
// Called by netlify/functions/submission-created.mjs, which Netlify runs (signed,
// not publicly callable) for every VERIFIED Netlify Forms submission, so a spam or
// honeypot-rejected submission never becomes a Lead.
//
// Sent only when ALL of these hold, otherwise nothing leaves the function:
//   - META_CAPI=on and META_CAPI_TOKEN is set (Netlify env, Functions scope),
//   - the form is one of LEAD_FORMS,
//   - the visitor had said yes to marketing cookies when they submitted
//     (consent.js fills meta_consent=yes and meta_event_id only then),
//   - the event id is well formed: the same id the browser Lead carries, so Meta
//     counts the pair once.
//
// What goes to Meta: event name, time and id, the page URL without query or hash,
// the fixed form label, the visitor's IP address and user agent (from Netlify's
// submission record) and Meta's own _fbp/_fbc identifiers. Hashed email/phone
// (em/ph) ONLY when META_CAPI_USER_DATA=on as well, and that stays off until the
// privacy notice says so: privacy.html 10.4 currently promises "We do not add your
// name, email address or anything you type to these events". Never the name,
// gallery, message or anything else typed.
//
// Dataset "Atteste Pixel" 2040419150235877 (Yield SPM portfolio). Optional
// META_CAPI_TEST_CODE routes events to Events Manager > Test events; delete it after.

import { createHash } from "node:crypto";

export const PIXEL_ID = "2040419150235877";
export const GRAPH_VERSION = "v27.0"; // as in anypay meta-capi.ts, checked 2026-12-01
export const SEND_TIMEOUT_MS = 3000;
export const EVENT_ID_RE = /^[A-Za-z0-9-]{8,64}$/;
const SITE = "https://atteste.art/";
const SITE_HOSTS = new Set(["atteste.art", "www.atteste.art"]);
const FB_ID_RE = /^fb\.\d\.\d{10,13}\.[A-Za-z0-9_.-]{1,500}$/;

// Netlify form name -> content_name. Must equal LEAD_FORMS in assets/js/consent.js
// (test-capi.mjs reads that file and holds them equal).
export const LEAD_FORMS = {
  "gallery-demo-request": "gallery-demo",
  "artist-early-access": "artist-early-access",
  "atteste-updates": "updates",
};

export const sha256 = (s) => createHash("sha256").update(s).digest("hex");

// Meta's normalisation: email trimmed and lower-cased; phone digits only.
export const normEmail = (e) => (typeof e === "string" ? e.trim().toLowerCase() : "");
export const normPhone = (p) => (typeof p === "string" ? p.replace(/\D/g, "") : "");

/** The page the form was on: our own site only, query and hash dropped. */
export function sourceUrl(referrer) {
  try {
    const u = new URL(referrer || "");
    if (!SITE_HOSTS.has(u.hostname)) return SITE;
    return `https://atteste.art${u.pathname}`;
  } catch {
    return SITE;
  }
}

/** _fbc from the form, else built from an fbclid on the page URL (Meta's format). */
export function fbcFrom(fbc, referrer, nowMs) {
  if (typeof fbc === "string" && FB_ID_RE.test(fbc)) return fbc;
  try {
    const clid = new URL(referrer || "").searchParams.get("fbclid");
    if (clid && /^[A-Za-z0-9_-]{1,500}$/.test(clid)) return `fb.1.${nowMs}.${clid}`;
  } catch { /* no usable referrer */ }
  return "";
}

const flag = (v) => typeof v === "string" && v.trim().toLowerCase() === "on";

/** Why this submission must not be sent, or null to send. Pure: the tests pin each rule. */
export function blocked(payload, env) {
  if (!flag(env.META_CAPI)) return "off";
  if (!env.META_CAPI_TOKEN || !env.META_CAPI_TOKEN.trim()) return "no_token";
  const formName = payload && (payload.form_name || payload.data?.["form-name"]);
  if (!LEAD_FORMS[formName]) return "not_a_lead_form";
  const data = payload.data || {};
  if (data.meta_consent !== "yes") return "no_consent";
  if (typeof data.meta_event_id !== "string" || !EVENT_ID_RE.test(data.meta_event_id)) return "no_event_id";
  if (!data.user_agent) return "no_user_agent"; // Meta rejects a website event without one
  return null;
}

/** The CAPI event for a submission that passed blocked(). */
export function buildEvent(payload, env, nowMs = Date.now()) {
  const data = payload.data || {};
  const formName = payload.form_name || data["form-name"];
  const created = Date.parse(payload.created_at || "");
  const eventMs = Number.isFinite(created) && created <= nowMs ? created : nowMs;

  const user_data = { client_user_agent: String(data.user_agent) };
  if (data.ip) user_data.client_ip_address = String(data.ip);
  if (typeof data.meta_fbp === "string" && FB_ID_RE.test(data.meta_fbp)) user_data.fbp = data.meta_fbp;
  const fbc = fbcFrom(data.meta_fbc, data.referrer, eventMs);
  if (fbc) user_data.fbc = fbc;
  if (flag(env.META_CAPI_USER_DATA)) {
    const em = normEmail(data.email);
    const ph = normPhone(data.phone || data.tel);
    if (em.includes("@")) user_data.em = [sha256(em)];
    if (ph.length >= 8) user_data.ph = [sha256(ph)];
  }

  return {
    event_name: "Lead",
    event_time: Math.floor(eventMs / 1000),
    event_id: data.meta_event_id,
    action_source: "website",
    event_source_url: sourceUrl(data.referrer),
    user_data,
    custom_data: { content_name: LEAD_FORMS[formName] },
  };
}

/**
 * Fire and forget: resolves to { sent, reason?, status? } and never throws, so a
 * Meta outage or slow response can never touch the visitor's submission.
 */
export async function sendLead(payload, env, { fetchImpl = fetch, nowMs = Date.now(), timeoutMs = SEND_TIMEOUT_MS } = {}) {
  const why = blocked(payload, env || {});
  if (why) return { sent: false, reason: why };
  const form = payload.form_name || payload.data?.["form-name"];
  // An explicit timer, not AbortSignal.timeout: that one is unref'd, so a hung
  // request can let the runtime decide there is nothing left to wait for.
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(new DOMException("timeout", "TimeoutError")), timeoutMs);
  try {
    const body = { data: [buildEvent(payload, env, nowMs)] };
    if (env.META_CAPI_TEST_CODE) body.test_event_code = env.META_CAPI_TEST_CODE.trim();
    const url = `https://graph.facebook.com/${GRAPH_VERSION}/${PIXEL_ID}/events?access_token=${encodeURIComponent(env.META_CAPI_TOKEN.trim())}`;
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: abort.signal,
    });
    if (!res.ok) {
      // Meta's error code only: the response can echo the request, so never log it whole.
      let code = "";
      try { const j = await res.json(); code = j?.error?.code ? `${j.error.code}/${j.error.error_subcode || ""}` : ""; } catch { /* not json */ }
      console.error("meta capi Lead", form, res.status, code);
      return { sent: false, reason: "http_error", status: res.status };
    }
    console.log("meta capi Lead sent", form);
    return { sent: true };
  } catch (e) {
    console.error("meta capi Lead", form, String((e && e.name) || "error"));
    return { sent: false, reason: "error" };
  } finally {
    clearTimeout(timer);
  }
}

/** Env as the function sees it: Netlify.env at runtime, process.env elsewhere. */
export function readEnv() {
  const get = (k) => (globalThis.Netlify?.env?.get(k) ?? process.env[k] ?? "");
  return {
    META_CAPI: get("META_CAPI"),
    META_CAPI_TOKEN: get("META_CAPI_TOKEN"),
    META_CAPI_USER_DATA: get("META_CAPI_USER_DATA"),
    META_CAPI_TEST_CODE: get("META_CAPI_TEST_CODE"),
  };
}
