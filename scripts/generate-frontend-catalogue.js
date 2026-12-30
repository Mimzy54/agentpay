'use strict';

/**
 * Regenerate the frontend embedded catalogue snapshot in docs/index.html
 * from backend/catalogue.js, the single source of truth.
 *
 *   node scripts/generate-frontend-catalogue.js          rewrite snapshot
 *   node scripts/generate-frontend-catalogue.js --check  fail on drift
 *
 * The snapshot is the offline fallback for GitHub Pages: when the backend
 * answers, the page loads GET /api/catalogue instead. Either way the data
 * is the same, and tests/catalogue.test.js enforces that.
 */

const fs = require('node:fs');
const path = require('node:path');
const { CATALOGUE, SCORE_WEIGHTS, toFrontendProvider } = require('../backend/catalogue');

const HTML_PATH = path.join(__dirname, '..', 'docs', 'index.html');
const BEGIN = '/* BEGIN GENERATED CATALOGUE — scripts/generate-frontend-catalogue.js from backend/catalogue.js; do not edit by hand */';
const END = '/* END GENERATED CATALOGUE */';

function snapshotBlock() {
  const weights = Object.fromEntries(
    Object.entries(SCORE_WEIGHTS).map(([k, v]) => [k, Math.round(v * 100)])
  );
  const providers = CATALOGUE.map(toFrontendProvider);
  return [
    BEGIN,
    `let WEIGHTS = ${JSON.stringify(weights)};`,
    `let PROVIDERS = ${JSON.stringify(providers, null, 2)};`,
    END,
  ].join('\n');
}

function extractBlock(html) {
  const start = html.indexOf(BEGIN);
  const end = html.indexOf(END);
  if (start === -1 || end === -1 || end < start) return null;
  return html.slice(start, end + END.length);
}

function main() {
  const html = fs.readFileSync(HTML_PATH, 'utf8');
  const current = extractBlock(html);
  if (!current) {
    console.error('Generated catalogue markers not found in docs/index.html');
    process.exit(1);
  }
  const next = snapshotBlock();
  if (process.argv.includes('--check')) {
    if (current !== next) {
      console.error('Frontend catalogue snapshot has drifted from backend/catalogue.js. Run: node scripts/generate-frontend-catalogue.js');
      process.exit(1);
    }
    console.log('Frontend catalogue snapshot matches backend/catalogue.js');
    return;
  }
  fs.writeFileSync(HTML_PATH, html.replace(current, next));
  console.log(`Wrote ${CATALOGUE.length} providers + weights into docs/index.html`);
}

if (require.main === module) main();

module.exports = { snapshotBlock, extractBlock, BEGIN, END };
