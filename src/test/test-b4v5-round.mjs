// test-b4v5-round.mjs — b4v5 round invariants:
//   1. State export excludes Beta 4 static content bundle (no ~4 MB exports) and imports cleanly
//   2. FRC pacing clock: acquire after half of prior level's rounds, win only after prior level's rounds
//   3. Content Browser exposes every Beta 4 content kind with valid cross-links and Current level support

import { readFileSync, readdirSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { getProps, Handlers, generateCards } from '../controller/controller.js';
import { b4ClockSpec } from '../controller/beta4.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../..');
const cms = (f) => JSON.parse(readFileSync(join(root, 'public/cms', f), 'utf8'));

const vocabItems = cms('vocab_items.json');
const level = cms('level.json');
const tagsArr = cms('tags.json');
const characters = Object.fromEntries(cms('characters.json').map((c) => [c.id, c]));
const places = Object.fromEntries(cms('places.json').map((p) => [p.id, p]));
const episodes = cms('episodes.json');
const seed = cms('seed.json');
const tags = Object.fromEntries(tagsArr.map((t) => [t.id, t.vocab_item_ids]));
const tagMeta = Object.fromEntries(tagsArr.map((t) => [t.id, { name: t.name, description: t.description, picture: t.picture }]));
const levels = {};
for (const f of readdirSync(join(root, 'public/cms/levels')).filter((f) => f.endsWith('.json'))) {
  const d = cms('levels/' + f);
  levels[d.id] = d;
}
const bundle = cms('b4/bundle.json');
const DAY = 20810;
let GAUSS = -40;
const env = {
  content: {
    pageTitles: [], vocabItems, level, tags, characters, places, tagMeta, episodes, levels,
    b4Levels: bundle.levels, b4Episodes: bundle.episodes, b4TagMap: bundle.tagMap, b4TagMeta: bundle.tagMeta,
    b4TripletsByKey: bundle.tripletsByKey, b4TripletsByCard: bundle.tripletsByCard,
  },
  time: { getTimestamp: () => DAY * 86400000, getDayStart: () => DAY * 86400000, getDaysSinceEpoch: () => DAY },
  downloadFile: () => {}, checkForUpdates: () => {}, loadContent: () => vocabItems, saveContent: () => {}, speakThai: () => {},
  beta2Gauss: () => GAUSS, beta2PowerUpRng: () => 0.5,
};

let passed = 0, failed = 0;
const assert = (cond, msg) => { if (cond) passed++; else { failed++; if (failed <= 40) console.error('FAIL:', msg); } };
const apply = (s, u) => (u && Object.keys(u).length ? { ...s, ...u } : s);
const play = (s, ev, ...a) => apply(s, Handlers[ev](s, env, ...a));

function makeBase(over = {}) {
  return {
    vocabItems, cards: generateCards(vocabItems), tags, characters, places, tagMeta, episodes, level, levels,
    currentView: 'welcome', attributeScores: {}, attributes: {}, episodePlays: {}, episodesPlayedToday: [], episodesPlayedTodayDay: DAY,
    cardStats: JSON.parse(JSON.stringify(seed.cardStats || {})), againQueue: [...(seed.againQueue || [])], againDelayCounter: 0,
    newCardsRatedToday: 0, newCardsRatedTodayDay: DAY, lastQuizCardIds: [], dateshift: 0,
    lekPowerUps: { give: 2, keep: 2, work: 2 },
    b4Levels: bundle.levels, b4Episodes: bundle.episodes, b4TagMap: bundle.tagMap, b4TagMetaMap: bundle.tagMeta,
    b4TripletsByKey: bundle.tripletsByKey, b4TripletsByCard: bundle.tripletsByCard,
    ...over,
  };
}

