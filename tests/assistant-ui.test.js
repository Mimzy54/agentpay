'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { assist } = require('../backend/assistant');
const { recommend, ratingLabel, valueForMoney } = require('../backend/decision');

const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');
const assistant = html.slice(html.indexOf('id="v-assistant"'), html.indexOf('id="v-market"'));

test('assistant welcome explains a decision assistant, not a chatbot', () => {
  for (const t of ['Decision assistant', 'Understands', 'Compares', 'Explains', 'Stops at your rules'])
    assert.ok(assistant.includes(t), t);
  // Mode-specific copy is rendered by renderAssistantMode().
  for (const t of ['Tell AgentPay what you need. It will defend the choice.',
    'Ask for a live Stellar service. AgentPay will defend the choice.',
    'illustrative sample data', 'five verified ASM x402 services',
    'LIVE · REAL X402 SERVICES', 'DEMO · SAMPLE PROVIDER DATA'])
    assert.ok(html.includes(t), t);
});

test('clean chat interface with suggested example requests', () => {
  for (const id of ['chatThread', 'askInput', 'askBtn'])
    assert.ok(assistant.includes('id="' + id + '"'), id);
  assert.match(assistant, /transcribe a 30-minute audio recording/);
  const examples = [...assistant.matchAll(/data-example="([^"]+)"/g)].map(m => m[1]);
  assert.ok(examples.length >= 4);
  assert.ok(examples.some(e => e.includes('30-minute')));
  assert.match(html, /data-example.*runAssistant/s);
  assert.match(html, /chatMessage\("user", rawText\)/);
  assert.match(html, /chatMessage\("agent", turn\.reply\)/);
});

test('thinking stages mirror real phases only', () => {
  for (const id of ['thinking', 'stageUnderstand', 'stageEvaluate', 'stageExplain'])
    assert.ok(assistant.includes('id="' + id + '"'), id);
  assert.match(assistant, /Understanding your request/);
  assert.match(assistant, /Evaluating providers against the published weights/);
  assert.match(assistant, /Preparing the explanation, trade-offs and risks/);
  // Evaluating starts with the actual /api/ai call, not on a timer.
  assert.match(html, /thinkingEvaluating\(\);\s*\n\s*const turn = await api\("\/api\/ai"/);
});

test('recommendation answers why, cost, value, reliability, quality, risk, better', () => {
  for (const t of ['Why this provider was selected', 'Why it beats the alternatives',
    'Risks and limitations', 'Evidence quality', 'Alternatives considered',
    'Value for money', 'Quality rating', 'Reliability', 'Budget remaining',
    'Your approval comes next', 'SAMPLE DATA — NOT A LIVE QUOTE'])
    assert.ok(html.includes(t), t);
  assert.match(html, /metricTiles\(\[/);
  assert.match(html, /class="card verdict mt-14"/);
  assert.match(html, /id="reviewBtn"/);
});

test('decision engine returns value, ratings and comparison from sample fields', () => {
  const turn = assist({ request: 'I need someone to transcribe a 30-minute audio recording. My maximum budget is $2.' });
  assert.equal(turn.status, 'recommendation');
  const best = turn.recommendation.recommended;
  assert.equal(best.name, 'ClearScript Sample');
  assert.match(best.qualityRating, /\(sample\)$/);
  assert.match(best.reliabilityRating, /\(sample\)$/);
  assert.match(best.valueForMoney.label, /\(sample\)$/);
  assert.match(best.valueForMoney.detail, /63% of your \$2\.00 budget/);
  assert.equal(best.comparison.runnerUp.name, 'Verbatim Audio (sample)');
  assert.match(best.comparison.whyBetter, /beats Verbatim Audio \(sample\) by/);
  assert.match(best.comparison.whyBetter, /cheaper than Verbatim Audio \(sample\)/);
  // Every provider carries the same labelled fields.
  for (const pr of turn.recommendation.providers) {
    assert.match(pr.qualityRating, /\(sample\)$/);
    assert.ok(pr.valueForMoney.detail.length > 10);
  }
});

test('value and rating helpers never claim real-world data', () => {
  assert.equal(ratingLabel(95), 'Excellent (sample)');
  assert.equal(ratingLabel(60), 'Weak (sample)');
  const over = valueForMoney({ price: 3.4 }, 2, 0);
  assert.match(over.detail, /more than your \$2\.00 budget/);
  const noBudget = valueForMoney({ price: 1 }, null, 70);
  assert.match(noBudget.detail, /No budget was stated/);
});

test('every category comparison has a real runner-up (Phase 2)', () => {
  const rec = recommend({ request: 'image generation', budget: 2, category: 'Image generation' });
  assert.ok(rec.recommended);
  assert.ok(rec.providers.length >= 3, 'image category compares at least three sample providers');
  assert.ok(rec.recommended.comparison.runnerUp, 'runner-up exists');
  assert.match(rec.recommended.comparison.whyBetter, /beats .* by/);
});

test('clarification, trust and live block still wired to actual logic', () => {
  assert.match(html, /needs_clarification/);
  assert.match(html, /live_blocked/);
  assert.match(html, /Why should I trust this recommendation\?/);
  assert.match(html, /setDecisionReceipt\(/);
  const live = assist({ request: 'transcribe audio, budget $2', mode: 'live' });
  assert.equal(live.status, 'live_blocked');
  assert.equal(live.recommendation, null);
});
