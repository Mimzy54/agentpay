'use strict';

/* Assignment 2, step 2: Freighter + real Stellar payment module.
   Exercises docs/stellar-pay.js — the same module the browser page
   imports — with the real @stellar/stellar-sdk for XDR construction
   and a fake Freighter API for the wallet states. No network: Horizon
   calls are stubbed here; the live testnet payment is
   scripts/step2_payment.mjs, run separately and recorded in proof.json. */

const test = require('node:test');
const assert = require('node:assert/strict');
const sdk = require('@stellar/stellar-sdk');

const PAYER = 'GDDWWQB5GDBRUUCW4BTQY4RILKT5BXMWSCRBHVXQ76WMUSPD7YHOW3KG';
const PROVIDER = 'GDFXPUARX34P2RK46IYPF7GNB35LUHY54Q3RN32F6XMOS3IOCV7SN3GU';
const ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';

async function pay() {
  return import('../docs/stellar-pay.js');
}

test('XDR construction: pinned USDC, exact amount, recipient, memo, unsigned', async () => {
  const m = await pay();
  const xdr = m.buildPaymentXdr(sdk, {
    source: { accountId: PAYER, sequence: '27946214028738564' },
    destination: PROVIDER,
    amount: 1.25,
    memo: 'AgentPay clearscript',
  });
  const facts = m.describeXdr(sdk, xdr);
  assert.equal(facts.source, PAYER);
  assert.equal(facts.destination, PROVIDER);
  assert.equal(facts.amount, '1.2500000');
  assert.equal(facts.assetCode, 'USDC');
  assert.equal(facts.assetIssuer, ISSUER);
  assert.equal(facts.memo, 'AgentPay clearscript');
  assert.equal(facts.operationCount, 1);
  assert.equal(facts.type, 'payment');
  assert.equal(facts.signatures, 0, 'built transaction must be unsigned until Freighter signs');
});

test('amount formatting and validation reject nonsense', async () => {
  const m = await pay();
  assert.equal(m.formatAmount(2), '2');
  assert.equal(m.formatAmount('0.2500000'), '0.25');
  assert.throws(() => m.formatAmount(0), /positive/);
  assert.throws(() => m.formatAmount(-1), /positive/);
  assert.ok(m.validatePayment({ destination: 'not-an-address', amount: 1 }).length);
  assert.ok(m.validatePayment({ destination: PROVIDER, amount: 1, memo: 'x'.repeat(29) }).length);
  assert.deepEqual(m.validatePayment({ destination: PROVIDER, amount: 1, memo: 'ok' }), []);
});

test('trustline and balance readiness gives plain guidance', async () => {
  const m = await pay();
  const noTrust = m.checkUsdcReadiness(
    { balances: [{ asset_type: 'native', balance: '100' }] }, 1.25);
  assert.equal(noTrust.ready, false);
  assert.match(noTrust.guidance, /no trustline/);
  assert.match(noTrust.guidance, new RegExp(ISSUER));

  const wrongIssuer = m.checkUsdcReadiness({ balances: [
    { asset_type: 'native', balance: '100' },
    { asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: PROVIDER, balance: '50' },
  ] }, 1.25);
  assert.equal(wrongIssuer.ready, false, 'ticker alone must never count as the pinned asset');

  const poor = m.checkUsdcReadiness({ balances: [
    { asset_type: 'native', balance: '100' },
    { asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: ISSUER, balance: '0.5' },
  ] }, 1.25);
  assert.equal(poor.ready, false);
  assert.match(poor.guidance, /less than/);

  const ready = m.checkUsdcReadiness({ balances: [
    { asset_type: 'native', balance: '100' },
    { asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: ISSUER, balance: '3.75' },
  ] }, 1.25);
  assert.equal(ready.ready, true);
});

function fakeFreighter(overrides = {}) {
  return {
    isConnected: async () => ({ isConnected: true }),
    requestAccess: async () => ({ address: PAYER }),
    getAddress: async () => ({ address: PAYER }),
    getNetworkDetails: async () => ({
      network: 'TESTNET',
      networkUrl: 'https://horizon-testnet.stellar.org',
      networkPassphrase: 'Test SDF Network ; September 2015',
    }),
    signTransaction: async (xdr) => ({ signedTxXdr: xdr + '-signed', signerAddress: PAYER }),
    ...overrides,
  };
}

