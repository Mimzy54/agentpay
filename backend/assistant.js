'use strict';

/**
 * AgentPay assistant — transparent local parser + decision engine.
 *
 * This module is NOT a language model and never pretends to be one. It
 * reads the service category, budget and stated constraints out of the
 * user's words with plain rules, asks a clarifying question instead of
 * guessing when the category or budget is missing, and hands the result
 * to the decision engine (backend/decision.js), which does the scoring.
 *
 * When a real AI model is configured on the backend (AI_API_KEY), the
 * server may use it to help phrase the reply — but the recommendation,
 * prices and scores always come from the decision engine and its
 * labelled sample catalogue, never from the model's imagination.
 */

const { recommend, inferCategory } = require('./decision');
const { recommendLive } = require('./live');

const LOCAL_ENGINE_LABEL =
  'Local decision engine — AI model not configured';
const AI_ENGINE_LABEL = 'AI model + local decision engine';

const LANGUAGES = [
  'igbo', 'yoruba', 'hausa', 'spanish', 'french', 'portuguese', 'arabic',
  'hindi', 'mandarin', 'chinese', 'german', 'italian', 'japanese', 'korean',
  'pidgin', 'english',
];

/** Budget in the many ways people actually write it. */
function parseBudgetDetailed(text) {
  const s = String(text || '');
  const patterns = [
    /\$\s?(\d+(?:\.\d{1,2})?)/,
    /(\d+(?:\.\d{1,2})?)\s*(?:dollars?|usd|usdc)\b/i,
    /(?:budget|max(?:imum)?|under|up to|no more than|at most|spend)\D{0,16}?(\d+(?:\.\d{1,2})?)/i,
  ];
  for (const pattern of patterns) {
    const match = s.match(pattern);
    if (match) {
      const value = Number(match[1]);
      if (Number.isFinite(value) && value > 0) return value;
    }
  }
  return null;
}

/** Constraints the user actually stated — nothing inferred beyond words. */
function parseConstraints(text) {
  const s = String(text || '').toLowerCase();
  const constraints = {};

  const within = s.match(
    /(?:within|in under|under|less than|no more than)\s+(\d+(?:\.\d+)?)\s*(minutes?|mins?|hours?|hrs?)\b/
  );
  if (within) {
    const n = Number(within[1]);
    constraints.maxTurnaroundMinutes = /hour|hr/.test(within[2]) ? n * 60 : n;
  } else if (/\b(urgent|urgently|asap|as soon as possible|right away|immediately)\b/.test(s)) {
    constraints.maxTurnaroundMinutes = 15;
    constraints.urgent = true;
  } else if (/\b(fast|quick|quickly)\b/.test(s)) {
    constraints.maxTurnaroundMinutes = 30;
  }

  if (/\b(timestamps?|time ?codes?)\b/.test(s)) constraints.needsTimestamps = true;
  if (/\bspeaker (?:labels?|names?|diar\w*)\b/.test(s)) constraints.needsSpeakerLabels = true;
  if (/\bhuman review\b/.test(s)) constraints.needsHumanReview = true;
  if (/\bcommercial (?:licen[cs]e|use)\b/.test(s)) constraints.needsCommercialLicence = true;
  if (/\bmultilingual\b/.test(s)) constraints.language = 'multilingual';
  for (const language of LANGUAGES) {
    if (new RegExp(`\\b${language}\\b`).test(s)) {
      constraints.language = language;
      break;
    }
  }
  return constraints;
}

function parseRequest(text) {
  const request = String(text || '').trim();
  return {
    request,
    category: inferCategory(request),
    budget: parseBudgetDetailed(request),
    constraints: parseConstraints(request),
  };
}

function describeConstraints(constraints) {
  const notes = [];
  if (constraints.maxTurnaroundMinutes) {
    notes.push(
      constraints.maxTurnaroundMinutes >= 60
        ? `turnaround within ${constraints.maxTurnaroundMinutes / 60} hour(s)`
        : `turnaround within ${constraints.maxTurnaroundMinutes} minutes`
    );
  }
  if (constraints.needsTimestamps) notes.push('timestamps required');
  if (constraints.needsSpeakerLabels) notes.push('speaker labels required');
  if (constraints.needsHumanReview) notes.push('human review required');
  if (constraints.needsCommercialLicence) notes.push('commercial licence required');
  if (constraints.language) notes.push(`${constraints.language} language`);
  return notes;
}

function isTrustQuestion(text) {
  return /why should i trust|can i trust|why trust|trust this|is this (?:recommendation )?(?:reliable|honest)/i.test(
    String(text || '')
  );
}

/**
 * Answer "Why should I trust this recommendation?" from the evidence the
 * decision engine actually produced — weights, scores, disadvantages,
 * risk and the sample-data limit. No new claims are invented here.
 */
