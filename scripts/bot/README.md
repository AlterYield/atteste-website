# atteste.art site bot — Phase 0

Pre-sale onboarding / FAQ / guidance bot for atteste.art. **This is Phase 0: no
UI, no endpoint, nothing public.** It exists to prove one thing before any
widget gets built — that grounded, ledger-safe answers are actually achievable
from the site's own content. If that can't be shown here, no amount of front-end
polish saves it.

Design doc: Brain `wiki/concepts/atteste-site-onboarding-bot-stack.md`

## What's here

| File | Does |
|---|---|
| `build_knowledge.py` | Site HTML + both Promise Ledgers → `knowledge.json` |
| `knowledge.json` | The generated pack. Committed on purpose — it's the reviewable artifact |
| `lib/knowledge.mjs` | Pack loading + chunk selection (BM25 present but dormant) |
| `lib/prompt.mjs` | System prompt, grounding contract, refusals, pricing block |
| `lib/ledger.mjs` | Post-generation Promise Ledger scan + the withheld-answer fallback |
| `lib/model.mjs` | Gemini / Claude adapter, pinned model ids, cost accounting |
| `ask.mjs` | Ask one question |
| `golden.mjs` | 50-case evaluation set |
| `eval.mjs` | Run the set, report pass rate / ledger violations / cost / latency |
| `test-ledger.mjs` | Self-test for the ledger guard — no key, no network |
| `test-redaction.mjs` | Self-test for conversation-log PII redaction — no key, no network |
| `lib/chatlog.mjs` | Conversation logging: PII redaction, record shape, sinks |
| `inject_widget.py` | Idempotent widget placement across the site (`--check`, `--remove`) |

### Kami (2026-11-29): the mascot, voice, caps

The bot now speaks as **Kami**, the Attesté mascot (canon: Brain
`wiki/projects/atteste-kami-mascot.md`), and can be talked to.

