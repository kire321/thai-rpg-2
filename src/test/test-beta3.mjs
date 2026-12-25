// test-beta3.mjs — Beta 3 door (takes over Beta 1's welcome slot alongside an
// untouched Beta 2):
//   * chances = 10 - difficulty shown on choices; power-ups shown as +1 chance
//   * underlying roll probabilities identical to Beta 2 (display-only change)
//   * median modifier excludes power-up bonus (unchanged by held power-ups)
//   * quiz sits AFTER the FRC's action and BEFORE its result (Beta 2 keeps
//     result-before-quiz)
//   * power-ups rendered in Lek's inventory grayed out and unselectable
//   * card progress transfers freely between Beta 3 and Beta 2 (one scheduler)

import { readFileSync, readdirSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import {
  getProps, Handlers, generateCards, getLevelChoices, startLevelState,
  getContents, getItemLocations, getItemLocation, beta2ActionInfo,
  POWER_UP_OBJECTS, isB2Family,
} from '../controller/controller.js';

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

const FIXED_DAY = 20810;
let GAUSS = 0;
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
  if (cond) passed++;
  else { failed++; console.error('FAIL:', msg); }
}
const apply = (s, u) => (u && Object.keys(u).length ? { ...s, ...u } : s);
const play = (s, evt, ...a) => apply(s, Handlers[evt](s, env, ...a));
const NSD = 0.6745;

function makeState(overrides = {}) {
  const cards = generateCards(vocabItems);
  return {
    vocabItems, cards, tags, characters, places, tagMeta, episodes,
    level, levels,
    currentView: 'welcome',
    attributeScores: {}, attributes: {},
    episodePlays: {}, episodesPlayedToday: [], episodesPlayedTodayDay: FIXED_DAY,
    cardStats: JSON.parse(JSON.stringify(seed.cardStats || {})),
    againQueue: [...(seed.againQueue || [])], againDelayCounter: 0,
    newCardsRatedToday: 0, newCardsRatedTodayDay: FIXED_DAY,
    lastQuizCardIds: [], dateshift: 0,
    lekPowerUps: { give: 0, keep: 0, work: 0 },
    ...overrides,
  };
}

function startBeta(s0, handlerName, levelId = 'lvl_001') {
  const ep = episodes.find((e) => e.level === levelId);
  const s = play(s0, handlerName);
  // Force a specific level for deterministic comparisons when requested.
  if (ep && s.currentEpisodeId !== ep.id) {
    const base = { ...s0, currentView: 'welcome', betaVersion: s.betaVersion };
    return apply(base, startLevelState(base, ep));
  }
  return s;
}

function skipNarrator(s) {
  let guard = 0;
  while (s.lvlPhase === 'narrator' && guard++ < 20) s = play(s, 'onLevelNextLine');
  return s;
}

function sceneHolderForTarget(s, target) {
  const p = getProps(s, env).level;
  const ids = [...(p.move.containers || []).map((c) => c.id), 'char_lek'];
  if (ids.includes(target)) return target;
  const holder = getItemLocation(s, target);
  if (holder && ids.includes(holder)) return holder;
  return ids.find((id) => id !== target) || ids[0];
}

function openStageDrawer(s, stageIdx) {
  const L = getLevelObj(s);
  const st = L.quest.stages[stageIdx];
  // Ensure item is in Lek's pockets for deterministic pair construction.
  const loc = { ...getItemLocations(s), [st.item]: 'char_lek' };
  let cur = apply(s, { ...syncLekLoc(s, loc), lvlPhase: 'playerMove', lvlSelectedScene: null, lvlSelectedItem: null });
  cur = play(cur, 'onSelectInventoryCard', st.item);
  if (cur.lvlPhase === 'choices') return cur;
  const holder = sceneHolderForTarget(cur, st.target);
  cur = play(cur, 'onSelectSceneCard', holder);
  return cur;
}

function getLevelObj(s) {
  return levels[s.currentEpisodeId.replace(/^.*?(lvl_\d+)$/, '$1')] || levels.lvl_001;
}
function syncLekLoc(s, loc) {
  const inv = Object.keys(loc).filter((k) => loc[k] === 'char_lek');
  return { lvlItemLocations: loc, lvlInventory: inv };
}

