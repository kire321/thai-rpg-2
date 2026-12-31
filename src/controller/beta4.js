// Beta 4 controller logic (door replaces Beta 2 on welcome: betaVersion === 4).
// Beta 3 (betaVersion === 3) branches are untouched; legacy Beta 2 was removed.
// Dependency-injected from controller.js via initB4(deps) — zero circular init hazards.

let D = null;
export function initB4(deps) { D = deps; }
export function isB4(state) { return !!state && state.betaVersion === 4; }

export const B4_GID = { char_bank: 'M', char_lek: 'M', char_note: 'M', char_ko_naing: 'M', char_kwang: 'F', char_je_fah: 'F', char_mae_tim: 'F' };
const B4_STANCE_COUNTER_KEYS = ['give', 'keep', 'work']; // 0->give, 1->keep (lend), 2->work (guarded inquiry) — matches power-up economy
const B4_MORAL_NAMES = ['generosity', 'reciprocity — loan', 'guarded inquiry'];

function cap(s) { s = String(s || ''); return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }
function charName(state, id) { return (state.characters && state.characters[id] && state.characters[id].name) || id || ''; }
function containerName(L, id) { const c = ((L && L.containers) || []).find((x) => x.id === id); return c ? c.name : id; }
function targetNameOf(L, state, id) { return state.characters && state.characters[id] ? charName(state, id) : containerName(L, id); }

// --- Moral-attitude pure simple action labels (NO bespoke per-pair strings) ---
export function b4SimpleActionLabels(objName, targetName, targetKind) {
  if (targetKind === 'character') {
    return [
      { label: `Gives ${objName} to ${targetName}`, movesItem: true, stanceKey: 'give', moral: B4_MORAL_NAMES[0] },
      { label: `Lends ${objName} to ${targetName}`, movesItem: true, stanceKey: 'keep', moral: B4_MORAL_NAMES[1] },
      { label: `Keeps hold of ${objName} and asks ${targetName}`, movesItem: false, stanceKey: 'work', moral: B4_MORAL_NAMES[2] },
    ];
  }
  return [
    { label: `Arranges ${objName} on ${targetName}`, movesItem: true, stanceKey: 'give', moral: B4_MORAL_NAMES[0] },
    { label: `Drops ${objName} onto ${targetName}`, movesItem: true, stanceKey: 'keep', moral: B4_MORAL_NAMES[1] },
    { label: `Keeps hold of ${objName} over ${targetName}`, movesItem: false, stanceKey: 'work', moral: B4_MORAL_NAMES[2] },
  ];
}

export function b4GetLevelChoices(state, scene, item) {
  const L = D.getLevel(state) || {};
  const objs = D.levelObjects(state);
  const itemName = (objs[item] || {}).name || item || '';
  const ctn = D.containerRecord(state, scene);
  const targetName = state.characters[scene] ? charName(state, scene) : ((ctn && ctn.name) || itemName || scene);
  const targetKind = state.characters[scene] ? 'character' : 'container';
  const labels = b4SimpleActionLabels(itemName, targetName, targetKind);
  const info = D.beta2ActionInfo(state, scene, item);
  const pu = D.powerUpList(state.lekPowerUps);
  // Beta 3 chances system copied over: chance = 10 - difficulty (higher = easier),
  // power-up shown as +1 chance on that stance; internal difficulties & roll thresholds untouched.
  return labels.map((l, i) => {
    const chance = 10 - info.difficulties[i];
    return {
      label: l.label,
      stance: l.moral,
      chance, // real Beta 3 chances — higher = easier, zero match leak (identical formula to Beta 3)
      powerUp: { ...pu[i], chance: chance + 1, bonus: 1, label: pu[i].count > 0 ? pu[i].label : pu[i].name },
    };
  });
}

// --- Pacing clock (b4v5 user tweak): FRC gets its goal prop after HALF the rounds ---
// played in the prior level, and wins (converts) after the SAME number of full
// rounds played in the prior level. Default 14 when no prior level exists yet;
// minimum target 4 so tiny accidental exits never trigger instant wins.
export const B4_DEFAULT_CLOCK_ROUNDS = 14;
export const B4_MIN_CLOCK_ROUNDS = 4;

export function b4ClockSpec(state) {
  const s = state || {};
  const rawPrior = Number(s.b4LastLevelRounds || 0);
  const locked = Number(s.lvlB4ClockTarget || 0);
  const validLocked = locked >= B4_MIN_CLOCK_ROUNDS;
  const target = validLocked ? locked : (rawPrior > 0 ? Math.max(B4_MIN_CLOCK_ROUNDS, Math.round(rawPrior)) : B4_DEFAULT_CLOCK_ROUNDS);
  const acquireAfter = Math.max(1, Math.ceil(target / 2));
  return {
    targetRounds: target,
    acquireAfterRounds: acquireAfter,
    priorRounds: rawPrior > 0 ? rawPrior : (validLocked ? locked : null),
    isFallback: !validLocked && !(rawPrior > 0),
  };
}

// --- Nested inside-out logbook view model ---
export function b4LogbookProps(state, L) {
  const stg = state.lvlQuestStage || 0;
  const attempts = state.lvlStageAttempts || 0; // only increments on pass+wrong-pair clues (never on roll fail)
  const b4l = L.b4Labels || { outer: L.quest?.statement || '', mid: '', inner: '' };
  const csRevMid = stg >= 1 || (stg === 0 && attempts >= 1);
  const csRevInner = stg >= 1 || (stg === 0 && attempts >= 2);
  const labels = [b4l.outer, b4l.mid, b4l.inner]; // display order: outer, mid, inner
  // Tick state per logical node: outer ticks at stg>=3, mid at stg>=2, inner at stg>=1
  const nodeDone = [stg >= 3, stg >= 2, stg >= 1];
  const revealed = [true, csRevMid, csRevInner];
  const rows = labels.map((text, i) => ({
    depth: i, label: text, done: nodeDone[i], revealed: revealed[i],
    current: revealed[i] && !nodeDone[i] && (i === 0 ? stg >= 0 : (i === 1 ? (stg >= 1 && stg < 2) : (stg >= 0 && stg < 1))),
  }));
  return {
    isB4Logbook: true,
    statement: b4l.outer || '',
    rows,
    clues: state.lvlQuestClues || [],
    frcGoal: {
      who: charName(state, L.frc),
      objective: L.b4Frc && L.b4Frc.goalPropId ? `wants ${(D.levelObjects(state)[L.b4Frc.goalPropId] || {}).name || 'their prop'}` : '',
      met: !!state.csFrcWon,
      rewardName: state.csFrcWon ? (D.levelObjects(state)[(L.b4Frc && L.b4Frc.rewardId)] || {}).name || '' : '',
    },
    rounds: { taken: state.lvlTurnsTaken || 0, total: ((L.turns || []).length) },
    clock: b4ClockSpec(state),
    stages: [], // unused by B4 logbook renderer
  };
}

