// validate-b3v3-content.mjs — content + engine invariants for the 70-level set
// (supersedes the 7-level charger-coupled validate-beta2-content.mjs).
// Run: node tools/validate-b3v3-content.mjs   (or `npm run validate:content`)

import { readFileSync, readdirSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import {
  getProps, Handlers, generateCards, startLevelState, getContents,
  getItemLocations, getItemLocation, countDueCardsInEpisode, POWER_UP_OBJECTS, beta2ActionInfo,
  chooseLevelTurn, pickLevelQuizCard, pickDirectDueCardForTag, levelObjects,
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
  assert(sw.includes('2026-12-30-paksoi-b4v1'), 'sw.js cache bumped to b3v4');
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
    assert(Array.isArray(p.move.footer.powerUps) && p.move.footer.powerUps.length === 1 && p.move.footer.powerUps.every((x) => x.count > 0), `${lid} beta-3 footer shows ONLY owned power-ups (1 of 3 owned here)`);
    // Object badges must carry display names, never raw obj_ ids.
    for (const row of [...p.move.containers, p.move.footer]) {
      for (const o of row.objects || []) assert(typeof o.name === 'string' && o.name.length > 0 && !/^obj_/.test(o.name) && o.name !== o.id, `${lid} badge ${o.id} has display name "${o.name}"`);
    }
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

console.log('validate-b3v3-content: b3v4 content hygiene (qem, FRC acronym, Bank/all-cast pronouns, median)...');
{
  const SENT_SUBJ_RE = /^(Ko Naing|Je Fah|Mae Tim|Bank|Lek|Note|Kwang)\b(?!,)([^.!?]*)/;
  const FEM_NAMES = new Set(['Kwang', 'Je Fah', 'Mae Tim']);
  for (const L of Object.values(levels)) {
    // 1. No "qem" word and no "FRC" acronym anywhere in level strings.
    const visit = (v, p) => {
      if (v && typeof v === 'object') {
        if (Array.isArray(v)) v.forEach((x, i) => visit(x, `${p}[${i}]`));
        else for (const [k, x] of Object.entries(v)) visit(x, `${p}.${k}`);
      } else if (typeof v === 'string') {
        assert(!/\bqem\b/i.test(v), `${L.id}${p} contains no 'qem'`);
        assert(!/\bFRC\b/.test(v), `${L.id}${p} contains no literal 'FRC' acronym`);
      }
    };
    visit(L, '');
    // 2. Speaker-leading stage pronoun matches turn speaker's canonical gender.
    const GID = { char_bank: 'M', char_lek: 'M', char_note: 'M', char_ko_naing: 'M', char_kwang: 'F', char_je_fah: 'F', char_mae_tim: 'F' };
    for (const t of L.turns || []) {
      const sd0 = (t.stage_directions || [])[0] || '';
      const m = sd0.match(/^(She|He)\b/);
      if (m) assert((m[1] === 'She' ? 'F' : 'M') === GID[t.speaker], `${L.id} ${t.id} sd[0] subject pronoun matches speaker gender`);
    }
    // 3a. Sentence-initial named subject's own/reflexive pronoun matches gender.
    for (const s of (function* strings(x) { if (typeof x === 'string') yield x; else if (x && typeof x === 'object') for (const v of Object.values(x)) yield* strings(v); })(L)) {
      for (const sent of s.split(/(?<=[.!?])\s+/)) {
        const m = sent.match(SENT_SUBJ_RE);
        if (!m) continue;
        const g = FEM_NAMES.has(m[1]) ? 'F' : 'M';
        let rest = m[2];
        const nxt = rest.search(/\b(Ko Naing|Je Fah|Mae Tim|Bank|Lek|Note|Kwang)\b/);
        if (nxt >= 0) rest = rest.slice(0, nxt);
        for (const pm of rest.matchAll(/\b(her own|his own|herself|himself)\b/g)) {
          const pg = pm[1].startsWith('her') ? 'F' : 'M';
          assert(pg === g, `${L.id} reflexive/own "${pm[1]}" mismatches sentence subject ${m[1]}: ${sent}`);
        }
      }
    }
    // 3b. Standard turnResult attention template possessive matches r.speaker.
    for (const r of Object.values(L.turnResults || {})) {
      const am = (r.line || '').match(/, and (his|her) attention stays on the job/);
      if (am && r.speaker) {
        const femaleSp = ['char_kwang', 'char_je_fah', 'char_mae_tim'].includes(r.speaker);
        assert((am[1] === 'her') === femaleSp, `${L.id} attention-template possessive matches speaker ${r.speaker}`);
      }
    }
    // 4. Bank's own sentence-initial clauses never take she/her/hers/herself.
    for (const s of (function* strings(x) { if (typeof x === 'string') yield x; else if (x && typeof x === 'object') for (const v of Object.values(x)) yield* strings(v); })(L)) {
      for (const sent of s.split(/(?<=[.!?])\s+/)) {
        const m = sent.match(/^Bank\b(?!,)([^.!?]*)/);
        if (!m) continue;
        let rest = m[1];
        const nxt = rest.search(/\b(Ko Naing|Je Fah|Mae Tim|Bank|Lek|Note|Kwang)\b/);
        if (nxt >= 0) rest = rest.slice(0, nxt);
        rest = rest.split(/\s+(?:as|before|when|while)\s+/)[0].split(/,\s+but\s+she\b/)[0];
        assert(!/\b(she|hers|herself)\b/i.test(rest) && !/\bher own\b/i.test(rest), `${L.id} Bank clause carries no female subject/reflexive pronoun: ${sent}`);
      }
    }
  }
  // Global object resolution: obj_gimbal resolves by display name everywhere, never raw id.
  for (const L of Object.values(levels)) {
    const baseState = {
      betaVersion: 3, currentView: 'level', currentEpisodeId: L.id, level: manifest, levels,
      vocabItems, cards: generateCards(vocabItems), tags, characters, places, tagMeta, episodes,
      cardStats: {}, againQueue: [], lekPowerUps: { give: 0, keep: 2, work: 0 },
    };
    const objs = levelObjects({ ...baseState });
    assert(objs.obj_gimbal && objs.obj_gimbal.name && objs.obj_gimbal.name !== 'obj_gimbal', `${L.id} global obj_gimbal resolves display name`);
    const info = beta2ActionInfo({ ...baseState, lvlQuestStage: 0 }, L.frc, L.quest.stages[0].item);
    assert(JSON.stringify(Object.keys(info.breakdown).sort()) === JSON.stringify(['container', 'median', 'phase']), `${L.id} median breakdown has ONLY container, phase, median`);
    assert(info.breakdown.median === info.breakdown.container + info.breakdown.phase, `${L.id} median = container + phase`);
  }
}

console.log('validate-b3v3-content: b3v4 due-first FRC selection across all 70 levels (no Again presses)...');
{
  const allCards = generateCards(vocabItems);
  const env = { time: { getDaysSinceEpoch: () => 20810 }, beta2Rng: () => 0.5 };
  for (const ep of episodes) {
    const L = levels[ep.level];
    // Valve open from global due cards in tags outside this level's own tags so
    // any non-due action WOULD trigger the valve if picked prematurely.
    const lvlVids = new Set();
    for (const t of L.turns) for (const vid of (tags[t.tag] || [])) lvlVids.add(vid);
    const cardStats = {};
    let madeDue = 0;
    for (const c of allCards) {
      if (!lvlVids.has(c.vocabId) && madeDue < 30) {
        cardStats[c.id] = { repetitions: 2, interval: 10, ef: 2.5, lastReviewed: 20780 - madeDue, failedToday: false };
        madeDue++;
      }
    }
    // Seed 4 due cards into one of the level's own tags (multi-card due tag!).
    const hotTag = L.turns[0].tag;
    let hotSeeded = 0;
    for (const c of allCards) {
      if (tags[hotTag].includes(c.vocabId) && hotSeeded < 4) {
        cardStats[c.id] = { repetitions: 2, interval: 6, ef: 2.5, lastReviewed: 20800 - hotSeeded, failedToday: false };
        hotSeeded++;
      }
    }
    let s = {
      betaVersion: 3, currentView: 'level', currentEpisodeId: ep.id, lvlPhase: 'playerMove',
      level: manifest, levels, vocabItems, cards: allCards, tags, characters, places, tagMeta, episodes,
      cardStats, againQueue: [], lastQuizCardIds: [], episodePlays: {}, episodesPlayedToday: [],
      lekPowerUps: { give: 0, keep: 0, work: 0 }, lekStances: { give: 0, keep: 0, work: 0 }, newCardsPerDay: 10, newCardsRatedToday: 0, newCardsRatedTodayDay: 20810,
      lvlInventory: L.lekInventory, lvlQuestStage: 0, lvlQuestClues: [], dateshift: 0,
    };
    s = { ...s, ...startLevelState(s, ep), lvlPhase: 'playerMove', lvlNarratorQueue: [] };
    let valveWhileDue = 0, directDueServedWhileAvailable = 0, roundsChecked = 0;
    for (let r = 0; r < 14; r++) {
      const anyDirectDue = L.turns.some((t) => pickDirectDueCardForTag(s, env, t.tag));
      const chosenBefore = chooseLevelTurn(s, env).turn;
      assert(!anyDirectDue || (chosenBefore && !!pickDirectDueCardForTag(s, env, chosenBefore.tag)), `${ep.level} round ${r} chooseLevelTurn picks a due-serving action when any exists`);
      let p = Handlers.onLevelWait(s, env);
      s = { ...s, ...p };
      if (s.lvlPhase !== 'charTurn') break;
      p = Handlers.onLevelCharTurnDone(s, env);
      s = { ...s, ...p };
      if (s.lvlPhase === 'quiz') {
        const card = s.cards.find((c) => c.id === s.vocabReviewCardId);
        const tagHas = (tags[s.lvlCurrentTurn.tag] || []).includes(card && card.vocabId);
        if (anyDirectDue) {
          roundsChecked++;
          if (tagHas && !((s.toast || '').includes('backlog valve'))) directDueServedWhileAvailable++;
          else valveWhileDue++;
        }
        // Rate Good (never Again) -> back to Lek's move.
        p = Handlers.onLevelRateCard(s, env, s.vocabReviewCardId, 4);
        s = { ...s, ...p };
      }
      if (s.lvlPhase === 'result') {
        p = Handlers.onLevelResultDone(s, env);
        s = { ...s, ...p };
      }
      if (s.lvlPhase === 'playerMove') s = { ...s, toast: null };
    }
    assert(valveWhileDue === 0 && roundsChecked > 0 && directDueServedWhileAvailable === roundsChecked, `${L.id} never triggers valve while an action reviews due vocab (checked ${roundsChecked} rounds)`);
  }
}

console.log(`\nvalidate-b3v3-content: ${passed} passed, ${failed} failed`);
if (failed) { for (const f of failures) console.error('  FAIL:', f); process.exit(1); }
