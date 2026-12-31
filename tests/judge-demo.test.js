const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');

test('judge deep links: hash routing with aliases after load', () => {
  assert.match(html, /VIEW_ALIASES = \{ dashboard:"dash", marketplace:"market" \}/);
  assert.match(html, /addEventListener\("hashchange"/);
  assert.match(html, /history\.replaceState\(null, "", "#" \+ view\)/);
});

test('dashboard communicates the Decision Receipt differentiator', () => {
  assert.match(html, /<span class="step-no">4<\/span>Decision Receipt/);
  assert.match(html, /explains why that provider won/);
});

test('demo clarity stays explicit on the dashboard', () => {
  assert.match(html, /Sample providers and illustrative data/);
  assert.match(html, /no real money/);
  assert.match(html, /approved is not settled/);
});
