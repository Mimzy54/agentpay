'use strict';

/* Assignment 2 step 1: frontend <-> backend integration.
   Starts the real server, loads the page it serves, and drives the exact
   API calls the page makes: recommend, rules GET/PUT, payment approve. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createServer } = require('../backend/server');

async function withServer(fn) {
  const server = createServer(undefined, { adminToken: 'test-admin-token-123456' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await fn(base); } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}
let keyCounter = 0;
const post = (base, p, body) => fetch(base + p, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json',
    'Idempotency-Key': 'integration-key-' + (++keyCounter) },
  body: JSON.stringify(body),
});

test('server serves the frontend same-origin with backend wiring', async () => {
  await withServer(async (base) => {
    const page = await fetch(base + '/');
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /text\/html/);
    const html = await page.text();
    for (const needle of ['/api/ai', '/api/payments/approve', '/api/rules',
      'Backend unreachable', 'backend did not govern', 'awaiting wallet signature',
      'Historical proof payment', 'adminToken', 'Idempotency-Key',
      'sessionStorage', '/api/payments/release']) {
      assert.ok(html.includes(needle), `page must contain: ${needle}`);
    }
    assert.ok(!html.includes('Settled proof receipt'),
      'old receipt must not present historical proof as a new settlement');
  });
});

test('frontend journey: recommend -> rules -> blocked -> approved', async () => {
  await withServer(async (base) => {
    // Assistant call, exactly as the page sends it.
    const rec = await post(base, '/api/recommend', {
      request: 'Find a transcription service for my audio file. My maximum budget is $2.',
    });
    assert.equal(rec.status, 200);
    const recBody = await rec.json();
    assert.equal(recBody.recommended.name, 'ClearScript Sample');
    assert.ok(recBody.recommended.price <= 2);
    assert.ok(recBody.recommended.why.length > 0);
    assert.ok(recBody.recommended.disadvantages.length > 0);

    // Rules load, as on page init.
    const rulesRes = await fetch(base + '/api/rules');
    assert.equal(rulesRes.status, 200);
    const rulesBody = await rulesRes.json();
    assert.equal(rulesBody.rules.maxPerTransaction, 2);

    // Blocked demo: $6 catalogue ReelCraft against the $2 server maximum.
    const blocked = await post(base, '/api/payments/approve', {
      amount: 6, provider: 'ReelCraft (sample)', providerId: 'reelcraft',
      mode: 'demo', userApproved: true,
    });
    assert.equal(blocked.status, 403);
    const blockedBody = await blocked.json();
    assert.equal(blockedBody.status, 'blocked');
    assert.equal(blockedBody.rule, 'per_transaction_max');
    assert.equal(blockedBody.settled, false);

    // Approved recommendation: pending signature, never settled.
    const ok = await post(base, '/api/payments/approve', {
      amount: recBody.recommended.price, provider: recBody.recommended.name,
      providerId: recBody.recommended.id, recipient: recBody.recommended.recipient,
      mode: 'demo', userApproved: true,
    });
    assert.equal(ok.status, 200);
    const okBody = await ok.json();
    assert.equal(okBody.status, 'approved-pending-wallet-signature');
    assert.equal(okBody.settled, false);
    assert.equal(okBody.reservedToday, recBody.recommended.price);

    // Rules save through PUT, then read back.
    const put = await fetch(base + '/api/rules', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-admin-token-123456' },
      body: JSON.stringify({ maxPerTransaction: 3, dailyLimit: 6, approvedProviders: [],
        approvalRequired: true, autoPayEnabled: false }),
    });
    assert.equal(put.status, 200);
    const after = await (await fetch(base + '/api/rules')).json();
    assert.equal(after.rules.maxPerTransaction, 3);
    assert.equal(after.reservedToday, recBody.recommended.price);

    // Genuine error surface for bad rules.
    const bad = await fetch(base + '/api/rules', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-admin-token-123456' },
      body: JSON.stringify({ maxPerTransaction: -1 }),
    });
    assert.equal(bad.status, 400);
    assert.ok((await bad.json()).errors.length > 0);
  });
});

test('page source keeps honest fallback and no client-only authorisation claim', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');
  assert.ok(html.includes('local demo'));
  assert.ok(html.includes('Approval alone never settles a payment'));
});

test('page separates Demo and Live modes unmistakably', async () => {
  await withServer(async (base) => {
    const page = await (await fetch(base + '/')).text();
    assert.match(page, /DEMO MODE/);
    assert.match(page, /LIVE MODE/);
    assert.match(page, /LIVE · REAL x402 SERVICES/);
    assert.match(page, /Sample providers are never shown as real in Live mode/);
    assert.match(page, /modeLabel\(\) \+ ' · New payment/);
    assert.match(page, /vendor\/stellar-sdk\.min\.js/);
    assert.match(page, /vendor\/freighter-api\.min\.js/);
    assert.match(page, /Connect Albedo \(mobile\)/);
    assert.match(page, /vendor\/albedo-intent\.min\.js/);
    const mod = await fetch(base + '/stellar-pay.js');
    assert.equal(mod.status, 200);
    assert.match(await mod.text(), /buildPaymentXdr/);
    const vendor = await fetch(base + '/vendor/freighter-api.min.js');
    assert.equal(vendor.status, 200);
  });
});