// --- Diff sentences for ground-truth physical positions ---
function diffPositionLines(beforeLoc, afterLoc, L, state) {
  const lines = [];
  const allIds = new Set([...Object.keys(beforeLoc || {}), ...Object.keys(afterLoc || {})]);
  const objs = D.levelObjects(state);
  for (const oid of allIds) {
    if (oid.startsWith('obj_b4reward_')) continue; // reward placement narrated in its own payoff beat
    const b = beforeLoc ? beforeLoc[oid] : undefined;
    const a = afterLoc ? afterLoc[oid] : undefined;
    if (b === a) continue;
    const name = (objs[oid] && objs[oid].name) || oid;
    const holderName = (cid) => {
      if (!cid) return 'off the table';
      if (cid === 'char_lek') return 'Lek';
      if (state.characters && state.characters[cid]) return charName(state, cid);
      return containerName(L, cid);
    };
    if (!b && a) lines.push(`${name} comes into ${holderName(a)}'s keeping.`);
    else if (b && !a) lines.push(`${name} leaves ${holderName(b)}'s keeping.`);
    else lines.push(`${name} moves from ${holderName(b)} to ${holderName(a)}.`);
  }
  return lines.map((l) => cap(l));
}

// --- FRC routine simple action SD & location effects (pronouns from GID — never hardcoded) ---
const B4_GESTURE_PHRASES = {
  hold_up: (on, onObj, poss) => ({ pick: `picks up ${on} and holds it up toward`, stay: `holds ${on} out toward`, endWithFrc: true }),
  turn_over: (on, onObj, poss) => ({ pick: `picks up ${on} and turns it over in ${poss} hand`, stay: `turns ${on} over in ${poss} hand`, endWithFrc: true }),
  taps_palm: (on, onObj, poss) => ({ pick: `picks up ${on} and taps it once in ${poss} palm`, stay: `taps ${on} once in ${poss} palm`, endWithFrc: true }),
  weigh: (on, onObj, poss) => ({ pick: `picks up ${on} and lifts it slightly as if weighing it`, stay: `lifts ${on} slightly as if weighing it`, endWithFrc: true }),
  align: (on, onObj, poss) => ({ pick: `picks up ${on} and straightens its edges`, stay: `straightens ${on} carefully in ${poss} hand`, endWithFrc: true }),
  eye_level: (on, onObj, poss) => ({ pick: `picks up ${on} and raises it to eye level, then lowers it`, stay: `raises ${on} briefly to eye level and lowers it`, endWithFrc: true }),
};

export function b4RoutineActionPlan(action, L, state) {
  const objs = D.levelObjects(state);
  const frcName = charName(state, L.frc);
  const g = B4_GID[L.frc] === 'F' ? 'F' : 'M';
  const poss = g === 'F' ? 'her' : 'his';
  const objName = (objs[action.uses] || {}).name || action.uses;
  const loc = D.getItemLocations(state)[action.uses];
  if (loc === 'char_lek') return null; // never touch Lek's items
  if (action.kind === 'place') {
    if (loc === action.targetId) return null; // idempotency: never place twice where it already is
    const tName = containerName(L, action.targetId);
    return {
      sdText: `${frcName} puts ${objName} on ${tName}.`,
      moveItems: { [action.uses]: action.targetId },
      actionTag: action.tag,
      gestureClass: action.gestureClass,
    };
  }
  const otherName = targetNameOf(L, state, action.targetId);
  const ph = (B4_GESTURE_PHRASES[action.verbKey] || B4_GESTURE_PHRASES.turn_over)(objName, null, poss);
  const body = loc !== L.frc ? ph.pick : ph.stay;
  const tail = action.verbKey === 'hold_up' ? ` ${otherName}` : '';
  return {
    sdText: `${frcName} ${body}${tail}.`,
    moveItems: { [action.uses]: L.frc },
    actionTag: action.tag,
    gestureClass: action.gestureClass,
  };
}

function b4FinalOutcomeSd(action, L, state, locAfter) {
  const objs = D.levelObjects(state);
  const on = (objs[action.uses] || {}).name || action.uses || '';
  const capOn = cap(on);
  const dest = locAfter[action.uses];
  if (dest === 'char_lek') return `${capOn} stays with Lek.`;
  if (state.characters && state.characters[dest]) return `${capOn} is now in ${charName(state, dest)}'s hand.`;
  return `${capOn} is now on ${containerName(L, dest)}.`;
}

function getTriplets(state, env) {
  return {
    byKey: state.b4TripletsByKey || (env && env.content && env.content.b4TripletsByKey) || {},
    byCard: state.b4TripletsByCard || (env && env.content && env.content.b4TripletsByCard) || {},
  };
}

