'use strict';

/**
 * Vercel Node serverless entry point for the AgentPay backend.
 *
 * Every /api/* route (health, rules, recommend, payments/approve,
 * payments/release, ai) is served by the exact same handler as the local
 * server — backend/server.js createHandler — so behaviour, spending-rule
 * enforcement and honest labelling are identical in both places.
 *
 * Honest serverless limits: state (rules, reservations, idempotency
 * records, rate-limit counters) lives in this module's memory. It
 * survives while the function instance stays warm and resets on cold
 * start or redeploy. That is fine for a Stellar testnet demo with sample
 * providers; it is not a production store, and the health endpoint says
 * so. No payment is ever settled here: approval means
 * "approved-pending-wallet-signature", and signing stays in the user's
 * own Freighter wallet.
 *
 * Environment (set in Vercel project settings, never committed):
 *   ADMIN_TOKEN   long random value; without it rule changes fail closed
 *   CORS_ORIGIN   comma-separated frontend origins (default allowlist
 *                 already includes the GitHub Pages deployment)
 *   AI_API_KEY    optional; without it the assistant uses the labelled
 *                 local decision engine — no fake AI, no spend
 */

const { createHandler, createState } = require('../backend/server');

// One shared state per warm instance, mirroring the local server process.
const handler = createHandler(createState(), {
  // Vercel terminates TLS and sets X-Forwarded-For itself, so rate
  // limiting can trust it here (unlike a directly exposed local server).
  trustProxy: true,
});

module.exports = handler;
