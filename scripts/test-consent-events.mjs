#!/usr/bin/env node
// Proves assets/js/consent.js sends each event only to the service the visitor
// said yes to. Runs the real file against a stub page: needs no browser, network
// or dependency. A guard that has never been seen to fail is not a guard, so the
// same checks then run against broken copies and must catch every one.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SRC = fs.readFileSync(new URL('../assets/js/consent.js', import.meta.url), 'utf8');
const KEY = 'atteste_consent_v2';

function link(hostname, protocol = 'https:') {
  const el = { hostname, protocol, closest: (sel) => (sel === 'a[href]' ? el : null) };
  return el;
}

// A Netlify form as deployed: form-name plus the four empty meta_* fields.
function form(formName) {
  const fields = { 'form-name': formName, meta_event_id: '', meta_consent: '', meta_fbp: '', meta_fbc: '' };
  const inputs = Object.fromEntries(Object.entries(fields).map(([n, value]) => [n, { value }]));
  return {
    querySelector: (sel) => inputs[(sel.match(/name="([^"]+)"/) || [])[1]] || null,
    values: () => Object.fromEntries(Object.entries(inputs).map(([n, i]) => [n, i.value])),
  };
}

// Runs consent.js once with a stored choice (null = never answered). `session`
// is shared between calls so a submit on one page can reach the thank-you page.
function page(source, { consent = null, fbEvents = '', session = new Map(), cookie = '', search = '', manageOnly = false } = {}) {
  const store = new Map(consent ? [[KEY, JSON.stringify(consent)]] : []);
  const handlers = [];
  const submits = [];
  const anEl = () => ({
    setAttribute() {}, appendChild() {}, querySelector: () => ({ addEventListener() {} }),
    parentNode: { insertBefore() {} },
  });
  const document = {
    readyState: 'complete',
    currentScript: {
      hasAttribute: (n) => n === 'data-manage-only' && manageOnly,
      getAttribute: (n) => (n === 'data-fb-events' ? fbEvents : null),
    },
    head: { appendChild() {} },
    body: { appendChild() {} },
    createElement: anEl,
    createRange: () => ({ createContextualFragment: () => ({}) }),
    getElementById: () => ({}),
    getElementsByTagName: () => [anEl()],
    querySelectorAll: () => [],
    addEventListener: (type, fn) => { if (type === 'click') handlers.push(fn); if (type === 'submit') submits.push(fn); },
    cookie,
  };
  let uuids = 0;
  const window = { document, crypto: { randomUUID: () => `00000000-0000-4000-8000-00000000000${++uuids}` } };
  const sandbox = {
    window, document, location: { search }, Date, JSON,
    sessionStorage: {
      getItem: (k) => (session.has(k) ? session.get(k) : null),
      setItem: (k, v) => session.set(k, v),
      removeItem: (k) => session.delete(k),
    },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, v),
      removeItem: (k) => store.delete(k),
    },
  };
  vm.runInNewContext(source, sandbox);
  return {
    click: (el) => handlers.forEach((fn) => fn({ target: el, preventDefault() {} })),
    submit: (el) => submits.forEach((fn) => fn({ target: el })),
    session,
    // Full fbq calls (minus init), copied out of the page's realm.
    fbq: () => JSON.parse(JSON.stringify(Array.from(window.fbq ? window.fbq.queue : [])
      .map((a) => Array.from(a)).filter((a) => a[0] !== 'init'))),
    ga: () => Array.from(window.dataLayer || [])
      .map((a) => Array.from(a))
      .filter((a) => a[0] === 'event')
      .map(([, name, params]) => (params ? `${name}:${JSON.stringify(params)}` : name)),
    gaLoaded: () => !!window.dataLayer,
    meta: () => Array.from(window.fbq ? window.fbq.queue : [])
      .map((a) => Array.from(a))
      .filter((a) => a[0] !== 'init')
      .map(([, name]) => name),
  };
}

const ANALYTICS = { analytics: true, marketing: false };
const MARKETING = { analytics: false, marketing: true };
const BOTH = { analytics: true, marketing: true };
const NEITHER = { analytics: false, marketing: false };
const LEAD = { fbEvents: 'Lead' };

