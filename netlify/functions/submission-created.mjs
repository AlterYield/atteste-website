/**
 * Netlify runs this for every VERIFIED Netlify Forms submission (event-triggered:
 * named after the event, signed by Netlify, not a public endpoint). Spam- and
 * honeypot-rejected submissions never reach it.
 *
 * Its one job: the server copy of the browser Lead (Meta Conversions API), with
 * the same event id, so Meta counts the pair once. Every rule — META_CAPI=on, a
 * token, the visitor's marketing yes at submit time, a lead form — lives in
 * scripts/meta/capi.mjs, tested by scripts/meta/test-capi.mjs.
 *
 * It never fails the submission: the submission is already stored before this
 * runs, sendLead never throws and gives up after 3 s, and this always answers 200.
 */
import { sendLead, readEnv } from "../../scripts/meta/capi.mjs";

export default async function handler(request) {
  try {
    const { payload } = await request.json();
    if (payload) await sendLead(payload, readEnv());
  } catch {
    /* unreadable event body: nothing to send */
  }
  return new Response("ok");
}
