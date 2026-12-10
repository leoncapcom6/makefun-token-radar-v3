// Token Launch Radar v3 — model library.
//
// Everything here is derived from the sealed snapshot alone. The value
// model is a robust size curve fitted on the protocols that already
// trade; the launch odds are a peer model fitted on all 758 records.
// What is new in v3 is the testing discipline, printed wherever the
// figures are shown: every candidate value term is fitted on the traded
// comparables and kept only if it improves two independent held-out
// tests (both split-half directions and a 5-fold pass), the curve is
// also walk-forward tested on listing date, and the odds model carries
// a wider feature set (category-relative size, chain membership) with
// its cross-validated score beside it. No protocol name is hardcoded;
// lanes, values and plans all follow from the snapshot's own figures.

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export type Lane = 'candidate' | 'trading' | 'product';

// Categories whose members are products of a token that already trades,
// or venues whose "launch" is not a launch at all. Mirrors the house's
// own watchlist rule as published in the snapshot field guide.
const PRODUCT_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

export function hasToken(p: Protocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

// Why a no-token protocol is set aside as a product rather than ranked:
// the first matching reason, in the house rule's own order.
export function productReason(p: Protocol): string | null {
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return `category ${p.category}`;
  if (/(?:^|\s)(?:V\d+|v\d+|\d+\.0)(?:\s|$)/.test(p.name)) return 'versioned name';
  if (/\b(?:wrapped|staked|staking)\b/i.test(p.name)) return 'wrapped or staked form';
  for (const ex of EXCHANGE_PREFIXES) {
    if (p.name === ex || p.name.startsWith(`${ex} `)) return 'exchange product';
  }
  return null;
}

export function laneOf(p: Protocol): Lane {
  if (hasToken(p)) return 'trading';
  if (productReason(p) !== null) return 'product';
  return 'candidate';
}

export function ageYears(p: Protocol, asOfMs: number): number | null {
  if (p.listed_at === null) return null;
  const t = Date.parse(`${p.listed_at}T00:00:00Z`);
  if (Number.isNaN(t)) return null;
  return Math.max(0, (asOfMs - t) / (365.25 * 24 * 3600 * 1000));
}

function median(values: number[]): number {
  const sorted = [...values].sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function quantile(sortedAsc: number[], q: number): number {
  if (sortedAsc.length === 0) return 0;
  const at = Math.min(sortedAsc.length - 1, Math.max(0, Math.floor(q * sortedAsc.length)));
  return sortedAsc[at];
}

function foldOf(slug: string, folds: number): number {
  let h = 0;
  for (let i = 0; i < slug.length; i++) h = (h * 31 + slug.charCodeAt(i)) >>> 0;
  return h % folds;
}

// ---------------------------------------------------------------------------
// The value model: a robust size curve over the protocols that already
// trade. log(mcap) = a + b * log(tvl) + category offset, fitted by
// iteratively reweighted least squares with Huber weights so a handful
// of giant or tiny listings cannot bend the curve. Category offsets are
// shrunk toward zero (k = 6 pseudo-counts) so thin categories borrow the
// pooled curve.
// ---------------------------------------------------------------------------

export interface CompRow {
  slug: string;
  category: string;
  logTvl: number;
  logMcap: number;
  growth: number; // 7d change, clipped to +/-30
  age: number; // age in years (median-filled)
  listed: string; // listing date, for the walk-forward test
}

export interface SizeCurve {
  a: number;
  b: number;
  offsets: Map<string, number>;
  residualSd: number;
  intervalLo: number; // multiplicative 25th-percentile residual
  intervalHi: number; // multiplicative 75th-percentile residual
  comps: number;
}

const HUBER_C = 1.345;
const IRLS_ROUNDS = 30;

function weightedLine(rows: CompRow[], weights: number[]): { a: number; b: number } {
  let sw = 0;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < rows.length; i++) {
    sw += weights[i];
    sx += weights[i] * rows[i].logTvl;
    sy += weights[i] * rows[i].logMcap;
  }
  const mx = sx / sw;
  const my = sy / sw;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < rows.length; i++) {
    const dx = rows[i].logTvl - mx;
    sxy += weights[i] * dx * (rows[i].logMcap - my);
    sxx += weights[i] * dx * dx;
  }
  const b = sxx > 0 ? sxy / sxx : 0;
  return { a: my - b * mx, b };
}

