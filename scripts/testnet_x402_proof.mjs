/**
 * AgentPay x402 testnet proof — real x402 exact settlement on Stellar
 * TESTNET through the Rail402 testnet facilitator. No real money.
 *
 * Builds the payment with docs/stellar-pay.js buildX402PayloadTransaction
 * (the same code the browser Live flow uses), signed locally with the
 * existing demo payer keypair from .secrets.json because no browser
 * wallet exists in this environment. In the product, Freighter's
 * signAuthEntry signs the same authorization preimage; Albedo cannot
 * sign auth entries. That difference is always labelled.
 *
 * Flow: construct PaymentRequirements (stellar:testnet, Circle testnet
 * USDC SAC, 0.001 USDC) -> sign authorization entry -> facilitator
 * POST /verify -> POST /settle -> Horizon verification -> proof.json.
 * Secrets are never printed.
 *
 * Run: node scripts/testnet_x402_proof.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sdk from "@stellar/stellar-sdk";
import * as pay from "../docs/stellar-pay.js";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const FACILITATOR = "https://testnet.rail402.dev";
const AMOUNT_ATOMIC = "10000"; // 0.001 USDC

const secrets = JSON.parse(fs.readFileSync(path.join(ROOT, ".secrets.json"), "utf8"));
const proof = JSON.parse(fs.readFileSync(path.join(ROOT, "proof.json"), "utf8"));
const payer = sdk.Keypair.fromSecret(secrets.payer_secret);
if (payer.publicKey() !== proof.payer) throw new Error("payer key does not match proof.json");
const recipient = proof.provider;

const account = await pay.fetchAccount(pay.HORIZON_TESTNET, payer.publicKey());
const readiness = pay.checkUsdcReadiness(account, "0.001", "demo");
console.log("payer readiness:", JSON.stringify(readiness));
if (!readiness.ready) throw new Error("Payer not ready: " + readiness.guidance);

const assetContract = new sdk.Asset(pay.USDC_CODE, pay.USDC_ISSUER_TESTNET)
  .contractId(pay.TESTNET_PASSPHRASE);
const accept = {
  scheme: "exact",
  network: "stellar:testnet",
  amount: AMOUNT_ATOMIC,
  asset: assetContract,
  payTo: recipient,
  maxTimeoutSeconds: 300,
  extra: { areFeesSponsored: true },
};
const errors = pay.validateX402Accept(accept, {
  network: "stellar:testnet", payTo: recipient,
  amountAtomic: AMOUNT_ATOMIC, assetContract,
});
if (errors.length) throw new Error("accept invalid: " + errors.join(" "));

const latest = await pay.fetchLatestLedger(pay.SOROBAN_RPC.demo);
const validUntil = latest + Math.ceil(accept.maxTimeoutSeconds / 5);
console.log("latest ledger", latest, "auth valid until", validUntil);

const transactionXdr = await pay.buildX402PayloadTransaction(sdk, {
  from: payer.publicKey(),
  to: recipient,
  amountAtomic: AMOUNT_ATOMIC,
  assetContract,
  networkPassphrase: pay.TESTNET_PASSPHRASE,
  validUntilLedger: validUntil,
  signPreimage: async (preimageXdr) =>
    payer.sign(sdk.hash(Buffer.from(preimageXdr, "base64"))),
});
console.log("payload transaction built, XDR chars:", transactionXdr.length);

const paymentPayload = pay.buildPaymentPayload({
  accept,
  transactionXdr,
  resourceUrl: "https://agentpay.example/testnet-x402-proof",
  description: "AgentPay testnet x402 proof (no real money)",
});
const body = JSON.stringify({
  x402Version: 2, paymentPayload, paymentRequirements: accept,
});

async function facilitator(route) {
  const res = await fetch(FACILITATOR + route, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
  const json = await res.json().catch(() => null);
  console.log(route, "HTTP", res.status, JSON.stringify(json));
  return json;
}

const verified = await facilitator("/verify");
if (!verified || verified.isValid !== true) {
  throw new Error("Facilitator /verify did not accept the payment; nothing settled.");
}
const settled = await facilitator("/settle");
if (!settled || settled.success !== true || !settled.transaction) {
  throw new Error("Facilitator /settle did not settle; see response above.");
}

const status = await pay.pollTransactionStatus(
  pay.HORIZON_TESTNET, settled.transaction, "demo");
console.log("horizon status:", JSON.stringify(status));
if (status.status !== "successful") {
  throw new Error("Horizon did not confirm the x402 settlement as successful.");
}

proof.x402_testnet = {
  network: "stellar:testnet",
  facilitator: FACILITATOR,
  scheme: "exact",
  amount: "0.001",
  amount_atomic: AMOUNT_ATOMIC,
  asset: "USDC",
  asset_contract: assetContract,
  payer: payer.publicKey(),
  pay_to: recipient,
  transaction: settled.transaction,
  ledger: status.ledger,
  explorer: status.explorer,
  date: new Date().toISOString(),
  note: "Real x402 exact settlement on Stellar testnet via Rail402 testnet facilitator, built with docs/stellar-pay.js buildX402PayloadTransaction (same code as browser Live flow), authorization signed locally with the demo payer keypair because no browser wallet exists in this environment. In the product Freighter signAuthEntry signs; Albedo cannot sign auth entries. Testnet only, no real money. This is distinct from the classic testnet payment proof and from any pubnet paid call.",
};
fs.writeFileSync(path.join(ROOT, "proof.json"), JSON.stringify(proof, null, 2) + "\n");
console.log("proof.json updated with x402_testnet", settled.transaction);
