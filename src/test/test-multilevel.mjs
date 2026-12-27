// test-multilevel.mjs — D6 multi-level engine tests: the levels map resolves
// per current episode, turn choice runs the script as a cycle (every turn
// presents once per cycle, urgency reorders within it), the quest stages
// move objects visibly, waiting is a first-class move, and the inventory
// frame exposes character items. Synthetic minimal universe; no bundled
// content required.

import { getProps, Handlers, generateCards, chooseLevelTurn, countDueCardsInEpisode, episodeTags, turnTagUrgency, pickDirectDueCardForTag } from '../controller/controller.js';

let passed = 0, failed = 0;
const ok = (name, cond) => { if (cond) { passed++; } else { failed++; console.log('FAIL:', name); } };

const DAY = 21000;
const vocabItems = [
  { id: 'v1', thai: 'อ', english: 'a' },
  { id: 'v2', thai: 'บ', english: 'b' },
  { id: 'v3', thai: 'ค', english: 'c' },
  { id: 'v4', thai: 'ด', english: 'd' },
];
const mkCards = () => generateCards(vocabItems);
const tags = { tag_a: ['v1'], tag_b: ['v2'], tag_c: ['v3'], tag_d: ['v4'] };
const tagMeta = { tag_a: { name: 'A' }, tag_b: { name: 'B' }, tag_c: { name: 'C' }, tag_d: { name: 'D' } };
const characters = {
  char_lek: { id: 'char_lek', name: 'Lek' },
  char_noia: { id: 'char_noia', name: 'Noia', inventory: ['obj_bag'] },
};
const places = { place_market: { id: 'place_market', name: 'Market' } };
// D6 quest-shaped synthetic level: cast of one, obj_X + obj_Y in the scene,
// three stages (A grants X, B hands X to the FRC, C is turn-gated on Y).
const mkObjects = () => ({
  obj_bag: { id: 'obj_bag', name: 'Shoulder bag', description: 'Canvas, patched twice.' },
  obj_lamp: { id: 'obj_lamp', name: 'Stall lamp', description: 'Warm, moths included.' },
  obj_key: { id: 'obj_key', name: 'Brass key', description: 'Opens the shutter.' },
});
const mkQuest = (id) => ({
  statement: 'Close the stall, keep the night.',
  stages: [
    { id: `${id}_a`, objective: 'Ask about the bag', item: 'obj_key', target: 'char_noia', gateTurns: false,
      clues: ['c1 item', 'c2 target'], actions: { give: 'g', keep: 'k', work: 'w' },
      speaker: 'char_noia', line: 'la', bubble: 'ba', afterLine: 'aa',
      world: { addToLek: ['obj_bag'], hideSceneObjects: ['obj_bag'], setObjectDesc: { obj_bag: 'Carried now.' } } },
    { id: `${id}_b`, objective: 'Hand over the bag', item: 'obj_bag', target: 'char_noia', gateTurns: false,
      clues: ['c3 item', 'c4 target'], actions: { give: 'g', keep: 'k', work: 'w' },
      speaker: 'char_noia', line: 'lb', bubble: 'bb', afterLine: 'ab',
      world: { removeFromLek: ['obj_bag'], giveCharObject: { char_noia: 'obj_bag' } } },
    { id: `${id}_c`, objective: 'Light the lamp last', item: 'obj_key', target: 'obj_lamp', gateTurns: true,
      clues: ['c5 item', 'c6 target'], actions: { give: 'g', keep: 'k', work: 'w' },
      speaker: null, line: 'lc', bubble: 'bc', afterLine: 'ac', world: {} },
  ],
});
const mkLevel = (id, tagList) => ({
  id,
  title: 'Level ' + id,
  location: 'place_market',
  frc: 'char_noia',
  cast: ['char_noia'],
  reward: 'obj_key',
  objects: mkObjects(),
  opening: [{ character: null, place: 'place_market', dialogue: 'Night.' }],
  turns: tagList.map((tag, i) => ({
    id: `${id}_turn_${i}`, speaker: 'char_noia', tag,
    stage_directions: ['She acts.'], dialogue: `Turn ${i} about ${tag}.`,
    uses: 'obj_bag', target: { type: 'object', id: 'obj_bag' },
  })),
  turnResults: {},
  finale: [],
  lekInventory: ['obj_key'],
  sceneObjects: ['obj_bag', 'obj_lamp'],
  quest: mkQuest(id),
  frcGoal: { who: 'char_noia', objective: 'Wants the shutter down', needsStages: [`${id}_a`, `${id}_b`], turn: `${id}_turn_1`, rewardObject: 'obj_lamp', line: 'goal line', rewardBubble: 'goal bubble' },
});
const lvlA = mkLevel('lvl_a', ['tag_a', 'tag_b']);
const lvlB = mkLevel('lvl_b', ['tag_c', 'tag_d']);
const levels = { lvl_a: lvlA, lvl_b: lvlB };
const episodes = [
  { id: 'lvl_a', title: 'A', level: 'lvl_a', acts: [] },
  { id: 'lvl_b', title: 'B', level: 'lvl_b', acts: [] },
];
const env = {
  content: { pageTitles: [], vocabItems, tags, characters, places, tagMeta, episodes, levels },
  time: { getTimestamp: () => DAY * 86400000, getDayStart: () => DAY * 86400000, getDaysSinceEpoch: () => DAY },
  downloadFile: () => {}, checkForUpdates: () => {}, loadContent: () => vocabItems, saveContent: () => {}, speakThai: () => {},
};
const mkState = (over = {}) => ({
  currentView: 'level', currentEpisodeId: 'lvl_a',
  vocabItems, cards: mkCards(), characters, places, tags, tagMeta, episodes, levels,
  cardStats: {}, againQueue: [], lastQuizCardIds: [],
  episodePlays: {}, episodesPlayedToday: [], episodesPlayedTodayDay: DAY,
  lvlTurnsUsed: [],
  ...over,
});