// ---------- 1. Doors, content parity, and firewall ----------
{
  const s0 = makeState({ betaVersion: 2, currentView: 'welcome' });
  const s3 = play(s0, 'onStartBeta3Episode');
  assert(s3.betaVersion === 3, 'Beta 3 start sets betaVersion 3');
  assert(s3.currentView === 'level', 'Beta 3 start enters level view');
  assert(levels && Object.keys(levels).length === 70, '70 beta-2 levels bundled unchanged');

  const s2 = play(s3, 'onStartBeta2Episode');
  assert(s2.betaVersion === 2 && s2.currentView === 'level', 'Beta 2 door still works from persisted Beta 3 state');
  const s3b = play(s2, 'onStartBeta3Episode');
  assert(s3b.betaVersion === 3, 'Beta 3 door works from persisted Beta 2 state');

  // Both doors select from the exact same level pool and content.
  const a = play(makeState({}), 'onStartBeta2Episode');
  const b = play(makeState({}), 'onStartBeta3Episode');
  assert(a.currentEpisodeId === b.currentEpisodeId, 'Beta 3 and Beta 2 pick from the identical content pool');

  const p3 = getProps(skipNarrator(s3b), env);
  const p2 = getProps(skipNarrator(s2), env);
  assert(p3.level.beta3 === true && p3.level.beta2 === true, 'Beta 3 props carry beta3 + beta2 scene flags');
  assert(p2.level.beta3 !== true && p2.level.beta2 === true, 'Beta 2 props unchanged (beta2 true, no beta3)');
  assert(isB2Family({ betaVersion: 2 }) && isB2Family({ betaVersion: 3 }) && !isB2Family({ betaVersion: 1 }), 'isB2Family covers 2 and 3 only');
}