function trustExplanation(recommendation) {
  const best = recommendation && recommendation.recommended;
  if (!best) {
    return (
      'There is no recommendation to trust yet, and that is deliberate: ' +
      'AgentPay would rather recommend nothing than overspend your budget ' +
      'or dress a sample listing up as a real provider. Give me a service ' +
      'and a maximum budget and I will show the full working.'
    );
  }
  const runner = (recommendation.providers || []).find((p) => p.id !== best.id);
  const parts = [
    `Because the working is shown, not hidden. ${best.name} scored ${best.score}/100 ` +
      'on published weights (price value 30%, quality 25%, reliability 20%, ' +
      'availability 15%, fit 10%), applied identically to every provider in the table.',
  ];
  if (runner) {
    parts.push(
      `The next option, ${runner.name}, scored ${runner.score}/100 at $${runner.price.toFixed(2)}` +
        (runner.eligible
          ? ', so you can see exactly what you would gain and lose by choosing it instead.'
          : ', and it was not eligible for this request, which is why it stayed visible but was not recommended.')
    );
  }
  parts.push(
    `The disadvantages are stated, not buried: ${best.disadvantages.join(' ')} Risk: ${best.risk}`
  );
  parts.push(
    `Evidence: ${best.evidence.source}. ${best.evidence.note} ` +
      'Payment approval is checked again on the backend against your spending rules, ' +
      'and nothing settles without your wallet signature. Trust the method and the ' +
      'checkable proof; do not trust the sample scores as a real provider\u2019s record.'
  );
  return parts.join(' ');
}

/**
 * assist({ request, mode, context })
 * -> structured assistant turn. Status is one of:
 *    needs_clarification | recommendation | no_match | live_blocked |
 *    trust_explanation
 */
function assist({ request = '', mode = 'demo', context = null, liveCatalogue = null } = {}) {
  const text = String(request || '').trim();

  if (isTrustQuestion(text)) {
    const previous =
      context && typeof context === 'object' ? context.recommendation : null;
    return {
      status: 'trust_explanation',
      engine: 'local',
      engineLabel: LOCAL_ENGINE_LABEL,
      reply: trustExplanation(previous),
      parsed: parseRequest(text),
      recommendation: previous || null,
    };
  }

  if (mode === 'live') {
    const parsedLive = parseRequest(text);
    if (!liveCatalogue || !liveCatalogue.providers || !liveCatalogue.providers.length) {
      return {
        status: 'live_blocked',
        engine: 'local',
        engineLabel: LOCAL_ENGINE_LABEL,
        reply:
          'Live discovery could not be verified just now, so I will not ' +
          'recommend sample providers as real or invent live prices. ' +
          ((liveCatalogue && liveCatalogue.error) || 'Try again in a moment, or switch to Demo mode for the labelled sample catalogue on Stellar testnet.'),
        parsed: parsedLive,
        recommendation: null,
      };
    }
    const recommendation = recommendLive(liveCatalogue, {
      request: text,
      budget: parsedLive.budget,
    });
    const budgetNote = parsedLive.budget === null
      ? ' You did not state a budget, so judge the real per-call price yourself; your spending rules and wallet signature still gate any payment.'
      : '';
    return {
      status: recommendation.recommended ? 'recommendation' : 'no_match',
      engine: 'local',
      engineLabel: LOCAL_ENGINE_LABEL,
      reply: recommendation.explanation + budgetNote,
      parsed: parsedLive,
      recommendation,
    };
  }

  const parsed = parseRequest(text);
  const questions = [];
  if (!parsed.category) {
    questions.push(
      'What kind of service do you need — transcription, image generation, ' +
        'video generation, AI writing, data processing, or a developer API?'
    );
  }
  if (parsed.budget === null) {
    questions.push(
      'What is your maximum budget in USDC? I will not guess a budget, ' +
        'because the recommendation and the spending-rule check both depend on it.'
    );
  }
  if (questions.length) {
    return {
      status: 'needs_clarification',
      engine: 'local',
      engineLabel: LOCAL_ENGINE_LABEL,
      reply:
        'I need one thing before I compare providers, rather than guessing. ' +
        questions.join(' '),
      questions,
      parsed,
      recommendation: null,
    };
  }

  const recommendation = recommend({
    request: text,
    budget: parsed.budget,
    category: parsed.category,
    constraints: parsed.constraints,
  });
  const constraintNotes = describeConstraints(parsed.constraints);
  const understood =
    `Understood: ${parsed.category.toLowerCase()}, maximum budget ` +
    `$${parsed.budget.toFixed(2)}` +
    (constraintNotes.length ? `, with ${constraintNotes.join(', ')}` : '') +
    '. ';

  return {
    status: recommendation.recommended ? 'recommendation' : 'no_match',
    engine: 'local',
    engineLabel: LOCAL_ENGINE_LABEL,
    reply: understood + recommendation.explanation,
    parsed,
    recommendation,
  };
}

module.exports = {
  LOCAL_ENGINE_LABEL,
  AI_ENGINE_LABEL,
  parseBudgetDetailed,
  parseConstraints,
  parseRequest,
  describeConstraints,
  isTrustQuestion,
  trustExplanation,
  assist,
};
