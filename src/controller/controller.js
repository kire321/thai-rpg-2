// controller.js - Plain JavaScript, no compilation needed
import { initB4, b4ChooseTurn, b4GetLevelChoices, b4LogbookProps, b4OnCharTurnDone, b4OnRateCard, b4OnChooseAction, b4InitialFields, b4StartEpisodeHandler, b4OnTapNextScenario, b4TagRestorePatch } from './beta4.js';
// Business logic for Thai RPG PWA with SM-2 Spaced Repetition

// =====================
// SM-2 Algorithm Helpers
// =====================

// SM-2 spaced repetition with quality-dependent intervals for ALL repetition levels.
// quality: 1=again, 3=hard, 4=good, 5=easy
// The standard SM-2 gives interval=1 for rep=0 and interval=6 for rep=1 regardless
// of quality. We scale those base intervals by a quality factor so hard/good/easy
// always produce different schedules.
function sm2Schedule(quality, repetitions, interval, ef) {
  let newInterval, newRepetitions, newEF;

  if (quality < 3) {
    newRepetitions = 0;
    newInterval = 1;
    newEF = ef;
  } else {
    newRepetitions = repetitions + 1;
    // Quality scale factor: hard(3)=0.8, good(4)=1.0, easy(5)=1.2
    const qualityScale = 1 + (quality - 4) * 0.2;
    if (repetitions === 0) {
      // First success on a new/again card: hard=1d, good=1d, easy=2d
      newInterval = Math.max(1, Math.ceil(1 * qualityScale));
    } else if (repetitions === 1) {
      newInterval = Math.max(1, Math.ceil(6 * qualityScale));
    } else {
      newInterval = Math.max(1, Math.ceil(interval * ef * qualityScale));
    }
    newEF = ef + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02));
    if (newEF < 1.3) newEF = 1.3;
  }
  return { interval: newInterval, repetitions: newRepetitions, ef: newEF };
}

function getEffectiveDay(env, dateshift) {
  return env.time.getDaysSinceEpoch() + (dateshift || 0);
}

// LOCAL-calendar day index: flips at LOCAL midnight, not UTC midnight.
// The production env used Math.floor(Date.now() / 86400000), which flips at
// 00:00 UTC; east of Greenwich (e.g. Thailand, UTC+7) the local morning
// 00:00–07:00 still counted as YESTERDAY — opening the app then showed
// yesterday's header counts (interval-1 cards not due yet, new-card
// allowance not reset, yesterday's episodes still excluded). Pure and
// injectable so user-journey tests can pin an instant and a timezone
// offset (Date.getTimezoneOffset() minutes, +west). For zones with DST the
// per-call offset keeps the flip anchored to local midnight; Thailand has
// no DST, so this is exact for the app's audience.
function daysSinceEpochLocal(nowMs = Date.now(), timezoneOffsetMinutes = new Date().getTimezoneOffset()) {
  return Math.floor((nowMs - timezoneOffsetMinutes * 60000) / 86400000);
}

function getDueDate(stats) {
  if (!stats) return null;
  if (stats.failedToday) return stats.lastReviewed;
  if (stats.repetitions === 0 && !stats.lastReviewed) return null;
  return (stats.lastReviewed || 0) + (stats.interval || 0);
}

// episodesPlayedToday is only meaningful for the day it was recorded.
// Read-side day check (same pattern as newCardsRatedToday): on a new day —
// or for legacy/exported states with no day stamp — the list is stale and
// must NOT keep excluding episodes. Writers stamp episodesPlayedTodayDay
// whenever they append, so the list self-heals on the first write of a day.
function getEpisodesPlayedToday(state, env) {
  const today = getEffectiveDay(env, state.dateshift || 0);
  if (state.episodesPlayedTodayDay === undefined || state.episodesPlayedTodayDay !== today) {
    return [];
  }
  return state.episodesPlayedToday || [];
}

function isCardDue(stats, day, isInAgainQueue) {
  if (isInAgainQueue) return true;
  if (!stats) return true;
  if (stats.failedToday) return true;
  if (stats.repetitions === 0 && !stats.lastReviewed) return true;
  const dueDate = getDueDate(stats);
  if (dueDate === null) return true;
  return dueDate <= day;
}

// REMOVED: isFirstAttemptedToday heuristic was wrong — it used repetitions <= 1
// which incorrectly classified due cards (rated "again" then "good") as "new".
//
// REPLACED BY: explicit newCardsRatedToday counter in state, incremented in
// onRateCard when a card has lastReviewed === null (truly new, never seen).

function isThaiText(text) {
  if (!text) return false;
  return /[\u0E00-\u0E7F]/.test(text);
}

function getSchedulePreview(cardStats, againDelay) {
  const stats = cardStats || { repetitions: 0, interval: 0, ef: 2.5 };
  const againResult = sm2Schedule(1, stats.repetitions, stats.interval, stats.ef);
  const hardResult = sm2Schedule(3, stats.repetitions, stats.interval, stats.ef);
  const goodResult = sm2Schedule(4, stats.repetitions, stats.interval, stats.ef);
  const easyResult = sm2Schedule(5, stats.repetitions, stats.interval, stats.ef);
  const isDelay = againDelay !== null && againDelay !== undefined;
  return { 
    again: isDelay ? againDelay : againResult.interval, 
    againIsDelay: isDelay,
    hard: hardResult.interval, 
    good: goodResult.interval, 
    easy: easyResult.interval 
  };
}

// =====================
// Content & Card Helpers
// =====================

