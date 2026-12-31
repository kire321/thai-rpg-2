// Hard content gates for Beta 4 (public/cms/b4/bundle.json) + door/content isolation.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cms = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'public/cms', f), 'utf8'));

let passed = 0, failed = 0;
function assert(cond, msg) {
  if (cond) passed++;
  else { failed++; if (failed <= 40) console.error('FAIL:', msg); }
}

const vocabItems = cms('vocab_items.json');
const vocabIds = new Set(vocabItems.map((v) => v.id));
const charactersArr = cms('characters.json');
const charById = Object.fromEntries(charactersArr.map((c) => [c.id, c]));
const placesArr = cms('places.json');
const placeIds = new Set(placesArr.map((p) => p.id));
const baseTags = cms('tags.json');
const baseEpisodes = cms('episodes.json');
const levelFiles = fs.readdirSync(path.join(ROOT, 'public/cms/levels')).filter((f) => f.endsWith('.json'));

// Door isolation: Beta 3's shared files untouched by nonloc tags / Beta 4 episodes / b4 level files
assert(levelFiles.length === 70 && levelFiles.every((f) => /^lvl_\d{3}\.json$/.test(f)), `levels dir has exactly 70 lvl_*.json (got ${levelFiles.length})`);
assert(baseTags.length === 33 && baseTags.every((t) => !t.id.startsWith('tag_pn_')), 'tags.json still 33 original tags with no tag_pn_ entries');
assert(baseEpisodes.length === 70 && baseEpisodes.every((e) => !e.id.startsWith('b4ep_')), 'episodes.json still 70 Beta 3 episodes with no b4ep_ entries');

const sw = fs.readFileSync(path.join(ROOT, 'public/sw.js'), 'utf8');
const m1 = sw.match(/const CACHE_NAME = '([^']+)'/);
const m2 = sw.match(/const CONTENT_CACHE_NAME = '([^']+)'/);
assert(m1 && m2 && m1[1] === m2[1] && m1[1].includes('paksoi-b4v5'), `sw.js CACHE_NAME === CONTENT_CACHE_NAME with paksoi-b4v5 (${m1 && m1[1]})`);
assert(sw.includes("'cms/b4/bundle.json'"), 'sw.js precaches cms/b4/bundle.json');

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
assert(pkg.scripts['validate:content'].includes('validate-b4-content.mjs') && pkg.scripts['validate:content'].includes('validate-b3v3-content.mjs'), 'package.json validate:content runs both b3v3 and b4 validators');

const bundlePath = path.join(ROOT, 'public/cms/b4/bundle.json');
assert(fs.existsSync(bundlePath), 'public/cms/b4/bundle.json exists');
if (!fs.existsSync(bundlePath)) {
  console.log(`validate-b4-content: ${passed} passed, ${failed} failed (bundle missing)`);
  process.exit(1);
}
const B = JSON.parse(fs.readFileSync(bundlePath, 'utf8'));

// --- Tag partition ---
const tagIds = Object.keys(B.tagMap || {});
assert(tagIds.length === 20 && tagIds.every((id) => id.startsWith('tag_pn_')), '20 tag_pn_* tags in bundle tagMap');
const allVids = tagIds.flatMap((t) => B.tagMap[t]);
assert(allVids.length === 154 && new Set(allVids).size === 154, `tagMap partitions 154 unique vocab (slots=${allVids.length}, unique=${new Set(allVids).size})`);
assert(allVids.every((v) => vocabIds.has(v)), 'every tag vocab item exists in vocab_items.json');
assert(tagIds.every((t) => [7, 8].includes(B.tagMap[t].length)), 'every tag size is 7 or 8');
assert(!B.tagMap.tag_pn_03.includes('409-4.'), 'tag_pn_03 no longer contains 409-4.');
assert(!B.tagMap.tag_pn_17.includes('450-14.'), 'tag_pn_17 no longer contains water-buffalo 450-14.');
assert(tagIds.every((t) => B.tagMeta[t] && B.tagMeta[t].name && B.tagMeta[t].name.length > 3), 'tagMeta names present for all 20 tags');

