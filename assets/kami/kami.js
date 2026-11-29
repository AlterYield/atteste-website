/* Kami's panel: typed chat, voice, and which animation plays when.
   Adapted from the Kassie build (contextdesign-website#44).

   Typed questions go to /api/chat (the grounded, ledger-guarded site bot).
   Voice gets a one-use token from /api/voice and talks to Google directly over a
   socket; the token fixes the model, the rules and the voice, so this file
   can't change them. After each spoken turn the WORDS (never the audio) are sent
   to /api/voice so voice is covered by the same PII-redacted record as typing.
   The conversation is kept in this tab's sessionStorage, so it follows the
   visitor between pages and ends when the tab closes.

   Every reply is rendered with DOM text nodes and <a> elements built here, never
   as HTML, so nothing a model says can inject markup. */
const WS = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained';
const WORKLET = '/assets/kami/mic-worklet.js?v=1';
const PRIVACY = '/ai-disclosure#website-assistant';
const CONTACT = 'https://atteste.art/help/contact';
const STORE_KEY = 'atteste_chat_v1';
const CID_KEY = 'atteste_chat_cid';
const MAX_CHARS = 600;

export const KICKOFF = 'Note from the page, not the visitor: they just pressed the microphone. Say a short hello as Kami and ask what they want to know.';

export const HELLO = 'Kami here. One eye on you, one eye on the fakes. Ask me what Attesté does, what it costs or how to start. Type, or tap the mic and talk to me.';
const CHIPS = ['What does Attesté actually do?', 'What does it cost?', 'How do certificates work?', "I'm an artist. Where do I start?"];

// The short version of ai-disclosure.html §1.3. Change both together.
export const NOTE = 'Kami is an AI and can be wrong. What you type or say goes to Google to answer you. We keep the words, with emails and phone numbers stripped out, never your voice recording. Please skip personal details.';

// The server's fixed lines, by code. Must equal FIXED in scripts/bot/lib/gate.mjs
// (scripts/bot/test-kami.mjs checks), because an old cached copy of this file
// shows the server's `reply` and a new one shows these.
export const FIXED = {
  unavailable: `My brushes are drying out right now, so I can't answer here. A person can: ${CONTACT}`,
  tooMany: `I've talked more than a chameleon should for one day. The team can pick this up: ${CONTACT}`,
  offline: `I'm off the wall for a moment. The team is at ${CONTACT}`,
  badRequest: "Sorry, I didn't catch that. Try again?"
};
export const said = (data) => (data && Object.prototype.hasOwnProperty.call(FIXED, data.fixed) ? FIXED[data.fixed] : data && (data.answer || data.reply));

const ICON = {
  mic: 'M12 14a3 3 0 0 0 3-3V5a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.9V21h2v-3.1A7 7 0 0 0 19 11h-2z',
  stop: 'M7 7h10v10H7z',
  send: 'M3 20.5 21 12 3 3.5V10l12 2-12 2z'
};

let stage, launchButton, getViewer, panel, log, input, stateLine, micButton, chips;
let history = [];
let busy = false;

// A random per-TAB grouping key for the conversation record. sessionStorage, not
// a cookie: it dies with the tab and never follows anyone between visits.
let cid = null;
try {
  cid = sessionStorage.getItem(CID_KEY);
  if (!cid) {
    cid = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2)).replace(/-/g, '').slice(0, 16);
    sessionStorage.setItem(CID_KEY, cid);
  }
} catch (e) { cid = null; }
try { history = JSON.parse(sessionStorage.getItem(STORE_KEY) || '[]') || []; } catch (e) { history = []; }
function persist() { try { sessionStorage.setItem(STORE_KEY, JSON.stringify(history.slice(-16))); } catch (e) { /* private mode */ } }

function h(tag, attrs, children) {
  const node = document.createElement(tag);
  Object.keys(attrs || {}).forEach((k) => node.setAttribute(k, attrs[k]));
  (children || []).forEach((c) => node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c));
  return node;
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', ICON[name]);
  svg.appendChild(p);
  return svg;
}

