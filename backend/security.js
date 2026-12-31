'use strict';

/**
 * AgentPay backend security helpers (Assignment 2, step 4).
 *
 * The browser is not trusted. It may display prices and collect a human
 * decision, but the server re-checks every payment against its own
 * catalogue and rules, rule changes need an admin token, and a retried
 * approval can never reserve the daily allowance twice.
 *
 * No secrets live in this file. ADMIN_TOKEN and AI_API_KEY come from the
 * backend environment only and are never sent to the browser.
 */

const crypto = require('node:crypto');
const { CATALOGUE: SAMPLE_CATALOGUE } = require('./catalogue');
const { DEFAULT_RULES, validateRules } = require('./rules');

const USDC_ISSUER_TESTNET =
  'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';

/** Every provider the server will approve a demo payment for, by id. */
const CATALOGUE = new Map(SAMPLE_CATALOGUE.map((p) => [p.id, p]));

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest();
}

/**
 * Constant-time token check. Both sides are hashed first so the compare
 * never leaks the configured token's length, and a missing/short server
 * token fails closed instead of quietly allowing rule changes.
 */
function adminTokenStatus(configured) {
  if (!configured) return 'not-configured';
  if (String(configured).length < 16) return 'too-short';
  return 'configured';
}

function checkAdminToken(req, configured) {
  const status = adminTokenStatus(configured);
  if (status !== 'configured') {
    return {
      ok: false,
      status: 503,
      error: 'admin_not_configured',
      message:
        status === 'too-short'
          ? 'ADMIN_TOKEN is set but too short (minimum 16 characters). Rule changes are disabled until the backend operator sets a proper token.'
          : 'Rule changes are disabled on this backend: the operator has not set ADMIN_TOKEN. Viewing rules still works; changing them does not.',
    };
  }
  const header = req.headers.authorization || '';
  const bearer = /^Bearer\s+(.+)$/i.exec(header);
  const presented = bearer ? bearer[1].trim() : String(req.headers['x-admin-token'] || '').trim();
  if (!presented) {
    return {
      ok: false,
      status: 401,
      error: 'admin_token_required',
      message:
        'Changing spending rules needs the backend admin token. Enter it in Spending Rules (it is kept in this browser session only) and try again.',
    };
  }
  const match = crypto.timingSafeEqual(sha256(presented), sha256(configured));
  if (!match) {
    return {
      ok: false,
      status: 403,
      error: 'admin_token_invalid',
      message: 'That admin token was not accepted. Rules were not changed.',
    };
  }
  return { ok: true };
}

const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;

/**
 * Demo-session ids are browser-generated opaque identifiers (the page uses
 * crypto.randomUUID()). They scope Demo rules/reservations only; they are
 * not accounts, credentials, or proof of identity, and they never unlock
 * global/Live rule changes.
 */
const DEMO_SESSION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$/;

function validDemoSessionId(id) {
  return typeof id === 'string' && DEMO_SESSION_ID_RE.test(id);
}

function validIdempotencyKey(key) {
  return typeof key === 'string' && IDEMPOTENCY_KEY_RE.test(key);
}

/** Stable fingerprint so the same key with a different payload is a conflict. */
function payloadFingerprint(payload) {
  const canonical = {};
  for (const key of Object.keys(payload).sort()) canonical[key] = payload[key];
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(canonical))
    .digest('hex');
}

function blockedDecision(rule, ruleLabel, reason, details = {}) {
  return {
    status: 'blocked',
    allowed: false,
    settled: false,
    rule,
    ruleLabel,
    reason,
    permittedAmount: 0,
    nextAction: 'Fix the named issue and try again. No transaction was created and nothing was signed.',
    ...details,
  };
}

/**
 * Validate a payment-approval payload against the server catalogue.
 * Returns { ok:true, provider, amount, mode } with server-side values, or
 * { ok:false, status, decision } naming exactly what was tampered with.
 * Client-sent amount/provider/recipient are claims, never facts.
 */
