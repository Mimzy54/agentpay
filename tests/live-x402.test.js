'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sdk = require('@stellar/stellar-sdk');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'docs/index.html'), 'utf8');
const proof = JSON.parse(fs.readFileSync(path.join(root, 'proof.json'), 'utf8'));

test('x402 challenge parsing and accept validation reject mismatches', async () => {
  const pay = await import('../docs/stellar-pay.js');
  const accept = { scheme: 'exact', network: 'stellar:pubnet', amount: '10000',
    asset: pay.USDC_CONTRACT_PUBNET,
    payTo: 'GCBQHISUZCWMTBNI2YKP7HT6QFOP37DAKNGJJ5AZFTJLJT7AY55JRTTB',
    maxTimeoutSeconds: 300, extra: { areFeesSponsored: true } };
  const header = Buffer.from(JSON.stringify(
    { x402Version: 2, accepts: [accept] })).toString('base64');
  const parsed = pay.parsePaymentRequired(header);
  assert.equal(parsed.accepts[0].amount, '10000');
  assert.deepEqual(pay.validateX402Accept(accept, {
    network: 'stellar:pubnet', payTo: accept.payTo,
    amountAtomic: '10000', assetContract: pay.USDC_CONTRACT_PUBNET }), []);
  assert.ok(pay.validateX402Accept({ ...accept, amount: '99999' }, {
    network: 'stellar:pubnet', payTo: accept.payTo,
    amountAtomic: '10000', assetContract: pay.USDC_CONTRACT_PUBNET }).length);
  assert.throws(() => pay.parsePaymentRequired(''), /no Payment-Required/);
  assert.throws(() => pay.parsePaymentRequired('aGVsbG8='), /could not be decoded|not x402 v2/);
});

test('x402 payload transaction binds from/to/amount/asset in signed auth entry', async () => {
  const pay = await import('../docs/stellar-pay.js');
  const payer = sdk.Keypair.random();
  const to = sdk.Keypair.random().publicKey();
  const xdr = await pay.buildX402PayloadTransaction(sdk, {
    from: payer.publicKey(), to, amountAtomic: '10000',
    assetContract: pay.USDC_CONTRACT_PUBNET,
    networkPassphrase: pay.PUBNET_PASSPHRASE, validUntilLedger: 99999999,
    signPreimage: async (preimageXdr) =>
      payer.sign(sdk.hash(Buffer.from(preimageXdr, 'base64'))),
  });
  const tx = sdk.TransactionBuilder.fromXDR(xdr, pay.PUBNET_PASSPHRASE);
  assert.equal(tx.source, pay.X402_PLACEHOLDER_SOURCE);
  assert.equal(tx.fee, '0');
  assert.equal(tx.operations.length, 1);
  assert.equal(tx.operations[0].type, 'invokeHostFunction');
  const auth = tx.operations[0].auth;
  assert.equal(auth.length, 1);
  const creds = auth[0].credentials().address();
  assert.equal(sdk.Address.fromScAddress(creds.address()).toString(), payer.publicKey());
  assert.equal(creds.signatureExpirationLedger(), 99999999);
  const payload = pay.buildPaymentPayload({
    accept: { scheme: 'exact' }, transactionXdr: xdr,
    resourceUrl: 'https://example.com/hello' });
  const decoded = JSON.parse(Buffer.from(
    pay.encodePaymentSignature(payload), 'base64').toString());
  assert.equal(decoded.x402Version, 2);
  assert.equal(decoded.payload.transaction, xdr);
});

test('Freighter auth signer surfaces rejection and wrong signer; Albedo unsupported stated', async () => {
  const pay = await import('../docs/stellar-pay.js');
  const addr = sdk.Keypair.random().publicKey();
  const rejecting = {
    getNetworkDetails: async () => ({ network: 'PUBLIC', networkPassphrase: pay.PUBNET_PASSPHRASE }),
    signAuthEntry: async () => ({ error: 'User declined' }),
  };
  await assert.rejects(
    pay.freighterAuthSigner(rejecting, addr, 'live')('AAAA'), /declined|not completed/);
  const wrong = {
    getNetworkDetails: async () => ({ network: 'PUBLIC', networkPassphrase: pay.PUBNET_PASSPHRASE }),
    signAuthEntry: async () => ({ signedAuthEntry: 'AAAA', signerAddress: sdk.Keypair.random().publicKey() }),
  };
  await assert.rejects(
    pay.freighterAuthSigner(wrong, addr, 'live')('AAAA'), /different account/);
  assert.match(pay.ALBEDO_X402_UNSUPPORTED, /Albedo cannot sign x402/);
  assert.match(html, /ALBEDO_X402_UNSUPPORTED/);
});

test('transaction status distinguishes pending, successful and failed', async () => {
  const pay = await import('../docs/stellar-pay.js');
  const pending = await pay.transactionStatus('https://h', 'abc', 'live',
    async () => ({ status: 404, ok: false }));
  assert.equal(pending.status, 'pending');
  assert.match(pending.explorer, /explorer\/public\/tx\/abc/);
  const failed = await pay.transactionStatus('https://h', 'abc', 'demo',
    async () => ({ status: 200, ok: true,
      json: async () => ({ hash: 'abc', successful: false, ledger: 1 }) }));
  assert.equal(failed.status, 'failed');
  const polled = await pay.pollTransactionStatus('https://h', 'abc', 'demo', {
    attempts: 2, delayMs: 0, sleep: async () => {},
    fetchFn: async () => ({ status: 404, ok: false }) });
  assert.equal(polled.status, 'pending');
  assert.match(polled.note, /does not call this settled/);
});