// 1. getLevel resolves by current episode
let st = mkState();
let props = getProps(st, env);
ok('level A title shows', props.level && props.level.title === 'Level lvl_a');
st = mkState({ currentEpisodeId: 'lvl_b' });
props = getProps(st, env);
ok('level B resolves per episode', props.level && props.level.title === 'Level lvl_b');

// 2. urgency scoring: again card beats due beats new
st = mkState({
  currentEpisodeId: 'lvl_b',
  cardStats: {
    'card-v2-eng-thai': { repetitions: 2, interval: 10, ef: 2.4, lastReviewed: DAY - 10, failedToday: false }, // due in tag_b
    'card-v3-eng-thai': { repetitions: 2, interval: 10, ef: 2.4, lastReviewed: DAY - 3, failedToday: false }, // not due (tag_c)
    'card-v4-thai-eng': { repetitions: 2, interval: 1, ef: 2.0, lastReviewed: DAY, failedToday: false }, // studied, in again queue
  },
  againQueue: ['card-v4-thai-eng'], // again card in tag_d
});
ok('urgency: tag_d (again) > others', turnTagUrgency(st, env, 'tag_d') > turnTagUrgency(st, env, 'tag_b'));
ok('urgency: tag_b (due) > tag_c (none)', turnTagUrgency(st, env, 'tag_b') > turnTagUrgency(st, env, 'tag_c'));
const pick = chooseLevelTurn({ ...st, lvlTurnIndex: 0 }, env);
ok('turn choice picks the again-tag turn', pick.turn && pick.turn.tag === 'tag_d');

