// test-b3v4-round.mjs — 2026-12-28 eight-item home-stretch round:
//  1. FRC picks action tagged with most overdue due vocabulary, repeating
//     actions allowed; due-vocab actions exhausted before valve-triggering ones.
//  2. No trailing "qem" in stage directions.
//  3. Median modifier breakdown = container penalty + phase penalty ONLY (no
//     power-up row, no explanatory note).
//  4. Content browser exposes current-level data only when not on home screen.
//  5. Canonical pronouns (Bank male etc.) — reported examples fixed.
//  6. Grayed-out footer power-ups omit zero-count entries.
//  7. Object badges never render raw obj_ ids (cross-level name fallback).
//  8. Literal "FRC" acronym never appears in player-facing level/UI strings.

import { readFileSync, readdirSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import {
  getProps, Handlers, generateCards, startLevelState, getItemLocations,
  levelObjects, beta2ActionInfo, chooseLevelTurn, pickLevelQuizCard,
  pickDirectDueCardForTag,
} from '../controller/controller.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../..');
const cms = (f) => JSON.parse(readFileSync(join(root, 'public/cms', f), 'utf8'));

const vocabItems = cms('vocab_items.json');
const levelManifest = cms('level.json');
const tagsArr = cms('tags.json');
const charactersArr = cms('characters.json');
const placesArr = cms('places.json');
const episodes = cms('episodes.json');
const levels = {};
for (const f of readdirSync(join(root, 'public/cms/levels')).filter((f) => f.endsWith('.json'))) {
  const d = cms('levels/' + f);
  levels[d.id] = d;
}
const tags = Object.fromEntries(tagsArr.map((t) => [t.id, t.vocab_item_ids || []]));
const tagMeta = Object.fromEntries(tagsArr.map((t) => [t.id, t]));
const characters = Object.fromEntries(charactersArr.map((c) => [c.id, c]));
const places = Object.fromEntries(placesArr.map((p) => [p.id, p]));

const FIXED_DAY = 20810;
const env = {
  content: { pageTitles: [], vocabItems, level: levelManifest, tags, characters, places, tagMeta, episodes },
  time: {
    getTimestamp: () => FIXED_DAY * 86400000,
    getDayStart: () => FIXED_DAY * 86400000,
    getDaysSinceEpoch: () => FIXED_DAY,
  },
  beta2Rng: () => 0.5,
  beta2Gauss: () => 0,
  beta2PowerUpRng: () => 0.6,
};

let passed = 0, failed = 0;
function assert(cond, msg) {
  if (cond) passed++;
  else { failed++; console.error('FAIL:', msg); }
}
const apply = (s, u) => (u && Object.keys(u).length ? { ...s, ...u } : s);
const play = (s, evt, ...a) => apply(s, Handlers[evt](s, env, ...a));

const makeState = (over = {}) => ({
  betaVersion: 3, currentView: 'level', currentEpisodeId: episodes[0].id,
  level: levelManifest, levels, vocabItems, cards: generateCards(vocabItems),
  tags, tagMeta, characters, places, episodes,
  cardStats: {}, againQueue: [], lastQuizCardIds: [],
  episodePlays: {}, episodesPlayedToday: [],
  lekPowerUps: { give: 0, keep: 0, work: 0 }, lekStances: { give: 0, keep: 0, work: 0 },
  dateshift: 0, newCardsRatedToday: 0, newCardsRatedTodayDay: FIXED_DAY,
  ...over,
});

