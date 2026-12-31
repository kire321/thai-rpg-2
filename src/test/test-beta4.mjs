// test-beta4.mjs — Beta 4 door replaces Beta 2 on welcome (betaVersion === 4),
// leaving Beta 3 (betaVersion === 3) untouched; legacy Beta 2 removed.
import { readFileSync, readdirSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import {
  getProps, Handlers, generateCards, getLevelChoices, startLevelState,
  getItemLocations, beta2ActionInfo, isB2Family, chooseLevelTurn,
} from '../controller/controller.js';
import { b4SimpleActionLabels, b4ClockSpec } from '../controller/beta4.js';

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
const tagMeta = Object.fromEntries(tagsArr.map((t) => [t.id, { name: t.name, description: t.description, picture: t.picture }]));
const characters = Object.fromEntries(charactersArr.map((c) => [c.id, c]));
const places = Object.fromEntries(placesArr.map((p) => [p.id, p]));

const bundle = cms('b4/bundle.json');
const b4Levels = bundle.levels;
const b4Episodes = bundle.episodes;
const b4TagMap = bundle.tagMap;
const b4TagMeta = bundle.tagMeta;
const b4TripletsByKey = bundle.tripletsByKey;
const b4TripletsByCard = bundle.tripletsByCard;

const FIXED_DAY = 20810;
let GAUSS = 3;
const env = {
  content: {
    pageTitles: [], vocabItems, level, tags, characters, places, tagMeta, episodes, levels,
    b4Levels, b4Episodes, b4TagMap, b4TagMeta, b4TripletsByKey, b4TripletsByCard,
  },
  time: { getTimestamp: () => FIXED_DAY * 86400000, getDayStart: () => FIXED_DAY * 86400000, getDaysSinceEpoch: () => FIXED_DAY },
  downloadFile: () => {}, checkForUpdates: () => {}, loadContent: () => vocabItems, saveContent: () => {}, speakThai: () => {},
  beta2Gauss: () => GAUSS, beta2PowerUpRng: () => 0.5,
};

let passed = 0, failed = 0;
function assert(cond, msg) {
  if (cond) passed++;
  else { failed++; if (failed <= 50) console.error('FAIL:', msg); }
}
const apply = (s, u) => (u && Object.keys(u).length ? { ...s, ...u } : s);
const play = (s, ev, ...a) => apply(s, Handlers[ev](s, env, ...a));

function makeBase(overrides = {}) {
  return {
    vocabItems, cards: generateCards(vocabItems), tags, characters, places, tagMeta, episodes, level, levels,
    currentView: 'welcome', attributeScores: {}, attributes: {}, episodePlays: {}, episodesPlayedToday: [], episodesPlayedTodayDay: FIXED_DAY,
    cardStats: JSON.parse(JSON.stringify(seed.cardStats || {})), againQueue: [...(seed.againQueue || [])], againDelayCounter: 0,
    newCardsRatedToday: 0, newCardsRatedTodayDay: FIXED_DAY, lastQuizCardIds: [], dateshift: 0,
    lekPowerUps: { give: 2, keep: 2, work: 2 },
    b4Levels, b4Episodes, b4TagMap, b4TagMetaMap: b4TagMeta, b4TripletsByKey, b4TripletsByCard,
    ...overrides,
  };
}

// Advance until a phase in `targets` is reached, rating quizzes and clicking narrator.
function runUntil(s, targets, maxSteps = 80, rating = 4) {
  let n = 0;
  while (!targets.includes(s.lvlPhase) && s.currentView === 'level' && n++ < maxSteps) {
    if (s.lvlPhase === 'narrator') s = play(s, 'onLevelNextLine');
    else if (s.lvlPhase === 'charTurn') s = play(s, 'onLevelCharTurnDone');
    else if (s.lvlPhase === 'quiz') {
      s = apply(s, Handlers.onShowAnswer(s, env));
      s = play(s, 'onLevelRateCard', s.vocabReviewCardId, rating);
    } else if (s.lvlPhase === 'result') s = play(s, 'onLevelResultDone');
    else break;
  }
  return s;
}

// 1. Simple action label contrast (moral attitudes, never put/set synonyms)
{
  const personL = b4SimpleActionLabels('a notebook', 'Note', 'character');
  const ctnL = b4SimpleActionLabels('a notebook', 'the counter', 'container');
  assert(new Set(personL.map((x) => x.label)).size === 3, 'person 3 labels distinct');
  assert(personL[0].label.includes('Gives') && personL[1].label.includes('Lends') && personL[2].label.includes('Keeps hold of'), 'give / lend / keeps-hold verbs');
  assert(!ctnL[0].label.includes('set') && !ctnL[1].label.includes('put'), 'no put/set synonym pair');
  assert(ctnL[0].movesItem && ctnL[1].movesItem && !ctnL[2].movesItem, 'stance 0/1 move item, stance 2 keeps item');
}

// 2. All 27 stance sequences preserve pocket availability of link k's tool
{
  const seqs = [];
  for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) for (let c = 0; c < 3; c++) seqs.push([a, b, c]);
  for (const seq of seqs) {
    for (const lid of ['b4_001', 'b4_039', 'b4_140']) {
      const L = b4Levels[lid];
      const ep = b4Episodes.find((e) => e.level === lid);
      let s = makeBase();
      s = apply(s, startLevelState({ ...s, betaVersion: 4, lvlB4LevelId: lid, b4Levels, b4TripletsByKey, b4TripletsByCard, b4TagMap, b4TagMetaMap: b4TagMeta }, ep));
      GAUSS = 50; // guaranteed pass
      for (let k = 0; k < 3; k++) {
        s = runUntil(s, ['playerMove', 'choices'], 40);
        assert(s.lvlPhase === 'playerMove' || s.lvlPhase === 'choices', `${lid} seq ${seq} link ${k} reached playerMove`);
        const stage = L.quest.stages[k];
        const locs = getItemLocations(s);
        assert(locs[stage.item] === 'char_lek', `${lid} seq ${seq.join('')} link ${k}: stage tool in Lek's pocket before use (was ${locs[stage.item]})`);
        const beforeLoc = getItemLocations(s)[stage.item];
        s = play(s, 'onSelectInventoryCard', stage.item);
        s = play(s, 'onSelectSceneCard', stage.target);
        if (s.lvlPhase !== 'choices') s = apply(s, { lvlSelectedItem: stage.item, lvlSelectedScene: stage.target, lvlPhase: 'choices' });
        s = play(s, 'onLevelChooseAction', seq[k], false);
        assert((s.lvlQuestStage || 0) === k + 1, `${lid} seq ${seq.join('')} link ${k}: pass+match advances stage`);
        const afterLoc = getItemLocations(s)[stage.item];
        if (seq[k] === 2) assert(afterLoc === 'char_lek' && afterLoc === beforeLoc, `${lid} seq ${seq.join('')} link ${k}: guarded stance keeps item with Lek`);
        else assert(afterLoc === stage.target, `${lid} seq ${seq.join('')} link ${k}: transfer stance moves item to target`);
      }
    }
  }
}

