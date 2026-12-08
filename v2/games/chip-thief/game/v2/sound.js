// Chip Thief V2 - the game's sound (AUD-003). It plays the cue list of audio_cues.js with the files of audio_map.js
// through the studio's AudioManager. It decides nothing: the controller says what happened, and this starts the sound
// that belongs to it at the same moment. The rules it keeps:
//   - nothing sounds before the player first touches the page, and nothing while the page is hidden (AudioManager);
//   - no celebratory sound for a result at or below the stake: the controller sends no win cue for one, and `cue`
//     refuses one anyway if the figures it is given say so (RTS 14F);
//   - one switch silences everything; music and effects have their own levels; music drops by 6 dB under a panel.
// Nobody has listened to this mix: levels and timing are set by measurement (tools/make_audio_v2.py, tools/test_sound.mjs).
import { CUES, cuesFor } from './audio_cues.js?v=20261208230056';
import { AUDIO_MAP } from './audio_map.js?v=20261208230056';

export const FILES = ['sfx', 'amb_day', 'music_day', 'amb_night', 'music_night'];      // in the order they are fetched
// What each cue of the list plays. A string is a part of the effects file; null is a cue that is deliberately silent.
// Functions are given (sound, data). The test checks that every cue in the list has an entry here.
export const PLAYS = {
  'amb-day': s => s.scene('day'), 'music-day': s => s.scene('day'),
  'music-night': null, 'amb-night': s => s.scene('night', { musicDelay: 1.9 }),      // one controller cue starts both; the music waits for the trumpet phrase
  'amb-return': s => s.scene('day', { musicDelay: 1.2 }),
  reels: 'reels', remove: 'remove', land: 'land', 'reels-stop': null,
  'reel-stop': (s, d) => s.fx('reel-stop', { rate: 1 + 0.012 * (d.reel || 0), pan: ((d.reel || 0) - 2) * 0.22 }),      // five knocks rising very slightly, the same every time
  wing: 'wing', 'gull-land': 'gull-land', 'pick-up': 'pick-up',
  'deposit-fries': s => s.fx('deposit-fries', { pan: -0.45, vary: 0.04 }), 'deposit-wallet': s => s.fx('deposit-wallet', { vary: 0.04 }), 'deposit-ring': s => s.fx('deposit-ring', { pan: 0.45, vary: 0.02 }),
  'container-open': (s, d) => (d.types || []).forEach((t, i) => s.fx('open-' + t, { delay: 0.28 * i, pan: { MINI: -0.45, MAJOR: 0, GRAND: 0.45 }[t] || 0 })),
  'feature-start': s => { s.hush(); s.fx('feature-start', { delay: 0.12 }); }, 'feature-add': 'feature-add', 'feature-end': 'feature-end',
  'ui-tap': 'ui-tap', 'ui-stake': 'ui-stake', 'ui-panel': 'ui-panel', 'ui-refused': 'ui-refused',
  'win-small': 'win-small', 'win-medium': 'win-medium', 'win-large': 'win-large', 'round-total': 'round-total',
};
const VARY = { wing: 0.05, 'pick-up': 0.05, 'gull-land': 0.05, land: 0.04, remove: 0.05, reels: 0.03 };      // small pitch changes so repeats do not sound stamped
const BUS = Object.fromEntries(CUES.map(c => [c.id, { effects: 'sfx', ui: 'sfx', music: 'music', ambience: 'ambience' }[c.bus]]));
const CELEBRATES = new Set(CUES.filter(c => c.celebrates).map(c => c.id));

