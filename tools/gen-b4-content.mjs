// Beta 4 full 2-week content generator (140 levels + shared 310 tagged triplets).
// Resumable via /mnt/agents/work/b4ship/gen/ caches. Never writes API keys to disk.
import fs from 'fs';
import path from 'path';
import { dsJson, mapLimit } from './b4gen/ds.mjs';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const GEN_DIR = process.env.B4_GEN_DIR || '/mnt/agents/work/b4ship/gen';
fs.mkdirSync(`${GEN_DIR}/cache`, { recursive: true });
fs.mkdirSync(`${GEN_DIR}/levels`, { recursive: true });
const LOG = `${GEN_DIR}/gen.log`;
function log(...a) {
  const line = `[${new Date().toISOString()}] ${a.join(' ')}`;
  console.log(line);
  fs.appendFileSync(LOG, line + '\n');
}
function cacheGet(key) {
  const p = `${GEN_DIR}/cache/${key}.json`;
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
}
function cacheSet(key, val) {
  fs.writeFileSync(`${GEN_DIR}/cache/${key}.json`, JSON.stringify(val));
}

const vocabList = JSON.parse(fs.readFileSync(`${ROOT}/public/cms/vocab_items.json`, 'utf8'));
const vocabById = Object.fromEntries(vocabList.map((v) => [v.id, v]));
const charsList = JSON.parse(fs.readFileSync(`${ROOT}/public/cms/characters.json`, 'utf8'));
const charById = Object.fromEntries(charsList.map((c) => [c.id, c]));
const GID = { char_bank: 'M', char_lek: 'M', char_note: 'M', char_ko_naing: 'M', char_kwang: 'F', char_je_fah: 'F', char_mae_tim: 'F' };
const CHAR_NAMES = charsList.map((c) => c.name); // Lek, Mae Tim, Bank, Kwang, Je Fah, Ko Naing, Note
const NAME_RE = new RegExp(`\\b(${CHAR_NAMES.map((n) => n.replace(' ', '\\s+')).join('|')})\\b`);
const THAI_RE = /[\u0e00-\u0e7f]/;
const PRN3_RE = /\b(he|him|his|himself|she|her|hers|herself)\b/i;

const placesArr = JSON.parse(fs.readFileSync(`${ROOT}/public/cms/places.json`, 'utf8'));
const placeById = Object.fromEntries(placesArr.map((p) => [p.id, p]));
const baseLevels = [];
for (let i = 1; i <= 70; i++) {
  const id = `lvl_${String(i).padStart(3, '0')}`;
  baseLevels.push(JSON.parse(fs.readFileSync(`${ROOT}/public/cms/levels/${id}.json`, 'utf8')));
}

// Clean venue container names (2 per venue, replacing the 7 shared archetypes).
const VENUE_CONTAINERS = {
  place_copy_shop: ['the out-tray counter', 'the document shelf'],
  place_laundromat: ['the folding counter', 'the laundry basket bench'],
  place_win_rank: ['the fare box on the post', 'the helmet rack'],
  place_somtam_cart: ["the cart's side table", 'the condiment tray'],
  place_condo_tower: ['the lobby parcel shelf', 'the mail cubby'],
  place_construction_camp: ['the site shelf', 'the tool crib bench'],
  place_wat: ['the merit table', 'the donation box ledge'],
  place_last_rai: ["the field shed's plank table", 'the harvest crate'],
};
const ALL_CONTAINER_NAMES = new Set([
  ...Object.values(VENUE_CONTAINERS).flat(),
  'the lost-and-found shelf', 'the out-tray counter', "the cart's side table", 'the fare box on the post', 'the merit table', 'the site shelf', "the field shed's plank table",
  'counter tray', 'the counter tray', 'living room table', 'offering table', 'clinic bench',
]);

const FOREIGN_VENUE_TERMS = {
  place_copy_shop: ['laundromat', 'washing machine', 'wat', 'monk', 'offering table', 'som tam', 'food cart', 'rice paddy', 'construction site', 'hoarding'],
  place_laundromat: ['wat', 'monk', 'offering table', 'som tam', 'rice paddy', 'copy machine', 'copier'],
  place_win_rank: ['laundromat', 'washing machine', 'wat', 'monk', 'offering table', 'copy shop', 'clinic', 'hospital'],
  place_somtam_cart: ['laundromat', 'washing machine', 'wat', 'monk', 'offering table', 'construction site', 'hoarding'],
  place_condo_tower: ['laundromat', 'washing machine', 'wat', 'monk', 'offering table', 'som tam', 'food cart'],
  place_construction_camp: ['laundromat', 'washing machine', 'wat', 'monk', 'offering table', 'som tam cart'],
  place_wat: ['laundromat', 'washing machine', 'som tam', 'food cart', 'construction site', 'hoarding'],
  place_last_rai: ['laundromat', 'washing machine', 'wat', 'monk', 'offering table', 'som tam cart', 'copy shop'],
};

// --- Nonloc tags with constrained swap + UI label cleanups ---
const nonlocRaw = JSON.parse(fs.readFileSync('/mnt/agents/work/b4/cache/nonloc_tags_v2.json', 'utf8'));
const nonlocTags = JSON.parse(JSON.stringify(nonlocRaw));
{
}
nonlocTags.find((t) => t.id === 'tag_pn_02').name = 'Requesting a specific service or change';
nonlocTags.find((t) => t.id === 'tag_pn_18').name = 'Asking permission or checking ownership';
const tagById = Object.fromEntries(nonlocTags.map((t) => [t.id, t]));
const nonlocTagMap = Object.fromEntries(nonlocTags.map((t) => [t.id, t.vocab_item_ids]));
const nonlocTagMeta = Object.fromEntries(nonlocTags.map((t) => [t.id, { name: t.name }]));
{
  const allV = nonlocTags.flatMap((t) => t.vocab_item_ids);
  const uniq = new Set(allV);
  log(`Nonloc tags check: slots=${allV.length}, uniqueVocab=${uniq.size}, sizes=${nonlocTags.map((t) => t.vocab_item_ids.length).join(',')}`);
  if (uniq.size < 150) throw new Error('nonloc tag unique vocab coverage too low after swap');
}
// Cards for triplets: direction-specific card objects
const allCards = [];
for (const v of vocabList) for (const dir of ['eng-thai', 'thai-eng']) {
  allCards.push({ id: `card-${v.id}-${dir}`, vocabId: v.id, direction: dir, front: dir === 'eng-thai' ? v.english : v.thai, back: dir === 'eng-thai' ? v.thai : v.english });
}

// Canonical 24 tag slots per level covering all 20 tags (deterministic per level seed, 4 repeats)
function slotTagsForLevel(L, seedSalt) {
  const ids = nonlocTags.map((t) => t.id);
  const arr = [];
  // seeded deterministic shuffle helper
  let s = (seedSalt * 9301 + 49297) >>> 0;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const pool = [...ids];
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  const first20 = [...pool];
  const extra4 = [...ids].sort(() => rnd() - 0.5).slice(0, 4);
  return [...first20, ...extra4].map((t) => t); // length 24, covers all 20
}