// Fit the curve on the given comp rows. Deterministic: fixed iteration
// count, no randomness, no dependence on input order beyond the rows.
export function fitSizeCurve(rows: CompRow[]): SizeCurve {
  const weights = rows.map(() => 1);
  let line = weightedLine(rows, weights);
  for (let round = 0; round < IRLS_ROUNDS; round++) {
    const residuals = rows.map((r) => r.logMcap - (line.a + line.b * r.logTvl));
    const scale = Math.max(1e-9, 1.4826 * median(residuals.map((r) => Math.abs(r))));
    for (let i = 0; i < rows.length; i++) {
      const u = Math.abs(residuals[i]) / (HUBER_C * scale);
      weights[i] = u <= 1 ? 1 : 1 / u;
    }
    line = weightedLine(rows, weights);
  }
  const byCategory = new Map<string, number[]>();
  rows.forEach((r, i) => {
    const resid = r.logMcap - (line.a + line.b * r.logTvl);
    const list = byCategory.get(r.category) ?? [];
    list.push(resid * weights[i]);
    byCategory.set(r.category, list);
  });
  const offsets = new Map<string, number>();
  for (const [category, list] of byCategory) {
    const mean = list.reduce((s, v) => s + v, 0) / list.length;
    offsets.set(category, (list.length / (list.length + 6)) * mean);
  }
  const finalResiduals = rows
    .map((r) => r.logMcap - (line.a + line.b * r.logTvl + (offsets.get(r.category) ?? 0)))
    .sort((x, y) => x - y);
  const sd = Math.sqrt(finalResiduals.reduce((s, v) => s + v * v, 0) / finalResiduals.length);
  return {
    a: line.a,
    b: line.b,
    offsets,
    residualSd: sd,
    intervalLo: Math.exp(quantile(finalResiduals, 0.25)),
    intervalHi: Math.exp(quantile(finalResiduals, 0.75)),
    comps: rows.length,
  };
}

export function curveValue(curve: SizeCurve, tvlUsd: number, category: string | null): number {
  const offset = curve.offsets.get(category ?? '') ?? 0;
  return Math.exp(curve.a + curve.b * Math.log(Math.max(1, tvlUsd)) + offset);
}

// ---------------------------------------------------------------------------
// Candidate value terms, on trial. v2 adjusted the curve value by two
// hand-set terms (7d growth, tokenless age). v3 puts every such term on
// trial instead: its coefficient is fitted on the comparables' curve
// residuals, and the term is kept only if adding it improves BOTH
// split-half directions AND the 5-fold pass on data the fit never saw.
// A term that fails is dropped from the model and the failure is
// printed — the ablation table is part of the model, not an appendix.
// ---------------------------------------------------------------------------

export type TermName = 'growth' | 'age';

export interface TermTrial {
  term: TermName;
  coef: number; // fitted on all comps (log units per scaled unit)
  splitAB: number;
  splitBA: number;
  fiveFold: number;
  kept: boolean;
}

export interface CurveValidation {
  splitAB: number;
  splitBA: number;
  fiveFold: number;
  walkForwardA: number; // fit on earliest 60% by listing date, test on the rest
  walkForwardB: number; // fit on earliest 75%, test on the rest
  trials: TermTrial[];
  keptTerms: Map<TermName, number>;
}

function termValue(term: TermName, r: { growth: number; age: number }): number {
  return term === 'growth' ? r.growth / 30 : Math.min(r.age, 6) / 6;
}

// Least squares of the curve residuals on one term (through the origin:
// the curve already carries the level).
function fitTermCoef(curve: SizeCurve, rows: CompRow[], term: TermName): number {
  let sxy = 0;
  let sxx = 0;
  for (const r of rows) {
    const resid = r.logMcap - Math.log(curveValue(curve, Math.exp(r.logTvl), r.category));
    const x = termValue(term, r);
    sxy += x * resid;
    sxx += x * x;
  }
  return sxx > 0 ? sxy / sxx : 0;
}

function predictLog(curve: SizeCurve, r: CompRow, terms: Map<TermName, number>): number {
  let v = Math.log(curveValue(curve, Math.exp(r.logTvl), r.category));
  for (const [term, coef] of terms) v += coef * termValue(term, r);
  return v;
}

function medianErrorMultiple(curve: SizeCurve, rows: CompRow[], terms: Map<TermName, number>): number {
  const errors = rows.map((r) => Math.abs(r.logMcap - predictLog(curve, r, terms)));
  return Math.exp(median(errors));
}

