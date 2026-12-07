// Chip Thief V2 - the state store and game state machine (DEV-001).
//
// One writer: only this store holds balance, stake, container counts and round state, and it changes them only from
// data a GameServer returned. Presentation code receives store.presentation(): it can read frozen snapshots, listen,
// and move a cursor through the accepted outcome (next, skip). Moving the cursor changes what is SHOWN, never what
// was decided: the accepted outcome and the final balance are fixed the moment the server's answer arrives.
//
// States:   boot -> idle -> requesting -> showing -> settling -> idle
//                             |  ^                      (showing covers the base spin and any Feeding Frenzy round)
//                             v  |
//                            error  (retry() repeats the same request identifier; the server answers idempotently)
//
// A cycle is shown as a list of units, in order:
//   step        one drop or tumble of the base spin or of a free spin (wins, collections, pay)
//   roundStart  a container filled: the round opens (which containers, starting multiplier, counts after opening)
//   spinStart   a free spin begins (covered reels, spins left, multiplier)
//   spinEnd     a free spin is over (containers that opened during it, spins left, next multiplier, counts)
//   roundEnd    the round is over (round total)
// A bought round (BUY-004) is a cycle with no base spin: its units start at roundStart. Its cost is outcome.price,
// not the stake, and the containers shown during it are the round's own; the saved ones return with the last unit.
export const STATES = ['boot', 'idle', 'requesting', 'showing', 'settling', 'error'];
const TYPES = ['MINI', 'MAJOR', 'GRAND'];

const freeze = o => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const k of Object.keys(o)) freeze(o[k]); } return o; };
const copy = o => JSON.parse(JSON.stringify(o));
// What a cycle cost the player: the price of a bought round, otherwise the stake.
export const costOf = outcome => outcome.bought ? outcome.price : outcome.stake;

// Turn an accepted outcome into the ordered units and the values to display after each one. Pure.
export function unitsOf(outcome) {
  const units = [], cap = outcome.total; let win = 0, baseWin = 0, counts = [...outcome.countsBefore], round = null;
  const snap = extra => units.push({ ...extra, shown: { win: Math.min(win, cap), counts: [...counts], round: round && { ...round, active: [...round.active] } } });
  const steps = (sp, where, spinIndex) => sp.steps.forEach((st, k) => {
    win += st.pay; for (const c of st.collects) counts[TYPES.indexOf(c.type)] = c.countAfter;
    if (round) round = { ...round, win: Math.min(win, cap) - baseWin };
    snap({ kind: 'step', where, spinIndex, stepIndex: k, last: k === sp.steps.length - 1, covered: sp.covered, step: st });
  });
  if (outcome.base) steps(outcome.base, 'base', -1);
  if (outcome.round) {
    const R = outcome.round, n = R.spins.length; baseWin = Math.min(win, cap);
    // spins left when the round opens: what was left after the first spin, plus that spin, minus any it added
    const first = n ? R.spins[0].left + 1 - R.spins[0].added.reduce((a, x) => a + x.spinsAdded, 0) : 0;
    counts = [...R.countsAtStart]; round = { active: [...R.opened], mult: R.multStart, left: first, spinsDone: 0, win: 0, bought: outcome.bought || null };
    snap({ kind: 'roundStart', opened: R.opened, bought: outcome.bought || null });
    R.spins.forEach((sp, i) => {
      round = { ...round, mult: sp.multAtStart }; snap({ kind: 'spinStart', spinIndex: i, covered: sp.covered });
      steps(sp, 'round', i);
      counts = [...sp.countsAfter]; round = { ...round, active: [...sp.active], mult: sp.multNext, left: sp.left, spinsDone: i + 1 };
      snap({ kind: 'spinEnd', spinIndex: i, added: sp.added });
    });
    snap({ kind: 'roundEnd', roundWin: round.win }); round = null;
  }
  // The last unit always shows exactly what the server decided (this is where a capped win lands on the cap).
  const end = units[units.length - 1].shown; end.win = outcome.total; end.counts = [...outcome.counts]; end.round = null;
  return units;
}

