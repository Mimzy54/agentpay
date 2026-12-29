'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createServer } = require('../backend/server');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'docs', 'index.html'), 'utf8');

test('supplied logo is used in navigation, welcome and favicon with alt text', () => {
  assert.match(html, /rel="icon"[^>]+assets\/favicon\.svg/);
  assert.match(html, /class="brand-mark" src="assets\/agentpay-mark\.svg" alt="AgentPay logo"/);
  assert.match(html, /class="welcome-logo" src="assets\/agentpay-logo\.svg" alt="AgentPay — Pay smarter\. Live better\."/);
  assert.match(html, /Intelligent payments\. Explained decisions\. Complete control\./);
  for (const asset of ['agentpay-logo.svg', 'agentpay-mark.svg', 'favicon.svg']) {
    const file = path.join(root, 'docs', 'assets', asset);
    const svg = fs.readFileSync(file, 'utf8');
    assert.match(svg, /^<svg /);
    assert.match(svg, /data:image\/jpeg;base64,/);
    assert.ok(fs.statSync(file).size < 120000, `${asset} stays web-sized`);
  }
});

test('backend serves logo assets', async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address();
    for (const asset of ['agentpay-logo.svg', 'agentpay-mark.svg', 'favicon.svg']) {
      const res = await fetch(`http://127.0.0.1:${port}/assets/${asset}`);
      assert.equal(res.status, 200, asset);
      assert.match(res.headers.get('content-type'), /image\/svg\+xml/);
      assert.match(await res.text(), /<svg /);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
