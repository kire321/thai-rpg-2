import {
  Handlers, getProps, getItemLocations, getItemLocation,
  levelObjects, getLevelChoices, beta2ActionInfo, pickLevelQuizCard,
} from '../../src/controller/controller.js';
import { play, rngFromSeed } from './common.mjs';

const NSD = 0.6745;

const VENUE_FIXTURES = {
  place_copy_shop: ['the counter tray', 'the document shelf'],
  place_laundromat: ['the folding table', 'the detergent shelf'],
  place_somtam_cart: ["the cart's side table", 'the lime crate table'],
  place_win_rank: ['the kerb bench', 'the helmet rack'],
  place_condo_tower: ['the lobby console', 'the parcel shelf'],
  place_construction_camp: ['the site plank table', 'the tool rack'],
  place_wat: ['the courtyard table', 'the candle shelf'],
  place_last_rai: ['the shed plank table', 'the seed tray bench'],
};
const KNOWN_CTN_NAMES = ['the site shelf', 'the lost-and-found shelf', 'the out-tray counter', 'the fare box on the post', "the field shed's plank table", "the cart's side table", 'the merit table'];
export function cleanLevelFixtures(L, cms) {
  const names = VENUE_FIXTURES[L.location] || VENUE_FIXTURES.place_copy_shop;
  const renameMap = {};
  const newCtn = (L.containers || []).map((c, i) => {
    const nn = names[i % names.length];
    if (c.name !== nn) renameMap[c.name] = nn;
    return { ...c, name: nn };
  });
  const fixStr = (val) => {
    if (typeof val !== 'string') return val;
    let out = val;
    for (const [oldN, newN] of Object.entries(renameMap)) {
      out = out.split(oldN).join(newN);
      out = out.split(oldN.replace(/^the\s+/i, '')).join(newN.replace(/^the\s+/i, ''));
      // Capitalized start of sentence
      const oldCap = capFirst(oldN);
      if (oldCap !== oldN) out = out.split(oldCap).join(capFirst(newN));
    }
    return out;
  };
  const walk = (obj) => {
    if (typeof obj === 'string') return fixStr(obj);
    if (Array.isArray(obj)) return obj.map(walk);
    if (obj && typeof obj === 'object') {
      const res = {};
      for (const [k, v] of Object.entries(obj)) res[k] = walk(v);
      return res;
    }
    return obj;
  };
  return walk({ ...L, containers: newCtn });
}

export const capFirst = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

// ---------------- SIMPLE ACTION TEMPLATES ----------------
// Pure deterministic functions of (objectName, targetName, targetKind, stanceIdx).
// NEVER read level id, stage index, or whether pair matches quest.
export const SA_STANCE_KEYS = ['give', 'work']; // 3 options: idx 0 give/put, idx 1 lend/set, idx 2 ask/test
export function simpleActionText(objName, targetName, targetKind, choiceIdx) {
  const tIsPerson = targetKind === 'character' || targetKind === 'char';
  if (choiceIdx === 0) return tIsPerson ? `gives ${objName} to ${targetName}` : `puts ${objName} on ${targetName}`;
  if (choiceIdx === 1) return tIsPerson ? `lends ${objName} to ${targetName}` : `sets ${objName} on ${targetName}`;
  return tIsPerson ? `asks ${targetName} about ${objName}` : `holds ${objName} over ${targetName}`;
}
export function simpleActionMovesItem(choiceIdx) {
  return choiceIdx === 0 || choiceIdx === 1; // give & lend both leave target holding object
}
export function simpleActionLabels(objName, targetName, targetKind, actorName = 'Lek') {
  return [0, 1, 2].map((i) => ({ label: capFirst(simpleActionText(objName, targetName, targetKind, i)), text: `${actorName} ${simpleActionText(objName, targetName, targetKind, i)}.`, choiceIdx: i }));
}

