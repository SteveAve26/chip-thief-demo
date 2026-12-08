// Chip Thief V2 - the cascade animation controller (ANI-009, brief E7).
//
// The one place that starts anything that moves or sounds: reel movement and stopping, winning-symbol display, symbol
// removal, falling symbols, gull flight, pick-up, carrying, container updates, feature activation, bonus transitions,
// audio, visual effects and the on-screen figures. It decides nothing. It walks the units of a result the store has
// already accepted (state.js) and tells a `stage` what to show; every number it passes on was read from the store.
//
//   const c = new Controller({ presentation: store.presentation(), stage });
//   await c.play();        // after store.spin() succeeded, or after store.init() resumed a round
//
// The stage is any object with the methods used below (stage.js draws them in the page; tests use a recording one).
// Stage methods only start a piece of motion and return at once; the controller owns every wait (controller.wait()),
// so cutting a cycle short (cut()) ends them all together and timing never depends on frame rate.
//
// What may overlap and what may not (ANIMATION_SPECIFICATION 6.1) is written in FORBID and enforced: starting an
// activity while one it may not overlap is running is recorded as a violation (and throws when `strict`).

import { TRANSITIONS, ADDED, BOUGHT, kindFor } from './transitions.js?v=20261208231733';      // how long each bonus transition is shown (ANI-011)

export const T = {                       // milliseconds. Each is the time a viewer needs to read that event, no more.
  reelStagger: 70, reelSettle: 300,      // columns drop in one after another, then settle
  // A new game (not a free spin inside a round): the old board drops away and the new columns arrive more slowly, so a
  // game with no win ends close to the market's shortest game cycle (2.5 s) instead of leaving the player looking at a
  // still screen with the button off. The cycle length itself is the store's rule and is not touched here.
  outStagger: 70, out: 330, baseStagger: 250, baseSettle: 380,
  win: 520,                              // winning ways are held lit before anything is removed
  flight: 340, deposit: 260,             // one leg of a gull flight; the pause as an item lands in its container
  remove: 230, fall: 390,                // winning symbols leave; the rest fall and new ones arrive
};

// activity -> activities it must not overlap
export const FORBID = {
  reels: ['reels', 'wins', 'collect', 'remove', 'fall', 'transition'],      // nothing else touches the board while reels land
  wins: ['reels', 'remove', 'fall', 'transition'],                           // wins are shown before their symbols are removed
  collect: ['reels', 'collect', 'remove', 'fall', 'transition'],             // one item at a time, on a still board
  remove: ['reels', 'wins', 'collect', 'remove', 'fall', 'transition'],      // removal, then fall, then the next evaluation
  fall: ['reels', 'wins', 'collect', 'remove', 'fall', 'transition'],
  transition: ['reels', 'wins', 'collect', 'remove', 'fall', 'transition'],  // a feature change starts only on a settled board
  gullHome: [],                                                              // a gull returning to its perch may overlap anything
};
const TYPES = ['MINI', 'MAJOR', 'GRAND'];
// Size of a win cue, from shown winnings as a multiple of the stake. Nothing at or below the stake has one (RTS 14F).
const tierOf = (win, stake) => win >= 20 * stake ? 'large' : win >= 5 * stake ? 'medium' : win > stake ? 'small' : null;

const TIER_RANK = { small: 1, medium: 2, large: 3 };
export class Controller {
  constructor({ presentation, stage, speed = 1, strict = false, now = () => performance.now() }) {
    this.P = presentation; this.stage = stage; this.speed = speed; this.strict = strict; this.now = now;
    this.timeline = []; this.violations = []; this.active = new Map(); this.cutting = false; this.playing = false;
    this.win = 0; this.baseCovered = null; this.roundTypes = new Set(); this.homing = Promise.resolve(); this.timers = new Set();
  }

  // ---- plumbing ------------------------------------------------------------------------------------------------------
  wait(ms) {
    if (this.cutting || !this.speed || ms <= 0) return Promise.resolve();
    return new Promise(done => { const t = { done, id: setTimeout(() => { this.timers.delete(t); done(); }, ms * this.speed) }; this.timers.add(t); });
  }
  note(kind, data = {}) { const e = { at: Math.round(this.now()), kind, ...data }; this.timeline.push(e); return e; }
  // Run one activity. Its start and end go in the timeline; overlap rules are checked at the start.
  async run(kind, data, fn) {
    if (this.cutting) return;
    const clash = (FORBID[kind] || []).filter(k => (this.active.get(k) || 0) > 0);
    if (clash.length) { const v = `${kind} started during ${clash.join(', ')}`; this.violations.push(v); if (this.strict) throw new Error(v); }
    this.active.set(kind, (this.active.get(kind) || 0) + 1); this.note(kind, { ...data, phase: 'start' });
    try { await fn(); } finally { this.active.set(kind, this.active.get(kind) - 1); if (!this.cutting) this.note(kind, { phase: 'end' }); }
  }
  cue(kind, name, data = {}) { if (this.cutting) return; this.note(kind, { cue: name, ...data }); const f = this.stage[kind]; if (f) f.call(this.stage, name, data); }
  // The figures on screen. `win` is what has been shown so far; balance follows it. Both are bounded by the store's values.
  ui() {
    const v = this.P.view(), inCycle = v.cycleId !== null;
    const figures = { win: this.win, balance: inCycle ? v.balance - v.win + this.win : v.balance, stake: v.stake, net: inCycle ? v.net - v.win + this.win : v.net, sessionMs: v.sessionMs, returnedOnly: this.win > 0 && this.win <= this.cost() };
    this.note('ui', { win: figures.win, balance: figures.balance }); this.stage.figures(figures); return figures;
  }

