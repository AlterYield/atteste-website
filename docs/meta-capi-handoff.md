# Meta tracking on atteste.art: events, Conversions API, and what Charl has to do

Dataset **"Atteste Pixel" `2040419150235877`** (Yield SPM portfolio `1769024997391775`).
Checked 2026-12-01 through the Meta Ads API: active, browser events last fired 2026-11-29,
**no server event ever** (`server_last_fired_time` 1970), automatic advanced matching **off** (keep it off).

## Event map (all of it is consent-gated, as before)

Nothing below fires before the visitor ticks **Marketing** in the cookie banner. Without that yes
`consent.js` loads no pixel, fills no form field, stores nothing, and the server sends nothing.

| Moment | Browser (Pixel) | Server (Conversions API) |
|---|---|---|
| Any tagged page | `PageView` | none |
| Home, features, artists, galleries, sell, compare, COA guides | `ViewContent` `{content_name: <fixed page label>}` | none |
| Gallery demo form submitted (`gallery-demo-request`) | `Lead` `{content_name:"gallery-demo"}` with `eventID` | `Lead` with the **same** `event_id` |
| Artist early-access list joined (`artist-early-access`, artists page + Atelier Notes) | `Lead` `{content_name:"artist-early-access"}` with `eventID`, plus `CompleteRegistration` | `Lead`, same `event_id` |
| Updates email list (`atteste-updates`, homepage) | `Lead` `{content_name:"updates"}` with `eventID` | `Lead`, same `event_id` |
| Any `mailto:` link on a marketing page; tagged "Book a demo" / gallery-contact buttons | `Contact` (no link text, no address) | none |
| App Store / Google Play links | `AppDownloadClick` `{store}` (custom) | none |
| Galleria buttons | `LaunchGalleria` (custom), `InitiateCheckout` on the gallery pricing buttons | none |

`mailto:` links on the policy pages (`data-manage-only`: privacy, terms, cookies...) do **not**
fire `Contact`: there an email link is a rights request, not a lead.

### How the Lead pair shares one id

1. On submit, `consent.js` (only with a marketing yes) fills the form's hidden, otherwise empty
   fields `meta_event_id` (`crypto.randomUUID()`), `meta_consent=yes`, `meta_fbp` (`_fbp` cookie) and
   `meta_fbc` (`_fbc` cookie, or built from `fbclid` in the URL), and keeps `{id, form}` in
   `sessionStorage` for 30 minutes.
2. Netlify Forms stores the submission and redirects to `/thanks.html`, where `consent.js` fires
   `fbq('track','Lead',{content_name},{eventID})` with that id and deletes the record (a revisit, or a
   visitor who said yes only on the thank-you page, gets the old plain `Lead`).
3. For every **verified** submission (spam and honeypot rejects never arrive) Netlify runs
   `netlify/functions/submission-created.mjs`, which calls `scripts/meta/capi.mjs`. It POSTs
   one `Lead` to `https://graph.facebook.com/v27.0/2040419150235877/events` with
   `action_source:"website"`, the same `event_id`, `event_source_url` (atteste.art only, no query or
   hash), `custom_data.content_name`, and `user_data`: `client_ip_address` and `client_user_agent`
   from Netlify's submission record, `fbp`, `fbc`. Meta keeps one of the pair.
4. Fire and forget: 3-second timeout, never throws, the function always answers 200, and the
   submission was stored before the function ran, so Meta can never break a form.

The IP comes from the submission record (`payload.data.ip`), not `x-nf-client-connection-ip`:
an event-triggered function is called by Netlify, not by the visitor, so that header would be
Netlify's own address.

### Flags (Netlify env, scope must include **Functions**)

| Var | Default | Effect |
|---|---|---|
| `META_CAPI` | unset = off | `on` enables the server Lead |
| `META_CAPI_TOKEN` | unset | the dataset's CAPI access token; without it nothing is sent |
| `META_CAPI_USER_DATA` | unset = off | `on` adds SHA-256 of the normalised email (`em`) and phone (`ph`). **Leave off**: see below |
| `META_CAPI_TEST_CODE` | unset | routes events to Events Manager > Test events. Delete after testing |

**Why `em`/`ph` are off:** `privacy.html` 10.4 and `cookies.html` 2.4 currently promise
"We do not add your name, email address or anything you type to these events" and "We do not
use Meta's advanced matching features". Hashed email is exactly that, so it stays off until the
notice changes through legal review.

## Charl's steps

1. **Merge the PR.** A push to `main` deploys atteste.art (Netlify is linked to the repo again).
   With no env vars set, the only live change is browser-side: `Lead` now carries an `eventID` and
   a form label, `CompleteRegistration` on the artist list, `Contact` on email links.