// --- Part 2: 140 level skeletons & generation ---
function mulberry(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffle(arr, rnd) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function validPic(p) {
  if (!p || typeof p !== 'string') return '/img/narrator.jpg';
  const rel = p.startsWith('/') ? p : `/${p}`;
  return fs.existsSync(`${ROOT}/public/cms${rel}`) ? p : '/img/narrator.jpg';
}

const INFO_DOMAINS = [
  { outer: 'a photograph of Milan to define "fashion" in Lek\'s notebook of foreign words', mid: 'the caption code printed under that photograph', inner: 'the archive number of the folder holding it' },
  { outer: 'the exact riverboat whistle code for "home berth" in Lek\'s foreign-word notebook', mid: 'the page where the ferry signal table is taped', inner: 'the pilot\'s initials that open that signal book' },
  { outer: 'the correct temple fair blessing cadence for Lek\'s foreign-word collection', mid: 'the chant leader\'s marking on the leaflet', inner: 'the merit hall drawer key code' },
  { outer: 'a phrase for "warm rain" from the highlands for Lek\'s foreign-word notebook', mid: 'the dialect vowel mark beside that phrase', inner: 'the cassette label number for the dialect tapes' },
  { outer: 'the dye-house ratio for indigo blue named in Lek\'s notebook of foreign words', mid: 'the fermentation timing note under the ratio', inner: 'the vat label ink color code' },
  { outer: 'the old tram bell sequence that means "all clear" for Lek\'s word collection', mid: 'the conductor\'s route card explaining the bell', inner: 'the brass punch serial group' },
  { outer: 'a market auction hand signal for "hold the price" in Lek\'s foreign-word notebook', mid: 'the seller\'s chalk mark matching that signal', inner: 'the stall ledger row number' },
  { outer: 'the boatman\'s call for shallow water in Lek\'s notebook of foreign words', mid: 'the pole mark painted beside that call', inner: 'the landing stage tally number' },
  { outer: 'a village wedding toast phrase for Lek\'s collection of foreign words', mid: 'the elder\'s marginal note on the toast card', inner: 'the banquet seating envelope code' },
  { outer: 'the kite-maker\'s wind warning word from upcountry for Lek\'s notebook', mid: 'the bamboo tension notation for that kite', inner: 'the spool batch number on the reel' },
];

function buildLevelSkeleton(index) {
  const base = baseLevels[(index - 1) % 70];
  const weekSalt = index > 70 ? 7919 : 0;
  const rnd = mulberry(index * 2654435761 + weekSalt);
  const id = `b4_${String(index).padStart(3, '0')}`;
  const epId = `b4ep_${String(index).padStart(3, '0')}`;
  const venueId = base.location;
  const place = placeById[venueId];
  const cast = [...(base.cast || [])];
  const frc = base.frc;
  const otherChar = cast.find((c) => c !== frc) || cast[0];
  const frcName = charById[frc].name;
  const otherName = charById[otherChar].name;

  // Objects master pool from base.objects with valid pictures
  const baseObjs = base.objects || {};
  const objIdsAll = Object.keys(baseObjs);
  const penEntry = Object.entries(baseObjs).find(([, o]) => o.penalty) || [null, null];
  const penId = penEntry[0];

  // Lek's 3 stage tools = base.lekInventory (3 distinct pocket items)
  const lekInv = [...(base.lekInventory || [])].filter((x) => baseObjs[x]);
  while (lekInv.length < 3) {
    const extra = objIdsAll.find((o) => !lekInv.includes(o) && !(baseObjs[o] || {}).penalty);
    if (!extra) break;
    lekInv.push(extra);
  }
  const tools = lekInv.slice(0, 3);
  const toolOrder = shuffle(tools, rnd); // stage 0,1,2 tools

  // FRC routine props: 3 non-tool non-penalty props placed in FRC's charInventory
  const candidateRoutine = shuffle(objIdsAll.filter((o) => !tools.includes(o) && o !== penId && !(baseObjs[o] || {}).penalty), rnd);
  const routineProps = candidateRoutine.slice(0, 3);
  // FRC goal prop: a physical prop initially with otherChar (not routine/tool/pen)
  const goalPropCandidates = objIdsAll.filter((o) => !tools.includes(o) && !routineProps.includes(o) && o !== penId && !(baseObjs[o] || {}).penalty);
  const frcPropId = goalPropCandidates[0];

  const cnames = VENUE_CONTAINERS[venueId];
  const containerPic = validPic((base.containers && base.containers[0] && base.containers[0].picture) || place.picture);
  // Each container id gets its own unique image file (art pipeline produces /img/<id>.jpg)
  const containers = [
    { id: `ctn_${id}_a`, name: cnames[0], description: `${cnames[0]} at ${place.name}.`, picture: `/img/ctn_${id}_a.jpg`, objectIds: [] },
    { id: `ctn_${id}_b`, name: cnames[1], description: `${cnames[1]} at ${place.name}.`, picture: `/img/ctn_${id}_b.jpg`, objectIds: [] },
  ];
  containers[1].objectIds = penId ? [penId] : [];

  const charInventory = { [frc]: [...routineProps], [otherChar]: frcPropId ? [frcPropId] : [] };

  // L.objects = needed object records only (tools, routine props, frcPropId, penId, rewardId)
  const rewardId = `obj_b4reward_${index}`;
  const rewardPlaceholder = { name: `a keepsake token ${index}`, description: 'Level-only reward won during this scene.', picture: `/img/${rewardId}.jpg`, penalty: false };
  const objects = {};
  for (const o of new Set([...tools, ...charInventory[frc], ...charInventory[otherChar], ...(penId ? [penId] : [])])) {
    const rec = { ...(baseObjs[o] || { name: o.replace(/^obj_/, '').replace(/_/g, ' '), description: '' }) };
    rec.name = String(rec.name || '').trim();
    rec.picture = validPic(rec.picture || (fs.existsSync(`${ROOT}/public/cms/img/${o}.jpg`) ? `/img/${o}.jpg` : null));
    if (!fs.existsSync(`${ROOT}/public/cms${rec.picture}`)) {
      const alt = fs.readdirSync(`${ROOT}/public/cms/img`).find((f) => f.startsWith('obj_') && f.endsWith('.jpg'));
      rec.picture = alt ? `/img/${alt}` : '/img/narrator.jpg';
    }
    rec.penalty = !!rec.penalty;
    objects[o] = rec;
  }
  objects[rewardId] = rewardPlaceholder;

  // 3 medium candidates from [otherChar, frc, containerA, containerB] — choose 3 distinct
  const allMediumRows = [otherChar, frc, containers[0].id, containers[1].id];
  const mediaCandidates = shuffle(allMediumRows, rnd).slice(0, 3);
  // stage targets = permutation of mediaCandidates (each stage gets a distinct medium among the 3)
  const stageTargets = shuffle(mediaCandidates, rnd);
  // Ensure tools unique 3 items:
  const stagesSkeleton = [0, 1, 2].map((k) => {
    const target = stageTargets[k];
    const targetIsPerson = !!charById[target];
    const speaker = targetIsPerson ? target : otherChar; // person speaker for clues
    return {
      id: `${id}_stage_${k}`,
      item: toolOrder[k],
      target,
      speaker,
      targetKind: targetIsPerson ? 'character' : 'container',
      objective: '',
      clues: [],
      line: '',
      afterLine: '',
      bubble: '',
      world: {},
    };
  });

  const slotTags = slotTagsForLevel({ id }, index * 13 + 7);
  // 24 action slots: 6 placement slots (3 routine props x 2 containers — but routineProps may include frcPropId excluded; filter uses to non-quest props)
  const actionProps = charInventory[frc].length >= 2 ? charInventory[frc] : routineProps;
  const gestureKinds = [
    { key: 'hold_up', label: 'holds up', gestureClass: 'handle_calmly' },
    { key: 'turn_over', label: 'turns over', gestureClass: 'handle_calmly' },
    { key: 'taps_palm', label: 'taps palm', gestureClass: 'handle_calmly' },
    { key: 'weigh', label: 'weighs', gestureClass: 'handle_calmly' },
    { key: 'align', label: 'aligns', gestureClass: 'handle_calmly' },
    { key: 'eye_level', label: 'raises', gestureClass: 'handle_calmly' },
  ];
  const actionPool = [];
  // build 24 distinct actions: for each slot index 0..23 assign uses round-robin over actionProps and varied kind/target
  const combos = [];
  for (const p of actionProps) {
    for (const c of containers) combos.push({ kind: 'place', uses: p, targetId: c.id, targetKind: 'container', gestureClass: 'set_down', verbKey: 'put_on' });
    for (const g of gestureKinds) combos.push({ kind: 'gesture', uses: p, targetId: otherChar, targetKind: 'character', gestureClass: g.gestureClass, verbKey: g.key });
  }
  // shuffle combos with rnd then take first 24 distinct by (kind,uses,targetId,verbKey)
  const shuffledCombos = shuffle(combos, rnd);
  for (let i = 0; i < 24; i++) {
    const c = shuffledCombos[i % shuffledCombos.length];
    actionPool.push({
      id: `as_${i}`, uses: c.uses, kind: c.kind, verbKey: c.verbKey, targetId: c.targetId, targetKind: c.targetKind,
      tag: slotTags[i], gestureClass: c.gestureClass,
    });
  }

  const domain = INFO_DOMAINS[(index - 1) % INFO_DOMAINS.length];
  return {
    index, id, epId, venueId, placeName: place.name, placePicture: validPic(place.picture),
    cast, frc, otherChar, frcName, otherName, frcPronoun: GID[frc] === 'F' ? { he: 'she', his: 'her', him: 'her' } : { he: 'he', his: 'his', him: 'him' },
    lekInventory: tools, toolOrder, stageTargets, mediaCandidates, stagesSkeleton,
    containers, charInventory, objects, rewardId, frcPropId, penId, actionPool, slotTags, domain,
  };
}

// --- Part 1: shared triplets ---
const tripletPairs = [];
for (const t of nonlocTags) {
  for (const vid of t.vocab_item_ids) {
    for (const dir of ['eng-thai', 'thai-eng']) {
      tripletPairs.push({ tagId: t.id, cardId: `card-${vid}-${dir}`, vocabId: vid, dir });
    }
  }
}
log(`Triplet pairs count: ${tripletPairs.length}`);

function checkTriplet(tr, pair) {
  const errs = [];
  const tag = tagById[pair.tagId];
  const card = allCards.find((c) => c.id === pair.cardId);
  if (!tr) return ['missing triplet object'];
  const a = String(tr.anchorSpoken || '').trim();
  if (!a) errs.push('empty anchorSpoken');
  if (/[()/]/.test(a) || /\.\.\.|…/.test(a)) errs.push('anchorSpoken has slash/paren/ellipsis');
  if (pair.dir === 'thai-eng') {
    if (!THAI_RE.test(a)) errs.push('thai-eng anchorSpoken lacks Thai');
    const latinCount = (a.match(/[A-Za-z]/g) || []).length;
    if (latinCount > 3) errs.push('thai-eng anchorSpoken too much Latin');
  } else {
    if (THAI_RE.test(a)) errs.push('eng-thai anchorSpoken contains Thai');
  }
  if (NAME_RE.test(a) && !card.front.includes(a.replace(/\s+/g, ' '))) {
    if (CHAR_NAMES.some((n) => a.includes(n))) errs.push('anchorSpoken introduces a cast name not in card');
  }
  for (const [k, whoKey] of [['s1', 's1Who'], ['s2', 's2Who']]) {
    const line = String(tr[k] || '').trim();
    checkTextCommon(line, k, errs, { noThai: true, noGenderedPronouns: true, banAllCastNames: true, banForeignSanga: true });
    if (line.split(/\s+/).length > 32) errs.push(`${k} too long (>32 words)`);
    if (line.split(/\s+/).length < 4) errs.push(`${k} too short (<4 words)`);
    if (!['frc', 'other'].includes(tr[whoKey])) errs.push(`${whoKey} invalid`);
  }
  if (!['handle_calmly', 'set_down'].includes(tr.gestureClass)) errs.push('invalid gestureClass');
  return errs;
}

async function buildTriplets() {
  const bankPath = `${GEN_DIR}/triplets_final.json`;
  if (fs.existsSync(bankPath)) {
    const loaded = JSON.parse(fs.readFileSync(bankPath, 'utf8'));
    if (Object.keys(loaded.byKey).length === tripletPairs.length) {
      log('Shared triplet bank loaded from checkpoint');
      return loaded;
    }
  }
  const batches = [];
  for (let i = 0; i < tripletPairs.length; i += 10) batches.push(tripletPairs.slice(i, i + 10));
  let doneBatches = 0;
  const results = await mapLimit(batches, 12, async (batch, bi) => {
    const ck = `trip_batch_v2_${bi}`;
    const hit = cacheGet(ck);
    if (hit) { doneBatches++; return hit; }
    const userItems = batch.map((p) => {
      const v = vocabById[p.vocabId];
      const c = allCards.find((x) => x.id === p.cardId);
      return { key: `${p.tagId}|${p.cardId}`, tagName: tagById[p.tagId].name, direction: p.dir, thai: v.thai, english: v.english, front: c.front, back: c.back };
    });
    const { data } = await dsJson({
      system: `Write fixed segue-anchor-segue triplets for vocabulary flashcards in a Thai bilingual drama RPG. Each item is INDEPENDENT and self-contained for that exact card and tag. Rules:
1. anchorSpoken: ONE complete natural spoken sentence expressing the exact card meaning. If direction is "thai-eng", write a complete natural Thai sentence in Thai script filling any parenthesized slots naturally (never brackets, never parentheses, never ellipsis, never slash alternatives). If direction is "eng-thai", write a complete natural English sentence (no Thai script, no parentheses, no ellipsis, no slash alternatives). Do not insert character names into anchorSpoken unless already in card.
2. s1: spoken bridge line BEFORE anchorSpoken in English ONLY (no Thai). Opens or naturally motivates the anchor line WITHOUT stating the anchor's specific claim/answer first. Never names any character (use "you"/"I" only, no character names at all). Never uses he/him/his/she/her pronouns (gender-neutral!). No farewells or good nights. 6–24 words.
3. s2: spoken reaction line AFTER anchorSpoken in English ONLY, reacting naturally to anchorSpoken's meaning, never placing or moving physical objects, never farewells, never character names, never he/she/his/her pronouns. 6–22 words.
4. s1Who: "frc" if FRC (character speaking before and during anchor) says s1, or "other" if the other person on scene says s1. s2Who similarly ("other" often responds nicely after FRC anchor, vary naturally).
5. gestureClass: "handle_calmly" (default — suits topics discussed while holding/turning a small prop) or "set_down" (ONLY when topic explicitly involves placing/putting things down).
Return JSON {"items":[{"key":"<exact key>","anchorSpoken":"...","s1Who":"frc|other","s1":"...","s2Who":"frc|other","s2":"...","gestureClass":"handle_calmly|set_down"}]} with all ${batch.length} items in the SAME ORDER as input.`,
      user: JSON.stringify(userItems),
      maxTokens: 3500, temperature: 0.4,
    });
    const arr = Array.isArray(data.items) ? data.items : [];
    const mapped = batch.map((p, idx) => arr.find((x) => x && x.key === `${p.tagId}|${p.cardId}`) || arr[idx] || null);
    cacheSet(ck, mapped);
    doneBatches++;
    if (doneBatches % 5 === 0) log(`Triplet batches generated ${doneBatches}/${batches.length}`);
    return mapped;
  });

  const flat = [];
  batches.forEach((b, bi) => b.forEach((p, pi) => flat.push({ pair: p, tr: results[bi][pi] })));

  // Repair static gate failures (individual with feedback)
  async function repairStatic(list) {
    await mapLimit(list, 16, async (entry) => {
      const { pair, tr } = entry;
      let cur = tr;
      for (let attempt = 0; attempt < 3; attempt++) {
        const errs = checkTriplet(cur, pair);
        if (!errs.length) { entry.tr = cur; return; }
        const v = vocabById[pair.vocabId];
        const c = allCards.find((x) => x.id === pair.cardId);
        try {
          const { data } = await dsJson({
            system: `Rewrite ONE broken bridge triplet to fix ALL listed errors. Return JSON {"anchorSpoken":"...","s1Who":"frc|other","s1":"...","s2Who":"frc|other","s2":"...","gestureClass":"handle_calmly|set_down"}. Rules: anchorSpoken = ONE complete natural sentence in ${pair.dir === 'thai-eng' ? 'Thai (Thai script, no Latin)' : 'English (no Thai)'} matching card meaning, NO slash "/", NO parentheses, NO ellipsis "...". s1 and s2 in English ONLY (zero Thai characters), NO character names at all, NO he/him/his/she/her pronouns (use I/you or avoid pronouns), no farewells, s1 must motivate/lead into anchorSpoken without stating its proposition first, s2 reacts naturally to anchorSpoken without moving objects. gestureClass handle_calmly or set_down.`,
            user: JSON.stringify({ tagName: tagById[pair.tagId].name, cardFront: c.front, cardBack: c.back, thai: v.thai, english: v.english, current: cur, errorsToFix: errs }),
            maxTokens: 500, temperature: 0.35,
          });
          cur = data;
        } catch (e) { log('triplet repair err', String(e).slice(0, 80)); }
      }
      const remaining = checkTriplet(cur, pair);
      entry.tr = cur;
      entry.staticErrs = remaining;
    });
  }

  await repairStatic(flat);
  let stillStaticBad = flat.filter((e) => e.staticErrs && e.staticErrs.length);
  log(`Triplet static gate: bad after repair = ${stillStaticBad.length}/${flat.length}`);

  // LLM semantic check on static-clean triplets in batches of 12
  const cleanEntries = flat.filter((e) => !(e.staticErrs && e.staticErrs.length));
  const semBatches = [];
  for (let i = 0; i < cleanEntries.length; i += 12) semBatches.push(cleanEntries.slice(i, i + 12));
  let checked = 0;
  const semFlags = await mapLimit(semBatches, 12, async (batch, bi) => {
    const ck = `trip_sem_v2_${bi}`;
    const hit = cacheGet(ck);
    if (hit) return hit;
    const payload = batch.map((e) => {
      const v = vocabById[e.pair.vocabId];
      return { key: `${e.pair.tagId}|${e.pair.cardId}`, thai: v.thai, english: v.english, anchorSpoken: e.tr.anchorSpoken, s1: e.tr.s1, s2: e.tr.s2 };
    });
    try {
      const { data } = await dsJson({
        system: `Audit bridge triplets for coherence. For each item judge: (a) anchorSpoken means the same thing as the card's thai/english translation pair (no dropped or changed key meaning); (b) s1 naturally leads into or invites anchorSpoken and does NOT already state the anchor's specific fact/answer; (c) s2 is a natural conversational response to anchorSpoken; (d) no dangling pronouns or incoherent non sequiturs. Return JSON {"badKeys":["<key>", ...]} listing ONLY keys that FAIL one of these checks. Be strict on (a) meaning mismatch and dangling Thai fragments.`,
        user: JSON.stringify(payload),
        maxTokens: 900, temperature: 0.1,
      });
      cacheSet(ck, data.badKeys || []);
      return data.badKeys || [];
    } catch (e) { return []; }
  });
  const badSemSet = new Set(semFlags.flat());
  log(`Triplet LLM semantic flags: ${badSemSet.size} — repairing once more`);
  const toFixSem = flat.filter((e) => badSemSet.has(`${e.pair.tagId}|${e.pair.cardId}`));
  await mapLimit(toFixSem, 16, async (entry) => {
    const { pair } = entry;
    const v = vocabById[pair.vocabId];
    const c = allCards.find((x) => x.id === pair.cardId);
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const { data } = await dsJson({
          system: `Rewrite this triplet so anchorSpoken EXACTLY matches the card's meaning (no missing noun/objects, complete natural ${pair.dir === 'thai-eng' ? 'Thai' : 'English'} sentence with zero slash/parentheses/ellipsis), and s1 leads naturally into that exact anchorSpoken without spoiling its specific proposition and s2 responds naturally to it. s1/s2 English ONLY, no character names, no he/she/his/her pronouns, no farewells. Return JSON {"anchorSpoken":"...","s1Who":"frc|other","s1":"...","s2Who":"frc|other","s2":"...","gestureClass":"handle_calmly|set_down"}.`,
          user: JSON.stringify({ tagName: tagById[pair.tagId].name, thai: v.thai, english: v.english, previous: entry.tr }),
          maxTokens: 500, temperature: 0.4,
        });
        const candidate = { ...data, tag: pair.tagId, cardId: pair.cardId };
        if (!checkTriplet(candidate, pair).length) { entry.tr = data; return; }
      } catch (e) {}
    }
  });
  const finalStaticBad = flat.filter((e) => checkTriplet(e.tr, e.pair).length).length;
  log(`Final triplet static bad count: ${finalStaticBad}`);

  const byKey = {};
  const byCard = {};
  for (const e of flat) {
    const clean = {
      tag: e.pair.tagId, cardId: e.pair.cardId,
      anchorSpoken: String(e.tr.anchorSpoken || '').trim(),
      s1Who: e.tr.s1Who === 'other' ? 'other' : 'frc',
      s1: String(e.tr.s1 || '').trim(),
      s2Who: e.tr.s2Who === 'other' ? 'other' : 'frc',
      s2: String(e.tr.s2 || '').trim(),
      gestureClass: e.tr.gestureClass === 'set_down' ? 'set_down' : 'handle_calmly',
    };
    byKey[`${e.pair.tagId}|${e.pair.cardId}`] = clean;
    if (!byCard[e.pair.cardId] || e.pair.tagId === nonlocTags[0].id) byCard[e.pair.cardId] = clean;
  }
  // Ensure byCard covers all 308 cards (it will since 310 pairs cover all 308)
  const bank = { byKey, byCard };
  fs.writeFileSync(bankPath, JSON.stringify(bank));
  return bank;
}

