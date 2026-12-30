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
const { SAMPLE_PROVIDERS, MARKETPLACE_PROVIDERS } = require('./decision');

const USDC_ISSUER_TESTNET =
  'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';

/** Every provider the server will approve a demo payment for, by id. */
const CATALOGUE = new Map(
  [...SAMPLE_PROVIDERS, ...MARKETPLACE_PROVIDERS].map((p) => [p.id, p])
);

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
    ...details,
  };
}

/**
 * Validate a payment-approval payload against the server catalogue.
 * Returns { ok:true, provider, amount, mode } with server-side values, or
 * { ok:false, status, decision } naming exactly what was tampered with.
 * Client-sent amount/provider/recipient are claims, never facts.
 */
function validatePaymentPayload(body) {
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
  if (mode === 'live') {
    return {
      ok: false,
      status: 403,
      decision: blockedDecision(
        'live_no_providers',
        'Live mode has no providers yet',
        'No live provider integrations are configured, so the server will not approve a Live payment against sample data. Use Demo mode for testnet payments.',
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
        'currency must be USDC; this testnet build approves no other asset.'
      ),
    };
  }
  if (body.network !== undefined && body.network !== 'stellar-testnet') {
    return {
      ok: false,
      status: 400,
      decision: blockedDecision(
        'network_mismatch',
        'Stellar testnet only',
        'network must be stellar-testnet; mainnet payments are not enabled in this build.'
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
  if (body.assetIssuer !== undefined && body.assetIssuer !== USDC_ISSUER_TESTNET) {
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
  const provider = CATALOGUE.get(providerId);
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
        `The request asks to approve $${amount.toFixed(2)} but the server catalogue price for ${provider.name} is $${provider.price.toFixed(2)}. The catalogue price governs; edited amounts are refused.`,
        {
          providerId,
          provider: provider.name,
          amount,
          cataloguePrice: provider.price,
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
        { providerId, provider: provider.name, amount: provider.price, mode }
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
};