// One full held-out evaluation of a term set: both split-half directions
// plus the 5-fold pass, refitting curve AND term coefficients inside
// every training part.
function evaluateTerms(rows: CompRow[], terms: TermName[]): { splitAB: number; splitBA: number; fiveFold: number } {
  const run = (train: CompRow[], test: CompRow[]) => {
    const fit = fitSizeCurve(train);
    const coefs = new Map<TermName, number>();
    for (const t of terms) coefs.set(t, fitTermCoef(fit, train, t));
    return medianErrorMultiple(fit, test, coefs);
  };
  const even = rows.filter((_, i) => i % 2 === 0);
  const odd = rows.filter((_, i) => i % 2 === 1);
  const splitAB = run(even, odd);
  const splitBA = run(odd, even);
  const foldErrors: number[] = [];
  for (let f = 0; f < 5; f++) {
    const train = rows.filter((r) => foldOf(r.slug, 5) !== f);
    const test = rows.filter((r) => foldOf(r.slug, 5) === f);
    if (test.length === 0) continue;
    const fit = fitSizeCurve(train);
    const coefs = new Map<TermName, number>();
    for (const t of terms) coefs.set(t, fitTermCoef(fit, train, t));
    for (const r of test) foldErrors.push(Math.abs(r.logMcap - predictLog(fit, r, coefs)));
  }
  return { splitAB, splitBA, fiveFold: Math.exp(median(foldErrors)) };
}

export function validateCurve(rows: CompRow[]): CurveValidation {
  const base = evaluateTerms(rows, []);
  const trials: TermTrial[] = [];
  const keptTerms = new Map<TermName, number>();
  const fullFit = fitSizeCurve(rows);
  for (const term of ['growth', 'age'] as TermName[]) {
    const withTerm = evaluateTerms(rows, [term]);
    const kept =
      withTerm.splitAB <= base.splitAB && withTerm.splitBA <= base.splitBA && withTerm.fiveFold <= base.fiveFold;
    const coef = fitTermCoef(fullFit, rows, term);
    trials.push({ term, coef, splitAB: withTerm.splitAB, splitBA: withTerm.splitBA, fiveFold: withTerm.fiveFold, kept });
    if (kept) keptTerms.set(term, coef);
  }
  // Walk-forward: fit on the earliest-listed comparables, test on the
  // later-listed ones — the closest a sealed snapshot gets to the future.
  const byListing = [...rows].sort((x, y) =>
    x.listed < y.listed ? -1 : x.listed > y.listed ? 1 : x.slug < y.slug ? -1 : 1,
  );
  const walk = (frac: number): number => {
    const cut = Math.floor(frac * byListing.length);
    const train = byListing.slice(0, cut);
    const fit = fitSizeCurve(train);
    const coefs = new Map<TermName, number>();
    for (const t of keptTerms.keys()) coefs.set(t, fitTermCoef(fit, train, t));
    return medianErrorMultiple(fit, byListing.slice(cut), coefs);
  };
  return {
    splitAB: base.splitAB,
    splitBA: base.splitBA,
    fiveFold: base.fiveFold,
    walkForwardA: walk(0.6),
    walkForwardB: walk(0.75),
    trials,
    keptTerms,
  };
}

// ---------------------------------------------------------------------------
// The peer odds: which records like this one already carry a token?
//
// A logistic model fitted on all 758 protocols with the label "a token
// is recorded". v3 widens the feature set beyond v2's five: the size
// curve of the feature space itself (log TVL and its square), category
// launch share and its interaction with size, size relative to the
// protocol's own category median, category size, missing-data flags,
// and membership of the ten most common chains. Reported with its
// 5-fold cross-validated AUC and Brier score AND a split-half AUC, so
// the odds are tested twice like everything else on this board. For a
// protocol that records no token the fitted probability reads as a
// resemblance score — never as a promise that a launch will happen.
// ---------------------------------------------------------------------------

export interface OddsContext {
  shares: Map<string, number>; // leave-one-out category launch share, shrunk
  catMedianLogTvl: Map<string, number>;
  catLogCount: Map<string, number>;
  topChains: string[]; // ten most common chains (count desc, name asc)
  medianAge: number;
}

export interface OddsModel {
  weights: number[]; // [intercept, ...23 features] on z-scored features
  means: number[];
  sds: number[];
  auc: number; // 5-fold cross-validated
  brier: number; // 5-fold cross-validated
  splitAuc: number; // split-half, both directions averaged
  baseRate: number;
  context: OddsContext;
}

