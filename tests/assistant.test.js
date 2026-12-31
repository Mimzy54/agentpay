'use strict';

/* Assignment 2 step 3: assistant parsing, clarification, trust answer,
   Demo/Live separation, and /api/ai with mocked + missing AI keys. */

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const {
  parseRequest,
  parseConstraints,
  assist,
  trustExplanation,
} = require('../backend/assistant');
const { createServer } = require('../backend/server');

async function withServer(fn) {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await fn(base); } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}
const postAi = (base, body) => fetch(base + '/api/ai', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

test('parser reads category, budget in several forms, and constraints', () => {
  const a = parseRequest(
    'Transcribe my Igbo audio with timestamps, urgent, maximum budget is $2.'
  );
  assert.equal(a.category, 'AI transcription');
  assert.equal(a.budget, 2);
  assert.equal(a.constraints.needsTimestamps, true);
  assert.equal(a.constraints.language, 'igbo');
  assert.equal(a.constraints.maxTurnaroundMinutes, 15);

  assert.equal(parseRequest('I need image generation, budget 1.50 dollars').budget, 1.5);
  assert.equal(parseRequest('Writing help, up to 3 USDC').budget, 3);
  assert.equal(parseRequest('Data cleaning under $5').category, 'Data processing');
  assert.deepEqual(parseConstraints('within 2 hours please'), {
    maxTurnaroundMinutes: 120,
  });
});

test('missing budget or category asks instead of guessing', () => {
  const noBudget = assist({ request: 'Find a transcription service for my audio' });
  assert.equal(noBudget.status, 'needs_clarification');
  assert.match(noBudget.reply, /maximum budget/);
  assert.equal(noBudget.recommendation, null);

  const noCategory = assist({ request: 'I have $2 to spend on something' });
  assert.equal(noCategory.status, 'needs_clarification');
  assert.match(noCategory.reply, /What kind of service/);
});

test('constraints are honoured openly: too-slow providers cannot win', () => {
  const turn = assist({
    request: 'Transcription with timestamps within 15 minutes, budget $2',
  });
  assert.equal(turn.status, 'recommendation');
  assert.equal(turn.recommendation.recommended.id, 'clearscript');
  const slow = turn.recommendation.providers.find((p) => p.id === 'budgetwords');
  assert.equal(slow.eligible, false);
  assert.ok(slow.disadvantages.some((d) => /Too slow/.test(d)));
});

test('trust answer is built from evidence and states the sample limit', () => {
  const turn = assist({
    request: 'Find a transcription service. My maximum budget is $2.',
  });
  const answer = trustExplanation(turn.recommendation);
  assert.match(answer, /published weights/);
  assert.match(answer, /Verbatim Audio \(sample\)/);
  assert.match(answer, /disadvantages are stated/);
  assert.match(answer, /sample/);
  const viaAssist = assist({
    request: 'Why should I trust this recommendation?',
    context: { recommendation: turn.recommendation },
  });
  assert.equal(viaAssist.status, 'trust_explanation');
  assert.equal(viaAssist.reply, answer);
});

test('live mode without verified discovery blocks sample recommendations plainly', () => {
  const turn = assist({
    request: 'Find a transcription service. My maximum budget is $2.',
    mode: 'live',
  });
  assert.equal(turn.status, 'live_blocked');
  assert.match(turn.reply, /discovery could not be verified/i);
  assert.equal(turn.recommendation, null);
});

test('/api/ai with mocked AI endpoint phrases reply, engine keeps the numbers', async () => {
  let seenAuth = null;
  let seenBody = null;
  const stub = http.createServer((req, res) => {
    seenAuth = req.headers.authorization;
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      seenBody = JSON.parse(Buffer.concat(chunks).toString());
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        choices: [{ message: { content: 'ClearScript Sample at $1.25 fits your $2 budget. Sample data.' } }],
      }));
    });
  });
  await new Promise((resolve) => stub.listen(0, '127.0.0.1', resolve));
  const saved = { ...process.env };
  process.env.AI_API_KEY = 'test-key-not-real';
  process.env.AI_API_URL = `http://127.0.0.1:${stub.address().port}/v1/chat/completions`;
  process.env.AI_MODEL = 'stub-model';
  try {
    await withServer(async (base) => {
      const res = await postAi(base, {
        request: 'Find a transcription service. My maximum budget is $2.',
        mode: 'demo',
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.engine, 'ai+local');
      assert.equal(body.aiConfigured, true);
      assert.match(body.reply, /ClearScript Sample/);
      // Numbers still come from the decision engine, not the model.
      assert.equal(body.recommendation.recommended.price, 1.25);
      assert.equal(seenAuth, 'Bearer test-key-not-real');
      assert.equal(seenBody.model, 'stub-model');
      assert.match(seenBody.messages[0].content, /Never invent/);
      assert.ok(!JSON.stringify(body).includes('test-key-not-real'),
        'key must never reach the browser');
    });
  } finally {
    for (const k of ['AI_API_KEY', 'AI_API_URL', 'AI_MODEL']) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    await new Promise((resolve) => stub.close(resolve));
  }
});

