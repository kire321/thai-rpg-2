import { loadCms, cacheGet, mapLimit } from './common.mjs';
import { buildAnchorBank, genSaOutcomes, genCrTurnsBatch, genOptBStandaloneTurns, genCallStackDesign } from './gen_content.mjs';
import { canonicalNonlocSlotTags, buildCrSkeleton, cleanLevelFixtures } from './variants.mjs';
import { pickCallStackSpec } from './variants_cs.mjs';

function cleanCrSlots(rawMap, expectedCount = 24) {
  const out = {};
  for (let i = 0; i < expectedCount; i++) if (rawMap && rawMap[i] && rawMap[i].simpleLine) out[i] = rawMap[i];
  const pool = Object.values(rawMap || {}).filter((v) => v && typeof v === 'object' && v.simpleLine && !Object.values(out).includes(v));
  let p = 0;
  for (let i = 0; i < expectedCount; i++) if (!out[i]) out[i] = pool[p++] || {};
  return out;
}

export async function prepareAll() {
  const cms = loadCms();
  const nonlocTags = cacheGet('nonloc_tags_v2');
  const anchorBank = await buildAnchorBank(cms);
  const ids = ['lvl_039', 'lvl_001', 'lvl_019'];

  const data = await mapLimit(ids, 3, async (lid) => {
    const L = cms.levels[lid];
    const slotTagsNL = canonicalNonlocSlotTags(nonlocTags, L);
    const slotTagsOrig = L.turns.map((t) => t.tag);

    const [saOut, crNL, crOrig, optB] = await Promise.all([
      genSaOutcomes(L, cms, (x) => cleanLevelFixtures(x, cms)),
      (async () => {
        const skel = buildCrSkeleton(L, cms, slotTagsNL).map((s) => ({ ...s, sdFixed: `${cms.characters[L.frc].name} action on ${s.usesName} toward ${s.targetName}`, purpose: (nonlocTags.find((t) => t.id === s.tagId) || {}).name }));
        const parts = await Promise.all([0, 8, 16].map((st) => genCrTurnsBatch(L, cms, skel.slice(st, st + 8).map((s) => ({ slot: s.slot, sdFixed: `Move ${s.usesName} -> ${s.targetName}`, purpose: s.purpose, tagId: s.tagId, sampleAnchors: (nonlocTags.find((t) => t.id === s.tagId)?.vocab_item_ids || []).slice(0, 4).map((id) => anchorBank[id]).filter(Boolean) })))));
        return Object.assign({}, ...parts);
      })(),
      (async () => {
        const skel = buildCrSkeleton(L, cms, slotTagsOrig);
        const parts = await Promise.all([0, 8, 16].map((st) => genCrTurnsBatch(L, cms, skel.slice(st, st + 8).map((s) => ({ slot: s.slot, sdFixed: `Move ${s.usesName} -> ${s.targetName}`, purpose: (cms.tagMeta[s.tagId] || {}).name || s.tagId, tagId: s.tagId, sampleAnchors: (cms.tags[s.tagId] || []).slice(0, 4).map((id) => anchorBank[id]).filter(Boolean) })))));
        return Object.assign({}, ...parts);
      })(),
      genOptBStandaloneTurns(L, cms, nonlocTags, slotTagsNL),
    ]);

    // Call stack designs: 2 clue styles x 2 spec seeds (0,1) for lvl_039; 1 style x 1 spec for other levels
    const cs = {};
    for (const so of [0, 1]) {
      const spec = pickCallStackSpec(L, cms, so);
      const csKeys = lid === 'lvl_039' ? ['guided', 'cryptic'] : ['guided'];
      for (const clueStyle of csKeys) {
        // genCallStackDesign uses chainSpec.key + clueStyle in cache key; pass spec with distinct key
        const d = await genCallStackDesign(L, cms, spec, clueStyle);
        cs[`${so}_${clueStyle}`] = { spec, design: d };
      }
    }
    return { lid, saOut, crNL: cleanCrSlots(crNL), crOrig: cleanCrSlots(crOrig), optB, cs };
  });

  const out = {};
  for (const d of data) out[d.lid] = d;
  return { cms, nonlocTags, anchorBank, levelsData: out };
}

if (process.argv[1] && process.argv[1].endsWith('prep_content.mjs')) {
  const t0 = Date.now();
  const r = await prepareAll();
  console.log('Prepared content in', ((Date.now() - t0) / 1000).toFixed(1), 's');
  for (const [lid, d] of Object.entries(r.levelsData)) {
    console.log(lid, 'sa stages:', Object.keys(d.saOut).length, 'crNL slots:', Object.keys(d.crNL).length, 'crOrig slots:', Object.keys(d.crOrig).length, 'optB turns:', d.optB.length, 'cs variants:', Object.keys(d.cs).length);
  }
}