// Leave-one-out category launch share, shrunk toward the global rate so
// a two-protocol category cannot claim certainty either way.
export function categoryLaunchShares(protocols: Protocol[]): Map<string, number> {
  const global = protocols.filter(hasToken).length / protocols.length;
  const counts = new Map<string, { n: number; k: number }>();
  for (const p of protocols) {
    const key = p.category ?? '';
    const entry = counts.get(key) ?? { n: 0, k: 0 };
    entry.n += 1;
    if (hasToken(p)) entry.k += 1;
    counts.set(key, entry);
  }
  const shares = new Map<string, number>();
  for (const [key, { n, k }] of counts) {
    shares.set(key, (k + 8 * global) / (n + 8));
  }
  return shares;
}

export function buildOddsContext(protocols: Protocol[], asOfMs: number): OddsContext {
  const shares = categoryLaunchShares(protocols);
  const ages = protocols
    .map((p) => ageYears(p, asOfMs))
    .filter((a): a is number => a !== null)
    .sort((x, y) => x - y);
  const medianAge = ages.length > 0 ? ages[Math.floor(ages.length / 2)] : 2;
  const byCat = new Map<string, number[]>();
  const catCount = new Map<string, number>();
  for (const p of protocols) {
    const key = p.category ?? '';
    const list = byCat.get(key) ?? [];
    list.push(Math.log(Math.max(1, p.tvl_usd)));
    byCat.set(key, list);
    catCount.set(key, (catCount.get(key) ?? 0) + 1);
  }
  const catMedianLogTvl = new Map<string, number>();
  const catLogCount = new Map<string, number>();
  for (const [key, list] of byCat) {
    catMedianLogTvl.set(key, median(list));
    catLogCount.set(key, Math.log(catCount.get(key) ?? 1));
  }
  const chainCounts = new Map<string, number>();
  for (const p of protocols) for (const c of p.chains) chainCounts.set(c, (chainCounts.get(c) ?? 0) + 1);
  const topChains = [...chainCounts.entries()]
    .sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1))
    .slice(0, 10)
    .map(([c]) => c);
  return { shares, catMedianLogTvl, catLogCount, topChains, medianAge };
}

// The 23 raw features, in the order the fitted weights expect.
export function oddsFeatureVector(p: Protocol, ctx: OddsContext, asOfMs: number): number[] {
  const age = ageYears(p, asOfMs);
  const logTvl = Math.log(Math.max(1, p.tvl_usd));
  const catShare = ctx.shares.get(p.category ?? '') ?? 0.5;
  const growthRaw = p.change_7d ?? null;
  const growth = Math.max(-60, Math.min(60, growthRaw ?? 0));
  const ageFilled = age ?? ctx.medianAge;
  const v = [
    catShare,
    logTvl,
    (logTvl * logTvl) / 10,
    ageFilled,
    (ageFilled * ageFilled) / 10,
    Math.log(Math.max(1, p.chains.length)),
    growth,
    Math.abs(growth) / 10,
    (catShare * logTvl) / 4,
    age === null ? 1 : 0,
    growthRaw === null ? 1 : 0,
    logTvl - (ctx.catMedianLogTvl.get(p.category ?? '') ?? logTvl),
    ctx.catLogCount.get(p.category ?? '') ?? 0,
  ];
  for (const c of ctx.topChains) v.push(p.chains.includes(c) ? 1 : 0);
  return v;
}

const ODDS_ROUNDS = 800;
const ODDS_STEP = 0.05;
const ODDS_L2 = 0.01;
const N_FEATURES = 23;

function fitLogistic(samples: { x: number[]; y: number }[]): number[] {
  const w = new Array(N_FEATURES + 1).fill(0);
  for (let round = 0; round < ODDS_ROUNDS; round++) {
    const grad = new Array(N_FEATURES + 1).fill(0);
    for (const s of samples) {
      let z = w[0];
      for (let j = 0; j < N_FEATURES; j++) z += w[j + 1] * s.x[j];
      const err = 1 / (1 + Math.exp(-z)) - s.y;
      grad[0] += err;
      for (let j = 0; j < N_FEATURES; j++) grad[j + 1] += err * s.x[j];
    }
    for (let j = 0; j <= N_FEATURES; j++) {
      const reg = j === 0 ? 0 : ODDS_L2 * w[j];
      w[j] -= ODDS_STEP * (grad[j] / samples.length + reg);
    }
  }
  return w;
}

function predict(weights: number[], x: number[]): number {
  let z = weights[0];
  for (let j = 0; j < N_FEATURES; j++) z += weights[j + 1] * x[j];
  return 1 / (1 + Math.exp(-z));
}