function shuffleArray(array) {
  const shuffled = [...array];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

function generateCards(vocabItems) {
  if (!vocabItems || !Array.isArray(vocabItems)) return [];
  const cards = [];
  for (const item of vocabItems) {
    cards.push({ id: `card-${item.id}-eng-thai`, vocabId: item.id, direction: 'eng-thai', front: item.english, back: item.thai, phonetics: item.phonetics });
    cards.push({ id: `card-${item.id}-thai-eng`, vocabId: item.id, direction: 'thai-eng', front: item.thai, back: item.english, phonetics: item.phonetics });
  }
  return shuffleArray(cards);
}

function mergeStats(oldStats, newCards) {
  if (!oldStats) return {};
  const newStats = {};
  for (const card of newCards) {
    if (oldStats[card.id]) newStats[card.id] = { ...oldStats[card.id] };
  }
  return newStats;
}

function getCardStats(card, allStats) {
  if (!card || !allStats) return null;
  if (allStats[card.id]) return allStats[card.id];
  if (allStats[card.vocabId]) return allStats[card.vocabId];
  return null;
}

// =====================
// Episode Helpers
// =====================

function getCurrentEpisode(state) {
  if (!state.episodes) return null;
  return state.episodes.find(e => e.id === state.currentEpisodeId) || null;
}

// How many virtual acts does a logical act produce?
// Flat acts → 1. Segmented acts → one per tag segment.
function getVirtualActCount(act) {
  if (!act || !act.segments || !Array.isArray(act.segments)) return 1;
  const tagCount = act.segments.filter(s => s.type === 'tag' && s.tag).length;
  return tagCount > 0 ? tagCount : 1;
}

// Total virtual acts across all logical acts in an episode.
function getTotalVirtualActs(episode) {
  if (!episode || !episode.acts) return 0;
  return episode.acts.reduce((sum, act) => sum + getVirtualActCount(act), 0);
}

// Compute the vIndex-th virtual act from a segmented logical act.
// For flat acts, returns the act itself (vIndex must be 0).
function getVirtualAct(act, vIndex) {
  if (!act) return null;
  // Flat act (old format)
  if (!act.segments || !Array.isArray(act.segments)) {
    return vIndex === 0 ? act : null;
  }

  const tagSegs = act.segments.filter(s => s.type === 'tag' && s.tag);
  if (vIndex >= tagSegs.length) return null;

  const thisTag = tagSegs[vIndex];
  const thisIdx = act.segments.indexOf(thisTag);
  const prevIdx = vIndex > 0 ? act.segments.indexOf(tagSegs[vIndex - 1]) : -1;

  // lines_before: narrative segments between previous tag (or start) and this tag
  const linesBefore = [];
  for (let i = prevIdx + 1; i < thisIdx; i++) {
    const seg = act.segments[i];
    if (seg.type === 'narrative' && Array.isArray(seg.lines)) {
      linesBefore.push(...seg.lines.map(normalizeLine));
    }
  }

  const isLastVirtual = vIndex === tagSegs.length - 1;

  // lines_after: ONLY the last virtual act carries the trailing narrative.
  // Narrative between this tag and the NEXT tag is the next virtual act's
  // lines_before — giving it to this act as lines_after too would show it
  // TWICE (bug: "the three lines repeat before the second vocab review").
  const linesAfter = [];
  if (isLastVirtual) {
    for (let i = thisIdx + 1; i < act.segments.length; i++) {
      const seg = act.segments[i];
      if (seg.type === 'narrative' && Array.isArray(seg.lines)) {
        linesAfter.push(...seg.lines.map(normalizeLine));
      }
    }
  }

  return {
    ...act,
    lines_before: linesBefore,
    tag: thisTag.tag,
    lines_after: linesAfter,
    decision: isLastVirtual ? act.decision : undefined,
  };
}

// Get the virtual act at a global virtual index within an episode.
function getActAtIndex(episode, globalVIndex) {
  if (!episode || !episode.acts) return null;
  let remaining = globalVIndex;
  for (const act of episode.acts) {
    const count = getVirtualActCount(act);
    if (remaining < count) {
      return getVirtualAct(act, remaining);
    }
    remaining -= count;
  }
  return null;
}

function getCurrentAct(state) {
  const episode = getCurrentEpisode(state);
  if (!episode) return null;
  return getActAtIndex(episode, state.currentActIndex || 0);
}

// Support acts with multiple tags (act.tags: string[]) or single tag (act.tag: string).
// Returns an array of tag strings in both cases. Backward-compatible with old data.
function getActTags(act) {
  if (!act) return [];
  if (Array.isArray(act.tags)) return act.tags;
  if (act.tag) return [act.tag];
  // Extract tags from segmented acts (new CMS format)
  if (act.segments && Array.isArray(act.segments)) {
    return act.segments
      .filter(s => s.type === 'tag' && s.tag)
      .map(s => s.tag);
  }
  return [];
}

// CMS data quality: some episodes have dialogue="[None]" with the real
// text in the 'line' field, and character="char_bandit" with the real
// character in the 'char' field. Normalize to the correct format.
function normalizeLine(line) {
  if (!line) return line;
  const updates = {};
  // Fix dialogue: if "[None]" or empty, use 'line' field
  if ((line.dialogue === '[None]' || line.dialogue === 'None' || line.dialogue === '') && line.line && line.line !== 'MISSING') {
    updates.dialogue = line.line;
  }
  // Fix character: if 'char' exists and differs from 'character', prefer 'char'
  // (CMS bug: some episodes have character="char_bandit" for all lines)
  if (line.char && line.character && line.char !== line.character) {
    updates.character = line.char;
  }
  return Object.keys(updates).length > 0 ? { ...line, ...updates } : line;
}

function getCurrentLine(state) {
  const act = getCurrentAct(state);
  if (!act) return null;
  const phase = state.actPhase || 'lines_before';
  const index = state.currentLineIndex || 0;
  
  let line = null;
  if (phase === 'lines_before') {
    if (index < act.lines_before.length) line = act.lines_before[index];
  }
  if (phase === 'lines_after') {
    if (index < act.lines_after.length) line = act.lines_after[index];
  }
  if (phase === 'choice') {
    line = act.decision.line || null;
  }
  if (phase === 'outcome') {
    // Legacy states (exported before the outcome-object fix) may hold a
    // bare string — wrap it so LineCard always receives a line object.
    line = typeof state.outcomeLine === 'string'
      ? { dialogue: state.outcomeLine }
      : (state.outcomeLine || null);
  }
  
  // Normalize CMS data quality issues before returning
  return normalizeLine(line);
}

function getCurrentCharacter(state) {
  const line = getCurrentLine(state);
  if (!line || !line.character) return null;
  return (state.characters || {})[line.character] || null;
}

function getCurrentPlace(state) {
  const line = getCurrentLine(state);
  if (!line || !line.place) return null;
  return (state.places || {})[line.place] || null;
}

// Calculate a card's effective due date (lower = more overdue).
// Cards in the againQueue are always the most overdue.
function getCardDueDate(card, stats, againQueue) {
  if (againQueue.includes(card.id)) return -Infinity; // Most urgent
  const s = getCardStats(card, stats);
  if (!s || !s.lastReviewed) return 0; // New cards: due at epoch
  return s.lastReviewed + (s.interval || 0);
}

// Count due cards (reviewed at least once + again/overdue) across all acts of an episode.
// Shares the due-date logic with isCardDue and getCardDueDate — unified code path.
const dueCountMemo = new Map();
function countDueCardsInEpisode(episode, state, env) {
  const allCards = state.cards || [];
  const allStats = state.cardStats || {};
  const againQueue = state.againQueue || [];
  const today = getEffectiveDay(env, state.dateshift || 0);
  const tags = state.tags || {};
  const levelsMap = (state && state.levels) || null;

  const memoKey = episode && (episode.id || episode.level) ? String(episode.id || episode.level) : episode;
  const entry = dueCountMemo.get(memoKey);
  if (entry && entry.ep === episode && entry.cards === allCards && entry.cardStats === allStats &&
      entry.againQueue === againQueue && entry.tags === tags &&
      entry.levels === levelsMap && entry.today === today) {
    return entry.due;
  }

  // Union of vocabulary ids across acts / turn tags, collected once.
  // Semantically identical to the old per-act loop with seenCardIds dedup.
  const vocabSet = new Set();
  let lvlTags = null;
  if (episode.level && typeof episode.level === 'string') {
    const lvl = levelsMap ? levelsMap[episode.level] : null;
    if (lvl && Array.isArray(lvl.turns)) {
      lvlTags = lvl.turns.map((t) => t.tag).filter(Boolean);
    }
  }
  if (lvlTags) {
    for (const tag of lvlTags) {
      const vids = tags[tag];
      if (vids) for (const vid of vids) vocabSet.add(vid);
    }
  } else {
    for (const act of (episode.acts || [])) {
      for (const tag of getActTags(act)) {
        const vids = tags[tag];
        if (vids) for (const vid of vids) vocabSet.add(vid);
      }
    }
  }
  const againSet = new Set(againQueue);
  let dueCount = 0;
  for (const card of allCards) {
    if (!vocabSet.has(card.vocabId)) continue;
    const st = getCardStats(card, allStats);
    if (st && st.lastReviewed !== null) {
      if (againSet.has(card.id) || st.failedToday) {
        dueCount++;
      } else if (st.lastReviewed + (st.interval || 0) <= today) {
        dueCount++;
      }
    }
  }
  if (dueCountMemo.size > 512) dueCountMemo.clear();
  dueCountMemo.set(memoKey, { ep: episode, cards: allCards, cardStats: allStats, againQueue, tags, levels: levelsMap, today, due: dueCount });
  return dueCount;
}

// D3: hypothetical stubs are selection fodder, not startable content. If
// selection lands on one, redirect to the written level (the demo ships one
// real level among 170 simulated ones).
function resolveStartableEpisode(state, env) {
  const ep = getNextEpisode(state, env);
  if (ep && ep.stub) {
    return state.episodes.find((e) => e.level) || ep;
  }
  return ep;
}

// D3 backlog item 1: the CMS GUI folded into the settings drawer as a content
// browser. Read-only mirror of the bundled universe — characters, places,
// vocab (+ the situation tags each word belongs to), tags, levels, and the
// level's objects. Built fresh in getProps; the demo universe is small.
//
// D4 (backlog item 1 cont.): the browser is now the WRITER'S VIEW used to
// plan bulk level writing. Beyond the flat universe it ships (a) levelDetail
// — the full script of each written level: opening, every turn with its
// dialogue/stage directions/result, choice sets, outcome rules, fallback
// tiers, finale, inventories, and the flag graph — and (b) links — a
// cross-reference graph so any entity can be traced to everything that
// mentions it (and back).
let contentBrowserMemo = null;
function buildContentBrowser(state) {
  const tagMeta = state.tagMeta || {};
  const tags = state.tags || {};
  const vocabItems = state.vocabItems || [];
  const charsRef = state.characters || {};
  const placesRef = state.places || {};
  const levelsRef = state.levels || null;
  const epsRef = state.episodes || [];
  const currentView = state.currentView || 'welcome';
  const curLevel = getLevel(state);
  const currentLevelId = (curLevel && curLevel.id && !['welcome', 'home'].includes(currentView)) ? curLevel.id : null;
  const decorate = (p) => ({
    ...p,
    open: !!state.showContentBrowser,
    currentLevelId,
    currentLevel: currentLevelId ? (p.levelDetails || []).find((d) => d && d.id === currentLevelId) || null : null,
  });
  if (contentBrowserMemo &&
      contentBrowserMemo.levels === levelsRef &&
      contentBrowserMemo.episodes === epsRef &&
      contentBrowserMemo.tags === tags &&
      contentBrowserMemo.tagMeta === tagMeta &&
      contentBrowserMemo.vocabItems === vocabItems &&
      contentBrowserMemo.characters === charsRef &&
      contentBrowserMemo.places === placesRef) {
    return decorate(contentBrowserMemo.payload);
  }
  const vocabById = Object.fromEntries(vocabItems.map((v) => [v.id, v]));
  const vocabTags = {}; // vocabId -> [tag names]
  const vocabTagIds = {}; // vocabId -> [tag ids]
  for (const [tagId, vocabIds] of Object.entries(tags)) {
    const name = (tagMeta[tagId] || {}).name || tagId;
    for (const vid of vocabIds) {
      (vocabTags[vid] = vocabTags[vid] || []).push(name);
      (vocabTagIds[vid] = vocabTagIds[vid] || []).push(tagId);
    }
  }
  const episodes = state.episodes || [];
  const L = getLevel(state);
  // D5: the writer's view details EVERY bundled level (episode order), with
  // the current level first for backward compatibility.
  const levelsMap = state.levels || (L && L.id ? { [L.id]: L } : {});
  const objects = {};
  for (const lvl of Object.values(levelsMap)) Object.assign(objects, lvl.objects || {});
  if (L && L.objects) Object.assign(objects, L.objects);
  const orderedIds = [];
  for (const e of episodes) {
    const ref = typeof e.level === 'string' ? e.level : (e.level && e.id) || null;
    if (ref && levelsMap[ref] && !orderedIds.includes(ref)) orderedIds.push(ref);
  }
  for (const id of Object.keys(levelsMap)) if (!orderedIds.includes(id)) orderedIds.push(id);
  const levelDetails = orderedIds.map((id) => buildLevelDetail(state, levelsMap[id]));
  const levelDetail = levelDetails[0] || null;
  const links = buildBrowserLinks(state, levelDetails);
  const payload = {
    characters: Object.values(state.characters || {}).map((c) => ({ id: c.id, name: c.name, description: c.description || '', picture: c.picture || null })),
    places: Object.values(state.places || {}).map((p) => ({ id: p.id, name: p.name, description: p.description || '', picture: p.picture || null })),
    vocab: vocabItems.map((v) => ({ id: v.id, thai: v.thai, english: v.english, phonetics: v.phonetics || '', tags: vocabTags[v.id] || [], tagRefs: (vocabTagIds[v.id] || []).map((tid) => ({ id: tid, name: (tagMeta[tid] || {}).name || tid })) })),
    tags: Object.entries(tags).map(([id, vocabIds]) => ({
      id, name: (tagMeta[id] || {}).name || id,
      description: (tagMeta[id] || {}).description || '',
      vocab: vocabIds.map((vid) => (vocabById[vid] || {}).thai || vid),
      vocabRefs: vocabIds.map((vid) => ({ id: vid, thai: (vocabById[vid] || {}).thai || vid, english: (vocabById[vid] || {}).english || '' })),
    })),
    // 2026-12-17: episode titles are stale beta-1 carryover (several even
    // duplicated across episodes) — the LEVEL json is the authoritative
    // title. Tile picture: episodes carry none; use the level's location
    // place mural so the grid isn't a wall of gray placeholders.
    levels: episodes.filter((e) => e.level).map((e) => {
      const ref = typeof e.level === 'string' ? e.level : (e.level && e.level.id) || null;
      const lvl = (ref && levelsMap[ref]) || levelsMap[e.id] || null;
      const placePic = lvl && lvl.location && (state.places || {})[lvl.location]
        ? (state.places[lvl.location].picture || null) : null;
      return {
        id: e.id,
        title: (lvl && lvl.title) || e.title,
        acts: (e.acts || []).length,
        picture: placePic || e.picture || null,
      };
    }),
    stubs: episodes.filter((e) => e.stub).length,
    objects: Object.entries(objects).map(([id, o]) => ({ id, name: o.name, description: o.description || '', picture: o.picture || null })),
    levelDetail,
    levelDetails,
    links,
  };
  contentBrowserMemo = {
    levels: levelsRef, episodes: epsRef, tags, tagMeta, vocabItems,
    characters: charsRef, places: placesRef, payload,
  };
  return decorate(payload);
}

// D6 writer's view: the level as a QUEST — the explicit statement, the
// stage chain (each stage = one (item x target) pair + two escalating clues
// + the visible world effect), the three stances, cast and scene pools.
function buildLevelDetail(state, levelOverride) {
  const L = levelOverride || getLevel(state);
  if (!L) return null;
  const characters = state.characters || {};
  const places = state.places || {};
  const globalObjects = {};
  for (const lv of Object.values(state.levels || {})) Object.assign(globalObjects, (lv && lv.objects) || {});
  const objects = { ...globalObjects, ...(L.objects || {}) };
  const tagMeta = state.tagMeta || {};
  const tagsMap = state.tags || {};
  const vocabItems = state.vocabItems || [];
  const vocabById = Object.fromEntries(vocabItems.map((v) => [v.id, v]));
  const cname = (id) => (characters[id] || {}).name || id;
  const pname = (id) => (places[id] || {}).name || id;
  const oname = (id) => (objects[id] || {}).name || fallbackObjectName(id);
  const tname = (id) => (tagMeta[id] || {}).name || id;
  const cref = (id) => ({ id, name: cname(id) });
  const oref = (id) => ({ id, name: oname(id) });
  const pref = (id) => ({ id, name: pname(id) });
  const ctnRef = (id) => { const c = (L.containers || []).find((x) => x.id === id); return { id, name: c ? c.name : id }; };

  const lineRefs = (lines) => (lines || []).map((l) => ({
    character: l.character ? cref(l.character) : null,
    place: l.place ? pref(l.place) : null,
    dialogue: l.dialogue || '',
  }));

  const turns = (L.turns || []).map((t, i) => {
    const r = ((L.turnResults || {})[t.id]) || { speaker: null, line: 'The night passes a notch.', bubble: '' };
    return {
      index: i + 1,
      id: t.id,
      speaker: cref(t.speaker),
      stageDirections: t.stage_directions || [],
      dialogue: t.dialogue || '',
      target: t.target
        ? { type: t.target.type, ref: t.target.type === 'object' ? oref(t.target.id) : t.target.type === 'container' ? ctnRef(t.target.id) : cref(t.target.id) }
        : null,
      uses: t.uses ? oref(t.uses) : null,
      tag: t.tag ? {
        id: t.tag,
        name: tname(t.tag),
        description: (tagMeta[t.tag] || {}).description || '',
        vocab: (tagsMap[t.tag] || []).map((vid) => ({ id: vid, thai: (vocabById[vid] || {}).thai || vid, english: (vocabById[vid] || {}).english || '' })),
      } : null,
      thai: t.thai || '',
      result: {
        speaker: r.speaker ? cref(r.speaker) : null,
        line: r.line,
        bubble: r.bubble || '',
        addToLek: (r.addToLek || []).map(oref),
        removeFromLek: (r.removeFromLek || []).map(oref),
        moveItems: r.moveItems || {},
      },
    };
  });

  const stages = ((L.quest && L.quest.stages) || []).map((st, i) => ({
    index: i + 1,
    id: st.id,
    objective: st.objective || '',
    item: oref(st.item),
    target: characters[st.target] ? { kind: 'character', ref: cref(st.target) } : (L.containers || []).some((c) => c.id === st.target) ? { kind: 'container', ref: ctnRef(st.target) } : { kind: 'object', ref: oref(st.target) },
    gateTurns: !!st.gateTurns,
    clues: st.clues || [],
    actions: st.actions || null,
    speaker: st.speaker ? cref(st.speaker) : null,
    line: st.line || '',
    bubble: st.bubble || '',
    afterLine: st.afterLine || '',
    world: st.world || {},
    final: i === ((L.quest && L.quest.stages) || []).length - 1,
  }));
  const fg = L.frcGoal || null;

  return {
    id: L.id,
    title: L.title,
    episodeId: (L.episodeId) || null,
    location: L.location ? pref(L.location) : null,
    frc: L.frc ? cref(L.frc) : null,
    reward: L.reward ? oref(L.reward) : null,
    cast: (L.cast || []).map(cref),
    objectsIndex: Object.fromEntries(Object.entries(objects).map(([id, o]) => [id, { name: o.name }])),
    opening: lineRefs(L.opening),
    turns,
    finale: lineRefs(L.finale),
    lekInventory: (L.lekInventory || []).map(oref),
    sceneObjects: (Array.isArray(L.sceneObjects) ? L.sceneObjects : []).map(oref),
    containers: (L.containers || []).map((c) => ({ id: c.id, name: c.name })),
    stances: LEK_STANCES.map((st) => ({ key: st.key, name: st.name, tpl: st.tpl })),
    quest: { statement: (L.quest && L.quest.statement) || '', stages },
    frcGoal: fg ? {
      objective: fg.objective || '',
      needsStages: fg.needsStages || [],
      turn: fg.turn || '',
      rewardObject: fg.rewardObject ? oref(fg.rewardObject) : null,
      line: fg.line || '',
      rewardBubble: fg.rewardBubble || '',
    } : null,
  };
}

// Cross-reference graph for the writer's view: entity id -> [{text, target}],
// where target is {section, id} for in-browser jumps. Both directions are
// recorded so a detail pane can show "references" and "referenced by".
function buildBrowserLinks(state, levelDetails) {
  const links = { characters: {}, places: {}, objects: {}, tags: {}, flags: {} };
  const add = (coll, id, text, target) => {
    if (!id) return;
    (links[coll][id] = links[coll][id] || []).push({ text, target: target || null });
  };
  const details = Array.isArray(levelDetails) ? levelDetails : (levelDetails ? [levelDetails] : []);
  if (!details.length) return links;
  const t = (section, id) => ({ section, id });

  for (const D of details) {
  const lvl = { section: 'Levels', id: D.id };
  const lt = `“${D.title}” — `;
  const onameSafe = (id) => (((state.levels || {})[D.id] || {}).objects || {})[id] ? (((state.levels || {})[D.id]).objects)[id].name : id;

  if (D.frc) add('characters', D.frc.id, `${lt}main character, speaks all ${D.turns.length} actions`, lvl);
  if (D.location) add('places', D.location.id, `${lt}level location`, lvl);
  if (D.reward) add('objects', D.reward.id, `${lt}level reward (granted on level_won)`, lvl);

  D.opening.forEach((l, i) => {
    if (l.character) add('characters', l.character.id, `${lt}speaks opening line ${i + 1}`, lvl);
    if (l.place) add('places', l.place.id, `${lt}setting of opening line ${i + 1}`, lvl);
  });
  D.finale.forEach((l, i) => {
    if (l.character) add('characters', l.character.id, `${lt}speaks finale line ${i + 1}`, lvl);
    if (l.place) add('places', l.place.id, `${lt}setting of finale line ${i + 1}`, lvl);
  });
  D.turns.forEach((tr) => {
    add('characters', tr.speaker.id, `${lt}speaks turn ${tr.index} (“${tr.dialogue.slice(0, 40)}…”)`, lvl);
    if (tr.uses) add('objects', tr.uses.id, `${lt}object appraised in turn ${tr.index}`, lvl);
    if (tr.target && tr.target.type !== 'container') add(tr.target.type === 'object' ? 'objects' : 'characters', tr.target.ref.id, `${lt}target of turn ${tr.index}`, lvl);
    if (tr.tag) add('tags', tr.tag.id, `${lt}turn-${tr.index} situation tag (due vocab lives here)`, lvl);
    if (tr.result.speaker) add('characters', tr.result.speaker.id, `${lt}voices the turn-${tr.index} “nothing advances” result`, lvl);
  });
  D.cast.forEach((c) => add('characters', c.id, `${lt}in the level cast`, lvl));
  (D.quest.stages || []).forEach((st) => {
    add('objects', st.item.id, `${lt}quest stage ${st.index} item`, lvl);
    if (st.target.kind !== 'container') add(st.target.kind === 'object' ? 'objects' : 'characters', st.target.ref.id, `${lt}quest stage ${st.index} target${st.gateTurns ? ' (arrives when all rounds are taken)' : ''}`, lvl);
    (st.world.addToLek || []).forEach((oid) => add('objects', oid, `${lt}given to Lek by quest stage ${st.index}`, lvl));
    (st.world.removeFromLek || []).forEach((oid) => add('objects', oid, `${lt}taken from Lek by quest stage ${st.index}`, lvl));
    (st.world.hideSceneObjects || []).filter((oid) => !(st.world.addToLek || []).includes(oid)).forEach((oid) => add('objects', oid, `${lt}leaves open table at quest stage ${st.index}`, lvl));
    (st.world.showSceneObjects || []).forEach((oid) => add('objects', oid, `${lt}enters the scene at quest stage ${st.index}`, lvl));
    Object.entries(st.world.giveCharObject || {}).forEach(([who, oid]) => {
      add('characters', who, `${lt}receives ${onameSafe(oid)} at quest stage ${st.index}`, lvl);
      add('objects', oid, `${lt}carried by a character from quest stage ${st.index}`, lvl);
    });
  });
  if (D.frcGoal) {
    (D.frcGoal.needsStages || []).forEach((sid) => add('tags', sid, `${lt}goal precondition (quest stage)`, lvl));
    if (D.frcGoal.rewardObject) add('objects', D.frcGoal.rewardObject.id, `${lt}goal reward (visible in their carried inventory)`, lvl);
  }
  D.lekInventory.forEach((o) => add('objects', o.id, `${lt}in Lek's starting inventory`, lvl));
  D.sceneObjects.forEach((o) => {
    add('objects', o.id, `${lt}on the scene card at the start`, lvl);
  });
  }
  return links;
}

// D5: all tags an episode covers — v1 acts' tags, plus (for level episodes)
// the situation tags of the level's turns. Used by episode selection.
function episodeTags(episode, state) {
  const set = [];
  for (const act of episode.acts || []) {
    for (const t of getActTags(act)) if (!set.includes(t)) set.push(t);
  }
  if (episode.level && typeof episode.level === 'string') {
    const lvl = ((state || {}).levels || {})[episode.level];
    if (lvl && Array.isArray(lvl.turns)) {
      for (const t of lvl.turns) {
        if (t.tag && !set.includes(t.tag)) set.push(t.tag);
      }
    }
  }
  return set;
}

function getNextEpisode(state, env) {
  if (!state.episodes || state.episodes.length === 0) return null;
  const episodePlays = state.episodePlays || {};
  const cards = state.cards || [];
  const stats = state.cardStats || {};
  const againQueue = state.againQueue || [];
  const episodesPlayedToday = getEpisodesPlayedToday(state, env);

  // EPISODE SELECTION ALGORITHM v2:
  // 1. Find the most overdue card
  // 2. Find tags containing that card's vocabId
  // 3. Find episodes whose first act uses one of those tags
  // 4. Exclude episodes played today
  // 5. Prioritize episodes reviewing the most due cards
  // 6. Tiebreak: least-played overall

  // Step 1: Find the most overdue card
  if (cards.length === 0) {
    return [...state.episodes].sort((a, b) => (episodePlays[a.id] || 0) - (episodePlays[b.id] || 0))[0];
  }

  const sortedByDue = [...cards].sort((a, b) => {
    return getCardDueDate(a, stats, againQueue) - getCardDueDate(b, stats, againQueue);
  });
  const mostOverdueCard = sortedByDue[0];

  // D3: a fresh (or fully caught-up) player has no due anchor at all — every
  // card sorts equal and the most-"overdue" pick is shuffle noise, which sent
  // new players into hypothetical stubs. With nothing due, the written level
  // is the on-ramp; the 169 stubs remain selection fodder only.
  const todaySel = getEffectiveDay(env, state.dateshift || 0);
  const anyDue = cards.some((c) => {
    if (againQueue.includes(c.id)) return true;
    const s = getCardStats(c, stats);
    return !!(s && s.lastReviewed !== null && (s.lastReviewed + (s.interval || 0)) <= todaySel);
  });
  if (!anyDue) {
    const playedToday = getEpisodesPlayedToday(state, env);
    const levels = state.episodes.filter((e) => e.level && !playedToday.includes(e.id));
    if (levels.length) {
      return [...levels].sort((a, b) => (episodePlays[a.id] || 0) - (episodePlays[b.id] || 0))[0];
    }
  }

  // Step 2: Find which tags contain this card's vocabId
  const tags = state.tags || {};
  const matchingTags = [];
  for (const [tagName, vocabIds] of Object.entries(tags)) {
    if (vocabIds.includes(mostOverdueCard.vocabId)) {
      matchingTags.push(tagName);
    }
  }

  if (matchingTags.length === 0) {
    return [...state.episodes].sort((a, b) => (episodePlays[a.id] || 0) - (episodePlays[b.id] || 0))[0];
  }

  // Step 3: Find episodes whose content uses one of the matching tags.
  // MUST use getActTags — most episodes are SEGMENTED (tags live in
  // act.segments, act.tag is undefined). Checking firstAct.tag alone
  // matched nothing, fell back to least-played, and the overpressure
  // valve then skipped every quiz (bug: again-cards never reviewed).
  // D5: level episodes are matched through their TURNS' situation tags.
  let candidateEpisodes = [];
  for (const episode of state.episodes) {
    const epTags = episodeTags(episode, state);
    if (epTags.some(t => matchingTags.includes(t))) {
      candidateEpisodes.push(episode);
    }
  }

  if (candidateEpisodes.length === 0) {
    return [...state.episodes].sort((a, b) => (episodePlays[a.id] || 0) - (episodePlays[b.id] || 0))[0];
  }

  // Step 4: Exclude episodes played today
  candidateEpisodes = candidateEpisodes.filter(ep => !episodesPlayedToday.includes(ep.id));

  if (candidateEpisodes.length === 0) {
    // All candidates played today — fall back to all episodes (excluding played today)
    const fallback = state.episodes.filter(ep => !episodesPlayedToday.includes(ep.id));
    if (fallback.length === 0) return state.episodes[0]; // Everything played today
    fallback.sort((a, b) => (episodePlays[a.id] || 0) - (episodePlays[b.id] || 0));
    return fallback[0];
  }

  // Step 5: Prioritize episodes reviewing the most due cards
  // Step 6: Tiebreak: least-played overall
  candidateEpisodes.sort((a, b) => {
    const dueA = countDueCardsInEpisode(a, state, env);
    const dueB = countDueCardsInEpisode(b, state, env);
    if (dueB !== dueA) return dueB - dueA; // More due cards first
    return (episodePlays[a.id] || 0) - (episodePlays[b.id] || 0); // Least played
  });

  return candidateEpisodes[0];
}

// =====================
// Diagnostic Helpers (shared code paths with episode/card selection)
// =====================

// Returns info about the most overdue card — uses the SAME sorting as
// getNextEpisode and getQuizCardForTag. This ensures the diagnostic
// display is meaningful and consistent with actual behavior.
function getMostOverdueCardInfo(state) {
  const cards = state.cards || [];
  const stats = state.cardStats || {};
  const againQueue = state.againQueue || [];

  if (cards.length === 0) return null;

  // SAME sorting as getNextEpisode — unified code path
  const sortedByDue = [...cards].sort((a, b) => {
    return getCardDueDate(a, stats, againQueue) - getCardDueDate(b, stats, againQueue);
  });
  const card = sortedByDue[0];
  const cardStats = getCardStats(card, stats);

  // Look up tags from state.tags — SAME as getNextEpisode
  const tags = state.tags || {};
  const cardTags = [];
  for (const [tagName, vocabIds] of Object.entries(tags)) {
    if (vocabIds.includes(card.vocabId)) {
      cardTags.push(tagName);
    }
  }

  const dueDate = getCardDueDate(card, stats, againQueue);
  const isNew = !cardStats || cardStats.lastReviewed === null;
  const isAgain = againQueue.includes(card.id);
  const today = state.dateshift || 0; // Approximate for display

  return {
    cardId: card.id,
    vocabId: card.vocabId,
    front: card.front,
    dueDate,
    isNew,
    isAgain,
    tags: cardTags,
  };
}

// Returns info about the next episode — simulates the same state changes
// that onTapNextScenario makes (marking current episode played-today),
// then delegates to getNextEpisode. This ensures the diagnostic display
// matches exactly what fast forward would select.
function getNextEpisodeInfo(state, env) {
  // Simulate the state changes onTapNextScenario makes before selecting
  const simulatedPlayedToday = [...getEpisodesPlayedToday(state, env)];
  if (state.currentEpisodeId && !simulatedPlayedToday.includes(state.currentEpisodeId)) {
    simulatedPlayedToday.push(state.currentEpisodeId);
  }
  const simulatedState = { ...state, episodesPlayedToday: simulatedPlayedToday };
  const nextEpisode = getNextEpisode(simulatedState, env);
  if (!nextEpisode) return null;

  const totalActs = getTotalVirtualActs(nextEpisode);

  return {
    episodeId: nextEpisode.id,
    // Level json title wins over the stale episode title (see buildContentBrowser).
    title: ((nextEpisode.level
      ? (state.levels || {})[typeof nextEpisode.level === 'string' ? nextEpisode.level : nextEpisode.level.id]
      : null) || {}).title || nextEpisode.title || nextEpisode.id,
    acts: Array.from({ length: totalActs }, (_, i) => {
      const va = getActAtIndex(nextEpisode, i);
      return {
        actIndex: i,
        tag: va?.tag || '(no tag)',
      };
    }),
  };
}

// Convert a day-since-epoch number to dd/mm format
function dayToDate(dayNum) {
  const ms = dayNum * 86400000;
  const d = new Date(ms);
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}`;
}

// Format a due date for display (e.g. "Due 15/06", "New card", "Due now")
function formatDueDate(dueDate, isNew, isAgain, today) {
  if (isNew) return 'New card';
  if (isAgain) return 'Due now (again)';
  if (dueDate === -Infinity) return 'Due now (again)';
  if (today !== undefined && dueDate <= today) return `Due ${dayToDate(dueDate)}`;
  return `Due ${dayToDate(dueDate)}`;
}

function countUnplayedEpisodes(state) {
  if (!state.episodes) return 0;
  const episodePlays = state.episodePlays || {};
  return state.episodes.filter(e => !episodePlays[e.id]).length;
}

// =====================
// Counter Helpers
// =====================

function calculateCounters(state, env) {
  const today = getEffectiveDay(env, state.dateshift || 0);
  const cards = state.cards || [];
  const stats = state.cardStats || {};
  const againQueue = state.againQueue || [];
  const newCardsPerDay = 10;

  // Use explicit newCardsRatedToday counter instead of heuristic.
  // Reset the counter if it's from a previous day (user opened app
  // on a new day — newCardsRatedTodayDay tracks which day it was set).
  const newCardsDay = state.newCardsRatedTodayDay;
  const newToday = (newCardsDay === today) ? (state.newCardsRatedToday || 0) : 0;

  let due = 0;
  let done = 0;
  let left = 0;

  for (const card of cards) {
    const cardStats = getCardStats(card, stats);
    const isInAgainQueue = againQueue.includes(card.id);

    if (isInAgainQueue) {
      due++;
      continue;
    }

    if (!cardStats || cardStats.repetitions === 0) {
      left++;
      continue;
    }
    const dueDate = getDueDate(cardStats);
    if (dueDate !== null) {
      if (dueDate <= today) due++;
      else done++;
    }
  }

  return {
    done,
    due,
    new: Math.max(0, newCardsPerDay - newToday),
    left,
    again: againQueue.length,
    episodesUnplayed: countUnplayedEpisodes(state),
  };
}

function getCurrentCard(state, env) {
  const cards = state.cards || [];
  if (cards.length === 0) return null;
  const today = getEffectiveDay(env, state.dateshift || 0);
  const stats = state.cardStats || {};
  const againQueue = state.againQueue || [];
  const againDelayCounter = state.againDelayCounter || 0;

  if (againQueue.length > 0 && againDelayCounter <= 0) {
    const nextAgainCardId = againQueue[0];
    const againCard = cards.find(c => c.id === nextAgainCardId);
    if (againCard) return againCard;
  }

  const dueCards = cards.filter(card => {
    const cardStats = getCardStats(card, stats);
    const isInAgainQueue = againQueue.includes(card.id);
    if (isInAgainQueue) return false;
    return isCardDue(cardStats, today, false);
  });

  if (dueCards.length === 0) {
    if (againQueue.length > 0) {
      return cards.find(c => c.id === againQueue[0]) || null;
    }
    return null;
  }

  // Shuffle due cards for random direction each time
  const shuffledDue = shuffleArray(dueCards);
  const index = state.currentCardIndex || 0;
  return shuffledDue[index % shuffledDue.length];
}

// =====================
// getProps
// =====================

function getProps(state, env) {
  state = state || {};
  const counters = calculateCounters(state, env);
  const currentCard = getCurrentCard(state, env);
  const currentLine = getCurrentLine(state);
  const currentAct = getCurrentAct(state);
  const currentEpisode = getCurrentEpisode(state);
  const currentCharacter = getCurrentCharacter(state);
  const currentPlace = getCurrentPlace(state);
  const cardStats = currentCard ? getCardStats(currentCard, state.cardStats || {}) : null;
  const dueDate = cardStats ? getDueDate(cardStats) : null;
  const schedulePreview = getSchedulePreview(cardStats || { repetitions: 0, interval: 0, ef: 2.5 });
  const showVocabReview = state.currentView === 'episode' && state.actPhase === 'vocab_review';
  // D2: the turn-based level phase reuses the SAME locked-card quiz UI.
  const showLevelQuiz = state.currentView === 'level' && state.lvlPhase === 'quiz' && state.vocabReviewCardId;
  // FRONT/BACK MISMATCH FIX: If a card ID is locked for vocab review, use that
  // card directly instead of re-computing on every render. The card is picked
  // once when entering vocab_review and only changes after rating.
  let quizCard;
  if ((showVocabReview || showLevelQuiz) && state.vocabReviewCardId) {
    quizCard = (state.cards || []).find(c => c.id === state.vocabReviewCardId) || null;
    // If the locked card is no longer available (edge case), fall back to computed
    if (!quizCard) quizCard = getQuizCardForTag(state, env);
  } else {
    quizCard = showVocabReview ? getQuizCardForTag(state, env) : currentCard;
  }
  const quizCardStats = quizCard ? getCardStats(quizCard, state.cardStats || {}) : null;
  // In vocab review, Again shows the delay count (cards until re-review), not SM-2 interval
  const isVocabReview = state.currentView === 'episode' && state.actPhase === 'vocab_review' || !!showLevelQuiz;
  const againDelay = isVocabReview ? Math.max(2, state.againDelayCounter || 0) : null;
  const quizSchedulePreview = getSchedulePreview(quizCardStats || { repetitions: 0, interval: 0, ef: 2.5 }, againDelay);

  return {
    // Header
    pageTitle: 'Lek II — Pak Soi',
    showGearIcon: true,
    
    // Counters
    doneCount: counters.done,
    dueCount: counters.due,
    newCount: counters.new,
    leftCount: counters.left,
    againCount: counters.again,
    episodesUnplayed: counters.episodesUnplayed,
    dateshift: state.dateshift || 0,
    showDateshift: (state.dateshift || 0) !== 0,

    // Settings
    isSettingsOpen: state.isSettingsOpen || false,
    showResetConfirm: state.showResetConfirm || false,
    contentBrowser: buildContentBrowser(state),

    // Episode
    currentView: state.currentView || 'welcome',
    currentEpisode: currentEpisode,
    currentAct: currentAct,
    currentLine: currentLine,
    currentCharacter: currentCharacter,
    currentPlace: currentPlace,
    actPhase: state.actPhase || 'lines_before',
    showVocabReview: showVocabReview,
    currentDecision: state.actPhase === 'choice' && currentAct ? currentAct.decision : null,
    isNarrator: currentLine && !currentLine.character,
    episodePlays: state.episodePlays || {},
    
    // Episode outcome
    outcomePassed: state.outcomePassed,
    outcomeDelta: state.outcomeDelta,
    outcomeAttribute: state.outcomeAttribute,

    // Toast notification
    toast: state.toast || null,
    
    // Quiz (for vocab review in episodes)
    currentCard: quizCard,
    showingAnswer: state.showingAnswer || false,
    quizMode: state.currentView === 'quiz' || (state.currentView === 'episode' && state.actPhase === 'vocab_review') || !!showLevelQuiz,
    dueDate: showVocabReview && quizCardStats ? getDueDate(quizCardStats) : (dueDate !== null ? dueDate - getEffectiveDay(env, state.dateshift || 0) : null),
    showPhonetics: state.showingAnswer === true,
    cardStats: quizCardStats,
    schedulePreview: quizSchedulePreview,
    againQueue: state.againQueue || [],

    // Diagnostic: act tag + due date displayed on quiz card
    // Look up human-readable tag name from tagMeta, fall back to raw tag ID
    // Look up human-readable tag names from tagMeta, fall back to raw tag IDs
    // Supports multiple tags per act (joined with +)
    currentActTag: (() => {
      if (showLevelQuiz && state.lvlQuizTag) {
        return state.tagMeta?.[state.lvlQuizTag]?.name || state.lvlQuizTag;
      }
      const actTags = getActTags(currentAct);
      if (actTags.length === 0) return null;
      return actTags.map(tag => state.tagMeta?.[tag]?.name || tag).join(' + ');
    })(),
    quizCardDueDate: quizCard
      ? formatDueDate(
          getCardDueDate(quizCard, state.cardStats || {}, state.againQueue || []),
          !quizCardStats || quizCardStats.lastReviewed === null,
          (state.againQueue || []).includes(quizCard.id),
          getEffectiveDay(env, state.dateshift || 0)
        )
      : null,

    // Episode Selection Diagnostics (shared code paths)
    mostOverdueCardInfo: getMostOverdueCardInfo(state),
    nextEpisodeInfo: getNextEpisodeInfo(state, env),

    // Footer
    attributeScores: state.attributeScores || {},
    attributes: state.attributes || {},

    // D2: turn-based demo level props (null unless in level view)
    level: buildLevelProps(state, env),
  };
}

// =====================
// Quiz card for tag (vocab review)
// =====================

function getQuizCardForTag(state, env) {
  const act = getCurrentAct(state);
  const actTags = getActTags(act);
  if (!act || actTags.length === 0) return getCurrentCard(state, env);

  const cards = state.cards || [];
  const stats = state.cardStats || {};
  const today = getEffectiveDay(env, state.dateshift || 0);
  // Collect vocab IDs from ALL tags in this act (multi-tag support)
  const allTagVocabIds = [];
  for (const tag of actTags) {
    allTagVocabIds.push(...((state.tags || {})[tag] || []));
  }
  const tagVocabIdsSet = new Set(allTagVocabIds);
  const againQueue = state.againQueue || [];
  const againDelayCounter = state.againDelayCounter || 0;

  // Collect vocabIds that are "locked" because their card is in the againQueue
  const lockedVocabIds = new Set();
  for (const againCardId of againQueue) {
    const againCard = cards.find(c => c.id === againCardId);
    if (againCard) lockedVocabIds.add(againCard.vocabId);
  }

  const tagCards = cards.filter(c => tagVocabIdsSet.has(c.vocabId));
  if (tagCards.length === 0) return getCurrentCard(state, env);
  
  // AGAIN cards always come first in episode quizzes.
  // The episode was specifically selected (via getNextEpisode) because its
  // first act's tag matches the most overdue card. Bypass the delay counter
  // — the narrative flow between lines_after → choice → outcome → next act
  // provides natural spacing, and the user expects to review the due card.
  if (againQueue.length > 0) {
    for (const againCardId of againQueue) {
      const againCard = tagCards.find(c => c.id === againCardId);
      if (againCard) return againCard;
    }
  }

  // Filter out: (a) cards in againQueue while delayed, (b) partner cards with same vocabId
  const availableTagCards = tagCards.filter(card => {
    if (againQueue.includes(card.id) && againDelayCounter > 0) return false;
    if (lockedVocabIds.has(card.vocabId)) return false;
    return true;
  });
  
  // UNIFIED CARD SELECTION (tag-scoped):
  // 1. Reviewed due cards for THIS tag
  // 2. New cards for this tag
  //
  // NOTE: Episode selection (getNextEpisode) handles the global
  // "which episode has due cards" decision. Card selection within
  // an episode is tag-scoped because each act teaches specific
  // vocabulary. The episode selection ensures we pick an episode
  // whose first act's tag points to the most overdue card.

  // 1. Reviewed due cards for THIS tag
  const reviewedDueCards = availableTagCards.filter(card => {
    const cardStats = getCardStats(card, stats);
    if (!cardStats || cardStats.lastReviewed === null) return false;
    return isCardDue(cardStats, today, false);
  }).sort((a, b) => {
    return getCardDueDate(a, stats, againQueue) - getCardDueDate(b, stats, againQueue);
  });

  if (reviewedDueCards.length > 0) return reviewedDueCards[0];

  // 2. No due cards for this tag — try new cards
  const newCards = availableTagCards.filter(card => {
    const cardStats = getCardStats(card, stats);
    return !cardStats || cardStats.lastReviewed === null;
  });

  if (newCards.length > 0) return newCards[0];

  // FALLBACK: If no cards are available because the delay counter has locked
  // all of them (including partner cards for the same vocabId), bypass the
  // delay and show the again card. This happens when an episode was specifically
  // selected (via getNextEpisode) because its first act's tag matches the
  // most overdue card — we must show that card.
  if (againQueue.length > 0) {
    for (const againCardId of againQueue) {
      const againCard = tagCards.find(c => c.id === againCardId);
      if (againCard) return againCard;
    }
  }

  // Nothing available for this tag
  return null;
}

// OVERPRESSURE SERVING: pick the globally most-due card, ignoring act
// tags, so quiz frequency never collapses to the due-backlog size. Again
// cards first (in queue order), then other overdue reviewed cards by due
// date. Cards served at the last two quizzes are excluded while
// alternatives exist — a card rated "again" must wait ~2 quizzes before
// it can come back (user requirement, 2026-10-22).
const GLOBAL_QUIZ_COOLDOWN = 2;
function getGlobalDueCard(state, env) {
  const cards = state.cards || [];
  const stats = state.cardStats || {};
  const againQueue = state.againQueue || [];
  const today = getEffectiveDay(env, state.dateshift || 0);
  const recentIds = state.lastQuizCardIds || [];

  const dueCards = [];
  for (const card of cards) {
    const s = getCardStats(card, stats);
    if (againQueue.includes(card.id)) { dueCards.push(card); continue; }
    if (s && s.lastReviewed !== null && (s.lastReviewed + (s.interval || 0)) <= today) {
      dueCards.push(card);
    }
  }
  if (dueCards.length === 0) return null;
  // Again cards first (queue order), then overdue by due date
  dueCards.sort((a, b) => {
    const ai = againQueue.indexOf(a.id);
    const bi = againQueue.indexOf(b.id);
    if ((ai === -1) !== (bi === -1)) return ai === -1 ? 1 : -1;
    if (ai !== -1) return ai - bi;
    return getCardDueDate(a, stats, againQueue) - getCardDueDate(b, stats, againQueue);
  });

  const fresh = dueCards.filter(c => !recentIds.includes(c.id));
  return (fresh.length > 0 ? fresh : dueCards)[0] || null;
}

// =====================
// Handlers
// =====================

// Advance past a virtual act whose lines_after is exhausted:
// decision → next virtual act → episode complete. Shared by onTapNextLine,
// onVocabReviewDone and onRateCard so an act with NO lines_after (the norm
// for non-final virtual acts of segmented acts) never lands the player on
// an empty "No line to display" screen.
function advancePastLinesAfter(state, env) {
  const act = getCurrentAct(state);
  if (act && act.decision && act.decision.choices && act.decision.choices.length > 0) {
    return { actPhase: 'choice', currentLineIndex: 0, showingAnswer: false };
  }
  const nextVirtualIndex = (state.currentActIndex || 0) + 1;
  const currentEpisode = getCurrentEpisode(state);
  if (currentEpisode && nextVirtualIndex < getTotalVirtualActs(currentEpisode)) {
    return {
      currentActIndex: nextVirtualIndex,
      currentLineIndex: 0,
      actPhase: 'lines_before',
      showingAnswer: false,
    };
  }
  // Last act with no decision — episode complete
  const episodesPlayedToday = [...getEpisodesPlayedToday(state, env)];
  if (state.currentEpisodeId && !episodesPlayedToday.includes(state.currentEpisodeId)) {
    episodesPlayedToday.push(state.currentEpisodeId);
  }
  return {
    currentView: 'welcome',
    currentActIndex: nextVirtualIndex,
    currentLineIndex: 0,
    actPhase: 'lines_before',
    showingAnswer: false,
    episodesPlayedToday,
    episodesPlayedTodayDay: getEffectiveDay(env, state.dateshift || 0),
  };
}

const Handlers = {
  onTapNext: (state, env) => {
    const nextIndex = (state.pageIndex || 0) + 1;
    const views = ['welcome', 'quiz'];
    return { pageIndex: nextIndex, currentView: views[nextIndex % views.length] || 'quiz' };
  },

  onTapGear: (state, env) => ({ isSettingsOpen: true }),
  onCloseSettings: (state, env) => ({ isSettingsOpen: false, showContentBrowser: false }),
  onSwipeDownSettings: (state, env) => ({ isSettingsOpen: false, showContentBrowser: false }),
  onOpenContentBrowser: (state, env) => ({ showContentBrowser: true }),
  onCloseContentBrowser: (state, env) => ({ showContentBrowser: false }),

  onLoadContent: (state, env) => {
    const vocabItems = state.cachedContent || (env.loadContent ? env.loadContent() : (env.content.vocabItems || []));
    const cards = generateCards(vocabItems);
    const cardStats = state.cardStats ? mergeStats(state.cardStats, cards) : {};
    return { vocabItems, cards, cardStats, currentView: state.currentView || 'welcome', currentCardIndex: state.currentCardIndex || 0 };
  },

  onCheckForNewContent: (state, env) => {
    if (env.checkForUpdates) env.checkForUpdates();
    // Content refresh is asynchronous (Store.loadAllContent re-fetches every
    // CMS table). The sync handler must NOT wipe the deck when the env has no
    // items to offer (prodEnv.loadContent is a stub returning []).
    const newItems = env.newContent || (env.loadContent ? env.loadContent() : null);
    if (!newItems || newItems.length === 0) return {};
    const oldStats = state.cardStats || {};
    const cards = generateCards(newItems);
    const cardStats = mergeStats(oldStats, cards);
    return { vocabItems: newItems, cards, cardStats };
  },

  onLoadEpisodes: (state, env) => {
    const episodes = env.content.episodes || [];
    const characters = env.content.characters || {};
    const places = env.content.places || {};
    const attributes = env.content.attributes || {};
    const tags = env.content.tags || {};
    return { episodes, characters, places, attributes, tags };
  },

  onStartEpisode: (state, env) => {
    const nextEpisode = resolveStartableEpisode(state, env);
    if (!nextEpisode) {
      // No episodes available - show welcome with error
      return { currentView: 'welcome', debugMessage: 'No episodes found' };
    }
    if (nextEpisode.level) {
      // D2 turn-based demo level: enter the turn loop instead of script acts.
      // BETA-2 FIREWALL: a beta-1 start must clear any persisted betaVersion
      // (2026-12-08 user report: after playing beta 2, the beta-1 button kept
      // rendering beta-2 — beta-1 was "totally overwritten").
      return { ...startLevelState({ ...state, betaVersion: 1 }, nextEpisode), betaVersion: 1 };
    }
    return {
      currentView: 'episode',
      currentEpisodeId: nextEpisode.id,
      currentActIndex: 0,
      currentLineIndex: 0,
      actPhase: 'lines_before',
      showingAnswer: false,
      betaVersion: 1,
    };
  },

  // BETA-2 ENTRY POINT. Beta 2 is a new phase: the container/drawer scene
  // model, probabilistic outcomes, and FRC symmetry land in later sessions.
  // This handler is the seam — it shares ALL progress state (cardStats,
  // queues, episodePlays) with beta 1, so review sync between the versions
  // is automatic: one scheduler, two doors. Only betaVersion differs.
  onStartBeta4Episode: (state, env) => b4StartEpisodeHandler(state, env),

  onStartBeta2Episode: (state, env) => {
    const nextEpisode = resolveStartableEpisode(state, env);
    if (!nextEpisode) {
      return { currentView: 'welcome', betaVersion: 2, debugMessage: 'No episodes found' };
    }
    if (nextEpisode.level) {
      return { ...startLevelState({ ...state, betaVersion: 2 }, nextEpisode), betaVersion: 2 };
    }
    return {
      currentView: 'episode',
      currentEpisodeId: nextEpisode.id,
      currentActIndex: 0,
      currentLineIndex: 0,
      actPhase: 'lines_before',
      showingAnswer: false,
      betaVersion: 2,
    };
  },

  // BETA-3 ENTRY POINT. Takes over Beta 1's old welcome slot. Shares all
  // card progress (cardStats, againQueue, scheduler) and all beta-2 content
  // with Beta 2 — one scheduler, three doors (Beta 3 + Beta 2 on screen).
  onStartBeta3Episode: (state, env) => {
    const nextEpisode = resolveStartableEpisode(state, env);
    if (!nextEpisode) {
      return { currentView: 'welcome', betaVersion: 3, debugMessage: 'No episodes found' };
    }
    if (nextEpisode.level) {
      return { ...startLevelState({ ...state, betaVersion: 3 }, nextEpisode), betaVersion: 3 };
    }
    return {
      currentView: 'episode',
      currentEpisodeId: nextEpisode.id,
      currentActIndex: 0,
      currentLineIndex: 0,
      actPhase: 'lines_before',
      showingAnswer: false,
      betaVersion: 3,
    };
  },

  onTapNextScenario: (state, env) => {
    if (state.betaVersion === 4) return b4OnTapNextScenario(state, env);
    // Record play count for current episode before skipping
    const episodePlays = { ...(state.episodePlays || {}) };
    const episodesPlayedToday = [...getEpisodesPlayedToday(state, env)];
    if (state.currentEpisodeId) {
      episodePlays[state.currentEpisodeId] = (episodePlays[state.currentEpisodeId] || 0) + 1;
      // Mark current episode as played today so we don't immediately re-select it
      if (!episodesPlayedToday.includes(state.currentEpisodeId)) {
        episodesPlayedToday.push(state.currentEpisodeId);
      }
    }
    // Use the same episode selection logic as onStartEpisode
    const stateWithPlays = { ...state, episodePlays, episodesPlayedToday };
    const nextEpisode = resolveStartableEpisode(stateWithPlays, env);
    if (!nextEpisode) {
      return { currentView: 'welcome', episodePlays, episodesPlayedToday, episodesPlayedTodayDay: getEffectiveDay(env, state.dateshift || 0), debugMessage: 'No episodes found' };
    }
    if (nextEpisode.level) {
      // Level episode: enter the turn loop (same as onStartEpisode).
      return {
        ...startLevelState(stateWithPlays, nextEpisode),
        episodePlays,
        episodesPlayedToday,
        episodesPlayedTodayDay: getEffectiveDay(env, state.dateshift || 0),
        vocabReviewCardId: null,
      };
    }
    return {
      currentView: 'episode',
      currentEpisodeId: nextEpisode.id,
      currentActIndex: 0,
      currentLineIndex: 0,
      actPhase: 'lines_before',
      showingAnswer: false,
      episodePlays,
      episodesPlayedToday,
      episodesPlayedTodayDay: getEffectiveDay(env, state.dateshift || 0),
      vocabReviewCardId: null,
    };
  },

  onTapNextLine: (state, env) => {
    const act = getCurrentAct(state);
    if (!act) return {};
    const phase = state.actPhase || 'lines_before';
    const index = (state.currentLineIndex || 0) + 1;
    
    if (phase === 'lines_before') {
      if (index < act.lines_before.length) {
        return { currentLineIndex: index };
      }
      // Lines before done → vocab review.
      // OVERPRESSURE VALVE: When Due > New, only review due cards.
      // If this act's tags have no due cards, the valve now chooses WHICH
      // card (the globally most-due one) instead of WHETHER to quiz —
      // every act keeps its vocab review (two per act in the segmented
      // design) and quiz frequency no longer collapses to the backlog
      // size. Cards rated "again" wait ~2 quizzes before returning.
      const counters = calculateCounters(state, env);
      const isOverpressure = counters.due > counters.new;
      if (isOverpressure) {
        const actTags = getActTags(act);
        const allTagVocabIds = [];
        for (const tag of actTags) {
          allTagVocabIds.push(...((state.tags || {})[tag] || []));
        }
        const tagVocabIdsSet = new Set(allTagVocabIds);
        const stats = state.cardStats || {};
        const againQueue = state.againQueue || [];
        const today = getEffectiveDay(env, state.dateshift || 0);
        let hasDueCardsForTag = false;
        for (const card of state.cards || []) {
          if (!tagVocabIdsSet.has(card.vocabId)) continue;
          const s = getCardStats(card, stats);
          if (againQueue.includes(card.id) || (s && s.lastReviewed !== null && (s.lastReviewed + (s.interval || 0)) <= today)) {
            hasDueCardsForTag = true;
            break;
          }
        }
        if (!hasDueCardsForTag) {
          // No due cards for this act's tags — serve the globally most
          // due card instead of skipping the quiz.
          const dueCard = getGlobalDueCard(state, env);
          if (dueCard) {
            return {
              actPhase: 'vocab_review',
              currentLineIndex: 0,
              showingAnswer: false,
              vocabReviewCardId: dueCard.id,
              lastQuizCardIds: [dueCard.id, ...(state.lastQuizCardIds || [])].slice(0, GLOBAL_QUIZ_COOLDOWN),
              toast: `Due-card review — ${counters.due} due`,
            };
          }
          // Defensive: the valve condition (due > new) guarantees due ≥ 1,
          // so this should be unreachable — skip only if truly nothing due.
          const toast = `Skipping quiz — ${counters.due} due cards to review first`;
          if ((act.lines_after || []).length === 0) {
            return { ...advancePastLinesAfter(state, env), toast };
          }
          return {
            actPhase: 'lines_after',
            currentLineIndex: 0,
            toast,
          };
        }
      }
      // Pick and LOCK a card for this vocab review session.
      // This prevents front/back mismatch: the card stays the same
      // across re-renders until rated.
      const quizCard = getQuizCardForTag(state, env);
      return {
        actPhase: 'vocab_review',
        currentLineIndex: 0,
        showingAnswer: false,
        vocabReviewCardId: quizCard ? quizCard.id : null,
        lastQuizCardIds: quizCard ? [quizCard.id, ...(state.lastQuizCardIds || [])].slice(0, GLOBAL_QUIZ_COOLDOWN) : (state.lastQuizCardIds || []),
      };
    }
    
    if (phase === 'lines_after') {
      if (index < act.lines_after.length) {
        return { currentLineIndex: index };
      }
      // Lines after done → choice (if this act has one) or next act
      return advancePastLinesAfter(state, env);
    }

    return {};
  },

  onTapChoice: (state, env, choiceIndex) => {
    const act = getCurrentAct(state);
    if (!act || !act.decision || !act.decision.choices[choiceIndex]) return {};
    const choice = act.decision.choices[choiceIndex];
    // SKILL CHECK: success chance based on choice difficulty + attribute skill.
    // Base rates: easy=85%, medium=60%, hard=35%.
    // Attribute score adds up to +15% bonus (capped at 95%).
    // CMS sends difficulty as the STRING 'easy'|'medium'|'hard'; older
    // fixtures used the NUMBER 0|1|2. Accept both, string is canonical.
    const DIFFICULTY_INDEX = { easy: 0, medium: 1, hard: 2 };
    let diff;
    if (typeof choice.difficulty === 'string') {
      diff = DIFFICULTY_INDEX[choice.difficulty.toLowerCase()];
    } else if (typeof choice.difficulty === 'number') {
      diff = choice.difficulty;
    } else {
      diff = Math.min(choiceIndex, 2);
    }
    // Guard: diff must be 0, 1, or 2
    if (typeof diff !== 'number' || isNaN(diff) || diff < 0 || diff > 2) diff = 1;
    const baseRates = [0.85, 0.6, 0.35];
    const attributeKey = choice.pass_outcome?.attribute;
    const rawScore = attributeKey != null ? (state.attributeScores?.[attributeKey] || 0) : 0;
    const skillBonus = Math.min(0.15, rawScore * 0.01);
    const successRate = Math.min(0.95, baseRates[diff] + skillBonus);
    // Use Math.random() for skill check — properly random in browsers.
    const globalChoiceCounter = (state._choiceCounter || 0) + 1;
    const roll = Math.random();
    const passed = roll < successRate;
    const outcome = passed ? choice.pass_outcome : (choice.fail_outcome || choice.pass_outcome);
    if (!outcome) return {};

    // Update attribute score
    const scores = { ...(state.attributeScores || {}) };
    scores[outcome.attribute] = (scores[outcome.attribute] || 0) + outcome.delta;
    
    // Keep the outcome line as a LINE OBJECT, not a bare string: the View
    // renders it through LineCard, which reads line.dialogue (bug fix:
    // flattening to a string rendered a blank outcome card). CMS
    // corruption (dialogue '[None]' with real text in 'line') is repaired
    // by normalizeLine, same as narrative lines. Legacy string lines are
    // wrapped into { dialogue }.
    const outcomeLine = typeof outcome.line === 'string'
      ? { dialogue: outcome.line }
      : normalizeLine(outcome.line);
    return {
      actPhase: 'outcome',
      outcomeLine,
      outcomePassed: passed,
      outcomeDelta: outcome.delta,
      outcomeAttribute: outcome.attribute,
      attributeScores: scores,
      showingAnswer: false,
      _choiceCounter: globalChoiceCounter,
    };
  },

  onOutcomeDone: (state, env) => {
    const act = getCurrentAct(state);
    if (!act) return {};

    // Update episode play count
    const episodePlays = { ...(state.episodePlays || {}) };
    const episodesPlayedToday = [...getEpisodesPlayedToday(state, env)];
    episodePlays[state.currentEpisodeId] = (episodePlays[state.currentEpisodeId] || 0) + 1;

 // Mark as played today when episode completes (last act)
    const episode = getCurrentEpisode(state);
    const nextActIndex = (state.currentActIndex || 0) + 1;
    const totalVirtualActs = getTotalVirtualActs(episode);

    if (episode && nextActIndex < totalVirtualActs) {
      // More virtual acts — go to next act (not fully played yet)
      return {
        currentActIndex: nextActIndex,
        currentLineIndex: 0,
        actPhase: 'lines_before',
        episodePlays,
        showingAnswer: false,
      };
    }

    // Episode complete — mark as played today
    if (!episodesPlayedToday.includes(state.currentEpisodeId)) {
      episodesPlayedToday.push(state.currentEpisodeId);
    }

    return {
      currentView: 'welcome',
      episodePlays,
      episodesPlayedToday,
      episodesPlayedTodayDay: getEffectiveDay(env, state.dateshift || 0),
      actPhase: 'lines_before',
      currentLineIndex: 0,
      showingAnswer: false,
    };
  },

  onChoiceOutcome: (state, env, attributeId, delta) => {
    const scores = { ...(state.attributeScores || {}) };
    scores[attributeId] = (scores[attributeId] || 0) + delta;
    return { attributeScores: scores };
  },

  onVocabReviewDone: (state, env) => {
    // Vocab review complete → go to lines_after, or straight on if this
    // act has no lines_after (non-final virtual acts of segmented acts)
    const act = getCurrentAct(state);
    if (act && (act.lines_after || []).length === 0) {
      return { showingAnswer: false, vocabReviewCardId: null, ...advancePastLinesAfter(state, env) };
    }
    return { actPhase: 'lines_after', currentLineIndex: 0, showingAnswer: false, vocabReviewCardId: null };
  },

  onShowAnswer: (state, env) => {
    // Use the LOCKED card for speech to avoid front/back mismatch.
    // The locked card (vocabReviewCardId) is the same one displayed.
    const currentCard = state.vocabReviewCardId
      ? (state.cards || []).find(c => c.id === state.vocabReviewCardId)
      : getQuizCardForTag(state, env) || getCurrentCard(state, env);
    if (currentCard && env.speakThai) {
      if (currentCard.direction === 'thai-eng') {
        if (isThaiText(currentCard.front)) env.speakThai(currentCard.front);
      } else if (currentCard.direction === 'eng-thai') {
        if (isThaiText(currentCard.back)) env.speakThai(currentCard.back);
      }
    }
    return { showingAnswer: true };
  },

  onShowCard: (state, env) => {
    const currentCard = getQuizCardForTag(state, env) || getCurrentCard(state, env);
    if (currentCard && env.speakThai && currentCard.direction === 'thai-eng') {
      const textToSpeak = currentCard.front;
      if (isThaiText(textToSpeak)) env.speakThai(textToSpeak);
    }
    return { showingAnswer: false };
  },

  onSpeakCard: (state, env) => {
    // Replay Thai pronunciation for the current card.
    // thai-eng: Thai is on front. eng-thai: Thai is on back.
    const currentCard = state.vocabReviewCardId
      ? (state.cards || []).find(c => c.id === state.vocabReviewCardId)
      : getQuizCardForTag(state, env) || getCurrentCard(state, env);
    if (!currentCard || !env.speakThai) return {};
    const textToSpeak = currentCard.direction === 'thai-eng'
      ? currentCard.front
      : currentCard.back;
    if (isThaiText(textToSpeak)) env.speakThai(textToSpeak);
    return {};
  },

  onClearToast: (state) => {
    return { toast: null };
  },

  onRateCard: (state, env, cardId, quality) => {
    const stats = state.cardStats || {};
    const againQueue = state.againQueue || [];
    const cardStats = stats[cardId] || { repetitions: 0, interval: 0, ef: 2.5, lastReviewed: null };

    const result = sm2Schedule(quality, cardStats.repetitions, cardStats.interval, cardStats.ef);
    const today = getEffectiveDay(env, state.dateshift || 0);

    const newCardStats = {
      repetitions: result.repetitions,
      interval: result.interval,
      ef: result.ef,
      lastReviewed: today,
      failedToday: false,
    };

    const newAgainQueue = [...againQueue];
    let againDelayCounter = state.againDelayCounter || 0;

    if (quality < 3) {
      newCardStats.failedToday = true;
      if (!newAgainQueue.includes(cardId)) newAgainQueue.push(cardId);
      againDelayCounter = Math.max(againDelayCounter, 2);
    } else {
      const idx = newAgainQueue.indexOf(cardId);
      if (idx > -1) newAgainQueue.splice(idx, 1);
    }

    const showedFreshCard = quality >= 3 && againDelayCounter > 0;
    if (showedFreshCard) againDelayCounter = Math.max(0, againDelayCounter - 1);

    const newStats = { ...stats, [cardId]: newCardStats };
    const currentCardIndex = (state.currentCardIndex || 0) + 1;

    // A card is "new" ONLY if it has never been reviewed before
    // (lastReviewed === null). Once a card leaves the New pile, it
    // never goes back. Rating a due card (already reviewed) should
    // NEVER affect the New counter — only moving a card from New
    // to another pile decrements the counter.
    const isNewCard = cardStats.lastReviewed === null;
    // Reset newCardsRatedToday if it's from a previous day
    const newCardsDay = state.newCardsRatedTodayDay;
    const currentNewCardsToday = (newCardsDay === today) ? (state.newCardsRatedToday || 0) : 0;
    const newCardsRatedToday = currentNewCardsToday + (isNewCard ? 1 : 0);

    // If in vocab_review, rating any card moves us to lines_after (continue
    // narrative) — or straight on when the act has no lines_after.
    const isVocabReview = state.currentView === 'episode' && state.actPhase === 'vocab_review';
    if (isVocabReview) {
      const base = {
        cardStats: newStats,
        showingAnswer: false,
        currentCardIndex,
        againQueue: newAgainQueue,
        againDelayCounter,
        newCardsRatedToday,
        newCardsRatedTodayDay: today,
        vocabReviewCardId: null, // clear locked card
      };
      const act = getCurrentAct(state);
      if (act && (act.lines_after || []).length === 0) {
        return { ...base, ...advancePastLinesAfter(state, env) };
      }
      return { ...base, actPhase: 'lines_after', currentLineIndex: 0 };
    }

    return { cardStats: newStats, showingAnswer: false, currentCardIndex, againQueue: newAgainQueue, againDelayCounter, newCardsRatedToday, newCardsRatedTodayDay: today };
  },

  onIncrementDateshift: (state, env) => ({
    dateshift: (state.dateshift || 0) + 1,
    // New day — clear episodes played today so they can be re-selected
    episodesPlayedToday: [],
    episodesPlayedTodayDay: getEffectiveDay(env, (state.dateshift || 0) + 1),
    // New day — reset new card counter
    newCardsRatedToday: 0,
    newCardsRatedTodayDay: getEffectiveDay(env, (state.dateshift || 0) + 1),
  }),
  onDecrementDateshift: (state, env) => ({ dateshift: Math.max(0, (state.dateshift || 0) - 1) }),

  onCheckForUpdates: (state, env) => {
    if (env.checkForUpdates) env.checkForUpdates();
    return {};
  },

  onExportState: (state, env) => {
    // BETA-2: content no longer ships inside the game state — exports carry
    // progress only (same keys the import path consumes) and use .json.
    const CONTENT_KEYS = ['vocabItems', 'episodes', 'characters', 'places', 'attributes',
      'tags', 'tagMeta', 'cards', 'levels', 'level'];
    const progress = { ...state };
    for (const k of CONTENT_KEYS) delete progress[k];
    const timestamp = env.time ? env.time.getTimestamp() : Date.now();
    const filename = `state-${timestamp}.json`;
    const content = JSON.stringify(progress, null, 2);
    if (env.downloadFile) env.downloadFile(filename, content);
    return {};
  },

  // D3: importing a v1 state brings PROGRESS (card stats, queues, counters)
  // but must not clobber the bundled demo universe (episodes/tags/cards/
  // vocab/level/characters/places). We keep every bundled content key and
  // overlay only progress keys from the file.
  onImportState: (state, env, fileContent) => {
    try {
      const incoming = JSON.parse(fileContent);
      const progressKeys = ['cardStats', 'againQueue', 'againDelayCounter', 'lastQuizCardIds',
        'currentCardIndex', 'episodesPlayedToday', 'episodesPlayedTodayDay',
        'newCardsRatedToday', 'newCardsRatedTodayDay', 'episodePlays', 'dateshift',
        'completedEpisodes'];
      const patch = {};
      for (const k of progressKeys) {
        if (incoming[k] !== undefined) patch[k] = incoming[k];
      }
      return patch;
    } catch (e) { return {}; }
  },

  onTapResetState: (state, env) => ({ showResetConfirm: true }),
  onCancelReset: (state, env) => ({ showResetConfirm: false }),
  
  onConfirmReset: (state, env) => {
    // The bundled seedProgress is the user's real v1 progress, so "reset"
    // means "start over from the v1 state". Apply it DIRECTLY from the
    // already-loaded level manifest — waiting for the next content load
    // leaves the UI at 0/0 until a reload (2026-11-23 user report).
    const seed = (state.level && state.level.seedProgress) || {};
    return {
      cardStats: JSON.parse(JSON.stringify(seed.cardStats || {})),
      againQueue: [...(seed.againQueue || [])],
      againDelayCounter: 0,
      lastQuizCardIds: [],
      currentCardIndex: 0,
      showingAnswer: false,
      currentView: 'welcome',
      showResetConfirm: false,
      seedApplied: true,
      // D6: a reset starts the story over — accumulated role-play and
      // cross-episode keepsakes clear with everything else.
      lekStances: {},
      lekKeepsakes: [],
      lekPowerUps: { give: 0, keep: 0, work: 0 },
    };
  },
};

// =====================
// D2: turn-based demo level — "The Night Ledger of Amphawa"
// Turn loop: narrator → FRC (Noi) takes a turn whose situation tag triggers
// a quiz → result of her action → player's move (scene card + inventory card
// → 3 choices) → deterministic result → next turn. The SAME deterministic
// rule engine serves Noi and Lek: outcome = f({target card; object used;
// selected dialogue/action}).
// =====================

// D5 multi-level: state.levels is a map {levelId: levelObject} loaded from
// cms/levels/<id>.json (manifest in level.json's "levels" array). The current
// episode's `level` field holds the level id (legacy demo: boolean true →
// fall back to the single bundled level). Unknown id → first available level.
function getLevel(state) {
  if (!state) return null;
  if (state.betaVersion === 4) {
    const bm = state.b4Levels || {};
    return (state.lvlB4LevelId && bm[state.lvlB4LevelId]) || bm[Object.keys(bm)[0]] || null;
  }
  const levels = state.levels || null;
  if (levels && Object.keys(levels).length) {
    const ep = (state.episodes || []).find((e) => e.id === state.currentEpisodeId);
    const ref = ep && typeof ep.level === 'string' ? ep.level : null;
    if (ref && levels[ref]) return levels[ref];
    const firstKey = Object.keys(levels)[0];
    return levels[firstKey] || null;
  }
  return state.level || null;
}

// (levelCastIds / levelObjects: see the D6 visibility rules below.)

// BETA-2 P5: a friendly-name resolver across ALL bundled levels' object
// records. Victory keepsakes are threaded from earlier levels, so the
// per-level objects map alone renders raw obj_ ids.
function allLevelObjects(state) {
  const levels = state.levels || {};
  const merged = {};
  Object.keys(levels).forEach((lid) => {
    const rec = levels[lid] && levels[lid].objects;
    if (rec && typeof rec === 'object') Object.assign(merged, rec);
  });
  if (state.betaVersion === 4 && state.b4Levels) {
    Object.keys(state.b4Levels).forEach((lid) => {
      const rec = state.b4Levels[lid] && state.b4Levels[lid].objects;
      if (rec && typeof rec === 'object') Object.assign(merged, rec);
    });
  }
  return merged;
}

// Never show a raw object id to the player if a display record is missing.
function fallbackObjectName(id) {
  return String(id || '').replace(/^(obj|ctn|char)_/, '').replace(/_/g, ' ');
}

function levelObjects(state) {
  const L = getLevel(state);
  // Merge canonical records from all bundled levels underneath this level's
  // own object records so a carried item is never reduced to a raw obj_ id.
  const base = { ...allLevelObjects(state), ...((L && L.objects) || {}) };
  // D6: world effects (quest stage completions) may rewrite an object's
  // description — the visible, inspectable record of progress. Merge the
  // per-level-instance overrides over the bundled records.
  const overrides = state.lvlObjectDesc || {};
  if (!Object.keys(overrides).length) return base;
  const merged = { ...base };
  for (const [id, desc] of Object.entries(overrides)) {
    if (merged[id]) merged[id] = { ...merged[id], description: desc };
  }
  return merged;
}

// D6: Lek's three moral stances — the modernized priority list (from the
// canonical ten: #1 the till vs. the free readings, #8/#10 the notebook of
// words + the unsent letter, #9/#7 the voice + the strip's books). Every
// (item × scene) pair offers exactly these three actions; choosing one is a
// role-playing decision about who Lek is, NEVER a quest gate — ANY stance on
// the right pair advances the quest. Labels with {item}/{scene} interpolate
// object/character names; quest stages carry bespoke labels for their pair.
const LEK_STANCES = [
  { key: 'give', name: 'the free readings', tpl: 'Give {scene} {item} and ask nothing for it' },
  { key: 'keep', name: 'what is his stays his', tpl: 'Keep {item} in his pocket — {scene} can wait' },
  { key: 'work', name: 'the voice is a wage', tpl: 'Put {item} to work for {scene}' },
];

// D6 cast visibility: levels declare `cast` (only the characters the story
// needs); the hidden/added lists move characters in and out of the scene as
// quest stages complete — visible arrivals/departures instead of flags.
// Beta 3 shares Beta 2's container/single-location/power-up world model.
// The two diverge ONLY in quiz timing (Beta 3 quizzes between the FRC's
// action and its result) and how check numbers are displayed (chances).
function isB2Family(state) {
  return !!state && (state.betaVersion === 2 || state.betaVersion === 3 || state.betaVersion === 4);
}
function levelCastIds(state) {
  const L = getLevel(state);
  const chars = state.characters || {};
  let ids = (L && Array.isArray(L.cast) && L.cast.length)
    ? L.cast.filter((id) => chars[id] && id !== 'char_lek')
    : Object.keys(chars).filter((id) => id !== 'char_lek');
  const hidden = new Set(isB2Family(state) ? [] : (state.lvlSceneHidden || []));
  const added = isB2Family(state) ? [] : (state.lvlSceneAdded || []);
  ids = [...ids, ...added.filter((id) => chars[id] && !ids.includes(id))];
  return ids.filter((id) => !hidden.has(id));
}

// D6 scene objects: the level's base list plus quest-stage arrivals, minus
// picked-up/removed ones. The FINAL quest stage may be turn-gated
// ("gateTurns"): its target object only appears in the scene once every FRC
// round is taken — the old invisible win-gate made visible (the quest log
// shows rounds taken/total throughout).
function sceneObjectIds(state) {
  const L = getLevel(state);
  if (!L) return [];
  const base = Array.isArray(L.sceneObjects)
    ? L.sceneObjects
    : (L.sceneObjects || []).flatMap((r) => r.ids || []);
  const hidden = new Set(state.lvlSceneHidden || []);
  const added = state.lvlSceneAdded || [];
  const ids = [...base, ...added.filter((id) => !base.includes(id))]
    .filter((id) => !hidden.has(id));
  const stages = (L.quest && L.quest.stages) || [];
  const final = stages[stages.length - 1];
  if (final && final.gateTurns && !isB2Family(state)) {
    const gateOpen = (state.lvlTurnsTaken || 0) >= ((L.turns || []).length);
    const idx = ids.indexOf(final.target);
    if (!gateOpen && idx > -1) ids.splice(idx, 1);
    if (gateOpen && idx === -1 && !hidden.has(final.target)) ids.push(final.target);
  }
  return ids;
}

// Which quest stages are complete right now (count-based; the stage index IS
// the only progress state, and it is fully reflected in the quest log).
function completedStageIds(state) {
  const L = getLevel(state);
  const stages = (L && L.quest && L.quest.stages) || [];
  const done = state.lvlQuestStage || 0;
  return stages.slice(0, done).map((s) => s.id);
}

// ---------- BETA-2: containers, probabilistic outcomes, turn symmetry ------

// BETA-2 power-ups: three objects, one per stance. They live ONLY in the
// power-up inventory (state.lekPowerUps) — never in story pockets, quest
// stages, or scene containers — and replace keepsakes in beta 2.
const POWER_UP_OBJECTS = [
  { stance: 'give', id: 'powerup_candy_bar', name: 'candy bar', title: 'candy bar', color: 'amber' },
  { stance: 'keep', id: 'powerup_amulet', name: 'amulet', title: 'amulet', color: 'emerald' },
  { stance: 'work', id: 'powerup_energy_drink', name: 'energy drink', title: 'energy drink', color: 'sky' },
];
const POWER_UP_BY_STANCE = Object.fromEntries(POWER_UP_OBJECTS.map((p) => [p.stance, p]));
function formatPowerUpLabel(def, count) {
  return count > 1 ? `${count}x ${def.name}` : def.name;
}
function powerUpList(powerUps) {
  const map = powerUps || {};
  return POWER_UP_OBJECTS.map((def) => {
    const count = map[def.stance] || 0;
    return { ...def, count, label: formatPowerUpLabel(def, count) };
  });
}
// Geometric loot draw: P(n copies) = (1/2)^n for n = 1, 2, 3, ... (50%, 25%,
// 12.5%, 6.25%, ...). Guaranteed minimum of 1 copy — no zero-prize rolls.
function drawPowerUpCount(rng) {
  const rand = rng || Math.random;
  let n = 1;
  while (rand() < 0.5 && n < 64) n += 1;
  return n;
}

// ---------- BETA-2 SINGLE-LOCATION ITEM MODEL (2026-12-21 item 8) ----------
// Canonical state is `lvlItemLocations`: { [itemId]: containerId } — ONE
// container id string per item, never a list. Character ids (including
// 'char_lek') and inanimate `ctn_*` ids are all containers. Containers do NOT
// own item arrays; getContents() scans ALL items and filters by location.
function validContainerIds(state) {
  const L = getLevel(state) || {};
  return new Set([
    'char_lek',
    ...levelCastIds(state),
    ...(L.containers || []).map((c) => c.id),
  ]);
}

function baseCharInventory(state, cid) {
  const L = getLevel(state) || {};
  const ch = (state.characters || {})[cid];
  const override = L.charInventory ? L.charInventory[cid] : undefined;
  return override !== undefined
    ? [...override]
    : (ch && Array.isArray(ch.inventory) ? [...ch.inventory] : []);
}

function computeInitialItemLocations(state) {
  const L = getLevel(state) || {};
  const valid = validContainerIds(state);
  const loc = {};
  const put = (oid, cid) => {
    if (!oid || !valid.has(cid)) return;
    // Last write wins by explicit priority order below; priority order is
    // chosen so an explicit pocket/addition beats a static table listing.
    loc[oid] = cid;
  };
  // 1. Static inanimate container placements.
  for (const c of (L.containers || [])) {
    for (const oid of (c.objectIds || [])) put(oid, c.id);
  }
  // 2. Characters' starting inventories (cast only — non-cast people are not
  // in the scene and must not project items into it).
  for (const cid of levelCastIds(state)) {
    for (const oid of baseCharInventory(state, cid)) put(oid, cid);
  }
  // 3. Lek's dealt pockets (state.lvlInventory if present, else level default).
  const lekInv = Array.isArray(state.lvlInventory)
    ? state.lvlInventory
    : (L.lekInventory || []);
  for (const oid of lekInv) put(oid, 'char_lek');
  // 4. Legacy/in-flight additions and removals (used only to hydrate a save
  // from before lvlItemLocations existed; new play uses syncLocationFields).
  for (const [cid, ids] of Object.entries(state.lvlCharInvAdditions || {})) {
    for (const oid of (ids || [])) put(oid, cid);
  }
  for (const oid of (state.lvlCharInvRemoved || [])) {
    if (loc[oid] && baseCharInventory(state, loc[oid]).includes(oid)) delete loc[oid];
  }
  return loc;
}

function getItemLocations(state) {
  const L = getLevel(state);
  const initial = computeInitialItemLocations(state);
  const stored = state.lvlItemLocations;
  if (!stored || typeof stored !== 'object') return initial;
  const valid = validContainerIds(state);
  const merged = { ...initial };
  const localObjs = (L && L.objects) || {};
  for (const [oid, cid] of Object.entries(stored)) {
    // Ignore stale keys left over from another level's location map — an item
    // unknown to this level must not leak into its scene or badges.
    if (!Object.prototype.hasOwnProperty.call(initial, oid) && !Object.prototype.hasOwnProperty.call(localObjs, oid)) continue;
    if (typeof cid === 'string' && valid.has(cid)) merged[oid] = cid;
    else if (cid == null) delete merged[oid];
  }
  return merged;
}

function getItemLocation(state, itemId) {
  const loc = getItemLocations(state);
  return loc[itemId] || null;
}

// items: Array<{id, location}> OR map {id: location}. Pure location scan.
function getContents(container, items) {
  const cid = typeof container === 'string' ? container : (container && container.id);
  const list = Array.isArray(items)
    ? items
    : Object.entries(items || {}).map(([id, location]) => ({ id, location }));
  return list.filter((it) => it && it.location === cid);
}

function itemRecordsForLocations(state, locations) {
  const objs = levelObjects(state);
  return Object.entries(locations || {}).map(([id, location]) => ({
    id,
    location, // single container id string — never an array
    ...(objs[id] || {}),
    name: (objs[id] || {}).name || fallbackObjectName(id),
    description: (objs[id] || {}).description || '',
  }));
}

function getContentsIds(state, cid) {
  return getContents(cid, Object.entries(getItemLocations(state)).map(([id, location]) => ({ id, location }))).map((x) => x.id);
}

// Derive the legacy summary fields from the ONE location map so any older
// reader sees the same single-location truth (never parallel truth).
function syncLocationFields(state, locations) {
  const baseMap = {};
  for (const cid of levelCastIds(state)) baseMap[cid] = new Set(baseCharInventory(state, cid));
  const lvlInventory = [];
  const additions = {};
  const removed = [];
  for (const [cid, base] of Object.entries(baseMap)) {
    const held = getContents(cid, Object.entries(locations).map(([id, location]) => ({ id, location }))).map((x) => x.id);
    const add = held.filter((id) => !base.has(id));
    if (add.length) additions[cid] = add;
    for (const id of base) if (locations[id] !== cid) removed.push(id);
  }
  for (const [oid, cid] of Object.entries(locations)) {
    if (cid === 'char_lek') lvlInventory.push(oid);
  }
  return {
    lvlItemLocations: { ...locations },
    lvlInventory,
    lvlCharInvAdditions: additions,
    lvlCharInvRemoved: removed,
  };
}

// Container view object with a real getContents() method that scans all items.
// Non-enumerable so JSON snapshots/serialization stay clean plain data.
function attachGetContents(containerView, state) {
  Object.defineProperty(containerView, 'getContents', {
    enumerable: false,
    value: () => {
      const records = itemRecordsForLocations(state, getItemLocations(state));
      return getContents(containerView.id, records);
    },
  });
  return containerView;
}

function levelContainers(state) {
  const L = getLevel(state);
  if (!L) return [];
  const loc = getItemLocations(state);
  const isB2 = isB2Family(state);
  const visible = new Set(sceneObjectIds(state));
  return (L.containers || []).map((c) => {
    const ids = isB2
      ? getContentsIds(state, c.id)
      : (c.objectIds || []).filter((id) => visible.has(id));
    const view = {
      id: c.id,
      kind: 'container',
      name: c.name || c.id,
      description: c.description || '',
      picture: c.picture || null,
      objectIds: ids,
      objects: ids.filter((id) => levelObjects(state)[id]).map((id) => {
        const o = levelObjects(state)[id];
        return { id, location: loc[id] || c.id, name: o.name, picture: o.picture, description: o.description || '', penalty: !!o.penalty,
          modifier: o.penalty ? -1 : (!isB2 && (state.lekKeepsakes || []).includes(id) && Array.isArray(o.helps) && o.helps.length ? 1 : 0) };
      }),
    };
    return isB2 ? attachGetContents(view, state) : view;
  });
}

function containerRecord(state, id) {
  return ((getLevel(state) || {}).containers || []).find((c) => c.id === id) || null;
}

// The single container currently holding objectId (from canonical location).
function containerOfObject(state, objectId) {
  const L = getLevel(state) || {};
  if (isB2Family(state)) {
    const cid = getItemLocation(state, objectId);
    if (!cid) return null;
    const ctn = containerRecord(state, cid);
    if (ctn) return ctn;
    return { id: cid, name: (state.characters || {})[cid] ? state.characters[cid].name : cid, kind: (state.characters || {})[cid] ? 'character' : 'container' };
  }
  return ((L.containers || []).find((c) => (c.objectIds || []).includes(objectId)) || null);
}

// A character's carried objects: read straight from item locations in beta 2.
function charCarriedIds(state, cid) {
  if (isB2Family(state)) return getContentsIds(state, cid);
  const base = baseCharInventory(state, cid);
  const additions = (state.lvlCharInvAdditions || {})[cid] || [];
  const removed = new Set(state.lvlCharInvRemoved || []);
  return [...new Set([
    ...base.filter((id) => !removed.has(id)),
    ...additions.filter((id) => !removed.has(id)),
  ])];
}

// BETA-2 difficulty engine. Nonstandard deviation per user spec: 50% of
// outcomes fall within ±1 nsd of the mean, 25% above, 25% below — that is
// exactly the standard-normal interquartile range, so 1 nsd = 0.6745 SD.
// An action succeeds iff the draw beats threshold = difficulty - 5 (nsd):
// difficulty 5 -> 50%, 4 -> 75%, 6 -> 25%.
const NSD = 0.6745;
function gaussDraw(rng) {
  let u = 0;
  while (u === 0) u = rng();
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
// Stance modifiers: three consecutive difficulties, one per stance.
// USER SPEC 2026-12-15: stance modifiers are RANDOMLY ASSIGNED per
// (object, target) pair — a different modifier for each stance, drawn from a
// permutation of {-1, 0, +1}. Deterministic per pair (same pair -> same
// modifiers no matter how often the drawer opens/closes), and each stance's
// value is uniform over {-1, 0, +1}, so a different pair shows a different
// modifier for any given stance with probability 2/3.
const B2_STANCE_VALUES = [-1, 0, 1];
const B2_STANCE_PERMS = [
  [-1, 0, 1], [-1, 1, 0], [0, -1, 1],
  [0, 1, -1], [1, -1, 0], [1, 0, -1],
];
function b2PairHash(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h;
}
function b2StanceMods(state, scene, item) {
  const key = `${state.currentEpisodeId || ''}|${scene}|${item}`;
  return B2_STANCE_PERMS[b2PairHash(key) % B2_STANCE_PERMS.length];
}

// Full action evaluation for a (scene, item) pair: is it the quest pair, and
// the three displayed difficulties (LEK_STANCES order).
function beta2ActionInfo(state, scene, item) {
  const L = getLevel(state) || {};
  const stages = ((L.quest || {}).stages) || [];
  const stageIdx = state.lvlQuestStage || 0;
  const stage = stages[stageIdx] || null;
  const objs = levelObjects(state);
  let match = false;
  if (stage && item === stage.item) {
    if (scene === stage.target) match = true;
    else {
      // the target object may sit inside a container — selecting the
      // container counts as reaching for what it holds.
      const ctn = containerRecord(state, scene);
      if (ctn && getContentsIds(state, scene).includes(stage.target)) match = true;
    }
  }
  // USER SPEC 2026-12-15: right/wrong pair is NOT a factor in the skill
  // check. difficulty = 5 + stance_modifier - median_modifier, where
  // median_modifier = container_penalty + phase_penalty with POSITIVE numbers
  // better: container penalty -1 (never blocks, only shifts roll threshold),
  // final-stage phase penalty -1. Power-up +1 is applied per press.
  const phase_penalty = stageIdx === stages.length - 1 ? -1 : 0;
  // Median modifier has EXACTLY two inputs: container penalty and phase
  // penalty. Power-ups (+1 chance / -1 diff on one stance press) never enter
  // the median calculation.
  let container_penalty = 0;
  let penaltyIds = [];
  {
    let heldIds = [];
    heldIds = getContentsIds(state, scene);
    penaltyIds = heldIds.filter((id) => objs[id] && objs[id].penalty);
    if (penaltyIds.length) container_penalty = -1;
  }
  const median = container_penalty + phase_penalty;
  const base = 5 - median; // the median difficulty (stance modifiers vary around it)
  const stanceMods = b2StanceMods(state, scene, item);
  const difficulties = LEK_STANCES.map((st, i) => base + stanceMods[i]);
  return { match, stage, stageIdx, stages, difficulties, base, stanceMods, penaltyIds,
    breakdown: { container: container_penalty, phase: phase_penalty, median } };
}

// Per-turn result of the FRC's action (step 4): content-driven — level.json
// carries a turnResults map keyed by turn id. The FRC and Lek obey the SAME
// deterministic rule engine: outcome = f({scene; object; choice}).
function levelTurnResult(state, turn) {
  const L = getLevel(state);
  const map = (L && L.turnResults) || {};
  if (!turn) return { speaker: null, line: 'The night passes a notch.', bubble: '' };
  const r = map[turn.id] || { speaker: null, line: 'The night passes a notch.', bubble: '' };
  // D6 FRC GOAL: the foregrounded character pursues their own want with
  // entangled preconditions (quest stages the PLAYER must complete first —
  // the turn-based contract: what the other player needs from your turn is
  // visible in the quest log). From the goal turn ONWARD (script order — the
  // night's canonical arc), every one of their attempts uses the success
  // line the moment the preconditions are met: the FRC keeps pursuing the
  // want, so a player who does the groundwork mid-level still sees the
  // payoff. Before the goal turn, or with preconditions unmet, the plain
  // result plays and the want goes unmet — the level continues; Lek can
  // still win afterwards.
  const fg = (L && L.frcGoal) || null;
  if (fg && turn) {
    const script = L.turns || [];
    const goalIdx = script.findIndex((t) => t.id === fg.turn);
    const turnIdx = script.findIndex((t) => t.id === turn.id);
    const eligible = goalIdx >= 0 && (turnIdx >= goalIdx || state.lvlFrcGoalPassed);
    if (eligible) {
      const done = completedStageIds(state);
      const ready = (fg.needsStages || []).every((sid) => done.includes(sid));
      // Once-only is latched separately: the reward object may already ride
      // in the FRC's carried inventory (stage B's obj_X can BE the reward —
      // lvl_016), which must not suppress the one success line.
      if (ready && !state.lvlFrcGoalGiven && fg.rewardObject) {
        return { speaker: r.speaker || null, line: fg.line, bubble: fg.rewardBubble || '' };
      }
    }
  }
  // Grant turns cycle with the FRC rotation until the level is won, so an
  // already-owned object must not be "received" again (user report
  // 2026-12-01: the change-machine key "received" on every repeat of
  // kwang_turn_6). The inventory itself dedups; this fixes the fiction.
  const grants = r.addToLek || [];
  if (grants.length > 0 && grants.every((x) => (state.lvlInventory || []).includes(x))) {
    return { ...r, bubble: '' };
  }
  return r;
}

// Inventory effects of an FRC turn result: turnResults entries may carry
// addToLek/removeFromLek (same shape as outcome rules). Applied when the
// result is presented — after the quiz rating or the no-card path — so a
// "Received: …" bubble is mechanically true. 2026-11-26 fix: five Pak Soi turn
// results handed Lek items in the fiction that never reached lvlInventory,
// making levels look unwinnable (the promised object has no button).
function turnResultEffects(state, turn) {
  const L = getLevel(state);
  const map = (L && L.turnResults) || {};
  if (isB2Family(state)) {
    const locations = { ...getItemLocations(state) };
    const valid = validContainerIds(state);
    const r2 = turn ? map[turn.id] : null;
    const moveItems = (r2 && r2.moveItems) || {};
    for (const [oid, dest] of Object.entries(moveItems)) {
      if (typeof dest === 'string' && valid.has(dest)) locations[oid] = dest;
    }
    const add = (r2 && r2.addToLek) || [];
    for (const oid of add) locations[oid] = 'char_lek';
    const fallbackCtn = (L.containers && L.containers[0] && L.containers[0].id) || L.frc || 'char_lek';
    for (const oid of ((r2 && r2.removeFromLek) || [])) {
      if (locations[oid] === 'char_lek' && !(oid in moveItems) && !add.includes(oid)) locations[oid] = fallbackCtn;
    }
    let goalGiven = {};
    const fg = (L && L.frcGoal) || null;
    if (fg && turn && fg.rewardObject) {
      const script = L.turns || [];
      const goalIdx = script.findIndex((t) => t.id === fg.turn);
      const turnIdx = script.findIndex((t) => t.id === turn.id);
      const eligible = goalIdx >= 0 && (turnIdx >= goalIdx || state.lvlFrcGoalPassed);
      if (eligible && (fg.needsStages || []).every((sid) => completedStageIds(state).includes(sid))) {
        if (!state.lvlFrcGoalGiven) {
          locations[fg.rewardObject] = L.frc;
          goalGiven = { lvlFrcGoalGiven: true };
        }
      }
    }
    return { ...syncLocationFields(state, locations), ...goalGiven };
  }
  const r = turn ? map[turn.id] : null;
  const add = (r && r.addToLek) || [];
  const rem = (r && r.removeFromLek) || [];
  let patch = {};
  if (add.length || rem.length) {
    let inv = (state.lvlInventory || []).filter((i) => !rem.includes(i));
    for (const x of add) if (!inv.includes(x)) inv.push(x);
    patch = { lvlInventory: inv };
  }
  // D6: FRC goal reward lands in the FRC's carried inventory (inspectable via
  // the long-press character frame) — once only, on the same from-the-goal-
  // -turn-onward condition as the success line above.
  const fg = (L && L.frcGoal) || null;
  if (fg && turn && fg.rewardObject) {
    const script = L.turns || [];
    const goalIdx = script.findIndex((t) => t.id === fg.turn);
    const turnIdx = script.findIndex((t) => t.id === turn.id);
    const eligible = goalIdx >= 0 && (turnIdx >= goalIdx || state.lvlFrcGoalPassed);
    if (eligible) {
      const done = completedStageIds(state);
      const ready = (fg.needsStages || []).every((sid) => done.includes(sid));
      if (ready && !state.lvlFrcGoalGiven) {
        const additions = { ...(state.lvlCharInvAdditions || {}) };
        if (!(additions[L.frc] || []).includes(fg.rewardObject)) {
          additions[L.frc] = [...(additions[L.frc] || []), fg.rewardObject];
        }
        patch = { ...patch, lvlCharInvAdditions: additions, lvlFrcGoalGiven: true };
      }
    }
  }
  return patch;
}

function startLevelState(state, episode) {
  // Resolve the level being STARTED, not the stale currentEpisodeId: both
  // callers (onStartEpisode, onTapNextScenario) fire while the old id is still
  // in state, and the returned patch swaps it afterwards. Reading getLevel off
  // the old id dealt the previous level's inventory (2026-11-26: a fresh start
  // into lvl_005 opened with lvl_001's pocket items).
  const L = getLevel({ ...state, ...(state.betaVersion === 4 ? { lvlB4LevelId: episode.level || state.lvlB4LevelId } : {}), currentEpisodeId: episode.id });
  const opening = L ? L.opening : [{ character: null, place: null, dialogue: 'The level content failed to load.' }];
  const baseInv = L ? (L.lekInventory || []) : [];
  const draft = isB2Family(state) ? computeInitialItemLocations({
    ...state,
    lvlItemLocations: null,
    lvlInventory: baseInv,
    lvlCharInvAdditions: {},
    lvlCharInvRemoved: [],
  }) : null;
  return {
    currentView: 'level',
    currentEpisodeId: episode.id,
    lvlPhase: 'narrator',
    lvlNarratorQueue: opening,
    lvlNarratorIndex: 0,
    lvlAfterNarrator: 'charTurn',
    lvlTurnIndex: 0,
    lvlTurnsUsed: [],
    lvlTurnsTaken: 0,
    lvlCurrentTurn: null,
    lvlQuizTag: null,
    // Dealt pockets (exactly 3) plus persistent keepsakes won in earlier
    // episodes (the reward of one level is the preliminary object of another).
    lvlInventory: L ? [...new Set(isB2Family(state)
      ? (L.lekInventory || [])
      : [...(L.lekInventory || []), ...(state.lekKeepsakes || [])])] : [],
    // D6 quest state. The ONLY progress marker is the stage index; everything
    // it implies is mirrored visibly: the quest log (stages + collected
    // clues), the scene (arrivals/departures/description rewrites) and
    // Lek's pockets. No invisible flags decide outcomes.
    lvlQuestStage: 0,
    lvlStageAttempts: 0,
    lvlQuestClues: [],
    lvlSceneHidden: [],
    lvlSceneAdded: [],
    // The night's arc latch for the FRC goal (see onLevelCharTurnDone), and
    // the once-only latch for its success (the line is shown a single time).
    lvlFrcGoalPassed: false,
    lvlFrcGoalGiven: false,
    lvlObjectDesc: {},
    lvlCharInvAdditions: {},
    lvlCharInvRemoved: isB2Family(state) ? [] : (state.lvlCharInvRemoved || []),
    ...(isB2Family(state) ? {
      lvlItemLocations: draft,
      lvlQuestStanceCounts: { give: 0, keep: 0, work: 0 },
      lvlPowerUpAwarded: false,
      lvlLastPowerUpAward: null,
    } : {}),
    lvlResult: null,
    lvlSelectedScene: null,
    lvlSelectedItem: null,
    lvlExpanded: null,
    lvlExpandedItem: null,
    vocabReviewCardId: null,
    showingAnswer: false,
    episodePlays: { ...(state.episodePlays || {}), [episode.id]: ((state.episodePlays || {})[episode.id] || 0) + 1 },
    ...(state.betaVersion === 4 ? {
      betaVersion: 4,
      ...(state.b4Levels ? { b4Levels: state.b4Levels } : {}),
      ...b4InitialFields(state, L),
      ...(state.b4TagMap ? {
        tags: { ...(state.b4DefaultTags || state.tags || {}), ...state.b4TagMap },
        tagMeta: { ...(state.b4DefaultTagMeta || state.tagMeta || {}), ...(state.b4TagMetaMap || {}) },
        b4DefaultTags: state.b4DefaultTags || state.tags,
        b4DefaultTagMeta: state.b4DefaultTagMeta || state.tagMeta,
      } : {}),
    } : (state.b4DefaultTags ? { tags: state.b4DefaultTags, tagMeta: state.b4DefaultTagMeta } : {})),
  };
}

// Does a situation tag have a servable card right now? EXACT v1 due check
// (isCardDue): again-queue, failedToday, or dueDate <= today. 2026-12-01: the
// old `lastReviewed === today && interval <= 1` clause also matched cards
// LEARNED today (good on a new card = interval 1 = due tomorrow), serving
// them a day early — v1 expresses "failed earlier today" via the failedToday
// stat flag, which is what isCardDue reads.
function tagHasDueCard(state, env, tagId) {
  const cards = state.cards || [];
  const stats = state.cardStats || {};
  const againQueue = state.againQueue || [];
  const today = getEffectiveDay(env, state.dateshift || 0);
  const vocabIds = new Set((state.tags || {})[tagId] || []);
  return cards.some((c) => {
    if (!vocabIds.has(c.vocabId)) return false;
    const s = getCardStats(c, stats);
    if (!s || s.lastReviewed === null) return false;
    return isCardDue(s, today, againQueue.includes(c.id));
  });
}

function tagHasNewCard(state, env, tagId) {
  const cards = state.cards || [];
  const stats = state.cardStats || {};
  const vocabIds = new Set((state.tags || {})[tagId] || []);
  return cards.some((c) => vocabIds.has(c.vocabId) && !getCardStats(c, stats));
}

// FRC CHOOSES HER ACTION TO REVIEW VOCAB (D5, backlog item 2 — flexible
// order for real gameplay): score EVERY turn's situation tag by live review
// urgency and act where the need is greatest, instead of walking the script
// in fixed order. EXACT v1 due semantics (isCardDue — the failed-earlier-
// today case is the failedToday flag, carried by the again queue):
//   again-cards in tag   -> 4 pts each (most urgent)
//   due/overdue cards    -> 2 pts each (incl. failedToday)
//   new cards under quota-> 1 pt
// Ties rotate by script position from lvlTurnIndex so pacing still walks
// through the whole script over a playthrough. All-zero scores (nothing to
// review anywhere) -> next scripted turn.
function turnTagUrgency(state, env, tagId) {
  const cards = state.cards || [];
  const stats = state.cardStats || {};
  const againQueue = state.againQueue || [];
  const today = getEffectiveDay(env, state.dateshift || 0);
  const vocabIds = new Set((state.tags || {})[tagId] || []);
  let score = 0;
  for (const c of cards) {
    if (!vocabIds.has(c.vocabId)) continue;
    if (againQueue.includes(c.id)) { score += 4; continue; }
    const s = getCardStats(c, stats);
    if (!s || s.lastReviewed === null) { score += 1; continue; }
    if (isCardDue(s, today, false)) { score += 2; continue; }
  }
  return score;
}

// Directly servable DUE card for a situation tag — the exact steps 1-3 of
// pickLevelQuizCard (again cards in queue order, then reviewed due cards in
// tag with no cooldown filter, most overdue first, partner-locked excluded).
// Returns { card, dueDate, againRank } or null when the tag has no due card
// it can review without falling through to the valve/new-card fallbacks.
function pickDirectDueCardForTag(state, env, tagId) {
  const cards = state.cards || [];
  const stats = state.cardStats || {};
  const againQueue = state.againQueue || [];
  const today = getEffectiveDay(env, state.dateshift || 0);
  const vocabIds = new Set((state.tags || {})[tagId] || []);
  const tagCards = cards.filter((c) => vocabIds.has(c.vocabId));
  if (!tagCards.length) return null;

  for (let ai = 0; ai < againQueue.length; ai++) {
    const againCard = tagCards.find((c) => c.id === againQueue[ai]);
    if (againCard) return { card: againCard, dueDate: -Infinity, againRank: ai };
  }
  const lockedVocabIds = new Set();
  for (const againCardId of againQueue) {
    const againCard = cards.find((c) => c.id === againCardId);
    if (againCard) lockedVocabIds.add(againCard.vocabId);
  }
  const reviewedDue = tagCards.filter((card) => {
    if (lockedVocabIds.has(card.vocabId)) return false;
    const s = getCardStats(card, stats);
    if (!s || s.lastReviewed === null) return false;
    return isCardDue(s, today, false);
  }).sort((a, b) => getCardDueDate(a, stats, againQueue) - getCardDueDate(b, stats, againQueue));
  if (reviewedDue.length) {
    return { card: reviewedDue[0], dueDate: getCardDueDate(reviewedDue[0], stats, againQueue), againRank: -1 };
  }
  return null;
}

// FRC action selection (2026-12-28 user spec): take the action tagged with
// the MOST OVERDUE due vocabulary, POTENTIALLY REPEATING ACTIONS. Each FRC
// turn quizzes ONE card, while a rich situation tag holds many due cards —
// locking each action after one use per script cycle starved the remaining
// due cards in that tag and forced later actions into the overpressure valve.
// So: while ANY turn directly serves due vocabulary, pick among those turns
// by most overdue due card (again queue first, then earliest due date), and
// never exclude a turn merely because it was already used. Only once no turn
// directly serves due vocab do we fall back to the unused-turn urgency walk
// (new cards if the valve is closed, or valve-served global due cards if the
// level's own due tags are exhausted).
function chooseLevelTurn(state, env) {
  if (state.betaVersion === 4) return b4ChooseTurn(state, env);
  const turns = (getLevel(state) || {}).turns || (getLevel(state) || {}).noiTurns || [];
  if (turns.length === 0) return { turn: null, nextIndex: (state.lvlTurnIndex || 0) + 1 };
  const start = (state.lvlTurnIndex || 0) % turns.length;
  const used = state.lvlTurnsUsed || [];
  const useCounts = {};
  for (const id of used) useCounts[id] = (useCounts[id] || 0) + 1;

  const dueTurns = [];
  for (let idx = 0; idx < turns.length; idx++) {
    const t = turns[idx];
    const due = pickDirectDueCardForTag(state, env, t.tag);
    if (due) dueTurns.push({ t, idx, due, cnt: useCounts[t.id] || 0 });
  }
  if (dueTurns.length) {
    dueTurns.sort((a, b) => {
      // Again-queued cards are always the most urgent; within again cards,
      // preserve queue order. Then earliest due date = most overdue.
      const aA = a.due.againRank >= 0 ? 0 : 1, bA = b.due.againRank >= 0 ? 0 : 1;
      if (aA !== bA) return aA - bA;
      if (aA === 0 && a.due.againRank !== b.due.againRank) return a.due.againRank - b.due.againRank;
      if (a.due.dueDate !== b.due.dueDate) return a.due.dueDate - b.due.dueDate;
      // Equal urgency: spread over least-taken actions, then rotation order.
      if (a.cnt !== b.cnt) return a.cnt - b.cnt;
      const da = (a.idx - start + turns.length) % turns.length;
      const db = (b.idx - start + turns.length) % turns.length;
      return da - db;
    });
    return { turn: dueTurns[0].t, nextIndex: dueTurns[0].idx + 1 };
  }

  let pool = turns.map((t, idx) => ({ t, idx })).filter((s) => !used.includes(s.t.id));
  if (!pool.length) pool = turns.map((t, idx) => ({ t, idx })); // new cycle
  let best = null;
  let bestScore = -1;
  let bestDist = Infinity;
  for (const s of pool) {
    const sc = turnTagUrgency(state, env, s.t.tag);
    const d = (s.idx - start + turns.length) % turns.length;
    if (sc > bestScore || (sc === bestScore && d < bestDist)) {
      best = s; bestScore = sc; bestDist = d;
    }
  }
  return { turn: best.t, nextIndex: best.idx + 1 };
}

// Consumption wrapper: takes the chosen turn AND records it in the cycle.
// Every site that enters a charTurn uses this.
function takeLevelTurn(state, env) {
  const res = chooseLevelTurn(state, env) || {};
  const { turn, nextIndex } = res;
  return {
    turn,
    nextIndex,
    used: [...(state.lvlTurnsUsed || []), turn ? turn.id : null].filter(Boolean),
    ...(res.b4Patch ? { b4Patch: res.b4Patch } : {}),
  };
}

// Quiz for the FRC's action — EXACT v1 semantics (getQuizCardForTag + the
// onTapNextLine OVERPRESSURE VALVE), adapted only to the level flow's
// situation tag. 2026-12-01 rewrite: v2's deviations (cooldown filter on
// in-tag due cards, a same-day `interval <= 1` due clause, and tag-new cards
// ahead of the global due fallback) let NEW cards jump ahead of episode due
// cards and served interval-1 cards a day early. v1's order, preserved:
//   1. AGAIN cards in tag, queue order — always first (v1 bypasses the delay
//      counter AND the quiz cooldown for in-episode again cards)
//   2. partner cards of an again-locked vocabId are locked out (v1 rule)
//   3. reviewed DUE cards in tag, most overdue first — v1's isCardDue (the
//      failed-earlier-today case is the failedToday flag, set only on
//      quality < 3; again cards are already covered by step 1)
//   4. OVERPRESSURE VALVE: when counters.due > counters.new, NO new card may
//      enter — serve the globally most-due card instead (v1: getGlobalDueCard,
//      the only place the lastQuizCardIds cooldown applies)
//   5. new card for this tag (valve closed — backlog fits the allowance)
//   6. global due fallback (tag exhausted)
//   7. any new card
function pickLevelQuizCard(state, env, tagId) {
  const cards = state.cards || [];
  const stats = state.cardStats || {};
  const againQueue = state.againQueue || [];
  const againDelayCounter = state.againDelayCounter || 0;
  const vocabIds = new Set((state.tags || {})[tagId] || []);
  const tagCards = cards.filter((c) => vocabIds.has(c.vocabId));
  const globalDue = () => getGlobalDueCard(state, env);

  // 1-3. Direct in-tag due review (shared helper with chooseLevelTurn so the
  // action chooser and the quiz picker never disagree on what is due).
  const direct = pickDirectDueCardForTag(state, env, tagId);
  if (direct) return direct.card;

  if (tagCards.length > 0) {
    // 2. Lock partner cards that share a vocabId with an again card (v1).
    const lockedVocabIds = new Set();
    for (const againCardId of againQueue) {
      const againCard = cards.find((c) => c.id === againCardId);
      if (againCard) lockedVocabIds.add(againCard.vocabId);
    }
    const available = tagCards.filter((card) => {
      if (againQueue.includes(card.id) && againDelayCounter > 0) return false;
      if (lockedVocabIds.has(card.vocabId)) return false;
      return true;
    });

    // 4. OVERPRESSURE VALVE (v1): Due > New → no new cards; serve the
    //    globally most-due card instead. `due > new` guarantees due ≥ 1, so
    //    getGlobalDueCard finding nothing is defensive-only; fall through to
    //    the new-card pick in that impossible case.
    const counters = calculateCounters(state, env);
    if (counters.due > counters.new) {
      const dueCard = globalDue();
      if (dueCard) return dueCard;
    } else {
      // 5. New cards for this tag (v1: offered only when the valve is closed).
      const newCards = available.filter((card) => {
        const s = getCardStats(card, stats);
        return !s || s.lastReviewed === null;
      });
      if (newCards.length) return newCards[0];
    }
  }

  // 6./7. Fallbacks for a tag with no cards (v2 extension over v1's null).
  const g = globalDue();
  if (g) return g;
  return cards.find((c) => !getCardStats(c, stats)) || null;
}

// D6 choice templates: EXACTLY the three stances, always. The choice of
// stance is role-playing (which Lek shows up tonight), disconnected from
// quest completion: any stance on the stage's correct (item, target) pair
// advances the quest. Quest stages carry bespoke labels for their own pair —
// the written moral dilemma; every other pair uses the canonical templates.
function getLevelChoices(state, scene, item) {
  if (state.betaVersion === 4) return b4GetLevelChoices(state, scene, item);
  const L = getLevel(state) || {};
  const chars = state.characters || {};
  const objs = levelObjects(state);
  const stage = ((L.quest && L.quest.stages) || [])[state.lvlQuestStage || 0];
  const ctn = containerRecord(state, scene);
  const itemName = (objs[item] || {}).name || item;
  const sceneName = (chars[scene] || objs[scene] || (ctn && { name: ctn.name }) || {}).name || scene;
  const fill = (tpl) => tpl.replace(/\{item\}/g, itemName).replace(/\{scene\}/g, sceneName);
  const bespoke = stage && stage.item === item && stage.target === scene && stage.actions;
  // BETA-2: inanimate containers get inanimate-appropriate options (beta-1
  // gaff: people-style options on objects).
  const tplFor = (st) => {
    if (ctn) {
      if (st.key === 'give') return 'Leave {item} with {scene}';
      if (st.key === 'work') return 'Put {item} to work on {scene}';
      return st.tpl;
    }
    return st.tpl;
  };
  const options = LEK_STANCES.map((st) => ({
    label: fill((bespoke && bespoke[st.key]) || tplFor(st)),
    stance: st.name,
  }));
  // BETA-2 / BETA-3: three stance modifiers on the same underlying check.
  // Beta 2 displays difficulty (lower = easier); Beta 3 displays chances =
  // 10 - difficulty (higher = easier), and power-ups as +1 chance on that one
  // stance. Internal difficulties are untouched so probabilities never move.
  if (isB2Family(state)) {
    const info = beta2ActionInfo(state, scene, item);
    const pu = powerUpList(state.lekPowerUps);
    options.forEach((o, i) => {
      if (state.betaVersion === 3) {
        const chance = 10 - info.difficulties[i];
        o.chance = chance;
        o.powerUp = { ...pu[i], chance: chance + 1, bonus: 1, label: pu[i].count > 0 ? pu[i].label : pu[i].name };
      } else {
        o.difficulty = info.difficulties[i];
        o.powerUp = { ...pu[i], difficulty: info.difficulties[i] - 1, label: pu[i].count > 0 ? pu[i].label : pu[i].name };
      }
    });
  }
  return options;
}

function buildLevelProps(state, env) {
  if (state.currentView !== 'level') return null;
  const L = getLevel(state);
  if (!L) return { phase: 'missing' };
  const chars = state.characters || {};
  const objs = levelObjects(state);
  const placesMap = state.places || {};
  const pic = (p) => p || null;
  const p = { phase: state.lvlPhase, title: L.title };
  // D6 quest log — the explicit, always-visible objective. Stages with their
  // done/current state, the clues collected so far, the FRC's own goal and
  // its state, and the rounds taken/total (the visible win-gate).
  const q = L.quest || { statement: '', stages: [] };
  const stageIdx = state.lvlQuestStage || 0;
  const doneIds = completedStageIds(state);
  const fg = L.frcGoal || null;
  p.quest = {
    statement: q.statement || '',
    stages: (q.stages || []).map((s, i) => ({
      id: s.id,
      objective: s.objective || '',
      // 2026-12-24 tweak: the logbook shows what the player HAS (done-stage
      // memories), never upcoming stage objectives — those read as a spoiler
      // checklist and remove the clue-assembly mechanic.
      memory: s.afterLine || s.bubble || '',
      done: i < stageIdx,
      current: i === stageIdx,
      gateTurns: !!s.gateTurns,
    })),
    clues: state.lvlQuestClues || [],
    rounds: { taken: state.lvlTurnsTaken || 0, total: ((L.turns || []).length) },
    frcGoal: fg ? {
      who: (chars[fg.who || L.frc] || {}).name || '',
      objective: fg.objective || '',
      met: (fg.needsStages || []).every((sid) => doneIds.includes(sid)),
    } : null,
  };
  if (state.betaVersion === 4) p.quest = b4LogbookProps(state, L);
  // Place art for the level's location — shown large on dialogue screens so
  // the generated place murals are actually visible during play (2026-11-23
  // user feedback: place art never appeared in the level flow).
  const place = placesMap[L.location] || {};
  p.placeName = place.name || null;
  p.placePicture = pic(place.picture);

  if (state.lvlPhase === 'narrator') {
    const line = (state.lvlNarratorQueue || [])[state.lvlNarratorIndex || 0];
    if (line) {
      p.line = line;
      p.lineIndex = state.lvlNarratorIndex || 0;
      p.lineTotal = (state.lvlNarratorQueue || []).length;
      p.speakerName = line.character && chars[line.character] ? chars[line.character].name : 'Narrator';
      p.speakerPicture = line.character && chars[line.character] ? pic(chars[line.character].picture) : '/img/narrator.jpg';
    }
  }
  if (state.lvlPhase === 'charTurn' && state.lvlCurrentTurn) {
    const t = state.lvlCurrentTurn;
    p.turn = {
      ...t,
      tagName: (state.tagMeta || {})[t.tag] ? state.tagMeta[t.tag].name : t.tag,
      targetName: t.target ? (t.target.type === 'character' ? (chars[t.target.id] || {}).name || t.target.id : t.target.type === 'container' ? (containerRecord(state, t.target.id) || {}).name || t.target.id : (objs[t.target.id] || {}).name || t.target.id) : '',
      usesName: (objs[t.uses] || {}).name || t.uses,
      speakerName: (chars[t.speaker] || chars[(L || {}).frc] || {}).name || '???',
      speakerPicture: pic((chars[t.speaker] || chars[(L || {}).frc] || {}).picture),
    };
    if (state.betaVersion === 4) { p.turn.b4Beats = (state.lvlB4PreBeats || []).map((b) => ({ ...b, speakerName: b.speaker && state.characters[b.speaker] ? state.characters[b.speaker].name : null, speakerPicture: b.speaker && state.characters[b.speaker] ? state.characters[b.speaker].picture : null })); p.turn.actionTag = t.actionTag || null; }
  }
  if (state.lvlPhase === 'playerMove') {
    const sceneCards = [
      ...levelCastIds(state).map((id) => ({ id, kind: 'character', name: chars[id].name, picture: chars[id].picture, description: chars[id].description || '' })),
      ...sceneObjectIds(state).map((id) => objs[id] ? { id, kind: 'object', name: objs[id].name, picture: objs[id].picture, description: objs[id].description || '' } : null).filter(Boolean),
    ];
    const targetCtnCards = (L.containers || [])
      .filter((c) => ((L.quest && L.quest.stages) || []).some((st) => st.target === c.id) && !sceneCards.some((x) => x.id === c.id))
      .map((c) => ({ id: c.id, kind: 'container', name: c.name, picture: c.picture, description: c.description || '' }));
    p.move = {
      sceneCards: [...sceneCards, ...targetCtnCards],
      inventoryCards: (state.lvlInventory || []).map((id) => objs[id] ? { id, kind: 'object', name: objs[id].name, picture: objs[id].picture, description: objs[id].description || '' } : null).filter(Boolean),
      keepsakeIds: state.lekKeepsakes || [],
      selectedScene: state.lvlSelectedScene || null,
      selectedItem: state.lvlSelectedItem || null,
      canChoose: !!(state.lvlSelectedScene && state.lvlSelectedItem),
    };
  }
  // BETA-2: the container scene — computed in EVERY interactive phase so it
  // can stay on screen (disabled) during the FRC's turn: the visual statement
  // that FRC and Lek are symmetric players. People are containers (badge rows
  // of what they carry); inanimate containers hold the scene objects; Lek
  // rides in a fixed footer, his pockets the only other selectable things.
  if (isB2Family(state) && ['playerMove', 'charTurn', 'result', 'choices'].includes(state.lvlPhase)) {
    // Badges read their single `location` from the canonical map; container
    // contents come from getContents() scanning all item records.
    const loc = getItemLocations(state);
    const records = itemRecordsForLocations(state, loc);
    const badge = (rec) => {
      const o = objs[rec.id] || {};
      return {
        id: rec.id,
        location: rec.location, // single container id, never a list
        name: o.name || rec.name || fallbackObjectName(rec.id),
        picture: o.picture,
        description: o.description || '',
        penalty: !!o.penalty,
        modifier: o.penalty ? -1 : 0, // penalty renders ONE chip in View
      };
    };
    const objectsIn = (cid) => getContents(cid, records).map(badge);
    const charContainers = levelCastIds(state).map((cid) => attachGetContents({
      id: cid, kind: 'character', name: chars[cid].name, picture: chars[cid].picture,
      description: chars[cid].description || '',
      objectIds: getContentsIds(state, cid),
      objects: objectsIn(cid),
    }, state));
    p.move = p.move || {};
    p.move.beta2 = true;
    p.move.containers = [...charContainers, ...levelContainers(state)];
    p.move.footer = attachGetContents({
      id: 'char_lek',
      kind: 'character',
      name: (chars.char_lek || {}).name || 'Lek',
      picture: (chars.char_lek || {}).picture || null,
      description: (chars.char_lek || {}).description || '',
      objectIds: getContentsIds(state, 'char_lek'),
      objects: objectsIn('char_lek'),
    }, state);
    p.move.powerUps = powerUpList(state.lekPowerUps);
    if (state.betaVersion === 3) {
      // Grayed-out power-up badges for Lek's inventory footer — ONLY power-ups
      // Lek actually owns (count > 0). Kept out of objects/objectIds/locations
      // so they can never be picked for actions.
      p.move.footer.powerUps = powerUpList(state.lekPowerUps).filter((x) => x.count > 0).map((x) => ({
        id: x.id, name: x.label, count: x.count, stance: x.stance, bonus: 1, isPowerUp: true,
      }));
    }
    p.move.sceneCards = p.move.containers.map((c) => ({ id: c.id, kind: c.kind, name: c.name, picture: c.picture, description: c.description || '' }));
    p.move.inventoryCards = p.move.footer.objects.map((o) => ({ ...o, kind: 'object' }));
    p.move.keepsakeIds = [];
    if (state.lvlPhase === 'playerMove') {
      p.move.selectedScene = state.lvlSelectedScene || null;
      p.move.selectedItem = state.lvlSelectedItem || null;
      p.move.canChoose = !!(state.lvlSelectedScene && state.lvlSelectedItem);
    }
  }
  if (state.lvlPhase === 'choices') {
    const ctnSel = containerRecord(state, state.lvlSelectedScene);
    p.choices = {
      scene: state.lvlSelectedScene,
      sceneName: (chars[state.lvlSelectedScene] || objs[state.lvlSelectedScene] || (ctnSel && { name: ctnSel.name }) || {}).name,
      sceneKind: chars[state.lvlSelectedScene] ? 'character' : (ctnSel ? 'container' : 'object'),
      item: state.lvlSelectedItem,
      itemName: (objs[state.lvlSelectedItem] || {}).name,
      options: getLevelChoices(state, state.lvlSelectedScene, state.lvlSelectedItem),
      breakdown: (isB2Family(state) ? beta2ActionInfo(state, state.lvlSelectedScene, state.lvlSelectedItem).breakdown : null),
      powerUps: isB2Family(state) ? powerUpList(state.lekPowerUps) : [],
    };
  }
  if (state.lvlPhase === 'result' && state.lvlResult) {
    const r = state.lvlResult;
    const stages = ((L && L.quest) || {}).stages || [];
    p.result = {
      speaker: r.speaker,
      speakerName: r.speaker && chars[r.speaker] ? chars[r.speaker].name : 'Narrator',
      speakerPicture: r.speaker && chars[r.speaker] ? pic(chars[r.speaker].picture) : '/img/narrator.jpg',
      line: r.line,
      bubble: r.bubble || '',
      won: (state.lvlQuestStage || 0) >= stages.length && stages.length > 0,
      // 2026-12-15: the continue button names whose move comes NEXT.
      resultSource: state.lvlResultSource,
      powerUpAward: isB2Family(state) ? (state.lvlLastPowerUpAward || null) : null,
      ...(state.betaVersion === 4 ? { b4Beats: (r.b4Beats || null) ? r.b4Beats.map((b) => ({ ...b, speakerName: b.speaker && state.characters[b.speaker] ? state.characters[b.speaker].name : null, speakerPicture: b.speaker && state.characters[b.speaker] ? state.characters[b.speaker].picture : null })) : null } : {}),
    };
  }
  if (state.lvlPhase === 'won') {
    // D6 victory: headline = the final stage's own bubble; reward = the
    // declared level reward (the preliminary object of another episode);
    // plus the night's stance tally — who Lek chose to be, move by move.
    const stages = ((L && L.quest) || {}).stages || [];
    const finalStage = stages[stages.length - 1] || {};
    const rewardId = (L && L.reward) || null;
    const reward = (rewardId && objs[rewardId]) || null;
    const allObjs = allLevelObjects(state);
    const stances = state.lekStances || {};
    if (isB2Family(state)) {
      p.won = {
        headline: finalStage.bubble || null,
        reward: null,
        powerUpAward: state.lvlLastPowerUpAward || null,
        powerUps: powerUpList(state.lekPowerUps),
        inventory: powerUpList(state.lekPowerUps).filter((x) => x.count > 0).map((x) => x.label),
        line: (L && L.wonLine) || null,
        stances: LEK_STANCES.map((st) => ({ name: st.name, key: st.key, count: (state.lvlQuestStanceCounts || {})[st.key] || 0 })).filter((s2) => s2.count > 0),
      };
    } else {
    p.won = {
      headline: finalStage.bubble || null,
      reward: reward ? { name: reward.name, picture: reward.picture, description: reward.description || '' } : null,
      // Keepsakes come from earlier levels — fall back to the global records
      // before ever showing a raw obj_ id.
      inventory: (state.lvlInventory || []).map((id) => (objs[id] || allObjs[id] || {}).name || id),
      line: (L && L.wonLine) || null,
      stances: LEK_STANCES.map((st) => ({ name: st.name, count: stances[st.key] || 0 })).filter((s) => s.count > 0),
    };
    }
  }
  if (state.lvlExpanded) {
    const all = { ...chars, ...objs };
    // BETA-2: inanimate containers are inspectable too (long-tap the row).
    const ctnExp = containerRecord(state, state.lvlExpanded);
    if (!all[state.lvlExpanded] && ctnExp) {
      // 2026-12-08 user report: the expanded view listed EVERY object the
      // container will ever hold, while the row badges only show what is
      // visible now — the two must agree, so the same visibility gate
      // (sceneObjectIds) filters both.
      const idsNow = isB2Family(state) ? getContentsIds(state, ctnExp.id) : null;
      const visibleNow = new Set(sceneObjectIds(state));
      const listIds = isB2Family(state) ? idsNow : (ctnExp.objectIds || []).filter((oid) => objs[oid] && visibleNow.has(oid));
      p.expanded = {
        name: ctnExp.name, picture: ctnExp.picture || null, description: ctnExp.description || '',
        isContainer: true,
        hiddenCount: isB2Family(state) ? 0 : (ctnExp.objectIds || []).filter((oid) => objs[oid] && !visibleNow.has(oid)).length,
        inventory: listIds
          .filter((oid) => objs[oid])
          .map((oid) => ({ id: oid, location: isB2Family(state) ? getItemLocation(state, oid) : undefined, name: objs[oid].name, picture: objs[oid].picture, description: objs[oid].description || '' })),
      };
    } else if (all[state.lvlExpanded]) {
      p.expanded = { name: all[state.lvlExpanded].name, picture: all[state.lvlExpanded].picture, description: all[state.lvlExpanded].description || '' };
      // BETA-2 P6: divergent readings — the level may carry how Lek and the
      // FRC each read the primary object. Never stated as thesis; two
      // contrary acts of attention, shown only here.
      const rdg = ((L && L.readings) || {});
      if (rdg.objectId === state.lvlExpanded && rdg.lek && rdg.frc) {
        p.expanded.readings = {
          lek: { who: 'Lek', text: rdg.lek },
          frc: { who: (chars[rdg.frcWho || (L && L.frc)] || {}).name || 'the soi', text: rdg.frc },
        };
      }
      // D5 backlog item 3: a character's long-tap frame also shows the
      // inventory visible from outside — clothing, bag, carried things (never
      // Lek's pockets). Items resolve against the level's object records.
      const carried = charCarriedIds(state, state.lvlExpanded);
      if (carried.length) {
        p.expanded.inventory = carried
          .filter((oid) => objs[oid])
          .map((oid) => ({ id: oid, name: objs[oid].name, picture: objs[oid].picture, description: objs[oid].description || '' }));
      }
    }
  }
  // BETA-2 turn symmetry: the header states whose move it is, and the FRC's
  // move is highlighted in the scene exactly like the player's (same ring
  // colors) — the two are symmetric players.
  if (isB2Family(state)) {
    p.beta2 = true;
    if (state.betaVersion === 3) p.beta3 = true;
    if (state.betaVersion === 4) { p.beta4 = true; p.b4TagChips = state.lvlB4Chips || null; }
    p.whoseTurn = (state.lvlPhase === 'charTurn' || state.lvlPhase === 'quiz' ||
      (state.lvlPhase === 'result' && state.lvlResultSource === 'frc')) ? 'frc' : 'lek';
    // The header names her, never the role: "Note's move", not "FRC's move".
    p.frcName = (L && L.frc && chars[L.frc] && chars[L.frc].name) || 'the soi';
    // 2026-12-13: highlight her action during charTurn too — her move shows
    // in the scene exactly like Lek's selection (chips removed from view).
    const t = ((state.lvlPhase === 'result' && state.lvlResultSource === 'frc') || state.lvlPhase === 'charTurn') ? state.lvlCurrentTurn : null;
    if (t) {
      let containerId = null;
      let targetObjectId = null;
      if (t.target) {
        if (t.target.type === 'character' || t.target.type === 'container') containerId = t.target.id;
        else {
          targetObjectId = t.target.id;
          const holder = containerOfObject(state, t.target.id);
          containerId = holder ? holder.id : null;
        }
      }
      const useContainerId = t.uses ? getItemLocation(state, t.uses) : null;
      const tr = ((L.turnResults || {})[t.id]) || {};
      const moveObjectIds = Object.keys(tr.moveItems || {});
      p.frcHighlight = { containerId, objectId: t.uses || null, useContainerId, targetObjectId, moveObjectIds };
    }
  }
  // D5: stacked modal — an inventory item opened from the character frame.
  if (state.lvlExpandedItem && objs[state.lvlExpandedItem]) {
    const o = objs[state.lvlExpandedItem];
    p.expandedItem = { id: state.lvlExpandedItem, name: o.name, picture: o.picture, description: o.description || '' };
  }
  if (state.betaVersion === 4) { p.beta4 = true; p.b4TagChips = state.lvlB4Chips || null; }
  return p;
}

// STAGE COMPLETE — shared by the beta-1 deterministic path and the beta-2
// probabilistic pass. World effects are the visible record: objects move
// between scene/pockets/characters, descriptions rewrite, the log ticks.
function completeCurrentStage(state, stage, stageIdx, stages, L, upd) {
  if (isB2Family(state)) {
    const world = stage.world || {};
    const locations = { ...getItemLocations(state) };
    const valid = validContainerIds(state);
    // Explicit moves: every destination writes ONE container id on the item.
    for (const oid of (world.addToLek || [])) locations[oid] = 'char_lek';
    for (const [who, oid] of Object.entries(world.giveCharObject || {})) {
      const dest = valid.has(who) ? who : stage.target;
      if (typeof dest === 'string' && valid.has(dest)) locations[oid] = dest;
    }
    for (const oid of (world.removeFromLek || [])) {
      if (locations[oid] === 'char_lek' && !(world.addToLek || []).includes(oid)) {
        // Never leave a location dangling or array-valued: hand back to its
        // quest target container (or the inanimate holder) if not given away.
        const fallback = valid.has(stage.target) ? stage.target : ((L.containers && L.containers[0] && L.containers[0].id) || 'char_lek');
        locations[oid] = fallback;
      }
    }
    for (const [who, oid] of Object.entries(world.removeFromChar || {})) {
      if (locations[oid] === who && !(world.addToLek || []).includes(oid) && !Object.values(world.giveCharObject || {}).includes(oid)) {
        const fallback = (L.containers && L.containers[0] && L.containers[0].id) || 'char_lek';
        locations[oid] = fallback;
      }
    }
    const objDesc = { ...(state.lvlObjectDesc || {}), ...(world.setObjectDesc || {}) };
    const sync = syncLocationFields(state, locations);
    const isFinal = stageIdx === stages.length - 1;
    return {
      ...upd,
      ...sync,
      lvlSceneHidden: [...(state.lvlSceneHidden || [])],
      lvlSceneAdded: [...(state.lvlSceneAdded || [])],
      lvlObjectDesc: objDesc,
      lvlQuestStage: stageIdx + 1,
      lvlStageAttempts: 0,
      // Keepsakes are a beta-1 mechanic; beta 2 awards stance power-ups.
      lekKeepsakes: state.lekKeepsakes || [],
      lvlPhase: 'result',
      lvlResult: { speaker: stage.speaker || null, line: stage.line, bubble: stage.bubble || '' },
      lvlResultSource: 'lek',
      lvlLastPowerUpAward: isFinal ? (upd.lvlLastPowerUpAward || null) : null,
    };
  }

  const world = stage.world || {};
  let inv = (state.lvlInventory || []).filter((i) => !(world.removeFromLek || []).includes(i));
  for (const x of (world.addToLek || [])) if (!inv.includes(x)) inv.push(x);
  const hidden = [...new Set([...(state.lvlSceneHidden || []), ...(world.hideSceneObjects || [])])];
  const added = [...new Set([...(state.lvlSceneAdded || []), ...(world.showSceneObjects || [])])];
  const objDesc = { ...(state.lvlObjectDesc || {}), ...(world.setObjectDesc || {}) };
  const additions = { ...(state.lvlCharInvAdditions || {}) };
  let charInvRemoved = [...(state.lvlCharInvRemoved || [])];
  for (const oid of Object.values(world.removeFromChar || {})) {
    if (!charInvRemoved.includes(oid)) charInvRemoved.push(oid);
  }
  for (const [who, oid] of Object.entries(world.giveCharObject || {})) {
    additions[who] = [...(additions[who] || [])];
    if (!additions[who].includes(oid)) additions[who].push(oid);
    charInvRemoved = charInvRemoved.filter((x) => x !== oid);
  }
  const isFinal = stageIdx === stages.length - 1;
  let keepsakes = state.lekKeepsakes || [];
  if (isFinal && L.reward) {
    if (!inv.includes(L.reward)) inv = [...inv, L.reward];
    if (!keepsakes.includes(L.reward)) keepsakes = [...keepsakes, L.reward];
  }
  return {
    ...upd,
    lvlInventory: inv,
    lvlSceneHidden: hidden,
    lvlSceneAdded: added,
    lvlObjectDesc: objDesc,
    lvlCharInvAdditions: additions,
    lvlCharInvRemoved: charInvRemoved,
    lvlQuestStage: stageIdx + 1,
    lvlStageAttempts: 0,
    lekKeepsakes: keepsakes,
    lvlPhase: 'result',
    lvlResult: { speaker: stage.speaker || null, line: stage.line, bubble: stage.bubble || '' },
    lvlResultSource: 'lek',
  };
}

Object.assign(Handlers, {
  onLevelNextLine: (state, env) => {
    if (state.currentView !== 'level' || state.lvlPhase !== 'narrator') return {};
    const next = (state.lvlNarratorIndex || 0) + 1;
    if (next < (state.lvlNarratorQueue || []).length) return { lvlNarratorIndex: next };
    if (state.lvlAfterNarrator === 'won') {
      // 2026-12-15: completing a night stamps episodesPlayedToday — the
      // selection algorithm's same-day exclusion never saw level episodes,
      // so a finished quest could immediately be re-selected.
      const episodesPlayedToday = [...getEpisodesPlayedToday(state, env)];
      if (state.currentEpisodeId && !episodesPlayedToday.includes(state.currentEpisodeId)) {
        episodesPlayedToday.push(state.currentEpisodeId);
      }
      return { lvlPhase: 'won', lvlNarratorQueue: [], lvlCurrentTurn: null,
        episodesPlayedToday, episodesPlayedTodayDay: getEffectiveDay(env, state.dateshift || 0) };
    }
    const { turn, nextIndex, used, b4Patch } = takeLevelTurn(state, env);
    return { lvlPhase: 'charTurn', lvlNarratorQueue: [], lvlCurrentTurn: turn, lvlTurnIndex: nextIndex, lvlTurnsUsed: used, ...(b4Patch || {}) };
  },

  // FRC acts: her action carries its situation tag into the quiz picker.
  onLevelCharTurnDone: (state, env) => {
    if (state.currentView !== 'level' || state.lvlPhase !== 'charTurn') return {};
    const turn = state.lvlCurrentTurn;
    if (!turn) return { lvlPhase: 'playerMove' };
    if (state.betaVersion === 4) return b4OnCharTurnDone(state, env);
    const L = getLevel(state) || {};
    const fg = L.frcGoal || null;
    // The night's arc latch: once a turn AT or AFTER the FRC's goal turn has
    // been taken, the FRC's moment is part of the night (visible in the
    // quest log's rounds) and every later attempt can succeed. Outcomes
    // still depend only on visible state: this equals "the round counter
    // passed the goal turn's position in the script order".
    let goalPassed;
    if (fg && fg.turn && !state.lvlFrcGoalPassed) {
      const script = L.turns || [];
      const gi = script.findIndex((t) => t.id === fg.turn);
      const ti = script.findIndex((t) => t.id === turn.id);
      goalPassed = gi >= 0 && ti >= gi;
    }
    const card = pickLevelQuizCard(state, env, turn.tag);
    // BETA-2 turn symmetry: the FRC's action resolves FIRST (the FAB reveals
    // its result), and the quiz is triggered by the RESULT, not the action.
    // So the beta-2 path goes straight to the result phase; the quiz is
    // offered from onLevelResultDone.
    if (state.betaVersion === 2) {
      const patch = {
        lvlPhase: 'result',
        lvlResult: levelTurnResult(state, turn),
        lvlResultSource: 'frc',
        lvlTurnsTaken: (state.lvlTurnsTaken || 0) + 1,
        ...(goalPassed ? { lvlFrcGoalPassed: true } : {}),
        ...turnResultEffects(state, turn),
        lvlLastPowerUpAward: null,
      };
      return patch;
    }
    if (!card) {
      return { lvlPhase: 'result', lvlResult: levelTurnResult(state, turn), lvlResultSource: 'frc', toast: 'No cards to review — the story moves on.', lvlTurnsTaken: (state.lvlTurnsTaken || 0) + 1, ...(goalPassed ? { lvlFrcGoalPassed: true } : {}), ...turnResultEffects(state, turn) };
    }
    // OVERPRESSURE VALVE notice (user request 2026-12-04): when the valve is
    // open (due > new) and the served card is NOT from this turn's situation
    // tag, the valve redirected the pick to the globally most-due card —
    // say so, so the player understands why a foreign card appeared.
    let toast;
    const counters = calculateCounters(state, env);
    if (counters.due > counters.new) {
      const tagVocab = new Set((state.tags || {})[turn.tag] || []);
      if (!tagVocab.has(card.vocabId)) {
        toast = `The backlog valve is open — ${counters.due} cards are due against ${counters.new} new, so the oldest due card comes first.`;
      }
    }
    return {
      lvlPhase: 'quiz',
      lvlTurnsTaken: (state.lvlTurnsTaken || 0) + 1,
      lvlQuizTag: turn.tag,
      vocabReviewCardId: card.id,
      showingAnswer: false,
      lastQuizCardIds: [card.id, ...(state.lastQuizCardIds || [])].slice(0, GLOBAL_QUIZ_COOLDOWN),
      ...(toast ? { toast } : {}),
      ...(goalPassed ? { lvlFrcGoalPassed: true } : {}),
    };
  },

  // Rating during the level reuses v1's SM-2 handler wholesale, then routes
  // back to the turn loop with the FRC's action result (step 4).
  onLevelRateCard: (state, env, cardId, quality) => {
    if (state.currentView !== 'level' || state.lvlPhase !== 'quiz') return {};
    if (state.betaVersion === 4) return b4OnRateCard(state, env, cardId, quality);
    const base = Handlers.onRateCard(state, env, cardId, quality);
    // BETA-2: the FRC's result already played before this quiz — rating
    // returns straight to Lek's move.
    if (state.betaVersion === 2) {
      return {
        ...base,
        lvlPhase: 'playerMove',
        lvlResult: null,
        lvlResultSource: null,
        lvlQuizTag: null,
        vocabReviewCardId: null,
        showingAnswer: false,
      };
    }
    return {
      ...base,
      lvlPhase: 'result',
      lvlResult: levelTurnResult(state, state.lvlCurrentTurn),
      lvlResultSource: 'frc',
      ...turnResultEffects(state, state.lvlCurrentTurn),
      lvlQuizTag: null,
      vocabReviewCardId: null,
      showingAnswer: false,
    };
  },

  onLevelResultDone: (state, env) => {
    if (state.currentView !== 'level' || state.lvlPhase !== 'result') return {};
    const stages = (((getLevel(state) || {}).quest) || {}).stages || [];
    if (stages.length > 0 && (state.lvlQuestStage || 0) >= stages.length) {
      const L = getLevel(state);
      return {
        lvlPhase: 'narrator',
        lvlNarratorQueue: (L && L.finale) || [],
        lvlNarratorIndex: 0,
        lvlAfterNarrator: 'won',
        lvlResult: null,
        lvlResultSource: null,
        lvlSelectedScene: null,
        lvlSelectedItem: null,
      };
    }
    if (state.lvlResultSource === 'lek') {
      // The player's action resolved — the turn passes to the FRC (GOTO 2).
      const { turn, nextIndex, used, b4Patch } = takeLevelTurn(state, env);
      return {
        lvlPhase: 'charTurn', lvlCurrentTurn: turn, lvlTurnIndex: nextIndex, lvlTurnsUsed: used,
        lvlResult: null, lvlResultSource: null,
        lvlSelectedScene: null, lvlSelectedItem: null, ...(b4Patch || {}),
      };
    }
    // BETA-2: the FRC's result has been revealed (FAB) — NOW the quiz fires,
    // triggered by the result. No cards left → straight back to Lek's move.
    if (state.betaVersion === 2) {
      const turn = state.lvlCurrentTurn;
      if (turn && turn.tag) {
        const card = pickLevelQuizCard(state, env, turn.tag);
        if (card) {
          let toast;
          const counters = calculateCounters(state, env);
          if (counters.due > counters.new) {
            const tagVocab = new Set((state.tags || {})[turn.tag] || []);
            if (!tagVocab.has(card.vocabId)) {
              toast = `The backlog valve is open — ${counters.due} cards are due against ${counters.new} new, so the oldest due card comes first.`;
            }
          }
          return {
            lvlPhase: 'quiz',
            lvlQuizTag: turn.tag,
            vocabReviewCardId: card.id,
            showingAnswer: false,
            lastQuizCardIds: [card.id, ...(state.lastQuizCardIds || [])].slice(0, GLOBAL_QUIZ_COOLDOWN),
            lvlResult: null, lvlResultSource: null,
            ...(toast ? { toast } : {}),
          };
        }
      }
      return { lvlPhase: 'playerMove', lvlResult: null, lvlResultSource: null, lvlSelectedScene: null, lvlSelectedItem: null };
    }
    return { lvlPhase: 'playerMove', lvlResult: null, lvlResultSource: null, lvlSelectedScene: null, lvlSelectedItem: null };
  },

  onSelectSceneCard: (state, env, id) => {
    if (state.currentView !== 'level' || state.lvlPhase !== 'playerMove') return {};
    const lvlSelectedScene = state.lvlSelectedScene === id ? null : id;
    // BETA-2: selecting the second half of the pair opens the drawer at once.
    if (isB2Family(state) && lvlSelectedScene && state.lvlSelectedItem) {
      return { lvlSelectedScene, lvlPhase: 'choices' };
    }
    return { lvlSelectedScene };
  },
  onSelectInventoryCard: (state, env, id) => {
    if (state.currentView !== 'level' || state.lvlPhase !== 'playerMove') return {};
    // Beta 3 shows power-ups in Lek's footer inventory grayed out — even a
    // stray programmatic call must never select one for an action.
    if ((state.betaVersion === 3 || state.betaVersion === 4) && POWER_UP_OBJECTS.some((pu) => pu.id === id)) return {};
    const lvlSelectedItem = state.lvlSelectedItem === id ? null : id;
    if (isB2Family(state) && state.lvlSelectedScene && lvlSelectedItem) {
      return { lvlSelectedItem, lvlPhase: 'choices' };
    }
    return { lvlSelectedItem };
  },
  onLevelExpandCard: (state, env, id) => ({ lvlExpanded: id }),
  onLevelCollapseCard: (state, env) => ({ lvlExpanded: null }),
  // D5 backlog item 3: long-tap an inventory item inside the character frame
  // → its own modal (stacks above the character modal).
  onLevelExpandItem: (state, env, id) => ({ lvlExpandedItem: id }),
  onLevelCollapseItem: (state, env) => ({ lvlExpandedItem: null }),

  onLevelEnterChoices: (state, env) => {
    if (state.currentView !== 'level' || state.lvlPhase !== 'playerMove') return {};
    if (!state.lvlSelectedScene || !state.lvlSelectedItem) return {};
    return { lvlPhase: 'choices' };
  },

  // D6: waiting is a first-class move. The night advances to the next FRC
  // round without Lek spending an action — the player is never forced to
  // burn a wrong pair (and swallow a clue) just to let a turn-gated stage
  // arrive. Outcomes stay deterministic: waiting only spends the round.
  onLevelWait: (state, env) => {
    if (state.currentView !== 'level' || state.lvlPhase !== 'playerMove') return {};
    const { turn, nextIndex, used, b4Patch } = takeLevelTurn(state, env);
    return { lvlPhase: 'charTurn', lvlCurrentTurn: turn, lvlTurnIndex: nextIndex, lvlTurnsUsed: used, lvlResult: null, lvlResultSource: null, lvlSelectedScene: null, lvlSelectedItem: null, ...(b4Patch || {}) };
  },
  onLevelBackToMove: (state, env) => {
    if (state.currentView !== 'level') return {};
    // BETA-2: closing the drawer deselects — at most one half stays selected,
    // so the player can immediately re-pair.
    if (isB2Family(state)) {
      return { lvlPhase: 'playerMove', lvlSelectedScene: null, lvlSelectedItem: null };
    }
    return { lvlPhase: 'playerMove' };
  },

  // D6 player action: the quest is a chain of stages; the current stage names
  // exactly one (item from Lek's pockets x target in the scene) pair. ANY of
  // the three stances on that pair completes the stage (stance = role-play).
  // Everything else resolves to an escalating clue for the CURRENT stage:
  // first miss -> the clue naming the inventory item; second miss -> the
  // clue naming the world target; both are kept in the quest log, so after
  // two clues the pair is fully specified (two clues, three tries, certain).
  // Outcomes depend only on visible state (stage index, attempts, scene).
  onLevelChooseAction: (state, env, choiceIndex, usePowerUp = false) => {
    if (state.currentView !== 'level' || state.lvlPhase !== 'choices') return {};
    if (state.betaVersion === 4) return b4OnChooseAction(state, env, choiceIndex, usePowerUp);
    const scene = state.lvlSelectedScene;
    const item = state.lvlSelectedItem;
    const L = getLevel(state) || {};
    const chars = state.characters || {};
    const stages = ((L.quest && L.quest.stages) || []);
    const stageIdx = state.lvlQuestStage || 0;
    const stage = stages[stageIdx] || null;
    const stanceIdx = (choiceIndex === 0 || choiceIndex === 1 || choiceIndex === 2) ? choiceIndex : 0;
    const stance = LEK_STANCES[stanceIdx].key;
    const lekStances = { ...(state.lekStances || {}), [stance]: ((state.lekStances || {})[stance] || 0) + 1 };

    if (isB2Family(state)) {
      // Power-up button: requires a copy of that stance's object. If none,
      // do nothing at all (button is disabled in UI; guard here too).
      const puCounts = { give: 0, keep: 0, work: 0, ...(state.lekPowerUps || {}) };
      if (usePowerUp && (puCounts[stance] || 0) < 1) return {};
      if (usePowerUp) puCounts[stance] -= 1;
      const questCounts = { give: 0, keep: 0, work: 0, ...(state.lvlQuestStanceCounts || {}) };
      questCounts[stance] += 1;
      const upd = {
        lvlSelectedScene: null, lvlSelectedItem: null, lekStances,
        lekPowerUps: puCounts,
        lvlQuestStanceCounts: questCounts,
        lvlLastPowerUpAward: null,
      };
      const objs = levelObjects(state);
      const info = beta2ActionInfo(state, scene, item);
      const baseDifficulty = info.difficulties[stanceIdx] != null ? info.difficulties[stanceIdx] : info.base;
      const difficulty = usePowerUp ? baseDifficulty - 1 : baseDifficulty;
      const draw = env.beta2Gauss ? env.beta2Gauss() : gaussDraw((env && env.beta2Rng) || Math.random);
      const success = draw > NSD * (difficulty - 5);
      if (success && info.match) {
        const completed = completeCurrentStage(state, info.stage, info.stageIdx, info.stages, L, upd);
        if (info.stageIdx === info.stages.length - 1 && !state.lvlPowerUpAwarded) {
          // Most-used stance THIS quest (deterministic give/keep/work tie-break).
          let bestStance = 'give';
          for (const k of ['give', 'keep', 'work']) {
            if ((questCounts[k] || 0) > (questCounts[bestStance] || 0)) bestStance = k;
          }
          const def = POWER_UP_BY_STANCE[bestStance];
          const n = drawPowerUpCount(env.beta2PowerUpRng || Math.random);
          const nextPu = { ...puCounts, [bestStance]: (puCounts[bestStance] || 0) + n };
          const award = { stance: bestStance, objectId: def.id, name: def.name, count: n, label: formatPowerUpLabel(def, n) };
          return { ...completed, lekPowerUps: nextPu, lvlPowerUpAwarded: true, lvlLastPowerUpAward: award, lvlResult: { ...completed.lvlResult } };
        }
        return { ...completed, lvlLastPowerUpAward: null };
      }
      const usedItemName = (objs[item] || {}).name || 'that item';
      const sceneCtn = scene ? containerRecord(state, scene) : null;
      const usedTargetName = (chars[scene] || {}).name || (sceneCtn || {}).name || 'that spot';
      const prep = chars[scene] ? 'on' : 'toward';

      if (!success) {
        // USER SPEC 2026-12-26 (item 1): a failed skill check shows an explicit
        // FAILURE — never a clue. Clues are earned on a successful roll that
        // used the wrong combination.
        const failCount = (state.lvlFailCount || 0) + 1;
        if (info.penaltyIds && info.penaltyIds.length) {
          const holderName = (chars[scene] || {}).name || (sceneCtn || {}).name || 'the soi';
          const frcWho = (L.frc && chars[L.frc]) ? chars[L.frc].name : 'the other player';
          const penRec = objs[info.penaltyIds[0]] || {};
          const tpl = penRec.penaltyLine
            || `${penRec.name ? penRec.name.charAt(0).toUpperCase() + penRec.name.slice(1) : 'The distracting thing'} is with {holder} tonight, and working around it runs 1 point harder while it sits there — never impossible. {frc} shifts it around on their turns, so its −1 lands on different tasks from round to round.`;
          const failLine = `The attempt fails — nothing comes of trying ${usedItemName} ${prep} ${usedTargetName}. `
            + tpl.replace('{holder}', holderName).replace('{frc}', frcWho);
          return {
            ...upd, lvlFailCount: failCount, lvlPhase: 'result',
            lvlResult: { speaker: null, line: failLine, bubble: '' },
            lvlResultSource: 'lek',
          };
        }
        const failLines = [
          `The attempt fails — trying ${usedItemName} ${prep} ${usedTargetName} comes to nothing. Lek gets no further with it.`,
          `Nothing lands. Lek's try with ${usedItemName} ${prep} ${usedTargetName} fizzles out and the night leaves things exactly as they were.`,
          `The action fails to take. ${usedItemName.charAt(0).toUpperCase() + usedItemName.slice(1)} ${prep} ${usedTargetName} produces nothing but a pause in the soi.`,
        ];
        return {
          ...upd, lvlFailCount: failCount, lvlPhase: 'result',
          lvlResult: { speaker: null, line: failLines[(state.lvlFailCount || 0) % failLines.length], bubble: '' },
          lvlResultSource: 'lek',
        };
      }

      // ROLL SUCCEEDED, WRONG COMBINATION -> conversational clue from the
      // stage speaker responding to what Lek just tried (item 6).
      {
        const st = info.stage;
        if (!st) {
          return {
            ...upd, lvlPhase: 'result',
            lvlResult: { speaker: null, line: 'The quest is settled; only the rounds remain.', bubble: '' },
            lvlResultSource: 'lek',
          };
        }
        const n = state.lvlStageAttempts || 0;
        const tier = Math.min(n, 1); // 0 -> item clue, 1+ -> target clue
        const body = (st.clues || [])[tier] || st.objective || '';
        // When Lek tried the combination on the speaking character themself,
        // the spoken opener addresses them as "me" (not their own name).
        const spokenTgt = (scene === st.speaker && chars[scene]) ? 'me' : usedTargetName;
        const openers = [
          `Trying ${usedItemName} ${prep} ${spokenTgt} doesn't do it.`,
          `No, trying ${usedItemName} ${prep} ${spokenTgt} gets us nowhere.`,
          `Trying ${usedItemName} ${prep} ${spokenTgt} falls flat.`,
        ];
        const opener = openers[n % openers.length];
        const clueLine = `${opener} ${body}`.trim();
        const clues = [...(state.lvlQuestClues || [])];
        if (!clues.includes(clueLine)) clues.push(clueLine);
        const clueSpeaker = st.speaker && chars[st.speaker] ? st.speaker : (chars[scene] ? scene : null);
        return {
          ...upd,
          lvlStageAttempts: n + 1,
          lvlQuestClues: clues,
          lvlPhase: 'result',
          lvlResult: { speaker: clueSpeaker, line: clueLine, bubble: '' },
          lvlResultSource: 'lek',
        };
      }
    }

    const upd = { lvlSelectedScene: null, lvlSelectedItem: null, lekStances };
    // Re-trying an ALREADY-COMPLETED pair: truthful "that is done" line, no
    // second advance (quest actions happen once only).
    const doneStage = stages.slice(0, stageIdx).find((s) => s.item === item && s.target === scene);
    if (doneStage) {
      const speaker = chars[scene] ? scene : (chars[doneStage.speaker] ? doneStage.speaker : null);
      return {
        ...upd, lvlPhase: 'result',
        lvlResult: { speaker, line: doneStage.afterLine || 'That is already settled — the night has moved on from it.', bubble: '' },
        lvlResultSource: 'lek',
      };
    }

    if (stage && item === stage.item && scene === stage.target) {
      return completeCurrentStage(state, stage, stageIdx, stages, L, upd);
    }

    // MISS -> escalating clue for the current stage. The counter belongs to
    // the QUEST STAGE, so every miss teaches the same escalating lesson no
    // matter which wrong pair was tried.
    if (!stage) {
      return {
        ...upd, lvlPhase: 'result',
        lvlResult: { speaker: null, line: 'The quest is settled; only the rounds remain.', bubble: '' },
        lvlResultSource: 'lek',
      };
    }
    const n = state.lvlStageAttempts || 0;
    const tier = Math.min(n, 1); // 0 -> item clue, 1+ -> target clue
    const clue = (stage.clues || [])[tier] || stage.objective;
    const clues = [...(state.lvlQuestClues || [])];
    if (!clues.includes(clue)) clues.push(clue);
    return {
      ...upd,
      lvlStageAttempts: n + 1,
      lvlQuestClues: clues,
      lvlPhase: 'result',
      lvlResult: { speaker: chars[scene] ? scene : null, line: clue, bubble: '' },
      lvlResultSource: 'lek',
    };
  },

  onLevelLeave: (state, env) => {
    // Stamp played-today when leaving a COMPLETED night (the victory path
    // already stamped it; this covers leaving from the 'won' screen).
    const L = getLevel(state);
    const stages = ((L && L.quest) || {}).stages || [];
    const complete = stages.length > 0 && (state.lvlQuestStage || 0) >= stages.length;
    if (!complete) {
      return {
        currentView: 'welcome',
        lvlPhase: null,
        lvlNarratorQueue: [],
        lvlCurrentTurn: null,
        lvlResult: null,
        ...(state.betaVersion === 4 ? b4TagRestorePatch(state) : {}),
      };
    }
    const episodesPlayedToday = [...getEpisodesPlayedToday(state, env)];
    if (state.currentEpisodeId && !episodesPlayedToday.includes(state.currentEpisodeId)) {
      episodesPlayedToday.push(state.currentEpisodeId);
    }
    return {
      currentView: 'welcome',
      lvlPhase: null,
      lvlNarratorQueue: [],
      lvlCurrentTurn: null,
      lvlResult: null,
      episodesPlayedToday,
      episodesPlayedTodayDay: getEffectiveDay(env, state.dateshift || 0),
      ...(state.betaVersion === 4 ? b4TagRestorePatch(state) : {}),
    };
  },

  // BETA-2 escape hatch (2026-12-08 user request): a header home button that
  // aborts the night at any phase and returns to the welcome screen, so a
  // stuck beta-2 session never traps the player. Abandoning a night clears
  // its transient state exactly like leaving after victory — keepsakes and
  // episode completion already granted stay granted.
  onLevelHome: (state, env) => Handlers.onLevelLeave(state, env),
});

