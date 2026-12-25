// STALE as of b2v18 (2026-12-24): this suite plays the pre-generation hand-authored
// levels with beta-1 flow assumptions and crashes on the generated set.
// Superseded by validate_b2v18.mjs (content contract) + test-beta2.mjs (engine).
// TODO: rewrite for generated content if still needed.
// test-level.mjs — Pak Soi e2e user-journey tests for the D6 quest engine:
// every bundled level has an explicit 3-stage quest log, escalating clues,
// stance-based choices (any stance on the right pair advances), visible
// world effects, a turn-gated finale, and an entangled FRC goal. Runs the
// REAL controller against the REAL bundled content, seeded with the attached
// v1 progress (45 due vocab at day 20779 — the realistic week batch).
//
// 2026-11-26: the journey is driven through tap(), a simulate_tap helper
// that asserts the tapped control EXISTS in the rendered props before
// calling the handler. Handler-only driving cannot catch "the button the
// player needs doesn't exist" — fail loudly instead.

import { readFileSync, readdirSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { getProps, Handlers, generateCards, chooseLevelTurn, pickLevelQuizCard, getNextEpisode, getLevelChoices, tagHasDueCard, turnTagUrgency, startLevelState } from '../controller/controller.js';

const here = dirname(fileURLToPath(import.meta.url));
const cms = (f) => JSON.parse(readFileSync(join(here, '../../public/cms', f), 'utf8'));

const vocabItems = cms('vocab_items.json');
const level = cms('level.json');
const tagsArr = cms('tags.json');
const charactersArr = cms('characters.json');
const placesArr = cms('places.json');
const episodes = cms('episodes.json');
const seed = cms('seed.json');
// D5 multi-level: load every bundled level into the state map
const levels = {};
for (const f of readdirSync(join(here, '../../public/cms/levels')).filter((f) => f.endsWith('.json'))) {
  const d = cms('levels/' + f);
  levels[d.id] = d;
}
const tags = Object.fromEntries(tagsArr.map((t) => [t.id, t.vocab_item_ids]));
const characters = Object.fromEntries(charactersArr.map((c) => [c.id, c]));
const places = Object.fromEntries(placesArr.map((p) => [p.id, p]));
const tagMeta = Object.fromEntries(tagsArr.map((t) => [t.id, { name: t.name, description: t.description, picture: t.picture }]));

const FIXED_DAY = 20779; // the attached v1 state's export day (vocab_spec day_zero)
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
};

let passed = 0, failed = 0;
function assert(cond, msg) {
  if (cond) { passed++; }
  else { failed++; console.error('FAIL:', msg); }
}

const SEED = { cardStats: seed.cardStats || {}, againQueue: seed.againQueue || [] };

function makeState(overrides = {}) {
  const cards = generateCards(vocabItems);
  return {
    vocabItems, cards, tags, characters, places, tagMeta, episodes,
    level, levels,
    currentView: 'welcome',
    attributeScores: {}, attributes: {},
    episodePlays: {}, episodesPlayedToday: [], episodesPlayedTodayDay: FIXED_DAY,
    cardStats: SEED.cardStats, againQueue: [...SEED.againQueue], againDelayCounter: 0, // the bundled seed
    newCardsRatedToday: 0, newCardsRatedTodayDay: FIXED_DAY,
    lastQuizCardIds: [], dateshift: 0,
    ...overrides,
  };
}
const apply = (s, u) => (u && Object.keys(u).length ? { ...s, ...u } : s);
const play = (s, evt, ...a) => apply(s, Handlers[evt](s, env, ...a));

// ---------- simulate_tap: assert the control exists in props, then tap it ----------
// The View renders buttons straight from these props, so a control missing
// here is a button missing in the UI — fail loudly instead of driving a
// handler the player could never reach.
function lp(s) { return getProps(s, env).level; }
const noTap = (s, msg) => { assert(false, `tap blocked: ${msg}`); return s; };

function tap(s, kind, arg) {
  const p = lp(s);
  switch (kind) {
    case 'next': // narrator: next-line button
      if (!p || p.phase !== 'narrator' || !p.line) return noTap(s, `narrator line not rendered (phase=${p && p.phase})`);
      return play(s, 'onLevelNextLine');
    case 'acts': // charTurn: "{speaker} acts — continue"
      if (!p || p.phase !== 'charTurn' || !p.turn) return noTap(s, `FRC acts button not rendered (phase=${p && p.phase})`);
      return play(s, 'onLevelCharTurnDone');
    case 'answer': // quiz: Show Answer
      if (!p || p.phase !== 'quiz' || !s.vocabReviewCardId) return noTap(s, `quiz not rendered (phase=${p && p.phase})`);
      return play(s, 'onShowAnswer');
    case 'grade': { // quiz: grade buttons (again/hard/good/easy), visible after Show Answer
      const grades = ['again', 'hard', 'good', 'easy'];
      if (!p || p.phase !== 'quiz' || !s.showingAnswer || !grades.includes(arg)) return noTap(s, `grade "${arg}" not rendered (phase=${p && p.phase}, answer=${!!s.showingAnswer})`);
      return play(s, 'onLevelRateCard', s.vocabReviewCardId, grades.indexOf(arg));
    }
    case 'continue': // result: "Your move" / "See what comes next"
      if (!p || p.phase !== 'result' || !p.result) return noTap(s, `result screen not rendered (phase=${p && p.phase})`);
      return play(s, 'onLevelResultDone');
    case 'wait': // move screen: "Let the night move on — wait"
      if (!p || p.phase !== 'playerMove' || !p.move) return noTap(s, `move screen not rendered (phase=${p && p.phase})`);
      return play(s, 'onLevelWait');
    case 'scene': { // move screen: scene card
      const m = p && p.move;
      if (!m || !m.sceneCards.some((c) => c.id === arg)) return noTap(s, `scene card ${arg} not on the move screen`);
      return play(s, 'onSelectSceneCard', arg);
    }
    case 'item': { // move screen: inventory card
      const m = p && p.move;
      if (!m || !m.inventoryCards.some((c) => c.id === arg)) return noTap(s, `inventory card ${arg} not on the move screen (has: ${(m && m.inventoryCards || []).map((c) => c.id).join(',')})`);
      return play(s, 'onSelectInventoryCard', arg);
    }
    case 'choose': // move screen: "Choose an action" (disabled unless canChoose)
      if (!p || !p.move || !p.move.canChoose) return noTap(s, 'choose-action button disabled (no scene + item selected)');
      return play(s, 'onLevelEnterChoices');
    case 'choice': { // choices screen: option button by index
      const c = p && p.choices;
      if (!c || !Array.isArray(c.options) || arg < 0 || arg >= c.options.length) return noTap(s, `choice #${arg} not rendered (${c ? c.options.length : 0} options)`);
      return play(s, 'onLevelChooseAction', arg);
    }
    default:
      return noTap(s, `unknown tap kind "${kind}"`);
  }
}

