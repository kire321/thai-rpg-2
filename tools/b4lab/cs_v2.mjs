import { getItemLocations, beta2ActionInfo } from '../../src/controller/controller.js';
import { simpleActionLabels, simpleActionMovesItem, cleanLevelFixtures, buildChainReactionV3 } from './variants.mjs';
import { pickCallStackSpec } from './variants_cs.mjs';
import { llmChoosePair } from './llm_player.mjs';

const NSD = 0.6745;

export function visibleView(state, cms, L, opts = {}) {
  const loc = getItemLocations(state);
  const objs = L.objects || {};
  const nameOf = (id) => cms.characters[id]?.name || (L.containers || []).find((c) => c.id === id)?.name || objs[id]?.name || id;
  const byHolder = {};
  for (const [o, c] of Object.entries(loc)) (byHolder[c] = byHolder[c] || []).push(o);
  const pocketItems = (byHolder.char_lek || []).map((id) => ({ id, name: (objs[id] || {}).name || id, description: ((objs[id] || {}).description || '').slice(0, 120) }));
  const validTargets = [
    ...(L.cast || []).map((id) => ({ id, name: nameOf(id), kind: 'person', visiblyHolding: (byHolder[id] || []).map((o) => (objs[o] || {}).name || o) })),
    ...(L.containers || []).map((c) => ({ id: c.id, name: c.name, kind: 'container', visiblyHolding: (byHolder[c.id] || []).map((o) => (objs[o] || {}).name || o) })),
  ];
  // Item descriptions for visible non-pocket objects (free inspect in UI)
  const visibleItemNotes = [];
  for (const t of validTargets) for (const n of t.visiblyHolding) visibleItemNotes.push(n);
  let logbook;
  if (opts.cs) {
    const stg = state.lvlQuestStage || 0;
    logbook = {
      outerGoal: `${opts.outerLabel}${stg > 2 ? ' [DONE]' : ' [open]'}`,
      subGoal: state.csRevMid ? `${opts.subLabel}${stg > 1 ? ' [DONE]' : ' [open]'}` : '[not yet discovered]',
      innerStep: state.csRevInner ? `${opts.innerLabel}${stg > 0 ? ' [DONE]' : ' [open]'}` : '[not yet discovered]',
      cluesCollected: state.lvlQuestClues || [],
      triedPairsThisStage: state._tried || [],
      frcGoalText: state.csFrcWon ? `${cms.characters[L.frc].name} has ALREADY won their own goal and received their reward.` : `${cms.characters[L.frc].name} is still pursuing: ${opts.frcGoalShort || 'their own goal'}`,
    };
  } else {
    logbook = {
      premise: L.quest?.statement || '',
      completedStageMemories: (L.quest?.stages || []).slice(0, state.lvlQuestStage || 0).map((s) => s.afterLine || s.bubble || '').filter(Boolean),
      cluesCollected: state.lvlQuestClues || [],
      triedPairsThisStage: state._tried || [],
      frcGoalText: L.frcGoal?.objective || '',
    };
  }
  const itemDescriptions = {};
  for (const [id, o] of Object.entries(objs)) itemDescriptions[id] = { name: o.name, description: o.description };
  return {
    place: (cms.places[L.location] || {}).name || L.location,
    openingGoalsYouHeard: (L.opening || []).map((o) => (o.character ? `${cms.characters[o.character]?.name}: ` : '') + o.dialogue),
    logbook,
    pocketItems,
    validTargets,
    visibleItemNames: [...new Set(visibleItemNotes)],
    itemDescriptions,
    recentStoryLines: opts.recentLines || [],
  };
}

function syncLoc(locations) {
  return { lvlItemLocations: locations, lvlInventory: Object.keys(locations).filter((k) => locations[k] === 'char_lek') };
}