// 3. due-first selection: a hot tag stays eligible (repeats allowed) until its due vocab is cleared
{
  const hot = mkState({
    currentEpisodeId: 'lvl_b',
    cardStats: {
      'card-v4-eng-thai': { repetitions: 2, interval: 10, ef: 2.4, lastReviewed: DAY - 10, failedToday: false }, // due in tag_d
    },
  });
  const seen = [];
  let s = { ...hot, lvlTurnIndex: 0, lvlTurnsUsed: [] };
  for (let i = 0; i < 2; i++) {
    const p = chooseLevelTurn(s, env);
    seen.push(p.turn);
    s = { ...s, lvlTurnIndex: p.nextIndex, lvlTurnsUsed: [...(s.lvlTurnsUsed || []), p.turn.id] };
  }
  ok('due-first: chooser repeats the hot due action rather than abandoning its tag', seen[0].tag === 'tag_d' && seen[1].tag === 'tag_d');
  // Once the due card is rated (not due anymore), the hot tag is no longer forced.
  const cleared = { ...s, cardStats: { ...s.cardStats, 'card-v4-eng-thai': { repetitions: 3, interval: 4, ef: 2.4, lastReviewed: DAY, failedToday: false } } };
  ok('due-first: cleared due card releases direct-due lock on that tag', pickDirectDueCardForTag(cleared, env, 'tag_d') === null);
}

// 4. episode coverage counted from level turns
ok('episodeTags via turns', JSON.stringify(episodeTags(episodes[1], st)) === JSON.stringify(['tag_c', 'tag_d']));
ok('due count via turns (tag_b due =1)', countDueCardsInEpisode(episodes[0], st, env) === 1);
ok('due count lvl_b (again card =1)', countDueCardsInEpisode(episodes[1], st, env) === 1);

// 5. cast: only declared cast appears as scene cards; obj_Y is turn-gated
st = mkState({ lvlPhase: 'playerMove', lvlSelectedScene: null, lvlSelectedItem: null });
props = getProps(st, env);
const sceneIds = props.level.move.sceneCards.map((c) => c.id);
ok('cast-limited scene cards', sceneIds.includes('char_noia') && !sceneIds.includes('char_lek'));
ok('obj_X in the scene, obj_Y gated out before the rounds', sceneIds.includes('obj_bag') && !sceneIds.includes('obj_lamp'));
st = mkState({ lvlPhase: 'playerMove', lvlSelectedScene: null, lvlSelectedItem: null, lvlTurnsTaken: 2, lvlQuestStage: 2 });
props = getProps(st, env);
ok('obj_Y still gated at 2/2? (turns=2 = total -> arrives)', props.level.move.sceneCards.some((c) => c.id === 'obj_lamp'));

// 6. quest stage effects move objects visibly; once-only afterLine
{
  let s = mkState({ lvlPhase: 'playerMove', lvlSelectedScene: 'char_noia', lvlSelectedItem: 'obj_key' });
  s = { ...s, ...Handlers.onLevelEnterChoices(s, env) };
  s = { ...s, ...Handlers.onLevelChooseAction(s, env, 0) }; // stage A, any stance
  ok('stage A grants obj_X to the pockets', (s.lvlInventory || []).includes('obj_bag'));
  ok('stage A hides obj_X from the scene', (s.lvlSceneHidden || []).includes('obj_bag'));
  ok('stage A rewrites the description', (s.lvlObjectDesc || {}).obj_bag === 'Carried now.');
  ok('stage B is now current', s.lvlQuestStage === 1);
  // re-try of the done pair: afterLine, no advance
  const st2 = { ...s, lvlPhase: 'playerMove', lvlSelectedScene: 'char_noia', lvlSelectedItem: 'obj_key', lvlSelectedItem2: undefined };
  let r = { ...st2, ...Handlers.onLevelEnterChoices(st2, env) };
  r = { ...r, ...Handlers.onLevelChooseAction(r, env, 1) };
  ok('re-try shows the afterLine', r.lvlResult && r.lvlResult.line === 'aa');
  ok('re-try does not advance', r.lvlQuestStage === 1);
  // stage B hands obj_X to the FRC
  let b = { ...s, lvlPhase: 'playerMove', lvlSelectedScene: 'char_noia', lvlSelectedItem: 'obj_bag' };
  b = { ...b, ...Handlers.onLevelEnterChoices(b, env) };
  b = { ...b, ...Handlers.onLevelChooseAction(b, env, 2) };
  ok('stage B removes obj_X from the pockets', !(b.lvlInventory || []).includes('obj_bag'));
  ok('stage B records obj_X in the FRC frame', (b.lvlCharInvAdditions || {}).char_noia && b.lvlCharInvAdditions.char_noia.includes('obj_bag'));
  ok('stage C is now current', b.lvlQuestStage === 2);
}

