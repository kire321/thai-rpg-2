import {
  Handlers, getProps, getItemLocations, getItemLocation,
  levelObjects, getLevelChoices, beta2ActionInfo, getLevel,
} from '../../src/controller/controller.js';
const getContentsIds = (state, cid) =>
  Object.entries(getItemLocations(state)).filter(([, loc]) => loc === cid).map(([oid]) => oid);
import { loadCms, makeEnv, makeBaseState, startSpecificLevel, seedDeck, play, rngFromSeed, gaussFromRng } from './common.mjs';

export function runSim({
  cms, levelObj, tagsOverride = null, tagsArrOverride = null,
  seedNum = 42, deckOpts = {}, variant = null, maxLekMoves = 36,
  runLabel = 'run',
}) {
  const L0 = variant && variant.level ? variant.level(levelObj, cms) : levelObj;
  const L = L0;
  const vTagsOverride = tagsOverride || (variant && variant.tagsOverride) || null;
  const vTagsArrOverride = tagsArrOverride || (variant && variant.tagsArrOverride) || null;
  const baseTagsMap = cms.tags;
  const tags = vTagsOverride ? { ...baseTagsMap, ...vTagsOverride } : (vTagsArrOverride ? Object.fromEntries(vTagsArrOverride.map((t) => [t.id, t.vocab_item_ids])) : baseTagsMap);
  const tArr = vTagsArrOverride || cms.tagsArr;
  const deck = seedDeck(cms, L, seedNum, deckOpts);
  let state = makeBaseState(cms, L, tags, tArr, deck);
  const rng = rngFromSeed(seedNum * 7919 + 13);
  const gauss = gaussFromRng(rng);
  const env = makeEnv(cms, gauss);
  env.beta2PowerUpRng = rng;

  const objsAll = () => levelObjects(state);
  const ctnMap = Object.fromEntries((L.containers || []).map((c) => [c.id, c]));
  const nameOf = (id) => {
    if (!id) return 'someone';
    if (cms.characters[id]) return cms.characters[id].name;
    if (ctnMap[id]) return ctnMap[id].name;
    const o = objsAll()[id];
    if (o) return o.name;
    return id;
  };
  const speakerName = (cid) => cid && cms.characters[cid] ? cms.characters[cid].name : 'Narrator';
  const cleanName = (n) => n.replace(/^the\s+/i, '');
  const shortObj = (id) => cleanName(nameOf(id));

  const out = [];
  const log = (s) => out.push(s);
  const diffsOf = (before, after) => {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    const lines = [];
    for (const k of keys) {
      if (before[k] !== after[k] && (before[k] || after[k])) {
        lines.push(`${shortObj(k)} moved from ${before[k] ? cleanName(nameOf(before[k])) : 'offstage'} to ${after[k] ? cleanName(nameOf(after[k])) : 'offstage'}.`);
      }
    }
    return lines;
  };
  const locLine = () => {
    const loc = getItemLocations(state);
    const groups = {};
    for (const [oid, cid] of Object.entries(loc)) {
      (groups[cid] = groups[cid] || []).push(shortObj(oid));
    }
    const order = ['char_lek', ...(L.cast || []), ...(L.containers || []).map((c) => c.id)];
    const parts = [];
    for (const cid of order) {
      if (groups[cid] && groups[cid].length) parts.push(`${cleanName(nameOf(cid))}: ${groups[cid].join(', ')}`);
    }
    return parts.join(' | ');
  };

  // Start level
  state = startSpecificLevel(state, env, L);
  // Ensure env.content.tags reflects merged tags for controller urgency helpers
  env.content.tags = state.tags;
  log(`# Playthrough transcript — ${L.title} (${L.id})`);
  log('');
  log(`SETTING: ${(cms.places[L.location] || {}).name || L.location} (${L.location}).`);
  log(`PEOPLE IN THE SCENE: Lek (the player); ${(L.cast || []).map((c) => cms.characters[c]?.name || c).join(', ')}.`);
  log(`STARTING POSSESSIONS (game's single-location state): ${locLine()}`);
  log(`QUEST PREMISE (logbook opening entry): ${L.quest?.statement || ''}`);
  log('');

  // Opening narrator queue
  let guard = 0;
  while (state.lvlPhase === 'narrator' && guard++ < 30) {
    const p = getProps(state, env);
    const ln = p.level.line;
    if (ln) {
      const sp = ln.character ? speakerName(ln.character) : 'NARRATOR';
      if (ln.character) log(`${sp.toUpperCase()}: ${ln.dialogue}`);
      else log(`*${ln.dialogue}*`);
    }
    const before = state.lvlNarratorIndex;
    state = play(state, env, 'onLevelNextLine');
    if (state.lvlNarratorIndex === before && state.lvlPhase === 'narrator') break;
  }
  log('');

  const stats = {
    lekMoves: 0, frcTurns: 0, quizzes: 0, valveToasts: 0, valveCards: 0,
    againRatings: 0, stageClears: 0, wrongPairClues: 0, fails: 0,
    completed: false, frcGoalWon: false, repeatedTurnIds: 0,
  };
  const seenTurns = new Set();
  const locSnapshotInit = getItemLocations(state);
  let initialTargetGoalDone = false;

  function pickRating(cardId) {
    const r = rng();
    if (r < 0.12) { stats.againRatings++; return 2; }
    if (r < 0.32) return 3;
    return 4;
  }

  function renderQuizAndResult(frcTurn, locBeforeTurnAll) {
    // FRC turn presentation already emitted; trigger onLevelCharTurnDone
    state = play(state, env, 'onLevelCharTurnDone');
    if (state.lvlPhase === 'quiz') {
      stats.quizzes++;
      const card = state.cards.find((c) => c.id === state.vocabReviewCardId);
      const tagName = (state.tagMeta[turnTag(state)] || {}).name || turnTag(state);
      if (state.toast && state.toast.includes('backlog valve')) {
        stats.valveToasts++;
        log(`[Game notice: ${state.toast}]`);
      }
      if (card) {
        const inTag = (tags[turnTag(state)] || []).includes(card.vocabId);
        if (!inTag) stats.valveCards++;
        log(`[Flashcard quiz — Front: ${card.front}]`);
        const q = pickRating(card.id);
        const qLabel = q === 2 ? 'Again (wrong)' : q === 3 ? 'Hard' : q === 4 ? 'Good' : 'Easy';
        log(`[Player answer: ${qLabel} — Back: ${card.back} (${card.phonetics || ''})]`);
        state = play(state, env, 'onLevelRateCard', card.id, q);
      } else {
        state = play(state, env, 'onLevelResultDone');
      }
    } else if (state.lvlPhase === 'result') {
      // Beta 2 path shouldn't happen (betaVersion=3) unless no card
    }

    const beforeRes = getItemLocations(state);
    void beforeRes;
    let resLine = state.lvlResult ? state.lvlResult.line : '';
    let resSpeaker = state.lvlResult && state.lvlResult.speaker ? speakerName(state.lvlResult.speaker) : null;

    if (variant && variant.frcPostBeats) {
      const postRes = variant.frcPostBeats(state, cms, frcTurn, resLine, locBeforeTurnAll);
      const beats = Array.isArray(postRes) ? postRes : (postRes && postRes.beats) || [];
      if (postRes && !Array.isArray(postRes) && postRes.state) state = postRes.state;
      emitBlocks(beats);
    } else if (state.lvlPhase === 'result' && state.lvlResult) {
      const lbl = resSpeaker ? `${resSpeaker.toUpperCase()}` : 'NARRATOR';
      log(`${lbl}: ${resLine}`);
    }
    const afterRes = getItemLocations(state);
    const d = diffsOf(locBeforeTurnAll || beforeRes, afterRes);
    if (d.length) log(`[Stage movement (actual game state): ${d.join(' ')}]`);
    state = { ...state, toast: null };
    if (state.lvlPhase === 'result') state = play(state, env, 'onLevelResultDone');
  }

  function turnTag(s) { return s.lvlQuizTag || (s.lvlCurrentTurn && s.lvlCurrentTurn.tag); }

  function emitBlocks(blocks) {
    for (const b of blocks) {
      if (!b || b.text == null || b.text === '') continue;
      if (b.type === 'sd') log(`*${b.text}*`);
      else if (b.type === 'move') log(`*${b.text}*`);
      else if (b.type === 'note') log(`[${b.text}]`);
      else {
        const nm = b.speaker === null || b.speaker === undefined ? 'NARRATOR' : (typeof b.speaker === 'string' && cms.characters[b.speaker] ? speakerName(b.speaker) : b.speaker).toUpperCase();
        log(`${nm}: ${b.text}`);
      }
    }
  }

  // Main loop: FRC -> Lek -> FRC ...
  let mainGuard = 0;
  while (mainGuard++ < 80) {
    if (state.lvlPhase === 'won') { stats.completed = true; break; }
    if (state.lvlPhase === 'narrator') {
      let g = 0;
      while (state.lvlPhase === 'narrator' && g++ < 20) {
        const p = getProps(state, env);
        const ln = p.level.line;
        if (ln) {
          if (ln.character) log(`${speakerName(ln.character).toUpperCase()}: ${ln.dialogue}`);
          else log(`*${ln.dialogue}*`);
        }
        const prevIdx = state.lvlNarratorIndex;
        state = play(state, env, 'onLevelNextLine');
        if (state.lvlNarratorIndex === prevIdx && state.lvlPhase === 'narrator') break;
      }
      continue;
    }

    // FRC charTurn
    if (state.lvlPhase !== 'charTurn') {
      if (state.lvlPhase === 'playerMove') { /* handled below */ }
      else break;
    }
    if (state.lvlPhase === 'charTurn') {
      const turn = state.lvlCurrentTurn;
      stats.frcTurns++;
      if (seenTurns.has(turn.id)) stats.repeatedTurnIds++;
      seenTurns.add(turn.id);
      log(`--- FRC move #${stats.frcTurns} ---`);
      const tTargetId = turn.target ? turn.target.id : null;
      if (!(variant && variant.frcPreBeats)) log(`[On-screen highlight: ${cleanName(nameOf(turn.uses))} (currently with ${cleanName(nameOf(getItemLocation(state, turn.uses)))}) toward ${cleanName(nameOf(tTargetId))}]`);

      const beforeFrc = getItemLocations(state);
      if (variant && variant.frcPreBeats) {
        const preRes = variant.frcPreBeats(state, cms, turn, env);
        const preBeats = Array.isArray(preRes) ? preRes : (preRes && preRes.beats) || [];
        if (preRes && !Array.isArray(preRes) && preRes.state) state = preRes.state;
        emitBlocks(preBeats);
      } else {
        for (const sd of (turn.stage_directions || [])) log(`*${sd}*`);
        log(`${speakerName(turn.speaker || L.frc).toUpperCase()}: ${turn.dialogue}`);
      }
      if (state.lvlPhase !== 'charTurn') { /* custom hook may have altered phase */ }
      const locBeforeTurnAll = beforeFrc;
      renderQuizAndResult(turn, locBeforeTurnAll);
      const fgNow = L.frcGoal && state.lvlFrcGoalGiven;
      if (fgNow && !initialTargetGoalDone) {
        initialTargetGoalDone = true;
        stats.frcGoalWon = true;
        log(`[FRC goal payoff fired: ${nameOf(L.frc)} now visibly holds reward object ${shortObj(L.frcGoal.rewardObject)}; Lek's quest stage is still ${state.lvlQuestStage}/${(L.quest.stages || []).length}]`);
      }
      if (state.lvlPhase === 'narrator' || state.lvlPhase === 'won') continue;
      if (state.lvlPhase !== 'playerMove') break;
    }

    // Lek playerMove
    if (stats.lekMoves >= maxLekMoves) break;
    log(`--- Lek's move (quest stage ${(state.lvlQuestStage || 0) + 1}/${(L.quest.stages || []).length}) ---`);
    const stageIdx = state.lvlQuestStage || 0;
    const stages = L.quest.stages || [];
    const stage = stages[stageIdx];
    const pocketIds = getContentsIds(state, 'char_lek');
    const sceneIds = [...(L.cast || []), ...(L.containers || []).map((c) => c.id)];

    if (variant && variant.playLekMove) {
      const r = variant.playLekMove(state, { cms, env, rng, L, stage, stageIdx, pocketIds, sceneIds, nameOf, cleanName, shortObj, log });
      if (r && r.state) state = r.state;
      stats.lekMoves++;
      if (state.lvlQuestStage !== stageIdx) stats.stageClears++;
      // Handle any narrator/win transitions via loop top
      if (state.lvlPhase === 'result') state = play(state, env, 'onLevelResultDone');
      if (state.lvlPhase !== 'charTurn' && state.lvlPhase !== 'narrator' && state.lvlPhase !== 'won') {
        // Ensure we enter FRC's turn after Lek's move if custom hook didn't
        if (state.lvlPhase === 'playerMove') state = play(state, env, 'onLevelWait');
      }
      continue;
    }

    if (!stage || pocketIds.length === 0 || sceneIds.length === 0) break;
    // Find the selectable UI scene id(s) that satisfy match for stage.item
    const matchingScenes = sceneIds.filter((sc) => beta2ActionInfo(state, sc, stage.item).match);
    const stItem = pocketIds.includes(stage.item) ? stage.item : pocketIds[0];
    let chosenScene = matchingScenes[0] || sceneIds[Math.floor(rng() * sceneIds.length)];
    let chosenItem = stItem;

    // ~55% of stages, first make one exploratory wrong-pair attempt to earn a clue (natural play)
    const exploreKey = `explored_${stageIdx}`;
    if (!state[exploreKey] && rng() < 0.55) {
      const wrongScenes = sceneIds.filter((sc) => !beta2ActionInfo(state, sc, stage.item).match);
      const wrongItems = pocketIds.filter((id) => id !== stage.item);
      if (wrongScenes.length && rng() < 0.5) {
        chosenScene = wrongScenes[Math.floor(rng() * wrongScenes.length)];
        chosenItem = stage.item && pocketIds.includes(stage.item) ? stage.item : pocketIds[0];
      } else if (wrongItems.length) {
        chosenItem = wrongItems[Math.floor(rng() * wrongItems.length)];
      }
      state = { ...state, [exploreKey]: true };
    } else if (!matchingScenes.length || !pocketIds.includes(stage.item)) {
      // Missing item not in pocket: try a pocket item on a scene target (or wait)
      if (rng() < 0.5) state = play(state, env, 'onLevelWait');
      if (state.lvlPhase !== 'playerMove') continue;
    }

    state = play(state, env, 'onSelectInventoryCard', chosenItem);
    if (state.lvlPhase !== 'choices') state = play(state, env, 'onSelectSceneCard', chosenScene);
    if (state.lvlPhase !== 'choices') {
      log(`[Lek could not pair ${shortObj(chosenItem)} with ${cleanName(nameOf(chosenScene))} — passes the turn.]`);
      state = play(state, env, 'onLevelWait');
      continue;
    }

    const pChoices = getProps(state, env).level.choices;
    const opts = pChoices.options;
    // Pick stance index with seeded variation (avoid always 0)
    const byChance = opts.map((o, i) => ({ i, c: o.chance != null ? o.chance : 5 })).sort((a, b) => b.c - a.c);
    const stancePick = rng() < 0.65 ? byChance[1].i : Math.floor(rng() * 3);
    log(`[Lek's action buttons on screen for ${pChoices.itemName} + ${pChoices.sceneName}: ` +
      opts.map((o, i) => `${String.fromCharCode(65 + i)}. "${o.label}" (${o.chance != null ? o.chance : '?'}/10 chance)`).join('  ') + ']');
    const usePu = false;
    log(`Lek selects ${String.fromCharCode(65 + stancePick)}: "${opts[stancePick].label}"${usePu ? ' (uses power-up)' : ''}`);
    const beforeLek = getItemLocations(state);
    state = play(state, env, 'onLevelChooseAction', stancePick, usePu);
    stats.lekMoves++;
    const r = state.lvlResult || { speaker: null, line: '' };
    const spk = r.speaker ? speakerName(r.speaker) : 'Narrator';
    log(`${spk.toUpperCase() === 'NARRATOR' ? 'NARRATOR' : spk.toUpperCase()}: ${r.line}`);
    const afterLek = getItemLocations(state);
    const d = diffsOf(beforeLek, afterLek);
    if (d.length) log(`[Stage movement (actual game state): ${d.join(' ')}]`);
    if (state.lvlQuestStage !== stageIdx) {
      stats.stageClears++;
      log(`[Quest log: stage ${stageIdx + 1} marked complete. New logbook: ${(getProps(state, env).level.quest.stages || []).map((s) => `${s.done ? 'DONE' : s.current ? 'CURRENT' : 'HIDDEN'} — ${s.done ? (s.memory || '') : s.current ? s.objective : ''}`).join(' // ')}]`);
      if ((getProps(state, env).level.quest.clues || []).length) {
        const qs = getProps(state, env).level.quest;
        qs.clues = [];
      }
    } else {
      // Distinguish clue vs fail roughly
      if (/doesn't do it|gets us nowhere|falls flat/.test(r.line)) {
        stats.wrongPairClues++;
        log(`[Clue added to logbook. Total clues collected: ${(state.lvlQuestClues || []).length}]`);
      } else {
        stats.fails++;
      }
      if (state.lvlLastPowerUpAward) log(`[Power-up awarded: ${state.lvlLastPowerUpAward.label}]`);
    }
    if (state.lvlLastPowerUpAward) log(`[Power-up awarded: ${state.lvlLastPowerUpAward.label}]`);

    if (state.lvlPhase === 'result') state = play(state, env, 'onLevelResultDone');
    if (state.lvlPhase === 'playerMove') {
      // shouldn't normally happen for lek result (it goes to charTurn)
      state = play(state, env, 'onLevelWait');
    }
  }

  if (state.lvlPhase === 'won' || state.lvlQuestStage >= (L.quest.stages || []).length) {
    stats.completed = state.lvlPhase === 'won';
    if (state.lvlPhase !== 'won') {
      log('--- Finale ---');
      for (const f of (L.finale || [])) {
        if (f.character) log(`${speakerName(f.character).toUpperCase()}: ${f.dialogue}`);
        else log(`*${f.dialogue}*`);
      }
      log(`[Lek wins. Final power-up award: ${state.lvlLastPowerUpAward ? state.lvlLastPowerUpAward.label : 'stance power-ups (see count)'}]`);
    } else {
      const wp = getProps(state, env).level.won;
      log(`[VICTORY screen: headline="${wp.headline || ''}", power-up award=${state.lvlLastPowerUpAward ? state.lvlLastPowerUpAward.label : 'none'}]`);
    }
  }
  log('');
  log(`[End of transcript: completed=${stats.completed}, Lek moves=${stats.lekMoves}, FRC moves=${stats.frcTurns}, quizzes=${stats.quizzes}, valve redirects=${stats.valveCards}, FRC goal paid=${stats.frcGoalWon}]`);
  void locSnapshotInit;
  return { transcript: out.join('\n\n'), stats, finalState: state, level: L };
}
