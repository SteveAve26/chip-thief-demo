// Chip Thief V2 - rules and paytable, written from the model's own numbers (UI-004). Nothing here is typed in by hand:
// every amount comes from math/params.js (P), the published figures (pub, from math/published-<version>.json) and the
// market profile. Change the model and this text changes with it; tools/test_rules.mjs checks that.
//
// rules({ P, pub, market, stake, money, assets }) -> HTML string. Pure: no page access.

import { countWords, BUY_NAME } from './transitions.js?v=20261208153020';

const HIGH = ['LOB', 'FSH', 'SUN', 'HUT', 'DCK'], LOW = ['A', 'K', 'Q', 'J', 'T'];
export const SYMBOL_NAME = { LOB: 'Lobster', FSH: 'Fish supper', SUN: 'Sunglasses', HUT: 'Beach hut', DCK: 'Deckchair', A: 'A', K: 'K', Q: 'Q', J: 'J', T: '10', WILD: 'Wild (no-feeding sign)', FRY: 'Fries', WAL: 'Wallet', RNG: 'Diamond ring' };
const BOX = { FRY: ['MINI', 'green crate', 'Midnight Raid'], WAL: ['MAJOR', 'blue suitcase', 'The Gull Gang'], RNG: ['GRAND', 'burgundy and gold safe', 'The Big Heist'] };
const list = a => a.length > 1 ? a.slice(0, -1).join(', ') + ' or ' + a.at(-1) : a[0];

const FEAT = { MINI: 'Midnight Raid', MAJOR: 'The Gull Gang', GRAND: 'The Big Heist' }, TYPE = ['MINI', 'MAJOR', 'GRAND'];