const CHECKS = {
  // Arrays built inside the page are from another realm, so results are copied out.
  'no answer: Google never loads, nothing sent'(src) {
    const p = page(src, LEAD);
    p.click(link('apps.apple.com'));
    assert.equal(p.gaLoaded(), false);
    assert.deepEqual(p.meta(), []);
  },
  'said no to both: nothing sent'(src) {
    const p = page(src, { ...LEAD, consent: NEITHER });
    p.click(link('apps.apple.com'));
    assert.equal(p.gaLoaded(), false);
    assert.deepEqual(p.meta(), []);
  },
  'analytics only: lead reaches Google, not Meta'(src) {
    const p = page(src, { ...LEAD, consent: ANALYTICS });
    assert.deepEqual(p.ga(), ['generate_lead']);
    assert.deepEqual(p.meta(), []);
  },
  'analytics only: store click reaches Google, not Meta'(src) {
    const p = page(src, { consent: ANALYTICS });
    p.click(link('apps.apple.com'));
    assert.deepEqual(p.ga(), ['app_download_click:{"store":"app_store"}']);
    assert.deepEqual(p.meta(), []);
  },
  'marketing only: lead and click reach Meta, not Google'(src) {
    const p = page(src, { ...LEAD, consent: MARKETING });
    p.click(link('play.google.com'));
    assert.equal(p.gaLoaded(), false);
    assert.deepEqual(p.meta(), ['PageView', 'Lead', 'AppDownloadClick']);
  },
  'both: each service gets its own name for each moment'(src) {
    const p = page(src, { ...LEAD, consent: BOTH });
    p.click(link('play.google.com'));
    assert.deepEqual(p.ga(), ['generate_lead', 'app_download_click:{"store":"google_play"}']);
    assert.deepEqual(p.meta(), ['PageView', 'Lead', 'AppDownloadClick']);
  },
  'a page event with no Google name stays Meta-only'(src) {
    const p = page(src, { fbEvents: 'ViewContent', consent: BOTH });
    assert.deepEqual(p.ga(), []);
  },
  'a link to anywhere else sends nothing'(src) {
    const p = page(src, { consent: BOTH });
    p.click(link('example.com'));
    assert.deepEqual(p.ga(), []);
    assert.deepEqual(p.meta(), ['PageView']);
  },
  'mailto link is a Contact, with nothing from the link'(src) {
    const p = page(src, { consent: MARKETING });
    p.click(link('', 'mailto:'));
    assert.deepEqual(p.fbq(), [['track', 'PageView'], ['track', 'Contact']]);
  },
  'mailto link sends nothing without marketing consent'(src) {
    const p = page(src, { consent: ANALYTICS });
    p.click(link('', 'mailto:'));
    assert.deepEqual(p.meta(), []);
    assert.deepEqual(p.ga(), []);
  },
  'mailto on a policy page is a rights request, not a Contact'(src) {
    const p = page(src, { consent: MARKETING, manageOnly: true });
    p.click(link('', 'mailto:'));
    assert.deepEqual(p.meta(), ['PageView']);
  },
  'submit without marketing consent fills nothing and stores nothing'(src) {
    for (const consent of [null, NEITHER, ANALYTICS]) {
      const p = page(src, { consent, cookie: '_fbp=fb.1.1.2' });
      const f = form('gallery-demo-request');
      p.submit(f);
      assert.deepEqual(f.values(), { 'form-name': 'gallery-demo-request', meta_event_id: '', meta_consent: '', meta_fbp: '', meta_fbc: '' });
      assert.equal(p.session.size, 0);
    }
  },
  'consented submit: browser Lead on thanks carries the id the server gets'(src) {
    const session = new Map();
    const p = page(src, { consent: MARKETING, session, cookie: 'x=1; _fbp=fb.1.111.222; _fbc=fb.1.333.abc' });
    const f = form('gallery-demo-request');
    p.submit(f);
    const v = f.values();
    assert.match(v.meta_event_id, /^[0-9a-f-]{36}$/);
    assert.equal(v.meta_consent, 'yes');
    assert.equal(v.meta_fbp, 'fb.1.111.222');
    assert.equal(v.meta_fbc, 'fb.1.333.abc');
    const thanks = page(src, { ...LEAD, consent: MARKETING, session });
    assert.deepEqual(thanks.fbq(), [
      ['track', 'PageView'],
      ['track', 'Lead', { content_name: 'gallery-demo' }, { eventID: v.meta_event_id }],
    ]);
    assert.equal(session.size, 0, 'the record is used once');
  },
  'artist list completes a registration too; only Lead carries the id'(src) {
    const session = new Map();
    const f = form('artist-early-access');
    page(src, { consent: MARKETING, session }).submit(f);
    const id = f.values().meta_event_id;
    const thanks = page(src, { ...LEAD, consent: BOTH, session });
    assert.deepEqual(thanks.fbq(), [
      ['track', 'PageView'],
      ['track', 'Lead', { content_name: 'artist-early-access' }, { eventID: id }],
      ['track', 'CompleteRegistration', { content_name: 'artist-early-access' }],
    ]);
    assert.deepEqual(thanks.ga(), ['generate_lead']);
  },
  'no _fbc cookie: fbc is built from the fbclid in the URL'(src) {
    const f = form('atteste-updates');
    page(src, { consent: MARKETING, search: '?utm_source=fb&fbclid=AbC123' }).submit(f);
    assert.match(f.values().meta_fbc, /^fb\.1\.\d{13}\.AbC123$/);
  },
  'a form not in LEAD_FORMS is left alone'(src) {
    const p = page(src, { consent: MARKETING });
    const f = form('something-else');
    p.submit(f);
    assert.equal(f.values().meta_event_id, '');
    assert.equal(p.session.size, 0);
  },
  'thanks with no record (no consent at submit, or a revisit): plain Lead'(src) {
    const p = page(src, { ...LEAD, consent: MARKETING });
    assert.deepEqual(p.fbq(), [['track', 'PageView'], ['track', 'Lead']]);
  },
};

