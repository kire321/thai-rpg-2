// simulate-selection.mjs — D3 backlog items 2+3:
// Shuffle situation tags across 170 hypothetical levels, then run the REAL
// episode-selection algorithm (controller.getNextEpisode) against the
// attached game state to pick which level would come next.
import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { getNextEpisode, countDueCardsInEpisode } from '../src/controller/controller.js';

const here = dirname(fileURLToPath(import.meta.url));
const state = JSON.parse(readFileSync('/mnt/agents/temp/state-1794906190689.md', 'utf8'));
const TODAY = 20774; // the morning after export: 18 due cards — the realistic pile

// ---------- deterministic PRNG ----------
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(20261112);
const pickN = (arr, n) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1));[a[i], a[j]] = [a[j], a[i]]; }
  return a.slice(0, n);
};

// ---------- handcraft situation tags for due vocab + 10 new words ----------
const DUE = ['402-15.', '405-10.', '405-2.', '405-6.', '409-14.', '412-12.', '412-19.', '424-7.', '424-8.', '431-19.', '431-9.', '433-15.', '433-16.', '433-19.', '439-2.', '446-16.', '446-2.', '448-14.'];
const NEW = ['433-2.', '415-10.', '439-17.', '405-14.', '405-8.', '446-12.', '409-18.', '435-3.', '405-19.', '402-9.'];
const DEMO_VOCAB = [...DUE, ...NEW];

const SITUATION_TAGS = [
  { id: 'tag_account_absence', name: 'account for a long absence', vocab: ['424-8.', '409-14.'] },
  { id: 'tag_offer_eyes', name: 'offer to look closely', vocab: ['433-16.', '405-19.'] },
  { id: 'tag_conclude_gone', name: 'conclude someone is not coming', vocab: ['412-19.', '439-2.'] },
  { id: 'tag_reassure_fine', name: 'reassure that it is fine', vocab: ['402-15.', '446-12.'] },
  { id: 'tag_ask_inside', name: 'ask what is inside', vocab: ['405-10.', '433-19.'] },
  { id: 'tag_admit_struggle', name: 'admit you cannot manage', vocab: ['405-2.', '431-19.'] },
  { id: 'tag_get_working', name: 'get down to work', vocab: ['405-6.', '409-18.'] },
  { id: 'tag_ask_way', name: 'ask the way', vocab: ['431-9.', '424-7.'] },
  { id: 'tag_press_decision', name: 'press someone to decide', vocab: ['433-15.', '446-2.'] },
  { id: 'tag_approach_house', name: 'approach a household', vocab: ['446-16.', '435-3.'] },
  { id: 'tag_cite_rule', name: 'cite a rule against', vocab: ['448-16.', '448-14.'] },
  { id: 'tag_confirm_formally', name: 'confirm formally and wrap up', vocab: ['405-14.', '405-8.'] },
  { id: 'tag_remember_abundance', name: 'say what must be remembered', vocab: ['415-10.', '439-17.'] },
  { id: 'tag_what_matters', name: 'say what someone cares about', vocab: ['412-12.', '433-2.'] },
];
const tagOf = {};
for (const t of SITUATION_TAGS) for (const v of t.vocab) tagOf[v] = t.id;

// ---------- 170 hypothetical levels ----------
// Structure mirrors v1: each vocab appears in exactly 5 levels (as in the
// attached state); each level carries 6 tags — 2 situation + 4 placeholder
// (placeholder = original keyword tags covering vocab outside the demo).
const LEVELS = 170;
const originalTagIds = Object.keys(state.tags).filter((t) => !SITUATION_TAGS.some((s) => s.id === t));
const levels = Array.from({ length: LEVELS }, (_, i) => ({ id: `lvl_sim_${String(i).padStart(3, '0')}`, tags: [] }));
// each vocab -> exactly 5 levels
for (const v of DEMO_VOCAB) {
  const chosen = pickN(levels, 5);
  for (const lv of chosen) if (!lv.tags.includes(tagOf[v])) lv.tags.push(tagOf[v]);
}
// fill each level to 6 tags with placeholders; ensure a first-act slot
for (const lv of levels) {
  while (lv.tags.length < 6) {
    const t = originalTagIds[Math.floor(rng() * originalTagIds.length)];
    if (!lv.tags.includes(t)) lv.tags.push(t);
  }
  // rotate: first act anchors episode selection — shuffle tag order
  lv.tags = pickN(lv.tags, lv.tags.length);
}

// ---------- episode stubs ----------
const episodes = levels.map((lv) => ({
  id: lv.id,
  title: `The Ledger of Level ${lv.id.slice(-3)}`,
  acts: [{
    tag: lv.tags[0],
    lines_before: [{ character: null, place: null, dialogue: `A placeholder scene for ${lv.id}.` }],
    lines_after: [],
    decision: null,
  }],
  _tags: lv.tags,
}));

// ---------- selection with the attached state ----------
const simTags = { ...state.tags };
for (const t of SITUATION_TAGS) simTags[t.id] = t.vocab;

const simState = {
  ...state,
  episodes,
  tags: simTags,
  episodesPlayedToday: [], // fresh morning
  episodesPlayedTodayDay: TODAY,
  dateshift: 0,
};
const env = { time: { getDaysSinceEpoch: () => TODAY } };

const winner = getNextEpisode(simState, env);
console.log('=== EPISODE SELECTION over 170 simulated levels (day %d) ===', TODAY);
console.log('most overdue:', JSON.stringify((state.againQueue || []).slice(0, 3)));
for (const lv of levels.slice(0, 0)) {}
const ranked = levels
  .map((lv) => ({ id: lv.id, due: countDueCardsInEpisode(episodes.find((e) => e.id === lv.id), simState, env), tags: lv.tags }))
  .sort((a, b) => b.due - a.due)
  .slice(0, 8);
console.log('top due-rich levels:', ranked.map((r) => `${r.id}:${r.due}`).join('  '));
console.log('WINNER:', winner && winner.id);
const w = levels.find((lv) => lv.id === (winner && winner.id));
console.log('winner tags:', w && JSON.stringify(w.tags, null, 1));

writeFileSync(join(here, 'sim-result.json'), JSON.stringify({ winner: winner && winner.id, winnerTags: w && w.tags, levels, situationTags: SITUATION_TAGS, dueVocab: DUE, newVocab: NEW, today: TODAY }, null, 2));
console.log('wrote tools/sim-result.json');
