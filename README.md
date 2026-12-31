# AgentPay

**Intelligent payments. Explained decisions. Complete control.**

AgentPay is an intelligent payment agent that evaluates service providers, explains its decisions, enforces user spending rules and executes approved payments through Stellar.

Live application: https://mimzy54.github.io/agentpay/ · Repository: https://github.com/Mimzy54/agentpay

AgentPay is a payment layer for people who want an AI agent to do the legwork — finding a transcription service, an image tool, an API — without handing that agent an open wallet. You state what you need and what you will spend. AgentPay compares providers in the open, shows why the winner won and what you give up by choosing it, checks the payment against spending rules you set, and then stops. The final signature is always yours, in your own wallet.

Demo Mode uses sample providers on Stellar testnet and moves no real money. Live Mode discovers real x402 services on Stellar pubnet and can execute a real USDC payment only after explicit real-money confirmation and a Freighter wallet signature. No pubnet paid call has been executed yet; the payment mechanism is proven by a real x402 settlement on Stellar testnet (see Proof). AgentPay is not claimed to be production-ready.

## Judge quick start and evidence map

No wallet or installation is needed for the first pass. Open the live application and follow the four-step Demo journey: ask for transcription within $2, approve the demo payment and open its Decision Receipt, try the $6 payment and watch the backend name the rule that blocks it, then inspect the settled testnet proof in History. Switch to Live to see the five real ASM x402 services and ask for DEX depth, issuer risk, the cheapest service or a comparison of the full live catalogue.

| Claim | Where to verify it |
| --- | --- |
| Explained provider choice | Assistant recommendation, alternatives, trade-offs and Decision Receipt in the live app |
| Server-enforced spending rules | Guided $6 blocked-payment step; `backend/rules.js`, `backend/security.js`, `POST /api/payments/approve` |
| Demo/Live separation | Persistent mode banner; Demo sample/testnet labels; Live real ASM/pubnet labels |
| Real live discovery | `GET /api/live/providers` and the ASM discovery/health URLs returned by that endpoint |
| Stellar settlement proof | `proof.json` and the testnet explorer links under Proof below |
| x402 payment mechanism | `docs/stellar-pay.js`, `backend/live.js`, `scripts/testnet_x402_proof.mjs`, x402 testnet transaction in `proof.json` |
| Automated verification | `npm test` — 203 tests at the final submission check |

Architecture in one line: **decision layer** (`backend/decision.js`, `backend/live.js`) explains the choice; **policy layer** (`backend/rules.js`, `backend/security.js`) gates it on the server; **wallet layer** (`docs/stellar-pay.js`) leaves signing with the user; **evidence layer** (History and Decision Receipt) records what was decided, approved and confirmed.

## Two environments: Demo and Live

AgentPay runs in two separate environments, and the page always says which one you are in — a persistent banner, distinct colours, and the mode named on every recommendation, approval and receipt.

- **Demo mode** is for testing and showcase: sample providers, illustrative data, and Stellar **testnet** demo payments. The transactions are real; the money is not.
- **Live mode** lists real x402 services discovered live from the ASM Stellar x402 manifest (`GET /api/live/providers`, cross-checked with the service health endpoint, 60-second cache, stale/unavailable states labelled). Five pubnet endpoints — ping, DEX depth, path quote, issuer risk, seller quality — at 0.001–0.005 USDC per call, with real endpoint, payTo, facilitator and last-checked time. Sample providers are hidden in Live mode so they can never be mistaken for real services, and no ratings or reviews are claimed for live services.

## The painful moment this exists for

Agents are getting good at finding and using paid services. The missing piece is trust at the moment of payment. Today the choice is usually one of two bad options: approve every small purchase by hand and lose the convenience, or give an agent spending power and hope its judgement matches yours. And when an agent does choose for you, it rarely shows its working — you see a charge, not a reason.

AgentPay is built for the middle ground. The agent does the searching and the comparing. The rules — per-payment maximum, daily limit, approved providers, approval required, automatic payment only if you opt in — are yours, enforced on the server rather than merely displayed in a browser. Every recommendation carries its disadvantages and its risk in plain words, so disagreeing with it is easy. A payment that breaks a rule is blocked with the exact rule named, not a vague error.

That separation is the whole design:

- **The decision layer** scores providers on published weights and explains itself.
- **The policy layer** enforces your spending rules server-side, where a page edit or a persuasive agent cannot talk past them.
- **The wallet layer** stays with you. AgentPay never holds private keys and never reports a payment as settled. The strongest statement it can make is *approved — pending your wallet signature*. A payment counts as settled only after Horizon confirms it on-chain.

## Why AgentPay, and why it should be used

The painful moment is small and specific. Your agent finds a service you need — a transcription, an API call, a risk check — and reaches the point of paying a few cents or a few dollars for it. At that moment you have two bad choices. You can stop and approve every tiny purchase by hand, which removes the reason for having an agent. Or you can give the agent spending power and hope its judgement, its price sense and its choice of seller match yours. Most people will not hand an open wallet to software they cannot question, and they are right not to.

Ordinary tools do not close that gap. A wallet will faithfully sign whatever transaction it is shown, but it does not tell you whether the seller was worth choosing, what the alternatives cost, or what you gave up. A payment app moves money efficiently once you have already decided; the deciding is still yours, one purchase at a time. Agent checkout flows optimise for completing the purchase, so the explanation, if there is one, arrives after the money has moved — a charge, not a reason. None of them enforces your spending rules on a server the agent cannot talk past, and none of them leaves a record you can argue with.

AgentPay separates the three jobs that those tools blur together. The decision layer compares providers on published weights, names the winner, the rejected alternatives, the disadvantages and the risk, and shows its scoring so the choice can be inspected rather than trusted. The policy layer enforces your rules — per-payment maximum, daily limit, approved providers, approval required — on the backend, before anything reaches a wallet; a payment that breaks a rule is blocked with the exact rule and the exact numbers, not a vague error. The wallet layer stays with you: AgentPay holds no private keys, and its strongest claim is "approved — pending your wallet signature." A payment is called settled only after Horizon confirms it on-chain.