function failures(src) {
  return Object.entries(CHECKS).filter(([, check]) => {
    try { check(src); return false; } catch { return true; }
  }).map(([name]) => name);
}

const clean = failures(SRC);
Object.entries(CHECKS).forEach(([name]) => console.log(`${clean.includes(name) ? 'FAIL' : 'PASS'}  ${name}`));
assert.deepEqual(clean, [], 'consent.js broke a consent rule');

const BROKEN = {
  'Google click sent without analytics consent': ['if (store && loaded.analytics) window.gtag(', 'if (store) window.gtag('],
  'Google click queued before consent': ['if (store && loaded.analytics) window.gtag(', "if (store) (window.dataLayer = window.dataLayer || []).push(['event', 'x']);\n    if (store && loaded.analytics) window.gtag("],
  'Google lead dropped': ["var GA_PAGE_EVENTS = { Lead: 'generate_lead' };", 'var GA_PAGE_EVENTS = {};'],
  'Meta click sent without marketing consent': ["if (!loaded.marketing) return;\n    var tagged", 'var tagged'],
  'analytics load ignores the stored choice': ['if (consent.analytics) loadAnalytics();', 'loadAnalytics();'],
  'link text sent to Google': ['{ store: store });\n    if (!loaded.marketing)', "{ store: store, text: 'x' });\n    if (!loaded.marketing)"],
  'form fields filled without marketing consent': ['if (!consent || !consent.marketing) {', 'if (false) {'],
  'browser Lead loses its event id': ["ev === 'Lead' ? lead.id : undefined", 'undefined'],
  'mailto Contact on policy pages': ["link.protocol === 'mailto:' && !manageOnly", "link.protocol === 'mailto:'"],
};
for (const [name, [from, to]] of Object.entries(BROKEN)) {
  assert.ok(SRC.includes(from), `stale mutation: ${name}`);
  assert.notDeepEqual(failures(SRC.replace(from, to)), [], `not caught: ${name}`);
  console.log(`PASS  caught: ${name}`);
}
console.log(`${Object.keys(CHECKS).length} checks, ${Object.keys(BROKEN).length} broken copies caught`);