function getContentsIdsLocal(state, cid) {
  return Object.entries(getItemLocations(state)).filter(([, loc]) => loc === cid).map(([oid]) => oid);
}
function syncLoc(state, locations) {
  const inv = Object.keys(locations).filter((oid) => locations[oid] === 'char_lek');
  return { lvlItemLocations: locations, lvlInventory: inv };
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

function awardPowerUp(state, env, rng, questCounts, log) {
  let bestStance = 'give';
  for (const k of ['give', 'keep', 'work']) {
    if ((questCounts[k] || 0) > (questCounts[bestStance] || 0)) bestStance = k;
  }
  // find powerup def name matching stance from getLevelChoices
  const labels = { give: 'the free readings', keep: 'what is his stays his', work: 'the voice is a wage' };
  const nextPu = { ...(state.lekPowerUps || { give: 0, keep: 0, work: 0 }) };
  nextPu[bestStance] = (nextPu[bestStance] || 0) + 1;
  const award = { stance: bestStance, count: 1, label: `1 ${labels[bestStance]} power-up (+1 chance)` };
  log(`[Power-up awarded: ${award.label}]`);
  return { lekPowerUps: nextPu, lvlPowerUpAwarded: true, lvlLastPowerUpAward: award, lvlQuestStanceCounts: questCounts };
}

// Shared Lek choice execution for Simple-Action-based variants (SA alone or SA + CR)
export function makeSimpleLekPlayer({ saOutcomes, stanceMode = 'sa' }) {
  return function playLekMove(state, ctx) {
    const { env, rng, L, stage, stageIdx, pocketIds, sceneIds, nameOf, cleanName, log } = ctx;
    const chars = ctx.cms.characters;
    if (!stage) return { state };
    const stages = L.quest.stages || [];
    const ctnMap = Object.fromEntries((L.containers || []).map((c) => [c.id, c]));
    const targetKindOf = (sc) => (chars[sc] ? 'character' : 'container');

    const matchingScenes = sceneIds.filter((sc) => {
      // match logic mirrors beta2ActionInfo without labels
      const info = beta2ActionInfo(state, sc, stage.item);
      return info.match;
    });
    const hasStageItem = pocketIds.includes(stage.item);
    let chosenScene, chosenItem;

    // Same natural exploration policy as baseline (~55% one wrong pair per stage)
    const exploreKey = `sa_explored_${stageIdx}`;
    if (!state[exploreKey] && rng() < 0.55 && hasStageItem && matchingScenes.length) {
      const wrongScenes = sceneIds.filter((sc) => !matchingScenes.includes(sc));
      const wrongItems = pocketIds.filter((id) => id !== stage.item);
      if (wrongScenes.length && rng() < 0.5) {
        chosenScene = wrongScenes[Math.floor(rng() * wrongScenes.length)];
        chosenItem = stage.item;
      } else if (wrongItems.length) {
        chosenItem = wrongItems[Math.floor(rng() * wrongItems.length)];
        chosenScene = sceneIds[Math.floor(rng() * sceneIds.length)];
      }
      state = { ...state, [exploreKey]: true };
    }
    if (!chosenItem || !chosenScene) {
      chosenItem = hasStageItem ? stage.item : pocketIds[0];
      chosenScene = matchingScenes[0] || sceneIds[0];
      if (!hasStageItem || !matchingScenes.length) {
        // Lek lacks the stage item right now: try acting on its current holder to ask/take
        const holder = getItemLocation(state, stage.item);
        log(`*Lek does not have ${cleanName(nameOf(stage.item))} in his pockets (it is with ${cleanName(nameOf(holder))}); he tries working around it.*`);
        if (rng() < 0.5) {
          state = play(state, env, 'onLevelWait');
          return { state };
        }
      }
    }

    const objName = nameOf(chosenItem);
    const tgtName = nameOf(chosenScene);
    const tKind = targetKindOf(chosenScene);
    const labels = simpleActionLabels(objName, tgtName, tKind, 'Lek');
    const info = beta2ActionInfo(state, chosenScene, chosenItem);
    const chances = info.difficulties.map((d) => 10 - d);

    state = { ...state, lvlPhase: 'choices', lvlSelectedItem: chosenItem, lvlSelectedScene: chosenScene };
    const opts = labels.map((l, i) => ({ ...l, chance: chances[i], stance: i }));
    log(`[Lek's action buttons on screen for ${objName} + ${tgtName}: ` +
      opts.map((o, i) => `${String.fromCharCode(65 + i)}. "${o.label}" (${o.chance}/10 chance)`).join('  ') + ']');
    const orderByChance = opts.map((o, i) => ({ i, c: o.chance })).sort((a, b) => b.c - a.c);
    const medianIdx = orderByChance[1].i;
    const pick = rng() < 0.65 ? medianIdx : Math.floor(rng() * 3);
    const o = opts[pick];
    log(`Lek selects ${String.fromCharCode(65 + pick)}: "${o.label}"`);
    log(`*${o.text}*`);

    const questCounts = { give: 0, keep: 0, work: 0, ...(state.lvlQuestStanceCounts || {}) };
    const stanceKey = ['give', 'keep', 'work'][pick];
    questCounts[stanceKey]++;
    let upd = { lvlSelectedScene: null, lvlSelectedItem: null, lvlQuestStanceCounts: questCounts, lvlLastPowerUpAward: null };

    const draw = env.beta2Gauss();
    const diff = info.difficulties[pick];
    const success = draw > NSD * (diff - 5);

    const emitMoves = (before) => {
      const after = getItemLocations({ ...state, ...upd });
      const d = diffLocations(before, after, nameOf, cleanName);
      if (d.length) log(`[Stage movement (actual game state): ${d.join(' ')}]`);
    };

    if (!success) {
      const fails = [
        `The try does not take — Lek's move fails, and ${objName} stays with Lek.`,
        `Nothing comes of it this time — Lek's try fails to take, and ${objName} stays with Lek.`,
      ];
      const line = fails[(state.lvlFailCount || 0) % fails.length];
      log(`NARRATOR: ${line}`);
      if (info.penaltyIds && info.penaltyIds.length) {
        log(`[Game modifier (not spoken aloud): ${cleanName(nameOf(info.penaltyIds[0]))} at this target applies −1 median to the check.]`);
      }
      upd = { ...upd, lvlFailCount: (state.lvlFailCount || 0) + 1, lvlPhase: 'result', lvlResultSource: 'lek', lvlResult: { speaker: tKind === 'character' ? chosenScene : null, line } };
      return { state: { ...state, ...upd } };
    }

    if (!info.match) {
      // Roll succeeded, wrong pair -> conversational clue from the person Lek approached
      const n = state.lvlStageAttempts || 0;
      const tier = chosenItem !== stage.item ? 0 : 1; // right item wrong target -> target clue immediately
      const customClues = saOutcomes && saOutcomes[stage.id] ? [saOutcomes[stage.id].clue0, saOutcomes[stage.id].clue1] : (stage.clues || []);
      const body = customClues[tier] || (stage.clues || [])[tier] || stage.objective || '';
      const spkId = tKind === 'character' ? chosenScene : (stage.speaker || L.frc);
      const spokenTgt = spkId === chosenScene ? 'me' : (chars[chosenScene] ? tgtName : cleanName(tgtName));
      const openers = [
        `No, ${objName} won't do it here.`,
        `That doesn't work with ${objName}.`,
      ];
      const clueLine = `${openers[n % openers.length]} ${body}`.trim();
      const clues = [...(state.lvlQuestClues || [])];
      if (!clues.includes(clueLine)) clues.push(clueLine);
      log(`${spkId && chars[spkId] ? chars[spkId].name.toUpperCase() : 'NARRATOR'}: ${clueLine}`);
      log(`[Clue added to logbook. Total clues collected: ${clues.length}]`);
      upd = { ...upd, lvlStageAttempts: n + 1, lvlQuestClues: clues, lvlPhase: 'result', lvlResultSource: 'lek', lvlResult: { speaker: spkId || null, line: clueLine } };
      return { state: { ...state, ...upd } };
    }

    // PASS + MATCH -> complete stage with stance-honest outcome
    const before = getItemLocations(state);
    const locations = { ...before };
    const movesItem = simpleActionMovesItem(pick);
    if (movesItem) locations[chosenItem] = chosenScene;
    // Secondary world.addToLek items physically pass from their real current holder to Lek
    const extraGiven = [];
    for (const oid of (stage.world && stage.world.addToLek || [])) {
      const prev = locations[oid];
      if (prev && prev !== 'char_lek') extraGiven.push(`${cleanName(nameOf(oid))} from ${cleanName(nameOf(prev))}`);
      locations[oid] = 'char_lek';
    }

    const saOut = (saOutcomes && saOutcomes[stage.id]) || {};
    let line = (movesItem ? saOut.transfer : saOut.converse) || stage.line;
    // Clean "the the"
    line = line.replace(/\bthe the\b/gi, 'the');
    const spkId = (movesItem ? saOut.transferSpeaker : saOut.converseSpeaker) || (tKind === 'character' ? chosenScene : (stage.speaker || null));
    const validSpk = spkId && chars[spkId] ? spkId : (tKind === 'character' ? chosenScene : (stage.speaker || null));

    upd = { ...upd, ...syncLoc(state, locations), lvlQuestStage: stageIdx + 1, lvlStageAttempts: 0, lvlPhase: 'result', lvlResultSource: 'lek', lvlResult: { speaker: validSpk, line } };
    log(`*${line}*`);
    emitMoves(before);
    if (extraGiven.length) log(`[Items also passed to Lek in this beat: ${extraGiven.join('; ')}]`);
    const mem = (saOut && (movesItem ? saOut.transferMem : saOut.converseMem)) || (movesItem ? `${objName} now rests with ${cleanName(tgtName)}.` : `Lek still holds ${objName}; that step is settled.`);
    log(`[Quest log: stage ${stageIdx + 1} marked complete. Memory: "${mem}"]`);

    if (stageIdx === stages.length - 1) {
      const pu = awardPowerUp({ ...state, ...upd }, env, rng, questCounts, log);
      upd = { ...upd, ...pu };
    }
    return { state: { ...state, ...upd } };
  };
}

// ---------------- CHAIN REACTION VARIANT ----------------
export function canonicalNonlocSlotTags(nonlocTags, L) {
  const ids = nonlocTags.map((t) => t.id);
  const off = parseInt(L.id.replace(/\D/g, ''), 10) % ids.length;
  const rot = [...ids.slice(off), ...ids.slice(0, off)];
  return [...rot, rot[0], rot[4], rot[8], rot[12]]; // 20 distinct + 4 repeats = 24
}

export function buildCrSkeleton(L, cms, slotTags, excludeUses = null) {
  let sig = (L.charInventory && L.charInventory[L.frc] ? L.charInventory[L.frc] : []).filter((oid) => !(L.objects[oid] && L.objects[oid].penalty));
  if (excludeUses) { const filt = sig.filter((o) => !excludeUses.has(o)); if (filt.length) sig = filt; }
  const usesPool = sig.length ? sig : Object.keys(L.objects).filter((id) => !L.objects[id].penalty).slice(0, 3);
  const otherChars = (L.cast || []).filter((c) => c !== L.frc);
  const ctns = (L.containers || []).map((c) => c.id);
  const targetsPool = [...otherChars.map((id) => ({ type: 'character', id })), ...ctns.map((id) => ({ type: 'container', id }))];
  const out = [];
  for (let i = 0; i < 24; i++) {
    const uses = usesPool[i % usesPool.length];
    const tgt = targetsPool[i % targetsPool.length];
    out.push({
      slot: i, tagId: slotTags[i], tag: slotTags[i], uses, target: tgt,
      usesName: (L.objects[uses] || {}).name || uses,
      targetName: tgt.type === 'character' ? (cms.characters[tgt.id] || {}).name : ((L.containers || []).find((c) => c.id === tgt.id) || {}).name,
    });
  }
  return out;
}

export function buildChainReactionVariant({ cms, nonlocTags, slotTags, crContentBySlot, tagMode = 'nonloc', anchorBank, anchorStyle = 'natural', useSimpleLek = true, saOutcomes = null }) {
  const skeleton = (L) => buildCrSkeleton(L, cms, slotTags || canonicalNonlocSlotTags(nonlocTags, L));
  const buildLevel = (L) => {
    const skel = skeleton(L);
    const newTurns = skel.map((s, i) => {
      const cr = crContentBySlot[i] || {};
      return {
        id: `frc_turn_${i + 1}`,
        tag: s.tag,
        speaker: L.frc,
        stage_directions: [''],
        dialogue: cr.simpleLine || '',
        uses: s.uses,
        target: s.target,
        cr,
      };
    });
    const turnResults = {};
    for (const t of newTurns) {
      turnResults[t.id] = {
        speaker: L.frc,
        line: t.cr.outcomeLineAdv || t.dialogue,
        moveItems: { [t.uses]: t.target.id },
      };
    }
    const out = {
      ...L,
      turns: newTurns,
      turnResults,
      frcGoal: L.frcGoal ? { ...L.frcGoal, turn: '__never_script_turn__' } : null,
    };
    return out;
  };

  const resolveTargetName = (state, id) => {
    if (cms.characters[id]) return cms.characters[id].name;
    const L = getLevelObjFromState(state);
    const c = (L.containers || []).find((x) => x.id === id);
    if (c) return c.name;
    return id;
  };
  const getLevelObjFromState = (state) => {
    // variant's current L injected via closure per run (set in prepare)
    return currentL;
  };
  let currentL = null;

  const actionSd = (actorName, objName, targetName, targetIsChar, holderId, targetId, frcId) => {
    const holderIsTarget = holderId === targetId;
    const onLoc = targetIsChar ? `in front of ${targetName}` : `on ${targetName}`;
    if (holderId === frcId) {
      return targetIsChar ? `${actorName} holds ${objName} out toward ${targetName}.` : `${actorName} puts ${objName} on ${targetName}.`;
    }
    if (holderIsTarget) {
      return `${actorName} lifts ${objName} and sets it back ${onLoc}.`;
    }
    const holderName = cms.characters[holderId] ? cms.characters[holderId].name : resolveTargetName({ lvlItemLocations: {} }, holderId);
    return `${actorName} takes ${objName} from ${holderName.replace(/^the\s+/i, '')} and puts it ${targetIsChar ? `in front of ${targetName}` : `on ${targetName}`}.`;
  };

  return {
    tagsOverride: Object.fromEntries(nonlocTags.map((t) => [t.id, t.vocab_item_ids])),
    level: (L) => { currentL = buildLevel(cleanLevelFixtures(L, cms)); return currentL; },
    frcPreBeats: (state, _cms, turn, env) => {
      const L = currentL;
      const frcName = cms.characters[L.frc].name;
      const usesName = (levelObjects(state)[turn.uses] || {}).name || turn.uses;
      const targetName = resolveTargetName(state, turn.target.id).replace(/^the\s+/i, (m) => turn.target.type === 'container' ? m : m); // keep container 'the'
      const targetDisp = turn.target.type === 'character' ? targetName : resolveTargetName(state, turn.target.id);
      const holderId = getItemLocation(state, turn.uses);
      const isChar = turn.target.type === 'character';
      const sdPlain = actionSd(frcName, usesName, targetDisp, isChar, holderId, turn.target.id, L.frc);

      // Sync world state immediately with beat-1 placement so text and possession never diverge
      const nextLoc = { ...getItemLocations(state), [turn.uses]: turn.target.id };
      const stateWithMove = { ...state, lvlItemLocations: nextLoc, lvlInventory: Object.keys(nextLoc).filter((k) => nextLoc[k] === 'char_lek') };
      const card = pickLevelQuizCard(state, env, turn.tag);
      const cr = turn.cr || {};
      const beats = [];
      beats.push({ type: 'sd', text: sdPlain });
      if (cr.simpleLine) beats.push({ type: 'line', speaker: L.frc, text: cr.simpleLine });
      if (cr.segue1) beats.push({ type: 'line', speaker: cr.segue1.speaker || L.frc, text: `${cr.segue1.sd ? '' : ''}${cr.segue1.line}` });
      if (cr.segue1 && cr.segue1.sd) {
        // insert sd before segue1 line cleanly
        beats.pop();
        beats.push({ type: 'sd', text: capFirst(cr.segue1.sd.replace(/\.$/, '')) + '.' });
        beats.push({ type: 'line', speaker: cr.segue1.speaker || L.frc, text: cr.segue1.line });
      }

      if (card) {
        const vocab = cms.vocabItems.find((v) => v.id === card.vocabId) || { id: card.vocabId, thai: card.front, english: card.back };
        const cleanTh = vocab.thai.split(' / ')[0].replace(/[()]/g, '').replace(/\s+/g, ' ').trim();
        const cleanEn = vocab.english.split(' / ')[0].replace(/\((giving directions|optional)[^)]*\)/gi, '').replace(/\(([^)]*)\)/g, '$1').replace(/\s+/g, ' ').trim();
        let anchorText, anchorSd;
        const who = cr.segue1 && cr.segue1.speaker && cms.characters[cr.segue1.speaker] ? cr.segue1.speaker : L.frc;
        const anchorSpeaker = who;
        if (anchorStyle === 'verbatim') {
          if (card.direction === 'thai-eng') {
            anchorText = cleanTh;
            anchorSd = `${cms.characters[who].name} switches into Thai and says it plainly to Lek so he can catch every word.`;
          } else {
            anchorText = cleanEn;
            anchorSd = `${cms.characters[who].name} speaks the line directly to Lek, unhurried.`;
          }
        } else {
          if (card.direction === 'thai-eng') {
            anchorText = cleanTh;
            anchorSd = `${cms.characters[who].name} says it to Lek in Thai, natural and unforced.`;
          } else {
            anchorText = (anchorBank && anchorBank[card.vocabId]) || cleanEn;
            anchorSd = `${cms.characters[who].name} glances over at Lek and says it naturally.`;
          }
        }
        beats.push({ type: 'sd', text: anchorSd });
        beats.push({ type: 'line', speaker: anchorSpeaker, text: anchorText });
      }
      return { state: stateWithMove, beats };
    },
    frcPostBeats: (state, _cms, turn) => {
      const cr = turn.cr || {};
      const beats = [];
      if (cr.segue2) {
        if (cr.segue2.sd) beats.push({ type: 'sd', text: capFirst(cr.segue2.sd.replace(/\.$/, '')) + '.' });
        beats.push({ type: 'line', speaker: cr.segue2.speaker || currentL.frc, text: cr.segue2.line });
      }
      const usesName = (levelObjects(state)[turn.uses] || {}).name || turn.uses;
      const finalHolder = getItemLocation(state, turn.uses);
      let outcomeSd;
      if (finalHolder === currentL.frc) outcomeSd = `${capFirst(usesName)} stays in ${cms.characters[currentL.frc].name}'s keeping.`;
      else if (cms.characters[finalHolder]) outcomeSd = `${capFirst(usesName)} ends up in front of ${cms.characters[finalHolder].name}.`;
      else {
        const ctn = (currentL.containers || []).find((c) => c.id === finalHolder);
        outcomeSd = `${capFirst(usesName)} ends up on ${ctn ? ctn.name : 'the counter'}.`;
      }
      beats.push({ type: 'sd', text: outcomeSd });
      const reachedTarget = finalHolder === turn.target.id;
      const refl = (reachedTarget ? cr.outcomeLineAdv : cr.outcomeLineNot) || cr.outcomeLineAdv || '';
      if (refl) beats.push({ type: 'line', speaker: currentL.frc, text: refl });
      return beats;
    },
    playLekMove: useSimpleLek ? makeSimpleLekPlayer({ saOutcomes }) : null,
  };
}