The Decision Receipt is where that separation becomes a product rather than a promise. Every decision produces a printable record of the request, budget, providers evaluated, scoring, trade-offs, rules checked, approval, amount, network and, where a real transaction exists, its hash and explorer link. It keeps three kinds of evidence apart — what the agent decided, what you approved, and what the blockchain confirmed — and never presents the agent's explanation as if it were recorded on-chain. That is the artefact a user, a team lead or an auditor actually needs when an agent spends money on their behalf.

This is not a mock-up of that idea. Live Mode discovers five real x402 services on Stellar pubnet today — DEX depth, path quote, issuer risk, seller quality and a payment ping at 0.001–0.005 USDC per call — verifies the real HTTP 402 challenge against the approved provider, price and recipient, and signs through Freighter only after explicit real-money confirmation. The same signing path is proven end to end by a real x402 settlement on Stellar testnet, alongside settled testnet USDC payments judges can verify in the explorer. Demo Mode, with clearly labelled sample providers, exists so the full decision journey can be judged without spending real money; the two modes are never mixed.

The first users are people already letting agents buy small digital services and feeling the trust gap at the payment step: independent builders and small teams paying per API call, creators buying transcription, image and writing services, and anyone who wants an agent's convenience without an agent's blank cheque. For Stellar, AgentPay is a consumer trust layer on top of x402: discovery and micropayments only become a market when ordinary users can see why a seller was chosen, cap what an agent may spend, and keep a receipt that proves both. Stellar already provides the fast, low-fee USDC settlement this needs; AgentPay provides the explained decision and the enforceable control that make people willing to use it.

The limits are stated plainly. No pubnet paid call has been executed yet, so AgentPay is not claimed production-ready. Live Mode is honestly scoped to the five verified ASM services rather than thousands of unvetted endpoints, Albedo cannot sign x402 authorisations, and session history lives in the browser. Those are the next steps, in that order — none of them weakens the rule the product is built on: nothing spends past the user, and every decision can be explained.

## The journey

1. **Ask.** "Find a transcription service for my audio file. My maximum budget is $2."
2. **Compare.** Providers are scored on price value (30%), quality (25%), reliability (20%), availability (15%) and fit (10%). The weights are published in the response itself, so the score can be inspected rather than trusted.
3. **Read the trade-offs.** Each provider lists why it scored as it did, its disadvantages, and a risk note. A provider over budget stays visible — hiding it would hide the trade-off — but it can never become the recommendation.
4. **Approve.** The payment is checked against your rules on the server. If a rule fires, you are told which one and why, in numbers: "$5.00 is over your per-payment maximum of $2.00."
5. **Sign.** If every rule passes, you sign in your wallet — Albedo on mobile or Freighter on desktop for a classic Demo payment on Stellar testnet; Freighter for a Live x402 authorisation on pubnet. Rejecting in the wallet is always an option, and nothing has moved until you sign.
6. **Verify.** The transaction hash is the receipt. History shows a payment as settled only once Horizon confirms it.

## Technology stack

- Static HTML/CSS/JavaScript frontend (no build step), hosted on GitHub Pages.
- Node.js backend using only `node:http`, deployed as Vercel serverless functions.
- Stellar SDK (`@stellar/stellar-sdk`), Horizon, Freighter (desktop) and Albedo (mobile) wallet integrations, vendored browser bundles with no CDN dependency.
- x402 `exact` scheme on Stellar with Soroban USDC transfer authorisation through the Rail402 facilitator.
- Optional OpenAI-compatible AI model for phrasing Assistant replies from decision-engine evidence; the transparent local engine works without it.

## Installation and running it

```bash
git clone https://github.com/Mimzy54/agentpay.git
cd agentpay
npm install
npm start
```

You need Node.js 18 or newer. The backend itself uses only `node:http`; `@stellar/stellar-sdk` is a dependency for the payment tests and proof scripts (`npm install` once). The frontend is static — the official Stellar SDK and Freighter API browser bundles are vendored in `docs/vendor/`, so the page has no CDN dependency.

Start everything with one command:

```bash
npm start
# AgentPay running at http://0.0.0.0:8787 (frontend + /api/*)
# then open http://localhost:8787
```

The backend serves the frontend same-origin, so the page calls
`POST /api/recommend`, `POST /api/payments/approve` and `GET`/`PUT /api/rules`
with no configuration, and the server — not the browser — decides
recommendations, spending rules and payment approval.

If the page is hosted elsewhere (for example GitHub Pages) and the backend
runs on another origin, point the page at it with `?api=https://your-backend`
in the URL or the Backend API address setting in Spending Rules, and set
`CORS_ORIGIN` on the backend to the page's origin. When no backend answers,
the page says so plainly and falls back to a labelled local demo; it never
presents a local check as a backend decision.

Run the tests:

```bash
npm test
```

203 automated tests pass at the final submission check (31 December 2026).

The suite covers decision scoring inside budget, each spending rule blocking with its name attached, approval and auto-pay behaviour, rule validation, and the HTTP surface end to end.

## API

