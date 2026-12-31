'use strict';

/* Phase 1 live flaw: a Demo rule edit saved on one Vercel instance was
   forgotten by the approval instance, which governed by defaults and
   allowed $1.25 despite a session maximum of $1. The fix is a
   server-signed Demo rules token the browser carries: any instance
   verifies it with the ADMIN_TOKEN secret, tampered/expired/mismatched
   tokens fail closed by name, and Live/global never accept it. */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { createServer, createState } = require('../backend/server');
const {
  signDemoRulesToken,
  verifyDemoRulesToken,
} = require('../backend/security');

const ADMIN = 'test-admin-token-123456';
const SESSION_A = 'judge-session-aaaa-0001';
const SESSION_B = 'judge-session-bbbb-0002';

async function withServer(options, fn) {
  const server = createServer(createState(), { adminToken: ADMIN, ...options });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function headers(session, token) {
  return {
    'Content-Type': 'application/json',
    ...(session ? { 'X-AgentPay-Session': session } : {}),
    ...(token ? { 'X-AgentPay-Rules-Token': token } : {}),
  };
}

async function putRules(base, session, body) {
  const res = await fetch(base + '/api/rules', {
    method: 'PUT',
    headers: headers(session),
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

let counter = 0;
function approve(base, { session, token, mode = 'demo', key } = {}) {
  return fetch(base + '/api/payments/approve', {
    method: 'POST',
    headers: {
      ...headers(session, token),
      'Idempotency-Key': key || 'token-key-' + ++counter,
    },
    body: JSON.stringify({
      amount: 1.25,
      provider: 'ClearScript Sample',
      providerId: 'clearscript',
      mode,
      userApproved: true,
    }),
  });
}

test('cross-instance: token from instance A governs approval on fresh instance B', async () => {
  let token;
  await withServer({}, async (baseA) => {
    const put = await putRules(baseA, SESSION_A, { maxPerTransaction: 1, dailyLimit: 5 });
    assert.equal(put.status, 200);
    assert.equal(put.body.rulesTokenAvailable, true);
    assert.match(put.body.rulesToken, /^v1\./);
    assert.ok(put.body.rulesTokenExpiresAt);
    token = put.body.rulesToken;
  });
  // Instance B has never seen the edit; without the token it would
  // govern by the $2 default and allow $1.25 — the live flaw.
  await withServer({}, async (baseB) => {
    const blocked = await approve(baseB, { session: SESSION_A, token });
    assert.equal(blocked.status, 403);
    const body = await blocked.json();
    assert.equal(body.rule, 'per_transaction_max');
    assert.equal(body.rulesScope, 'demo-session');
    assert.equal(body.rulesSource, 'signed-token');
    assert.equal(body.settled, false);

    // GET on B with the token returns the token rules, not defaults,
    // and re-issues a fresh token for the same rules.
    const get = await fetch(baseB + '/api/rules', { headers: headers(SESSION_A, token) });
    assert.equal(get.status, 200);
    const getBody = await get.json();
    assert.equal(getBody.rules.maxPerTransaction, 1);
    assert.equal(getBody.rulesSource, 'signed-token');
    assert.match(getBody.rulesToken, /^v1\./);
  });
});

test('cross-instance: allowed approval and release carry token daily limit', async () => {
  let token;
  await withServer({}, async (baseA) => {
    token = (await putRules(baseA, SESSION_A, { maxPerTransaction: 2, dailyLimit: 3 })).body.rulesToken;
  });
  await withServer({}, async (baseB) => {
    const allowed = await approve(baseB, { session: SESSION_A, token });
    assert.equal(allowed.status, 200);
    const body = await allowed.json();
    assert.equal(body.allowed, true);
    assert.equal(body.settled, false);
    assert.equal(body.rulesSource, 'signed-token');
    assert.equal(body.remainingToday, 1.75, 'summary uses the token daily limit, not the $10 default');

    const release = await fetch(baseB + '/api/payments/release', {
      method: 'POST',
      headers: headers(SESSION_A, token),
      body: JSON.stringify({ reservationId: body.reservation.id }),
    });
    assert.equal(release.status, 200);
    const relBody = await release.json();
    assert.equal(relBody.rulesSource, 'signed-token');
    assert.equal(relBody.remainingToday, 3);
  });
});

test('tampered token fails closed and does not consume the idempotency key', async () => {
  await withServer({}, async (base) => {
    const { body } = await putRules(base, SESSION_A, { maxPerTransaction: 2, dailyLimit: 5 });
    const [v, payload, sig] = body.rulesToken.split('.');
    // Rewrite the payload to raise the limit; signature no longer matches.
    const forged = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    forged.rules.maxPerTransaction = 100;
    forged.rules.dailyLimit = 100;
    const tampered = [v, Buffer.from(JSON.stringify(forged)).toString('base64url'), sig].join('.');

    const key = 'token-key-tamper-retry';
    const blocked = await approve(base, { session: SESSION_A, token: tampered, key });
    assert.equal(blocked.status, 403);
    const blockedBody = await blocked.json();
    assert.equal(blockedBody.rule, 'demo_rules_token_invalid');
    assert.equal(blockedBody.allowed, false);
    assert.equal(blockedBody.settled, false);

    // Same key with the genuine token is judged fresh, not replayed.
    const retry = await approve(base, { session: SESSION_A, token: body.rulesToken, key });
    assert.equal(retry.status, 200);
    assert.equal((await retry.json()).allowed, true);

    // GET with a tampered token is refused by name, not defaulted.
    const get = await fetch(base + '/api/rules', { headers: headers(SESSION_A, tampered) });
    assert.equal(get.status, 403);
    assert.equal((await get.json()).error, 'demo_rules_token_invalid');
  });
});

test('expired token and session mismatch fail closed by name', async () => {
  const rules = {
    maxPerTransaction: 1, dailyLimit: 5, approvedProviders: [],
    approvalRequired: true, autoPayEnabled: false,
    currency: 'USDC', network: 'stellar-testnet',
  };
  const expired = signDemoRulesToken(
    { sessionId: SESSION_A, rules }, ADMIN, { ttlMs: -1000 }
  ).token;
  const valid = signDemoRulesToken({ sessionId: SESSION_A, rules }, ADMIN).token;
  await withServer({}, async (base) => {
    const exp = await approve(base, { session: SESSION_A, token: expired });
    assert.equal(exp.status, 403);
    assert.equal((await exp.json()).rule, 'demo_rules_token_expired');

    const mismatch = await approve(base, { session: SESSION_B, token: valid });
    assert.equal(mismatch.status, 403);
    assert.equal((await mismatch.json()).rule, 'demo_rules_token_session_mismatch');

    // Token without its session id cannot govern either.
    const orphan = await approve(base, { token: valid });
    assert.equal(orphan.status, 403);
    assert.equal((await orphan.json()).rule, 'demo_rules_token_session_mismatch');
  });
});

test('live ignores the token and the token cannot change global rules', async () => {
  await withServer({}, async (base) => {
    const { body } = await putRules(base, SESSION_A, { maxPerTransaction: 10, dailyLimit: 10 });
    // Even a tampered token is ignored in Live: global scope governs and
    // A sample provider is refused in Live: only verified ASM services qualify.
    const live = await approve(base, { session: SESSION_A, token: 'v1.forged.token', mode: 'live' });
    assert.equal(live.status, 403);
    const liveBody = await live.json();
    assert.equal(liveBody.rule, 'unknown_provider');
    assert.equal(liveBody.rulesScope, 'global');

    // Presenting the token alone (no session, no admin) cannot edit global.
    const globalPut = await fetch(base + '/api/rules', {
      method: 'PUT',
      headers: headers(null, body.rulesToken),
      body: JSON.stringify({ dailyLimit: 99 }),
    });
    assert.equal(globalPut.status, 401);
    const global = await (await fetch(base + '/api/rules')).json();
    assert.equal(global.rules.maxPerTransaction, 2);
    assert.equal(global.rules.dailyLimit, 10);
    assert.equal(global.rulesToken, null, 'global responses never issue a Demo token');
  });
});

test('no signing secret: token unavailable, in-memory session labelled', async () => {
  await withServer({ adminToken: '' }, async (base) => {
    const put = await putRules(base, SESSION_A, { maxPerTransaction: 1, dailyLimit: 5 });
    assert.equal(put.status, 200);
    assert.equal(put.body.rulesToken, null);
    assert.equal(put.body.rulesTokenAvailable, false);
    assert.match(put.body.storage, /in memory only/);
    // Same-instance session rules still govern (the labelled fallback).
    const blocked = await approve(base, { session: SESSION_A });
    assert.equal(blocked.status, 403);
    assert.equal((await blocked.json()).rule, 'per_transaction_max');
    const health = await (await fetch(base + '/api/health')).json();
    assert.equal(health.demoRulesToken, false);
  });
});

test('verify re-validates rule bounds even under a valid signature', () => {
  // Forge with the real secret (test-only) to prove bounds are checked
  // after the signature, not trusted from the payload.
  const payload = {
    v: 1,
    sid: SESSION_A,
    rules: {
      maxPerTransaction: 99999999, dailyLimit: 99999999,
      approvedProviders: [], approvalRequired: false,
      autoPayEnabled: true, currency: 'USDC', network: 'stellar-testnet',
    },
    iat: Date.now(),
    exp: Date.now() + 60_000,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const key = crypto.createHash('sha256')
    .update('agentpay-demo-rules-token-v1\0' + ADMIN).digest();
  const sig = crypto.createHmac('sha256', key).update('v1.' + body).digest('base64url');
  const verified = verifyDemoRulesToken(`v1.${body}.${sig}`, SESSION_A, ADMIN);
  assert.equal(verified.ok, false);
  assert.equal(verified.error, 'demo_rules_token_invalid');
  // And signing refuses out-of-bounds rules in the first place.
  assert.equal(
    signDemoRulesToken({ sessionId: SESSION_A, rules: payload.rules }, ADMIN),
    null
  );
});

test('frontend stores, sends and refreshes the signed token', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');
  for (const text of [
    'agentpayDemoRulesToken',
    'X-AgentPay-Rules-Token',
    'refreshDemoRulesToken',
    'demoApprove',
    'server-signed token this browser carries',
    'Demo rules token refreshed',
  ]) assert.ok(html.includes(text), text);
});
