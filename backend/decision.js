'use strict';

/**
 * AgentPay decision engine.
 *
 * Scores a bundled catalogue of SAMPLE providers. Nothing in this file is a
 * live quote, a real review, or a claim that a provider can be hired today.
 * The point of the engine is the part that survives contact with real
 * providers: every score is broken into named components, every provider
 * carries its disadvantages and risk in plain words, and a provider over
 * budget can never quietly become the recommendation.
 */

const { CATALOGUE, CATEGORIES, SCORE_WEIGHTS } = require('./catalogue');

const CATEGORY_HINTS = [
  ['AI transcription', /\b(transcri\w*|audio|speech|voice note)\b/i],
  ['Image generation', /\b(image|picture|art|illustration|logo)\b/i],
  ['Video generation', /\b(video|clip|animation)\b/i],
  ['AI writing', /\b(writ\w*|essay|copy|blog|letter)\b/i],
  ['Data processing', /\b(data|csv|spreadsheet|excel)\b/i],
  ['Developer APIs', /\b(api|developer|endpoint)\b/i],
];

function inferCategory(request) {
  const text = String(request || '');
  for (const [category, pattern] of CATEGORY_HINTS) {
    if (pattern.test(text)) return category;
  }
  return null;
}

function parseBudget(request) {
  const match = String(request || '').match(/\$\s?(\d+(?:\.\d{1,2})?)/);
  return match ? Number(match[1]) : null;
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

/** Plain band for a 0-100 sample score. A label, never a real-world rating. */
function ratingLabel(score) {
  if (score >= 90) return 'Excellent (sample)';
  if (score >= 80) return 'Strong (sample)';
  if (score >= 70) return 'Fair (sample)';
  return 'Weak (sample)';
}

/**
 * Value for money, stated against the user's own budget where there is
 * one. Derived only from sample price/score fields — no market claim.
 */
function valueForMoney(provider, budget, priceValueScore) {
  const share = budget && budget > 0 ? provider.price / budget : null;
  let label = 'Fair value (sample)';
  if (share !== null && share <= 0.65 && priceValueScore >= 60) label = 'Good value (sample)';
  else if (share !== null && share > 0.9) label = 'Tight value (sample)';
  else if (share === null && priceValueScore >= 70) label = 'Good value (sample)';
  const detail =
    share !== null
      ? provider.price <= budget
        ? `Uses ${Math.round(share * 100)}% of your ${money(budget)} budget, leaving ${money(budget - provider.price)} unspent. Price-value score ${round1(priceValueScore)}/100 on the published weights.`
        : `Costs ${money(provider.price - budget)} more than your ${money(budget)} budget, so it cannot be recommended for this request.`
      : `Priced at ${money(provider.price)} in the sample catalogue; price-value score ${round1(priceValueScore)}/100. No budget was stated to judge it against.`;
  return { label, detail, budgetSharePercent: share === null ? null : Math.round(share * 100) };
}

function money(n) {
  return `$${Number(n).toFixed(2)}`;
}

/** "~10 min" / "~2 hours" / "Instant" -> minutes, or null if unknown. */
function turnaroundMinutes(turnaround) {
  const s = String(turnaround || '').toLowerCase();
  if (s.includes('instant')) return 0;
  const match = s.match(/(\d+(?:\.\d+)?)\s*(min|hour|hr)/);
  if (!match) return null;
  return /hour|hr/.test(match[2]) ? Number(match[1]) * 60 : Number(match[1]);
}

function scoreProvider(provider, { budget = null, request = '', constraints = {} } = {}) {
  const withinBudget = budget === null || provider.price <= budget;
  const minutes = turnaroundMinutes(provider.turnaround);
  const tooSlow =
    constraints.maxTurnaroundMinutes != null &&
    minutes !== null &&
    minutes > constraints.maxTurnaroundMinutes;
  const missingTimestamps =
    constraints.needsTimestamps && !provider.tags.includes('timestamps');
  const languageMismatch =
    constraints.language &&
    constraints.language !== 'english' &&
    !provider.tags.includes('multilingual');

  const priceValue =
    budget && budget > 0
      ? Math.max(0, 100 - (provider.price / budget) * 60)
      : 70;
  const availabilityScore = provider.availabilityStatus === 'Available' ? 100 : 40;

  const words = String(request).toLowerCase();
  const tagHits = provider.tags.filter((tag) => words.includes(tag)).length;
  let fitScore = Math.min(100, 70 + tagHits * 15);
  // Stated constraints move the fit score in the open, never silently.
  if (constraints.needsTimestamps) fitScore += provider.tags.includes('timestamps') ? 10 : -25;
  if (constraints.language && constraints.language !== 'english') {
    fitScore += provider.tags.includes('multilingual') ? 10 : -25;
  }
  if (constraints.maxTurnaroundMinutes != null && minutes !== null) {
    fitScore += tooSlow ? -25 : 5;
  }
  fitScore = Math.max(0, Math.min(100, fitScore));

  const components = {
    priceValue: round1(priceValue),
    quality: provider.quality,
    reliability: provider.reliability,
    availability: availabilityScore,
    fit: fitScore,
  };

  const score = round1(
    components.priceValue * SCORE_WEIGHTS.priceValue +
      components.quality * SCORE_WEIGHTS.quality +
      components.reliability * SCORE_WEIGHTS.reliability +
      components.availability * SCORE_WEIGHTS.availability +
      components.fit * SCORE_WEIGHTS.fit
  );

  const why = [];
  if (budget !== null && withinBudget) {
    why.push(
      `Costs ${money(provider.price)}, inside your ${money(budget)} budget, leaving ${money(budget - provider.price)} unspent.`
    );
  }
  if (provider.quality >= 90) {
    why.push(`Highest-band sample quality score (${provider.quality}/100).`);
  } else if (provider.quality >= 80) {
    why.push(`Solid sample quality score (${provider.quality}/100).`);
  }
  if (provider.reliability >= 90) {
    why.push(`Strong sample reliability score (${provider.reliability}/100).`);
  }
  if (provider.availabilityStatus === 'Available') {
    why.push(`Listed as available, turnaround ${provider.turnaround}.`);
  }
  if (provider.tags.includes('timestamps')) {
    why.push('Includes timestamps in the sample listing.');
  }
  if (why.length === 0) {
    why.push('Scored on the published weights below; no single standout strength.');
  }

  const disadvantages = [provider.limitation];
  if (budget !== null && !withinBudget) {
    disadvantages.push(
      `Over budget: ${money(provider.price)} against your ${money(budget)} maximum.`
    );
  }
  if (provider.availabilityStatus !== 'Available') {
    disadvantages.push(`Not immediately available (${provider.availabilityStatus}).`);
  }
  if (provider.quality < 80) {
    disadvantages.push(
      `Lowest-band sample quality score here (${provider.quality}/100).`
    );
  }
  if (provider.reliability < 85) {
    disadvantages.push(
      `Weaker sample reliability score (${provider.reliability}/100).`
    );
  }
  if (tooSlow) {
    disadvantages.push(
      `Too slow for this request: turnaround ${provider.turnaround} against your ${constraints.maxTurnaroundMinutes}-minute limit.`
    );
  }
  if (missingTimestamps) {
    disadvantages.push('No timestamps in the sample listing, which you asked for.');
  }
  if (languageMismatch) {
    disadvantages.push(
      `No ${constraints.language} support shown in the sample listing.`
    );
  }
  if (constraints.needsSpeakerLabels && !provider.tags.includes('speaker-labels')) {
    disadvantages.push('Speaker labels are not shown in the sample listing.');
  }
  if (constraints.needsHumanReview && !provider.tags.includes('human-review')) {
    disadvantages.push('No human review pass in the sample listing.');
  }
  if (constraints.needsCommercialLicence && !provider.tags.includes('commercial-licence')) {
    disadvantages.push('Commercial licence is not shown in the sample listing.');
  }

  let riskLevel = 'low';
  if (!withinBudget || provider.availabilityStatus !== 'Available' || tooSlow) riskLevel = 'high';
  else if (provider.reliability < 85 || provider.quality < 80) riskLevel = 'medium';

  const risk =
    riskLevel === 'high'
      ? !withinBudget
        ? 'High for this request: it breaks the stated budget, so AgentPay will not recommend it.'
        : 'High for this request: it is not immediately available, so timing is uncertain.'
      : riskLevel === 'medium'
        ? 'Medium: usable, but the sample quality or reliability scores are the weakest in this set.'
        : 'Low within this sample set: inside budget, available, and strong sample scores. Still a sample listing, not a live guarantee.';

  return {
    id: provider.id,
    name: provider.name,
    category: provider.category,
    price: provider.price,
    currency: provider.currency,
    turnaround: provider.turnaround,
    availability: provider.availabilityStatus,
    recipient: provider.recipient,
    sample: true,
    withinBudget,
    eligible: withinBudget && provider.availabilityStatus === 'Available' && !tooSlow,
    score,
    scoreComponents: components,
    scoreWeights: SCORE_WEIGHTS,
    why,
    disadvantages,
    risk,
    riskLevel,
    qualityRating: ratingLabel(provider.quality),
    reliabilityRating: ratingLabel(provider.reliability),
    valueForMoney: valueForMoney(provider, budget, priceValue),
    evidence: {
      sample: true,
      source: 'Bundled sample catalogue in backend/catalogue.js (single source of truth)',
      qualityScore: provider.quality,
      reliabilityScore: provider.reliability,
      note: 'Illustrative sample data for the testnet demo. Not a live quote, review, or availability check.',
    },
  };
}

/**
 * recommend({ request, budget, category })
 * -> ranked sample providers, a recommendation only if one is eligible and
 *    inside budget, and the reasoning a person needs to disagree with it.
 */
function recommend({ request = '', budget = null, category = null, constraints = {} } = {}) {
  const resolvedBudget =
    budget === null || budget === undefined ? parseBudget(request) : Number(budget);
  const resolvedCategory = category || inferCategory(request);

  let pool = CATALOGUE;
  if (resolvedCategory) {
    const wanted = String(resolvedCategory).toLowerCase();
    const byKey = CATEGORIES.find((c) => c.key === wanted);
    const label = byKey ? byKey.label : resolvedCategory;
    const filtered = CATALOGUE.filter(
      (p) => p.category.toLowerCase() === String(label).toLowerCase()
    );
    // An unknown category should say so through an empty pool the caller can
    // see, not silently substitute a different kind of service.
    pool = filtered;
  }

  const scored = pool.map((p) =>
    scoreProvider(p, { budget: resolvedBudget, request, constraints })
  );

  // Eligible providers first, then the rest, each by score. An over-budget
  // provider stays visible — hiding it would hide the trade-off — but it can
  // never outrank an eligible one.
  scored.sort((a, b) => {
    if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
    return b.score - a.score;
  });

  const recommended = scored.find((p) => p.eligible) || null;

  // Why the winner beats the alternatives, computed from the same scored
  // sample fields the table shows — no claim the numbers do not support.
  if (recommended) {
    const runner = scored.find((p) => p.id !== recommended.id) || null;
    if (!runner) {
      recommended.comparison = {
        runnerUp: null,
        margin: null,
        whyBetter:
          'It is the only sample provider in this category, so there is no runner-up to compare against — treat the recommendation with extra caution.',
      };
    } else {
      const margin = round1(recommended.score - runner.score);
      const priceLine =
        recommended.price < runner.price
          ? `It is also ${money(runner.price - recommended.price)} cheaper than ${runner.name}, so there is no price trade-off to accept.`
          : recommended.price > runner.price
            ? `It costs ${money(recommended.price - runner.price)} more than ${runner.name}; the score says the quality (${recommended.evidence.qualityScore} vs ${runner.evidence.qualityScore}), reliability (${recommended.evidence.reliabilityScore} vs ${runner.evidence.reliabilityScore}) gains are worth that difference inside your budget.`
            : `It costs the same as ${runner.name}, so the decision rests on quality, reliability and fit.`;
      const eligibilityLine = runner.eligible
        ? ''
        : ` ${runner.name} was not eligible for this request, so it stayed visible for comparison but could not be recommended.`;
      recommended.comparison = {
        runnerUp: { id: runner.id, name: runner.name, price: runner.price, score: runner.score, eligible: runner.eligible },
        margin,
        whyBetter:
          `It beats ${runner.name} by ${margin} points overall (${recommended.score} vs ${runner.score} on the published weights). ${priceLine}${eligibilityLine}`,
      };
    }
  }

  const explanation = recommended
    ? `${recommended.name} is the recommendation: ${money(recommended.price)}` +
      (resolvedBudget !== null ? ` inside your ${money(resolvedBudget)} budget` : '') +
      `, score ${recommended.score}/100 on published weights (price value 30%, quality 25%, reliability 20%, availability 15%, fit 10%). ` +
      `Trade-off to accept: ${recommended.disadvantages[0]}`
    : pool.length === 0
      ? `No sample providers exist for category "${resolvedCategory}". Nothing is recommended rather than substituting a different service.`
      : 'No sample provider is both available and inside the stated budget, so nothing is recommended. Raise the budget or change the request; AgentPay will not quietly overspend for you.';

  return {
    request: String(request || ''),
    budget: resolvedBudget,
    category: resolvedCategory,
    sample: true,
    sampleNotice:
      'Sample providers only. Prices, scores and availability are illustrative testnet demo data, not live quotes.',
    recommended,
    providers: scored,
    explanation,
  };
}

module.exports = {
  CATALOGUE,
  SCORE_WEIGHTS,
  inferCategory,
  parseBudget,
  turnaroundMinutes,
  scoreProvider,
  recommend,
  ratingLabel,
  valueForMoney,
};
