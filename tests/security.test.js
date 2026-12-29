'use strict';

/* Assignment 2 step 4: backend security.
   The browser is not trusted: rule changes need the admin token, payment
   payloads are validated against the server catalogue, retries are
   idempotent, and reservations hold the daily limit under parallel use. */

const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer, createState } = require('../backend/server');

const ADMIN = 'test-admin-token-123456';
const RECIPIENT = 'GDFXPUARX34P2RK46IYPF7GNB35LUHY54Q3RN32F6XMOS3IOCV7SN3GU';
const ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';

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

let counter = 0;
function approve(base, body, key) {
  return fetch(base + '/api/payments/approve', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': key || 'security-key-' + ++counter,
    },
    body: JSON.stringify({
      amount: 1.25,
      provider: 'ClearScript Sample',
      providerId: 'clearscript',
      recipient: RECIPIENT,
      mode: 'demo',
      currency: 'USDC',
      network: 'stellar-testnet',
      assetCode: 'USDC',
      assetIssuer: ISSUER,
      userApproved: true,
      ...body,
    }),
  });
}

function putRules(base, body, token) {
  return fetch(base + '/api/rules', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: JSON.stringify(body),
  });
}

test('rule changes: no token 401, wrong token 403, right token works, GET stays open', async () => {
  await withServer({}, async (base) => {
    const noToken = await putRules(base, { dailyLimit: 99 });
    assert.equal(noToken.status, 401);
    assert.equal((await noToken.json()).error, 'admin_token_required');

    const wrong = await putRules(base, { dailyLimit: 99 }, 'wrong-token-wrong-token');
    assert.equal(wrong.status, 403);
    assert.equal((await wrong.json()).error, 'admin_token_invalid');

    // Neither attempt changed anything.
    let rules = await (await fetch(base + '/api/rules')).json();
    assert.equal(rules.rules.dailyLimit, 10);
    assert.equal(rules.adminConfigured, true);

    const ok = await putRules(base, { dailyLimit: 8 }, ADMIN);
    assert.equal(ok.status, 200);
    rules = await (await fetch(base + '/api/rules')).json();
    assert.equal(rules.rules.dailyLimit, 8);
  });
});

test('rule changes fail closed when ADMIN_TOKEN is not configured', async () => {
  await withServer({ adminToken: '' }, async (base) => {
    const res = await putRules(base, { dailyLimit: 99 }, 'anything-anything-anything');
    assert.equal(res.status, 503);
    assert.equal((await res.json()).error, 'admin_not_configured');
    const rules = await (await fetch(base + '/api/rules')).json();
    assert.equal(rules.rules.dailyLimit, 10);
    assert.equal(rules.adminConfigured, false);
  });
});

test('tampered payloads are refused against the server catalogue', async () => {
  await withServer({}, async (base) => {
    const cases = [
      [{ amount: 0.01 }, 'catalogue_price_mismatch'],
      [{ amount: 1.26 }, 'catalogue_price_mismatch'],
      [{ recipient: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF' }, 'recipient_mismatch'],
      [{ provider: 'Cheap Imitation' }, 'provider_name_mismatch'],
      [{ providerId: 'not-a-provider', provider: 'Nope' }, 'unknown_provider'],
      [{ providerId: '' }, 'provider_id_required'],
      [{ mode: 'live' }, 'live_no_providers'],
      [{ mode: 'production' }, 'invalid_mode'],
      [{ assetIssuer: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF' }, 'asset_issuer_mismatch'],
      [{ network: 'stellar-mainnet' }, 'network_mismatch'],
      [{ currency: 'EUR' }, 'currency_mismatch'],
      [{ surpriseField: true }, 'unknown_fields'],
    ];
    for (const [patch, rule] of cases) {
      const res = await approve(base, patch);
      const body = await res.json();
      assert.equal(body.status, 'blocked', JSON.stringify(patch));
      assert.equal(body.rule, rule, JSON.stringify(patch));
      assert.equal(body.settled, false);
    }
    // Nothing was reserved by any refused attempt.
    const rules = await (await fetch(base + '/api/rules')).json();
    assert.equal(rules.reservedToday, 0);
  });
});

test('client-reported spentToday cannot talk past the daily limit', async () => {
  await withServer({}, async (base) => {
    await putRules(base, { maxPerTransaction: 2, dailyLimit: 2 }, ADMIN);
    const first = await approve(base, {});
    assert.equal(first.status, 200);
    // Second approval claims nothing was spent today. The server knows
    // 1.25 is reserved, so 1.25 more breaks the $2 day.
    const second = await approve(base, { spentToday: 0 });
    assert.equal(second.status, 403);
    assert.equal((await second.json()).rule, 'daily_limit');
  });
});

test('idempotency: retry replays the original decision, no double reservation', async () => {
  await withServer({}, async (base) => {
    const first = await approve(base, {}, 'retry-me-please-1');
    assert.equal(first.status, 200);
    const firstBody = await first.json();
    assert.equal(firstBody.reservedToday, 1.25);
    assert.ok(firstBody.reservation.id);

    const retry = await approve(base, {}, 'retry-me-please-1');
    assert.equal(retry.status, 200);
    const retryBody = await retry.json();
    assert.equal(retryBody.idempotentReplay, true);
    assert.equal(retryBody.reservation.id, firstBody.reservation.id);
    assert.equal(retryBody.reservedToday, 1.25);

    const rules = await (await fetch(base + '/api/rules')).json();
    assert.equal(rules.reservedToday, 1.25);
    assert.equal(rules.activeReservations, 1);

    // Same key, different payment: conflict, not a silent second approval.
    const conflict = await approve(
      base,
      { amount: 0.6, provider: 'BudgetWords Sample', providerId: 'budgetwords' },
      'retry-me-please-1'
    );
    assert.equal(conflict.status, 409);
    assert.equal((await conflict.json()).rule, 'idempotency_conflict');
  });
});

test('approval without an idempotency key is refused', async () => {
  await withServer({}, async (base) => {
    const res = await fetch(base + '/api/payments/approve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount: 1.25, providerId: 'clearscript', mode: 'demo', userApproved: true,
      }),
    });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).rule, 'idempotency_key_required');
  });
});