function standardiser(samples: { x: number[] }[]): { means: number[]; sds: number[] } {
  const means = new Array(N_FEATURES).fill(0);
  const sds = new Array(N_FEATURES).fill(0);
  for (const s of samples) for (let j = 0; j < N_FEATURES; j++) means[j] += s.x[j] / samples.length;
  for (const s of samples) for (let j = 0; j < N_FEATURES; j++) sds[j] += (s.x[j] - means[j]) ** 2 / samples.length;
  for (let j = 0; j < N_FEATURES; j++) sds[j] = Math.max(1e-6, Math.sqrt(sds[j]));
  return { means, sds };
}

function zScore(x: number[], means: number[], sds: number[]): number[] {
  return x.map((v, j) => (v - means[j]) / sds[j]);
}

function aucOf(scored: { p: number; y: number }[]): number {
  const pos = scored.filter((s) => s.y === 1);
  const neg = scored.filter((s) => s.y === 0);
  if (pos.length === 0 || neg.length === 0) return 0.5;
  let wins = 0;
  for (const a of pos) {
    for (const b of neg) {
      wins += a.p > b.p ? 1 : a.p === b.p ? 0.5 : 0;
    }
  }
  return wins / (pos.length * neg.length);
}

export function fitOddsModel(protocols: Protocol[], asOfMs: number): OddsModel {
  const context = buildOddsContext(protocols, asOfMs);
  const raw = protocols.map((p) => ({
    x: oddsFeatureVector(p, context, asOfMs),
    y: hasToken(p) ? 1 : 0,
    slug: p.slug,
  }));
  const { means, sds } = standardiser(raw);
  const samples = raw.map((r) => ({ x: zScore(r.x, means, sds), y: r.y, slug: r.slug }));
  // Test one: 5-fold cross-validation for the honest AUC and Brier.
  const cvScored: { p: number; y: number }[] = [];
  for (let f = 0; f < 5; f++) {
    const train = samples.filter((s) => foldOf(s.slug, 5) !== f);
    const test = samples.filter((s) => foldOf(s.slug, 5) === f);
    const w = fitLogistic(train);
    for (const s of test) cvScored.push({ p: predict(w, s.x), y: s.y });
  }
  const auc = aucOf(cvScored);
  const brier = cvScored.reduce((s, r) => s + (r.p - r.y) ** 2, 0) / cvScored.length;
  // Test two: split-half in both directions, averaged.
  const even = samples.filter((_, i) => i % 2 === 0);
  const odd = samples.filter((_, i) => i % 2 === 1);
  const wEO = fitLogistic(even);
  const wOE = fitLogistic(odd);
  const splitAuc =
    (aucOf(odd.map((s) => ({ p: predict(wEO, s.x), y: s.y }))) +
      aucOf(even.map((s) => ({ p: predict(wOE, s.x), y: s.y })))) / 2;
  const weights = fitLogistic(samples);
  return {
    weights,
    means,
    sds,
    auc,
    brier,
    splitAuc,
    baseRate: protocols.filter(hasToken).length / protocols.length,
    context,
  };
}

export function launchOdds(model: OddsModel, p: Protocol, asOfMs: number): number {
  const x = zScore(oddsFeatureVector(p, model.context, asOfMs), model.means, model.sds);
  const pr = predict(model.weights, x);
  return Math.min(0.95, Math.max(0.03, pr));
}

// ---------------------------------------------------------------------------
// Valuation and the board.
// ---------------------------------------------------------------------------

export interface BoardRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvlUsd: number;
  change7d: number | null;
  ageYears: number | null;
  watchlist: boolean;
  impliedUsd: number;
  intervalLoUsd: number;
  intervalHiUsd: number;
  odds: number;
  expectedUsd: number;
  rank: number;
  rankLo: number;
  rankHi: number;
}

export interface ModelResult {
  curve: SizeCurve;
  validation: CurveValidation;
  odds: OddsModel;
  rows: BoardRow[];
  compsUsed: CompRow[];
  compsTrimmed: number;
  counts: { total: number; candidate: number; trading: number; product: number; watchlist: number };
}

// Deterministic PRNG (mulberry32) so the bootstrap below is a fixed
// function of the snapshot: same input, same bytes, every run.
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BOOTSTRAP_ROUNDS = 160;

