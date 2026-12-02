// Chip Thief V2 - audio direction and cue list as data (AUD-001). The sounds are made in-house by tools/make_audio_v2.py
// (decision D-009, 2026-12-02: synthesis and the studio's CC0 samples) and played by sound.js. The `sound` column is the
// brief each one was made to; a composer, a sound designer or a licensed library could replace any of them against it. UI_UX_SPECIFICATION section 10 is generated from it by tools/audio_cues_doc.mjs.
//
// First version, not approved: nobody has listened to the result. The studio's tools measure sound; they cannot hear it.
export const IDENTITY = {
  pitch: 'A small seaside jazz band, played with a straight face, for a thief who thinks he is in a heist film.',
  day: 'Light, dry and unhurried: upright bass, brushed snare, vibraphone, a muted trumpet for the gull. Major key, around 96 beats a minute, no vocals. It should sit under the game, not perform over it.',
  night: 'The same band after closing time: slower (around 80), minor, bass and brushes forward, vibraphone with tremolo, the trumpet lower and closer. Tension, never alarm.',
  ambience: 'Real sea wash on shingle, a light wind, rigging tapping on masts, distant gulls that are clearly not him. At night the wash is closer and the gulls stop.',
  effects: 'Short, dry and physical: wood, paper, leather, coin, glass. Each of the three loot types has its own material so it can be told apart with eyes shut. Nothing synthetic or arcade-like.',
  rules: [
    'Nothing celebrates a result at or below the stake: no fanfare, no rising tone, no coin shower (RTS 14F). The win cues below start above the stake.',
    'No sound suggests a win that did not happen: no anticipation riser, no "nearly" sting when a container is one short.',
    'A sound belongs to what is on screen at that moment and is started by the same controller event.',
    'Music lowers by about 6 dB under a rule or result panel and returns after it.',
    'Loudness: programme between -24 and -17 LUFS integrated measured at the output during play, each effect peaking no higher than -6 dBFS in its file, no win cue more than 6 LU louder than a reel stop (momentary loudness), the output never above -1 dBFS.',
    'One mute control for everything, plus separate music and effects levels. Sound starts only after the player first touches the page (browser rule), and stops when the page is hidden.',
  ],
};
export const CATEGORIES = ['Seaside ambience', 'Background music', 'Reel movement', 'Reel stop', 'Character wing movement', 'Character landing', 'Item pickup', 'Fries collection', 'Wallet collection', 'Diamond collection',
  'Container opening', 'Confirmed bonus activation', 'Free-spins environment', 'UI interactions', 'Appropriate payout notification', 'Bonus exit'];
const C = CATEGORIES;