| Endpoint | What it does |
| --- | --- |
| `GET /api/health` | Service status, network, pinned asset, whether the AI proxy is configured |
| `GET /api/live/providers` | Real ASM x402 services from the discovery manifest, cross-checked with health (60s cache; stale/unavailable labelled) |
| `GET /api/catalogue` | The single-source sample catalogue (`backend/catalogue.js`) with the published scoring weights; the page loads this when the backend answers and falls back to its generated embedded snapshot when it does not |
| `POST /api/recommend` | Scored sample providers for `{ request, budget, category }`, with why, disadvantages, risk and evidence for each |
| `POST /api/payments/approve` | Validates `{ amount, providerId, recipient, mode, userApproved }` against the **server catalogue** (edited prices/recipients are refused), then checks your rules. Requires an `Idempotency-Key` header; returns `blocked` with the exact rule, or `approved-pending-wallet-signature` with a reservation |
| `POST /api/payments/release` | Releases an unused approval reservation by id, freeing today's allowance. Idempotent; settles nothing |
| `GET /api/rules` | Current rules, today's reserved total and remaining allowance. With an `X-AgentPay-Session` header, that browser's Demo-session rules (a presented `X-AgentPay-Rules-Token` is verified and its rules returned; an invalid one is refused by name); without one, the global rules |
| `PUT /api/rules` | Validated partial update. With `X-AgentPay-Session`, edits only that Demo session's rules (no admin token; seeded from defaults) and returns a server-signed Demo rules token (`rulesToken`, 24-hour expiry) the browser presents on Demo approvals so the edit binds on every backend instance. Without a session, edits the global rules and requires `Authorization: Bearer <ADMIN_TOKEN>`; without a configured token, global changes are disabled (fail closed) and no Demo token is issued |
| `POST /api/live/challenge` | Fetches and validates the selected live provider’s real HTTP 402 challenge through the backend; catalogue endpoints only |
| `POST /api/live/pay` | Forwards the user-signed x402 `PAYMENT-SIGNATURE` retry for the exact approved provider and payload; idempotency-key required, backend never signs |
| `POST /api/ai` | Assistant turn: parses category, budget and constraints, asks clarifying questions instead of guessing, returns the decision-engine recommendation with why/disadvantages/risk/evidence. With `AI_API_KEY` set, a model phrases the reply from that evidence; without it, the reply is the transparent local engine and is labelled “AI model not configured” |

A recommendation request:

```bash
curl -X POST http://localhost:8787/api/recommend \
  -H 'Content-Type: application/json' \
  -d '{"request":"Find a transcription service for my audio file","budget":2,"category":"AI transcription"}'
```

An approval request that breaks a rule, and the answer it gets:

```bash
curl -X POST http://localhost:8787/api/payments/approve \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: demo-approval-1' \
  -d '{"amount":6,"provider":"ReelCraft (sample)","providerId":"reelcraft","mode":"demo","userApproved":true}'
```

```json
{
  "status": "blocked",
  "allowed": false,
  "settled": false,
  "rule": "per_transaction_max",
  "ruleLabel": "Per-payment maximum $2.00",
  "reason": "$6.00 is over your per-payment maximum of $2.00."
}
```

Default rules are deliberately conservative: $2 maximum per payment, $10 daily limit, approval required for every payment, automatic payment off. Auto-pay is opt-in, and it never overrides approval-required — if you asked to approve everything, you approve everything. Amounts approved and awaiting a wallet signature are reserved against the daily limit, so two individually legal payments cannot jointly break the day while both wait to be signed.

## Configuration

Copy `.env.example` to `.env` and adjust what you need. The backend reads the process environment and, having no dependencies, does not load `.env` by itself; Node 20 and newer can load it for you:

```bash
node --env-file=.env backend/server.js
```

### Assistant and the optional AI model

The assistant works with no AI key and no spend. `backend/assistant.js` reads the
service category, maximum budget and stated constraints (turnaround, language,
timestamps, speaker labels) from your words, asks a clarifying question when the
category or budget is missing instead of guessing, and passes the result to the
decision engine. “Why should I trust this recommendation?” is answered from the
engine's own evidence: published weights, runner-up, disadvantages, risk and the
sample-data limit.

To add a real model, set `AI_API_KEY`, `AI_API_URL` and `AI_MODEL` in the
**backend** environment only. Any OpenAI-compatible chat-completions endpoint
works, including free-tier providers that offer one — for example a free
OpenRouter or Groq key with their OpenAI-compatible base URL and a free model
name. Check the provider's current free terms yourself; AgentPay ships no key
and makes no paid calls on its own. The model only phrases the reply from the
decision engine's evidence — it cannot invent providers, prices or scores, and
if it fails the engine's own words are shown and labelled.

| Variable | Purpose | Default |
| --- | --- | --- |
| `PORT` | Port the backend listens on | `8787` |
| `HOST` | Interface to bind | `0.0.0.0` |
| `CORS_ORIGIN` | Comma-separated browser origins allowed to call the API; set your frontend's exact origin in production | GitHub Pages deployment + localhost |
| `ADMIN_TOKEN` | Protects global `PUT /api/rules` (no session header). Minimum 16 characters; unset/short disables global rule changes entirely. Demo-session rule edits need no token, and this secret also signs the Demo rules token (domain-separated HMAC; the secret itself is never sent to the browser). Without it, Demo rules fall back to per-instance memory, labelled as such. Backend environment only — the page holds it in the browser session only when you paste it in | unset (global rule changes disabled) |
| `RATE_LIMIT_API_PER_MINUTE` / `RATE_LIMIT_APPROVE_PER_MINUTE` / `RATE_LIMIT_RULES_PER_MINUTE` | Per-address rate limits | `120` / `30` / `20` |
| `TRUST_PROXY` | Set to `1` only behind a proxy you control, so rate limiting reads `X-Forwarded-For` | unset |
| `AI_API_KEY` | Optional. Enables model-phrased assistant replies; without it `/api/ai` uses the labelled local decision engine. Backend environment only — never put a key in the frontend or repo | unset |
| `AI_API_URL` | OpenAI-compatible chat-completions endpoint for the proxy | `https://api.openai.com/v1/chat/completions` |
| `AI_MODEL` | Model name sent to that endpoint | `gpt-4o-mini` |
| `STELLAR_HORIZON_URL` | Horizon endpoint reported by the health check | `https://horizon-testnet.stellar.org` |
| `USDC_ASSET_CODE` / `USDC_ISSUER` | The pinned asset (see below) | `USDC` / testnet issuer |

## Stellar configuration

