/**
 * AgentPay Stellar payment module (Assignment 2, step 2).
 *
 * Shared by the browser page and the Node tests/scripts so the exact
 * transaction-building code that Freighter signs in the browser is the
 * code exercised by the automated testnet payment test. The only part
 * that differs between the two is who signs: Freighter in the browser,
 * a local demo keypair in the script. That difference is always labelled.
 *
 * The Stellar SDK and the Freighter API are injected by the caller:
 *  - browser: pinned CDN builds (see docs/index.html)
 *  - Node:    @stellar/stellar-sdk from package.json
 *
 * Honesty rules enforced here:
 *  - USDC is pinned by code AND issuer, never by ticker alone.
 *  - A payment is "confirmed" only after Horizon returns it successful.
 *  - Approval, signing and submission are separate states; none of them
 *    is settlement.
 */

export const HORIZON_TESTNET = "https://horizon-testnet.stellar.org";
export const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";
export const USDC_CODE = "USDC";
export const USDC_ISSUER_TESTNET =
  "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"; // Circle, testnet
export const EXPLORER_TX = "https://stellar.expert/explorer/testnet/tx/";
export const BASE_FEE_STROOPS = 100;

/** The six receipt states. A new payment moves through these in order;
 *  historical proof never enters this machine. */
export const PAYMENT_STATES = {
  HISTORICAL_PROOF: "historical-proof",
  AWAITING_APPROVAL: "awaiting-approval",
  AWAITING_SIGNATURE: "approved-awaiting-signature",
  SUBMITTED: "submitted",
  CONFIRMED: "confirmed",
  FAILED: "failed-or-rejected",
};

export const STATE_LABELS = {
  [PAYMENT_STATES.HISTORICAL_PROOF]: "Historical proof payment",
  [PAYMENT_STATES.AWAITING_APPROVAL]: "New payment — awaiting your approval",
  [PAYMENT_STATES.AWAITING_SIGNATURE]:
    "Approved — awaiting wallet signature. Not settled.",
  [PAYMENT_STATES.SUBMITTED]: "Submitted to Stellar testnet — awaiting confirmation",
  [PAYMENT_STATES.CONFIRMED]: "Confirmed settled on Stellar testnet",
  [PAYMENT_STATES.FAILED]: "Failed or rejected — nothing settled",
};

/** Stellar amounts are decimal strings with at most 7 places. */
export function formatAmount(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) {
    throw new Error("Payment amount must be a positive number.");
  }
  const fixed = n.toFixed(7).replace(/\.?0+$/, "");
  if (Number(fixed) <= 0) throw new Error("Payment amount is too small.");
  return fixed;
}

export function isStellarAddress(address) {
  return typeof address === "string" && /^G[A-Z2-7]{55}$/.test(address);
}

export function validatePayment({ destination, amount, memo }) {
  const errors = [];
  if (!isStellarAddress(destination)) {
    errors.push("Recipient is not a valid Stellar address.");
  }
  try {
    formatAmount(amount);
  } catch (e) {
    errors.push(e.message);
  }
  if (memo && new TextEncoder().encode(memo).length > 28) {
    errors.push("Memo is longer than Stellar's 28-byte text memo limit.");
  }
  return errors;
}

/**
 * Inspect a Horizon account record for the pinned testnet USDC trustline
 * and balance. Returns plain-language guidance when the wallet cannot pay.
 */
