import { writeFileSync } from 'fs';
import { join } from 'path';
import { LAB_OUT, mapLimit, cacheGet, cacheSet, loadCms } from './common.mjs';
import { runSim } from './sim.mjs';
import { judgeTranscript } from './judge.mjs';
import {
  buildChainReactionV3, buildSimpleActionsVariant, canonicalNonlocSlotTags,
  cleanLevelFixtures, makeSimpleLekPlayer,
} from './variants.mjs';
import { genCardActionBatch, genSaOutcomes } from './gen_content.mjs';
import { buildLevelBridgeBank } from './gen_level_bridges.mjs';
import { buildAnchorBank } from './gen_content.mjs';
import { getItemLocations, getItemLocation, levelObjects } from '../../src/controller/controller.js';

const cms = loadCms();
const nonlocTags = cacheGet('nonloc_tags_v2');
const anchorBank = await buildAnchorBank(cms);
const tagMapsLevel = {};

// Implement directly here for speed with clean controller imports
import { pickLevelQuizCard } from '../../src/controller/controller.js';

function makeCardDriven({ cms, nonlocTags, slotTags, cardMap, bridgeBank, anchorBank, saOutcomes }) {
  const tagsArrMerged = [...cms.tagsArr, ...nonlocTags.filter((t) => !cms.tagsArr.some((x) => x.id === t.id))];
  const tagsOverride = Object.fromEntries(nonlocTags.map((t) => [t.id, t.vocab_item_ids]));
  let currentL = null;
  const ctnName = (id) => ((currentL.containers || []).find((c) => c.id === id) || {}).name || id;
  const nameOfObj = (state, id) => (levelObjects(state)[id] || {}).name || id;
  const nameOfChar = (id) => (cms.characters[id] ? cms.characters[id].name : id);

  const level = (L0) => {
    const L = cleanLevelFixtures(L0, cms);
    const newTurns = slotTags.map((tag, i) => ({
      id: `frc_turn_${i + 1}`, slotIdx: i, tag, speaker: L.frc,
      stage_directions: [''], dialogue: '', uses: L.frcGoal?.rewardObject || Object.keys(L.objects)[0],
      target: { type: 'container', id: L.containers[0].id },
    }));
    const turnResults = {};
    for (const t of newTurns) turnResults[t.id] = { speaker: L.frc, line: '', moveItems: {} };
    currentL = { ...L, turns: newTurns, turnResults, frcGoal: L.frcGoal ? { ...L.frcGoal, turn: '__never__' } : null };
    return currentL;
  };

  const frcPreBeats = (state, _cms, turn, env) => {
    const card = pickLevelQuizCard(state, env, turn.tag);
    const cm = (card && cardMap[card.vocabId]) || Object.values(cardMap)[0];
    const uses = cm.usesId, targetId = cm.targetId;
    const isChar = !!cms.characters[targetId];
    const usesName = nameOfObj(state, uses);
    const targetDisp = isChar ? nameOfChar(targetId) : ctnName(targetId);
    const frcName = nameOfChar(currentL.frc);

    const nextLoc = { ...getItemLocations(state) };
    nextLoc[uses] = isChar ? currentL.frc : targetId;
    const nextState = { ...state, lvlItemLocations: nextLoc, lvlInventory: Object.keys(nextLoc).filter((k) => nextLoc[k] === 'char_lek'), __cdTarget: targetId, __cdUses: uses };

    const sdPlain = isChar
      ? `${frcName} holds ${usesName} out toward ${targetDisp}.`
      : `${frcName} puts ${usesName} on ${targetDisp}.`;

    const beats = [];
    beats.push({ type: 'sd', text: sdPlain });
    if (cm.simpleLine) beats.push({ type: 'line', speaker: currentL.frc, text: cm.simpleLine });

    if (card) {
      const vocab = cms.vocabItems.find((v) => v.id === card.vocabId) || { thai: card.front, english: card.back };
      const cleanTh = cleanP(vocab.thai);
      const cleanEn = cleanP(vocab.english);
      const otherChars = (currentL.cast || []).filter((c) => c !== currentL.frc);
      const otherCharId = (isChar && targetId !== currentL.frc) ? targetId : (otherChars[0] || currentL.frc);
      const otherName = nameOfChar(otherCharId);
      const b = (bridgeBank && bridgeBank[card.vocabId]) || { s1Who: 'frc', s1: 'Let me put it this way.', s2Who: 'frc', s2: 'Anyway, back to it.' };
      // Since beat 1 simpleLine ALREADY bridges into anchor's exact topic, make segue1 a light conversational connector or direct continuation
      const s1Speaker = b.s1Who === 'other' ? otherCharId : currentL.frc;
      const s1Name = nameOfChar(s1Speaker);
      beats.push({ type: 'sd', text: `${s1Name} looks over toward ${s1Speaker === currentL.frc ? otherName : frcName}.` });
      beats.push({ type: 'line', speaker: s1Speaker, text: b.s1 });

      const anchorText = card.direction === 'thai-eng' ? cleanTh : ((anchorBank && anchorBank[card.vocabId]) || cleanEn);
      const anchorSd = card.direction === 'thai-eng'
        ? `${frcName} switches into Thai and says it to Lek, natural and unhurried.`
        : `${frcName} says it plainly, looking toward ${otherName} and Lek.`;
      beats.push({ type: 'sd', text: anchorSd });
      beats.push({ type: 'line', speaker: currentL.frc, text: anchorText });
    }
    return { state: nextState, beats };
  };

  function cleanP(s) {
    let x = String(s || '').split(' / ')[0].trim();
    x = x.replace(/\(([^)]*)\)/g, (m, inner) => (inner.trim().split(/\s+/).length <= 1 && inner.trim().length <= 10 && !/etc/i.test(inner) ? inner.trim() : ''));
    return x.replace(/\s+/g, ' ').trim();
  }

  const frcPostBeats = (state) => {
    const cId = state.__cdCardId;
    const b = (bridgeBank && bridgeBank[cId]) || { s2Who: 'frc', s2: 'Right, back to what we were doing.' };
    const otherChars = (currentL.cast || []).filter((c) => c !== currentL.frc);
    const otherCharId = otherChars[0] || currentL.frc;
    const s2Speaker = b.s2Who === 'other' ? otherCharId : currentL.frc;
    const s2Name = nameOfChar(s2Speaker);
    const uses = state.__cdUses, targetId = state.__cdTarget;
    const usesName = nameOfObj(state, uses);
    const frcName = nameOfChar(currentL.frc);
    const isChar = !!cms.characters[targetId];
    const outcomeSd = isChar ? `${usesName.charAt(0).toUpperCase() + usesName.slice(1)} stays in ${frcName}'s hand.` : `${usesName.charAt(0).toUpperCase() + usesName.slice(1)} ends up on ${ctnName(targetId)}.`;
    const cm = (cardMap && cardMap[cId]) || {};
    const beats = [
      { type: 'sd', text: `${s2Name} nods and turns back toward the task at hand.` },
      { type: 'line', speaker: s2Speaker, text: b.s2 },
      { type: 'sd', text: outcomeSd },
    ];
    if (cm.outLine) beats.push({ type: 'line', speaker: currentL.frc, text: cm.outLine });
    return beats;
  };

  return {
    tagsOverride, tagsArrOverride: tagsArrMerged,
    level,
    frcPreBeats: (state, _cms, turn, env) => {
      const r = frcPreBeats(state, _cms, turn, env);
      const card = pickLevelQuizCard(state, env, turn.tag);
      r.state = { ...r.state, __cdCardId: card ? card.vocabId : null };
      return r;
    },
    frcPostBeats,
    playLekMove: makeSimpleLekPlayer({ saOutcomes }),
  };
}

