'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');

test('page script parses — a syntax error must never ship silently', () => {
  const vm = require('node:vm');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  assert.ok(scripts.length >= 1);
  for (const src of scripts) new vm.Script(src); // throws on syntax error
});
const dash = html.slice(html.indexOf('id="v-dash"'), html.indexOf('id="v-assistant"'));

test('dashboard welcome explains discover, evaluate, approve and pay', () => {
  for (const t of ['Intelligent payments. Explained decisions. Complete control.',
    'discovers', 'evaluates', 'facilitates the Stellar payment',
    'Discover', 'Evaluate &amp; explain', 'Approve &amp; pay',
    'You keep the final word on every payment']) assert.ok(dash.includes(t), t);
});

test('wallet overview: connected status, user USDC/XLM, network, proof kept separate', () => {
  for (const id of ['walletState', 'userUsdc', 'userXlm', 'dashNetwork', 'dashWalletChip', 'connectBtn2'])
    assert.ok(dash.includes('id="' + id + '"'), id);
  assert.match(html, /loadUserBalances/);
  assert.match(html, /asset_issuer === USDC_ISSUER/);
  assert.match(dash, /Historical proof payer — demo evidence/);
  assert.match(dash, /Not your wallet/);
  assert.match(dash, /never belong to your connected wallet/);
  // User balances start unknown, never pre-filled with proof figures.
  assert.match(dash, /id="userUsdc">—</);
  assert.match(dash, /id="userXlm">—</);
});

test('spending overview: allowance, spent, remaining, progress from rules state', () => {
  for (const id of ['spendDaily', 'spendSpent', 'spendRemaining', 'spendPerTx', 'allowBig', 'allowBar', 'spendProgress'])
    assert.ok(dash.includes('id="' + id + '"'), id);
  assert.match(dash, /role="progressbar"/);
  assert.match(html, /spendSpent.*spentToday/);
  assert.match(html, /spendRemaining.*money\(left\)/);
});

test('decision overview counts actual session activity, per environment', () => {
  for (const id of ['statEvaluated', 'statRecommendations', 'statAwaiting', 'statCompleted'])
    assert.ok(dash.includes('id="' + id + '"'), id);
  for (const label of ['Providers evaluated · this session', 'Recommendations · this session', 'Awaiting approval · this session', 'Completed transactions'])
    assert.ok(dash.includes(label), label);
  assert.match(html, /stats: \{\s*demo:/);
  assert.match(html, /live: \{ evaluated:0/);
  assert.match(html, /bumpStat\("evaluated", \(data\.providers \|\| \[\]\)\.length\)/);
  assert.match(html, /bumpStat\("evaluated", scored\.length\)/);
  assert.match(html, /bumpStat\("completedSession", 1\)/);
  // Live completed excludes demo proof; demo completed labels it.
  assert.match(html, /live \? s\.completedSession : HISTORY\.length \+ s\.completedSession/);
  assert.match(html, /Demo proof transactions are not counted here/);
});

test('latest AI recommendation prominent, honest empty and live states', () => {
  assert.match(dash, /Latest recommendation/);
  assert.match(dash, /id="latestRec"/);
  assert.match(html, /setLatestRecommendation/);
  assert.match(html, /No recommendation yet this session/);
  assert.match(html, /No live recommendation/);
  assert.match(html, /A recommendation is not a payment/);
  assert.match(html, /latestReviewBtn/);
});

test('recent transactions clear statuses, demo evidence, no fake live tx', () => {
  assert.match(dash, /Recent transactions/);
  assert.match(dash, /id="recentTx"/);
  assert.match(html, /status-chip ok">Settled/);
  assert.match(html, /demo evidence · to/);
  assert.match(html, /No live transactions yet/);
  assert.match(html, /Nothing is simulated/);
  assert.match(html, /No live transactions are invented here/);
});

test('recent AI activity and exact quick actions', () => {
  assert.match(dash, /Recent agent activity/);
  assert.match(dash, /id="activity"/);
  for (const label of ['Ask AgentPay', 'Explore Marketplace', 'View Transactions', 'Manage Spending Rules'])
    assert.ok(dash.includes(label), label);
  for (const view of ['assistant', 'market', 'history', 'rules'])
    assert.ok(dash.includes('data-goto="' + view + '"'), view);
});

test('demo and live remain clearly distinguishable on the dashboard', () => {
  assert.match(dash, /id="dashModePill"/);
  assert.match(html, /DEMO MODE · sample providers · Stellar testnet/);
  assert.match(html, /LIVE MODE · real providers only · none configured yet/);
  assert.match(html, /Demo session counts; sample providers/);
  assert.match(html, /Live session counts only/);
});
