'use strict';

/**
 * AgentPay backend — Node.js built-ins only (node:http), no dependencies.
 *
 *   GET  /api/health            service, network and pinned-asset status
 *   GET  /api/catalogue         the single-source sample catalogue + weights
 *   POST /api/recommend         scored sample providers with reasoning
 *   POST /api/payments/approve  catalogue + spending-rule gate (idempotent)
 *   POST /api/payments/release  release an unused approval reservation
 *   GET  /api/rules             current rules + today's reserved total
 *   PUT  /api/rules             global rule update — ADMIN_TOKEN required;
 *                               with X-AgentPay-Session, Demo-session
 *                               rule update (no admin token, Demo only)
 *   POST /api/ai                assistant turn (local engine; model phrases
 *                               the reply only if AI_API_KEY is configured)
 *
 * Security posture (Assignment 2, step 4):
 *  - The browser is not trusted. Payment approval re-validates provider,
 *    amount, recipient, mode and asset against the server catalogue
 *    (backend/security.js); edited payloads are refused by name.
 *  - Global rule changes need ADMIN_TOKEN from the backend environment,
 *    compared in constant time. Unset/short token = global rule changes
 *    disabled (fail closed), never silently open. A browser-generated
 *    X-AgentPay-Session id instead scopes editable Demo rules and
 *    reservations to that one demo session; it cannot change global or
 *    Live rules.
 *  - Approvals require an idempotency key; a retry returns the original
 *    decision and never reserves the daily allowance twice.
 *  - Approved amounts are reserved against the daily limit until they
 *    expire or are released, so parallel approvals cannot jointly break
 *    the day. Check-and-reserve is one synchronous step.
 *  - Body size limits, JSON/content-type validation, per-address rate
 *    limits, restricted CORS and security headers on every response.
 *  - No private keys or API keys are handled here or sent to the browser.
 *    A passing payment is "approved-pending-wallet-signature", never
 *    settled; signing happens in the user's own wallet.
 *
 * Demo rules also travel in a server-signed token (backend/security.js):
 * PUT /api/rules for a Demo session returns one, the browser presents it
 * on Demo approvals, and any instance verifies it with the ADMIN_TOKEN
 * secret — so a rule edit binds even when the approval lands on a
 * different serverless instance than the edit. Tampered, expired or
 * session-mismatched tokens fail closed by name. Without a configured
 * secret no token is issued and Demo rules are per-instance memory only,
 * labelled as such.
 *
 * Honest limits: global rules, reservations, idempotency records and
 * rate-limit counters live in memory and reset on restart or serverless
 * cold start; Demo rules do too when no signing secret is configured.
 * Demo sessions are capped and expire; they are not per-user accounts.
 * That suits a testnet demo. Production needs a persistent store (see
 * README) before real money is involved.
 */

const http = require('node:http');
const fs = require('node:fs');
const pathMod = require('node:path');
const crypto = require('node:crypto');
const { recommend } = require('./decision');
const { cataloguePayload } = require('./catalogue');
const { getLiveCatalogue, recommendLive, LIVE_DISCOVERY_URL, LIVE_NETWORK } = require('./live');
const { assist, AI_ENGINE_LABEL } = require('./assistant');
const { DEFAULT_RULES, validateRules, evaluatePayment } = require('./rules');
const {
  USDC_ISSUER_TESTNET,
  adminTokenStatus,
  checkAdminToken,
  validIdempotencyKey,
  validDemoSessionId,
  demoRulesTokenSecret,
  signDemoRulesToken,
  verifyDemoRulesToken,
  payloadFingerprint,
  validatePaymentPayload,
  createRateLimiter,
} = require('./security');

const MAX_BODY_BYTES = 64 * 1024;
const MAX_DEMO_SESSIONS = 1000;
const MAX_LIVE_PAY_KEYS = 1000;
const LIVE_UPSTREAM_TIMEOUT_MS = 15_000;
const DEMO_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const RESERVATION_TTL_MS = 15 * 60 * 1000;
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_CORS_ORIGINS = [
  'https://mimzy54.github.io',
  'http://localhost:8787',
  'http://127.0.0.1:8787',
];

function cloneRules(rules = DEFAULT_RULES) {
  return { ...rules, approvedProviders: [...rules.approvedProviders] };
}

/**
 * One rule scope: the global scope, or one Demo session's scope. Both have
 * the same shape so the approval gate, reservations and idempotency code
 * run unchanged against whichever scope governs a request.
 */
function createScope(rules = DEFAULT_RULES) {
  return {
    rules: cloneRules(rules),
    // reservationId -> { id, amount, providerId, provider, mode, status,
    //                    createdAt, expiresAt, date }
    // status: reserved | released | expired. Only "reserved" and unexpired
    // counts against today's daily limit.
    reservations: new Map(),
    // idempotencyKey -> { fingerprint, status, body, createdAt }
    idempotency: new Map(),
  };
}

function createState() {
  return {
    ...createScope(),
    // demoSessionId -> { ...createScope(), createdAt, lastSeenAt }
    // Demo only, in memory, capped and expiring (see getDemoSession).
    sessions: new Map(),
    // Idempotency keys for live x402 paid retries (in-memory; a cold
    // start forgets them, and the signed authorization nonce/expiry
    // still prevents facilitator replay of the same payload).
    livePayKeys: new Map(),
  };
}

/** Read the optional Demo-session header; absent and invalid differ. */
function demoSessionHeader(req) {
  const raw = req.headers['x-agentpay-session'];
  if (raw === undefined) return { present: false, id: null, valid: true };
  const id = String(raw).trim();
  return { present: true, id, valid: validDemoSessionId(id) };
}

function invalidSessionBody() {
  return {
    error: 'invalid_demo_session',
    message:
      'X-AgentPay-Session must be a browser-generated session id ' +
      '(16-128 characters: letters, digits, dot, underscore, colon or hyphen). ' +
      'Demo session rules were not read or changed.',
  };
}

/** Read the optional signed Demo rules token header. */
function demoRulesTokenHeader(req) {
  const raw = req.headers['x-agentpay-rules-token'];
  if (raw === undefined) return { present: false, token: null };
  return { present: true, token: String(raw).trim() };
}

function rulesTokenSecret(options) {
  return demoRulesTokenSecret(options.adminToken ?? process.env.ADMIN_TOKEN);
}

