// Token Launch Radar v3 — the page's working code: board, generated
// farm plans, palette, compare dialog, sandbox refit, all from data.js.
'use strict';
const R = window.RADAR, META = R.meta, CV = META.curve;
// Row fields: slug, name, cat, chain, nChains, tvl, 7d %, age, implied,
// range lo/hi, odds, expected, farm $/hr, verdict, watchlist, rank range.
const F = { slug: 0, name: 1, cat: 2, chain: 3, nChains: 4, tvl: 5, g7: 6, age: 7, implied: 8, lo: 9, hi: 10, odds: 11, expected: 12, perHour: 13, verdict: 14, wl: 15, rLo: 16, rHi: 17 };
const VERDICTS = ['Watch only', 'Marginal', 'Worth farming', 'Farm first'];
const VDEC = ['Do not farm — watch only', 'Only with idle capital', 'Farm it', 'Farm this first'];
const DECISIONS = [
  'Decision: do NOT farm — the expected reward does not cover fees plus the capital charge. Watch for a launch announcement only; spend no capital here.',
  'Decision: farm only with idle capital — the margin over cost is thin and disappears if fees rise.',
  'Decision: farm it — expected reward covers fees and the capital charge with room to spare.',
  'Decision: farm this first — the expected reward clears fees and capital cost by the widest margin on the board.'];