// Option A: location-specific tag restriction by filtering turn pool to compatible tags
export function buildLocationTagsVariant({ cms, locationToAllowedTags, cleanFixtures = true }) {
  return {
    level: (L0) => {
      const L = cleanFixtures ? cleanLevelFixtures(L0, cms) : L0;
      const allowed = new Set(locationToAllowedTags[L.location] || []);
      const kept = L.turns.filter((t) => allowed.has(t.tag));
      // Keep the original FRC lines/tags; shrink turn pool to location-compatible tags
      return { ...L, turns: kept.length ? kept : L.turns.slice(0, 4), turnResults: L.turnResults };
    },
  };
}

// Build the tag compatibility maps for Option A (moderate = venue tags + neutral social tags; strict = venue tags only)
export function buildOptionATagMaps(cms) {
  const tagName = (id) => (cms.tagMeta[id] ? cms.tagMeta[id].name : id).toLowerCase();
  const venueKeywords = {
    place_laundromat: ['laundromat'],
    place_copy_shop: ['copy shop'],
    place_somtam_cart: ['som tam'],
    place_win_rank: ['motorbike taxi', 'win rank'],
    place_condo_tower: ['condo neighbour', 'condo'],
    place_wat: ['wat merit'],
    place_last_rai: ['last rai'],
    place_construction_camp: [], // no construction-camp tag exists in 33 tags!
  };
  const neutralIds = cms.tagsArr.map((t) => t.id).filter((id) => {
    const n = tagName(id);
    return !/laundromat|copy shop|som tam|motorbike|win rank|condo|wat merit|last rai|market|shop|clinic|soi/i.test(n) && !/_v2/.test('') && true;
  }).filter((id) => {
    // exclude shop_watch & lost_soi? Keep strong interpersonal only
    const n = tagName(id);
    return !/watching the shop|lost in the soi/i.test(n);
  });
  const moderate = {}, strict = {};
  for (const loc of Object.keys(venueKeywords)) {
    const kws = venueKeywords[loc];
    const own = cms.tagsArr.map((t) => t.id).filter((id) => kws.some((k) => tagName(id).includes(k)));
    strict[loc] = own.length ? own : cms.tagsArr.filter((t) => /shop watch|copy shop/i.test(t.name)).map((t) => t.id);
    moderate[loc] = [...new Set([...own, ...neutralIds])];
  }
  return { moderate, strict, neutralIds, venueKeywords };
}

