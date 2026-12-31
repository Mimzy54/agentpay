'use strict';

const { CATALOGUE } = require('./catalogue');
const { LIVE_PROVIDER_NAMES } = require('./live');

/**
 * AgentPay spending rules — the server-side gate.
 *
 * The frontend checks these rules so a person gets a fast answer. This file
 * checks them again on the server, because a browser check is a courtesy,
 * not a control: anyone can edit a page, and an agent must not be able to
 * talk its way past a limit the owner set.
 *
 * A passing payment is NEVER "settled" here. The best this layer can say is
 * "approved-pending-wallet-signature": the rules allow it, and a human still
 * signs in their own wallet (Freighter). No private keys touch this code.
 */

const DEFAULT_RULES = Object.freeze({
  maxPerTransaction: 2,
  dailyLimit: 10,
  // Approved by default: the sample catalogue minus the two listings the
  // page marks not approved (ClearVoice Studio, ScoutAPI), plus the
  // configured Live x402 providers (ASM discovery) — configuring that
  // discovery source is the operator's approval of those named services.
  // Removing a name via global rules blocks it again. Empty list remains
  // the explicit "restriction off" state a user can save.
  approvedProviders: [
    ...CATALOGUE.filter((p) => p.approved).map((p) => p.name),
    ...LIVE_PROVIDER_NAMES,
  ],
  approvalRequired: true,
  autoPayEnabled: false,
  currency: 'USDC',
  network: 'stellar-testnet',
});

/** Accept the shorter field names the static frontend uses, store one shape. */
const FIELD_ALIASES = {
  max: 'maxPerTransaction',
  maxPerPayment: 'maxPerTransaction',
  perTransactionMax: 'maxPerTransaction',
  daily: 'dailyLimit',
  approved: 'approvedProviders',
  approval: 'approvalRequired',
  auto: 'autoPayEnabled',
  autoPay: 'autoPayEnabled',
};

const KNOWN_FIELDS = new Set([
  ...Object.keys(DEFAULT_RULES),
  ...Object.keys(FIELD_ALIASES),
]);

function money(n) {
  const v = Number(n);
  // Live x402 prices are sub-cent (0.001 USDC); $0.00 would be a lie.
  return '$' + (Math.abs(v) < 0.01 && v !== 0
    ? v.toFixed(7).replace(/0+$/, '').replace(/\.$/, '')
    : v.toFixed(2));
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * validateRules(input, base) -> { ok, errors, rules }
 * Partial updates merge over `base`; unknown fields are rejected so a typo
 * cannot silently leave a limit unchanged while looking saved.
 */
function validateRules(input, base = DEFAULT_RULES) {
  const errors = [];

  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: ['Rules must be a JSON object.'], rules: null };
  }

  const normalised = {};
  for (const [key, value] of Object.entries(input)) {
    if (!KNOWN_FIELDS.has(key)) {
      errors.push(`Unknown rules field: "${key}".`);
      continue;
    }
    normalised[FIELD_ALIASES[key] || key] = value;
  }

  const rules = { ...base, ...normalised };

  // approvedProviders may arrive as a comma-separated string from the page.
  if (typeof rules.approvedProviders === 'string') {
    rules.approvedProviders = rules.approvedProviders
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }

  if (!isFiniteNumber(rules.maxPerTransaction) || rules.maxPerTransaction <= 0) {
    errors.push('maxPerTransaction must be a number greater than 0.');
  } else if (rules.maxPerTransaction > 1000000) {
    errors.push('maxPerTransaction must not exceed 1000000.');
  }
  if (!isFiniteNumber(rules.dailyLimit) || rules.dailyLimit <= 0) {
    errors.push('dailyLimit must be a number greater than 0.');
  } else if (rules.dailyLimit > 1000000) {
    errors.push('dailyLimit must not exceed 1000000.');
  }
  if (
    isFiniteNumber(rules.maxPerTransaction) &&
    isFiniteNumber(rules.dailyLimit) &&
    rules.maxPerTransaction > rules.dailyLimit
  ) {
    errors.push(
      'maxPerTransaction cannot exceed dailyLimit; a single payment could never fit the day.'
    );
  }
  if (
    !Array.isArray(rules.approvedProviders) ||
    rules.approvedProviders.some((p) => typeof p !== 'string' || !p.trim())
  ) {
    errors.push(
      'approvedProviders must be an array of provider names (empty means all sample providers).'
    );
  } else if (
    rules.approvedProviders.length > 100 ||
    rules.approvedProviders.some((p) => p.trim().length > 120)
  ) {
    errors.push('approvedProviders must list at most 100 names of at most 120 characters each.');
  } else {
    rules.approvedProviders = rules.approvedProviders.map((p) => p.trim());
  }
  if (typeof rules.approvalRequired !== 'boolean') {
    errors.push('approvalRequired must be true or false.');
  }
  if (typeof rules.autoPayEnabled !== 'boolean') {
    errors.push('autoPayEnabled must be true or false.');
  }
  if (rules.currency !== 'USDC') {
    errors.push('currency must be "USDC".');
  }
  if (rules.network !== 'stellar-testnet') {
    errors.push('network must be "stellar-testnet" for the Demo/global rule set; Live pubnet payments use the same limits and approval rules.');
  }

  return errors.length
    ? { ok: false, errors, rules: null }
    : { ok: true, errors: [], rules };
}

