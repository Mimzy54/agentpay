'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');
const { evaluatePayment, validateRules, DEFAULT_RULES } = require('../backend/rules');
const { validatePaymentPayload } = require('../backend/security');

test('spending overview shows daily, per-payment, current, remaining and progress', () => {
  for (const text of ['Spending overview', 'Daily spending limit',
    'Maximum individual payment', 'Current spending', 'Remaining allowance',
    'id="rulesDailyLimit"', 'id="rulesPerTxLimit"', 'id="rulesCurrentSpending"',
    'id="rulesRemaining"', 'id="rulesSpendProgress"', 'id="rulesProgressText"',
    'Spent or reserved today, from the backend reservation total'])
    assert.ok(html.includes(text), text);
});

test('amount controls pair sliders with inputs and save through the backend', () => {
  for (const text of ['id="rulePerTxRange"', 'id="ruleDailyRange"',
    'Maximum individual payment slider', 'Daily spending limit slider',
    'syncRuleSliders', 'Unsaved change:', 'is not enforced yet',
    'Saved and enforced by the backend', 'id="rulesSaveStatus"',
    'aria-live="polite"', 'PUT /api/rules'])
    assert.ok(html.includes(text), text);
  // Slider release saves; moving it only warns, never claims enforcement.
  assert.match(html, /\$\(rangeId\)\.addEventListener\("change", saveRules\)/);
  assert.match(html, /\$\(rangeId\)\.addEventListener\("input"/);
});

test('security overview covers approval, protections, wallet and network honestly', () => {
  for (const text of ['Security overview', 'Approval requirement',
    'Active spending protections', 'Wallet authorisation', 'Network status',
    'id="securityApprovalState"', 'id="securityProtectionsList"',
    'id="securityWalletState"', 'id="securityNetworkState"',
    'Only protections that are actually enforced are shown as active',
    'Not backend-enforced right now',
    'Connecting never authorises a payment',
    'Local demo check only · backend unreachable'])
    assert.ok(html.includes(text), text);
  assert.ok(!html.includes('Protection active · local demo'),
    'local demo must not be labelled active protection');
});

test('every backend rule block explains rule, why, permitted amount and next action', () => {
  const cases = [
    [{ amount: 6, provider: 'ClearScript Sample', userApproved: true, spentToday: 0 },
      DEFAULT_RULES, 'per_transaction_max', 2],
    [{ amount: 1.5, provider: 'ClearScript Sample', userApproved: true, spentToday: 9 },
      DEFAULT_RULES, 'daily_limit', 1],
    [{ amount: 1, provider: 'BudgetWords Sample', userApproved: true, spentToday: 0 },
      validateRules({ approvedProviders: ['ClearScript Sample'] }).rules,
      'approved_providers', 0],
    [{ amount: 1, provider: 'ClearScript Sample', userApproved: false, spentToday: 0 },
      DEFAULT_RULES, 'approval_required', 1],
    [{ amount: 1, provider: 'ClearScript Sample', userApproved: false, spentToday: 0 },
      { ...DEFAULT_RULES, approvalRequired: false, autoPayEnabled: false },
      'auto_pay_not_enabled', 1],
    [{ amount: 0, provider: 'ClearScript Sample', userApproved: true, spentToday: 0 },
      DEFAULT_RULES, 'invalid_amount', 2],
  ];
  for (const [payment, rules, rule, permitted] of cases) {
    const blocked = evaluatePayment(payment, rules);
    assert.equal(blocked.status, 'blocked', rule);
    assert.equal(blocked.rule, rule);
    assert.ok(blocked.ruleLabel, rule + ' label');
    assert.ok(blocked.reason, rule + ' reason');
    assert.equal(blocked.permittedAmount, permitted, rule + ' permitted');
    assert.ok(blocked.nextAction && blocked.nextAction.length > 20, rule + ' next action');
    assert.equal(blocked.settled, false);
  }
});

test('catalogue blocks also carry permitted amount and next action', () => {
  const price = validatePaymentPayload({
    amount: 0.01, providerId: 'clearscript', provider: 'ClearScript Sample',
    mode: 'demo', currency: 'USDC', network: 'stellar-testnet', userApproved: true,
  });
  assert.equal(price.ok, false);
  assert.equal(price.decision.rule, 'catalogue_price_mismatch');
  assert.equal(typeof price.decision.permittedAmount, 'number');
  assert.match(price.decision.nextAction, /verified catalogue price/);
});

test('blocked explanation renders in approval screen and blocked demo', () => {
  for (const text of ['blockedExplanationHtml', 'Rule that stopped it:',
    'Amount permitted now:', 'What you can do next:',
    'blockedExplanationHtml(e.body, demo.price)',
    'blockedExplanationHtml(e.body, amount)',
    'blockedExplanationHtml(blocked, amount)'])
    assert.ok(html.includes(text), text);
});
