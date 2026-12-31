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
    /\$\s?(\d+(?:\.\d{1,7})?)/,
    /(\d+(?:\.\d{1,7})?)\s*(?:dollars?|usd|usdc)\b/i,
    /(?:budget|max(?:imum)?|under|up to|no more than|at most|spend)\D{0,16}?(\d+(?:\.\d{1,7})?)/i,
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

function formatMoney(v) {
  const n = Number(v);
  return '$' + (Math.abs(n) < 0.01 && n !== 0
    ? n.toFixed(7).replace(/0+$/, '').replace(/\.$/, '')
    : n.toFixed(2));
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
  return /why should i trust|can i trust (?:this|that|the) (?:recommendation|choice|provider)|why trust (?:this|that|the) (?:recommendation|choice)|trust this recommendation|is this (?:recommendation )?(?:reliable|honest)/i.test(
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
      (best.scoreBasis ? `(${best.scoreBasis})` :
        'on published weights (price value 30%, quality 25%, reliability 20%, availability 15%, fit 10%)') +
      ', applied identically to every provider in the table.',
  ];
  if (runner) {
    parts.push(
      `The next option, ${runner.name}, scored ${runner.score}/100 at ${runner.priceLabel || formatMoney(runner.price)}` +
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
      best.sample === false ? 'checkable proof. No quality or reliability score is claimed for this live service because none is published.' : 'checkable proof; do not trust the sample scores as a real provider\u2019s record.'
  );
  return parts.join(' ');
}


function followUpIntent(text) {
  const t = String(text || '').toLowerCase();
  if (/why (did you|do you|was|is).*(choose|chose|chosen|pick|picked|select|selected|recommend)|why (that|this) (provider|one|service)|explain (that|this|the) (choice|recommendation|decision)/.test(t)) return 'why';
  if (/alternative|other option|second (choice|best)|runner.?up|what else|anything cheaper/.test(t)) return 'alternatives';
  if (/what.*(risk|disadvantage|trade.?off|downside|weakness)|risks? (of|with) (that|this|it)|disadvantages? of/.test(t)) return 'risk';
  if (/how much|what.*(cost|price|charge)|price of (that|this|it)/.test(t)) return 'price';
  if (/compare (it|that|this) (with|to)|versus| vs\b/.test(t)) return 'compare';
  if (/^what next\??$|next step|how do i (pay|approve|proceed)|what happens next|proceed/.test(t)) return 'next';
  return null;
}

function asText(v) {
  if (Array.isArray(v)) return v.filter(Boolean).join(' ');
  return typeof v === 'string' ? v : '';
}

/** Answer a follow-up from the previous recommendation in context.
 *  Only recorded evidence is used; nothing is invented. */
function textIncludesService(text, provider) {
  const t = String(text || '').toLowerCase();
  return (provider.keywords || []).some((k) => t.includes(k)) ||
    t.includes(String(provider.name || '').toLowerCase().replace(/^asm /, ''));
}
function followUpExplanation(intent, recommendation, requestText = '') {
  const best = recommendation && recommendation.recommended;
  if (!best) {
    return 'I do not have a previous recommendation in this conversation to explain yet. ' +
      'Tell me the service you need and your maximum budget, and I will compare providers first — then I can explain exactly why the winner won.';
  }
  const providers = recommendation.providers || [];
  const runner = providers.find((x) => x.id !== best.id && x.eligible !== false) ||
    providers.find((x) => x.id !== best.id);
  const price = best.priceLabel || ('$' + Number(best.price).toFixed(2));
  if (intent === 'alternatives') {
    const alts = providers.filter((x) => x.id !== best.id)
      .sort((a,b)=>((b.relevance||0)-(a.relevance||0))||((b.score||0)-(a.score||0))).slice(0, 3);
    if (!alts.length) return `${best.name} was the only provider evaluated, so there is no alternative to compare against.`;
    return 'The alternatives considered were: ' + alts.map((a) =>
      `${a.name} at ${a.priceLabel || ('$' + Number(a.price).toFixed(2))}` +
      (typeof a.score === 'number' ? `, scoring ${a.score}/100` : '') +
      (a.rejectedReason ? ` — ${a.rejectedReason}` : '')).join('; ') +
      `. ${best.name} stayed ahead on the published scoring for your request and budget.`;
  }
  if (intent === 'risk') {
    return `For ${best.name}, the recorded disadvantages are: ${asText(best.disadvantages) || 'none recorded'}` +
      (best.risk ? ` Risk: ${best.risk}` : '') +
      ' Those trade-offs were part of the decision, not hidden after it.';
  }
  if (intent === 'price') {
    const budget = recommendation.budget;
    const relation = budget === null || budget === undefined ? '.' :
      best.price <= budget ? `, inside your ${formatMoney(budget)} maximum budget.` :
      `, which is over your ${formatMoney(budget)} maximum budget, so it must not proceed to signing.`;
    return `${best.name} costs ${price}${best.unit ? ' ' + best.unit : ''}` + relation +
      ' Nothing is paid until you approve and sign in your wallet.';
  }
  if (intent === 'compare') {
    const named = providers.find((x) => x.id !== best.id &&
      textIncludesService(requestText, x));
    const other = named || runner;
    if (!other) return `${best.name} was the only provider evaluated, so there is nothing to compare it with.`;
    return `${best.name}: ${price}${best.unit ? ' ' + best.unit : ''}, score ${best.score}/100, ${best.service}. ` +
      `${other.name}: ${other.priceLabel || formatMoney(other.price)}${other.unit ? ' ' + other.unit : ''}, score ${other.score}/100, ${other.service}. ` +
      `For your previous request, ${best.name} ranked first on fit; price alone does not make the other service a substitute because they do different jobs. ` +
      `Risk for ${best.name}: ${best.risk || asText(best.disadvantages)}`;
  }
  if (intent === 'next') {
    return `Next, review the payment for ${best.name} at ${price}. AgentPay checks your spending rules on the backend first; ` +
      (best.sample === false
        ? 'then it verifies the real 402 challenge, asks for explicit real-money confirmation, and Freighter signs the x402 authorisation. Albedo cannot sign x402. Approval alone never settles a payment.'
        : 'if they pass, you sign in your own wallet. Approval alone never settles a payment.');
  }
  // why
  const parts = [`I chose ${best.name} at ${price} for your previous request.`];
  const why = asText(best.why);
  if (why) parts.push(why);
  if (typeof best.score === 'number') {
    parts.push(`It scored ${best.score}/100` +
      (best.scoreBasis ? ` (${best.scoreBasis})` : ' on the published weights (price value 30%, quality 25%, reliability 20%, availability 15%, fit 10%)') + '.');
  }
  if (runner) {
    parts.push(`The runner-up was ${runner.name} at ${runner.priceLabel || ('$' + Number(runner.price).toFixed(2))}` +
      (typeof runner.score === 'number' ? `, scoring ${runner.score}/100` : '') +
      (runner.rejectedReason ? ` — ${runner.rejectedReason}` : '') + '.');
  }
  const adv = asText(best.advantages);
  if (adv && adv !== why) parts.push('Advantages: ' + adv);
  const dis = asText(best.disadvantages);
  if (dis) parts.push('Accepted trade-offs: ' + dis);
  return parts.join(' ');
}

function liveNoMatchReply(parsed, catalogue, recommendation) {
  const matched = ((recommendation && recommendation.providers) || [])
    .find((x) => x.relevance > 0 && x.withinBudget === false);
  if (matched && parsed.budget !== null && parsed.budget !== undefined) {
    return `${matched.name} matches your request, but it costs ${matched.priceLabel} per call, ` +
      `which is over your ${formatMoney(parsed.budget)} budget. I will not recommend it or send it to signing. ` +
      `Raise the budget to at least ${matched.priceLabel} if you want that service, or choose a cheaper live service.`;
  }
  const providers = (catalogue && catalogue.providers) || [];
  const names = providers.map((x) => `${x.name} (${x.priceLabel} per call)`).join(', ');
  const wanted = parsed.category ? parsed.category.toLowerCase().replace(/^ai /, '') : null;
  const budgetNote = parsed.budget !== null && parsed.budget !== undefined
    ? ` Your ${formatMoney(parsed.budget)} budget is not the problem — every live service costs far less than that, so relaxing the budget would not help.`
    : '';
  return (wanted
    ? `There is no ${wanted} service in Live Mode right now. `
    : 'No live service matches that request. ') +
    'The current live catalogue (ASM Stellar x402, Stellar pubnet) only offers: ' + names + '.' +
    budgetNote +
    (wanted
      ? ` For ${wanted}, switch to Demo Mode to compare the labelled sample ${wanted} providers on Stellar testnet, or ask Live Mode for one of the services above — for example DEX depth, a path quote, issuer risk, seller quality, or the x402 ping.`
      : ' Ask for one of those by name, or switch to Demo Mode for the labelled sample catalogue.');
}

/**
 * assist({ request, mode, context })
 * -> structured assistant turn. Status is one of:
 *    needs_clarification | recommendation | no_match | live_blocked |
 *    trust_explanation
 */
function assist({ request = '', mode = 'demo', context = null, liveCatalogue = null } = {}) {
  const text = String(request || '').trim();
  const previousRecommendation =
    context && typeof context === 'object' ? context.recommendation : null;

  const intent = followUpIntent(text);
  const namedLiveService = /dex depth|path quote|issuer risk|seller quality|x402 ping|market data|convert|token safe|trust this seller/.test(text.toLowerCase());
  const looksLikeNewRequest = (Boolean(parseRequest(text).category) || namedLiveService) &&
    !/that|this|it\b|previous|recommendation/.test(text.toLowerCase());
  if (intent && !looksLikeNewRequest) {
    return {
      status: 'follow_up',
      engine: 'local',
      engineLabel: LOCAL_ENGINE_LABEL,
      reply: followUpExplanation(intent, previousRecommendation, text),
      parsed: parseRequest(text),
      recommendation: previousRecommendation || null,
    };
  }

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
    const lower = text.toLowerCase();
    const catalogueIntent = /cheapest|lowest price|list (all )?(live )?services|compare all|what (live )?services|what can (you|i) (do|buy)|catalogue|catalog/.test(lower);
    const ambiguous = /^(help me )?(buy|find|get) something( useful)?\??$|^something useful\??$|^help\??$/.test(lower.trim());
    if (catalogueIntent || ambiguous) {
      const ranked = [...liveCatalogue.providers].sort((a, b) => a.price - b.price);
      const cheapest = ranked[0];
      const lines = ranked.map((x) => `${x.name} — ${x.priceLabel} per call: ${x.service}`).join('; ');
      const recommendation = recommendLive(liveCatalogue, {
        request: catalogueIntent && /cheapest|lowest/.test(lower) ? 'x402 ping' : text,
        budget: parsedLive.budget,
      });
      recommendation.providers = ranked.map((x) => recommendation.providers.find((y) => y.id === x.id) || x);
      recommendation.recommended = /cheapest|lowest/.test(lower)
        ? recommendation.providers.find((x) => x.id === cheapest.id) : null;
      recommendation.explanation = lines;
      return {
        status: ambiguous ? 'needs_clarification' : 'catalogue',
        engine: 'local', engineLabel: LOCAL_ENGINE_LABEL,
        reply: ambiguous
          ? `I can help, but Live Mode currently has five specific Stellar services, so I need your goal rather than guessing: ${lines}. Which job do you need — market depth, a conversion quote, issuer safety, seller trust, or a payment test?`
          : /cheapest|lowest/.test(lower)
            ? `The cheapest live service is ${cheapest.name} at ${cheapest.priceLabel} per call. It only confirms a settled x402 payment; it is not a substitute for the data services. Full live catalogue by price: ${lines}.`
            : `Here is the complete verified Live catalogue, cheapest first: ${lines}. These do different jobs, so compare by the job you need, not price alone. No ratings are published, so AgentPay does not invent quality scores.`,
        questions: ambiguous ? ['Which live job do you need: DEX depth, path quote, issuer risk, seller quality, or x402 ping?'] : undefined,
        parsed: parsedLive, recommendation,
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
      reply: recommendation.recommended
        ? recommendation.explanation + budgetNote
        : liveNoMatchReply(parsedLive, liveCatalogue, recommendation),
      parsed: parsedLive,
      recommendation,
    };
  }

  const parsed = parseRequest(text);
  // Conversational carry-over: a refinement ("under $1 instead",
  // "with timestamps", "make it faster") keeps the previous category
  // and budget instead of restarting the conversation from zero.
  const prevParsed = context && typeof context === 'object' ? context.parsed : null;
  let carriedNote = '';
  if (prevParsed && typeof prevParsed === 'object') {
    if (!parsed.category && prevParsed.category) {
      parsed.category = prevParsed.category;
      carriedNote = `Keeping your previous request for ${String(prevParsed.category).toLowerCase()}. `;
    }
    if (parsed.budget === null && typeof prevParsed.budget === 'number') {
      parsed.budget = prevParsed.budget;
    }
    if (prevParsed.constraints && typeof prevParsed.constraints === 'object') {
      parsed.constraints = { ...prevParsed.constraints, ...parsed.constraints };
    }
  }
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
    formatMoney(parsed.budget) +
    (constraintNotes.length ? `, with ${constraintNotes.join(', ')}` : '') +
    '. ';

  return {
    status: recommendation.recommended ? 'recommendation' : 'no_match',
    engine: 'local',
    engineLabel: LOCAL_ENGINE_LABEL,
    reply: carriedNote + understood + recommendation.explanation,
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
  followUpIntent,
  followUpExplanation,
  liveNoMatchReply,
  assist,
};