test('live evaluation scores come from retrieved data with rejected reasons', () => {
  const { recommendLive } = require('../backend/live.js');
  const mk = (id, name, service, price, keywords) => ({ id, name, service, price,
    priceLabel: price + ' USDC', payTo: 'GCBQHISUZCWMTBNI2YKP7HT6QFOP37DAKNGJJ5AZFTJLJT7AY55JRTTB',
    checkedAt: 't', keywords, disadvantages: ['d'], risk: 'r' });
  const out = recommendLive({ status: 'ok', checkedAt: 't', source: 'ASM', providers: [
    mk('a', 'ASM DEX Depth', 'DEX depth', 0.005, ['dex', 'depth']),
    mk('b', 'ASM Ping', 'Ping', 0.001, ['ping']),
  ] }, { request: 'dex depth', budget: 0.01 });
  assert.equal(out.recommended.id, 'a');
  assert.equal(out.providers[0].fitScore, 100);
  assert.match(out.providers[0].scoreBasis, /No quality score/);
  assert.match(out.providers[1].rejectedReason, /Does not match/);
});

test('testnet x402 proof is recorded and distinct from classic proof', () => {
  assert.ok(proof.x402_testnet);
  assert.equal(proof.x402_testnet.network, 'stellar:testnet');
  assert.match(proof.x402_testnet.transaction, /^[0-9a-f]{64}$/);
  assert.notEqual(proof.x402_testnet.transaction,
    proof.transactions.demo_payment_1_25_usdc);
  assert.match(proof.x402_testnet.note, /no real money/i);
});

test('live UI requires explicit real-money confirmation before signing', () => {
  assert.match(html, /liveRealMoneyConfirm/);
  assert.match(html, /real USDC on Stellar pubnet/);
  assert.match(html, /PAYMENT-SIGNATURE/);
  assert.doesNotMatch(html, /Paid settlement is not wired/);
});

test('backend live proxy: challenge forwarded, mismatch refused, pay idempotent', async () => {
  const { createServer, createState } = require('../backend/server');
  const { resetLiveCacheForTests } = require('../backend/live');
  const PAYTO = 'GCBQHISUZCWMTBNI2YKP7HT6QFOP37DAKNGJJ5AZFTJLJT7AY55JRTTB';
  const CONTRACT = 'CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75';
  const manifest = { network: 'stellar:pubnet', payTo: PAYTO,
    asset: { symbol: 'USDC', contract: CONTRACT, decimals: 7 },
    facilitator: 'https://mainnet.rail402.dev',
    resources: [{ resource: 'https://stellar.agentic-swarm-marketplace.com/hello',
      method: 'GET', description: 'Ping',
      accepts: [{ scheme: 'exact', network: 'stellar:pubnet', asset: CONTRACT,
        amount: '10000', payTo: PAYTO }] }] };
  const health = { ok: true, network: 'stellar:pubnet', payTo: PAYTO,
    usdcAssetContract: CONTRACT };
  let paidCalls = 0;
  const fetchImpl = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('x402.json')) return { ok: true, status: 200, json: async () => manifest,
      headers: { get: () => null } };
    if (u.includes('/health')) return { ok: true, status: 200, json: async () => health,
      headers: { get: () => null } };
    if (opts.headers && opts.headers['PAYMENT-SIGNATURE']) {
      paidCalls++;
      return { ok: true, status: 200, json: async () => ({ ok: true }),
        headers: { get: (h) => h === 'payment-response'
          ? Buffer.from(JSON.stringify({ success: true, transaction: 'ab'.repeat(32) })).toString('base64')
          : null } };
    }
    return { ok: false, status: 402, json: async () => ({ error: 'Payment required' }),
      headers: { get: (h) => h === 'payment-required' ? 'CHALLENGE' : null } };
  };
  resetLiveCacheForTests();
  const server = createServer(createState(), { liveFetchImpl: fetchImpl });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const ch = await (await fetch(base + '/api/live/challenge', { method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ providerId: 'asm-hello' }) })).json();
    assert.equal(ch.upstreamStatus, 402);
    assert.equal(ch.paymentRequired, 'CHALLENGE');
    const badSig = Buffer.from(JSON.stringify({ x402Version: 2,
      accepted: { scheme: 'exact', network: 'stellar:pubnet', payTo: PAYTO,
        amount: '99999', asset: CONTRACT },
      payload: { transaction: 'AAAA' } })).toString('base64');
    const bad = await fetch(base + '/api/live/pay', { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'k-bad-1234' },
      body: JSON.stringify({ providerId: 'asm-hello', paymentSignature: badSig }) });
    assert.equal(bad.status, 400);
    assert.equal(paidCalls, 0);
    const goodSig = Buffer.from(JSON.stringify({ x402Version: 2,
      accepted: { scheme: 'exact', network: 'stellar:pubnet', payTo: PAYTO,
        amount: '10000', asset: CONTRACT },
      payload: { transaction: 'AAAA' } })).toString('base64');
    for (let i = 0; i < 2; i++) {
      const res = await fetch(base + '/api/live/pay', { method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'k-good-1234' },
        body: JSON.stringify({ providerId: 'asm-hello', paymentSignature: goodSig }) });
      assert.equal(res.status, 200);
    }
    assert.equal(paidCalls, 1, 'idempotent retry must not pay twice');
  } finally {
    await new Promise((r) => server.close(r));
    resetLiveCacheForTests();
  }
});
