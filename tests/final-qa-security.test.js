'use strict';
/* Prompt 6 final QA regressions: live-pay idempotency races, live
 * approval races, and discovery-manifest SSRF guard. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PAYTO = 'GCBQHISUZCWMTBNI2YKP7HT6QFOP37DAKNGJJ5AZFTJLJT7AY55JRTTB';
const CONTRACT = 'CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75';

function manifestWith(resourceUrl, method = 'GET') {
  return {
    network: 'stellar:pubnet', payTo: PAYTO,
    asset: { symbol: 'USDC', contract: CONTRACT, decimals: 7 },
    facilitator: 'https://mainnet.rail402.dev',
    resources: [{ resource: resourceUrl, method, description: 'Ping',
      accepts: [{ scheme: 'exact', network: 'stellar:pubnet', asset: CONTRACT,
        amount: '10000', payTo: PAYTO }] }],
  };
}
const HEALTH = { ok: true, network: 'stellar:pubnet', payTo: PAYTO,
  usdcAssetContract: CONTRACT };

test('discovery manifest cannot aim the backend proxy at another host', () => {
  const { mapLiveCatalogue } = require('../backend/live');
  // Foreign host, plain http, and non-GET/POST methods are all refused:
  // no valid providers remain, so mapping fails honestly.
  assert.throws(() => mapLiveCatalogue(
    manifestWith('https://169.254.169.254/latest/meta-data'), HEALTH),
    /no valid/);
  assert.throws(() => mapLiveCatalogue(
    manifestWith('http://stellar.agentic-swarm-marketplace.com/hello'), HEALTH),
    /no valid/);
  assert.throws(() => mapLiveCatalogue(
    manifestWith('https://stellar.agentic-swarm-marketplace.com/hello', 'DELETE'),
    HEALTH), /no valid/);
  const ok = mapLiveCatalogue(
    manifestWith('https://stellar.agentic-swarm-marketplace.com/hello'), HEALTH);
  assert.equal(ok.providers.length, 1);
  assert.equal(ok.providers[0].method, 'GET');
});

async function startServer(fetchImpl, mutateState) {
  const { createServer, createState } = require('../backend/server');
  const { resetLiveCacheForTests } = require('../backend/live');
  resetLiveCacheForTests();
  const state = createState();
  if (mutateState) mutateState(state);
  const server = createServer(state, { liveFetchImpl: fetchImpl });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, state, base: `http://127.0.0.1:${server.address().port}`,
    close: async () => { await new Promise((r) => server.close(r)); resetLiveCacheForTests(); } };
}

function liveFetch({ paidDelayMs = 0 } = {}) {
  const manifest = manifestWith('https://stellar.agentic-swarm-marketplace.com/hello');
  const calls = { paid: 0 };
  const fetchImpl = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('x402.json')) return { ok: true, status: 200,
      json: async () => manifest, headers: { get: () => null } };
    if (u.includes('/health')) return { ok: true, status: 200,
      json: async () => HEALTH, headers: { get: () => null } };
    if (opts.headers && opts.headers['PAYMENT-SIGNATURE']) {
      calls.paid++;
      if (paidDelayMs) await new Promise((r) => setTimeout(r, paidDelayMs));
      return { ok: true, status: 200, json: async () => ({ ok: true }),
        headers: { get: () => null } };
    }
    return { ok: false, status: 402, json: async () => ({}),
      headers: { get: () => 'CHALLENGE' } };
  };
  return { fetchImpl, calls };
}

const goodSig = (tx = 'AAAA') => Buffer.from(JSON.stringify({
  x402Version: 2,
  accepted: { scheme: 'exact', network: 'stellar:pubnet', payTo: PAYTO,
    amount: '10000', asset: CONTRACT },
  payload: { transaction: tx },
})).toString('base64');

test('parallel live-pay retries with one key forward upstream exactly once', async () => {
  const { fetchImpl, calls } = liveFetch({ paidDelayMs: 250 });
  const { base, close } = await startServer(fetchImpl);
  try {
    const send = () => fetch(base + '/api/live/pay', { method: 'POST',
      headers: { 'Content-Type': 'application/json',
        'Idempotency-Key': 'parallel-key-1' },
      body: JSON.stringify({ providerId: 'asm-hello', paymentSignature: goodSig() }) });
    const [a, b] = await Promise.all([send(), send()]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.equal(calls.paid, 1, 'parallel retry must not pay twice');
    // Same key, different payload: conflict, never a replay, no forward.
    const conflict = await fetch(base + '/api/live/pay', { method: 'POST',
      headers: { 'Content-Type': 'application/json',
        'Idempotency-Key': 'parallel-key-1' },
      body: JSON.stringify({ providerId: 'asm-hello',
        paymentSignature: goodSig('BBBB') }) });
    assert.equal(conflict.status, 409);
    assert.equal(calls.paid, 1);
    // Short keys are refused like approval keys.
    const short = await fetch(base + '/api/live/pay', { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'k1' },
      body: JSON.stringify({ providerId: 'asm-hello', paymentSignature: goodSig() }) });
    assert.equal(short.status, 400);
    assert.equal(calls.paid, 1);
  } finally { await close(); }
});

test('parallel live approvals cannot jointly break the daily limit', async () => {
  const { fetchImpl } = liveFetch();
  const { base, state, close } = await startServer(fetchImpl, (s) => {
    s.rules.maxPerTransaction = 0.01;
    s.rules.dailyLimit = 0.0015; // one 0.001 payment fits, two do not
  });
  try {
    const approve = (key) => fetch(base + '/api/payments/approve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify({ mode: 'live', providerId: 'asm-hello',
        provider: 'ASM x402 Ping', amount: 0.001, recipient: PAYTO,
        currency: 'USDC', network: 'stellar:pubnet', userApproved: true }),
    });
    const results = await Promise.all([approve('live-key-aaaa'), approve('live-key-bbbb')]);
    const statuses = results.map((r) => r.status).sort();
    assert.deepEqual(statuses, [200, 403],
      'exactly one parallel live approval may reserve against the daily limit');
    const reserved = [...state.reservations.values()]
      .filter((r) => r.status === 'reserved');
    assert.equal(reserved.length, 1);
  } finally { await close(); }
});

test('frontend ships no console logging of secrets and no eval', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'docs/index.html'), 'utf8');
  const stellarPay = fs.readFileSync(
    path.join(__dirname, '..', 'docs/stellar-pay.js'), 'utf8');
  assert.doesNotMatch(html, /console\.(log|debug|info)/);
  assert.doesNotMatch(stellarPay, /console\.(log|debug|info)/);
  assert.doesNotMatch(html + stellarPay, /\beval\s*\(|new Function\s*\(/);
  // No Stellar secret keys or common credential shapes in shipped code.
  assert.doesNotMatch(html + stellarPay, /S[A-Z2-7]{55}/);
});
