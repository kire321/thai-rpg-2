// validate-b3v3-content.mjs — content + engine invariants for the 70-level set
// (supersedes the 7-level charger-coupled validate-beta2-content.mjs).
// Run: node tools/validate-b3v3-content.mjs   (or `npm run validate:content`)

import { readFileSync, readdirSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import {
  getProps, Handlers, generateCards, startLevelState, getContents,
  getItemLocations, getItemLocation, countDueCardsInEpisode, POWER_UP_OBJECTS, beta2ActionInfo,
} from '../src/controller/controller.js';

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = join(here, '..');
const cmsDir = join(appRoot, 'public', 'cms');
const cms = (f) => JSON.parse(readFileSync(join(cmsDir, f), 'utf8'));

let passed = 0, failed = 0;
const failures = [];
const assert = (cond, msg) => {
  if (cond) passed++;
  else { failed++; if (failures.length < 40) failures.push(msg); }
};

const vocabItems = cms('vocab_items.json');
const manifest = cms('level.json');
const episodes = cms('episodes.json');
const tagsArr = cms('tags.json');
const charactersArr = cms('characters.json');
const placesArr = cms('places.json');
const characters = Object.fromEntries(charactersArr.map((c) => [c.id, c]));
const places = Object.fromEntries(placesArr.map((p) => [p.id, p]));
const tags = Object.fromEntries(tagsArr.map((t) => [t.id, t.vocab_item_ids || []]));
const tagMeta = Object.fromEntries(tagsArr.map((t) => [t.id, t]));

const levels = {};
for (const f of readdirSync(join(cmsDir, 'levels')).filter((f) => f.endsWith('.json'))) {
  const L = cms('levels/' + f);
  levels[L.id] = L;
}

console.log('validate-b3v3-content: manifest, episodes, SW cache & art version...');
{
  const ids = manifest.levels.map((x) => (typeof x === 'string' ? x : x.id));
  assert(ids.length === 70, `manifest has 70 levels (got ${ids.length})`);
  assert(Object.keys(levels).length === 70, `70 level files (got ${Object.keys(levels).length})`);
  const epMap = Object.fromEntries(episodes.map((e) => [e.level, e]));
  for (const id of ids) {
    const L = levels[id];
    assert(L && L.title === (epMap[id] || {}).title, `${id} episode title matches level title`);
  }
  const sw = readFileSync(join(appRoot, 'public', 'sw.js'), 'utf8');
  const m1 = sw.match(/const CACHE_NAME = '([^']+)'/);
  const m2 = sw.match(/const CONTENT_CACHE_NAME = '([^']+)'/);
  assert(m1 && m2 && m1[1] === m2[1], 'sw.js CACHE_NAME === CONTENT_CACHE_NAME');
  assert(sw.includes('2026-12-26-paksoi-b3v3'), 'sw.js cache bumped to b3v3');
  for (const id of ids) assert(sw.includes(`${id}.json`), `${id} precached/referenced in sw.js`);
}