// Drive scene+item+choices+one stance; returns the post-result state.
function act(s, scene, item, stanceIdx) {
  s = tap(s, 'scene', scene);
  s = tap(s, 'item', item);
  s = tap(s, 'choose');
  assert(s.lvlPhase === 'choices' && lp(s).choices.options.length === 3, `three stance choices offered for ${item} × ${scene}`);
  s = tap(s, 'choice', stanceIdx);
  assert(s.lvlPhase === 'result' && lp(s).result.line.length > 0, 'result line shown');
  return s;
}

// ---------- Bundled seed: fresh player starts with the real due pile ----------
{
  const cards = generateCards(vocabItems);
  const ids = new Set(cards.map((c) => c.id));
  const stats = SEED.cardStats;
  assert(Object.keys(stats).length >= 40, `seed carries real card stats (${Object.keys(stats).length})`);
  assert((SEED.againQueue || []).includes('card-439-19.-eng-thai'), 'seed carries the again-queue anchor');
  const due = cards.filter((c) => {
    if ((SEED.againQueue || []).includes(c.id)) return true;
    const s = stats[c.id];
    return s && s.lastReviewed !== null && (s.lastReviewed + (s.interval || 0)) <= FIXED_DAY;
  });
  assert(due.length >= 5, `seed gives the day-zero due pile at day ${FIXED_DAY} (got ${due.length})`);
  const seededVocab = new Set();
  for (const cid of Object.keys(stats)) {
    const m = cid.match(/^card-(.+)-(thai-eng|eng-thai)$/);
    if (m) seededVocab.add(m[1]);
  }
  assert(seededVocab.size >= 45, `seed carries v1 history for 45+ of the 80 bundled vocab (${seededVocab.size})`);
  assert(due.every((c) => ids.has(c.id)), 'seed stats reference only bundled cards');
  // Reset applies the bundled seed DIRECTLY from the loaded level manifest
  // (2026-11-23 user report: reset left the UI at 0/0 until a reload).
  const wiped = { ...makeState(), cardStats: { 'card-441-12.-eng-thai': { repetitions: 9, interval: 9, ef: 2.5, lastReviewed: 1 } }, againQueue: [], showResetConfirm: true, seedApplied: true };
  const reset = Handlers.onConfirmReset(wiped, env);
  assert(Object.keys(reset.cardStats || {}).length === Object.keys(SEED.cardStats).length,
    `reset re-applies the bundled seed (${Object.keys(reset.cardStats || {}).length} stats)`);
  assert((reset.againQueue || []).length === SEED.againQueue.length, 'reset restores the again queue');
  assert(reset.seedApplied === true, 'reset marks the seed consumed');
}

