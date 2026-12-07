// Chip Thief V2 - the bonus transitions as data (ANI-011, brief E12). Six transitions: MINI, MAJOR and GRAND
// activation, combined activation, Feeding Frenzy entrance and exit. Each states the feature and the rule that really
// applies, in words built from the model's numbers, and lists its beats in order. The controller plays them; a
// transition has no trigger of its own and nothing here can start one.
//
// PROPOSAL for the look and timing: these are designs and storyboards (art-src/v2/transitions/). The cinematic
// versions need the rigged gull, container animation and sound, none of which exist yet.
const NAME = { MINI: 'Midnight Raid', MAJOR: 'The Gull Gang', GRAND: 'The Big Heist' }, BOX = { MINI: 'crate', MAJOR: 'suitcase', GRAND: 'safe' }, ITEM = { MINI: 'fries', MAJOR: 'wallets', GRAND: 'rings' };
export const FEATURE_NAME = NAME;

// The rule of each feature, from the model's parameters. One or two short sentences a player can read in the time shown.
export function featureRule(type, P) {
  if (type === 'MINI') return 'Night falls. Far more fries, wallets and rings land on the reels.';
  if (type === 'MAJOR') return 'Two more gulls join. Three reels are covered on every free spin.';
  return `Every cash amount collected is multiplied, starting at ×${P.multStart}. Each ring collected adds 1, up to ×${P.multMax}.`;
}
export const entranceRule = P => `${P.fsStart} free spins at this stake. Fill a container during the round for ${P.fsAdd} more, up to ${P.fsMax} in all.`;
export const addedRule = (type, isNew, P, multAdded = 0) => (isNew ? `${NAME[type]} is now on. ` : '') + `${P.fsAdd} more free spins.` + (multAdded ? ` Multiplier +${multAdded}.` : '');
// The panel that opens a bought round (BUY-006): what is on, and that the round plays on containers of its own.
export const BUY_NAME = { standard: 'Standard round', super: 'Super round' };
// "2 fries, 1 wallet, 0 rings": what three containers hold, in words.
export const countWords = counts => counts.map((c, i) => `${c} ${['fries', c === 1 ? 'wallet' : 'wallets', c === 1 ? 'ring' : 'rings'][i]}`).join(', ');
export function boughtPanel(name, opened, counts, P) {
  return { title: `${BUY_NAME[name] || name} bought`, lines: [`${opened.map(t => NAME[t]).join(' + ')} on from the first spin.`, entranceRule(P),
    `This round has its own containers (${countWords(counts)}). Yours are kept and return after it.`] };
}
export function exitText({ total, stake, capped, money }) {
  const line = total > stake ? `You won ${money(total)}.` : total > 0 ? `${money(total)} returned.` : 'No win this time.';
  return { title: 'Feeding Frenzy is over', line: line + (capped ? ' That is the maximum win.' : ''), celebrate: total > stake };
}

// Which of the six transitions a moment calls for.
export function kindFor(opened) { return opened.length > 1 ? 'combined' : { MINI: 'mini', MAJOR: 'major', GRAND: 'grand' }[opened[0]]; }