function pickTagSlotB4(state, env, tagSlots, tagCounts, excludedIds = new Set()) {
  const counts = tagCounts || {};
  const usedList = Object.entries(counts).flatMap(([id, n]) => Array(Math.min(20, n)).fill(id));
  const allTagSlots = (D.getLevel(state) || {}).turns || tagSlots;
  const chooseFrom = (pool) => {
    if (!pool.length) return null;
    const dueTurns = [];
    for (const t of pool) {
      const d = D.pickDirectDueCardForTag(state, env, t.tag);
      if (d) dueTurns.push({ t, due: d, cnt: counts[t.id] || 0 });
    }
    if (dueTurns.length) {
      dueTurns.sort((a, b) => {
        const aA = a.due.againRank >= 0 ? 0 : 1, bA = b.due.againRank >= 0 ? 0 : 1;
        if (aA !== bA) return aA - bA;
        if (aA === 0 && a.due.againRank !== b.due.againRank) return a.due.againRank - b.due.againRank;
        if (a.due.dueDate !== b.due.dueDate) return a.due.dueDate - b.due.dueDate;
        if (a.cnt !== b.cnt) return a.cnt - b.cnt;
        return 0;
      });
      return dueTurns[0].t;
    }
    let best = pool[0], bestScore = -1, bestCnt = Infinity;
    for (const t of pool) {
      const sc = D.turnTagUrgency(state, env, t.tag);
      const c = counts[t.id] || 0;
      if (sc > bestScore || (sc === bestScore && c < bestCnt)) { best = t; bestScore = sc; bestCnt = c; }
    }
    return best;
  };
  // R2 rule: Again-eligible slots first (with 1-turn card-repeat gap), else unused tag slots, else all.
  const lastCardId = (state.lastQuizCardIds || [])[0];
  const againSlotsAll = tagSlots.filter((t) => {
    const d = D.pickDirectDueCardForTag(state, env, t.tag);
    return d && d.againRank >= 0;
  });
  const againNoGapConflict = againSlotsAll.filter((t) => {
    const d = D.pickDirectDueCardForTag(state, env, t.tag);
    return !lastCardId || !d.card || d.card.id !== lastCardId;
  });
  const againPool = againNoGapConflict.length ? againNoGapConflict : againSlotsAll;
  const unused = tagSlots.filter((t) => !(counts[t.id] > 0) && !excludedIds.has(t.id));
  const pool = againPool.length ? againPool : (unused.length ? unused : tagSlots);
  return chooseFrom(pool) || tagSlots[0];
}

function turnFallbackTag(state) { return Object.keys(state.tags || {})[0] || 'tag_pn_01'; }