// ---------- 1. Exact most-overdue choice, repeats allowed, used-turn lock lifted ----------
{
  const synCards = [
    { id: 'c_old_a', vocabId: 'v1', direction: 'eng-thai' },
    { id: 'c_old_b', vocabId: 'v1', direction: 'thai-eng' },
    { id: 'c_newer1', vocabId: 'v2', direction: 'eng-thai' },
    { id: 'c_newer2', vocabId: 'v2b', direction: 'eng-thai' },
    { id: 'c_new', vocabId: 'v3', direction: 'eng-thai' },
    { id: 'c_again', vocabId: 'v4', direction: 'eng-thai' },
  ];
  const cardStats = {
    c_old_a: { repetitions: 2, interval: 5, ef: 2.5, lastReviewed: 20750, failedToday: false }, // due 20755
    c_old_b: { repetitions: 2, interval: 5, ef: 2.5, lastReviewed: 20756, failedToday: false }, // due 20761
    c_newer1: { repetitions: 1, interval: 2, ef: 2.5, lastReviewed: 20808, failedToday: false }, // due 20810
    c_newer2: { repetitions: 1, interval: 2, ef: 2.5, lastReviewed: 20808, failedToday: false }, // due 20810
    // c_new unseen
    // c_again reviewed today but in againQueue
  };
  cardStats.c_again = { repetitions: 1, interval: 1, ef: 2.5, lastReviewed: FIXED_DAY, failedToday: false };
  const synLevel = {
    id: 'syn_lvl', frc: 'char_bank', cast: ['char_bank'], objects: {}, lekInventory: [], sceneObjects: [],
    turns: [
      { id: 't_new', tag: 'tag_new', speaker: 'char_bank', uses: 'x' },
      { id: 't_newer', tag: 'tag_newer', speaker: 'char_bank', uses: 'x' },
      { id: 't_old', tag: 'tag_old', speaker: 'char_bank', uses: 'x' },
      { id: 't_again', tag: 'tag_again', speaker: 'char_bank', uses: 'x' },
    ],
  };
  const base = makeState({
    cards: synCards, cardStats, currentEpisodeId: 'syn_lvl', level: synLevel,
    levels: { syn_lvl: synLevel },
    tags: { tag_old: ['v1'], tag_newer: ['v2', 'v2b'], tag_new: ['v3'], tag_again: ['v4'] },
  });
  // Most overdue non-again due card is c_old_a (20755), beating tag_newer (2 due cards).
  let p = chooseLevelTurn({ ...base, lvlTurnIndex: 0, lvlTurnsUsed: [] }, env);
  assert(p.turn && p.turn.id === 't_old', `most overdue due card's action wins over newer multi-card tag (got ${p.turn && p.turn.id})`);
  assert(pickLevelQuizCard(base, env, p.turn.tag).id === 'c_old_a', 'picker serves that exact most overdue card');
  // Even after t_old was ALREADY used this cycle, it repeats while tag_old still has due vocab.
  const afterOne = {
    ...base, lvlTurnIndex: p.nextIndex, lvlTurnsUsed: ['t_old'],
    cardStats: { ...cardStats, c_old_a: { repetitions: 3, interval: 3, ef: 2.5, lastReviewed: FIXED_DAY, failedToday: false } },
  };
  p = chooseLevelTurn(afterOne, env);
  assert(p.turn && p.turn.id === 't_old', 'already-used action repeats while its tag still has due vocabulary');
  assert(pickLevelQuizCard(afterOne, env, p.turn.tag).id === 'c_old_b', 'next due card in same tag is served directly');
  // Again-queued card is most urgent of all.
  const withAgain = { ...afterOne, againQueue: ['c_again'] };
  p = chooseLevelTurn(withAgain, env);
  assert(p.turn && p.turn.id === 't_again' && pickLevelQuizCard(withAgain, env, p.turn.tag).id === 'c_again', 'again-queued card outranks all due cards');

  // After clearing all in-tag due cards, chooser no longer forces due turns.
  const clearedStats = {};
  for (const [k, st] of Object.entries(cardStats)) clearedStats[k] = { ...st, lastReviewed: FIXED_DAY, interval: 4, failedToday: false };
  const cleared = { ...base, cardStats: clearedStats, againQueue: [], lvlTurnIndex: 0, lvlTurnsUsed: [] };
  const remainingDirect = Object.keys(base.tags).filter((tg) => pickDirectDueCardForTag(cleared, env, tg));
  assert(remainingDirect.length === 0, 'no direct due cards remain after Good ratings');
}

