// D3 backlog item 5: simulate the level from the ATTACHED v1 state with a
// random-action / random-rating player. Measure overpressure-valve frequency:
// a quiz serving a card whose vocab is NOT in the current turn's situation tag.
// >10% valve rate → the level needs tuning.
import fs from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { Handlers, generateCards } from '../src/controller/controller.js';

const here = dirname(fileURLToPath(import.meta.url));
const cms = (f) => JSON.parse(fs.readFileSync(join(here, '../public/cms', f), 'utf8'));
const realState = JSON.parse(fs.readFileSync('/mnt/agents/temp/state-1794906190689.md', 'utf8'));

const vocabItems = cms('vocab_items.json');
const level = cms('level.json');
const tagsArr = cms('tags.json');
const episodes = cms('episodes.json');
const tags = Object.fromEntries(tagsArr.map((t) => [t.id, t.vocab_item_ids]));
const charactersArr = cms('characters.json');
const placesArr = cms('places.json');
const tagMeta = Object.fromEntries(tagsArr.map((t) => [t.id, { name: t.name }]));

// Real progress: filter the attached state's stats to our 56 demo cards.
const cards = generateCards(vocabItems);
const cardIds = new Set(cards.map((c) => c.id));
const cardStats = {};
for (const [id, s] of Object.entries(realState.cardStats || {})) {
  if (cardIds.has(id)) cardStats[id] = s;
}
const againQueue = (realState.againQueue || []).filter((id) => cardIds.has(id));

const FIXED_DAY = 20774;
const env = {
  content: { pageTitles: [], vocabItems, level, tags, characters: Object.fromEntries(charactersArr.map((c) => [c.id, c])), places: Object.fromEntries(placesArr.map((p) => [p.id, p])), tagMeta, episodes },
  time: { getTimestamp: () => FIXED_DAY * 86400000, getDayStart: () => FIXED_DAY * 86400000, getDaysSinceEpoch: () => FIXED_DAY },
  downloadFile: () => {}, checkForUpdates: () => {}, loadContent: () => vocabItems, saveContent: () => {}, speakThai: () => {},
};

const dueCount = cards.filter((c) => {
  if (againQueue.includes(c.id)) return true;
  const s = cardStats[c.id];
  return s && s.lastReviewed !== null && (s.lastReviewed + (s.interval || 0)) <= FIXED_DAY;
}).length;
console.log(`real imported progress: ${Object.keys(cardStats).length} card stats, ${againQueue.length} again-cards, ${dueCount} due of ${cards.length} cards`);

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const N_GAMES = 300;
let totalQuizzes = 0, valveServes = 0, inTagServes = 0, noCardEvents = 0, wins = 0, totalMoves = 0;
let tagServedCount = {};

for (let g = 0; g < N_GAMES; g++) {
  const rand = mulberry32(1000 + g);
  let s = {
    vocabItems, cards, tags, characters: env.content.characters, places: env.content.places, tagMeta, episodes, level,
    currentView: 'welcome', attributeScores: {}, attributes: {},
    episodePlays: {}, episodesPlayedToday: [], episodesPlayedTodayDay: FIXED_DAY,
    cardStats, againQueue, againDelayCounter: 0,
    newCardsRatedToday: 0, newCardsRatedTodayDay: FIXED_DAY,
    lastQuizCardIds: [], dateshift: 0,
  };
  const apply = (u) => { if (u && Object.keys(u).length) s = { ...s, ...u }; };
  const play = (evt, ...a) => apply(Handlers[evt](s, env, ...a));

  play('onStartEpisode');
  let safety = 0;
  while (s.lvlPhase !== 'won' && safety++ < 120) {
    if (s.lvlPhase === 'narrator') { play('onLevelNextLine'); continue; }
    if (s.lvlPhase === 'charTurn') {
      const turnTag = s.lvlCurrentTurn ? s.lvlCurrentTurn.tag : null;
      play('onLevelCharTurnDone');
      if (s.lvlPhase === 'quiz') {
        totalQuizzes++;
        const card = s.cards.find((c) => c.id === s.vocabReviewCardId);
        const inTag = turnTag && tags[turnTag].includes(card.vocabId);
        if (inTag) { inTagServes++; tagServedCount[turnTag] = (tagServedCount[turnTag] || 0) + 1; }
        else { valveServes++; tagServedCount['VALVE'] = (tagServedCount['VALVE'] || 0) + 1; }
        play('onShowAnswer');
        play('onLevelRateCard', s.vocabReviewCardId, 1 + Math.floor(rand() * 5));
      } else if (s.lvlPhase === 'result') {
        noCardEvents++;
        play('onLevelResultDone');
      }
      continue;
    }
    if (s.lvlPhase === 'result') { play('onLevelResultDone'); continue; }
    if (s.lvlPhase === 'playerMove') {
      totalMoves++;
      const chars = Object.keys(env.content.characters).filter((id) => id !== 'char_lek');
      const sceneIds = [...chars, ...(s.lvlFlags && s.lvlFlags.ticket_issued ? ['obj_ticket'] : ['obj_strongbox'])];
      const scene = sceneIds[Math.floor(rand() * sceneIds.length)];
      const item = s.lvlInventory[Math.floor(rand() * s.lvlInventory.length)];
      play('onSelectSceneCard', scene);
      play('onSelectInventoryCard', item);
      play('onLevelEnterChoices');
      play('onLevelChooseAction', Math.floor(rand() * 3));
      continue;
    }
    break;
  }
  if (s.lvlPhase === 'won' || (s.lvlFlags && s.lvlFlags.level_won)) wins++;
}

const valveRate = valveServes / Math.max(1, totalQuizzes);
console.log(`\n${N_GAMES} random games: ${wins} won (${(100 * wins / N_GAMES).toFixed(1)}%), ${totalMoves} moves, ${totalQuizzes} quizzes`);
console.log(`in-tag serves: ${inTagServes} (${(100 * inTagServes / Math.max(1, totalQuizzes)).toFixed(1)}%)`);
console.log(`VALVE serves:  ${valveServes} (${(100 * valveRate).toFixed(1)}%)  ${valveRate > 0.10 ? '>>> OVER 10% — TUNE' : 'under 10% threshold'}`);
console.log(`no-card skips: ${noCardEvents}`);
console.log('serves by tag:', tagServedCount);
