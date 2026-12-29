// All-70-level quantitative comparison of tag strategies using real chooseLevelTurn + pickLevelQuizCard via handlers
import { chooseLevelTurn, pickLevelQuizCard, pickDirectDueCardForTag, getLevel } from '../../src/controller/controller.js';
import { loadCms, seedDeck, makeBaseState, startSpecificLevel, makeEnv, play, rngFromSeed, gaussFromRng } from './common.mjs';
import { buildOptionATagMaps, canonicalNonlocSlotTags } from './variants.mjs';
import { cacheGet } from './common.mjs';

const cms = loadCms();
const nonlocTags = cacheGet('nonloc_tags_v2');
const tagMaps = buildOptionATagMaps(cms);
const nonlocMap = Object.fromEntries(nonlocTags.map((t) => [t.id, t.vocab_item_ids]));

function runStrategy(L0, strategy, seedNum) {
  const rng = rngFromSeed(seedNum);
  const gauss = gaussFromRng(rng);
  const env = makeEnv(cms, gauss);
  let L = L0, tagsMap = cms.tags, tagsArr = cms.tagsArr;
  if (strategy === 'optA_mod') L = { ...L, turns: L.turns.filter((t) => tagMaps.moderate[L.location].includes(t.tag)) };
  if (strategy === 'optA_strict') {
    const kept = L.turns.filter((t) => tagMaps.strict[L.location].includes(t.tag));
    L = { ...L, turns: kept.length ? kept : L.turns.slice(0, 2) };
  }
  if (strategy === 'optB_nonloc') {
    const slotTags = canonicalNonlocSlotTags(nonlocTags, L);
    L = { ...L, turns: L.turns.map((t, i) => ({ ...t, tag: slotTags[i] })) };
    tagsMap = { ...cms.tags, ...nonlocMap };
    tagsArr = [...cms.tagsArr, ...nonlocTags];
  }
  const focusTags = [...new Set(L.turns.map((t) => t.tag))].slice(0, 4);
  const deck = seedDeck(cms, L, seedNum, { focusTags, outsideDue: 40, focusDuePerTag: 2 });
  let state = makeBaseState(cms, L, tagsMap, tagsArr, deck);
  state = startSpecificLevel(state, env, L);
  state = { ...state, lvlPhase: 'playerMove', lvlNarratorQueue: [], betaVersion: 3 };
  env.content.tags = tagsMap;

  const lvlTagSet = new Set(L.turns.map((t) => t.tag));
  const totalTags = Object.keys(tagsMap).length;
  const initDueVids = new Set();
  for (const c of deck.allCards) {
    const st = deck.cardStats[c.id];
    if (st && st.lastReviewed < 20805) initDueVids.add(c.vocabId);
  }
  let dueTotal = 0, dueCovered = 0;
  for (const v of initDueVids) {
    dueTotal++;
    const inLvl = [...(lvlTagSet)].some((tg) => (tagsMap[tg] || []).includes(v));
    if (inLvl) dueCovered++;
  }

  let valveRedirects = 0, quizzes = 0, turnsTaken = 0;
  const turnIds = [];
  for (let r = 0; r < 14; r++) {
    const { turn } = chooseLevelTurn(state, env);
    if (!turn) break;
    turnIds.push(turn.id);
    turnsTaken++;
    state = { ...state, lvlPhase: 'charTurn', lvlCurrentTurn: turn, lvlTurnIndex: (state.lvlTurnIndex || 0) + 1, lvlTurnsUsed: [...(state.lvlTurnsUsed || []), turn.id] };
    state = play(state, env, 'onLevelCharTurnDone');
    if (state.lvlPhase === 'quiz') {
      quizzes++;
      const card = state.cards.find((c) => c.id === state.vocabReviewCardId);
      if (card && !(tagsMap[turn.tag] || []).includes(card.vocabId)) valveRedirects++;
      if (state.toast && state.toast.includes('backlog valve')) { /* counted in card mismatch */ }
      state = play(state, env, 'onLevelRateCard', card.id, 4);
    }
    if (state.lvlPhase === 'result') state = play(state, env, 'onLevelResultDone');
    if (state.lvlPhase === 'playerMove') state = { ...state, lvlPhase: 'playerMove' };
    state = { ...state, toast: null };
  }
  const uniqueTurns = new Set(turnIds).size;
  const maxTurnRepeats = Math.max(...Object.values(turnIds.reduce((m, id) => { m[id] = (m[id] || 0) + 1; return m; }, {})));
  return { distinctTurnTags: lvlTagSet.size, totalTags, turnCount: L.turns.length, valveRedirects, quizzes, uniqueTurnsIn14: uniqueTurns, maxTurnRepeats, dueCoveredPct: dueTotal ? dueCovered / dueTotal : 1 };
}

const out = {};
for (const strat of ['beta3_orig', 'optA_mod', 'optA_strict', 'optB_nonloc']) {
  const all = [];
  for (const L of Object.values(cms.levels)) {
    for (const s of [11, 22, 33]) all.push(runStrategy(L, strat, s));
  }
  const avg = (f) => +(all.reduce((a, x) => a + f(x), 0) / all.length).toFixed(3);
  out[strat] = {
    meanTurnPoolSize: avg((x) => x.turnCount),
    meanDistinctTagsInTurns: avg((x) => x.distinctTurnTags),
    meanTagPoolTotal: avg((x) => x.totalTags),
    valveRedirectQuizzesOutOf14: avg((x) => x.valveRedirects),
    levelsWithAnyValveRedirectPct: +(all.filter((x) => x.valveRedirects > 0).length / all.length).toFixed(3),
    meanUniqueFrcActionsIn14: avg((x) => x.uniqueTurnsIn14),
    meanMaxRepeatsOfOneAction: avg((x) => x.maxTurnRepeats),
    initDueCoveredByLevelTagsPct: +(avg((x) => x.dueCoveredPct) * 100).toFixed(1),
  };
}
console.log(JSON.stringify(out, null, 2));
import { writeFileSync } from 'fs';
writeFileSync('/mnt/agents/work/b4/results/quant_tag_strategies.json', JSON.stringify(out, null, 2));