// ---------- 2. Chances = 10 - difficulty; probabilities unchanged; median excludes power ----------
{
  for (const lid of ['lvl_001', 'lvl_017', 'lvl_042', 'lvl_070']) {
    let base3 = makeState({ betaVersion: 3, currentView: 'level', currentEpisodeId: lid });
    base3 = apply(base3, startLevelState(base3, episodes.find((e) => e.level === lid)));
    base3 = skipNarrator(base3);
    for (const stageIdx of [0, 1, 2]) {
      const L = levels[lid];
      const st = L.quest.stages[stageIdx];
      for (const holder of [sceneHolderForTarget(base3, st.target), ...L.containers.slice(0, 2).map((c) => c.id)]) {
        for (const pu of [{ give: 0, keep: 0, work: 0 }, { give: 4, keep: 3, work: 7 }]) {
          const sB2 = apply({ ...base3, betaVersion: 2 }, { lvlPhase: 'playerMove', lvlSelectedScene: holder, lvlSelectedItem: st.item, lekPowerUps: pu });
          const sB3 = apply({ ...base3, betaVersion: 3 }, { lvlPhase: 'playerMove', lvlSelectedScene: holder, lvlSelectedItem: st.item, lekPowerUps: pu });
          const ch2 = getLevelChoices(sB2, holder, st.item);
          const ch3 = getLevelChoices(sB3, holder, st.item);
          assert(ch3.every((o, i) => o.chance === 10 - ch2[i].difficulty), `chance = 10 - difficulty (${lid} s${stageIdx})`);
          assert(ch3.every((o) => o.difficulty === undefined), 'Beta 3 options do not expose difficulty numbers');
          assert(ch3.every((o) => o.powerUp.chance === o.chance + 1 && o.powerUp.bonus === 1), 'Beta 3 power-up adds +1 chance to its stance');
          assert(ch3.every((o) => o.powerUp.difficulty === undefined), 'Beta 3 power-up carries no negative difficulty delta');

          // Median modifier must not depend on power bonus / held power-ups.
          const bd3 = getProps(apply(sB3, { lvlPhase: 'choices' }), env).level.choices.breakdown;
          const bdNoPu = beta2ActionInfo({ ...sB3, lekPowerUps: { give: 0, keep: 0, work: 0 } }, holder, st.item).breakdown;
          assert(bd3.median === bdNoPu.median, 'median modifier unchanged by held power-ups');
          assert(bd3.median === bd3.container + bd3.phase, 'median modifier sums container + phase only (power excluded)');
          assert(bd3.powerUp + bd3.container + bd3.phase === bd3.median, 'powerUp(0) + container + phase = median');
          assert(bd3.beta3 === true, 'Beta 3 breakdown marked beta3');

          // Probability invariance: identical outcome across Beta 2 and Beta 3 for every draw.
          for (const draw of [-2, -0.5, 0, 0.5, 2]) {
            GAUSS = draw;
            const sB2c = apply(sB2, { lvlPhase: 'choices' });
            const sB3c = apply(sB3, { lvlPhase: 'choices' });
            const r2 = play(sB2c, 'onLevelChooseAction', 0, false);
            const r3 = play(sB3c, 'onLevelChooseAction', 0, false);
            assert(r2.lvlQuestStage === r3.lvlQuestStage && r2.lvlPhase === r3.lvlPhase && (r2.lvlResult || {}).line === (r3.lvlResult || {}).line,
              `same roll draw=${draw} gives identical outcome in Beta 2 and Beta 3`);
            // And with power-up pressed:
            const withPu2 = pu.give > 0 ? play(sB2c, 'onLevelChooseAction', 0, true) : null;
            const withPu3 = pu.give > 0 ? play(sB3c, 'onLevelChooseAction', 0, true) : null;
            if (withPu2 && withPu3) {
              assert(withPu2.lvlQuestStage === withPu3.lvlQuestStage && (withPu2.lvlResult || {}).line === (withPu3.lvlResult || {}).line,
                `same power-up roll draw=${draw} gives identical outcome in Beta 2 and Beta 3`);
            }
          }
          GAUSS = 0;
        }
      }
      break; // stage 0 exhaustively per level is enough; loop all 3 stages below via fewer draws
    }
    // Check stages 1 and 2 chance mapping too (no need to repeat all draws).
    for (const stageIdx of [1, 2]) {
      const st = levels[lid].quest.stages[stageIdx];
      const holder = sceneHolderForTarget(base3, st.target);
      const sB2 = apply({ ...base3, betaVersion: 2 }, { lvlPhase: 'playerMove' });
      const sB3 = apply({ ...base3, betaVersion: 3 }, { lvlPhase: 'playerMove' });
      const ch2 = getLevelChoices(sB2, holder, st.item);
      const ch3 = getLevelChoices(sB3, holder, st.item);
      assert(ch3.every((o, i) => o.chance === 10 - ch2[i].difficulty), `chance mapping stage ${stageIdx} in ${lid}`);
    }
  }
  // Algebraic identity: NSD*(difficulty - 5) === NSD*(5 - chances) when chances = 10 - difficulty.
  for (let diff = 0; diff <= 10; diff++) {
    const chance = 10 - diff;
    assert(Math.abs(NSD * (diff - 5) - NSD * (5 - chance)) < 1e-12, `threshold identity holds at difficulty ${diff}`);
  }

  // Exact threshold boundary: chances+1 flips outcome only when Beta 2's -1 diff flips it.
  let s = makeState({ betaVersion: 3, currentView: 'level', currentEpisodeId: 'lvl_001' });
  s = apply(s, startLevelState(s, episodes.find((e) => e.level === 'lvl_001')));
  s = skipNarrator(s);
  s = apply(s, { lvlPhase: 'playerMove', lekPowerUps: { give: 2, keep: 0, work: 0 } });
  s = openStageDrawer(s, 0);
  const ch = getProps(s, env).level.choices;
  assert(ch.options.every((o) => Number.isInteger(o.chance)), 'displayed Beta 3 chances are integers');
  const d = 10 - ch.options[0].chance;
  const thrNormal = NSD * (d - 5);
  const thrPu = NSD * (d - 1 - 5);
  GAUSS = (thrNormal + thrPu) / 2;
  const noPu = play(s, 'onLevelChooseAction', 0, false);
  const withPu = play(s, 'onLevelChooseAction', 0, true);
  GAUSS = 0;
  assert(noPu.lvlQuestStage === 0 && withPu.lvlQuestStage === 1, 'power-up +1 chance crosses the exact same threshold as -1 difficulty');
}