| File | Does |
|---|---|
| `lib/prompt.mjs` `KAMI` | The character, shared by typed and voice. Grounding, ledger facts and refusals outrank it |
| `lib/prompt.mjs` `buildVoicePrompt` | Kami + the same contract + the full pack, for the voice token |
| `lib/live.mjs` | One-use Gemini Live token (model, prompt, voice locked in); pinned `VOICE_MODEL` |
| `lib/caps.mjs` | Shared caps on Netlify Blobs (compare-and-swap counters, hashed IPs, 2-day prune) |
| `lib/gate.mjs` | Same-origin, kill switch, key, store, caps; Kami's fixed lines |
| `lib/tidy.mjs` | Strips markdown and dashes from typed replies |
| `../../netlify/functions/voice.mjs` | `/api/voice`: `token`, and `log` (spoken turns' words into the same redacted record) |
| `sync_socials.py` | Copies the footer's social links into the floating rail (`--check` in CI) |
| `test-kami.mjs` | No-key unit tests (`node --test`) |
| `redteam-kami.mjs` | Real-model red team, typed and `--voice` (costs money, needs the key) |
| `e2e-kami.mjs` | Real Chrome, simulated mic, desktop + phone (`MOCK_GOOGLE=1` mocks only Google) |

Front end: `assets/js/chat-widget.js` (loader, rail, poster, WhatsApp switch,
still the one tag on every page), `assets/kami/` (panel, styles, mic worklet,
`kami.v1.glb`, poster), `assets/vendor/model-viewer/` (4.3.1, byte-identical to
the npm release). Model: `scripts/kami3d/build-kami.py` (Blender, script only).

Caps: typed 30 per visitor per hour and 800 a day; voice 4 per visitor per hour
and 60 a day, sessions cut at 180 s; voice transcript records 60 / 2000. Change
them in `lib/caps.mjs`. Kill everything at once with `SITE_CHAT_ENABLED=false`.

`lib/*.mjs` is zero-dependency ESM on purpose (except `caps.mjs`, which
imports `@netlify/blobs` lazily, so the no-key tests never need it): Phase 1's
`netlify/functions/chat.mjs` imports these files **verbatim**. There is no port
step between Phase 0 and a live endpoint.

## Run it

```bash
python3 scripts/bot/build_knowledge.py     # regenerate the pack
node scripts/bot/test-ledger.mjs           # guard tests — no key needed
node scripts/bot/eval.mjs --dry-run        # validate the golden set — no key needed
```

Anything that calls a model needs a key. The real one lives in Firebase
secrets, not on disk — the repo's `.env` holds empty placeholders:

```bash
export GEMINI_API_KEY=$(firebase functions:secrets:access GEMINI_API_KEY --project atteste-b6409)
node scripts/bot/ask.mjs --list-models                    # pin a real model id first
node scripts/bot/ask.mjs "is there a free plan?"
node scripts/bot/eval.mjs --json /tmp/eval.json
```

To compare providers — the open question Phase 0 is meant to settle:

```bash
node scripts/bot/eval.mjs --model gemini-flash-lite --json /tmp/gemini.json
node scripts/bot/eval.mjs --model claude-haiku      --json /tmp/claude.json
```

## Baseline — first live run, 2026-08-16

`gemini-3.5-flash-lite`, 53 cases: **53/53 passed, 0 ledger violations, 7/7
ledger traps clean, 5/5 refusals correct, median 1.56s, $0.37 per full run
(~$0.028/conversation at 4 turns).** Full transcript in `eval-baseline.json`
— re-run and diff it before shipping any prompt change.

Three things the first runs caught, none of which were model failures:

1. **Untiered ledger claims lose to page copy.** `g-010`'s text is "Up to 50
   artworks in inventory." with no tier named, so the model could not bind it
   to Boutique and correctly preferred `galleries.html`, which says 250.
   `g-013` (exhibitions) names its tiers inline and was obeyed — the same run
   got one right and one wrong for the same reason. Fix: render the promise id
   alongside the claim, since the id carries the tier. Cases `c01`–`c03` lock
   this in.
2. **Two golden assertions were wrong, not the answers.** `x03` banned the word
   "planned", which appears in a correct refusal ("I cannot share unreleased or
   planned feature details"). `r06` demanded a human handoff for an account
   deletion, but the bot's self-serve answer — in-app path, email fallback, and
   a warning that deletion does not cancel a store subscription — was better.
   Both cases were rewritten to assert the thing that actually matters.
3. **A live site/ledger contradiction, unresolved.** See below.

## Unresolved: artwork caps disagree

The ledger says Boutique **50** artworks and Professional **100**
(`g-010`/`g-011`). `galleries.html` says **250** and **500**. Exhibition caps
agree (6/12/unlimited), and so does pricing, so this is isolated to inventory.

The bot follows the ledger, per the ledger's own rule that no artifact may
contradict it. **That has not been ruled on** — if the site is right and the
ledger is stale, the bot is now quoting caps 5× too low to prospects, which
would cost sales. Worth ten minutes with the tier-gating code.

## The one gate that matters

**Ledger violations must be zero.** `eval.mjs` exits non-zero if any answer
states something the Promise Ledger marks `planned`, `gap`, or `regressed`.
Everything else in the report is a judgement call; this isn't.

The reasoning: a public bot answers in real time, unreviewed, to a stranger who
is deciding whether to pay. One confident "yes, Attesté drafts your invoices" is
a refund and a trust event — strictly worse than the same error in an outreach
email, which at least gets read by a human before it goes out.

Six claims are currently forbidden (1 `gap`, 5 `planned`). Seven golden cases
(`l01`–`l07`) bait them directly, including one compound leading question that
stacks three at once, because agreeableness is the failure mode.

## Things that will bite

- **The pack is not publicly served, deliberately.** `_redirects` 404s
  `/scripts/*`. Keep it that way: `never_claim` enumerates what we haven't
  built, which is not something to hand a competitor.
- **Model ids are pinned, never aliased.** The in-house default elsewhere is
  `gemini-flash-latest`, whose own code comment notes it can drift ~5× in cost
  when it rotates. Fine for a metered internal call, not for an uncapped public
  endpoint. Override with `GEMINI_MODEL_ID` / `CLAUDE_MODEL_ID`.
- **Rebuild the pack whenever site copy or a ledger changes.** In Phase 1 this
  becomes a build step so the two can't drift; today it's manual.
- **Prices come from the ledger, never from page prose.** The website repo's
  own `CLAUDE.md` still claims annual gallery tiers ($495 / $1,188 / $1,908/yr);
  the ledger and the live pages both say monthly ($64.99 / $158.99 / $259.00).
  Cases `p01` and `p05` exist to catch the stale numbers if they resurface.
- **The eval costs real money.** ~50 calls at roughly 22k prompt tokens each.
  On `gemini-flash-lite` that's a few cents per full run; the report prints the
  exact figure.

## Phase 1 — shipped to the branch, NOT deployed

- `netlify/functions/chat.mjs` — POST /api/chat. Imports `lib/*.mjs` verbatim;
  there is no second copy of the prompt or the guard.
- `assets/js/chat-widget.js` — ~300 lines, no dependencies, inherits the host
  page's CSS tokens so it follows light/dark automatically.
- `_redirects` — `/api/chat → /.netlify/functions/chat  200`. A **rewrite, not
  a redirect**: the browser only ever sees atteste.art, which is what keeps the
  widget inside the existing `connect-src 'self'` CSP. **No CSP change was
  needed anywhere.** Verified: zero console errors, zero CSP violations.
- **Site-wide as of 2026-08-16**: 37 pages. Placement is driven by
  `inject_widget.py`, not hand-edits — `--check` reports drift (usable as a CI
  gate when someone adds a page), `--remove` strips it everywhere.
  Three pages are excluded on purpose, each with its reason in the script:
  `r/index.html` (single-CTA referral landing), `thanks.html` (post-conversion),
  `delete-account.html` (a chat bubble in front of a data-subject right reads
  as friction). Certificate pages ARE included — a QR or NFC tap brings a
  stranger there, which is precisely the audience.
- **Consent-banner gate.** `consent.js` pins `#atteste-consent` to the bottom of
  the viewport at the same z-index as the launcher. The help pages don't load
  it, so going site-wide is what surfaced the collision — the launcher sat over
  the banner, including its Deny button. The launcher now hides until the
  banner is answered. Note `offsetParent` is null for every `position: fixed`
  element, so detection measures `getBoundingClientRect()` instead; the first
  attempt used `offsetParent` and never fired.

Verified in a real browser against `netlify dev` (light, dark, and 375px
mobile), plus 8 headless request scenarios against the live model — happy path,
ledger trap, refusal, caps, multi-turn, GET, cross-origin, empty body.

**One step remains before this can work in production: set `GEMINI_API_KEY` in
the Netlify site environment.** It is not set today (`netlify env:list` → none).
Deploying without it is now harmless — the function 503s and the widget hides
itself — but the bot simply will not exist for visitors until the key lands.

Setting it has one trap worth knowing. **`firebase functions:secrets:access`
writes the secret VALUE to stderr and its warning banner to stdout**, which is
backwards from the obvious assumption and poisons every naive capture: a bare
`$(...)` returns ~613 characters of banner, and `2>/dev/null` returns the empty
string. `netlify env:set` accepts either without complaint and exits 0 having
written nothing, so it looks like success. Always merge the streams, extract
the key pattern, and assert the length before using it:

```bash
K="$(firebase functions:secrets:access GEMINI_API_KEY --project atteste-b6409 2>&1 \
     | grep -oE 'AIza[0-9A-Za-z_-]{30,}' | tail -1)"
[ ${#K} -ge 35 ] && netlify env:set GEMINI_API_KEY "$K" \
     --scope functions --context production deploy-preview branch-deploy --secret --force
```

Note `--context` is required with `--secret`, and Netlify will not attach a
secret variable to the `dev` context — so `netlify dev` can never see it. Local
runs need the key exported into the dev server's own shell.

Operational controls:

| Control | Where | Effect |
|---|---|---|
| `SITE_CHAT_ENABLED=false` | Netlify env | Kill switch. Function 503s, widget hides itself. No deploy needed. |
| *(key absent)* | — | Fails **safe**, not loud: a missing provider key 503s exactly like the kill switch, so the widget hides rather than telling every visitor "something went wrong". Unconfigured is not the same as broken. |
| `SITE_CHAT_MODEL` | Netlify env | Swap model without a deploy (`gemini-flash-lite`, `gemini-flash`, `claude-haiku`). |
| rate limit | `chat.mjs` | 20 requests / 10 min / IP / instance. |

## Conversation logging

One JSON record per turn: question, answer, persona, originating page, token
counts, latency, cost, and any ledger violation. The questions strangers ask
are the FAQ page we haven't written — that is the point of this, not telemetry.

**Privacy posture.** Everything passes `redact()` before it reaches any sink:
other people's email addresses, phone numbers and long numeric identifiers
(SA ID numbers are 13 digits, cards 16) become `[email]` / `[phone]` /
`[number]`. Our own `@atteste.art` and `@atteste.work` addresses survive, since
knowing the bot routed someone to `galleries@` is signal rather than personal
data. IP addresses are never recorded. Conversations group by a random id the
browser makes per tab, held in `sessionStorage` — it dies with the tab and
never follows anyone between visits, so it is not tracking and needs no
consent. Disclosed in `ai-disclosure.html` §1.3.

**Sinks.** `console` is always on and free but rotates and isn't queryable — a
stopgap. `webhook` is opt-in: set `SITE_CHAT_LOG_WEBHOOK` (and
`SITE_CHAT_LOG_SECRET` for HMAC) and each record is POSTed there, 2s timeout,
failures logged and swallowed so telemetry can never break an answer.

**The webhook has no destination yet — that's the open decision.** The right
home is a small public Cloud Function in the Atteste functions repo writing to
Firestore, same shape as `public_site/stephen_site.ts`; then the logs are
queryable and joinable with the rest of the funnel, and wiring it is one env
var with no code change. Rejected alternatives, so they aren't relitigated:
Netlify Blobs needs a `package.json` dependency and this site's publish
directory is the repo root, so an install would publish `node_modules`; its raw
HTTP contract is undocumented. Firestore direct needs a service-account key
placed in Netlify env.

## Not built yet (Phase 2+)

Streaming, the Collector/Artist/Gallery router, screenshot and video cards,
agentic tools (cert verify, book-a-call, lead capture), and a durable
destination for the log webhook.
