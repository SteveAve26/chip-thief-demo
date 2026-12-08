// Chip Thief V2 - model parameters (MATH-001). One place for every number the rules use. The game's client config is
// generated from this file; nothing here is edited in the client. Version and status are part of the record.
// STATUS: working model under tuning. Not approved, not certified.
import { SYMBOLS, parts } from './model.js?v=20261208230056';

export const VERSION = '0.7.0';

// Relative weights of the paying symbols and the wild in a cell, before the per-reel adjustments below.
const BASE = { LOB: 30, FSH: 38, SUN: 46, HUT: 54, DCK: 62, A: 125, K: 125, Q: 135, J: 135, T: 145, WILD: 22 };
// Each paying symbol is scarce on one of the first three reels (reel index, factor). This is what keeps a 23-cell
// all-ways screen from paying a small amount on most spins.
const SCARCE = { LOB: [1, 0.25], FSH: [2, 0.25], SUN: [0, 0.25], HUT: [1, 0.25], DCK: [2, 0.25], A: [0, 0.2], K: [1, 0.2], Q: [2, 0.2], J: [0, 0.2], T: [1, 0.2] };

export function makeParams(o = {}) {
  // Model 0.7.0: the night reels carry a little less loot than in 0.5.0 (26, 13, 6.5), which pays for the stronger
  // multiplier rules while all three features are on (`crew` below). Measured 96.06% over 8 billion games (K-039). 0.6.0 had a
  // stronger rule (+4 per fill, x100) and 22.95; the owner asked for it to be softened (D-050).
  const collect = o.collect || { day: [2.6, 1.3, 0.7], night: [24.345, 12.1725, 6.08625] };       // fries, wallet, ring
  const scarce = o.scarce || SCARCE, base = { ...BASE, ...(o.base || {}) };
  const table = (when, reel) => parts(SYMBOLS.map(s => {
    if (s === 'FRY') return collect[when][0]; if (s === 'WAL') return collect[when][1]; if (s === 'RNG') return collect[when][2];
    if (s === 'WILD') return reel === 0 ? 0 : base.WILD;
    return base[s] * (scarce[s] && scarce[s][0] === reel ? scarce[s][1] : 1);
  }));
  return {
    version: VERSION, rows: [4, 5, 5, 5, 4], stake: 20,                              // amounts are coins; the stake is 20 coins
    tables: { day: [0, 1, 2, 3, 4].map(r => table('day', r)), night: [0, 1, 2, 3, 4].map(r => table('night', r)) },
    // coins per way for 3, 4 and 5 of a kind
    pays: o.pays || { LOB: [7, 20, 65], FSH: [5, 13, 40], SUN: [4, 11, 27], HUT: [3, 8, 20], DCK: [3, 7, 16], A: [0, 4, 9], K: [0, 4, 9], Q: [0, 3, 8], J: [0, 3, 8], T: [0, 3, 7] },
    // The five low symbols pay from four of a kind. This is the condition attached to the layout (decision D-016): it brings
    // returns at or below the stake down from about 32% of spins to about 18%.
    minLen: o.minLen || { LOB: 3, FSH: 3, SUN: 3, HUT: 3, DCK: 3, A: 4, K: 4, Q: 4, J: 4, T: 4 },
    // cash values in coins with their chances in parts of 256
    cash: o.cash || { FRY: { values: [20, 40, 60, 100], parts: [128, 77, 38, 13] }, WAL: { values: [40, 60, 100, 160, 300], parts: [102, 77, 46, 23, 8] }, RNG: { values: [100, 200, 400, 1000], parts: [118, 87, 38, 13] } },
    need: o.need || [5, 5, 5], fsStart: 8, fsAdd: 4, fsMax: 40, multStart: 3, multMax: 10, maxWin: 5000,
    // While all three features are on (in the game or in a bought round): +multStep per ring, +fillAdd each time a
    // container fills, up to multMax. null: the game's ordinary multiplier rules apply throughout.
    crew: o.crew === undefined ? { multStep: 2, fillAdd: 1, multMax: 50 } : o.crew,
    // Bought rounds (decisions D-045, D-046). Not offered in Great Britain. features: 1 MINI, 2 MAJOR, 4 GRAND, added.
    // start: what the round's own containers hold at the first spin. price: stakes. The rules are the game's.
    buy: o.buy || { maxWin: 10000, options: {
      standard: { features: 3, start: [2, 3, 0], price: 112 },
      super: { features: 7, start: [1, 1, 1], price: 352 },
    } },
    ...(o.extra || {}),
  };
}
