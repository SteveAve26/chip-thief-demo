// Chip Thief V2 - the gull's animation state machine as data (ANI-001). No rendering code here: the controller
// (ANI-009) and the character driver (ANI-002 to ANI-004) read this table. docs/v2/ANIMATION_SPECIFICATION.md
// section 10 is generated from it by tools/gull_states_doc.mjs, so the two cannot drift apart.
//
// Two models (decision D-022): P = perched (wings folded, cannot open), F = flying (wings spread, cannot fold).
// The swap happens inside `takeoff` and `land`, hidden by the crouch and the flare.
//
// proof: 'browser' seen working in prototype/gull.html; 'render' seen in Cycles poses only; 'none' not built yet.

export const MODELS = {
  P: { file: 'studio/library/characters/chip-gull-v3/gull.glb', bones: ['root', 'body', 'neck', 'head', 'jaw', 'tail', 'wing_a1', 'wing_a2', 'wing_b1', 'wing_b2', 'leg_a', 'leg_b', 'glasses', 'tooth'] },
  F: { file: 'studio/library/characters/chip-gull-v3/gull_flying.glb', bones: ['root', 'body', 'head', 'tail', 'wing_a1', 'wing_a2', 'wing_b1', 'wing_b2', 'leg_a', 'leg_b', 'glasses', 'tooth'], scale: 2.5 },
};

// Where carried items attach. Each is a named point fixed to a bone; the item is parented to it, so it cannot float
// or lag. `in` says which model has the point. The points are added to the exported models in ANI-004; until then
// the positions are the rule in `at`, not measured numbers.
export const ATTACH = {
  beak: { bone: 'head', in: ['P', 'F'], at: 'tip of the lower beak, on the centre line', carries: ['FRY', 'RNG'], note: 'fries carton hangs by its rim; the ring box is held by its lid edge' },
  claw_a: { bone: 'leg_a', in: ['F'], at: 'end of the leg bone, between the toes', carries: ['WAL'], note: 'wallet held flat under the body by both feet; claw_a carries it, claw_b follows it' },
  claw_b: { bone: 'leg_b', in: ['F'], at: 'end of the leg bone, between the toes', carries: [], note: 'second contact for the wallet so it does not swing' },
};

