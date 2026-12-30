'use strict';
// Single-segment API routes (health, rules, recommend, ai) on Vercel.
// Two-segment payment routes have explicit entries under api/payments/
// because a plain-Node catch-all matches only one segment. Everything
// delegates to the shared handler in api/_handler.js.
module.exports = require('./_handler');
