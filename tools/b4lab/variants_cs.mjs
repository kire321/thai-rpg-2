import { getItemLocations, getItemLocation, levelObjects, beta2ActionInfo } from '../../src/controller/controller.js';
import { play } from './common.mjs';
import { simpleActionLabels, simpleActionMovesItem, cleanLevelFixtures } from './variants.mjs';

const NSD = 0.6745;

function getContentsIdsLocal(state, cid) {
  return Object.entries(getItemLocations(state)).filter(([, loc]) => loc === cid).map(([oid]) => oid);
}
function syncLoc(locations) {
  return { lvlItemLocations: locations, lvlInventory: Object.keys(locations).filter((k) => locations[k] === 'char_lek') };
}
function diffLocations(before, after, nameOf, cleanName) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const lines = [];
  for (const k of keys) {
    if (before[k] !== after[k] && (before[k] || after[k])) {
      lines.push(`${cleanName(nameOf(k))} moved from ${before[k] ? cleanName(nameOf(before[k])) : 'offstage'} to ${after[k] ? cleanName(nameOf(after[k])) : 'offstage'}.`);
    }
  }
  return lines;
}

export function frcRewardFlavorFor(frcId) {
  const map = {
    char_kwang: 'a set of freshly printed photographs',
    char_ko_naing: 'a thick remittance envelope of cash',
    char_note: 'a printed signal test log showing four bars',
    char_bank: 'a strip of five-star delivery receipts',
    char_je_fah: 'a neat bundle of stamped stock tags',
    char_mae_tim: 'a stack of crisp folded laundry receipts',
  };
  return map[frcId] || 'a small keepsake card with a handwritten note';
}

export function pickCallStackSpec(L, cms, seedOffset = 0) {
  const rewardId = `obj_cs_reward_${L.id.replace('lvl_', '')}`;
  const objects = L.objects;
  const lekInv = (L.lekInventory || []).slice();
  // Primary object: readings.objectId if available, else a held non-pocket item
  let primaryObj = L.readings && L.readings.objectId && objects[L.readings.objectId] ? L.readings.objectId : null;
  // Compute initial holder using priority containers < charInventory < lekInventory
  const initLoc = {};
  for (const c of (L.containers || [])) for (const o of (c.objectIds || [])) initLoc[o] = c.id;
  for (const [cid, ids] of Object.entries(L.charInventory || {})) if ((L.cast || []).includes(cid)) for (const o of (ids || [])) initLoc[o] = cid;
  for (const o of lekInv) initLoc[o] = 'char_lek';

  if (!primaryObj || primaryObj === (L.objects[L.frcGoal?.rewardObject] ? '__none__' : '__never__')) {
    primaryObj = Object.keys(initLoc).find((o) => initLoc[o] !== 'char_lek' && !(objects[o] || {}).penalty) || Object.keys(objects)[0];
  }
  // Ensure primary not in Lek's starting pockets and held by FRC or container/char cleanly
  let holder1 = initLoc[primaryObj];
  if (!holder1 || holder1 === 'char_lek') holder1 = L.frc; // FRC holds it initially

  // Pocket item from Lek's starting inventory (not primaryObj)
  const pocketPool = lekInv.filter((id) => id !== primaryObj);
  const pocketItem = pocketPool[seedOffset % pocketPool.length] || lekInv[0] || Object.keys(objects).find((o) => o !== primaryObj);

  // Preliminary object: NOT in Lek's pockets, != primaryObj, != pocketItem, not penalty; prefer on a container (distinct from holder1) or other cast char
  const otherChars = (L.cast || []).filter((c) => c !== L.frc && c !== holder1);
  let holder2 = null, prelimObj = null, holder2IsPerson = false;
  // Prefer a different cast character's non-sig item for social clue exchange, else container object
  const candChars = [...otherChars, L.frc].filter((c) => c !== holder1);
  for (const cid of candChars) {
    const items = ((L.charInventory || {})[cid] || []).filter((o) => o !== primaryObj && o !== pocketItem && !(objects[o] || {}).penalty && initLoc[o] === cid);
    if (items.length) { holder2 = cid; prelimObj = items[0]; holder2IsPerson = true; break; }
  }
  if (!prelimObj) {
    for (const c of (L.containers || [])) {
      if (c.id === holder1) continue;
      const items = (c.objectIds || []).filter((o) => o !== primaryObj && o !== pocketItem && !(objects[o] || {}).penalty);
      if (items.length) { holder2 = c.id; prelimObj = items[0]; holder2IsPerson = false; break; }
    }
  }
  if (!prelimObj) { prelimObj = Object.keys(objects).find((o) => o !== primaryObj && o !== pocketItem); holder2 = L.containers[0].id; holder2IsPerson = false; }

  // Final target: mix person vs container by seedOffset (respect random target kind mandate)
  const finalKinds = ['character', 'container'];
  const fKind = finalKinds[seedOffset % 2];
  let finalTarget;
  if (fKind === 'character') {
    const opts = (L.cast || []).filter((c) => c !== holder1 && c !== holder2);
    finalTarget = opts.length ? opts[seedOffset % opts.length] : L.frc;
  } else {
    const opts = (L.containers || []).map((c) => c.id).filter((c) => c !== holder1 && c !== holder2);
    finalTarget = opts.length ? opts[0] : L.containers[0].id;
  }

  return { key: `s${seedOffset}`, primaryObj, prelimObj, pocketItem, holder1, holder2, holder2IsPerson, finalTarget, frcRewardName: frcRewardFlavorFor(L.frc), rewardId };
}