// Body states. One is active at a time. `next` lists every state that may follow. `cut` is the state shown if the
// clip is interrupted (skip, reload, tab hidden): the gull is placed there at once; money and counts never depend on it.
// `event` is the game event that starts the state (null = started by the idle scheduler or follows automatically).
export const STATES = {
  // ---- perch (model P)
  perch_idle:   { group: 'perch', model: 'P', loop: true, bones: ['body', 'neck', 'tail'], how: 'slow body rise and fall (breathing) with a small tail counter-move', event: null, next: ['head_move', 'look_reels', 'look_player', 'glasses_adjust', 'smirk', 'ruffle', 'hop', 'walk', 'takeoff_prep', 'bonus_confirm', 'bonus_enter'], cut: 'perch_idle', proof: 'none', note: 'the pose is in the browser proof; the breathing motion is not built' },
  head_move:    { group: 'perch', model: 'P', bones: ['neck', 'head'], how: 'small turns and tilts chosen at random, eased, returning to rest', event: null, next: ['perch_idle'], cut: 'perch_idle', proof: 'browser' },
  look_reels:   { group: 'perch', model: 'P', bones: ['neck', 'head'], how: 'head turns down towards the reel he covers; held while reels move', event: 'spin starts', next: ['perch_idle', 'takeoff_prep'], cut: 'perch_idle', proof: 'browser' },
  look_player:  { group: 'perch', model: 'P', bones: ['neck', 'head'], how: 'head turns to face out of the screen', event: null, next: ['perch_idle', 'glasses_adjust', 'smirk'], cut: 'perch_idle', proof: 'browser' },
  glasses_adjust: { group: 'perch', model: 'P', bones: ['head', 'glasses'], how: 'a short nod slides the sunglasses down the beak, eyes look over them, a second nod pushes them back (the wing cannot reach: D-022)', event: null, next: ['perch_idle', 'smirk'], cut: 'perch_idle', proof: 'browser' },
  smirk:        { group: 'perch', model: 'P', bones: ['head', 'jaw', 'tooth'], how: 'head tilts, beak opens slightly on one side, the gold tooth shows; the glint overlay plays once', event: 'a win above the stake has been shown', next: ['perch_idle'], cut: 'perch_idle', proof: 'browser', note: 'the tooth appearing is proven in the browser; the beak opening is not. Never after a result at or below the stake (RTS 14F) and never at a collectible that was not collected' },
  ruffle:       { extra: true, group: 'perch', model: 'P', bones: ['root', 'body', 'neck', 'wing_a1', 'wing_b1', 'tail'], how: 'puffs up, lifts the wings off his sides, shakes and settles (trial look only: the folded wings of the first model cannot lift)', event: null, next: ['perch_idle'], cut: 'perch_idle', proof: 'browser' },
  hop:          { group: 'ground', model: 'P', bones: ['root', 'body', 'leg_a', 'leg_b'], how: 'crouch, short arc to the next perch position, settle; used when the covered reel is the neighbouring one', event: 'covered reel changes by one', next: ['perch_idle'], cut: 'perch_idle', proof: 'browser' },
  walk:         { group: 'ground', model: 'P', bones: ['root', 'body', 'leg_a', 'leg_b', 'head'], how: 'alternate leg steps with a head bob along the top of the frame', event: null, next: ['perch_idle'], cut: 'perch_idle', proof: 'browser', note: 'the generated legs are short and stiff; if a walk does not look right in ANI-002 the hop replaces it and this is recorded' },
  // ---- flight (model F, except the two ends)
  takeoff_prep: { group: 'flight', model: 'P', bones: ['body', 'neck', 'leg_a', 'leg_b'], how: 'crouch and lean towards the target', event: 'a collection or a move of more than one reel is due', next: ['takeoff'], cut: 'perch_idle', proof: 'browser' },
  takeoff:      { group: 'flight', model: 'P>F', bones: ['root', 'wing_a1', 'wing_b1'], how: 'at the bottom of the crouch the flying model replaces the perched one at the same head and body size, wings already on the down-stroke', event: null, next: ['flap'], cut: 'perch_idle', proof: 'browser' },
  flap:         { group: 'flight', model: 'F', loop: true, bones: ['wing_a1', 'wing_a2', 'wing_b1', 'wing_b2', 'body', 'tail'], how: 'wing beat with the outer wing trailing the inner, body rising on the down-stroke', event: null, next: ['glide', 'turn', 'swoop', 'deposit', 'land', 'group_fly'], cut: 'perch_idle', proof: 'browser', note: 'the outer wing does not bend at the wrist in the browser yet' },
  glide:        { group: 'flight', model: 'F', loop: true, bones: ['wing_a2', 'wing_b2', 'tail'], how: 'wings held slightly raised, small tip and tail corrections', event: null, next: ['flap', 'turn', 'swoop', 'land'], cut: 'perch_idle', proof: 'render' },
  turn:         { group: 'flight', model: 'F', bones: ['root', 'body', 'head', 'tail'], how: 'bank into the turn, head leads, tail fans', event: null, next: ['flap', 'glide', 'swoop'], cut: 'perch_idle', proof: 'render' },
  swoop:        { group: 'flight', model: 'F', bones: ['root', 'wing_a1', 'wing_b1', 'leg_a', 'leg_b', 'head'], how: 'wings half drawn in, dive along a curve to the item, legs or beak forward', event: null, next: ['pick_fries', 'pick_wallet', 'pick_ring'], cut: 'perch_idle', proof: 'render' },
  land:         { group: 'flight', model: 'F>P', bones: ['root', 'wing_a1', 'wing_b1', 'leg_a', 'leg_b'], how: 'flare with wings up and legs forward, touch down, the perched model replaces the flying one as the wings come down', event: null, next: ['perch_idle'], cut: 'perch_idle', proof: 'browser' },
  // ---- collection (model F). The item leaves the reel when the pick-up reaches its contact frame, and the
  // container's count changes when `deposit` reaches its release frame; both show values the engine already decided.
  pick_fries:   { group: 'collection', model: 'F', bones: ['head', 'body'], how: 'bottom of the swoop: beak takes the carton by its rim', attach: 'beak', item: 'FRY', event: null, next: ['flap'], cut: 'perch_idle', proof: 'none' },
  pick_wallet:  { group: 'collection', model: 'F', bones: ['leg_a', 'leg_b', 'body'], how: 'bottom of the swoop: both feet close on the wallet', attach: 'claw_a', item: 'WAL', event: null, next: ['flap'], cut: 'perch_idle', proof: 'none' },
  pick_ring:    { group: 'collection', model: 'F', bones: ['head', 'body'], how: 'bottom of the swoop: beak takes the ring box by its lid', attach: 'beak', item: 'RNG', event: null, next: ['flap'], cut: 'perch_idle', proof: 'none' },
  deposit:      { group: 'collection', model: 'F', bones: ['root', 'head', 'leg_a', 'leg_b'], how: 'slows over the container, releases the item into it, lifts away', event: null, next: ['flap', 'swoop', 'land'], cut: 'perch_idle', proof: 'none' },
  // ---- feature
  bonus_confirm: { group: 'feature', model: 'P', bones: ['head', 'neck', 'glasses', 'tooth'], how: 'head snaps up to the full container, sunglasses drop, tooth glint', event: 'the engine reports a container full (round opened)', next: ['bonus_enter'], cut: 'perch_idle', proof: 'none', note: 'plays only after the result says the round is on; there is no teasing version' },
  bonus_enter:  { group: 'feature', model: 'P', bones: ['root', 'body', 'head'], how: 'holds a proud pose while the scene changes to night; in The Gull Gang he looks up for the others', event: 'round start is shown', next: ['perch_idle', 'gang_arrive'], cut: 'perch_idle', proof: 'none' },
  gang_arrive:  { group: 'feature', model: 'F', bones: ['root', 'wing_a1', 'wing_b1'], how: 'two more gulls (the same models with small colour differences) fly in from the sides and land on their reels', event: 'The Gull Gang is active', next: ['perch_idle', 'group_fly'], cut: 'perch_idle', proof: 'none' },
  group_fly:    { group: 'feature', model: 'F', loop: true, bones: ['root', 'wing_a1', 'wing_a2', 'wing_b1', 'wing_b2'], how: 'the three fly their own paths with beats out of step; paths are planned so they do not cross at the same moment', event: null, next: ['flap', 'land'], cut: 'perch_idle', proof: 'none' },
  bonus_exit:   { group: 'feature', model: 'P', bones: ['root', 'body', 'head'], how: 'extra gulls take off and leave, he settles, the scene returns to day', event: 'round end is shown', next: ['perch_idle'], cut: 'perch_idle', proof: 'none' },
};
STATES.perch_idle.next.push('bonus_exit');

