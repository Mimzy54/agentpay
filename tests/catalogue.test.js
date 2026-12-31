'use strict';

/**
 * Phase 2: one catalogue, one scoring model.
 * - backend/catalogue.js is the single source of truth;
 * - the frontend embedded snapshot must match it exactly (drift fails);
 * - frontend fallback scoring must equal backend scoring;
 * - every category compares at least three sample providers;
 * - approval validation accepts every catalogue provider at its
 *   catalogue price/recipient and refuses edited prices.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  CATALOGUE, CATEGORIES, SCORE_WEIGHTS, SAMPLE_RECIPIENT, toFrontendProvider,
} = require('../backend/catalogue');
const { recommend, scoreProvider } = require('../backend/decision');
const { validatePaymentPayload } = require('../backend/security');
const { DEFAULT_RULES } = require('../backend/rules');
const { snapshotBlock, extractBlock } = require('../scripts/generate-frontend-catalogue');
const { createServer } = require('../backend/server');

const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');

test('catalogue is unified: unique ids, one recipient, all sample-labelled', () => {
  assert.equal(new Set(CATALOGUE.map((p) => p.id)).size, CATALOGUE.length);
  for (const p of CATALOGUE) {
    assert.equal(p.sample, true, p.id);
    assert.equal(p.recipient, SAMPLE_RECIPIENT, p.id);
    assert.match(p.name, /sample/i, `${p.id} name carries the sample label`);
    assert.ok(p.price > 0 && p.quality >= 0 && p.reliability >= 0, p.id);
  }
  // Default approved rules derive from the same catalogue.
  assert.deepEqual(
    DEFAULT_RULES.approvedProviders.slice(0, CATALOGUE.filter((p) => p.approved).length),
    CATALOGUE.filter((p) => p.approved).map((p) => p.name)
  );
  // Configured Live x402 providers are approved by name too.
  assert.ok(DEFAULT_RULES.approvedProviders.includes('ASM DEX Depth'));
});

test('every category has at least three competing sample providers', () => {
  for (const { key, label } of CATEGORIES) {
    const inCategory = CATALOGUE.filter((p) => p.categoryKey === key);
    assert.ok(inCategory.length >= 3, `${label} has ${inCategory.length}`);
    const rec = recommend({ category: label, budget: 10, request: label });
    assert.ok(rec.providers.length >= 3, `${label} recommendation pool`);
    assert.ok(rec.recommended, `${label} recommends within a $10 budget`);
    assert.ok(rec.recommended.comparison.runnerUp, `${label} has a runner-up`);
    // Category keys resolve too, so frontend and backend agree on names.
    assert.equal(recommend({ category: key, budget: 10 }).providers.length, inCategory.length);
  }
});

test('frontend embedded snapshot matches the catalogue exactly (drift fails)', () => {
  assert.equal(extractBlock(html), snapshotBlock(),
    'run: node scripts/generate-frontend-catalogue.js');
  const match = html.match(/let PROVIDERS = (\[[\s\S]*?\n\]);/);
  assert.ok(match, 'embedded PROVIDERS snapshot present');
  assert.deepEqual(JSON.parse(match[1]), CATALOGUE.map(toFrontendProvider));
  const weights = html.match(/let WEIGHTS = (\{[^}]*\});/);
  assert.deepEqual(JSON.parse(weights[1]),
    Object.fromEntries(Object.entries(SCORE_WEIGHTS).map(([k, v]) => [k, Math.round(v * 100)])));
  // The page loads the backend catalogue when it answers.
  assert.match(html, /api\("\/api\/catalogue"\)/);
  assert.match(html, /embedded catalogue snapshot \(backend unreachable\)/);
});

test('frontend fallback scoring equals backend scoring (parity)', () => {
  // Extract the page's own WEIGHTS + scoreProvider and run them as-is.
  const weightsSrc = html.match(/let WEIGHTS = \{[^}]*\};/)[0];
  const fnStart = html.indexOf('function round1(n)');
  const fnEnd = html.indexOf('function parseRequest(text){');
  assert.ok(fnStart > 0 && fnEnd > fnStart, 'frontend scoring functions found');
  const factory = new Function(
    `${weightsSrc}\n${html.slice(fnStart, fnEnd)}\nreturn { WEIGHTS, scoreProvider };`
  );
  const front = factory();
  const requests = [
    { budget: 2, request: 'Find a transcription service for my audio file. My maximum budget is $2' },
    { budget: 10, request: 'video clip animation' },
    { budget: null, request: '' },
    { budget: 1, request: 'api developer endpoint', constraints: { needsTimestamps: true } },
  ];
  for (const p of CATALOGUE) {
    for (const r of requests) {
      const back = scoreProvider(p, r);
      const local = front.scoreProvider(toFrontendProvider(p), r.budget, r.request, r.constraints);
      assert.equal(local.total, back.score, `${p.id} budget=${r.budget} request="${r.request}"`);
      assert.deepEqual(local.parts, back.scoreComponents, `${p.id} components`);
    }
  }
});

test('approval validation accepts every catalogue provider, refuses edited prices', () => {
  for (const p of CATALOGUE) {
    const ok = validatePaymentPayload({
      providerId: p.id, provider: p.name, amount: p.price,
      recipient: p.recipient, mode: 'demo',
    });
    assert.equal(ok.ok, true, `${p.id} validates at catalogue price`);
    const edited = validatePaymentPayload({
      providerId: p.id, provider: p.name, amount: p.price + 0.01,
      recipient: p.recipient, mode: 'demo',
    });
    assert.equal(edited.ok, false, `${p.id} edited price refused`);
  }
});

test('GET /api/catalogue serves the single source with weights', async () => {
  const server = createServer(undefined, { adminToken: 'test-admin-token-123456' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const res = await fetch(`${base}/api/catalogue`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.sample, true);
    assert.equal(body.source, 'backend/catalogue.js');
    assert.deepEqual(body.scoreWeights, SCORE_WEIGHTS);
    assert.deepEqual(body.providers.map((p) => p.id), CATALOGUE.map((p) => p.id));
    assert.deepEqual(
      body.providers.map((p) => p.price), CATALOGUE.map((p) => p.price));
    const wrong = await fetch(`${base}/api/catalogue`, { method: 'POST' });
    assert.equal(wrong.status, 405);
  } finally {
    server.close();
  }
});
