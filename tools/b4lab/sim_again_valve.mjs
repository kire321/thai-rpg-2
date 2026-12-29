// Again-rating -> valve frequency under FRC turn repetition policies (uses real SM-2 handlers & calculateCounters via onLevelCharTurnDone toast)
import { chooseLevelTurn, pickDirectDueCardForTag, turnTagUrgency } from '../../src/controller/controller.js';
import { loadCms, makeBaseState, startSpecificLevel, makeEnv, play, rngFromSeed, gaussFromRng, FIXED_DAY } from './common.mjs';
import { cacheGet } from './common.mjs';
import { canonicalNonlocSlotTags } from './variants.mjs';

const cms = loadCms();
const nonlocTags = cacheGet('nonloc_tags_v2');
const nonlocMap = Object.fromEntries(nonlocTags.map((t) => [t.id, t.vocab_item_ids]));

// Custom chooser over an allowed pool using the exact b3v4 due-first ranking
function chooseFromPool(state, env, pool) {
  const turns = pool;
  if (!turns.length) return { turn: null, nextIndex: state.lvlTurnIndex || 0 };
  const start = (state.lvlTurnIndex || 0) % Math.max(1, state.lvlFullTurns.length);
  const used = state.lvlTurnsUsed || [];
  const counts = {};
  for (const id of used) counts[id] = (counts[id] || 0) + 1;
  const dueTurns = [];
  for (let idx = 0; idx < turns.length; idx++) {
    const t = turns[idx];
    const due = pickDirectDueCardForTag(state, env, t.tag);
    if (due) dueTurns.push({ t, due, cnt: counts[t.id] || 0 });
  }
  if (dueTurns.length) {
    dueTurns.sort((a, b) => {
      const aA = a.due.againRank >= 0 ? 0 : 1, bA = b.due.againRank >= 0 ? 0 : 1;
      if (aA !== bA) return aA - bA;
      if (aA === 0 && a.due.againRank !== b.due.againRank) return a.due.againRank - b.due.againRank;
      if (a.due.dueDate !== b.due.dueDate) return a.due.dueDate - b.due.dueDate;
      if (a.cnt !== b.cnt) return a.cnt - b.cnt;
      return 0;
    });
    return { turn: dueTurns[0].t, nextIndex: state.lvlFullTurns.findIndex((x) => x.id === dueTurns[0].t.id) + 1 };
  }
  // no direct due in pool: urgency walk over pool preferring least-used
  let best = turns[0], bestScore = -1, bestCnt = Infinity;
  for (const t of turns) {
    const sc = turnTagUrgency(state, env, t.tag);
    const c = counts[t.id] || 0;
    if (sc > bestScore || (sc === bestScore && c < bestCnt)) { best = t; bestScore = sc; bestCnt = c; }
  }
  return { turn: best, nextIndex: state.lvlFullTurns.findIndex((x) => x.id === best.id) + 1 };
}

function buildDeckWithDue(L, targetInitialDue, rng, tagsMap) {
  const allCards = [];
  for (const v of cms.vocabItems) for (const dir of ['eng-thai', 'thai-eng']) allCards.push({ id: `card-${v.id}-${dir}`, vocabId: v.id, direction: dir, front: '', back: '' });
  const cardStats = {};
  // Reviewed non-due base on half the deck (so `new` = 10, `left` > 0; valve condition is due > new where new = allowance remaining today = 10)
  const ids = [...allCards].sort(() => rng() - 0.5);
  // Assign targetInitialDue distinct vocab to reviewed-due (both direction cards due via getCardDueDate? getDueDate uses cardStats[card.id] — set per card id so exact count of due CARDS controlled)
  let dueCards = 0;
  for (const c of ids) {
    if (dueCards < targetInitialDue && c.direction === 'eng-thai') {
      cardStats[c.id] = { repetitions: 3, interval: 4, ef: 2.5, lastReviewed: FIXED_DAY - 4, failedToday: false };
      dueCards++;
    } else if (rng() < 0.55) {
      cardStats[c.id] = { repetitions: 3, interval: 15, ef: 2.5, lastReviewed: FIXED_DAY - 3, failedToday: false };
    }
  }
  return { allCards, cardStats };
}

