'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');

test('mobile bottom navigation covers all five sections, hamburger preserved', () => {
  assert.match(html, /id="bottomNav"/);
  for (const v of ['dash', 'assistant', 'market', 'rules', 'history'])
    assert.ok(html.includes(`<button data-v="${v}"`), v);
  assert.match(html, /id="menuBtn"/);
  assert.match(html, /#bottomNav button/);
  assert.match(html, /env\(safe-area-inset-bottom\)/);
});

test('comparison and receipt tables scroll on mobile instead of hiding', () => {
  assert.match(html, /\.tblwrap\{display:block;overflow-x:auto/);
  assert.match(html, /#v-history \.tblwrap\{display:none\}/);
  assert.match(html, /\.decision-receipt \.tblwrap\{display:block;overflow-x:auto\}/);
  assert.match(html, /\.history-cards\{display:block\}/);
});

test('small-screen readability, tap targets and no input zoom', () => {
  assert.match(html, /input,select,textarea\{font-size:16px\}/);
  assert.match(html, /\.approved-item\{min-height:52px/);
  assert.match(html, /\.bottom-nav button\{[^}]*min-height:56px/);
  assert.match(html, /@media\(max-width:380px\)/);
  assert.match(html, /main\{padding-bottom:104px\}/);
});

test('Demo and Live remain unmistakable at every width', () => {
  assert.match(html, /DEMO MODE/);
  assert.match(html, /LIVE MODE/);
  assert.match(html, /mode-toggle/);
  assert.match(html, /Connect with Albedo/);
});

test('comprehensive QA: no page sideways scroll, tablet history cards, small-phone stacking', () => {
  assert.match(html, /html,body\{overflow-x:clip\}/);
  assert.match(html, /@media\(max-width:1100px\)\{#v-history \.tblwrap\{display:none\}\.history-cards\{display:block\}\}/);
  assert.match(html, /\.intel-grid\{grid-template-columns:1fr\}/);
  assert.match(html, /\.mono\{overflow-wrap:anywhere\}/);
});

test('accessibility: aria-current nav, live notice, modal focus trap and return', () => {
  assert.match(html, /aria-current="page"/);
  assert.match(html, /id="globalNotice" role="status" aria-live="polite"/);
  assert.match(html, /function openModalFocus\(\)/);
  assert.match(html, /modalReturnFocus\.focus\(\)/);
  assert.match(html, /e\.key !== "Tab"/);
});

test('performance: wallet bundles lazy-load on first connect/sign, not page load', () => {
  assert.doesNotMatch(html, /<script src="\.\/vendor\/stellar-sdk\.min\.js"><\/script>/);
  assert.match(html, /window\.loadAgentPayStellar = function\(\)/);
  assert.match(html, /await window\.loadAgentPayStellar\(\)/);
});