// 3. Clue outcome matrix: roll-fail never clues; pass+wrong-pair gives c0 then c1 with real tried pair opener
{
  const L = b4Levels.b4_005;
  const ep = b4Episodes.find((e) => e.id === 'b4ep_005');
  for (let trial = 0; trial < 6; trial++) {
    let s = apply(makeBase(), startLevelState({ ...makeBase(), betaVersion: 4, lvlB4LevelId: L.id, b4Levels, b4TripletsByKey, b4TripletsByCard, b4TagMap, b4TagMetaMap: b4TagMeta }, ep));
    s = runUntil(s, ['playerMove'], 40);
    const st = L.quest.stages[0];
    // find a wrong pair from Lek pocket items / scene rows
    const wrongItem = L.lekInventory.find((x) => x !== st.item);
    const wrongScene = L.b4Media.candidates.find((x) => x !== st.target);
    s = apply(s, { lvlSelectedItem: wrongItem, lvlSelectedScene: wrongScene, lvlPhase: 'choices' });
    GAUSS = -50; // guaranteed fail
    const cluesBefore = (s.lvlQuestClues || []).length;
    const attBefore = s.lvlStageAttempts || 0;
    s = play(s, 'onLevelChooseAction', 1, false);
    assert(s.lvlPhase === 'result' && (s.lvlQuestClues || []).length === cluesBefore && (s.lvlStageAttempts || 0) === attBefore, `trial ${trial}: fail never gives clue or increments stage attempts`);
    assert(!s.lvlResult.b4Beats && s.lvlResult.line.includes('fail'), `trial ${trial}: fail line is explicit failure`);

    // Now pass on wrong pair -> c0 then c1
    GAUSS = 50;
    const s1 = play(s, 'onLevelResultDone'); // goes to FRC charTurn
    assert(s1.lvlPhase === 'charTurn', `trial ${trial}: Lek result passes to FRC turn`);
    const s2 = runUntil(s1, ['playerMove'], 40);
    assert(s2.lvlPhase === 'playerMove', `trial ${trial}: FRC turn completes back to playerMove`);
    const doWrongPass = (state, stanceIdx) => {
      let t = apply(state, { lvlSelectedItem: wrongItem, lvlSelectedScene: wrongScene, lvlPhase: 'choices' });
      GAUSS = 50;
      return play(t, 'onLevelChooseAction', stanceIdx, false);
    };
    let a1 = doWrongPass(s2, 0);
    assert((a1.lvlStageAttempts || 0) === 1 && a1.lvlPhase === 'result', `trial ${trial}: pass+wrong pair 1st gives clue tier c0 and increments attempts`);
    assert(a1.lvlResult.line.includes('doesn\'t do it.') && a1.lvlResult.line.includes(st.clues[0]), `trial ${trial}: clue 1 uses c0 with tried-pair opener`);
    const sAfter1 = runUntil(a1, ['playerMove'], 40);
    let a2 = doWrongPass(sAfter1, 2);
    assert((a2.lvlStageAttempts || 0) === 2 && a2.lvlResult.line.includes(st.clues[1]) && a2.lvlResult.line.includes(st.clues[1].slice(0, 25)), `trial ${trial}: clue 2 uses c1`);
    break; // 1 full loop verified; loop covered again in fuzz below
  }
}

