'use strict';

/**
 * AgentPay backend — Node.js built-ins only (node:http), no dependencies.
 *
 *   GET  /api/health            service, network and pinned-asset status
 *   POST /api/recommend         scored sample providers with reasoning
 *   POST /api/payments/approve  server-side spending-rule gate
 *   GET  /api/rules             current rules + today's reserved total
 *   PUT  /api/rules             validated partial rule update
 *   POST /api/ai                assistant turn (local engine; model phrases reply if AI_API_KEY set)
 *
 * Honest boundaries, by design:
 *  - Providers are labelled samples; there are no live provider integrations.
 *  - A passing payment is "approved-pending-wallet-signature", never
 *    settled. Signing happens in the user's wallet; no private keys here.
 *  - Rules and the daily reservation total live in memory and reset on
 *    restart. That is fine for a testnet demo and is not a production store.
 *  - There is no authentication. Do not expose PUT /api/rules on a public
 *    host without adding auth first (see README).
 */

const http = require('node:http');
const fs = require('node:fs');
const pathMod = require('node:path');
const { recommend } = require('./decision');
const { assist, AI_ENGINE_LABEL } = require('./assistant');
const { DEFAULT_RULES, validateRules, evaluatePayment } = require('./rules');

const USDC_ISSUER_TESTNET =
  'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
const MAX_BODY_BYTES = 64 * 1024;

function createState() {
  return {
    rules: { ...DEFAULT_RULES, approvedProviders: [] },
    // Amount approved-pending-signature today (UTC). Reserving at approval
    // time stops two individually-legal payments from jointly breaking the
    // daily limit while both wait for a wallet signature.
    reservedToday: 0,
    reservedDate: new Date().toISOString().slice(0, 10),
  };
}

function rollDay(state) {
  const today = new Date().toISOString().slice(0, 10);
  if (state.reservedDate !== today) {
    state.reservedDate = today;
    state.reservedToday = 0;
  }
}

function corsHeaders(req) {
  const configured = process.env.CORS_ORIGIN;
  return {
    'Access-Control-Allow-Origin': configured || '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function sendJson(req, res, status, body) {
  const payload = JSON.stringify(body, null, 2);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    ...corsHeaders(req),
  });
  res.end(payload);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Request body too large.'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('Request body must be valid JSON.'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function healthBody(state) {
  rollDay(state);
  return {
    status: 'ok',
    service: 'AgentPay backend',
    version: '1.0.0',
    network: 'stellar-testnet',
    horizonUrl:
      process.env.STELLAR_HORIZON_URL || 'https://horizon-testnet.stellar.org',
    asset: { code: 'USDC', issuer: USDC_ISSUER_TESTNET },
    sampleProviders: true,
    aiConfigured: Boolean(process.env.AI_API_KEY),
    reservedToday: state.reservedToday,
    timestamp: new Date().toISOString(),
  };
}

/**
 * POST /api/ai — the assistant turn.
 *
 * The recommendation always comes from the local parser + decision
 * engine, so prices, scores and eligibility can never be invented by a
 * language model. If AI_API_KEY is configured (backend environment
 * only, never the browser), the model is asked to phrase the reply
 * from the engine's evidence; if it fails, the engine's own words are
 * returned and labelled. With no key, the assistant still works and
 * says plainly that no AI model is configured. Nothing is faked.
 */
