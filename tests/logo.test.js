'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createServer } = require('../backend/server');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'docs', 'index.html'), 'utf8');

test('vector shield-and-decision-path logo: inline symbol, wordmark, favicon', () => {
  assert.match(html, /rel="icon"[^>]+assets\/favicon\.svg/);
  // Inline symbol in the sidebar (crisp at any size, no raster).
  assert.match(html, /<svg class="brand-mark" viewBox="0 0 64 64" role="img" aria-label="AgentPay logo"/);
  assert.match(html, /class="logo">Agent<span>Pay<\/span>/);
  assert.match(html, /class="welcome-logo" role="img" aria-label="AgentPay — Pay smarter\. Live better\."/);
  assert.match(html, /Intelligent payments\. Explained decisions\. Complete control\./);
  assert.ok(!html.includes('data:image/jpeg'), 'no raster logo embedded in the page');
  for (const asset of ['agentpay-logo.svg', 'agentpay-mark.svg', 'favicon.svg']) {
    const file = path.join(root, 'docs', 'assets', asset);
    const svg = fs.readFileSync(file, 'utf8');
    assert.match(svg, /^<svg /);
    assert.ok(!svg.includes('data:image'), `${asset} is true vector, not embedded raster`);
    assert.ok(fs.statSync(file).size < 5000, `${asset} stays tiny and crisp`);
  }
  const mark = fs.readFileSync(path.join(root, 'docs', 'assets', 'agentpay-mark.svg'), 'utf8');
  assert.match(mark, /shield and decision path/);
  const lockup = fs.readFileSync(path.join(root, 'docs', 'assets', 'agentpay-logo.svg'), 'utf8');
  assert.match(lockup, /Agent<tspan[^>]*>Pay<\/tspan>/);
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
