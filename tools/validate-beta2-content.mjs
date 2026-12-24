// validate-beta2-content.mjs — content validator for the beta-2 levels.
// Run: node tools/validate-beta2-content.mjs  (or `npm run validate:content`)
//
// Pins every beta-2 content-todo rule across ALL shipped levels (not just one
// example): selectable container/person quest targets with no round-8 wait,
// stage items reaching Lek's pockets on schedule, the charger-bank penalty
// living on quest targets and moved by FRC actions (probabilistic, never
// blocking), three unique signature items per recurring character with FRC
// `uses` always in hand, single-location item model + getContents, power-ups
// absent from story roles, Kwang she/her pronouns, the lvl_003 tin recipient,
// and manifest / episodes / service-worker cache sync.

import { readFileSync, readdirSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import {
  getProps, Handlers, generateCards, startLevelState, getContents,
  getItemLocations, beta2ActionInfo, POWER_UP_OBJECTS, drawPowerUpCount,
} from '../src/controller/controller.js';

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = join(here, '..');
const cmsDir = join(appRoot, 'public', 'cms');
const cms = (f) => JSON.parse(readFileSync(join(cmsDir, f), 'utf8'));

const vocabItems = cms('vocab_items.json');
const manifest = cms('level.json');
const tagsArr = cms('tags.json');
const charactersArr = cms('characters.json');
const placesArr = cms('places.json');
const episodes = cms('episodes.json');
const seed = cms('seed.json');
const swSrc = readFileSync(join(appRoot, 'public', 'sw.js'), 'utf8');
const pkg = JSON.parse(readFileSync(join(appRoot, 'package.json'), 'utf8'));

const levels = {};
for (const f of readdirSync(join(cmsDir, 'levels')).filter((x) => x.endsWith('.json')).sort()) {
  const d = cms('levels/' + f);
  levels[d.id] = d;
}
const tags = Object.fromEntries(tagsArr.map((t) => [t.id, t.vocab_item_ids]));
const characters = Object.fromEntries(charactersArr.map((c) => [c.id, c]));
const places = Object.fromEntries(placesArr.map((p) => [p.id, p]));
const tagMeta = Object.fromEntries(tagsArr.map((t) => [t.id, { name: t.name, description: t.description, picture: t.picture }]));

const FIXED_DAY = 20795;
let GAUSS = 5;
const env = {
  content: { pageTitles: [], vocabItems, level: manifest, tags, characters, places, tagMeta, episodes },
  time: {
    getTimestamp: () => FIXED_DAY * 86400000,
    getDayStart: () => FIXED_DAY * 86400000,
    getDaysSinceEpoch: () => FIXED_DAY,
  },
  downloadFile: () => {},
  checkForUpdates: () => {},
  loadContent: () => vocabItems,
  saveContent: () => {},
  speakThai: () => {},
  beta2Gauss: () => GAUSS,
  beta2PowerUpRng: () => 0.75, // always draws 1 copy unless overridden
};

let passed = 0, failed = 0;
function assert(cond, msg) {
  if (cond) passed++;
  else { failed++; console.error('FAIL:', msg); }
}
const apply = (s, u) => (u && Object.keys(u).length ? { ...s, ...u } : s);
const play = (s, evt, ...a) => apply(s, Handlers[evt](s, env, ...a));
const NPCS = ['char_mae_tim', 'char_bank', 'char_kwang', 'char_je_fah', 'char_ko_naing', 'char_note'];
const POWER_IDS = new Set(POWER_UP_OBJECTS.map((p) => p.id));
const stripQuotes = (s) => s.replace(/'[^']*'/g, "''");
const hasMalePronoun = (s) => /\b(he|his|him|himself)\b/i.test(s);
const shortName = (name) => name.replace(/^the /, '');

function makeB2State(ep, overrides = {}) {
  const base = {
    betaVersion: 2, vocabItems, cards: generateCards(vocabItems), tags, characters, places, tagMeta, episodes,
    level: manifest, levels,
    currentView: 'welcome',
    attributeScores: {}, attributes: {},
    episodePlays: {}, episodesPlayedToday: [], episodesPlayedTodayDay: FIXED_DAY,
    cardStats: { ...(seed.cardStats || {}) }, againQueue: [...(seed.againQueue || [])], againDelayCounter: 0,
    newCardsRatedToday: 0, newCardsRatedTodayDay: FIXED_DAY,
    lastQuizCardIds: [], dateshift: 0,
    lekStances: {}, lekKeepsakes: [], lekPowerUps: { give: 0, keep: 0, work: 0 },
    ...overrides,
  };
  return apply(base, startLevelState(base, ep));
}

// Shared single-location invariants on live rendered props. Every object in
// the canonical map renders in EXACTLY ONE container/footer and nowhere else.
function checkSceneInvariants(s, tag) {
  const p = getProps(s, env).level;
  const loc = getItemLocations(s);
  for (const [oid, c] of Object.entries(loc)) {
    assert(typeof c === 'string' && c.length > 0, `${tag}: ${oid} location is ONE string (${JSON.stringify(c)})`);
  }
  if (p.move && p.move.containers) {
    const holders = [...p.move.containers, p.move.footer].filter(Boolean);
    const renderedCounts = {};
    for (const c of holders) {
      assert(typeof c.getContents === 'function', `${tag}: container ${c.id} exposes getContents()`);
      const fromMethod = c.getContents();
      assert(fromMethod.every((it) => it.location === c.id), `${tag}: ${c.id}.getContents() filters by item.location`);
      assert(JSON.stringify(c).indexOf('getContents') === -1, `${tag}: ${c.id} getContents is non-enumerable (not persisted)`);
      const mIds = fromMethod.map((x) => x.id).sort();
      const oIds = (c.objectIds || []).slice().sort();
      assert(JSON.stringify(mIds) === JSON.stringify(oIds), `${tag}: ${c.id} getContents() agrees with objectIds`);
      for (const b of c.objects || []) {
        assert(b.location === c.id, `${tag}: badge ${b.id} location (${b.location}) matches holder row (${c.id})`);
        renderedCounts[b.id] = (renderedCounts[b.id] || 0) + 1;
      }
    }
    for (const oid of Object.keys(loc)) {
      assert(renderedCounts[oid] === 1, `${tag}: ${oid} rendered exactly once across scene (got ${renderedCounts[oid] || 0})`);
    }
  }
  return p;
}

function stepTurnLoop(s) {
  if (s.lvlPhase === 'narrator') return play(s, 'onLevelNextLine');
  if (s.lvlPhase === 'charTurn') return play(s, 'onLevelCharTurnDone');
  if (s.lvlPhase === 'result') return play(s, 'onLevelResultDone');
  if (s.lvlPhase === 'quiz') return play(s, 'onLevelRateCard', s.vocabReviewCardId, 2);
  return s;
}

// ---------------------------------------------------------------------------
console.log('validate-beta2-content: checking manifest, service worker, power-up catalog...');
// ---------------------------------------------------------------------------
{
  const ids = Object.keys(levels).sort();
  assert(ids.length === 7, `7 bundled levels (got ${ids.length})`);
  assert(JSON.stringify((manifest.levels || []).slice().sort()) === JSON.stringify(ids), 'level.json manifest lists exactly the bundled level files');
  const cacheNames = [...swSrc.matchAll(/const (?:CONTENT_)?CACHE_NAME = '([^']+)'/g)].map((m) => m[1]);
  assert(cacheNames.length === 2 && cacheNames[0] === cacheNames[1], `sw.js CACHE_NAME and CONTENT_CACHE_NAME match (${cacheNames.join(', ')})`);
  assert(pkg.scripts && pkg.scripts['validate:content'] === 'node tools/validate-beta2-content.mjs', 'package.json wires validate:content script');

  assert(POWER_UP_OBJECTS.length === 3 && new Set(POWER_UP_OBJECTS.map((p) => p.stance)).size === 3, 'three power-up objects, one per stance');
  assert(POWER_UP_OBJECTS.every((p, i) => p.name && p.id && p.stance === ['give', 'keep', 'work'][i]), 'power-up objects map to give/keep/work in order');

  // Geometric payout: 50% 1 copy, 25% 2, 12.5% 3, 1/16 4..., minimum 1.
  let seedNum = 123456789;
  const rng = () => { seedNum = (seedNum * 1664525 + 1013904223) >>> 0; return seedNum / 4294967296; };
  const N = 40000;
  const hist = {};
  for (let i = 0; i < N; i++) {
    const n = drawPowerUpCount(rng);
    assert(n >= 1, `power-up draw returns at least 1 copy (got ${n})`);
    hist[n] = (hist[n] || 0) + 1;
  }
  assert(Math.abs((hist[1] || 0) / N - 0.5) < 0.01, `P(1 copy) ~ 0.50 (${((hist[1] || 0) / N).toFixed(3)})`);
  assert(Math.abs((hist[2] || 0) / N - 0.25) < 0.01, `P(2 copies) ~ 0.25 (${((hist[2] || 0) / N).toFixed(3)})`);
  assert(Math.abs((hist[3] || 0) / N - 0.125) < 0.01, `P(3 copies) ~ 0.125 (${((hist[3] || 0) / N).toFixed(3)})`);
  const tail = (hist[4] || 0) + (hist[5] || 0) + (hist[6] || 0) + (hist[7] || 0);
  assert(tail / N > 0.05, `jackpots (4+ copies) occur at expected ~12.5% rate (${(tail / N).toFixed(3)})`);
}

// ---------------------------------------------------------------------------
console.log('validate-beta2-content: checking recurring character signature inventories...');
// ---------------------------------------------------------------------------
{
  const sigSeen = new Map();
  for (const cid of NPCS) {
    const ch = characters[cid];
    assert(ch && Array.isArray(ch.inventory) && ch.inventory.length === 3, `${cid} starts with 3 inventory objects`);
    assert(new Set(ch.inventory).size === 3, `${cid} inventory has 3 distinct objects`);
    for (const oid of ch.inventory) {
      assert(!sigSeen.has(oid), `${oid} unique to ${cid} (not also in ${sigSeen.get(oid)})`);
      sigSeen.set(oid, cid);
      assert(oid !== 'obj_charger_bank' && !POWER_IDS.has(oid), `${oid} is not penalty or power-up`);
      assert(!((characters.char_lek || {}).inventory || []).includes(oid), `${oid} not in Lek's default inventory`);
    }
  }
}

// ---------------------------------------------------------------------------
console.log('validate-beta2-content: checking Kwang pronouns and lvl_003 tin ownership...');
// ---------------------------------------------------------------------------
{
  const charNames = Object.values(characters).map((c) => c.name).filter((n) => n && n !== 'Lek');
  for (const L of Object.values(levels)) {
    const label = L.id;
    for (const section of ['opening', 'finale']) {
      for (const beat of L[section] || []) {
        const outside = stripQuotes(beat.dialogue || '');
        if (beat.character === 'char_kwang') {
          assert(!hasMalePronoun(outside), `${label} ${section}: Kwang beat has no male pronouns outside quotes (${outside})`);
        }
      }
    }
    for (const t of L.turns || []) {
      if (t.speaker === 'char_kwang' || L.frc === 'char_kwang') {
        assert(!hasMalePronoun((t.stage_directions || []).join(' ')), `${label} ${t.id}: Kwang FRC stage directions use she/her`);
      }
      const r = (L.turnResults || {})[t.id] || {};
      if (r.speaker === 'char_kwang') {
        assert(!hasMalePronoun(stripQuotes(r.line || '')), `${label} ${t.id}: Kwang result narration uses she/her`);
      }
    }
    // Any string field naming Kwang with male pronouns in narration (outside quotes)
    // or any sentence naming Kwang alongside a male pronoun.
    const walk = (x, path) => {
      if (typeof x === 'string') {
        if (x.includes('Kwang')) {
          for (const sent of x.split(/(?<=[.!?])\s+/)) {
            if (sent.includes('Kwang') && hasMalePronoun(sent)) {
              assert(false, `${label} male pronoun in Kwang sentence at ${path}: ${sent}`);
            }
          }
        }
        // Track last-named character across consecutive narration sentences:
        // "Kwang ... . He ..." without another person named in between.
        let lastChar = null;
        for (const sent of stripQuotes(x).split(/(?<=[.!?])\s+/)) {
          const mentioned = [];
          if (sent.includes('Kwang')) mentioned.push('char_kwang');
          for (const cn of charNames) if (sent.includes(cn)) mentioned.push(cn);
          if (mentioned.length) lastChar = mentioned[mentioned.length - 1];
          else if (hasMalePronoun(sent) && lastChar === 'char_kwang') {
            // Only flag unambiguous pronoun-led continuation ("He ...", "His ...").
            assert(!/^\s*(he|his|him)\b/i.test(sent), `${label} Kwang followed by male-pronoun sentence at ${path}: ${sent}`);
          }
        }
      } else if (Array.isArray(x)) x.forEach((v, i) => walk(v, `${path}[${i}]`));
      else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) walk(v, `${path}.${k}`);
    };
    walk(L, label);
  }

  const l3 = levels.lvl_003;
  const stmt = l3.quest.statement;
  assert(/Lek's biscuit tin/.test(stmt), 'lvl_003 statement names the biscuit tin as Lek\'s');
  assert(!/Kwang's biscuit tin|biscuit tin[^.]{0,25}to Kwang|bring[^.]{0,30}tin[^.]{0,30}Kwang/i.test(stmt), 'lvl_003 statement never hands Lek\'s tin to Kwang');
  for (const st of l3.quest.stages) {
    assert(!(st.item === 'obj_biscuit_tin' && st.target === 'char_kwang'), `${st.id}: tin is not a quest gift to Kwang`);
    const w = st.world || {};
    assert(!((w.giveCharObject || {}).char_kwang === 'obj_biscuit_tin'), `${st.id}: world does not give tin to Kwang`);
  }
}

