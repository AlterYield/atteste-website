#!/usr/bin/env node
/**
 * Kami in real Chrome with a simulated microphone, desktop and phone.
 *
 *   npm i --no-save playwright-core@1.65.0
 *   say -v Samantha -o q.aiff "Hello Kami. What does Attesté actually do?"
 *   afconvert -f WAVE -d LEI16@48000 -c 1 q.aiff q.wav      (pad ~3 s of silence in front)
 *   BASE=http://localhost:8899 WAV=$PWD/q.wav SHOTS=/tmp/shots node scripts/bot/e2e-kami.mjs
 *
 * MOCK_GOOGLE=1 replaces ONLY Google: the /api/voice token reply and the Gemini
 * Live socket. Everything else is real: the fake mic → AudioWorklet → 16 kHz
 * PCM path (the mock measures the audio's loudness, so silence fails), playback
 * of the reply, the animation states, the transcript record POSTed back to the
 * real /api/voice, the panel, the rail, consent gating, caps. Without
 * MOCK_GOOGLE the voice turn runs against the real model, and the spoken
 * question must come back in the transcript.
 *
 * CAPS=1 also trips the voice cap through the real function (local only: from a
 * shared address it locks that address out of voice for an hour).
 */
import { chromium, devices } from "playwright-core";
import { mkdirSync } from "node:fs";

const BASE = process.env.BASE || "http://localhost:8899";
const WAV = process.env.WAV;
const SHOTS = process.env.SHOTS || "/tmp/kami-shots";
const MOCK = process.env.MOCK_GOOGLE === "1";
mkdirSync(SHOTS, { recursive: true });
if (!WAV) { console.error("WAV=/abs/path/q.wav is required"); process.exit(2); }

const FOOTER = ["https://www.instagram.com/attesteart", "https://x.com/Atteste_art", "https://www.pinterest.com/Atteste_Art",
  "https://www.youtube.com/channel/UC_MCYTDgjwHZ2j1O0niYUaQ", "https://www.facebook.com/1135871209601879"];
const SPOKEN = "Hello Kami. What does Attesté actually do?";