export function buildOptBStandaloneVariant({ cms, nonlocTags, slotTags, optBTurns }) {
  return {
    tagsOverride: Object.fromEntries(nonlocTags.map((t) => [t.id, t.vocab_item_ids])),
    level: (L0) => {
      const L = cleanLevelFixtures(L0, cms);
      const skel = buildCrSkeleton(L, cms, slotTags);
      const turns = skel.map((s, i) => ({
        id: `frc_turn_${i + 1}`,
        tag: s.tag,
        speaker: L.frc,
        stage_directions: [optBTurns[i] ? optBTurns[i].sd : `Note handles ${s.usesName}.`],
        dialogue: optBTurns[i] ? optBTurns[i].dialogue : '',
        uses: s.uses,
        target: s.target,
      }));
      const turnResults = {};
      turns.forEach((t, i) => {
        turnResults[t.id] = {
          speaker: L.frc,
          line: (optBTurns[i] && optBTurns[i].outcome) || `${cms.characters[L.frc].name} lets it settle where it is.`,
          moveItems: { [t.uses]: t.target.id },
        };
      });
      return { ...L, turns, turnResults };
    },
  };
}


export function buildSimpleActionsVariant({ saOutcomes }) {
  const selfRe = /near (Note|Bank|Kwang|Je Fah|Ko Naing|Mae Tim)\b|and watches what shifts|night bends around it|turns the .* over near /i;
  return {
    level: (L) => {
      const cl = cleanLevelFixtures(L, {});
      const tr = {};
      for (const t of (cl.turns || [])) {
        const r = (cl.turnResults || {})[t.id] || {};
        const oName = (cl.objects[t.uses] || {}).name || 'the item';
        let line = r.line || '';
        const speakerSelf = (L.turnResults[t.id] && L.turnResults[t.id].line || '').match(/^(Note|Bank|Kwang|Je Fah|Ko Naing|Mae Tim).*\b(near|beside) \1\b/);
        if (speakerSelf || /night bends around it|watches what shifts/.test(line)) {
          line = `${capFirst(oName)} stays put where it sits, and the work continues.`;
        }
        tr[t.id] = { ...r, line };
      }
      return { ...cl, turnResults: tr };
    },
    playLekMove: makeSimpleLekPlayer({ saOutcomes }),
  };
}