export class Store {
  // server: a GameServer (server.js). market: { stakes: [minor units], defaultStake, minCycleMs }.
  // clock: () => milliseconds, monotonic. newId: () => unique request identifier. retries: automatic repeats on a network failure.
  constructor({ server, market, clock = () => performance.now(), newId = () => crypto.randomUUID(), retries = 2 }) {
    this.server = server; this.market = market; this.clock = clock; this.newId = newId; this.retries = retries;
    this.s = { state: 'boot', balance: 0, stake: market.defaultStake, counts: {}, modelVersion: null, cycle: null, cursor: -1,
      buy: null, error: null, lastStart: -Infinity, sessionStart: clock(), sessionStartBalance: 0, staked: 0, returned: 0 };
    this.listeners = new Set(); this.applied = new Set();
  }

  // ---- reading -----------------------------------------------------------------------------------------------------
  // What the screen should show right now. During a cycle the balance shown is the balance before the stake, minus the
  // stake, plus the wins shown so far; after the last unit it equals the server's balance exactly.
  view() {
    const s = this.s, c = s.cycle, u = c && s.cursor >= 0 ? c.units[s.cursor].shown : null;
    const win = c ? (u ? u.win : 0) : 0, paid = c ? costOf(c.outcome) : s.stake, balance = c ? c.balanceBefore - paid + win : s.balance;
    const counts = c ? (u ? u.counts : c.outcome.countsBefore) : (s.counts[s.stake] || [0, 0, 0]);
    return freeze({
      state: s.state, stake: s.stake, stakes: [...this.market.stakes], balance, win, counts: [...counts], round: u && u.round ? copy(u.round) : null,
      capped: !!(c && c.outcome.capped && s.cursor === c.units.length - 1), error: s.error && { ...s.error },
      baseCovered: c && c.outcome.base ? [...c.outcome.base.covered] : null,      // the reel the gull covers in this game's base part: where he stands again after a round
      cycleId: c ? c.outcome.id : null, unitIndex: s.cursor, unitCount: c ? c.units.length : 0, modelVersion: s.modelVersion,
      // net position and session time for the display the UK requires (RTS 2E, 13C): totals accepted so far, adjusted to what has been shown
      net: (c ? s.returned - c.outcome.total + win : s.returned) - s.staked, sessionMs: Math.max(0, this.clock() - s.sessionStart),
      // paid: what this cycle cost (a bought round's price, else the stake). bought: the bought round being shown, or null.
      paid, bought: c ? c.outcome.bought || null : null,
      // The bought rounds on offer at this stake, each with why it cannot be bought now (null when it can). null: this market has none.
      buyOptions: s.buy && s.buy[s.stake] ? s.buy[s.stake].map(o => ({ ...copy(o), refusal: this.refusalBuy(o.name) })) : null,
      canSpin: this.refusal(s.stake) === null, waitMs: Math.max(0, s.lastStart + this.market.minCycleMs - this.clock()),
    });
  }
  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(event) { const v = this.view(); for (const fn of this.listeners) fn(v, event); }

  // The only object presentation code is given.
  presentation() {
    return Object.freeze({ view: () => this.view(), subscribe: fn => this.subscribe(fn), current: () => this.current(), next: () => this.next(), skip: () => this.skip() });
  }