initB4({
  getLevel, getItemLocations, getItemLocation, syncLocationFields, validContainerIds, levelObjects, levelCastIds,
  beta2ActionInfo, pickLevelQuizCard, pickDirectDueCardForTag, turnTagUrgency, calculateCounters, containerRecord,
  powerUpList, drawPowerUpCount, formatPowerUpLabel, POWER_UP_BY_STANCE, GLOBAL_QUIZ_COOLDOWN,
  startLevelState, getEpisodesPlayedToday, getEffectiveDay, gaussDraw, NSD,
  onRateCardBase: (s, e, id, q) => Handlers.onRateCard(s, e, id, q),
});

export { POWER_UP_OBJECTS, drawPowerUpCount, isB2Family, getContents, getItemLocations, getItemLocation, getLevel, levelObjects, beta2ActionInfo, getProps, Handlers, sm2Schedule, generateCards, shuffleArray, mergeStats, getMostOverdueCardInfo, getNextEpisodeInfo, formatDueDate, getCardDueDate, getNextEpisode, getQuizCardForTag, countDueCardsInEpisode, normalizeLine, getActTags, getVirtualAct, getVirtualActCount, getTotalVirtualActs, getActAtIndex, daysSinceEpochLocal, chooseLevelTurn, pickLevelQuizCard, pickDirectDueCardForTag, getLevelChoices, episodeTags, turnTagUrgency, tagHasDueCard, tagHasNewCard, startLevelState };
