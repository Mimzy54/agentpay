'use strict';

/* Phase 1: Demo rule editing without the admin token.
   A browser-generated X-AgentPay-Session id scopes Demo rules and
   reservations to one demo session. Global rules (the ones Live would
   use) stay admin-token protected, fail closed, and a session id can
   never reach them. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createServer, createState, getDemoSession } = require('../backend/server');
const { validDemoSessionId } = require('../backend/security');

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

function sessionHeaders(id) {
  return { 'Content-Type': 'application/json', 'X-AgentPay-Session': id };
}

function putSessionRules(base, id, body) {
  return fetch(base + '/api/rules', {
    method: 'PUT',
    headers: sessionHeaders(id),
    body: JSON.stringify(body),
  });
}

let counter = 0;
function approve(base, { session, mode = 'demo', amount = 1.25, providerId = 'clearscript', provider = 'ClearScript Sample' } = {}) {
  return fetch(base + '/api/payments/approve', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': 'session-key-' + ++counter,
      ...(session ? { 'X-AgentPay-Session': session } : {}),
    },
    body: JSON.stringify({ amount, provider, providerId, mode, userApproved: true }),
  });
}

test('session edit saves without admin token and governs that session approval', async () => {
  await withServer({}, async (base) => {
    // Seeded from defaults on first sight.
    let body = await (await fetch(base + '/api/rules', { headers: sessionHeaders(SESSION_A) })).json();
    assert.equal(body.scope, 'demo-session');
    assert.equal(body.rules.maxPerTransaction, 2);

    const put = await putSessionRules(base, SESSION_A, { maxPerTransaction: 1, dailyLimit: 5 });
    assert.equal(put.status, 200);
    body = await put.json();
    assert.equal(body.scope, 'demo-session');
    assert.equal(body.rules.maxPerTransaction, 1);

    // $1.25 ClearScript now breaks this session's edited $1 maximum.
    const blocked = await approve(base, { session: SESSION_A });
    assert.equal(blocked.status, 403);
    const blockedBody = await blocked.json();
    assert.equal(blockedBody.rule, 'per_transaction_max');
    assert.equal(blockedBody.rulesScope, 'demo-session');
    assert.equal(blockedBody.settled, false);

    // Raising the session maximum lets the same payment through, reserved
    // against the session, still never settled.
    await putSessionRules(base, SESSION_A, { maxPerTransaction: 2 });
    const allowed = await approve(base, { session: SESSION_A });
    assert.equal(allowed.status, 200);
    const allowedBody = await allowed.json();
    assert.equal(allowedBody.allowed, true);
    assert.equal(allowedBody.settled, false);
    assert.equal(allowedBody.reservedToday, 1.25);

    // Release from the same session frees its allowance.
    const release = await fetch(base + '/api/payments/release', {
      method: 'POST',
      headers: sessionHeaders(SESSION_A),
      body: JSON.stringify({ reservationId: allowedBody.reservation.id }),
    });
    assert.equal(release.status, 200);
    assert.equal((await release.json()).reservedToday, 0);
  });
});

test('other sessions and the global scope are unaffected by a session edit', async () => {
  await withServer({}, async (base) => {
    await putSessionRules(base, SESSION_A, { maxPerTransaction: 1, dailyLimit: 5 });

    // Session B still has default rules and can approve $1.25.
    const b = await (await fetch(base + '/api/rules', { headers: sessionHeaders(SESSION_B) })).json();
    assert.equal(b.rules.maxPerTransaction, 2);
    assert.equal((await approve(base, { session: SESSION_B })).status, 200);

    // Global rules unchanged, and a sessionless approval uses them.
    const global = await (await fetch(base + '/api/rules')).json();
    assert.equal(global.scope, 'global');
    assert.equal(global.rules.maxPerTransaction, 2);
    assert.equal(global.reservedToday, 0, 'session reservations do not eat the global day');
    assert.equal((await approve(base, {})).status, 200);
  });
});

test('live approvals ignore session rules and stay blocked without live providers', async () => {
  await withServer({}, async (base) => {
    // Even a session edited wide open cannot loosen Live.
    await putSessionRules(base, SESSION_A, { maxPerTransaction: 10, dailyLimit: 10 });
    const live = await approve(base, { session: SESSION_A, mode: 'live' });
    assert.equal(live.status, 403);
    const body = await live.json();
    assert.equal(body.rule, 'live_no_providers');
    assert.equal(body.rulesScope, 'global');
    const global = await (await fetch(base + '/api/rules')).json();
    assert.equal(global.rules.maxPerTransaction, 2);
  });
});

test('global PUT still needs the admin token, fail closed', async () => {
  await withServer({}, async (base) => {
    const noToken = await fetch(base + '/api/rules', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dailyLimit: 99 }),
    });
    assert.equal(noToken.status, 401);
    const wrong = await fetch(base + '/api/rules', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer wrong-token-wrong-token' },
      body: JSON.stringify({ dailyLimit: 99 }),
    });
    assert.equal(wrong.status, 403);
    const ok = await fetch(base + '/api/rules', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ADMIN },
      body: JSON.stringify({ dailyLimit: 8 }),
    });
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).scope, 'global');
  });
  await withServer({ adminToken: '' }, async (base) => {
    const res = await fetch(base + '/api/rules', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer anything-anything-anything' },
      body: JSON.stringify({ dailyLimit: 99 }),
    });
    assert.equal(res.status, 503);
    // Demo sessions still work with no admin token configured at all.
    assert.equal((await putSessionRules(base, SESSION_A, { dailyLimit: 5 })).status, 200);
  });
});

test('invalid session ids are rejected on rules, approve and release', async () => {
  assert.equal(validDemoSessionId(SESSION_A), true);
  assert.equal(validDemoSessionId('short'), false);
  assert.equal(validDemoSessionId('has spaces in it......'), false);
  assert.equal(validDemoSessionId(''), false);
  await withServer({}, async (base) => {
    const bad = sessionHeaders('bad id!');
    const get = await fetch(base + '/api/rules', { headers: bad });
    assert.equal(get.status, 400);
    assert.equal((await get.json()).error, 'invalid_demo_session');
    const put = await fetch(base + '/api/rules', {
      method: 'PUT', headers: bad, body: JSON.stringify({ dailyLimit: 5 }),
    });
    assert.equal(put.status, 400);
    const appr = await approve(base, { session: 'bad id!' });
    assert.equal(appr.status, 400);
    assert.equal((await appr.json()).rule, 'invalid_demo_session');
    const rel = await fetch(base + '/api/payments/release', {
      method: 'POST', headers: bad, body: JSON.stringify({ reservationId: 'x' }),
    });
    assert.equal(rel.status, 400);
    // Nothing was created or changed by the rejected calls.
    const global = await (await fetch(base + '/api/rules')).json();
    assert.equal(global.rules.dailyLimit, 10);
    assert.equal(global.reservedToday, 0);
  });
});

test('sessions are capped and expire', () => {
  const state = createState();
  const now = Date.now();
  getDemoSession(state, 'session-000000000001', { maxDemoSessions: 2 }, now);
  getDemoSession(state, 'session-000000000002', { maxDemoSessions: 2 }, now + 1);
  getDemoSession(state, 'session-000000000003', { maxDemoSessions: 2 }, now + 2);
  assert.equal(state.sessions.size, 2);
  assert.equal(state.sessions.has('session-000000000001'), false, 'oldest evicted');

  const expiring = createState();
  const first = getDemoSession(expiring, SESSION_A, { demoSessionTtlMs: 1000 }, now);
  first.rules.maxPerTransaction = 1;
  const later = getDemoSession(expiring, SESSION_A, { demoSessionTtlMs: 1000 }, now + 2000);
  assert.equal(later.rules.maxPerTransaction, 2, 'expired session reseeds from defaults');
});

test('frontend sends the demo session and labels demo session rules', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');
  for (const text of [
    'agentpayDemoSessionId',
    'X-AgentPay-Session',
    'demo session rules',
    'no admin token needed',
    'Demo session rules saved on the backend',
    'Backend unreachable — rules were not saved',
    'id="adminTokenBox"',
    'Admin token for global rule changes',
  ]) assert.ok(html.includes(text), text);
  // Blocked demo, approval and release all carry the session header.
  const near = (anchor, needle, span) => {
    const at = html.indexOf(anchor);
    assert.ok(at >= 0 && html.slice(at, at + span).includes(needle), anchor);
  };
  near('$("blockedDemoBtn").addEventListener', 'demoSessionHeaders()', 1200);
  near('async function approvePayment', 'demoSessionHeaders()', 600);
  near('/api/payments/release', 'demoSessionHeaders()', 300);
});