export function checkUsdcReadiness(account, amount) {
  const needed = Number(formatAmount(amount));
  const balances = (account && account.balances) || [];
  const usdc = balances.find(
    (b) =>
      b.asset_type !== "native" &&
      b.asset_code === USDC_CODE &&
      b.asset_issuer === USDC_ISSUER_TESTNET
  );
  const xlm = balances.find((b) => b.asset_type === "native");
  const xlmBalance = xlm ? Number(xlm.balance) : 0;
  if (!usdc) {
    return {
      ready: false,
      hasTrustline: false,
      usdcBalance: 0,
      xlmBalance,
      guidance:
        "This wallet has no trustline for Circle testnet USDC (issuer " +
        USDC_ISSUER_TESTNET +
        "), so it cannot hold or send that asset yet. In Freighter on " +
        "testnet, add the USDC asset with that exact issuer, fund the " +
        "account with testnet XLM from friendbot, then get testnet USDC " +
        "(for example by swapping XLM on the Stellar testnet DEX). " +
        "AgentPay will not submit a payment that is bound to fail.",
    };
  }
  const usdcBalance = Number(usdc.balance);
  if (usdcBalance < needed) {
    return {
      ready: false,
      hasTrustline: true,
      usdcBalance,
      xlmBalance,
      guidance:
        "This wallet holds " +
        usdcBalance +
        " testnet USDC, less than the " +
        needed +
        " USDC this payment needs. Top up testnet USDC first (swap " +
        "testnet XLM on the Stellar DEX), then try again. Nothing was submitted.",
    };
  }
  if (xlmBalance < 1.5) {
    return {
      ready: false,
      hasTrustline: true,
      usdcBalance,
      xlmBalance,
      guidance:
        "This wallet holds only " +
        xlmBalance +
        " testnet XLM. Stellar accounts must keep a minimum XLM reserve " +
        "and pay the network fee, so fund the account from friendbot " +
        "before paying. Nothing was submitted.",
    };
  }
  return { ready: true, hasTrustline: true, usdcBalance, xlmBalance, guidance: "" };
}

/**
 * Build the unsigned USDC payment transaction XDR.
 * `sdk` is @stellar/stellar-sdk; `source` is { accountId, sequence }
 * from Horizon. This is the exact transaction Freighter will show.
 */
export function buildPaymentXdr(sdk, { source, destination, amount, memo }) {
  const errors = validatePayment({ destination, amount, memo });
  if (errors.length) throw new Error(errors.join(" "));
  if (!source || !isStellarAddress(source.accountId) || source.sequence == null) {
    throw new Error("Source account and sequence are required to build a transaction.");
  }
  const account = new sdk.Account(source.accountId, String(source.sequence));
  const asset = new sdk.Asset(USDC_CODE, USDC_ISSUER_TESTNET);
  const builder = new sdk.TransactionBuilder(account, {
    fee: String(BASE_FEE_STROOPS),
    networkPassphrase: TESTNET_PASSPHRASE,
  }).addOperation(
    sdk.Operation.payment({
      destination,
      asset,
      amount: formatAmount(amount),
    })
  );
  if (memo) builder.addMemo(sdk.Memo.text(memo));
  return builder.setTimeout(180).build().toXDR();
}

/** Decode an XDR envelope back into checkable facts (used by tests and
 *  by the page to show the user exactly what they are about to sign). */
export function describeXdr(sdk, xdr) {
  const tx = sdk.TransactionBuilder.fromXDR(xdr, TESTNET_PASSPHRASE);
  const op = tx.operations[0] || {};
  return {
    source: tx.source,
    fee: tx.fee,
    memo: tx.memo && tx.memo.type === "text" ? tx.memo.value.toString() : null,
    operationCount: tx.operations.length,
    type: op.type,
    destination: op.destination,
    amount: op.amount,
    assetCode: op.asset ? op.asset.code : null,
    assetIssuer: op.asset ? op.asset.issuer : null,
    signatures: tx.signatures.length,
  };
}

/* ---------------- Horizon ---------------- */

export async function fetchAccount(horizon, address, fetchFn = fetch) {
  const res = await fetchFn(`${horizon}/accounts/${address}`);
  if (res.status === 404) {
    throw new Error(
      "Account " + address + " does not exist on Stellar testnet yet. " +
        "Fund it with friendbot first, then reconnect."
    );
  }
  if (!res.ok) throw new Error("Horizon returned HTTP " + res.status + " for the account lookup.");
  return res.json();
}

export async function submitSignedXdr(horizon, signedXdr, fetchFn = fetch) {
  const res = await fetchFn(`${horizon}/transactions`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: "tx=" + encodeURIComponent(signedXdr),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body || !body.hash) {
    const codes =
      body && body.extras && body.extras.result_codes
        ? JSON.stringify(body.extras.result_codes)
        : "";
    throw new Error(
      "Horizon rejected the transaction" +
        (codes ? " (" + codes + ")" : " (HTTP " + res.status + ")") +
        ". Nothing settled."
    );
  }
  return body; // { hash, ledger, successful, ... }
}

