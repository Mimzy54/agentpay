'use strict';
/* Live ASM x402 discovery + Albedo/Freighter wallet (mocked, no real money). */
const test = require('node:test');
const assert = require('node:assert/strict');
const { mapLiveCatalogue, recommendLive, getLiveCatalogue, resetLiveCacheForTests } = require('../backend/live');
const { assist } = require('../backend/assistant');
const { createServer, createState } = require('../backend/server');

const PAYTO = 'GCBQHISUZCWMTBNI2YKP7HT6QFOP37DAKNGJJ5AZFTJLJT7AY55JRTTB';
const CONTRACT = 'CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75';
const manifest = {
  x402Version: 2, name: 'ASM Stellar x402', network: 'stellar:pubnet', payTo: PAYTO,
  asset: { symbol: 'USDC', contract: CONTRACT, decimals: 7 },
  facilitator: 'https://mainnet.rail402.dev',
  resources: [
    ['/hello', '10000', 'Ping: confirms a settled Stellar USDC x402 payment.'],
    ['/dex-depth', '50000', 'Stellar DEX order-book depth, spread and top bids/asks (default XLM/USDC).'],
    ['/path-quote', '50000', 'Stellar strict-send path payment quote (default 100 XLM -> USDC).'],
    ['/issuer-risk', '50000', 'Issuer flags, home domain, anchor stellar.toml status and risk summary.'],
    ['/seller-quality', '50000', 'x402 seller-quality score 0-100 for ?url=.'],
  ].map(([path, amount, description]) => ({
    resource: 'https://stellar.agentic-swarm-marketplace.com' + path,
    method: 'GET', description,
    accepts: [{ scheme: 'exact', network: 'stellar:pubnet', asset: CONTRACT, amount, payTo: PAYTO }],
  })),
};
const health = { ok: true, network: 'stellar:pubnet', payTo: PAYTO,
  facilitator: 'https://mainnet.rail402.dev', usdcAssetContract: CONTRACT };
const catalogue = mapLiveCatalogue(manifest, health, '2026-12-31T07:00:00.000Z');

test('live catalogue maps real manifest prices, endpoints, payTo — no ratings', () => {
  assert.equal(catalogue.providers.length, 5);
  const dex = catalogue.providers.find((p) => p.id === 'asm-dex-depth');
  assert.equal(dex.price, 0.005);
  assert.equal(dex.priceLabel, '0.005 USDC');
  assert.equal(dex.payTo, PAYTO);
  assert.equal(dex.sample, false);
  assert.equal(dex.quality, undefined);
  assert.match(dex.evidence.note, /No ratings/);
  assert.throws(() => mapLiveCatalogue(manifest, { ...health, payTo: 'G' + 'A'.repeat(55) }), /does not match/);
});

test('live recommendation picks relevant service, respects budget, explains risk', () => {
  const rec = recommendLive(catalogue, { request: 'I need DEX order book depth, budget $0.01', budget: 0.01 });
  assert.equal(rec.recommended.id, 'asm-dex-depth');
  assert.match(rec.explanation, /Trade-offs/);
  const over = recommendLive(catalogue, { request: 'issuer risk check', budget: 0.001 });
  assert.equal(over.recommended, null);
  const turn = assist({ request: 'Check issuer risk, maximum budget $1', mode: 'live', liveCatalogue: catalogue });
  assert.equal(turn.status, 'recommendation');
  assert.equal(turn.recommendation.recommended.id, 'asm-issuer-risk');
});

test('live discovery failure is honest unavailable, never invented providers', async () => {
  resetLiveCacheForTests();
  const down = await getLiveCatalogue({ force: true, fetchImpl: async () => { throw new Error('down'); } });
  assert.equal(down.status, 'unavailable');
  assert.equal(down.providers.length, 0);
  resetLiveCacheForTests();
});