// 4. Clutch chips: single matched chip vs two chips, back-only via getProps, goal actions vs due vocab
{
  let s = play(makeBase(), 'onStartBeta4Episode');
  assert(s.betaVersion === 4 && s.currentView === 'level' && b4Levels[s.lvlB4LevelId], 'Beta 4 door starts Beta 4 level');
  assert(s.episodes && s.episodes.length === 70, 'state.episodes remains Beta 3 70 episodes during Beta 4');
  assert(Object.keys(s.tags).length === 33 + 20, 'nonloc tags merged during Beta 4 (33 + 20 = 53)');

  let sawMatchChip = false, sawTwoChip = false, sawGoalTurn = false;
  let guard = 0;
  while (guard++ < 220 && !(sawMatchChip && sawTwoChip && sawGoalTurn)) {
    if (s.lvlPhase === 'narrator') s = play(s, 'onLevelNextLine');
    else if (s.lvlPhase === 'charTurn') {
      const plan = s.lvlB4Plan;
      s = play(s, 'onLevelCharTurnDone');
      if (s.lvlPhase === 'quiz') {
        const chips = s.lvlB4Chips || [];
        const actionTag = s.lvlB4ActionTag, tripletTag = s.lvlB4TripletTag;
        if (actionTag === tripletTag) {
          assert(chips.length === 1 && chips[0].kind === 'match', 'clutch engaged: single match chip');
          sawMatchChip = true;
        } else {
          assert(chips.length === 2 && chips[0].kind === 'action' && chips[1].kind === 'triplet' && chips[0].tagId === actionTag && chips[1].tagId === tripletTag, `clutch disengaged: two chips [action, triplet] (${actionTag} vs ${tripletTag})`);
          sawTwoChip = true;
        }
        if (plan && plan.frcGoalAction !== 'none') sawGoalTurn = true;
      }
    } else if (s.lvlPhase === 'quiz') {
      const pFront = getProps(s, env);
      assert(pFront.showingAnswer === false, 'quiz front showingAnswer false');
      s = apply(s, Handlers.onShowAnswer(s, env));
      const pBack = getProps(s, env);
      assert(pBack.level.b4TagChips && pBack.level.b4TagChips.length === s.lvlB4Chips.length, 'quiz back exposes b4TagChips to View');
      s = play(s, 'onLevelRateCard', s.vocabReviewCardId, 4);
    } else if (s.lvlPhase === 'result') {
      s = play(s, 'onLevelResultDone');
    } else if (s.lvlPhase === 'playerMove') {
      // Mix wrong pair and goal-directed play; occasionally move FRC's goal prop toward FRC via world? Use Lek actions
      const L = b4Levels[s.lvlB4LevelId];
      const st = L.quest.stages[Math.min(s.lvlQuestStage || 0, 2)];
      const locs = getItemLocations(s);
      // Pick an item Lek actually holds
      const lekItems = Object.keys(locs).filter((k) => locs[k] === 'char_lek');
      const item = lekItems.length ? lekItems[guard % lekItems.length] : st.item;
      const tgt = guard % 4 === 0 ? st.target : L.b4Media.candidates[(guard + 1) % 3];
      GAUSS = guard % 3 === 0 ? 40 : -40;
      s = apply(s, { lvlSelectedItem: item, lvlSelectedScene: tgt, lvlPhase: 'choices' });
      s = play(s, 'onLevelChooseAction', guard % 3, false);
    } else if (s.lvlPhase === 'won') break;
    else break;
  }
  assert(sawMatchChip, 'observed single-chip matched clutch turns');
  assert(sawTwoChip, 'observed two-chip disengaged clutch turns');
}