function validatePaymentPayload(body, liveProviders = []) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return {
      ok: false,
      status: 400,
      decision: blockedDecision(
        'invalid_payload',
        'Valid payment request',
        'Send a JSON object describing the payment to approve.'
      ),
    };
  }

  const allowedFields = new Set([
    'amount', 'provider', 'providerName', 'providerId', 'recipient',
    'mode', 'currency', 'network', 'assetCode', 'assetIssuer',
    'userApproved', 'approvedByUser', 'approvalConfirmed',
    'idempotencyKey', 'spentToday',
  ]);
  const unknown = Object.keys(body).filter((k) => !allowedFields.has(k));
  if (unknown.length) {
    return {
      ok: false,
      status: 400,
      decision: blockedDecision(
        'unknown_fields',
        'Recognised payment fields only',
        `Unrecognised field(s): ${unknown.join(', ')}. The server ignores nothing silently; remove them and retry.`
      ),
    };
  }

  const mode = body.mode === undefined ? 'demo' : body.mode;
  if (mode !== 'demo' && mode !== 'live') {
    return {
      ok: false,
      status: 400,
      decision: blockedDecision(
        'invalid_mode',
        'Demo or Live mode',
        'mode must be "demo" or "live" so the payment is never ambiguous about which environment it belongs to.'
      ),
    };
  }
  if (mode === 'live' && !liveProviders.length) {
    return {
      ok: false,
      status: 403,
      decision: blockedDecision(
        'live_discovery_unavailable',
        'Live discovery unavailable',
        'Live provider discovery could not be verified just now, so the server will not approve a Live payment it cannot check against the real manifest. Nothing was approved; try again shortly.',
        { mode }
      ),
    };
  }

  if (body.currency !== undefined && body.currency !== 'USDC') {
    return {
      ok: false,
      status: 400,
      decision: blockedDecision(
        'currency_mismatch',
        'USDC only in this build',
        'currency must be USDC; AgentPay approves no other asset.'
      ),
    };
  }
  const expectedNetwork = mode === 'live' ? 'stellar:pubnet' : 'stellar-testnet';
  if (body.network !== undefined && body.network !== expectedNetwork &&
      !(mode === 'live' && body.network === 'stellar-pubnet')) {
    return {
      ok: false,
      status: 400,
      decision: blockedDecision(
        'network_mismatch',
        mode === 'live' ? 'Stellar pubnet for Live' : 'Stellar testnet for Demo',
        `network must be ${expectedNetwork} in ${mode} mode; a payment on the wrong network is refused, never redirected.`
      ),
    };
  }
  if (body.assetCode !== undefined && body.assetCode !== 'USDC') {
    return {
      ok: false,
      status: 400,
      decision: blockedDecision(
        'asset_mismatch',
        'Pinned USDC asset',
        'assetCode must be USDC, pinned by code and issuer on the server.'
      ),
    };
  }
  if (mode === 'demo' && body.assetIssuer !== undefined && body.assetIssuer !== USDC_ISSUER_TESTNET) {
    return {
      ok: false,
      status: 403,
      decision: blockedDecision(
        'asset_issuer_mismatch',
        'Pinned USDC issuer',
        'That asset issuer is not the pinned Circle testnet USDC issuer. A token called USDC from another issuer is not the asset AgentPay approves.'
      ),
    };
  }

  const providerId = typeof body.providerId === 'string' ? body.providerId.trim() : '';
  if (!providerId) {
    return {
      ok: false,
      status: 400,
      decision: blockedDecision(
        'provider_id_required',
        'Catalogue provider required',
        'Name the provider by its catalogue providerId. The server approves payments only for providers in its own catalogue, never for a name typed by the browser.'
      ),
    };
  }
  const provider = mode === 'live'
    ? liveProviders.find((p) => p.id === providerId)
    : CATALOGUE.get(providerId);
  if (!provider) {
    return {
      ok: false,
      status: 403,
      decision: blockedDecision(
        'unknown_provider',
        'Provider not in server catalogue',
        `"${providerId}" is not in the server catalogue, so no payment to it can be approved. Sample providers are listed by the recommendation endpoint.`,
        { providerId, mode }
      ),
    };
  }

  const claimedName = String(body.provider || body.providerName || '').trim();
  if (claimedName && claimedName !== provider.name) {
    return {
      ok: false,
      status: 403,
      decision: blockedDecision(
        'provider_name_mismatch',
        'Provider name matches catalogue',
        `The request names "${claimedName}" but catalogue provider ${providerId} is "${provider.name}". The server trusts its catalogue, not the browser.`,
        { providerId, provider: provider.name, mode }
      ),
    };
  }

  const amount = Number(body.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    return {
      ok: false,
      status: 400,
      decision: blockedDecision(
        'invalid_amount',
        'Valid amount',
        'Amount must be a number greater than 0.',
        { providerId, provider: provider.name, mode }
      ),
    };
  }
  // Exact catalogue price, to the stroop. A browser that edits the price
  // down (or up) gets a refusal naming both figures, not a cheaper payment.
  if (Math.round(amount * 1e7) !== Math.round(provider.price * 1e7)) {
    return {
      ok: false,
      status: 403,
      decision: blockedDecision(
        'catalogue_price_mismatch',
        'Catalogue price',
        `The request asks to approve ${amount} USDC but the verified price for ${provider.name} is ${provider.price} USDC. The verified price governs; edited amounts are refused.`,
        {
          providerId,
          provider: provider.name,
          amount,
          cataloguePrice: provider.price,
          permittedAmount: provider.price,
          nextAction: `Approve the verified catalogue price of ${provider.price} USDC for ${provider.name}, subject to your spending rules, or choose another provider. Edited amounts are refused.`,
          currency: 'USDC',
          mode,
        }
      ),
    };
  }

  if (body.recipient !== undefined && body.recipient !== provider.recipient) {
    return {
      ok: false,
      status: 403,
      decision: blockedDecision(
        'recipient_mismatch',
        'Catalogue recipient',
        'The recipient in the request is not the catalogue recipient for this provider. Payments are approved only to the address the server has on record.',
        { providerId, provider: provider.name, amount: provider.price, mode,
          permittedAmount: provider.price,
          nextAction: 'Use the catalogue recipient shown by AgentPay for this provider, or choose another provider. Edited recipients are refused.' }
      ),
    };
  }

  return { ok: true, provider, amount: provider.price, mode };
}