export function b4ChooseTurn(state, env) {
  const L = D.getLevel(state) || {};
  const frc = L.frc;
  const b4Frc = L.b4Frc || { actionPool: [], routineProps: [] };
  const pool = b4Frc.actionPool || [];
  const tagSlots = (L.turns || []).length ? (L.turns || []).map((t, i) => ({ id: t.id || `tslot_${i}`, tag: t.tag })) : Object.keys(state.b4TagMap || state.tags || {}).filter((k) => k.startsWith('tag_pn_')).map((k) => ({ id: 'fb_' + k, tag: k }));
  const tagCounts = { ...(state.lvlB4TagCounts || {}) };
  const usedActionIds = new Set(state.lvlB4UsedActionIds || []);
  const propCounts = { ...(state.lvlB4PropUseCounts || {}) };

  // Tag chosen by due vocab R2 for ALL turns (goal turns included — quiz clock untouched)
  const tagSlot = pickTagSlotB4(state, env, tagSlots, tagCounts);
  const chosenTag = (tagSlot && tagSlot.tag) || (state.b4TagMap ? Object.keys(state.b4TagMap)[0] : null) || turnFallbackTag(state);
  tagCounts[tagSlot.id] = (tagCounts[tagSlot.id] || 0) + 1;

  // Preview card BEFORE physical routine slot choice so gestureClass compatibility can be used
  const previewCard = D.pickLevelQuizCard(state, env, chosenTag);
  const tripBank = getTriplets(state, env);
  const nextRound = (state.lvlFrcCsRounds || 0) + 1;

  const locBefore = D.getItemLocations(state);
  const prop = b4Frc.goalPropId;
  const propLoc = prop ? locBefore[prop] : null;
  const clock = b4ClockSpec(state);
  const lekMoves = state.lvlB4LekMoves || 0;
  const inPursuit = !state.csFrcWon && state.frcPhase !== 'postWin';

  let planKind = 'routine', planSd = '', planLineA = '', planMoveItems = {}, planActionTag = chosenTag, planTargetId = null, planTargetKind = 'container', planUses = null, goalAction = 'none';
  let turnEntryLocations = null;
  let chosenActionId = null;

  if (inPursuit && prop && propLoc === frc && (state.lvlFrcCsRounds || 0) >= clock.targetRounds) {
    // G1 CONVERT
    planKind = 'goal_convert'; goalAction = 'convert';
    const propName = (D.levelObjects(state)[prop] || {}).name || prop;
    planSd = `${charName(state, frc)} sets to work with ${propName} in hand and finishes the task.`;
    const convLines = b4Frc.convertLines || [];
    planLineA = convLines.length ? convLines[(state.lvlB4LineCycle || 0) % convLines.length] : `This ${propName} earns me what I came for tonight.`;
    planActionTag = b4Frc.convertGoalTag || b4Frc.convertTag || chosenTag;
    planTargetId = frc; planTargetKind = 'character'; planUses = prop;
    planMoveItems = {};
    // prop stays with FRC; reward added after quiz on rate
  } else if (inPursuit && prop && propLoc && propLoc !== 'char_lek' && propLoc !== frc && (state.lvlFrcCsRounds || 0) >= clock.acquireAfterRounds) {
    // G2 ACQUIRE — clock: after half the prior level's rounds have elapsed (never from Lek)
    planKind = 'goal_acquire'; goalAction = 'acquire';
    const objs = D.levelObjects(state);
    const propName = (objs[prop] || {}).name || prop;
    const fromName = state.characters[propLoc] ? charName(state, propLoc) : containerName(L, propLoc);
    planSd = `${charName(state, frc)} takes ${propName} from ${fromName}.`;
    const acqLines = b4Frc.acquireLines || [];
    planLineA = acqLines.length ? acqLines[(state.lvlB4LineCycle || 0) % acqLines.length] : `I'll keep this ${propName.replace(/^the\s+/i, '')} for my own errand.`;
    planActionTag = b4Frc.acquireTag || chosenTag;
    planTargetId = propLoc; planTargetKind = state.characters[propLoc] ? 'character' : 'container';
    planUses = prop;
    planMoveItems = {};
    const nl = { ...locBefore, [prop]: frc };
    turnEntryLocations = nl; // applied in b4Patch immediately so scene matches beat-1 SD
  } else if (!inPursuit && state.csFrcWon && b4Frc.rewardId && propLoc !== null) {
    // G3 POST-WIN (reward gesture non-relocating, never gives reward away)
    const rewardLoc = locBefore[b4Frc.rewardId];
    if (rewardLoc === frc) {
      planKind = 'post_win'; goalAction = 'postWin';
      const rName = (D.levelObjects(state)[b4Frc.rewardId] || {}).name || 'prize';
      planSd = `${charName(state, frc)} keeps ${rName} close at hand while turning back to talk.`;
      const pw = b4Frc.postWinLines || [];
      planLineA = pw.length ? pw[(state.lvlB4PostWinCycle || 0) % pw.length] : `I'm glad to have won ${rName}.`;
      planActionTag = chosenTag; // post-win social gesture is not a goal pursuit -> due-vocab clutch stays engaged
      planTargetId = frc; planTargetKind = 'character'; planUses = b4Frc.rewardId;
      planMoveItems = {};
    }
  }

  if (planKind === 'routine') {
    goalAction = 'none';
    const trip = previewCard ? (tripBank.byKey[`${chosenTag}|${previewCard.id}`] || tripBank.byCard[previewCard.id]) : null;
    const gc = trip ? trip.gestureClass : null;
    const idemOk = (a) => {
      const l0 = locBefore[a.uses];
      if (!l0 || l0 === 'char_lek') return false;
      if (a.kind === 'place' && l0 === a.targetId) return false;
      return true;
    };
    const unused = pool.filter((a) => !usedActionIds.has(a.id) && idemOk(a));
    const tiers = [
      unused.filter((a) => a.tag === chosenTag && (!gc || a.gestureClass === gc)),
      unused.filter((a) => a.tag === chosenTag),
      unused.filter((a) => !gc || a.gestureClass === gc),
      unused,
    ];
    let candidates = tiers.find((t) => t.length) || [];
    if (!candidates.length) {
      // Pool exhausted after 24 routine turns: reuse least-recent slot with a DIFFERENT tag so clutch disengages cleanly
      candidates = pool.filter((a) => idemOk(a) && a.tag !== chosenTag);
      if (!candidates.length) candidates = pool.filter((a) => idemOk(a));
    }
    // Least-used prop tie-break so props vary (fix from decoupled narrative test)
    candidates = [...candidates].sort((a, b) => (propCounts[a.uses] || 0) - (propCounts[b.uses] || 0));
    const chosenAction = candidates[0] || pool[0];
    if (chosenAction) {
      const rp = b4RoutineActionPlan(chosenAction, L, state);
      if (rp) {
        planSd = rp.sdText; planMoveItems = rp.moveItems;
        // Fresh routine action chosen under due-vocab clutch -> its situation tag IS chosenTag (clutch engaged, single chip).
        // Pool-exhausted physical repeat keeps the repeated slot's own original tag so a mismatch shows 2 chips honestly.
        const wasFreshSlot = !usedActionIds.has(chosenAction.id);
        planActionTag = wasFreshSlot ? chosenTag : (rp.actionTag || chosenTag);
        planUses = chosenAction.uses; planTargetId = chosenAction.targetId; planTargetKind = chosenAction.targetKind;
        chosenActionId = chosenAction.id;
        propCounts[chosenAction.uses] = (propCounts[chosenAction.uses] || 0) + 1;
        const nl = { ...locBefore, ...planMoveItems };
        turnEntryLocations = nl; // apply beat-1 placement at turn entry for scene/SD consistency
      }
    }
    // routine lineA keyed by action id on L.b4LineA (stored map in bundle per level)
    const laMap = L.b4LineA || {};
    planLineA = (chosenActionId && laMap[chosenActionId]) || `I keep my hands busy with this while I think.`;
  }

  // Re-resolve preview card AFTER beat-1 location changes (locations don't affect SM-2 picker but keep exact state parity)
  let locPatch = {};
  let stateForPre = state;
  if (turnEntryLocations) {
    locPatch = D.syncLocationFields(state, turnEntryLocations);
    stateForPre = { ...state, ...locPatch };
  }
  const cardPre = D.pickLevelQuizCard(stateForPre, env, chosenTag) || previewCard;
  const triplet = cardPre
    ? (tripBank.byKey[`${chosenTag}|${cardPre.id}`] || tripBank.byCard[cardPre.id])
    : { tag: chosenTag, s1: 'One thing while we are here.', s2: 'Anyway, back to it.', anchorSpoken: '', gestureClass: 'handle_calmly' };
  const tripletTag = (triplet && triplet.tag) || chosenTag;

  const s1CharId = triplet.s1Who === 'other' ? (L.cast.find((c) => c !== frc) || frc) : frc;
  const s2CharId = triplet.s2Who === 'other' ? (L.cast.find((c) => c !== frc) || frc) : frc;

  const preBeats = [
    { type: 'sd', text: planSd },
    { type: 'line', speaker: frc, text: planLineA },
    { type: 'line', speaker: s1CharId, text: triplet.s1 },
    { type: 'sd', text: `${charName(state, frc)} says.` },
    { type: 'line', speaker: frc, text: triplet.anchorSpoken },
  ];

  const targetObjForTurn = planTargetId || frc;
  const tKind = state.characters && state.characters[targetObjForTurn] ? 'character' : 'container';
  const turn = {
    id: `b4vt_${nextRound}_${chosenTag}_${chosenActionId || planKind}`,
    slotIdx: (state.lvlTurnsTaken || 0),
    tag: chosenTag, // due-vocab tag drives quiz picking in onLevelCharTurnDone
    actionTag: planActionTag, // physical FRC action slot's tag
    speaker: frc,
    uses: planUses || b4Frc.goalPropId || null,
    target: { type: tKind, id: targetObjForTurn },
    moveItems: {}, // applied at turn entry already; rating only adds conversion reward
    b4TurnKind: planKind,
  };

  const b4Plan = {
    turnId: turn.id, tag: chosenTag, actionTag: planActionTag,
    previewCardId: cardPre ? cardPre.id : null,
    tripletTag, triplet: { ...triplet },
    frcGoalAction: goalAction, uses: turn.uses, lineA: planLineA, sdText: planSd,
    clockTarget: clock.targetRounds, clockAcquireAfter: clock.acquireAfterRounds,
    gestureClass: triplet ? triplet.gestureClass : 'handle_calmly',
    preTurnLocOfUses: planUses ? locBefore[planUses] : null,
  };

  const b4Patch = {
    ...locPatch,
    lvlB4TagCounts: tagCounts,
    lvlB4UsedActionIds: [...usedActionIds, ...(chosenActionId ? [chosenActionId] : [])],
    lvlB4PropUseCounts: propCounts,
    lvlFrcCsRounds: nextRound,
    lvlB4PreBeats: preBeats,
    lvlB4Plan: b4Plan,
    lvlB4LineCycle: (state.lvlB4LineCycle || 0) + (goalAction === 'convert' ? 1 : 0),
    lvlB4AcquireCycle: (state.lvlB4AcquireCycle || 0) + (goalAction === 'acquire' ? 1 : 0),
    lvlB4PostWinCycle: (state.lvlB4PostWinCycle || 0) + (goalAction === 'postWin' ? 1 : 0),
    ...(goalAction === 'acquire' ? { frcPropAcquiredAtLekMove: lekMoves, frcPropAcquiredAtFrcRound: nextRound } : {}),
  };
  return { turn, nextIndex: ((state.lvlTurnIndex || 0) % Math.max(1, tagSlots.length)) + 1, used: [...(state.lvlTurnsUsed || []), turn.id], b4Patch };
}