// ---- 1. Export size ----
{
  let exportedText = '';
  const base = makeBase({ currentView: 'level', lvlB4LevelId: 'b4_002', lvlFrcCsRounds: 17, cardStats: JSON.parse(JSON.stringify(seed.cardStats || {})) });
  const beforeBytes = JSON.stringify(base).length;
  Handlers.onExportState(base, { ...env, downloadFile: (filename, content) => { exportedText = content; } });
  const bytes = new TextEncoder().encode(exportedText).length;
  const parsed = JSON.parse(exportedText);
  assert(beforeBytes > 2_000_000, `precondition: unfiltered state with b4 content is large (${beforeBytes})`);
  assert(bytes < 120_000, `exported state file is small (<120KB, got ${bytes})`);
  for (const k of ['b4Levels', 'b4TripletsByKey', 'b4TripletsByCard', 'b4Episodes', 'b4TagMap', 'b4TagMetaMap', 'b4DefaultTags', 'b4DefaultTagMeta', 'levels', 'level']) {
    assert(!(k in parsed), `export omits content key ${k}`);
  }
  assert(parsed.cardStats && Object.keys(parsed.cardStats).length > 100, 'export keeps cardStats progress');
  const imported = Handlers.onImportState(base, env, exportedText);
  assert(imported.cardStats && Object.keys(imported.cardStats).length === Object.keys(parsed.cardStats).length, 'import restores exported cardStats');
}

// ---- 2. Clock cross-level invariants: FRC never wins before prior level's round target ----
{
  for (const priorRounds of [6, 13, 22]) {
    let s = makeBase({ lvlFrcCsRounds: priorRounds, b4LastLevelRounds: priorRounds });
    s = play(s, 'onStartBeta4Episode');
    const target = Math.max(4, priorRounds);
    assert(s.lvlB4ClockTarget === target && b4ClockSpec(s).acquireAfterRounds === Math.ceil(target / 2), `prior ${priorRounds} locks target ${target}`);
    let guard = 0, wonBeforeTarget = false, sawConvertAt = null, sawAcquireAt = null;
    while (guard++ < 260 && s.lvlPhase !== 'won') {
      if (s.lvlPhase === 'narrator') s = play(s, 'onLevelNextLine');
      else if (s.lvlPhase === 'charTurn') {
        const kind = s.lvlB4Plan?.frcGoalAction;
        const completedBefore = (s.lvlFrcCsRounds || 1) - 1;
        if (kind === 'acquire' && sawAcquireAt === null) sawAcquireAt = completedBefore;
        if (kind === 'convert' && sawConvertAt === null) sawConvertAt = completedBefore;
        s = play(s, 'onLevelCharTurnDone');
        if (s.lvlPhase === 'quiz') s = play(s, 'onLevelRateCard', s.vocabReviewCardId, 4);
      } else if (s.lvlPhase === 'result') {
        if (s.csFrcWon && (s.lvlFrcCsRounds || 0) < target) wonBeforeTarget = true;
        s = play(s, 'onLevelResultDone');
      } else if (s.lvlPhase === 'playerMove') {
        GAUSS = -40;
        const item = Object.keys(s.lvlItemLocations || {}).find((oid) => s.lvlItemLocations[oid] === 'char_lek') || bundle.levels[s.lvlB4LevelId].lekInventory[0];
        s = apply(s, { lvlSelectedItem: item, lvlSelectedScene: L_ctn(s), lvlPhase: 'choices' });
        s = play(s, 'onLevelChooseAction', 0, false);
      } else break;
    }
    assert(!wonBeforeTarget, `FRC never won before ${target} rounds on prior=${priorRounds} run`);
    assert(sawAcquireAt !== null && sawAcquireAt >= Math.ceil(target / 2), `acquire happened after at least ${Math.ceil(target / 2)} rounds (got ${sawAcquireAt})`);
    if (sawConvertAt !== null) assert(sawConvertAt >= target, `convert happened at/after ${target} completed rounds (got ${sawConvertAt})`);
  }
}
function L_ctn(s) { return Object.keys(s.lvlItemLocations || {}).length ? firstContainer(s) : 'char_lek'; }
function firstContainer(s) {
  const L = bundle.levels[s.lvlB4LevelId];
  return (L.containers && L.containers[0] && L.containers[0].id) || L.frc;
}