/**
 * Issue a signed token for a Demo session's current rules, or the
 * labelled unavailable state when no signing secret is configured.
 * Returns fields to merge into a rules response.
 */
function issueDemoRulesToken(sessionId, rules, options) {
  const signed = signDemoRulesToken(
    { sessionId, rules },
    options.adminToken ?? process.env.ADMIN_TOKEN,
    { ttlMs: options.demoRulesTokenTtlMs }
  );
  if (!signed) {
    return {
      rulesToken: null,
      rulesTokenAvailable: false,
      rulesTokenNote:
        'No signing secret is configured on this backend, so Demo rules live in this instance memory only and may reset or differ between serverless instances.',
    };
  }
  return {
    rulesToken: signed.token,
    rulesTokenAvailable: true,
    rulesTokenExpiresAt: signed.expiresAt,
  };
}

function demoRulesStorage(options) {
  return rulesTokenSecret(options)
    ? 'demo-session rules carried in a server-signed token the browser presents; verified by any backend instance, expires in 24 hours. Reservations remain in instance memory'
    : 'demo-session rules in memory only (no signing secret configured); reset when the backend restarts or the serverless instance cold-starts';
}

/**
 * Fetch or create one Demo session scope, seeded from the default rules.
 * Expired sessions are swept on access and the map is capped by evicting
 * the least-recently-seen session, so session ids cannot grow memory
 * without bound. A cold start simply forgets every session; the page then
 * reloads default Demo rules and says so through the storage note.
 */
function getDemoSession(state, id, options = {}, now = Date.now()) {
  if (!state.sessions) state.sessions = new Map();
  const ttl = options.demoSessionTtlMs ?? DEMO_SESSION_TTL_MS;
  const cap = Math.max(1, options.maxDemoSessions ?? MAX_DEMO_SESSIONS);
  for (const [key, session] of state.sessions) {
    if (key !== id && now - session.lastSeenAt > ttl) state.sessions.delete(key);
  }
  let session = state.sessions.get(id);
  if (session && now - session.lastSeenAt > ttl) {
    state.sessions.delete(id);
    session = null;
  }
  if (!session) {
    while (state.sessions.size >= cap) {
      let oldestKey = null;
      let oldestSeen = Infinity;
      for (const [key, candidate] of state.sessions) {
        if (candidate.lastSeenAt < oldestSeen) {
          oldestSeen = candidate.lastSeenAt;
          oldestKey = key;
        }
      }
      if (oldestKey === null) break;
      state.sessions.delete(oldestKey);
    }
    session = { ...createScope(), createdAt: now, lastSeenAt: now };
    state.sessions.set(id, session);
  } else {
    session.lastSeenAt = now;
  }
  return session;
}

function todayUtc(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

/** Expire stale reservations/idempotency records; returns active reserved total. */
function sweepState(state, now = Date.now()) {
  for (const reservation of state.reservations.values()) {
    if (reservation.status === 'reserved' && reservation.expiresAt <= now) {
      reservation.status = 'expired';
    }
  }
  for (const [key, record] of state.idempotency) {
    if (now - record.createdAt > IDEMPOTENCY_TTL_MS) state.idempotency.delete(key);
  }
  if (state.reservations.size > 5000) {
    for (const [id, r] of state.reservations) {
      if (r.status !== 'reserved') state.reservations.delete(id);
    }
  }
  return reservedToday(state, now);
}

function reservedToday(state, now = Date.now()) {
  const today = todayUtc(now);
  let total = 0;
  for (const r of state.reservations.values()) {
    if (r.status === 'reserved' && r.expiresAt > now && r.date === today) {
      total += r.amount;
    }
  }
  return Math.round(total * 1e7) / 1e7;
}

function reservationSummary(scope, now = Date.now()) {
  const reserved = sweepState(scope, now);
  return {
    reservedToday: reserved,
    remainingToday: Math.max(
      0,
      Math.round((scope.rules.dailyLimit - reserved) * 1e7) / 1e7
    ),
    activeReservations: [...scope.reservations.values()].filter(
      (r) => r.status === 'reserved' && r.expiresAt > now
    ).length,
    reservationTtlMinutes: RESERVATION_TTL_MS / 60000,
  };
}

function corsOrigins(options) {
  const configured = options.corsOrigin ?? process.env.CORS_ORIGIN;
  if (!configured) return DEFAULT_CORS_ORIGINS;
  return String(configured).split(',').map((s) => s.trim()).filter(Boolean);
}

function corsHeaders(req, options) {
  const origin = req.headers.origin;
  const allowed = corsOrigins(options);
  const headers = {
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type, Authorization, X-Admin-Token, X-AgentPay-Session, X-AgentPay-Rules-Token, Idempotency-Key',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
  if (origin && (allowed.includes('*') || allowed.includes(origin))) {
    headers['Access-Control-Allow-Origin'] = allowed.includes('*') ? '*' : origin;
  }
  return headers;
}

function securityHeaders(isHtml) {
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Cross-Origin-Resource-Policy': 'same-site',
  };
  if (isHtml) {
    // The page is a single self-contained file with inline script/style
    // and vendored wallet bundles; it talks to Horizon and, when the user
    // configures one, a backend API over https.
    headers['Content-Security-Policy'] =
      "default-src 'self'; script-src 'self' 'unsafe-inline'; " +
      "style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
      "connect-src 'self' https: http://localhost:* http://127.0.0.1:*; " +
      "frame-ancestors 'none'; base-uri 'self'; form-action 'self'";
  }
  return headers;
}

function sendJson(req, res, status, body, options, extraHeaders = {}) {
  const payload = JSON.stringify(body, null, 2);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
    ...securityHeaders(false),
    ...corsHeaders(req, options),
    ...extraHeaders,
  });
  res.end(payload);
}