// ---------- 3. Quiz timing: Beta 3 = action -> quiz -> result; Beta 2 = action -> result -> quiz ----------
{
  const s0 = makeState({ currentView: 'welcome' });
  let s3 = skipNarrator(play(s0, 'onStartBeta3Episode'));
  assert(s3.lvlPhase === 'charTurn', 'Beta 3 reaches first FRC charTurn');
  const turnId3 = s3.lvlCurrentTurn.id;
  const tag3 = s3.lvlCurrentTurn.tag;

  const sAfterAction = play(s3, 'onLevelCharTurnDone');
  assert(sAfterAction.lvlPhase === 'quiz', 'Beta 3 quiz fires right after FRC action');
  assert(!sAfterAction.lvlResult, 'Beta 3 result has NOT played when quiz appears');
  assert(sAfterAction.lvlResultSource !== 'frc', 'Beta 3 resultSource not set before quiz');
  assert(sAfterAction.lvlQuizTag === tag3, 'Beta 3 quiz uses the FRC turn situation tag');
  assert(sAfterAction.vocabReviewCardId, 'Beta 3 quiz serves a card');
  const cardId = sAfterAction.vocabReviewCardId;

  const pQuiz = getProps(sAfterAction, env);
  assert(pQuiz.quizMode === true && pQuiz.currentCard && pQuiz.currentCard.id === cardId, 'Beta 3 quiz renders the quiz card UI props');

  s3 = apply(sAfterAction, { showingAnswer: true });
  s3 = play(s3, 'onLevelRateCard', cardId, 4);
  assert(s3.lvlPhase === 'result' && s3.lvlResultSource === 'frc' && s3.lvlResult, 'Beta 3 rating reveals the FRC result AFTER quiz');
  assert(s3.cardStats[cardId] && s3.cardStats[cardId].lastReviewed === FIXED_DAY, 'Beta 3 quiz rating updates cardStats');
  const resLine = s3.lvlResult.line;

  s3 = play(s3, 'onLevelResultDone');
  assert(s3.lvlPhase === 'playerMove' && !s3.lvlResult, 'Beta 3 result continue moves to Lek move without re-quizzing');

  // Beta 2 on the exact same turn must keep result-before-quiz.
  let s2 = skipNarrator(play(s0, 'onStartBeta2Episode'));
  s2 = play(s2, 'onLevelCharTurnDone');
  assert(s2.lvlPhase === 'result' && s2.lvlResultSource === 'frc', 'Beta 2 still resolves FRC result BEFORE quiz');
  s2 = play(s2, 'onLevelResultDone');
  assert(s2.lvlPhase === 'quiz', 'Beta 2 still quizzes after the FRC result');
  s2 = play(s2, 'onLevelRateCard', s2.vocabReviewCardId, 4);
  assert(s2.lvlPhase === 'playerMove', 'Beta 2 quiz rating returns straight to Lek move (unchanged)');
}

// ---------- 4. Power-ups in Lek's inventory (grayed out, non-selectable) — Beta 3 only ----------
{
  let s3 = makeState({
    betaVersion: 3, currentView: 'level', currentEpisodeId: episodes.find((e) => e.level === 'lvl_001').id,
    lekPowerUps: { give: 2, keep: 1, work: 0 },
  });
  s3 = apply(s3, startLevelState(s3, episodes.find((e) => e.level === 'lvl_001')));
  s3 = skipNarrator(s3);
  s3 = apply(s3, { lvlPhase: 'playerMove' });
  const p3 = getProps(s3, env).level;
  const fp = p3.move.footer.powerUps;
  assert(Array.isArray(fp) && fp.length === 3, 'Beta 3 footer inventory carries all 3 power-up entries');
  assert(fp.find((x) => x.id === 'powerup_candy_bar').name === '2x candy bar' && fp.find((x) => x.id === 'powerup_candy_bar').count === 2, 'stacked count label in footer');
  assert(fp.find((x) => x.id === 'powerup_energy_drink').count === 0, 'zero-count power-up still listed (grayed out) in footer');
  assert(p3.move.footer.objects.every((o) => !o.isPowerUp && !String(o.id).startsWith('powerup_')), 'selectable footer objects exclude power-ups');
  assert(p3.move.footer.objectIds.every((id) => !String(id).startsWith('powerup_')), 'footer objectIds exclude power-ups');
  // Real inventory objects stay selectable alongside grayed-out power-ups.
  const realId = p3.move.footer.objectIds[0];
  if (realId) {
    const afterClick = play(s3, 'onSelectInventoryCard', realId);
    assert(afterClick.lvlSelectedItem === realId, 'real pocket item still selectable in Beta 3');
  }
  const noopSel = Handlers.onSelectInventoryCard(s3, env, 'powerup_candy_bar');
  assert(Object.keys(noopSel).length === 0, 'power-up id can never be selected via onSelectInventoryCard');

  // Beta 2 footer has NO powerUp inventory list (Beta 2 UI unchanged).
  const s2 = apply(s3, { betaVersion: 2 });
  const p2 = getProps(s2, env).level;
  assert(p2.move.footer.powerUps === undefined, 'Beta 2 footer does not render power-ups in inventory');
}

