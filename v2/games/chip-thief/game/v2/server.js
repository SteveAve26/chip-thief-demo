// Chip Thief V2 - the game server boundary (DEV-001). The client talks to a GameServer and nothing else decides money.
//
//   open()                         -> { balance, modelVersion, counts: { [stake]: [mini, major, grand] }, pending }
//   spin({ requestId, stake })     -> { requestId, outcome, balanceBefore, balanceAfter }      idempotent on requestId
//   progress(requestId, spinsDone) -> records how many free spins of that cycle the player has been shown
//   settle(requestId)              -> the cycle has been shown in full; nothing is pending any more
//
// `pending` is the last accepted cycle that has not been settled: { requestId, outcome, balanceBefore, balanceAfter,
// spinsDone }. Money and container counts change inside spin(), when the result is accepted, and at no other time.
// progress() and settle() only record what has been shown, so that a reload resumes in the right place.
//
// LocalServer implements this interface on math/engine.js for the demo and for tests. A production build replaces it
// with a client for the operator's game server; the store (state.js) does not change.
import { Engine } from '../../math/engine.js?v=20261204025515';

import { ServerError } from './errors.js?v=20261204025515';
export { ServerError };

export class LocalServer {
  // random: () => unsigned 32-bit integer. balance: minor units, used only when there is no saved state.
  // stakes: the stake levels this market allows, in minor units. onSave: called with the full state after every change.
  constructor({ random, startStates, balance = 0, stakes, saved = null, onSave = null }) {
    this.engine = new Engine({ random, startStates, saved: saved ? saved.engine : null });
    this.balance = saved ? saved.balance : balance; this.pending = saved ? saved.pending : null;
    this.done = saved ? saved.done : null;               // requestId of the last settled cycle, for late repeats
    this.stakes = stakes; this.onSave = onSave;
    if (!Number.isInteger(this.balance) || this.balance < 0) throw new Error('balance must be whole minor units');
  }
  save() { return JSON.parse(JSON.stringify({ balance: this.balance, pending: this.pending, done: this.done, engine: this.engine.save() })); }
  commit() { if (this.onSave) this.onSave(this.save()); }
  copy(x) { return JSON.parse(JSON.stringify(x)); }

  async open() {
    const counts = {}; for (const s of this.stakes) counts[s] = [...this.engine.counts(s)];
    this.commit();                                        // the starting draw is part of the saved state from now on
    return { balance: this.balance, modelVersion: this.engine.P.version, counts, pending: this.copy(this.pending) };
  }

  async spin({ requestId, stake }) {
    if (typeof requestId !== 'string' || !requestId) throw new ServerError('stake', 'missing request identifier');
    if (this.pending && this.pending.requestId === requestId) return this.copy(this.pending);     // repeat: same result
    if (this.done === requestId) throw new ServerError('busy', 'that cycle is already settled');
    if (this.pending) throw new ServerError('busy', 'the previous cycle has not been settled');
    if (!this.stakes.includes(stake)) throw new ServerError('stake', 'stake not allowed in this market');
    if (stake > this.balance) throw new ServerError('insufficient', 'balance is lower than the stake');
    const balanceBefore = this.balance, outcome = this.engine.spin(stake);
    this.balance = balanceBefore - stake + outcome.total;
    this.pending = { requestId, outcome, balanceBefore, balanceAfter: this.balance, spinsDone: 0 };
    this.commit();
    return this.copy(this.pending);
  }

  async progress(requestId, spinsDone) {
    const p = this.pending; if (!p || p.requestId !== requestId) return;
    const n = p.outcome.round ? p.outcome.round.spins.length : 0;
    if (Number.isInteger(spinsDone) && spinsDone > p.spinsDone && spinsDone <= n) { p.spinsDone = spinsDone; this.commit(); }
  }

  async settle(requestId) {
    if (this.pending && this.pending.requestId === requestId) { this.done = requestId; this.pending = null; this.commit(); }
  }
}
