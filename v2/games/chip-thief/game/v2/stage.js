// Chip Thief V2 - the stage: draws what the controller tells it to (ANI-009). It holds no rules and no money; every
// figure it writes was handed to it. Pictures are the approved rendered sprites; motion here is simple moves between
// positions (the rigged gull and the production effects replace these in ANI-002 to ANI-005 and the VFX tasks).
//
// Methods only start motion and return; the controller owns all timing.
import { startPanels, boughtPanel, addedRule, exitText } from './transitions.js?v=20261208221255';
const NAME = { MINI: 'Midnight Raid', MAJOR: 'The Gull Gang', GRAND: 'The Big Heist' }, MARK = { MINI: '▾', MAJOR: '●', GRAND: '◆' };      // marker shapes as on the containers: chevron, round, diamond
const TYPES = ['MINI', 'MAJOR', 'GRAND'], BOXART = { MINI: 'CRATE', MAJOR: 'CASE', GRAND: 'SAFE' }, ITEM = { MINI: 'fries', MAJOR: 'wallets', GRAND: 'rings' };
export const FEATURE = { MINI: 'Midnight Raid: more loot lands', MAJOR: 'The Gull Gang: three reels covered', GRAND: 'The Big Heist: cash multiplied' };
export const money = p => (p < 0 ? '−£' : '£') + (Math.abs(p) / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });      // p in pence