// from: 'controller' = started by a controller audio cue of that name (with `when` matching its data); 'page' = started
// by the page itself (state or a control). bus: ambience | music | effects | ui. celebrates: true for cues that mark a win.
export const CUES = [
  { id: 'amb-day', cat: C[0], from: 'page', when: 'in the base game, from the first touch', bus: 'ambience', loop: true, sound: 'Sea wash on shingle, light wind, rigging, far gulls' },
  { id: 'music-day', cat: C[1], from: 'page', when: 'in the base game', bus: 'music', loop: true, sound: 'Day theme: bass, brushes, vibraphone, muted trumpet. Loop of 60 to 90 seconds with no obvious seam' },
  { id: 'music-night', cat: C[1], from: 'controller', cue: 'ambience', data: { to: 'night' }, when: 'Feeding Frenzy', bus: 'music', loop: true, sound: 'Night theme: the same tune, slower and minor' },
  { id: 'reels', cat: C[2], from: 'controller', cue: 'reels', when: 'a board drops in', bus: 'effects', sound: 'A soft wooden shuffle, like slats sliding in a frame; under half a second' },
  { id: 'remove', cat: C[2], from: 'controller', cue: 'remove', when: 'winning symbols leave', bus: 'effects', sound: 'A light paper flick' },
  { id: 'land', cat: C[2], from: 'controller', cue: 'land', when: 'symbols have fallen into place', bus: 'effects', sound: 'A soft settle of wooden tiles' },
  { id: 'reel-stop', cat: C[3], from: 'controller', cue: 'reel-stop', when: 'each of the five columns lands', bus: 'effects', sound: 'A single wooden knock; five in a row rising very slightly in pitch, the same every time' },
  { id: 'reels-stop', cat: C[3], from: 'controller', cue: 'reels-stop', when: 'the board has settled', bus: 'effects', sound: 'Nothing, or the faintest frame creak: it marks the moment, it is not a result' },
  { id: 'wing', cat: C[4], from: 'controller', cue: 'wing', when: 'a gull takes off for an item', bus: 'effects', sound: 'Three quick feathered wing beats, close and dry' },
  { id: 'gull-land', cat: C[5], from: 'controller', cue: 'gull-land', when: 'a gull is back on the rail', bus: 'effects', sound: 'Two webbed feet on painted wood and a small feather settle' },
  { id: 'pick-up', cat: C[6], from: 'controller', cue: 'pick-up', when: 'the item is taken from the reel', bus: 'effects', sound: 'A quick snatch: beak click and a short whoosh' },
  { id: 'deposit-fries', cat: C[7], from: 'controller', cue: 'deposit', data: { type: 'MINI' }, when: 'fries go into the crate', bus: 'effects', sound: 'Paper carton onto wood, a rustle of chips' },
  { id: 'deposit-wallet', cat: C[8], from: 'controller', cue: 'deposit', data: { type: 'MAJOR' }, when: 'a wallet goes into the suitcase', bus: 'effects', sound: 'Leather slap, a muffled jingle of coins' },
  { id: 'deposit-ring', cat: C[9], from: 'controller', cue: 'deposit', data: { type: 'GRAND' }, when: 'a ring goes into the safe', bus: 'effects', sound: 'A small bright metal ring on steel, one clean glass-like note' },
  { id: 'container-open', cat: C[10], from: 'controller', cue: 'container-open', when: 'a full container opens', bus: 'effects', sound: 'Its own material: crate lid creak, suitcase clasps, safe handle and bolt. One version each' },
  { id: 'feature-start', cat: C[11], from: 'controller', cue: 'feature-start', when: 'Feeding Frenzy is confirmed (the container is full and the result says so)', bus: 'effects', sound: 'The band stops, one muted trumpet phrase, then the night theme comes in. Played only once the round is certain' },
  { id: 'feature-add', cat: C[11], from: 'controller', cue: 'feature-add', when: 'a container fills during the round', bus: 'effects', sound: 'A shorter answer to the trumpet phrase' },
  { id: 'amb-night', cat: C[12], from: 'controller', cue: 'ambience', data: { to: 'night' }, when: 'Feeding Frenzy', bus: 'ambience', loop: true, sound: 'Closer sea wash, no gulls, a mooring rope creaking, a far harbour bell now and then' },
  { id: 'ui-tap', cat: C[13], from: 'page', when: 'Spin is pressed and accepted', bus: 'ui', sound: 'A soft wooden button press' },
  { id: 'ui-stake', cat: C[13], from: 'page', when: 'the stake goes up or down', bus: 'ui', sound: 'One neutral tick, the same for up and down: nothing that rewards raising the stake' },
  { id: 'ui-panel', cat: C[13], from: 'page', when: 'the rules or the settings open or close', bus: 'ui', sound: 'Paper turning' },
  { id: 'ui-refused', cat: C[13], from: 'page', when: 'a spin is refused or the server cannot be reached', bus: 'ui', sound: 'A low, short, plain tone: informative, not alarming' },
  { id: 'win-small', cat: C[14], from: 'controller', cue: 'win', data: { tier: 'small' }, when: 'shown winnings pass the stake, up to 5 times the stake (by a symbol win or by loot the gull collects)', bus: 'effects', celebrates: true, sound: 'Two vibraphone notes' },
  { id: 'win-medium', cat: C[14], from: 'controller', cue: 'win', data: { tier: 'medium' }, when: 'shown winnings from 5 up to 20 times the stake', bus: 'effects', celebrates: true, sound: 'A four-note vibraphone figure with brushes' },
  { id: 'win-large', cat: C[14], from: 'controller', cue: 'win', data: { tier: 'large' }, when: 'shown winnings of 20 times the stake or more', bus: 'effects', celebrates: true, sound: 'A short band flourish with the trumpet, under three seconds' },
  { id: 'round-total', cat: C[14], from: 'controller', cue: 'round-total', when: 'the round summary shows a total above the stake', bus: 'effects', celebrates: true, sound: 'The band resolves the night theme on a major chord' },
  { id: 'feature-end', cat: C[15], from: 'controller', cue: 'feature-end', when: 'Feeding Frenzy is over', bus: 'effects', sound: 'The night theme winds down on the bass alone. The same at every size of result' },
  { id: 'amb-return', cat: C[15], from: 'controller', cue: 'ambience', data: { to: 'day' }, when: 'the scene returns to day', bus: 'ambience', sound: 'Cross-fade back to the day ambience and theme over about a second' },
];
export const TIERS = [['large', 20], ['medium', 5], ['small', 1]];      // win cue tier: shown winnings as a multiple of the stake, strictly above the lowest
export const tierOf = (win, stake) => { for (const [name, x] of TIERS) if (name === 'small' ? win > stake * x : win >= stake * x) return name; return null; };
// The cues a controller event starts.
export const cuesFor = (cue, data = {}) => CUES.filter(c => c.from === 'controller' && c.cue === cue && Object.entries(c.data || {}).every(([k, v]) => data[k] === v));