// ---------- 1b. Real-handler FRC loop across all 70 levels in Beta 2 AND Beta 3 ----------
for (const betaVersion of [2, 3]) {
  let totalRounds = 0, valveViolations = 0, mismatchPicks = 0;
  for (const ep of episodes) {
    const L = levels[ep.level];
    const lvlVids = new Set();
    for (const t of L.turns) for (const vid of (tags[t.tag] || [])) lvlVids.add(vid);
    const allCards = generateCards(vocabItems);
    const cardStats = {};
    let outsideDue = 0;
    for (const c of allCards) {
      if (!lvlVids.has(c.vocabId) && outsideDue < 40) {
        cardStats[c.id] = { repetitions: 2, interval: 10, ef: 2.5, lastReviewed: 20770 + (outsideDue % 15), failedToday: false };
        outsideDue++;
      }
    }
    // Seed 6 due cards into two of the level's own tags.
    const tA = L.turns[0].tag, tB = L.turns[3].tag;
    let seeded = 0;
    for (const c of allCards) {
      if ((tags[tA].includes(c.vocabId) || tags[tB].includes(c.vocabId)) && seeded < 6) {
        cardStats[c.id] = { repetitions: 2, interval: 4, ef: 2.5, lastReviewed: 20801 + (seeded % 5), failedToday: false };
        seeded++;
      }
    }
    let s = makeState({
      betaVersion, currentEpisodeId: ep.id, cards: allCards, cardStats,
      currentView: 'level', lvlPhase: 'playerMove', lvlInventory: L.lekInventory,
    });
    s = apply(s, startLevelState(s, ep));
    s = { ...s, lvlPhase: 'playerMove', lvlNarratorQueue: [], lvlResult: null, toast: null };
    for (let r = 0; r < 20; r++) {
      const anyDirect = L.turns.some((t) => pickDirectDueCardForTag(s, env, t.tag));
      s = play(s, 'onLevelWait'); // enters charTurn with chosen turn
      if (s.lvlPhase !== 'charTurn' || !s.lvlCurrentTurn) break;
      const turn = s.lvlCurrentTurn;
      const directForChosen = pickDirectDueCardForTag(s, env, turn.tag);
      if (anyDirect && !directForChosen) mismatchPicks++;
      s = play(s, 'onLevelCharTurnDone');
      if (s.lvlPhase === 'result' && betaVersion === 2) s = play(s, 'onLevelResultDone');
      if (s.lvlPhase === 'quiz') {
        const card = s.cards.find((c) => c.id === s.vocabReviewCardId);
        const inTag = (tags[turn.tag] || []).includes(card && card.vocabId);
        if (anyDirect && (!inTag || (s.toast || '').includes('backlog valve'))) valveViolations++;
        totalRounds++;
        s = play(s, 'onLevelRateCard', s.vocabReviewCardId, 4); // never Again
      }
      if (s.lvlPhase === 'result') s = play(s, 'onLevelResultDone');
      s = { ...s, toast: null };
      if (s.lvlPhase === 'narrator' || s.lvlPhase === 'won') break;
      // Return to playerMove if Lek needs to act; here we just wait again on next round.
      if (s.lvlPhase !== 'playerMove') break;
    }
  }
  assert(totalRounds === 1400, `beta ${betaVersion}: exercised all ${totalRounds} expected FRC quizzes across 70 levels`);
  assert(mismatchPicks === 0, `beta ${betaVersion}: chooser never skips an available direct-due action (mismatches=${mismatchPicks})`);
  assert(valveViolations === 0, `beta ${betaVersion}: valve NEVER fires while an in-tag due action is available (violations=${valveViolations})`);
}

// ---------- 2 & 5 & 8. Content hygiene across all 70 level files ----------
for (const L of Object.values(levels)) {
  const allStr = JSON.stringify(L);
  assert(!/\bqem\b/i.test(allStr), `${L.id}: no qem anywhere`);
  assert(!/\bFRC\b/.test(allStr), `${L.id}: no literal FRC acronym in content`);
}
assert(levels.lvl_020.turns[23].stage_directions[0].includes('his own reflection'), 'Bank reflection stage direction uses his own');
assert(/and he wants one message/.test(levels.lvl_020.frcGoal.line) && /his name on it/.test(levels.lvl_020.frcGoal.line), 'Bank goal line uses he/his');
assert(!/\b(she|her|hers)\b/i.test(levels.lvl_020.turns.slice(13, 23).map((t) => t.stage_directions.join(' ')).join(' ')), 'Bank lvl_020 stage directions cluster all male pronouns');
const ep61 = episodes.find((e) => e.level === 'lvl_061');
const l61 = { ...makeState({ currentEpisodeId: ep61.id }), ...startLevelState(makeState({ currentEpisodeId: ep61.id }), ep61), lvlPhase: 'playerMove' };
const p61 = getProps(l61, env).level;
assert(p61.quest.statement.includes('Note wants') && !p61.quest.statement.includes('FRC'), 'lvl_061 logbook statement names Note, never FRC');

// ---------- 3. Median modifier = container + phase only; UI clean ----------
{
  const L = levels.lvl_003;
  const penObj = Object.keys(L.objects).find((id) => L.objects[id].penalty);
  for (const stageIdx of [0, (L.quest.stages || []).length - 1]) {
    const baseS = makeState({ betaVersion: 3, currentEpisodeId: 'lvl_003', lvlQuestStage: stageIdx, lekPowerUps: { give: 5, keep: 5, work: 5 } });
    const withPen = { ...baseS, lvlItemLocations: { ...(baseS.lvlItemLocations || {}), [penObj]: L.containers[0].id } };
    for (const st of [baseS, withPen]) {
      const bd = beta2ActionInfo(st, L.containers[0].id, st.lvlInventory ? st.lvlInventory[0] : Object.keys(L.objects)[0]).breakdown;
      assert(JSON.stringify(Object.keys(bd).sort()) === JSON.stringify(['container', 'median', 'phase']), `breakdown keys exact (${JSON.stringify(bd)})`);
      assert(bd.median === bd.container + bd.phase, 'median = container + phase');
    }
  }
  const viewSrc = readFileSync(join(root, 'src/view/View.tsx'), 'utf8');
  assert(!viewSrc.includes("{ label: 'power-up bonus'") && !viewSrc.includes('not part of the median modifier'), 'View median table has no power-up row or note');
}