2. **Approve the notice wording** (below) through the usual legal review and publish it with the
   next privacy/cookies version, **before** step 4. The server copy is new: today the notice only
   describes the pixel.
3. **Generate the token:** Events Manager → dataset **Atteste Pixel (2040419150235877)** →
   **Settings** → **Conversions API** → *Set up manually* / **Generate access token**. Copy it once.
4. **Set the env vars** (from the website repo folder, Netlify CLI logged in to the Atteste team):

   ```sh
   netlify env:set META_CAPI_TOKEN <paste-token-here> --context production --scope functions --secret --site 9fe2eb6d-9b5e-4f2c-90d6-f342fe097a73
   netlify env:set META_CAPI on --context production --scope functions --site 9fe2eb6d-9b5e-4f2c-90d6-f342fe097a73
   ```

   Env values are frozen per deploy: trigger a redeploy afterwards (Deploys → Trigger deploy, or
   push any commit).
5. **Verify with Test events:**
   - Events Manager → Atteste Pixel → **Test events** → copy the test code (e.g. `TEST12345`).
   - `netlify env:set META_CAPI_TEST_CODE TEST12345 --context production --scope functions --site 9fe2eb6d-9b5e-4f2c-90d6-f342fe097a73`, then redeploy.
   - In a normal headed Chrome window open `https://atteste.art/galleries.html`, accept marketing
     cookies, submit the demo form with a real-looking email and a real sentence (Akismet files
     obvious test addresses as spam, and spam never reaches the function).
   - Test events should show **Lead — Browser** and **Lead — Server**, the pair marked
     *Deduplicated*, same Event ID. Netlify → Logs → Functions → `submission-created` shows
     `meta capi Lead sent gallery-demo-request` (an error line shows only Meta's error code).
   - Then `netlify env:unset META_CAPI_TEST_CODE --context production --site 9fe2eb6d-9b5e-4f2c-90d6-f342fe097a73` and redeploy,
     and delete the test submission in Netlify Forms.
6. **Rollback:** unset `META_CAPI` (or set it to `off`) and redeploy. The browser side needs no rollback.

## Left for "Finish setting up Meta Pixel with web events (50% complete)"

That checklist wants web events received **and** a server connection. After step 5:
- the Conversions API connection should register (server events arriving); allow up to 24-48 h;
- **Domain verification** of `atteste.art` in Business Settings → Brand safety → Domains, if it is
  not already verified (a DNS TXT record in the Netlify DNS zone);
- in the dataset **Overview**, check *Event deduplication* for Lead shows the browser/server overlap,
  and *Event match quality* for Lead (expect it modest without `em`: that is the trade the notice makes);
- optionally set event priority with `Lead` first if the account still shows it.

## Draft notice wording (for legal review, not applied)

Add to `privacy.html` 10.4 and `cookies.html` 2.4, after the paragraph listing what the pixel records:

> **Server copy of form events.** If you have accepted marketing cookies when you submit one of our
> website forms, our server also sends Meta the same form-submission event directly (Meta's
> Conversions API), so that Meta can count it once even when your browser blocks the pixel. It
> carries the event name and time, a random event ID, the page address without its query string,
> a fixed label for the form, your IP address and browser user agent, and Meta's own `_fbp`/`_fbc`
> identifiers. It does not include your name, email address or anything you typed. If you have not
> accepted marketing cookies, nothing is sent.

If hashed contact data is ever wanted (`META_CAPI_USER_DATA=on`), the notice must instead say that
a one-way (SHA-256) hash of the email address you entered is sent with that event, drop
"We do not add your name, email address ... to these events" and "We do not use advanced
matching", bump `STORAGE_KEY` in `consent.js` (the banner promises less than that today), and
update `NOTICE_NEEDS` in `scripts/inject_consent.py`.

## Tests

- `node scripts/test-consent-events.mjs` — browser side: consent gates, form fields filled only
  after a marketing yes, `Lead` carries the stored id, `CompleteRegistration` only on the artist
  list, `Contact` on `mailto:` but not on policy pages; plus broken copies that must be caught.
- `node --test scripts/meta/test-capi.mjs` — server side with an injected `fetch` only:
  payload shape, SHA-256 hashing behind the flag, no send without flag / token / consent / id /
  lead form / user agent, never throws (HTTP error, network error, timeout), test code pass-through,
  labels equal to `consent.js`, and one end-to-end run of the real `consent.js` and the real
  function proving both sides carry the same `event_id`.
- `python3 scripts/inject_consent.py --check` now also fails a Netlify form without the four
  hidden `meta_*` fields (Netlify drops any field not in the deployed HTML).
