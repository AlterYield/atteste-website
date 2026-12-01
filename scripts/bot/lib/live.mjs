/**
 * Kami's voice: a one-use Gemini Live token minted on the server.
 *
 * The browser never holds the API key. It gets a token with the model, the
 * system prompt and the voice locked inside, opens the socket to Google with
 * it, and cannot choose its own model, instructions or tools (the Kassie build
 * tested a tampering client's own setup: it was ignored).
 *
 * Model id is PINNED, as everywhere in this repo (see model.mjs). Override with
 * VOICE_MODEL_ID only to follow a rename; list the candidates with
 *   GET /v1beta/models and filter on supportedGenerationMethods: bidiGenerateContent
 */

export const VOICE_MODEL = process.env.VOICE_MODEL_ID || "gemini-3.8-live";
// Fenrir: picked by Charl 2026-11-29 (same voice as the Kami films). Change only with Charl, and tell the
// kami-content session so the social films and the site sound like one character.
export const VOICE_NAME = process.env.VOICE_NAME || "Fenrir";
// Hard ceiling on one voice session. Live bills while it listens and re-bills
// the context each turn, so sessions stay short.
export const VOICE_SECONDS = 180;

const API = "https://generativelanguage.googleapis.com";

/** The exact body POSTed to /v1alpha/auth_tokens. Pure, so the tests can pin it. */
export function tokenBody({ system, nowMs }) {
  return {
    uses: 1,
    expireTime: new Date(nowMs + (VOICE_SECONDS + 30) * 1000).toISOString(),
    newSessionExpireTime: new Date(nowMs + 60_000).toISOString(),
    // The setup sits DIRECTLY under bidiGenerateContentSetup. Nesting it as
    // {setup: {...}} returns 400 (hit on the Kassie build).
    bidiGenerateContentSetup: {
      model: `models/${VOICE_MODEL}`,
      generationConfig: {
        responseModalities: ["AUDIO"],
        temperature: 0.6,
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE_NAME } } },
      },
      systemInstruction: { parts: [{ text: system }] },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
    },
  };
}

export async function mintVoiceToken({ key, system, nowMs = Date.now(), fetchImpl = fetch }) {
  const res = await fetchImpl(`${API}/v1alpha/auth_tokens`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": key },
    signal: AbortSignal.timeout(10_000),
    body: JSON.stringify(tokenBody({ system, nowMs })),
  });
  if (!res.ok) throw new Error(`token ${res.status}`);
  const data = await res.json();
  if (!data?.name) throw new Error("token empty");
  return data.name;
}
