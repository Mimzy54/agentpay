const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const html = fs.readFileSync(__dirname + '/../docs/index.html', 'utf8');

test('live stopping point is clear before approval', () => {
  assert.match(html, /Live check only — no payment settles yet/);
  assert.match(html, /Check live payment/);
  assert.match(html, /Verify live 402 challenge — no payment yet/);
  assert.doesNotMatch(html, /Approving and signing will move real funds/);
  assert.doesNotMatch(html, /then your wallet signs the exact x402 payment/);
});
test('operator controls hidden from judge view', () => {
  assert.match(html, /id="adminTokenBox" hidden/);
  assert.match(html, /id="operatorBackendBox" hidden/);
  assert.match(html, /operator.*=== "1"/);
});
test('duplicate and race guards exist', () => {
  assert.match(html, /approvalInFlight/);
  assert.match(html, /signInFlight/);
  assert.match(html, /if \(state\.approvalInFlight \|\| state\.signInFlight\) return/);
});
test('backend refusal is not unreachable and does not count as spending', () => {
  assert.match(html, /Backend refused this payment/);
  assert.doesNotMatch(html, /state\.spentToday \+= amount/);
});
test('safe reads timeout and retry, payment posts do not', () => {
  assert.match(html, /AbortController/);
  assert.match(html, /method === "GET" \? 2 : 1/);
  assert.match(html, /took too long to answer/);
});
test('live recipient uses payTo, not demo provider account', () => {
  assert.match(html, /provider\.recipient \|\| provider\.payTo \|\| PROVIDER_ACCT/);
});
test('automatic payment expectation is explicit', () => {
  assert.match(html, /Automatic-payment permission \(signature still required\)/);
});
test('live discovery failure has retry', () => {
  assert.match(html, /data-live-retry/);
  assert.match(html, /Retry live discovery/);
});