function readJsonBody(req) {
  // Vercel's Node runtime may parse a JSON body before the handler runs,
  // leaving nothing on the stream. Accept that pre-parsed body (object or
  // string) with the same validation; locally the stream path below runs.
  if (req.body !== undefined && req.body !== null && req.body !== '') {
    if (typeof req.body === 'object' && !Array.isArray(req.body)) {
      return Promise.resolve(req.body);
    }
    if (typeof req.body === 'string') {
      try {
        const parsed = JSON.parse(req.body);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return Promise.resolve(parsed);
        }
      } catch { /* fall through to the invalid_json rejection */ }
    }
    return Promise.reject(
      Object.assign(new Error('Request body must be a JSON object.'), {
        status: 400,
        error: 'invalid_json',
      })
    );
  }
  return new Promise((resolve, reject) => {
    const contentType = String(req.headers['content-type'] || '');
    if (!/^application\/json\b/i.test(contentType)) {
      reject(
        Object.assign(
          new Error('Send the request body as application/json.'),
          { status: 415, error: 'unsupported_media_type' }
        )
      );
      req.resume();
      return;
    }
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      reject(
        Object.assign(new Error('Request body too large.'), {
          status: 413,
          error: 'body_too_large',
        })
      );
      req.resume();
      return;
    }
    const chunks = [];
    let size = 0;
    let settled = false;
    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        settled = true;
        reject(
          Object.assign(new Error('Request body too large.'), {
            status: 413,
            error: 'body_too_large',
          })
        );
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return reject(
          Object.assign(new Error('Request body must be valid JSON.'), {
            status: 400,
            error: 'invalid_json',
          })
        );
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return reject(
          Object.assign(new Error('Request body must be a JSON object.'), {
            status: 400,
            error: 'invalid_json',
          })
        );
      }
      resolve(parsed);
    });
    req.on('error', (err) => {
      if (!settled) reject(err);
    });
  });
}

function clientKey(req, options) {
  const trustProxy = options.trustProxy ?? process.env.TRUST_PROXY === '1';
  if (trustProxy) {
    const forwarded = String(req.headers['x-forwarded-for'] || '')
      .split(',')[0]
      .trim();
    if (forwarded) return forwarded;
  }
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

async function fetchLiveUpstream(fetchImpl, url, init = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LIVE_UPSTREAM_TIMEOUT_MS);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function healthBody(state, options) {
  const summary = reservationSummary(state);
  return {
    status: 'ok',
    service: 'AgentPay backend',
    version: '1.0.0',
    network: 'stellar-testnet',
    networks: {
      demo: {
        network: 'stellar-testnet',
        horizonUrl:
          process.env.STELLAR_HORIZON_URL ||
          'https://horizon-testnet.stellar.org',
        sampleProviders: true,
      },
      live: {
        network: LIVE_NETWORK,
        horizonUrl: 'https://horizon.stellar.org',
        sampleProviders: false,
        discoverySource: 'ASM Stellar x402',
      },
    },
    horizonUrl:
      process.env.STELLAR_HORIZON_URL || 'https://horizon-testnet.stellar.org',
    asset: { code: 'USDC', issuer: USDC_ISSUER_TESTNET },
    sampleProviders: true,
    liveProvidersConfigured: true,
    liveDiscovery: {
      source: 'ASM Stellar x402',
      discoveryUrl: LIVE_DISCOVERY_URL,
      network: LIVE_NETWORK,
      note: 'Live providers are discovered from the public x402 manifest and cross-checked with service health; GET /api/live/providers shows the current verified list. Discovery is not settlement.',
    },
    aiConfigured: Boolean(process.env.AI_API_KEY),
    adminConfigured:
      adminTokenStatus(options.adminToken ?? process.env.ADMIN_TOKEN) ===
      'configured',
    reservedToday: summary.reservedToday,
    remainingToday: summary.remainingToday,
    demoSessionRules: true,
    demoRulesToken: Boolean(rulesTokenSecret(options)),
    storage: 'in-memory; resets when the backend restarts or the serverless instance cold-starts',
    timestamp: new Date().toISOString(),
  };
}


/**
 * A model sometimes answers with the evidence JSON echoed back (or fenced)
 * instead of prose. Extract the human message when it is there; return
 * null when the text is structured but carries no usable message, so the
 * caller falls back to the decision engine's own words rather than
 * showing raw JSON in the chat.
 */
function extractModelReplyText(raw) {
  if (typeof raw !== 'string') return null;
  let text = raw.trim();
  if (!text) return null;
  const fenced = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced) text = fenced[1].trim();
  const fromObject = (obj) => {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    for (const key of ['message', 'reply', 'text']) {
      if (typeof obj[key] === 'string' && obj[key].trim()) return obj[key].trim();
    }
    return null;
  };
  try {
    const parsed = JSON.parse(text);
    if (typeof parsed === 'string') return parsed.trim() || null;
    return fromObject(parsed);
  } catch (e) { /* not JSON: plain prose, or prose around a JSON object */ }
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try {
      const message = fromObject(JSON.parse(text.slice(start, end + 1)));
      if (message) return message;
    } catch (e) { /* braces in ordinary prose are fine */ }
  }
  return text;
}

/**
 * POST /api/ai — the assistant turn. The recommendation always comes from
 * the local parser + decision engine; a configured model only phrases the
 * reply from that evidence. No key = labelled local engine, never fake AI.
 */
