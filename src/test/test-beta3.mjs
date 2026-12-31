// test-beta3.mjs — Beta 3 door (alongside Beta 4; legacy Beta 2 removed):
//   * chances = 10 - difficulty shown on choices; power-ups shown as +1 chance
//   * roll probabilities match the pure difficulty threshold math (display-only change)
//   * median modifier excludes power-up bonus (unchanged by held power-ups)
//   * quiz sits AFTER the FRC's action and BEFORE its result
//   * power-ups rendered in Lek's inventory grayed out and unselectable
//   * card progress transfers freely between Beta 3 and Beta 4 (one scheduler)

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
const bundleB4 = cms('b4/bundle.json');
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
  content: { pageTitles: [], vocabItems, level, tags, characters, places, tagMeta, episodes, levels,
    b4Levels: bundleB4.levels, b4Episodes: bundleB4.episodes, b4TagMap: bundleB4.tagMap, b4TagMeta: bundleB4.tagMeta, b4TripletsByKey: bundleB4.tripletsByKey, b4TripletsByCard: bundleB4.tripletsByCard },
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
    b4Levels: bundleB4.levels, b4Episodes: bundleB4.episodes, b4TagMap: bundleB4.tagMap, b4TagMetaMap: bundleB4.tagMeta, b4TripletsByKey: bundleB4.tripletsByKey, b4TripletsByCard: bundleB4.tripletsByCard,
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