// Overlays run on top of a body state and never block it.
export const OVERLAYS = {
  breathing:  { on: ['perch'], how: 'part of perch_idle; continues under every perch state at reduced size', proof: 'none' },
  blink:      { on: ['perch', 'ground', 'flight', 'collection', 'feature'], how: 'eyes-closed texture for about 120 ms, every 2 to 6 seconds, never during the swap', proof: 'browser', note: 'not yet checked on the flying model in the browser' },
  tooth_glint: { on: ['perch', 'feature'], how: 'a short star highlight on the tooth (effect, not a bone), once per smirk', proof: 'none' },
  carry:      { on: ['flight', 'collection'], how: 'the item stays parented to its attachment point from pick-up contact to deposit release; with the wallet the legs stay closed', proof: 'none' },
  return_to_perch: { on: ['flight'], how: 'not a clip: the path from the last deposit back to the perch position, flown with flap, glide and land', proof: 'browser' },
};

// The brief's 29 animations (section 13), each mapped to what delivers it.
export const REQUIRED = [
  ['Idle perch', 'state:perch_idle'], ['Breathing', 'overlay:breathing'], ['Blinking', 'overlay:blink'], ['Head movement', 'state:head_move'],
  ['Looking towards reels', 'state:look_reels'], ['Looking towards player', 'state:look_player'], ['Adjusting sunglasses', 'state:glasses_adjust'],
  ['Confident smirk', 'state:smirk'], ['Golden tooth glint', 'overlay:tooth_glint'], ['Walking', 'state:walk'], ['Small hop', 'state:hop'],
  ['Takeoff preparation', 'state:takeoff_prep'], ['Takeoff', 'state:takeoff'], ['Wing flapping', 'state:flap'], ['Gliding', 'state:glide'],
  ['Turning in flight', 'state:turn'], ['Swooping down', 'state:swoop'], ['Picking up fries', 'state:pick_fries'], ['Picking up wallet', 'state:pick_wallet'],
  ['Picking up diamond ring', 'state:pick_ring'], ['Carrying each collectible', 'overlay:carry'], ['Depositing each collectible', 'state:deposit'],
  ['Landing', 'state:land'], ['Returning to perch', 'overlay:return_to_perch'], ['Confirmed bonus activation', 'state:bonus_confirm'],
  ['Additional gull arrival', 'state:gang_arrive'], ['Group flying', 'state:group_fly'], ['Bonus entrance', 'state:bonus_enter'], ['Bonus exit', 'state:bonus_exit'],
];

export const canGo = (from, to) => !!STATES[from] && STATES[from].next.includes(to);
// Shortest list of states from one to another, or null. Used by the controller to reach a state without a jump.
export function route(from, to) {
  const seen = new Map([[from, null]]), q = [from];
  while (q.length) {
    const s = q.shift(); if (s === to) { const out = []; for (let x = to; x !== null; x = seen.get(x)) out.unshift(x); return out; }
    for (const n of STATES[s].next) if (!seen.has(n)) { seen.set(n, s); q.push(n); }
  }
  return null;
}
