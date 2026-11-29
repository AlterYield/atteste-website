/**
 * The checks both Kami endpoints share: same origin, kill switch, key present,
 * counter store present, cap not hit. A wrong answer here is a friendly reply
 * with a human way out, never a stack trace and never a dead panel.
 */

import { takeCap, capStore } from "./caps.mjs";

const ALLOWED_ORIGINS = ["https://atteste.art", "https://www.atteste.art"];
// Netlify's own preview hosts for THIS site only (deploy-preview-N--, branch--).
const NETLIFY_PREVIEW = /^https:\/\/[a-z0-9][a-z0-9-]*--atteste-website\.netlify\.app$/;

export function originAllowed(origin) {
  if (!origin) return true; // same-origin GET/POST from our own pages may send none
  if (ALLOWED_ORIGINS.includes(origin)) return true;
  if (NETLIFY_PREVIEW.test(origin)) return true;
  return /^http:\/\/localhost:\d+$/.test(origin);
}

// A fetch() from another site always carries Origin, and Sec-Fetch-Site tells us
// too. Refuse a cross-site browser call even when Origin was stripped.
export function sameSite(request) {
  if (!originAllowed(request.headers.get("origin"))) return false;
  const site = request.headers.get("sec-fetch-site");
  return site !== "cross-site";
}

export const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

export const clientIp = (request, context) =>
  context?.ip ?? request.headers.get("x-nf-client-connection-ip") ?? "unknown";

// Kami's fixed lines. The panel shows `reply`; `fixed` is a stable code the
// tests and the client can key on.
export const CONTACT = "https://atteste.art/help/contact";
export const FIXED = {
  unavailable: `My brushes are drying out right now, so I can't answer here. A person can: ${CONTACT}`,
  tooMany: `I've talked more than a chameleon should for one day. The team can pick this up: ${CONTACT}`,
  offline: `I'm off the wall for a moment. The team is at ${CONTACT}`,
  badRequest: "Sorry, I didn't catch that. Try again?",
};

export const isKilled = () => (process.env.SITE_CHAT_ENABLED ?? "true").toLowerCase() === "false";
export const hasKey = () => Boolean((process.env.GEMINI_API_KEY ?? "").trim());

/**
 * @returns {Promise<{stop?: Response}>} `stop` set means: return it as is.
 * `store` is injectable for tests; production uses Netlify Blobs.
 */
export async function gate(request, context, kind, { store, nowMs } = {}) {
  if (request.method !== "POST") return { stop: json(405, { error: "POST only" }) };
  if (!sameSite(request)) return { stop: json(403, { error: "forbidden" }) };
  if (isKilled()) return { stop: json(503, { error: "disabled", fixed: "offline", reply: FIXED.offline }) };
  if (!hasKey()) {
    console.error(`kami_unconfigured: GEMINI_API_KEY is not set (${kind})`);
    return { stop: json(503, { error: "unconfigured", fixed: "unavailable", reply: FIXED.unavailable }) };
  }
  // Fail closed: no counter store, nothing reaches Google.
  const s = store === undefined ? await capStore() : store;
  if (!s) return { stop: json(503, { error: "unavailable", fixed: "unavailable", reply: FIXED.unavailable }) };
  try {
    const cap = await takeCap(s, kind, clientIp(request, context), {
      salt: process.env.KAMI_CAP_SALT || "atteste-kami",
      ...(nowMs ? { nowMs } : {}),
    });
    if (!cap.ok) {
      console.log(JSON.stringify({ evt: "cap", kind, reason: cap.reason }));
      return { stop: json(429, { error: "limit", fixed: "tooMany", reply: FIXED.tooMany }) };
    }
  } catch (err) {
    console.error("kami_cap_error", err?.message ?? err);
    return { stop: json(503, { error: "unavailable", fixed: "unavailable", reply: FIXED.unavailable }) };
  }
  return {};
}
