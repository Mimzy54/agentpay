'use strict';

/**
 * Live provider discovery — real x402 services, verified at the source.
 *
 * AgentPay's Live marketplace is populated from a public x402 discovery
 * manifest (default: ASM Stellar x402 on Stellar pubnet). Nothing here is
 * sample data: names, descriptions, prices, payTo and network all come
 * from the manifest, cross-checked against the service's own health
 * endpoint, and re-fetched on a short cache so a dead or changed service
 * stops looking alive. If discovery cannot be reached, the last good
 * catalogue is served labelled stale, or an honest unavailable state —
 * never invented providers, ratings or reviews.
 *
 * Discovery is not settlement. Listing a service here means its 402
 * payment challenge is real and checkable; a paid call only counts when
 * a wallet signs the exact x402 payment and the facilitator settles it.
 */

const LIVE_DISCOVERY_URL =
  process.env.LIVE_DISCOVERY_URL ||
  'https://stellar.agentic-swarm-marketplace.com/.well-known/x402.json';
const LIVE_HEALTH_URL =
  process.env.LIVE_HEALTH_URL ||
  'https://stellar.agentic-swarm-marketplace.com/health';
const LIVE_NETWORK = 'stellar:pubnet';
const CACHE_MS = 60_000;
const FETCH_TIMEOUT_MS = 8_000;

const CATEGORY_BY_PATH = {
  '/hello': 'dev',
  '/dex-depth': 'data',
  '/path-quote': 'data',
  '/issuer-risk': 'data',
  '/seller-quality': 'dev',
};
const NAME_BY_PATH = {
  '/hello': 'ASM x402 Ping',
  '/dex-depth': 'ASM DEX Depth',
  '/path-quote': 'ASM Path Quote',
  '/issuer-risk': 'ASM Issuer Risk',
  '/seller-quality': 'ASM Seller Quality',
};
const KEYWORDS_BY_PATH = {
  '/hello': ['hello', 'ping', 'test payment', 'check payment', 'x402 test', 'payment test', 'test x402'],
  '/dex-depth': ['dex', 'order book', 'order-book', 'depth', 'spread', 'bids', 'asks', 'liquidity', 'market data', 'orderbook', 'trading pair', 'market depth'],
  '/path-quote': ['path', 'quote', 'swap quote', 'exchange rate', 'convert', 'strict-send', 'strict send', 'conversion', 'how much will i receive', 'swap'],
  '/issuer-risk': ['issuer', 'risk', 'anchor', 'stellar.toml', 'trustline risk', 'asset risk', 'token safe', 'is this token', 'asset safe', 'scam', 'trust this asset', 'token risk'],
  '/seller-quality': ['seller', 'quality score', 'seller quality', 'reputation', 'trust score', 'website trust', 'seller trust', 'trust this seller', 'vendor quality'],
};

let cache = null; // { at, catalogue }

function isStellarAddress(v) {
  return typeof v === 'string' && /^G[A-Z2-7]{55}$/.test(v);
}
function isContractId(v) {
  return typeof v === 'string' && /^C[A-Z2-7]{55}$/.test(v);
}

