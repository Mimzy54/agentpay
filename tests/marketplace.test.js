'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');
const market = html.slice(html.indexOf('id="v-market"'), html.indexOf('id="v-rules"'));

test('marketplace discovery has prominent search, categories and filters', () => {
  for (const id of ['marketSearch','marketChips','marketSort','marketMaxPrice','marketMinQuality','marketMinReliability','marketMinRating','marketClear'])
    assert.ok(market.includes(`id="${id}"`), id);
  for (const label of ['Discover, compare and choose the best provider','Maximum price','Minimum quality','Minimum reliability','Minimum overall rating'])
    assert.ok(market.includes(label), label);
});

test('provider cards show honest sample metrics and unsupported fields plainly', () => {
  for (const text of ['Overall rating','Reliability','Quality','sample price','Availability score',
    'Verification: <b>not verified — sample listing</b>',
    'Completed jobs: <b>not available in this sample record</b>',
    'Best Value · sample score','AgentPay pick','data-compare','data-detail','data-buy'])
    assert.ok(html.includes(text), text);
  assert.ok(!/Verified provider|jobs completed|2\.5k\+|Top Rated/.test(html));
});

test('comparison explains cheapest versus best with a differences table', () => {
  for (const text of ['Compare providers','Cheapest is not the same as best','market-compare-wrap','Clear comparison'])
    assert.ok(html.includes(text), text);
});

test('provider detail has recommendation, why, pricing and existing payment flow', () => {
  for (const text of ['AgentPay recommendation','Why this provider?','Trade-offs and risk','Pricing and availability','Evidence quality','Review payment —'])
    assert.ok(html.includes(text), text);
  assert.match(html, /from the Marketplace \(sample listing\)/);
});

test('live marketplace lists real ASM x402 services, never samples as verified', () => {
  assert.match(html, /LIVE · REAL x402 SERVICES · STELLAR PUBNET/);
  assert.match(html, /loadLiveProviders/);
  assert.match(html, /\/api\/live\/providers/);
  assert.match(html, /Ratings\/reviews: <b>none published — none claimed<\/b>/);
});