const browser = await chromium.launch({
  channel: "chrome", headless: true,
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${WAV}%noloop`,
    "--autoplay-policy=no-user-gesture-required", "--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--ignore-gpu-blocklist"],
});
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok }); console.log((ok ? "PASS " : "FAIL ") + name, detail ? `:: ${String(detail).slice(0, 300)}` : ""); };

/** 24 kHz 16-bit PCM, a soft two-tone "voice", base64 — what Live sends down. */
function replyAudio(seconds = 1.2) {
  const n = Math.floor(24000 * seconds);
  const buf = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(6000 * Math.sin(i / 24000 * 2 * Math.PI * 220) * Math.sin(i / n * Math.PI)), i * 2);
  return buf.toString("base64");
}

async function mockGoogle(page, stats) {
  await page.route("**/api/voice", async (route) => {
    const body = JSON.parse(route.request().postData() || "{}");
    if (body.action === "token") {
      stats.tokens++;
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ token: "auth_tokens/mock", model: "mock", seconds: 180 }) });
    }
    stats.logs.push(body);
    return route.continue(); // the transcript record goes to the REAL function
  });
  await page.routeWebSocket(/generativelanguage\.googleapis\.com/, (ws) => {
    stats.sockets++;
    stats.url = ws.url();
    let speech = 0, quietAfter = 0, answered = false;
    const say = (text) => {
      ws.send(JSON.stringify({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: replyAudio() } }] } } }));
      ws.send(JSON.stringify({ serverContent: { outputTranscription: { text } } }));
      ws.send(JSON.stringify({ serverContent: { turnComplete: true } }));
    };
    ws.onMessage((raw) => {
      const m = JSON.parse(String(raw));
      if (m.setup) { stats.setup = m.setup; ws.send(JSON.stringify({ setupComplete: {} })); return; }
      if (m.realtimeInput?.text) { stats.kickoff = m.realtimeInput.text; say("Kami here. One eye on you. What do you want to know?"); return; }
      const a = m.realtimeInput?.audio;
      if (!a) return;
      stats.chunks++;
      if (a.mimeType !== "audio/pcm;rate=16000") stats.badMime = a.mimeType;
      const pcm = Buffer.from(a.data, "base64");
      let sum = 0;
      for (let i = 0; i + 1 < pcm.length; i += 2) { const v = pcm.readInt16LE(i); sum += v * v; }
      const rms = Math.sqrt(sum / (pcm.length / 2));
      stats.maxRms = Math.max(stats.maxRms, rms);
      if (rms > 300) { speech++; quietAfter = 0; } else if (speech > 10) quietAfter++;
      if (!answered && speech > 10 && quietAfter > 15) {
        answered = true;
        // The mock cannot transcribe; it reports the line we know was spoken, only after real speech arrived.
        ws.send(JSON.stringify({ serverContent: { inputTranscription: { text: SPOKEN } } }));
        say("Attesté gives an artwork a certificate anyone can check, and keeps its whole story in one place.");
      }
    });
  });
}

async function fresh(viewport, path, { mobile = false, reduced = false, decline = true } = {}) {
  const ctx = await browser.newContext({
    ...(mobile ? { ...devices["iPhone 13"], viewport } : { viewport }),
    permissions: ["microphone"], reducedMotion: reduced ? "reduce" : "no-preference",
  });
  const page = await ctx.newPage();
  const errs = [];
  // The demo certificate pages load an Unsplash image the site CSP has always
  // blocked (pre-existing, not Kami's); everything else counts.
  page.on("console", (m) => { if (m.type() === "error" && !/images\.unsplash\.com/.test(m.text())) errs.push(m.text().slice(0, 240)); });
  page.on("pageerror", (e) => errs.push("pageerror " + e.message.slice(0, 240)));
  const stats = { tokens: 0, sockets: 0, chunks: 0, maxRms: 0, logs: [] };
  if (MOCK) await mockGoogle(page, stats);
  await page.goto(BASE + path, { waitUntil: "domcontentloaded" });
  if (decline) await page.getByRole("button", { name: /decline|reject|deny/i }).first().click({ timeout: 6000 }).catch(() => {});
  return { ctx, page, errs, stats };
}

async function voiceTurn(page, stats, tag) {
  const frames = { up: 0, down: 0 };
  page.on("websocket", (ws) => { ws.on("framesent", () => frames.up++); ws.on("framereceived", () => frames.down++); });
  await page.click("#kami-panel .k-mic");
  await page.waitForFunction(() => document.querySelector("#kami-panel .k-state").textContent === "Talking", null, { timeout: 25000 })
    .then(() => check(`${tag}: Kami speaks first`, true)).catch(() => check(`${tag}: Kami speaks first`, false));
  await page.screenshot({ path: `${SHOTS}/${tag}-voice-talking.png` });
  const heard = await page.waitForFunction(() => [...document.querySelectorAll("#kami-panel .k-me")].some((m) => /what does atteste?é? actually do|actually do/i.test(m.textContent)), null, { timeout: 30000 })
    .then(() => true).catch(() => false);
  check(`${tag}: spoken question heard (matched the SPOKEN words)`, heard);
  await page.waitForTimeout(3500);
  const log = await page.locator("#kami-panel .k-msg").evaluateAll((m) => m.slice(-4).map((x) => x.className.replace("k-msg ", "") + ": " + x.textContent));
  console.log("   voice log:", log);
  if (MOCK) {
    check(`${tag}: mic audio reached the socket as 16 kHz PCM, and it was speech`, stats.chunks > 40 && !stats.badMime && stats.maxRms > 300, `chunks=${stats.chunks} maxRms=${Math.round(stats.maxRms)}`);
    check(`${tag}: client sends an empty setup (the token holds the real one)`, JSON.stringify(stats.setup) === "{}");
    check(`${tag}: socket opened with the token, constrained endpoint`, /BidiGenerateContentConstrained\?access_token=auth_tokens%2Fmock/.test(stats.url || ""));
    check(`${tag}: Kami's answer shown`, log.some((l) => /certificate anyone can check/.test(l)));
    await page.waitForTimeout(800);
    check(`${tag}: transcript record posted to /api/voice (words only)`, stats.logs.some((b) => b.action === "log" && /actually do/i.test(b.q) && /certificate/.test(b.a) && !("audio" in b)));
  } else {
    check(`${tag}: audio frames both ways`, frames.up > 20 && frames.down > 2, JSON.stringify(frames));
  }
  await page.screenshot({ path: `${SHOTS}/${tag}-voice-after.png` });
  await page.click("#kami-panel .k-mic");
  await page.waitForTimeout(400);
  check(`${tag}: mic off after stop`, (await page.getAttribute("#kami-panel .k-mic", "aria-pressed")) === "false");
  check(`${tag}: mic tracks stopped`, await page.evaluate(() => document.querySelector("#kami-panel .k-state").textContent === "Ready"));
}