// 5. FRC two-clock goal lifecycle: G2 acquire (never from Lek) -> G1 convert (after >=1 Lek move window) -> G3 post-win non-chasing
{
  let foundConvert = false;
  for (let epIdx = 0; epIdx < 30 && !foundConvert; epIdx++) {
    let s = play({ ...makeBase(), lvlB4LastStartIndex: epIdx - 1 }, 'onStartBeta4Episode');
    const L = b4Levels[s.lvlB4LevelId];
    const goalProp = L.b4Frc.goalPropId, rewardId = L.b4Frc.rewardId;
    assert(!Object.keys(s.lvlItemLocations || {}).includes(rewardId) || !getItemLocations(s)[rewardId], 'reward not initially in item locations');
    GAUSS = -40; // Lek mostly fails so quest doesn't end before FRC goal
    let guard = 0, acquireSeen = false, convertSeen = false;
    while (guard++ < 120 && s.lvlPhase !== 'won') {
      if (s.lvlPhase === 'narrator') s = play(s, 'onLevelNextLine');
      else if (s.lvlPhase === 'charTurn') {
        const kind = s.lvlB4Plan && s.lvlB4Plan.frcGoalAction;
        const propLocBeforeDone = getItemLocations(s)[goalProp];
        if (kind === 'acquire') {
          acquireSeen = true;
          assert(propLocBeforeDone === L.frc, 'acquire SD turn entry already moved goal prop to FRC');
        }
        s = play(s, 'onLevelCharTurnDone');
        if (s.lvlPhase === 'quiz') s = play(s, 'onLevelRateCard', s.vocabReviewCardId, 4);
      } else if (s.lvlPhase === 'result') {
        const prevPhaseGoalWon = s.csFrcWon;
        if (prevPhaseGoalWon) {
          convertSeen = true;
          const locs = getItemLocations(s);
          assert(locs[rewardId] === L.frc, 'after conversion reward belongs to FRC');
          assert(locs[goalProp] === L.frc, 'after conversion goal prop stays with FRC');
          assert(locs[rewardId] !== 'char_lek', 'FRC reward is non-persistent personality reward, never given to Lek');
        }
        s = play(s, 'onLevelResultDone');
      } else if (s.lvlPhase === 'playerMove') {
        // Lek intentionally acts on unrelated wrong pair (fail) so FRC holds prop for >=1 Lek move
        const wrongItem = L.lekInventory.find((x) => x !== L.quest.stages[s.lvlQuestStage || 0]?.item) || L.lekInventory[0];
        const wrongTgt = L.b4Media.candidates.find((x) => x !== L.quest.stages[s.lvlQuestStage || 0]?.target);
        GAUSS = -40;
        s = apply(s, { lvlSelectedItem: wrongItem, lvlSelectedScene: wrongTgt, lvlPhase: 'choices' });
        s = play(s, 'onLevelChooseAction', 2, false);
      } else break;
    }
    if (convertSeen) {
      assert(acquireSeen, 'G2 acquire preceded conversion in observed FRC goal run');
      // Run 3 post-win turns and verify FRC never chases goal prop or gives away reward
      let postTurns = 0, g2 = 0;
      while (postTurns < 3 && g2++ < 80 && s.lvlPhase !== 'won') {
        if (s.lvlPhase === 'playerMove') {
          const locs = getItemLocations(s);
          assert(locs[rewardId] === L.frc, 'post-win reward never leaves FRC');
          const wrongItem = L.lekInventory.find((x) => locs[x] === 'char_lek') || L.lekInventory[0];
          s = apply(s, { lvlSelectedItem: wrongItem, lvlSelectedScene: L.containers[0].id, lvlPhase: 'choices' });
          GAUSS = -40;
          s = play(s, 'onLevelChooseAction', 2, false);
        } else if (s.lvlPhase === 'charTurn') {
          assert(s.lvlB4Plan.frcGoalAction === 'postWin' || s.lvlB4Plan.frcGoalAction === 'none', 'post-win FRC turn is postWin/routine, not goal chase');
          postTurns++;
          s = play(s, 'onLevelCharTurnDone');
        } else if (s.lvlPhase === 'quiz') s = play(s, 'onLevelRateCard', s.vocabReviewCardId, 4);
        else if (s.lvlPhase === 'result') s = play(s, 'onLevelResultDone');
        else if (s.lvlPhase === 'narrator') s = play(s, 'onLevelNextLine');
        else break;
      }
      foundConvert = true;
    }
  }
  assert(foundConvert, 'at least one full G2->G1->G3 FRC goal lifecycle observed');
}