test('reservations: release frees allowance once, expiry frees it too', async () => {
  await withServer({}, async (base) => {
    await putRules(base, { maxPerTransaction: 2, dailyLimit: 2 }, ADMIN);
    const first = await (await approve(base, {})).json();
    const blocked = await approve(base, {});
    assert.equal(blocked.status, 403);

    const release = await fetch(base + '/api/payments/release', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reservationId: first.reservation.id }),
    });
    assert.equal(release.status, 200);
    const releaseBody = await release.json();
    assert.equal(releaseBody.reservedToday, 0);
    assert.equal(releaseBody.alreadyReleased, false);

    // Second release is a no-op report, not double-freeing.
    const again = await fetch(base + '/api/payments/release', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reservationId: first.reservation.id }),
    });
    assert.equal((await again.json()).alreadyReleased, true);

    const after = await approve(base, {});
    assert.equal(after.status, 200);

    const missing = await fetch(base + '/api/payments/release', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reservationId: 'no-such-reservation' }),
    });
    assert.equal(missing.status, 404);
  });
});

test('parallel approvals cannot jointly break the daily limit', async () => {
  await withServer({}, async (base) => {
    await putRules(base, { maxPerTransaction: 2, dailyLimit: 3 }, ADMIN);
    // Five simultaneous $1.25 approvals against a $3 day: at most two pass.
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) => approve(base, {}, 'parallel-key-' + i))
    );
    const statuses = results.map((r) => r.status).sort();
    assert.deepEqual(statuses, [200, 200, 403, 403, 403]);
    const rules = await (await fetch(base + '/api/rules')).json();
    assert.equal(rules.reservedToday, 2.5);
    assert.ok(rules.reservedToday <= rules.rules.dailyLimit);
  });
});

test('body limits, content type and JSON validation', async () => {
  await withServer({}, async (base) => {
    const tooBig = await fetch(base + '/api/recommend', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ request: 'x'.repeat(70 * 1024) }),
    });
    assert.equal(tooBig.status, 413);

    const wrongType = await fetch(base + '/api/recommend', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: 'request=transcribe',
    });
    assert.equal(wrongType.status, 415);

    const badJson = await fetch(base + '/api/recommend', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not json',
    });
    assert.equal(badJson.status, 400);
    const badBody = await badJson.json();
    assert.ok(!JSON.stringify(badBody).includes('at Object'), 'no stack leak');
  });
});

test('rate limiting returns 429 with Retry-After', async () => {
  await withServer({ rateLimitApprove: 3 }, async (base) => {
    for (let i = 0; i < 3; i++) await approve(base, { amount: 0.01 });
    const limited = await approve(base, { amount: 0.01 });
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get('retry-after')) >= 1);
    assert.equal((await limited.json()).error, 'rate_limited');
  });
});

test('CORS reflects only allowlisted origins; security headers present', async () => {
  await withServer({ corsOrigin: 'https://mimzy54.github.io' }, async (base) => {
    const allowed = await fetch(base + '/api/health', {
      headers: { Origin: 'https://mimzy54.github.io' },
    });
    assert.equal(
      allowed.headers.get('access-control-allow-origin'),
      'https://mimzy54.github.io'
    );
    assert.equal(allowed.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(allowed.headers.get('x-frame-options'), 'DENY');

    const stranger = await fetch(base + '/api/health', {
      headers: { Origin: 'https://evil.example' },
    });
    assert.equal(stranger.headers.get('access-control-allow-origin'), null);

    const preflight = await fetch(base + '/api/rules', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://evil.example',
        'Access-Control-Request-Method': 'PUT',
      },
    });
    assert.equal(preflight.status, 403);

    const page = await fetch(base + '/');
    assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  });
});

test('health and rules never expose secrets', async () => {
  await withServer({}, async (base) => {
    for (const path of ['/api/health', '/api/rules']) {
      const text = await (await fetch(base + path)).text();
      assert.ok(!text.includes(ADMIN), path + ' must not contain the admin token');
      assert.ok(!/AI_API_KEY|ADMIN_TOKEN=|secret/i.test(text), path);
    }
  });
});

test('expired reservations stop counting against the daily limit', async () => {
  const { sweepState, reservedToday } = require('../backend/server');
  const state = createState();
  const now = Date.now();
  state.reservations.set('old', {
    id: 'old', amount: 1.25, providerId: 'clearscript', provider: 'ClearScript Sample',
    mode: 'demo', status: 'reserved', createdAt: now - 20 * 60 * 1000,
    expiresAt: now - 5 * 60 * 1000, date: new Date(now).toISOString().slice(0, 10),
  });
  assert.equal(reservedToday(state, now), 0);
  sweepState(state, now);
  assert.equal(state.reservations.get('old').status, 'expired');
});