  // ---- start-up and recovery ---------------------------------------------------------------------------------------
  async init() {
    const s = this.s, o = await this.server.open();
    s.balance = o.balance; s.counts = o.counts; s.modelVersion = o.modelVersion; s.sessionStartBalance = o.balance;
    s.buy = this.market.bonusBuy && o.buy ? o.buy : null;      // both the market profile and the server must allow buying
    if (o.pending) {
      // A cycle was accepted but not shown to its end. Its money is already in the balance. Show the final state of
      // everything the player had seen, and resume a round at the next unplayed free spin.
      if (this.market.stakes.includes(o.pending.outcome.stake)) s.stake = o.pending.outcome.stake;      // the unfinished game is shown at the stake it was played at
      this.accept(o.pending, false); s.sessionStartBalance = o.pending.balanceBefore; s.staked = costOf(o.pending.outcome); s.returned = o.pending.outcome.total;
      const c = s.cycle, n = c.outcome.round ? c.outcome.round.spins.length : 0, done = Math.min(o.pending.spinsDone, n);
      if (c.outcome.round && done < n) {
        s.cursor = done === 0 ? c.units.findIndex(u => u.kind === 'roundStart') : c.units.findIndex(u => u.kind === 'spinEnd' && u.spinIndex === done - 1);
        this.markApplied(); s.state = 'showing'; this.emit({ type: 'resumed', spinsDone: done });
      } else { s.cursor = c.units.length - 1; this.markApplied(); await this.settle('recovered'); }
      return this.view();
    }
    s.state = 'idle'; this.emit({ type: 'ready' }); return this.view();
  }

  // ---- stake ---------------------------------------------------------------------------------------------------------
  setStake(stake) {
    if (this.s.state !== 'idle') return false;
    if (!this.market.stakes.includes(stake)) return false;
    this.s.stake = stake; this.emit({ type: 'stake' }); return true;
  }

  // ---- one paid cycle ------------------------------------------------------------------------------------------------
  // Why a spin cannot start now, or null. 'wait' is the minimum cycle time (2.5 s in Great Britain, RTS 14D): it runs
  // from the moment the previous stake was taken and does not depend on frame rate or on how fast anything was shown.
  refusal(stake) {
    const s = this.s;
    if (s.state !== 'idle') return 'busy';
    if (!this.market.stakes.includes(stake)) return 'stake';
    if (this.clock() - s.lastStart < this.market.minCycleMs) return 'wait';
    if (stake > s.balance) return 'insufficient';
    return null;
  }

  // Why a round cannot be bought now, or null. The same gates as a spin, with the price in place of the stake.
  refusalBuy(name) {
    const s = this.s, o = s.buy && s.buy[s.stake] && s.buy[s.stake].find(x => x.name === name);
    if (!o) return 'option';
    if (s.state !== 'idle') return 'busy';
    if (this.clock() - s.lastStart < this.market.minCycleMs) return 'wait';
    if (o.price > s.balance) return 'insufficient';
    return null;
  }
  // Buy a round at the selected stake. One request, repeated with the same identifier if its answer is lost.
  async buy(name) {
    const s = this.s, why = this.refusalBuy(name);
    if (why) { this.emit({ type: 'refused', reason: why }); return { ok: false, reason: why }; }
    s.request = { requestId: this.newId(), stake: s.stake, option: name }; s.lastStart = this.clock(); s.state = 'requesting'; s.error = null;
    this.emit({ type: 'requesting' });
    return this.send();
  }

  async spin() {
    const s = this.s, why = this.refusal(s.stake);
    if (why) { this.emit({ type: 'refused', reason: why }); return { ok: false, reason: why }; }
    s.request = { requestId: this.newId(), stake: s.stake }; s.lastStart = this.clock(); s.state = 'requesting'; s.error = null;
    this.emit({ type: 'requesting' });
    return this.send();
  }