// --- Phase handlers for Beta 4 ---

export function b4OnCharTurnDone(state, env) {
  const turn = state.lvlCurrentTurn;
  const L = D.getLevel(state) || {};
  const plan = state.lvlB4Plan || {};
  let card = plan.previewCardId ? (state.cards || []).find((c) => c.id === plan.previewCardId) : null;
  // Ensure previewed card is still servable by real picker — on match use real pick to verify; if mismatch (e.g. state changed) use real pick and adjust triplet
  const realCard = D.pickLevelQuizCard(state, env, turn.tag);
  if (realCard) card = realCard;
  const tripBank = getTriplets(state, env);
  let triplet = plan.triplet;
  let tripletTag = plan.tripletTag || turn.tag;
  if (card && (!triplet || (plan.previewCardId !== card.id))) {
    // Rare fallback if real picker diverged — load triplet for actual served card (clutch handles tag mismatch via 2 chips)
    triplet = tripBank.byKey[`${turn.tag}|${card.id}`] || tripBank.byCard[card.id] || triplet;
    tripletTag = (triplet && triplet.tag) || turn.tag;
  }
  const actionTag = plan.actionTag || turn.actionTag || turn.tag;

  if (!card) {
    const post = computeFrcResultAfterQuiz(state, env, L, plan, null, null, null);
    return { ...post, toast: 'No cards to review — the story moves on.' };
  }

  const nameOfTag = (id) => (state.tagMeta && state.tagMeta[id] && state.tagMeta[id].name) || (state.b4TagMeta && state.b4TagMeta[id] && state.b4TagMeta[id].name) || id;
  const chips = actionTag === tripletTag
    ? [{ label: nameOfTag(actionTag), kind: 'match', tagId: actionTag }]
    : [{ label: nameOfTag(actionTag), kind: 'action', tagId: actionTag }, { label: nameOfTag(tripletTag), kind: 'triplet', tagId: tripletTag }];

  let toast;
  const counters = D.calculateCounters(state, env);
  if (counters.due > counters.new) {
    const tagVocab = new Set((state.tags || {})[turn.tag] || []);
    if (!tagVocab.has(card.vocabId)) {
      toast = `The backlog valve is open — ${counters.due} cards are due against ${counters.new} new, so the oldest due card comes first.`;
    }
  }

  return {
    lvlPhase: 'quiz',
    lvlTurnsTaken: (state.lvlTurnsTaken || 0) + 1,
    lvlQuizTag: tripletTag,
    vocabReviewCardId: card.id,
    showingAnswer: false,
    lastQuizCardIds: [card.id, ...(state.lastQuizCardIds || [])].slice(0, D.GLOBAL_QUIZ_COOLDOWN || 2),
    lvlB4Chips: chips,
    lvlB4TripletTag: tripletTag,
    lvlB4ActionTag: actionTag,
    lvlB4EffectiveTriplet: triplet,
    ...(toast ? { toast } : {}),
    // FRC goal reward patch merged only on result (after quiz) — nothing here mutates locations except already applied turn-entry
    ...(() => {
      // Store pending conversion info on state for post-quiz handler
      return {};
    })(),
  };
}

function computeFrcResultAfterQuiz(stateBeforeRate, env, L, plan, afterRateState, cardId, quality) {
  // Called with post-SM-2 state (or stateBeforeRate when no quiz). Apply reward if G1 conversion.
  const sBase = afterRateState || stateBeforeRate;
  const frc = L.frc;
  const b4Frc = L.b4Frc || {};
  const locBefore = D.getItemLocations(sBase);
  const locations = { ...locBefore };
  const extra = {};
  let frcGoalAction = plan.frcGoalAction || 'none';

  const postWinLines = b4Frc.postWinLines || [];
  const triplet = stateBeforeRate.lvlB4EffectiveTriplet || plan.triplet || {};
  const s2CharId = triplet.s2Who === 'other' ? (L.cast.find((c) => c !== frc) || frc) : frc;
  const beats = [];
  if (triplet.s2) beats.push({ type: 'line', speaker: s2CharId, text: triplet.s2 });

  if (frcGoalAction === 'convert' && !sBase.csFrcWon) {
    if (b4Frc.rewardId) locations[b4Frc.rewardId] = frc;
    // primary/goal prop stays with FRC (kept, never consumed)
    if (b4Frc.goalPropId) locations[b4Frc.goalPropId] = frc;
    extra.csFrcWon = true; extra.csFrcGoalGiven = true; extra.lvlFrcGoalGiven = true;
    extra.frcPhase = 'postWin'; extra.lvlFrcGoalRound = sBase.lvlFrcCsRounds || 0;
  }

  const syncPatch = D.syncLocationFields(sBase, locations);
  const locAfter = locations;

  // Simple outcome SD from real final positions + diff ground truth
  let outcomeSd = '';
  if (frcGoalAction === 'convert' && !stateBeforeRate.csFrcWon) {
    const rName = (D.levelObjects(sBase)[b4Frc.rewardId] || {}).name || 'reward';
    const propName = (D.levelObjects(sBase)[b4Frc.goalPropId] || {}).name || 'tool';
    outcomeSd = `${charName(sBase, frc)} finishes the task and keeps ${rName} and ${propName} safely at hand.`;
  } else if (frcGoalAction === 'acquire') {
    const propName = (D.levelObjects(sBase)[b4Frc.goalPropId] || {}).name || 'prop';
    outcomeSd = `${cap(propName)} is now in ${charName(sBase, frc)}'s keeping.`;
  } else {
    const action = { uses: plan.uses };
    // Only repeat position SD if position differs from pre-turn holder (beat 1 already narrated turn-entry placement).
    if (!plan.preTurnLocOfUses || plan.preTurnLocOfUses !== locAfter[plan.uses]) {
      outcomeSd = b4FinalOutcomeSd(action, L, sBase, locAfter);
    }
  }
  if (outcomeSd) beats.push({ type: 'sd', text: outcomeSd });

  // FRC outcome reflection line — routine reflections use lineA companion pool or a clean generic non-position-claiming line
  if (frcGoalAction !== 'convert') {
    const refl = planLineReflection(L, sBase, plan, frcGoalAction);
    if (refl) beats.push({ type: 'line', speaker: frc, text: refl });
  } else {
    const convLines = b4Frc.convertLines || [];
    const cl = convLines.length ? convLines[((sBase.lvlB4LineCycle || 1) - 1) % convLines.length] : null;
    // Conversion lineA already played pre-quiz — give a fresh post-win celebratory line from postWinLines index 0 without repeating adjacent:
    const pw = postWinLines.length ? postWinLines[0] : null;
    if (pw) beats.push({ type: 'line', speaker: frc, text: pw });
  }

  const plainText = beats.map((b) => (b.type === 'sd' ? b.text : `${charName(sBase, b.speaker)}: ${b.text}`)).join(' ');
  return {
    ...syncPatch,
    ...extra,
    lvlPhase: 'result',
    lvlResultSource: 'frc',
    lvlResult: { speaker: null, line: plainText, bubble: '', b4Beats: beats },
    lvlLastPowerUpAward: null,
  };
}