async function handleAi(req, res, body, options) {
  const request =
    (typeof body.request === 'string' && body.request.trim()) ||
    (typeof body.prompt === 'string' && body.prompt.trim()) ||
    (typeof body.message === 'string' && body.message.trim()) ||
    '';
  if (!request) {
    return sendJson(req, res, 400, {
      error: 'invalid_request',
      message: 'Send { "request": "what you need", "mode": "demo" }.',
    }, options);
  }
  if (request.length > 2000) {
    return sendJson(req, res, 400, {
      error: 'invalid_request',
      message: 'Request is too long; keep it under 2000 characters.',
    }, options);
  }
  const mode = body.mode === 'live' ? 'live' : 'demo';
  const context =
    body.context && typeof body.context === 'object' && !Array.isArray(body.context)
      ? body.context
      : null;
  const liveCatalogue = mode === 'live'
    ? await getLiveCatalogue({ fetchImpl: options.liveFetchImpl })
    : null;
  const turn = assist({ request, mode, context, liveCatalogue });

  if (!process.env.AI_API_KEY) {
    return sendJson(req, res, 200, { ...turn, aiConfigured: false, text: turn.reply }, options);
  }
  // Deterministic answers (follow-ups, trust, live no-match/blocked) are
  // evidence statements, not prose to rephrase: a model rewording them
  // produced generic replies (e.g. suggesting a bigger budget when the
  // live catalogue simply has no such service). Return them as written.
  if (['follow_up', 'trust_explanation', 'live_blocked', 'catalogue'].includes(turn.status) ||
      (mode === 'live' && turn.status === 'needs_clarification') ||
      (mode === 'live' && turn.status === 'no_match')) {
    return sendJson(req, res, 200, {
      ...turn, engine: 'ai+local',
      engineLabel: AI_ENGINE_LABEL + ' (deterministic evidence answer)',
      aiConfigured: true, text: turn.reply,
    }, options);
  }

  const url = process.env.AI_API_URL || 'https://api.openai.com/v1/chat/completions';
  const model = process.env.AI_MODEL || 'gpt-4o-mini';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);
  try {
    const upstream = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.AI_API_KEY}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: 'system',
            content:
              'You phrase AgentPay assistant replies. Use ONLY the evidence JSON provided. ' +
              'Never invent providers, prices, reviews, scores or availability. Sample data ' +
              'must stay labelled sample. Keep it professional and concise. ' +
              'Reply in plain text only: no JSON, no markdown, no code fences, ' +
              'maximum 140 words, do not repeat endpoint or payTo unless asked, ' +
              'state price, why it fits, one trade-off and next step. ' +
              'For live services never claim quality, reliability or reviews. ' +
              'Do not repeat the evidence structure back.',
          },
          {
            role: 'user',
            content:
              `User request: ${request}\nMode: ${mode}\n` +
              `Decision-engine evidence: ${JSON.stringify({
                status: turn.status,
                parsed: turn.parsed,
                reply: turn.reply,
                recommended: turn.recommendation?.recommended || null,
                alternatives: (turn.recommendation?.providers || []).filter(p => p.id !== turn.recommendation?.recommended?.id).map(p => ({name:p.name,price:p.priceLabel||p.price,score:p.score,rejectedReason:p.rejectedReason})),
              })}\nWrite the assistant reply from this evidence only.`,
          },
        ],
      }),
    });
    const data = await upstream.json().catch(() => null);
    const rawText = data?.choices?.[0]?.message?.content ?? data?.output_text ?? null;
    const text = upstream.ok ? extractModelReplyText(rawText) : null;
    if (!upstream.ok || !text) {
      return sendJson(req, res, 200, {
        ...turn,
        engineLabel: 'AI model configured — showing decision-engine reply',
        aiConfigured: true,
        aiError: upstream.ok
          ? 'Configured AI provider returned no usable plain-text reply; showing the decision engine reply instead.'
          : `Configured AI provider returned HTTP ${upstream.status}; showing the decision engine reply instead.`,
        text: turn.reply,
      }, options);
    }
    return sendJson(req, res, 200, {
      ...turn,
      engine: 'ai+local',
      engineLabel: AI_ENGINE_LABEL,
      aiConfigured: true,
      model,
      reply: text,
      text,
    }, options);
  } catch (err) {
    return sendJson(req, res, 200, {
      ...turn,
      aiConfigured: true,
      aiError:
        err.name === 'AbortError'
          ? 'Configured AI provider did not answer within 30 seconds; showing the decision engine reply instead.'
          : 'Configured AI provider could not be reached; showing the decision engine reply instead.',
      text: turn.reply,
    }, options);
  } finally {
    clearTimeout(timeout);
  }
}

function serveStatic(req, res, relativePath, contentType, options) {
  const file = pathMod.join(__dirname, '..', 'docs', relativePath);
  try {
    const content = fs.readFileSync(file);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': content.length,
      ...securityHeaders(contentType.startsWith('text/html')),
      ...corsHeaders(req, options),
    });
    return res.end(content);
  } catch {
    return sendJson(req, res, 500, {
      error: 'file_missing',
      message: `${relativePath} could not be read.`,
    }, options);
  }
}

/**
 * The request handler on its own, so the same code runs as a local
 * node:http server (createServer below) and as a Vercel Node serverless
 * function (api/[...path].js). State is passed in and held by the caller:
 * on Vercel it lives in the warm function instance and resets on cold
 * start, which the health endpoint and README state plainly.
 */
