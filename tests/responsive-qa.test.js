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
  assert.match(html, /No live providers are configured yet/);
});