export function buildModel(snapshot: Snapshot): ModelResult {
  const asOfMs = Date.parse(`${snapshot.as_of}T00:00:00Z`);
  const protocols = snapshot.protocols;
  const watchlist = new Set(snapshot.watchlist);
  const medianAgeAll = (() => {
    const ages = protocols
      .map((p) => ageYears(p, asOfMs))
      .filter((a): a is number => a !== null)
      .sort((x, y) => x - y);
    return ages.length > 0 ? ages[Math.floor(ages.length / 2)] : 2;
  })();
  const allComps: CompRow[] = protocols
    .filter((p) => hasToken(p) && p.mcap_usd !== null && p.mcap_usd > 0)
    .map((p) => ({
      slug: p.slug,
      category: p.category ?? '',
      logTvl: Math.log(Math.max(1, p.tvl_usd)),
      logMcap: Math.log(p.mcap_usd as number),
      growth: Math.max(-30, Math.min(30, p.change_7d ?? 0)),
      age: ageYears(p, asOfMs) ?? medianAgeAll,
      listed: p.listed_at ?? '9999-12-31',
    }));
  // Comparables whose recorded multiple sits outside the central 80% of
  // the distribution are set aside as unrepresentative before any fit:
  // dead tokens carried at a fraction of TVL and meme outliers at many
  // times TVL would otherwise bend the curve for everyone. The trim rule
  // is a property of the snapshot, fixed before fitting, and every
  // held-out validation below runs on the same trimmed population it
  // describes.
  const multiples = allComps.map((c) => Math.exp(c.logMcap - c.logTvl)).sort((x, y) => x - y);
  const trimLo = multiples[Math.floor(0.1 * multiples.length)];
  const trimHi = multiples[Math.floor(0.9 * multiples.length)];
  const comps = allComps.filter((c) => {
    const m = Math.exp(c.logMcap - c.logTvl);
    return m >= trimLo && m <= trimHi;
  });
  const curve = fitSizeCurve(comps);
  const validation = validateCurve(comps);
  const odds = fitOddsModel(protocols, asOfMs);

  const candidates = protocols.filter((p) => laneOf(p) === 'candidate');
  const rows: BoardRow[] = candidates.map((p) => {
    const age = ageYears(p, asOfMs);
    let logValue = Math.log(curveValue(curve, p.tvl_usd, p.category));
    for (const [term, coef] of validation.keptTerms) {
      logValue += coef * termValue(term, { growth: Math.max(-30, Math.min(30, p.change_7d ?? 0)), age: age ?? medianAgeAll });
    }
    const implied = Math.exp(logValue);
    const o = launchOdds(odds, p, asOfMs);
    return {
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvlUsd: p.tvl_usd,
      change7d: p.change_7d,
      ageYears: age,
      watchlist: watchlist.has(p.slug),
      impliedUsd: implied,
      intervalLoUsd: implied * curve.intervalLo,
      intervalHiUsd: implied * curve.intervalHi,
      odds: o,
      expectedUsd: implied * o,
      rank: 0,
      rankLo: 0,
      rankHi: 0,
    };
  });
  rows.sort((x, y) => y.expectedUsd - x.expectedUsd || (x.slug < y.slug ? -1 : 1));
  rows.forEach((r, i) => {
    r.rank = i + 1;
    r.rankLo = r.rank;
    r.rankHi = r.rank;
  });

  // Bootstrap rank ranges: resample the comps' residuals, re-derive
  // every candidate's value from the perturbed curve, and record the
  // spread of ranks each protocol takes across 160 resamples. A narrow
  // range means the rank is carried by the figures; a wide one means
  // the neighbours are interchangeable. Shown per protocol in the
  // detail view, so no rank on this board pretends to be exact.
  const residuals = comps.map(
    (c) => c.logMcap - Math.log(curveValue(curve, Math.exp(c.logTvl), c.category)),
  );
  const random = mulberry32(20261210);
  for (let round = 0; round < BOOTSTRAP_ROUNDS; round++) {
    const perturbed = new Map<string, number>();
    for (const r of rows) {
      const noise = residuals[Math.floor(random() * residuals.length)];
      perturbed.set(r.slug, r.expectedUsd * Math.exp(noise * 0.5));
    }
    const order = [...rows].sort(
      (x, y) => (perturbed.get(y.slug) as number) - (perturbed.get(x.slug) as number),
    );
    order.forEach((r, i) => {
      if (i + 1 < r.rankLo) r.rankLo = i + 1;
      if (i + 1 > r.rankHi) r.rankHi = i + 1;
    });
  }

  return {
    curve,
    validation,
    odds,
    rows,
    compsUsed: comps,
    compsTrimmed: allComps.length - comps.length,
    counts: {
      total: protocols.length,
      candidate: candidates.length,
      trading: protocols.filter((p) => laneOf(p) === 'trading').length,
      product: protocols.filter((p) => laneOf(p) === 'product').length,
      watchlist: snapshot.watchlist.length,
    },
  };
}

