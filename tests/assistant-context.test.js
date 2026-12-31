'use strict';
/* Conversation context: follow-ups must use the previous recommendation,
 * and Live no-match must name the real catalogue instead of suggesting
 * a bigger budget. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { assist } = require('../backend/assistant');

test('why-did-you-choose follow-up answers from previous recommendation', () => {
  const first = assist({ request: 'I need transcription, budget $2' });
  assert.equal(first.status, 'recommendation');
  const ctx = { recommendation: first.recommendation, parsed: first.parsed };
  const follow = assist({ request: 'Why did you choose that provider?', context: ctx });
  assert.equal(follow.status, 'follow_up');
  assert.match(follow.reply, new RegExp(first.recommendation.recommended.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(follow.reply, /scored .*\/100/);
  assert.match(follow.reply, /runner-up/i);
  assert.doesNotMatch(follow.reply, /maximum budget in USDC\? I will not guess/);
  // Different follow-ups give different, specific answers — not one repeat.
  const alt = assist({ request: 'What are the alternatives?', context: ctx });
  const risk = assist({ request: 'What are the risks and disadvantages?', context: ctx });
  const price = assist({ request: 'How much does it cost?', context: ctx });
  assert.equal(alt.status, 'follow_up');
  assert.match(alt.reply, /alternatives considered/i);
  assert.match(risk.reply, /disadvantages/i);
  assert.match(price.reply, /\$1\.25/);
  assert.notEqual(alt.reply, risk.reply);
  assert.notEqual(follow.reply, alt.reply);
});

test('follow-up with no previous recommendation says so plainly', () => {
  const follow = assist({ request: 'Why did you choose that provider?' });
  assert.equal(follow.status, 'follow_up');
  assert.match(follow.reply, /do not have a previous recommendation/i);
});

test('refinement keeps previous category and budget', () => {
  const first = assist({ request: 'I need transcription, budget $2' });
  const refined = assist({ request: 'with timestamps please',
    context: { recommendation: first.recommendation, parsed: first.parsed } });
  assert.equal(refined.status, 'recommendation');
  assert.match(refined.reply, /Keeping your previous request/);
  assert.equal(refined.parsed.budget, 2);
});

test('live transcription request: plain no-match naming real catalogue, no budget advice', () => {
  const { mapLiveCatalogue } = require('../backend/live');
  const PAYTO = 'GCBQHISUZCWMTBNI2YKP7HT6QFOP37DAKNGJJ5AZFTJLJT7AY55JRTTB';
  const CONTRACT = 'CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75';
  const resources = ['hello', 'dex-depth', 'path-quote', 'issuer-risk', 'seller-quality']
    .map((slug) => ({
      resource: 'https://stellar.agentic-swarm-marketplace.com/' + slug,
      method: 'GET', description: slug,
      accepts: [{ scheme: 'exact', network: 'stellar:pubnet', asset: CONTRACT,
        amount: slug === 'hello' ? '10000' : '50000', payTo: PAYTO }],
    }));
  const catalogue = mapLiveCatalogue({
    network: 'stellar:pubnet', payTo: PAYTO,
    asset: { symbol: 'USDC', contract: CONTRACT, decimals: 7 },
    facilitator: 'https://mainnet.rail402.dev', resources,
  }, { ok: true, network: 'stellar:pubnet', payTo: PAYTO, usdcAssetContract: CONTRACT });
  const turn = assist({ request: 'I need transcription, my budget is $100',
    mode: 'live', liveCatalogue: catalogue });
  assert.equal(turn.status, 'no_match');
  assert.match(turn.reply, /no .*transcription.* service in Live Mode/i);
  assert.match(turn.reply, /ASM x402 Ping/);
  assert.match(turn.reply, /ASM DEX Depth/);
  assert.match(turn.reply, /budget is not the problem/);
  assert.match(turn.reply, /switch to Demo Mode/i);
  assert.doesNotMatch(turn.reply, /broaden|relax your budget|increase your budget|more details/i);
});

test('frontend preserves assistant context across clarification turns', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'docs/index.html'), 'utf8');
  assert.match(html, /state\.assistantContext/);
  assert.match(html, /context: state\.assistantContext/);
  assert.match(html, /turn\.status === "follow_up"/);
});