// Baseline Beta 3 with LLM inference player
export function makeBaselineLlmVariant(opts = {}) {
  return {
    playLekMove: async (state, ctx) => {
      const { cms, L, env, push } = ctx;
      const stageIdx0 = state.lvlQuestStage || 0;
      const pocketIds = (Object.entries(getItemLocations(state))).filter(([, c]) => c === 'char_lek').map(([o]) => o);
      const sceneIds = [...(L.cast || []), ...(L.containers || []).map((c) => c.id)];
      if (!pocketIds.length || !sceneIds.length) return { state };
      const view = visibleView(state, cms, L, { recentLines: ctx.recentLines.slice(-4) });
      view.triedPairsThisStage = (state._tried || []).filter((x) => x.stage === stageIdx0);
      const ch = await llmChoosePair(view);
      ctx.llmLog.push({ stage: stageIdx0, item: ch.itemId, scene: ch.sceneId, why: ch.why });
      const beforeStage = state.lvlQuestStage || 0;
      const wrongBefore = state._llmWrong || 0;
      const prevClues = (state.lvlQuestClues || []).length;
      let s = { ...state, lvlSelectedItem: ch.itemId, lvlSelectedScene: ch.sceneId, lvlPhase: 'choices' };
      s = { ...s, ...(HandlersRef.onLevelChooseAction(s, env, ch.stance, false) || {}) };
      // Optional Beta-4-style clue rule on baseline: wrong pair always gives smart clue (no skill-roll starvation of clues)
      const stgObj = (L.quest?.stages || [])[beforeStage];
      const isRightPair = stgObj && ch.itemId === stgObj.item && ch.sceneId === stgObj.target;
      const newClues = (s.lvlQuestClues || []).length;
      const clearedEarly = (s.lvlQuestStage || 0) > beforeStage;
      if (opts.smartClue && !clearedEarly && !isRightPair && newClues === prevClues) {
        const tier = ch.itemId !== stgObj.item ? 0 : 1;
        const body = (stgObj.clues || [])[tier] || stgObj.objective || '';
        const clueLine = `${opts.tierLabels ? 'Clue: ' : ''}${body}`;
        const clues = [...(s.lvlQuestClues || []), clueLine];
        s = { ...s, lvlStageAttempts: (s.lvlStageAttempts || 0) + 1, lvlQuestClues: clues, lvlResult: { speaker: stgObj.speaker || null, line: clueLine } };
      }
      const r = s.lvlResult || { line: '' };
      const lbl = r.speaker && cms.characters[r.speaker] ? cms.characters[r.speaker].name.toUpperCase() : 'NARRATOR';
      const itemN = (L.objects[ch.itemId] || {}).name || ch.itemId;
      const tgtN = cms.characters[ch.sceneId]?.name || (L.containers.find((c) => c.id === ch.sceneId) || {}).name || ch.sceneId;
      push(`[Lek chooses pair: ${itemN} + ${tgtN}, stance ${ch.stance}]`, true);
      push(`Lek's action (stance ${ch.stance}) on selected pair.`, true);
      push(`${lbl}: ${r.line}`);
      const afterStage = s.lvlQuestStage || 0;
      const cleared = afterStage > beforeStage;
      let wrongPair = false, fail = false, clue = false;
      if (!cleared) {
        if ((s.lvlQuestClues || []).length > prevClues) { wrongPair = true; clue = true; }
        else fail = true;
      }
      const wrongSoFar = cleared ? 0 : wrongBefore + (wrongPair ? 1 : 0);
      const entry = { stage: beforeStage, item: ch.itemId, scene: ch.sceneId, itemName: itemN, targetName: tgtN, outcome: cleared ? 'CLEARED STAGE' : (clue ? 'wrong pair, got clue' : 'skill roll failed, no clue') };
      const tried = [...(s._tried || []), entry].slice(-16);
      s = { ...s, _llmWrong: wrongSoFar, _tried: tried };
      ctx.recentLines.push(r.line);
      return { state: s, info: { cleared, wrongPair, fail, clue, wrongBeforeClear: wrongBefore } };
    },
  };
}
import { Handlers as HandlersRef } from '../../src/controller/controller.js';