export function buildChainReactionV3({ cms, nonlocTags, slotTags, simpleLinesBySlot, anchorBank, bridgeBank, anchorStyle = 'natural', useSimpleLek = true, saOutcomes = null, moveItems = true, excludeUses = null }) {
  const nonlocIds = nonlocTags.map((t) => t.id);
  const tagsArrMerged = [...cms.tagsArr, ...nonlocTags.filter((t) => !cms.tagsArr.some((x) => x.id === t.id))];
  const tagsOverride = Object.fromEntries(nonlocTags.map((t) => [t.id, t.vocab_item_ids]));
  let currentL = null;

  const buildLevel = (L0) => {
    const L = cleanLevelFixtures(L0, cms);
    const skel = buildCrSkeleton(L, cms, slotTags || canonicalNonlocSlotTags(nonlocTags, L), excludeUses);
    const newTurns = skel.map((s, i) => ({
      id: `frc_turn_${i + 1}`,
      slotIdx: i,
      tag: s.tag,
      speaker: L.frc,
      stage_directions: [''],
      dialogue: '',
      uses: s.uses,
      target: s.target,
    }));
    const turnResults = {};
    for (const t of newTurns) {
      turnResults[t.id] = { speaker: L.frc, line: '', moveItems: { [t.uses]: t.target.type === 'character' ? L.frc : t.target.id } };
    }
    return { ...L, turns: newTurns, turnResults, frcGoal: L.frcGoal ? { ...L.frcGoal, turn: '__never_script_turn__' } : null };
  };

  const ctnName = (id) => {
    const c = (currentL.containers || []).find((x) => x.id === id);
    return c ? c.name : id;
  };
  const nameOfChar = (id) => (cms.characters[id] ? cms.characters[id].name : id);

  const actionSd = (state, actorName, objName, targetName, targetIsChar, holderId, targetId, frcId) => {
    if (targetIsChar) {
      if (holderId === frcId) return `${actorName} holds ${objName} out toward ${targetName}.`;
      return `${actorName} holds ${objName} up toward ${targetName}.`;
    }
    if (holderId === targetId) return `${actorName} lifts ${objName} and sets it down squarely on ${targetName}.`;
    if (holderId !== frcId) {
      const holderName = cms.characters[holderId] ? cms.characters[holderId].name : ctnName(holderId);
      return `${actorName} picks ${objName} up from ${holderName} and puts it on ${targetName}.`;
    }
    return `${actorName} puts ${objName} on ${targetName}.`;
  };

  const frcPreBeats = (state, _cms, turn, env) => {
    const frcName = cms.characters[currentL.frc].name;
    const usesName = (levelObjects(state)[turn.uses] || {}).name || turn.uses;
    const isChar = turn.target.type === 'character';
    const targetDisp = isChar ? nameOfChar(turn.target.id) : ctnName(turn.target.id);
    const holderId = getItemLocation(state, turn.uses);
    const sdPlain = actionSd(state, frcName, usesName, targetDisp, isChar, holderId, turn.target.id, currentL.frc);

    const nextLoc = { ...getItemLocations(state) };
    nextLoc[turn.uses] = isChar ? currentL.frc : turn.target.id;
    const stateWithMove = { ...state, lvlItemLocations: nextLoc, lvlInventory: Object.keys(nextLoc).filter((k) => nextLoc[k] === 'char_lek') };

    const sl = (simpleLinesBySlot && simpleLinesBySlot[turn.slotIdx]) || {};
    const repCount = (state.lvlTurnsUsed || []).filter((id) => id === turn.id).length;
    const simpleTxt = sl.lineA ? (repCount % 2 === 0 ? sl.lineA : (sl.lineB || sl.lineA)) : sl.simpleLine;
    const card = pickLevelQuizCard(state, env, turn.tag);
    const beats = [];
    beats.push({ type: 'sd', text: sdPlain });
    if (simpleTxt) beats.push({ type: 'line', speaker: currentL.frc, text: simpleTxt });

    if (card) {
      const vocab = cms.vocabItems.find((v) => v.id === card.vocabId) || { id: card.vocabId, thai: card.front, english: card.back };
      const otherChars = (currentL.cast || []).filter((c) => c !== currentL.frc);
      const otherCharId = (isChar && turn.target.id !== currentL.frc) ? turn.target.id : (otherChars[0] || currentL.frc);
      const otherName = nameOfChar(otherCharId);
      const b = (bridgeBank && bridgeBank[card.vocabId]) || { s1Who: 'frc', s1: 'Let me say something plainly.', s2Who: 'frc', s2: 'Anyway, back to work.' };

      const s1Speaker = b.s1Who === 'other' ? otherCharId : currentL.frc;
      const s1Name = nameOfChar(s1Speaker);
      const s1Addressee = s1Speaker === currentL.frc ? otherName : frcName;
      beats.push({ type: 'sd', text: `${s1Name} turns to ${s1Addressee} and pauses a moment before speaking.` });
      beats.push({ type: 'line', speaker: s1Speaker, text: b.s1 });

      const cleanTh = cleanPhraseLocal(vocab.thai);
      const cleanEn = cleanPhraseLocal(vocab.english);
      let anchorText;
      if (anchorStyle === 'verbatim') {
        anchorText = card.direction === 'thai-eng' ? cleanTh : cleanEn;
      } else {
        anchorText = card.direction === 'thai-eng' ? cleanTh : ((anchorBank && anchorBank[card.vocabId]) || cleanEn);
      }
      const anchorSd = card.direction === 'thai-eng'
        ? `${frcName} switches into Thai and says it to Lek, natural and unhurried.`
        : `${frcName} says it plainly, looking toward ${otherName} and Lek.`;
      beats.push({ type: 'sd', text: anchorSd });
      beats.push({ type: 'line', speaker: currentL.frc, text: anchorText });
    }
    return { state: stateWithMove, beats };
  };

  function cleanPhraseLocal(s) {
    let x = String(s || '').split(' / ')[0].trim();
    x = x.replace(/\(([^)]*)\)/g, (m, inner) => {
      const t = inner.trim();
      if (t.split(/\s+/).length <= 1 && t.length <= 10 && !/etc/i.test(t)) return t;
      return '';
    });
    return x.replace(/\s+/g, ' ').trim();
  }

  const frcPostBeats = (state, _cms, turn) => {
    const frcName = cms.characters[currentL.frc].name;
    const card = state.cards.find((c) => c.id === state.vocabReviewCardId);
    // state.vocabReviewCardId is already null after rating -> recover bridge from last anchor? Instead store lastCardId on state in preBeats
    const lastCardId = state.__crLastCardId;
    const cId = lastCardId || (card && card.vocabId);
    const b = (bridgeBank && bridgeBank[cId]) || { s2Who: 'frc', s2: 'Anyway, back to what we were doing.' };
    const otherChars = (currentL.cast || []).filter((c) => c !== currentL.frc);
    const otherCharId = (turn.target.type === 'character' && turn.target.id !== currentL.frc) ? turn.target.id : (otherChars[0] || currentL.frc);
    const s2Speaker = b.s2Who === 'other' ? otherCharId : currentL.frc;
    const s2Name = nameOfChar(s2Speaker);
    const beats = [];
    beats.push({ type: 'sd', text: `${s2Name} nods and looks back toward the work in front of them.` });
    beats.push({ type: 'line', speaker: s2Speaker, text: b.s2 });

    const usesName = (levelObjects(state)[turn.uses] || {}).name || turn.uses;
    const finalHolder = getItemLocation(state, turn.uses);
    let outcomeSd;
    if (finalHolder === currentL.frc) outcomeSd = turn.target.type === 'character' ? `${capFirst(usesName)} stays in ${frcName}'s hand as the exchange ends.` : `${capFirst(usesName)} stays with ${frcName}.`;
    else outcomeSd = `${capFirst(usesName)} ends up on ${ctnName(finalHolder)}.`;
    beats.push({ type: 'sd', text: outcomeSd });
    const sl = (simpleLinesBySlot && simpleLinesBySlot[turn.slotIdx]) || {};
    const repCountP = (state.lvlTurnsUsed || []).filter((id) => id === turn.id).length;
    const refl = sl.outA ? (repCountP % 2 === 0 ? sl.outA : (sl.outB || sl.outA)) : (turn.slotIdx % 3 === 2 ? (sl.outcomeLineNot || sl.outcomeLineAdv) : (sl.outcomeLineAdv || sl.outcomeLineNot));
    if (refl) beats.push({ type: 'line', speaker: currentL.frc, text: refl });
    return beats;
  };

  return {
    tagsOverride,
    tagsArrOverride: tagsArrMerged,
    level: (L) => { currentL = buildLevel(L); return currentL; },
    frcPreBeats: (state, _cms, turn, env) => {
      const r = frcPreBeats(state, _cms, turn, env);
      const c = pickLevelQuizCard(state, env, turn.tag);
      r.state = { ...r.state, __crLastCardId: c ? c.vocabId : null };
      return r;
    },
    frcPostBeats,
    playLekMove: useSimpleLek ? makeSimpleLekPlayer({ saOutcomes }) : null,
  };
}

