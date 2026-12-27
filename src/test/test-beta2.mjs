// test-beta2.mjs — v2-beta-2 engine tests: containers-only scene, footer
// Lek, drawer flow, probabilistic outcomes (nonstandard deviation),
// keepsake/container-penalty channels, and FRC/player turn symmetry
// (result-before-quiz, whoseTurn, FRC highlight).
//
// Outcome rolls are forced through env.beta2Gauss (injected draw), so pass
// and fail paths are both deterministic here.

import { readFileSync, readdirSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { getProps, Handlers, generateCards, getLevelChoices, startLevelState, pickLevelQuizCard, getContents, getItemLocations, getItemLocation, beta2ActionInfo, POWER_UP_OBJECTS } from '../controller/controller.js';

const here = dirname(fileURLToPath(import.meta.url));
const cms = (f) => JSON.parse(readFileSync(join(here, '../../public/cms', f), 'utf8'));

const vocabItems = cms('vocab_items.json');
const level = cms('level.json');
const tagsArr = cms('tags.json');
const charactersArr = cms('characters.json');
const placesArr = cms('places.json');
const episodes = cms('episodes.json');
const seed = cms('seed.json');
const levels = {};
for (const f of readdirSync(join(here, '../../public/cms/levels')).filter((f) => f.endsWith('.json'))) {
  const d = cms('levels/' + f);
  levels[d.id] = d;
}
const tags = Object.fromEntries(tagsArr.map((t) => [t.id, t.vocab_item_ids]));
const characters = Object.fromEntries(charactersArr.map((c) => [c.id, c]));
const places = Object.fromEntries(placesArr.map((p) => [p.id, p]));
const tagMeta = Object.fromEntries(tagsArr.map((t) => [t.id, { name: t.name, description: t.description, picture: t.picture }]));

const FIXED_DAY = 20795; // beta-2 session day (2026-12-08)
let GAUSS = 0; // default: mean draw -> mostly fails on hard, coin-flip on 5
const env = {
  content: { pageTitles: [], vocabItems, level, tags, characters, places, tagMeta, episodes },
  time: {
    getTimestamp: () => FIXED_DAY * 86400000,
    getDayStart: () => FIXED_DAY * 86400000,
    getDaysSinceEpoch: () => FIXED_DAY,
  },
  downloadFile: () => {},
  checkForUpdates: () => {},
  loadContent: () => vocabItems,
  saveContent: () => {},
  speakThai: () => {},
  beta2Gauss: () => GAUSS,
};

let passed = 0, failed = 0;
function assert(cond, msg) {
  if (cond) { passed++; } else { failed++; console.error('FAIL:', msg); }
}
const apply = (s, u) => (u && Object.keys(u).length ? { ...s, ...u } : s);
const play = (s, evt, ...a) => apply(s, Handlers[evt](s, env, ...a));

function makeState(overrides = {}) {
  const cards = generateCards(vocabItems);
  return {
    vocabItems, cards, tags, characters, places, tagMeta, episodes,
    level, levels,
    currentView: 'welcome',
    attributeScores: {}, attributes: {},
    episodePlays: {}, episodesPlayedToday: [], episodesPlayedTodayDay: FIXED_DAY,
    cardStats: { ...(seed.cardStats || {}) }, againQueue: [...(seed.againQueue || [])], againDelayCounter: 0,
    newCardsRatedToday: 0, newCardsRatedTodayDay: FIXED_DAY,
    lastQuizCardIds: [], dateshift: 0,
    ...overrides,
  };
}

// ---------- Containers exist and hold the scene objects ----------
{
  const ep = episodes.find((e) => e.level === 'lvl_001');
  let s = makeState({ betaVersion: 2 });
  s = apply(s, startLevelState(s, ep));
  while (s.lvlPhase === 'narrator') s = play(s, 'onLevelNextLine');
  assert(s.lvlPhase === 'charTurn', 'lvl_001 narrator leads into the FRC turn');
  // 2026-12-13: her action highlights in the scene during charTurn too (the
  // mechanical chips are gone — highlight is the action's only rendering).
  const pc = getProps(s, env).level;
  assert(pc.frcHighlight && pc.frcHighlight.containerId, 'FRC move highlighted already at charTurn');
  s = play(s, 'onLevelCharTurnDone');
  // BETA-2 reorder: the FRC's action resolves FIRST; the quiz fires later.
  assert(s.lvlPhase === 'result' && s.lvlResultSource === 'frc', 'beta-2: FRC action resolves before the quiz');
  const pr = getProps(s, env).level;
  assert(pr.whoseTurn === 'frc', 'header state: it is the FRC move');
  assert(pr.frcHighlight && pr.frcHighlight.containerId, 'FRC move is highlighted in the scene (container)');
  assert(pr.move && pr.move.beta2 === true, 'beta-2 scene props present during the FRC turn');
  assert(Array.isArray(pr.move.containers) && pr.move.containers.length >= 2, 'containers listed (people + inanimate)');
  assert(pr.move.containers[0].kind === 'character' && pr.move.containers.some((c) => c.kind === 'container'), 'people first, an inanimate container present after');
  const ctn = pr.move.containers.find((c) => c.kind === 'container');
  const L1 = levels.lvl_001;
  assert(ctn && L1.sceneObjects.some((oid) => ctn.objects.some((o) => o.id === oid)), 'the container holds the level scene objects');
  assert(pr.move.footer && pr.move.footer.name === 'Lek' && pr.move.footer.objects.length > 0, 'Lek footer with pocket badges');
  assert(pr.move.containers.every((c) => c.kind !== 'object'), 'BETA-2 invariant: objects never appear bare in the scene');

  // FAB path: revealing the result triggers the quiz.
  s = play(s, 'onLevelResultDone');
  if (s.vocabReviewCardId) {
    assert(s.lvlPhase === 'quiz', 'beta-2: quiz fires from the FRC result');
    s = play(s, 'onShowAnswer');
    s = play(s, 'onLevelRateCard', s.vocabReviewCardId, 2 /* good */);
    assert(s.lvlPhase === 'playerMove', 'beta-2: rating returns to Lek move (result already shown)');
  } else {
    assert(s.lvlPhase === 'playerMove', 'beta-2: no cards left -> straight back to Lek move');
  }
  const pm = getProps(s, env).level;
  assert(pm.whoseTurn === 'lek', 'header state: it is Lek move');

  // Selection: picking the pocket item then the container opens the drawer.
  const inv0 = s.lvlInventory[0];
  s = play(s, 'onSelectInventoryCard', inv0);
  assert(s.lvlPhase === 'playerMove' && s.lvlSelectedItem === inv0, 'one half selected: drawer stays closed');
  s = play(s, 'onSelectSceneCard', ctn.id);
  assert(s.lvlPhase === 'choices', 'both halves selected -> drawer opens immediately');
  const ch = getProps(s, env).level.choices;
  assert(ch.options.length === 3, 'drawer offers the three stances');
  assert(ch.sceneKind === 'container', 'inanimate container knows its kind');
  assert(ch.options.every((o) => typeof o.difficulty === 'number'), 'beta-2 shows difficulties');
  const ds = ch.options.map((o) => o.difficulty).sort((a, b) => a - b);
  assert(ds[1] === ds[0] + 1 && ds[2] === ds[1] + 1, `difficulties are three consecutive numbers (got ${ds})`);
  assert(ch.options.every((o) => o.label.includes(ctn.name)), 'container options address the container by name');

  // Drawer dismissed -> both halves deselected (at most one may stay).
  s = play(s, 'onLevelBackToMove');
  assert(s.lvlPhase === 'playerMove' && !s.lvlSelectedScene && !s.lvlSelectedItem, 'closing the drawer deselects the pair');

  // USER SPEC 2026-12-26 item 1: clues ONLY on skill-check success + wrong pair.
  // Forced FAIL on a wrong pair: explicit failure line, no clue, no advance.
  const stageBefore = s.lvlQuestStage || 0;
  const curStage = levels.lvl_001.quest.stages[stageBefore];
  const wrongItem = s.lvlInventory.find((i) => i !== curStage.item) || inv0;
  s = play(s, 'onSelectInventoryCard', wrongItem);
  s = play(s, 'onSelectSceneCard', ctn.id);
  GAUSS = -10;
  s = play(s, 'onLevelChooseAction', 0);
  GAUSS = 0;
  assert((s.lvlQuestStage || 0) === stageBefore, 'beta-2 fail: the story does not advance');
  assert((s.lvlQuestClues || []).length === 0, 'beta-2 fail: no clue pushed on failed skill check');
  assert(s.lvlResult && s.lvlResult.speaker === null && /fails|nothing lands|comes to nothing|fails to take/i.test(s.lvlResult.line)
    && !s.lvlResult.line.includes((curStage.clues[0] || '').slice(0, 25)), `beta-2 fail: explicit failure line not a clue (got: ${s.lvlResult && s.lvlResult.line})`);

  // Forced PASS on a wrong pair: escalating conversational clue from stage speaker.
  s = play(s, 'onLevelResultDone'); // leave fail result -> FRC cycle
  while (s.lvlPhase !== 'playerMove' && s.lvlPhase !== 'won') {
    if (s.lvlPhase === 'result') s = play(s, 'onLevelResultDone');
    else if (s.lvlPhase === 'charTurn') s = play(s, 'onLevelCharTurnDone');
    else if (s.lvlPhase === 'quiz') { s = play(s, 'onShowAnswer'); s = play(s, 'onLevelRateCard', s.vocabReviewCardId, 2); }
    else if (s.lvlPhase === 'narrator') s = play(s, 'onLevelNextLine');
    else break;
  }
  s = { ...s, lvlPhase: 'playerMove', lvlSelectedScene: null, lvlSelectedItem: null, lvlQuestStage: stageBefore, lvlStageAttempts: 0 };
  s = play(s, 'onSelectInventoryCard', wrongItem);
  s = play(s, 'onSelectSceneCard', ctn.id);
  GAUSS = 10;
  s = play(s, 'onLevelChooseAction', 0);
  GAUSS = 0;
  assert((s.lvlQuestStage || 0) === stageBefore, 'beta-2 wrong-pair pass: still no advance');
  assert(s.lvlResult && typeof s.lvlResult.line === 'string' && s.lvlResult.line.includes(curStage.clues[0].slice(0, 25)), 'wrong-pair pass delivers clue 0 tied to the action');
  assert(!s.lvlResult.line.includes('{') && s.lvlResult.line.includes((levels.lvl_001.objects[wrongItem] || {}).name || wrongItem), 'clue line substitutes no placeholders and names Lek\'s used item');
  assert((s.lvlQuestClues || []).length === 1, 'wrong-pair pass pushes the clue into the quest log');

  // Forced PASS on the QUEST pair (item x container-holding-target): advance.
  const st = levels.lvl_001.quest.stages[stageBefore];
  if (st && s.lvlInventory.includes(st.item)) {
    // leave the wrong-pair result, ride the FRC cycle back to Lek's move
    s = play(s, 'onLevelResultDone'); // lek result -> next FRC turn
    s = play(s, 'onLevelCharTurnDone'); // FRC acts -> result (frc)
    s = play(s, 'onLevelResultDone'); // FAB -> quiz
    while (s.lvlPhase === 'quiz') { s = play(s, 'onShowAnswer'); s = play(s, 'onLevelRateCard', s.vocabReviewCardId, 2); }
    if (s.lvlPhase === 'result') s = play(s, 'onLevelResultDone');
    assert(s.lvlPhase === 'playerMove', 'back at Lek move after the FRC cycle');
    const targetCtn = levels.lvl_001.containers.find((c) => (c.objectIds || []).includes(st.target));
    const sceneId = targetCtn ? targetCtn.id : st.target;
    s = play(s, 'onSelectInventoryCard', st.item);
    s = play(s, 'onSelectSceneCard', sceneId);
    assert(s.lvlPhase === 'choices', 'quest pair selected via the container');
    GAUSS = 10;
    s = play(s, 'onLevelChooseAction', 2); // any stance
    GAUSS = 0;
    assert((s.lvlQuestStage || 0) === stageBefore + 1, 'beta-2 pass on the quest pair advances the stage');
  }
}

// ---------- Difficulty engine: container penalty, phase, power-ups (synthetic level) ----------
{
  // Canonical single-location model: charger bank is penalizing whatever
  // container (person or inanimate) currently holds it (`location` field).
  const mk = (penHolder = 'char_kwang') => makeState({
    betaVersion: 2,
    currentView: 'level',
    currentEpisodeId: 'ep_b2t',
    episodes: [{ id: 'ep_b2t', level: 'lvl_b2t' }],
    levels: {
      lvl_b2t: {
        id: 'lvl_b2t', title: 'test', location: 'place_win_rank', frc: 'char_kwang',
        cast: ['char_kwang'],
        objects: {
          obj_ring_light: { name: 'the ring light', description: 'A halo of LEDs on a clamp.' },
          obj_charger_bank: { name: 'the charger bank', description: 'It never stops buzzing.', penalty: true },
          obj_stamp_keys: { name: 'the stamp-drawer keys', description: 'Two brass keys.', helps: ['obj_ring_light'] },
        },
        sceneObjects: [],
        containers: [{ id: 'ctn_b2t', name: 'the fare box', description: '', objectIds: [] }],
        charInventory: { char_kwang: [] },
        lekInventory: ['obj_ring_light', 'obj_stamp_keys'],
        quest: {
          statement: 'test', stages: [
            { id: 'A', objective: 'get the light going', item: 'obj_ring_light', target: 'char_kwang', gateTurns: false, clues: ['c1', 'c2'], actions: { give: 'g', keep: 'k', work: 'w' }, speaker: 'char_kwang', line: 'lit', bubble: '', world: {} },
            { id: 'B', objective: 'finish', item: 'obj_ring_light', target: 'char_kwang', gateTurns: false, clues: ['c3', 'c4'], actions: { give: 'g', keep: 'k', work: 'w' }, speaker: 'char_kwang', line: 'done', bubble: '', world: {} },
          ],
        },
        turns: [{ id: 't1', tag: 'tag_join_group_photo', speaker: 'char_kwang', stage_directions: [], dialogue: 'test' }],
        opening: [], finale: [],
      },
    },
    lvlPhase: 'playerMove',
    lvlQuestStage: 0,
    lvlItemLocations: { obj_ring_light: 'char_lek', obj_stamp_keys: 'char_lek', obj_charger_bank: penHolder },
    lvlInventory: ['obj_ring_light', 'obj_stamp_keys'],
    lvlSelectedScene: null, lvlSelectedItem: null,
    lekPowerUps: { give: 0, keep: 0, work: 0 },
  });
  const sortedDs = (st) => getLevelChoices(st, 'char_kwang', 'obj_ring_light').map((o) => o.difficulty).sort((a, b) => a - b);

  // USER SPEC 2026-12-21: penalty object makes work probabilistically harder
  // where it sits (-1 median modifier), never a hard block and never keepsake-linked.
  assert(sortedDs(mk('char_kwang')).join(',') === '5,6,7', 'penalty on target container -> difficulties 5,6,7');
  assert(sortedDs(mk('ctn_b2t')).join(',') === '4,5,6', 'penalty moved OFF target to another container -> target difficulty drops back to 4,5,6');
  assert(sortedDs(mk('char_lek')).join(',') === '4,5,6', 'penalty in Lek\'s pockets -> target difficulty 4,5,6');

  // Final stage (B of 2): phase penalty -1 stacks with container penalty.
  {
    let s = { ...mk('ctn_b2t'), lvlQuestStage: 1 };
    assert(sortedDs(s).join(',') === '5,6,7', 'final stage phase penalty only -> difficulties 5,6,7');
    s = { ...mk('char_kwang'), lvlQuestStage: 1 };
    assert(sortedDs(s).join(',') === '6,7,8', 'final stage phase + container penalty -> difficulties 6,7,8');
  }
  // Stance modifiers are a {-1,0,+1} permutation per pair, deterministic.
  {
    const a1 = getLevelChoices(mk(), 'char_kwang', 'obj_ring_light').map((o) => o.difficulty);
    const a2 = getLevelChoices(mk(), 'char_kwang', 'obj_ring_light').map((o) => o.difficulty);
    assert(JSON.stringify(a1) === JSON.stringify(a2), 'same pair -> same stance modifiers');
    assert(new Set(a1).size === 3, 'the three stances carry three distinct modifiers');
    const a3 = getLevelChoices(mk(), 'ctn_b2t', 'obj_stamp_keys').map((o) => o.difficulty);
    assert(new Set(a3).size === 3, 'container pair also has 3 distinct stance modifiers');
  }

  // Moving the penalty via real FRC moveItems changes difficulty on source & destination.
  {
    let s = mk('char_kwang');
    const beforeTarget = beta2ActionInfo(s, 'char_kwang', 'obj_ring_light').difficulties;
    const beforeCtn = beta2ActionInfo(s, 'ctn_b2t', 'obj_ring_light').difficulties;
    const t = { id: 't_move', tag: 'tag_join_group_photo', speaker: 'char_kwang', stage_directions: [], dialogue: 't', uses: 'obj_ring_light', target: { type: 'object', id: 'obj_charger_bank' } };
    s = { ...s, levels: { ...s.levels, lvl_b2t: { ...s.levels.lvl_b2t, turns: [t], turnResults: { t_move: { speaker: 'char_kwang', line: 'moves bank', moveItems: { obj_charger_bank: 'ctn_b2t' } } } } }, lvlPhase: 'charTurn', lvlCurrentTurn: t };
    s = play(s, 'onLevelCharTurnDone');
    assert(getItemLocation(s, 'obj_charger_bank') === 'ctn_b2t', 'FRC result moveItems relocated charger bank to fare box container');
    const afterTarget = beta2ActionInfo(s, 'char_kwang', 'obj_ring_light').difficulties;
    const afterCtn = beta2ActionInfo(s, 'ctn_b2t', 'obj_ring_light').difficulties;
    assert(afterTarget.every((d, i) => d === beforeTarget[i] - 1), 'moving charger OFF target makes target 1 easier');
    assert(afterCtn.every((d, i) => d === beforeCtn[i] + 1), 'moving charger ONTO another container makes that container 1 harder');
    // Never completely blocking: an excellent draw still succeeds even with penalty on target.
    s = { ...mk('char_kwang'), lvlPhase: 'playerMove' };
    s = play(s, 'onSelectInventoryCard', 'obj_ring_light');
    s = play(s, 'onSelectSceneCard', 'char_kwang');
    GAUSS = 10;
    s = play(s, 'onLevelChooseAction', 0);
    GAUSS = 0;
    assert(s.lvlQuestStage === 1, 'penalized quest pair still wins with a good roll (probabilistic, not blocking)');
  }

  // Penalty fail message: explains +1 difficulty and FRC movement, NEVER promises blocking or waiting.
  {
    let s2 = mk('char_kwang');
    s2 = play(s2, 'onSelectInventoryCard', 'obj_ring_light');
    s2 = play(s2, 'onSelectSceneCard', 'char_kwang');
    GAUSS = -10;
    s2 = play(s2, 'onLevelChooseAction', 0);
    GAUSS = 0;
    assert(s2.lvlResult && /charger bank/.test(s2.lvlResult.line) && /harder/.test(s2.lvlResult.line) && !/will not land/.test(s2.lvlResult.line), `penalty fail explains difficulty without claiming a block (got: ${(s2.lvlResult || {}).line})`);
    assert((s2.lvlQuestStage || 0) === 0, 'penalty fail does not advance stage');

    s2 = mk('ctn_b2t'); // penalty NOT on Kwang -> generic fail
    s2 = play(s2, 'onSelectInventoryCard', 'obj_ring_light');
    s2 = play(s2, 'onSelectSceneCard', 'char_kwang');
    GAUSS = -10;
    s2 = play(s2, 'onLevelChooseAction', 0);
    GAUSS = 0;
    assert(s2.lvlResult && !/charger bank/.test(s2.lvlResult.line), 'no penalty on target -> generic fail line');
    assert(/fail|nothing lands|comes to nothing|fails to take/i.test(s2.lvlResult.line) && (s2.lvlQuestClues || []).length === 0, 'generic fail line explicitly reports failure and pushes no clue');
  }
}

// ---------- Threshold semantics: boundary is exact ----------
{
  // On the synthetic level (stage A, no penalty, no keepsake): stance 0
  // (give) sits at difficulty 5 -> threshold 0. A draw just above 0 must
  // pass; just below 0 must fail. Exactness of the user's formula.
  const s0 = makeState({
    betaVersion: 2, currentView: 'level', currentEpisodeId: 'ep_b2t',
    episodes: [{ id: 'ep_b2t', level: 'lvl_b2t' }],
    levels: {
      lvl_b2t: {
        id: 'lvl_b2t', title: 'test', location: 'place_win_rank', frc: 'char_je_fah',
        cast: ['char_je_fah'],
        objects: { obj_ring_light: { name: 'the ring light', description: 'A halo of LEDs.' } },
        sceneObjects: [], containers: [],
        quest: { statement: 's', stages: [{ id: 'A', objective: 'o', item: 'obj_ring_light', target: 'char_je_fah', gateTurns: false, clues: ['c1', 'c2'], actions: { give: 'g', keep: 'k', work: 'w' }, speaker: 'char_je_fah', line: 'lit', bubble: '', world: {} }, { id: 'B', objective: 'o2', item: 'obj_ring_light', target: 'char_je_fah', gateTurns: false, clues: ['c3', 'c4'], actions: { give: 'g', keep: 'k', work: 'w' }, speaker: 'char_je_fah', line: 'done', bubble: '', world: {} }] },
        turns: [{ id: 't1', tag: 'tag_join_group_photo', speaker: 'char_je_fah', stage_directions: [], dialogue: 't' }],
        opening: [], finale: [],
      },
    },
    lvlPhase: 'playerMove', lvlQuestStage: 0, lvlInventory: ['obj_ring_light'],
    lvlSelectedScene: null, lvlSelectedItem: null,
  });
  // With random stance modifiers, the median difficulty of the neutral pair
  // is 5 — whichever stance carries the 0 modifier sits exactly there.
  const opts0 = getLevelChoices(s0, 'char_je_fah', 'obj_ring_light');
  const ds0 = opts0.map((o) => o.difficulty).sort((a, b) => a - b);
  assert(ds0.join(',') === '4,5,6', `neutral quest pair -> median difficulty 5 (got ${ds0})`);
  const midIdx = opts0.findIndex((o) => o.difficulty === ds0[1]);
  const d = ds0[1];
  const thr = 0.6745 * (d - 5);
  const attempt = (g) => {
    let s = play(s0, 'onSelectInventoryCard', 'obj_ring_light');
    s = play(s, 'onSelectSceneCard', 'char_je_fah');
    env.beta2Gauss = () => g;
    s = play(s, 'onLevelChooseAction', midIdx);
    env.beta2Gauss = () => GAUSS;
    return s;
  };
  const sPass = attempt(thr + 0.001);
  const sFail = attempt(thr - 0.001);
  assert((sPass.lvlQuestStage || 0) === 1, 'draw just above the threshold passes');
  assert((sFail.lvlQuestStage || 0) === 0, 'draw just below the threshold fails');
}

// P6: divergent readings — long-tapping the primary object surfaces Lek's
// and the FRC's contrary readings; every bundled level carries the triple
// (misfit in cast, readings on a real object, extended opening).
{
  const s0 = makeState({ betaVersion: 2, currentView: 'level', currentEpisodeId: 'ep_001', lvlPhase: 'playerMove' });
  const rdg = levels['lvl_001'].readings;
  const s1 = play(s0, 'onLevelExpandCard', rdg.objectId);
  const p = getProps(s1, env).level;
  assert(p.expanded && p.expanded.readings && p.expanded.readings.lek.who === 'Lek', 'expanded primary object carries Lek reading');
  assert(p.expanded.readings.frc.who === characters[levels.lvl_001.frc].name, 'FRC reading names the FRC');
  assert(p.expanded.readings.lek.text === rdg.lek && p.expanded.readings.frc.text === rdg.frc, 'both readings verbatim from level JSON');
  for (const lid of Object.keys(levels)) {
    const L = levels[lid];
    assert(L.cast.includes(L.misfit), `${lid}: misfit is in the cast`);
    assert(L.readings && L.readings.objectId && L.objects[L.readings.objectId], `${lid}: readings attach to a real object`);
    assert(typeof L.readings.lek === 'string' && typeof L.readings.frc === 'string', `${lid}: both readings present`);
    const speakers = new Set([...L.turns.map((t) => t.speaker), ...L.quest.stages.map((s2) => s2.speaker)]);
    assert(speakers.has(L.misfit), `${lid}: misfit has a voice (turn or stage line)`);
  }
}

// BETA-2 FIREWALL (2026-12-08 user report: after playing beta 2, the beta-1
// button kept rendering beta-2 — beta-1 was "totally overwritten"). The two
// doors must be true doors: quiz progress shared (one scheduler), everything
// else firewalled by betaVersion at entry.
{
  // mid-beta-2 level, mid-selection: the nastiest persisted state
  let s = makeState({
    betaVersion: 2, currentView: 'level', currentEpisodeId: 'ep_014',
    lvlPhase: 'playerMove', lvlSelectedScene: 'char_note', lvlSelectedItem: 'obj_word_notebook',
  });
  assert(getProps(s, env).level.beta2 === true, 'sanity: persisted beta-2 state renders beta-2');
  s = play(s, 'onStartEpisode'); // player taps the BETA 1 button
  assert(s.betaVersion === 1, 'Beta 1 start clears a persisted betaVersion (the firewall)');
  const p1 = getProps(s, env).level;
  assert(p1.beta2 !== true, 'beta-1 door renders the beta-1 level after a beta-2 session');
  assert(p1.phase === 'narrator', 'beta-1 level restarts from the narrator');
  s = play(s, 'onStartBeta2Episode');
  assert(s.betaVersion === 2, 'Beta 2 start sets betaVersion explicitly');
  assert(getProps(s, env).level.beta2 === true, 'beta-2 door renders beta-2');

  // QUIZ PROGRESS IS SHARED: one card pool, one scheduler — a review made in
  // the beta-2 flow must move the same counters the beta-1 flow reads.
  let q = makeState({ betaVersion: 2, currentView: 'level', currentEpisodeId: 'ep_014', lvlPhase: 'quiz', showingAnswer: true });
  const before = getProps(q, env);
  const doneBefore = before.doneCount;
  // find a servable card id from the quiz picker and rate it
  const quizCard = pickLevelQuizCard(q, env, 'tag_join_group_photo') || pickLevelQuizCard(q, env, null);
  assert(quizCard, 'a quiz card is servable for the shared-pool test');
  q = play(q, 'onLevelRateCard', quizCard.id, 4);
  const after = getProps(q, env);
  assert(after.doneCount === doneBefore + 1, 'a beta-2 review increments the shared done counter');
  q = play(q, 'onStartEpisode'); // door back to beta 1
  const asB1 = getProps(q, env);
  assert(asB1.doneCount === doneBefore + 1, 'beta-1 reads the same counter (quiz progress is shared)');
  assert(q.cardStats[quizCard.id] && q.cardStats[quizCard.id].lastReviewed === FIXED_DAY, 'review stats persist across the door');
}

// ---------- USER REPORT 2026-12-15 ----------
{
  // (2) Completing a night stamps episodesPlayedToday: the selection
  // algorithm's same-day exclusion never saw level episodes, so a finished
  // quest could be immediately re-selected.
  let s = makeState({ betaVersion: 2, currentView: 'level', currentEpisodeId: 'ep_001', lvlPhase: 'narrator', lvlNarratorIndex: 0, lvlAfterNarrator: 'won', lvlNarratorQueue: ['last line'], lvlQuestStage: 3 });
  s = play(s, 'onLevelNextLine');
  assert(s.lvlPhase === 'won', 'narrator done -> won');
  assert((s.episodesPlayedToday || []).includes('ep_001'), 'level completion stamps episodesPlayedToday');
  assert(s.episodesPlayedTodayDay === FIXED_DAY, 'the stamp carries today');
  // leaving the completed night from the won screen keeps the stamp (no dup)
  s = play(s, 'onLevelLeave');
  assert((s.episodesPlayedToday || []).filter((x) => x === 'ep_001').length === 1, 'leave does not double-stamp');
  // abandoning an UNFINISHED night stamps nothing.
  let s2 = makeState({ betaVersion: 2, currentView: 'level', currentEpisodeId: 'ep_001', lvlPhase: 'playerMove', lvlQuestStage: 0 });
  s2 = play(s2, 'onLevelLeave');
  assert(!(s2.episodesPlayedToday || []).includes('ep_001'), 'abandoning an unfinished night stamps nothing');

  // (7)+(9) one place per object, badges carry modifiers — read the scene in
  // playerMove (the choices phase replaces it with the drawer).
  const sc = makeState({ betaVersion: 2, currentView: 'level', currentEpisodeId: 'ep_001', lvlPhase: 'playerMove' });
  const p = getProps(sc, env).level;
  const ids = p.move.containers.flatMap((c) => (c.objects || []).map((o) => o.id));
  assert(new Set(ids).size === ids.length, 'no object id twice across container rows');
  const allBadges = [...p.move.containers.flatMap((c) => c.objects || []), ...p.move.footer.objects];
  for (const b of allBadges) {
    if (b.penalty) assert(b.modifier === -1, `penalty badge ${b.id} marked -1`);
  }

  // (8) the drawer carries the median-modifier anatomy.
  // Stage C target is now an inanimate container directly selectable in the scene.
  const st2 = levels['lvl_001'].quest.stages[2];
  assert(levels['lvl_001'].containers.some((c) => c.id === st2.target) || levels['lvl_001'].cast.includes(st2.target), 'stage C target is a valid scene holder (container or cast)');
  let s3 = play(sc, 'onSelectInventoryCard', st2.item);
  s3 = play(s3, 'onSelectSceneCard', st2.target);
  assert(s3.lvlPhase === 'choices', 'stage C quest item + container target open choices drawer');
  const ch = getProps(s3, env).level.choices;
  assert(ch && ch.breakdown, 'choices expose the median-modifier breakdown');
  assert(['container', 'character'].includes(ch.sceneKind) && ch.sceneName.length > 3, 'choices sceneName resolves scene holder name');
  const bd = ch.breakdown;
  assert(!('keepsake' in bd), 'keepsake bonus removed from beta-2 breakdown');
  assert(!('powerUp' in bd), 'powerUp removed from median-modifier breakdown');
  assert(bd.container + bd.phase === bd.median, 'breakdown sums container + phase to the median modifier');
  assert([0, -1].includes(bd.container) && [0, -1].includes(bd.phase), 'each factor in its spec range');
  assert(bd.median >= -2 && bd.median <= 0, 'median modifier between -2 and 0 in beta 2');
}


// ---------- POWER-UP ECONOMY (2026-12-21 item 4) ----------
{
  env.beta2Gauss = () => GAUSS;
  assert(POWER_UP_OBJECTS.length === 3, '3 power-up objects defined');
  const base = makeState({
    betaVersion: 2, currentView: 'level', currentEpisodeId: 'ep_001',
    levels, episodes, lekPowerUps: { give: 2, keep: 0, work: 3 },
  });
  let s = apply(base, startLevelState(base, episodes.find((e) => e.level === 'lvl_001')));
  // reach playerMove
  while (s.lvlPhase === 'narrator') s = play(s, 'onLevelNextLine');
  s = play(s, 'onLevelCharTurnDone');
  if (s.lvlPhase === 'result') s = play(s, 'onLevelResultDone');
  while (s.lvlPhase === 'quiz') { s = play(s, 'onLevelRateCard', s.vocabReviewCardId, 2); }
  if (s.lvlPhase === 'result') s = play(s, 'onLevelResultDone');
  assert(s.lvlPhase === 'playerMove', 'power-up test reached playerMove');

  const st0 = levels.lvl_001.quest.stages[0];
  s = play(s, 'onSelectInventoryCard', st0.item);
  s = play(s, 'onSelectSceneCard', st0.target);
  assert(s.lvlPhase === 'choices', 'quest pair opens drawer for power-up tests');
  let ch = getProps(s, env).level.choices;
  assert(ch.options[0].powerUp.label === '2x candy bar' && ch.options[0].powerUp.count === 2, '2 copies stack as "2x candy bar"');
  assert(ch.options[1].powerUp.label === 'amulet' && ch.options[1].powerUp.count === 0, '0 copies label uses base name (grayed out in UI)');
  assert(ch.options[2].powerUp.label === '3x energy drink' && ch.options[2].powerUp.count === 3, '3 copies stack as "3x energy drink"');
  assert(ch.options.every((o) => o.powerUp.difficulty === o.difficulty - 1), 'power-up option difficulty is stance difficulty minus 1');

  // Pressing a power-up with 0 copies is a complete no-op (guards grayed-out button).
  const noop = Handlers.onLevelChooseAction(s, env, 1, true);
  assert(Object.keys(noop).length === 0, 'power-up press with zero copies returns empty patch (no action, no consumption)');

  // Exact -1 difficulty threshold proof on stage A (non-final, no keepsakes):
  // pick stance i and a draw strictly between thr(-1 diff) and thr(normal diff).
  const opt0 = ch.options[0];
  const d0 = opt0.difficulty;
  const thrNormal = 0.6745 * (d0 - 5);
  const thrPu = 0.6745 * (d0 - 1 - 5);
  const between = (thrNormal + thrPu) / 2;
  assert(between < thrNormal && between > thrPu, 'test draw sits strictly between normal and power-up thresholds');

  GAUSS = between;
  const sNoPu = play(s, 'onLevelChooseAction', 0, false);
  const sPu = play(s, 'onLevelChooseAction', 0, true);
  GAUSS = 0;
  assert((sNoPu.lvlQuestStage || 0) === 0, 'without power-up, intermediate draw fails to advance');
  assert((sPu.lvlQuestStage || 0) === 1, 'with power-up (+1 bonus / -1 difficulty), same draw advances stage');
  assert(sPu.lekPowerUps.give === 1, 'power-up press consumed exactly 1 copy on win (2 -> 1)');
  assert(sNoPu.lekPowerUps.give === 2, 'normal stance button does NOT consume a power-up copy');
  assert((sPu.lvlQuestStanceCounts || {}).give === 1, 'quest stance count increments on use');

  // Most-used stance IN THIS QUEST (not global lekStances) + jackpot draw count.
  const stLast = levels.lvl_001.quest.stages[2];
  let sEnd = apply(s, {
    lvlQuestStage: 2, lvlPhase: 'playerMove', lvlSelectedScene: null, lvlSelectedItem: null,
    lvlInventory: [...new Set([...s.lvlInventory, stLast.item])],
    lvlItemLocations: { ...getItemLocations(s), [stLast.item]: 'char_lek' },
    lekStances: { give: 99, keep: 0, work: 0 }, // global history must NOT decide prize
    lvlQuestStanceCounts: { give: 0, keep: 1, work: 4 }, // work used most THIS quest
    lekPowerUps: { give: 0, keep: 0, work: 1 },
  });
  sEnd = play(sEnd, 'onSelectInventoryCard', stLast.item);
  sEnd = play(sEnd, 'onSelectSceneCard', stLast.target);
  assert(sEnd.lvlPhase === 'choices', 'final stage pair opens drawer');
  // Force draw count = 4 (three rolls < 0.5 then >= 0.5) via deterministic RNG.
  const rolls = [0.2, 0.3, 0.1, 0.95];
  let ri = 0;
  const savedPuRng = env.beta2PowerUpRng;
  env.beta2PowerUpRng = () => rolls[ri++];
  GAUSS = 10;
  const sWon = play(sEnd, 'onLevelChooseAction', 2, false); // work stance index 2
  GAUSS = 0;
  env.beta2PowerUpRng = savedPuRng;
  assert(sWon.lvlQuestStage === 3, 'final stage pass completes quest');
  assert(sWon.lvlLastPowerUpAward && sWon.lvlLastPowerUpAward.stance === 'work' && sWon.lvlLastPowerUpAward.count === 4 && sWon.lvlLastPowerUpAward.label === '4x energy drink',
    `jackpot 4x energy drink awarded for most-used quest stance (${JSON.stringify(sWon.lvlLastPowerUpAward)})`);
  assert(sWon.lekPowerUps.work === 5, 'prize stacks onto existing copies (1 + 4 = 5)');
  assert((sWon.lekKeepsakes || []).length === 0, 'no keepsake awarded in beta 2');
  const pRes = getProps(sWon, env).level.result;
  assert(pRes.powerUpAward && pRes.powerUpAward.label === '4x energy drink', 'result screen exposes power-up award banner props');

  // Power-up objects never appear in any bundled level story objects or inventories.
  for (const [lid, L] of Object.entries(levels)) {
    for (const p of POWER_UP_OBJECTS) {
      assert(!(p.id in (L.objects || {})), `${lid} has no story object ${p.id}`);
      assert(!(L.lekInventory || []).includes(p.id), `${lid} lekInventory excludes ${p.id}`);
      for (const st of L.quest.stages) assert(st.item !== p.id, `${lid} stage item never a power-up`);
    }
  }
}

// ---------- SINGLE-LOCATION MODEL + getContents + PLAYTHROUGH UNIQUENESS (item 8) ----------
{
  // Pure getContents scans item.location and ignores stale container arrays.
  const items = [
    { id: 'a', location: 'ctn_x' },
    { id: 'b', location: 'ctn_y' },
    { id: 'c', location: 'ctn_x' },
  ];
  const got = getContents({ id: 'ctn_x', objectIds: ['b'] }, items).map((x) => x.id).sort();
  assert(JSON.stringify(got) === JSON.stringify(['a', 'c']), 'getContents filters items by item.location, not by container.objectIds');
  const gotMap = getContents('ctn_y', { a: 'ctn_x', b: 'ctn_y' }).map((x) => x.id);
  assert(JSON.stringify(gotMap) === JSON.stringify(['b']), 'getContents also accepts location map');

  // Play lvl_003 end-to-end (both wins and misses, FRC moves, quizzes) asserting
  // at EVERY step that every object has one string location and renders once.
  const ep3 = episodes.find((e) => e.level === 'lvl_003');
  const pen3 = Object.entries(levels.lvl_003.objects).find(([, o]) => o.penalty)[0];
  let s = makeState({ betaVersion: 2 });
  s = apply(s, startLevelState(s, ep3));
  const assertUniqueStep = (label) => {
    const loc = getItemLocations(s);
    for (const v of Object.values(loc)) assert(typeof v === 'string', `${label}: every item.location is a non-array string`);
    const p = getProps(s, env).level;
    if (!p.move || !p.move.containers) return;
    const counts = {};
    for (const c of [...p.move.containers, p.move.footer]) {
      for (const o of c.objects || []) {
        assert(o.location === c.id, `${label}: rendered ${o.id} location matches row ${c.id}`);
        counts[o.id] = (counts[o.id] || 0) + 1;
      }
    }
    for (const oid of Object.keys(loc)) {
      assert(counts[oid] === 1, `${label}: ${oid} appears in exactly one place (${counts[oid] || 0})`);
    }
  };
  assertUniqueStep('start');
  let guard = 0, didA = false, didB = false, didMissB = false;
  while (s.lvlPhase !== 'won' && guard++ < 120) {
    if (s.lvlPhase === 'playerMove') {
      assertUniqueStep('playerMove');
      const L = levels.lvl_003;
      const st = L.quest.stages[s.lvlQuestStage];
      // Do one deliberate miss on stage B before completing it.
      if (!didA) {
        s = play(s, 'onSelectInventoryCard', st.item);
        s = play(s, 'onSelectSceneCard', st.target);
        GAUSS = 10; s = play(s, 'onLevelChooseAction', 0); GAUSS = 0;
        assert(s.lvlQuestStage === 1, `stage A completes (got stage=${s.lvlQuestStage}, phase=${s.lvlPhase}, line=${s.lvlResult && s.lvlResult.line})`);
        didA = true;
      } else if (!didB && !didMissB) {
        // Wrong pair on a container: forced fail to verify retry path without penalty blocking.
        const wrongItem = s.lvlInventory.find((i) => i !== st.item);
        s = play(s, 'onSelectInventoryCard', wrongItem);
        s = play(s, 'onSelectSceneCard', st.target);
        GAUSS = -10; s = play(s, 'onLevelChooseAction', 1); GAUSS = 0;
        assert(s.lvlQuestStage === 1 && s.lvlPhase === 'result', 'failed attempt does not block future retries');
        didMissB = true;
      } else {
        if (st.id === levels.lvl_003.quest.stages[1].id) didB = true;
        s = play(s, 'onSelectInventoryCard', st.item);
        s = play(s, 'onSelectSceneCard', st.target);
        GAUSS = 10; s = play(s, 'onLevelChooseAction', 2); GAUSS = 0;
      }
      assertUniqueStep('after Lek action');
      continue;
    }
    if (s.lvlPhase === 'charTurn' || (s.lvlPhase === 'result' && s.lvlResultSource === 'frc')) {
      assertUniqueStep('FRC phase');
      const p = getProps(s, env).level;
      assert(p.frcHighlight && p.frcHighlight.containerId, 'FRC highlight container present on FRC phases');
      assert(getItemLocations(s)[pen3], 'penalty object always located somewhere');
    }

    if (s.lvlPhase === 'charTurn') s = play(s, 'onLevelCharTurnDone');
    else if (s.lvlPhase === 'result') s = play(s, 'onLevelResultDone');
    else if (s.lvlPhase === 'quiz') s = play(s, 'onLevelRateCard', s.vocabReviewCardId, 2);
    else if (s.lvlPhase === 'narrator') s = play(s, 'onLevelNextLine');

  }
  assert(s.lvlPhase === 'won', 'lvl_003 full playthrough reaches victory');
  assertUniqueStep('won');

  // FRC highlight + SIG inventory guarantee across EVERY turn of EVERY level.
  let penaltyMovedAnywhere = false;
  for (const [lid, L] of Object.entries(levels)) {
    const frcSig = characters[L.frc].inventory;
    assert(frcSig.length === 3, `${lid} FRC signature triple present`);
    let st = makeState({ betaVersion: 2 });
    st = apply(st, startLevelState(st, episodes.find((e) => e.level === lid)));
    for (const t of L.turns) {
      st = { ...st, lvlPhase: 'charTurn', lvlCurrentTurn: t };
      let p = getProps(st, env).level;
      assert(p.frcHighlight && p.frcHighlight.useContainerId === L.frc && getItemLocation(st, t.uses) === L.frc, `${lid} ${t.id} FRC holds and highlights used SIG item`);
      const penBefore = getItemLocations(st);
      st = play(st, 'onLevelCharTurnDone');
      p = getProps(st, env).level;
      const penAfter = getItemLocations(st);
      const penId = Object.keys(L.objects).find((oid) => L.objects[oid].penalty);
      if (penId && penBefore[penId] !== penAfter[penId]) penaltyMovedAnywhere = true;
      assert(p.frcHighlight && p.frcHighlight.containerId && p.frcHighlight.objectId === t.uses, `${lid} ${t.id} result keeps FRC highlight`);
      assert(getItemLocation(st, t.uses) === L.frc, `${lid} ${t.id} used SIG item never leaves FRC`);
      // Any targeted object badge is currently in the highlighted container.
      if (p.frcHighlight.targetObjectId) {
        const holder = [...p.move.containers, p.move.footer].find((c) => c.id === p.frcHighlight.containerId);
        assert(holder && holder.objects.some((o) => o.id === p.frcHighlight.targetObjectId), `${lid} ${t.id} target object badge sits in highlighted container`);
      }
    }
  }
  assert(penaltyMovedAnywhere, 'penalty object moved during forced FRC turns across levels');
}

console.log(`\ntest-beta2.mjs: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
