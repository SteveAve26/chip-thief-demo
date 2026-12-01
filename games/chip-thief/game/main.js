// Chip Thief - game flow and HUD.
import { Game, CFG } from './engine.js?v=20261201163558';
import { createStage, ease } from './stage.js?v=20261201163558';
import { sfx, panAt, isMuted, setMuted } from './sound.js?v=20261201163558';
import { currentMarket, chooseDemoMarket, DEMO_BUILD } from './market.js?v=20261201163558';

const $ = id => document.getElementById(id);
const game = new Game();
const money = p => '£' + (p / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const label = v => { const p = v * game.bet; return p >= 100000 ? '£' + (p / 100).toLocaleString('en-GB') : money(p); };
const LEVELS = ['Peckish', 'Bold', 'Brazen', 'Menace'];
const MARKET = currentMarket();
if (MARKET.key !== 'UK') $('demoPill').textContent += ' · ' + MARKET.key;      // so a tester can see which market profile is running
game.bets = MARKET.stakes; game.betIndex = Math.max(0, MARKET.stakes.indexOf(MARKET.defaultStake)); game.balance = MARKET.demoBalance;   // stake range is a market rule
const MIN_CYCLE = MARKET.minCycle;     // seconds between spin starts (2.5 under the UK remote technical standards)

const FOOD_NAMES = { 1: 'Chips', 2: 'Sausage roll', 3: '99 ice cream', 5: 'Pasty', 10: 'Doughnuts', 25: 'Fish supper', 50: 'Seafood platter', 100: 'Chip van', 1000: 'Golden Fish Supper' };
const SYMBOL_NAMES = { HUT: 'Beach hut', DECK: 'Deckchair', BUCK: 'Bucket and spade', FLIP: 'Flip-flops' };

const stage = await createStage($('stage'), { label, filler: () => game.filler(!!game.fs), onProgress: k => { $('loadBar').style.width = (k * 100) + '%'; } });
const wait = d => stage.wait(d), tween = (d, fn, e) => stage.tween(d, fn, e);
stage.setGull(game.gullReel);
// Loaded: swap the progress bar for a Play button. The cover stays up until the player presses it.
let entered = false;
function enter() { if (entered) return; entered = true; $('loading').classList.add('off'); }
$('loadTrack').hidden = true; $('play').hidden = false;
$('play').addEventListener('click', () => { sfx('click'); enter(); });
window.__game = { game, stage };

let busy = false, shownWin = 0, started = performance.now();
let auto = null;          // while autoplay runs: { left, lossLimit, winLimit, startNet }

// ---------- HUD ----------
function hud() {
  $('balance').textContent = money(game.balance);
  $('betValue').textContent = money(game.bet);
  $('betDown').disabled = busy || !!auto || game.betIndex === 0;
  $('betUp').disabled = busy || !!auto || game.betIndex === game.bets.length - 1;
  $('spin').disabled = busy || !!auto;
  autoHud();
}
function session() {
  const s = Math.floor((performance.now() - started) / 1000), n = game.net;
  $('session').textContent = `Net ${n < 0 ? '−' : ''}${money(Math.abs(n))} · ${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
setInterval(session, 1000);

// The win box. Returns at or below the stake are reported plainly, never celebrated.
function showWin(pence, stake) {
  const el = $('win'), from = shownWin;
  shownWin = pence;
  const win = pence > stake;
  $('winLabel').textContent = pence > 0 && !win ? 'Returned' : 'Win';
  el.className = win && pence >= stake * 10 ? 'big' : '';
  if (pence <= 0) { el.textContent = money(0); return; }
  tween(win ? 0.5 : 0.01, k => { el.textContent = money(Math.round(from + (pence - from) * k)); }, ease.out);
}
function float(pos, text, quiet) {
  const p = stage.project(pos), el = document.createElement('div');
  el.className = 'float' + (quiet ? ' quiet' : '');
  el.textContent = text; el.style.left = p.x + 'px'; el.style.top = p.y + 'px';
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1300);
}
async function banner(title, sub, d = 1.8, cls = '') {
  const b = $('banner');
  b.querySelector('h2').textContent = title; b.querySelector('p').textContent = sub;
  b.className = 'on ' + cls;
  await wait(d);
  b.className = cls;
  await wait(0.3);
  b.className = '';
}
function frenzyHud(left, level, steals, total) {
  $('fsLeft').textContent = `${left} spin${left === 1 ? '' : 's'}`;
  $('fsLevel').textContent = `${LEVELS[level]} ×${CFG.levelMult[level]}`;
  $('fsTotal').textContent = money(total);
  const max = level >= CFG.levelMult.length - 1, into = max ? CFG.stealsPerLevel : steals - level * CFG.stealsPerLevel;
  $('fsPips').innerHTML = Array.from({ length: CFG.stealsPerLevel }, (_, i) => `<span class="pip${i < into ? ' on' : ''}"></span>`).join('');
}

// ---------- one set of reels ----------
async function runReels(grid) {
  stage.gullsWatch(true);
  sfx('spin');
  await stage.startSpin();
  await wait(0.7);
  let scat = 0;
  for (let r = 0; r < 5; r++) {
    if (scat >= 2) { sfx('anticipation'); await wait(0.85); }   // let the last reels run on when a third scatter would trigger
    await stage.stopReel(r, grid[r]);
    sfx('stop', { reel: r });
    if (grid[r].some(c => c.s === 'SCAT')) { scat++; sfx('scatter', { n: scat, reel: r }); }
  }
  stage.gullsWatch(false);
  await wait(0.12);
}

// Show line wins, steals and misses. `add(pence)` feeds the running win box.
async function present(res, add, free) {
  if (res.lines.length) {
    const cells = res.lines.flatMap(l => l.rows.slice(0, l.count).map((row, reel) => ({ reel, row })));
    const pay = game.money(res.lines.reduce((t, l) => t + l.pay, 0));
    add(pay);
    sfx(pay > game.bet ? 'win' : 'quiet', { x: pay / game.bet });
    if (pay > game.bet) { stage.flash(5); cells.forEach(c => stage.burst(stage.cellPos(c.reel, c.row, 0.6), '#ffd76a', 6, 2)); }
    await Promise.all([stage.showLines(res.lines, 1.3), stage.celebrate(cells)]);
  }
  if (res.steals.length) {
    const byReel = new Map();
    res.steals.forEach(s => byReel.set(s.reel, [...(byReel.get(s.reel) || []), s]));
    await Promise.all([...byReel.values()].map(async list => {
      for (const s of list) {
        const pence = game.money(s.value * s.mult), jackpot = s.value >= CFG.jackpot;
        await stage.steal(s.reel, s.row, () => {
          add(pence);
          sfx(jackpot ? 'jackpot' : 'steal', { x: s.value * s.mult, pan: panAt(stage.cellPos(s.reel, s.row).x), win: pence > game.bet });
          float(stage.cellPos(s.reel, s.row, 0.8), '+' + money(pence) + (s.mult > 1 ? `  (×${s.mult})` : ''), pence <= game.bet);
          if (jackpot) { stage.flash(16); stage.shake(0.3); for (let i = 0; i < 6; i++) stage.burst(stage.cellPos(s.reel, s.row, 0.8), i % 2 ? '#ffe45c' : '#ffffff', 40, 5); }
          else if (pence > game.bet) stage.flash(4);
        });
        if (jackpot) { stage.cheer(1.6); await banner('Golden Fish Supper!', `Jackpot ${money(pence)}`, 2.6, 'jackpot'); }
      }
    }));
  } else if (res.misses.length && !free) {
    await stage.miss(res.misses);
  }
}

// ---------- base spin ----------
async function spin() {
  if (busy || $('help').classList.contains('on') || ($('autoPanel') && $('autoPanel').classList.contains('on'))) return null;
  const t0 = performance.now();
  const res = game.spin();
  if (!res) { banner('Out of credit', 'Reload the page for a fresh demo balance', 2); return null; }
  busy = true; hud(); showWin(0);
  let total = 0;
  const add = p => { total += p; showWin(total, game.bet); };

  await runReels(res.grid);
  await present(res, add, false);
  if (res.awarded) await frenzy(res, total);
  else if (total > game.bet * 20) await stage.cheer(0.9);

  hud(); session();
  const from = game.gullReel;
  await stage.hop(from, game.nextGullReel());
  const rest = MIN_CYCLE - (performance.now() - t0) / 1000;
  if (rest > 0) await wait(rest);
  busy = false; hud();
  return { total, feature: !!res.awarded, jackpot: res.steals.some(s => s.value >= CFG.jackpot) };
}

// ---------- Feeding Frenzy ----------
async function frenzy(trigger, already) {
  const stake = game.bet;
  await stage.celebrate(trigger.scatters, true);
  sfx('frenzy');
  stage.flash(8); stage.mood(1, 2.2); stage.cheer(1.2);
  await banner('Feeding Frenzy!', `${trigger.awarded} free spins`, 2.1);
  let total = already;
  frenzyHud(game.fs.left, 0, 0, total);
  $('frenzy').classList.add('on');
  const add = p => { total += p; showWin(total, stake); $('fsTotal').textContent = money(total); };

  while (game.fs) {
    await wait(0.35);
    const before = game.fs.left - 1;
    $('fsLeft').textContent = `${before} spin${before === 1 ? '' : 's'}`;
    const res = game.freeSpin();
    await runReels(res.grid);
    for (const g of res.newGulls) {
      if (g.to < 0) float(stage.cellPos(g.reel, g.row, 0.8), '+1 steal', true);
      sfx('pop', { pan: panAt(stage.cellPos(g.reel, g.row).x) }); sfx('mew', { pan: panAt(stage.cellPos(g.reel, g.row).x) });
      await stage.spawnGull(g.reel, g.row, g.to);
    }
    await present(res, add, true);
    frenzyHud(res.left, res.level, res.stealsCount, total);
    for (const lv of res.levelUps) {
      sfx('level', { level: lv });
      stage.flash(7); stage.cheer(1.0);
      await banner(`${LEVELS[lv]}!`, `Food pays ×${CFG.levelMult[lv]} · +${CFG.levelExtraSpins} spins`, 1.5);
    }
    if (res.capped) await banner('Maximum win', `${CFG.maxWin.toLocaleString('en-GB')}× stake reached`, 2.2);
    if (res.done) total = res.totalPay;
  }
  showWin(total, stake);
  $('frenzy').classList.remove('on');
  sfx('frenzyEnd', { win: total > stake });
  if (total > stake) await banner('Frenzy over', `You won ${money(total)}`, 2.2);
  else await banner('Frenzy over', total ? `Returned ${money(total)}` : 'The tourists got away', 1.8);
  stage.mood(0, 2.2);
  await stage.dismissFlock(game.gullReel);
}

// ---------- controls ----------
$('spin').addEventListener('click', () => { if (!auto) spin(); });
addEventListener('keydown', e => { if (e.code === 'Space' && !e.repeat) { e.preventDefault(); if (!entered) enter(); else if (auto) stopAuto('stopped'); else spin(); } });
function changeBet(d) {
  if (busy || auto) return;
  game.betIndex = Math.max(0, Math.min(game.bets.length - 1, game.betIndex + d));
  sfx('bet');
  stage.relabel(); hud();
}
$('betDown').addEventListener('click', () => changeBet(-1));
$('betUp').addEventListener('click', () => changeBet(1));

// ---------- paytable ----------
function helpHtml() {
  const rows = ['HUT', 'DECK', 'BUCK', 'FLIP', 'A', 'K', 'Q', 'J', '10'].map(s => {
    const p = CFG.pays[s];
    return `<tr><td>${SYMBOL_NAMES[s] || s}</td>${[2, 3, 4, 5].map(n => `<td>${p[n] ? money(p[n] * game.bet) : ''}</td>`).join('')}</tr>`;
  }).join('');
  const food = CFG.foodValues.map(v => `<tr><td>${FOOD_NAMES[v]}</td><td>${label(v)}</td></tr>`).join('');
  return `
  <h3>How to play</h3>
  <ul><li>10 fixed lines, paying left to right. Prizes below are for your current stake of ${money(game.bet)}.</li>
  <li>The gull sits above one reel and hops to a different reel after every spin. The hop is random and does not change your chances.</li>
  <li>Food shows a cash value. It is paid only when it lands on a reel with a gull above it.</li>
  <li>Wild (the no-feeding sign) appears on reels 2 to 5 and stands in for any symbol in the table.</li></ul>
  <h3>Line wins</h3>
  <table><tr><th>Symbol</th><th>2</th><th>3</th><th>4</th><th>5</th></tr>${rows}</table>
  <h3>Food values</h3>
  <table>${food}</table>
  <p>The Golden Fish Supper is the jackpot. It is stolen about once in 75,000 spins. The chip van appears in free spins only.</p>
  <h3>Feeding Frenzy</h3>
  <ul><li>3, 4 or 5 chip-shop signs award 10, 15 or 20 free spins.</li>
  <li>Each gull that lands joins the flock and covers a reel for the rest of the round.</li>
  <li>Every ${CFG.stealsPerLevel} steals raises the boldness level: food pays ×${CFG.levelMult.slice(1).join(', ×')}, and each level adds ${CFG.levelExtraSpins} spins.</li></ul>
  ${MARKET.autoplay ? `<h3>Autoplay</h3>
  <ul><li>You choose the number of spins and a loss limit before autoplay starts. A single-win limit is optional.</li>
  <li>Autoplay stops when the spins run out, when a limit is reached, after Feeding Frenzy has been played, on the jackpot, or when you press Stop. It never changes your chances.</li></ul>` : ''}
  ${DEMO_BUILD ? `<h3>Demo version</h3>
  <p>This demo can run with UK rules or as an example of another market. Switching restarts the game.</p>
  <div class="marketPick">
    <button type="button" data-market="UK" aria-pressed="${MARKET.key === 'UK'}">UK rules<small>No auto-spin · stakes to £5</small></button>
    <button type="button" data-market="INTL" aria-pressed="${MARKET.key === 'INTL'}">International example<small>Auto-spin · stakes to £500</small></button>
  </div>` : ''}
  <h3>About this game</h3>
  <ul><li>Modelled return to player: about 96.0%. Maximum win: ${CFG.maxWin.toLocaleString('en-GB')}× stake.</li>
  <li>This is a design prototype with demo credits. No real money is staked or paid.</li></ul>`;
}
$('helpBtn').addEventListener('click', () => { if (busy || auto) return; sfx('click'); $('helpBody').innerHTML = helpHtml(); $('help').classList.add('on'); });
$('helpClose').addEventListener('click', () => $('help').classList.remove('on'));
$('helpBody').addEventListener('click', e => { const b = e.target.closest('[data-market]'); if (b && b.dataset.market !== MARKET.key) chooseDemoMarket(b.dataset.market); });

function soundLabel() { const b = $('soundBtn'); b.classList.toggle('muted', isMuted()); b.setAttribute('aria-label', isMuted() ? 'Sound off' : 'Sound on'); b.setAttribute('aria-pressed', String(!isMuted())); }
$('soundBtn').addEventListener('click', () => { setMuted(!isMuted()); soundLabel(); sfx('click'); });
soundLabel();

// ---------- autoplay (only in markets that allow it; the UK build has no such control) ----------
function autoHud() {
  const b = $('autoBtn'); if (!b) return;
  b.classList.toggle('running', !!auto);
  b.querySelector('span').textContent = auto ? String(auto.left) : 'Auto';
  b.setAttribute('aria-label', auto ? `Stop autoplay, ${auto.left} spins left` : 'Autoplay');
  b.disabled = !auto && busy;
}
function stopAuto(why) {
  if (!auto) return;
  auto = null; hud();
  const n = $('autoNote');
  n.textContent = why ? `Autoplay ${why}` : ''; n.classList.toggle('on', !!why);
  if (why) setTimeout(() => n.classList.remove('on'), 4000);
}
async function runAuto(count, lossLimit, winLimit) {
  if (!MARKET.autoplay || auto || busy || !(lossLimit > 0)) return;
  auto = { left: count, lossLimit, winLimit, startNet: game.net };
  hud();
  while (auto) {
    if (game.balance < game.bet) { stopAuto('stopped: not enough credit'); break; }
    auto.left--; autoHud();
    const r = await spin();
    if (!auto) break;                                   // stopped by the player during the spin
    if (!r) { stopAuto(''); break; }
    if (r.jackpot) { stopAuto('stopped on the jackpot'); break; }
    if (r.feature) { stopAuto('stopped after Feeding Frenzy'); break; }
    if (auto.winLimit && r.total >= auto.winLimit) { stopAuto(`stopped: a win of ${money(r.total)} reached your limit`); break; }
    if (auto.startNet - game.net >= auto.lossLimit) { stopAuto(`stopped: loss limit of ${money(auto.lossLimit)} reached`); break; }
    if (auto.left <= 0) { stopAuto('finished'); break; }
  }
}
if (MARKET.autoplay) {
  const A = MARKET.autoplay, pick = { count: A.counts[0], loss: 0, win: 0 };
  const opts = (id, values, text, key) => {
    $(id).innerHTML = values.map(v => `<button type="button" data-v="${v}" aria-pressed="${pick[key] === v}">${text(v)}</button>`).join('');
    $(id).onclick = e => { const b = e.target.closest('button'); if (!b) return; pick[key] = +b.dataset.v; sfx('click'); draw(); };
  };
  const draw = () => {
    opts('autoCount', A.counts, v => v, 'count');
    opts('autoLoss', A.lossLimits, v => money(v * game.bet), 'loss');
    opts('autoWin', A.winLimits, v => v ? money(v * game.bet) : 'None', 'win');
    $('autoStart').disabled = !pick.loss;
    $('autoStake').textContent = money(game.bet);
  };
  $('autoBtn').hidden = false;
  $('autoBtn').addEventListener('click', () => {
    sfx('click');
    if (auto) return stopAuto('stopped');
    if (busy) return;
    pick.loss = 0; draw(); $('autoPanel').classList.add('on');          // the loss limit is chosen afresh every time
  });
  $('autoClose').addEventListener('click', () => $('autoPanel').classList.remove('on'));
  $('autoStart').addEventListener('click', () => { $('autoPanel').classList.remove('on'); runAuto(pick.count, pick.loss * game.bet, pick.win * game.bet); });
} else {
  $('autoBtn').remove(); $('autoPanel').remove();        // UK: the control does not exist in the page at all
}

function insets() { stage.setInsets($('top').offsetHeight, innerHeight - $('bar').getBoundingClientRect().top); }   // bottom: the bar itself, not the fade above it
addEventListener('resize', insets);
insets(); hud(); session();

// ---------- hooks for automated tests and QA (studio/tests) ----------
// force(kind) makes the next spin show a chosen situation by re-drawing until the engine produces one.
// It only chooses among real engine outcomes; it never edits a result.
const realSpin = game.spin.bind(game);
const WANT = {
  steal: r => r.steals.length > 0 && !r.awarded, stealOnly: r => r.steals.length === 1 && !r.lines.length && !r.awarded && r.steals[0].row === 1, miss: r => r.misses.length > 0 && !r.steals.length && !r.lines.length && !r.awarded,
  lines: r => r.lines.length >= 2 && r.winX > 3 && !r.awarded && !r.steals.length, frenzy: r => r.awarded > 0,
  jackpot: r => r.steals.some(x => x.value >= CFG.jackpot), small: r => r.winX > 0 && r.winX <= 1 && !r.awarded, none: r => r.winX === 0 && !r.misses.length,
};
window.__bench = {
  ready: true, stage,
  begin() {},
  force(kind) {
    game.spin = () => {
      game.spin = realSpin;
      for (let i = 0; i < 400000; i++) {
        const snap = [game.balance, game.staked, game.returned];
        const r = realSpin();
        if (!r || WANT[kind](r)) return r;
        [game.balance, game.staked, game.returned] = snap; game.fs = null;
      }
      return realSpin();
    };
  },
  enter,
  spin: () => { enter(); return spin(); },
  market: MARKET.key, chooseDemoMarket,
  auto: { start: (n, lossX, winX = 0) => { runAuto(n, lossX * game.bet, winX * game.bet); }, left: () => (auto ? auto.left : 0), running: () => !!auto, stop: () => stopAuto('stopped') },
  busy: () => busy,
  fastForward: (s, step) => { enter(); return stage.fastForward(s, step); },      // tests skip the cover
  realtime: () => stage.realtime(),
  stats: () => ({ ...stage.stats(), state: busy ? 'busy' : 'idle', balance: game.balance, freeSpins: game.fs ? game.fs.left : 0 }),
};
