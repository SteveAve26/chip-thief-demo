// studio/web/core/game.js - small building blocks every game shares: events, a state machine,
// random numbers, money formatting and text lookup. No rendering and no DOM in here.

export class Events {
  constructor() { this.map = new Map(); }
  on(name, fn) { if (!this.map.has(name)) this.map.set(name, new Set()); this.map.get(name).add(fn); return () => this.map.get(name).delete(fn); }
  emit(name, data) { for (const fn of this.map.get(name) || []) fn(data); for (const fn of this.map.get('*') || []) fn(name, data); }
}

// States are objects with optional enter(data), exit() and update(dt). Transitions are declared up
// front, so an illegal move (for example spinning during a spin) throws instead of half-working.
export class StateMachine {
  constructor(states, transitions, initial, events = new Events()) {
    this.states = states; this.transitions = transitions; this.events = events; this.current = null; this.log = [];
    this.go(initial);
  }
  can(to) { return this.current === null || (this.transitions[this.current] || []).includes(to); }
  go(to, data) {
    if (!this.states[to]) throw new Error(`unknown state ${to}`);
    if (!this.can(to)) throw new Error(`illegal transition ${this.current} -> ${to}`);
    const from = this.current;
    if (from && this.states[from].exit) this.states[from].exit();
    this.current = to; this.log.push({ from, to, t: Date.now() });
    if (this.log.length > 200) this.log.shift();
    if (this.states[to].enter) this.states[to].enter(data);
    this.events.emit('state', { from, to, data });
  }
  update(dt) { const s = this.states[this.current]; if (s && s.update) s.update(dt); }
}

// Random numbers. Outcomes in a regulated game come from the server (or a certified RNG module);
// `secure` is for demos, `seeded` is for visuals and tests that must repeat exactly.
export const rng = {
  secure(n) {
    const limit = Math.floor(0x100000000 / n) * n, b = new Uint32Array(1);
    do crypto.getRandomValues(b); while (b[0] >= limit);
    return b[0] % n;
  },
  seeded(seed = 1) {            // mulberry32
    let a = seed >>> 0;
    const next = () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    return { next, range: (lo, hi) => lo + next() * (hi - lo), int: n => Math.floor(next() * n), pick: arr => arr[Math.floor(next() * arr.length)] };
  },
};

// Money is held in minor units (pence, cents) as integers; floats never touch a balance.
export function formatMoney(minor, { currency = 'GBP', locale = 'en-GB', digits = 2 } = {}) {
  return new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(minor / Math.pow(10, digits));
}

// Text lookup with {name} placeholders and a fallback language.
export class Texts {
  constructor(tables, lang = 'en', fallback = 'en') { this.tables = tables; this.lang = lang; this.fallback = fallback; }
  t(key, vars = {}) {
    const s = (this.tables[this.lang] && this.tables[this.lang][key]) ?? (this.tables[this.fallback] && this.tables[this.fallback][key]) ?? key;
    return s.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? vars[k] : `{${k}}`));
  }
}

// Session facts regulators expect on screen (UK RTS 2E net position, RTS 13C elapsed time).
export class Session {
  constructor(now = () => performance.now()) { this.now = now; this.start = now(); this.staked = 0; this.returned = 0; }
  stake(minor) { this.staked += minor; }
  pay(minor) { this.returned += minor; }
  get net() { return this.returned - this.staked; }
  get elapsedSeconds() { return Math.floor((this.now() - this.start) / 1000); }
  get clock() { const s = this.elapsedSeconds; return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; }
}
