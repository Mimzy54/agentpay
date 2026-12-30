'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');

test('mobile navigation is a collapsible hamburger, desktop keeps the sidebar', () => {
  assert.match(html, /id="menuBtn"[^>]*aria-expanded="false"[^>]*aria-controls="nav"/);
  assert.match(html, /\.menu-btn\{display:none/);
  assert.match(html, /@media\(max-width:860px\)[\s\S]*\.menu-btn\{display:inline-flex\}/);
  assert.match(html, /nav\{display:none;flex-direction:column/);
  assert.match(html, /nav\.open\{display:flex\}/);
  assert.match(html, /aside\{width:248px/);
});

test('history has desktop table and mobile cards with copyable hashes', () => {
  assert.match(html, /id="historyBody"/);
  assert.match(html, /id="historyCards"/);
  assert.match(html, /\.history-cards\{display:none\}/);
  assert.match(html, /\.tblwrap\{display:none\}[\s\S]*\.history-cards\{display:block\}/);
  for (const label of ['Status', 'Date', 'Recipient', 'Transaction hash', 'Copy hash', 'Open in explorer']) {
    assert.ok(html.includes(label), label);
  }
  assert.match(html, /data-copy-hash/);
  assert.match(html, /navigator\.clipboard\.writeText/);
});

test('demo proof account is separated from the connected wallet', () => {
  assert.match(html, /Your connected wallet/);
  assert.match(html, /id="dashWalletAddress"/);
  assert.match(html, /Asset denomination/);
  assert.match(html, /Demo wallet balance — historical proof payer, illustrative demo evidence/);
  assert.match(html, /Not your wallet/);
  assert.match(html, /never belong to your connected wallet/);
  assert.match(html, /DEMO EVIDENCE/);
});

test('recommendation is prominent with alternatives and budget remaining', () => {
  assert.match(html, /rec-hero/);
  assert.match(html, /score-badge/);
  assert.match(html, /RECOMMENDED/);
  assert.match(html, /Alternatives considered/);
  assert.match(html, /Budget remaining/);
  assert.match(html, /SAMPLE DATA — NOT A LIVE QUOTE/);
});

test('decision receipt is shareable, printable and claims no payment', () => {
  assert.match(html, /id="decisionReceipt"/);
  assert.match(html, /AgentPay Decision Receipt/);
  assert.match(html, /No payment is claimed by this receipt/);
  assert.match(html, /Sample \/ unverified data/);
  assert.match(html, /Evidence quality/);
  assert.match(html, /navigator\.share/);
  assert.match(html, /window\.print\(\)/);
  assert.match(html, /@media print\{[\s\S]*\.shell,\.overlay\{display:none!important\}/);
});

test('readability: larger secondary text and comfortable tap targets', () => {
  assert.match(html, /\.sub\{color:var\(--muted\);font-size:15px/);
  assert.match(html, /\.small\{font-size:13\.5px/);
  assert.match(html, /min-height:48px/);
  assert.match(html, /\.chip\{[^}]*min-height:44px/);
});