export function buildOptBStandaloneV3({ cms, nonlocTags, slotTags, optBTurns }) {
  const tagsArrMerged = [...cms.tagsArr, ...nonlocTags.filter((t) => !cms.tagsArr.some((x) => x.id === t.id))];
  return {
    tagsOverride: Object.fromEntries(nonlocTags.map((t) => [t.id, t.vocab_item_ids])),
    tagsArrOverride: tagsArrMerged,
    level: (L0) => {
      const L = cleanLevelFixtures(L0, cms);
      const skel = buildCrSkeleton(L, cms, slotTags);
      const turns = skel.map((s, i) => ({
        id: `frc_turn_${i + 1}`,
        tag: s.tag,
        speaker: L.frc,
        stage_directions: [optBTurns[i] ? optBTurns[i].sd : `Note handles ${s.usesName}.`],
        dialogue: optBTurns[i] ? optBTurns[i].dialogue : '',
        uses: s.uses,
        target: s.target,
      }));
      const turnResults = {};
      turns.forEach((t, i) => {
        turnResults[t.id] = {
          speaker: L.frc,
          line: (optBTurns[i] && optBTurns[i].outcome) || `${cms.characters[L.frc].name} lets it settle where it is.`,
          moveItems: { [t.uses]: t.target.id },
        };
      });
      return { ...L, turns, turnResults };
    },
  };
}