// ---------- 4. Current level browser data present off home, absent on home, memo-safe ----------
{
  const homeP = getProps(makeState({ currentView: 'welcome', showContentBrowser: true }), env);
  assert(homeP.contentBrowser.currentLevel === null && homeP.contentBrowser.currentLevelId === null, 'home screen content browser has no current level');
  const epA = episodes[4], epB = episodes[9];
  const pA = getProps(makeState({ currentView: 'level', currentEpisodeId: epA.id, showContentBrowser: true }), env);
  assert(pA.contentBrowser.currentLevel && pA.contentBrowser.currentLevel.id === epA.level, `in-level browser current level = ${epA.level}`);
  // Switch levels WITHOUT changing levels ref — memo must not serve stale currentLevel.
  const pB = getProps({ ...makeState({ currentView: 'level', currentEpisodeId: epB.id, showContentBrowser: true }), levels }, env);
  assert(pB.contentBrowser.currentLevel && pB.contentBrowser.currentLevel.id === epB.level, `after level switch current level updates to ${epB.level}`);
  const cbSrc = readFileSync(join(root, 'src/view/ContentBrowser.tsx'), 'utf8');
  assert(cbSrc.includes("'Current level'") && cbSrc.includes('script slot') && !cbSrc.includes('>Turn {t.index}<'), 'ContentBrowser has Current level tab and script-slot labels, not Turn N order labels');
}

// ---------- 6. Grayed-out footer power-ups omit zero counts ----------
{
  for (const [pu, expected] of [
    [{ give: 0, keep: 0, work: 0 }, 0],
    [{ give: 2, keep: 0, work: 1 }, 2],
    [{ give: 1, keep: 1, work: 1 }, 3],
  ]) {
    const s = startLevelState(makeState({ betaVersion: 3, lekPowerUps: pu }), episodes[0]);
    const st = { ...makeState({ betaVersion: 3, lekPowerUps: pu }), ...s, lvlPhase: 'playerMove' };
    const fp = getProps(st, env).level.move.footer.powerUps;
    assert(fp.length === expected && fp.every((x) => x.count > 0), `lekPowerUps ${JSON.stringify(pu)} -> ${expected} footer badges (got ${fp.length})`);
  }
}

// ---------- 7. Object display names never fall back to raw obj_ ids ----------
{
  const noGimbal = Object.values(levels).find((L) => !L.objects.obj_gimbal);
  assert(!!noGimbal, 'found a level without obj_gimbal in local objects');
  const st = makeState({ currentEpisodeId: noGimbal.id, lvlItemLocations: { obj_gimbal: 'char_lek' } });
  assert(!('obj_gimbal' in getItemLocations(st)), 'stale cross-level obj_gimbal key ignored in foreign level');
  assert(levelObjects(st).obj_gimbal && levelObjects(st).obj_gimbal.name !== 'obj_gimbal', 'global object registry resolves obj_gimbal name');
  let rawBadgeNames = 0;
  for (const ep of episodes) {
    let s = makeState({ betaVersion: 3, currentEpisodeId: ep.id });
    s = apply(s, startLevelState(s, ep));
    const p = getProps({ ...s, lvlPhase: 'playerMove' }, env).level;
    for (const row of [...p.move.containers, p.move.footer]) {
      for (const o of row.objects) if (o.name === o.id || /^obj_/.test(o.name)) rawBadgeNames++;
    }
  }
  assert(rawBadgeNames === 0, 'all rendered object badges across 70 levels show display names, never raw ids');
}

// UI source must never render the acronym FRC directly to the player.
for (const f of ['src/view/View.tsx', 'src/view/ContentBrowser.tsx']) {
  const src = readFileSync(join(root, f), 'utf8').split('\n').filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*')).join('\n');
  assert(!/\bFRC\b/.test(src.replace(/whoseTurn === 'frc'/g, '').replace(/resultSource === 'frc'/g, '').replace(/'frc'/g, '')), `${f} contains no visible FRC acronym label`);
}

console.log(`\ntest-b3v4-round: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
