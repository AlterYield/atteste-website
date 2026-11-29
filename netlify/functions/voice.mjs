/**
 * POST /api/voice — Kami's voice, two actions.
 *
 *   {action: "token"}  A one-use Gemini Live token. The prompt (Kami + the same
 *                      grounding, ledger facts and refusals the typed bot uses),
 *                      the model and the voice are locked inside it, so the
 *                      browser can only open the session we configured. Capped
 *                      per visitor per hour and per site per day (caps.mjs);
 *                      the session itself is cut at VOICE_SECONDS.
 *
 *   {action: "log", q, a, cid, page}
 *                      One spoken turn's TEXT transcript, posted by the browser
 *                      after the turn ends, so voice is covered by the same
 *                      PII-redacted record as typed chat (Charl's ruling,
 *                      2026-11-29). No audio ever reaches this server: the sound
 *                      goes from the browser to Google and back. The record is
 *                      marked `evt: "voice"` because it is browser-reported.
 *
 * Same-origin, kill switch, key and counter store checks: scripts/bot/lib/gate.mjs.
 */

import pack from "../../scripts/bot/knowledge.json" with { type: "json" };
import { selectChunks } from "../../scripts/bot/lib/knowledge.mjs";
import { buildVoicePrompt } from "../../scripts/bot/lib/prompt.mjs";
import { mintVoiceToken, VOICE_MODEL, VOICE_SECONDS } from "../../scripts/bot/lib/live.mjs";
import { buildRecord, logTurn } from "../../scripts/bot/lib/chatlog.mjs";
import { gate, json, FIXED } from "../../scripts/bot/lib/gate.mjs";

// Built once per instance: it is the same for every visitor.
let SYSTEM = null;
const system = () => (SYSTEM ??= buildVoicePrompt(pack, selectChunks));

const clean = (v, n) => (typeof v === "string" ? v.slice(0, n) : "");

export default async function handler(request, context, deps = {}) {
  let body = {};
  try {
    body = await request.clone().json();
  } catch { /* checked below, after the gate */ }
  const action = body?.action === "log" ? "log" : "token";

  const { stop } = await gate(request, context, action === "log" ? "vlog" : "voice", deps);
  if (stop) return stop;

  if (action === "log") {
    const q = clean(body.q, 600).trim();
    const a = clean(body.a, 2000).trim();
    if (!q && !a) return json(400, { error: "empty", fixed: "badRequest", reply: FIXED.badRequest });
    await logTurn({
      ...buildRecord({
        question: q,
        answer: a,
        cid: clean(body.cid, 24).replace(/[^a-z0-9-]/gi, "") || null,
        page: clean(body.page, 120).replace(/[^\w/.-]/g, "") || null,
        turnIndex: Number.isInteger(body.turn) ? Math.max(0, Math.min(body.turn, 99)) : 0,
        model: VOICE_MODEL,
      }),
      evt: "voice",
    });
    return json(200, { ok: true });
  }

  try {
    const token = await mintVoiceToken({
      key: process.env.GEMINI_API_KEY,
      system: system(),
      fetchImpl: deps.fetchImpl ?? fetch,
    });
    return json(200, { token, model: VOICE_MODEL, seconds: VOICE_SECONDS });
  } catch (err) {
    console.error("voice_token_error", err?.message ?? err);
    return json(502, { error: "unavailable", fixed: "unavailable", reply: FIXED.unavailable });
  }
}