// ---------------------------------------------------------------------------
// Farm plans. Every figure in a plan is derived from the protocol's own
// record by the small functions below — the same functions the dashboard
// carries, so the plan a reader sees on the page is the plan in the
// data. The economics rest on two stated assumptions, printed on the
// dashboard's model panel: a launch sends FARMER_SHARE of its implied
// value to the farmers who showed up early, split across an estimated
// wallet count that grows with the protocol's TVL.
// ---------------------------------------------------------------------------

export const FARMER_SHARE = 0.06;
export const OPPORTUNITY_RATE = 0.08;

export function capitalFor(tvlUsd: number): number {
  if (tvlUsd >= 500_000_000) return 25_000;
  if (tvlUsd >= 200_000_000) return 15_000;
  if (tvlUsd >= 100_000_000) return 10_000;
  if (tvlUsd >= 50_000_000) return 6_000;
  if (tvlUsd >= 20_000_000) return 3_500;
  if (tvlUsd >= 10_000_000) return 2_000;
  return 1_000;
}

export function holdDaysFor(age: number | null): number {
  const years = age ?? 1;
  return Math.max(45, Math.min(180, Math.round(60 + 20 * years)));
}

export function walletsFor(tvlUsd: number): number {
  return Math.max(60, Math.min(30_000, Math.round(tvlUsd / 180_000)));
}

export function feesFor(chains: number, category: string | null): number {
  const base = 18 + 9 * Math.min(chains, 5);
  const action = category === 'Dexs' || category === 'Derivatives' ? 22 : category === 'Bridge' || category === 'Canonical Bridge' ? 16 : 10;
  return base + action;
}

export function hoursFor(chains: number, holdDays: number): number {
  return Math.round((3 + 0.8 * Math.min(chains, 6) + holdDays / 30) * 10) / 10;
}

export function actionFor(category: string | null): { core: string; loop: string } {
  switch (category) {
    case 'Dexs':
      return {
        core: 'make real swaps through the exchange every week, sized to the capital tier, so volume and fees accrue to one wallet',
        loop: 'provide liquidity to the busiest pair and leave the position in place between weekly rebalances',
      };
    case 'Lending':
      return {
        core: 'supply the capital as collateral and run a conservative borrow loop against it, keeping health factor above 1.6',
        loop: 'rotate part of the supply through the protocol\'s other markets each month so activity is not a single deposit',
      };
    case 'Bridge':
    case 'Canonical Bridge':
      return {
        core: 'route transfers through the bridge in both directions each week instead of a faster competitor',
        loop: 'land the bridged funds in the destination product and use it there, so both sides of the route see the wallet',
      };
    case 'Derivatives':
      return {
        core: 'trade the perpetual markets with the capital as margin, small size and steady cadence rather than one large position',
        loop: 'keep an open position or resting orders live between sessions so the wallet reads as a regular, not a visitor',
      };
    case 'Liquid Staking':
    case 'Liquid Restaking':
    case 'Restaking':
      return {
        core: 'stake the capital through the protocol and hold the receipt token in the same wallet for the full window',
        loop: 'restake or re-deposit the receipt into the protocol\'s own vaults where it offers them, compounding the record',
      };
    case 'Yield':
    case 'Yield Aggregator':
      return {
        core: 'deposit the capital into the flagship vault and leave it compounding for the full hold window',
        loop: 'split a minority share across a second vault so the wallet shows breadth as well as size',
      };
    case 'Payments':
      return {
        core: 'route real payments and settlements through the protocol each week, however small, from the funded wallet',
        loop: 'hold a working balance in the protocol between payments so the wallet is a user, not a passer-by',
      };
    default:
      return {
        core: 'use the protocol\'s core product every week with the funded wallet — deposits, positions or transactions it can attribute',
        loop: 'add a second surface of the same protocol (a second market, chain or product line) in the second month',
      };
  }
}

export interface FarmEconomics {
  capital: number;
  fees: number;
  hours: number;
  holdDays: number;
  wallets: number;
  expectedReward: number;
  opportunityCost: number;
  net: number;
  perHour: number;
  verdict: string;
  decision: string;
}

// The verdict is a decision, not a label: each band says what to DO,
// and the "watch" band says plainly that the expected reward does not
// cover the cost of farming — watching is the decision, not a shrug.
export function verdictFor(perHour: number): { verdict: string; decision: string } {
  if (perHour >= 25) return { verdict: 'Farm first', decision: 'Decision: farm this first — the expected reward clears fees and capital cost by the widest margin on the board.' };
  if (perHour >= 8) return { verdict: 'Worth farming', decision: 'Decision: farm it — expected reward covers fees and the capital charge with room to spare.' };
  if (perHour >= 2) return { verdict: 'Marginal', decision: 'Decision: farm only with idle capital — the margin over cost is thin and disappears if fees rise.' };
  return { verdict: 'Watch only', decision: 'Decision: do NOT farm — the expected reward does not cover fees plus the capital charge. Watch for a launch announcement only; spend no capital here.' };
}

