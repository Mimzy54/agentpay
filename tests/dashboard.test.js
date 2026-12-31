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
    'AgentPay is an intelligent payment agent that evaluates service providers, explains its decisions, enforces user spending rules and executes approved payments through Stellar.',
    'Discover', 'Evaluate &amp; explain', 'Approve &amp; pay',
    'You keep the final word on every payment']) assert.ok(dash.includes(t), t);
});

test('wallet overview: connected status, user USDC/XLM, network, proof kept separate', () => {
  for (const id of ['walletState', 'userUsdc', 'userXlm', 'dashNetwork', 'dashWalletChip', 'connectBtn2'])
    assert.ok(dash.includes('id="' + id + '"'), id);
  assert.match(html, /loadUserBalances/);
  assert.match(html, /asset_issuer === usdcIssuer\(\)/);
  assert.match(dash, /Demo wallet balance — historical proof payer, illustrative demo evidence/);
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

test('AI intelligence overview counts actual session activity, per environment', () => {
  for (const id of ['statEvaluated', 'statRecommendations', 'statDecisions', 'statBlocked', 'statSuccessful'])
    assert.ok(dash.includes('id="' + id + '"'), id);
  for (const label of ['Provider evaluations · this session', 'Recommendations · this session', 'Payment decisions · this session', 'Blocked by spending rules · this session', 'Successful demo payments · this session'])
    assert.ok(dash.includes(label), label);
  assert.match(html, /stats: \{\s*demo:/);
  assert.match(html, /live: \{ evaluated:0/);
  assert.match(html, /bumpStat\("evaluated", \(data\.providers \|\| \[\]\)\.length\)/);
  assert.match(html, /bumpStat\("evaluated", scored\.length\)/);
  assert.match(html, /bumpStat\("completedSession", 1\)/);
  // Successful counts only session-confirmed settlements; historical
  // proof is named in the note, never folded in to pad a zero.
  assert.match(html, /statSuccessful.*s\.completedSession/);
  assert.match(html, /2 historical settled USDC proof payments/);
  assert.match(html, /bumpStat\("decisions", 1\); bumpStat\("blocked", 1\)/);
});

test('latest AI recommendation prominent, honest empty and live states', () => {
  assert.match(dash, /Featured recommendation/);
  assert.match(html, /Why AgentPay selected it/);
  assert.match(html, /Important trade-offs/);
  assert.match(html, /View the full decision/);
  assert.match(dash, /id="latestRec"/);
  assert.match(html, /setLatestRecommendation/);
  assert.match(html, /No recommendation yet this session/);
  assert.match(html, /No live recommendation/);
  assert.match(html, /A recommendation is not a payment/);
  assert.match(html, /latestReviewBtn/);
});

test('recent activity clear statuses, demo evidence, no fake live tx', () => {
  assert.match(dash, /Recent activity/);
  assert.match(html, /sessionRows \+ proofRows/);
  assert.match(html, /Settled · historical/);
  assert.match(dash, /id="recentTx"/);
  assert.match(html, /status-chip ok">Settled · historical/);
  assert.match(html, /historical demo evidence · to/);
  assert.match(html, /No live transactions yet/);
  assert.match(html, /Nothing is simulated/);
  assert.match(html, /No live transaction is invented/);
});

test('recent AI activity and exact quick actions', () => {
  assert.match(dash, /Recent agent activity/);
  assert.match(dash, /id="activity"/);
  for (const label of ['Ask AgentPay', 'Explore Marketplace', 'View Spending Rules', 'View Transaction History'])
    assert.ok(dash.includes(label), label);
  for (const view of ['assistant', 'market', 'history', 'rules'])
    assert.ok(dash.includes('data-goto="' + view + '"'), view);
});

test('demo and live remain clearly distinguishable on the dashboard', () => {
  assert.match(dash, /id="dashModePill"/);
  assert.match(html, /DEMO MODE · sample providers · Stellar testnet/);
  assert.match(html, /LIVE MODE · real ASM x402 services · Stellar pubnet/);
  assert.match(html, /Demo session counts; sample providers/);
  assert.match(html, /Live session counts only/);
});

test('command centre: welcome status, order, wallet and spending fields', () => {
  for (const t of ['Welcome to AgentPay', 'Operating mode', 'Stellar network',
    'Wallet connection', 'id="welcomeMode"', 'id="welcomeNetwork"',
    'id="welcomeWallet"', 'Wallet address', 'Asset denomination',
    'Connection status', 'Payments made · this session',
    'illustrative demo evidence', 'are not your money'])
    assert.ok(dash.includes(t), t);
  // Journey proof pair first, then welcome, quick actions, featured
  // recommendation, wallet/spending, intelligence, recent activity.
  const order = ['id="journeyCard"', 'Welcome to AgentPay', 'Quick actions',
    'Featured recommendation', 'Wallet overview', 'Spending overview',
    'AI intelligence overview — this session', 'Recent activity'];
  const at = order.map(t => dash.indexOf(t));
  assert.ok(at.every((v, i) => v >= 0 && (i === 0 || v > at[i - 1])), order.join(' > '));
  assert.match(html, /spendPaymentsMade[\s\S]*?completedSession/);
  assert.match(html, /welcomeWallet[\s\S]*?shortAddr/);
});
