// Chip Thief V2 - the game engine (DEV-002, MATH-006). A thin layer over math/model.js: it holds a player's saved
// container counts per stake level, asks the model for one paid cycle, and returns the complete outcome as plain data
// for the presentation to replay. It adds no rules of its own. In production this runs on the game server; in the demo
// and in tests it runs in the browser or in Node behind the same interface.
import { build, SYMBOLS, WILD, TYPES } from './model.js?v=20261202191222';
import { makeParams } from './params.js?v=20261202191222';

export { SYMBOLS, TYPES };
const names = mask => TYPES.filter((_, i) => mask >> i & 1), reels = mask => [0, 1, 2, 3, 4].filter(r => mask >> r & 1);

export class Engine {
  // random: () => unsigned 32-bit integer. startStates: { total, list: [[mini, major, grand, weight], ...] } (the long-run
  // distribution measured for this model version). saved: optional state from an earlier session.
  constructor({ random, startStates, saved = null, params = makeParams() }) {
    this.P = params; this.M = build(params); this.rng = random; this.S = this.M.stats(); this.n = saved ? saved.n : 0;
    // One starting draw per player, shared by every stake level (decision D-019). Each stake then keeps its own counts.
    this.first = saved ? saved.first : this.draw(startStates);
    this.byStake = saved ? saved.byStake : {};
  }
  draw(st) {
    let u = (this.rng() / 4294967296) * st.total, j = 0;
    while (j < st.list.length - 1 && (u -= st.list[j][3]) > 0) j++;
    return st.list[j].slice(0, 3);
  }
  counts(stake) { return this.byStake[stake] || (this.byStake[stake] = [...this.first]); }
  save() { return JSON.parse(JSON.stringify({ n: this.n, first: this.first, byStake: this.byStake })); }

  // One paid cycle at `stake` (minor units, a multiple of the coin count). Returns everything that happened.
  spin(stake) {
    const P = this.P, coin = stake / P.stake;
    if (!Number.isInteger(coin) || coin < 1) throw new Error('stake must be a whole multiple of ' + P.stake + ' minor units');
    const counts = this.counts(stake), before = [...counts], rec = { id: 'c' + (++this.n) };
    const total = this.M.cycle(this.rng, counts, this.S, rec);
    const money = c => c * coin;
    const spinOut = sp => ({
      id: sp.id, covered: reels(sp.covered), pay: money(sp.steps.reduce((a, s) => a + s.pay, 0)),
      steps: sp.steps.map(s => ({
        grid: s.grid, pay: money(s.pay), removed: s.removed || [], added: s.added || [[], [], [], [], []],
        wins: s.wins.map(w => ({ ...w, pay: money(w.pay), symbolIndex: SYMBOLS.indexOf(w.symbol),
          cells: s.grid.slice(0, w.count).flatMap((col, r) => col.map((c, row) => (c === SYMBOLS.indexOf(w.symbol) || (r && c === WILD) ? [r, row] : null)).filter(Boolean)) })),
        collects: s.collects.map(c => ({ ...c, value: money(c.value), pay: money(c.pay), symbol: SYMBOLS[s.grid[c.reel][c.row]] })),
      })),
    });
    const out = { id: rec.id, stake, modelVersion: P.version, countsBefore: before, base: spinOut(rec.base), round: null, total: money(total), capped: total >= P.maxWin * P.stake, counts: [...counts] };
    if (rec.round) {
      let active = rec.round.opened, mult = active & 4 ? P.multStart : 1;
      // counts shown when the round begins: the base cycle's collections minus the items used to open containers
      const atStart = before.map((c, i) => c + rec.base.steps.reduce((a, s) => a + s.collects.filter(x => x.type === TYPES[i]).length, 0) - (active >> i & 1 ? P.need[i] : 0));
      out.round = { opened: names(active), countsAtStart: atStart, multStart: mult, spins: rec.round.spins.map((sp, k) => {
        const o = spinOut(sp), was = active;
        o.multAtStart = mult; o.added = names(sp.added).map(t => ({ type: t, isNew: !(was >> TYPES.indexOf(t) & 1), spinsAdded: P.fsAdd }));
        active = sp.active; mult = sp.mult;
        // Spins left as a player may be told: never more than the round can still play (at most fsMax spins in all).
        o.active = names(sp.active); o.left = Math.min(sp.left, P.fsMax - (k + 1)); o.multNext = sp.mult; o.countsAfter = sp.countsAfter;
        return o;
      }) };
    }
    return out;
  }
}