async function handleAi(req, res, body) {
  const request =
    (typeof body.request === 'string' && body.request.trim()) ||
    (typeof body.prompt === 'string' && body.prompt.trim()) ||
    (typeof body.message === 'string' && body.message.trim()) ||
    '';
  if (!request) {
    return sendJson(req, res, 400, {
      error: 'invalid_request',
      message: 'Send { "request": "what you need", "mode": "demo" }.',
    });
  }
  const mode = body.mode === 'live' ? 'live' : 'demo';
  const context =
    body.context && typeof body.context === 'object' ? body.context : null;
  const turn = assist({ request, mode, context });

  if (!process.env.AI_API_KEY) {
    return sendJson(req, res, 200, {
      ...turn,
      aiConfigured: false,
      text: turn.reply,
    });
  }

  const url = process.env.AI_API_URL || 'https://api.openai.com/v1/chat/completions';
  const model = process.env.AI_MODEL || 'gpt-4o-mini';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);
  try {
    const upstream = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.AI_API_KEY}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: 'system',
            content:
              'You phrase AgentPay assistant replies. Use ONLY the evidence JSON provided. ' +
              'Never invent providers, prices, reviews, scores or availability. Sample data ' +
              'must stay labelled sample. Keep it professional and concise.',
          },
          {
            role: 'user',
            content:
              `User request: ${request}\nMode: ${mode}\n` +
              `Decision-engine evidence: ${JSON.stringify({
                status: turn.status,
                parsed: turn.parsed,
                reply: turn.reply,
                recommended: turn.recommendation?.recommended || null,
              })}\nWrite the assistant reply from this evidence only.`,
          },
        ],
      }),
    });
    const data = await upstream.json().catch(() => null);
    const text = data?.choices?.[0]?.message?.content ?? data?.output_text ?? null;
    if (!upstream.ok || !text) {
      // Honest degradation: engine words, labelled, no pretend AI reply.
      return sendJson(req, res, 200, {
        ...turn,
        aiConfigured: true,
        aiError: `Configured AI provider returned HTTP ${upstream.status}; showing the decision engine reply instead.`,
        text: turn.reply,
      });
    }
    return sendJson(req, res, 200, {
      ...turn,
      engine: 'ai+local',
      engineLabel: AI_ENGINE_LABEL,
      aiConfigured: true,
      model,
      reply: text,
      text,
    });
  } catch (err) {
    return sendJson(req, res, 200, {
      ...turn,
      aiConfigured: true,
      aiError:
        err.name === 'AbortError'
          ? 'Configured AI provider did not answer within 30 seconds; showing the decision engine reply instead.'
          : 'Configured AI provider could not be reached; showing the decision engine reply instead.',
      text: turn.reply,
    });
  } finally {
    clearTimeout(timeout);
  }
}