  // What the game being shown cost: a bought round's price, otherwise the stake. Every "is this a win" test uses it,
  // so a bought round that returns less than its price is never marked as a win.
  cost() { return this.paid || this.lastStake; }

  // ---- one cycle -----------------------------------------------------------------------------------------------------
  // Plays from wherever the store's cursor is to the end of the cycle. Safe to call when nothing is showing.
  async play() {
    if (this.playing) return; this.playing = true; this.cutting = false; this.final = null; this.sawRound = false;
    const P = this.P, start = P.view(); this.lastStake = start.stake; this.paid = start.cycleId !== null ? start.paid : null;
    if (start.bought) { this.tierShown = 0; if (!this.baseCovered) this.baseCovered = [2]; }
    try {
      const cur = P.current();
      if (cur) { this.win = start.win; if (start.baseCovered) this.baseCovered = [...start.baseCovered]; if (start.round) this.roundTypes = new Set(start.round.active);      // resumed after a reload: the base step that would have told us was shown before it
        this.stage.snap({ view: start, night: !!start.round, round: start.round, grid: null, covered: null }); this.note('resume', { unit: start.unitIndex }); }
      else if (start.state === 'showing') { this.win = 0; this.ui(); }
      let u;
      while (!this.cutting && (u = P.next())) await this.unit(u, P.view());
    } finally {
      const end = P.view();
      if (this.cutting && this.final) {        // cut short: show the end state the store holds, at once
        this.win = this.finalWin; this.stage.snap({ view: end, night: false, round: null, grid: this.final.step.grid, covered: this.baseCovered });
        this.note('cut', { win: this.win });
      } else if (this.baseCovered) { this.stage.night(false); this.stage.gulls(this.baseCovered); }
      this.homing = Promise.resolve();
      this.stage.counts(end.counts, []); this.note('count', { counts: [...end.counts], why: 'settled' });
      this.ui(); this.note('settle', { total: this.win, balance: end.balance });
      this.playing = false; this.cutting = false; this.active.clear();
    }
  }

  // Show the end state now. Used when the page is hidden or closing, and by tests. Not a player control: in Great
  // Britain nothing a player does may shorten the time to a result (RTS 14E), and the page offers no such button.
  cut() {
    if (!this.playing || this.cutting) return false;
    const last = this.P.skip(); if (!last) return false;
    this.final = last; this.finalWin = last.shown.win; this.cutting = true;
    for (const t of this.timers) { clearTimeout(t.id); t.done(); } this.timers.clear();
    return true;
  }

  async unit(u, v) {
    const S = this.stage;
    if (u.kind === 'step') return this.step(u, v);
    if (u.kind === 'roundStart') {
      this.sawRound = true;
      await this.homing;
      // Two of the six transitions, one after the other: the activation of what opened (its own for one container, the
      // combined one for two or three), then the Feeding Frenzy entrance, during which day turns to night.
      // A bought round opens with its own panel in place of the activation: what was bought, and that it has its own containers.
      const kind = u.bought ? 'bought' : kindFor(u.opened), actMs = u.bought ? BOUGHT.ms : TRANSITIONS[kind].ms || TRANSITIONS[kind].msFor(u.opened);
      await this.run('transition', { to: 'round', opened: u.opened, which: kind }, async () => {
        this.cue('audio', 'container-open', { types: u.opened }); this.cue('audio', 'feature-start'); this.cue('effect', 'container-open', { types: u.opened });
        this.roundTypes = new Set(u.opened);
        if (u.bought) { S.night(true); S.counts(v.counts, v.round.active); this.note('count', { counts: [...v.counts], why: 'bought round start' }); S.round(v.round); }      // the round's own containers are on screen before the panel names them
        S.opening(u.opened); S.panel(u.bought ? 'bought' : 'activation', { opened: u.opened, bought: u.bought, counts: [...v.counts] }); await this.wait(actMs);
        S.night(true); this.cue('audio', 'ambience', { to: 'night' }); if (!u.bought) S.panel('entrance', { opened: u.opened });      // a bought round's panel already states the free spins
        S.counts(v.counts, v.round.active); this.note('count', { counts: [...v.counts], why: 'round start' }); S.round(v.round); await this.wait(u.bought ? BOUGHT.hold : TRANSITIONS.entrance.ms); S.panel(null);
      });
    } else if (u.kind === 'spinStart') { this.note('spinStart', { spin: u.spinIndex, left: v.round.left, mult: v.round.mult }); S.round(v.round, u.spinIndex); }
    else if (u.kind === 'spinEnd') {
      for (const a of u.added) await this.run('transition', { to: 'added', type: a.type, isNew: a.isNew }, async () => {
        this.cue('audio', 'feature-add'); this.roundTypes.add(a.type); S.opening([a.type]); S.panel('added', a); await this.wait(ADDED.ms); S.panel(null);
      });
      S.counts(v.counts, v.round.active); this.note('count', { counts: [...v.counts], why: 'spin end' }); S.round(v.round, u.spinIndex);
    } else if (u.kind === 'roundEnd') {
      await this.homing;
      await this.run('transition', { to: 'day', roundWin: u.roundWin }, async () => {
        S.night(false); this.cue('audio', 'feature-end'); this.cue('audio', 'ambience', { to: 'day' });
        if (v.win > this.cost()) this.cue('audio', 'round-total', { tier: tierOf(v.win, this.lastStake), win: v.win, stake: this.lastStake });
        S.panel('end', { total: v.win, stake: this.cost(), capped: v.capped, types: [...this.roundTypes] }); await this.wait(TRANSITIONS.exit.ms); S.panel(null);
      });
    }
  }