// --- Pronoun & text gates ---
const FAREWELL_RE = /\b(good ?night|goodnight|call it a night|heading home|see you tomorrow|heading out now|i'm off now|i must be going)\b/i;
const RAW_ID_RE = /\b(obj_|ctn_|char_|tag_|lvl_|b4_)|\s\+\s|\{|\}|\[|\]/;
const FOREIGN_NAME_RE = /\b(Sanga|Mae(?! Tim)|Pa Yong|Khun (?!Sanga))\b/;

function speakerSelfNameBad(line, speakerName) {
  if (!line || !speakerName) return false;
  return new RegExp(`\\b${speakerName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(line);
}

function findGenderIssues(text) {
  // Conservative high-precision clause-binding pronoun checks (no false positives on clean first-person text)
  const issues = [];
  if (!text) return issues;
  const sents = String(text).split(/(?<=[.!?])\s+/);
  const SUBJ = /^(Ko Naing|Je Fah|Mae Tim|Bank|Lek|Note|Kwang)\b(?!,)([^.!?]*)/;
  const NAME_LIST = /(Ko Naing|Je Fah|Mae Tim|Bank|Lek|Note|Kwang)/g;
  const FEM = new Set(['Kwang', 'Je Fah', 'Mae Tim']);
  for (const sent of sents) {
    // 1. sentence-initial named subject own/reflexive
    const m = sent.match(SUBJ);
    if (m) {
      const g = FEM.has(m[1]) ? 'F' : 'M';
      let rest = m[2];
      const nxt = rest.search(/(Ko Naing|Je Fah|Mae Tim|Bank|Lek|Note|Kwang)/);
      if (nxt >= 0) rest = rest.slice(0, nxt);
      for (const pm of rest.matchAll(/\b(her own|his own|herself|himself)\b/g)) {
        const pg = pm[1].startsWith('her') ? 'F' : 'M';
        if (pg !== g) issues.push(`reflexive "${pm[1]}" mismatches subject ${m[1]}`);
      }
    }
    // 2. Possessive before body/palm/pocket/hand nouns: bind to nearest preceding character name in sentence (or sentence subject if first named)
    // e.g. "*Note taps one finger against the incense packet in her palm*" -> before "in her palm" last name is Note (M) vs her (F)
    const possessives = [...sent.matchAll(/\b(his|her)\s+(palm|hand|hands|pocket|finger|fingers|bag|eyes|sleeve|shoulder|lap)\b/gi)];
    for (const pm of possessives) {
      const before = sent.slice(0, pm.index);
      // find last character name mention before pronoun in this sentence (or clause after comma conjunction)
      let lastName = null, lastPos = -1;
      for (const nm of before.matchAll(NAME_LIST)) {
        if (nm.index > lastPos) { lastPos = nm.index; lastName = nm[1]; }
      }
      if (lastName) {
        const pg = pm[1].toLowerCase() === 'her' ? 'F' : 'M';
        const eg = FEM.has(lastName) ? 'F' : 'M';
        // Avoid third-party possessive after "toward X"/"to X"/"from X" (object of preposition may own item)
        const tailBefore = before.slice(Math.max(0, lastPos - 16)).toLowerCase();
        if (pg !== eg && !/\b(to|toward|for|from|with)\s+$/.test(before.toLowerCase())) {
          issues.push(`possessive "${pm[1]}" before body noun mismatches nearest name ${lastName}`);
        }
      }
    }
  }
  return issues;
}

function checkTextCommon(text, label, errs, opts = {}) {
  if (typeof text !== 'string' || !text.trim()) { errs.push(`${label}: empty`); return; }
  if (RAW_ID_RE.test(text)) errs.push(`${label}: raw id/bracket/slash-plus token`);
  if (FAREWELL_RE.test(text)) errs.push(`${label}: farewell/good-night phrase`);
  if (speakerSelfNameBad(text, opts.speakerName)) errs.push(`${label}: speaker self-name (${opts.speakerName}) in own line`);
  if (opts.banAllCastNames && NAME_RE.test(text)) errs.push(`${label}: contains cast character name`);
  if (opts.noThai && THAI_RE.test(text)) errs.push(`${label}: contains Thai script (must be English-only)`);
  if (opts.noGenderedPronouns && PRN3_RE.test(text)) errs.push(`${label}: contains third-person gendered pronoun`);
  if (opts.banForeignSanga && FOREIGN_NAME_RE.test(text)) errs.push(`${label}: references absent named person (Sanga/Mae/etc.)`);
  const issues = findGenderIssues(text);
  if (issues.length) errs.push(`${label}: pronoun gender issue (${issues[0]})`);
  if (opts.placeId) {
    for (const t of (FOREIGN_VENUE_TERMS[opts.placeId] || [])) {
      if (text.toLowerCase().includes(t.toLowerCase())) errs.push(`${label}: foreign venue term "${t}" for ${opts.placeId}`);
    }
  }
  if (opts.allowedContainers) {
    for (const cn of ALL_CONTAINER_NAMES) {
      if (opts.allowedContainers.includes(cn)) continue;
      if (text.toLowerCase().includes(cn.toLowerCase())) errs.push(`${label}: stale/non-level container name "${cn}"`);
    }
  }
  if (/\basks\s+(the|this|that)\s+(counter|shelf|table|tray|box|drawer)\b/i.test(text)) errs.push(`${label}: asks furniture`);
  if (/\b(shelf|counter|table|tray)\s+can wait\b/i.test(text)) errs.push(`${label}: furniture personification`);
}

// --- Part 3: level LLM generation, validation, repair ---

function stageToolLabel(Lsk, itemId) {
  const o = Lsk.objects[itemId] || {};
  return String(o.name || '').replace(/^the\s+/i, '');
}
function targetNameOf(Lsk, targetId) {
  if (charById[targetId]) return charById[targetId].name;
  const c = Lsk.containers.find((x) => x.id === targetId);
  return c ? c.name : targetId;
}
function speakerNameOf(speakerId) {
  return charById[speakerId] ? charById[speakerId].name : '';
}

function validateLevelContent(sk, data) {
  const errs = [];
  const byGroup = { design: [], lines: [], frcLines: [] };
  const add = (group, msg) => { errs.push(msg); byGroup[group].push(msg); };
  const cNames = sk.containers.map((c) => c.name);
  const placeId = sk.venueId;

  // Labels
  for (const [k, label] of [['outerLabel', data.outerLabel], ['midLabel', data.midLabel], ['innerLabel', data.innerLabel]]) {
    if (typeof label !== 'string' || label.trim().split(/\s+/).length < 3 || label.trim().split(/\s+/).length > 14) byGroup.design.push(`${k}: must be 3–14 words`);
    const sub = [];
    checkTextCommon(label || '', k, sub, { noThai: true, placeId, allowedContainers: cNames, banForeignSanga: true });
    byGroup.design.push(...sub);
  }
  // Outer label must not name exact target medium full name (1/3 luck on medium)
  const outerTgtName = targetNameOf(sk, sk.stageTargets[2]);
  if (typeof data.outerLabel === 'string' && outerTgtName && data.outerLabel.toLowerCase().includes(outerTgtName.toLowerCase())) {
    byGroup.design.push('outerLabel names exact outer target medium (leaks target)');
  }
  if (typeof data.outerLabel === 'string' && /\b(give|hand|deliver)\b/i.test(data.outerLabel) && /\b(to|into)\b/i.test(data.outerLabel) && !/settle|use|put to|read|place|share|show/.test(data.outerLabel.toLowerCase())) {
    // non-blocking style only unless possession promise
  }

  // Abstract infos non-empty strings, and never treated as objects
  for (const k of ['innerInfo', 'midInfo', 'outerInfo']) {
    const v = data.abstractInfo && data.abstractInfo[k];
    if (typeof v !== 'string' || v.trim().length < 8) byGroup.design.push(`abstractInfo.${k} missing or too short`);
  }

  // Clues (3 stages x c0, c1) — cryptic functional spoken bodies, b3v3 gates
  for (let k = 0; k < 3; k++) {
    const cl = (data.clues || [])[k] || {};
    const st = sk.stagesSkeleton[k];
    const spkName = speakerNameOf(st.speaker);
    const tgtFull = targetNameOf(sk, st.target);
    const itemFull = (sk.objects[st.item] || {}).name || '';
    const itemBare = stageToolLabel(sk, st.item);
    for (const tier of ['c0', 'c1']) {
      const txt = cl[tier];
      const lbl = `clue[${k}].${tier}`;
      if (typeof txt !== 'string' || txt.trim().length < 12) { byGroup.design.push(`${lbl}: missing/too short`); continue; }
      const sub = [];
      checkTextCommon(txt, lbl, sub, { noThai: true, speakerName: spkName, placeId, allowedContainers: cNames, banForeignSanga: true });
      if (sub.length) { byGroup.design.push(...sub.map((s) => s + ` [text=${txt.slice(0, 50)}]`)); }
      const words = txt.trim().split(/\s+/).length;
      if (words < 9 || words > 36) byGroup.design.push(`${lbl}: ${words} words (need 9–36)`);
      if (NAME_RE.test(txt)) byGroup.design.push(`${lbl}: contains a character name`);
      // c0: no target full name and no character names (NAME_RE already covers chars)
      if (tier === 'c0') {
        const tgtBare = tgtFull.replace(/^the\s+/i, '');
        if (tgtFull.length > 3 && txt.toLowerCase().includes(tgtFull.toLowerCase())) byGroup.design.push(`${lbl}: names target container`);
        else if (tgtBare.length > 6 && txt.toLowerCase().includes(tgtBare.toLowerCase())) byGroup.design.push(`${lbl}: names target bare name`);
      }
      // c1: no item full name (multiword or bare)
      if (tier === 'c1') {
        if (itemFull && txt.toLowerCase().includes(itemFull.toLowerCase())) byGroup.design.push(`${lbl}: names item full name`);
        else if (itemBare.length > 5 && txt.toLowerCase().includes(itemBare.toLowerCase())) byGroup.design.push(`${lbl}: names item bare name`);
      }
      // Self-target c1 uses first person I/me/my
      if (tier === 'c1' && st.target === st.speaker && !/\b(I|me|my|mine)\b/.test(txt)) {
        byGroup.design.push(`${lbl}: self-target c1 must use first-person I/me/my`);
      }
      // No unfilled placeholders
      if (/placeholder|TBD|TODO/i.test(txt)) byGroup.design.push(`${lbl}: placeholder text`);
    }
  }

  // Outcome templates: 3 links x 3 stances, only {obj} and {target} placeholders, third-person SD prose, gender-neutral pronouns
  for (let k = 0; k < 3; k++) {
    for (let s = 0; s < 3; s++) {
      const t = data.outcomes && data.outcomes[k] && data.outcomes[k][s];
      const lbl = `outcomes[${k}][${s}]`;
      if (typeof t !== 'string' || t.trim().split(/\s+/).length < 14) { byGroup.design.push(`${lbl}: missing or <14 words`); continue; }
      if (!t.includes('{obj}') || !t.includes('{target}')) byGroup.design.push(`${lbl}: missing {obj} or {target} placeholder`);
      const stripped = t.replace(/\{obj\}/g, '').replace(/\{target\}/g, '');
      if (/[{}[\]]/.test(stripped)) byGroup.design.push(`${lbl}: unexpected placeholder brackets`);
      const sub = [];
      checkTextCommon(t, lbl, sub, { noThai: true, noGenderedPronouns: true, placeId, allowedContainers: cNames, banForeignSanga: true });
      if (sub.length) byGroup.design.push(...sub.map((x) => x.replace('speaker self-name', 'self-name')));
      if (PRN3_RE.test(t)) byGroup.design.push(`${lbl}: contains gendered third-person pronoun (use Lek or {target})`);
      // Ownership wording for stance 0 vs 1 vs 2
      if (s === 0 && /\b(loan|lend|lends|lent|borrow|borrowed|for now)\b/i.test(t)) byGroup.design.push(`${lbl}: stance 0 gift must not use loan words`);
      if (s === 1 && !/\b(loan|lend|lends|lent|borrow|borrowed|for now)\b/i.test(t)) byGroup.design.push(`${lbl}: stance 1 loan must mention loan/lend/for now`);
      if (s === 1 && /\b(belongs to|is now [^ ]+'s|theirs to keep)\b/i.test(t)) byGroup.design.push(`${lbl}: stance 1 loan claims ownership transfer`);
      if (s === 2 && /\b(hands? (it )?over to \{target\}|gives \{obj\} to \{target\})\b/i.test(t)) byGroup.design.push(`${lbl}: stance 2 must keep item with Lek`);
      // No phantom physical object promised as the informational reward
      if (/\b(photograph|photo|picture|code|password|phrase)\b[^.]{0,40}\b(hands?|presses?|lays?|slips?)\b/i.test(t) && !/\bprints?|screen|page on|reads?\b/.test(t.toLowerCase())) {
        // informational payload should not be described as physically handed over unless explicit printout exists — keep soft via prompt, strict only on 'hands Lek a physical photo' if outerInfo photo
      }
    }
  }

  // LLM Lines checks
  const la = data.lineA || {};
  for (let i = 0; i < 24; i++) {
    const slot = sk.actionPool[i];
    const txt = la[slot.id];
    const lbl = `lineA.${slot.id}`;
    if (typeof txt !== 'string' || txt.trim().length < 6) { byGroup.lines.push(`${lbl}: missing`); continue; }
    const sub = [];
    checkTextCommon(txt, lbl, sub, { noThai: true, noGenderedPronouns: true, speakerName: sk.frcName, placeId, allowedContainers: cNames, banForeignSanga: true });
    if (sub.length) byGroup.lines.push(...sub);
    const w = txt.trim().split(/\s+/).length;
    if (w < 6 || w > 26) byGroup.lines.push(`${lbl}: word count ${w} outside 6–26`);
    // must reference the action's prop name or pronoun it? Check prop mention (bare name substring) so fidget matches line:
    const propBare = stageToolLabel(sk, slot.uses).toLowerCase();
    if (!txt.toLowerCase().includes(propBare.toLowerCase())) {
      // allow short distinctive tail word of prop name (e.g. 'packet' for incense packet)
      const words = propBare.split(/\s+/);
      const lastW = words[words.length - 1];
      if (lastW.length > 2 && !txt.toLowerCase().includes(lastW)) byGroup.lines.push(`${lbl}: line does not mention its prop (${propBare})`);
    }
  }

  // Post-win lines
  const pw = data.postWinLines || [];
  if (!Array.isArray(pw) || pw.length < 6) byGroup.frcLines.push('postWinLines must have >=6 lines');
  (pw || []).forEach((txt, i) => {
    const lbl = `postWinLines[${i}]`;
    const sub = [];
    checkTextCommon(txt, lbl, sub, { noThai: true, noGenderedPronouns: true, speakerName: sk.frcName, placeId, allowedContainers: cNames, banForeignSanga: true });
    if (sub.length) byGroup.frcLines.push(...sub);
    // must not chase goal prop or primary tools
    const goalBare = stageToolLabel(sk, sk.frcPropId).toLowerCase();
    if (txt && txt.toLowerCase().includes(goalBare)) byGroup.frcLines.push(`${lbl}: post-win line still names goal prop`);
    if (txt && /\b(give it to you|give you|hand it to you|hand you|take it away|yours now|it's yours|it is yours)\b/i.test(txt)) byGroup.frcLines.push(`${lbl}: sounds like giving reward away`);
  });

  // Reward name: 2–6 words, no IDs
  const rn = data.rewardName;
  if (typeof rn !== 'string' || rn.trim().split(/\s+/).length < 2 || rn.trim().split(/\s+/).length > 6 || RAW_ID_RE.test(rn)) {
    byGroup.frcLines.push('rewardName must be a clean 2–6 word noun phrase');
  }

  for (const [k, arrKey] of [['acquireLines', 'acquireLines'], ['convertLines', 'convertLines']]) {
    const arr = data[arrKey] || [];
    if (!Array.isArray(arr) || arr.length < 3) { byGroup.frcLines.push(`${k}: need 3 lines`); continue; }
    arr.slice(0, 3).forEach((txt, i) => {
      const sub = [];
      checkTextCommon(txt, `${arrKey}[${i}]`, sub, { noThai: true, noGenderedPronouns: true, speakerName: sk.frcName, placeId, allowedContainers: cNames, banForeignSanga: true });
      byGroup.frcLines.push(...sub);
    });
  }

  // Intro & finale
  const introChecks = [['introLek', data.introLek, sk.charByIdLek || 'Lek'], ['introFrc', data.introFrc, sk.frcName]];
  for (const [key, txt, spk] of introChecks) {
    const sub = [];
    checkTextCommon(txt, key, sub, { noThai: true, noGenderedPronouns: true, speakerName: spk, placeId, allowedContainers: cNames, banForeignSanga: true });
    const w = txt ? txt.split(/\s+/).length : 0;
    if (w < 10 || w > 45) sub.push(`${key}: ${w} words outside 10–45`);
    if (sub.length) byGroup.frcLines.push(...sub);
  }
  if (data.introLek) {
    const outerTgt = targetNameOf(sk, sk.stageTargets[2]);
    if (outerTgt && data.introLek.toLowerCase().includes(outerTgt.toLowerCase())) byGroup.frcLines.push('introLek names the exact medium holding outer info (spoils 1/3 medium puzzle)');
  }
  {
    const sub = [];
    checkTextCommon(data.finale, 'finale', sub, { noThai: true, noGenderedPronouns: true, placeId, allowedContainers: cNames, banForeignSanga: true });
    byGroup.frcLines.push(...sub);
  }

  return { ok: byGroup.design.length + byGroup.lines.length + byGroup.frcLines.length === 0, errs, byGroup };
}

function promptDesignFor(sk) {
  const stagesDesc = [0, 1, 2].map((k) => {
    const st = sk.stagesSkeleton[k];
    return {
      linkIndex: k,
      role: k === 0 ? 'innermost step (done first — finds preliminary information that leads to the next)' : k === 1 ? 'middle step (uses the preliminary thread to reach the primary information medium)' : 'outer step (settles the original informational want)',
      physicalToolName: (sk.objects[st.item] || {}).name,
      physicalToolDescription: (sk.objects[st.item] || {}).description || '',
      correctMediumName: targetNameOf(sk, st.target),
      mediumKind: st.targetKind,
      clueSpeakerName: speakerNameOf(st.speaker),
      clueSpeakerIsTargetPerson: st.target === st.speaker,
    };
  });
  return {
    setting: sk.placeName,
    cast: { Lek: 'player', frc: `${sk.frcName} (FRC)`, other: `${sk.otherName}` },
    abstractExampleStyle: sk.domain,
    suggestedOuterInformationalWant: sk.domain.outer,
    lekInventoryToolsInOrder: toolsSummary(sk),
    stagesSolutionMap: stagesDesc,
    containerNamesInScene: sk.containers.map((c) => c.name),
  };
}
function toolsSummary(sk) {
  return sk.toolOrder.map((t) => (sk.objects[t] || {}).name);
}

async function generateOneLevel(index, tripletBank) {
  const outPath = `${GEN_DIR}/levels/b4_${String(index).padStart(3, '0')}.json`;
  if (fs.existsSync(outPath)) {
    try {
      const saved = JSON.parse(fs.readFileSync(outPath, 'utf8'));
      if (saved._validated === true) return saved;
    } catch (e) {}
  }
  const sk = buildLevelSkeleton(index);
  const pd = promptDesignFor(sk);

  let design = cacheGet(`lvl_${sk.id}_design_v3`) || null;
  if (!design || !design.data) {
    const r = await dsJson({
      system: `You are writing quest content for ONE level of a Thai-language educational RPG in ${sk.placeName}. Lek (player, male, "he") keeps a notebook of foreign words and wants an ABSTRACT/INFORMATIONAL thing (never a physical card/object on screen — pure information such as a photo caption, a chant, a picture concept, a code, a phrase). Characters in cast: Lek, ${sk.frcName} (FRC — competing for their own goal), and ${sk.otherName}. Use ONLY these named people; NEVER name or address Khun Sanga, Pa Yong, Mae (alone), or any absent person.

Generate the ABSTRACT CALL STACK and outcomes:
1. abstractInfo: {innerInfo, midInfo, outerInfo} — three short abstract INFORMATION descriptions (8–16 words each, strings only, never physical objects). innerInfo = preliminary information that reveals where/what middle information is; midInfo = middle information needed to unlock/use outerInfo; outerInfo = Lek's original outer informational want. Inspired by the example domain style below, but you may vary creatively to fit the place and props. They must be INFORMATION only (never "a paper", "a folder", "a card" as physical items).
2. Labels (cryptic FUNCTIONAL style, English only, 3–11 words, NEVER quote exact container names or exact tool names):
   - outerLabel: functional outer goal label visible from move 1 — states the settlement/outcome in functional terms and NEVER promises Lek physically hands over the tool on every button (true whether tool given, lent, or kept). MUST NOT name the exact target medium "${targetNameOf(sk, sk.stageTargets[2])}" and MUST NOT name outer tool "${(sk.objects[sk.stageTargets ? sk.stagesSkeleton[2].item : ''].name || '')}".
   - midLabel: cryptic functional label for middle step (no exact medium name, no exact tool name).
   - innerLabel: cryptic functional label for inner step (describes what inner step achieves — acquiring/unlocking preliminary information — NEVER "find what is in Lek's pocket", no exact medium name, no exact tool name).
3. clues: array of 3 items (index 0 inner, 1 middle, 2 outer), each {"c0":"...","c1":"..."} — placeholder-free SPOKEN clue bodies by clueSpeakerName (conversational, cryptic functional style, no {brackets}, 9–36 words each). c0 = tool/item clue (functionally hints the needed physical tool's properties; NO character names, NEVER name the target medium/container). c1 = medium/target clue (functionally describes the correct target medium's role/position so player can identify among the 3 candidate media; NEVER quote exact container full name, NEVER include any character name including speaker's own name or "Sanga", and NEVER quote the item's full name; if clueSpeakerIsTargetPerson is true write it in first person using I/me/my like "Try bringing it to me..." without saying own name). NO gendered he/she/his/her pronouns anywhere in clues. Never give farewells.
4. outcomes: array of 3 links, each an array of 3 strings [stance0, stance1, stance2] — third-person stage-direction prose templates (18–35 words each) with EXACT placeholders {obj} and {target} ONLY (both required in each string; no other braces). Write them as pure simple physical outcome templates independent of the specific pair:
   - IMPORTANT: {obj} is the physical pocket tool used; {target} is a person ("${sk.otherName}"/"${sk.frcName}") or container ("${sk.containers[0].name}"). Write grammar that works for BOTH person and container targets (avoid phrasing that only fits people unless grammatical for a container, OR use "{target}" in positions like "with {target}" / "at {target}" that work for both — e.g. "Lek offers {obj} toward {target}" is wrong for A which must give/place! Use two-part phrasing that reads naturally for both or write for {target} generally like "Lek gives {obj} to {target}" is fine for person but odd for container — solution: write "Lek puts {obj} with {target}" or "{target} now holds {obj}" — "{target} now holds {obj}" is grammatical for both a person AND a counter/shelf!).
   - The GAIN of each link is ABSTRACT INFORMATION — NEVER describe anyone physically handing over a picture/file/paper/package to Lek! Only {obj} is physical and moves. Express the abstract gain as understanding, reading, seeing the entry, getting the code said aloud, learning the phrase, hearing the key — pure information transfer.
   - stance 0 (generosity): Lek gives {obj} freely; {target} ends up holding {obj} ("{target} now holds {obj}"); NO loan/borrow/return/for now words; gift warmth, no ownership-pronoun errors (no he/she/his/her at all).
   - stance 1 (reciprocity/lend): Lek lends {obj} to {target} / {target} takes {obj} on loan; {target} physically holds {obj} for now ("{target} now holds {obj} on loan" — vary wording using loan/lends/for now, NEVER say "belongs to" or "is now {target}'s"). Use no gendered he/she/his/her.
   - stance 2 (guarded inquiry): Lek keeps hold of {obj} and asks {target} about it / keeps {obj} over {target} — NEVER gives or hands {obj} to {target}, {obj} stays with Lek; information shared through questioning/examination.
   - Never include character names other than "Lek" in outcome templates (only {obj} and {target} for other names — don't hardcode "${sk.frcName}" inside because {target} may differ). No character pronouns he/she/his/her (write "Lek" or "the exchange" or passive).
Return JSON {"abstractInfo":{"innerInfo":"...","midInfo":"...","outerInfo":"..."},"outerLabel":"...","midLabel":"...","innerLabel":"...","clues":[{"c0":"...","c1":"..."},{"c0":"...","c1":"..."},{"c0":"...","c1":"..."}],"outcomes":[[s0,s1,s2],[s0,s1,s2],[s0,s1,s2]]}.`,
      user: JSON.stringify(pd),
      maxTokens: 3500, temperature: 0.65,
    });
    design = r;
    cacheSet(`lvl_${sk.id}_design_v3`, design);
  }

  // Lines need rewardName independent of design — run once (cached)
  let linesRes = cacheGet(`lvl_${sk.id}_lines_v3`) || null;
  const slotPayload = sk.actionPool.map((s) => {
    const on = (sk.objects[s.uses] || {}).name || s.uses;
    const desc = s.kind === 'place' ? `${sk.frcName} puts ${on} on ${targetNameOf(sk, s.targetId)}` : `${sk.frcName} handles ${on} in a simple non-relocating gesture (${s.verbKey.replace(/_/g, ' ')}) while talking to ${sk.otherName}`;
    return { id: s.id, physicalAction: desc, propName: on };
  });
  if (!linesRes || !linesRes.data) {
    const r = await dsJson({
      system: `Write spoken lines for ${sk.frcName} (a character in ${sk.placeName}, gender ${GID[sk.frc] === 'F' ? 'female she/her' : 'male he/him'}) and opening framing for a bilingual Thai RPG level. NEVER write the speaker's own name inside their spoken line. NEVER use third-person gendered pronouns (he/him/his/she/her) — use I/me/my for self and you/your for addressee. Never mention absent people (no Khun Sanga, no Mae alone, no Pa Yong unless in cast [${sk.frcName}, ${sk.otherName}, Lek only]). Never write good night/farewells ("call it a night", "heading home"). English ONLY (no Thai script).
1. rewardName: a clean 2–5 word noun phrase for a small personality-fitting physical reward ${sk.frcName} wins mid-level by using ${(sk.objects[sk.frcPropId] || {}).name} (e.g. "a signal test printout", "a remittance envelope", "a stamped permit slip"). Do not wrap in quotes inside value.
2. lineA: object mapping EVERY slot id (as_0..as_23) to ONE spoken first-person line by ${sk.frcName} (6–22 words) said while doing that exact simple physical action — naturally mentioning the prop (its name or clear noun like "packet"/"card") and ${sk.frcName}'s own practical mood or want, NEVER claiming to place/hand the prop somewhere different from physicalAction, NEVER naming quest stage tools or abstract info topics.
3. acquireLines: 3 first-person spoken variants (10–22 words) ${sk.frcName} says while taking ${(sk.objects[sk.frcPropId] || {}).name} from ${sk.otherName} to pursue own goal — never say own name.
4. convertLines: 3 first-person spoken variants (10–22 words) ${sk.frcName} says when finishing own task using that prop and receiving rewardName — content/pleased, NEVER hands reward to anyone, NEVER chases quest tools, no own name.
5. postWinLines: 6 varied first-person lines (10–20 words) ${sk.frcName} says AFTER winning and keeping rewardName over later turns — protecting/showing/savoring prize or cooperating with Lek, NEVER chasing or naming ${(sk.objects[sk.frcPropId] || {}).name} again, NEVER giving reward away, no own name, no gendered pronouns.
6. introLek: ONE first-person Lek line (14–40 words) spoken by Lek (male, I/me/my) stating Lek's desire to get ${sk.domain.outer} — frame so Lek wants to reach that abstract information and figure out which medium in the room holds it — NEVER name the actual medium holding it, NEVER quote exact tool name needed. Mention information/informational nature naturally without breaking immersion (e.g. wanting a picture reference for his notebook of foreign words).
7. introFrc: ONE first-person ${sk.frcName} line (14–40 words) spoken by ${sk.frcName} stating own want to get ${(sk.objects[sk.frcPropId] || {}).name} and turn it into ${sk.domain ? 'their own goal' : 'a personal goal'} — focus on prop and personal aim, no meter jargon unless natural to character, no own name, no gendered pronouns.
8. finale: ONE narrator line in English (15–30 words, third person, no pronouns or only Lek's pronouns carefully — safest NO he/she/his/her pronouns at all, use names "Lek" and "${sk.frcName}") closing the scene peacefully at ${sk.placeName}.
Return JSON {"rewardName":"...","lineA":{"as_0":"..."},"acquireLines":[...],"convertLines":[...],"postWinLines":[...],"introLek":"...","introFrc":"...","finale":"..."} with lineA containing all 24 keys.`,
      user: JSON.stringify({ place: sk.placeName, frc: sk.frcName, other: sk.otherName, slots: slotPayload, containerNames: sk.containers.map((c) => c.name), domainOuter: sk.domain.outer, abstractHint: design.data.abstractInfo }),
      maxTokens: 3500, temperature: 0.6,
    });
    linesRes = r;
    cacheSet(`lvl_${sk.id}_lines_v3`, linesRes);
  }

  let combined = { ...design.data, ...linesRes.data };
  let v = validateLevelContent(sk, combined);
  let repairRound = 0;
  while (!v.ok && repairRound < 3) {
    repairRound++;
    log(`Level ${sk.id} validation errors (${v.errs.length}) repair round ${repairRound}: ${v.errs.slice(0, 4).join(' | ')}`);
    if (v.byGroup.design.length) {
      try {
        const r = await dsJson({
          system: `Fix ONLY the broken fields in this level's design JSON so all listed validation errors are resolved, keeping good fields unchanged. Return the COMPLETE corrected JSON object with the EXACT same top-level keys and nested shape. Constraints recap: clues spoken bodies (no brackets/placeholders, 9–36 words, c0 no character names & no target container name, c1 no character names at all & no item full name & self-target uses I/me/my, zero he/she/his/her pronouns); labels 3–11 words functional cryptic without exact medium/tool names and outerLabel without exact outer medium or outer tool name; outcomes 3x3 templates (18–35 words) containing BOTH {obj} and {target} literally and NO other braces, zero gendered pronouns, no character names hardcoded (only Lek word + {obj}/{target}), no venue container names written literally (use {target} instead of exact container names!), no Thai script, no farewells. Stance 0 = gift (no loan words, {target} now holds {obj}); stance 1 = loan (mentions loan/lend/for now, {target} holds on loan, never "belongs to"); stance 2 = keeps hold of {obj} (never gives {obj} to {target}). Information gain must be expressed as hearing/reading/understanding abstract info, never physically receiving a file/picture object.`,
          user: JSON.stringify({ currentDesign: combined, errorsToFix: v.byGroup.design, place: sk.placeName, stages: pd.stagesSolutionMap, containerNames: sk.containers.map((c) => c.name), outerMediumExact: targetNameOf(sk, sk.stageTargets[2]), outerToolExact: (sk.objects[sk.stagesSkeleton[2].item] || {}).name }),
          maxTokens: 3500, temperature: 0.4,
        });
        combined = { ...combined, ...r.data };
      } catch (e) { log(`design repair failed: ${String(e).slice(0, 100)}`); }
    }
    if (v.byGroup.lines.length || v.byGroup.frcLines.length) {
      try {
        const r = await dsJson({
          system: `Fix broken spoken/framing fields in this JSON to resolve listed errors while keeping all other fields byte-identical. Return COMPLETE corrected JSON with exact same shape (rewardName, lineA with all 24 keys, acquireLines, convertLines, postWinLines (>=6), introLek, introFrc, finale). Rules: NO character's own name in that character's spoken lines, NO absent names (no Sanga, Mae, Pa Yong), NO third-person gendered pronouns (he/him/his/she/her) in ANY of these strings, English ONLY (zero Thai script), NO farewells/good nights, NO raw brackets/braces/ids, NEVER write container names other than the level's allowed containerNames (prefer not naming containers in lines at all — use "here"/"this spot" instead). lineA lines MUST mention their prop's noun name and stay consistent with the slot's physical action. introLek (first-person Lek, 14–40 words) must NOT name outerMediumExact and must not quote exact tool name. postWinLines must NOT mention the goal prop name and must not give reward away.`,
          user: JSON.stringify({ current: { rewardName: combined.rewardName, lineA: combined.lineA, acquireLines: combined.acquireLines, convertLines: combined.convertLines, postWinLines: combined.postWinLines, introLek: combined.introLek, introFrc: combined.introFrc, finale: combined.finale }, errorsToFix: [...v.byGroup.lines, ...v.byGroup.frcLines], slotPropNames: Object.fromEntries(sk.actionPool.map((s) => [s.id, stageToolLabel(sk, s.uses)])), allowedContainers: sk.containers.map((c) => c.name), goalPropName: stageToolLabel(sk, sk.frcPropId), rewardName: combined.rewardName, outerMediumExact: targetNameOf(sk, sk.stageTargets[2]) }),
          maxTokens: 3500, temperature: 0.4,
        });
        combined = { ...combined, ...r.data };
      } catch (e) { log(`lines repair failed: ${String(e).slice(0, 100)}`); }
    }
    v = validateLevelContent(sk, combined);
  }

  if (!v.ok) {
    // Deterministic safe fallback for any residual bad lineA entries (guarantees gates pass)
    const fixed = { ...combined, lineA: { ...(combined.lineA || {}) } };
    for (const slot of sk.actionPool) {
      const cur = fixed.lineA[slot.id];
      const propBare = stageToolLabel(sk, slot.uses);
      const errsOne = [];
      checkTextCommon(cur || '', 'lineA', errsOne, { noThai: true, noGenderedPronouns: true, speakerName: sk.frcName, placeId: sk.venueId, allowedContainers: sk.containers.map((c) => c.name), banForeignSanga: true });
      if (!cur || errsOne.length || !cur.toLowerCase().includes(propBare.toLowerCase().split(/\s+/).pop())) {
        const templates = [
          `While I handle ${propBare} I can keep thinking through my next step.`,
          `A moment with ${propBare} helps me focus on what matters.`,
          `Holding ${propBare} steady makes the rest easier to sort out.`,
        ];
        fixed.lineA[slot.id] = templates[slot.id.charCodeAt(slot.id.length - 1) % 3];
      }
    }
    combined = fixed;
  }

  // Build final level JSON object
  const objectRecords = { ...sk.objects, [sk.rewardId]: { name: String(combined.rewardName || 'a small reward').trim().replace(/^["']|["']$/g, ''), description: `Personal reward won by ${sk.frcName} during this scene.`, picture: `/img/${sk.rewardId}.jpg`, penalty: false } };
  const labels = { outer: combined.outerLabel, mid: combined.midLabel, inner: combined.innerLabel };
  const questStages = sk.stagesSkeleton.map((st, k) => ({
    ...st,
    objective: k === 0 ? labels.inner : k === 1 ? labels.mid : labels.outer,
    clues: [combined.clues[k].c0.trim(), combined.clues[k].c1.trim()],
    line: '',
    afterLine: '',
    bubble: '',
    world: {},
  }));

  const levelObj = {
    id: sk.id, b4: true, title: `${sk.placeName} — ${combined.abstractInfo.outerInfo.slice(0, 48)}`,
    location: sk.venueId, frc: sk.frc, cast: sk.cast,
    lekInventory: sk.lekInventory, containers: sk.containers, charInventory: sk.charInventory, objects: objectRecords,
    turnResults: {}, turns: sk.slotTags.map((tag, i) => ({ id: `b4turn_${i}`, slotIdx: i, tag, speaker: sk.frc, stage_directions: [], dialogue: '' })),
    frcGoal: null,
    b4Media: { candidates: sk.mediaCandidates, stageTargets: sk.stageTargets, abstractInfo: combined.abstractInfo },
    b4Labels: labels,
    b4Outcomes: combined.outcomes,
    b4Frc: {
      routineProps: sk.charInventory[sk.frc],
      goalPropId: sk.frcPropId, goalPropTag: tagById['tag_pn_01'] ? 'tag_pn_01' : sk.slotTags[0],
      convertTag: 'tag_pn_17', holdTurnsBeforeConvert: 1,
      actionPool: sk.actionPool,
      rewardId: sk.rewardId,
      acquireLines: (combined.acquireLines || []).slice(0, 3),
      convertLines: (combined.convertLines || []).slice(0, 3),
      postWinLines: (combined.postWinLines || []).slice(0, 6),
      // Runtime action tag for goal actions: acquire uses slot tag rotated from nonloc tags so not constant
      acquireTag: sk.slotTags[(index + 3) % 20],
      convertGoalTag: sk.slotTags[(index + 7) % 20],
    },
    opening: [
      { character: null, place: sk.venueId, dialogue: `Evening at ${sk.placeName}.` },
      { character: 'char_lek', place: sk.venueId, dialogue: String(combined.introLek).trim() },
      { character: sk.frc, place: sk.venueId, dialogue: String(combined.introFrc).trim() },
    ],
    finale: [{ character: null, place: sk.venueId, dialogue: String(combined.finale).trim() }],
    quest: {
      statement: labels.outer,
      stages: questStages,
    },
    wonLine: `Lek has settled what ${sk.frcName} and ${sk.otherName} each needed room for.`,
    _validated: v.ok,
  };
  fs.writeFileSync(outPath, JSON.stringify(levelObj));
  if (index % 10 === 0 || !v.ok) log(`Level ${index}/140 done (${sk.id}) valid=${v.ok} residualErrs=${v.errs.length}`);
  return levelObj;
}

// --- Main runner: triplets -> 140 levels -> pronoun skeleton audit -> bundle.json ---
function pronounSkeleton(s) {
  return s.replace(/\b(he|him|his|himself|she|her|hers|herself)\b/gi, 'PRN');
}
function applyPronounOnly(orig, fixed) {
  if (pronounSkeleton(orig) !== pronounSkeleton(fixed)) return null;
  // Verify only whole-word gendered pronouns changed, case preserved relative to fixed
  const origTokens = orig.match(/\b(\w+|[^\w\s])\b/g) || [];
  return fixed;
}

async function pronounAuditLevels(levels) {
  // Collect strings that contain gendered pronouns and audit in batches with strict whole-word skeleton gate.
  const entries = [];
  const walk = (obj, cb, pathArr = []) => {
    if (typeof obj === 'string') cb(obj, pathArr);
    else if (Array.isArray(obj)) obj.forEach((v, i) => walk(v, cb, [...pathArr, i]));
    else if (obj && typeof obj === 'object') Object.entries(obj).forEach(([k, v]) => walk(v, cb, [...pathArr, k]));
  };
  for (const L of levels) {
    walk(L, (str, p) => {
      // skip vocab/description borrowed canonical strings? Still audit all level strings with pronouns
      if (PRN3_RE.test(str)) entries.push({ levelId: L.id, path: p.join('.'), text: str });
    });
  }
  log(`Pronoun audit: ${entries.length} strings contain gendered pronouns`);
  const batches = [];
  for (let i = 0; i < entries.length; i += 40) batches.push(entries.slice(i, i + 40));
  let fixedCount = 0, skeletonRejects = 0;
  const results = await mapLimit(batches, 14, async (batch, bi) => {
    const payload = batch.map((e, i) => ({ i, contextPath: `${e.levelId}:${e.path.slice(0, 50)}`, text: e.text }));
    try {
      const { data } = await dsJson({
        system: `Audit gendered English pronouns (he/him/his/she/her) in game strings. Canon genders: Lek=he/him/his (male), Note=he/him/his (male), Bank=he/him/his (male), Ko Naing=he/him/his (male); Kwang=she/her/hers (female), Je Fah=she/her/hers (female), Mae Tim=she/her/hers (female). Return ONLY strings that genuinely misgender their referent by returning JSON {"fixes":[{"i":<index>,"text":"<corrected full string>"}]}. CRITICAL: change ONLY whole-word gendered pronouns — do not change any name, article, punctuation, spacing, or non-pronoun word. Do not change correct strings.`,
        user: JSON.stringify(payload),
        maxTokens: 4500, temperature: 0.1,
      });
      return Array.isArray(data.fixes) ? data.fixes : [];
    } catch (e) { return []; }
  });
  const byLevel = Object.fromEntries(levels.map((L) => [L.id, L]));
  results.flat().forEach((f) => {
    if (!f || typeof f.i !== 'number') return;
  });
  // Apply safely per batch mapping (i is index within batch!)
  results.forEach((fixArr, bi) => {
    const batch = batches[bi];
    fixArr.forEach((f) => {
      if (!f || typeof f.i !== 'number' || !batch[f.i] || typeof f.text !== 'string') return;
      const target = batch[f.i];
      const fixed = applyPronounOnly(target.text, f.text);
      if (!fixed) { skeletonRejects++; return; }
      if (fixed === target.text) return;
      // set into level by path
      const L = byLevel[target.levelId];
      const parts = target.path.split('.').map((x) => (/^\d+$/.test(x) ? Number(x) : x));
      let cur = L;
      for (let k = 0; k < parts.length - 1; k++) cur = cur[parts[k]];
      cur[parts[parts.length - 1]] = fixed;
      fixedCount++;
    });
  });
  log(`Pronoun skeleton-gated fixes applied: ${fixedCount}, rejected (skeleton changed): ${skeletonRejects}`);
  return { entriesChecked: entries.length, fixedCount, skeletonRejects };
}

function writeBundle(levels, tripletBank) {
  const levelsMap = {};
  for (const L of levels) {
    const copy = JSON.parse(JSON.stringify(L));
    delete copy._validated;
    // Attach ONLY triplets needed? Embed shared lookup map per level would x140 size — instead bundle holds shared `triplets` ONCE at top level!
    levelsMap[L.id] = copy;
  }
  const episodes = levels.map((L, i) => ({
    id: L.id.replace('b4_', 'b4ep_'),
    title: L.title,
    level: L.id,
    acts: [],
  }));
  const bundle = {
    version: 1,
    levels: levelsMap,
    episodes,
    tagMap: nonlocTagMap,
    tagMeta: nonlocTagMeta,
    tagsList: nonlocTags,
    tripletsByKey: tripletBank.byKey,
    tripletsByCard: tripletBank.byCard,
  };
  fs.mkdirSync(`${ROOT}/public/cms/b4`, { recursive: true });
  fs.writeFileSync(`${ROOT}/public/cms/b4/bundle.json`, JSON.stringify(bundle));
  return fs.statSync(`${ROOT}/public/cms/b4/bundle.json`).size;
}

async function main() {
  const t0 = Date.now();
  log('=== Beta 4 content generation start ===');
  const tripletBank = await buildTriplets();

  const indices = Array.from({ length: 140 }, (_, i) => i + 1);
  let completed = 0;
  const levelObjs = new Array(140);
  await mapLimit(indices, 18, async (idx) => {
    try {
      const L = await generateOneLevel(idx, tripletBank);
      levelObjs[idx - 1] = L;
      completed++;
      if (completed % 10 === 0) {
        const have = levelObjs.filter(Boolean);
        writeBundle(have, tripletBank);
        log(`Checkpoint bundle written with ${have.length} levels (elapsed ${Math.round((Date.now() - t0) / 1000)}s)`);
      }
    } catch (e) {
      log(`Level ${idx} FAILED exception: ${String(e && e.stack || e).slice(0, 300)}`);
    }
  });

  let levels = indices.map((i) => {
    const p = `${GEN_DIR}/levels/b4_${String(i).padStart(3, '0')}.json`;
    return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
  }).filter(Boolean);

  log(`Generated levels on disk: ${levels.length}/140 (elapsed ${Math.round((Date.now() - t0) / 1000)}s)`);
  await pronounAuditLevels(levels);
  // Re-save audited levels
  for (const L of levels) fs.writeFileSync(`${GEN_DIR}/levels/${L.id}.json`, JSON.stringify(L));

  const size = writeBundle(levels, tripletBank);
  const stats = {
    levelCount: levels.length,
    validatedCount: levels.filter((L) => L._validated).length,
    tripletCount: Object.keys(tripletBank.byKey).length,
    bundleBytes: size,
    elapsedSec: Math.round((Date.now() - t0) / 1000),
  };
  fs.writeFileSync(`${GEN_DIR}/summary.json`, JSON.stringify(stats, null, 2));
  log(`SUMMARY: ${JSON.stringify(stats)}`);
}
main().catch((e) => { console.error('FATAL', e); log('FATAL ' + String(e && e.stack || e)); process.exit(1); });
