// Chip Thief V2 - the game engine (DEV-002, MATH-006). A thin layer over math/model.js: it holds a player's saved
// container counts per stake level, asks the model for one paid cycle, and returns the complete outcome as plain data
// for the presentation to replay. It adds no rules of its own. In production this runs on the game server; in the demo
// and in tests it runs in the browser or in Node behind the same interface.
import { build, SYMBOLS, WILD, TYPES } from './model.js?v=20261207053402';
import { makeParams } from './params.js?v=20261207053402';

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

  coin(stake) {
    const coin = stake / this.P.stake;
    if (!Number.isInteger(coin) || coin < 1) throw new Error('stake must be a whole multiple of ' + this.P.stake + ' minor units');
    return coin;
  }
  // One recorded spin (base or free) as plain data in money.
  spinOut(sp, coin) {
    const money = c => c * coin;
    return {
      id: sp.id, covered: reels(sp.covered), pay: money(sp.steps.reduce((a, s) => a + s.pay, 0)),
      steps: sp.steps.map(s => ({
        grid: s.grid, pay: money(s.pay), removed: s.removed || [], added: s.added || [[], [], [], [], []],
        wins: s.wins.map(w => ({ ...w, pay: money(w.pay), symbolIndex: SYMBOLS.indexOf(w.symbol),
          cells: s.grid.slice(0, w.count).flatMap((col, r) => col.map((c, row) => (c === SYMBOLS.indexOf(w.symbol) || (r && c === WILD) ? [r, row] : null)).filter(Boolean)) })),
        collects: s.collects.map(c => ({ ...c, value: money(c.value), pay: money(c.pay), symbol: SYMBOLS[s.grid[c.reel][c.row]] })),
      })),
    };
  }
  // A recorded round as plain data. atStart: the counts shown when the round begins.
  roundOut(rr, atStart, coin) {
    const P = this.P; let active = rr.opened, mult = active & 4 ? P.multStart : 1;
    return { opened: names(active), countsAtStart: atStart, multStart: mult, spins: rr.spins.map((sp, k) => {
      const o = this.spinOut(sp, coin), was = active;
      // multAdded: what this fill added to the multiplier (only a fill made while all three features were already on)
      let cur = was;
      o.multAtStart = mult; o.added = names(sp.added).map(t => { const bit = 1 << TYPES.indexOf(t), all = cur === 7; cur |= bit;
        return { type: t, isNew: !(was & bit), spinsAdded: P.fsAdd, multAdded: all && P.crew ? P.crew.fillAdd : 0 }; });
      active = sp.active; mult = sp.mult;
      // Spins left as a player may be told: never more than the round can still play (at most fsMax spins in all).
      o.active = names(sp.active); o.left = Math.min(sp.left, P.fsMax - (k + 1)); o.multNext = sp.mult; o.countsAfter = sp.countsAfter;
      return o;
    }) };
  }

  // One paid cycle at `stake` (minor units, a multiple of the coin count). Returns everything that happened.
  spin(stake) {
    const P = this.P, coin = this.coin(stake);
    const counts = this.counts(stake), before = [...counts], rec = { id: 'c' + (++this.n) };
    const total = this.M.cycle(this.rng, counts, this.S, rec);
    const out = { id: rec.id, stake, modelVersion: P.version, countsBefore: before, base: this.spinOut(rec.base, coin), round: null, total: total * coin, capped: total >= P.maxWin * P.stake, counts: [...counts] };
    if (rec.round) {
      const active = rec.round.opened;
      // counts shown when the round begins: the base cycle's collections minus the items used to open containers
      const atStart = before.map((c, i) => c + rec.base.steps.reduce((a, s) => a + s.collects.filter(x => x.type === TYPES[i]).length, 0) - (active >> i & 1 ? P.need[i] : 0));
      out.round = this.roundOut(rec.round, atStart, coin);
    }
    return out;
  }

  // The bought rounds on offer at `stake`: name, features on at the start, price in money, the round's own containers.
  buyOptions(stake) {
    const P = this.P, coin = this.coin(stake);
    return Object.entries(P.buy.options).map(([name, o]) => ({ name, features: names(o.features), price: o.price * P.stake * coin, priceStakes: o.price, countsAtStart: [...o.start],
      maxWin: P.buy.maxWin * P.stake * coin }));
  }
  // A bought round at `stake`. The price is `price` (the caller takes it from the balance). The player's saved containers
  // are not read or changed: `counts` is returned as it was. There is no base spin (`base` is null).
  buy(stake, name) {
    const P = this.P, coin = this.coin(stake), o = P.buy.options[name];
    if (!o) throw new Error('no such bought round: ' + name);
    const counts = this.counts(stake), rec = { id: 'b' + (++this.n) };
    const total = this.M.bought(this.rng, name, this.S, rec);
    return { id: rec.id, stake, modelVersion: P.version, bought: name, price: o.price * P.stake * coin, countsBefore: [...counts], base: null,
      round: { ...this.roundOut(rec.round, [...o.start], coin), bought: name },
      total: total * coin, capped: total >= P.buy.maxWin * P.stake, counts: [...counts] };
  }
}