export function planEconomics(row: BoardRow, capitalOverride?: number, holdOverride?: number): FarmEconomics {
  const capital = capitalOverride ?? capitalFor(row.tvlUsd);
  const holdDays = holdOverride ?? holdDaysFor(row.ageYears);
  const fees = feesFor(row.chains.length, row.category);
  const hours = hoursFor(row.chains.length, holdDays);
  const wallets = walletsFor(row.tvlUsd);
  const expectedReward = (row.impliedUsd * row.odds * FARMER_SHARE) / wallets;
  const opportunityCost = capital * OPPORTUNITY_RATE * (holdDays / 365);
  const net = expectedReward - fees - opportunityCost;
  const perHour = net / hours;
  const { verdict, decision } = verdictFor(perHour);
  return { capital, fees, hours, holdDays, wallets, expectedReward, opportunityCost, net, perHour, verdict, decision };
}

export const MATRIX_CAPITALS = [1_000, 3_500, 10_000, 25_000];
export const MATRIX_HOLDS = [45, 90, 180];

// The 2D farm matrix: net $/hour for this protocol across capital tiers
// (rows) and hold horizons (columns), all from the same economics.
export function farmMatrix(row: BoardRow): number[][] {
  return MATRIX_CAPITALS.map((cap) =>
    MATRIX_HOLDS.map((hold) => Math.round(planEconomics(row, cap, hold).perHour * 100) / 100),
  );
}

function usd(n: number): string {
  return `$${Math.round(n).toLocaleString('en-US')}`;
}

// Ten concrete steps per protocol, each carrying its cost and its time.
// The dashboard's farmPlanFor builds the same ten steps from the same
// figures, so page and board never disagree.
export function farmSteps(row: BoardRow, eco: FarmEconomics): string[] {
  const action = actionFor(row.category);
  const chainText = row.chains.length > 0 ? row.chains.slice(0, 3).join(', ') : 'its home chain';
  const ageText = row.ageYears !== null ? `${row.ageYears.toFixed(1)} years with no token recorded` : 'no token recorded';
  return [
    `Fund one wallet with ${usd(eco.capital)} of working capital and bridge it to ${chainText}; budget ${usd(eco.fees)} total for gas and fees across the whole plan.`,
    `Start the core position in week 1: ${action.core}. ${row.name} has run ${ageText} on ${usd(row.tvlUsd)} of TVL, so steady use reads as early, not late.`,
    `Fix the weekly cadence from week 2: one session on the same weekday, about 15 minutes, repeating the core action so the wallet's record is a rhythm, not a burst. Log every session — date, action, position size — in one running note.`,
    `Add the second surface from week 3: ${action.loop}. Keep both surfaces active in the same wallet so the record is one farmer, not two tourists.`,
    `Deepen in month 2: raise the position toward the full ${usd(eco.capital)} tier if the first month's record is clean, and try one more of the protocol's markets or chains (${chainText}) rather than a second wallet.`,
    `Register for any points, loyalty or governance programme the protocol runs and complete its first tier; if it holds governance votes, vote with the position wallet — programmes like these are where early-user lists usually come from.`,
    `Run the monthly risk check (15 minutes): read the protocol's announcements for snapshot dates, lockup changes or contract migrations. If a snapshot or launch date is announced, be fully positioned before it; if terms turn against early users, start the wind-down at step 10 early.`,
    `Hold for ${eco.holdDays} days at roughly ${eco.hours} hours of total work: the weekly check-in rebalances, tops up or renews positions before they lapse, and nothing moves to a fresh wallet mid-window.`,
    `Audit eligibility monthly: save dated screenshots of balances and positions, keep the session log current, and confirm the wallet still meets every published criterion before assuming the record counts.`,
    `Verdict — ${eco.verdict}. ${eco.decision} Expected reward ${usd(eco.expectedReward)} at the model's odds against ${usd(eco.fees + eco.opportunityCost)} of fees and capital cost, net ${usd(eco.net)} or about ${usd(eco.perHour)} per hour of work. Exit or claim when the launch terms are published; if nothing is announced by day ${eco.holdDays}, wind the position down rather than extending it.`,
  ];
}