/**
 * Basic fixed-window rate limiter, per client address and bucket.
 * In-memory like the rest of this backend: fine for a demo deployment,
 * documented as such. Returns { allowed, retryAfterSeconds }.
 */
function createRateLimiter({ windowMs = 60_000 } = {}) {
  const buckets = new Map();
  return function check(bucket, key, limit, now = Date.now()) {
    const id = `${bucket}:${key}`;
    let entry = buckets.get(id);
    if (!entry || now - entry.start >= windowMs) {
      entry = { start: now, count: 0 };
      buckets.set(id, entry);
      // Opportunistic cleanup so the map cannot grow without bound.
      if (buckets.size > 5000) {
        for (const [k, v] of buckets) {
          if (now - v.start >= windowMs) buckets.delete(k);
        }
      }
    }
    entry.count += 1;
    if (entry.count > limit) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((entry.start + windowMs - now) / 1000)),
      };
    }
    return { allowed: true, retryAfterSeconds: 0 };
  };
}

/**
 * Server-signed Demo rules token.
 *
 * Why: on Vercel each route can land on a different warm instance, so a
 * Demo rule edit saved in one instance's memory was forgotten by the
 * approval instance, which then governed by defaults — a limit the user
 * set silently did not bind. The fix is stateless: PUT /api/rules for a
 * Demo session returns the saved rules inside an HMAC-SHA256 signed
 * token; the browser stores it and presents it on Demo approvals, and
 * any instance can verify it with the shared server secret.
 *
 * The signing secret is ADMIN_TOKEN from the backend environment,
 * domain-separated by hashing so the token signature can never be
 * confused with the admin credential itself. The secret is never sent
 * to the client; the token carries only the session id, the Demo rules
 * and issue/expiry times. It can govern Demo approvals for that one
 * session only — it cannot change global or Live rules, and rule bounds
 * are re-validated on verify, so even a correctly signed payload with
 * out-of-bounds rules is refused. Without a configured secret no token
 * is issued and Demo rules fall back to per-instance memory, labelled
 * as such by the caller.
 */
const DEMO_RULES_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const DEMO_RULES_TOKEN_MAX_BYTES = 8192;

function demoRulesTokenSecret(configured) {
  return adminTokenStatus(configured) === 'configured' ? String(configured) : null;
}

function demoRulesSigningKey(secret) {
  return sha256('agentpay-demo-rules-token-v1\0' + secret);
}