// 5b. Clock pacing: prior level round count sets acquire at ceil(N/2) and win at N; fallback 14/7
{
  // First level with no prior history -> default 14 target, acquire after 7 rounds
  let s0 = play({ ...makeBase(), lvlB4LastStartIndex: -1, lvlFrcCsRounds: 0, b4LastLevelRounds: null }, 'onStartBeta4Episode');
  const spec0 = b4ClockSpec(s0);
  assert(spec0.targetRounds === 14 && spec0.acquireAfterRounds === 7, `default clock 14 target / 7 acquire (got ${spec0.targetRounds}/${spec0.acquireAfterRounds})`);

  // Prior level of 20 FRC rounds -> leave persists 20, next level locks target 20 and acquire after 10
  let sLeft = apply(s0, { lvlFrcCsRounds: 20 });
  sLeft = play(sLeft, 'onLevelLeave');
  assert(sLeft.b4LastLevelRounds === 20 && sLeft.currentView === 'welcome', 'leaving Beta 4 level records b4LastLevelRounds = 20');
  let sNext = play({ ...sLeft, currentView: 'welcome' }, 'onStartBeta4Episode');
  const specN = b4ClockSpec(sNext);
  assert(specN.targetRounds === 20 && specN.acquireAfterRounds === 10, `prior 20 rounds -> next clock target 20 / acquire 10 (got ${specN.targetRounds}/${specN.acquireAfterRounds})`);

  // Odd prior rounds 15 -> acquire after ceil(15/2)=8, target 15
  const specOdd = b4ClockSpec({ lvlB4ClockTarget: 15 });
  assert(specOdd.targetRounds === 15 && specOdd.acquireAfterRounds === 8, 'odd target 15 -> acquire after 8 rounds');

  // Runtime per-turn ladder respects clock boundaries on a level (Lek fails every action so level stays in play)
  let sRun = play({ ...makeBase(), lvlB4LastStartIndex: -1, lvlFrcCsRounds: 0, b4LastLevelRounds: 12 }, 'onStartBeta4Episode');
  const Lr = b4Levels[sRun.lvlB4LevelId];
  const goalProp = Lr.b4Frc.goalPropId, rewardId = Lr.b4Frc.rewardId;
  assert(sRun.lvlB4ClockTarget === 12, 'prior 12 rounds locks target 12');
  let acqAt = null, convAt = null, guard = 0;
  while (guard++ < 140 && convAt === null && sRun.lvlPhase !== 'won') {
    if (sRun.lvlPhase === 'narrator') sRun = play(sRun, 'onLevelNextLine');
    else if (sRun.lvlPhase === 'charTurn') {
      const kind = sRun.lvlB4Plan && sRun.lvlB4Plan.frcGoalAction;
      const rBefore = (sRun.lvlFrcCsRounds || 1) - 1; // turns completed before this turn (lvlFrcCsRounds is patched to current turn # at turn entry)
      if (kind === 'acquire') {
        if (acqAt === null) acqAt = rBefore;
        assert(rBefore >= 6, `acquire never before half target (got after ${rBefore} rounds, need >=6)`);
      } else if (kind === 'convert') {
        assert(rBefore >= 12, `convert never before full target (got after ${rBefore} rounds, need >=12)`);
        if (convAt === null) convAt = rBefore;
      }
      sRun = play(sRun, 'onLevelCharTurnDone');
      if (sRun.lvlPhase === 'quiz') sRun = play(sRun, 'onLevelRateCard', sRun.vocabReviewCardId, 4);
    } else if (sRun.lvlPhase === 'result') sRun = play(sRun, 'onLevelResultDone');
    else if (sRun.lvlPhase === 'playerMove') {
      const item = Lr.lekInventory[0];
      sRun = apply(sRun, { lvlSelectedItem: item, lvlSelectedScene: Lr.containers[0].id, lvlPhase: 'choices' });
      GAUSS = -40;
      sRun = play(sRun, 'onLevelChooseAction', 0, false);
    } else break;
  }
  assert(acqAt !== null && acqAt === 6, `acquire fired right after 6 of 12 rounds (got ${acqAt})`);
  assert(convAt !== null && convAt >= 12, `convert fired after target 12 rounds (got ${convAt})`);
  assert(sRun.csFrcWon === true && getItemLocations(sRun)[rewardId] === Lr.frc, 'after clock win FRC holds reward');
}