// 7. miss -> escalating clue for the current stage
{
  let s = mkState({ lvlPhase: 'playerMove', lvlSelectedScene: 'char_noia', lvlSelectedItem: 'obj_key' });
  s = { ...s, ...Handlers.onLevelEnterChoices(s, env) };
  s = { ...s, ...Handlers.onLevelChooseAction(s, env, 0) }; // stage A done
  let m = { ...s, lvlPhase: 'playerMove', lvlSelectedScene: 'char_noia', lvlSelectedItem: 'obj_key' };
  m = { ...m, ...Handlers.onLevelEnterChoices(m, env) };
  m = { ...m, ...Handlers.onLevelChooseAction(m, env, 0) }; // re-try (done pair -> afterLine, not a miss)
  ok('done pair is not a miss', m.lvlResult.line === 'aa');
  // genuine miss: obj_key × obj_lamp not possible (lamp gated) — use a wrong item on the cast? all items are quest items; use stage C item on FRC = wrong pair for stage B
  let w = { ...s, lvlPhase: 'playerMove', lvlSelectedScene: 'char_noia', lvlSelectedItem: 'obj_key' };
  w = { ...w, lvlSelectedItem: 'obj_key', lvlQuestStage: 1 };
  w = { ...w, ...Handlers.onLevelEnterChoices(w, env) };
  w = { ...w, ...Handlers.onLevelChooseAction(w, env, 0) }; // key × noia is stage A's DONE pair actually
  // use the object's own stage pair as a miss against stage B: key × noia was stage A (done) — instead test the clue path via a non-pair item on the lamp... lamp is gated; drive the miss with the item on the OTHER cast member — only one cast member here, so simulate with a direct miss pair: item obj_bag is the correct B item; obj_key on noia = done pair. For the clue assertion use a synthetic extra item:
  const lvlX = { ...lvlA, objects: { ...lvlA.objects, obj_coin: { id: 'obj_coin', name: 'Coin', description: 'A baht.' } }, lekInventory: ['obj_key', 'obj_coin'] };
  let x = mkState({ currentEpisodeId: 'lvl_a', lvlPhase: 'playerMove', lvlSelectedScene: 'char_noia', lvlSelectedItem: 'obj_coin', lvlQuestStage: 0, levels: { ...levels, lvl_a: lvlX } });
  x = { ...x, ...Handlers.onLevelEnterChoices(x, env) };
  x = { ...x, ...Handlers.onLevelChooseAction(x, env, 0) };
  ok('first miss gives the item clue', x.lvlResult.line === 'c1 item');
  let x2 = { ...x, lvlPhase: 'playerMove', lvlSelectedScene: 'char_noia', lvlSelectedItem: 'obj_coin' };
  x2 = { ...x2, ...Handlers.onLevelEnterChoices(x2, env) };
  x2 = { ...x2, ...Handlers.onLevelChooseAction(x2, env, 1) };
  ok('second miss gives the target clue', x2.lvlResult.line === 'c2 target');
  ok('clues persist in the log', (x2.lvlQuestClues || []).includes('c1 item') && (x2.lvlQuestClues || []).includes('c2 target'));
}

