'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { recommend } = require('../backend/decision');
const { DEFAULT_RULES, validateRules, evaluatePayment } = require('../backend/rules');
const { createServer } = require('../backend/server');

function rulesWith(overrides = {}) {
  const { ok, errors, rules } = validateRules(overrides, DEFAULT_RULES);
  assert.equal(ok, true, errors.join('; '));
  return rules;
}

/* ---------- decision scoring ---------- */

test('decision scoring picks an available provider within budget', () => {
  const result = recommend({
    request: 'Find a transcription service for my audio file. My maximum budget is $2.',
    budget: 2,
    category: 'AI transcription',
  });

  assert.equal(result.sample, true);
  assert.ok(result.recommended, 'expected a recommendation');
  assert.ok(
    result.recommended.price <= 2,
    `recommended price ${result.recommended.price} must be within the $2 budget`
  );
  assert.equal(result.recommended.name, 'ClearScript Sample');
  assert.equal(result.recommended.eligible, true);

  // The over-budget provider stays visible with its trade-off named,
  // but it must never be the recommendation.
  const premium = result.providers.find((p) => p.id === 'premiumscribe');
  assert.equal(premium.withinBudget, false);
  assert.equal(premium.eligible, false);
  assert.ok(premium.disadvantages.some((d) => d.includes('Over budget')));

  // Every provider explains itself: why, disadvantages, risk, evidence.
  for (const provider of result.providers) {
    assert.equal(provider.sample, true);
    assert.ok(provider.why.length > 0, `${provider.name} needs a why`);
    assert.ok(provider.disadvantages.length > 0, `${provider.name} needs disadvantages`);
    assert.ok(provider.risk.length > 0, `${provider.name} needs a risk note`);
    assert.equal(provider.evidence.sample, true);
    assert.ok(provider.score > 0 && provider.score <= 100);
  }
});

test('decision scoring recommends nothing when the budget fits nobody', () => {
  const result = recommend({
    request: 'Transcribe my audio',
    budget: 0.1,
    category: 'AI transcription',
  });
  assert.equal(result.recommended, null);
  assert.match(result.explanation, /nothing is recommended/i);
});

/* ---------- spending rules ---------- */

test('payment over the per-transaction maximum is blocked with that rule named', () => {
  const decision = evaluatePayment(
    { amount: 6, provider: 'ClearScript Sample', userApproved: true, spentToday: 0 },
    rulesWith({ maxPerTransaction: 5, dailyLimit: 10 })
  );
  assert.equal(decision.status, 'blocked');
  assert.equal(decision.allowed, false);
  assert.equal(decision.settled, false);
  assert.equal(decision.rule, 'per_transaction_max');
  assert.match(decision.reason, /per-payment maximum/i);
});

test('payment that breaks the daily limit is blocked with that rule named', () => {
  const decision = evaluatePayment(
    { amount: 2, provider: 'ClearScript Sample', userApproved: true, spentToday: 9 },
    rulesWith({ maxPerTransaction: 5, dailyLimit: 10 })
  );
  assert.equal(decision.status, 'blocked');
  assert.equal(decision.rule, 'daily_limit');
  assert.equal(decision.remainingToday, 1);
  assert.match(decision.reason, /daily limit/i);
});

test('payment to an unapproved provider is blocked with that rule named', () => {
  const decision = evaluatePayment(
    { amount: 1, provider: 'BudgetWords Sample', userApproved: true, spentToday: 0 },
    rulesWith({ approvedProviders: ['ClearScript Sample'] })
  );
  assert.equal(decision.status, 'blocked');
  assert.equal(decision.rule, 'approved_providers');
  assert.match(decision.reason, /not on your approved providers list/i);
});

test('approval required: an unapproved payment is blocked until the user approves', () => {
  const rules = rulesWith({ approvalRequired: true, autoPayEnabled: false });

  const blocked = evaluatePayment(
    { amount: 1.25, provider: 'ClearScript Sample', userApproved: false, spentToday: 0 },
    rules
  );
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.rule, 'approval_required');

  // The same payment with the user's approval passes the gate — as
  // pending wallet signature, never as settled.
  const approved = evaluatePayment(
    { amount: 1.25, provider: 'ClearScript Sample', userApproved: true, spentToday: 0 },
    rules
  );
  assert.equal(approved.status, 'approved-pending-wallet-signature');
  assert.equal(approved.allowed, true);
  assert.equal(approved.settled, false);
  assert.equal(approved.approvalMode, 'user-approved');
});

test('auto-pay is opt-in: off by default, and never overrides approval-required', () => {
  const noOptIn = evaluatePayment(
    { amount: 1, provider: 'ClearScript Sample', userApproved: false, spentToday: 0 },
    rulesWith({ approvalRequired: false, autoPayEnabled: false })
  );
  assert.equal(noOptIn.status, 'blocked');
  assert.equal(noOptIn.rule, 'auto_pay_not_enabled');

  const optedIn = evaluatePayment(
    { amount: 1, provider: 'ClearScript Sample', userApproved: false, spentToday: 0 },
    rulesWith({ approvalRequired: false, autoPayEnabled: true })
  );
  assert.equal(optedIn.status, 'approved-pending-wallet-signature');
  assert.equal(optedIn.settled, false);
  assert.equal(optedIn.approvalMode, 'auto-pay-opt-in');

  const approvalStillWins = evaluatePayment(
    { amount: 1, provider: 'ClearScript Sample', userApproved: false, spentToday: 0 },
    rulesWith({ approvalRequired: true, autoPayEnabled: true })
  );
  assert.equal(approvalStillWins.status, 'blocked');
  assert.equal(approvalStillWins.rule, 'approval_required');
});