// ---------- D6 content invariants across all bundled levels ----------
// The generator (tools/gen_d6.py) emits these shapes; these tests pin them
// against accidental content drift.
// 2026-12-17 (b2v15): levels 008-018 were deleted pending their rewrite, so
// the old hardcoded 18-cycle is gone. The surviving 7 form DISJOINT reward
// cycles — (001 005) (002 007) (003 004 006) — derived from data here:
// next(L) = the level whose stage-A obj_X === L.reward.
// 2026-12-21: beta 2 replaced keepsakes with stance power-ups and removed the
// cross-level reward chain and round-8 gate. The surviving levels are
// self-contained quests whose items are all obtainable from dealt pockets +
// the previous stage's world effect (and remain winnable via the beta-1 door).
const stageAX = {};
for (const [lid, L] of Object.entries(levels)) {
  stageAX[lid] = ((L.quest.stages[0].world || {}).addToLek || [])[0];
}
{
  const levelIds = Object.keys(levels);
  assert(levelIds.length === 7, `7 bundled levels (got ${levelIds.length})`);
  for (const lid of levelIds) {
    const L = levels[lid];
    const tag = `[${lid}]`;
    // old-schema grant machinery is gone
    for (const k of ['outcomeRules', 'fallbacks', 'lekPriorities', 'choices']) {
      assert(!(k in L), `${tag} old key "${k}" removed`);
    }
    for (const [tid, tr] of Object.entries(L.turnResults || {})) {
      assert(!('addToLek' in tr) && !('removeFromLek' in tr), `${tag} ${tid}: turn result carries no grant`);
      assert(!(tr.bubble || '').startsWith('Received'), `${tag} ${tid}: no "Received:" bubble`);
    }
    // review payload intact
    assert(Array.isArray(L.turns) && L.turns.length === 8, `${tag} 8 FRC turns (got ${(L.turns || []).length})`);
    for (const t of L.turns) assert(L.turnResults[t.id], `${tag} ${t.id} has a turn result`);
    // quest shape
    const q = L.quest || {};
    assert(q.statement && q.statement.length > 20, `${tag} explicit quest statement`);
    const st = q.stages || [];
    assert(st.length === 3, `${tag} exactly 3 quest stages (got ${st.length})`);
    assert(st.every((s) => s.objective && s.line && s.bubble && s.afterLine), `${tag} stages carry objective/line/bubble/afterLine`);
    assert(st.every((s) => Array.isArray(s.clues) && s.clues.length === 2 && s.clues.every((c) => c.length > 20)), `${tag} each stage has 2 substantive clues`);
    assert(st.every((s) => s.actions && ['give', 'keep', 'work'].every((k) => (s.actions[k] || '').length > 5)), `${tag} each stage has the 3 stance labels`);
    assert(st.every((s) => !s.gateTurns), `${tag} no stage is turn-gated (round-8 wait removed)`);
    // 2026-12-15: X/Y are quest-derived, not scene-list-derived — an object
    // may now start in a carrier's hands instead of on the table.
    const X = ((st[0].world || {}).addToLek || [])[0];
    const Y = st[2].target;
    const frc = L.frc, other = L.cast[1];
    assert(L.cast.length === 2 && L.cast[0] === frc, `${tag} cast = FRC + exactly one other character`);
    assert(st[0].item !== st[2].item, `${tag} stage A and C use different items (pool variety)`);
    assert(st[0].target === other && st[1].target === frc, `${tag} stage A targets the other character, B the FRC`);
    assert(st[1].item === X, `${tag} stage B hands the FRC obj_X`);
    assert((L.containers || []).some((c) => c.id === Y), `${tag} stage C target is an inanimate container`);
    assert((L.lekInventory || []).includes(st[0].item), `${tag} stage A item is dealt`);
    assert((L.lekInventory || []).includes(st[2].item), `${tag} stage C item is dealt`);
    // world effects: the visible record. Stage A takes X from the scene
    // (hideSceneObjects) OR out of a carrier's hands (removeFromChar).
    const aWorld = st[0].world || {};
    const aTakesX = (aWorld.hideSceneObjects || []).includes(X) || Object.values(aWorld.removeFromChar || {}).includes(X);
    assert((aWorld.addToLek || []).includes(X) && aTakesX, `${tag} stage A moves X from scene/carrier to pockets`);
    assert(st[0].world.setObjectDesc && st[0].world.setObjectDesc[X], `${tag} stage A rewrites X's description`);
    assert((st[1].world.removeFromLek || []).includes(X) && st[1].world.giveCharObject && st[1].world.giveCharObject[frc] === X, `${tag} stage B moves X from pockets to the FRC`);
    // frcGoal: entangled preconditions = stages A and B
    const fg = L.frcGoal || {};
    assert(fg.who === frc && fg.objective && fg.line, `${tag} FRC goal declared`);
    assert(JSON.stringify(fg.needsStages) === JSON.stringify([st[0].id, st[1].id]), `${tag} FRC goal needs stages A+B`);
    assert((L.turns || []).some((t) => t.id === fg.turn), `${tag} FRC goal turn exists`);
    assert(fg.rewardObject && L.objects[fg.rewardObject], `${tag} FRC reward object resolvable`);
    // beta-1 legacy reward field remains a real resolvable object record.
    assert(!L.reward || L.objects[L.reward], `${tag} reward object resolvable`);
    // turn-gated target Y is NOT a scene card until the rounds complete —
    // pinned behaviorally in the e2e and the gating block below.
    assert(X !== Y, `${tag} X and Y differ`);
  }
}

// ---------- Action-space exhaustiveness: every selectable pair has 3 stances ----------
// The D6 engine offers EXACTLY the three stances for ANY (scene × item)
// pair — the stance choice is role-play, never a quest gate.
{
  let pairs = 0;
  for (const ep of episodes) {
    if (!ep.level) continue;
    const L = levels[ep.level];
    if (!L) continue;
    // 2026-12-15: selectable scenes are the cast plus the level's containers.
    const scenes = [...(L.cast || []), ...((L.containers || []).map((c) => c.id))];
    const st = { ...makeState(), currentEpisodeId: ep.id };
    for (const scene of scenes) {
      for (const item of L.lekInventory) {
        const opts = getLevelChoices(st, scene, item);
        assert(opts.length === 3 && opts.every((o) => o.label && o.stance), `${L.id}: 3 stance choices for ${scene} × ${item} (got ${opts.length})`);
        pairs++;
      }
    }
    // mid-quest inventory (stage A grants obj_X): choices still 3 for X on anyone
    const X = ((L.quest.stages[0].world || {}).addToLek || [])[0];
    const midState = { ...st, lvlQuestStage: 1, lvlInventory: [...L.lekInventory, X] };
    for (const scene of scenes) {
      const opts = getLevelChoices(midState, scene, X);
      assert(opts.length === 3, `${L.id}: 3 stance choices for ${scene} × ${X} mid-quest`);
    }
  }
  assert(pairs >= 7 * 3 * 3, `exhaustiveness probed the full action space (${pairs} pairs)`);
}