  // The only place a win sound is sent, and the gate for everything else that marks a win. Nothing at or below the
  // stake gets past the first line (RTS 14F). `always`: a symbol win is marked each time; loot only when the shown
  // winnings first pass the stake or reach a higher band.
  markWin(always) {
    if (!(this.win > this.cost())) return false;
    const tier = tierOf(this.win, this.lastStake), up = TIER_RANK[tier] > (this.tierShown || 0); this.tierShown = Math.max(this.tierShown || 0, TIER_RANK[tier]);
    if (always || up) this.cue('audio', 'win', { tier, win: this.win, stake: this.lastStake });
    return true;
  }

  async step(u, v) {
    const S = this.stage, st = u.step, cap = u.shown.win, add = n => { this.win = Math.min(this.win + n, cap); this.ui(); };
    if (u.stepIndex === 0) {                                     // a new spin: gulls take their reels while the reels land
      if (u.where === 'base') { this.baseCovered = [...u.covered]; this.win = 0; this.tierShown = 0; this.ui(); }
      await this.homing; S.gulls(u.covered);
      await this.run('reels', { where: u.where, spin: u.spinIndex, covered: u.covered }, async () => {
        const base = u.where === 'base'; this.cue('audio', 'reels');
        if (base && S.reelOut) { for (let x = 0; x < st.grid.length; x++) { S.reelOut(x); await this.wait(T.outStagger); } await this.wait(T.out); }      // the old board leaves, left to right
        S.reels(st.grid); await this.wait(30);
        for (let x = 0; x < st.grid.length; x++) { S.reelLand(x); this.cue('audio', 'reel-stop', { reel: x }); await this.wait(base ? T.baseStagger : T.reelStagger); }      // columns stop left to right
        await this.wait(base ? T.baseSettle : T.reelSettle); this.cue('audio', 'reels-stop');
      });
    }
    if (!st.wins.length && !st.collects.length) { this.win = cap; this.ui(); return; }      // the board has settled
    if (st.wins.length) {
      const pay = st.wins.reduce((a, w) => a + w.pay, 0);
      await this.run('wins', { pay, ways: st.wins.length }, async () => {
        S.wins(st.wins); add(pay);                                // lit and counted together
        if (this.markWin(true)) { this.cue('effect', 'win-glow'); this.stage.gullAct('smirk'); }      // nothing celebrates a return at or below the stake
        await this.wait(T.win);
      });
    }
    for (const c of st.collects) {                              // one item at a time, in the engine's order
      await this.homing;
      await this.run('collect', { id: c.id, type: c.type, symbol: c.symbol, reel: c.reel, row: c.row, countAfter: c.countAfter, pay: c.pay }, async () => {
        S.flyToItem(c); this.cue('audio', 'wing'); await this.wait(T.flight); this.cue('audio', 'pick-up'); S.pickUp(c);
        S.flyToContainer(c); await this.wait(T.flight);
        S.deposit(c); S.count(c.type, c.countAfter); this.note('count', { type: c.type, count: c.countAfter, why: c.id }); this.cue('audio', 'deposit', { type: c.type }); add(c.pay); this.markWin(false);      // loot that takes the shown winnings past the stake, or into a higher band, is marked once
        await this.wait(T.deposit);
      });
      this.homing = this.run('gullHome', { reel: c.reel }, async () => { S.flyHome(c); await this.wait(T.flight); this.cue('audio', 'gull-land'); });      // not awaited: he may fly back while symbols fall
    }
    if (st.removed.length) {
      await this.run('remove', { n: st.removed.length }, async () => { this.cue('audio', 'remove'); S.remove(st.removed); await this.wait(T.remove); });
      await this.run('fall', { n: st.added.reduce((a, col) => a + col.length, 0) }, async () => { S.fall(st.removed, st.added); await this.wait(T.fall); this.cue('audio', 'land'); });
    }
    this.win = cap; this.ui();                                  // end of the step: exactly the store's figure
    const want = v.counts; S.counts(want, v.round ? v.round.active : null);
  }
}
export { TYPES };