export function makeCsV2Variant({ cms, nonlocTags, slotTags, design, chainSpec, frcObjLines, frcPostWinLines, bridgeBank, anchorBank, saOutcomes, baseLekLlm = true }) {
  const rewardId = chainSpec.rewardId;
  const csRewardName = chainSpec.frcRewardName;
  const tagsOverride = Object.fromEntries(nonlocTags.map((t) => [t.id, t.vocab_item_ids]));
  const tagsArrOverride = nonlocTags;
  let currentL = null;

  // Build non-relocating CR skeleton for FRC base turns so objlines match uses/target
  const level = (L0) => {
    const L = cleanLevelFixtures(L0, cms);
    const lekInventory = (L.lekInventory || []).filter((o) => o !== chainSpec.primaryObj && o !== chainSpec.prelimObj);
    const containers = (L.containers || []).map((c) => ({ ...c, objectIds: (c.objectIds || []).filter((o) => o !== chainSpec.primaryObj && o !== chainSpec.prelimObj && o !== rewardId) }));
    const charInventory = { ...(L.charInventory || {}) };
    for (const k of Object.keys(charInventory)) charInventory[k] = charInventory[k].filter((o) => o !== chainSpec.primaryObj && o !== chainSpec.prelimObj);
    if (cms.characters[chainSpec.holder1]) charInventory[chainSpec.holder1] = [...(charInventory[chainSpec.holder1] || []), chainSpec.primaryObj];
    else { const c = containers.find((x) => x.id === chainSpec.holder1) || containers[0]; if (c) c.objectIds = [...c.objectIds, chainSpec.primaryObj]; }
    if (cms.characters[chainSpec.holder2]) charInventory[chainSpec.holder2] = [...(charInventory[chainSpec.holder2] || []), chainSpec.prelimObj];
    else { const c = containers.find((x) => x.id === chainSpec.holder2) || containers[0]; if (c) c.objectIds = [...c.objectIds, chainSpec.prelimObj]; }
    if (!lekInventory.includes(chainSpec.pocketItem)) lekInventory.push(chainSpec.pocketItem);
    const objects = { ...L.objects, [rewardId]: { name: csRewardName, description: `Reward won by ${cms.characters[L.frc].name} during this level.`, picture: null } };

    // Exclude quest objects from FRC routine uses so FRC never moves them behind quest's back
    const questObjs = new Set([chainSpec.primaryObj, chainSpec.prelimObj]);
    let sigUses = ((L.charInventory || {})[L.frc] || []).filter((o) => !questObjs.has(o) && !(L.objects[o] || {}).penalty);
    if (!sigUses.length) sigUses = Object.keys(L.objects).filter((o) => !questObjs.has(o) && !(L.objects[o] || {}).penalty).slice(0, 2);
    const targetsPool = [...(L.containers || []).map((c) => ({ type: 'container', id: c.id })), ...(L.cast || []).filter((c) => c !== L.frc).map((id) => ({ type: 'character', id }))];

    const turns = slotTags.map((tag, i) => ({
      id: `frc_turn_${i + 1}`, slotIdx: i, tag, speaker: L.frc, stage_directions: [''], dialogue: '',
      uses: sigUses[i % sigUses.length],
      target: targetsPool[i % targetsPool.length],
    }));
    const turnResults = {};
    for (const t of turns) turnResults[t.id] = { speaker: L.frc, line: '', moveItems: {} };
    const placeName = (cms.places[L.location] || {}).name || L.location;
    currentL = {
      ...L, lekInventory, containers, charInventory, objects, turns, turnResults,
      frcGoal: L.frcGoal ? { ...L.frcGoal, turn: '__never__' } : null,
      quest: {
        ...L.quest,
        statement: design.outerObjectiveLabel,
        stages: [
          { id: `${L.id}_cs0`, item: chainSpec.pocketItem, target: chainSpec.holder2, speaker: chainSpec.holder2IsPerson ? chainSpec.holder2 : L.frc, objective: design.innerObjectiveLabel, clues: [design.holder2ClueItem, design.pocketItemClue], line: design.link0Converse, afterLine: 'inner step settled', world: {} },
          { id: `${L.id}_cs1`, item: chainSpec.prelimObj, target: chainSpec.holder1, speaker: cms.characters[chainSpec.holder1] ? chainSpec.holder1 : L.frc, objective: design.midObjectiveLabel, clues: [design.blockPrimaryClue], line: design.link1ConverseFromHolder1, afterLine: 'sub-goal settled', world: {} },
          { id: `${L.id}_cs2`, item: chainSpec.primaryObj, target: chainSpec.finalTarget, speaker: cms.characters[chainSpec.finalTarget] ? chainSpec.finalTarget : L.frc, objective: design.outerObjectiveLabel, clues: [design.outerObjectiveLabel], line: design.link2Converse, afterLine: design.outerObjectiveLabel, world: {} },
        ],
      },
      opening: [
        { character: null, place: L.location, dialogue: `Evening at ${placeName}.` },
        { character: 'char_lek', place: L.location, dialogue: design.introLek },
        { character: L.frc, place: L.location, dialogue: design.introFrc },
      ],
      finale: [{ character: null, place: L.location, dialogue: `Lek's errand is settled. ${cms.characters[L.frc].name} keeps their own small victory, and the evening closes.` }],
    };
    return currentL;
  };

  const nameOfObj = (state, id) => (levelObjectsSafe(state)[id] || {}).name || id;
  const levelObjectsSafe = (state) => ({ ...LGlobal.objects, ...(currentL.objects || {}), ...state.lvlObjectDesc ? {} : {} });
  let LGlobal = { objects: {} };

  const cleanP = (s) => {
    let x = String(s || '').split(' / ')[0].trim();
    x = x.replace(/\(([^)]*)\)/g, (m, inner) => (inner.trim().split(/\s+/).length <= 1 && inner.trim().length <= 10 && !/etc/i.test(inner) ? inner.trim() : ''));
    return x.replace(/\s+/g, ' ').trim();
  };

  const frcPreBeats = (state, _cms, turn, env) => {
    const card = pickQuiz(state, env, turn.tag);
    const frcName = cms.characters[currentL.frc].name;
    const beats = [];
    const nextLoc = { ...getItemLocations(state) };

    if (state.csFrcWon) {
      // POST-WIN phase: FRC acts around their reward, never pursuing primary object again
      const rewardIdNow = rewardId;
      nextLoc[rewardIdNow] = currentL.frc; // stays safely with FRC
      const lines = frcPostWinLines || [];
      const line = lines[turn.slotIdx % Math.max(1, lines.length)] || `${csRewardName} is mine to keep for the rest of the night.`;
      beats.push({ type: 'sd', text: `${frcName} keeps ${csRewardName} close at hand and turns to talk.` });
      beats.push({ type: 'line', speaker: currentL.frc, text: line });
    } else {
      const usesName = nameOfObj(state, turn.uses);
      const targetIsChar = turn.target.type === 'character';
      const targetName = targetIsChar ? cms.characters[turn.target.id].name : (currentL.containers.find((c) => c.id === turn.target.id) || {}).name || turn.target.id;
      nextLoc[turn.uses] = targetIsChar ? currentL.frc : turn.target.id;
      const sdPlain = targetIsChar ? `${frcName} holds ${usesName} out toward ${targetName}.` : `${frcName} puts ${usesName} on ${targetName}.`;
      beats.push({ type: 'sd', text: sdPlain });
      const ol = (frcObjLines && frcObjLines[turn.slotIdx]) || {};
      const line = ol.lineA || ol.simpleLine || '';
      if (line) beats.push({ type: 'line', speaker: currentL.frc, text: line });
    }

    if (card) {
      const vocab = cms.vocabItems.find((v) => v.id === card.vocabId) || { thai: card.front, english: card.back };
      const b = (bridgeBank && bridgeBank[card.vocabId]) || { s1Who: 'frc', s1: 'One thing while we are on this.', s2Who: 'frc', s2: 'Anyway, back to it.' };
      const otherChars = (currentL.cast || []).filter((c) => c !== currentL.frc);
      const otherCharId = (turn.target.type === 'character' && turn.target.id !== currentL.frc) ? turn.target.id : (otherChars[0] || currentL.frc);
      const otherName = cms.characters[otherCharId] ? cms.characters[otherCharId].name : 'Lek';
      const s1Speaker = b.s1Who === 'other' ? otherCharId : currentL.frc;
      const s1Name = cms.characters[s1Speaker].name;
      beats.push({ type: 'sd', text: `${s1Name} looks toward ${s1Speaker === currentL.frc ? otherName : frcName}.` });
      beats.push({ type: 'line', speaker: s1Speaker, text: b.s1 });

      // Anchor line: Thai spoken naturally with NO "switches into Thai" justification; plain speech SD only
      const anchorText = card.direction === 'thai-eng' ? cleanP(vocab.thai) : ((anchorBank && anchorBank[card.vocabId]) || cleanP(vocab.english));
      const anchorSd = card.direction === 'thai-eng' ? `${frcName} says to Lek plainly.` : `${frcName} adds, looking between ${otherName} and Lek.`;
      beats.push({ type: 'sd', text: anchorSd });
      beats.push({ type: 'line', speaker: currentL.frc, text: anchorText });
    }
    return { state: { ...state, lvlItemLocations: nextLoc, lvlInventory: Object.keys(nextLoc).filter((k) => nextLoc[k] === 'char_lek'), __lastQuizVocab: card ? card.vocabId : null }, beats };
  };

  const pickQuiz = (state, env, tagId) => {
    const { pickLevelQuizCard } = requireController();
    return pickLevelQuizCard(state, env, tagId);
  };
  let _ctrl = null;
  function requireController() { return _ctrl; }

  const frcPostBeats = (state, _cms, turn) => {
    const beats = [];
    const b = (bridgeBank && bridgeBank[state.__lastQuizVocab]) || { s2Who: 'frc', s2: 'Anyway, back to the work.' };
    const otherChars = (currentL.cast || []).filter((c) => c !== currentL.frc);
    const otherCharId = otherChars[0] || currentL.frc;
    const s2Speaker = b.s2Who === 'other' ? otherCharId : currentL.frc;
    beats.push({ type: 'sd', text: `${cms.characters[s2Speaker].name} nods and looks back at what is in front of them.` });
    beats.push({ type: 'line', speaker: s2Speaker, text: b.s2 });

    const frcName = cms.characters[currentL.frc].name;
    const locations = { ...getItemLocations(state) };

    const rNow = state.lvlFrcCsRounds || 0;
    if (!state.csFrcWon && rNow >= 4 && locations[chainSpec.primaryObj] === currentL.frc) {
      locations[rewardId] = currentL.frc;
      beats.push({ type: 'sd', text: design.frcCompletesGoal.sd });
      beats.push({ type: 'line', speaker: currentL.frc, text: design.frcCompletesGoal.line });
      beats.push({ type: 'note', text: `FRC completed their own goal on FRC move #${rNow}. ${frcName} visibly receives ${csRewardName} (level-only reward) and still holds the primary object.` });
      const sWin = { ...state, ...syncLoc(locations), csFrcWon: true, csFrcGoalGiven: true, lvlFrcGoalGiven: true };
      beats.push({ type: 'sd', text: `${csRewardName.charAt(0).toUpperCase() + csRewardName.slice(1)} stays safely with ${frcName}.` });
      return { state: sWin, beats };
    }

    if (state.csFrcWon) {
      const sKeep = { ...state, ...syncLoc(locations), csFrcWon: true, csFrcGoalGiven: true, lvlFrcGoalGiven: true };
      beats.push({ type: 'sd', text: `${csRewardName.charAt(0).toUpperCase() + csRewardName.slice(1)} stays safely with ${frcName}.` });
      return { state: sKeep, beats };
    }

    const usesName = nameOfObj(state, turn.uses);
    const isChar = turn.target.type === 'character';
    beats.push({ type: 'sd', text: isChar ? `${usesName.charAt(0).toUpperCase() + usesName.slice(1)} stays in ${frcName}'s hand.` : `${usesName.charAt(0).toUpperCase() + usesName.slice(1)} is on ${(currentL.containers.find((c) => c.id === turn.target.id) || {}).name}.` });
    const ol = (frcObjLines && frcObjLines[turn.slotIdx]) || {};
    const refl = ol.outA || ol.outcomeLineAdv || '';
    if (refl) beats.push({ type: 'line', speaker: currentL.frc, text: refl });
    return { state: { ...state, ...syncLoc(locations) }, beats };
  };

  // Separate round counter increment in pre wrapper
  const frcPreWrapped = (state, _cms, turn, env) => {
    const r = (state.lvlFrcCsRounds || 0) + 1;
    const s2 = { ...state, lvlFrcCsRounds: r };
    const pr = frcPreBeats(s2, _cms, turn, env);
    // FRC takes primary at FRC round 2 BEFORE anchor (visible beat right at start of their turn)
    if (r === 2 && !s2.csFrcWon) {
      const loc = getItemLocations(pr.state);
      if (loc[chainSpec.primaryObj] && loc[chainSpec.primaryObj] !== currentL.frc && loc[chainSpec.primaryObj] !== 'char_lek') {
        const nl = { ...loc, [chainSpec.primaryObj]: currentL.frc };
        pr.state = { ...pr.state, ...syncLoc(nl) };
        const tp = (design.frcTakesPrimary && typeof design.frcTakesPrimary === 'object') ? design.frcTakesPrimary : { sd: `${cms.characters[currentL.frc].name} takes the primary object and keeps it.`, line: design.introFrc };
        // insert story beat right after beat 1 (or at start so cause clear)
        pr.beats.splice(2, 0, { type: 'sd', text: tp.sd }, { type: 'line', speaker: currentL.frc, text: tp.line }, { type: 'note', text: 'FRC took the primary object to pursue their own goal; Lek can now target FRC to get it.' });
      }
    }
    return pr;
  };

  // FRC round-4 goal completion check: also run AFTER rating so reward lands on round 4 itself (frcPostBeats checks locations after pre-move — FRC got primary at round 2 so holds it at round 4)
  const frcPostWrapped = (state, _cms, turn, env) => frcPostBeats(state, _cms, turn, env);

  const playLekMove = async (state, ctx) => {
    const { env, push } = ctx;
    const stageIdx = state.lvlQuestStage || 0;
    if (stageIdx >= 3) return { state };
    const pocketIds = Object.entries(getItemLocations(state)).filter(([, c]) => c === 'char_lek').map(([o]) => o);
    const sceneIds = [...(currentL.cast || []), ...(currentL.containers || []).map((c) => c.id)];
    const locBefore = getItemLocations(state);
    const primHolder = locBefore[chainSpec.primaryObj] || chainSpec.holder1;
    const primHolderName = cms.characters[primHolder]?.name || (currentL.containers.find((c) => c.id === primHolder) || {}).name || primHolder;
    const h1Name = cms.characters[chainSpec.holder1]?.name || '';
    const h2Name = cms.characters[chainSpec.holder2]?.name || (currentL.containers.find((c) => c.id === chainSpec.holder2) || {}).name || chainSpec.holder2;
    const prelimName = (currentL.objects[chainSpec.prelimObj] || {}).name || chainSpec.prelimObj;
    const primName = (currentL.objects[chainSpec.primaryObj] || {}).name || chainSpec.primaryObj;
    const subLabelNow = String(design.midObjectiveLabel || '').split(h1Name).join(primHolderName);

    const view = visibleView(state, cms, currentL, {
      cs: true,
      outerLabel: design.outerObjectiveLabel,
      subLabel: subLabelNow,
      innerLabel: design.innerObjectiveLabel,
      frcGoalShort: currentL.frcGoal ? currentL.frcGoal.objective : '',
      recentLines: ctx.recentLines.slice(-4),
    });
    view.triedPairsThisStage = (state._tried || []).filter((x) => x.stage === stageIdx);
    const ch = await llmChoosePair(view);
    ctx.llmLog.push({ stage: stageIdx, item: ch.itemId, scene: ch.sceneId, why: ch.why });
    const chosenItem = pocketIds.includes(ch.itemId) ? ch.itemId : pocketIds[0];
    const chosenScene = sceneIds.includes(ch.sceneId) ? ch.sceneId : sceneIds[0];
    const pick = ch.stance;
    const objName = (currentL.objects[chosenItem] || {}).name || chosenItem;
    const tgtName = cms.characters[chosenScene] ? cms.characters[chosenScene].name : (currentL.containers.find((c) => c.id === chosenScene) || {}).name || chosenScene;
    const labels = simpleActionLabels(objName, tgtName, cms.characters[chosenScene] ? 'character' : 'container', 'Lek');
    const o = labels[pick];

    const baseStage = currentL.quest.stages[stageIdx];
    const dynTarget = stageIdx === 1 ? primHolder : baseStage.target;
    const dynTargetName = cms.characters[dynTarget]?.name || (currentL.containers.find((c) => c.id === dynTarget) || {}).name || dynTarget;
    const dynItem = baseStage.item;
    const matches = chosenItem === dynItem && chosenScene === dynTarget;

    push(`[Lek selects pair: ${objName} + ${tgtName}; buttons A "${labels[0].label}" B "${labels[1].label}" C "${labels[2].label}"]`);
    push(`Lek chooses ${pick === 0 ? 'A' : pick === 1 ? 'B' : 'C'}: "${o.label}"`);
    push(`*${o.text}*`);

    const wrongBefore = state.csWrongThisStage || 0;
    const info = beta2ActionInfo(state, chosenScene, chosenItem);
    const ourPhase = stageIdx >= 1 ? -1 : 0;
    const adjDiff = info.difficulties[pick] + (ourPhase - info.breakdown.phase);

    const logbookLine = (s2) => {
      const stg = s2.lvlQuestStage || 0;
      const m = (b) => (b ? '[x DONE]' : '[ ]');
      const subTxt = (s2.csRevMid || stg > 0) ? subLabelNow : '(hidden)';
      return `[Logbook: ${m(stg > 2)} ${design.outerObjectiveLabel} | ${m(stg > 1)} ${subTxt} | ${m(stg > 0)} ${(s2.csRevInner || stg > 0) ? design.innerObjectiveLabel : '(hidden)'}]`;
    };
    const remember = (s2, outcomeTxt) => {
      const entry = { stage: stageIdx, item: chosenItem, scene: chosenScene, itemName: objName, targetName: tgtName, outcome: outcomeTxt };
      return { ...s2, _tried: [...(s2._tried || []), entry].slice(-16) };
    };

    // Backwards clue gates (triggered by probing blocker with a non-solution pair)
    if (!matches && !state.csRevMid && chosenScene === primHolder && stageIdx === 0) {
      const spk = cms.characters[primHolder] ? primHolder : currentL.frc;
      const routeHint = chainSpec.holder2 === primHolder
        ? ` ${prelimName.charAt(0).toUpperCase() + prelimName.slice(1)} is what I have, and it's the thing that could open this.`
        : ` ${chainSpec.holder2IsPerson ? `${h2Name} is holding ${prelimName} — see what they'll trade for it.` : `${prelimName} is sitting at ${h2Name} — work out what gets it released.`}`;
      const line = `${design.blockPrimaryClue}${routeHint}`;
      const s2 = remember({ ...state, csRevMid: true, csWrongThisStage: wrongBefore + 1, lvlQuestClues: [...(state.lvlQuestClues || []), line], lvlPhase: 'result', lvlResultSource: 'lek', lvlResult: { speaker: spk, line } }, `wrong pair at blocker -> sub-goal revealed`);
      push(`${cms.characters[spk].name.toUpperCase()}: ${line}`);
      push(logbookLine(s2));
      ctx.recentLines.push(line);
      return { state: s2, info: { cleared: false, wrongPair: true, clue: true, wrongBeforeClear: wrongBefore } };
    }
    if (!matches && !state.csRevInner && stageIdx === 0 && chosenScene === chainSpec.holder2 && chosenItem !== dynItem) {
      const spk = chainSpec.holder2IsPerson ? chainSpec.holder2 : currentL.frc;
      const line = design.holder2ClueItem;
      const s2 = remember({ ...state, csRevMid: true, csRevInner: true, csWrongThisStage: wrongBefore + 1, lvlQuestClues: [...(state.lvlQuestClues || []), line], lvlPhase: 'result', lvlResultSource: 'lek', lvlResult: { speaker: spk, line } }, `wrong pair at holder2 -> inner step revealed`);
      push(`${cms.characters[spk].name.toUpperCase()}: ${line}`);
      push(logbookLine(s2));
      ctx.recentLines.push(line);
      return { state: s2, info: { cleared: false, wrongPair: true, clue: true, wrongBeforeClear: wrongBefore } };
    }

    // Wrong combination -> smart clue tier immediately (no wasted blind skill-roll starvation on wrong pairs)
    if (!matches) {
      let body, spk = cms.characters[chosenScene] ? chosenScene : (baseStage.speaker || currentL.frc);
      if (chosenItem !== dynItem) {
        body = stageIdx === 0 ? (state.csRevInner ? design.pocketItemClue : design.holder2ClueItem) : (stageIdx === 1 ? `${design.blockPrimaryClue} If you don't have it, ${prelimName} is with ${h2Name}.` : (baseStage.clues?.[0] || design.outerObjectiveLabel));
      } else {
        body = `${prelimOrName(dynItem)} is the right item to use — direct it at ${dynTargetName}, not ${tgtName}.`;
      }
      const line = `No, ${objName} + ${tgtName} won't do it. ${body}`;
      const clues = [...(state.lvlQuestClues || [])];
      if (!clues.includes(line)) clues.push(line);
      const s2 = remember({ ...state, lvlStageAttempts: (state.lvlStageAttempts || 0) + 1, lvlQuestClues: clues, csWrongThisStage: wrongBefore + 1, lvlPhase: 'result', lvlResultSource: 'lek', lvlResult: { speaker: spk, line } }, `wrong pair -> clue`);
      push(`${cms.characters[spk]?.name || 'NARRATOR'}: ${line}`);
      push(logbookLine(s2));
      ctx.recentLines.push(line);
      return { state: s2, info: { cleared: false, wrongPair: true, clue: true, wrongBeforeClear: wrongBefore } };
    }

    // RIGHT PAIR -> roll skill
    const draw = env.beta2Gauss();
    const success = draw > NSD * (adjDiff - 5);
    if (!success) {
      const failLine = `The right idea is there (${objName} toward ${dynTargetName}), but the roll fails to take — try again or change stance. Nothing moves yet.`;
      push(`NARRATOR: ${failLine}`);
      push(logbookLine(state));
      ctx.recentLines.push(failLine);
      const s2 = remember({ ...state, lvlPhase: 'result', lvlResultSource: 'lek', lvlResult: { speaker: null, line: failLine } }, 'right pair, skill roll failed (retry allowed)');
      return { state: s2, info: { cleared: false, fail: true, rightPairFail: true, wrongBeforeClear: wrongBefore } };
    }

    // PASS + MATCH link
    const locations = { ...locBefore };
    const movesItem = simpleActionMovesItem(pick);
    let outcomeLine, spk;
    if (stageIdx === 0) {
      locations[chainSpec.pocketItem] = movesItem ? chainSpec.holder2 : 'char_lek';
      locations[chainSpec.prelimObj] = 'char_lek';
      outcomeLine = movesItem ? design.link0Transfer : design.link0Converse;
      spk = chainSpec.holder2IsPerson ? chainSpec.holder2 : currentL.frc;
    } else if (stageIdx === 1) {
      const curPrimHolder = locations[chainSpec.primaryObj] || dynTarget;
      const fromFrc = curPrimHolder === currentL.frc;
      locations[chainSpec.prelimObj] = movesItem ? curPrimHolder : 'char_lek';
      locations[chainSpec.primaryObj] = 'char_lek';
      outcomeLine = fromFrc ? (movesItem ? design.link1TransferFromFrc : design.link1ConverseFromFrc) : (movesItem ? design.link1TransferFromHolder1 : design.link1ConverseFromHolder1);
      spk = cms.characters[curPrimHolder] ? curPrimHolder : currentL.frc;
    } else {
      locations[chainSpec.primaryObj] = movesItem ? chosenScene : 'char_lek';
      outcomeLine = movesItem ? design.link2Transfer : design.link2Converse;
      spk = cms.characters[chosenScene] ? chosenScene : currentL.frc;
    }
    outcomeLine = String(outcomeLine || '').replace(/\bthe the\b/g, 'the');
    let s2 = remember({ ...state, ...syncLoc(locations), lvlStageAttempts: 0, csWrongThisStage: 0, lvlQuestStage: stageIdx + 1, lvlSelectedItem: null, lvlSelectedScene: null, lvlPhase: 'result', lvlResultSource: 'lek', lvlResult: { speaker: spk, line: outcomeLine } }, `LINK ${stageIdx} CLEARED (wrong pairs before=${wrongBefore})`);
    push(`*${outcomeLine}*`);
    ctx.recentLines.push(outcomeLine);
    if (stageIdx === 2) {
      const label = '1 free readings power-up (+1 chance)';
      s2 = { ...s2, lekPowerUps: { ...(s2.lekPowerUps || {}), give: ((s2.lekPowerUps || {}).give || 0) + 1 }, lvlLastPowerUpAward: { label } };
      push(`[Power-up awarded: ${label}]`);
    }
    push(logbookLine(s2));
    return { state: s2, info: { cleared: true, wrongBeforeClear: wrongBefore } };
  };
  function prelimOrName(id) { return (currentL.objects[id] || {}).name || id; }

  return {
    tagsOverride, tagsArrOverride,
    level: (L) => { LGlobal = L; return level(L); },
    frcPreBeats: frcPreWrapped,
    frcPostBeats: frcPostWrapped,
    playLekMove,
    setController: (m) => { _ctrl = m; },
  };
}

import * as ctrl from '../../src/controller/controller.js';
export function makeCsV2(opts) {
  const v = makeCsV2Variant(opts);
  v.setController(ctrl);
  return v;
}