export async function verifyTransaction(horizon, hash, fetchFn = fetch) {
  const res = await fetchFn(`${horizon}/transactions/${hash}`);
  if (!res.ok) throw new Error("Horizon returned HTTP " + res.status + " verifying " + hash + ".");
  const body = await res.json();
  return {
    hash: body.hash,
    successful: !!body.successful,
    ledger: body.ledger,
    createdAt: body.created_at,
    explorer: EXPLORER_TX + body.hash,
  };
}

/* ---------------- Freighter ----------------
 * `api` is @stellar/freighter-api. Every call can return { error };
 * errors are surfaced in plain words, never swallowed. */

function freighterError(result, fallback) {
  if (result && result.error) {
    const msg =
      typeof result.error === "string"
        ? result.error
        : result.error.message || fallback;
    return new Error(msg);
  }
  return null;
}

export async function freighterInstalled(api) {
  try {
    const res = await api.isConnected();
    if (freighterError(res, "")) return false;
    return !!(res && res.isConnected);
  } catch (e) {
    return false;
  }
}

/** Connect and verify address + testnet. Throws with plain guidance. */
export async function connectFreighter(api) {
  if (!(await freighterInstalled(api))) {
    throw new Error(
      "No Freighter wallet was detected in this browser. Install the " +
        "Freighter extension, reload this page, and connect again. " +
        "AgentPay cannot sign without your wallet and will not pretend to."
    );
  }
  const access = await api.requestAccess();
  const accessErr = freighterError(access, "Freighter declined the connection request.");
  if (accessErr) {
    throw new Error(
      "Connection not completed: " + accessErr.message +
        ". Nothing was connected and nothing was signed."
    );
  }
  let address = access && (access.address || access.publicKey);
  if (!address && api.getAddress) {
    const got = await api.getAddress();
    const gotErr = freighterError(got, "Freighter did not return an address.");
    if (gotErr) throw new Error("Connection not completed: " + gotErr.message);
    address = got && (got.address || got.publicKey);
  }
  if (!isStellarAddress(address)) {
    throw new Error(
      "Freighter did not return a valid Stellar address. Unlock the " +
        "extension and try again — AgentPay has not connected to anything."
    );
  }
  const network = await freighterNetwork(api);
  if (network.networkPassphrase !== TESTNET_PASSPHRASE) {
    throw new Error(
      "Freighter is on " + (network.network || "another network") +
        ", not Stellar testnet. Switch Freighter to Testnet and connect " +
        "again. AgentPay only builds testnet transactions, so nothing was signed."
    );
  }
  return { address, network: network.network, networkPassphrase: network.networkPassphrase };
}

export async function freighterNetwork(api) {
  const details = api.getNetworkDetails
    ? await api.getNetworkDetails()
    : await api.getNetwork();
  const err = freighterError(details, "Freighter did not report its network.");
  if (err) throw new Error("Could not verify Freighter's network: " + err.message);
  return {
    network: details.network,
    networkPassphrase: details.networkPassphrase,
    networkUrl: details.networkUrl || null,
  };
}

/** Ask Freighter to sign the exact XDR. Rejection is a normal outcome. */
export async function signWithFreighter(api, xdr, address) {
  const network = await freighterNetwork(api);
  if (network.networkPassphrase !== TESTNET_PASSPHRASE) {
    throw new Error(
      "Freighter switched to " + (network.network || "another network") +
        " before signing. Switch back to Testnet and try again. Nothing was signed."
    );
  }
  const result = await api.signTransaction(xdr, {
    networkPassphrase: TESTNET_PASSPHRASE,
    address,
  });
  const err = freighterError(result, "Freighter declined to sign.");
  if (err) {
    throw new Error(
      "Signing not completed: " + err.message +
        ". You can reject in Freighter at any point — nothing was submitted and nothing settled."
    );
  }
  const signedXdr = result && (result.signedTxXdr || result.signedTransaction);
  if (!signedXdr) {
    throw new Error("Freighter returned no signed transaction. Nothing was submitted.");
  }
  return { signedXdr, signerAddress: result.signerAddress || address };
}