// ---------------------------------------------------------------------------
console.log('validate-beta2-content: checking per-level beta-2 content and simulated playthroughs...');
// ---------------------------------------------------------------------------
for (const L of Object.values(levels)) {
  const lid = L.id;
  const tag = `[${lid}]`;
  const ep = episodes.find((e) => e.level === lid);
  assert(!!ep, `${tag} episode manifest entry exists`);
  assert(ep && ep.title === L.title, `${tag} episode title matches level title ("${ep && ep.title}" vs "${L.title}")`);
  assert(swSrc.includes(`cms/levels/${lid}.json`), `${tag} level JSON listed in sw.js STATIC_ASSETS`);
  assert(L.objects['obj_charger_bank'] && L.objects['obj_charger_bank'].penalty === true, `${tag} charger bank is marked penalty`);
  for (const pid of POWER_IDS) assert(!(pid in L.objects), `${tag} power-up ${pid} never appears in level story objects`);
  const rawText = JSON.stringify(L).toLowerCase();
  for (const word of ['candy bar', 'energy drink', 'amulet', 'powerup_']) {
    assert(!rawText.includes(word), `${tag} story text never uses power-up word "${word}"`);
  }

  // Cast SIG inventories in level match characters.json and never overlap table/pockets.
  const initialLek = new Set(L.lekInventory || []);
  for (const cid of L.cast) {
    const inv = (L.charInventory && L.charInventory[cid]) || characters[cid].inventory || [];
    assert(JSON.stringify(inv.slice().sort()) === JSON.stringify((characters[cid].inventory || []).slice().sort()), `${tag} ${cid} level inventory equals signature triple`);
    for (const oid of inv) assert(!initialLek.has(oid), `${tag} ${cid} SIG item ${oid} does not start in Lek's pockets`);
  }
  const ctnIds = new Set((L.containers || []).map((c) => c.id));
  const holdersSeen = {};
  for (const c of L.containers || []) {
    for (const oid of c.objectIds || []) {
      assert(!(oid in holdersSeen), `${tag} static placement ${oid} not listed in two containers (${holdersSeen[oid]}, ${c.id})`);
      holdersSeen[oid] = c.id;
      assert(!initialLek.has(oid), `${tag} static container item ${oid} not also in Lek's pockets`);
    }
  }
  for (const [cid, inv] of Object.entries(L.charInventory || {})) {
    for (const oid of inv) {
      assert(!(oid in holdersSeen), `${tag} charInventory item ${oid} not duplicated in ${holdersSeen[oid]} and ${cid}`);
      holdersSeen[oid] = cid;
    }
  }

  // Stage structure: targets selectable, no turn-gates, items obtainable in order.
  const stages = L.quest.stages || [];
  assert(stages.length === 3, `${tag} 3 quest stages`);
  const stageItems = stages.map((s) => s.item);
  assert(new Set(stageItems).size === 3, `${tag} stage items are distinct`);
  const stageTargets = stages.map((s) => s.target);
  assert(stages.every((st) => !st.gateTurns), `${tag} no turn-gated stages (gateTurns falsy everywhere)`);
  assert(stages.every((st) => L.cast.includes(st.target) || ctnIds.has(st.target)), `${tag} every stage target is a selectable cast person or inanimate container`);
  assert(ctnIds.has(stages[2].target), `${tag} stage C target is an inanimate container (${stages[2].target})`);
  assert(L.lekInventory.includes(stages[0].item) && L.lekInventory.includes(stages[2].item), `${tag} stage A and C items start in Lek's pockets`);
  assert((stages[0].world.addToLek || []).includes(stages[1].item), `${tag} stage B item handed to Lek by completing stage A`);
  for (const st of stages) {
    const objs = L.objects;
    assert(objs[st.item] && objs[st.item].name, `${st.id} item resolves in level objects`);
    const itShort = shortName(objs[st.item].name);
    const tgObj = characters[st.target] || (L.containers || []).find((c) => c.id === st.target) || {};
    const tgShort = shortName(tgObj.name || st.target);
    assert(st.clues.length === 2, `${st.id} two clues`);
    assert(st.clues[0].includes(itShort) || st.objective.includes(itShort), `${st.id} item clue/objective names item "${itShort}"`);
    assert(st.clues[1].includes(tgShort), `${st.id} target clue names target "${tgShort}" (${st.clues[1]})`);
    for (const txt of [st.objective, st.line, ...st.clues]) {
      assert(!/obj_[a-z0-9_]+/.test(txt), `${st.id} no raw object ids leak into text (${txt.slice(0, 50)})`);
    }
    const w = st.world || {};
    if (w.giveCharObject && w.giveCharObject[st.target] === undefined && st.item !== stages[1].item) {
      // A stage that hands away its own item must hand it to its own target.
      if (Object.values(w.giveCharObject).includes(st.item)) {
        assert(false, `${st.id} hands its own item to someone other than its target`);
      }
    }
  }

  // Penalty placement & FRC scripted moves.
  assert(!stageItems.includes('obj_charger_bank'), `${tag} penalty object is never a quest stage item`);
  assert(stages[2].target && !(L.lekInventory || []).includes('obj_charger_bank'), `${tag} penalty object starts on a container, not in Lek's pockets`);
  const allPenMoves = L.turns.map((t) => ((L.turnResults[t.id] || {}).moveItems || {})['obj_charger_bank']).filter(Boolean);
  assert(allPenMoves.length >= 4, `${tag} at least 4 FRC turns move the charger bank (${allPenMoves.length})`);
  const targetSet = new Set(stageTargets);
  assert(allPenMoves.every((d) => targetSet.has(d)), `${tag} every penalty move lands on a stage target container (${allPenMoves.join(', ')})`);

  // FRC uses + turns integrity.
  const frcSig = characters[L.frc].inventory;
  for (const t of L.turns) {
    assert(t.speaker === L.frc, `${tag} ${t.id} speaker is the FRC`);
    assert(frcSig.includes(t.uses), `${tag} ${t.id} uses (${t.uses}) is one of FRC's 3 signature objects`);
    assert(!stageItems.includes(t.uses), `${tag} ${t.id} uses is never a quest stage item`);
    assert((t.stage_directions || []).length > 0 && (t.stage_directions || []).join(' ').includes(L.objects[t.uses].name), `${tag} ${t.id} stage direction names its used object`);
    const r = L.turnResults[t.id] || {};
    assert(typeof r.line === 'string' && r.line.length > 10, `${tag} ${t.id} has a result line`);
    assert(!(r.addToLek || []).length && !(r.removeFromLek || []).length, `${tag} ${t.id} turn result grants/removes no quest items`);
    if (r.moveItems) {
      for (const [mid, dest] of Object.entries(r.moveItems)) {
        assert(mid === 'obj_charger_bank' && (ctnIds.has(dest) || L.cast.includes(dest) || dest === 'char_lek'), `${tag} ${t.id} moveItems moves charger bank to valid container`);
      }
    }
  }
  // Stage worlds never move FRC's `uses` items out of FRC's hands.
  for (const st of stages) {
    const w = st.world || {};
    for (const u of frcSig) {
      assert(!(w.addToLek || []).includes(u), `${st.id} world does not hand FRC signature item ${u} to Lek`);
      for (const [who, oid] of Object.entries(w.giveCharObject || {})) assert(!(oid === u && who !== L.frc), `${st.id} world gives FRC SIG ${u} away to ${who}`);
      assert(!Object.values(w.removeFromChar || {}).includes(u), `${st.id} world removes FRC SIG ${u} without replacement`);
    }
  }

  // ---- Simulated checks on the real controller ----
  let s = makeB2State(ep, { lekKeepsakes: ['obj_old_keepsake'] });
  assert(!s.lvlInventory.includes('obj_old_keepsake') && !Object.values(getItemLocations(s)).includes('obj_old_keepsake') && !getItemLocations(s)['obj_old_keepsake'], `${tag} beta-2 start excludes beta-1 keepsakes from pockets`);
  assert(s.lvlInventory.every((id) => !POWER_IDS.has(id)), `${tag} power-ups never dealt into Lek's story pockets`);

  // (A) Penalty starts on the stage-C container and moves on FRC turns, changing
  // difficulty on targets by exactly 1 without ever changing match/blocking.
  const loc0 = getItemLocations(s);
  assert(loc0['obj_charger_bank'] === stages[2].target, `${tag} penalty object starts ON the stage-C target container`);
  {
    const sA = { ...s, lvlPhase: 'playerMove' };
    const withPen = { ...sA, lvlItemLocations: { ...getItemLocations(sA), obj_charger_bank: stages[0].target } };
    const noPen = { ...sA, lvlItemLocations: { ...getItemLocations(sA), obj_charger_bank: 'char_lek' } };
    const iWith = beta2ActionInfo(withPen, stages[0].target, stages[0].item);
    const iNo = beta2ActionInfo(noPen, stages[0].target, stages[0].item);
    assert(iWith.match && iNo.match, `${tag} penalty never changes whether pair is the quest pair`);
    assert(iWith.difficulties.every((d, i) => d === iNo.difficulties[i] + 1), `${tag} penalty object raises target difficulty by exactly 1`);
  }

  // Simulate every scripted FRC turn once in script order; verify highlight on
  // charTurn AND result, penalty movement deltas, and FRC still holding `uses`.
  let sim = s;
  const chargerLocs = [getItemLocationOf(sim, 'obj_charger_bank')];
  function getItemLocationOf(st, oid) { return getItemLocations(st)[oid]; }
  for (const t of L.turns) {
    sim = { ...sim, lvlPhase: 'charTurn', lvlCurrentTurn: t, lvlResultSource: null };
    let p = getProps(sim, env).level;
    checkSceneInvariants(sim, `${tag} ${t.id} charTurn`);
    assert(p.frcHighlight && p.frcHighlight.containerId, `${tag} ${t.id} charTurn has FRC target container highlight`);
    assert(p.frcHighlight.objectId === t.uses && p.frcHighlight.useContainerId, `${tag} ${t.id} charTurn highlights used item + its container`);
    const ctnViews = [...p.move.containers, p.move.footer];
    const useCtnView = ctnViews.find((c) => c.id === p.frcHighlight.useContainerId);
    assert(useCtnView && (useCtnView.objects || []).some((o) => o.id === t.uses), `${tag} ${t.id} used badge is rendered inside useContainerId row`);
    const hlTargetView = ctnViews.find((c) => c.id === p.frcHighlight.containerId);
    assert(!!hlTargetView, `${tag} ${t.id} highlighted containerId is a rendered row/footer`);

    sim = play(sim, 'onLevelCharTurnDone');
    assert(sim.lvlPhase === 'result' && sim.lvlResultSource === 'frc', `${tag} ${t.id} resolves into FRC result`);
    const pRes = checkSceneInvariants(sim, `${tag} ${t.id} result`);
    assert(pRes.result && pRes.result.resultSource === 'frc' && typeof pRes.frcName === 'string' && pRes.frcName.length > 0, `${tag} ${t.id} result exposes resultSource and frcName for continue label`);
    const rl = pRes.frcHighlight;
    assert(rl && rl.containerId && ctnViewsOf(pRes).some((c) => c.id === rl.containerId), `${tag} ${t.id} result highlight container resolves on screen`);
    const useCtnAfter = ctnViewsOf(pRes).find((c) => c.id === rl.useContainerId);
    assert(useCtnAfter && (useCtnAfter.objects || []).some((o) => o.id === t.uses), `${tag} ${t.id} result used badge visible in its container`);
    assert(getItemLocations(sim)[t.uses] === L.frc, `${tag} ${t.id} FRC still physically holds used item after action`);
    if (t.target && t.target.type === 'object' && rl.targetObjectId) {
      const tView = ctnViewsOf(pRes).find((c) => c.id === rl.containerId);
      assert(tView && (tView.objects || []).some((o) => o.id === rl.targetObjectId), `${tag} ${t.id} targeted object badge rendered in highlighted row`);
    }
    const rDef = L.turnResults[t.id] || {};
    if (rDef.moveItems && rDef.moveItems['obj_charger_bank']) {
      assert(rl.moveObjectIds && rl.moveObjectIds.includes('obj_charger_bank'), `${tag} ${t.id} result highlight flags moved charger bank`);
      assert(getItemLocations(sim)['obj_charger_bank'] === rDef.moveItems['obj_charger_bank'], `${tag} ${t.id} charger bank location equals scripted destination`);
    }
    chargerLocs.push(getItemLocations(sim)['obj_charger_bank']);
  }
  function ctnViewsOf(p) { return [...p.move.containers, p.move.footer]; }
  const distinctChargerLocs = new Set(chargerLocs);
  assert(distinctChargerLocs.size >= 3, `${tag} charger bank actually visits >= 3 distinct containers over the 8 turns (${[...distinctChargerLocs].join(', ')})`);
  // Check consecutive penalty moves each physically relocate the charger bank.
  let curPenSim = loc0['obj_charger_bank'];
  for (const t of L.turns) {
    const r = L.turnResults[t.id] || {};
    if (r.moveItems && r.moveItems['obj_charger_bank']) {
      assert(r.moveItems['obj_charger_bank'] !== curPenSim, `${tag} ${t.id} charger moves to a different container than it currently occupies`);
      curPenSim = r.moveItems['obj_charger_bank'];
    }
  }

  // (B) Full quest playthrough via real handlers: no waits, no round-8 gate,
  // single-location uniqueness checked at every step, power-up prize on win.
  GAUSS = 5; // generous draw: always clears skill thresholds, never quest gating
  let run = makeB2State(ep, { lekKeepsakes: [] });
  run = { ...run, lvlPhase: 'playerMove' };
  // Reach a real playerMove through the narrator & first FRC turn:
  run = makeB2State(ep, { lekKeepsakes: [] });
  let guard = 0;
  while (run.lvlPhase === 'narrator' && guard++ < 20) run = stepTurnLoop(run);
  guard = 0;
  while (run.lvlPhase !== 'playerMove' && guard++ < 20) run = stepTurnLoop(run);
  checkSceneInvariants(run, `${tag} playthrough start`);
  const stancesUsed = [];
  guard = 0;
  while (run.lvlPhase !== 'won' && guard++ < 120) {
    if (run.lvlPhase === 'playerMove') {
      const st = L.quest.stages[run.lvlQuestStage];
      const pMove = checkSceneInvariants(run, `${tag} playerMove before stage ${run.lvlQuestStage + 1}`);
      assert(pMove.move.footer.objects.some((o) => o.id === st.item), `${tag} stage ${run.lvlQuestStage + 1} item ${st.item} is in Lek's footer pockets without waiting`);
      assert(pMove.move.containers.some((c) => c.id === st.target), `${tag} stage ${run.lvlQuestStage + 1} target ${st.target} is rendered as a selectable container row`);
      run = play(run, 'onSelectInventoryCard', st.item);
      run = play(run, 'onSelectSceneCard', st.target);
      assert(run.lvlPhase === 'choices', `${tag} selecting quest item + target opens choices drawer`);
      const pc = getProps(run, env).level;
      assert(pc.choices.options.length === 3, `${tag} drawer has 3 stance buttons`);
      assert(pc.choices.options.every((o) => o.powerUp && o.powerUp.difficulty === o.difficulty - 1), `${tag} adjacent power-up button shows difficulty reduced by 1`);
      // Stance pattern: keep on stages A & B, give on stage C -> 'keep' is most used.
      const stanceIdx = (run.lvlQuestStage === 2) ? 0 : 1;
      stancesUsed.push(['give', 'keep', 'work'][stanceIdx]);
      run = play(run, 'onLevelChooseAction', stanceIdx, false);
      checkSceneInvariants(run, `${tag} after quest stage choice ${run.lvlQuestStage}`);
      assert(run.lvlPhase === 'result' && run.lvlResultSource === 'lek', `${tag} Lek action resolves to Lek result`);
      const pResLek = getProps(run, env).level;
      assert(pResLek.result.resultSource === 'lek', `${tag} Lek result tagged 'lek' for "continue to {FRC}'s turn"`);
      continue;
    }
    if (run.lvlPhase === 'charTurn' || (run.lvlPhase === 'result' && run.lvlResultSource === 'frc') || run.lvlPhase === 'playerMove') {
      checkSceneInvariants(run, `${tag} loop phase ${run.lvlPhase}`);
    }
    run = stepTurnLoop(run);
  }
  assert(run.lvlPhase === 'won', `${tag} quest won via normal play without waits (guard=${guard}, phase=${run.lvlPhase})`);
  assert((run.lvlTurnsTaken || 0) < 8, `${tag} quest winnable before round 8 without waiting (FRC rounds taken = ${run.lvlTurnsTaken})`);
  assert((run.lekKeepsakes || []).length === 0, `${tag} beta-2 completion grants zero keepsakes`);
  const mostUsed = ['give', 'keep', 'work'].reduce((a, b) => ((run.lvlQuestStanceCounts || {})[b] || 0) > ((run.lvlQuestStanceCounts || {})[a] || 0) ? b : a, 'give');
  assert(mostUsed === 'keep', `${tag} most-used stance this quest computed from quest counts (${mostUsed})`);
  const expectedPu = POWER_UP_OBJECTS.find((p) => p.stance === 'keep');
  assert(run.lvlLastPowerUpAward && run.lvlLastPowerUpAward.objectId === expectedPu.id && run.lvlLastPowerUpAward.count >= 1, `${tag} final win awards most-used stance power-up (${JSON.stringify(run.lvlLastPowerUpAward)})`);
  assert((run.lekPowerUps || {}).keep === run.lvlLastPowerUpAward.count, `${tag} awarded copies added to power-up stash`);
  const wProps = getProps(run, env).level.won;
  assert(wProps && wProps.powerUpAward && wProps.reward === null && Array.isArray(wProps.powerUps), `${tag} won screen shows power-up prize and stash instead of keepsakes`);
}