- **Networks:** Demo Mode runs on Stellar **testnet**; Live Mode runs on Stellar **pubnet** for real x402 services. The mode is labelled throughout the interface, and Demo sample providers are never shown as live services.
- **Horizon:** `https://horizon-testnet.stellar.org` (Demo) and `https://horizon.stellar.org` (Live verification)
- **Asset, pinned by code and issuer:** `USDC` issued by `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5` (Circle, testnet). The issuer matters as much as the code: anyone can mint a worthless token called "USDC", so AgentPay checks both, never the ticker alone.
- **Wallet:** Albedo (mobile web wallet, vendored `@albedo-link/intent`, no install) or [Freighter](https://www.freighter.app/) (desktop extension), network-aware: Demo signs on testnet, Live verifies pubnet. Signing happens in the wallet, under the account holder's control. No private keys are requested, stored or handled anywhere in this codebase.
- **Trustlines:** a Stellar account needs a trustline to the pinned USDC issuer before it can hold that asset. The demo accounts below already have theirs open.

### x402 status, honestly

AgentPay does **live x402 discovery and payment**: it reads the ASM discovery manifest, verifies it against service health, recommends among the real services (fit + real price scoring, no invented quality), gates payment through backend spending rules, fetches and verifies the service's real HTTP 402 challenge (amount, payTo, network, asset contract, fee sponsorship), then — only after an explicit real-money confirmation — asks **Freighter** to sign the Soroban authorization entry (`signAuthEntry`, SEP-43), retries with `PAYMENT-SIGNATURE`, and verifies settlement on Horizon pubnet, distinguishing pending, successful and failed. **Albedo cannot sign x402 payments** (its intent API has no `signAuthEntry`); it remains supported for classic Demo testnet payments, and the interface says so. A classic payment to payTo is never sent instead. The same signing code is proven on **Stellar testnet**: a real x402 exact settlement of 0.001 testnet USDC through the Rail402 testnet facilitator is recorded in `proof.json` (`x402_testnet`, script `scripts/testnet_x402_proof.mjs`), distinct from the classic testnet payment proof. No pubnet paid call is claimed until one settles through the interface and is labelled with its transaction hash.


## Proof: real testnet transactions

Recorded 29–31 December 2026 and stored in [`proof.json`](proof.json). Payer `GDDWWQB5GDBRUUCW4BTQY4RILKT5BXMWSCRBHVXQ76WMUSPD7YHOW3KG`, provider `GDFXPUARX34P2RK46IYPF7GNB35LUHY54Q3RN32F6XMOS3IOCV7SN3GU`.

| Step | Transaction |
| --- | --- |
| Fund payer account | [`0111625a…460bf`](https://stellar.expert/explorer/testnet/tx/0111625a69c30e0eaf3365065b10a8e0e89c50b9d3d231381a7346c6acf460bf) |
| Fund provider account | [`d2d76df9…afad78e`](https://stellar.expert/explorer/testnet/tx/d2d76df92f3bb4a1a7f1352edd8b8fd4d81e2c53f8cb8ca17fdb1aa09afad78e) |
| USDC trustline, payer | [`d2b75260…679b5`](https://stellar.expert/explorer/testnet/tx/d2b75260b582a504759e939bbc77f107969442b0c7c2074d79aee0bc77e679b5) |
| USDC trustline, provider | [`a474a1cf…390c0`](https://stellar.expert/explorer/testnet/tx/a474a1cf1b36e2eace81bbc896b89e6343df74ddfab74193f7fb6c7f321390c0) |
| Demo payment, 1.25 XLM, settled | [`b44285cd…c2c1958`](https://stellar.expert/explorer/testnet/tx/b44285cd80a3838f137dc79c2acfbc9e1e2ceb24c200cf97144d0dd35c2c1958) |
| Testnet USDC bought via DEX path payment | [`81b60729…d1c89`](https://stellar.expert/explorer/testnet/tx/81b60729bf0ec7af8f84eb4f8aa7f177701228ca0312740c2387a261e87d1c89) |
| Demo payment, 1.25 USDC, settled | [`98b877d8…3bfc`](https://stellar.expert/explorer/testnet/tx/98b877d82493c625ffec3a5df0c47a121d095c7c00e484461364a142f5f73bfc) |
| Step-2 payment, 0.25 USDC, settled | [`98fb9c7f…0c67`](https://stellar.expert/explorer/testnet/tx/98fb9c7f22d87f333c43bd784a612bb9297cae9483fc1b3515bc6e3b3a030c67) |
| x402 exact payment, 0.001 testnet USDC, settled via Rail402 testnet facilitator (31 Dec 2026) | [`727905f4…9409`](https://stellar.expert/explorer/testnet/tx/727905f4afe276b974d39df3c9e72b552269476b9e5651feffde7c709a369409) |

The sequence matters, so it is worth stating plainly. The first settled demo payment was 1.25 XLM, labelled as XLM. Real Circle testnet USDC — the pinned issuer above, not a lookalike token — was then bought through a DEX path payment, and 1.25 USDC was paid to the provider account. Both payments are real testnet transactions; neither is presented as the other, and neither is mainnet money.

## Signing a payment

After the backend approves a payment, the receipt offers **Sign with Freighter**. The page connects Freighter, verifies the address and that the wallet is on Stellar testnet, checks the pinned-USDC trustline and balance on Horizon with plain guidance if either is missing, builds the exact USDC payment transaction (`docs/stellar-pay.js`, shared with the Node tests), and hands that transaction to Freighter for your review and signature. Signed transactions are submitted to Horizon testnet and shown as **confirmed** only after Horizon returns them successful, with the new hash and explorer link.

Receipt states are kept distinct throughout: historical proof, awaiting approval, approved awaiting signature, submitted, confirmed, failed or rejected. An old proof transaction is never presented as a new payment, and approval alone is never called settlement.

The step-2 proof payment above (0.25 USDC, ledger 6507633) was built by the same `buildPaymentXdr` code path and submitted and verified on Horizon; in the test environment the demo payer keypair signed locally because no browser extension exists there. In the product, your Freighter signs. Reproduce it with `node scripts/step2_payment.mjs 0.25` (needs the demo `.secrets.json`, which is never committed).

## Deployment

The two halves deploy separately, which is the point: a static page anyone can open, and a small backend that holds the rules.

**Frontend — GitHub Pages.** Push the repository, then in the repository settings choose *Pages → Deploy from a branch*, select your branch and the `/docs` folder. The page in `docs/index.html` is self-contained and needs no build step.

**Backend — Vercel (free tier) or any Node host.** The backend handler (`backend/server.js`, `createHandler`) runs unchanged in both places. On Vercel, `api/[...path].js` exposes the single-segment `/api/*` routes and explicit entries under `api/payments/` expose the two-segment payment routes (a plain-Node catch-all matches only one segment), all delegating to one shared handler in `api/_handler.js` and `vercel.json` points the deployment root at `/api/health`; import the repository, keep the framework preset on "Other", and deploy — no build command and no card on the free plan. Set `ADMIN_TOKEN` (a long random value) in the Vercel project environment so global rule changes stay protected and Demo rule edits are returned as signed tokens that bind across instances (Demo-session rule edits themselves need no token), and `CORS_ORIGIN` if your frontend origin differs from the built-in allowlist, which already includes the GitHub Pages deployment. Then open the page, paste the Vercel deployment address into "Backend API address", and save; the page reports backend-governed rules only once `/api/health` answers.

Serverless honesty: on Vercel the global rules, reservations, idempotency records and rate-limit counters live in the warm function instance's memory and reset on cold start or redeploy — the health endpoint says exactly that. Demo rules are the exception when `ADMIN_TOKEN` is set: they travel in the server-signed token the browser presents, so an edit made on one instance governs approvals on another for 24 hours. Sample providers stay labelled sample, Live mode recommends only verified ASM x402 services, and an approved payment still means "approved, pending wallet signature", never settled. Production still needs a persistent store and per-user accounts before real-money volume.

On a traditional Node host (a VPS or similar), the start command is:

```bash
node backend/server.js
```

Set `PORT` if your host does not provide one, set `CORS_ORIGIN` to your GitHub Pages origin (for example `https://your-username.github.io`), and set a long random `ADMIN_TOKEN` so global rule changes stay protected (Demo-session edits need no token). Add `AI_API_KEY` only if you want model-phrased assistant replies; everything works without it through the labelled local decision engine.

### Backend security

The browser is not trusted, and the backend is written that way:

- **Catalogue-authoritative approval.** `POST /api/payments/approve` re-checks provider, amount, recipient, mode and asset against the server catalogue in `backend/catalogue.js`. An edited price, a swapped recipient, a lookalike USDC issuer, an unknown provider or a Live-mode payment against sample data is refused by name. A client-reported `spentToday` is ignored; the server's reservation total governs the daily limit.
- **Signed Demo rules token.** A Demo-session `PUT /api/rules` returns the saved rules inside an HMAC-SHA256 token signed with a domain-separated key derived from `ADMIN_TOKEN` (the secret never reaches the browser; the token carries only the session id, the Demo rules and issue/expiry times). The page stores it in `localStorage` and presents it as `X-AgentPay-Rules-Token` on Demo approvals, the blocked-payment demo and reservation release, so any backend instance can verify it in constant time and govern by the edited rules — an edit saved on one serverless instance can no longer be forgotten by the approval instance. Tampered, expired or session-mismatched tokens fail closed with a named reason and never fall back to defaults; the page then re-saves its rules for a fresh token and retries. Rule bounds are re-validated on verify. The token governs Demo approvals for its one session only: Live ignores it entirely and it cannot change global rules. Without a configured `ADMIN_TOKEN` no token is issued and Demo rules are per-instance memory, labelled as such in every response.
- **Global rule changes need the admin token; Demo-session edits do not.** `PUT /api/rules` without a session header requires `Authorization: Bearer <ADMIN_TOKEN>`, compared in constant time. No token configured (or under 16 characters) means global changes are disabled entirely — fail closed, never silently open. With a browser-generated `X-AgentPay-Session` id (stored in `localStorage`, validated, capped at 1,000 sessions, expiring after 24 hours idle), the same endpoint edits only that browser's Demo rules and reservations, seeded from the defaults. Session rules govern Demo approvals only: Live approvals and sessionless approvals always use the global scope, so a Demo edit can never loosen Live. `GET /api/rules` stays readable and reports its scope and whether an admin token is configured, never the token. In the page, the token field appears only in Live mode and is kept in `sessionStorage` only.
- **Idempotent approvals.** Every approval carries an `Idempotency-Key`. A retry or double-tap returns the original decision (`idempotentReplay: true`) without reserving allowance twice; the same key with a different payload is a `409` conflict.
- **Reservations hold the day.** An approved amount is reserved against the daily limit for 15 minutes while it awaits a wallet signature. Check-and-reserve is one synchronous step, so parallel approvals cannot jointly break the limit. Walking away releases the reservation (`POST /api/payments/release`, itself idempotent); expiry frees it automatically.
- **Surface hardening.** 64 KB body limit, JSON content-type required, unknown fields rejected, per-address rate limits (`429` with `Retry-After`), CORS restricted to an allowlist, and security headers (CSP, `nosniff`, frame denial, no-store on API responses) on every response. Errors are plain and useful; stack traces never reach the client. No API keys or wallet keys are exposed — there are no wallet keys on the server at all.

### Interface polish

The interface keeps its dark navy and violet identity, with practical fixes for real use. On desktop the sidebar collapses to an icon rail; on mobile it becomes a hamburger menu so the content uses the full width. Transaction History is a table on desktop and readable cards on mobile, each with status, amount, recipient, date, a copyable hash and an explorer link. Secondary text is larger, contrast is stronger, and buttons and controls meet comfortable tap sizes with no horizontal scrolling in normal use.

Demo clarity is explicit throughout: the historical proof payer and its balances are labelled **demo evidence — not your wallet**, kept separate from your live connected Freighter wallet. The recommended provider is shown prominently with its score, budget remaining, benefits, disadvantages, risk, evidence and the alternatives considered, with sample-data warnings kept visible.

Each completed comparison also produces a **Decision Receipt** — AgentPay's signature document: a premium, shareable, printable record with a unique receipt ID, the request and budget, providers evaluated, a visual scoring comparison, the selected provider and why it won, advantages, trade-offs, risk and evidence quality. As the payment progresses it records the rules outcome and whether you approved; amount paid and Stellar proof appear only after Horizon confirms a real transaction. Until then it claims no payment.

## Design system

AgentPay has one premium visual identity across Dashboard, Assistant,
Marketplace, Spending Rules and History. The logo is an original vector
mark — a rounded shield holding a decision path: one gold node splitting
into two routes, the rejected route ending in a muted dot and the chosen
route checked through in champagne gold. It ships as an inline SVG symbol
in the sidebar, a standalone mark (`docs/assets/agentpay-mark.svg`), an
app-icon favicon (`docs/assets/favicon.svg`) and a horizontal lockup with
the AgentPay wordmark (`docs/assets/agentpay-logo.svg`), all true vector
and legible at 16px. No robot, brain, coin or generic letterform.

Colour is tokenised in CSS custom properties: deep midnight navy
background, dark indigo surfaces, electric purple for interactive
elements, white and soft grey text, subtle green for confirmed success,
amber for warnings and pending states, red for errors and blocked
actions. Champagne gold is jewellery, not paint — logo accent, the
selected recommendation edge and a key-figure underline only, never
buttons, warnings, body text, charts or large backgrounds. Surfaces are
flat: no gradients, no glow, nothing behind the numbers. Typography is a
system sans stack (no web-font dependency) with a clear hierarchy for
page headings, section headings, card titles, descriptions and labels;
financial figures use tabular lining numbers. Cards, buttons, search
fields, provider cards, status indicators, wallet panels, transaction
records, modals, confirmation screens and empty/loading/error states all
draw from the same tokens. The desktop sidebar collapses to an icon rail
(preference remembered); mobile keeps the menu and bottom navigation.

Demo and Live are distinguishable in words, not colour alone. Demo keeps
a persistent amber-edged banner, sample labels and an always-visible
Stellar testnet chip. Live shows a green live dot, names the network
explicitly, and its confirmation screen warns in plain words that real
money will move. Reduced-motion preferences are respected. The identity
changes presentation only — business logic, Demo/Live separation,
Freighter signing and Stellar payments are unchanged.

## Dashboard

The Dashboard is the first screen and leads with the guided demo journey,
not the balances. In Demo mode a four-step card sits at the top, designed
to be finished in under three minutes with no wallet: (1) one click asks
for transcription inside a $2 budget and shows the explained comparison,
with the engine labelled exactly as the backend reports it (AI model +
local decision engine when a model is configured, local decision engine
when it is not); (2) review and approve the recommended demo payment —
the backend spending-rule gate runs first, approval alone creates no
Stellar transaction and settles nothing, and the Decision Receipt is one
tap from the approval result; (3) one click attempts the $6.00 ReelCraft
sample payment against your per-transaction maximum and the backend stops
it, naming the exact rule that fired — if your edited rules allow $6, the
step honestly stays unticked; (4) the historical 1.25 USDC settled proof
opens in History and the public explorer, labelled historical proof, not
a payment you make now. Progress ticks are session state with a reset;
the automatic first Assistant run on page load never ticks step 1. The
journey card is hidden in Live mode.

Below it, the Dashboard is a command centre. A welcome section states the
operating mode (Demo clearly labelled), Stellar network, wallet connection
status and decision engine, with quick actions — Ask AgentPay, Explore
Marketplace, View Spending Rules, View Transaction History — one tap away.
The featured recommendation follows prominently with provider, service,
sample price, score, why AgentPay selected it, important trade-offs and a
button to view the full decision; a recommendation is never presented as a
payment, and approved is never presented as settled.

Wallet and spending overviews carry the financial state. The wallet card
shows address, connection status, network and asset denomination; the
connected Freighter wallet's USDC and XLM balances are read live from
Horizon (unknown until a wallet connects — never estimated, and never
filled with proof-account figures), while the demo wallet balance is the
historical proof payer's, labelled illustrative demo evidence and not the
user's money. Spending shows daily limit, amount spent or reserved,
remaining allowance, payments made this session and a progress indicator,
all from the same demo-session rules state the backend enforces (edited
limits included; reservations can reset if the backend restarts).

The AI intelligence overview counts actual session activity, per
environment, with zero counters de-emphasised rather than dressed up:
provider evaluations, recommendations, payment decisions judged by the
spending rules, decisions blocked by a named rule, and successful demo
payments confirmed settled this session — the two historical settled USDC
proof payments are named in the note, never folded into the session figure.
Recent activity lists session payment decisions first (provider, amount,
date, status, reference, hash only where a transaction exists), then the
historical settled proof labelled as such, beside the session agent
activity narration.

Demo and Live figures are kept apart. Demo counts sample-provider
comparisons and labels the settled proof set as demo evidence; Live counts
only live session activity, shows no live transactions until real ones
exist, and never invents them.

## Assistant

The Assistant is a financial decision assistant, not an ordinary chatbot.
Chat carries the conversation — a welcome, suggested example requests, and
your words in your own phrasing — while structured panels carry the
decision. While it works, three stages show only what is actually
happening: understanding the request, evaluating providers against the
published weights, and preparing the explanation.

Every recommendation leads with a verdict card: cost, value for money
against your stated budget, quality and reliability ratings, budget
remaining and risk, followed by why this provider was selected, why it
beats the alternatives, its risks and limitations, and the evidence
quality behind the scores. Alternatives are compared with their own
prices, scores and ratings, and the full scoring table sits below the
verdict. Ratings and value labels are derived from the labelled sample
fields and say so — they are never presented as verified reviews or live
quotes. The payment approval action is prominent, and it still runs the
backend spending-rule check before anything can be signed.

## Marketplace

The Marketplace is professional service discovery: prominent search, category
chips, sorting, and filters for maximum price and minimum quality,
reliability and overall rating. Provider cards show description, sample
pricing, overall rating, reliability, quality, availability, turnaround and
approved-list status. **Best Value** is the highest sample value score among
the providers currently shown; **AgentPay pick** is the highest overall
decision score on the published weights. Selecting Compare on up to three
providers opens a differences table and explains why the cheapest option is
not automatically the best. A provider detail panel gives the AgentPay
recommendation for its category, why this provider, trade-offs, pricing and
evidence quality, then routes payment through the existing rule check and
approval screen.

Honesty is built into the cards. Demo providers are labelled sample listings;
verification is shown as not verified, completed jobs as not available in the
sample record, and no reviews are claimed. Live mode hides the sample
catalogue and lists only the real ASM x402 services from verified discovery.

## Spending Rules, History and Decision Receipt

Spending Rules is a protection centre, not a settings form. A shield banner
states the current posture in plain words, a spending overview shows the
daily limit, maximum individual payment, current spending (spent or
reserved today, from the backend reservation total), remaining allowance
and a progress bar, and a security overview states the approval
requirement, the active spending protections, wallet authorisation status
and network status — only backend-enforced protections are shown as
active, and a backend outage is labelled a local demo check only. Amount
controls pair sliders with typed inputs; moving a slider is an unsaved
change that is not enforced until the backend confirms the save, and the
page confirms or refuses the save in plain words. Current rules are listed
with their values and active status, and a four-step guard flow shows how a
proposal becomes a payment: agent proposes, rules gate, you decide, wallet
signs. Daily limits, the maximum individual transaction, the approved
provider list (ticked by name), approval requirements and automatic payment
permission are all editable. In Demo mode they are your demo session rules,
saving through the backend `PUT /api/rules` with a browser-generated session
id — no admin token. The backend returns them in a server-signed token this
browser carries and presents on Demo approvals, so the edit governs this
browser's Demo approvals including the blocked-payment demo on every backend
instance for 24 hours; reservations still reset if the backend restarts. In Live mode
the same editor shows the global rules, which still need the admin token;
Demo edits never change them. Automatic payment is opt-in and off by default;
enabling it turns approval-required off, every limit still binds, the
backend enforces it, and your wallet signature (Albedo or Freighter) is still
required — it never silently settles, in Live mode included. A blocked
payment explains which rule fired, why, what amount is permitted now and
what to do next — in the approval screen, the blocked-payment demo and
History. Backend block responses carry `permittedAmount` and `nextAction`
for every spending rule and catalogue refusal.

History is a financial activity centre with status filters — successful,
pending, failed, cancelled and blocked — a desktop table and mobile cards
showing reference, provider, service, amount, asset, date, time, network
and status, and a detail view for every record. Historical proof rows are
labelled demo evidence. Attempts made in the current session are recorded
with their real status; blocked or cancelled attempts have no hash and no
explorer link, because no transaction exists. A submitted-but-unconfirmed
transaction shows its real hash as pending, and a transaction Horizon
recorded as failed shows its hash as evidence of failure — neither is
called settled, and no blockchain verification is invented. Live mode shows only live
session events.

The **Decision Receipt** is AgentPay's signature document. Ordinary payment
apps tell you a payment happened; the Decision Receipt explains the
intelligence behind the decision. Every payment decision made in the app can open one,
opened from History (or the Assistant), with a unique receipt ID
(`AP-DR-…`), the original request, requirements and budget, every provider
evaluated, a visual scoring comparison — provider score bars plus a
per-criterion breakdown against the runner-up on the published weights —
the selected provider and why it won, advantages, disadvantages and
accepted trade-offs, a risk indicator, alternatives considered, amount,
asset, network, applicable fees, the spending rules checked, the user
approval record, transaction status, and, where a real Stellar transaction
exists, its hash, confirmation status and explorer verification link. The
receipt ID can be copied; the receipt can be copied, downloaded, shared
where supported, and printed or saved as PDF in a print layout that
contains the receipt document only. It contains no wallet keys, passwords
or private account details.

Decision and blockchain proof stay visibly separate. Every receipt opens
with an evidence summary distinguishing (1) AI decision evidence,
(2) user approval evidence and (3) blockchain evidence, plus an outcome
line that states plainly whether the payment completed, is pending,
failed, was cancelled or was blocked. Only a confirmed hash proves the
payment settled; a pending hash proves submission only and a failed hash
proves failure. The explanation is AgentPay's own record and is never
claimed to be recorded or verified on-chain. Live receipts carry the
backend fit (70%) and price (30%) scores from retrieved data, with the
rejected reason for each alternative; no quality score is invented.
History includes the settled x402 testnet proof
(`#history/receipt/AP-DEMO-09`, 0.001 testnet USDC via the Rail402
testnet facilitator) labelled as demonstration evidence, distinct from
any pubnet paid call. Demo receipts are labelled
demonstrations — sample provider data and testnet evidence, never
real-money payment evidence. Historical proof payments open a receipt
built from the actual proof record; fields that were not recorded at the
time (original request, comparison, scoring) are labelled as not recorded
instead of being invented. A receipt deep link looks like
`#history/receipt/AP-DEMO-07`.

## Responsive QA

Checked at 360, 390, 430, 768, 1024 and 1440 px across Dashboard,
Assistant, Marketplace, Spending Rules and History: no horizontal page
scrolling, no broken images, cards rearrange, and Demo/Live stays
unmistakable. Small screens get a prototype-style bottom navigation
(Home, Assistant, Market, Rules, History) with safe-area padding, while
the hamburger menu remains available. Comparison and Decision Receipt
tables scroll inside their cards on mobile instead of disappearing;
History becomes cards. Inputs use 16px text on small screens to avoid
iOS zoom, tap targets are at least 44px (56px for bottom navigation),
and payment/detail actions stack full-width in modals. The one measured
exception is the approved-provider checkbox glyph itself (24px) inside a
52px tappable row. Real-device Freighter signing still needs a browser
with the extension; headless QA cannot exercise that popup.

## Honest limits

- **Sample providers in Demo.** The catalogue in `backend/catalogue.js` is illustrative demo data — prices, quality and reliability scores, availability — labelled as samples in every response. Live Mode instead discovers real ASM x402 services; their quality/reliability are not published and are never invented, so Live scoring uses fit and real price only.
- **No pubnet paid call yet.** Live x402 signing is implemented for Freighter and proven by a real testnet x402 settlement; a pubnet payment still requires the account holder's explicit confirmation, a funded Freighter wallet and Horizon confirmation before it can be claimed. Albedo cannot sign x402 authorisation entries.
- **One catalogue, one scoring model.** `backend/catalogue.js` is the single source of truth: the decision engine scores it, approval validation checks against it, default approved-provider rules derive from it, and `GET /api/catalogue` serves it. The frontend's embedded fallback snapshot is generated from it (`node scripts/generate-frontend-catalogue.js`) and a drift test fails if the two disagree. Backend and frontend fallback use identical factors, weights (price value 30%, quality 25%, reliability 20%, availability 15%, fit 10%) and formulas, parity-tested, so a provider scores the same locally and server-side for the same budget and request. Every category compares at least three sample providers. Compatibility, security and value are display fields from the sample record; they inform the reader and the Best Value badge, not the decision score.
- **Demo is testnet; Live is pubnet.** Demo proof payments are genuine Stellar testnet transactions with no monetary value. Live Mode discovers real ASM x402 services on Stellar pubnet and can settle a real USDC payment only after explicit real-money confirmation and a Freighter wallet signature; no pubnet payment is claimed until Horizon confirms one.
- **In-memory state.** Global rules, reservations, idempotency records and rate-limit counters live in the backend process and reset on restart or serverless cold start, so a reservation made on one Vercel instance may not be releasable from another (it expires on its own in 15 minutes). Demo rules are carried in the signed token described above and survive across instances for 24 hours when `ADMIN_TOKEN` is set; without it they are per-instance memory like the rest. Demo sessions are per-browser, capped and expiring, not per-user accounts. The persistence path is a small database (SQLite for a single instance, Postgres beyond that) holding rules, reservations with expiry, and idempotency keys with their decisions, plus per-user identity in front of the admin token. Until then this is a testnet demo backend, and it says so.
- **Admin token is a shared secret, not user auth.** It protects global rule changes for a demo deployment; Demo-session ids are opaque browser identifiers, not identity. Real users need real accounts and per-user rules before real money.
- **Approval is not settlement.** The backend can refuse a payment or clear it for signing. Only a wallet signature plus Horizon confirmation makes it real, and the API says so in every response.

## Project layout

```
agentpay/
  docs/index.html        static frontend (GitHub Pages), Demo/Live modes
  docs/assets/           original AgentPay vector logo, mark and favicon
  docs/stellar-pay.js    shared payment module (browser + Node tests)
  docs/vendor/           vendored Stellar SDK + Freighter API bundles
  backend/
    server.js            HTTP API, CORS, rate limits, reservations, assistant endpoint
    security.js          catalogue validation, admin-token check, idempotency, rate limiter
    assistant.js         Transparent local parser: category, budget, constraints, clarification, trust answer
    live.js              ASM x402 discovery, validation, live scoring and challenge terms
    catalogue.js         single-source sample catalogue + published scoring weights
    decision.js          explained scoring over the catalogue
    rules.js             spending-rule validation and enforcement
  api/                   Vercel serverless entries delegating to the shared backend handler
  tests/                 node:test suites (decision, rules, API, live x402, payment module, UI)
  scripts/               testnet proof tooling + frontend catalogue snapshot generator
  proof.json             recorded testnet transaction hashes
```

## Licence

MIT — see [LICENSE](LICENSE). Built by Miracle Chukwu.


## Critical stability pass (31 December 2026)

Live Mode is discovery, spending-rule approval, real 402-challenge verification and Freighter authorization signing; settlement happens only after explicit real-money confirmation and wallet signature, and is verified on Horizon. Albedo cannot sign x402 authorizations. The admin-token and backend-address controls are operator-only (`?operator=1`) and hidden from the normal judge view. Safe backend reads time out instead of hanging and retry once for a cold start; payment submissions are not automatically retried. Approval and signing controls are guarded against duplicate taps and modal-close races, backend refusals are not misreported as unreachable, and failed approvals do not count as spending.

## Final security and QA pass (31 December 2026)

193 automated tests pass (`npm test`). This pass closed three live-payment
races/gaps found by adversarial review: parallel Live approvals can no
longer jointly break the daily limit (the catalogue fetch now happens
before the idempotency check, so check-and-reserve is atomic); parallel
`/api/live/pay` retries with one idempotency key forward upstream exactly
once, the key is bound to the exact provider and payload (a different
payload under the same key is a 409 conflict), and upstream calls time
out with an honest unconfirmed-outcome message instead of hanging; and
the discovery manifest can no longer aim the backend challenge/pay proxy
at a foreign or non-HTTPS host (SSRF guard: endpoints must share the
discovery origin, methods limited to GET/POST). Browser QA at 360px,
768px and 1440px showed no horizontal overflow and no page errors across
all five sections; the Demo journey, Decision Receipt and Live discovery
(5 real services) were exercised end to end locally.

Assistant conversation context was repaired in the same pass: follow-ups
such as "Why did you choose that provider?", alternatives, risks and
price now answer from the previous recommendation instead of asking for
the service and budget again, refinements keep the previous category and
budget, and a Live request for a service the live catalogue does not
offer (for example transcription) now says so plainly, lists the five
real live services, states that the budget is not the problem, and
offers Demo Mode sample providers instead. Deterministic evidence
answers are no longer rephrased by the configured AI model.