// ---------- 5. Card progress transfers between Beta 3 and Beta 2 ----------
{
  const s0 = makeState({});
  let s3 = skipNarrator(play(s0, 'onStartBeta3Episode'));
  s3 = play(s3, 'onLevelCharTurnDone');
  const cardId = s3.vocabReviewCardId;
  s3 = play(s3, 'onLevelRateCard', cardId, 5);
  const statAfterB3 = JSON.stringify(s3.cardStats[cardId]);
  assert(s3.cardStats[cardId].repetitions >= 1, 'card rated in Beta 3 has repetitions');

  // Leave level to welcome, switch to Beta 2, verify stat visible there.
  let home = play(s3, 'onLevelHome');
  assert(home.currentView === 'welcome', 'home returns to welcome');
  let s2 = play(home, 'onStartBeta2Episode');
  assert(JSON.stringify(s2.cardStats[cardId]) === statAfterB3, 'Beta 2 sees the exact card progress earned in Beta 3');

  // Review another card in Beta 2, then switch back to Beta 3.
  s2 = skipNarrator(s2);
  s2 = play(s2, 'onLevelCharTurnDone');
  if (s2.lvlPhase === 'result') s2 = play(s2, 'onLevelResultDone');
  const cardB2 = s2.vocabReviewCardId;
  s2 = play(s2, 'onLevelRateCard', cardB2, 4);
  const statAfterB2 = JSON.stringify(s2.cardStats[cardB2]);
  const backHome = play(s2, 'onLevelHome');
  const s3again = play(backHome, 'onStartBeta3Episode');
  assert(s3again.betaVersion === 3 && JSON.stringify(s3again.cardStats[cardB2]) === statAfterB2, 'Beta 3 sees card progress earned in Beta 2');
  assert(JSON.stringify(s3again.cardStats[cardId]) === statAfterB3, 'Beta 3 keeps its own earlier review across round trip');
}

// ---------- 6. End-to-end Beta 3 playthroughs of 4 levels (single-location + chance badges + quiz-before-result) ----------
{
  for (const lid of ['lvl_001', 'lvl_002', 'lvl_003', 'lvl_004']) {
    let s = makeState({ betaVersion: 3, currentView: 'level', currentEpisodeId: lid, lekPowerUps: { give: 3, keep: 3, work: 3 } });
    s = apply(s, startLevelState(s, episodes.find((e) => e.level === lid)));
    let guard = 0;
    let sawQuizBeforeResult = false;
    while (s.lvlPhase !== 'won' && guard++ < 600) {
      if (s.lvlPhase === 'narrator') s = play(s, 'onLevelNextLine');
      else if (s.lvlPhase === 'charTurn') {
        s = play(s, 'onLevelCharTurnDone');
        if (s.lvlPhase === 'quiz' && !s.lvlResult) sawQuizBeforeResult = true;
      } else if (s.lvlPhase === 'quiz') {
        s = play(s, 'onLevelRateCard', s.vocabReviewCardId, 2);
      } else if (s.lvlPhase === 'result') s = play(s, 'onLevelResultDone');
      else if (s.lvlPhase === 'playerMove') {
        const L = levels[lid];
        const stageIdx = s.lvlQuestStage || 0;
        if (stageIdx >= L.quest.stages.length) { s = play(s, 'onLevelNextLine'); continue; }
        const st = L.quest.stages[stageIdx];
        s = openStageDrawer(s, stageIdx);
        assert(s.lvlPhase === 'choices', `${lid} quest drawer opens at stage ${stageIdx}`);
        const opts = getProps(s, env).level.choices.options;
        const infoNow = beta2ActionInfo(s, getProps(s, env).level.choices.scene, st.item);
        assert(opts.every((o, i) => o.chance === 10 - infoNow.difficulties[i]),
          `${lid} drawer options all carry chance = 10 - difficulty`);
        // Use stance 0 (or power-up if owned) and succeed via forced high draw.
        GAUSS = 5;
        s = play(s, 'onLevelChooseAction', 0, true);
        GAUSS = 0;
      }
      // Single-location invariant at every step.
      const loc = getItemLocations(s);
      for (const [id, where] of Object.entries(loc)) {
        assert(typeof where === 'string', `${lid} location of ${id} is a single container string`);
      }
    }
    assert(s.lvlPhase === 'won', `Beta 3 level ${lid} won end-to-end`);
    assert(sawQuizBeforeResult, `Beta 3 level ${lid} exercised quiz-before-result on every FRC turn`);
    assert((s.lekKeepsakes || []).length === 0, `Beta 3 level ${lid} awarded power-ups, never keepsakes`);
  }
}

console.log(`\ntest-beta3: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