function blocked(rule, ruleLabel, reason, details = {}) {
  return {
    status: 'blocked',
    allowed: false,
    settled: false,
    rule,
    ruleLabel,
    reason,
    ...details,
  };
}

/**
 * evaluatePayment({ amount, provider, providerId, userApproved, spentToday }, rules)
 *
 * Rule order is deliberate and stable, so the rule named in a refusal is the
 * first one that fired: per-transaction max, daily limit, approved
 * providers, then approval / auto-pay opt-in.
 */
function evaluatePayment(payment = {}, rules = DEFAULT_RULES) {
  const amount = Number(payment.amount);
  const provider = String(payment.provider || payment.providerName || '').trim();
  const providerId = String(payment.providerId || '').trim();
  const userApproved = payment.userApproved === true;
  const spentToday = isFiniteNumber(Number(payment.spentToday))
    ? Number(payment.spentToday)
    : 0;

  if (!Number.isFinite(amount) || amount <= 0) {
    return blocked(
      'invalid_amount',
      'Valid amount',
      'Amount must be a number greater than 0.',
      { amount: payment.amount ?? null, provider: provider || null,
        permittedAmount: Math.min(rules.maxPerTransaction,
          Math.max(0, rules.dailyLimit - spentToday)),
        nextAction: 'Enter an amount greater than $0, no more than the permitted amount shown, then try again.' }
    );
  }
  if (!provider && !providerId) {
    return blocked(
      'provider_required',
      'Provider required',
      'Name the provider being paid; anonymous payments are not approved.',
      { amount,
        permittedAmount: Math.min(rules.maxPerTransaction,
          Math.max(0, rules.dailyLimit - spentToday)),
        nextAction: 'Choose a named provider, then try again. AgentPay does not approve anonymous payments.' }
    );
  }

  const providerLabel = provider || providerId;

  if (amount > rules.maxPerTransaction) {
    return blocked(
      'per_transaction_max',
      `Per-payment maximum ${money(rules.maxPerTransaction)}`,
      `${money(amount)} is over your per-payment maximum of ${money(rules.maxPerTransaction)}.`,
      {
        amount,
        provider: providerLabel,
        limit: rules.maxPerTransaction,
        permittedAmount: Math.min(rules.maxPerTransaction,
          Math.max(0, rules.dailyLimit - spentToday)),
        nextAction: `Lower this payment to ${money(Math.min(rules.maxPerTransaction, Math.max(0, rules.dailyLimit - spentToday)))} or less, or raise your maximum individual payment in Spending Rules and save it to the backend before trying again.`,
        currency: rules.currency,
      }
    );
  }

  if (spentToday + amount > rules.dailyLimit) {
    return blocked(
      'daily_limit',
      `Daily limit ${money(rules.dailyLimit)}`,
      `${money(spentToday)} already spent or reserved today; ${money(amount)} more breaks your ${money(rules.dailyLimit)} daily limit.`,
      {
        amount,
        provider: providerLabel,
        spentToday,
        limit: rules.dailyLimit,
        remainingToday: Math.max(0, rules.dailyLimit - spentToday),
        permittedAmount: Math.min(rules.maxPerTransaction,
          Math.max(0, rules.dailyLimit - spentToday)),
        nextAction: `Lower this payment to ${money(Math.min(rules.maxPerTransaction, Math.max(0, rules.dailyLimit - spentToday)))} or less, wait until tomorrow, or raise your daily spending limit in Spending Rules and save it to the backend before trying again.`,
        currency: rules.currency,
      }
    );
  }

  if (rules.approvedProviders.length > 0) {
    const approved = rules.approvedProviders.some(
      (name) =>
        name.toLowerCase() === provider.toLowerCase() ||
        (providerId && name.toLowerCase() === providerId.toLowerCase())
    );
    if (!approved) {
      return blocked(
        'approved_providers',
        'Approved providers list',
        `${providerLabel} is not on your approved providers list (${rules.approvedProviders.join(', ')}).`,
        {
          amount,
          provider: providerLabel,
          approvedProviders: [...rules.approvedProviders],
          permittedAmount: 0,
          nextAction: `Choose an approved provider, or tick ${providerLabel} in Approved provider restrictions in Spending Rules and save it to the backend before trying again.`,
          currency: rules.currency,
        }
      );
    }
  }

  // Approval gate. Two separate switches, both default to the safe side:
  //  - approvalRequired: a human must approve this payment, every time.
  //  - autoPayEnabled: only if the owner opted in AND approval is not
  //    required may a payment proceed without a fresh human approval.
  // Either way the wallet signature is still ahead; nothing settles here.
  if (!userApproved) {
    if (rules.approvalRequired) {
      return blocked(
        'approval_required',
        'Approval required for every payment',
        'Your rules require your approval for every payment, and this payment has not been approved by you yet.',
        { amount, provider: providerLabel, permittedAmount: amount,
          nextAction: 'Approve this exact payment yourself, then sign it in your wallet. The amount is within your limits; only your approval is missing.',
          currency: rules.currency }
      );
    }
    if (!rules.autoPayEnabled) {
      return blocked(
        'auto_pay_not_enabled',
        'Automatic payment not enabled',
        'Automatic payment is off (it is opt-in and off by default), so this payment needs your explicit approval.',
        { amount, provider: providerLabel, permittedAmount: amount,
          nextAction: 'Approve this exact payment yourself and sign it in your wallet, or turn on automatic payment in Spending Rules (which turns approval-required off) and save it to the backend. Wallet signature is still required in this build.',
          currency: rules.currency }
      );
    }
  }

  return {
    status: 'approved-pending-wallet-signature',
    allowed: true,
    settled: false,
    rule: null,
    reason: payment.mode === 'live'
      ? 'All spending rules pass. This is not a settled payment: sign the exact x402 payment in your wallet on Stellar pubnet, and treat it as settled only after the facilitator/Horizon confirms it.'
      : 'All spending rules pass. This is not a settled payment: sign in your wallet on Stellar testnet, and treat it as settled only after Horizon confirms the transaction.',
    amount,
    provider: providerLabel,
    currency: rules.currency,
    network: payment.mode === 'live' ? 'stellar:pubnet' : rules.network,
    approvalMode: userApproved ? 'user-approved' : 'auto-pay-opt-in',
    spentToday,
    remainingTodayAfter: Math.max(0, rules.dailyLimit - spentToday - amount),
    nextStep: payment.mode === 'live'
      ? 'Open your wallet (Albedo on mobile or Freighter on desktop), review the exact amount, USDC contract and payTo on Stellar pubnet, then sign or reject there.'
      : 'Open your wallet (Albedo on mobile or Freighter on desktop), review the amount, asset (USDC, issuer pinned in README) and recipient on Stellar testnet, then sign or reject there.',
  };
}

module.exports = { DEFAULT_RULES, validateRules, evaluatePayment };
