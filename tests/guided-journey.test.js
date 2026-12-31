'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');
const dash = html.slice(html.indexOf('id="v-dash"'), html.indexOf('id="v-assistant"'));

test('guided journey is first on the dashboard, proof pair included', () => {
  assert.ok(dash.indexOf('id="journeyCard"') > -1);
  assert.ok(dash.indexOf('id="journeyCard"') < dash.indexOf('dash-hero'),
    'journey card must precede the hero so the proof pair is above the fold');
  for (const t of ['Guided demo · under three minutes',
    'Argue with the agent. It still cannot spend past you.',
    'Ask — and argue with the answer',
    'Try to break the rule — one blocked',
    'Explore History — settled testnet proof',
    'Approve the demo payment — then read the Decision Receipt',
    'DEMO · SAMPLE PROVIDERS'])
    assert.ok(dash.includes(t), t);
});

test('step 1 one-click fills and runs the transcription $2 request', () => {
  assert.match(html, /id="journeyAskBtn">Ask: transcription · \$2</);
  assert.match(html, /\$\("journeyAskBtn"\)\.addEventListener/);
  assert.match(html, /askInput"\)\.value = "Find a transcription service for my audio file\. My maximum budget is \$2\."/);
  assert.match(html, /goto\("assistant"\);\s*runAssistant\(\)/);
  // Only an explicit ask ticks step 1; the page-load auto-run must not.
  assert.match(html, /journeyAskArmed = true/);
  assert.match(html, /if \(!state\.journeyAskArmed\) return;/);
  assert.match(html, /journeyAskDone\(best\.name, best\.price/);
  assert.match(html, /journeyAskDone\(best\.p\.name, best\.p\.price, "the local decision engine \(backend unreachable\)"\)/);
});

test('step 2 runs the existing blocked demo and names the exact rule', () => {
  assert.match(dash, /\$6\.00 ReelCraft sample payment/);
  assert.match(dash, /id="journeyMax">\$2\.00</);
  assert.match(html, /\$\("journeyBlockBtn"\)\.addEventListener/);
  assert.match(html, /goto\("rules"\);\s*\$\("blockedDemoBtn"\)\.click\(\)/);
  assert.match(html, /completeJourneyStep\("blocked", "Done — blocked by the backend\. Rule fired: "/);
  assert.match(html, /No transaction was created and nothing was signed/);
  // Local fallback is labelled as not backend-governed.
  assert.match(html, /Blocked locally only — the backend was unreachable/);
  // Edited rules that allow $6 do not tick the step.
  assert.match(html, /state\.journey\.blocked = false;/);
  assert.match(html, /Not blocked — your edited rules allow/);
  assert.match(html, /Approved is not settled/);
  // Journey maximum tracks the edited rule.
  assert.match(html, /\$\("journeyMax"\)\.textContent = money\(state\.rules\.perTx\)/);
});

test('step 3 settled proof is historical, explorer-linked, opens History detail', () => {
  assert.match(dash, /Historical proof, not a payment you make now/);
  assert.match(dash, /1\.25 USDC settled/);
  assert.match(dash, /98b877d824…f73bfc/);
  assert.ok(dash.includes('href="https://stellar.expert/explorer/testnet/tx/' +
    '98b877d82493c625ffec3a5df0c47a121d095c7c00e484461364a142f5f73bfc"'));
  assert.match(html, /openTxDetail\("AP-DEMO-07"\)/);
  assert.match(html, /it is not a payment you made now/);
});

test('progress is session state with reset, hidden in Live mode', () => {
  assert.match(html, /sessionStorage\.getItem\("agentpayJourney"\)/);
  assert.match(html, /sessionStorage\.setItem\("agentpayJourney"/);
  assert.match(html, /id="journeyReset">Reset journey</);
  assert.match(html, /" of 4 done"/);
  assert.match(html, /explained, approved, blocked and settled proof, all checkable/);
  assert.match(html, /body\[data-mode="live"\] \.journey-card\{display:none\}/);
  assert.match(html, /role="progressbar" aria-label="Guided demo progress"/);
});

test('honest labels: sample, historical, approved is not settled', () => {
  assert.match(dash, /providers and prices are <b>sample data<\/b>/);
  assert.match(dash, /<b>historical testnet proof<\/b>, not your payment/);
  assert.match(dash, /<b>approved is not settled<\/b>/);
});

test('engine wording follows the backend response, never claims AI decided locally', () => {
  assert.match(html, /setEngineLabel\(turn\.engineLabel/);
  assert.match(html, /"AI model \+ local decision engine"/);
  assert.match(html, /"Local decision engine — AI model not configured"/);
  assert.match(dash, /Engine: <span id="journeyEngine">/);
  assert.ok(!dash.includes('AI decision overview'));
  assert.ok(!dash.includes('Latest AI recommendation'));
  assert.ok(!html.includes('AI decided'));
});

test('zero counters are labelled this session and de-emphasised', () => {
  for (const label of ['Provider evaluations · this session',
    'Recommendations · this session', 'Payment decisions · this session',
    'Blocked by spending rules · this session',
    'AI intelligence overview — this session'])
    assert.ok(dash.includes(label), label);
  assert.match(html, /\.stat-card\.zero\{opacity:\.68\}/);
  assert.match(html, /classList\.toggle\("zero", n === 0\)/);
});
