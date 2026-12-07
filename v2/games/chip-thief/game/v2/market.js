// Chip Thief V2 - what each market allows (DEV-011). Presentation and limits only: nothing here touches outcomes or
// the maths. Amounts are pence. Stakes must be whole multiples of the model's stake (20 coins = 20p), so 10p and 50p
// from the V1 ladder do not exist in V2.
//
// GB (Gambling Commission remote technical standards, verified 2026-12-01, see docs/v2/COMPLIANCE_CHECKLIST.md):
//   no autoplay and no repeat while a key is held (RTS 8A, 14D); nothing that speeds a result up (RTS 14E);
//   at least 2.5 seconds between game starts (RTS 14D); online slot stakes capped at 5 pounds, or 2 pounds for ages
//   18 to 24, which the operator enforces from the player's verified age (SI 2025/215). `stakeCapUnder25` records
//   that second cap so an operator integration can apply it; the demo cannot know a player's age.
//   no bonus buy: the owner's standing rule for this market (decisions D-045, D-046). `bonusBuy` is null. The exact
//   provision has not been verified by the studio; it is an open item in docs/v2/COMPLIANCE_CHECKLIST.md.
// INTL is an EXAMPLE of a market that allows auto-spin under limits the player sets first, and bought rounds. It is not any real
// regulator's profile. Every real market needs its own profile checked against current rules before release.
export const MARKETS = {
  GB: { key: 'GB', name: 'Great Britain', minCycleMs: 2500, autoplay: null, bonusBuy: null, stakes: [20, 40, 60, 100, 200, 500], stakeCap: 500, stakeCapUnder25: 200, defaultStake: 100, demoBalance: 20000 },
  INTL: { key: 'INTL', name: 'International (example only)', minCycleMs: 2500, stakes: [20, 40, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000], stakeCap: 50000, defaultStake: 100, demoBalance: 1000000,
    // Auto-spin: the player must choose a number of spins and a loss limit before it starts. It stops when either is
    // reached, on a single win at or above the win limit (0 = none), when Feeding Frenzy starts, on any refusal or
    // error, and when the player presses stop. Limits are multiples of the stake.
    autoplay: { counts: [10, 25, 50, 100], lossLimits: [5, 10, 20, 50, 100], winLimits: [0, 10, 50, 100] },
    // Bought rounds (decisions D-045, D-046): which of the model's options (math/params.js `buy`) this market offers.
    // The price, what a round starts with and its maximum come from the game server, never from here.
    bonusBuy: { options: ['standard', 'super'] } },
};

// Problems with a profile, as a list of sentences (empty when it is sound). `coin` is the model's stake in pence.
export function problems(m, coin = 20) {
  const out = [];
  if (!m.stakes.length || m.stakes.some(s => !Number.isInteger(s) || s <= 0 || s % coin)) out.push('every stake must be a whole multiple of ' + coin + 'p');
  if (m.stakes.some((s, i) => i && s <= m.stakes[i - 1])) out.push('stakes must rise');
  if (m.stakes.some(s => s > m.stakeCap)) out.push('a stake is above the cap');
  if (!m.stakes.includes(m.defaultStake)) out.push('the default stake is not on the ladder');
  if (m.key === 'GB') {
    if (m.autoplay) out.push('Great Britain must have no auto-spin');
    if (m.bonusBuy) out.push('Great Britain must have no bonus buy');
    if (m.stakeCap > 500) out.push('Great Britain stake cap is 5 pounds');
    if (m.minCycleMs < 2500) out.push('Great Britain needs 2.5 seconds between game starts');
  }
  if (m.bonusBuy && !(Array.isArray(m.bonusBuy.options) && m.bonusBuy.options.length)) out.push('bonus buy needs at least one option');
  if (m.autoplay && (!m.autoplay.counts.length || !m.autoplay.lossLimits.length || m.autoplay.lossLimits.some(x => x <= 0))) out.push('auto-spin needs spin counts and loss limits above zero');
  return out;
}

// The market comes from the operator's deployment. A demo build lets a tester choose with ?market=INTL or the switch
// in the rules panel; a production build passes demo: false and gets the operator's market (or GB).
export function pickMarket({ search = '', storage = null, demo = true, operator = null } = {}) {
  const KEY = 'chipThiefV2DemoMarket'; let asked = operator;
  if (demo && !operator) {
    const link = new URLSearchParams(search).get('market');
    if (link && MARKETS[link.toUpperCase()]) { try { storage && storage.setItem(KEY, link.toUpperCase()); } catch (e) { /* the link still works */ } }
    asked = link || (() => { try { return storage && storage.getItem(KEY); } catch (e) { return null; } })();
  }
  const key = asked && MARKETS[String(asked).toUpperCase()] ? String(asked).toUpperCase() : 'GB';
  return MARKETS[key];
}