function runOne(L, strategy, tagsMap, pAgain, initialDueCards, nRounds, seedNum, nonlocMode) {
  const rng = rngFromSeed(seedNum);
  const env = makeEnv(cms, gaussFromRng(rng));
  const Luse = nonlocMode ? { ...L, turns: L.turns.map((t, i) => ({ ...t, tag: canonicalNonlocSlotTags(nonlocTags, L)[i] })) } : L;
  const deck = buildDeckWithDue(Luse, initialDueCards, rng, tagsMap);
  let s = makeBaseState(cms, Luse, tagsMap, cms.tagsArr, { allCards: deck.allCards, cardStats: deck.cardStats });
  s = startSpecificLevel(s, env, Luse);
  s = { ...s, lvlPhase: 'playerMove', lvlNarratorQueue: [], betaVersion: 3, newCardsRatedToday: 0, newCardsRatedTodayDay: FIXED_DAY, lvlFullTurns: Luse.turns };
  env.content.tags = tagsMap;

  let strictValveToasts = 0, outOfTagPicks = 0, repeats = 0;
  const turnCounts = {};
  let againRatingsGiven = 0;

  for (let r = 0; r < nRounds; r++) {
    const allTurns = Luse.turns;
    let turn = null;
    if (strategy === 'R0_b3v4_repeat') {
      const res = chooseLevelTurn({ ...s, lvlTurnIndex: s.lvlTurnIndex % allTurns.length }, env);
      turn = res.turn;
    } else if (strategy === 'R1_no_repeat') {
      const unused = allTurns.filter((t) => !(turnCounts[t.id] > 0));
      turn = chooseFromPool({ ...s, lvlFullTurns: allTurns }, env, unused.length ? unused : allTurns).turn; // pool resets only after ALL 24 used
    } else if (strategy === 'R1_strict_no_repeat') {
      const unused = allTurns.filter((t) => !(turnCounts[t.id] > 0));
      if (!unused.length) break; // truly never repeat in level
      turn = chooseFromPool({ ...s, lvlFullTurns: allTurns }, env, unused).turn;
    } else if (strategy === 'R2_repeat_for_again_only') {
      const againTurns = allTurns.filter((t) => {
        const d = pickDirectDueCardForTag(s, env, t.tag);
        return d && d.againRank >= 0;
      });
      const unused = allTurns.filter((t) => !(turnCounts[t.id] > 0));
      if (againTurns.length) turn = chooseFromPool({ ...s, lvlFullTurns: allTurns }, env, againTurns).turn;
      else turn = chooseFromPool({ ...s, lvlFullTurns: allTurns }, env, unused.length ? unused : allTurns).turn;
    } else if (strategy === 'R3_again_turn_swapped') {
      // Like R2 (Again tags can repeat), EXCEPT if a tag has 2 turns in level prefer unused twin; handled by pool filter
      const againTags = new Set();
      for (const t of allTurns) { const d = pickDirectDueCardForTag(s, env, t.tag); if (d && d.againRank >= 0) againTags.add(t.tag); }
      const allowed = allTurns.filter((t) => !(turnCounts[t.id] > 0) || againTags.has(t.tag));
      turn = chooseFromPool({ ...s, lvlFullTurns: allTurns }, env, allowed.length ? allowed : allTurns).turn;
    }

    if (turnCounts[turn.id]) repeats++;
    turnCounts[turn.id] = (turnCounts[turn.id] || 0) + 1;
    const beforeTurnsTaken = s.lvlTurnsTaken || 0;
    s = { ...s, lvlPhase: 'charTurn', lvlCurrentTurn: turn, lvlTurnIndex: s.lvlFullTurns.findIndex((x) => x.id === turn.id) + 1, lvlTurnsUsed: [...(s.lvlTurnsUsed || []), turn.id] };
    s = play(s, env, 'onLevelCharTurnDone');
    if (s.lvlPhase === 'quiz') {
      const card = s.cards.find((c) => c.id === s.vocabReviewCardId);
      const inTag = card && (tagsMap[turn.tag] || []).includes(card.vocabId);
      if (!inTag) outOfTagPicks++;
      if (s.toast && s.toast.includes('backlog valve')) strictValveToasts++;
      const q = rng() < pAgain ? 2 : 4;
      if (q === 2) againRatingsGiven++;
      if (card) s = play(s, env, 'onLevelRateCard', card.id, q);
    }
    if (s.lvlPhase === 'result') s = play(s, env, 'onLevelResultDone');
    s = { ...s, toast: null, lvlPhase: s.lvlPhase === 'playerMove' ? 'playerMove' : s.lvlPhase };
    if (s.lvlPhase !== 'playerMove') break;
  }
  return { strictValveToasts, outOfTagPicks, repeats, againRatingsGiven, leftoverAgainQueue: (s.againQueue || []).length, quizzes: Object.values(turnCounts).reduce((a, b) => a + b, 0) };
}

