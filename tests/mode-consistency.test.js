'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');

test('network status is mode-aware: Live reads pubnet Horizon, Demo testnet', () => {
  assert.ok(html.includes('const label = live ? "Stellar pubnet" : "Stellar testnet"'));
  assert.ok(html.includes('fetch(horizonBase() + "/ledgers?order=desc&limit=1")'));
  assert.ok(html.includes('state.networkStatus = label + " · live"'));
  assert.ok(!html.includes('state.networkStatus = "Stellar testnet · live"'));
  assert.ok(html.includes('seq !== networkSeq || state.mode !== mode'),
    'stale Horizon answer for the other mode is discarded');
  assert.ok(html.includes('renderApprovedProviders();\n  loadNetwork();'),
    'mode switch reloads network status');
});

test('switching mode clears stale assistant recommendation, receipt and context', () => {
  for (const t of ['state.assistantContext = null', 'state.lastDecision = null',
    '$("assistantOut").innerHTML = ""', '$("decisionReceipt").innerHTML = ""',
    'thread.querySelectorAll(".msg:not(:first-child)")'])
    assert.ok(html.includes(t), t);
});

test('weights grid follows mode: Live fit/price only, no invented ratings', () => {
  assert.ok(html.includes('"<div><b>70%</b>Fit to your request</div>"'));
  assert.ok(html.includes('"<div><b>30%</b>Real price (manifest)</div>"'));
  assert.ok(html.includes('No quality or reliability ratings are published, so none are scored'));
  assert.ok(html.includes('if (typeof renderWeights === "function") renderWeights();'));
});

test('live marketplace chips only offer categories that exist live', () => {
  assert.ok(html.includes('const liveCats = CATEGORIES.filter(([id]) => id === "all" || LIVE_PROVIDERS.some(p => p.category === id))'));
  assert.ok(html.includes('Search live services — DEX depth, path quote, issuer risk, seller quality, ping'));
  assert.ok(html.includes('!["all","data","dev"].includes(state.marketCategory)'),
    'demo-only category resets when switching to Live');
});

test('rules approved list and count are mode-aware', () => {
  assert.ok(html.includes('return LIVE_PROVIDERS.map(p => ({ name:p.name,'));
  assert.ok(html.includes('real x402 service'));
  assert.ok(html.includes('function approvedCountForMode()'));
  assert.ok(html.includes('approvedCountForMode() + (state.mode === "live" ? " live services allowed"'));
  assert.ok(!html.includes('state.rules.approvedNames.length + " providers allowed"'));
  assert.ok(html.includes('Sample providers are never listed as live approvals'));
});
