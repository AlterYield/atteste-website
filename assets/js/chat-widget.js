/* ==========================================================================
   Kami, the Attesté mascot, plus the floating social rail. One tag on every
   public page (scripts/bot/inject_widget.py owns presence; CI --check):
     <script defer src="/assets/js/chat-widget.js?v=…"></script>

   This file stays small. It draws the social rail, Kami's transparent poster
   and the launcher. The live 3D (model-viewer + kami.v1.glb) loads on idle at
   desktop width and on first open on phones; reduced motion keeps the poster.
   The panel, typed chat and voice load on first open from /assets/kami/kami.js.

   First-party and same-origin: typed questions go to /api/chat, voice gets a
   one-use token from /api/voice and then talks to Google directly. Nothing
   here touches analytics: consent.js is the only file allowed to do that.
   ========================================================================== */
(function () {
  'use strict';

  // ---- the social rail: GENERATED from the footer links in classic.html by
  // `python3 scripts/bot/sync_socials.py` (CI runs --check). Do not hand-edit.
  /* socials:start */
  var SOCIALS = [
    {"name": "Instagram", "url": "https://www.instagram.com/attesteart", "path": "M7.0301.084c-1.2768.0602-2.1487.264-2.911.5634-.7888.3075-1.4575.72-2.1228 1.3877-.6652.6677-1.075 1.3368-1.3802 2.127-.2954.7638-.4956 1.6365-.552 2.914-.0564 1.2775-.0689 1.6882-.0626 4.947.0062 3.2586.0206 3.6671.0825 4.9473.061 1.2765.264 2.1482.5635 2.9107.308.7889.72 1.4573 1.388 2.1228.6679.6655 1.3365 1.0743 2.1285 1.38.7632.295 1.6361.4961 2.9134.552 1.2773.056 1.6884.069 4.9462.0627 3.2578-.0062 3.668-.0207 4.9478-.0814 1.28-.0607 2.147-.2652 2.9098-.5633.7889-.3086 1.4578-.72 2.1228-1.3881.665-.6682 1.0745-1.3378 1.3795-2.1284.2957-.7632.4966-1.636.552-2.9124.0564-1.2809.0697-1.6898.0634-4.948-.0063-3.2583-.021-3.6668-.0817-4.9465-.0607-1.2797-.264-2.1487-.5633-2.9117-.3084-.7889-.72-1.4568-1.3876-2.1228C21.2982 1.33 20.628.9208 19.8378.6165 19.074.321 18.2017.1197 16.9244.0645 15.6471.0093 15.236-.005 11.977.0014 8.718.0076 8.31.0215 7.0301.084m.1402 21.6932c-1.17-.0509-1.8051-.2453-2.2287-.408-.5606-.216-.96-.4771-1.3819-.895-.422-.4178-.6811-.8186-.9-1.378-.1644-.4234-.3624-1.058-.4171-2.228-.0595-1.2645-.072-1.6442-.079-4.848-.007-3.2037.0053-3.583.0607-4.848.0508-1.169.2463-1.805.408-2.2282.216-.5613.4762-.96.895-1.3816.4188-.4217.8184-.6814 1.3783-.9003.4231-.1649 1.0577-.3618 2.2272-.4174 1.2655-.0596 1.6447-.0723 4.848-.0794 3.2033-.007 3.5835.005 4.8495.0608 1.169.0508 1.8053.2445 2.228.408.5608.216.96.4762 1.3816.895.4216.4188.6816.8184.9009 1.3783.1654.4218.3619 1.056.4168 2.2263.0599 1.2645.0738 1.6442.0796 4.848.0058 3.2037-.0055 3.5836-.061 4.848-.051 1.17-.245 1.8053-.408 2.2294-.216.5604-.4763.96-.8954 1.3814-.419.4215-.8181.6804-1.3783.8996-.4224.1649-1.0577.3617-2.226.4174-1.2656.0595-1.6448.0723-4.8493.0793-3.2045.007-3.5825-.006-4.848-.0608M16.953 5.5864A1.44 1.44 0 1 0 18.39 4.144a1.44 1.44 0 0 0-1.437 1.4424M5.8385 12.012c.0067 3.4032 2.7706 6.1557 6.173 6.1493 3.4026-.0065 6.157-2.7701 6.1506-6.1733-.0065-3.4032-2.771-6.1565-6.174-6.1498-3.403.0067-6.156 2.771-6.1496 6.1738M8 12.0048a4 4 0 1 1 4.008 3.9921A3.9996 3.9996 0 0 1 8 12.0048"},
    {"name": "X", "url": "https://x.com/Atteste_art", "path": "M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z"},
    {"name": "Pinterest", "url": "https://www.pinterest.com/Atteste_Art", "path": "M12.017 0C5.396 0 .029 5.367.029 11.987c0 5.079 3.158 9.417 7.618 11.162-.105-.949-.199-2.403.041-3.439.219-.937 1.406-5.957 1.406-5.957s-.359-.72-.359-1.781c0-1.663.967-2.911 2.168-2.911 1.024 0 1.518.769 1.518 1.688 0 1.029-.653 2.567-.992 3.992-.285 1.193.6 2.165 1.775 2.165 2.128 0 3.768-2.245 3.768-5.487 0-2.861-2.063-4.869-5.008-4.869-3.41 0-5.409 2.562-5.409 5.199 0 1.033.394 2.143.889 2.741.099.12.112.225.085.345-.09.375-.293 1.199-.334 1.363-.053.225-.172.271-.402.165-1.495-.69-2.433-2.878-2.433-4.646 0-3.776 2.748-7.252 7.92-7.252 4.158 0 7.392 2.967 7.392 6.923 0 4.135-2.607 7.462-6.233 7.462-1.214 0-2.354-.629-2.758-1.379l-.749 2.848c-.269 1.045-1.004 2.352-1.498 3.146 1.123.345 2.306.535 3.55.535 6.607 0 11.985-5.365 11.985-11.987C24.003 5.367 18.635.001 12.017.001z"},
    {"name": "YouTube", "url": "https://www.youtube.com/channel/UC_MCYTDgjwHZ2j1O0niYUaQ", "path": "M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"},
    {"name": "Facebook", "url": "https://www.facebook.com/1135871209601879", "path": "M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z"}
  ];
  /* socials:end */

  // ---- WhatsApp click-to-chat. SWITCHED OFF while NUMBER is empty: nothing is
  // drawn and nothing links. Switch on by putting Attesté's OWN WhatsApp
  // Business number here, digits only with the country code (e.g. '27…'), once
  // the number is registered and someone answers it. Never the Alter demo
  // number. scripts/bot/test-kami.mjs fails if NUMBER is set while the WhatsApp
  // paragraph (id="whatsapp") is missing from ai-disclosure.html, or if it is
  // a number we know is not Attesté's.
  var WHATSAPP = { NUMBER: '', TEXT: "Hi Attesté, I'd like to know more" };
  // The official WhatsApp glyph, unmodified (Simple Icons "whatsapp").
  var WHATSAPP_PATH = 'M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"';

  function whatsappUrl() {
    var n = String(WHATSAPP.NUMBER || '');
    if (!/^[1-9][0-9]{7,14}$/.test(n)) return '';
    return 'https://wa.me/' + n + '?text=' + encodeURIComponent(WHATSAPP.TEXT);
  }
  window.ATTESTE_CONTACT = { whatsappUrl: whatsappUrl };

  var POSTER = '/assets/kami/kami-poster.webp';
  var GLB = '/assets/kami/kami.v2.glb';
  var VIEWER = '/assets/vendor/model-viewer/model-viewer-4.3.1.min.js';
  var MESHOPT = '/assets/vendor/model-viewer/meshopt-switch.js';
  var PANEL = '/assets/kami/kami.js?v=1';
  var CSS = '/assets/kami/kami.css?v=1';

  var reduceMotion = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  function el(tag, attrs, parent) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    if (parent) parent.appendChild(node);
    return node;
  }

  function svgIcon(path, parent) {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    var p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', path);
    svg.appendChild(p);
    parent.appendChild(svg);
  }

  var rail, stage, button;

  function drawRail() {
    document.body.classList.add('kami-rail');
    rail = el('nav', { id: 'kami-social', 'aria-label': 'Attesté on social media' }, document.body);
    var wa = whatsappUrl();
    var links = wa ? [{ name: 'WhatsApp', url: wa, path: WHATSAPP_PATH, cta: 'whatsapp' }].concat(SOCIALS) : SOCIALS;
    links.forEach(function (s) {
      var attrs = { href: s.url, target: '_blank', rel: 'noopener', 'aria-label': s.name + ' (opens in a new tab)', title: s.name };
      if (s.cta) { attrs['data-cta'] = s.cta; attrs['class'] = 'k-wa'; }
      svgIcon(s.path, el('a', attrs, rail));
    });
  }

  function drawLauncher() {
    stage = el('div', { id: 'kami-stage' }, document.body);
    el('img', { src: POSTER, alt: '', width: '320', height: '320', decoding: 'async', class: 'k-poster' }, stage);
    button = el('button', { id: 'kami-open', type: 'button', 'aria-label': 'Talk to Kami, the Attesté assistant', 'aria-expanded': 'false' }, document.body);
    el('span', { class: 'k-hello' }, button).textContent = 'Psst. Ask me anything.';
    button.addEventListener('click', open);
    try {
      if (!sessionStorage.getItem('kami_hello')) {
        setTimeout(function () { button.classList.add('k-say'); }, 2500);
        setTimeout(function () { button.classList.remove('k-say'); }, 9000);
        sessionStorage.setItem('kami_hello', '1');
      }
    } catch (e) { /* private window: skip the hello */ }
  }

  var viewer = null;

  // One model-viewer for the launcher and the open panel; the stage changes size.
  function live3d() {
    if (viewer || reduceMotion) return Promise.resolve(viewer);
    return import(VIEWER).then(function () {
      if (viewer) return viewer;
      // Switch on model-viewer's bundled meshopt decoder (kami.v2.glb is meshopt-compressed).
      var MV = customElements.get('model-viewer');
      if (MV && !MV.meshoptDecoderLocation) MV.meshoptDecoderLocation = MESHOPT;
      var mv = el('model-viewer', {
        src: GLB, alt: 'Kami, a paint-swirled chameleon in a navy beret', 'animation-name': 'idle', autoplay: '',
        'animation-crossfade-duration': '240', 'camera-orbit': '-30deg 82deg 100%', 'field-of-view': '24deg',
        'disable-zoom': '', 'disable-pan': '', 'disable-tap': '', 'interaction-prompt': 'none', exposure: '1.0',
        'shadow-intensity': '0.4', 'shadow-softness': '1', loading: 'eager', reveal: 'auto', tabindex: '-1'
      });
      el('div', { slot: 'progress-bar' }, mv); // the poster is the loading state
      mv.addEventListener('load', function () { stage.classList.add('k-live'); });
      stage.appendChild(mv);
      viewer = mv;
      return mv;
    }).catch(function () { return null; });
  }

  var panelModule = null;

  function open() {
    try { document.dispatchEvent(new CustomEvent('atteste:kami-open')); } catch (e) { /* old browser */ }
    live3d();
    if (panelModule) { panelModule.open(); return; }
    button.classList.add('k-busy');
    import(PANEL).then(function (m) {
      panelModule = m;
      m.mount({ stage: stage, button: button, getViewer: function () { return viewer; } });
      m.open();
    }).catch(function () {
      location.href = '/help/contact';
    }).then(function () { button.classList.remove('k-busy'); });
  }

  // Stand clear of the cookie banner. consent.js pins #atteste-consent to the
  // bottom of the viewport; sitting over its "Deny" button is a consent problem,
  // not a cosmetic one. Everything here stays hidden while the banner shows.
  function gateOnConsentBanner() {
    var tries = 0;
    var mine = [rail, stage, button];
    function bannerVisible() {
      var b = document.getElementById('atteste-consent');
      if (!b) return false;
      var cs = getComputedStyle(b); // not offsetParent: null for every fixed element
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      return b.getBoundingClientRect().height > 0;
    }
    function settle() {
      var hide = bannerVisible();
      mine.forEach(function (n) { n.style.visibility = hide ? 'hidden' : ''; });
      return !hide;
    }
    if (settle()) return;
    var obs = new MutationObserver(function () { if (settle() || ++tries > 200) obs.disconnect(); });
    obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] });
  }

  function start() {
    el('link', { rel: 'stylesheet', href: CSS }, document.head);
    drawRail();
    drawLauncher();
    gateOnConsentBanner();
    if (matchMedia('(min-width: 900px)').matches) {
      (window.requestIdleCallback || function (f) { setTimeout(f, 1800); })(function () { live3d(); }, { timeout: 4000 });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
