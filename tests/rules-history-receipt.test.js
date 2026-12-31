'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');
const { evaluatePayment, validateRules, DEFAULT_RULES } = require('../backend/rules');

test('spending rules show protection, current rules and every configurable control', () => {
  for (const text of ['Your spending is protected', 'Current rules', 'How the protection works',
    'Daily spending limit', 'Maximum individual transaction', 'Approved provider restrictions',
    'Approval required before paying', 'Automatic payment permission', 'Protection active',
    'id="approvedProviderList"', 'data-approved-provider', 'PUT /api/rules'])
    assert.ok(html.includes(text), text);
});

test('auto-pay is bounded, off by default and never silently settles', () => {
  assert.equal(DEFAULT_RULES.autoPayEnabled, false);
  assert.equal(DEFAULT_RULES.approvalRequired, true);
  for (const text of ['Opt-in only, off by default',
    'bounded by every limit and approved-provider rule',
    'wallet signature (Albedo or Freighter) is still required',
    'Live payments still need your explicit approval and wallet signature on pubnet',
    'turning it on turns approval-required off'])
    assert.ok(html.includes(text), text);
  const optedIn = evaluatePayment(
    { amount: 1, provider: 'ClearScript Sample', userApproved: false, spentToday: 0 },
    { ...DEFAULT_RULES, approvalRequired: false, autoPayEnabled: true });
  assert.equal(optedIn.settled, false);
  assert.match(optedIn.reason, /not a settled payment/i);
});

test('approved-provider restriction is configurable by name and enforced', () => {
  const ok = validateRules({ approvedProviders: ['ClearScript Sample'] });
  assert.equal(ok.ok, true);
  const blocked = evaluatePayment(
    { amount: 1, provider: 'BudgetWords Sample', userApproved: true, spentToday: 0 }, ok.rules);
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.rule, 'approved_providers');
  assert.match(html, /approvedProviders: state\.rules\.approvedOnly \? state\.rules\.approvedNames\.slice\(\) : \[\]/);
});

test('history is a filterable activity centre with detail views', () => {
  for (const text of ['Transaction History', 'historyFilters', 'data-history-filter',
    'Successful', 'Pending', 'Failed', 'Cancelled', 'Blocked', 'data-tx-detail', 'openTxDetail',
    'Transaction reference', 'Provider', 'Service', 'Amount', 'Asset', 'Date', 'Time',
    'Network', 'Transaction hash', 'Stellar explorer', 'Decision Receipt'])
    assert.ok(html.includes(text), text);
  assert.match(html, /\.history-cards\{display:block\}/);
});

test('session attempts are recorded honestly with no invented hash', () => {
  for (const text of ['recordSessionTx', 'updateSessionTx',
    'Rejected — blocked by rule', 'Pending — awaiting wallet signature',
    'Completed — confirmed on Stellar testnet',
    'No transaction hash — nothing was submitted',
    'No blockchain verification is claimed'])
    assert.ok(html.includes(text), text);
  assert.ok(!/sessionTransactions:\s*\[\{/.test(html), 'session history must not be seeded');
});

test('live history excludes demo proof and invents nothing', () => {
  assert.match(html, /state\.mode === "live" \? session : session\.concat\(proofRecords\(\)\)/);
  assert.match(html, /Live mode shows only real live session events/);
});

test('decision receipt covers decision, rules, approval and proof honestly', () => {
  for (const text of ['Providers evaluated', 'Why this provider won',
    'Alternatives considered', 'Payment amount', 'Spending rules checked',
    'User approval record', 'Blockchain proof', 'updateDecisionPayment',
    'amount paid and Stellar proof appear solely after Horizon confirms',
    'receiptCopyBtn', 'receiptShareBtn', 'receiptPrintBtn'])
    assert.ok(html.includes(text), text);
  assert.match(html, /amountPaid: amount, userApproved:true/);
  assert.match(html, /stellarProof:\{ hash:verified\.hash/);
});
