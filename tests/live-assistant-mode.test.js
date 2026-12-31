'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');
const server = fs.readFileSync(path.join(__dirname, '..', 'backend', 'server.js'), 'utf8');

test('live assistant prompts are the five real services with budgets', () => {
  for (const t of ['DEX depth · $0.01', 'Path quote · $0.01', 'Issuer risk · $0.01',
    'Seller quality · $0.01', 'x402 ping · $0.01', 'LIVE_EXAMPLES', 'DEMO_EXAMPLES',
    'renderAssistantMode()']) assert.ok(html.includes(t), t);
});

test('live assistant copy has no sample-provider claim and states catalogue limits', () => {
  assert.ok(html.includes('Services outside this catalogue, such as transcription or image generation, are not available in Live Mode today'));
  assert.ok(html.includes('fit (70%) and real price (30%)'));
  assert.ok(!html.includes('<span class="pill sample">SAMPLE PROVIDER DATA</span>'));
});

test('deterministic answers keep configured-AI engine label', () => {
  assert.ok(server.includes("engineLabel: AI_ENGINE_LABEL + ' (deterministic evidence answer)'"));
  assert.ok(server.includes('AI model configured — showing decision-engine reply'));
});