export function rules({ P, pub, market, stake, money, assets }) {
  const coin = stake / P.stake, m = c => money(c * coin), ways = P.rows.reduce((a, b) => a * b, 1), img = s => `<img src="${assets}symbols/256/${s}.webp" alt="" width="40" height="40">`;
  const payRow = s => `<tr data-symbol="${s}"><th scope="row">${img(s)}<span>${SYMBOL_NAME[s]}</span></th>${P.pays[s].map((c, i) => `<td>${i + 3 < P.minLen[s] ? '–' : m(c)}</td>`).join('')}</tr>`;
  const cashRow = s => `<tr data-symbol="${s}"><th scope="row">${img(s)}<span>${SYMBOL_NAME[s]}</span></th><td>${list(P.cash[s].values.map(m))}</td><td>${BOX[s][0]} (${BOX[s][1]})</td></tr>`;
  const lowFrom = Math.min(...LOW.map(s => P.minLen[s])), highFrom = Math.min(...HIGH.map(s => P.minLen[s])), secs = market.minCycleMs / 1000;
  const S = [];
  S.push(['How to play', `<ul>
    <li>Choose your stake with the − and + buttons, then press <b>Spin</b>. Stakes run from ${money(market.stakes[0])} to ${money(market.stakes.at(-1))}.</li>
    <li>One press plays one game for one stake. Everything that follows from it, including any tumbles and any Feeding Frenzy free spins, is part of that game and costs nothing more.</li>
    <li>The result of a game is decided when you press Spin. Nothing you do afterwards changes it.</li>
    ${secs ? `<li>A new game can start ${secs} seconds after the last one started, once it has finished.</li>` : ''}</ul>`]);
  S.push(['Ways to win', `<ul>
    <li>There are 5 reels showing ${P.rows.join(', ')} symbols: ${ways.toLocaleString('en-GB')} ways to win.</li>
    <li>The pictures (${HIGH.map(s => SYMBOL_NAME[s].toLowerCase()).join(', ')}) pay for <b>${highFrom} or more</b> of the same symbol on reels next to each other, starting from the first reel on the left.</li>
    <li>The letters and the ten (${LOW.map(s => SYMBOL_NAME[s]).join(', ')}) pay for <b>${lowFrom} or more</b>.</li>
    <li>A win pays the amount in the table, multiplied by the number of ways it is made. Ways are counted by multiplying how many of the symbol are on each reel of the win.</li>
    <li><b>Wild</b> stands in for any picture, letter or ten. It appears on reels 2 to 5. It does not stand in for fries, wallets or rings.</li></ul>`]);
  S.push([`Paytable at a stake of ${money(stake)}`, `<p>Amount for each way.</p><table class="pays"><thead><tr><th scope="col">Symbol</th><th scope="col">3</th><th scope="col">4</th><th scope="col">5</th></tr></thead><tbody>${[...HIGH, ...LOW].map(payRow).join('')}</tbody></table>`]);
  S.push(['Tumbles', `<ul>
    <li>After the wins are paid, the winning symbols are removed. The symbols above fall into the gaps and new symbols arrive from the top.</li>
    <li>The new picture can win again. This repeats until there is nothing more to pay or collect.</li></ul>`]);
  S.push(['The gull and his loot', `<ul>
    <li>In each game the gull stands above one reel, chosen at random. You can see which reel before the reels stop. Where he stands does not change what lands.</li>
    <li>Fries, wallets and diamond rings are <b>collected only when they land on a reel a gull is covering</b>. On any other reel they do nothing and are never collected in that game.</li>
    <li>Each one collected pays a cash amount, shown as it is collected, and puts one item in its container.</li></ul>
    <table class="cash"><thead><tr><th scope="col">Item</th><th scope="col">Pays one of (at ${money(stake)})</th><th scope="col">Goes into</th></tr></thead><tbody>${['FRY', 'WAL', 'RNG'].map(cashRow).join('')}</tbody></table>`]);
  S.push(['The three containers', `<ul>
    <li>${['FRY', 'WAL', 'RNG'].map((s, i) => `${BOX[s][0]} needs <b>${P.need[i]}</b> ${SYMBOL_NAME[s].toLowerCase()}${s === 'FRY' ? '' : 's'}`).join('; ')}. Each container always shows how many it holds.</li>
    <li>A container opens when it holds that number, and only then. Items collected beyond that number stay in it for next time.</li>
    <li>Your containers are kept for you, separately for each stake. Changing the stake shows that stake's own containers.</li>
    <li>The first time you play, your containers start with a random number of items, which is shown.</li>
    <li>After a container's feature has been played it is empty again.</li></ul>`]);
  S.push(['Feeding Frenzy free spins', `<ul>
    <li>When a container opens you get <b>${P.fsStart} free spins</b> at night, at the stake of the game that opened it.</li>
    <li><b>${BOX.FRY[2]}</b> (MINI): far more fries, wallets and rings land on the reels.</li>
    <li><b>${BOX.WAL[2]}</b> (MAJOR): two more gulls join, so three reels are covered on every free spin.</li>
    <li><b>${BOX.RNG[2]}</b> (GRAND): every cash amount collected is multiplied, starting at ×${P.multStart}. Each ring collected raises the multiplier by 1, up to ×${P.multMax}.</li>
    <li>If more than one container opens, all of their features are on together.</li>
    ${P.crew ? `<li><b>All three features on:</b> each ring collected raises the multiplier by ${P.crew.multStep}, each container that fills after that adds ${P.crew.fillAdd} to it, and it can rise to ×${P.crew.multMax}.</li>` : ''}
    <li>If a container fills during the free spins, its feature switches on and <b>${P.fsAdd} more free spins</b> are added, up to ${P.fsMax} in all.</li></ul>`]);
  // Bought rounds: only in a market whose profile offers them, and only with a measured return for each (BUY-005).
  const offered = market.bonusBuy && pub.buy ? market.bonusBuy.options.filter(n => P.buy.options[n] && pub.buy[n]) : [];
  if (offered.length) S.push(['Buying a round', `<ul>
    <li>Press <b>Buy</b> to pay for a Feeding Frenzy round directly. You are shown the price and asked to confirm before anything is taken.</li>
    <li>The price is a fixed number of stakes. It is taken from your balance when you confirm, and the result of the round is decided at that moment.</li>
    <li>A bought round has <b>no spin before it</b> and plays on <b>containers of its own</b>. The containers you have filled yourself are not used, are not changed, and are shown again when the round is over. What is left in the round's own containers at the end is not kept.</li>
    <li>Everything else in a bought round follows the Feeding Frenzy rules above.</li></ul>
    <table class="cash buy"><thead><tr><th scope="col">Round</th><th scope="col">Features on at the start</th><th scope="col">Its containers start with</th><th scope="col">Price</th><th scope="col">Return to player</th></tr></thead><tbody>${offered.map(n => { const o = P.buy.options[n];
      return `<tr data-buy="${n}"><th scope="row"><span>${BUY_NAME[n] || n}</span></th><td>${TYPE.filter((_, i) => o.features >> i & 1).map(t => FEAT[t]).join(', ')}</td><td>${countWords(o.start)}</td><td>${o.price} × stake (${m(o.price * P.stake)})</td><td>${pub.buy[n].rtpShown}</td></tr>`; }).join('')}</tbody></table>
    <p>The most a bought round can pay is <b>${P.buy.maxWin.toLocaleString('en-GB')} times the stake</b> (${m(P.buy.maxWin * P.stake)} at this stake). A round that reaches it ends at once.</p>`]);
  S.push(['Maximum win', `<p>The most one game can pay is <b>${P.maxWin.toLocaleString('en-GB')} times the stake</b> (${m(P.maxWin * P.stake)} at this stake). A game that reaches it ends at once.${offered.length ? ' A bought round has its own maximum, given under Buying a round.' : ''}</p>`]);
  S.push(['Return to player', `<p>The theoretical return to player (RTP) of this game is <b>${pub.rtpShown}</b>. This is the average over a very large number of games, not a prediction for any session.</p>
    <p>Because containers keep what they hold, a game played when the containers are fuller is worth more on average than one played when they are emptier. The figure above is the long-run average in continued play.</p>`]);
  S.push(['If a game is interrupted', `<ul>
    <li>If the connection is lost or the page is closed after you press Spin, the result stands and your balance already includes it. When you return, the game shows where it ended.</li>
    <li>Feeding Frenzy free spins that were not shown continue from the next one.</li></ul>`]);
  S.push(['About this version', `<p class="small">Maths model ${P.version}: ${pub.status}. Figures on this page are generated from that model.</p>`]);
  return S.map(([h, body], i) => `<section data-rule="${i}"><h3>${h}</h3>${body}</section>`).join('');
}