function planLineReflection(L, state, plan, frcGoalAction) {
  // Short non-position-claiming reflection lines keyed by gesture category — deterministic, pronoun-safe from GID
  if (frcGoalAction === 'acquire') return `That gives me what I needed for my own business tonight.`;
  if (frcGoalAction === 'postWin') return null; // postWin lineA already spoke about prize; avoid adjacent duplicate
  return `Now, where were we before that?`;
}

export function b4OnRateCard(state, env, cardId, quality) {
  const base = D.onRateCardBase(state, env, cardId, quality);
  const afterSm2 = { ...state, ...base };
  const L = D.getLevel(state) || {};
  const post = computeFrcResultAfterQuiz(state, env, L, state.lvlB4Plan || {}, afterSm2, cardId, quality);
  return {
    ...base,
    ...post,
    lvlQuizTag: null,
    vocabReviewCardId: null,
    showingAnswer: false,
    lvlB4Chips: null,
  };
}

// Initial state fields for a Beta 4 level start
export function b4InitialFields(state, L) {
  const curFrcRounds = Number(state.lvlFrcCsRounds || 0);
  const prevSaved = Number(state.b4LastLevelRounds || 0);
  const priorRounds = curFrcRounds > 0 ? curFrcRounds : (prevSaved > 0 ? prevSaved : 0);
  const targetRounds = priorRounds > 0 ? Math.max(B4_MIN_CLOCK_ROUNDS, Math.round(priorRounds)) : B4_DEFAULT_CLOCK_ROUNDS;
  return {
    b4LastLevelRounds: priorRounds > 0 ? priorRounds : null,
    lvlB4ClockTarget: targetRounds,
    frcPropAcquiredAtFrcRound: null,
    lvlB4LevelId: L ? L.id : null,
    lvlB4UsedActionIds: [],
    lvlB4TagCounts: {},
    lvlB4PropUseCounts: {},
    lvlB4LekMoves: 0,
    lvlFrcCsRounds: 0,
    frcPropAcquiredAtLekMove: null,
    frcPhase: 'pursuit',
    csFrcWon: false,
    csFrcGoalGiven: false,
    lvlB4PreBeats: null,
    lvlB4Plan: null,
    lvlB4Chips: null,
    lvlB4TripletTag: null,
    lvlB4ActionTag: null,
    lvlB4LineCycle: 0,
    lvlB4AcquireCycle: 0,
    lvlB4PostWinCycle: 0,
  };
}