// ---------------------------------------------------------------------------
console.log('validate-beta2-content: checking charger difficulty delta across scripted moves...');
// ---------------------------------------------------------------------------
// Show on real level data that charger moving from container A to B increases
// difficulty on B's stage target by 1 and decreases difficulty on A's by 1.
{
  for (const L of Object.values(levels)) {
    const ep = episodes.find((e) => e.level === L.id);
    const base = makeB2State(ep);
    const [sa, sb, sc] = L.quest.stages;
    const locs = getItemLocations(base);
    const stagesForTargets = [sa, sb, sc];
    // Simulate the exact scripted penalty sequence applied by turnResultEffects.
    let sSim = base;
    const seenTargetDifficulties = new Map();
    for (const t of L.turns) {
      sSim = { ...sSim, lvlPhase: 'charTurn', lvlCurrentTurn: t, lvlQuestStage: 0 };
      const beforeLocs = getItemLocations(sSim);
      sSim = play(sSim, 'onLevelCharTurnDone');
      const afterLocs = getItemLocations(sSim);
      const penAfter = afterLocs['obj_charger_bank'];
      assert(Object.values(afterLocs).every((v) => typeof v === 'string'), `${L.id} ${t.id} all locations strings after FRC move`);
      assert(beforeLocs['obj_charger_bank'] !== undefined, `${L.id} ${t.id} charger had a location before move`);
      // Verify each stage target's median difficulty matches charger presence.
      for (const st of stagesForTargets) {
        const hasPen = getItemLocations(sSim)['obj_charger_bank'] === st.target;
        const info = beta2ActionInfo(sSim, st.target, st.item);
        assert(info.breakdown.container === (hasPen ? -1 : 0), `${L.id} ${t.id} target ${st.target} container penalty reflects charger location`);
      }
      if (beforeLocs['obj_charger_bank'] !== penAfter && targetChanged(beforeLocs['obj_charger_bank'], penAfter, stagesForTargets)) {
        const srcT = beforeLocs['obj_charger_bank'];
        const dstT = penAfter;
        const sStageBefore = { ...sSim, lvlItemLocations: { ...afterLocs, obj_charger_bank: srcT } };
        const sStageAfter = { ...sSim, lvlItemLocations: { ...afterLocs, obj_charger_bank: dstT } };
        const itemForSrc = (stagesForTargets.find((st) => st.target === srcT) || stagesForTargets[0]).item;
        const dSrcBefore = beta2ActionInfo(sStageBefore, srcT, itemForSrc).difficulties;
        const dSrcAfter = beta2ActionInfo(sStageAfter, srcT, itemForSrc).difficulties;
        assert(dSrcAfter[0] === dSrcBefore[0] - 1, `${L.id} ${t.id} moving penalty OFF a target lowers its difficulty by 1`);
        seenTargetDifficulties.set(srcT, (seenTargetDifficulties.get(srcT) || 0) + 1);
      }
    }
  }
}
function targetChanged(a, b, stages) { return a !== b && stages.some((s) => s.target === a || s.target === b); }

console.log(`\nvalidate-beta2-content: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
