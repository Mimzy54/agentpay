/**
 * AgentPay Assignment 2, step 2 — real Stellar testnet payment test.
 *
 * Builds the payment with docs/stellar-pay.js, the same module and the
 * same buildPaymentXdr code path the browser page uses before Freighter
 * signing. The one honest difference: here the demo payer keypair from
 * .secrets.json signs locally, because no browser extension exists in
 * this environment. In the product, the user's Freighter signs.
 *
 * Submits to Horizon testnet, verifies successful, and records the new
 * hash in proof.json under step2_payment. Secrets are never printed.
 *
 * Run: node scripts/step2_payment.mjs [amountUsdc]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sdk from "@stellar/stellar-sdk";
import * as pay from "../docs/stellar-pay.js";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const amount = process.argv[2] || "0.25";
const memo = "AgentPay step2";

const secrets = JSON.parse(fs.readFileSync(path.join(ROOT, ".secrets.json"), "utf8"));
const proof = JSON.parse(fs.readFileSync(path.join(ROOT, "proof.json"), "utf8"));
const payer = sdk.Keypair.fromSecret(secrets.payer_secret);
if (payer.publicKey() !== proof.payer) {
  throw new Error("payer key does not match proof.json");
}
const destination = proof.provider;

const account = await pay.fetchAccount(pay.HORIZON_TESTNET, payer.publicKey());
const readiness = pay.checkUsdcReadiness(account, amount);
console.log("payer readiness:", JSON.stringify(readiness));
if (!readiness.ready) throw new Error("Payer not ready: " + readiness.guidance);

const xdr = pay.buildPaymentXdr(sdk, {
  source: { accountId: payer.publicKey(), sequence: account.sequence },
  destination,
  amount,
  memo,
});
console.log("built XDR facts:", JSON.stringify(pay.describeXdr(sdk, xdr)));

const tx = sdk.TransactionBuilder.fromXDR(xdr, pay.TESTNET_PASSPHRASE);
tx.sign(payer); // local demo signer — Freighter signs in the browser product
const submitted = await pay.submitSignedXdr(pay.HORIZON_TESTNET, tx.toXDR());
console.log("submitted:", submitted.hash, "ledger", submitted.ledger);

const verified = await pay.verifyTransaction(pay.HORIZON_TESTNET, submitted.hash);
console.log("verified:", JSON.stringify(verified));
if (!verified.successful) throw new Error("Horizon did not confirm success");

proof.transactions.step2_payment_usdc = verified.hash;
proof.explorer.step2_payment_usdc = verified.explorer;
proof.step2_payment = {
  amount: pay.formatAmount(amount),
  asset: "USDC",
  issuer: pay.USDC_ISSUER_TESTNET,
  memo,
  ledger: verified.ledger,
  date: new Date().toISOString(),
  note:
    "Assignment 2 step 2: built with docs/stellar-pay.js buildPaymentXdr " +
    "(same code path as the browser Freighter flow), signed locally with " +
    "the demo payer keypair because no browser extension exists in the " +
    "test environment, submitted and verified on Horizon testnet.",
};
fs.writeFileSync(path.join(ROOT, "proof.json"), JSON.stringify(proof, null, 2) + "\n");
console.log("proof.json updated with step2_payment_usdc", verified.hash);