// --- Lek choices: EXACT b3v3 outcome matrix (clues ONLY on pass+wrong pair; NEVER on fail) + 3-way moral outcomes ---
export function b4OnChooseAction(state, env, choiceIndex, usePowerUp = false) {
  const scene = state.lvlSelectedScene;
  const item = state.lvlSelectedItem;
  const L = D.getLevel(state) || {};
  const chars = state.characters || {};
  const stages = ((L.quest && L.quest.stages) || []);
  const stageIdx = state.lvlQuestStage || 0;
  const stage = stages[stageIdx] || null;
  const stanceIdx = (choiceIndex === 0 || choiceIndex === 1 || choiceIndex === 2) ? choiceIndex : 0;
  const stanceKey = B4_STANCE_COUNTER_KEYS[stanceIdx]; // give, keep, work for power-up economy
  const lekStanceName = ['give', 'keep', 'work'][stanceIdx];
  const lekStances = { ...(state.lekStances || {}), [lekStanceName]: ((state.lekStances || {})[lekStanceName] || 0) + 1 };

  const puCounts = { give: 0, keep: 0, work: 0, ...(state.lekPowerUps || {}) };
  if (usePowerUp && (puCounts[stanceKey] || 0) < 1) return {};
  if (usePowerUp) puCounts[stanceKey] -= 1;
  const questCounts = { give: 0, keep: 0, work: 0, ...(state.lvlQuestStanceCounts || {}) };
  questCounts[stanceKey] += 1;

  const upd = {
    lvlSelectedScene: null, lvlSelectedItem: null, lekStances,
    lekPowerUps: puCounts, lvlQuestStanceCounts: questCounts,
    lvlLastPowerUpAward: null,
    lvlB4LekMoves: (state.lvlB4LekMoves || 0) + 1,
  };
  if (!stage) {
    return { ...upd, lvlPhase: 'result', lvlResult: { speaker: null, line: 'The quest is settled; only the rounds remain.', bubble: '' }, lvlResultSource: 'lek' };
  }

  const objs = D.levelObjects(state);
  const info = D.beta2ActionInfo(state, scene, item); // UNCHANGED difficulties & penalty math from Beta 3
  const baseDifficulty = info.difficulties[stanceIdx] != null ? info.difficulties[stanceIdx] : info.base;
  const difficulty = usePowerUp ? baseDifficulty - 1 : baseDifficulty;
  const draw = env.beta2Gauss ? env.beta2Gauss() : D.gaussDraw((env && env.beta2Rng) || Math.random);
  const success = draw > D.NSD * (difficulty - 5);
  const match = item === stage.item && scene === stage.target; // exact medium target (container or person row id)

  const usedItemName = (objs[item] || {}).name || 'that item';
  const ctn = D.containerRecord(state, scene);
  const usedTargetName = chars[scene] ? charName(state, scene) : ((ctn && ctn.name) || 'that spot');
  const prep = chars[scene] ? 'on' : 'toward';

  if (!success) {
    // USER SPEC: failed skill check -> EXPLICIT FAILURE, NEVER a clue (identical to b3v3 Beta 3)
    const failCount = (state.lvlFailCount || 0) + 1;
    if (info.penaltyIds && info.penaltyIds.length) {
      const holderName = chars[scene] ? charName(state, scene) : (ctn ? ctn.name : 'the soi');
      const frcWho = L.frc && chars[L.frc] ? chars[L.frc].name : 'the other player';
      const penRec = objs[info.penaltyIds[0]] || {};
      const tpl = penRec.penaltyLine || `${penRec.name ? cap(penRec.name) : 'The distracting thing'} is with {holder} tonight, and working around it runs 1 point harder while it sits there — never impossible.`;
      const failLine = `The attempt fails — nothing comes of trying ${usedItemName} ${prep} ${usedTargetName}. ` + tpl.replace(/\{holder\}/g, holderName).replace(/\{frc\}/g, frcWho);
      return { ...upd, lvlFailCount: failCount, lvlPhase: 'result', lvlResult: { speaker: null, line: failLine, bubble: '' }, lvlResultSource: 'lek' };
    }
    const failLines = [
      `The attempt fails — trying ${usedItemName} ${prep} ${usedTargetName} comes to nothing. Lek gets no further with it.`,
      `Nothing lands. Lek's try with ${usedItemName} ${prep} ${usedTargetName} fizzles out and the night leaves things exactly as they were.`,
      `The action fails to take. ${cap(usedItemName)} ${prep} ${usedTargetName} produces nothing but a pause in the soi.`,
    ];
    return { ...upd, lvlFailCount: failCount, lvlPhase: 'result', lvlResult: { speaker: null, line: failLines[(state.lvlFailCount || 0) % failLines.length], bubble: '' }, lvlResultSource: 'lek' };
  }

  if (!match) {
    // ROLL PASS + WRONG PAIR -> exact b3v3 clue tier min(lvlStageAttempts, 1) + spoken opener naming ACTUAL pair tried
    const n = state.lvlStageAttempts || 0;
    const tier = Math.min(n, 1);
    const body = (stage.clues || [])[tier] || stage.objective || '';
    const spokenTgt = (scene === stage.speaker && chars[scene]) ? 'me' : usedTargetName;
    const openers = [
      `Trying ${usedItemName} ${prep} ${spokenTgt} doesn't do it.`,
      `No, trying ${usedItemName} ${prep} ${spokenTgt} gets us nowhere.`,
      `Trying ${usedItemName} ${prep} ${spokenTgt} falls flat.`,
    ];
    const clueLine = `${openers[n % openers.length]} ${body}`.trim();
    const clues = [...(state.lvlQuestClues || [])];
    if (!clues.includes(clueLine)) clues.push(clueLine);
    const clueSpeaker = stage.speaker && chars[stage.speaker] ? stage.speaker : (chars[scene] ? scene : (L.frc || null));
    return {
      ...upd, lvlStageAttempts: n + 1, lvlQuestClues: clues, lvlPhase: 'result',
      lvlResult: { speaker: clueSpeaker, line: clueLine, bubble: '' }, lvlResultSource: 'lek',
    };
  }

  // ROLL PASS + RIGHT PAIR -> apply moral stance physical effect + 3-way stance outcome + Beta 3 power-up logic
  const locBefore = D.getItemLocations(state);
  const locations = { ...locBefore };
  const movesTool = stanceIdx === 0 || stanceIdx === 1; // A give/arrange and B lend/drop transfer physical tool to target; C keeps
  if (movesTool) locations[item] = scene;
  // Ensure no quest tool of a FUTURE stage is accidentally displaced (tools are distinct so only current item moves)
  const labels = b4SimpleActionLabels(usedItemName, usedTargetName, chars[scene] ? 'character' : 'container');
  const outcomeTemplates = (L.b4Outcomes && L.b4Outcomes[stageIdx]) || [];
  let tpl = outcomeTemplates[stanceIdx] || '';
  let outcomeText = String(tpl || '').replace(/\{obj\}/g, usedItemName).replace(/\{target\}/g, usedTargetName);
  if (!outcomeText) {
    outcomeText = labels[stanceIdx].movesItem ? `Lek gives ${usedItemName} over to ${usedTargetName}.` : `Lek keeps hold of ${usedItemName} while talking with ${usedTargetName}.`;
  }
  const syncPatch = D.syncLocationFields(state, locations);
  const diffLines = diffPositionLines(locBefore, locations, L, state);
  // Outcome SD = moral template prose + factual position diff (both italic SD in result beats — zero contradiction by construction)
  const outcomeSdFull = outcomeText.endsWith('.') ? outcomeText : `${outcomeText}.`;
  const resultBeats = [{ type: 'sd', text: outcomeSdFull }, ...diffLines.map((d) => ({ type: 'sd', text: d }))];
  // Spoken closing beat from stage speaker or Lek? Keep clean concise — add Lek short reflection per stance attitude (first-person, no gender pronouns):
  const lekLines = [
    `Glad that's settled — now on to what matters.`,
    `Fair enough — we help each other, and I know where I stand.`,
    `I'm not parting with what I carry — glad we talked it through.`,
  ];
  // Only attach Lek spoken line on non-final links so finale stays clean
  const isFinalLink = stageIdx === stages.length - 1;
  if (!isFinalLink) resultBeats.push({ type: 'line', speaker: 'char_lek', text: lekLines[stanceIdx] });

  let nextStagePatch = {
    ...upd, ...syncPatch,
    lvlQuestStage: stageIdx + 1, lvlStageAttempts: 0, lvlSceneHidden: state.lvlSceneHidden || [], lvlSceneAdded: state.lvlSceneAdded || [],
    lvlQuestClues: state.lvlQuestClues || [], // keep clues list as accumulated across links? Reset on stage advance? Beta 3 keeps lvlQuestClues? Check completeCurrentStage: keeps clues array unchanged (doesn't reset lvlQuestClues). Keep.
    lekKeepsakes: state.lekKeepsakes || [],
    lvlPhase: 'result',
    lvlResult: { speaker: null, line: outcomeSdFull + (diffLines.length ? ' ' + diffLines.join(' ') : ''), bubble: '', b4Beats: resultBeats },
    lvlResultSource: 'lek',
    lvlLastPowerUpAward: null,
  };

  if (isFinalLink && !state.lvlPowerUpAwarded) {
    // Exact Beta 3 most-used stance power-up award
    let bestStance = 'give';
    for (const k of ['give', 'keep', 'work']) {
      if ((questCounts[k] || 0) > (questCounts[bestStance] || 0)) bestStance = k;
    }
    const def = D.POWER_UP_BY_STANCE[bestStance];
    const n = D.drawPowerUpCount(env.beta2PowerUpRng || Math.random);
    const nextPu = { ...puCounts, [bestStance]: (puCounts[bestStance] || 0) + n };
    const award = { stance: bestStance, objectId: def.id, name: def.name, count: n, label: D.formatPowerUpLabel(def, n) };
    nextStagePatch = { ...nextStagePatch, lekPowerUps: nextPu, lvlPowerUpAwarded: true, lvlLastPowerUpAward: award };
  }
  return nextStagePatch;
}