// Split a reply into plain text and our own links. Only atteste.art URLs and
// @atteste.art addresses become links; everything else stays text.
const LINK_RE = /(https:\/\/(?:www\.)?atteste\.art(?:\/[\w\-./#?=&;%]*)?)|([\w.+-]+@atteste\.art)\b/g;
export function segments(text) {
  text = String(text);
  const out = [];
  let last = 0;
  text.replace(LINK_RE, (m, url, mail, at) => {
    let tail = '';
    if (url) { const clean = url.replace(/[.,;:!?)]+$/, ''); tail = url.slice(clean.length); m = clean; }
    if (at > last) out.push({ text: text.slice(last, at) });
    out.push(url ? { text: m.replace(/^https:\/\/(www\.)?/, ''), href: m } : { text: mail, href: 'mailto:' + mail });
    if (tail) out.push({ text: tail });
    last = at + (url || mail).length;
    return m;
  });
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

function fill(node, text) {
  node.textContent = '';
  segments(text).forEach((s) => node.appendChild(s.href ? h('a', { href: s.href }, [s.text]) : document.createTextNode(s.text)));
}

function bubble(who, text) {
  const div = h('div', { class: 'k-msg ' + (who === 'me' ? 'k-me' : 'k-bot') });
  fill(div, text);
  log.appendChild(div);
  log.scrollTop = log.scrollHeight;
  return div;
}

function addSources(div, sources) {
  const ok = (sources || []).filter((u) => typeof u === 'string' && /^https:\/\/atteste\.art(\/|$)/.test(u));
  if (!ok.length) return;
  const wrap = h('span', { class: 'k-src' }, [ok.length > 1 ? 'Sources: ' : 'Source: ']);
  ok.forEach((url, i) => {
    if (i) wrap.appendChild(document.createTextNode(' · '));
    wrap.appendChild(h('a', { href: url }, [url.replace('https://atteste.art', '') || '/']));
  });
  div.appendChild(wrap);
}

function setState(text) { stateLine.textContent = text; }

// ---- which clip plays
let current = 'idle';
let settle = 0;
function act(name, seconds) {
  clearTimeout(settle);
  if (seconds) settle = setTimeout(() => act('idle'), seconds * 1000);
  const mv = getViewer && getViewer();
  if (!mv || name === current) return;
  current = name;
  mv.animationName = name;
  if (mv.play) mv.play();
}

// ---- typed chat
async function ask(text) {
  text = String(text || '').trim().slice(0, MAX_CHARS);
  if (busy || !text) return;
  busy = true;
  chips.hidden = true;
  bubble('me', text);
  const wait = bubble('bot', '…');
  wait.classList.add('k-dots');
  act('think');
  setState('Thinking');
  let data = null;
  try {
    const res = await fetch('/api/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: text, history: history.slice(-8), cid, page: location.pathname })
    });
    data = await res.json();
  } catch (e) { /* the fallback below covers it */ }
  const reply = said(data) || FIXED.unavailable;
  wait.classList.remove('k-dots');
  fill(wait, reply);
  if (data && data.sources) addSources(wait, data.sources);
  log.scrollTop = log.scrollHeight;
  history.push({ role: 'user', text }, { role: 'model', text: reply });
  persist();
  act('talk', Math.min(6, 1 + reply.split(/\s+/).length / 3.2));
  setState('Ready');
  busy = false;
}

// ---- voice
let voice = null;

function b64(buffer) {
  const bytes = new Uint8Array(buffer);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

class Voice {
  constructor() {
    this.ended = false;
    this.playAt = 0;
    this.playing = new Set();
    this.heard = null;
    this.said = null;
    this.turn = 0;
  }

  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    });
    if (this.ended) return this.stop();
    let data = null;
    try {
      const res = await fetch('/api/voice', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'token' }) });
      data = await res.json();
    } catch (e) { /* refused below */ }
    if (!data || !data.token) { const err = new Error('refused'); err.say = said(data) || FIXED.unavailable; throw err; }
    if (this.ended) return this.stop();

    this.mic = new AudioContext();
    this.out = new AudioContext({ sampleRate: 24000 });
    await Promise.all([this.mic.resume(), this.out.resume()]);
    await this.mic.audioWorklet.addModule(WORKLET);
    this.source = this.mic.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(this.mic, 'kami-mic');
    this.source.connect(this.node);

    this.ws = new WebSocket(WS + '?access_token=' + encodeURIComponent(data.token));
    this.ws.onopen = () => this.ws.send(JSON.stringify({ setup: {} }));
    this.ws.onmessage = (e) => this.receive(e);
    this.ws.onerror = () => this.fail();
    this.ws.onclose = () => { if (!this.ended) this.stop('We got cut off. Tap the mic to carry on, or type.'); };
    this.limit = setTimeout(() => this.stop("That's my three minutes of talking. Tap the mic to go again, or type."), data.seconds * 1000);
  }

  async receive(e) {
    const raw = typeof e.data === 'string' ? e.data : await e.data.text();
    let m;
    try { m = JSON.parse(raw); } catch (err) { return; }
    if (m.setupComplete !== undefined) {
      this.node.port.onmessage = (ev) => {
        if (this.ws.readyState === 1) {
          this.ws.send(JSON.stringify({ realtimeInput: { audio: { data: b64(ev.data), mimeType: 'audio/pcm;rate=16000' } } }));
        }
      };
      this.ws.send(JSON.stringify({ realtimeInput: { text: KICKOFF } }));
      setState('Listening');
      act('listen');
      return;
    }
    const sc = m.serverContent;
    if (!sc) return;
    if (sc.interrupted) this.hush();
    for (const part of (sc.modelTurn && sc.modelTurn.parts) || []) {
      if (part.inlineData && part.inlineData.data) this.play(part.inlineData.data);
    }
    if (sc.inputTranscription && sc.inputTranscription.text) {
      if (this.said) this.record();
      this.heard = this.heard || bubble('me', '');
      this.heard.dataset.t = (this.heard.dataset.t || '') + sc.inputTranscription.text;
      fill(this.heard, this.heard.dataset.t.trim());
    }
    if (sc.outputTranscription && sc.outputTranscription.text) {
      this.said = this.said || bubble('bot', '');
      this.said.dataset.t = (this.said.dataset.t || '') + sc.outputTranscription.text;
      fill(this.said, this.said.dataset.t.trim());
    }
    log.scrollTop = log.scrollHeight;
    if (sc.turnComplete) this.record();
  }

  // One spoken turn's words into the same redacted record typed chat gets, and
  // into this tab's history so a typed follow-up has the context.
  record() {
    const q = this.heard ? (this.heard.dataset.t || '').trim() : '';
    const a = this.said ? (this.said.dataset.t || '').trim() : '';
    this.heard = null;
    this.said = null;
    if (!q && !a) return;
    if (q) history.push({ role: 'user', text: q });
    if (a) history.push({ role: 'model', text: a });
    persist();
    fetch('/api/voice', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
      body: JSON.stringify({ action: 'log', q, a, cid, page: location.pathname, turn: this.turn++ })
    }).catch(() => { /* a lost record never interrupts the visitor */ });
  }

  play(data) {
    const bin = atob(data);
    const samples = new Float32Array(Math.floor(bin.length / 2));
    for (let i = 0; i < samples.length; i++) {
      const v = bin.charCodeAt(i * 2) | (bin.charCodeAt(i * 2 + 1) << 8);
      samples[i] = (v >= 0x8000 ? v - 0x10000 : v) / 32768;
    }
    const buf = this.out.createBuffer(1, samples.length, 24000);
    buf.copyToChannel(samples, 0);
    const src = this.out.createBufferSource();
    src.buffer = buf;
    src.connect(this.out.destination);
    const at = Math.max(this.out.currentTime + 0.04, this.playAt);
    src.start(at);
    this.playAt = at + buf.duration;
    this.playing.add(src);
    act('talk');
    setState('Talking');
    src.onended = () => {
      this.playing.delete(src);
      if (!this.playing.size && !this.ended) { act('listen'); setState('Listening'); }
    };
  }

  hush() {
    this.playing.forEach((s) => { s.onended = null; try { s.stop(); } catch (e) { /* already stopped */ } });
    this.playing.clear();
    this.playAt = 0;
    act('listen');
    setState('Listening');
  }

  fail(message) { this.stop(message || 'My voice dropped out. You can still type to me.'); }

  stop(message) {
    if (this.ended) return;
    this.ended = true;
    this.record();
    clearTimeout(this.limit);
    if (this.node) this.node.port.onmessage = null;
    if (this.ws && this.ws.readyState <= 1) this.ws.close();
    if (this.stream) this.stream.getTracks().forEach((track) => track.stop());
    this.hush();
    if (this.source) this.source.disconnect();
    if (this.mic) this.mic.close();
    if (this.out) this.out.close();
    voice = null;
    setMic(false);
    setState('Ready');
    act('idle');
    if (message) bubble('bot', message);
  }
}