// 8. wait is a first-class move: advances the night without an action
{
  let s = mkState({ lvlPhase: 'playerMove', lvlTurnsTaken: 0 });
  const inv = [...(s.lvlInventory || [])];
  const stage = s.lvlQuestStage || 0;
  s = { ...s, ...Handlers.onLevelWait(s, env) };
  ok('wait enters a charTurn', s.lvlPhase === 'charTurn' && s.lvlCurrentTurn);
  ok('wait spends no item and no stage', JSON.stringify(s.lvlInventory || []) === JSON.stringify(inv) && (s.lvlQuestStage || 0) === stage);
}

// 9. inventory frame + stacked item modal
st = mkState({ lvlExpanded: 'char_noia' });
props = getProps(st, env);
ok('character modal lists inventory', props.level.expanded.inventory && props.level.expanded.inventory.length === 1 && props.level.expanded.inventory[0].id === 'obj_bag');
st = mkState({ lvlExpanded: 'char_noia', lvlExpandedItem: 'obj_bag' });
props = getProps(st, env);
ok('item modal resolves object', props.level.expandedItem && props.level.expandedItem.name === 'Shoulder bag');
let upd = Handlers.onLevelCollapseItem(st, env);
ok('collapse item handler', upd.lvlExpandedItem === null && upd.lvlExpanded === undefined);
upd = Handlers.onLevelExpandItem(mkState(), env, 'obj_bag');
ok('expand item handler', upd.lvlExpandedItem === 'obj_bag');

// 10. FRC goal retry: a turn at/after the goal turn with preconditions met succeeds
{
  const turn = lvlA.turns[1]; // lvl_a_turn_1 = the goal turn
  let s = mkState({ lvlPhase: 'charTurn', lvlCurrentTurn: turn, lvlQuestStage: 2 });
  s = { ...s, ...Handlers.onLevelCharTurnDone(s, env) };
  if (s.lvlPhase === 'quiz') { s = { ...s, ...Handlers.onShowAnswer(s, env) }; s = { ...s, ...Handlers.onLevelRateCard(s, env, s.vocabReviewCardId, 3) }; }
  ok('goal turn with preconditions met: success line', s.lvlResult && s.lvlResult.line === 'goal line');
  ok('goal reward lands in the FRC frame', (s.lvlCharInvAdditions || {}).char_noia && s.lvlCharInvAdditions.char_noia.includes('obj_lamp'));
  const again = { ...s, lvlPhase: 'charTurn', lvlCurrentTurn: turn };
  const s2 = { ...again, ...Handlers.onLevelCharTurnDone(again, env) };
  let s3 = s2;
  if (s3.lvlPhase === 'quiz') { s3 = { ...s3, ...Handlers.onShowAnswer(s3, env) }; s3 = { ...s3, ...Handlers.onLevelRateCard(s3, env, s3.vocabReviewCardId, 3) }; }
  ok('goal fires once only', (s3.lvlCharInvAdditions || {}).char_noia && s3.lvlCharInvAdditions.char_noia.filter((o) => o === 'obj_lamp').length === 1);
}

// 11. a turn BEFORE the goal turn with preconditions met stays plain
{
  const turn = lvlA.turns[0]; // lvl_a_turn_0 < goal turn
  let s = mkState({ lvlPhase: 'charTurn', lvlCurrentTurn: turn, lvlQuestStage: 2 });
  s = { ...s, ...Handlers.onLevelCharTurnDone(s, env) };
  if (s.lvlPhase === 'quiz') { s = { ...s, ...Handlers.onShowAnswer(s, env) }; s = { ...s, ...Handlers.onLevelRateCard(s, env, s.vocabReviewCardId, 3) }; }
  ok('pre-goal turn stays plain even with preconditions met', s.lvlResult && s.lvlResult.line !== 'goal line');
  ok('pre-goal turn grants no reward', !((s.lvlCharInvAdditions || {}).char_noia || []).includes('obj_lamp'));
}

console.log(`test-multilevel.mjs: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