// ---------- 1. Doors, content parity, and firewall (Beta 3 + Beta 4; Beta 2 deleted) ----------
{
  const s0 = makeState({ betaVersion: 4, currentView: 'welcome' });
  const s3 = play(s0, 'onStartBeta3Episode');
  assert(s3.betaVersion === 3, 'Beta 3 start sets betaVersion 3');
  assert(s3.currentView === 'level', 'Beta 3 start enters level view');
  assert(Object.keys(levels).length === 70, '70 Beta 3 levels bundled unchanged');
  assert(Object.keys(s3.tags).length === 33 && Object.keys(s3.tags).every((k) => !k.startsWith('tag_pn_')), 'Beta 3 start from persisted Beta 4 session has clean 33 tags');

  const s4 = play(s3, 'onStartBeta4Episode');
  assert(s4.betaVersion === 4 && s4.currentView === 'level', 'Beta 4 door works from persisted Beta 3 state');
  const s3b = play(s4, 'onStartBeta3Episode');
  assert(s3b.betaVersion === 3, 'Beta 3 door works from persisted Beta 4 state (firewall)');
  assert(Object.keys(s3b.tags).length === 33, 'Beta 3 firewall restores clean tags after Beta 4');

  // Beta 3 picks from its 70-level pool (state.episodes untouched by Beta 4).
  assert(Array.isArray(s4.episodes) && s4.episodes.length === 70, 'state.episodes stays the 70 Beta 3 episodes during Beta 4');
  assert(s3b.currentEpisodeId && s3b.currentEpisodeId.startsWith('lvl_') === false ? s3b.currentEpisodeId.startsWith('ep') : true, 'Beta 3 episode id shape preserved');
  assert(episodes.some((e) => e.id === s3b.currentEpisodeId), 'Beta 3 starts an episode from Beta 3 episodes list');

  assert(Handlers.onStartBeta2Episode === undefined, 'onStartBeta2Episode handler is removed');
  const p3 = getProps(skipNarrator(s3b), env);
  const p4 = getProps(s4, env);
  assert(p3.level.beta3 === true && p3.level.beta2 === true, 'Beta 3 props carry beta3 + container-scene flags');
  assert(p4.level.beta4 === true && p4.level.beta2 === true, 'Beta 4 props carry beta4 + container-scene flags');
  assert(isB2Family({ betaVersion: 3 }) && isB2Family({ betaVersion: 4 }), 'container model unconditional for Beta 3 and Beta 4');
  assert(Handlers.onStartEpisode === undefined && Handlers.onLevelEnterChoices === undefined, 'Beta 1 handlers onStartEpisode and onLevelEnterChoices removed');
  assert(startLevelState({ ...s3b, betaVersion: 1 }, episodes.find(e => e.level)).betaVersion === 3 && !!startLevelState({ ...s3b, betaVersion: 1 }, episodes.find(e => e.level)).lvlItemLocations, 'legacy betaVersion 1 start normalizes to Beta 3 container state');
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
          const sB3 = apply({ ...base3, betaVersion: 3 }, { lvlPhase: 'playerMove', lvlSelectedScene: holder, lvlSelectedItem: st.item, lekPowerUps: pu });
          const info = beta2ActionInfo(sB3, holder, st.item);
          const ch3 = getLevelChoices(sB3, holder, st.item);
          assert(ch3.every((o, i) => o.chance === 10 - info.difficulties[i]), `chance = 10 - difficulty (${lid} s${stageIdx})`);
          assert(ch3.every((o) => o.difficulty === undefined), 'Beta 3 options do not expose difficulty numbers');
          assert(ch3.every((o) => o.powerUp.chance === o.chance + 1 && o.powerUp.bonus === 1), 'Beta 3 power-up adds +1 chance to its stance');
          assert(ch3.every((o) => o.powerUp.difficulty === undefined), 'Beta 3 power-up carries no negative difficulty delta');

          // Median modifier must not depend on power bonus / held power-ups.
          const bd3 = getProps(apply(sB3, { lvlPhase: 'choices' }), env).level.choices.breakdown;
          const bdNoPu = beta2ActionInfo({ ...sB3, lekPowerUps: { give: 0, keep: 0, work: 0 } }, holder, st.item).breakdown;
          assert(bd3.median === bdNoPu.median, 'median modifier unchanged by held power-ups');
          assert(bd3.median === bd3.container + bd3.phase, 'median modifier sums container + phase only (power excluded)');
          assert(!('powerUp' in bd3) && !('beta3' in bd3), 'breakdown carries only container, phase, median');

          // Direct threshold-math verification: outcome follows pure Gaussian draw vs NSD*(diff-5) (-1 with power-up).
          for (const draw of [-2, -0.5, 0, 0.5, 2]) {
            GAUSS = draw;
            const sB3c = apply(sB3, { lvlPhase: 'choices' });
            const r3 = play(sB3c, 'onLevelChooseAction', 0, false);
            const thr = NSD * (info.difficulties[0] - 5);
            const passRoll = draw > thr;
            if (passRoll && info.match) assert((r3.lvlQuestStage || 0) === stageIdx + 1, `draw=${draw} above threshold on match advances stage`);
            else if (!passRoll) {
              assert((r3.lvlQuestStage || 0) === stageIdx && (r3.lvlFailCount || 0) > (sB3.lvlFailCount || 0), `draw=${draw} below threshold is explicit failure with no stage advance`);
              assert((r3.lvlStageAttempts || 0) === (sB3.lvlStageAttempts || 0), `failed roll at draw=${draw} never increments clue attempts`);
            }
            if (pu.give > 0) {
              const withPu3 = play(apply(sB3, { lvlPhase: 'choices' }), 'onLevelChooseAction', 0, true);
              const passPu = draw > NSD * (info.difficulties[0] - 1 - 5);
              if (passPu && info.match) assert((withPu3.lvlQuestStage || 0) === stageIdx + 1, `power-up draw=${draw} above +1 chance threshold advances stage`);
              else if (!passPu) assert((withPu3.lvlQuestStage || 0) === stageIdx, `power-up draw=${draw} below +1 chance threshold does not advance`);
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
      const sB3 = apply({ ...base3, betaVersion: 3 }, { lvlPhase: 'playerMove' });
      const info = beta2ActionInfo(sB3, holder, st.item);
      const ch3 = getLevelChoices(sB3, holder, st.item);
      assert(ch3.every((o, i) => o.chance === 10 - info.difficulties[i]), `chance mapping stage ${stageIdx} in ${lid}`);
    }
  }
  // Algebraic identity: NSD*(difficulty - 5) === NSD*(5 - chances) when chances = 10 - difficulty.
  for (let diff = 0; diff <= 10; diff++) {
    const chance = 10 - diff;
    assert(Math.abs(NSD * (diff - 5) - NSD * (5 - chance)) < 1e-12, `threshold identity holds at difficulty ${diff}`);
  }

  // Exact threshold boundary: power-up +1 chance crosses the -1 difficulty boundary.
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

// ---------- 3. Quiz timing: Beta 3 = action -> quiz -> result ----------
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
  assert(Array.isArray(fp) && fp.length === 2, 'Beta 3 footer inventory lists ONLY power-ups Lek owns (2 of 3 here)');
  assert(fp.find((x) => x.id === 'powerup_candy_bar').name === '2x candy bar' && fp.find((x) => x.id === 'powerup_candy_bar').count === 2, 'stacked count label in footer');
  assert(!fp.some((x) => x.id === 'powerup_energy_drink' || x.count === 0), 'zero-count power-up is NOT listed in footer');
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

  // Beta 4 footer also lists owned grayed-out power-ups and blocks power-up selection.
  let s4 = play(makeState({ lekPowerUps: { give: 2, keep: 1, work: 0 } }), 'onStartBeta4Episode');
  s4 = apply(s4, { lvlPhase: 'playerMove' });
  const p4f = getProps(s4, env).level.move.footer.powerUps;
  assert(Array.isArray(p4f) && p4f.length === 2, 'Beta 4 footer lists owned power-ups grayed out');
  assert(Object.keys(Handlers.onSelectInventoryCard(s4, env, 'powerup_candy_bar')).length === 0, 'Beta 4 never selects a power-up as an action item');
}