// Beats: [starts at ms, lasts ms, layer, what happens]. Layers: container, panel, environment, gulls, strip, audio.
// Reading time is about 1.2 seconds a line of rule text; nothing is held longer than its text needs.
const ACT = (type, t0 = 0) => [
  [t0, 450, 'container', `the ${BOX[type]} shows its fifth marker lit, then opens (its own "open" picture; the animated opening is ANI-005)`],
  [t0 + 100, 300, 'audio', 'container-open, then feature-start'],
  [t0 + 300, 2100, 'panel', `title "${NAME[type]}", one line under it: the rule`],
  [t0 + 300, 2100, 'gulls', type === 'MAJOR' ? 'two more gulls fly in from the sides and land on the rail (ANI-006)' : type === 'GRAND' ? 'the gull lowers his sunglasses at the safe; the tooth glints once' : 'the gull looks up at the sky going dark'],
];
export const TRANSITIONS = {
  mini: { title: 'MINI activation', trigger: 'roundStart with only the crate open', ms: 2400, beats: () => ACT('MINI'), reduced: 'the crate changes to open and the panel appears; no movement' },
  major: { title: 'MAJOR activation', trigger: 'roundStart with only the suitcase open', ms: 2400, beats: () => ACT('MAJOR'), reduced: 'the suitcase changes to open, the panel appears, the two gulls are simply present' },
  grand: { title: 'GRAND activation', trigger: 'roundStart with only the safe open', ms: 2400, beats: () => ACT('GRAND'), reduced: 'the safe changes to open and the panel appears; no glint' },
  combined: { title: 'Combined features', trigger: 'roundStart with two or three containers open', ms: null,
    beats: opened => [...opened.flatMap((t, i) => ACT(t, i * 1300).slice(0, 2)), [300, opened.length * 1300 + 900, 'panel', 'title "Feeding Frenzy", then one line for each feature that is on, added one at a time, then "All on together."'], [opened.length * 1300, 900, 'gulls', 'as for each feature that is on']],
    msFor: opened => opened.length * 1300 + 1200, reduced: 'all open containers change at once and the panel lists every feature' },
  entrance: { title: 'Feeding Frenzy entrance', trigger: 'straight after the activation, in every round', ms: 2000,
    beats: () => [[0, 1200, 'environment', 'day fades to night: the same scene, moon where the sun was (cross-fade of the two layer sets)'], [0, 1200, 'audio', 'ambience and music change to night'], [200, 1800, 'panel', 'title "Feeding Frenzy", one line: the free spins and how more are added'], [1200, 800, 'strip', 'the feature strip changes to FEEDING FRENZY with spins left, features on and the multiplier']],
    reduced: 'the scene changes at once; the panel is shown for the same time' },
  exit: { title: 'Feeding Frenzy exit', trigger: 'roundEnd', ms: 1800,
    beats: () => [[0, 1200, 'environment', 'night fades to day'], [0, 600, 'gulls', 'extra gulls take off and leave; he settles'], [0, 1800, 'panel', 'title "Feeding Frenzy is over", one line: the total, in plain words when it is at or below the stake'], [0, 400, 'audio', 'feature-end; round-total only when the total is above the stake'], [1200, 600, 'container', 'opened containers show the count the engine reports'], [1200, 600, 'strip', 'the feature strip returns to BASE GAME']],
    reduced: 'the scene changes at once; the panel is shown for the same time' },
};
// A bought round opening is not one of the six either: it stands in for the activation, and its panel also states the free spins (BUY-006).
export const BOUGHT = { title: 'A bought round opens', trigger: 'roundStart of a bought round (no base spin before it)', ms: 3600, hold: 600,
    beats: () => [[0, 600, 'environment', 'day fades to night'], [0, 450, 'container', "the containers change to the round's own: open for each feature that is on, the round's own counts on the others"], [100, 300, 'audio', 'container-open, then feature-start'], [300, 3900, 'panel', 'title "<name> round bought", three lines: the features on, the free spins, the round\'s own containers']],
    reduced: 'the scene and containers change at once; the panel is shown for the same time' };
// A container filling during the round is not one of the six: it reuses its activation, shortened.
export const ADDED = { title: 'A container fills during the round', trigger: 'spinEnd with a container added', ms: 1100, beats: type => [[0, 400, 'container', `the ${BOX[type]} opens`], [0, 300, 'audio', 'feature-add'], [100, 1000, 'panel', `title "${type} is full", one line: the feature if it is new, and the spins added`]] };

// Everything the panels of one round start would say, in order. Used by the page and by the storyboards.
export function startPanels(opened, P) {
  const kind = kindFor(opened), act = kind === 'combined' ? { title: 'Feeding Frenzy', lines: [...opened.map(t => `${NAME[t]}: ${featureRule(t, P)}`), 'All on together.'] } : { title: NAME[opened[0]], lines: [featureRule(opened[0], P)] };
  return { kind, activation: act, entrance: { title: 'Feeding Frenzy', lines: [entranceRule(P)] }, ms: (kind === 'combined' ? TRANSITIONS.combined.msFor(opened) : TRANSITIONS[kind].ms) + TRANSITIONS.entrance.ms };
}
export { BOX, ITEM };
