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
export const HORIZON_PUBNET = "https://horizon.stellar.org";
export const PUBNET_PASSPHRASE = "Public Global Stellar Network ; September 2015";
export const USDC_ISSUER_PUBNET =
  "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN"; // Circle, pubnet
export const USDC_CONTRACT_PUBNET =
  "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75";

/** Demo = testnet sample flow. Live = pubnet real x402 services.
 *  Every wallet/balance/signing call takes one of these explicitly so a
 *  Live screen can never quietly read or sign on testnet (or the reverse). */
export const NETWORKS = {
  demo: {
    id: "demo", label: "Stellar testnet", horizon: HORIZON_TESTNET,
    passphrase: TESTNET_PASSPHRASE, usdcIssuer: USDC_ISSUER_TESTNET,
    explorerTx: EXPLORER_TX, albedoNetwork: "testnet", realMoney: false,
  },
  live: {
    id: "live", label: "Stellar pubnet (mainnet)", horizon: HORIZON_PUBNET,
    passphrase: PUBNET_PASSPHRASE, usdcIssuer: USDC_ISSUER_PUBNET,
    explorerTx: "https://stellar.expert/explorer/public/tx/",
    albedoNetwork: "public", realMoney: true,
  },
};
export function networkConfig(mode) {
  return NETWORKS[mode === "live" ? "live" : "demo"];
}
export function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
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
export function checkUsdcReadiness(account, amount, mode = "demo") {
  const net = networkConfig(mode);
  const needed = Number(formatAmount(amount));
  const balances = (account && account.balances) || [];
  const usdc = balances.find(
    (b) =>
      b.asset_type !== "native" &&
      b.asset_code === USDC_CODE &&
      b.asset_issuer === net.usdcIssuer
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
        "This wallet has no trustline for Circle USDC on " + net.label +
        " (issuer " + net.usdcIssuer + "), so it cannot hold or send that " +
        "asset yet. Add the USDC asset with that exact issuer in your " +
        "wallet" + (net.realMoney
          ? ", fund the account with real XLM for the reserve and fee, and hold real USDC before paying. "
          : ", fund the account with testnet XLM from friendbot, then get testnet USDC (for example by swapping XLM on the Stellar testnet DEX). ") +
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
        " USDC on " + net.label + ", less than the " +
        needed +
        " USDC this payment needs. Top up USDC on " + net.label +
        " first, then try again. Nothing was submitted.",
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
        " XLM on " + net.label + ". Stellar accounts must keep a minimum " +
        "XLM reserve and pay the network fee, so fund the account " +
        (net.realMoney ? "with real XLM " : "from friendbot ") +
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
export function buildPaymentXdr(sdk, { source, destination, amount, memo, mode = "demo" }) {
  const net = networkConfig(mode);
  const errors = validatePayment({ destination, amount, memo });
  if (errors.length) throw new Error(errors.join(" "));
  if (!source || !isStellarAddress(source.accountId) || source.sequence == null) {
    throw new Error("Source account and sequence are required to build a transaction.");
  }
  const account = new sdk.Account(source.accountId, String(source.sequence));
  const asset = new sdk.Asset(USDC_CODE, net.usdcIssuer);
  const builder = new sdk.TransactionBuilder(account, {
    fee: String(BASE_FEE_STROOPS),
    networkPassphrase: net.passphrase,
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
export function describeXdr(sdk, xdr, mode = "demo") {
  const tx = sdk.TransactionBuilder.fromXDR(xdr, networkConfig(mode).passphrase);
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
      "Account " + address + " does not exist on this Stellar network yet. " +
        "Fund it first (friendbot on testnet; real XLM on pubnet), then reconnect."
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

/** Connect and verify address + the mode's network. Throws plainly. */
export async function connectFreighter(api, mode = "demo") {
  const net = networkConfig(mode);
  if (!(await freighterInstalled(api))) {
    throw new Error(
      "No Freighter wallet was detected in this browser. On a phone, " +
        "use Albedo instead — it needs no install. On desktop, install " +
        "the Freighter extension, reload, and connect again."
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
  if (network.networkPassphrase !== net.passphrase) {
    throw new Error(
      "Freighter is on " + (network.network || "another network") +
        ", not " + net.label + ". Switch Freighter to " +
        (net.realMoney ? "Public (mainnet)" : "Testnet") +
        " and connect again. Nothing was signed."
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
export async function signWithFreighter(api, xdr, address, mode = "demo") {
  const net = networkConfig(mode);
  const network = await freighterNetwork(api);
  if (network.networkPassphrase !== net.passphrase) {
    throw new Error(
      "Freighter switched to " + (network.network || "another network") +
        " before signing. Switch back to " + net.label +
        " and try again. Nothing was signed."
    );
  }
  const result = await withTimeout(api.signTransaction(xdr, {
    networkPassphrase: net.passphrase,
    address,
  }), 180000, "Freighter signing timed out after 3 minutes. Nothing was submitted; try again when you can approve in the extension.");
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

/* ---------------- Albedo (mobile web wallet, no install) ----------------
 * `albedo` is the official @albedo-link/intent browser bundle, vendored
 * in docs/vendor/. It opens albedo.link in a popup/redirect where the
 * user approves with their own account. AgentPay never sees a secret key.
 * publicKey proves ownership; tx signing always re-prompts in Albedo. */

export async function connectAlbedo(albedo, mode = "demo") {
  const net = networkConfig(mode);
  if (!albedo || typeof albedo.publicKey !== "function") {
    throw new Error(
      "The Albedo wallet tools did not load. Check your connection, " +
      "reload the page, and tap Connect with Albedo again."
    );
  }
  let result;
  try {
    result = await withTimeout(
      albedo.publicKey({ token: "agentpay-" + Date.now() }),
      180000,
      "Albedo connection timed out after 3 minutes. Nothing was connected; tap Connect with Albedo and approve in the Albedo window."
    );
  } catch (e) {
    throw new Error(
      "Albedo connection not completed: " + (e.message || e) +
      ". Nothing was connected and nothing was signed. On your phone, " +
      "allow the Albedo window to open, sign in there, and approve."
    );
  }
  const address = result && result.pubkey;
  if (!isStellarAddress(address)) {
    throw new Error("Albedo did not return a valid Stellar address. Nothing was connected.");
  }
  // Albedo accounts are network-agnostic; the network is chosen per
  // signing request, so connect records the mode's network explicitly.
  return { address, network: net.label, networkPassphrase: net.passphrase, provider: "albedo" };
}

export async function signWithAlbedo(albedo, xdr, address, mode = "demo") {
  const net = networkConfig(mode);
  if (!albedo || typeof albedo.tx !== "function") {
    throw new Error("The Albedo wallet tools did not load. Reload and try again; nothing was signed.");
  }
  let result;
  try {
    result = await withTimeout(
      albedo.tx({
        xdr,
        pubkey: address,
        network: net.albedoNetwork,
        submit: false,
        description: "AgentPay " + (net.realMoney ? "Live x402" : "Demo") + " payment on " + net.label,
      }),
      180000,
      "Albedo signing timed out after 3 minutes. Nothing was submitted; try again when you can approve in Albedo."
    );
  } catch (e) {
    throw new Error(
      "Signing not completed in Albedo: " + (e.message || e) +
      ". You can reject in Albedo at any point — nothing was submitted and nothing settled."
    );
  }
  const signedXdr = result && (result.signed_envelope_xdr || result.signedTxXdr);
  if (!signedXdr) {
    throw new Error("Albedo returned no signed transaction. Nothing was submitted.");
  }
  return { signedXdr, signerAddress: address };
}