export function makeSound({ audio, base, format, map = AUDIO_MAP, files = null, random = Math.random }) {
  let scene = null, want = 'day', amb = null, music = null, musicTimer = 0, started = false, loaded = false;
  const lastAt = new Map(), refused = [];
  const S = {
    audio, map,
    // Fetch the files (bytes now, decoding at the first touch). Called once the game itself can be played. The loops
    // wait for `after` (the page passes the arrival of the 3D gull), so on a slow connection the picture comes first.
    load(after = null) { if (loaded) return; loaded = true; const url = f => [f, files ? files[f] : `${base}${f}.${format}`], other = format === 'ogg' ? 'm4a' : 'ogg', alt = files ? null : Object.fromEntries(FILES.map(f => [f, `${base}${f}.${other}`]));      // the other file type is tried if the first cannot be decoded
      audio.load(Object.fromEntries([url(FILES[0])]), { early: true, alt });      // the effects first, on their own, so a slow connection has them soonest
      Promise.all([audio.bytes.get(FILES[0]), after].map(x => Promise.resolve(x).catch(() => {}))).then(() => audio.load(Object.fromEntries(FILES.slice(1).map(url)), { early: true, alt })); for (const f of FILES) audio.whenLoaded(f).then(ok => { if (ok && started) S.scene(want, { force: true }); }); },
    // One part of the effects file.
    fx(name, { delay = 0, pan = 0, rate = 1, vol = 1, vary = VARY[name] || 0 } = {}) {
      const p = map.sfx[name]; if (!p || !audio.ready) return null;
      const now = audio.now + delay; if (now - (lastAt.get(name) ?? -1) < 0.04) return null; lastAt.set(name, now);      // never the same sound twice within 40 ms
      const r = rate * (1 + (random() * 2 - 1) * vary); return audio.play('sfx', { offset: p.at, dur: p.dur, delay, pan, rate: r, vol, bus: 'sfx', as: name });
    },
    // A controller audio cue: every listed cue it matches is played. `data.win` and `data.stake`, when given, are checked.
    cue(name, data = {}) {
      for (const c of cuesFor(name, data)) {
        if (CELEBRATES.has(c.id) && data.stake != null && data.win != null && data.win <= data.stake) { refused.push(c.id); continue; }
        S.run(c.id, data);
      }
    },
    // A cue by its id in the list (the page's own cues come this way).
    run(id, data = {}) { const p = PLAYS[id]; if (typeof p === 'string') S.fx(p); else if (p) p(S, data); },
    ui(id) { S.run(id); },
    // The loops. Day and night each have a bed and a theme; changing scene cross-fades over about a second.
    scene(to, { musicDelay = 0, force = false } = {}) {
      want = to; if (!audio.ready) return; started = true;
      if (scene === to && !force) return;
      const changed = scene !== to; scene = to; const a = 'amb_' + to, m = 'music_' + to;
      if (changed || !amb || amb.name !== a) { const next = audio.loop(a, { bus: 'ambience', start: map.loops[a].start, period: map.loops[a].period, fadeIn: 1.0 }); if (next) { if (amb) amb.stop(1.0); amb = next; } }
      if (changed || !music || music.name !== m) {
        clearTimeout(musicTimer); if (music && music.name !== m) { music.stop(0.6); music = null; }
        const go = () => { if (scene !== to || (music && music.name === m)) return; const next = audio.loop(m, { bus: 'music', start: map.loops[m].start, period: map.loops[m].period, fadeIn: 0.8 }); if (next) music = next; };
        if (musicDelay) musicTimer = setTimeout(go, musicDelay * 1000); else go();
      }
    },
    // The band stops (before the trumpet phrase that confirms a feature).
    hush() { clearTimeout(musicTimer); if (music) { music.stop(0.15); music = null; } },
    // Follow the picture when no cue said so (a round resumed after a reload, a result cut short).
    follow(night) { const to = night ? 'night' : 'day'; if (to !== want) S.scene(to); },
    duck(on) { audio.duck('music', on ? 0.5 : 1, 0.15); },                   // 0.5 is -6 dB
    setEnabled(on) { audio.setMuted(!on); if (on) S.load(); },
    setLevels({ music: m, effects: e }) { if (m != null) audio.setVolume('music', m); if (e != null) { audio.setVolume('sfx', e); audio.setVolume('ambience', e); } },
    // For tests.
    info() { return { ready: audio.ready, state: audio.ctx ? audio.ctx.state : 'none', muted: audio.muted, scene, want, amb: amb && amb.name, music: music && music.name, loaded: FILES.filter(f => audio.buffers.get(f)), failed: [...audio.failed], usedAlt: [...audio.usedAlt], refused: [...refused], settings: { ...audio.settings }, ducks: { ...audio.ducks }, latencyMs: audio.ctx ? Math.round(((audio.ctx.baseLatency || 0) + (audio.ctx.outputLatency || 0)) * 1000) : null, format, log: audio.log.slice(-300) }; },
  };
  audio.onUnlock.push(() => { started = true; S.scene(want, { force: true }); });
  return S;
}
export { BUS };