// ── consent banner first: Kami waits until the visitor has answered ─────────
{
  const { ctx, page } = await fresh({ width: 1440, height: 900 }, "/", { decline: false });
  await page.waitForTimeout(1200);
  const banner = await page.locator("#atteste-consent").isVisible().catch(() => false);
  if (banner) {
    check("hidden while the consent banner shows", (await page.locator("#kami-open").evaluate((b) => getComputedStyle(b).visibility)) === "hidden");
    await page.screenshot({ path: `${SHOTS}/d0-banner.png` });
    await page.getByRole("button", { name: /decline|reject|deny/i }).first().click();
    await page.waitForTimeout(500);
    check("shown once the banner is answered", (await page.locator("#kami-open").evaluate((b) => getComputedStyle(b).visibility)) === "visible");
  } else check("consent banner present on first visit", false);
  await ctx.close();
}

// ── desktop ─────────────────────────────────────────────────────────────────
{
  const { ctx, page, errs, stats } = await fresh({ width: 1440, height: 900 }, "/");
  const hrefs = await page.locator("#kami-social a").evaluateAll((a) => a.map((x) => x.href));
  check("rail = the footer's 5 accounts, in order", JSON.stringify(hrefs) === JSON.stringify(FOOTER), hrefs.join(" "));
  check("no WhatsApp button while the switch is off", (await page.locator("#kami-social a.k-wa").count()) === 0);
  check("poster shows at once", await page.locator("#kami-stage .k-poster").isVisible());
  await page.waitForSelector("#kami-stage.k-live", { timeout: 30000 }).then(() => check("3D loaded on idle at desktop width", true)).catch(() => check("3D loaded on idle at desktop width", false));
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${SHOTS}/d1-corner.png` });
  await page.locator("#kami-stage").screenshot({ path: `${SHOTS}/d1-kami-a.png` });
  await page.waitForTimeout(1300);
  await page.locator("#kami-stage").screenshot({ path: `${SHOTS}/d1-kami-b.png` });
  await page.click("#kami-open");
  await page.waitForSelector("#kami-panel", { state: "visible", timeout: 8000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${SHOTS}/d2-open.png` });
  check("greeting", /One eye on you/.test(await page.locator("#kami-panel .k-bot").first().textContent()));
  check("privacy link to the notice", (await page.getAttribute("#kami-panel .k-note a", "href")) === "/ai-disclosure#website-assistant");
  check("rail hidden while the panel is open", await page.locator("#kami-social").isHidden());
  await page.fill("#kami-panel input", "What does it cost to get started?");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => { const b = [...document.querySelectorAll("#kami-panel .k-bot")].pop(); return b && !b.classList.contains("k-dots") && document.querySelectorAll("#kami-panel .k-bot").length >= 2; }, null, { timeout: 30000 });
  const reply = await page.locator("#kami-panel .k-bot").last().textContent();
  check("typed question answered (or a friendly way to a person)", /\$|free|help\/contact/i.test(reply), reply);
  check("chips gone after a question", await page.locator("#kami-panel .k-chips").isHidden());
  await page.screenshot({ path: `${SHOTS}/d3-typed.png` });
  await voiceTurn(page, stats, "d4");
  await page.keyboard.press("Escape");
  check("Escape closes the panel", await page.locator("#kami-panel").isHidden());
  check("no console errors (CSP included)", errs.length === 0, errs.join(" | "));
  await ctx.close();
}

// ── the conversation follows the visitor to the next page ───────────────────
{
  const { ctx, page } = await fresh({ width: 1280, height: 800 }, "/galleries");
  await page.click("#kami-open");
  await page.waitForSelector("#kami-panel", { state: "visible" });
  await page.fill("#kami-panel input", "hello");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(2500);
  await page.goto(BASE + "/artists", { waitUntil: "domcontentloaded" });
  await page.click("#kami-open");
  await page.waitForSelector("#kami-panel", { state: "visible" });
  check("conversation kept in this tab across pages", /hello/.test(await page.locator("#kami-panel .k-me").first().textContent().catch(() => "")));
  await ctx.close();
}

