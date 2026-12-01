/**
 * POST /api/chat — the atteste.art site bot endpoint.
 *
 * Phase 1. Same-origin by design: `_redirects` rewrites /api/chat to this
 * function with a 200, so the browser never leaves atteste.art and the site's
 * existing `connect-src 'self'` CSP needs no change at all. That property is
 * most of why this is a Netlify Function rather than a hosted widget.
 *
 * Every piece of reasoning below the transport layer is imported verbatim from
 * scripts/bot/lib — the same modules the Phase 0 CLI and the 53-case eval run
 * against. There is deliberately no second copy of the prompt or the guard.
 *
 * Requires GEMINI_API_KEY in the Netlify environment (Site settings →
 * Environment variables). Without it the endpoint fails closed with a routing
 * message rather than a stack trace.
 */

import pack from "../../scripts/bot/knowledge.json" with { type: "json" };
import { selectChunks } from "../../scripts/bot/lib/knowledge.mjs";
import { buildTurn } from "../../scripts/bot/lib/prompt.mjs";
import { checkAnswer, FALLBACK } from "../../scripts/bot/lib/ledger.mjs";
import { generate } from "../../scripts/bot/lib/model.mjs";
import { buildRecord, logTurn } from "../../scripts/bot/lib/chatlog.mjs";
import { gate, json, clientIp, FIXED } from "../../scripts/bot/lib/gate.mjs";
import { tidy } from "../../scripts/bot/lib/tidy.mjs";

// First brake, per warm instance, no write: the shared caps in gate.mjs are
// the real limit (Netlify Blobs, counted across every instance), but a tight
// loop from one address should not even cost a counter write.
const WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_WINDOW = 20;
const buckets = new Map();

const MAX_MESSAGE_CHARS = 600;
const MAX_HISTORY_TURNS = 8;

function rateLimited(ip) {
  const now = Date.now();
  const bucket = buckets.get(ip);
  if (!bucket || now > bucket.resetAt) {
    buckets.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    if (buckets.size > 5000) for (const [k, v] of buckets) if (now > v.resetAt) buckets.delete(k);
    return false;
  }
  bucket.count += 1;
  return bucket.count > MAX_PER_WINDOW;
}

/** Split the model's trailing "Sources: a, b" line off into structured links. */
function splitSources(text) {
  const m = text.match(/\n*\s*sources?:\s*(.+)$/is);
  if (!m) return { answer: text.trim(), sources: [] };
  // Strip angle brackets and trailing punctuation: models copy the citation
  // format literally, and a stray ">" turns a good link into a 404.
  const sources = [...new Set(m[1].match(/https?:\/\/[^\s,)<>]+/g) ?? [])]
    .map((u) => u.replace(/[.,;<>]+$/, ""))
    .filter((u) => u.startsWith("https://atteste.art"));
  return { answer: text.slice(0, m.index).trim(), sources };
}

export default async function handler(request, context) {
  // Cheap per-instance brake first, so a hammering client costs no counter write.
  if (request.method === "POST" && rateLimited(clientIp(request, context))) {
    return json(429, { answer: FIXED.tooMany, fixed: "tooMany", sources: [] });
  }

  // Origin, kill switch (SITE_CHAT_ENABLED=false), key, counter store, caps.
  // Every refusal carries Kami's friendly line in `reply`/`answer` and a way to
  // a person; nothing reaches Google unless all of them pass.
  const { stop } = await gate(request, context, "chat");
  if (stop) return withAnswer(stop);

  let body;
  try {
    body = await request.json();
  } catch {
    return json(400, { error: "bad json", fixed: "badRequest", answer: FIXED.badRequest });
  }

  const message = String(body?.message ?? "").trim().slice(0, MAX_MESSAGE_CHARS);
  if (!message) return json(400, { error: "empty message", fixed: "badRequest", answer: FIXED.badRequest });

  const persona = ["collector", "artist", "gallery"].includes(body?.persona) ? body.persona : null;
  // Grouping key and origin page, both client-supplied and both harmless:
  // `cid` is a random per-tab id that dies with the session, and `page` is a
  // path we already serve. Bounded so neither can be used as a smuggling lane.
  const cid = typeof body?.cid === "string" ? body.cid.replace(/[^a-z0-9-]/gi, "").slice(0, 24) : null;
  const page = typeof body?.page === "string" ? body.page.replace(/[^\w/.-]/g, "").slice(0, 120) : null;
  const history = Array.isArray(body?.history)
    ? body.history
        .slice(-MAX_HISTORY_TURNS)
        .filter((h) => h && typeof h.text === "string")
        .map((h) => ({ role: h.role === "model" ? "model" : "user", text: h.text.slice(0, 2000) }))
    : [];

  try {
    const turn = buildTurn(pack, message, { persona, history, selector: selectChunks });
    const res = await generate(turn, { model: process.env.SITE_CHAT_MODEL || "gemini-flash-lite" });
    const verdict = checkAnswer(res.text, pack.never_claim);

    // One record per turn, PII-redacted in chatlog.mjs before it reaches any
    // sink. Awaited rather than fired-and-forgotten: on a serverless runtime
    // the instance can be frozen the moment the response is returned, which
    // silently drops in-flight work. 2s webhook timeout bounds the cost.
    await logTurn(
      buildRecord({
        question: message,
        answer: res.text,
        persona,
        cid,
        page,
        turnIndex: history.length / 2,
        usage: res.usage,
        ms: res.ms,
        costUsd: res.costUsd,
        model: res.model,
        verdict,
        withheld: !verdict.ok,
      })
    );

    if (!verdict.ok) return json(200, { answer: tidy(FALLBACK), sources: [], withheld: true });

    const out = splitSources(res.text);
    return json(200, { ...out, answer: tidy(out.answer) });
  } catch (err) {
    console.error("chat_error", err?.message ?? err);
    return json(200, {
      answer: FIXED.unavailable,
      fixed: "unavailable",
      sources: [],
      degraded: true,
    });
  }
}

/** Gate refusals carry `reply`; the chat client reads `answer`. Give it both. */
async function withAnswer(res) {
  let body = {};
  try { body = await res.clone().json(); } catch { /* not JSON */ }
  if (!body.reply) return res;
  return json(res.status, { ...body, answer: body.reply, sources: [] });
}