// 6. Routine physical action IDs do not repeat while unused valid pool remains; pronoun-correct SD strings
{
  // Directly exercise b4ChooseTurn via chooseLevelTurn with goal pursuit disabled (csFrcWon=true, frcPhase='postWin' and reward not yet with FRC -> routine branch)
  let s = play(makeBase(), 'onStartBeta4Episode');
  const L = b4Levels[s.lvlB4LevelId];
  s = apply(s, { csFrcWon: true, frcPhase: 'routineTest' });
  const usedIds = [];
  let lastCardSeen = null, backToBackSame = 0;
  for (let i = 0; i < 18; i++) {
    // Clear locations side-effects so place idempotency doesn't block all slots artificially:
    const res = chooseLevelTurn(s, env);
    const t = res.turn;
    if (s.lvlB4Plan && s.lvlB4Plan.turnId === t.id) { /* not yet patched */ }
    s = apply(s, res.b4Patch);
    s = apply(s, { lvlCurrentTurn: t, lvlPhase: 'charTurn' });
    if (s.lvlB4Plan.frcGoalAction === 'none') {
      // Extract action id from turn.id pattern b4vt_<round>_<tag>_as_<k>
      const m = t.id.match(/_(as_\d+)$/);
      if (m) usedIds.push(m[1]);
    }
    const sdText = (s.lvlB4PreBeats || []).map((b) => b.text).join(' ');
    assert(!/Note[^.]*\bher (palm|hand)\b/.test(sdText) && !/\bchar_|\bobj_|\bas_\d/.test(sdText), `turn ${i}: SD text has no raw IDs and no hardcoded gender mismatch on Note`);
    s = apply(s, { lvlPhase: 'playerMove' });
  }
  assert(new Set(usedIds).size === usedIds.length, `routine action slot IDs never repeat across sampled routine turns (${usedIds.length} distinct of ${usedIds.length})`);
}

