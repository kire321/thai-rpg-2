import fs from 'node:fs';
import path from 'node:path';
const ROOT = path.resolve(new URL('../..', import.meta.url).pathname);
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

const nonlocRaw = JSON.parse(fs.readFileSync('/mnt/agents/work/b4/cache/nonloc_tags_v2.json', 'utf8'));
export const nonlocTags = JSON.parse(JSON.stringify(nonlocRaw));
nonlocTags.find((t) => t.id === 'tag_pn_02').name = 'Requesting a specific service or change';
nonlocTags.find((t) => t.id === 'tag_pn_18').name = 'Asking permission or checking ownership';
const tagById = Object.fromEntries(nonlocTags.map((t) => [t.id, t]));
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
  if (opts.allowBraces) { const noPh = text.replace(/\{obj\}|\{target\}/g, ''); if (/\b(obj_|ctn_|char_|tag_|lvl_|b4_)|\s\+\s|\{|\}|\[|\]/.test(noPh)) errs.push(`${label}: raw id/bracket token`); }
  else if (RAW_ID_RE.test(text)) errs.push(`${label}: raw id/bracket/slash-plus token`);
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
      const re = new RegExp('\\b' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i');
      if (re.test(text)) errs.push(`${label}: foreign venue term "${t}" for ${opts.placeId}`);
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


export { vocabList, vocabById, charsList, charById, GID, CHAR_NAMES, NAME_RE, THAI_RE, PRN3_RE, placesArr, placeById, baseLevels, VENUE_CONTAINERS, ALL_CONTAINER_NAMES, FOREIGN_VENUE_TERMS, tagById, slotTagsForLevel, mulberry, shuffle, validPic, INFO_DOMAINS, buildLevelSkeleton, FAREWELL_RE, RAW_ID_RE, FOREIGN_NAME_RE, speakerSelfNameBad, findGenderIssues, checkTextCommon, stageToolLabel, targetNameOf, speakerNameOf, promptDesignFor, toolsSummary };
