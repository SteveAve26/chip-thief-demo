// Chip Thief V2 - auto-spin for markets that allow it (DEV-011). Great Britain does not: its profile has no autoplay
// entry, the page never builds the control, and this class refuses to start.
//
// Auto-spin presses Spin for the player, one game at a time. It cannot go faster than a person: each game goes through
// the same store.spin(), with the same minimum time between games, and is shown in full before the next starts.
//
//   const auto = new AutoPlay({ market, store, playOne, waitForSpin, onChange });
//   auto.start({ count: 25, lossLimit: 20, winLimit: 0 });      // limits in multiples of the stake
//   auto.stop();
// playOne(): start one game and resolve, when it has been shown, with { ok, reason?, total, stake, round }.
// waitForSpin(): resolve when the store will accept the next spin.
export class AutoPlay {
  constructor({ market, store, playOne, waitForSpin, onChange = () => {} }) { Object.assign(this, { market, store, playOne, waitForSpin, onChange }); this.running = false; this.left = 0; this.why = null; this.net = 0; }
  get allowed() { return !!this.market.autoplay; }
  state() { return { running: this.running, left: this.left, why: this.why, net: this.net }; }

  // Returns a promise that resolves, when auto-spin has ended, with the reason: 'count', 'loss limit', 'win limit',
  // 'feature', 'stopped', or the store's refusal ('insufficient', 'network', ...). Rejects nothing; a bad request
  // resolves at once with 'not allowed' or 'limits required'.
  async start({ count, lossLimit, winLimit = 0 }) {
    const A = this.market.autoplay;
    if (!A) return this.end('not allowed');
    if (this.running) return 'already running';
    if (!A.counts.includes(count) || !A.lossLimits.includes(lossLimit) || !A.winLimits.includes(winLimit)) return this.end('limits required');
    const stake = this.store.view().stake; this.running = true; this.left = count; this.why = null; this.net = 0; this.halt = false; this.onChange(this.state());
    while (this.left > 0) {
      await this.waitForSpin(); if (this.halt) return this.end('stopped');
      if (this.store.view().stake !== stake) return this.end('stopped');                       // the stake cannot change under auto-spin
      const r = await this.playOne();
      if (!r.ok) return this.end(r.reason || 'refused');
      this.left--; this.net += r.total - r.stake; this.onChange(this.state());
      if (r.round) return this.end('feature');                                                // Feeding Frenzy always hands control back
      if (winLimit > 0 && r.total >= winLimit * stake) return this.end('win limit');
      if (-this.net >= lossLimit * stake) return this.end('loss limit');
      if (this.halt) return this.end('stopped');
    }
    return this.end('count');
  }
  stop() { if (this.running) this.halt = true; }
  end(why) { this.running = false; this.left = 0; this.why = why; this.onChange(this.state()); return why; }
}