// data.js ships delimiter-joined strings; split them back to figures.
const rows = R.rows.split(';').map((rec, i) => {
  const a = rec.split('|');
  const implied = Number(a[8]) * 10000, odds = Number(a[9]) / 1000, rank = i + 1;
  const r = [a[0], a[1], a[2], a[3], Number(a[4]), Number(a[5]) * 10000, a[6] === '' ? null : Number(a[6]), a[7] === '' ? null : Number(a[7]), implied, Math.round(implied * CV.lo), Math.round(implied * CV.hi), odds, Math.round(implied * odds), 0, 0, Number(a[10]), rank - Number(a[11]), rank + Number(a[12])];
  const eco = planEconomics(r);
  r[F.perHour] = Math.round(eco.perHour * 100) / 100;
  r[F.verdict] = eco.perHour >= 25 ? 3 : eco.perHour >= 8 ? 2 : eco.perHour >= 2 ? 1 : 0;
  return { r, rank };
});
const bySlug = new Map(rows.map((x) => [x.r[F.slug], x]));
const TRADING = R.trading.split(';').map((s) => s.split('~'));
const PRODUCTS = R.products.split(';').map((s) => s.split('~'));
const COMPS = R.comps.split(';').map((s) => s.split('~').map(Number));
const $ = (id) => document.getElementById(id);
const U = (n) => (n === null || n === undefined ? '—' : (n < 0 ? '−$' + Math.round(-n).toLocaleString('en-US') : '$' + Math.round(n).toLocaleString('en-US')));
const PC = (n) => (n === null ? '—' : (n > 0 ? '+' : '') + n.toFixed(1) + '%');
const OD = (n) => Math.round(n * 100) + '%';
function renderMasthead() {
  const c = META.counts;
  $('mastMeta').innerHTML = `Snapshot as of <b>${META.asOf}</b><br>${c.total} protocols · floor ${U(META.floor)}<br>Watchlist <b>${c.watchlist}/${c.watchlist}</b> covered`;
  $('integrity').innerHTML = `<b>All ${c.total} protocols accounted for:</b> ${c.candidate} ranked as pre-token launches · ${c.watchlist}/${c.watchlist} watchlist covered · ${c.trading} already trading (register) · ${c.product} products of traded tokens set aside, each with its reason.`;
  $('modelStrip').innerHTML = `Value: robust size curve on <b>${CV.comps}</b> traded comparables, held-out error ×${CV.errAB} / ×${CV.errBA} / ×${CV.err5}, walk-forward ×${CV.walkA} · Odds: peer model, 23 features, cross-validated AUC <b>${META.odds.auc}</b>, Brier ${META.odds.brier} · Extra value terms tested and dropped — see the ablation below`;
}
function renderSignals() {
  $('signals').innerHTML = rows.slice(0, 4).map((x, i) => {
    const r = x.r;
    return `<div class="signal"><div class="s-name">${i + 1}. ${r[F.name]}${r[F.wl] ? '<span class="wb">WL</span>' : ''}</div><div class="s-val">${U(r[F.expected])} expected · ${OD(r[F.odds])} odds</div><div class="s-sub">${U(r[F.implied])} implied — ${VERDICTS[r[F.verdict]]}, ${U(r[F.perHour])}/hr</div></div>`;
  }).join('');
}
let lane = 'ranked', sortKey = 'rank', sortDir = 1;
const sandbox = { oddsW: 1, curveScale: 1 };
function expectedUnder(x) {
  const r = x.r;
  let rel = 1;
  if (sandbox.refit) rel = Math.exp((sandbox.refit.a - CV.a) + (sandbox.refit.b - CV.b) * Math.log(Math.max(1, r[F.tvl])));
  return r[F.implied] * sandbox.curveScale * rel * Math.pow(r[F.odds], sandbox.oddsW);
}
function visibleRows() {
  let list = rows;
  if (lane === 'watchlist') list = list.filter((x) => x.r[F.wl] === 1);
  const q = $('q').value.trim().toLowerCase();
  if (q) list = list.filter((x) => x.r[F.name].toLowerCase().includes(q) || x.r[F.slug].includes(q));
  const cat = $('catFilter').value;
  if (cat) list = list.filter((x) => x.r[F.cat] === cat);
  const chain = $('chainFilter').value;
  if (chain) list = list.filter((x) => x.r[F.chain] === chain);
  if ($('wlOnly').checked) list = list.filter((x) => x.r[F.wl] === 1);
  const key = { rank: (x) => x.rank, name: (x) => x.r[F.name], tvl: (x) => x.r[F.tvl], g7: (x) => x.r[F.g7] ?? -999, age: (x) => x.r[F.age] ?? -1, implied: (x) => x.r[F.implied], odds: (x) => x.r[F.odds], expected: (x) => expectedUnder(x), perhour: (x) => x.r[F.perHour] }[sortKey];
  return [...list].sort((a, b) => { const va = key(a), vb = key(b); return (va < vb ? -1 : va > vb ? 1 : a.rank - b.rank) * sortDir; });
}
function rangeBar(x) {
  const lo = x.r[F.lo], hi = x.r[F.hi];
  const top = Math.max(...rows.slice(0, 40).map((y) => y.r[F.hi]));
  return `<div class="range">${U(lo)} – ${U(hi)}</div><div class="rb"><i style="left:${Math.max(0, (lo / top) * 100)}%;width:${Math.max(2, ((hi - lo) / top) * 100)}%"></i></div>`;
}
function renderBoard() {
  const list = visibleRows();
  $('rows').innerHTML = list.map((x) => {
    const r = x.r;
    return `<tr data-slug="${r[F.slug]}"><td class="num">${x.rank}</td><td class="name">${r[F.name]}${r[F.wl] ? '<span class="wb">WL</span>' : ''}<br><span class="slug">${r[F.slug]} · ${r[F.cat] || 'uncategorised'} · rank range ${r[F.rLo]}–${r[F.rHi]}</span></td><td class="num">${U(r[F.tvl])}</td><td class="num">${PC(r[F.g7])}</td><td class="num">${r[F.age] === null ? '—' : r[F.age].toFixed(1) + 'y'}</td><td class="num">${U(r[F.implied])}</td><td>${rangeBar(x)}</td><td class="num">${OD(r[F.odds])}</td><td class="num"><b>${U(expectedUnder(x))}</b></td><td class="num">${U(r[F.perHour])}</td><td><span class="verdict v${r[F.verdict]}">${VERDICTS[r[F.verdict]]}</span><span class="vdec">${VDEC[r[F.verdict]]}</span></td><td><button class="cb" data-cmp="${r[F.slug]}" type="button">+ Compare</button></td></tr>`;
  }).join('');
  $('rowCount').textContent = `${list.length} of ${rows.length} ranked protocols shown · rank ranges are bootstrap spreads (160 resamples) — no rank here pretends to be exact.`;
  document.querySelectorAll('th.sortable').forEach((th) => {
    const dir = th.dataset.sort === sortKey ? (sortDir === 1 ? ' ↑' : ' ↓') : '';
    th.innerHTML = th.textContent.replace(/ [↑↓]$/, '') + (dir ? `<span class="dir">${dir}</span>` : '');
  });
}
function renderRegister() {
  const el = $('registerList');
  const REASONS = ['category product', 'versioned name', 'wrapped or staked form', 'exchange product'];
  if (lane === 'trading') {
    const rest = R.registers.trading;
    el.innerHTML = `<table><thead><tr><th>Protocol</th><th class="num">TVL</th><th>Status</th></tr></thead><tbody>` + TRADING.map((t) => `<tr><td class="name">${t[0]}</td><td class="num">$${t[1]}M</td><td>Token already trades — tracked, never ranked as a launch</td></tr>`).join('') + `<tr><td class="name">…and ${rest.count} more</td><td class="num">$${rest.tvlM}M combined</td><td>Token already trades — counted here in aggregate so all ${META.counts.trading} are accounted for</td></tr></tbody></table>`;
  } else if (lane === 'products') {
    const rest = R.registers.products;
    el.innerHTML = `<table><thead><tr><th>Protocol</th><th class="num">TVL</th><th>Why it is set aside</th></tr></thead><tbody>` + PRODUCTS.map((t) => `<tr><td class="name">${t[0]}</td><td class="num">$${t[1]}M</td><td class="reason">${REASONS[Number(t[2])]}${t[3] ? ' (' + t[3] + ')' : ''} — a product of a token that already trades cannot launch again</td></tr>`).join('') + `<tr><td class="name">…and ${rest.count} more</td><td class="num">$${rest.tvlM}M combined</td><td class="reason">Set aside on the same rules — counted here in aggregate so all ${META.counts.product} are accounted for</td></tr></tbody></table>`;
  }
}
function renderLane() {
  const isReg = lane === 'trading' || lane === 'products';
  $('board').hidden = isReg;
  $('registerList').hidden = !isReg;
  if (isReg) {
    renderRegister();
    $('rowCount').textContent = lane === 'trading' ? `${TRADING.length} named of ${META.counts.trading} protocols whose token already trades — the comparables the value curve is fitted on.` : `${PRODUCTS.length} named of ${META.counts.product} products set aside with reasons — separated on this register, not silently dropped.`;
  } else renderBoard();
}

