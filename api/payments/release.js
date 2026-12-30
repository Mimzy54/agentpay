'use strict';
// Explicit two-segment entry: plain-Node Vercel catch-alls match only
// one segment, so /api/payments/release needs its own file. All logic
// lives in the shared handler; see api/_handler.js for state limits.
module.exports = require('../_handler');