// ---------- 5. Card progress transfers between Beta 3 and Beta 4 (one shared scheduler) ----------
{
  const s0 = makeState({});
  let s3 = skipNarrator(play(s0, 'onStartBeta3Episode'));
  s3 = play(s3, 'onLevelCharTurnDone');
  const cardId = s3.vocabReviewCardId;
  s3 = apply(s3, Handlers.onShowAnswer(s3, env));
  s3 = play(s3, 'onLevelRateCard', cardId, 5);
  const statAfterB3 = JSON.stringify(s3.cardStats[cardId]);
  assert(s3.cardStats[cardId].repetitions >= 1, 'card rated in Beta 3 has repetitions');

  // Leave to welcome and enter Beta 4 — same cardStats visible; rate a card in Beta 4.
  let home = play(s3, 'onLevelHome');
  assert(home.currentView === 'welcome', 'home returns to welcome');
  let s4 = play(home, 'onStartBeta4Episode');
  assert(s4.betaVersion === 4, 'entered Beta 4 after Beta 3');
  assert(JSON.stringify(s4.cardStats[cardId]) === statAfterB3, 'Beta 4 sees exact card progress earned in Beta 3');

  let guard = 0;
  while (s4.lvlPhase !== 'quiz' && guard++ < 40) {
    if (s4.lvlPhase === 'narrator') s4 = play(s4, 'onLevelNextLine');
    else if (s4.lvlPhase === 'charTurn') s4 = play(s4, 'onLevelCharTurnDone');
    else if (s4.lvlPhase === 'result') s4 = play(s4, 'onLevelResultDone');
    else break;
  }
  assert(s4.lvlPhase === 'quiz' && !!s4.vocabReviewCardId, 'Beta 4 reaches quiz for second cross-door card');
  const card4 = s4.vocabReviewCardId;
  s4 = apply(s4, Handlers.onShowAnswer(s4, env));
  s4 = play(s4, 'onLevelRateCard', card4, 4);
  const statAfterB4 = JSON.stringify(s4.cardStats[card4]);

  const backHome = play(s4, 'onLevelHome');
  assert(Object.keys(backHome.tags || {}).length === 33 || backHome.currentView === 'welcome', 'left Beta 4 to welcome');
  const s3again = play(backHome, 'onStartBeta3Episode');
  assert(s3again.betaVersion === 3 && JSON.stringify(s3again.cardStats[card4]) === statAfterB4, 'Beta 3 sees card progress earned in Beta 4');
  assert(JSON.stringify(s3again.cardStats[cardId]) === statAfterB3, 'Beta 3 keeps its own earlier review across round trip');
}

console.log(`\ntest-beta3: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
