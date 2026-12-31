'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');
const proof = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'proof.json'), 'utf8'));

test('history shows reference/provider/service/amount/asset/date/time/network/status', () => {
  for (const text of ['<th>Reference</th>', '<th>Provider</th>', '<th>Service</th>',
    '<th>Amount</th>', '<th>Asset</th>', '<th>Date</th>', '<th>Time</th>',
    '<th>Network</th>', '<th>Status</th>', 'history-table', 'tx-meta'])
    assert.ok(html.includes(text), text);
  for (const f of ['"completed","Successful"', '"pending","Pending"',
    '"failed","Failed"', '"cancelled","Cancelled"'])
    assert.ok(html.includes(f), f);
  assert.ok(html.includes('status:"cancelled", statusLabel:"Cancelled — rejected by you"'));
  assert.ok(html.includes('Cancelled — closed before signing'));
});

test('every completed payment can open a Decision Receipt from History', () => {
  assert.ok(html.includes('data-tx-receipt'));
  assert.ok(html.includes('id="historyReceipt"'));
  assert.ok(html.includes('function showHistoryReceipt'));
  assert.ok(html.includes('function receiptForRecord'));
  assert.ok(html.includes('function proofReceipt'));
  // proof receipts use the real recorded hashes, never invented ones
  assert.ok(html.includes(proof.transactions.demo_payment_1_25_usdc));
  assert.ok(html.includes(proof.transactions.step2_payment_usdc));
});

test('decision receipt carries all twenty fields honestly', () => {
  for (const text of ['Decision Receipt ID', 'Your request', 'Requirements', 'Budget',
    'Providers evaluated', 'Why this provider won', 'Scoring breakdown',
    'Advantages of the selected provider', 'Disadvantages and accepted trade-offs',
    'Alternatives considered', 'Payment amount', 'Asset', 'Network', 'Applicable fees',
    'Spending rules checked', 'User approval record', 'Transaction status',
    'Transaction hash', 'Explorer verification', 'Risk:'])
    assert.ok(html.includes(text), text);
  assert.ok(html.includes('function newReceiptId'));
  assert.ok(html.includes('AP-DR-'));
});

test('visual comparison: score bars, criteria vs runner-up, risk indicator', () => {
  for (const text of ['function receiptVisualComparison', 'dr-track', 'data-pct',
    'ahead of runner-up', 'behind runner-up', 'dr-risk', 'WEIGHT_LABELS[k]'])
    assert.ok(html.includes(text), text);
});

test('blockchain proof is separate and AI explanation is never claimed on-chain', () => {
  for (const text of ['Blockchain proof — separate from the AI decision',
    'has <b>not</b> been recorded or verified on-chain',
    'not</b> recorded or verified on-chain',
    'No payment is claimed by this receipt'])
    assert.ok(html.includes(text), text);
  assert.ok(!/explanation (is|was) recorded on-chain/i.test(html.replace(/not[^.]*recorded or verified on-chain/g, '')));
});

test('receipt actions: copy ID, copy, download, share, print layout', () => {
  for (const text of ['data-receipt-action="copy-id"', 'data-receipt-action="copy"',
    'data-receipt-action="download"', 'data-receipt-action="share"',
    'data-receipt-action="print"', 'agentpay-decision-receipt-',
    '.decision-receipt.printing', 'navigator.share'])
    assert.ok(html.includes(text), text);
});

test('demo receipts are demonstrations, never real-money evidence', () => {
  for (const text of ['DEMONSTRATION RECEIPT', 'not real-money payment evidence',
    'Historical proof · demo evidence', 'Not recorded — this is a historical',
    'no comparison recorded', 'Time not recorded'])
    assert.ok(html.includes(text), text);
  // session history still never seeded with invented records
  assert.ok(!/sessionTransactions:\s*\[\{/.test(html));
});

test('decision data enriched at backend, local and live creation sites', () => {
  for (const text of ['parts: best.scoreComponents', 'parts: best.s.parts',
    'providersEvaluated: (data.providers || [])', 'providersEvaluated: scored.map',
    'advantages: best.why.slice()', 'rulesChecked:[', 'approvedAt'])
    assert.ok(html.includes(text), text);
});