// Farm plans, generated here from the row's own figures — the board's
// farm_steps and this page's plan come from the same functions. Two
// stated assumptions drive the economics: a launch sends 6% of implied
// value to early farmers, split across an estimated wallet count.
function capitalFor(tvl) {
  if (tvl >= 5e8) return 25000;
  if (tvl >= 2e8) return 15000;
  if (tvl >= 1e8) return 10000;
  if (tvl >= 5e7) return 6000;
  if (tvl >= 2e7) return 3500;
  if (tvl >= 1e7) return 2000;
  return 1000;
}
function holdDaysFor(age) { return Math.max(45, Math.min(180, Math.round(60 + 20 * (age ?? 1)))); }
function walletsFor(tvl) { return Math.max(60, Math.min(30000, Math.round(tvl / 180000))); }
function feesFor(nChains, cat) {
  const a = cat === 'Dexs' || cat === 'Derivatives' ? 22 : cat === 'Bridge' || cat === 'Canonical Bridge' ? 16 : 10;
  return 18 + 9 * Math.min(nChains, 5) + a;
}
function hoursFor(nChains, holdDays) { return Math.round((3 + 0.8 * Math.min(nChains, 6) + holdDays / 30) * 10) / 10; }
function actionFor(cat) {
  switch (cat) {
    case 'Dexs': return ['make real swaps through the exchange weekly, sized to the capital tier, so volume and fees accrue to one wallet', 'provide liquidity to the busiest pair and leave it in place between rebalances'];
    case 'Lending': return ['supply the capital as collateral and run a conservative borrow loop, health factor above 1.6', 'rotate part of the supply through the protocol\'s other markets monthly — not a single deposit'];
    case 'Bridge': case 'Canonical Bridge': return ['route transfers through the bridge in both directions weekly instead of a faster competitor', 'land the bridged funds in the destination product and use them there, so both sides see the wallet'];
    case 'Derivatives': return ['trade the perpetual markets with the capital as margin — small size, steady cadence', 'keep a position or resting orders live between sessions, so the wallet reads as a regular'];
    case 'Liquid Staking': case 'Liquid Restaking': case 'Restaking': return ['stake the capital through the protocol and hold the receipt token in the same wallet all window', 're-deposit the receipt into the protocol\'s own vaults where offered'];
    case 'Yield': case 'Yield Aggregator': return ['deposit the capital into the flagship vault and leave it compounding all window', 'split a minority share across a second vault, for breadth as well as size'];
    case 'Payments': return ['route real payments through the protocol weekly, however small, from the funded wallet', 'hold a working balance between payments, so the wallet is a user, not a passer-by'];
    default: return ['use the protocol\'s core product weekly with the funded wallet — deposits, positions or transactions it can attribute', 'add a second surface of the same protocol (market, chain or product line) in month two'];
  }
}
function planEconomics(r, capOverride, holdOverride) {
  const capital = capOverride ?? capitalFor(r[F.tvl]);
  const holdDays = holdOverride ?? holdDaysFor(r[F.age]);
  const fees = feesFor(r[F.nChains], r[F.cat]);
  const hours = hoursFor(r[F.nChains], holdDays);
  const wallets = walletsFor(r[F.tvl]);
  const expectedReward = (r[F.implied] * r[F.odds] * META.farmerShare) / wallets;
  const opportunityCost = capital * 0.08 * (holdDays / 365);
  const net = expectedReward - fees - opportunityCost;
  return { capital, holdDays, fees, hours, wallets, expectedReward, opportunityCost, net, perHour: net / hours };
}
const MATRIX_CAPS = [1000, 3500, 10000, 25000], MATRIX_HOLDS = [45, 90, 180];
function matrixHtml(r) {
  let h = `<table class="matrix"><tr><th>Capital \\ hold</th>${MATRIX_HOLDS.map((d) => `<th>${d} days</th>`).join('')}</tr>`;
  for (const cap of MATRIX_CAPS) {
    h += `<tr><th>${U(cap)}</th>` + MATRIX_HOLDS.map((d) => { const v = planEconomics(r, cap, d).perHour; return `<td class="${v >= 0 ? 'pos' : 'neg'}">${U(v)}/hr</td>`; }).join('') + '</tr>';
  }
  return h + '</table>';
}
function farmPlanFor(r) {
  const eco = planEconomics(r);
  const [core, loop] = actionFor(r[F.cat]);
  const ageText = r[F.age] === null ? 'no token recorded' : `${r[F.age].toFixed(1)} years with no token recorded`;
  const v = r[F.verdict];
  return [
    `Fund one wallet with ${U(eco.capital)} of working capital and bridge it to ${r[F.chain] || 'its home chain'}; budget ${U(eco.fees)} total for gas and fees across the plan.`,
    `Start the core position in week 1: ${core}. ${r[F.name]} has run ${ageText} on ${U(r[F.tvl])} of TVL, so steady use reads as early, not late.`,
    `Fix the weekly cadence from week 2: one 15-minute session on the same weekday, repeating the core action — a rhythm, not a burst. Log every session (date, action, size) in one note.`,
    `Add the second surface from week 3: ${loop}. Keep both surfaces in the same wallet, so the record is one farmer, not two tourists.`,
    `Deepen in month 2: build toward the full ${U(eco.capital)} tier if month one is clean, and try one more of the protocol's markets or chains rather than a second wallet.`,
    `Join any points, loyalty or governance programme the protocol runs and complete its first tier; vote with the position wallet where it holds votes — early-user lists usually come from programmes like these.`,
    `Monthly risk check (15 minutes): scan announcements for snapshot dates, lockup changes or migrations. If a launch date is announced, be fully positioned before it; if terms turn against early users, wind down early.`,
    `Hold for ${eco.holdDays} days at roughly ${eco.hours} hours of total work: the weekly check-in rebalances, tops up or renews positions before they lapse, and nothing moves to a fresh wallet mid-window.`,
    `Audit eligibility monthly: dated screenshots of balances and positions, the session log current, and a check that the wallet still meets every published criterion.`,
    `Verdict — ${VERDICTS[v]}. ${DECISIONS[v]} Expected reward ${U(eco.expectedReward)} at the model's odds against ${U(eco.fees + eco.opportunityCost)} of fees and capital cost, net ${U(eco.net)}, about ${U(eco.perHour)} per hour. Exit or claim when launch terms are published; if nothing is announced by day ${eco.holdDays}, wind the position down.`,
  ];
}
// The open farm plan: all ten steps on the page, not behind a click.
function renderFarmSpot(slug) {
  const x = bySlug.get(slug) || rows[0];
  const r = x.r, eco = planEconomics(r);
  $('farmSpot').innerHTML = `<h2>Open farm plan — ${r[F.name]} (rank #${x.rank})</h2><p class="pn">All ten steps, generated on this page from ${r[F.name]}'s own figures — the same plan the detail view and board.json carry.</p><div class="decision"><b>${VERDICTS[r[F.verdict]]}.</b> ${DECISIONS[r[F.verdict]]}</div><ol class="steps">${farmPlanFor(r).map((s) => `<li>${s}</li>`).join('')}</ol><p class="cost">Capital ${U(eco.capital)} · fees ${U(eco.fees)} · hold ${eco.holdDays} days · ~${eco.hours} hours of work · ~${eco.wallets.toLocaleString('en-US')} estimated competing wallets</p><h3>Farm matrix — net $/hour by capital × horizon</h3>${matrixHtml(r)}`;
}
// Detail drawer
let drawerSlug = null, drawerTab = 'overview';
function openDrawer(slug, tab) {
  drawerSlug = slug;
  drawerTab = tab || 'overview';
  const x = bySlug.get(slug);
  if (!x) return;
  const r = x.r, eco = planEconomics(r);
  const tabs = [['overview', 'Overview'], ['value', 'Value working'], ['farm', 'Farm plan']].map(([k, label]) => `<button class="dtb ${drawerTab === k ? 'active' : ''}" data-dtab="${k}" type="button">${label}</button>`).join('');
  let body = '';
  if (drawerTab === 'overview') {
    body = `<dl class="kv"><dt>Board rank</dt><dd>#${x.rank} of ${rows.length} — bootstrap rank range <b>${r[F.rLo]}–${r[F.rHi]}</b> (160 resamples)</dd><dt>TVL</dt><dd>${U(r[F.tvl])} across ${r[F.nChains]} chain(s), first: ${r[F.chain] || '—'}</dd><dt>7-day change</dt><dd>${PC(r[F.g7])}</dd><dt>Tokenless age</dt><dd>${r[F.age] === null ? 'not recorded' : r[F.age].toFixed(2) + ' years'}</dd><dt>Watchlist</dt><dd>${r[F.wl] ? 'Yes — snapshot watchlist' : 'Below the floor; found by the radar'}</dd><dt>Implied value</dt><dd>${U(r[F.implied])} (range ${U(r[F.lo])} – ${U(r[F.hi])})</dd><dt>Peer odds</dt><dd>${OD(r[F.odds])}</dd><dt>Expected value</dt><dd><b>${U(r[F.expected])}</b></dd><dt>Farm verdict</dt><dd><span class="verdict v${r[F.verdict]}">${VERDICTS[r[F.verdict]]}</span> — net ${U(eco.net)}, about ${U(eco.perHour)} per hour</dd></dl><div class="decision">${DECISIONS[r[F.verdict]]}</div>`;
  } else if (drawerTab === 'value') {
    const pooled = Math.exp(CV.a + CV.b * Math.log(Math.max(1, r[F.tvl])));
    const offFactor = r[F.implied] / pooled;
    body = `<div class="working">size curve (fitted on ${CV.comps} traded comparables):\nlog(mcap) = ${CV.a} + ${CV.b} x log(tvl) + shrunk category offset\npooled curve value for ${r[F.name]} at ${U(r[F.tvl])} TVL: ${U(pooled)}\nx category offset for ${r[F.cat] || 'uncategorised'} (x${offFactor.toFixed(3)})\n= implied value ${U(r[F.implied])}\nwhat moves the value: size (the curve) and category (the offset) —\n7d growth and age were fitted as extra terms and DROPPED (ablation below)\nrange from the curve's residual quartiles: ${U(r[F.lo])} – ${U(r[F.hi])}\nheld-out honesty: split-half x${CV.errAB} / x${CV.errBA}, 5-fold x${CV.err5},\nwalk-forward x${CV.walkA} / x${CV.walkB} · rank range #${r[F.rLo]} – #${r[F.rHi]}\npeer odds ${OD(r[F.odds])}: logistic fit on all ${META.counts.total} records,\n23 features, AUC ${META.odds.auc} (5-fold) / ${META.odds.split} (split-half),\nBrier ${META.odds.brier} (base rate ${META.odds.base})\nexpected value = implied x odds = ${U(r[F.expected])}</div>`;
  } else {
    body = `<div class="decision"><b>${VERDICTS[r[F.verdict]]}.</b> ${DECISIONS[r[F.verdict]]}</div><ol class="steps">${farmPlanFor(r).map((s) => `<li>${s}</li>`).join('')}</ol><p class="cost">Capital ${U(eco.capital)} · fees ${U(eco.fees)} · hold ${eco.holdDays} days · ~${eco.hours} hours of work · ~${eco.wallets.toLocaleString('en-US')} estimated competing wallets</p><h3>Farm matrix — net $/hour by capital × horizon</h3>${matrixHtml(r)}`;
  }
  $('drawerBody').innerHTML = `<h2>${r[F.name]}</h2><div class="d-sub">${r[F.slug]} · ${r[F.cat] || 'uncategorised'} · rank #${x.rank}</div><div class="dts">${tabs}</div>${body}<p style="margin-top:16px"><button class="act-btn" data-cmp="${r[F.slug]}" type="button">+ Compare</button> <button class="act-btn" data-farm="${r[F.slug]}" type="button">Open farm plan</button></p>`;
  $('drawer').hidden = false;
  $('scrim').hidden = false;
}
function closeDrawer() { $('drawer').hidden = true; $('scrim').hidden = true; drawerSlug = null; }