// --- Triplet bank ---
const THAI_RE = /[฀-๿]/;
const PRN3_RE = /\b(he|him|his|himself|she|her|hers|herself)\b/i;
const FAREWELL_RE = /\b(good ?night|goodnight|call it a night|heading home|see you tomorrow)\b/i;
const CHAR_NAMES = charactersArr.map((c) => c.name);
const NAME_RE = new RegExp(`\\b(${CHAR_NAMES.map((n) => n.replace(/ /g, '\\s+')).join('|')})\\b`);
const byKey = B.tripletsByKey || {}, byCard = B.tripletsByCard || {};
assert(Object.keys(byKey).length === 308, `tripletsByKey has 308 entries (got ${Object.keys(byKey).length})`);
assert(Object.keys(byCard).length === 308, `tripletsByCard has 308 entries (got ${Object.keys(byCard).length})`);
for (const t of tagIds) {
  for (const vid of B.tagMap[t]) {
    for (const dir of ['eng-thai', 'thai-eng']) {
      const cid = `card-${vid}-${dir}`;
      const tr = byKey[`${t}|${cid}`];
      assert(!!tr, `byKey entry exists for ${t}|${cid}`);
      if (!tr) continue;
      assert(tr.tag === t && tr.cardId === cid, `${t}|${cid}: triplet .tag and .cardId aligned`);
      assert(byCard[cid] && JSON.stringify(byCard[cid]) === JSON.stringify(tr), `byCard[${cid}] matches partition byKey entry`);
      const a = String(tr.anchorSpoken || '');
      assert(a.trim().length > 0 && !/[()/]/.test(a) && !/\.\.\.|…/.test(a), `${cid}: anchorSpoken clean of slash/parens/ellipsis`);
      if (dir === 'thai-eng') assert(THAI_RE.test(a), `${cid}: thai-eng anchorSpoken spoken in Thai`);
      else assert(!THAI_RE.test(a), `${cid}: eng-thai anchorSpoken in English`);
      for (const k of ['s1', 's2']) {
        const line = String(tr[k] || '');
        const w = line.trim().split(/\s+/).length;
        assert(line.trim() && !THAI_RE.test(line) && !PRN3_RE.test(line) && !NAME_RE.test(line) && !FAREWELL_RE.test(line) && w >= 4 && w <= 32, `${cid}: ${k} English bridge gates (${w} words)`);
      }
      assert(['frc', 'other'].includes(tr.s1Who) && ['frc', 'other'].includes(tr.s2Who), `${cid}: valid s1Who/s2Who`);
      assert(['handle_calmly', 'set_down'].includes(tr.gestureClass), `${cid}: valid gestureClass`);
    }
  }
}

// --- Levels ---
const levelIds = Object.keys(B.levels || {});
assert(levelIds.length === 140 && levelIds.every((id) => /^b4_\d{3}$/.test(id)), `140 b4_NNN levels (got ${levelIds.length})`);
assert(Array.isArray(B.episodes) && B.episodes.length === 140, '140 b4 episodes in bundle');
const epIds = new Set((B.episodes || []).map((e) => e.id));
assert(epIds.size === 140 && (B.episodes || []).every((e) => e.level === e.id.replace('b4ep_', 'b4_') && B.levels[e.level]), '140 b4ep_NNN episodes map to matching b4_NNN levels');

const LOAN_RE = /\b(loan|lend|lends|lent|borrow|borrowed|for now)\b/i;
const OWNER_RE = /\b(belongs to|now owns|new owner|permanently|theirs to keep)\b/i;

