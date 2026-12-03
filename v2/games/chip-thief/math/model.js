// Chip Thief V2 - the rules, as one pure module (MATH-008). This file is the model: the simulator runs it, and the game
// engine will run the same code, so there is one statement of the rules. It decides outcomes from a random source and
// the saved container counts, and nothing else. It is NOT certified.
//
// Rules (GAME_DESIGN_DOCUMENT.md sections 3 to 6, approved 2026-12-01):
// - Five reels of 4-5-5-5-4 cells. Every cell is drawn independently from its reel's published table (65,536 parts).
// - All-ways: a symbol on adjacent reels from reel 1 pays (pay for that length) x (ways), from its minimum length.
// - A gull covers one reel for the paid cycle. After ways are paid, each collectible on a covered reel is collected:
//   it pays its cash value and adds one item to its container. Paid and collected cells are removed, cells above fall,
//   new cells are drawn, and the picture is evaluated again, until a step has no win and no collection.
// - A container holding its number opens after the cycle: Feeding Frenzy free spins. MINI = night tables, MAJOR = three
//   reels covered, GRAND = cash values multiplied. A container that fills in the round adds its feature and more spins.
// - The total for a paid cycle, round included, is capped at the maximum win.
// Amounts are integer coins; the stake is P.stake coins.

export const SYMBOLS = ['LOB', 'FSH', 'SUN', 'HUT', 'DCK', 'A', 'K', 'Q', 'J', 'T', 'WILD', 'FRY', 'WAL', 'RNG'];
export const WILD = 10, FRY = 11, WAL = 12, RNG = 13;
export const TYPES = ['MINI', 'MAJOR', 'GRAND'];

// Small fast generator for simulation and tests (sfc32). Returns unsigned 32-bit integers. The demo and any real
// deployment supply their own source through the same interface.
export function sfc32(seed) {
  let a = 0x9e3779b9 ^ seed, b = 0x243f6a88 ^ (seed * 2654435761 >>> 0), c = 0xb7e15162 ^ (seed >>> 7), d = 1;
  const next = () => { a |= 0; b |= 0; c |= 0; d |= 0; const t = (a + b | 0) + d | 0; d = d + 1 | 0; a = b ^ b >>> 9; b = c + (c << 3) | 0; c = c << 21 | c >>> 11; c = c + t | 0; return t >>> 0; };
  for (let i = 0; i < 20; i++) next();
  return next;
}

// Turn relative weights into integer parts of 65,536 (largest remainder), so every probability is exact and published.
export function parts(weights) {
  const tot = weights.reduce((a, b) => a + b, 0), raw = weights.map(w => w / tot * 65536), out = raw.map(Math.floor);
  let left = 65536 - out.reduce((a, b) => a + b, 0);
  raw.map((x, i) => [x - out[i], i]).sort((p, q) => q[0] - p[0]).forEach(([, i]) => { if (left > 0) { out[i]++; left--; } });
  return out;
}
const lookup = p => { const t = new Uint8Array(65536); let k = 0; p.forEach((n, s) => { t.fill(s, k, k + n); k += n; }); return t; };

