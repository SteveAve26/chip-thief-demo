// Chip Thief - what each market allows. Presentation rules only: nothing here touches outcomes or the maths.
//
// UK (Gambling Commission remote technical standards): no autoplay, no feature that speeds play up, at least
// 2.5 seconds between spin starts. Online slot stakes are capped at 5 pounds a spin (2 pounds for ages 18 to 24,
// which the operator enforces from the player's verified age). This is the default and what a UK build must ship with.
//
// INTL is an example profile for markets that allow autoplay under player-set limits (number of spins and a
// loss limit chosen before it starts; it stops on a feature, on the jackpot, and when a limit is reached).
// Each real market needs its own profile checked against that regulator's current rules before release.
export const MARKETS = {
  // stakes and the demo balance are in pence
  UK: { name: 'United Kingdom', minCycle: 2.5, autoplay: null, stakes: [10, 20, 50, 100, 200, 500], defaultStake: 100, demoBalance: 20000 },
  INTL: {
    name: 'International (example)', minCycle: 2.5,
    stakes: [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000], defaultStake: 100, demoBalance: 1000000,   // up to 500 pounds a spin
    autoplay: { counts: [10, 25, 50, 100], lossLimits: [5, 10, 20, 50, 100], winLimits: [0, 10, 50, 100] },   // limits in multiples of the stake; 0 = no single-win limit
  },
};

// The market is fixed by the operator's deployment. This demo build lets a tester choose instead: with ?market=INTL
// in the address, or with the "Demo version" switch in the rules panel, which remembers the choice on that device.
// A production build must take the market from the operator's configuration and offer neither.
export const DEMO_BUILD = true;
const KEY = 'chipThiefDemoMarket';
const stored = () => { try { return localStorage.getItem(KEY); } catch (e) { return null; } };
export function currentMarket() {
  let asked = null;
  if (DEMO_BUILD) {
    const fromLink = new URLSearchParams(location.search).get('market');
    if (fromLink && MARKETS[fromLink.toUpperCase()]) { try { localStorage.setItem(KEY, fromLink.toUpperCase()); } catch (e) { /* private mode: link still works */ } }
    asked = fromLink || stored();
  }
  const key = asked && MARKETS[asked.toUpperCase()] ? asked.toUpperCase() : 'UK';
  return { key, ...MARKETS[key] };
}
// Demo only: switch market and restart the game.
export function chooseDemoMarket(key) {
  if (!DEMO_BUILD || !MARKETS[key]) return;
  try { localStorage.setItem(KEY, key); } catch (e) { /* fall back to the link below */ }
  location.replace(location.pathname + '?market=' + key);
}
