'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');
const proof = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'proof.json'), 'utf8'));

test('receipt separates AI, approval and blockchain evidence with an outcome', () => {
  for (const text of ['function receiptEvidenceSummary', 'function receiptOutcome',
    'AI decision evidence', 'User approval evidence', 'Blockchain evidence',
    "AgentPay\\'s own record — not on-chain", 'dr-outcome',
    'Payment is pending — not successful yet',
    'Payment failed — nothing settled',
    'Payment was cancelled before settlement — not paid',
    'Payment was blocked or rejected before settlement — not paid'])
    assert.ok(html.includes(text), text);
});

test('pending and failed hashes are recorded but never called settled', () => {
  for (const text of ['state:"pending"', 'state:"failed"', 'state:"confirmed"',
    'awaiting Horizon confirmation; not settled yet',
    'Failed on-chain — nothing settled',
    'evidence that nothing settled',
    'does not claim payment'])
    assert.ok(html.includes(text), text);
  // submitted demo + facilitator-settled live both update the receipt
  assert.ok(html.includes('stellarProof:{ hash:submitted.hash'));
  assert.ok(html.includes('stellarProof:{ hash:settle.transaction'));
  // fail() preserves an on-chain failed hash as failed proof
  assert.ok(html.includes('failedRec && failedRec.hash'));
});

test('history receipt syncs latest status and hash from the session record', () => {
  assert.ok(html.includes('The session record is the latest truth for status and hash'));
  assert.ok(html.includes('if (rec.status !== "completed") d.payment.amountPaid = null;'));
  assert.ok(html.includes('rec.status === "pending" ? "pending" : "failed"'));
});

test('live receipt carries backend fit/price scores and rejected reasons', () => {
  for (const text of ['fitScore:best.fitScore', 'priceScore:best.priceScore',
    'scoreBasis:best.scoreBasis', 'pr.rejectedReason',
    'Scoring breakdown — ', 'Fit to your request', 'Weight 70%', 'Weight 30%',
    'No quality score: none is published'])
    assert.ok(html.includes(text), text);
});

test('x402 testnet proof is a labelled History record with a receipt', () => {
  assert.ok(html.includes(proof.x402_testnet.transaction));
  assert.ok(html.includes('9 · x402 testnet settlement'));
  assert.ok(html.includes('x402 exact payment via Rail402 testnet facilitator'));
  assert.ok(html.includes('amount:0.001, asset:"USDC", timeLabel:"09:29 UTC"'));
  assert.ok(html.includes('AP-DEMO-09'));
  assert.ok(html.includes('distinct from any pubnet paid call'));
});

test('completed live settlement records actual hash, network and confirmation', () => {
  assert.ok(html.includes('state:"confirmed", network:"Stellar pubnet (mainnet)"'));
  assert.ok(html.includes('Confirmation: "') || html.includes('confirmation:"Confirmed settled on Stellar pubnet'));
  assert.ok(html.includes('status:"Completed — confirmed settled on Stellar pubnet"'));
});