// ── every page type carries Kami; excluded pages don't ──────────────────────
for (const [path, want] of [["/features", true], ["/help/", true], ["/help/contact", true], ["/coa/painting/", true], ["/cert/", true], ["/notes/", true], ["/compare/art-galleria-alternative", true], ["/privacy", true], ["/coa/", false], ["/thanks", false], ["/delete-account", false]]) {
  const { ctx, page, errs } = await fresh({ width: 1280, height: 800 }, path);
  await page.waitForTimeout(900);
  const has = (await page.locator("#kami-open").count()) === 1;
  check(`${path}: Kami ${want ? "present" : "absent (excluded)"}`, has === want);
  if (has) {
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
    check(`${path}: no sideways scroll`, !overflow);
  }
  check(`${path}: no console errors`, errs.length === 0, errs.join(" | "));
  if (path === "/help/") await page.screenshot({ path: `${SHOTS}/p-help.png` });
  await ctx.close();
}

// ── reduced motion keeps the poster ─────────────────────────────────────────
{
  const { ctx, page } = await fresh({ width: 1440, height: 900 }, "/", { reduced: true });
  await page.waitForTimeout(5000);
  check("reduced motion: poster only, no 3D", (await page.locator("#kami-stage model-viewer").count()) === 0 && await page.locator("#kami-stage .k-poster").isVisible());
  await ctx.close();
}

// ── phone ───────────────────────────────────────────────────────────────────
{
  const { ctx, page, errs, stats } = await fresh({ width: 390, height: 844 }, "/", { mobile: true });
  await page.waitForTimeout(1200);
  check("phone: 3D not loaded before first open", (await page.locator("#kami-stage model-viewer").count()) === 0);
  await page.screenshot({ path: `${SHOTS}/m1-corner.png` });
  check("phone: no sideways scroll", !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)));
  await page.tap("#kami-open");
  await page.waitForSelector("#kami-panel", { state: "visible", timeout: 8000 });
  await page.waitForSelector("#kami-stage.k-live", { timeout: 30000 }).then(() => check("phone: 3D loads on first open", true)).catch(() => check("phone: 3D loads on first open", false));
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${SHOTS}/m2-open.png` });
  const box = await page.locator("#kami-panel").boundingBox();
  check("phone: panel inside the screen", box && box.x >= 0 && box.x + box.width <= 390 && box.y >= 0, JSON.stringify(box));
  await page.fill("#kami-panel input", "Is Attesté free?");
  await page.locator("#kami-panel .k-send").tap();
  await page.waitForTimeout(3000);
  await page.screenshot({ path: `${SHOTS}/m3-typed.png` });
  await voiceTurn(page, stats, "m4");
  check("phone: no sideways scroll with the panel open", !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)));
  check("phone: no console errors", errs.length === 0, errs.join(" | "));
  await ctx.close();
}

// ── the voice cap, through the real function (local only) ───────────────────
if (process.env.CAPS === "1") {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: ["microphone"] });
  const page = await ctx.newPage();
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /decline|reject|deny/i }).first().click({ timeout: 6000 }).catch(() => {});
  await page.click("#kami-open");
  await page.waitForSelector("#kami-panel", { state: "visible" });
  // Each try must finish (refusal shown, mic released) before the next, or a
  // click lands on a live attempt and stops it instead of starting one.
  for (let i = 0; i < 5; i++) {
    const before = await page.locator("#kami-panel .k-bot").count();
    await page.click("#kami-panel .k-mic");
    await page.waitForFunction((n) => document.querySelectorAll("#kami-panel .k-bot").length > n &&
      document.querySelector("#kami-panel .k-mic").getAttribute("aria-pressed") === "false", before, { timeout: 20000 });
  }
  const last = await page.locator("#kami-panel .k-bot").last().textContent();
  check("voice cap trips with Kami's friendly line and a way to a person", /more than a chameleon should/.test(last) && /help\/contact/.test(last), last);
  check("mic released after a refusal", (await page.getAttribute("#kami-panel .k-mic", "aria-pressed")) === "false");
  await page.screenshot({ path: `${SHOTS}/c1-cap.png` });
  await ctx.close();
}

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed${MOCK ? " (Google mocked: token + Live socket)" : ""}. Screenshots in ${SHOTS}`);
process.exit(failed.length ? 1 : 0);