async function withLiveServer(fn) {
  const fetchImpl = async (url) => ({
    ok: true, status: 200,
    json: async () => (String(url).includes('health') ? health : manifest),
  });
  const server = createServer(createState(), { liveFetchImpl: fetchImpl });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await fn(base); } finally { await new Promise((r) => server.close(r)); }
}

test('API: live providers, health truthful, live approval passes rules unsigned', async () => {
  resetLiveCacheForTests();
  await withLiveServer(async (base) => {
    const live = await (await fetch(base + '/api/live/providers')).json();
    assert.equal(live.providers.length, 5);
    const h = await (await fetch(base + '/api/health')).json();
    assert.equal(h.liveProvidersConfigured, true);
    const res = await fetch(base + '/api/payments/approve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'live-test-key-1' },
      body: JSON.stringify({ amount: 0.005, provider: 'ASM DEX Depth', providerId: 'asm-dex-depth',
        recipient: PAYTO, mode: 'live', currency: 'USDC', network: 'stellar:pubnet', userApproved: true }),
    });
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.status, 'approved-pending-wallet-signature');
    assert.equal(body.settled, false);
    assert.equal(body.network, 'stellar:pubnet');
    assert.match(body.reason, /pubnet/);
    // Tampered live amount is refused against the manifest price.
    const bad = await fetch(base + '/api/payments/approve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'live-test-key-2' },
      body: JSON.stringify({ amount: 0.001, provider: 'ASM DEX Depth', providerId: 'asm-dex-depth',
        recipient: PAYTO, mode: 'live', currency: 'USDC', network: 'stellar:pubnet', userApproved: true }),
    });
    assert.equal((await bad.json()).rule, 'catalogue_price_mismatch');
  });
  resetLiveCacheForTests();
});

test('wallet module: Albedo connect/sign and Freighter network checks (mocked)', async () => {
  const pay = await import('../docs/stellar-pay.js');
  const addr = 'G' + 'A'.repeat(55);
  const albedo = {
    publicKey: async () => ({ pubkey: addr }),
    tx: async (params) => {
      assert.equal(params.network, 'public');
      assert.equal(params.submit, false);
      return { signed_envelope_xdr: 'SIGNEDXDR' };
    },
  };
  const conn = await pay.connectAlbedo(albedo, 'live');
  assert.equal(conn.address, addr);
  assert.match(conn.network, /pubnet/);
  const signed = await pay.signWithAlbedo(albedo, 'XDR', addr, 'live');
  assert.equal(signed.signedXdr, 'SIGNEDXDR');
  await assert.rejects(() => pay.connectAlbedo(null, 'live'), /did not load/);
  const freighterWrongNet = {
    isConnected: async () => ({ isConnected: true }),
    requestAccess: async () => ({ address: addr }),
    getNetworkDetails: async () => ({ network: 'TESTNET', networkPassphrase: pay.TESTNET_PASSPHRASE }),
  };
  await assert.rejects(() => pay.connectFreighter(freighterWrongNet, 'live'), /not Stellar pubnet/);
  const ok = await pay.connectFreighter(freighterWrongNet, 'demo');
  assert.equal(ok.address, addr);
});

test('page: wallet picker, live marketplace, assistant actions, dashboard present', async () => {
  await withLiveServer(async (base) => {
    const html = await (await fetch(base + '/')).text();
    for (const needle of ['connectAlbedoBtn', 'disconnectBtn', 'albedo-intent.min.js',
      'loadLiveProviders', 'liveProviderCard', 'renderLiveRecommendation',
      'View provider', 'Modify request', 'Ask a follow-up',
      'Featured recommendation', 'Quick actions', 'AI intelligence overview',
      'Checking assistant configuration…', 'loadBackendHealth']) {
      assert.ok(html.includes(needle), needle);
    }
    const vendor = await fetch(base + '/vendor/albedo-intent.min.js');
    assert.equal(vendor.status, 200);
  });
});
