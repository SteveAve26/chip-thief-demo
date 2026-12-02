// Chip Thief V2 - saving the demo's game state in the browser (DEV-005).
//
// In production the operator's server keeps balance, container counts and unfinished rounds; the client keeps nothing
// that matters. In the demo there is no server, so LocalServer's whole state is written here after every change and
// read back on load. The store (state.js) then recovers through server.open() exactly as it would in production.
//
//   const keep = makeKeeper({ area: localStorage, key: 'chip-thief-v2', modelVersion });
//   new LocalServer({ ..., saved: keep.load().state, onSave: keep.save })
//
// load() never throws. What it returns says what happened, so the page can tell the player in plain words:
//   { state, reason: 'none' }        nothing saved: a new player
//   { state, reason: 'ok' }          restored
//   { state, reason: 'model' }       saved by another maths model version: the balance is kept; container counts and
//                                    any unfinished cycle are dropped, because counts from another model have another value
//   { state: null, reason: 'corrupt' }   unreadable: start again (demo credits only)
export const FORMAT = 1;

const whole = n => Number.isInteger(n) && n >= 0;
function valid(s) {
  if (!s || typeof s !== 'object' || !whole(s.balance)) return false;
  if (s.done !== null && typeof s.done !== 'string') return false;
  const e = s.engine;
  if (e !== null) {
    if (typeof e !== 'object' || !whole(e.n) || !Array.isArray(e.first) || e.first.length !== 3 || !e.first.every(whole)) return false;
    if (!e.byStake || typeof e.byStake !== 'object') return false;
    for (const c of Object.values(e.byStake)) if (!Array.isArray(c) || c.length !== 3 || !c.every(whole)) return false;
  }
  const p = s.pending;
  if (p !== null) {
    if (typeof p !== 'object' || typeof p.requestId !== 'string' || !p.outcome || !whole(p.balanceBefore) || !whole(p.balanceAfter) || !whole(p.spinsDone)) return false;
    const o = p.outcome;
    if (!whole(o.stake) || !whole(o.total) || !o.base || !Array.isArray(o.base.steps) || !Array.isArray(o.counts)) return false;
    if (p.balanceAfter !== p.balanceBefore - o.stake + o.total || p.balanceAfter !== s.balance) return false;      // the money must add up
    if (p.spinsDone > (o.round ? o.round.spins.length : 0)) return false;
  }
  return true;
}

export function makeKeeper({ area, key, modelVersion }) {
  let failed = false;
  return {
    load() {
      let raw; try { raw = area.getItem(key); } catch (e) { return { state: null, reason: 'none' }; }
      if (raw === null || raw === undefined) return { state: null, reason: 'none' };
      let d; try { d = JSON.parse(raw); } catch (e) { return { state: null, reason: 'corrupt' }; }
      if (!d || d.format !== FORMAT || !valid(d.state)) return { state: null, reason: 'corrupt' };
      if (d.modelVersion !== modelVersion) return { state: { balance: d.state.balance, pending: null, done: null, engine: null }, reason: 'model' };
      return { state: d.state, reason: 'ok' };
    },
    // Called by LocalServer after every change. A failed write (storage full or blocked) must not stop play: the
    // result is already decided; only the ability to resume after a reload is lost, and `failed` says so.
    save(state) {
      try { area.setItem(key, JSON.stringify({ format: FORMAT, modelVersion, state })); failed = false; } catch (e) { failed = true; }
    },
    clear() { try { area.removeItem(key); } catch (e) { /* nothing to clear */ } },
    get failed() { return failed; },
  };
}