console.log('validate-b3v3-content: object pictures on disk + thumbs...');
{
  const prevNull = ['obj_brand_board', 'obj_bus_ticket', 'obj_call_sheet', 'obj_incense_pack', 'obj_memory_card', 'obj_stock_tags', 'obj_usb_cable'];
  const seenObjIds = new Set();
  for (const L of Object.values(levels)) {
    for (const [oid, o] of Object.entries(L.objects || {})) {
      seenObjIds.add(oid);
      assert(typeof o.picture === 'string' && o.picture.startsWith('/img/') && o.picture.endsWith('.jpg'), `${L.id} ${oid} has /img/*.jpg picture (got ${o.picture})`);
      if (o.picture) {
        const full = join(appRoot, 'public', 'cms', o.picture.replace(/^\//, ''));
        const thumb = join(appRoot, 'public', 'cms', o.picture.replace(/^\//, '').replace('/img/', '/img/thumbs/'));
        assert(existsSync(full), `${L.id} ${oid} image file exists (${o.picture})`);
        assert(existsSync(thumb), `${L.id} ${oid} thumbnail exists`);
      }
    }
  }
  for (const oid of prevNull) {
    let okAll = true;
    for (const L of Object.values(levels)) if (L.objects[oid] && !L.objects[oid].picture) okAll = false;
    assert(okAll, `${oid} picture non-null everywhere`);
  }
  assert(seenObjIds.size >= 36, `all 36 distinct object ids present (got ${seenObjIds.size})`);
}

console.log('validate-b3v3-content: conversational clues + leak gates...');
{
  const MALE_RE = /\b(he|him|his|himself)\b/i;
  const core = (n) => n.toLowerCase().replace(/^the\s+/, '');
  for (const L of Object.values(levels)) {
    const stages = (L.quest && L.quest.stages) || [];
    assert(stages.length === 3, `${L.id} 3 stages`);
    for (const st of stages) {
      assert(Array.isArray(st.clues) && st.clues.length === 2, `${st.id} 2 clues`);
      const [c0, c1] = st.clues || [];
      assert(c0 !== c1, `${st.id} clues distinct`);
      const tname = characters[st.target] ? characters[st.target].name
        : ((L.containers || []).find((c) => c.id === st.target) || {}).name || st.target;
      const iname = (L.objects[st.item] || {}).name || st.item;
      const tcore = core(tname), icore = core(iname);
      for (const [label, c] of [['c0', c0], ['c1', c1]]) {
        assert(typeof c === 'string' && c.trim().length > 20, `${st.id} ${label} non-trivial string`);
        const wc = (c || '').split(/\s+/).length;
        assert(wc >= 10 && wc <= 48, `${st.id} ${label} word count ${wc} in 10..48`);
        assert(!/[{}\[\]]/.test(c), `${st.id} ${label} no placeholders/brackets: ${c}`);
        assert(!/\b(obj|ctn|char|tag|lvl)_[a-z]/.test(c), `${st.id} ${label} no raw ids`);
        assert(!/^\s*(Kwang|Mae Tim|Je Fah|Note|Bank|Ko Naing)\s*,/.test(c), `${st.id} ${label} not a noun-portrait fragment`);
        for (const sent of c.split(/(?<=[.!?])\s+/)) {
          if (sent.includes('Kwang') || sent.includes('Je Fah')) assert(!MALE_RE.test(sent), `${st.id} ${label} male pronoun with Kwang/Je Fah: ${sent}`);
        }
      }
      if (tcore.includes(' ') || tcore.includes('-')) assert(!c0.toLowerCase().includes(tcore), `${st.id} c0 does not state target full name (${tcore})`);
      for (const cn of ['Kwang', 'Je Fah', 'Mae Tim', 'Ko Naing']) {
        if (cn !== tname) {
          assert(!new RegExp('\\b' + cn + '\\b', 'i').test(c0), `${st.id} c0 names no character ${cn}`);
          assert(!new RegExp('\\b' + cn + '\\b', 'i').test(c1), `${st.id} c1 names no wrong character ${cn}`);
        } else {
          assert(!new RegExp('\\b' + cn + '\\b', 'i').test(c0), `${st.id} c0 does not name target ${cn}`);
        }
      }
      if (icore.includes(' ') || icore.includes('-')) assert(!c1.toLowerCase().includes(icore), `${st.id} c1 does not state item full name (${icore})`);
    }
  }
}

console.log('validate-b3v3-content: Kwang & Je Fah pronoun checks...');
{
  const MALE_RE = /\b(he|him|his|himself)\b/i;
  assert(/She washes/.test(characters.char_kwang.description || ''), 'Kwang canonical description she/her');
  assert(/Her stock/.test(characters.char_je_fah.description || ''), 'Je Fah canonical description she/her');
  const stripQ = (s) => s.replace(/'[^']*'/g, "''");
  for (const L of Object.values(levels)) {
    for (const r of Object.values(L.turnResults || {})) {
      if (r.speaker === 'char_kwang') assert(!MALE_RE.test(stripQ(r.line || '')), `${L.id} Kwang turnResult line uses no male pronoun`);
      assert(!/\bthe the\b|\b(him|her) steps\b/.test(r.line || ''), `${L.id} turnResult line has no broken template grammar: ${r.line}`);
    }
    // Possessive his/himself near Kwang must have a male owner named nearby (or male frcGoal.who)
    const checkStr = (s, ctxMale) => {
      if (typeof s !== 'string') return;
      for (const m of s.matchAll(/\b(his|himself)\b/gi)) {
        const around = s.slice(Math.max(0, m.index - 50), m.index + m[0].length + 10);
        if (around.includes('Kwang') && !ctxMale) {
          const before = s.slice(Math.max(0, m.index - 50), m.index);
          const hasMaleOwner = /\b(Note|Lek|Bank|Ko Naing|Pa Yong)\b/.test(before) && before.lastIndexOf('Kwang') < Math.max(before.lastIndexOf('Note'), before.lastIndexOf('Lek'), before.lastIndexOf('Bank'), before.lastIndexOf('Ko Naing'), before.lastIndexOf('Pa Yong'));
          assert(hasMaleOwner, `${L.id} possessive his near Kwang without male owner: ${around}`);
        }
      }
    };
    for (const [k, o] of Object.entries(L.objects)) checkStr(o.description, false);
    for (const st of L.quest.stages) {
      checkStr(st.line, false); checkStr(st.afterLine, false); checkStr(st.objective, false);
    }
    const fg = L.frcGoal || {};
    checkStr(fg.line, false);
    checkStr(fg.objective, !!characters[fg.who] && fg.who !== 'char_kwang' && fg.who !== 'char_je_fah' && fg.who !== 'char_mae_tim');
  }
}

console.log('validate-b3v3-content: initial single-location, SIG & power-up invariants across 70 levels...');
{
  const baseState = {
    betaVersion: 3, vocabItems, cards: generateCards(vocabItems), tags, characters, places, tagMeta, episodes,
    level: manifest, levels, cardStats: {}, againQueue: [], episodePlays: {}, episodesPlayedToday: [],
    lastQuizCardIds: [], lekStances: { give: 0, keep: 0, work: 0 }, lekPowerUps: { give: 1, keep: 0, work: 0 },
    dateshift: 0,
  };
  const env = { time: { getDaysSinceEpoch: () => 20810 }, beta2Rng: () => 0.5 };
  for (const ep of episodes) {
    const lid = ep.level;
    const L = levels[lid];
    let s = { ...baseState, currentEpisodeId: lid };
    s = { ...s, ...startLevelState(s, ep) };
    s = { ...s, lvlPhase: 'playerMove', lvlInventory: L.lekInventory };
    const p = getProps(s, env).level;
    assert(p.move && p.move.beta2 === true, `${lid} beta-3 move props render`);
    assert(Array.isArray(p.move.footer.powerUps) && p.move.footer.powerUps.length === 3, `${lid} beta-3 footer shows 3 power-ups`);
    // Single location: every rendered badge location matches its row, each item rendered once
    const counts = {};
    for (const row of [...p.move.containers, p.move.footer]) {
      for (const o of row.objects || []) {
        assert(o.location === row.id, `${lid} ${o.id} location matches container ${row.id}`);
        assert(o.picture, `${lid} rendered badge ${o.id} carries a picture`);
        counts[o.id] = (counts[o.id] || 0) + 1;
      }
    }
    for (const [oid, n] of Object.entries(counts)) assert(n === 1, `${lid} ${oid} appears in exactly 1 container (got ${n})`);
    // Power-ups never in story objects or pocket badges
    for (const pu of POWER_UP_OBJECTS) assert(!(pu.id in (L.objects || {})) && !(p.move.footer.objects || []).some((o) => o.id === pu.id), `${lid} ${pu.id} not a story/badge object`);
    // FRC SIG items
    const frcSig = characters[L.frc].inventory || [];
    assert(frcSig.length === 3, `${lid} FRC has 3 SIG items`);
    for (const t of L.turns) { assert(frcSig.includes(t.uses) || (L.charInventory[L.frc] || []).includes(t.uses), `${lid} ${t.id} uses item inside FRC level inventory`); assert(getItemLocation(s, t.uses) === L.frc, `${lid} ${t.id} FRC initially holds used item`); }
  }
}

console.log('validate-b3v3-content: countDueCardsInEpisode reference parity...');
{
  const cards = generateCards(vocabItems);
  const cardStats = {};
  cards.forEach((c, i) => { if (i % 2 === 0) cardStats[c.id] = { repetitions: 1, interval: 2, ef: 2.5, lastReviewed: i % 7 === 0 ? 20810 : 20800, failedToday: i % 13 === 0 }; });
  const againQueue = cards.slice(0, 30).map((c) => c.id);
  const st = { cards, cardStats, againQueue, tags, levels };
  const env = { time: { getDaysSinceEpoch: () => 20810 } };
  let mismatches = 0;
  for (const ep of episodes) {
    const lvlTags = (levels[ep.level].turns || []).map((t) => t.tag).filter(Boolean);
    const vids = new Set();
    for (const t of lvlTags) for (const v of (tags[t] || [])) vids.add(v);
    const seen = new Set();
    let ref = 0;
    for (const c of cards) {
      if (!vids.has(c.vocabId) || seen.has(c.id)) continue;
      seen.add(c.id);
      const cs = cardStats[c.id];
      if (cs && cs.lastReviewed !== null && (againQueue.includes(c.id) || cs.failedToday || cs.lastReviewed + (cs.interval || 0) <= 20810)) ref++;
    }
    const got = countDueCardsInEpisode(ep, st, env);
    if (got !== ref) mismatches++;
  }
  assert(mismatches === 0, `countDueCardsInEpisode matches reference across all 70 episodes (${mismatches} mismatches)`);
}

console.log(`\nvalidate-b3v3-content: ${passed} passed, ${failed} failed`);
if (failed) { for (const f of failures) console.error('  FAIL:', f); process.exit(1); }