test('rule validation rejects nonsense instead of saving it', () => {
  assert.equal(validateRules({ maxPerTransaction: -1 }).ok, false);
  assert.equal(validateRules({ dailyLimit: 'ten' }).ok, false);
  assert.equal(
    validateRules({ maxPerTransaction: 20, dailyLimit: 10 }).ok,
    false,
    'per-transaction max above the daily limit can never fit'
  );
  assert.equal(validateRules({ typoField: 5 }).ok, false);
  assert.equal(validateRules({ network: 'stellar-mainnet' }).ok, false);

  // Frontend field names are accepted and normalised.
  const fromPage = validateRules({ max: 3, daily: 8, approved: 'ClearScript Sample', approval: true, auto: false });
  assert.equal(fromPage.ok, true);
  assert.equal(fromPage.rules.maxPerTransaction, 3);
  assert.deepEqual(fromPage.rules.approvedProviders, ['ClearScript Sample']);
});

/* ---------- HTTP surface ---------- */

async function withServer(fn) {
  const server = createServer(undefined, { adminToken: 'test-admin-token-123456' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('HTTP: health, recommend, rules round-trip and approval gate', async () => {
  await withServer(async (base) => {
    const health = await fetch(`${base}/api/health`);
    assert.equal(health.status, 200);
    const healthBody = await health.json();
    assert.equal(healthBody.status, 'ok');
    assert.equal(healthBody.network, 'stellar-testnet');
    assert.equal(healthBody.networks.demo.network, 'stellar-testnet');
    assert.equal(healthBody.networks.demo.sampleProviders, true);
    assert.equal(healthBody.networks.live.network, 'stellar:pubnet');
    assert.equal(healthBody.networks.live.sampleProviders, false);
    assert.equal(healthBody.asset.code, 'USDC');
    assert.equal(
      healthBody.asset.issuer,
      'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5'
    );
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(healthBody.adminConfigured, true);

    const rec = await fetch(`${base}/api/recommend`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        request: 'Find a transcription service for my audio file',
        budget: 2,
        category: 'AI transcription',
      }),
    });
    assert.equal(rec.status, 200);
    const recBody = await rec.json();
    assert.equal(recBody.recommended.name, 'ClearScript Sample');
    assert.ok(recBody.recommended.price <= 2);

    // Default rules require approval: no user approval, no pass.
    const blockedRes = await fetch(`${base}/api/payments/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'test-blocked-approval-1' },
      body: JSON.stringify({ amount: 1.25, provider: 'ClearScript Sample', providerId: 'clearscript', mode: 'demo' }),
    });
    assert.equal(blockedRes.status, 403);
    const blockedBody = await blockedRes.json();
    assert.equal(blockedBody.status, 'blocked');
    assert.equal(blockedBody.rule, 'approval_required');
    assert.equal(blockedBody.settled, false);

    const approvedRes = await fetch(`${base}/api/payments/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'test-approved-approval-1' },
      body: JSON.stringify({
        amount: 1.25,
        provider: 'ClearScript Sample',
        providerId: 'clearscript',
        mode: 'demo',
        userApproved: true,
      }),
    });
    assert.equal(approvedRes.status, 200);
    const approvedBody = await approvedRes.json();
    assert.equal(approvedBody.status, 'approved-pending-wallet-signature');
    assert.equal(approvedBody.settled, false);
    assert.equal(approvedBody.reservedToday, 1.25);

    const putRes = await fetch(`${base}/api/rules`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-admin-token-123456' },
      body: JSON.stringify({ maxPerTransaction: 2, dailyLimit: 4 }),
    });
    assert.equal(putRes.status, 200);

    const badPut = await fetch(`${base}/api/rules`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-admin-token-123456' },
      body: JSON.stringify({ maxPerTransaction: -5 }),
    });
    assert.equal(badPut.status, 400);

    const rulesRes = await fetch(`${base}/api/rules`);
    const rulesBody = await rulesRes.json();
    assert.equal(rulesBody.rules.maxPerTransaction, 2);
    assert.equal(rulesBody.rules.dailyLimit, 4);
    assert.equal(rulesBody.reservedToday, 1.25);
  });
});

test('HTTP: /api/ai without a key uses the labelled local engine, never fake AI', async () => {
  const previous = process.env.AI_API_KEY;
  delete process.env.AI_API_KEY;
  try {
    await withServer(async (base) => {
      const res = await fetch(`${base}/api/ai`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          request: 'Find a transcription service for my audio file. My maximum budget is $2.',
          mode: 'demo',
        }),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.aiConfigured, false);
      assert.equal(body.engine, 'local');
      assert.match(body.engineLabel, /AI model not configured/);
      assert.equal(body.status, 'recommendation');
      assert.equal(body.recommendation.recommended.name, 'ClearScript Sample');
    });
  } finally {
    if (previous !== undefined) process.env.AI_API_KEY = previous;
  }
});
