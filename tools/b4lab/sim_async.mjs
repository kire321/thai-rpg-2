import {
  Handlers, getProps, getItemLocations, getItemLocation, levelObjects,
  getLevelChoices, beta2ActionInfo,
} from '../../src/controller/controller.js';
import { makeEnv, makeBaseState, startSpecificLevel, play, rngFromSeed, gaussFromRng } from './common.mjs';

export async function runSimAsync({ cms, levelObj, seedNum = 42, variant = null, maxLekMoves = 40, initialLekPowerUps = { give: 1, keep: 1, work: 1 } }) {
  const L0 = variant && variant.level ? variant.level(levelObj, cms) : levelObj;
  const L = L0;
  const vTagsOverride = variant && variant.tagsOverride;
  const vTagsArr = variant && variant.tagsArrOverride ? [...cms.tagsArr, ...variant.tagsArrOverride.filter((t) => !cms.tagsArr.some((x) => x.id === t.id))] : cms.tagsArr;
  const tags = vTagsOverride ? { ...cms.tags, ...vTagsOverride } : Object.fromEntries(vTagsArr.map((t) => [t.id, t.vocab_item_ids]));
  const tagMeta = Object.fromEntries(vTagsArr.map((t) => [t.id, { name: t.name, description: t.description }]));

  const rng = rngFromSeed(seedNum * 7919 + 13);
  const gauss = gaussFromRng(rng);
  const env = makeEnv(cms, gauss);
  env.beta2PowerUpRng = rng;

  // local seedDeck import via common
  const { seedDeck } = await import('./common.mjs');
  const deck = seedDeck(cms, L, seedNum, {});
  const baseState = { ...makeBaseState(cms, L, tags, vTagsArr, deck), lekPowerUps: initialLekPowerUps, tagMeta };
  let state = startSpecificLevel(baseState, env, L);
  state = { ...state, tagMeta, lekPowerUps: initialLekPowerUps };
  env.content.tags = state.tags;

  const dbg = [], clean = [];
  const push = (t, both = true) => { dbg.push(t); if (both) clean.push(t); };
  const ctnMap = Object.fromEntries((L.containers || []).map((c) => [c.id, c]));
  const nameOf = (id) => {
    if (!id) return 'someone';
    if (cms.characters[id]) return cms.characters[id].name;
    if (ctnMap[id]) return ctnMap[id].name;
    const o = levelObjects(state)[id];
    return o ? o.name : id;
  };
  const cleanName = (s) => String(s || '').replace(/^the\s+/i, '');
  const speakerName = (cid) => cid && cms.characters[cid] ? cms.characters[cid].name : 'Narrator';
  const diffLines = (before, after) => {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    const out = [];
    for (const k of keys) {
      if (before[k] !== after[k] && (before[k] || after[k])) {
        out.push(`${cleanName(nameOf(k))} moved from ${before[k] ? cleanName(nameOf(before[k])) : 'offstage'} to ${after[k] ? cleanName(nameOf(after[k])) : 'offstage'}.`);
      }
    }
    return out;
  };
  const emitBlocks = (blocks, both = true) => {
    for (const b of blocks || []) {
      if (!b || b.text == null || b.text === '') continue;
      if (b.type === 'sd') push(`*${b.text}*`, both);
      else if (b.type === 'note' || b.type === 'move') push(`[${b.text}]`, both);
      else {
        const nm = (b.speaker === null || b.speaker === undefined) ? 'NARRATOR' : (cms.characters[b.speaker] ? speakerName(b.speaker).toUpperCase() : String(b.speaker).toUpperCase());
        push(`${nm}: ${b.text}`, both);
      }
    }
  };

  push(`# Playthrough transcript — ${L.title} (${L.id})`);
  push(`SETTING: ${(cms.places[L.location] || {}).name || L.location}.`);
  push(`PEOPLE IN THE SCENE: Lek (the player); ${(L.cast || []).map((c) => speakerName(c)).join(', ')}.`);
  const loc0 = getItemLocations(state);
  const groups0 = {};
  for (const [o, c] of Object.entries(loc0)) (groups0[c] = groups0[c] || []).push(cleanName(nameOf(o)));
  push(`STARTING POSSESSIONS: ${Object.entries(groups0).map(([c, os]) => `${cleanName(nameOf(c))}: ${os.join(', ')}`).join(' | ')}`);
  push(`QUEST LOGBOOK OPENING ENTRY: ${L.quest?.statement || ''}`);
  dbg.push('[Debug convention: tag chips appear below on the card-back line only, matching the real UI. The judge copy omits tag-chip text.]');

  const recentLines = [];
  const recordRecent = (line) => { recentLines.push(line); if (recentLines.length > 6) recentLines.shift(); };

  // Opening
  let g = 0;
  while (state.lvlPhase === 'narrator' && g++ < 20) {
    const ln = (state.lvlNarratorQueue || [])[state.lvlNarratorIndex || 0];
    if (ln) {
      const s = ln.character ? `${speakerName(ln.character).toUpperCase()}: ${ln.dialogue}` : `*${ln.dialogue}*`;
      push(s); recordRecent(ln.dialogue);
    }
    const prev = state.lvlNarratorIndex;
    state = play(state, env, 'onLevelNextLine');
    if (state.lvlNarratorIndex === prev && state.lvlPhase === 'narrator') break;
  }

  const stats = { byStage: [0,1,2].map(()=>({clears:0, firstPair:0, wrong:0, fails:0})), lekMoves: 0, frcTurns: 0, quizzes: 0, wrongPairGuesses: 0, cluesEarned: 0, skillFails: 0, stageClears: 0, completed: false, frcGoalWon: false, valveCards: 0, repeatedFrcTurns: 0, firstTryClears: 0 };
  const seenTurns = new Set();
  const llmLog = [];

  const ctx = {
    cms, env, rng, L, nameOf, cleanName, push, emitBlocks, diffLines, recentLines, stats, llmLog,
    getState: () => state, setState: (s) => { state = s; },
  };

  let guard = 0;
  while (guard++ < 110) {
    if (state.lvlPhase === 'won') { stats.completed = true; break; }
    if (state.lvlPhase === 'narrator') {
      let gg = 0;
      while (state.lvlPhase === 'narrator' && gg++ < 20) {
        const ln = (state.lvlNarratorQueue || [])[state.lvlNarratorIndex || 0];
        if (ln) {
          push(ln.character ? `${speakerName(ln.character).toUpperCase()}: ${ln.dialogue}` : `*${ln.dialogue}*`);
          recordRecent(ln.dialogue);
        }
        const prev = state.lvlNarratorIndex;
        state = play(state, env, 'onLevelNextLine');
        if (state.lvlNarratorIndex === prev && state.lvlPhase === 'narrator') break;
      }
      continue;
    }

    if (state.lvlPhase === 'charTurn') {
      const turn = state.lvlCurrentTurn;
      if (!turn) { state = { ...state, lvlPhase: 'playerMove' }; continue; }
      stats.frcTurns++;
      if (seenTurns.has(turn.id)) stats.repeatedFrcTurns++;
      seenTurns.add(turn.id);
      push(`--- ${speakerName(L.frc)}'s move #${stats.frcTurns} ---`);
      const beforeFrcLoc = getItemLocations(state);

      if (variant && variant.frcPreBeats) {
        const preRes = await variant.frcPreBeats(state, cms, turn, env);
        const beats = Array.isArray(preRes) ? preRes : (preRes && preRes.beats) || [];
        if (preRes && !Array.isArray(preRes) && preRes.state) state = preRes.state;
        emitBlocks(beats);
        const preLog = beats.filter((b) => b.type === 'line' || b.type === 'sd').slice(-3).map((b) => b.text).join(' ');
        recordRecent(preLog);
      } else {
        for (const sd of (turn.stage_directions || [])) { push(`*${sd}*`); recordRecent(sd); }
        const sp = speakerName(turn.speaker || L.frc).toUpperCase();
        push(`${sp}: ${turn.dialogue}`);
        recordRecent(turn.dialogue);
      }

      state = play(state, env, 'onLevelCharTurnDone');
      if (state.lvlPhase === 'quiz') {
        stats.quizzes++;
        const card = state.cards.find((c) => c.id === state.vocabReviewCardId);
        if (card) {
          const tagName = (tagMeta[state.lvlQuizTag] || {}).name || state.lvlQuizTag;
          const inTag = (tags[state.lvlQuizTag] || []).includes(card.vocabId);
          if (!inTag) stats.valveCards++;
          push(`[Flashcard front: ${card.front}]`, false);
          push(`[Card back: ${card.back} | tag chip: ${tagName}]`, false);
          clean.push(`[Flashcard front: ${card.front}]`);
          clean.push(`[Card back: ${card.back}]`);
          const r = rng();
          const q = r < 0.12 ? 2 : r < 0.30 ? 3 : 4;
          const ql = q === 2 ? 'Again (wrong)' : q === 3 ? 'Hard' : 'Good';
          push(`[Player answer: ${ql}]`);
          state = play(state, env, 'onLevelRateCard', card.id, q);
        }
      }
      if (state.lvlPhase === 'result') {
        if (variant && variant.frcPostBeats) {
          const postRes = await variant.frcPostBeats(state, cms, turn, env);
          const beats = Array.isArray(postRes) ? postRes : (postRes && postRes.beats) || [];
          if (postRes && !Array.isArray(postRes) && postRes.state) state = postRes.state;
          emitBlocks(beats);
          recordRecent(beats.filter((b) => b.type === 'line').map((b) => b.text).slice(-2).join(' '));
        } else {
          const r0 = state.lvlResult || { line: '' };
          const lbl = r0.speaker ? speakerName(r0.speaker).toUpperCase() : 'NARRATOR';
          push(`${lbl}: ${r0.line}`);
          recordRecent(r0.line);
        }
        const afterFrcLoc = getItemLocations(state);
        const d = diffLines(beforeFrcLoc, afterFrcLoc);
        if (d.length) push(`[Stage movement (actual game state): ${d.join(' ')}]`, true);
      }
      if (state.lvlFrcGoalGiven && !state.csFrcWinLogged) {
        state = { ...state, csFrcWinLogged: true };
        stats.frcGoalWon = true;
      }
      state = { ...state, toast: null };
      if (state.lvlPhase === 'result') state = play(state, env, 'onLevelResultDone');
      if (state.lvlPhase !== 'playerMove' && state.lvlPhase !== 'narrator' && state.lvlPhase !== 'won' && state.lvlPhase !== 'charTurn') break;
      continue;
    }

    if (state.lvlPhase === 'playerMove') {
      if (stats.lekMoves >= maxLekMoves) break;
      push(`--- Lek's move (stage ${(state.lvlQuestStage || 0) + 1}) ---`);
      const beforeLekLoc = getItemLocations(state);
      const stageIdxBefore = state.lvlQuestStage || 0;
      const r = await variant.playLekMove(state, ctx);
      const bs = stats.byStage[Math.min(2, stageIdxBefore)];
      if (r && r.state) state = r.state;
      if (r && r.info) {
        const bst = stats.byStage[Math.min(2, (beforeLekLoc && (state.lvlQuestStage || 0)) || 0)];
        const stIdx = r.info.stageIdx != null ? r.info.stageIdx : null;
        if (r.info.cleared) {
          stats.stageClears++; bs.clears++;
          if ((r.info.wrongBeforeClear || 0) === 0) { stats.firstTryClears++; bs.firstPair++; }
        }
        if (r.info.wrongPair) { stats.wrongPairGuesses++; bs.wrong++; }
        if (r.info.clue) stats.cluesEarned++;
        if (r.info.fail) { stats.skillFails++; bs.fails++; }
      }
      stats.lekMoves++;
      const afterLekLoc = getItemLocations(state);
      const d = diffLines(beforeLekLoc, afterLekLoc);
      if (d.length) push(`[Stage movement (actual game state): ${d.join(' ')}]`);
      if (state.lvlPhase === 'result') state = play(state, env, 'onLevelResultDone');
      if (state.lvlPhase !== 'charTurn' && state.lvlPhase !== 'narrator' && state.lvlPhase !== 'won' && state.lvlPhase !== 'playerMove') break;
      if (state.lvlPhase === 'playerMove') state = play(state, env, 'onLevelWait');
      continue;
    }
    break;
  }

  if (state.lvlPhase === 'won') {
    stats.completed = true;
    push('--- Finale / Victory ---');
    for (const f of (L.finale || [])) push(f.character ? `${speakerName(f.character).toUpperCase()}: ${f.dialogue}` : `*${f.dialogue}*`);
    const award = state.lvlLastPowerUpAward ? state.lvlLastPowerUpAward.label : 'stance power-ups';
    push(`[VICTORY screen: power-up award=${award}]`);
  }
  push(`[End: completed=${stats.completed}, Lek moves=${stats.lekMoves}, FRC moves=${stats.frcTurns}, first-try stage clears=${stats.firstTryClears}/${(L.quest.stages || []).length}]`);
  return { debugText: dbg.join('\n\n'), judgeText: clean.join('\n\n'), stats, finalState: state, llmLog };
}