const strategies = ['R0_b3v4_repeat', 'R1_no_repeat', 'R2_repeat_for_again_only', 'R1_strict_no_repeat'];
const out = { calmLowBacklog: {}, morningSpikeBacklog: {}, nonloc20Tags: {} };
const levels = Object.values(cms.levels).slice(0, 70);

for (const [regime, initialDue] of [['calmLowBacklog', 8], ['morningSpikeBacklog', 45]]) {
  for (const pAgain of [0.05, 0.15, 0.25, 0.40]) {
    out[regime][pAgain] = {};
    for (const st of strategies) {
      const res = [];
      let i = 0;
      for (const L of levels) for (let s = 0; s < 4; s++) res.push(runOne(L, st, cms.tags, pAgain, initialDue, 14, 1000 + i++, false));
      const n = res.length;
      out[regime][pAgain][st] = {
        pValve1plusPct: +(100 * res.filter((x) => x.strictValveToasts >= 1).length / n).toFixed(1),
        pValve2plusPct: +(100 * res.filter((x) => x.strictValveToasts >= 2).length / n).toFixed(1),
        meanValvePerLevel: +(res.reduce((a, x) => a + x.strictValveToasts, 0) / n).toFixed(2),
        meanOutOfTagCardsPerLevel: +(res.reduce((a, x) => a + x.outOfTagPicks, 0) / n).toFixed(2),
        meanAgainGiven: +(res.reduce((a, x) => a + x.againRatingsGiven, 0) / n).toFixed(2),
        meanLeftoverAgainQueueAtEnd: +(res.reduce((a, x) => a + x.leftoverAgainQueue, 0) / n).toFixed(2),
        meanRepeatedTurnsPerLevel: +(res.reduce((a, x) => a + x.repeats, 0) / n).toFixed(2),
      };
    }
  }
}
// Non-location 20-tag pool comparison at calibrated pAgain = 0.15, initial due 8 and 45
for (const initialDue of [8, 45]) {
  const key = `initialDue${initialDue}`;
  out.nonloc20Tags[key] = {};
  for (const st of strategies) {
    const res = [];
    let i = 0;
    for (const L of levels) for (let s = 0; s < 4; s++) res.push(runOne(L, st, { ...cms.tags, ...nonlocMap }, 0.15, initialDue, 14, 5000 + i++, true));
    const n = res.length;
    out.nonloc20Tags[key][st] = {
      pValve1plusPct: +(100 * res.filter((x) => x.strictValveToasts >= 1).length / n).toFixed(1),
      pValve2plusPct: +(100 * res.filter((x) => x.strictValveToasts >= 2).length / n).toFixed(1),
      meanOutOfTagCardsPerLevel: +(res.reduce((a, x) => a + x.outOfTagPicks, 0) / n).toFixed(2),
      meanLeftoverAgainQueueAtEnd: +(res.reduce((a, x) => a + x.leftoverAgainQueue, 0) / n).toFixed(2),
      meanRepeatedTurnsPerLevel: +(res.reduce((a, x) => a + x.repeats, 0) / n).toFixed(2),
    };
  }
}

import { writeFileSync } from 'fs';
writeFileSync('/mnt/agents/work/b4/results/again_valve_sim.json', JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
