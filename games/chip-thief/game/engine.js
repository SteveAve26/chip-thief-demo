// Chip Thief - game rules. Mirrors tools/sim.py exactly; strips and tables come from config.js,
// which sim.py generates, so the browser game and the maths model cannot drift apart.
import CFG from './config.js?v=20261201163558';

export const REELS = 5, ROWS = 3;
export { CFG };

function randInt(n) {
  const limit = Math.floor(0x100000000 / n) * n, b = new Uint32Array(1);
  do crypto.getRandomValues(b); while (b[0] >= limit);
  return b[0] % n;
}

function weighted(values, weights) {
  let total = 0;
  for (const w of weights) total += w;
  let r = randInt(total);
  for (let i = 0; i < values.length; i++) { if (r < weights[i]) return values[i]; r -= weights[i]; }
  return values[values.length - 1];
}

function spinGrid(strips, foodWeights) {
  return strips.map(strip => {
    const stop = randInt(strip.length);
    return [0, 1, 2].map(i => {
      const s = strip[(stop + i) % strip.length];
      return s === 'FOOD' ? { s, v: weighted(CFG.foodValues, foodWeights) } : { s };
    });
  });
}

export function evalLines(grid) {
  const wins = [];
  CFG.lines.forEach((line, i) => {
    const first = grid[0][line[0]].s, table = CFG.pays[first];
    if (!table) return;
    let n = 1;
    while (n < REELS && (grid[n][line[n]].s === first || grid[n][line[n]].s === 'WILD')) n++;
    const pay = table[n];
    if (pay) wins.push({ line: i, rows: line, sym: first, count: n, pay });
  });
  return wins;
}

const sum = (a, f) => a.reduce((t, x) => t + f(x), 0);

export class Game {
  constructor() {
    this.bets = [10, 20, 50, 100, 200, 500];   // pence; UK cap is 500 (200 for ages 18-24)
    this.betIndex = 3;
    this.balance = 20000;
    this.staked = 0;
    this.returned = 0;
    this.gullReel = randInt(REELS);
    this.fs = null;
  }
  get bet() { return this.bets[this.betIndex]; }
  get net() { return this.returned - this.staked; }
  money(x) { return Math.round(x * this.bet); }

  // A random strip symbol, used only to dress the reels while they spin.
  filler(free) {
    const strips = free ? CFG.freeStrips : CFG.baseStrips;
    const strip = strips[randInt(REELS)], s = strip[randInt(strip.length)];
    return s === 'FOOD' ? { s, v: weighted(CFG.foodValues.slice(0, 5), [60, 20, 10, 6, 4]) } : { s };
  }

  nextGullReel() {
    this.gullReel = (this.gullReel + 1 + randInt(REELS - 1)) % REELS;
    return this.gullReel;
  }

  spin() {
    if (this.fs || this.balance < this.bet) return null;
    this.balance -= this.bet;
    this.staked += this.bet;
    const grid = spinGrid(CFG.baseStrips, CFG.foodWeightsBase);
    const lines = evalLines(grid);
    const steals = [], misses = [], scatters = [];
    grid.forEach((col, reel) => col.forEach((c, row) => {
      if (c.s === 'FOOD') (reel === this.gullReel ? steals : misses).push({ reel, row, value: c.v, mult: 1 });
      if (c.s === 'SCAT') scatters.push({ reel, row });
    }));
    const scatReels = new Set(scatters.map(s => s.reel)).size;
    let winX = sum(lines, l => l.pay) + sum(steals, s => s.value);
    const awarded = scatReels >= 3 ? CFG.freeSpins[scatReels] : 0;
    const res = { grid, lines, steals, misses, scatters, gullReel: this.gullReel, awarded };
    if (winX >= CFG.maxWin) { winX = CFG.maxWin; res.capped = true; }
    res.winX = winX;
    if (awarded && !res.capped) {
      this.fs = { left: awarded, covered: [this.gullReel], steals: 0, level: 0, roundX: winX, played: 0 };
    } else {
      res.awarded = 0;
      this.settle(winX);
    }
    return res;
  }

  settle(winX) {
    const pay = this.money(winX);
    this.balance += pay;
    this.returned += pay;
    return pay;
  }

  freeSpin() {
    const fs = this.fs;
    if (!fs || fs.left <= 0) return null;
    fs.left--; fs.played++;
    const grid = spinGrid(CFG.freeStrips, CFG.foodWeightsFree);
    const lines = evalLines(grid);
    // new gulls perch first, so they steal on the spin they arrive
    const newGulls = [];
    let bonusSteals = 0;
    grid.forEach((col, reel) => col.forEach((c, row) => {
      if (c.s !== 'GULL') return;
      if (!fs.covered.includes(reel)) { fs.covered.push(reel); newGulls.push({ reel, row, to: reel }); }
      else {
        const free = [0, 1, 2, 3, 4].filter(x => !fs.covered.includes(x));
        if (free.length) { const to = free[randInt(free.length)]; fs.covered.push(to); newGulls.push({ reel, row, to }); }
        else { bonusSteals++; newGulls.push({ reel, row, to: -1 }); }
      }
    }));
    const mult = CFG.levelMult[fs.level];
    const steals = [], misses = [];
    grid.forEach((col, reel) => col.forEach((c, row) => {
      if (c.s === 'FOOD') (fs.covered.includes(reel) ? steals : misses).push({ reel, row, value: c.v, mult });
    }));
    let winX = sum(lines, l => l.pay) + sum(steals, s => s.value * s.mult);
    fs.steals += steals.length + bonusSteals;
    const levelUps = [];
    while (fs.level < CFG.levelMult.length - 1 && fs.steals >= CFG.stealsPerLevel * (fs.level + 1)) {
      fs.level++; fs.left += CFG.levelExtraSpins; levelUps.push(fs.level);
    }
    let capped = false;
    if (fs.roundX + winX >= CFG.maxWin) { winX = CFG.maxWin - fs.roundX; capped = true; fs.left = 0; }
    fs.roundX += winX;
    const res = { grid, lines, newGulls, bonusSteals, steals, misses, mult, winX, levelUps, capped,
      left: fs.left, level: fs.level, stealsCount: fs.steals, roundX: fs.roundX, done: fs.left <= 0 };
    if (res.done) { res.totalPay = this.settle(fs.roundX); this.fs = null; }
    return res;
  }
}