test('Freighter connect verifies address and testnet', async () => {
  const m = await pay();
  const ok = await m.connectFreighter(fakeFreighter());
  assert.equal(ok.address, PAYER);

  await assert.rejects(
    m.connectFreighter(fakeFreighter({ isConnected: async () => ({ isConnected: false }) })),
    /No Freighter wallet was detected/);
  await assert.rejects(
    m.connectFreighter(fakeFreighter({
      getNetworkDetails: async () => ({
        network: 'PUBLIC',
        networkPassphrase: 'Public Global Stellar Network ; September 2015',
      }),
    })),
    /not Stellar testnet/);
  await assert.rejects(
    m.connectFreighter(fakeFreighter({
      requestAccess: async () => ({ error: { message: 'User declined access' } }),
    })),
    /Nothing was connected/);
});

test('Freighter signing: exact XDR in, rejection is honest', async () => {
  const m = await pay();
  const xdr = m.buildPaymentXdr(sdk, {
    source: { accountId: PAYER, sequence: '100' },
    destination: PROVIDER, amount: 0.25, memo: 'AgentPay step2',
  });
  let seen = null;
  const api = fakeFreighter({
    signTransaction: async (tx, opts) => {
      seen = { tx, opts };
      return { signedTxXdr: tx, signerAddress: PAYER };
    },
  });
  const signed = await m.signWithFreighter(api, xdr, PAYER);
  assert.equal(seen.tx, xdr, 'Freighter must receive the exact built transaction');
  assert.equal(seen.opts.networkPassphrase, 'Test SDF Network ; September 2015');
  assert.equal(signed.signerAddress, PAYER);

  await assert.rejects(
    m.signWithFreighter(fakeFreighter({
      signTransaction: async () => ({ error: { message: 'User rejected' } }),
    }), xdr, PAYER),
    /nothing was submitted and nothing settled/);
});

test('Horizon submit and verify: confirmed only from Horizon', async () => {
  const m = await pay();
  const calls = [];
  const fetchOk = async (url, opts) => {
    calls.push({ url, opts });
    if (opts && opts.method === 'POST') {
      return { ok: true, status: 200, json: async () => ({ hash: 'abc123', successful: true, ledger: 42 }) };
    }
    return { ok: true, status: 200, json: async () => ({ hash: 'abc123', successful: true, ledger: 42, created_at: '2026-12-29T00:00:00Z' }) };
  };
  const submitted = await m.submitSignedXdr(m.HORIZON_TESTNET, 'AAAA', fetchOk);
  assert.equal(submitted.hash, 'abc123');
  assert.match(calls[0].opts.body, /^tx=AAAA$/);
  const verified = await m.verifyTransaction(m.HORIZON_TESTNET, 'abc123', fetchOk);
  assert.equal(verified.successful, true);
  assert.match(verified.explorer, /stellar\.expert\/explorer\/testnet\/tx\/abc123$/);

  const fetchBad = async () => ({
    ok: false, status: 400,
    json: async () => ({ extras: { result_codes: { transaction: 'tx_bad_auth' } } }),
  });
  await assert.rejects(m.submitSignedXdr(m.HORIZON_TESTNET, 'AAAA', fetchBad), /Nothing settled/);
});

test('receipt states are distinct and never call approval settled', async () => {
  const m = await pay();
  const labels = Object.values(m.STATE_LABELS);
  assert.equal(new Set(labels).size, 6);
  assert.match(m.STATE_LABELS[m.PAYMENT_STATES.AWAITING_SIGNATURE], /Not settled/);
  assert.match(m.STATE_LABELS[m.PAYMENT_STATES.SUBMITTED], /awaiting confirmation/);
  assert.match(m.STATE_LABELS[m.PAYMENT_STATES.CONFIRMED], /Confirmed settled/);
  assert.match(m.STATE_LABELS[m.PAYMENT_STATES.HISTORICAL_PROOF], /Historical/);
});