export function build(P) {
  const rows = P.rows, tabs = { day: P.tables.day.map(lookup), night: P.tables.night.map(lookup) };
  const cash = [FRY, WAL, RNG].map(s => { const c = P.cash[SYMBOLS[s]], t = new Uint16Array(256); let k = 0; c.parts.forEach((n, i) => { t.fill(c.values[i], k, k + n); k += n; }); return t; });
  const pay = SYMBOLS.slice(0, WILD).map(s => P.pays[s]), minLen = SYMBOLS.slice(0, WILD).map(s => P.minLen[s]);
  const need = P.need, cap = P.maxWin * P.stake;
  const grid = rows.map(n => new Uint8Array(n)), cnt = rows.map(() => new Uint8Array(14)), kill = new Uint16Array(5);

  // One spin with its tumbles. covered: bit mask of reels. Returns coins won. Updates counts, stats and the recorder.
  function play(rng, tab, covered, st, counts, budget, rec) {
    for (let r = 0; r < 5; r++) { const g = grid[r], t = tab[r]; for (let i = 0; i < g.length; i++) g[i] = t[rng() >>> 16]; }
    let total = 0, step = 0;
    for (;;) {
      let win = 0, took = 0; kill.fill(0);
      for (let r = 0; r < 5; r++) { const c = cnt[r], g = grid[r]; c.fill(0); for (let i = 0; i < g.length; i++) c[g[i]]++; }
      const wins = rec ? [] : null;
      for (let s = 0; s < WILD; s++) {
        let ways = cnt[0][s]; if (!ways) continue;
        let n = 1;
        for (let r = 1; r < 5; r++) { const c = cnt[r][s] + cnt[r][WILD]; if (!c) break; ways *= c; n++; }
        if (n >= minLen[s]) {
          const p = pay[s][n - 3] * ways; win += p;
          for (let r = 0; r < n; r++) kill[r] |= 1 << s | (r ? 1 << WILD : 0);
          if (rec) wins.push({ symbol: SYMBOLS[s], count: n, ways, pay: p });
        }
      }
      const collects = rec ? [] : null; let got = 0;
      for (let r = 0; r < 5; r++) {
        if (!(covered >> r & 1)) continue;
        const g = grid[r];
        for (let i = 0; i < g.length; i++) {
          const c = g[i]; if (c < FRY) continue;
          const t = c - FRY, v = cash[t][rng() >>> 24], m = st.mult;
          got += v * m; counts[t]++; took++; kill[r] |= 1 << c; st.items[t]++;
          if (c === RNG && m > 1 && m < st.max) st.mult = Math.min(st.max, m + st.step);
          if (rec) collects.push({ id: `${rec.id}.${step}.${r}.${i}`, reel: r, row: i, type: TYPES[t], value: v, mult: m, pay: v * m, countAfter: counts[t] });
        }
      }
      if (step === 0) { st.firstWays += win; st.firstItems += took; }
      st.ways += win; st.cash += got; total += win + got;
      if (rec) rec.steps.push({ grid: grid.map(g => Array.from(g)), wins, collects, pay: win + got });
      if (!win && !took) break;
      step++;
      const cur = rec ? rec.steps[rec.steps.length - 1] : null;
      if (cur) { cur.removed = []; cur.added = [[], [], [], [], []]; }
      for (let r = 0; r < 5; r++) {                         // remove, let the rest fall, draw new cells at the top
        const k = kill[r]; if (!k) continue;
        const g = grid[r], t = tab[r]; let w = g.length - 1;
        for (let i = g.length - 1; i >= 0; i--) { if (!(k >> g[i] & 1)) g[w--] = g[i]; else if (cur) cur.removed.push([r, i]); }
        const fresh = w + 1;
        for (; w >= 0; w--) g[w] = t[rng() >>> 16];
        if (cur) cur.added[r] = Array.from(g.subarray(0, fresh));        // the new cells, top to bottom
      }
      if (total >= budget) break;
    }
    st.steps = step;
    return total;
  }
  const pick = (rng, n) => {                                // n distinct reels, as a bit mask
    const one = () => { let x; do x = rng() >>> 29; while (x > 4); return x; };          // 0..4 with no bias
    if (n === 1) return 1 << one();
    let m = 0, c = 0; while (c < n) { const r = one(); if (!(m >> r & 1)) { m |= 1 << r; c++; } } return m;
  };

  // Feeding Frenzy: the free spins. active: bit mask of the features on at the start. counts: the containers the round
  // fills. total: coins already won in this cycle; lim: the most the cycle may pay. rr, if given, receives every spin.
  function frenzy(rng, active, counts, st, total, lim, fsStart, rr) {
    let left = fsStart, played = 0; st.mult = active & 4 ? P.multStart : 1; st.ways = st.cash = 0;
    // While all three features are on, the multiplier follows the stronger rules in P.crew (if any).
    const crew = P.crew, rules = () => { const all = crew && active === 7; st.step = all ? crew.multStep : 1; st.max = all ? crew.multMax : P.multMax; };
    rules();
    while (left > 0 && played < P.fsMax && total < lim) {
      left--; played++;
      const sp = rr ? { id: `${rr.id}.f${played}`, steps: [], covered: 0 } : null;
      const c2 = pick(rng, active & 2 ? 3 : 1); if (sp) sp.covered = c2;
      total += play(rng, active & 1 ? tabs.night : tabs.day, c2, st, counts, lim - total, sp);
      let added = 0;
      for (let i = 0; i < 3; i++) if (counts[i] >= need[i]) {
        counts[i] -= need[i]; left += P.fsAdd; added |= 1 << i;
        const all = active === 7;                          // a fill counts for the multiplier only if all three were already on
        if (!(active >> i & 1)) { active |= 1 << i; if (i === 2) st.mult = P.multStart; rules(); }
        if (all && crew) st.mult = Math.min(st.max, st.mult + crew.fillAdd);
      }
      if (sp) { sp.added = added; sp.active = active; sp.left = left; sp.mult = st.mult; sp.countsAfter = Array.from(counts); rr.spins.push(sp); }
    }
    st.played = played; st.active = active;
    return total;
  }

  // A bought round (P.buy[name]): Feeding Frenzy on its own, with the option's features on from the first spin and the
  // option's own containers. The player's saved containers are not read or changed; what is left in the round's
  // containers when it ends is discarded. There is no base spin. Returns coins won, capped at the option's maximum.
  function bought(rng, name, S, rec) {
    const o = P.buy.options[name], st = S.st, lim = P.buy.maxWin * P.stake, counts = [...o.start];
    st.firstWays = st.firstItems = 0;
    if (rec) rec.round = { id: rec.id, opened: o.features, spins: [] };
    let total = frenzy(rng, o.features, counts, st, 0, lim, o.fsStart || P.fsStart, rec && rec.round);
    if (total >= lim) { S.capped++; S.capLost += total - lim; total = lim; }
    return total;
  }

  // A paid cycle. counts is the player's saved container state for this stake and is updated in place.
  // S collects statistics (simulation); rec, if given, receives the full outcome for presentation.
  function cycle(rng, counts, S, rec) {
    const st = S.st; st.mult = 1; st.ways = st.cash = st.firstWays = st.firstItems = 0;
    if (rec) { rec.base = { id: rec.id, steps: [] }; rec.base.covered = 0; }
    const cov = pick(rng, 1); if (rec) rec.base.covered = cov;
    let total = play(rng, tabs.day, cov, st, counts, cap, rec && rec.base);
    S.baseFirstWays += st.firstWays; S.baseWays += st.ways; S.baseCash += st.cash; S.firstItems += st.firstItems; S.tumbles[st.steps < 9 ? st.steps : 9]++;
    let active = 0;
    for (let i = 0; i < 3; i++) if (counts[i] >= need[i]) { counts[i] -= need[i]; active |= 1 << i; }
    if (active && total < cap) {
      S.start[active]++; S.rounds++;
      if (rec) rec.round = { id: rec.id, opened: active, spins: [] };
      total = frenzy(rng, active, counts, st, total, cap, P.fsStart, rec && rec.round);
      S.roundWays += st.ways; S.roundCash += st.cash; S.roundSpins += st.played; S.end[st.active]++;
    }
    if (total >= cap) { S.capped++; S.capLost += total - cap; total = cap; }
    return total;
  }
  const stats = () => ({ st: { mult: 1, step: 1, max: P.multMax, played: 0, active: 0, ways: 0, cash: 0, firstWays: 0, firstItems: 0, steps: 0, items: [0, 0, 0] }, baseFirstWays: 0, baseWays: 0, baseCash: 0, firstItems: 0,
    roundWays: 0, roundCash: 0, roundSpins: 0, rounds: 0, capped: 0, capLost: 0, tumbles: new Array(10).fill(0), start: new Array(8).fill(0), end: new Array(8).fill(0) });
  return { cycle, bought, stats, P };
}