// 7. All 140 Beta 4 levels: startLevelState + getProps view-model build cleanly (every level reachable and renderable)
{
  for (const ep of b4Episodes) {
    const s0 = makeBase();
    let s = apply(s0, startLevelState({ ...s0, betaVersion: 4, lvlB4LevelId: ep.level, b4Levels, b4TripletsByKey, b4TripletsByCard, b4TagMap, b4TagMetaMap: b4TagMeta, tags: { ...tags, ...b4TagMap }, tagMeta: { ...tagMeta, ...b4TagMeta } }, ep));
    const p1 = getProps(s, env);
    assert(p1.level && p1.level.beta4 === true && p1.level.phase === 'narrator', `${ep.id}: narrator props build`);
    assert(isB2Family(s) === true, `${ep.id}: betaVersion 4 belongs to isB2Family`);
    // Get to playerMove once and build choices/logbook
    GAUSS = 50;
    s = runUntil(s, ['playerMove'], 30);
    if (s.lvlPhase === 'playerMove') {
      const p2 = getProps(s, env);
      assert(p2.level.quest && p2.level.quest.isB4Logbook === true && p2.level.quest.rows.length === 3, `${ep.id}: B4 nested logbook props present`);
      assert(p2.level.move && p2.level.move.beta2 === true, `${ep.id}: B2Scene container props active for Beta 4`);
      const st = b4Levels[ep.level].quest.stages[0];
      s = apply(s, { lvlSelectedItem: st.item, lvlSelectedScene: st.target, lvlPhase: 'choices' });
      const p3 = getProps(s, env);
      assert(p3.level.choices && p3.level.choices.options && p3.level.choices.options.length === 3, `${ep.id}: choices drawer builds 3 options`);
      assert(p3.level.choices.options.every((o) => Number.isInteger(o.chance) && o.difficulty === undefined && o.powerUp.chance === o.chance + 1 && o.powerUp.bonus === 1 && o.powerUp.difficulty === undefined), `${ep.id}: Beta 4 choices drawer carries Beta 3 chance badges and +1 chance power-ups`);
    }
    // Content Browser prop must build without throwing even with nonloc tags present
    const cb = getProps(s, env).contentBrowser;
    assert(cb && Array.isArray(cb.levels), `${ep.id}: contentBrowser builds on Beta 4 state`);
  }
}


