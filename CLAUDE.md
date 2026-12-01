# CLAUDE.md — Attesté Project Context

## What is Attesté?

Attesté is an art collection management platform (atteste.art) targeting art collectors, artists, galleries, advisors, and institutions. It offers provenance tracking, AI-powered art discovery, certificates of attestation, and collection management tools.

**B2C (Collectors)** — USD primary pricing on App Store + Play Store:
- Explorer (free, forever)
- Collector ($9.99/mo or $99.99/yr — save ~17%)
- Premium ($19.99/mo or $199.99/yr — save ~17%)
- Patron (free by invitation; resolves to Premium + patron badge)

**B2A (Artists)** — pure annual + monthly subscriptions:
- Studio ($14.99/mo or $149.99/yr · 14-day free trial · 50 works · 5 source certs/mo)
- Professional ($24.99/mo or $249.99/yr · 500 works · unlimited certs · analytics)
- Represented (free, gallery-paid; provisioned by Pro/Enterprise galleries)

**B2B (Galleries)** — pure annual subscriptions, no physical kit, no setup fees:
- Boutique ($495/yr · ~$41/mo equivalent · 50 artworks · 6 exhibitions · 30% off year 1 for first 25 founding galleries)
- Professional ($1,188/yr · ~$99/mo · 200 artworks · 12 exhibitions · AI social posts)
- Enterprise ($1,908/yr · ~$159/mo · unlimited artworks/exhibitions · promotion push to matched collectors · priority support)

The previous "Gallery Launch Kit" (R5,000 once-off) was deprecated 2026-04-24 and removed from all live pages.

## Project Structure

- `index.html` — Main marketing website homepage. **Since 2026-10-25 it is BUILT** by `python3 scripts/landing/build.py` from `scripts/landing/body.part` (the v2 design) plus the shared head/FAQ/form/footer/scripts taken verbatim from `classic.html`. Edit `body.part` (or `classic.html` for the shared parts), then rebuild — never hand-edit `index.html`. Media lives in `assets/landing/` (Higgsfield-animated demo paintings; real app capture frames).
- `classic.html` — the previous homepage, `noindex`, canonical `/`, served at `/classic` for rollback (exempt in `scripts/seo/check.mjs` NOT_INDEXED)
- `features.html` — Features page
- `galleries.html` — Dedicated gallery page (Boutique / Professional / Enterprise annual tiers, ROI, founding gallery discount)
- `artists.html` — Dedicated artists page (Studio / Professional / Represented tiers, source certificates, public profile)
- `coa/` + `claim/` — free, no-signup COA generator (`/coa/`, four medium guides) and its QR landing (`/claim/`, noindex). **Built** by `python3 scripts/coa/build.py` (then `node scripts/asset-versions.mjs`); logic in `assets/js/coa-core.js` (shared payload contract — do not change), `coa.js`, `claim.js`; jsPDF 4.2.1 + qrcode-generator 1.4.4 are self-hosted pinned npm builds in `assets/js/`. Test: `node scripts/coa/test-coa.mjs`.
- `assets/js/consent.js` — cookie banner and the ONLY file allowed to touch GA or the Meta Pixel. Analytics consent alone sends `generate_lead` (from `data-fb-events="Lead"`, via `GA_PAGE_EVENTS`) and `app_download_click` with `{ store }` to GA; `node scripts/test-consent-events.mjs` proves each event reaches only the service the visitor accepted. It also sends Google Consent Mode v2 (since 2026-11-12): all four signals are set to denied before gtag.js is requested, Analytics grants `analytics_storage` only, and Marketing grants `ad_storage`, `ad_user_data` and `ad_personalization`; gtag.js still loads only on an analytics yes, so with Marketing alone Google receives nothing. The same test asserts all four tick combinations. The only Google id on the site is the Analytics one: no Google Ads (`AW-`) or Tag Manager (`GTM-`) tag belongs here, and `--check` fails on one. Which pages load it is policy in `scripts/inject_consent.py` (CI: `--check`): new pages default to marketing, private pages go in `EXCLUDE` with a reason. Events: `data-fb-events` / `data-fb-content` on the tag, `data-fb-click` on an element; store links are tracked by host. The COA generator (`coa/index.html`) is in `EXCLUDE`: it shows what the visitor enters and promises that stays on the device. Every page with the tag needs a `<footer>`: consent.js adds the Cookie preferences link there. Automatic configuration and the Pixel dataset's "detailed page and product info" setting are on (Charl, 2026-11-05), so Meta receives button clicks and page text and its AI may read what a tagged page shows. Automatic website matching must stay off in Events Manager: Meta's script reads form values when it is on, and the notices say typed text is not sent. Measure Pixel changes in a normal headed Chrome window with `facebook.com` answered locally; headless sends nothing, and never override the user agent: a page with a login, a file picker or a visitor's own records goes in `EXCLUDE`, and `--check` also requires the disclosure in the notices and banner. When the banner promises something new, bump `STORAGE_KEY` in consent.js. After adding a page: `python3 scripts/inject_consent.py && node scripts/asset-versions.mjs`. Form leads: every Netlify form carries empty hidden `meta_*` fields (`--check` enforces); after a marketing yes consent.js fills them on submit and `/thanks` fires `Lead` with the same `eventID` that `netlify/functions/submission-created.mjs` sends server-side (Conversions API, `scripts/meta/capi.mjs`, off unless `META_CAPI=on` + `META_CAPI_TOKEN`; hashed email stays off behind `META_CAPI_USER_DATA` because the notices promise no email). Labels in `LEAD_FORMS` must match in both files. See `docs/meta-capi-handoff.md`; test: `node --test scripts/meta/test-capi.mjs`.
- `scripts/inject_social.py` — the footer social links, on every page that has a `<footer>`. The five links are read from the footer of `classic.html` (the one the homepage build copies), so to add, remove or re-point a profile edit `classic.html`, run `python3 scripts/landing/build.py`, then `python3 scripts/inject_social.py`. CI runs `--check`, which also fails on any TikTok link, or a Facebook link to any Page but the one in that footer. `privacy.html` is exempt: the notice changes only through legal review. After adding a page with a footer: `python3 scripts/inject_social.py`.
- `_headers` — Netlify HTTP security headers
- `_redirects` — Netlify redirect rules
## Marketing Personas (11 total)