function base64UrlEncode(buffer) {
  return Buffer.from(buffer).toString('base64url');
}

function signDemoRulesToken({ sessionId, rules }, configured, { now = Date.now(), ttlMs = DEMO_RULES_TOKEN_TTL_MS } = {}) {
  const secret = demoRulesTokenSecret(configured);
  if (!secret) return null;
  if (!validDemoSessionId(sessionId)) return null;
  const checked = validateRules(rules, DEFAULT_RULES);
  if (!checked.ok) return null;
  const payload = {
    v: 1,
    sid: sessionId,
    rules: checked.rules,
    iat: now,
    exp: now + ttlMs,
  };
  const body = base64UrlEncode(JSON.stringify(payload));
  const signature = crypto
    .createHmac('sha256', demoRulesSigningKey(secret))
    .update('v1.' + body)
    .digest();
  return {
    token: 'v1.' + body + '.' + base64UrlEncode(signature),
    expiresAt: new Date(payload.exp).toISOString(),
  };
}

function demoRulesTokenFailure(error, message) {
  return { ok: false, error, message };
}

/**
 * verifyDemoRulesToken(token, sessionId, configured, { now })
 * -> { ok:true, rules, expiresAt } or { ok:false, error, message } with
 * a named reason: invalid, expired, or session mismatch. Signature
 * comparison is constant-time; expiry and rule bounds are checked after
 * the signature, never trusted from an unsigned payload.
 */
function verifyDemoRulesToken(token, sessionId, configured, { now = Date.now() } = {}) {
  const secret = demoRulesTokenSecret(configured);
  if (!secret) {
    return demoRulesTokenFailure(
      'demo_rules_token_unavailable',
      'This backend has no signing secret configured, so signed Demo rules tokens cannot be verified. Re-save your Demo rules to continue with in-memory session rules.'
    );
  }
  const invalid = () => demoRulesTokenFailure(
    'demo_rules_token_invalid',
    'The signed Demo rules token was not accepted (it may have been altered). No payment was approved under it; re-save your Demo rules to get a fresh token and try again.'
  );
  if (typeof token !== 'string' || !token || token.length > DEMO_RULES_TOKEN_MAX_BYTES) {
    return invalid();
  }
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1' || !parts[1] || !parts[2]) return invalid();
  let presented;
  try {
    presented = Buffer.from(parts[2], 'base64url');
  } catch {
    return invalid();
  }
  const expected = crypto
    .createHmac('sha256', demoRulesSigningKey(secret))
    .update('v1.' + parts[1])
    .digest();
  if (presented.length !== expected.length ||
      !crypto.timingSafeEqual(presented, expected)) {
    return invalid();
  }
  let payload;
  try {
    payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    return invalid();
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) ||
      payload.v !== 1 || !validDemoSessionId(payload.sid) ||
      !Number.isFinite(payload.iat) || !Number.isFinite(payload.exp) ||
      payload.exp - payload.iat > DEMO_RULES_TOKEN_TTL_MS + 5 * 60 * 1000 ||
      payload.iat > now + 5 * 60 * 1000) {
    return invalid();
  }
  if (payload.sid !== sessionId) {
    return demoRulesTokenFailure(
      'demo_rules_token_session_mismatch',
      'The signed Demo rules token belongs to a different Demo session, so it cannot govern this one. No payment was approved under it; re-save your Demo rules to get a token for this session.'
    );
  }
  if (payload.exp <= now) {
    return demoRulesTokenFailure(
      'demo_rules_token_expired',
      'The signed Demo rules token has expired. No payment was approved under it; re-save your Demo rules to get a fresh token and try again.'
    );
  }
  const checked = validateRules(payload.rules, DEFAULT_RULES);
  if (!checked.ok) return invalid();
  return {
    ok: true,
    rules: checked.rules,
    expiresAt: new Date(payload.exp).toISOString(),
  };
}

module.exports = {
  CATALOGUE,
  USDC_ISSUER_TESTNET,
  adminTokenStatus,
  checkAdminToken,
  validIdempotencyKey,
  validDemoSessionId,
  payloadFingerprint,
  validatePaymentPayload,
  createRateLimiter,
  DEMO_RULES_TOKEN_TTL_MS,
  demoRulesTokenSecret,
  signDemoRulesToken,
  verifyDemoRulesToken,
};
