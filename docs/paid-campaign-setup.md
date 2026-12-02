# Attesté paid campaigns: setup plan (2026-12-02)

A plan for Charl. Nothing here has been done. Every step that spends
money, accepts terms or adds billing is his. Links for each placement are
in `docs/utm-links.md` ("Paid ads").

## Where things stand (read live 2026-12-02)

- **Every Attesté ad so far ran on Charl's personal ad account**
  (`306736291370325`), as Instagram boosts. That account is not
  connected to the Atteste Pixel (`2040419150235877`) or the app, so Meta
  could only optimise for clicks and profile visits:
  - "There is an invoice on Johan's…" (2026-11-30): R168.31, 334 link
    clicks at R0.50, paused. Zero real signups the same week.
  - "The record lives on your phone…" (Sep): R324.33, optimised for
    Instagram profile visits.
  - "Instagram Post" (Aug): R146.61, optimised for Instagram profile
    visits.
- **"Atteste Marketing"** (`1065032989395118`, Yield SPM business) has
  never run a campaign and has **no payment method**.
- **Google Ads** `742-477-1643` is linked to GA4 with app conversions
  imported, and has no campaigns.
- **Meta app events** are on main (Atteste #754) and ship in 1.2.1,
  still off until Remote Config `meta_app_events_enabled` and the user's
  "Ad measurement (Meta)" opt-in.
- **RevenueCat → Meta** (purchases and renewals) is set up and waiting on
  the Conversions API token.
- **The web app** (`atteste-b6409.web.app`), where web signups happen,
  has **no Meta Pixel**. Web ads can't optimise for a signup. The deepest
  web event Meta sees is `AppDownloadClick` on atteste.art.

## Step 0: stop using the personal account (Charl, 5 minutes)

Run every Attesté ad from "Atteste Marketing". Boosting from the Instagram
app picks the personal account by default. Boost from Meta Business Suite
or Ads Manager with "Atteste Marketing" selected.

## Step 1: make "Atteste Marketing" usable (Charl)

1. Business Settings → Ad accounts → Atteste Marketing → add a payment
   method.
2. Ads Manager → Events Manager: confirm "Atteste Pixel" is connected to
   this ad account.
3. Events Manager → Custom conversions → create **"Store badge click"**
   from the custom event `AppDownloadClick`. Optional: a second one,
   **"Artist early access"**, from `CompleteRegistration`.

## Step 2: web campaign to atteste.art (can start once Step 1 is done)

| Setting | Value |
|---|---|
| Objective | Sales or Leads, optimising for the custom conversion "Store badge click" |
| Fallback | If it gets under ~10 conversions a week, optimise for Landing page views instead |
| Website URL | `https://atteste.art/` (or a feature page) |
| URL parameters | `utm_source=meta&utm_medium=paid-social&utm_campaign=<slug>&utm_content={{ad.id}}&utm_term={{site_source_name}}` |
| Audience | South Africa first; art and collecting interests; Advantage+ audience on |
| Creative | The posts that already earned cheap clicks (the invoice post at R0.50 a click) |
| Budget | Charl's call. Meta's floor on this account is R17.46 a day |
| Run | 14 days before judging; change one thing at a time |

Judge it on **signups by campaign** in `scripts/attribution_report.js`
(Atteste repo), not on clicks. A web signup carries the slug. Android
store installs carry it through the Play referrer. iOS installs show only
in App Store Connect → Campaigns under `ct=meta-<slug>`.

## Step 3: app-install campaigns (after 1.2.1 is live and Remote Config is on)

Prerequisites: 1.2.1 released on both stores; Remote Config
`meta_app_events_enabled` = true; the RevenueCat Meta token pasted.

| Setting | Value |
|---|---|
| Objective | App promotion, Atteste app (Meta app `999443906215766`) |
| Optimise for | App installs to start; switch to the app event `fb_mobile_tutorial_completion` (first artwork added) once it records ~10 a week |
| iOS destination | Collectors custom product page once Apple approves it (check that Meta offers custom product pages in the ad setup; not verified) |
| Measurement | Meta app events for users who opted in, plus Apple's aggregated measurement (SKAN/AEM) for everyone else. Expect low iOS numbers: Meta only sees an iOS user who ticks the opt-in AND allows tracking |

Don't optimise for purchase yet; there are too few to learn from.

## Step 4: Google, later

Wait until Meta shows which audience and message produce signups. Then:

- **Android App campaign** in `742-477-1643`, optimising for the imported
  Firebase `first_open`, then a first-artwork event once marked as a key
  event in GA4. The Play referrer already records the source.
- **Search** only for clear-intent terms (e.g. "art inventory app",
  "certificate of authenticity app"), final URL tagged
  `utm_source=google&utm_medium=cpc&utm_campaign=<slug>`, auto-tagging on.

## Gaps worth fixing in code (not done)

1. **Meta Pixel on the web app** (consent-gated, same opt-in as the native
   app), so web campaigns can optimise for `CompleteRegistration`. This is
   an Atteste app-repo change plus a privacy-notice check.
2. **`utm_content` / `utm_term` are dropped** by the app's attribution
   capture (only source, medium and campaign are stored). Fine for now;
   add `content` if per-ad signup counts are wanted.

## What not to do

- No custom-audience uploads of user emails: POPIA s69 needs the person's
  opt-in or existing-customer status, and the privacy notice would need to
  say so.
- No boosting from the personal account, even for a quick test. It can't
  be measured against signups.