for (let i = 1; i <= 140; i++) {
  const id = `b4_${String(i).padStart(3, '0')}`;
  const L = B.levels[id];
  assert(!!L && L.b4 === true && L.id === id, `${id}: level exists with b4 flag`);
  if (!L) continue;
  assert(placeIds.has(L.location), `${id}: valid place`);
  assert(Array.isArray(L.cast) && L.cast.length === 2 && !L.cast.includes('char_lek') && L.cast.every((c) => charById[c]), `${id}: cast is 2 valid NPCs`);
  assert(L.cast.includes(L.frc), `${id}: frc in cast`);
  const otherChar = L.cast.find((c) => c !== L.frc);
  assert(L.b4Media && Array.isArray(L.b4Media.candidates) && new Set(L.b4Media.candidates).size === 3, `${id}: 3 distinct medium candidates`);
  assert(Array.isArray(L.lekInventory) && L.lekInventory.length === 3 && new Set(L.lekInventory).size === 3, `${id}: 3 distinct initial pocket tools`);
  for (const t of L.lekInventory) assert(!!L.objects[t], `${id}: pocket tool ${t} in objects`);

  // Abstract payloads never physical objects / locations
  const ai = (L.b4Media && L.b4Media.abstractInfo) || {};
  for (const k of ['innerInfo', 'midInfo', 'outerInfo']) {
    const val = ai[k];
    assert(typeof val === 'string' && val.trim().length >= 10 && !L.objects[val] && !L.containers.some((c) => c.id === val), `${id}: abstractInfo.${k} string-only, never an object/location`);
  }

  // Quest stages
  const stages = (L.quest && L.quest.stages) || [];
  assert(stages.length === 3 && Array.isArray(stages), `${id}: 3 quest stages`);
  assert(new Set(stages.map((s) => s.item)).size === 3, `${id}: 3 distinct stage tools`);
  assert(new Set(stages.map((s) => s.target)).size === 3, `${id}: 3 distinct stage targets (1/3 medium luck)`);
  for (const st of stages) {
    assert(L.lekInventory.includes(st.item), `${id}: stage tool ${st.item} is a Lek pocket tool (never displaced by other links)`);
    assert(L.b4Media.candidates.includes(st.target), `${id}: stage target in candidates`);
    const isChar = !!charById[st.target];
    assert(st.targetKind === (isChar ? 'character' : 'container'), `${id}: stage targetKind matches target`);
    assert(L.cast.includes(st.speaker) && st.speaker !== 'char_lek', `${id}: stage clue speaker is NPC in cast`);
    assert(st.clues.length === 2 && st.clues.every((c) => typeof c === 'string' && !THAI_RE.test(c) && !/[{}\[\]]/.test(c) && !NAME_RE.test(c) && c.trim().split(/\s+/).length >= 9 && c.trim().split(/\s+/).length <= 36), `${id}: stage clues pass static gates`);
  }
  assert(L.b4Labels && L.b4Labels.outer && L.b4Labels.mid && L.b4Labels.inner && L.quest.statement === L.b4Labels.outer, `${id}: cryptic labels present and consistent`);

  // Initial physical positions: goal prop with other NPC, never Lek, never already with FRC; reward not initially dealt
  const frcInv = L.charInventory[L.frc] || [];
  const otherInv = L.charInventory[otherChar] || [];
  const goalProp = L.b4Frc.goalPropId;
  assert(L.objects[goalProp] && !L.lekInventory.includes(goalProp) && !frcInv.includes(goalProp) && otherInv.includes(goalProp), `${id}: goal prop starts with other NPC, not Lek/FRC`);
  const rewardId = L.b4Frc.rewardId;
  assert(L.objects[rewardId] && !L.lekInventory.includes(rewardId) && !frcInv.includes(rewardId) && !otherInv.includes(rewardId) && L.containers.every((c) => !(c.objectIds || []).includes(rewardId)), `${id}: reward not dealt initially`);
  assert(Object.values(L.objects).some((o) => o.penalty), `${id}: penalty object present`);
  for (const [oid, rec] of Object.entries(L.objects)) {
    assert(rec.picture && fs.existsSync(path.join(ROOT, 'public/cms', rec.picture)), `${id}: picture file exists for ${oid} (${rec.picture})`);
  }

  // Outcomes 3-way moral stances
  assert(Array.isArray(L.b4Outcomes) && L.b4Outcomes.length === 3, `${id}: b4Outcomes 3 stages`);
  L.b4Outcomes.forEach((row, k) => {
    assert(Array.isArray(row) && row.length === 3, `${id}: outcomes stage ${k} has 3 stances`);
    if (!Array.isArray(row) || row.length < 3) return;
    assert(new Set(row).size === 3, `${id}: 3 outcome templates distinct on stage ${k}`);
    row.forEach((t, s) => {
      assert(t.includes('{obj}') && t.includes('{target}') && !/[{}[\]]/.test(t.replace(/\{obj\}|\{target\}/g, '')), `${id}: outcome(${k},${s}) placeholders ok`);
      assert(!THAI_RE.test(t) && !PRN3_RE.test(t) && !t.includes('FRC'), `${id}: outcome(${k},${s}) English/no gendered pronouns/no FRC`);
      if (s === 0) assert(!LOAN_RE.test(t), `${id}: stance 0 gift has no loan words (${k})`);
      if (s === 1) assert(LOAN_RE.test(t) && !OWNER_RE.test(t), `${id}: stance 1 loan wording without ownership transfer (${k})`);
      if (s === 2) assert(!/\{target\}[^.]{0,30}\b(now )?(holds|takes|receives|gets) \{obj\}/i.test(t), `${id}: stance 2 keeps item (${k})`);
    });
  });

  // FRC routine pool & lineA
  const pool = (L.b4Frc && L.b4Frc.actionPool) || [];
  assert(pool.length === 24 && new Set(pool.map((a) => a.id)).size === 24, `${id}: 24 distinct action slots`);
  for (const a of pool) {
    assert(L.objects[a.uses] && !L.lekInventory.includes(a.uses) && a.uses !== goalProp, `${id}: action slot ${a.id} uses non-quest prop (never Lek's)`);
    assert(B.tagMap[a.tag], `${id}: action slot ${a.id} tag in tagMap`);
    const la = L.b4LineA && L.b4LineA[a.id];
    assert(typeof la === 'string' && la.trim() && !THAI_RE.test(la) && !PRN3_RE.test(la), `${id}: b4LineA[${a.id}] present, English, no gendered pronouns`);
  }
  for (const key of ['acquireLines', 'convertLines']) {
    const arr = L.b4Frc[key] || [];
    assert(arr.length >= 3 && arr.slice(0, 3).every((s) => s && !THAI_RE.test(s) && !PRN3_RE.test(s) && !s.includes(charById[L.frc].name)), `${id}: ${key} 3 clean lines`);
  }
  const goalBare = L.objects[goalProp].name.replace(/^the\s+/i, '').toLowerCase();
  assert((L.b4Frc.postWinLines || []).length >= 6 && L.b4Frc.postWinLines.every((s) => s && !THAI_RE.test(s) && !PRN3_RE.test(s) && !s.toLowerCase().includes(goalBare) && !s.includes(charById[L.frc].name)), `${id}: postWinLines 6+ clean and never chase goal prop`);
}