export function makeStage({ doc = document, assets, art = '', frames, symbols, rows, need, params, flightMs = 340 }) {
  const $ = id => doc.getElementById(id), maxRows = Math.max(...rows);
  // Symbol pictures come in two sizes. The small set is used when a symbol is drawn at 128 device pixels or less, which
  // is every phone layout today: a quarter of the pixels to decode and scale (PERF-006).
  // `art` is a folder inside the assets holding another set of symbol and container pictures under the same names
  // (the trial look, 'look3/'); empty for the present set.
  let symDir = art + 'symbols/256/';
  const DROP = { side: 1.1, above: 0.9, item: 0.62, far: 0.6 };      // far: where the containers sit above the reels (tall screens) he is drawn this much smaller over them, as if further off, so he does not cover their counts      // how far from a container's picture he hovers to drop an item, in gull heights; how far above an item he stops, in symbol heights
  const CARRIED = { FRY: 'FRY_C', RNG: 'RNG_C' };      // what the gull holds: the carton without its reel badge, the ring without its box (AST-003)
  const GULL = { cells: 1.55, min: 48, max: 112 };      // his standing height: in symbol heights, and the limits in px
  let cell = 60, gullPx = 62, perchTop = 0, tiles = [], gulls = [], counts = [0, 0, 0], active = [], open = new Set(), last = { win: 0 }, roundNow = null, covered = [];
  const cues = [];                                         // audio and effect cues received
  let sound = null;                                        // the game's sound, once the page has made it (sound.js)

  $('top').innerHTML = `<img id="logo" alt="Chip Thief" src="${assets}${art}ui/LOGO.webp">` + TYPES.map(t => `<div class="box" id="${t}"><img alt="${t} container" src="${assets}${art}containers/sheet/${BOXART[t]}.webp"><span class="n"></span><small>${FEATURE[t]}</small></div>`).join('');
  for (const img of $('top').querySelectorAll('.box img')) img.addEventListener('load', () => { img.style.aspectRatio = `${img.naturalWidth / 9} / ${img.naturalHeight}`; });      // the shape of one state of the nine
  const framePic = n => frames[n].file || n;                // a layout may name one picture for several of its frames
  const top = x => (maxRows - rows[x]) * cell / 2;         // shorter reels are centred
  const place = (el, x, y) => { el.style.width = el.style.height = cell + 'px'; el.style.left = x * cell + 'px'; el.style.transform = `translateY(${top(x) + y * cell}px)`; };
  // A tile is a small element with one picture. Tiles are built when a board or a tumble needs them and removed when
  // they leave. Reusing a pool of tiles was tried for PERF-006 and measured slower in Chromium (changing the picture
  // of a live element costs more than a new element), so this stays simple.
  const live = new Set();
  function make(sym, x) {
    const n = symbols[sym], el = doc.createElement('div'), pic = doc.createElement('span'); el.className = 'tile'; el.dataset.s = n; el.dataset.dir = symDir;
    pic.style.backgroundImage = `url(${assets}${symDir}${n}.webp)`; el.appendChild(pic);
    el.style.width = el.style.height = cell + 'px'; el.style.left = x * cell + 'px'; el.style.top = '0'; el.style.transform = `translateY(${-cell * 1.5}px)`;
    $('reels').appendChild(el); live.add(el); return el;
  }
  const free = el => { if (live.delete(el)) el.remove(); };
  const marks = [0, 1, 2].map(() => { const m = doc.createElement('div'); m.className = 'mark'; m.style.display = 'none'; $('reels').appendChild(m); return m; });
  // The real-time gulls (gull3d.js), when the page has them. The page elements below stay as the record of where each
  // gull is and are simply not drawn; the layer follows the same calls. Positions go from stage to layer coordinates.
  let layer = null, gk = 0, pace = 1, acts = true;                    // pace: test captures slow the flights down together with the controller
  const off = () => { const st = $('stage'); return [st.offsetLeft, st.offsetTop]; };
  const perchOf = g => { const r = $('reels'), [ox, oy] = off(); return [ox + r.offsetLeft + (+g.dataset.reel + .5) * cell, oy + perchTop]; };
  const sync = () => { if (!layer) return; const app = $('app'); layer.resize(app.clientWidth, app.clientHeight); layer.birds(gulls.map(g => { const [x, y] = perchOf(g); return { key: g._k, x, y, size: gullPx }; })); };
  const home = g => { const r = $('reels'); g.style.left = r.offsetLeft + (+g.dataset.reel + .5) * cell - gullPx / 2 + 'px'; g.style.top = perchTop - gullPx * .92 + 'px'; };
  const moveTo = (g, x, y, far = 1) => { if (layer) { const [ox, oy] = off(); layer.fly(g._k, ox + x, oy + y + gullPx * 0.45, flightMs * pace, { far }); } g.dataset.away = '1'; clearTimeout(g._back); g.classList.add('air'); g.style.left = x - gullPx / 2 + 'px'; g.style.top = y - gullPx / 2 + 'px'; };
  const gullFor = c => gulls.find(g => +g.dataset.reel === c.reel) || gulls[0];
  // Each container is one picture holding its nine states side by side (tools/process_containers_v2.py); a state is shown by sliding it.
  const STATES = ['0', '1', '2', '3', '4', '5', 'open1', 'open2', 'open'];
  const show = (img, k) => { if (!img.style.aspectRatio && img.naturalWidth) img.style.aspectRatio = `${img.naturalWidth / STATES.length} / ${img.naturalHeight}`; img.dataset.state = k; img.style.objectPosition = `${STATES.indexOf(String(k)) / (STATES.length - 1) * 100}% 0`; };
  const stopOpening = b => { if (b._opening) { b._opening.forEach(clearTimeout); b._opening = null; } };
  function boxes() {
    TYPES.forEach((t, i) => { const b = $(t), isOpen = open.has(t) || active.includes(t);
      b.querySelector('.n').textContent = isOpen ? `${t} open` : `${counts[i]} of ${need[i]} ${ITEM[t]}`;
      if (b._opening && !isOpen) stopOpening(b);      // closed again before the opening pictures finished (a round shown at once): show the count now
      if (!b._opening) show(b.querySelector('img'), isOpen ? 'open' : Math.min(counts[i], need[i]));
      b.classList.toggle('active', active.includes(t)); b.dataset.count = counts[i]; });
  }

  // The feature strip: in words, what is on. In the base game it names the covered reel; in a round it adds the spins
  // left, the features that are on and the cash multiplier. Covered reels are also marked on the reels themselves.
  let fitting = false;
  function feature() {
    const r = roundNow, list = [...covered].sort((a, b) => a - b), hBefore = $('stage').clientHeight;
    $('feature').dataset.mode = r ? 'round' : 'base'; $('fMode').textContent = r ? (r.bought ? 'BOUGHT ROUND' : 'FEEDING FRENZY') : 'BASE GAME'; $('feature').dataset.bought = r && r.bought ? r.bought : '';
    $('fSpins').textContent = r ? `Free spins left: ${r.left}` : ''; { const on = $('fOn'); on.textContent = ''; if (r) { r.active.forEach((t, i) => { if (i) on.append(' + '); const b = doc.createElement('b'); b.className = 'feat'; b.dataset.t = t; b.textContent = `${MARK[t]} ${NAME[t]}`; on.appendChild(b); }); on.append(' on'); } }
    $('fMult').textContent = r && r.active.includes('GRAND') ? `Cash ×${r.mult}` : '';
    $('fCover').textContent = list.length ? `Gull${list.length > 1 ? 's cover reels' : ' covers reel'} ${list.map(x => x + 1).join(', ')}` : '';
    marks.forEach((m, i) => { const x = list[i]; if (x === undefined) { m.style.display = 'none'; return; } m.style.display = ''; m.style.left = x * cell + cell * .12 + 'px'; m.style.width = cell * .76 + 'px'; m.style.top = top(x) + 'px'; });
    // The strip can change height (a round adds a line on phones). Refit the reels now, in the same frame, so the frame
    // never sits over the control bar for a frame while waiting for the resize observer.
    if (!fitting && $('stage').clientHeight !== hBefore) { fitting = true; try { S.size(); } finally { fitting = false; } }
  }

  const S = {
    // Hand over drawing of the gulls to the real-time layer.
    use3d(l) { layer = l; l.idle(acts); l.night(doc.body.classList.contains('night')); l.warm(['FRY', 'WAL', 'RNG'].map(n => `${assets}${art}symbols/128/${CARRIED[n] || n}.webp`)); $('app').classList.add('g3d'); sync(); },
    setPace(k) { pace = k; },
    // A personality clip for the gulls (ANI-002): 'smirk' after a win above the stake has been shown, or any clip by name in tests.
    gullAct(name, force = false) { return layer && (acts || force) ? layer.act(null, name, pace) : 0; },
    gullActs(on) { acts = !!on; if (layer) layer.idle(acts); },      // the page turns them off with ?noacts
    // Fetch and decode every picture the game can show before the first spin, so no symbol, container state or scene
    // is decoded for the first time in the middle of a cascade (PERF-006). Resolves when all are ready or after `ms`.
    preload(ms = 30000) {
      S.size(); const list = [...symbols.map(n => `${symDir}${n}.webp`), ...TYPES.map(t => `${art}containers/sheet/${BOXART[t]}.webp`),
        ...[...new Set((doc.defaultView.matchMedia('(max-aspect-ratio: 5/4)').matches ? ['KIOSK_TALL', 'KIOSK_SLIM'] : ['KIOSK']).map(framePic))].map(n => `${art}frame/${n}.webp`), ...['PLATE', 'BAR', 'SPIN', 'MINUS', 'PLUS', 'INFO'].map(n => `${art}ui/${n}.webp`),
        ...[doc.defaultView.matchMedia('(max-aspect-ratio: 5/4)').matches ? 'far_tall' : 'far_wide', ...(art ? [] : ['deck', 'lamp'])].map(k => `${art}env/day_${k}.webp`), /* the trial look's scene is one plate */ ...(layer ? [] : ['gull/384/perched.webp', 'gull/384/flying.webp'])];      // the base game only; the night scene comes with preloadLate()
      S.kept = list.map(u => { const im = new Image(); im.src = assets + u; return im; });      // kept, so the decoded pictures are not thrown away
      // After decoding, draw every symbol once at its real size, almost invisibly, for two frames: the first board then
      // finds each picture already scaled and uploaded instead of doing all 23 in one frame.
      const warm = () => new Promise(done => { const els = symbols.map((n, i) => { const el = make(i, i % 5); el.style.opacity = '0.01'; place(el, i % 5, Math.floor(i / 5)); return el; });
        requestAnimationFrame(() => requestAnimationFrame(() => { els.forEach(free); done(); })); });
      const all = Promise.all(S.kept.map(im => im.decode().then(() => true, () => false))).then(async r => { await warm(); return { pictures: r.length, failed: r.filter(x => !x).length }; });
      return Promise.race([all, new Promise(done => setTimeout(() => done({ pictures: list.length, failed: -1 }), ms))]);
    },
    // What only a feature needs (the night scene): fetched and decoded once the base game can be played (PERF-003).
    preloadLate() { const tall = doc.defaultView.matchMedia('(max-aspect-ratio: 5/4)').matches; const more = [tall ? 'far_tall' : 'far_wide', ...(art ? [] : ['deck', 'lamp'])].map(k => `${art}env/night_${k}.webp`).map(u => { const im = new Image(); im.src = assets + u; im.decode().catch(() => {}); return im; }); S.kept = [...(S.kept || []), ...more]; },
    // ---- layout
    size() {
      // The stage holds the frame with a gull standing on it. The gull is GULL.cells symbols tall (he is the star: the owner
      // found one symbol tall too small, 2026-12-02), within GULL.min and GULL.max px.
      // The reels are the serving hatch of the kiosk. The full kiosk (sign board, wide posts) is used where it still
      // leaves large symbols; otherwise the slim one (no sign, narrow posts).
      const st = $('stage'), W = st.clientWidth, full = st.clientHeight;
      const fit = n => { const F = frames[n], w = F.window, o = F.outer; let c = 40, g = 62;
        for (let i = 0; i < 6; i++) { c = Math.floor(Math.min(W * (w.right - w.left) / (o.right - o.left) / 5, (full - g * .95) * (w.bottom - w.top) / (o.bottom - o.top) / maxRows)); g = Math.max(GULL.min, Math.min(GULL.max, Math.round(c * GULL.cells))); }
        return { c: Math.max(16, c), g }; };
      // Three versions: wide posts with the sign where symbols stay at 64 px or more; narrow posts with the sign where the
      // sign costs almost nothing (tall screens, where width is the limit); narrow posts and no sign otherwise.
      const wide = fit('KIOSK'), tall = fit('KIOSK_TALL'), slim = fit('KIOSK_SLIM');
      const name = W >= 620 && wide.c >= 64 ? 'KIOSK' : tall.c >= slim.c * 0.985 ? 'KIOSK_TALL' : 'KIOSK_SLIM', pick = { KIOSK: wide, KIOSK_TALL: tall, KIOSK_SLIM: slim }[name];
      const F = frames[name], w = F.window, o = F.outer, ww = w.right - w.left, wh = w.bottom - w.top;
      cell = pick.c; gullPx = pick.g; symDir = cell * (globalThis.devicePixelRatio || 1) <= 128 ? art + 'symbols/128/' : art + 'symbols/256/'; st.style.setProperty('--gull', gullPx + 'px'); st.dataset.frame = name;
      const fw = cell * 5 / ww, fh = cell * maxRows / wh, r = $('reels'), f = $('frame');
      r.style.width = cell * 5 + 'px'; r.style.height = cell * maxRows + 'px'; r.style.marginLeft = -(cell * 5) / 2 + 'px'; r.style.bottom = Math.round((o.bottom - w.bottom) * fh) + 'px';
      if (!f.src.includes(`${art}frame/${framePic(name)}.webp`)) f.src = `${assets}${art}frame/${framePic(name)}.webp`;
      f.style.width = fw + 'px'; f.style.height = fh + 'px'; f.style.left = r.offsetLeft - w.left * fw + 'px'; f.style.top = r.offsetTop - w.top * fh + 'px';
      perchTop = r.offsetTop - (w.top - F.perchY) * fh;
      for (const el of live) if (el.dataset.dir !== symDir) { el.dataset.dir = symDir; el.firstChild.style.backgroundImage = `url(${assets}${symDir}${el.dataset.s}.webp)`; }      // the window changed size class
      tiles.forEach((col, x) => col.forEach((el, y) => place(el, x, y))); gulls.forEach(home); feature(); sync();
    },
    get cell() { return cell; },
    // Where the visible frame is on screen (its outer edge, from the layout file), for overlap tests.
    box() { const f = $('frame').getBoundingClientRect(), o = frames[$('stage').dataset.frame].outer; return [f.left + o.left * f.width, f.top + o.top * f.height, f.left + o.right * f.width, f.top + o.bottom * f.height]; },
    // How far, in pixels, the frame's opening is from the reel area on each side (0 when they coincide). For tests.
    misfit() {
      const f = $('frame').getBoundingClientRect(), r = $('reels').getBoundingClientRect(), w = frames[$('stage').dataset.frame].window;
      return [f.left + w.left * f.width - r.left, f.top + w.top * f.height - r.top, f.left + w.right * f.width - r.right, f.top + w.bottom * f.height - r.bottom].map(v => Math.round(Math.abs(v) * 10) / 10);
    },
    // ---- figures and containers
    figures(f) {
      last = f; $('bal').textContent = money(f.balance); $('win').textContent = money(f.win); $('winLabel').textContent = f.returnedOnly ? 'RETURNED' : 'WIN'; $('stakeNow').textContent = money(f.stake);
      $('net').textContent = money(f.net); S.tick(f.sessionMs);
    },
    tick(ms) { const s = Math.floor(ms / 1000), h = Math.floor(s / 3600); $('time').textContent = (h ? h + ':' : '') + String(Math.floor(s / 60) % 60).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); },
    last: () => ({ ...last }),
    counts(c, act) { counts = [...c]; if (act) active = [...act]; if (!active.length) open.clear(); boxes(); },
    count(type, n) { counts[TYPES.indexOf(type)] = n; boxes(); const b = $(type); b.classList.add('bump'); setTimeout(() => b.classList.remove('bump'), 160); },
    // A container opens: two in-between pictures, then the open one (AST-004, ANI-005). Called by the controller only on a
    // real trigger. The count line changes at once; only the picture takes the 220 ms.
    opening(types) { types.forEach(t => { const b = $(t), img = b.querySelector('img');
        if (open.has(t) || active.includes(t)) { b.classList.add('bump'); setTimeout(() => b.classList.remove('bump'), 160); return; }      // already open and filled again: it adds spins, it does not open twice
        open.add(t); stopOpening(b); show(img, 'open1');
        b._opening = [setTimeout(() => show(img, 'open2'), 110 * pace), setTimeout(() => { b._opening = null; boxes(); }, 220 * pace)]; }); boxes(); },
    // ---- reels
    reels(grid) { for (const el of [...live]) free(el); tiles = grid.map((col, x) => col.map(s => make(s, x))); feature(); },
    reelOut(x) { for (const el of tiles[x] || []) { el.classList.add('out'); el.style.transform = `translateY(${(maxRows + 1.5) * cell}px)`; } },      // the old column drops out of the hatch
    reelLand(x) { tiles[x].forEach((el, y) => place(el, x, y)); },
    wins(wins) { wins.forEach(w => w.cells.forEach(([x, y]) => tiles[x][y].classList.add('win'))); },
    remove(cells) { cells.forEach(([x, y]) => tiles[x][y].classList.add('gone')); },
    fall(removed, added) {
      tiles = tiles.map((col, x) => {
        const gone = new Set(removed.filter(([rx]) => rx === x).map(([, y]) => y));
        col.forEach((el, y) => { if (gone.has(y)) free(el); });
        return [...added[x].map(s => make(s, x)), ...col.filter((_, y) => !gone.has(y))];
      });
      const now = tiles; setTimeout(() => { if (tiles === now) now.forEach((col, x) => col.forEach((el, y) => place(el, x, y))); }, 30);      // one frame later, so the new tiles animate in from above
    },
    // ---- gulls
    gulls(list) {
      covered = [...list]; const want = list.map(String), keep = gulls.filter(g => want.includes(g.dataset.reel)), spare = gulls.filter(g => !keep.includes(g));
      const free = want.filter(r => !keep.some(g => g.dataset.reel === r));
      // A gull whose reel is no longer covered moves to the nearest newly covered reel (the layer hops him to the next
      // reel or flies him further) instead of vanishing and another appearing; only gulls that are not needed leave.
      const moved = free.map(r => { let g = null; if (spare.length) { spare.sort((x, y) => Math.abs(x.dataset.reel - r) - Math.abs(y.dataset.reel - r)); g = spare.shift(); }
        else { g = doc.createElement('div'); g.className = 'gull'; g._k = 'g' + (++gk); $('stage').appendChild(g); } g.dataset.reel = r; return g; });
      spare.forEach(g => g.remove()); gulls = [...keep, ...moved];
      // A gull that was still up at a container when the reels he covers are set glides home from there: he stays `away`
      // until the glide is over, as in flyHome.
      gulls.forEach(g => { g.classList.remove('air', 'carry'); clearTimeout(g._back); if (g.dataset.away) g._back = setTimeout(() => { delete g.dataset.away; }, Math.max(450, flightMs * pace + 60)); home(g); }); feature(); sync();
    },
    flyToItem(c) {
      // the amount this item pays is shown on it as the gull comes for it (with the multiplier when one applies)
      const el = tiles[c.reel][c.row], tag = doc.createElement('em'); tag.textContent = money(c.value) + (c.mult > 1 ? ` ×${c.mult}` : ''); el.appendChild(tag);
      // he stops above the item and reaches down for it, so the amount shown on it is not under him (QA-006)
      const r = $('reels'); moveTo(gullFor(c), r.offsetLeft + (c.reel + .5) * cell, Math.max(gullPx / 2 + 1, r.offsetTop + top(c.reel) + (c.row + .5) * cell - cell * DROP.item - Math.max(0, gullPx - cell * .95) * .5));      // a gull taller than a symbol stops that much higher, but never above the stage (the round's information strip is there)
    },
    pickUp(c) { const b = $(c.type); b.dataset.last = money(c.pay); tiles[c.reel][c.row].classList.add('gone'); const g = gullFor(c); g.classList.add('carry');
      if (layer) layer.carry(g._k, `${assets}${art}symbols/128/${CARRIED[c.symbol] || c.symbol}.webp`, c.type === 'MAJOR' ? 'claw' : 'beak');      // fries and the ring in the beak, the wallet in his feet
      g.style.setProperty('--item', `url(${assets}${art}symbols/256/${c.symbol}.webp)`); },
    // Where he drops an item: beside the container's picture on wide screens (containers stacked, the reels to their
    // right) and above it on narrow ones (containers in a row), so that he is never over the count line under the
    // picture when it changes (QA-006).
    flyToContainer(c) { const im = $(c.type).querySelector('img').getBoundingClientRect(), s = $('stage').getBoundingClientRect(), stacked = doc.defaultView.getComputedStyle($('top')).flexDirection === 'column';
      if (stacked) moveTo(gullFor(c), im.right - s.left + gullPx * DROP.side, im.top - s.top + im.height * 0.05 - gullPx * 0.45); else moveTo(gullFor(c), im.left - s.left + im.width / 2, im.top - s.top - gullPx * DROP.far * DROP.above, DROP.far); },
    deposit(c) { const g = gullFor(c); g.classList.remove('carry'); if (layer) layer.carry(g._k, null); },
    flyHome(c) { const g = gullFor(c); g.classList.remove('air'); home(g); if (layer) { const [x, y] = perchOf(g); layer.fly(g._k, x, y, flightMs * pace, { land: true }); } clearTimeout(g._back); g._back = setTimeout(() => { delete g.dataset.away; }, Math.max(450, flightMs * pace + 60)); },      // `away` until he is back on the rail: the box glides for 320 ms and the drawn gull for the flight time; 360 ms was cleared a frame early when frames ran late
    // ---- feature
    night(on) { if (layer) layer.night(on); doc.body.classList.toggle('night', on); if (!on) { roundNow = null; feature(); } },
    round(r) { if (!r) return; roundNow = { left: r.left, mult: r.mult, active: [...r.active], bought: r.bought || null }; active = [...r.active]; boxes(); feature(); },
    panel(kind, d) {
      const n = $('note'); if (!kind) { n.classList.remove('on'); return; }
      // The words come from transitions.js, which builds them from the model's numbers (ANI-011).
      let h, lines;
      if (kind === 'activation' || kind === 'entrance') { const s = startPanels(d.opened, params)[kind]; h = s.title; lines = s.lines; }
      else if (kind === 'bought') { const s = boughtPanel(d.bought, d.opened, d.counts, params); h = s.title; lines = s.lines; }
      else if (kind === 'added') { h = `${d.type} is full`; lines = [addedRule(d.type, d.isNew, params, d.multAdded)]; }
      else { const e = exitText({ ...d, money }); h = e.title; lines = [e.line]; }
      // Which features this panel is about: each is shown by its own container (open), its name, its colour and its
      // marker shape, so a feature can be told apart without reading the rule text or relying on colour (UI-006).
      const types = kind === 'added' ? [d.type] : d.opened || d.types || [], f = n.querySelector('.feats'); f.textContent = '';
      for (const t of TYPES.filter(x => types.includes(x))) { const chip = doc.createElement('span'); chip.className = 'feat'; chip.dataset.t = t; const im = doc.createElement('img'); im.alt = ''; im.src = `${assets}${art}containers/sheet/${BOXART[t]}.webp`;
        const src = $(t).querySelector('img'); im.style.aspectRatio = src.style.aspectRatio; const nm = doc.createElement('b'); nm.textContent = `${MARK[t]} ${NAME[t]}`; chip.append(im, nm); f.appendChild(chip); }
      n.dataset.celebrate = kind === 'end' && d.total > d.stake ? '1' : '';      // a return at or below the stake gets the plain panel (RTS 14F)
      n.dataset.kind = kind; n.querySelector('h2').textContent = h; const p = n.querySelector('p'); p.textContent = ''; lines.forEach((t, i) => { if (i) p.appendChild(doc.createElement('br')); p.appendChild(doc.createTextNode(t)); }); n.classList.add('on');
    },
    audio(name, data) { cues.push('audio:' + name); if (sound) sound.cue(name, data); },      // the sound that belongs to this moment (sound.js)
    useSound(s) { sound = s; },
    effect(name) { cues.push('effect:' + name); },           // win glow and container opening are the CSS states above; particles come with the VFX tasks
    // ---- put everything in a given state at once (start-up, recovery, a cycle cut short)
    snap({ view, night, round, grid, covered: cov }) { TYPES.forEach(t => stopOpening($(t)));
      S.panel(null); S.night(!!night); if (cov) S.gulls(cov);
      if (grid) { S.reels(grid); tiles.forEach((col, x) => col.forEach((el, y) => place(el, x, y))); }
      active = round ? [...round.active] : []; S.counts(view.counts, active); if (round) S.round(round);
      if (layer) { layer.settle(); for (const g of gulls) { const [x, y] = perchOf(g); layer.place(g._k, x, y); } }
    },
    gulls3d: () => (layer ? { state: layer.state(), info: layer.info(), bounds: layer.bounds ? layer.bounds() : [] } : null),
    // what is on screen right now, read back from the page (for tests)
    shown() {
      return { counts: TYPES.map(t => +$(t).dataset.count), labels: TYPES.map(t => $(t).querySelector('.n').textContent), win: $('win').textContent, balance: $('bal').textContent, winLabel: $('winLabel').textContent,
        night: doc.body.classList.contains('night'), grid: tiles.map(col => col.map(el => el.dataset.s)), gulls: gulls.map(g => +g.dataset.reel), panel: $('note').classList.contains('on'), panelKind: $('note').dataset.kind || null, panelText: $('note').textContent.trim(), cues: cues.length, stake: $('stakeNow').textContent, net: $('net').textContent, time: $('time').textContent,
        feature: { mode: $('feature').dataset.mode, spins: $('fSpins').textContent, on: $('fOn').textContent, mult: $('fMult').textContent, cover: $('fCover').textContent }, marks: marks.filter(m => m.style.display !== 'none').length };
    },
  };
  return S;
}