function createServer(state = createState()) {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname.replace(/\/+$/, '') || '/';

    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, corsHeaders(req));
        return res.end();
      }

      if ((path === '/' || path === '/index.html') && req.method === 'GET') {
        // Serve the frontend same-origin so the page can call /api/*
        // without CORS or configuration when run locally (npm start).
        const file = pathMod.join(__dirname, '..', 'docs', 'index.html');
        try {
          const html = fs.readFileSync(file);
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': html.length });
          return res.end(html);
        } catch {
          return sendJson(req, res, 500, { error: 'frontend_missing', message: 'docs/index.html could not be read.' });
        }
      }

      if (path === '/stellar-pay.js' && req.method === 'GET') {
        // Shared payment module imported by the page (step 2).
        const file = pathMod.join(__dirname, '..', 'docs', 'stellar-pay.js');
        try {
          const js = fs.readFileSync(file);
          res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Content-Length': js.length });
          return res.end(js);
        } catch {
          return sendJson(req, res, 500, { error: 'module_missing', message: 'docs/stellar-pay.js could not be read.' });
        }
      }

      if ((path === '/vendor/stellar-sdk.min.js' || path === '/vendor/freighter-api.min.js') && req.method === 'GET') {
        // Vendored official wallet bundles (allowlist only).
        const file = pathMod.join(__dirname, '..', 'docs', path);
        try {
          const js = fs.readFileSync(file);
          res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Content-Length': js.length });
          return res.end(js);
        } catch {
          return sendJson(req, res, 500, { error: 'module_missing', message: path + ' could not be read.' });
        }
      }

      if (path === '/api/health' && req.method === 'GET') {
        return sendJson(req, res, 200, healthBody(state));
      }

      if (path === '/api/rules' && req.method === 'GET') {
        rollDay(state);
        return sendJson(req, res, 200, {
          rules: state.rules,
          reservedToday: state.reservedToday,
          remainingToday: Math.max(0, state.rules.dailyLimit - state.reservedToday),
          storage: 'in-memory; resets when the backend restarts',
        });
      }

      if (path === '/api/rules' && req.method === 'PUT') {
        const body = await readJsonBody(req);
        const { ok, errors, rules } = validateRules(body, state.rules);
        if (!ok) {
          return sendJson(req, res, 400, { error: 'invalid_rules', errors });
        }
        state.rules = rules;
        rollDay(state);
        return sendJson(req, res, 200, {
          rules: state.rules,
          reservedToday: state.reservedToday,
          remainingToday: Math.max(0, state.rules.dailyLimit - state.reservedToday),
        });
      }

      if (path === '/api/recommend' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const request = typeof body.request === 'string' ? body.request : '';
        const category =
          typeof body.category === 'string' && body.category.trim()
            ? body.category.trim()
            : null;
        let budget = null;
        if (body.budget !== undefined && body.budget !== null) {
          budget = Number(body.budget);
          if (!Number.isFinite(budget) || budget <= 0) {
            return sendJson(req, res, 400, {
              error: 'invalid_budget',
              message: 'budget must be a number greater than 0, or omitted.',
            });
          }
        }
        if (!request && !category) {
          return sendJson(req, res, 400, {
            error: 'invalid_request',
            message:
              'Send { "request": "what you need", "budget": 2, "category": "AI transcription" }. request or category is required.',
          });
        }
        return sendJson(req, res, 200, recommend({ request, budget, category }));
      }

      if (path === '/api/payments/approve' && req.method === 'POST') {
        const body = await readJsonBody(req);
        rollDay(state);

        // The server's own reservation total is the floor. A client may
        // report a higher spentToday (for example from its own history),
        // but it cannot report a lower one to talk past the daily limit.
        const clientSpent = Number(body.spentToday);
        const spentToday = Math.max(
          state.reservedToday,
          Number.isFinite(clientSpent) && clientSpent > 0 ? clientSpent : 0
        );

        const decision = evaluatePayment(
          {
            amount: body.amount,
            provider: body.provider ?? body.providerName,
            providerId: body.providerId,
            userApproved:
              body.userApproved === true ||
              body.approvedByUser === true ||
              body.approvalConfirmed === true,
            spentToday,
          },
          state.rules
        );

        if (decision.allowed) {
          state.reservedToday =
            Math.round((state.reservedToday + decision.amount) * 1e7) / 1e7;
          decision.reservedToday = state.reservedToday;
        }

        return sendJson(req, res, decision.allowed ? 200 : 403, decision);
      }

      if (path === '/api/ai' && req.method === 'POST') {
        const body = await readJsonBody(req);
        return await handleAi(req, res, body);
      }

      const knownPaths = [
        '/',
        '/api/health',
        '/api/rules',
        '/api/recommend',
        '/api/payments/approve',
        '/api/ai',
      ];
      if (knownPaths.includes(path)) {
        return sendJson(req, res, 405, {
          error: 'method_not_allowed',
          message: `${req.method} is not supported for ${path}.`,
        });
      }
      return sendJson(req, res, 404, {
        error: 'not_found',
        message: `No route for ${req.method} ${path}.`,
      });
    } catch (err) {
      return sendJson(req, res, err.status || 500, {
        error: err.status ? 'bad_request' : 'internal_error',
        message: err.status ? err.message : 'Something failed on the server. Check the backend logs.',
      });
    }
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 8787;
  const host = process.env.HOST || '0.0.0.0';
  createServer().listen(port, host, () => {
    console.log(`AgentPay running at http://${host}:${port} (frontend + /api/*)`);
    console.log('Stellar testnet · sample providers · approved = pending wallet signature, never settled');
    if (!process.env.AI_API_KEY) {
      console.log('AI model not configured: assistant uses the labelled local decision engine.');
    }
  });
}

module.exports = { createServer, createState, USDC_ISSUER_TESTNET };