// ---------- Bespoke stance labels on the stage pair; templates elsewhere ----------
{
  const L = levels.lvl_001;
  const st0 = { ...makeState(), currentEpisodeId: 'lvl_001' };
  const stage = L.quest.stages[0];
  const bespoke = getLevelChoices(st0, stage.target, stage.item);
  assert(bespoke[0].label === stage.actions.give && bespoke[1].label === stage.actions.keep && bespoke[2].label === stage.actions.work,
    'stage pair renders the bespoke moral-dilemma labels');
  const generic = getLevelChoices(st0, L.frc, L.lekInventory[2]);
  assert(generic[0].label.includes(L.objects[L.lekInventory[2]].name), 'off-stage pair fills the canonical template with the item name');
  assert(generic.every((o) => o.stance && o.stance.length > 3), 'every choice carries its stance name');
}

// ---------- Episode selection picks a level from the 18 ----------
{
  const s = makeState();
  const ep = getNextEpisode(s, env);
  assert(ep && ep.level && levels[ep.level], `episode selection picks a bundled level (got ${ep && ep.id})`);
}


// ---------- E2E: full quest playthrough of ALL 7 levels via tap() ----------
// Drives, per level: the quest log, stage A (correct pair, rotating stance),
// the once-only afterLine on a re-try, clue escalation at stage B (two wrong
// pokes → item clue then target clue, both persisted in the log), the
// visible world effects (X moves into the pockets, then to the FRC's frame),
// immediate stage C on its inanimate container target (no round-8 wait), the
// win, and the stance tally on the victory screen.
{
  let totalValveToasts = 0, totalOutOfTag = 0, totalGoalsFired = 0, totalQuizzes = 0;
  const playables = episodes.filter((e) => e.level && levels[e.level]);
  assert(playables.length === 7, `7 playable episodes (got ${playables.length})`);
  let carriedKeepsakes = [];

  playables.forEach((ep, epIdx) => {
    const L = levels[ep.level];
    const tag = `[e2e ${L.id}]`;
    const [frc, other] = L.cast;
    const [sa, sb, sc] = L.quest.stages;
    // X: the object stage A moves into Lek's pockets (the visible record).
    // Y: the stage-C inanimate container target (selectable from the start).
    const X = ((sa.world || {}).addToLek || [])[0] || (L.sceneObjects || [])[0];
    const Y = sc.target;
    // 2026-12-15 one-place-per-object: X may start in a carrier's hands.
    const carryOf = (cid) => (L.charInventory && L.charInventory[cid] !== undefined)
      ? L.charInventory[cid]
      : ((characters[cid] || {}).inventory || []);
    const XCarriedBy = (L.cast || []).filter((cid) => carryOf(cid).includes(X));
    // Enter the level through the REAL startLevelState (episode-selection
    // itself is covered separately below) so every one of the 18 gets driven.
    // Keepsakes won in earlier episodes ride along, as in a real campaign.
    const base = makeState({ lekKeepsakes: carriedKeepsakes });
    const s0 = apply(base, startLevelState(base, ep));
    let s = s0;
    assert(s.currentView === 'level' && s.lvlPhase === 'narrator', `${tag} level opens in narrator phase`);
    for (const k of carriedKeepsakes) assert((s.lvlInventory || []).includes(k), `${tag} keepsake ${k} rides in the dealt pockets`);
    for (let i = 0; i < 20 && s.lvlPhase === 'narrator'; i++) s = tap(s, 'next');
    assert(s.lvlPhase === 'charTurn' && s.lvlCurrentTurn, `${tag} FRC turn begins after opening`);
    assert(s.lvlCurrentTurn.speaker === frc, `${tag} FRC is the dealt character`);

    // Quest log on the move screen: statement, 3 stages, rounds, FRC goal.
    s = tap(s, 'acts'); // finish turn 1 into the first move screen
    if (s.lvlPhase === 'quiz') { s = tap(s, 'answer'); s = tap(s, 'grade', 'good'); }
    s = tap(s, 'continue');
    assert(s.lvlPhase === 'playerMove', `${tag} first FRC turn passes to the move screen`);
    let q = lp(s).quest;
    assert(q && q.statement.length > 20, `${tag} quest statement visible`);
    assert(q.stages.length === 3 && q.stages[0].current && !q.stages[0].done && !q.stages[2].done, `${tag} quest log shows stage 1 current`);
    assert(q.rounds.taken === 1 && q.rounds.total === 8, `${tag} rounds counter 1/8`);
    assert(q.frcGoal && q.frcGoal.who && q.frcGoal.met === false, `${tag} FRC goal listed, preconditions unmet`);

    const stance0 = epIdx % 3;
    let quizzes = 1, choicesMade = 0, goalFired = false;
    let didA = false, didB = false, didRetry = false, pokes = 0;
    let guard = 0;
    while (s.lvlPhase !== 'won' && guard++ < 200) {
      if (s.lvlPhase === 'charTurn') {
        const turnTag = s.lvlCurrentTurn.tag;
        s = tap(s, 'acts');
        if (s.lvlPhase === 'quiz') {
          quizzes++;
          if (s.toast && /backlog valve/.test(s.toast)) totalValveToasts++;
          const card = s.cards.find((c) => c.id === s.vocabReviewCardId);
          if (tags[turnTag] && card && !tags[turnTag].includes(card.vocabId)) totalOutOfTag++;
          assert(s.vocabReviewCardId, `${tag} quiz card locked`);
          s = tap(s, 'answer');
          s = tap(s, 'grade', quizzes % 4 === 0 ? 'hard' : 'good');
          if (s.lvlResult && L.frcGoal && s.lvlResult.line === L.frcGoal.line) goalFired = true;
          assert(s.lvlPhase === 'result', `${tag} result after rating`);
        } else if (s.lvlResult && L.frcGoal && s.lvlResult.line === L.frcGoal.line) {
          goalFired = true; // no-quiz path still presents the FRC goal line
        }
        s = tap(s, 'continue');
        continue;
      }
      if (s.lvlPhase === 'result') { s = tap(s, 'continue'); continue; }
      if (s.lvlPhase === 'narrator') {
        for (let i = 0; i < 20 && s.lvlPhase === 'narrator'; i++) s = tap(s, 'next');
        continue;
      }
      if (s.lvlPhase === 'playerMove') {
        const mv = lp(s).move;
        const sceneIds = mv.sceneCards.map((c) => c.id);
        const invIds = mv.inventoryCards.map((c) => c.id);
        // No turn-gate: Y is an inanimate container row selectable from round 0.
        assert(sceneIds.includes(Y), `${tag} stage C target container always selectable in scene`);
        // Standing world-effect invariants: the visible record of each stage.
        if (didA && !didB) {
          if ((L.sceneObjects || []).includes(X)) assert(!sceneIds.includes(X), `${tag} obj_X left the scene after stage A`);
          assert(invIds.includes(X), `${tag} obj_X in the pockets after stage A`);
          assert(mv.inventoryCards.some((c) => c.id === X && /in Lek's hands/.test(c.description || '')), `${tag} obj_X description rewritten by the world effect`);
          if (XCarriedBy.length) {
            assert((s.lvlCharInvRemoved || []).includes(X), `${tag} obj_X handed over from ${XCarriedBy.join('/')} at stage A`);
          }
        }
        if (didB) {
          assert(!invIds.includes(X), `${tag} obj_X left the pockets after stage B`);
          assert((s.lvlCharInvAdditions || {})[frc] && s.lvlCharInvAdditions[frc].includes(X), `${tag} obj_X recorded in the FRC's carried inventory`);
        }
        if (!didA) {
          assert(sceneIds.includes(other) && sceneIds.includes(frc), `${tag} both cast members in the scene before stage A`);
          // X starts visible: on the table OR in a carrier's hands (never in
          // the pockets, unless a previously won keepsake put it there — the
          // world effect still moves it out of the carrier's hands).
          assert(sceneIds.includes(X) || XCarriedBy.length > 0, `${tag} obj_X starts visible in the scene or a carrier's hands`);
          assert(!invIds.includes(X) || carriedKeepsakes.includes(X), `${tag} obj_X starts out of the pockets (unless a keepsake)`);
          s = act(s, sa.target, sa.item, stance0); choicesMade++;
          assert((s.lvlQuestStage || 0) === 1, `${tag} ANY stance on the stage-A pair advances the quest`);
          s = tap(s, 'continue');
          didA = true;
          continue;
        }
        if (didA && !didRetry) {
          // Once-only: re-trying the completed pair tells the truth, no advance.
          const stageBefore = s.lvlQuestStage;
          s = act(s, sa.target, sa.item, (stance0 + 1) % 3); choicesMade++;
          assert(s.lvlResult.line === sa.afterLine, `${tag} re-trying a done stage shows its afterLine`);
          assert((s.lvlQuestStage || 0) === stageBefore, `${tag} re-try does not advance the stage`);
          s = tap(s, 'continue');
          didRetry = true;
          continue;
        }
        if (!didB) {
          if (pokes < 2) {
            // Escalating clues: one miss per visit (FRC turns alternate in
            // between). Any miss on the CURRENT stage names first the item,
            // then the world target; both persist in the quest log. The
            // wrong item must not belong to a completed stage's pair.
            const wrongItem = L.lekInventory.find((i) => i !== sb.item && i !== sa.item && i !== sc.item);
            s = act(s, other, wrongItem, pokes); choicesMade++;
            assert(s.lvlResult.line === sb.clues[pokes], `${tag} miss #${pokes + 1} gives clue #${pokes + 1}`);
            if (pokes === 1) {
              q = lp(s).quest;
              assert(q.clues.includes(sb.clues[0]) && q.clues.includes(sb.clues[1]), `${tag} both clues persisted in the quest log`);
            }
            pokes++;
            s = tap(s, 'continue');
            continue;
          }
          s = act(s, frc, X, (stance0 + 1) % 3); choicesMade++;
          assert((s.lvlQuestStage || 0) === 2, `${tag} stage B advances on ANY stance`);
          s = tap(s, 'continue');
          // The FRC's long-press frame shows the carried object.
          s = play(s, 'onLevelExpandCard', frc);
          const exp = lp(s).expanded;
          assert(exp && exp.inventory && exp.inventory.some((o) => o.id === X), `${tag} FRC frame displays obj_X as carried`);
          s = play(s, 'onLevelCollapseCard');
          didB = true;
          q = lp(s).quest;
          assert(q.frcGoal.met === true, `${tag} FRC goal preconditions shown met after stage B`);
          continue;
        }
        // Stage C is immediately playable once stage B is done — no waiting.
        assert(invIds.includes(sc.item), `${tag} stage C item in Lek's pockets without waiting`);
        s = act(s, Y, sc.item, (stance0 + 2) % 3); choicesMade++;
        assert(lp(s).result.won === true, `${tag} final result carries the won flag`);
        s = tap(s, 'continue');
        continue;
      }
      break;
    }

    assert(s.lvlPhase === 'won', `${tag} level completed (guard=${guard})`);
    if (L.reward) {
      assert((s.lvlInventory || []).includes(L.reward), `${tag} beta-1 reward in the pockets after the win`);
      assert((s.lekKeepsakes || []).includes(L.reward), `${tag} beta-1 reward recorded as a keepsake`);
    }
    const w = lp(s).won;
    assert(w.headline === sc.bubble, `${tag} victory headline is the final stage's bubble`);
    assert(!w.reward || w.reward.name === (L.objects[L.reward] || {}).name, `${tag} victory names the reward object`);
    const tally = (w.stances || []).reduce((n, x) => n + x.count, 0);
    assert(tally === choicesMade, `${tag} stance tally counts every choice (${tally} vs ${choicesMade})`);
    assert((w.stances || []).length >= 2, `${tag} at least two stances exercised tonight`);
    assert(quizzes >= 2, `${tag} vocab reviewed along the way (${quizzes} quizzes)`);
    assert((s.lvlTurnsTaken || 0) >= 2 && (s.lvlTurnsTaken || 0) < 8, `${tag} won in fewer than 8 FRC rounds without waiting (${s.lvlTurnsTaken})`);
    if (goalFired) totalGoalsFired++;
    totalQuizzes += quizzes;
    carriedKeepsakes = s.lekKeepsakes || carriedKeepsakes;
  });

  assert(totalQuizzes >= 7 * 2, `whole-strip review pressure across all levels (${totalQuizzes} quizzes)`);
  assert(totalGoalsFired >= 0, `FRC goal firing counted separately below (fast playthroughs fired ${totalGoalsFired}/7)`);
  // Overpressure valve toast: whenever the valve redirected a serve to an
  // out-of-tag card, the quiz must carry the toast explaining it.
  if (totalOutOfTag > 0) {
    assert(totalValveToasts > 0, `valve toast seen at least once (${totalOutOfTag} out-of-tag serves)`);
  }
  console.log(`  e2e: 7 levels won, ${totalQuizzes} quizzes, FRC goals fired ${totalGoalsFired}/7, valve toasts ${totalValveToasts}, out-of-tag serves ${totalOutOfTag}`);
}

// ---------- No round-8 gate: stage C playable at round 0; legacy wait still harmless ----------
{
  const L = levels.lvl_003;
  const ctnTarget = L.quest.stages[2].target;
  let s = { ...makeState({ lvlInventory: L.lekInventory }), currentView: 'level', currentEpisodeId: 'lvl_003', lvlPhase: 'playerMove', lvlQuestStage: 2, lvlTurnsTaken: 0 };
  let sceneIds = lp(s).move.sceneCards.map((c) => c.id);
  assert(sceneIds.includes(ctnTarget), 'stage C container target selectable at 0 FRC rounds (no round-8 gate)');
  s = act(s, ctnTarget, L.quest.stages[2].item, 0);
  assert((s.lvlQuestStage || 0) === 3, 'stage C completes immediately without taking 8 rounds');
  s = tap(s, 'continue');
  assert(s.lvlPhase === 'narrator' || s.lvlPhase === 'won', 'final stage continues to finale/won without extra FRC rounds');

  // Legacy wait handler still advances the night cleanly without spending items.
  s = { ...makeState(), currentView: 'level', currentEpisodeId: 'lvl_003', lvlPhase: 'playerMove', lvlTurnsTaken: 2, lvlQuestStage: 1 };
  const invLen = (s.lvlInventory || []).length;
  s = tap(s, 'wait');
  assert(s.lvlPhase === 'charTurn' && s.lvlCurrentTurn, 'wait advances to the next FRC round');
  assert((s.lvlInventory || []).length === invLen && (s.lvlQuestStage || 0) === 1, 'wait spends no item and advances no stage');
}

// ---------- FRC goal: entangled preconditions, once-only reward ----------
{
  for (const L of Object.values(levels)) {
    const fg = L.frcGoal;
    const turn = L.turns.find((t) => t.id === fg.turn);
    // Preconditions met -> the success line replaces the plain result and the
    // reward object lands in the FRC's carried inventory.
    let s = makeState({ currentView: 'level', currentEpisodeId: L.id, lvlPhase: 'charTurn', lvlCurrentTurn: turn, lvlQuestStage: 2 });
    s = tap(s, 'acts');
    if (s.lvlPhase === 'quiz') { s = tap(s, 'answer'); s = tap(s, 'grade', 'good'); }
    assert(s.lvlResult && s.lvlResult.line === fg.line, `[${L.id}] preconditions met: FRC goal success line (got "${(s.lvlResult || {}).line && s.lvlResult.line.slice(0, 40)}...")`);
    assert((s.lvlCharInvAdditions[L.frc] || []).includes(fg.rewardObject), `[${L.id}] FRC reward object in the carried inventory`);
    // Coming around again: no second copy, plain result restored.
    s = { ...s, lvlPhase: 'charTurn', lvlCurrentTurn: turn };
    s = tap(s, 'acts');
    if (s.lvlPhase === 'quiz') { s = tap(s, 'answer'); s = tap(s, 'grade', 'good'); }
    assert((s.lvlCharInvAdditions[L.frc] || []).filter((o) => o === fg.rewardObject).length === 1, `[${L.id}] FRC reward lands once only`);
    assert(!s.lvlResult || s.lvlResult.line !== fg.line, `[${L.id}] repeat of the goal turn shows the plain result`);
    // Preconditions unmet -> the attempt fails quietly (plain result, no reward).
    let s2 = makeState({ currentView: 'level', currentEpisodeId: L.id, lvlPhase: 'charTurn', lvlCurrentTurn: turn, lvlQuestStage: 1 });
    s2 = tap(s2, 'acts');
    if (s2.lvlPhase === 'quiz') { s2 = tap(s2, 'answer'); s2 = tap(s2, 'grade', 'good'); }
    assert(s2.lvlResult && s2.lvlResult.line === (L.turnResults[fg.turn] || {}).line, `[${L.id}] preconditions unmet: plain turn result`);
    assert(!((s2.lvlCharInvAdditions || {})[L.frc] || []).includes(fg.rewardObject), `[${L.id}] no reward without the preconditions`);
    // Retry arc: a LATER-script turn with the preconditions met succeeds too —
    // the FRC keeps pursuing the want once their goal turn has passed.
    const lastTurn = L.turns[L.turns.length - 1];
    if (lastTurn.id !== fg.turn) {
      let s3 = makeState({ currentView: 'level', currentEpisodeId: L.id, lvlPhase: 'charTurn', lvlCurrentTurn: lastTurn, lvlQuestStage: 2 });
      s3 = tap(s3, 'acts');
      if (s3.lvlPhase === 'quiz') { s3 = tap(s3, 'answer'); s3 = tap(s3, 'grade', 'good'); }
      assert(s3.lvlResult && s3.lvlResult.line === fg.line, `[${L.id}] later turn retries the FRC goal when preconditions are met`);
      assert((s3.lvlCharInvAdditions[L.frc] || []).includes(fg.rewardObject), `[${L.id}] retry lands the reward object`);
    }
  }
}

// ---------- EXACT-v1 scheduling regression (2026-12-01 user report) ----------
// Bugs 2/3/5: v2's pickLevelQuizCard deviated from v1 — a cooldown filter on
// in-tag due cards let NEW cards jump ahead of episode due cards; a same-day
// `interval <= 1` due clause served interval-1 cards (learned today, due
// TOMORROW) a day early; and the tag's new card was offered BEFORE the
// overpressure valve, so under backlog no v1 valve existed. These tests pin
// the v1 semantics: again-first (no cooldown) -> in-tag due (no cooldown,
// isCardDue incl. failedToday) -> overpressure valve gates new cards ->
// tag new -> global due -> any new.
{
  const mk = (cardStats, extra = {}) => makeState({
    tags: { test_tag: ['v_test'] },
    cards: [
      { id: 'c_due', vocabId: 'v_test', direction: 'eng-thai', front: 'a', back: 'b' },
      { id: 'c_new', vocabId: 'v_test', direction: 'thai-eng', front: 'b', back: 'a' },
    ],
    cardStats,
    againQueue: [],
    ...extra,
  });

  // Bug 2: a due in-tag card is served EVEN while in the lastQuizCardIds
  // cooldown — v1 applies the cooldown only to global serving. (Old v2 code
  // skipped it and served the tag's NEW card instead.)
  {
    const s = mk({ c_due: { repetitions: 1, interval: 6, ef: 2.5, lastReviewed: FIXED_DAY - 7, failedToday: false } },
      { lastQuizCardIds: ['c_due'] });
    const pick = pickLevelQuizCard(s, env, 'test_tag');
    assert(pick && pick.id === 'c_due', `due-in-tag card beats new card even in quiz cooldown (got ${pick && pick.id})`);
  }

  // Bug 3: a card LEARNED today (new card rated good -> interval 1, due
  // TOMORROW, failedToday false) must NOT be served today. v1's failed-
  // earlier-today case is the failedToday flag, not an interval heuristic.
  // (The tag's NEW card is the correct pick here — nothing is due and the
  // valve is closed. Old v2 code served c_due via the buggy interval clause.)
  {
    const s = mk({ c_due: { repetitions: 1, interval: 1, ef: 2.5, lastReviewed: FIXED_DAY, failedToday: false } });
    const pick = pickLevelQuizCard(s, env, 'test_tag');
    assert(pick && pick.id === 'c_new', `interval-1 card learned today is not due today (got ${pick && pick.id})`);
    assert(tagHasDueCard(s, env, 'test_tag') === false, 'tagHasDueCard: learned-today interval-1 card is not due');
    assert(turnTagUrgency(s, env, 'test_tag') === 1, `turnTagUrgency: only the partner NEW card scores (got ${turnTagUrgency(s, env, 'test_tag')})`);
  }

  // Bug 3 counterpart: a card FAILED earlier today (failedToday flag, the v1
  // read-side rule) IS due — including when a seeded state lacks the queue.
  {
    const s = mk({ c_due: { repetitions: 0, interval: 1, ef: 2.5, lastReviewed: FIXED_DAY, failedToday: true } });
    const pick = pickLevelQuizCard(s, env, 'test_tag');
    assert(pick && pick.id === 'c_due', `failedToday card stays servable same-day (got ${pick && pick.id})`);
    assert(tagHasDueCard(s, env, 'test_tag') === true, 'tagHasDueCard: failedToday card is due');
  }

  // Bug 5: OVERPRESSURE VALVE — when counters.due > counters.new, NO new
  // card may enter; the quiz serves the globally most-due card instead
  // (v1's onTapNextLine valve, the missing v2 feature).
  {
    const cards = [{ id: 'c_new', vocabId: 'v_test', direction: 'eng-thai', front: 'a', back: 'b' }];
    const cardStats = {};
    for (let i = 0; i < 11; i++) {
      cards.push({ id: `c_due_${i}`, vocabId: `v_other_${i}`, direction: 'eng-thai', front: 'x', back: 'y' });
      cardStats[`c_due_${i}`] = { repetitions: 2, interval: 5, ef: 2.5, lastReviewed: FIXED_DAY - 9, failedToday: false };
    }
    const s = makeState({ tags: { test_tag: ['v_test'] }, cards, cardStats, againQueue: [] });
    const pick = pickLevelQuizCard(s, env, 'test_tag');
    assert(pick && pick.id !== 'c_new', `overpressure: global due card served, tag new card withheld (got ${pick && pick.id})`);
    assert(pick && pick.id.startsWith('c_due_'), `overpressure: the served card is a due card (got ${pick && pick.id})`);
  }

  // Valve closed (due fits the allowance): the tag's NEW card IS offered —
  // the v1 non-overpressure path, guarding against overcorrection.
  {
    const s = mk({ c_due: { repetitions: 2, interval: 3, ef: 2.5, lastReviewed: FIXED_DAY - 1, failedToday: false } });
    // due tomorrow (FIXED_DAY+2), not today -> only the new card is servable
    const pick = pickLevelQuizCard(s, env, 'test_tag');
    assert(pick && pick.id === 'c_new', `valve closed: tag new card served when no due cards (got ${pick && pick.id})`);
  }
}

// ---------- FRC chooses actions to review vocab (overpressure design) ----------
{
  // Make ONLY one turn tag's vocab due. The FRC must prefer a turn whose
  // situation has something servable.
  const cards = generateCards(vocabItems);
  const probe = levels[level.levels[0]];
  const tag = probe.turns[3].tag;
  const cardStats = {};
  for (const c of cards) {
    if (tags[tag].includes(c.vocabId)) {
      cardStats[c.id] = { repetitions: 1, interval: 6, ef: 2.5, lastReviewed: FIXED_DAY - 7 };
    }
  }
  let s = makeState({ cardStats, againQueue: [], currentEpisodeId: probe.id });
  const { turn } = chooseLevelTurn(s, env);
  assert(turn.tag === tag, `FRC picks the turn whose situation has due vocab (got ${turn.tag})`);
  const card = pickLevelQuizCard(s, env, turn.tag);
  assert(card && tags[tag].includes(card.vocabId), 'quiz serves the due in-tag card');
}

// ---------- Import preserves bundled universe, brings progress ----------
{
  const cards = generateCards(vocabItems);
  const imported = JSON.stringify({
    ...makeState(),
    episodes: [{ id: 'ep_old_1' }],
    vocabItems: [{ id: '999-1.', thai: 'เก่า', english: 'old', phonetics: 'gào' }],
    cardStats: { 'card-402-15.-thai-eng': { repetitions: 2, interval: 8, ef: 2.5, lastReviewed: 20760 } },
    againQueue: ['card-439-19.-eng-thai'],
  });
  const patch = Handlers.onImportState(makeState(), env, imported);
  assert(patch.episodes === undefined && patch.vocabItems === undefined, 'import does not clobber bundled episodes/vocab');
  assert(patch.cardStats && patch.cardStats['card-402-15.-thai-eng'].interval === 8, 'import brings card progress');
  assert(patch.againQueue && patch.againQueue.includes('card-439-19.-eng-thai'), 'import brings the again queue');
  const s = apply(makeState(), patch);
  // BETA-2 (P1): bundle grew to 154 vocab (80 Pak Soi + 34 ported v1 due + 40 new b2).
  assert(s.episodes.length === 7 && s.vocabItems.length === 154, 'bundled universe intact after import');
}

// ---------- Content browser ----------
{
  let s = makeState();
  const b = getProps(s, env).contentBrowser;
  assert(b && b.open === false, 'browser starts closed');
  s = play(s, 'onOpenContentBrowser');
  const b2 = getProps(s, env).contentBrowser;
  assert(b2.open === true, 'browser opens');
  assert(b2.characters.some((c) => c.name === 'Mae Tim'), 'browser lists Mae Tim');
  assert(b2.places.some((p) => p.id === 'place_laundromat'), 'browser lists the laundromat');
  assert(b2.vocab.length === 154, `browser lists all 154 vocab (got ${b2.vocab.length})`);
  const dueWord = b2.vocab.find((v) => v.id === '439-19.');
  assert(dueWord && dueWord.tags.length >= 1, 'vocab entry carries its situation tags');
  assert(b2.tags.length === 154 && b2.tags.every((t) => t.vocab.length === 1), '154 situation tags with their vocab');
  assert(b2.levels.length === 7 && b2.levels.every((l) => levels[l.id]), '7 written levels listed');
  const someLvl = b2.levelDetails.find((d) => d.id === level.levels[0]);
  assert(someLvl && someLvl.title.length > 0, 'level detail renders a title');
  assert(someLvl.quest && someLvl.quest.statement.length > 10, 'level detail exposes the quest statement');
  assert(someLvl.quest.stages.length === 3, 'level detail exposes the 3 quest stages');
  assert(someLvl.frcGoal && someLvl.frcGoal.objective.length > 5, 'level detail exposes the FRC goal');
  assert(Array.isArray(someLvl.stances) && someLvl.stances.length === 3, 'level detail exposes the stance list');
}

console.log(`\ntest-level.mjs: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