function createHandler(state = createState(), options = {}) {
  const rateCheck = createRateLimiter();
  const limits = {
    api: options.rateLimitApi ?? Number(process.env.RATE_LIMIT_API_PER_MINUTE) ?? 120,
    approve:
      options.rateLimitApprove ??
      Number(process.env.RATE_LIMIT_APPROVE_PER_MINUTE) ??
      30,
    rulesWrite:
      options.rateLimitRulesWrite ??
      Number(process.env.RATE_LIMIT_RULES_PER_MINUTE) ??
      20,
  };
  for (const key of Object.keys(limits)) {
    if (!Number.isFinite(limits[key]) || limits[key] <= 0) {
      limits[key] = { api: 120, approve: 30, rulesWrite: 20 }[key];
    }
  }

  return async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const isApi = path.startsWith('/api/');

    try {
      if (req.method === 'OPTIONS') {
        const headers = { ...securityHeaders(false), ...corsHeaders(req, options) };
        if (req.headers.origin && !headers['Access-Control-Allow-Origin']) {
          return sendJson(req, res, 403, {
            error: 'origin_not_allowed',
            message: 'This origin is not on the backend CORS allowlist.',
          }, options);
        }
        res.writeHead(204, headers);
        return res.end();
      }

      if (isApi) {
        const key = clientKey(req, options);
        const general = rateCheck('api', key, limits.api);
        if (!general.allowed) {
          return sendJson(req, res, 429, {
            error: 'rate_limited',
            message: 'Too many requests. Wait a moment and try again.',
          }, options, { 'Retry-After': String(general.retryAfterSeconds) });
        }
      }

      if ((path === '/' || path === '/index.html') && req.method === 'GET') {
        return serveStatic(req, res, 'index.html', 'text/html; charset=utf-8', options);
      }
      if (
        (path === '/assets/agentpay-logo.svg' ||
          path === '/assets/agentpay-mark.svg' ||
          path === '/assets/favicon.svg') &&
        req.method === 'GET'
      ) {
        return serveStatic(req, res, path.slice(1), 'image/svg+xml; charset=utf-8', options);
      }
      if (path === '/stellar-pay.js' && req.method === 'GET') {
        return serveStatic(req, res, 'stellar-pay.js', 'text/javascript; charset=utf-8', options);
      }
      if (
        (path === '/vendor/stellar-sdk.min.js' ||
          path === '/vendor/freighter-api.min.js' ||
          path === '/vendor/albedo-intent.min.js') &&
        req.method === 'GET'
      ) {
        return serveStatic(req, res, path.slice(1), 'text/javascript; charset=utf-8', options);
      }

      if (path === '/api/health' && req.method === 'GET') {
        return sendJson(req, res, 200, healthBody(state, options), options);
      }

      if ((path === '/api/live/providers' || path === '/api/live/catalogue') && req.method === 'GET') {
        const catalogue = await getLiveCatalogue({ fetchImpl: options.liveFetchImpl });
        return sendJson(req, res, catalogue.status === 'unavailable' ? 502 : 200, catalogue, options);
      }


      if ((path === '/api/live/challenge' || path === '/api/live/pay') && req.method === 'POST') {
        const limited = rateCheck('approve', clientKey(req, options), limits.approve);
        if (!limited.allowed) {
          return sendJson(req, res, 429, {
            error: 'rate_limited',
            message: 'Too many live payment attempts. Wait a moment and try again.',
          }, options, { 'Retry-After': String(limited.retryAfterSeconds) });
        }
        // Server-side proxy for the x402 challenge + paid retry: the ASM
        // endpoints send no CORS headers, so a browser cannot read their
        // 402/PAYMENT-RESPONSE headers directly. The backend only ever
        // calls endpoints from its own verified live catalogue, and for
        // /pay it validates the signed payload's accepted terms against
        // that catalogue before forwarding. It never signs anything.
        const body = await readJsonBody(req);
        const catalogue = await getLiveCatalogue({ fetchImpl: options.liveFetchImpl });
        const provider = (catalogue.providers || []).find((x) => x.id === body.providerId);
        if (!provider) {
          return sendJson(req, res, 404, {
            error: 'live_provider_not_found',
            message: 'That live provider is not in the verified discovery catalogue. Nothing was signed or paid.',
          }, options);
        }
        const fetchImpl = options.liveFetchImpl || fetch;
        if (path === '/api/live/challenge') {
          let upstream;
          try {
            upstream = await fetchLiveUpstream(fetchImpl, provider.endpoint,
              { method: provider.method || 'GET' });
          } catch (err) {
            return sendJson(req, res, 502, {
              error: 'live_upstream_unavailable',
              message: err && err.name === 'AbortError'
                ? 'The live provider did not answer in time. Nothing was signed or paid; try again.'
                : 'The live provider could not be reached. Nothing was signed or paid; try again.',
            }, options);
          }
          return sendJson(req, res, 200, {
            providerId: provider.id,
            upstreamStatus: upstream.status,
            paymentRequired: upstream.headers.get('payment-required'),
          }, options);
        }
        const idem = String(req.headers['idempotency-key'] || '');
        if (!validIdempotencyKey(idem)) {
          return sendJson(req, res, 400, {
            error: 'idempotency_key_required',
            message: 'Live payment submission requires an Idempotency-Key header (8-128 characters) so a retry cannot pay twice.',
          }, options);
        }
        let payload;
        try {
          payload = JSON.parse(Buffer.from(String(body.paymentSignature || ''), 'base64').toString('utf8'));
        } catch (e) { payload = null; }
        const accepted = payload && payload.accepted;
        const termsOk = payload && payload.x402Version === 2 &&
          payload.payload && typeof payload.payload.transaction === 'string' &&
          accepted && accepted.scheme === 'exact' &&
          accepted.network === 'stellar:pubnet' &&
          accepted.payTo === provider.payTo &&
          String(accepted.amount) === String(provider.amountAtomic) &&
          accepted.asset === provider.assetContract;
        if (!termsOk) {
          return sendJson(req, res, 400, {
            error: 'live_payload_mismatch',
            message: 'The signed payment payload does not match the verified catalogue terms for this provider. It was not forwarded and nothing was paid.',
          }, options);
        }
        // Bind the key to this exact provider+payload, and register the
        // in-flight forward synchronously before awaiting upstream, so a
        // parallel retry with the same key joins the original attempt
        // instead of forwarding (and potentially paying) twice. The same
        // key with different content is a conflict, never a replay of an
        // unrelated result.
        const fingerprint = payloadFingerprint({
          providerId: provider.id,
          paymentSignature: String(body.paymentSignature),
        });
        if (!state.livePayKeys) state.livePayKeys = new Map();
        for (const [key, entry] of state.livePayKeys) {
          if (Date.now() - entry.createdAt > IDEMPOTENCY_TTL_MS) {
            state.livePayKeys.delete(key);
          }
        }
        const priorLive = state.livePayKeys.get(idem);
        if (priorLive) {
          if (priorLive.fingerprint !== fingerprint) {
            return sendJson(req, res, 409, {
              error: 'idempotency_conflict',
              message: 'That idempotency key was already used for a different live payment. It was not forwarded; use a fresh key for a new payment.',
            }, options);
          }
          const replay = await priorLive.promise;
          return sendJson(req, res, replay.status, replay.body, options);
        }
        while (state.livePayKeys.size >= MAX_LIVE_PAY_KEYS) {
          state.livePayKeys.delete(state.livePayKeys.keys().next().value);
        }
        const forward = (async () => {
          try {
            const upstream = await fetchLiveUpstream(fetchImpl, provider.endpoint, {
              method: provider.method || 'GET',
              headers: { 'PAYMENT-SIGNATURE': String(body.paymentSignature) },
            });
            const upstreamBody = await upstream.json().catch(() => null);
            return {
              status: 200,
              body: {
                providerId: provider.id,
                upstreamStatus: upstream.status,
                paymentResponse: upstream.headers.get('payment-response'),
                body: upstreamBody,
              },
            };
          } catch (err) {
            // Outcome unknown: the facilitator may or may not have
            // settled. Cache this answer under the key so a retry does
            // not forward the signed payload a second time, and say so.
            return {
              status: 502,
              body: {
                error: 'live_upstream_unavailable',
                message: 'The live provider did not confirm the outcome in time. Do not sign again: check the transaction on Horizon/explorer first, because settlement is unconfirmed, not proven failed.',
                providerId: provider.id,
                upstreamStatus: null,
                paymentResponse: null,
                body: null,
              },
            };
          }
        })();
        state.livePayKeys.set(idem, {
          fingerprint, promise: forward, createdAt: Date.now(),
        });
        const settled = await forward;
        return sendJson(req, res, settled.status, settled.body, options);
      }

      if (path === '/api/catalogue' && req.method === 'GET') {
        return sendJson(req, res, 200, cataloguePayload(), options);
      }

      if (path === '/api/rules' && req.method === 'GET') {
        const session = demoSessionHeader(req);
        if (!session.valid) return sendJson(req, res, 400, invalidSessionBody(), options);
        const scope = session.present ? getDemoSession(state, session.id, options) : state;
        let rulesSource = session.present ? 'demo-session-memory' : 'global';
        if (session.present) {
          const presented = demoRulesTokenHeader(req);
          if (presented.present) {
            // A presented token is authoritative for this session's Demo
            // rules on any instance — that is the point of signing it.
            // An invalid one is refused by name, never silently replaced
            // with defaults the user did not choose.
            const verified = verifyDemoRulesToken(
              presented.token, session.id,
              options.adminToken ?? process.env.ADMIN_TOKEN
            );
            if (!verified.ok) {
              return sendJson(req, res, 403, {
                error: verified.error,
                message: verified.message,
                scope: 'demo-session',
              }, options);
            }
            scope.rules = cloneRules(verified.rules);
            rulesSource = 'signed-token';
          }
        }
        return sendJson(req, res, 200, {
          rules: scope.rules,
          scope: session.present ? 'demo-session' : 'global',
          rulesSource,
          ...(session.present
            ? issueDemoRulesToken(session.id, scope.rules, options)
            : { rulesToken: null, rulesTokenAvailable: false }),
          ...reservationSummary(scope),
          aiConfigured: Boolean(process.env.AI_API_KEY),
          adminConfigured:
            adminTokenStatus(options.adminToken ?? process.env.ADMIN_TOKEN) ===
            'configured',
          storage: session.present
            ? demoRulesStorage(options)
            : 'in-memory; resets when the backend restarts or the serverless instance cold-starts',
        }, options);
      }

      if (path === '/api/rules' && req.method === 'PUT') {
        const limited = rateCheck('rules-write', clientKey(req, options), limits.rulesWrite);
        if (!limited.allowed) {
          return sendJson(req, res, 429, {
            error: 'rate_limited',
            message: 'Too many rule-change attempts. Wait a moment and try again.',
          }, options, { 'Retry-After': String(limited.retryAfterSeconds) });
        }
        const session = demoSessionHeader(req);
        if (!session.valid) return sendJson(req, res, 400, invalidSessionBody(), options);
        // With a Demo-session id this edits only that session's Demo rules
        // and needs no admin token. Without one it is the global rule set
        // (the one Live would use) and stays admin-token protected,
        // fail closed. A session id can never reach the global scope.
        const scope = session.present ? getDemoSession(state, session.id, options) : state;
        if (!session.present) {
          const auth = checkAdminToken(req, options.adminToken ?? process.env.ADMIN_TOKEN);
          if (!auth.ok) {
            return sendJson(req, res, auth.status, {
              error: auth.error,
              message: auth.message,
            }, options);
          }
        }
        const body = await readJsonBody(req);
        const { ok, errors, rules } = validateRules(body, scope.rules);
        if (!ok) {
          return sendJson(req, res, 400, { error: 'invalid_rules', errors }, options);
        }
        scope.rules = rules;
        return sendJson(req, res, 200, {
          rules: scope.rules,
          scope: session.present ? 'demo-session' : 'global',
          rulesSource: session.present ? 'demo-session-memory' : 'global',
          // A Demo-session save returns the signed token the browser
          // presents on approvals, so the edit binds on every instance.
          // A global save never issues one: the token is Demo-only.
          ...(session.present
            ? issueDemoRulesToken(session.id, scope.rules, options)
            : { rulesToken: null, rulesTokenAvailable: false }),
          ...reservationSummary(scope),
          aiConfigured: Boolean(process.env.AI_API_KEY),
          storage: session.present
            ? demoRulesStorage(options)
            : 'in-memory; resets when the backend restarts or the serverless instance cold-starts',
        }, options);
      }

      if (path === '/api/recommend' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const request = typeof body.request === 'string' ? body.request : '';
        const category =
          typeof body.category === 'string' && body.category.trim()
            ? body.category.trim()
            : null;
        if (request.length > 2000 || (category && category.length > 80)) {
          return sendJson(req, res, 400, {
            error: 'invalid_request',
            message: 'request must be under 2000 characters and category under 80.',
          }, options);
        }
        let budget = null;
        if (body.budget !== undefined && body.budget !== null) {
          budget = Number(body.budget);
          if (!Number.isFinite(budget) || budget <= 0 || budget > 100000) {
            return sendJson(req, res, 400, {
              error: 'invalid_budget',
              message: 'budget must be a number greater than 0, or omitted.',
            }, options);
          }
        }
        if (!request && !category) {
          return sendJson(req, res, 400, {
            error: 'invalid_request',
            message:
              'Send { "request": "what you need", "budget": 2, "category": "AI transcription" }. request or category is required.',
          }, options);
        }
        if (body.mode === 'live') {
          const catalogue = await getLiveCatalogue({ fetchImpl: options.liveFetchImpl });
          const live = recommendLive(catalogue, { request, budget });
          return sendJson(req, res, catalogue.status === 'unavailable' ? 502 : 200, {
            ...live,
            ...(catalogue.error ? { error: catalogue.error } : {}),
            ...(catalogue.staleReason ? { staleReason: catalogue.staleReason } : {}),
          }, options);
        }
        return sendJson(req, res, 200, {
          mode: 'demo',
          ...recommend({ request, budget, category }),
        }, options);
      }

      if (path === '/api/payments/approve' && req.method === 'POST') {
        const limited = rateCheck('approve', clientKey(req, options), limits.approve);
        if (!limited.allowed) {
          return sendJson(req, res, 429, {
            error: 'rate_limited',
            message: 'Too many approval attempts. Wait a moment and try again.',
          }, options, { 'Retry-After': String(limited.retryAfterSeconds) });
        }
        const body = await readJsonBody(req);
        const session = demoSessionHeader(req);
        if (!session.valid) {
          return sendJson(req, res, 400, {
            status: 'blocked',
            allowed: false,
            settled: false,
            rule: 'invalid_demo_session',
            ruleLabel: 'Valid Demo session',
            reason: invalidSessionBody().message,
            permittedAmount: 0,
            nextAction: 'Reload Spending Rules so a valid Demo session is created, then try again.',
          }, options);
        }
        // Session rules govern Demo approvals only. A Live approval (which
        // this build refuses for lack of live providers) and a sessionless
        // approval always use the global scope, so editing Demo rules can
        // never loosen Live. The signed Demo rules token is likewise
        // Demo-only: Live ignores it entirely, valid or not.
        const isDemo = body.mode === undefined || body.mode === 'demo';
        const scope =
          session.present && isDemo
            ? getDemoSession(state, session.id, options)
            : state;
        const rulesScope = scope === state ? 'global' : 'demo-session';
        let rulesSource = rulesScope === 'global' ? 'global' : 'demo-session-memory';
        const presentedToken = demoRulesTokenHeader(req);
        if (isDemo && presentedToken.present) {
          // Fail closed: a presented token that does not verify for this
          // session blocks the approval by name instead of falling back
          // to defaults that might allow what the user forbade. The
          // idempotency key is not consumed, so the page can re-save its
          // rules for a fresh token and retry.
          const verified = session.present
            ? verifyDemoRulesToken(
                presentedToken.token, session.id,
                options.adminToken ?? process.env.ADMIN_TOKEN
              )
            : {
                ok: false,
                error: 'demo_rules_token_session_mismatch',
                message:
                  'A signed Demo rules token was presented without its Demo session id, so it cannot govern this approval. No payment was approved under it; re-save your Demo rules and try again.',
              };
          if (!verified.ok) {
            return sendJson(req, res, 403, {
              status: 'blocked',
              allowed: false,
              settled: false,
              rule: verified.error,
              ruleLabel: 'Signed Demo rules token',
              reason: verified.message,
              permittedAmount: 0,
              nextAction: 'Re-save your Demo rules in Spending Rules for a fresh signed token, then try again.',
              rulesScope: 'demo-session',
              rulesSource: 'signed-token',
            }, options);
          }
          // The token's rules govern on this instance, whatever this
          // instance's session memory held.
          scope.rules = cloneRules(verified.rules);
          rulesSource = 'signed-token';
        }

        const idempotencyKey =
          req.headers['idempotency-key'] || body.idempotencyKey || '';
        if (!validIdempotencyKey(idempotencyKey)) {
          return sendJson(req, res, 400, {
            status: 'blocked',
            allowed: false,
            settled: false,
            rule: 'idempotency_key_required',
            ruleLabel: 'Idempotency key required',
            reason:
              'Send an Idempotency-Key header (8–128 characters) with every approval, so a retry or double-tap returns the original decision instead of reserving your daily allowance twice.',
            permittedAmount: 0,
            nextAction: 'Try again from the approval screen so AgentPay can send a fresh idempotency key.',
          }, options);
        }

        // Fetch the live catalogue before the idempotency check: from the
        // check to the reservation there must be no await, or parallel
        // live approvals could both pass and jointly break the daily
        // limit / double-reserve under one key.
        const liveProviders = body.mode === 'live'
          ? (await getLiveCatalogue({ fetchImpl: options.liveFetchImpl })).providers
          : [];
        sweepState(scope);
        const fingerprint = payloadFingerprint({
          amount: body.amount ?? null,
          providerId: body.providerId ?? null,
          provider: body.provider ?? body.providerName ?? null,
          recipient: body.recipient ?? null,
          mode: body.mode ?? 'demo',
          currency: body.currency ?? null,
          network: body.network ?? null,
          assetIssuer: body.assetIssuer ?? null,
          userApproved:
            body.userApproved === true ||
            body.approvedByUser === true ||
            body.approvalConfirmed === true,
          // A retry under different governing rules is a different
          // decision, not a replay of the old one.
          rulesFingerprint: payloadFingerprint(scope.rules),
        });
        const prior = scope.idempotency.get(idempotencyKey);
        if (prior) {
          if (prior.fingerprint !== fingerprint) {
            return sendJson(req, res, 409, {
              status: 'blocked',
              allowed: false,
              settled: false,
              rule: 'idempotency_conflict',
              ruleLabel: 'Idempotency key already used',
              reason:
                'That idempotency key was already used for a different payment request. Use a fresh key for a new payment; reuse the same key only to retry the identical request.',
              permittedAmount: 0,
              nextAction: 'Start a new approval for the changed payment instead of reusing the old request.',
            }, options);
          }
          return sendJson(req, res, prior.status, {
            ...prior.body,
            idempotentReplay: true,
          }, options);
        }

        const record = (status, decision) => {
          decision.rulesScope = rulesScope;
          decision.rulesSource = rulesSource;
          scope.idempotency.set(idempotencyKey, {
            fingerprint,
            status,
            body: decision,
            createdAt: Date.now(),
          });
          return sendJson(req, res, status, decision, options);
        };

        const validated = validatePaymentPayload(body, liveProviders);
        if (!validated.ok) {
          return record(validated.status, {
            ...validated.decision,
            idempotencyKey,
          });
        }
        const { provider, amount, mode } = validated;

        // The server's reservation total is authoritative. A client-sent
        // spentToday is ignored: the browser cannot talk the daily limit
        // down (or up) by reporting a convenient number.
        const spentToday = reservedToday(scope);
        const decision = evaluatePayment(
          {
            amount,
            provider: provider.name,
            providerId: provider.id,
            userApproved:
              body.userApproved === true ||
              body.approvedByUser === true ||
              body.approvalConfirmed === true,
            spentToday,
            mode,
          },
          scope.rules
        );
        decision.mode = mode;
        decision.providerId = provider.id;
        decision.recipient = provider.recipient;
        decision.network = mode === 'live' ? LIVE_NETWORK : 'stellar-testnet';
        decision.asset = mode === 'live'
          ? { code: 'USDC', contract: provider.assetContract }
          : { code: 'USDC', issuer: USDC_ISSUER_TESTNET };
        if (mode === 'live') {
          decision.live = {
            endpoint: provider.endpoint,
            method: provider.method,
            scheme: provider.scheme,
            amountAtomic: provider.amountAtomic,
            decimals: provider.decimals,
            facilitator: provider.facilitator,
            payTo: provider.payTo,
            discoveryUrl: provider.discoveryUrl,
            checkedAt: provider.checkedAt,
            signing: 'Sign the exact x402 payment in your wallet on Stellar pubnet; settlement is only proven by the facilitator/Horizon result, never by this approval.',
          };
        }
        decision.idempotencyKey = idempotencyKey;

        if (decision.allowed) {
          const now = Date.now();
          const reservation = {
            id: crypto.randomUUID(),
            amount,
            providerId: provider.id,
            provider: provider.name,
            mode,
            status: 'reserved',
            createdAt: now,
            expiresAt: now + RESERVATION_TTL_MS,
            date: todayUtc(now),
          };
          scope.reservations.set(reservation.id, reservation);
          decision.reservation = {
            id: reservation.id,
            status: 'reserved',
            amount,
            expiresAt: new Date(reservation.expiresAt).toISOString(),
            note:
              'Reserved against today\'s daily limit while awaiting wallet signature. ' +
              'Release it with POST /api/payments/release if you walk away; it expires on its own otherwise.',
          };
        }
        decision.rulesScope = rulesScope;
        decision.rulesSource = rulesSource;
        Object.assign(decision, reservationSummary(scope));
        return record(decision.allowed ? 200 : 403, decision);
      }

      if (path === '/api/payments/release' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const session = demoSessionHeader(req);
        if (!session.valid) return sendJson(req, res, 400, invalidSessionBody(), options);
        // Reservations live in the scope that created them; the page sends
        // its Demo-session id so a Demo reservation is released from its
        // own session, never from another visitor's allowance. A presented
        // signed token is verified the same way as on approval, so the
        // allowance summary uses the session's real daily limit on any
        // instance; the reservation record itself remains in instance
        // memory, as disclosed.
        const scope = session.present ? getDemoSession(state, session.id, options) : state;
        let rulesSource = session.present ? 'demo-session-memory' : 'global';
        const presentedToken = demoRulesTokenHeader(req);
        if (presentedToken.present) {
          const verified = session.present
            ? verifyDemoRulesToken(
                presentedToken.token, session.id,
                options.adminToken ?? process.env.ADMIN_TOKEN
              )
            : {
                ok: false,
                error: 'demo_rules_token_session_mismatch',
                message:
                  'A signed Demo rules token was presented without its Demo session id, so the reservation was not released under it. Re-save your Demo rules and try again.',
              };
          if (!verified.ok) {
            return sendJson(req, res, 403, {
              error: verified.error,
              message: verified.message,
              settled: false,
              rulesScope: 'demo-session',
              rulesSource: 'signed-token',
            }, options);
          }
          scope.rules = cloneRules(verified.rules);
          rulesSource = 'signed-token';
        }
        sweepState(scope);
        const reservationId =
          typeof body.reservationId === 'string' ? body.reservationId : '';
        const reservation = scope.reservations.get(reservationId);
        if (!reservation) {
          return sendJson(req, res, 404, {
            error: 'reservation_not_found',
            message:
              'No reservation with that id. It may have expired, been released, or the backend restarted (reservations are in memory).',
            ...reservationSummary(scope),
            rulesScope: session.present ? 'demo-session' : 'global',
            rulesSource,
          }, options);
        }
        // Releasing is idempotent: a second release reports the same state
        // instead of erroring or freeing allowance twice.
        const alreadyReleased = reservation.status !== 'reserved';
        if (!alreadyReleased) reservation.status = 'released';
        return sendJson(req, res, 200, {
          reservation: {
            id: reservation.id,
            status: reservation.status,
            amount: reservation.amount,
            provider: reservation.provider,
          },
          alreadyReleased,
          settled: false,
          message: alreadyReleased
            ? 'That reservation was already released or expired; allowance is unchanged.'
            : 'Reservation released. The amount no longer counts against today\'s daily limit. Nothing was settled by releasing it.',
          ...reservationSummary(scope),
          rulesScope: session.present ? 'demo-session' : 'global',
          rulesSource,
        }, options);
      }

      if (path === '/api/ai' && req.method === 'POST') {
        const body = await readJsonBody(req);
        return await handleAi(req, res, body, options);
      }

      const knownPaths = [
        '/',
        '/api/health',
        '/api/catalogue',
        '/api/live/providers',
        '/api/live/catalogue',
        '/api/live/challenge',
        '/api/live/pay',
        '/api/rules',
        '/api/recommend',
        '/api/payments/approve',
        '/api/payments/release',
        '/api/ai',
      ];
      if (knownPaths.includes(path)) {
        return sendJson(req, res, 405, {
          error: 'method_not_allowed',
          message: `${req.method} is not supported for ${path}.`,
        }, options);
      }
      return sendJson(req, res, 404, {
        error: 'not_found',
        message: `No route for ${req.method} ${path}.`,
      }, options);
    } catch (err) {
      // Useful message, no stack traces or internals to the client.
      return sendJson(req, res, err.status || 500, {
        error: err.error || (err.status ? 'bad_request' : 'internal_error'),
        message: err.status
          ? err.message
          : 'Something failed on the server. Check the backend logs.',
      }, options);
    }
  };
}

function createServer(state = createState(), options = {}) {
  return http.createServer(createHandler(state, options));
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 8787;
  const host = process.env.HOST || '0.0.0.0';
  createServer().listen(port, host, () => {
    console.log(`AgentPay running at http://${host}:${port} (frontend + /api/*)`);
    console.log('Stellar testnet · sample providers · approved = pending wallet signature, never settled');
    if (!process.env.AI_API_KEY) {
      console.log('AI model not configured: assistant uses the labelled local decision engine.');
    }
    const admin = adminTokenStatus(process.env.ADMIN_TOKEN);
    console.log(
      admin === 'configured'
        ? 'Global rule changes protected by ADMIN_TOKEN; Demo-session rules editable per browser session.'
        : 'ADMIN_TOKEN not set (or too short): global rule changes are disabled; Demo-session rules remain editable per browser session.'
    );
  });
}

module.exports = {
  createHandler,
  createServer,
  createState,
  createScope,
  getDemoSession,
  reservedToday,
  sweepState,
  USDC_ISSUER_TESTNET,
  RESERVATION_TTL_MS,
  MAX_DEMO_SESSIONS,
  DEMO_SESSION_TTL_MS,
  extractModelReplyText,
};