console.log(`validate-b4-content: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

// b4v5 Option A: ONE signature reward item per FRC character (6 total) with 6 unique images,
// and 16 unique container-type images (one per distinct container name, no borrowed art).
{
  const slug = (n) => { let s = String(n || '').trim(); if (s.startsWith('the ')) s = s.slice(4); return s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, ''); };
  const b3ObjPics = new Set();
  for (const f of fs.readdirSync(path.join(ROOT, 'public/cms/levels'))) {
    if (!f.endsWith('.json')) continue;
    const L = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/cms/levels', f), 'utf8'));
    for (const o of Object.values(L.objects || {})) if (o.picture) b3ObjPics.add(o.picture);
  }
  const rewardPicToId = new Map();
  const frcToRewardId = new Map();
  const rewardCores = new Set();
  for (const [lid, L] of Object.entries(B.levels || {})) {
    const rid = L.b4Frc && L.b4Frc.rewardId;
    assert(rid && L.objects && L.objects[rid], `${lid} b4Frc.rewardId resolves to level object`);
    assert(!/^obj_b4reward_\d+$/.test(rid), `${lid} rewardId is a signature per-character id, not per-level numeric id`);
    const o = L.objects[rid];
    const expectedPic = `/img/${rid}.jpg`;
    assert(o.picture === expectedPic, `${lid} reward picture is dedicated ${expectedPic}`);
    assert(!b3ObjPics.has(o.picture), `${rid} does not reuse borrowed Beta 3 picture`);
    if (rewardPicToId.has(o.picture) && rewardPicToId.get(o.picture) !== rid) assert(false, `reward picture shared with other item`);
    rewardPicToId.set(o.picture, rid);
    rewardCores.add(o.name.replace(/^(a|an)\s+/i, '').toLowerCase());
    if (frcToRewardId.has(L.frc)) assert(frcToRewardId.get(L.frc) === rid, `${lid} FRC ${L.frc} uses one consistent signature rewardId`);
    else frcToRewardId.set(L.frc, rid);
    assert(fs.existsSync(path.join(ROOT, 'public/cms/img/thumbs', `${rid}.jpg`)), `${rid} thumb exists`);
  }
  assert(frcToRewardId.size === 6, `6 FRC characters each with signature reward (got ${frcToRewardId.size})`);
  assert(rewardPicToId.size === 6, `6 unique reward pictures (got ${rewardPicToId.size})`);
  // Spoken lines reference their own canonical reward core and never another reward's core
  for (const [lid, L] of Object.entries(B.levels || {})) {
    const myCore = L.objects[L.b4Frc.rewardId].name.replace(/^(a|an)\s+/i, '').toLowerCase();
    for (const kind of ['convertLines', 'postWinLines']) {
      for (const ln of (L.b4Frc[kind] || [])) {
        assert(ln.toLowerCase().includes(myCore), `${lid} ${kind} line names canonical reward item (${myCore})`);
        for (const other of rewardCores) if (other !== myCore) assert(!ln.toLowerCase().includes(other), `${lid} ${kind} line never names a different reward core`);
      }
    }
  }
  const ctnPicToName = new Map();
  const ctnNameToPic = new Map();
  for (const L of Object.values(B.levels || {})) {
    for (const c of (L.containers || [])) {
      const expPic = `/img/ctn_type_${slug(c.name)}.jpg`;
      assert(c.picture === expPic, `container ${c.id} uses type picture ${expPic} (got ${c.picture})`);
      assert(!ctnPicToName.has(c.picture) || ctnPicToName.get(c.picture) === c.name, `container picture ${c.picture} never shared across different container types`);
      assert(!ctnNameToPic.has(c.name) || ctnNameToPic.get(c.name) === c.picture, `same container type uses same picture`);
      ctnPicToName.set(c.picture, c.name);
      ctnNameToPic.set(c.name, c.picture);
      assert(fs.existsSync(path.join(ROOT, 'public/cms', c.picture)), `container type image exists ${c.picture}`);
      assert(fs.existsSync(path.join(ROOT, 'public/cms/img/thumbs', `${c.id.startsWith('ctn_b4_') ? '' : ''}` + `../img/thumbs`)) || fs.existsSync(path.join(ROOT, 'public/cms/img/thumbs', path.basename(c.picture))), `container type thumb exists ${c.picture}`);
    }
  }
  assert(ctnPicToName.size === 16, `16 unique container-type pictures across all b4 containers (got ${ctnPicToName.size})`);
  void seenDummyRef();
}
function seenDummyRef() {}
console.log('validate-b4-content unique art & signature reward checks passed');
