'use strict';

/**
 * Shared Vercel handler for every AgentPay API entry point.
 *
 * Why several entry files exist: in a plain-Node Vercel project (no
 * Next.js), api/[...path].js only matches ONE path segment, so
 * /api/health worked but /api/payments/approve returned a Vercel 404.
 * Explicit entries (api/payments/approve.js, api/payments/release.js)
 * guarantee those two-segment routes exist; all entries delegate to the
 * exact same backend handler as the local server, so spending-rule
 * enforcement and honest labelling are identical everywhere.
 *
 * State consistency, honestly: rules, reservations, idempotency records
 * and rate-limit counters live in memory. The singleton below is kept on
 * globalThis so entries sharing one warm process share one state. Vercel
 * may still run different entry points in different instances, and any
 * instance resets on cold start — so a reservation made through one
 * instance may be unknown to another, and rule changes may not be seen
 * by every instance. That is acceptable for this Stellar testnet demo
 * with sample providers and is stated in the health endpoint; a
 * production deployment needs a persistent store. Approval here is
 * never settlement: it means "approved-pending-wallet-signature", and
 * signing stays in the user's own Freighter wallet.
 */

const { createHandler, createState } = require('../backend/server');

if (!globalThis.__agentpayState) {
  globalThis.__agentpayState = createState();
}

module.exports = createHandler(globalThis.__agentpayState, {
  // Vercel terminates TLS and sets X-Forwarded-For itself, so rate
  // limiting can trust it here (unlike a directly exposed local server).
  trustProxy: true,
});