const outSummary = {};
for (const lid of ['lvl_039', 'lvl_001']) {
  const L0 = cms.levels[lid];
  const L = cleanLevelFixtures(L0, cms);
  const slotTags = canonicalNonlocSlotTags(nonlocTags, L);
  const bridgeBank = await buildLevelBridgeBank(L0, cms, anchorBank);
  const saOutcomes = await genSaOutcomes(L0, cms, (x) => cleanLevelFixtures(x, cms));

  // Candidate physical objects FRC can plausibly handle: FRC's SIG items + non-penalty items in Lek's starting pockets or containers (not held by others far away? Include FRC items + container items — FRC can pick up from counter)
  const objIds = new Set([...(L.charInventory[L.frc] || []), ...(L.containers || []).flatMap((c) => c.objectIds || []), ...(L.lekInventory || [])]);
  const objPool = [...objIds].filter((o) => L.objects[o] && !L.objects[o].penalty).map((o) => ({ id: o, name: L.objects[o].name })).slice(0, 12);
  const tgtPool = [...(L.containers || []).map((c) => ({ id: c.id, name: c.name, targetType: 'container' })), ...(L.cast || []).filter((c) => c !== L.frc).map((id) => ({ id, name: cms.characters[id].name, targetType: 'character' }))];

  const cards = cms.vocabItems.map((v) => ({ id: v.id, meaning: anchorBank[v.id] || v.english }));
  const chunks = [];
  for (let i = 0; i < cards.length; i += 32) chunks.push(cards.slice(i, i + 32));
  const maps = await mapLimit(chunks, 5, async (ch) => genCardActionBatch(L, cms, { objPool, tgtPool, cards: ch }));
  const cardMap = {};
  for (const arr of maps) for (const m of arr) {
    if (objPool.some((o) => o.id === m.usesId) && tgtPool.some((t) => t.id === m.targetId)) {
      const normId = cms.vocabItems.find((v) => v.id === m.id || v.id === m.id + '.' || v.id + '.' === m.id)?.id;
      if (normId) cardMap[normId] = m;
    }
  }
  // Fill any uncovered cards with fallback
  for (const v of cms.vocabItems) if (!cardMap[v.id]) cardMap[v.id] = { usesId: objPool[0].id, targetId: tgtPool[0].id, simpleLine: `I'm using ${objPool[0].name} to keep things in order.`, outLine: `That helps keep the work moving.` };
  console.log(lid, 'cardMap coverage:', Object.keys(cardMap).length);

  const vCard = makeCardDriven({ cms, nonlocTags, slotTags, cardMap, bridgeBank, anchorBank, saOutcomes });
  const rCard = runSim({ cms, levelObj: L0, seedNum: lid === 'lvl_039' ? 104 : 122, variant: vCard });
  writeFileSync(join(LAB_OUT, 'transcripts', `v7_card_${lid}.md`), rCard.transcript);
  const jCard = await judgeTranscript(rCard.transcript, { mode: 'rubric', temp: 0.2 });
  outSummary[lid] = { stats: rCard.stats, score: jCard.coherence_score, cats: jCard.categories, catSum: Object.values(jCard.categories).reduce((a, b) => a + b, 0), overall: jCard.overall_assessment, issues: jCard.issues, strengths: jCard.strengths, qVer: jCard.verifiedQuoteRatio };
  console.log('\nCARD-DRIVEN', lid, 'score', jCard.coherence_score, 'catSum', outSummary[lid].catSum, JSON.stringify(jCard.categories), 'qVer', outSummary[lid].qVer, 'moves', rCard.stats.lekMoves, 'valve', rCard.stats.valveCards);
  console.log('overall:', jCard.overall_assessment);
  for (const it of jCard.issues.slice(0, 10)) console.log(' -', it.category, it.severity, '|', it.quote.slice(0, 100), '|', it.explanation.slice(0, 140));
}
cacheSet('v7_card_summary', outSummary);