test('/api/ai upstream failure degrades honestly to engine words', async () => {
  const saved = process.env.AI_API_KEY;
  process.env.AI_API_KEY = 'test-key-not-real';
  process.env.AI_API_URL = 'http://127.0.0.1:1/v1/chat/completions';
  try {
    await withServer(async (base) => {
      const body = await (await postAi(base, {
        request: 'Find a transcription service. My maximum budget is $2.',
      })).json();
      assert.equal(body.engine, 'local');
      assert.match(body.aiError, /decision engine reply/);
      assert.equal(body.recommendation.recommended.name, 'ClearScript Sample');
    });
  } finally {
    if (saved === undefined) delete process.env.AI_API_KEY;
    else process.env.AI_API_KEY = saved;
    delete process.env.AI_API_URL;
  }
});

test('page wires assistant to /api/ai with engine label and clarification', async () => {
  await withServer(async (base) => {
    const html = await (await fetch(base + '/')).text();
    for (const needle of ['/api/ai', 'enginePill', 'needs_clarification',
      'AI model not configured', 'Why should I trust this recommendation?',
      'pendingRequest']) {
      assert.ok(html.includes(needle), `page must contain: ${needle}`);
    }
  });
});

test('model reply extraction: JSON echo becomes its message, never raw JSON', () => {
  const { extractModelReplyText } = require('../backend/server');
  assert.equal(
    extractModelReplyText(JSON.stringify({
      message: 'ClearScript Sample at $1.25 fits your $2 budget.',
      recommended: { name: 'ClearScript Sample', price: 1.25 },
    })),
    'ClearScript Sample at $1.25 fits your $2 budget.'
  );
  assert.equal(
    extractModelReplyText('```json\n{"reply":"Fenced answer."}\n```'),
    'Fenced answer.'
  );
  assert.equal(extractModelReplyText('Plain prose answer.'), 'Plain prose answer.');
  // Structured but message-less, and empty replies, are unusable: the
  // caller must fall back to the decision engine's own words.
  assert.equal(extractModelReplyText('{"recommended":{"name":"X"}}'), null);
  assert.equal(extractModelReplyText(''), null);
  assert.equal(extractModelReplyText(null), null);
});

test('/api/ai unwraps a JSON-echo model reply and rules report aiConfigured', async () => {
  const stub = http.createServer((req, res) => {
    req.on('data', () => {});
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({
          message: 'ClearScript Sample at $1.25 is inside your $2 budget (sample data).',
          recommended: { name: 'ClearScript Sample', price: 1.25 },
        }) } }],
      }));
    });
  });
  await new Promise((resolve) => stub.listen(0, '127.0.0.1', resolve));
  const saved = { ...process.env };
  process.env.AI_API_KEY = 'test-key-not-real';
  process.env.AI_API_URL = `http://127.0.0.1:${stub.address().port}/v1/chat/completions`;
  process.env.AI_MODEL = 'stub-model';
  try {
    await withServer(async (base) => {
      const body = await (await postAi(base, {
        request: 'Find a transcription service. My maximum budget is $2.',
        mode: 'demo',
      })).json();
      assert.equal(body.engine, 'ai+local');
      assert.equal(body.reply,
        'ClearScript Sample at $1.25 is inside your $2 budget (sample data).');
      assert.ok(!body.reply.trim().startsWith('{'), 'chat must never show raw JSON');
      // The page learns the configuration on load, before any chat turn.
      const rules = await (await fetch(base + '/api/rules')).json();
      assert.equal(rules.aiConfigured, true);
      const health = await (await fetch(base + '/api/health')).json();
      assert.equal(health.aiConfigured, true);
    });
  } finally {
    for (const k of ['AI_API_KEY', 'AI_API_URL', 'AI_MODEL']) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    await new Promise((resolve) => stub.close(resolve));
  }
});

test('page checks assistant configuration on load instead of assuming none', async () => {
  await withServer(async (base) => {
    const html = await (await fetch(base + '/')).text();
    for (const needle of ['loadBackendHealth', '"/api/health"', 'aiKnown',
      'Checking assistant configuration…',
      'AI model + local decision engine']) {
      assert.ok(html.includes(needle), `page must contain: ${needle}`);
    }
    // The static first paint must not claim the model is unconfigured
    // before the backend has been asked.
    assert.ok(!html.includes('id="enginePill">Local decision engine — AI model not configured'));
    assert.ok(!html.includes('id="dashEnginePill">Local decision engine — AI model not configured'));
  });
});