Full persona definitions and marketing strategy live in the **private** repo
`AlterYield/atteste-website-internal` (moved out of this repo when it went
public on 2026-08-10). Always reference these when doing marketing,
copywriting, or UX work.

### Consumer Personas (C1–C8)

| ID | Name | Archetype | Age | Tier |
|----|------|-----------|-----|------|
| C1 | Mia Chen | The Art-Curious Explorer | 22–30 | Free |
| C2 | James Whitfield | The Weekend Gallery Hopper | 28–38 | Free → Collector |
| C3 | Priya Naidoo | The Emerging Collector | 30–42 | Collector ($9.99/mo) |
| C4 | David Park | The Digital-Native Collector | 27–40 | Collector ($9.99/mo) |
| C5 | Catherine Harrington-Lloyd | The Serious Collector | 42–60 | Collector → Premium |
| C6 | Richard de Villiers | The Legacy Collector | 55–75 | Premium ($19.99/mo) |
| C7 | Zanele Khumalo | The Art World Traveller | 30–50 | Collector → Premium |
| C8 | Thabo Mokoena | The Art Fair Addict | 32–55 | Collector ($9.99/mo) |

### B2A Personas (Artists)

| ID | Name | Archetype | Tier |
|----|------|-----------|------|
| A1 | _Working artist_ | Studio practitioner publishing source certificates | Studio ($14.99/mo, 14-day trial) |
| A2 | _Professional artist_ | Established practice with archive + analytics | Professional ($24.99/mo) |
| A3 | _Represented artist_ | Gallery-paid, no direct billing | Represented (free, gallery-paid) |

### B2B Personas (B1–B3)

| ID | Name | Archetype | Tier |
|----|------|-----------|------|
| B1 | Sarah van der Merwe | The Gallery Director | Gallery: Boutique → Professional ($495/yr → $1,188/yr) |
| B2 | Michael Hartley | The Art Advisor | Gallery: Professional ($1,188/yr) |
| B3 | Nomsa Dlamini | The Institutional Curator | Gallery: Enterprise ($1,908/yr) |

### Persona Detail + Strategy Files

All detail files (persona deep-dives `01`/`02a`–`02i`, FOMO strategy
`03a`–`03f`) live under `marketing/` in the private
`AlterYield/atteste-website-internal` repo.

## Key Markets

- **Primary (Launch):** South Africa, United Kingdom, United States
- **Secondary (6–12 months):** Australia, Netherlands, Germany, UAE
- **Tertiary (12–24 months):** France, Italy, Japan, South Korea, Nigeria, Kenya

## Working with Marketing Content

When asked to create copy, campaigns, emails, ads, or any marketing material:
1. Read the relevant persona files in `atteste-website-internal/marketing/` for tone, pain points, desires, and FOMO triggers
2. Reference `03c-fomo-content-templates.md` there for the messaging matrix
3. Match content to the appropriate persona segment and tier
4. Follow the FOMO ethics charter in `03e-fomo-tactics.md`

## Definition of done for ANY site change — SEO/GEO + claims (standard, Charl 2026-10-11)

A website change is not finished until both gates pass locally and in CI:

1. **Claim gate** — `node scripts/claims/check.mjs` (every visible claim on a live|shipping Promise-Ledger entry).
2. **SEO/GEO gate** — `node scripts/seo/sync-sitemap.mjs && node scripts/seo/check.mjs`:
   one `<h1>`, title 15–70 chars, meta description 50–170, canonical = sitemap URL, `og:*` + `twitter:card`,
   valid JSON-LD, sitemap `<lastmod>` ≥ the file's last commit, AI search crawlers allowed in `robots.txt`,
   `llms.txt` present. New top-level pages go in `sitemap.xml` (or `NOT_INDEXED` with a reason).
3. **Content pass** (judgement, not automated): run the `seo-geo` skill on changed pages — front-load a
   self-contained answer in the first ~60 words, question-style H2s where they fit, and update
   `llms.txt` / `llms-full.txt` + Organization JSON-LD when positioning or pages change.