// On tap next scenario / leave helpers for Beta 4 tags restore
export function b4TagRestorePatch(state) {
  if (state.b4DefaultTags) return { tags: state.b4DefaultTags, tagMeta: state.b4DefaultTagMeta || state.tagMeta };
  return {};
}

// --- Episode selection & door start for Beta 4 (Beta 4 episodes isolated from Beta 3's episodes) ---
function b4EpisodesList(state, env) {
  return state.b4Episodes || (env && env.content && env.content.b4Episodes) || [];
}
function pickNextB4Episode(state, env) {
  const eps = b4EpisodesList(state, env);
  if (!eps.length) return { nextEp: null, nextIdx: 0 };
  const playedToday = D.getEpisodesPlayedToday(state, env) || [];
  const lastIdx = Number.isInteger(state.lvlB4LastStartIndex) ? state.lvlB4LastStartIndex : -1;
  // Prefer cycling forward through all 140 levels, skipping ones already played today when alternatives exist
  for (let step = 1; step <= eps.length; step++) {
    const idx = (((lastIdx + step) % eps.length) + eps.length) % eps.length;
    if (!playedToday.includes(eps[idx].id)) return { nextEp: eps[idx], nextIdx: idx };
  }
  const idx = (((lastIdx + 1) % eps.length) + eps.length) % eps.length;
  return { nextEp: eps[idx], nextIdx: idx };
}

export function b4PrepareStateForStart(state, env, nextEp) {
  const envC = (env && env.content) || {};
  const tagMap = envC.b4TagMap || state.b4TagMap || {};
  const tagMetaMap = envC.b4TagMeta || state.b4TagMetaMap || {};
  const defaultTags = state.b4DefaultTags || state.tags || envC.tags || {};
  const defaultTagMeta = state.b4DefaultTagMeta || state.tagMeta || envC.tagMeta || {};
  return {
    ...state,
    betaVersion: 4,
    b4Levels: state.b4Levels || envC.b4Levels || {},
    b4Episodes: state.b4Episodes || b4EpisodesList(state, env),
    b4TripletsByKey: state.b4TripletsByKey || envC.b4TripletsByKey || {},
    b4TripletsByCard: state.b4TripletsByCard || envC.b4TripletsByCard || {},
    lvlB4LevelId: nextEp ? nextEp.level : state.lvlB4LevelId,
    b4TagMap: tagMap,
    b4TagMetaMap: tagMetaMap,
    b4DefaultTags: defaultTags,
    b4DefaultTagMeta: defaultTagMeta,
    tags: { ...defaultTags, ...tagMap },
    tagMeta: { ...defaultTagMeta, ...tagMetaMap },
  };
}

export function b4StartEpisodeHandler(state, env) {
  const { nextEp, nextIdx } = pickNextB4Episode(state, env);
  if (!nextEp) return { currentView: 'welcome', betaVersion: 4, debugMessage: 'Beta 4 content not loaded yet' };
  const sIn = b4PrepareStateForStart(state, env, nextEp);
  return {
    ...D.startLevelState(sIn, nextEp),
    betaVersion: 4,
    lvlB4LevelId: nextEp.level,
    lvlB4LastStartIndex: nextIdx,
    b4Levels: sIn.b4Levels,
    b4Episodes: sIn.b4Episodes,
    b4TripletsByKey: sIn.b4TripletsByKey,
    b4TripletsByCard: sIn.b4TripletsByCard,
    b4TagMap: sIn.b4TagMap,
    b4TagMetaMap: sIn.b4TagMetaMap,
    b4DefaultTags: sIn.b4DefaultTags,
    b4DefaultTagMeta: sIn.b4DefaultTagMeta,
    tags: sIn.tags,
    tagMeta: sIn.tagMeta,
    vocabReviewCardId: null,
  };
}

export function b4OnTapNextScenario(state, env) {
  const base = HandlersRefLeave(state, env, true);
  const merged = { ...state, ...base };
  return b4StartEpisodeHandler(merged, env);
}
function HandlersRefLeave(state, env, stamp) {
  const L = D.getLevel(state);
  const stages = ((L && L.quest) || {}).stages || [];
  const complete = stages.length > 0 && (state.lvlQuestStage || 0) >= stages.length;
  const episodePlays = { ...(state.episodePlays || {}) };
  if (state.currentEpisodeId) episodePlays[state.currentEpisodeId] = (episodePlays[state.currentEpisodeId] || 0) + 1;
  let episodesPlayedToday = D.getEpisodesPlayedToday(state, env) || [];
  if (state.currentEpisodeId && (stamp || complete) && !episodesPlayedToday.includes(state.currentEpisodeId)) {
    episodesPlayedToday = [...episodesPlayedToday, state.currentEpisodeId];
  }
  return {
    episodePlays, episodesPlayedToday, episodesPlayedTodayDay: D.getEffectiveDay(env, state.dateshift || 0),
    lvlPhase: null, lvlCurrentTurn: null, lvlResult: null,
  };
}