  // Send (or repeat) the current request. A repeat carries the same identifier, so it can never buy a second result.
  async send() {
    const s = this.s; let last = null;
    for (let i = 0; i <= this.retries; i++) {
      try {
        const r = await (s.request.option ? this.server.buy(s.request) : this.server.spin(s.request));
        this.accept(r, true); s.state = 'showing'; this.emit({ type: 'accepted' });
        return { ok: true, cycleId: r.outcome.id };
      } catch (e) {
        last = e;
        if (e && e.code && e.code !== 'network') break;                // the server refused: repeating will not help
      }
    }
    const code = last && last.code || 'network';
    if (code === 'insufficient' || code === 'stake' || code === 'option') {                  // refused before any stake was taken
      s.state = 'idle'; s.request = null; s.lastStart = -Infinity; this.emit({ type: 'refused', reason: code });
      return { ok: false, reason: code };
    }
    // Unknown whether a result exists. Stay locked; retry() repeats the same request.
    s.state = 'error'; s.error = { code, message: 'The game could not reach the server. Your balance has not been changed by this message. Try again.' };
    this.emit({ type: 'error' }); return { ok: false, reason: code };
  }
  async retry() {
    if (this.s.state !== 'error' || !this.s.request) return { ok: false, reason: 'busy' };
    this.s.state = 'requesting'; this.s.error = null; this.emit({ type: 'requesting' }); return this.send();
  }

  // The single place where a server result enters the store.
  accept(r, countIt) {
    const s = this.s, o = r.outcome;
    if (r.balanceAfter !== r.balanceBefore - costOf(o) + o.total) throw new Error('server result does not add up');
    if (o.bought && !(this.market.bonusBuy && this.market.bonusBuy.options.includes(o.bought))) throw new Error('a bought round is not allowed in this market');
    s.cycle = { requestId: r.requestId, outcome: freeze(copy(o)), balanceBefore: r.balanceBefore, balanceAfter: r.balanceAfter, units: null, reported: r.spinsDone || 0 };
    s.cycle.units = freeze(unitsOf(s.cycle.outcome)); s.cursor = -1; s.request = null;
    s.balance = r.balanceAfter; s.counts[o.stake] = [...o.counts];
    if (countIt) { s.staked += costOf(o); s.returned += o.total; }
  }

  // ---- showing -------------------------------------------------------------------------------------------------------
  current() { const s = this.s; return s.cycle && s.cursor >= 0 ? s.cycle.units[s.cursor] : null; }
  markApplied() { const s = this.s; for (let i = 0; i <= s.cursor; i++) { const u = s.cycle.units[i]; if (u.kind === 'step') for (const c of u.step.collects) this.applied.add(c.id); } }

  // Move to the next unit and return it; null when the cycle has been shown in full (the store then settles it).
  // A collection event is reported as new only the first time its identifier is reached (DEV-012).
  next() {
    const s = this.s; if (s.state !== 'showing') return null;
    const c = s.cycle;
    if (s.cursor >= c.units.length - 1) { this.settle('shown'); return null; }
    const u = c.units[++s.cursor];
    if (u.kind === 'step') for (const x of u.step.collects) this.applied.add(x.id);
    if (u.kind === 'spinEnd' && u.spinIndex + 1 > c.reported) { c.reported = u.spinIndex + 1; Promise.resolve(this.server.progress(c.requestId, c.reported)).catch(() => {}); }
    this.emit({ type: 'unit', unit: u });
    return u;
  }
  // Jump to the end of the cycle: the final state is shown at once. Nothing is recomputed and nothing is paid twice.
  // Returns the last step unit (its grid is the board at the end), or false when nothing is being shown.
  skip() {
    const s = this.s; if (s.state !== 'showing') return false;
    const units = s.cycle.units; let last = null; for (const u of units) if (u.kind === 'step') last = u;      // the board as it ends
    s.cursor = units.length - 1; this.markApplied(); this.emit({ type: 'skipped' }); this.settle('skipped'); return last;
  }
  hasApplied(collectId) { return this.applied.has(collectId); }

  async settle(how) {
    const s = this.s, c = s.cycle; if (!c || s.state === 'settling') return;
    s.state = 'settling'; this.emit({ type: 'settling', how });
    try { await this.server.settle(c.requestId); } catch (e) { /* the result stands; the server still lists it as pending and the next open() settles it */ }
    s.cycle = null; s.cursor = -1; s.state = 'idle'; this.applied.clear(); this.emit({ type: 'settled', how, total: c.outcome.total, capped: c.outcome.capped });
  }
}