// ---- 3. Content Browser Beta 4 exposure and link integrity ----
{
  const s = play(makeBase({ lvlB4LastStartIndex: -1 }), 'onStartBeta4Episode');
  const p = getProps(s, env);
  const cb = p.contentBrowser;
  assert(cb.b4Levels.length === 140 && cb.b4LevelDetails.length === 140, `140 Beta 4 levels in browser (${cb.b4Levels.length})`);
  assert(cb.b4Tags.length === 20, `20 Beta 4 tags in browser (${cb.b4Tags.length})`);
  assert(cb.b4Triplets.length === 308, `308 Beta 4 triplets in browser (${cb.b4Triplets.length})`);
  assert(cb.containers.filter((c) => c.isB4).length === 280, `280 Beta 4 containers in browser (${cb.containers.filter((c) => c.isB4).length})`);
  assert(cb.b4ActionSlots.length === 140 * 24, `3,360 Beta 4 action slots in browser (${cb.b4ActionSlots.length})`);
  assert(cb.objects.filter((o) => o.id.startsWith('obj_b4reward_')).length === 6, '6 signature per-character reward objects in Objects tab');
  assert(cb.currentLevelIsB4 === true && cb.currentLevel && cb.currentLevel.id === s.lvlB4LevelId, 'Current level tab resolves Beta 4 level detail');

  // Relation completeness per level detail
  const first = cb.b4LevelDetails[0];
  assert(first.labels.outer && first.labels.mid && first.labels.inner, 'b4Labels outer/mid/inner exposed');
  assert(first.media.innerInfo && first.media.midInfo && first.media.outerInfo && first.media.candidateRefs.length >= 2, 'b4Media abstract info + candidate media exposed');
  assert(first.stages.length === 3 && first.stages.every((st) => st.outcomes.length === 3 && st.outcomes.every((o) => o.template === '' || !o.preview.includes('{obj}'))), 'b4Outcomes templates and filled previews exposed without unresolved placeholders');
  assert(first.frcB4.goalProp && first.frcB4.reward && first.frcB4.acquireLines.length > 0 && first.frcB4.convertLines.length > 0 && first.frcB4.postWinLines.length > 0, 'b4Frc goal props, reward, acquire/convert/postWin lines exposed');
  assert(first.actionSlots.length === 24 && first.actionSlots.every((a) => a.lineA && a.uses && a.tag && a.target), '24 action slots per level with b4LineA and use/target/tag links');
  assert(first.tagSlots.length === bundle.levels[first.id].turns.length && first.tagSlots.length > 0, `all ${first.tagSlots.length} tag slots exposed per Beta 4 level`);

  // Vocab links to b4 tags and triplets
  const v0 = cb.vocab[0];
  assert(Array.isArray(v0.b4TagRefs) && v0.b4TagRefs.length > 0 && Array.isArray(v0.tripletRefs) && v0.tripletRefs.length > 0, 'Vocab detail carries b4 tags and triplet links');

  // Every cross-link target resolves in its destination collection
  const idSets = {
    'Beta 4 Levels': new Set(cb.b4Levels.map((x) => x.id)),
    'Beta 4 Tags': new Set(cb.b4Tags.map((x) => x.id)),
    'Triplets': new Set(cb.b4Triplets.map((x) => x.id)),
    'Containers': new Set(cb.containers.map((x) => x.id)),
    'Action Slots': new Set(cb.b4ActionSlots.map((x) => x.id)),
    'Objects': new Set(cb.objects.map((x) => x.id)),
    'Characters': new Set(cb.characters.map((x) => x.id)),
    'Places': new Set(cb.places.map((x) => x.id)),
    'Levels': new Set(cb.levelDetails.map((x) => x.id)),
    'Tags': new Set(cb.tags.map((x) => x.id)),
  };
  let badTargets = 0, totalLinks = 0, frcAcronymInLinks = 0;
  for (const [coll, entries] of Object.entries(cb.links)) {
    for (const arr of Object.values(entries || {})) {
      for (const l of arr) {
        totalLinks++;
        if (l.text && /\bFRC\b/.test(l.text)) frcAcronymInLinks++;
        if (l.target) {
          const set = idSets[l.target.section];
          if (!set || !set.has(l.target.id)) badTargets++;
        }
      }
    }
  }
  assert(totalLinks > 5000 && badTargets === 0, `all ${totalLinks} browser cross-links resolve (dangling=${badTargets})`);
  assert(frcAcronymInLinks === 0, `no FRC acronym in browser link text (${frcAcronymInLinks})`);

  // Memo-safety: switching Beta 4 current level updates currentLevel, back to welcome clears it
  const sOther = { ...s, lvlB4LevelId: 'b4_050' };
  const cb2 = getProps(sOther, env).contentBrowser;
  assert(cb2.currentLevel && cb2.currentLevel.id === 'b4_050', 'Current level memo-safe when switching Beta 4 level');
  const cbHome = getProps({ ...s, currentView: 'welcome' }, env).contentBrowser;
  assert(cbHome.currentLevel === null, 'Current level cleared on welcome');
}

console.log(`\ntest-b4v5-round: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