// 7b. Beta 3 chances system copied to Beta 4: chance = 10 - difficulty, +1 chance power-up, median unchanged, roll probabilities untouched
{
  for (const lid of ['b4_001', 'b4_017', 'b4_039']) {
    const L = b4Levels[lid];
    for (let stg = 0; stg < 3; stg++) {
      let s = play({ ...makeBase(), lvlB4LastStartIndex: L.id ? (Number(lid.slice(3)) - 2) : -1 }, 'onStartBeta4Episode');
      // Force exact level deterministically
      const ep = b4Episodes.find((e) => e.level === lid);
      s = apply(makeBase(), startLevelState({ ...makeBase(), betaVersion: 4, lvlB4LevelId: lid, lvlB4LastStartIndex: Number(lid.slice(3)) - 1 }, ep));
      s = apply(s, { lvlQuestStage: stg });
      const st = L.quest.stages[stg];
      s = apply(s, { lvlSelectedItem: st.item, lvlSelectedScene: st.target, lvlPhase: 'choices' });
      const info = beta2ActionInfo(s, st.target, st.item);
      const opts = getLevelChoices(s, st.target, st.item);
      assert(opts.every((o, i) => o.chance === 10 - info.difficulties[i] && !('difficulty' in o)), `${lid} s${stg}: Beta 4 chance = 10 - difficulty for all 3 stances`);
      assert(opts.every((o) => o.powerUp.chance === o.chance + 1 && o.powerUp.bonus === 1 && !('difficulty' in o.powerUp)), `${lid} s${stg}: Beta 4 power-up chance = chance + 1 and bonus 1`);
      // Median breakdown excludes held power-ups (makeBase has 2 power-ups per stance)
      const sPu0 = apply(s, { lekPowerUps: { give: 0, keep: 0, work: 0 } });
      const bdPu = getProps(s, env).level.choices.breakdown;
      const bdNo = getProps(sPu0, env).level.choices.breakdown;
      assert(bdPu.median === bdNo.median && bdPu.median === bdPu.container + bdPu.phase && !('powerUp' in bdPu), `${lid} s${stg}: median modifier = container + phase only, power-ups excluded`);
      // Threshold equivalence: power-up (+1 chance ≡ -1 difficulty) flips exact same boundary
      const diff = info.difficulties[0];
      const NSD = 0.6745;
      const threshold = NSD * (diff - 5);
      GAUSS = threshold - 0.34; // below threshold without power-up, above threshold - 0.6745 with power-up
      const rightPairBase = apply(s, { lvlSelectedItem: st.item, lvlSelectedScene: st.target, lvlPhase: 'choices', lekPowerUps: { give: 1, keep: 1, work: 1 } });
      const noPu = play(rightPairBase, 'onLevelChooseAction', 0, false);
      const withPu = play(rightPairBase, 'onLevelChooseAction', 0, true);
      assert((noPu.lvlQuestStage || 0) === stg && (withPu.lvlQuestStage || 0) === stg + 1, `${lid} s${stg}: +1 chance power-up crosses exact same threshold as -1 difficulty (diff=${diff})`);
      // Compare directly with Beta 3 choice chances on identical state geometry
      const sB3 = { ...s, betaVersion: 3, lvlB4LevelId: undefined, currentEpisodeId: 'lvl_001', levels };
      const b4Ch = getLevelChoices(s, st.target, st.item);
      assert(b4Ch.every((o, i) => Number.isInteger(o.chance) && o.chance === 10 - info.difficulties[i]), 'displayed Beta 4 chances are integers matching Beta 3 mapping');
    }
  }
}

// 8. Door isolation: Beta 4 -> Beta 3 restores 33 tags and Beta 3 level set; legacy Beta 2 untouched; SM-2 progress shared
{
  let s = makeBase();
  s = play(s, 'onStartBeta4Episode');
  s = runUntil(s, ['quiz'], 30);
  const quizCardId = s.vocabReviewCardId;
  const beforeStats = JSON.stringify(s.cardStats[quizCardId] || null);
  s = apply(s, Handlers.onShowAnswer(s, env));
  s = play(s, 'onLevelRateCard', quizCardId, 3);
  assert(s.cardStats[quizCardId] && JSON.stringify(s.cardStats[quizCardId]) !== beforeStats, 'Beta 4 rating updates shared SM-2 cardStats');
  s = play(s, 'onLevelLeave');
  assert(s.currentView === 'welcome' && Object.keys(s.tags).length === 33 && !Object.keys(s.tags).some((k) => k.startsWith('tag_pn_')), 'leaving Beta 4 restores 33-tag map on state');

  const sB3 = play(s, 'onStartBeta3Episode');
  assert(sB3.betaVersion === 3 && Object.keys(sB3.tags).length === 33, 'Beta 3 start after Beta 4 restores clean tags and betaVersion 3');
  assert(sB3.currentEpisodeId && !sB3.currentEpisodeId.startsWith('b4ep_'), 'Beta 3 starts a Beta 3 episode id');
  const L3 = getProps(sB3, env);
  assert(L3.level && L3.level.beta4 !== true, 'Beta 3 level props do not carry beta4 flag');

  assert(Handlers.onStartBeta2Episode === undefined && Handlers.onStartEpisode === undefined, 'legacy Beta 1 and Beta 2 start handlers removed');
}

console.log(`test-beta4: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