export function buildCallStackVariant({ cms, design, chainSpec, crBaseVariant, mode = 'cs_detective' }) {
  const csRewardName = chainSpec.frcRewardName || 'a small paper envelope of reward';
  const rewardId = chainSpec.rewardId;

  const buildLevel = (LIn) => {
    const L = cleanLevelFixtures(LIn, cms);
    // Fix static placements so computeInitialItemLocations puts primary with holder1, prelim with holder2, neither in Lek pockets
    const lekInventory = (L.lekInventory || []).filter((o) => o !== chainSpec.primaryObj && o !== chainSpec.prelimObj);
    const containers = (L.containers || []).map((c) => ({
      ...c,
      objectIds: (c.objectIds || []).filter((o) => o !== chainSpec.primaryObj && o !== chainSpec.prelimObj && o !== rewardId),
    }));
    const charInventory = { ...(L.charInventory || {}) };
    for (const k of Object.keys(charInventory)) charInventory[k] = charInventory[k].filter((o) => o !== chainSpec.primaryObj && o !== chainSpec.prelimObj);
    // Place primary and prelim into static initial holders
    if (cms.characters[chainSpec.holder1]) charInventory[chainSpec.holder1] = [...(charInventory[chainSpec.holder1] || []), chainSpec.primaryObj];
    else { const c = containers.find((x) => x.id === chainSpec.holder1) || containers[0]; if (c) c.objectIds = [...c.objectIds, chainSpec.primaryObj]; }
    if (cms.characters[chainSpec.holder2]) charInventory[chainSpec.holder2] = [...(charInventory[chainSpec.holder2] || []), chainSpec.prelimObj];
    else { const c = containers.find((x) => x.id === chainSpec.holder2) || containers[0]; if (c) c.objectIds = [...c.objectIds, chainSpec.prelimObj]; }
    // Ensure pocketItem stays in Lek's pockets
    if (!lekInventory.includes(chainSpec.pocketItem)) lekInventory.push(chainSpec.pocketItem);

    const objects = { ...L.objects, [rewardId]: { name: csRewardName, description: `${csRewardName}, won by the other player mid-level.`, picture: null } };
    const prelimName = (L.objects[chainSpec.prelimObj] || {}).name || 'the preliminary piece';
    const primaryName = (L.objects[chainSpec.primaryObj] || {}).name || 'the main object';

    const stages = [
      {
        id: `${L.id}_cs_inner`, item: chainSpec.pocketItem, target: chainSpec.holder2, speaker: chainSpec.holder2IsPerson ? chainSpec.holder2 : L.frc,
        objective: design.innerObjectiveLabel, clues: [design.holder2ClueItem, design.pocketItemClue],
        line: design.link0Converse, bubble: 'inner link closed', afterLine: `Lek obtained ${prelimName}.`, world: {},
      },
      {
        id: `${L.id}_cs_mid`, item: chainSpec.prelimObj, target: chainSpec.holder1, speaker: cms.characters[chainSpec.holder1] ? chainSpec.holder1 : L.frc,
        objective: design.midObjectiveLabel, clues: [design.blockPrimaryClue, design.holder2ClueHolder],
        line: design.link1ConverseFromHolder1, bubble: 'middle link closed', afterLine: `Lek obtained ${primaryName}.`, world: {},
      },
      {
        id: `${L.id}_cs_outer`, item: chainSpec.primaryObj, target: chainSpec.finalTarget, speaker: cms.characters[chainSpec.finalTarget] ? chainSpec.finalTarget : L.frc,
        objective: design.outerObjectiveLabel, clues: [design.introLek, design.outerObjectiveLabel],
        line: design.link2Converse, bubble: 'outer goal closed', afterLine: design.outerObjectiveLabel, world: {},
      },
    ];

    // FRC routine turns from CR base (clean non-location anchors), with NO moveItems on routine turns so quest objects never teleport
    const baseL = crBaseVariant.level(L);
    const questObjs_UNUSED = 0;
    void questObjs_UNUSED;
    const cleanTurns = baseL.turns.map((t) => ({ ...t }));
    const cleanTurnResults = {};
    for (const t of cleanTurns) cleanTurnResults[t.id] = { speaker: L.frc, line: (t.cr && t.cr.outcomeLineNot) || t.dialogue, moveItems: {} };

    return {
      ...baseL,
      lekInventory, containers, charInventory, objects,
      quest: { ...L.quest, statement: design.outerObjectiveLabel, stages },
      turnResults: cleanTurnResults,
      opening: [
        { character: null, place: L.location, dialogue: `Evening settles over ${(cms.places[L.location] || {}).name || 'the street'}. ${primaryName.charAt(0).toUpperCase() + primaryName.slice(1)} is with ${cms.characters[chainSpec.holder1] ? cms.characters[chainSpec.holder1].name : 'the holder'}.` },
        { character: 'char_lek', place: L.location, dialogue: design.introLek },
        { character: L.frc, place: L.location, dialogue: design.introFrc },
      ],
      finale: [
        { character: null, place: L.location, dialogue: `Lek's errand is finally settled. ${cms.characters[L.frc].name} goes on with the evening, and neither of them has to give up what they wanted most.` },
      ],
    };
  };

  let currentL = null;
  let currentSpec = chainSpec;

  const logbookNote = (state) => {
    const stageIdx = state.lvlQuestStage || 0;
    const done = (k) => (k === 0 && stageIdx > 0) || (k === 1 && stageIdx > 1) || (k === 2 && stageIdx > 2);
    const loc = getItemLocations(state);
    const mark = (b) => (b ? 'x DONE' : ' ');
    const line0 = `[${mark(done(2))}] OUTER GOAL (known from start): ${currentL.quest.statement}`;
    const line1 = state.csRevMid ? `   [${mark(done(1))}] SUB-GOAL (revealed): ${design.midObjectiveLabel}` : '   [ ] SUB-GOAL: [not yet discovered]';
    const line2 = state.csRevInner ? `      [${mark(done(0))}] INNER STEP (revealed): ${design.innerObjectiveLabel}` : '      [ ] INNER STEP: [not yet discovered]';
    const primHolder = loc[currentSpec.primaryObj];
    const primHolderName = cms.characters[primHolder] ? cms.characters[primHolder].name : (currentL.containers.find((c) => c.id === primHolder) || {}).name || primHolder;
    return `[Logbook (nested call stack):\n${line0}\n${line1}\n${line2}\n  (World check: primary object is currently with ${primHolderName.replace(/^the\s+/i, '')}.)]`;
  };

  const playLekMove = (state, ctx) => {
    const { env, rng, L, pocketIds, sceneIds, nameOf, cleanName, log } = ctx;
    const chars = cms.characters;
    const stageIdx = state.lvlQuestStage || 0;
    if (stageIdx >= 3) return { state };
    const stages = currentL.quest.stages;
    const baseStage = stages[stageIdx];
    const loc = getItemLocations(state);
    const primHolder = loc[currentSpec.primaryObj]; // dynamic target for Link 1!
    const dynTarget = stageIdx === 1 ? primHolder : baseStage.target;
    const dynItem = baseStage.item;
    const tKind = (sc) => (chars[sc] ? 'character' : 'container');
    const holderNameOf = (id) => (chars[id] ? chars[id].name : (currentL.containers.find((c) => c.id === id) || {}).name || id);

    // Custom policy: investigation (backwards clues) for first 2 Lek moves if not yet both revealed
    let chosenItem = dynItem, chosenScene = dynTarget;
    let isInvestigation = false;
    if (!state.csRevMid) {
      // Try to grab primary object directly at its current holder with a pocket item
      chosenItem = pocketIds.includes(dynItem) ? dynItem : pocketIds[0];
      chosenScene = primHolder && sceneIds.includes(primHolder) ? primHolder : (sceneIds.find((s) => tKind(s) === 'character') || sceneIds[0]);
      isInvestigation = true;
    } else if (!state.csRevInner && stageIdx === 0) {
      // Try to get preliminary object from holder2 with a WRONG pocket item
      const wrongPockets = pocketIds.filter((id) => id !== dynItem);
      chosenItem = wrongPockets.length ? wrongPockets[Math.floor(rng() * wrongPockets.length)] : pocketIds[0];
      chosenScene = sceneIds.includes(currentSpec.holder2) ? currentSpec.holder2 : sceneIds[0];
      isInvestigation = true;
    } else if (rng() < 0.15 && pocketIds.length) {
      // Occasional natural wrong-pair exploration during forward execution
      const wrongPockets = pocketIds.filter((id) => id !== dynItem);
      if (wrongPockets.length && rng() < 0.5) chosenItem = wrongPockets[Math.floor(rng() * wrongPockets.length)];
      else {
        const wrongScenes = sceneIds.filter((s) => s !== dynTarget);
        if (wrongScenes.length) chosenScene = wrongScenes[Math.floor(rng() * wrongScenes.length)];
      }
    }

    const objName = nameOf(chosenItem);
    const tgtName = holderNameOf(chosenScene);
    const labels = simpleActionLabels(objName, cleanName(tgtName) && chars[chosenScene] ? tgtName : tgtName, tKind(chosenScene), 'Lek');
    // Clean article duplication in label (object names carry 'the'; fine per simple template)
    const info = beta2ActionInfo(state, chosenScene, chosenItem);
    // Phase penalty: active once preliminary object is in hand (stageIdx >= 1)
    const ourPhasePenalty = stageIdx >= 1 ? -1 : 0;
    const adjDiffs = info.difficulties.map((d, i) => d + (ourPhasePenalty - info.breakdown.phase));
    const chances = adjDiffs.map((d) => 10 - d);

    state = { ...state, lvlPhase: 'choices', lvlSelectedItem: chosenItem, lvlSelectedScene: chosenScene };
    log(`[Lek's action buttons on screen for ${objName} + ${tgtName}: ` +
      labels.map((l, i) => `${String.fromCharCode(65 + i)}. "${l.label}" (${chances[i]}/10 chance)`).join('  ') + ']');
    const orderByChance = labels.map((l, i) => ({ i, c: chances[i] })).sort((a, b) => b.c - a.c);
    const pick = rng() < 0.65 ? orderByChance[1].i : Math.floor(rng() * 3);
    const o = labels[pick];
    log(`Lek selects ${String.fromCharCode(65 + pick)}: "${o.label}"`);
    log(`*${o.text}*`);

    const draw = env.beta2Gauss();
    const success = draw > NSD * (adjDiffs[pick] - 5);
    const matchesCurrentLink = chosenItem === dynItem && (chosenScene === dynTarget || info.match && chosenItem === dynItem && chosenScene === dynTarget);

    const emitMovesFrom = (before) => {
      const after = getItemLocations({ ...state, ...state.__pendingPatch });
      const d = diffLocations(before, after, nameOf, cleanName);
      if (d.length) log(`[Stage movement (actual game state): ${d.join(' ')}]`);
      delete state.__pendingPatch;
    };

    // Custom wrong-pair / investigation outcomes
    if (isInvestigation && !matchesCurrentLink) {
      const before = getItemLocations(state);
      void before;
      if (!state.csRevMid) {
        state = { ...state, csRevMid: true };
        const clueLine = design.blockPrimaryClue;
        const spkP = chars[primHolder] ? primHolder : currentL.frc;
        log(`${chars[spkP].name.toUpperCase()}: ${clueLine}`);
        log(`[Clue added to logbook. First inner layer of the stack revealed.]`);
        log(logbookNote(state));
        const lineOut = { lvlPhase: 'result', lvlResultSource: 'lek', lvlResult: { speaker: chars[primHolder] ? primHolder : currentL.frc, line: clueLine } };
        const loc2 = { ...getItemLocations(state) };
        return { state: { ...state, ...lineOut, ...syncLoc(loc2) } };
      } else if (!state.csRevInner) {
        state = { ...state, csRevInner: true };
        const clueLine = design.holder2ClueItem;
        const spk = currentSpec.holder2IsPerson ? currentSpec.holder2 : currentL.frc;
        log(`${chars[spk].name.toUpperCase()}: ${clueLine}`);
        log(`[Clue added to logbook. Innermost layer of the stack revealed — all sub-goals now known, none ticked yet.]`);
        log(logbookNote(state));
        return { state: { ...state, lvlPhase: 'result', lvlResultSource: 'lek', lvlResult: { speaker: spk, line: clueLine } } };
      }
    }

    if (!success) {
      const failLine = `The try doesn't take — nothing moves yet, and Lek has to think the approach through again.`;
      log(`NARRATOR: ${failLine}`);
      log(logbookNote(state));
      return { state: { ...state, lvlPhase: 'result', lvlResultSource: 'lek', lvlResult: { speaker: null, line: failLine } } };
    }

    if (!matchesCurrentLink) {
      // Generic clue appropriate to current open inner layer
      const n = state.lvlStageAttempts || 0;
      const spk = tKind(chosenScene) === 'character' ? chosenScene : (baseStage.speaker || currentL.frc);
      let body;
      if (stageIdx === 0) body = n < 1 ? design.holder2ClueItem : design.pocketItemClue;
      else if (stageIdx === 1) body = n < 1 ? design.blockPrimaryClue : design.midObjectiveLabel;
      else body = design.outerObjectiveLabel;
      const opener = `Trying ${objName} with ${tgtName} doesn't get there.`;
      const line = `${opener} ${body}`;
      const clues = [...(state.lvlQuestClues || [])];
      if (!clues.includes(line)) clues.push(line);
      log(`${chars[spk].name.toUpperCase()}: ${line}`);
      log(logbookNote(state));
      return { state: { ...state, lvlStageAttempts: n + 1, lvlQuestClues: clues, lvlPhase: 'result', lvlResultSource: 'lek', lvlResult: { speaker: spk, line } } };
    }

    // PASS + MATCH current forward link -> apply exact link outcome by stance transfer type
    const before = getItemLocations(state);
    const locations = { ...before };
    const movesItem = simpleActionMovesItem(pick); // give/lend move item to target; ask/tests keep it
    let outcomeLine, spk;
    const transferToScene = movesItem ? chosenScene : 'char_lek';

    if (stageIdx === 0) {
      // Pocket item -> holder2, get prelimObj from holder2 to Lek
      locations[currentSpec.pocketItem] = movesItem ? currentSpec.holder2 : 'char_lek';
      locations[currentSpec.prelimObj] = 'char_lek';
      outcomeLine = movesItem ? design.link0Transfer : design.link0Converse;
      spk = currentSpec.holder2IsPerson ? currentSpec.holder2 : currentL.frc;
    } else if (stageIdx === 1) {
      // Prelim -> current holder of primary, get primary from that holder (could be FRC!) to Lek
      const curPrimHolder = locations[currentSpec.primaryObj] || dynTarget;
      const primaryFromFrc = curPrimHolder === currentL.frc;
      locations[currentSpec.prelimObj] = movesItem ? curPrimHolder : 'char_lek';
      locations[currentSpec.primaryObj] = 'char_lek';
      if (primaryFromFrc) outcomeLine = movesItem ? design.link1TransferFromFrc : design.link1ConverseFromFrc;
      else outcomeLine = movesItem ? design.link1TransferFromHolder1 : design.link1ConverseFromHolder1;
      spk = chars[curPrimHolder] ? curPrimHolder : L.frc;
      void transferToScene;
    } else {
      // Primary -> final target
      locations[currentSpec.primaryObj] = movesItem ? chosenScene : 'char_lek';
      outcomeLine = movesItem ? design.link2Transfer : design.link2Converse;
      spk = chars[chosenScene] ? chosenScene : (currentL.frc || null);
    }
    outcomeLine = String(outcomeLine || '').replace(/\bthe the\b/g, 'the');

    const sync = syncLoc(locations);
    const nextState = {
      ...state, ...sync,
      lvlStageAttempts: 0,
      lvlQuestStage: stageIdx + 1,
      lvlSelectedScene: null, lvlSelectedItem: null,
      lvlPhase: 'result', lvlResultSource: 'lek',
      lvlResult: { speaker: spk, line: outcomeLine },
    };
    log(`*${outcomeLine}*`);
    const after = getItemLocations(nextState);
    const d = diffLocations(before, after, nameOf, cleanName);
    if (d.length) log(`[Stage movement (actual game state): ${d.join(' ')}]`);

    let finalState = nextState;
    if (stageIdx === 2) {
      const counts = { give: 1, keep: 0, work: 0 };
      const award = { stance: 'give', count: 1, label: '1 free readings power-up (+1 chance)' };
      finalState = { ...finalState, lekPowerUps: { ...(state.lekPowerUps || {}), give: ((state.lekPowerUps || {}).give || 0) + 1 }, lvlLastPowerUpAward: award, lvlPowerUpAwarded: true };
      log(`[Power-up awarded: ${award.label}]`);
      void counts;
    }
    log(logbookNote(finalState));
    return { state: finalState };
  };

  // Wrap CR base's pre/post beats, and insert FRC side-quest story beats on FRC rounds 2 & 4
  const frcPreBeats = (state, _cms, turn, env) => {
    const r = (state.lvlFrcCsRounds || 0) + 1;
    const s0 = { ...state, lvlFrcCsRounds: r };
    const preRes = crBaseVariant.frcPreBeats ? crBaseVariant.frcPreBeats(s0, _cms, turn, env) : [];
    const baseBeats = Array.isArray(preRes) ? preRes : (preRes && preRes.beats) || [];
    const nextState = (!Array.isArray(preRes) && preRes && preRes.state) ? { ...preRes.state, lvlFrcCsRounds: r } : s0;
    return { state: nextState, beats: baseBeats };
  };

  const frcPostBeats = (state, _cms, turn) => {
    const beats = [];
    const r = state.lvlFrcCsRounds || 0;
    const loc = getItemLocations(state);
    const before = { ...loc };
    const locations = { ...loc };

    if (r === 2 && state.lvlQuestStage < 2) {
      // FRC takes primary object from its current holder into their own possession
      const prevHolder = locations[currentSpec.primaryObj];
      if (prevHolder && prevHolder !== currentL.frc) {
        locations[currentSpec.primaryObj] = currentL.frc;
        const tp = (design.frcTakesPrimary && typeof design.frcTakesPrimary === 'object') ? design.frcTakesPrimary : { sd: `${cms.characters[currentL.frc].name} takes ${nameOfObj(state, currentSpec.primaryObj)} and keeps it in his hand.`, line: design.introFrc };
        beats.push({ type: 'sd', text: tp.sd });
        beats.push({ type: 'line', speaker: currentL.frc, text: tp.line });
        beats.push({ type: 'note', text: 'FRC story beat (round-driven, not script-index-driven): the other player now physically holds the primary object. Lek\'s sub-goal target shifts to the FRC.' });
      }
    } else if (r === 4 && !state.lvlFrcGoalGiven && loc[currentSpec.primaryObj] === currentL.frc) {
      // FRC completes their own objective using primary object and visibly receives temporary reward, keeps primary object too
      locations[rewardId] = currentL.frc;
      beats.push({ type: 'sd', text: design.frcCompletesGoal.sd });
      beats.push({ type: 'line', speaker: currentL.frc, text: design.frcCompletesGoal.line });
      beats.push({ type: 'note', text: `FRC completed their OWN objective at FRC move #${r}. Their reward (${csRewardName}) is visibly transferred to ${cms.characters[currentL.frc].name} for the rest of this level only. ${cms.characters[currentL.frc].name} still holds the primary object.` });
    }

    // Regular FRC post beats (segue2 + simple non-moving outcome) — suppress old non-moving outcome text to keep tight
    if (crBaseVariant.frcPostBeats && r !== 2 && r !== 4) {
      // Only segue2 + simple outcome (skip long reflection monologue that duplicates simpleLine)
      const basePost = crBaseVariant.frcPostBeats(state, _cms, turn) || [];
      // take segue2 sd+line (first 2 beats) + outcomeSd + short reflection
      beats.push(...basePost);
    } else if (crBaseVariant.frcPostBeats && (r === 2 || r === 4)) {
      const basePost = crBaseVariant.frcPostBeats(state, _cms, turn) || [];
      // Append segue2 (first two beats) only if story beat happened, to bridge back to routine action
      beats.push(...basePost.slice(0, 2));
    }

    const nextState = { ...state, ...syncLoc(locations), ...(locations[rewardId] === currentL.frc ? { lvlFrcGoalGiven: true } : {}) };
    const after = getItemLocations(nextState);
    const d = diffLocations(before, after, (id) => (levelObjects(state)[id] || {}).name || id, (s) => s.replace(/^the\s+/i, ''));
    if (d.length) beats.push({ type: 'note', text: `Stage movement (actual game state): ${d.join(' ')}` });
    return { state: nextState, beats };
  };

  function nameOfObj(state, id) { return (levelObjects(state)[id] || {}).name || id; }

  return {
    tagsOverride: (crBaseVariant && crBaseVariant.tagsOverride) || null,
    tagsArrOverride: (crBaseVariant && crBaseVariant.tagsArrOverride) || null,
    level: (L) => { currentL = buildLevel(L); currentSpec = chainSpec; return currentL; },
    frcPreBeats,
    frcPostBeats,
    playLekMove,
    setSpec: (s) => { currentSpec = s; },
  };
}