function setMic(on) {
  micButton.setAttribute('aria-pressed', String(on));
  micButton.setAttribute('aria-label', on ? 'Stop talking to Kami' : 'Talk to Kami with your voice');
  micButton.replaceChildren(icon(on ? 'stop' : 'mic'));
}

async function toggleVoice() {
  if (voice) { voice.stop(); return; }
  if (!navigator.mediaDevices || !window.AudioWorkletNode) {
    bubble('bot', "This browser won't let me hear you, so typing it is.");
    return;
  }
  voice = new Voice();
  const mine = voice;
  chips.hidden = true;
  setMic(true);
  setState('Connecting');
  try {
    await mine.start();
  } catch (e) {
    const denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
    mine.fail(denied ? "I can't hear you yet: your browser has the mic blocked for this site. You can type instead." : e && e.say);
  }
}

// ---- open and close
export function open() {
  document.body.classList.add('kami-open');
  launchButton.setAttribute('aria-expanded', 'true');
  panel.setAttribute('aria-hidden', 'false');
  const mv = getViewer && getViewer();
  if (mv) {
    if (mv.loaded) act('wave', 2.4); else mv.addEventListener('load', () => act('wave', 2.4), { once: true });
  }
  if (!matchMedia('(max-width: 720px)').matches) input.focus();
}