// Compare dialog: up to three protocols side by side, matrix included.
const compare = [];
function renderCompare() {
  $('cmpOpen').textContent = `Compare (${compare.length})`;
  if (compare.length === 0) {
    $('cmpBody').innerHTML = '<p class="pn">Use + Compare on any row or detail view to put up to three protocols side by side here.</p>';
    return;
  }
  $('cmpBody').innerHTML = compare.map((slug) => {
    const x = bySlug.get(slug), r = x.r, eco = planEconomics(r);
    return `<div class="cc"><h3>#${x.rank} ${r[F.name]}</h3><dl class="kv"><dt>TVL</dt><dd>${U(r[F.tvl])}</dd><dt>Implied</dt><dd>${U(r[F.implied])}</dd><dt>Range</dt><dd>${U(r[F.lo])} – ${U(r[F.hi])}</dd><dt>Rank range</dt><dd>#${r[F.rLo]} – #${r[F.rHi]}</dd><dt>Odds</dt><dd>${OD(r[F.odds])}</dd><dt>Expected</dt><dd><b>${U(expectedUnder(x))}</b></dd><dt>Farm net</dt><dd>${U(eco.net)} (${U(eco.perHour)}/hr)</dd><dt>Verdict</dt><dd><span class="verdict v${r[F.verdict]}">${VERDICTS[r[F.verdict]]}</span></dd></dl>${matrixHtml(r)}<p class="pn">${DECISIONS[r[F.verdict]]}</p></div>`;
  }).join('');
}
function toggleCompare(slug) {
  const at = compare.indexOf(slug);
  if (at >= 0) compare.splice(at, 1);
  else { compare.push(slug); if (compare.length > 3) compare.shift(); }
  renderCompare();
}
function openCompare() { renderCompare(); $('cmpDialog').hidden = false; $('scrim').hidden = false; }
function closeCompare() { $('cmpDialog').hidden = true; if ($('drawer').hidden) $('scrim').hidden = true; }
// Command palette (Ctrl+K): jump to any protocol, lane or action.
const COMMANDS = [
  ['Go to ranked board', 'lane', () => setLane('ranked')],
  ['Go to watchlist', 'lane', () => setLane('watchlist')],
  ['Go to already-trading register', 'lane', () => setLane('trading')],
  ['Go to set-aside register', 'lane', () => setLane('products')],
  ['Toggle compact view', 'action', () => toggleCompact()],
  ['Open compare dialog', 'action', () => openCompare()],
  ['Refit size curve in browser', 'action', () => refitInBrowser()],
];
let palItems = [], palSel = 0;
function palRender() {
  const q = $('palInput').value.trim().toLowerCase();
  const items = [];
  for (const [label, kind, fn] of COMMANDS) if (!q || label.toLowerCase().includes(q)) items.push({ label, kind, fn });
  for (const x of rows) {
    const r = x.r;
    if (!q || r[F.name].toLowerCase().includes(q) || r[F.slug].includes(q)) items.push({ label: `${r[F.name]} — #${x.rank}, ${U(r[F.expected])} expected`, kind: 'protocol', fn: () => openDrawer(r[F.slug], 'overview') });
    if (items.length >= 40) break;
  }
  palItems = items.slice(0, 12);
  palSel = Math.min(palSel, Math.max(0, palItems.length - 1));
  $('palList').innerHTML = palItems.map((it, i) => `<div class="pi ${i === palSel ? 'sel' : ''}" data-pal="${i}">${it.label}<span class="pk">${it.kind}</span></div>`).join('') || '<div class="pi">No match</div>';
}
function openPalette() { $('palette').hidden = false; palSel = 0; $('palInput').value = ''; palRender(); $('palInput').focus(); }
function closePalette() { $('palette').hidden = true; }
function palRun() { const it = palItems[palSel]; closePalette(); if (it) it.fn(); }
// Sandbox: live re-derivation and an in-browser refit.
function refitInBrowser() {
  const pts = COMPS.map(([t, m]) => [Math.log(t * 10000), Math.log(m * 10000)]);
  const n = pts.length;
  const mx = pts.reduce((s, p) => s + p[0], 0) / n, my = pts.reduce((s, p) => s + p[1], 0) / n;
  let sxy = 0, sxx = 0;
  for (const [x, y] of pts) { sxy += (x - mx) * (y - my); sxx += (x - mx) * (x - mx); }
  const b = sxy / sxx, a = my - b * mx;
  sandbox.refit = { a, b };
  $('refitOut').textContent = `Browser refit on ${n} comparables: log(mcap) = ${a.toFixed(3)} + ${b.toFixed(3)} x log(tvl) (server's robust fit: ${CV.a} + ${CV.b}). Board now uses the browser curve.`;
  renderBoard();
}
function applySandbox() {
  $('wOddsVal').textContent = `x${sandbox.oddsW.toFixed(2)}`;
  $('wCurveVal').textContent = `x${sandbox.curveScale.toFixed(2)}`;
  if (lane === 'ranked' || lane === 'watchlist') renderBoard();
}
// Model panel, including the term-ablation table.
function renderModelPanel() {
  const c = META.counts;
  const abl = META.terms.map((t) => `<tr><td>${t[0]}</td><td>${t[1]}</td><td>×${t[2]} / ×${t[3]} / ×${t[4]}</td><td>${t[5] ? 'KEPT' : 'DROPPED'}</td></tr>`).join('');
  $('modelBody').innerHTML = `
<h3>The value model</h3>
<p>A robust (Huber) log-log size curve, <code>log(mcap) = a + b·log(tvl) + category offset</code>. Of the protocols with a recorded market cap, ${CV.trimmed} whose multiple sits outside the central 80% are set aside as unrepresentative, leaving <code>${CV.comps}</code> comparables. Category offsets shrink toward the pooled curve (k = 6). Fitted: <code>a = ${CV.a}</code>, <code>b = ${CV.b}</code>. The board ranks by expected value (implied × peer odds). What moves a value is exactly two things: size on the curve, and the category offset.</p>
<h3>Every term on trial — the ablation</h3>
<p>Two extra terms were candidates (v2 shipped both, hand-set). Each was fitted on the comparables and kept only if it improved <b>both</b> split-half directions <b>and</b> the 5-fold pass. Base errors: ×${CV.errAB} / ×${CV.errBA} / ×${CV.err5}.</p>
<table><thead><tr><th>Term</th><th>Fitted coef</th><th>Held-out with term (AB / BA / 5-fold)</th><th>Verdict</th></tr></thead><tbody>${abl}</tbody></table>
<p>Both failed at least one held-out test, so <b>neither is in the model</b>. The growth coefficient the data supports is ≈0.02 log units; v2's hand-set term implied ≈0.36. Honest shrinkage beats a confident guess.</p>
<h3>Tested, not asserted</h3>
<p>Held-out: split-half both directions, median error <code>×${CV.errAB}</code> / <code>×${CV.errBA}</code>; 5-fold <code>×${CV.err5}</code>. Walk-forward — fit on the earliest-listed 60% / 75%, test on the later-listed rest: <code>×${CV.walkA}</code> / <code>×${CV.walkB}</code>. Read honestly: a typical implied value lands within roughly a factor of three of where a comparable trades. Each row's range is the residual interquartile band; every row carries a bootstrap rank range (160 resamples).</p>
<h3>The peer odds</h3>
<p>A logistic model on all ${c.total} protocols, label "a token is recorded", 23 features from the snapshot alone: category launch share (leave-one-out), log TVL and its square, size relative to the category median, category size, age and its square, chain count, growth and its size, missing-data flags, membership of the ten most common chains. Tested twice: 5-fold AUC <code>${META.odds.auc}</code>, Brier <code>${META.odds.brier}</code>; split-half AUC <code>${META.odds.split}</code>; base rate ${META.odds.base}. For a pre-token protocol the score is resemblance to protocols that did launch — not a promise that one will.</p>
<h3>Separation before ranking</h3>
<p>${c.trading} protocols already record a token: they are the comparables, on the Already trading register. ${c.product} more record no token but are products of one that trades (wrapped, staked, bridged, versioned) or exchange products: the Set aside register, each with its reason. Only the remaining ${c.candidate} are ranked; all ${c.watchlist} watchlist protocols are among them.</p>
<h3>Farm economics</h3>
<p>Every row carries a ten-step farm plan — open on this page for the leading protocol — a 2D farm matrix (capital × horizon) in the detail view and compare dialog, and a verdict written as a decision, including "do not farm" where the reward does not cover the cost. Capital, fees and hold window come from the protocol's own figures, generated by the functions on this page. The verdict assumes a launch sends <code>${Math.round(META.farmerShare * 100)}%</code> of implied value to early farmers, split across an estimated wallet count that grows with TVL, with capital charged at 8% a year for the hold.</p>`;
}
// Wiring
function setLane(next) {
  lane = next;
  document.querySelectorAll('.tab').forEach((u) => u.classList.toggle('active', u.dataset.lane === lane));
  renderLane();
}
function toggleCompact() {
  const on = document.body.classList.toggle('compact');
  $('compactBtn').setAttribute('aria-pressed', on ? 'true' : 'false');
}
function fillFilters() {
  const cats = [...new Set(rows.map((x) => x.r[F.cat]).filter(Boolean))].sort();
  $('catFilter').innerHTML = '<option value="">All categories</option>' + cats.map((c) => `<option>${c}</option>`).join('');
  const chains = [...new Set(rows.map((x) => x.r[F.chain]).filter(Boolean))].sort();
  $('chainFilter').innerHTML = '<option value="">All chains</option>' + chains.map((c) => `<option>${c}</option>`).join('');
}
function init() {
  renderMasthead();
  renderSignals();
  fillFilters();
  renderModelPanel();
  renderFarmSpot(rows[0].r[F.slug]);
  renderCompare();
  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => setLane(t.dataset.lane)));
  for (const id of ['q', 'catFilter', 'chainFilter', 'wlOnly']) $(id).addEventListener('input', () => { if (lane === 'ranked' || lane === 'watchlist') renderBoard(); });
  document.querySelectorAll('th.sortable').forEach((th) => th.addEventListener('click', () => {
    if (sortKey === th.dataset.sort) sortDir *= -1;
    else { sortKey = th.dataset.sort; sortDir = sortKey === 'name' ? 1 : -1; }
    renderBoard();
  }));
  document.addEventListener('click', (e) => {
    const cmp = e.target.closest('[data-cmp]');
    if (cmp) { toggleCompare(cmp.dataset.cmp); return; }
    const farm = e.target.closest('[data-farm]');
    if (farm) { renderFarmSpot(farm.dataset.farm); closeDrawer(); document.getElementById('farmSpot').scrollIntoView(); return; }
    const pal = e.target.closest('[data-pal]');
    if (pal) { palSel = Number(pal.dataset.pal); palRun(); return; }
    const dtab = e.target.closest('[data-dtab]');
    if (dtab && drawerSlug) { openDrawer(drawerSlug, dtab.dataset.dtab); return; }
    const tr = e.target.closest('tbody tr[data-slug]');
    if (tr) openDrawer(tr.dataset.slug, 'overview');
  });
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('palette').hidden ? openPalette() : closePalette(); return; }
    if (e.key === 'Escape') { closePalette(); closeCompare(); closeDrawer(); return; }
    if (!$('palette').hidden) {
      if (e.key === 'ArrowDown') { e.preventDefault(); palSel = Math.min(palSel + 1, palItems.length - 1); palRender(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); palSel = Math.max(palSel - 1, 0); palRender(); }
      if (e.key === 'Enter') { e.preventDefault(); palRun(); }
    }
  });
  $('palInput').addEventListener('input', () => { palSel = 0; palRender(); });
  $('drawerClose').addEventListener('click', closeDrawer);
  $('cmpClose').addEventListener('click', closeCompare);
  $('cmpOpen').addEventListener('click', openCompare);
  $('compactBtn').addEventListener('click', toggleCompact);
  $('scrim').addEventListener('click', () => { closeDrawer(); closeCompare(); });
  $('wOdds').addEventListener('input', (e) => { sandbox.oddsW = e.target.value / 100; applySandbox(); });
  $('wCurve').addEventListener('input', (e) => { sandbox.curveScale = e.target.value / 100; applySandbox(); });
  $('refitBtn').addEventListener('click', refitInBrowser);
  $('resetBtn').addEventListener('click', () => {
    sandbox.oddsW = 1; sandbox.curveScale = 1; sandbox.refit = null;
    $('wOdds').value = 100; $('wCurve').value = 100;
    $('refitOut').textContent = '';
    applySandbox();
  });
  applySandbox();
  renderLane();
  // Deep links (also how screenshots are framed): #p= detail, #lane=,
  // #cat=, #cmp=a,b,c compare dialog, #farm= the open plan.
  const hash = new URLSearchParams(location.hash.slice(1));
  if (hash.get('lane')) setLane(hash.get('lane'));
  if (hash.get('cat')) { $('catFilter').value = hash.get('cat'); renderBoard(); }
  if (hash.get('farm')) renderFarmSpot(hash.get('farm'));
  if (hash.get('cmp')) { compare.length = 0; for (const s of hash.get('cmp').split(',').slice(0, 3)) if (bySlug.has(s)) compare.push(s); openCompare(); }
  if (hash.get('p')) openDrawer(hash.get('p'), hash.get('tab') || 'overview');
}
init();
