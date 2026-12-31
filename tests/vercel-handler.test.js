'use strict';

/* Vercel deployment: api/[...path].js must serve the same backend as the
   local server. These tests invoke the serverless handler directly with
   mock req/res — including Vercel's pre-parsed JSON body — and check
   health, recommendation, a blocked approval and an allowed one.
   Approval is never settlement, and providers stay labelled sample. */

const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const handler = require('../api/[...path].js');
const approveHandler = require('../api/payments/approve.js');
const releaseHandler = require('../api/payments/release.js');

const RECIPIENT = 'GDFXPUARX34P2RK46IYPF7GNB35LUHY54Q3RN32F6XMOS3IOCV7SN3GU';
const ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';

function invoke({ method = 'GET', url, headers = {}, body, preParsed = false, entry = handler }) {
  return new Promise((resolve, reject) => {
    const raw = body === undefined ? '' : JSON.stringify(body);
    const req = Readable.from(raw && !preParsed ? [Buffer.from(raw)] : []);
    req.method = method;
    req.url = url;
    req.headers = {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      'x-forwarded-for': '203.0.113.7',
      ...headers,
    };
    req.socket = { remoteAddress: '127.0.0.1' };
    if (preParsed && body !== undefined) req.body = body;
    const res = {
      status: null,
      headers: null,
      writeHead(status, responseHeaders) {
        this.status = status;
        this.headers = responseHeaders;
      },
      end(payload) {
        try {
          resolve({ status: this.status, body: JSON.parse(payload || '{}') });
        } catch (err) {
          reject(err);
        }
      },
    };
    Promise.resolve(entry(req, res)).catch(reject);
  });
}

test('vercel handler: health is honest about sample data and storage', async () => {
  const { status, body } = await invoke({ url: '/api/health' });
  assert.equal(status, 200);
  assert.equal(body.status, 'ok');
  assert.equal(body.network, 'stellar-testnet');
  assert.equal(body.sampleProviders, true);
  assert.equal(body.liveProvidersConfigured, true);
  assert.match(body.storage, /in-memory/);
  assert.match(body.storage, /cold-start/);
});

test('vercel handler: recommend works with a pre-parsed JSON body', async () => {
  const { status, body } = await invoke({
    method: 'POST',
    url: '/api/recommend',
    preParsed: true,
    body: { request: 'Find a transcription service for my audio file', budget: 2 },
  });
  assert.equal(status, 200);
  assert.equal(body.mode, 'demo');
  assert.ok(body.recommended, 'a sample recommendation is returned');
  assert.match(JSON.stringify(body), /sample/i);
});

test('vercel handler: approval without user approval is blocked, never settled', async () => {
  const { status, body } = await invoke({
    method: 'POST',
    url: '/api/payments/approve',
    headers: { 'idempotency-key': 'vercel-test-blocked-1' },
    body: {
      amount: 1.25,
      providerId: 'clearscript',
      recipient: RECIPIENT,
      mode: 'demo',
      currency: 'USDC',
      network: 'stellar-testnet',
      assetIssuer: ISSUER,
      userApproved: false,
    },
  });
  assert.equal(status, 403);
  assert.equal(body.allowed, false);
  assert.equal(body.settled, false);
});

test('vercel handler: approved payment waits for wallet signature, not settled', async () => {
  const { status, body } = await invoke({
    method: 'POST',
    url: '/api/payments/approve',
    preParsed: true,
    headers: { 'idempotency-key': 'vercel-test-allowed-1' },
    body: {
      amount: 1.25,
      providerId: 'clearscript',
      recipient: RECIPIENT,
      mode: 'demo',
      currency: 'USDC',
      network: 'stellar-testnet',
      assetIssuer: ISSUER,
      userApproved: true,
    },
  });
  assert.equal(status, 200);
  assert.equal(body.allowed, true);
  assert.equal(body.settled, false);
  assert.ok(body.reservation && body.reservation.id, 'allowance is reserved');
});

test('vercel explicit payment entries exist and share reservation state', async () => {
  // Regression: plain-Node Vercel catch-all matched one segment only, so
  // /api/payments/approve and /release 404'd live while tests stayed green.
  const approved = await invoke({
    method: 'POST',
    url: '/api/payments/approve',
    entry: approveHandler,
    headers: { 'idempotency-key': 'vercel-test-explicit-1' },
    body: {
      amount: 1.25,
      providerId: 'clearscript',
      recipient: RECIPIENT,
      mode: 'demo',
      currency: 'USDC',
      network: 'stellar-testnet',
      assetIssuer: ISSUER,
      userApproved: true,
    },
  });
  assert.equal(approved.status, 200);
  assert.equal(approved.body.settled, false);
  const reservationId = approved.body.reservation.id;
  const released = await invoke({
    method: 'POST',
    url: '/api/payments/release',
    entry: releaseHandler,
    body: { reservationId },
  });
  assert.equal(released.status, 200);
  assert.equal(released.body.reservation.status, 'released');
  assert.equal(released.body.settled, false);
});

test('vercel.json gives every api entry the same duration budget', () => {
  const config = require('../vercel.json');
  assert.equal(config.functions['api/**/*.js'].maxDuration, 30);
});

test('vercel explicit live entries exist for two-segment live routes', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  for (const f of ['api/live/providers.js', 'api/live/catalogue.js']) {
    assert.ok(fs.existsSync(path.join(__dirname, '..', f)), f);
    assert.equal(typeof require(path.join(__dirname, '..', f)), 'function');
  }
});