function close() {
  if (voice) voice.stop();
  document.body.classList.remove('kami-open');
  launchButton.setAttribute('aria-expanded', 'false');
  panel.setAttribute('aria-hidden', 'true');
  launchButton.focus();
}

function buildPanel() {
  stateLine = h('span', { class: 'k-state', 'aria-live': 'polite' }, ['Ready']);
  const closeBtn = h('button', { type: 'button', class: 'k-close', 'aria-label': 'Close chat' }, ['×']);
  log = h('div', { class: 'k-log', 'aria-live': 'polite', 'aria-relevant': 'additions' });
  chips = h('div', { class: 'k-chips' });
  input = h('input', { type: 'text', maxlength: String(MAX_CHARS), autocomplete: 'off', enterkeyhint: 'send', 'aria-label': 'Type your message', placeholder: 'Ask Kami' });
  micButton = h('button', { type: 'button', class: 'k-round k-mic', 'aria-pressed': 'false', 'aria-label': 'Talk to Kami with your voice' }, [icon('mic')]);
  const send = h('button', { type: 'submit', class: 'k-round k-send', 'aria-label': 'Send' }, [icon('send')]);
  const form = h('form', {}, [input, micButton, send]);
  panel.append(
    h('div', { class: 'k-head' }, [h('div', { class: 'k-name' }, ['Kami', stateLine]), closeBtn]),
    log, chips, form,
    h('p', { class: 'k-note' }, [NOTE + ' ', h('a', { href: PRIVACY }, ['Privacy'])])
  );
  return { form, closeBtn };
}

export function mount(opts) {
  ({ stage, button: launchButton, getViewer } = opts);
  panel = h('section', { id: 'kami-panel', role: 'dialog', 'aria-label': 'Chat with Kami, the Attesté assistant', 'aria-hidden': 'true' });
  const { form, closeBtn } = buildPanel();
  document.body.appendChild(panel);

  CHIPS.forEach((c) => {
    const b = h('button', { type: 'button' }, [c]);
    b.addEventListener('click', () => ask(c));
    chips.appendChild(b);
  });

  if (history.length) {
    history.forEach((m) => bubble(m.role === 'user' ? 'me' : 'bot', m.text));
    chips.hidden = true;
  } else {
    bubble('bot', HELLO);
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const typed = input.value;
    input.value = '';
    ask(typed);
  });
  closeBtn.addEventListener('click', close);
  micButton.addEventListener('click', toggleVoice);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && document.body.classList.contains('kami-open')) close();
  });
}