function titleFromPath(path) {
  return path.replace(/^\//, '').split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

/**
 * Validate a discovery manifest + health payload and map them to
 * providers. Throws with a plain reason on any mismatch — a manifest
 * that disagrees with its own health endpoint is not trusted.
 */
function mapLiveCatalogue(manifest, health, checkedAt = new Date().toISOString()) {
  if (!manifest || typeof manifest !== 'object') throw new Error('Discovery manifest is not an object.');
  if (manifest.network !== LIVE_NETWORK) {
    throw new Error(`Discovery manifest network is ${manifest.network || 'missing'}, not ${LIVE_NETWORK}.`);
  }
  if (!isStellarAddress(manifest.payTo)) throw new Error('Discovery manifest payTo is not a valid Stellar address.');
  const asset = manifest.asset || {};
  if (asset.symbol !== 'USDC' || !isContractId(asset.contract)) {
    throw new Error('Discovery manifest does not name a valid USDC contract.');
  }
  const decimals = Number.isInteger(asset.decimals) ? asset.decimals : 7;
  if (decimals < 0 || decimals > 7) throw new Error('Discovery manifest USDC decimals are out of range.');
  if (!Array.isArray(manifest.resources) || !manifest.resources.length) {
    throw new Error('Discovery manifest lists no paid resources.');
  }
  if (!health || health.ok !== true) throw new Error('Live service health check did not report ok.');
  if (health.network !== LIVE_NETWORK) throw new Error('Live service health network does not match the manifest.');
  if (health.payTo && health.payTo !== manifest.payTo) {
    throw new Error('Live service health payTo does not match the manifest payTo.');
  }
  if (health.usdcAssetContract && health.usdcAssetContract !== asset.contract) {
    throw new Error('Live service health USDC contract does not match the manifest.');
  }
  const facilitator = manifest.facilitator || health.facilitator || null;

  const providers = [];
  const seenIds = new Set();
  for (const resource of manifest.resources) {
    const url = resource && resource.resource;
    const accepts = resource && Array.isArray(resource.accepts) ? resource.accepts[0] : null;
    if (!url || !accepts) continue;
    let path;
    try {
      const endpointUrl = new URL(url);
      const discoveryUrl = new URL(LIVE_DISCOVERY_URL);
      // The backend proxies challenge/pay calls to these endpoints, so a
      // manifest must never be able to aim that proxy at another host
      // (SSRF) or a non-HTTPS target. Only the discovery origin is trusted.
      if (endpointUrl.protocol !== 'https:' ||
          endpointUrl.origin !== discoveryUrl.origin) continue;
      path = endpointUrl.pathname;
    } catch (e) { continue; }
    const method = String(resource.method || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'POST') continue;
    if (accepts.scheme !== 'exact' || accepts.network !== LIVE_NETWORK) continue;
    if (accepts.asset !== asset.contract) continue;
    if (!isStellarAddress(accepts.payTo)) continue;
    if (!/^\d+$/.test(String(accepts.amount))) continue;
    const amountAtomic = String(accepts.amount);
    const price = Number(amountAtomic) / 10 ** decimals;
    if (!(price > 0)) continue;
    const providerId = 'asm-' + path.replace(/^\//, '').replace(/[^a-z0-9]+/gi, '-').toLowerCase();
    if (seenIds.has(providerId)) continue;
    seenIds.add(providerId);
    providers.push({
      id: providerId,
      name: NAME_BY_PATH[path] || ('ASM ' + titleFromPath(path)),
      service: String(resource.description || titleFromPath(path)).replace(/\.$/, ''),
      category: CATEGORY_BY_PATH[path] || 'data',
      categoryLabel: (CATEGORY_BY_PATH[path] || 'data') === 'dev' ? 'Dev APIs' : 'Data APIs',
      price,
      priceLabel: price.toFixed(decimals).replace(/0+$/, '').replace(/\.$/, '') + ' USDC',
      amountAtomic,
      decimals,
      unit: 'per call',
      currency: 'USDC',
      network: LIVE_NETWORK,
      networkLabel: 'Stellar pubnet (mainnet)',
      scheme: 'exact',
      endpoint: url,
      method,
      recipient: accepts.payTo,
      payTo: accepts.payTo,
      assetContract: asset.contract,
      facilitator,
      sample: false,
      live: true,
      status: 'live · health ok at last check',
      source: 'ASM Stellar x402 discovery manifest',
      discoveryUrl: LIVE_DISCOVERY_URL,
      checkedAt,
      keywords: KEYWORDS_BY_PATH[path] || [],
      // Honest evidence limits: discovery proves the offer, not quality.
      evidence: {
        source: 'Public x402 discovery manifest + service health endpoint',
        note: 'Price, endpoint, payTo and network are read from the manifest and cross-checked with health. No ratings, reviews or completed-job counts are claimed — none are published by the service.',
      },
      disadvantages: [
        'Third-party service: AgentPay has not audited ASM and cannot guarantee uptime or data accuracy.',
        'No published ratings or reviews; quality is unproven until you make a paid call.',
      ],
      risk: 'Real mainnet USDC. Payment is final once the facilitator settles; check the endpoint, amount and payTo in your wallet before signing.',
    });
  }
  if (!providers.length) throw new Error('Discovery manifest contained no valid exact/pubnet USDC resources.');

  return {
    mode: 'live',
    sample: false,
    status: 'ok',
    source: 'ASM Stellar x402',
    discoveryUrl: LIVE_DISCOVERY_URL,
    healthUrl: LIVE_HEALTH_URL,
    network: LIVE_NETWORK,
    networkLabel: 'Stellar pubnet (mainnet)',
    facilitator,
    payTo: manifest.payTo,
    asset: { symbol: 'USDC', contract: asset.contract, decimals },
    checkedAt,
    providers,
  };
}

async function fetchJson(url, fetchImpl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`${url} returned HTTP ${res.status}.`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch (or serve the 60-second cache of) the live catalogue.
 * On failure: stale cache labelled as such, else an unavailable state.
 * Never throws for a network problem; the caller renders the truth.
 */
async function getLiveCatalogue(options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const now = options.now || Date.now();
  if (!options.force && cache && now - cache.at < CACHE_MS) return cache.catalogue;
  try {
    const [manifest, health] = await Promise.all([
      fetchJson(LIVE_DISCOVERY_URL, fetchImpl),
      fetchJson(LIVE_HEALTH_URL, fetchImpl),
    ]);
    const catalogue = mapLiveCatalogue(manifest, health, new Date(now).toISOString());
    cache = { at: now, catalogue };
    return catalogue;
  } catch (err) {
    if (cache) {
      return {
        ...cache.catalogue,
        status: 'stale',
        staleReason: 'Live discovery could not be re-checked just now (' +
          (err.name === 'AbortError' ? 'timed out' : err.message) +
          '); showing the last verified catalogue from ' + cache.catalogue.checkedAt + '.',
      };
    }
    return {
      mode: 'live',
      sample: false,
      status: 'unavailable',
      source: 'ASM Stellar x402',
      discoveryUrl: LIVE_DISCOVERY_URL,
      healthUrl: LIVE_HEALTH_URL,
      network: LIVE_NETWORK,
      checkedAt: new Date(now).toISOString(),
      providers: [],
      error: 'Live discovery could not be reached (' +
        (err.name === 'AbortError' ? 'timed out' : err.message) +
        '). No live providers are shown rather than inventing any.',
    };
  }
}

function relevance(provider, text) {
  const s = String(text || '').toLowerCase();
  let score = 0;
  for (const kw of provider.keywords || []) if (s.includes(kw)) score += 3;
  for (const word of (provider.name + ' ' + provider.service).toLowerCase().split(/[^a-z0-9]+/)) {
    if (word.length > 3 && s.includes(word)) score += 1;
  }
  return score;
}

/**
 * Recommend among real live services by relevance to the request, then
 * price. No invented quality scores: the ranking evidence is keyword fit,
 * the manifest price, and the health check — and it says so.
 */
function recommendLive(catalogue, { request = '', budget = null } = {}) {
  const providers = (catalogue && catalogue.providers) || [];
  const maxRelevance = Math.max(1, ...providers.map((p) => relevance(p, request)));
  const prices = providers.map((p) => p.price);
  const minPrice = Math.min(...prices), maxPrice = Math.max(...prices);
  const ranked = providers.map((p) => {
    const rel = relevance(p, request);
    // Scores from retrieved data only: keyword fit against the request
    // and real manifest price relative to the live catalogue. No
    // quality/reliability score is invented — none is published.
    const fitScore = Math.round((rel / maxRelevance) * 100);
    // Ratio-based, not min-max: with prices 0.001 vs 0.005, min-max
    // would score every 0.005 service 0 on price, which reads as
    // "worthless" rather than "five times the cheapest ping".
    const priceScore = maxPrice === minPrice ? 100
      : Math.round(100 * Math.sqrt(minPrice / p.price));
    return {
      ...p,
      relevance: rel,
      fitScore,
      priceScore,
      score: Math.round(fitScore * 0.7 + priceScore * 0.3),
      scoreBasis: 'Fit 70% (keyword match to your request) + price 30% (real manifest price vs live catalogue). No quality score: none is published.',
      advantages: [
        'Real price ' + p.priceLabel + ' per call from the discovery manifest.',
        'Health-checked at ' + p.checkedAt + '; endpoint and payTo are public and checkable.',
        'Fee-sponsored x402 exact: the facilitator sponsors network fees.',
      ],
      withinBudget: budget === null || p.price <= budget,
      why: '',
      rejectedReason: '',
    };
  }).sort((a, b) =>
    (b.withinBudget - a.withinBudget) ||
    (b.relevance - a.relevance) ||
    (a.price - b.price));
  for (const p of ranked) {
    p.why = (p.relevance > 0
      ? 'Matches your request (' + p.service.toLowerCase() + '). '
      : 'Available live service; weaker match for your exact words. ') +
      'Real price ' + p.priceLabel + ' per call on Stellar pubnet, payTo ' +
      p.payTo.slice(0, 6) + '…' + p.payTo.slice(-4) +
      ', verified from the discovery manifest at ' + p.checkedAt + '.';
  }
  const recommended = ranked.find((p) => p.withinBudget && p.relevance > 0) || null;
  for (const p of ranked) {
    if (recommended && p.id === recommended.id) continue;
    p.rejectedReason = !p.withinBudget
      ? 'Over your budget at ' + p.priceLabel + ' per call.'
      : p.relevance === 0
        ? 'Does not match your request (' + p.service.toLowerCase() + ').'
        : recommended
          ? 'Weaker fit or higher price than ' + recommended.name + ' for this request.'
          : 'No clear match for this request.';
  }
  const explanation = !providers.length
    ? 'Live discovery returned no providers, so there is nothing real to recommend.'
    : recommended
      ? recommended.name + ' is the best live match: ' + recommended.why +
        ' Trade-offs: ' + recommended.disadvantages.join(' ') +
        ' Risk: ' + recommended.risk +
        ' Your spending rules and wallet signature still gate any payment; nothing is paid by recommending.'
      : 'No live service clearly matches that request' +
        (budget !== null ? ' within your $' + Number(budget).toFixed(7).replace(/0+$/, '').replace(/\.$/, '') + ' budget' : '') +
        '. The live services that do exist are listed with their real prices — AgentPay will not dress a weak match up as a recommendation.';
  return {
    mode: 'live',
    sample: false,
    status: catalogue ? catalogue.status : 'unavailable',
    checkedAt: catalogue ? catalogue.checkedAt : null,
    source: catalogue ? catalogue.source : null,
    discoveryUrl: LIVE_DISCOVERY_URL,
    budget,
    recommended,
    providers: ranked,
    explanation,
  };
}

function resetLiveCacheForTests() { cache = null; }

const LIVE_PROVIDER_NAMES = Object.values(NAME_BY_PATH);

module.exports = {
  LIVE_PROVIDER_NAMES,
  LIVE_DISCOVERY_URL,
  LIVE_HEALTH_URL,
  LIVE_NETWORK,
  mapLiveCatalogue,
  getLiveCatalogue,
  recommendLive,
  resetLiveCacheForTests,
};
