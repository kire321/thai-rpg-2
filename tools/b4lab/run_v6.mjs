import { writeFileSync } from 'fs';
import { join } from 'path';
import { LAB_OUT, mapLimit, cacheSet, dsJson } from './common.mjs';
import { runSim } from './sim.mjs';
import { judgeTranscript } from './judge.mjs';
import {
  buildSimpleActionsVariant, buildLocationTagsVariant, buildOptionATagMaps,
  buildOptBStandaloneV3, buildChainReactionV3, canonicalNonlocSlotTags, buildCrSkeleton, cleanLevelFixtures,
} from './variants.mjs';
import { genSimpleObjectiveV4, genCallStackDesign } from './gen_content.mjs';
import { buildLevelBridgeBank } from './gen_level_bridges.mjs';
import { buildCallStackVariant, pickCallStackSpec } from './variants_cs.mjs';
import { prepareAll } from './prep_content.mjs';

const t0 = Date.now();
const { cms, nonlocTags, anchorBank } = await prepareAll();
const levelsData = {};
for (const lid of ['lvl_039', 'lvl_001', 'lvl_019']) {
  const L = cms.levels[lid];
  // Reload fresh v6 SA outcomes & fresh CS v2 designs via gen functions directly
  const { genSaOutcomes } = await import('./gen_content.mjs');
  const saOut = await genSaOutcomes(L, cms, (x) => cleanLevelFixtures(x, cms));
  const D = { saOut };
  for (const so of [0]) {
    for (const clueStyle of (lid === 'lvl_039' ? ['guided', 'cryptic'] : ['guided'])) {
      const spec = pickCallStackSpec(L, cms, so);
      const design = await genCallStackDesign(L, cms, spec, clueStyle);
      D[`cs_${clueStyle}`] = { spec, design };
    }
  }
  // exclude quest objects of CS spec0 from routine uses across CR too (keeps story objects stable)
  const excl = new Set([D.cs_guided.spec.primaryObj, D.cs_guided.spec.prelimObj]);
  const cleanL = cleanLevelFixtures(L, cms);
  const slotTagsNL = canonicalNonlocSlotTags(nonlocTags, L);
  const skelNL = buildCrSkeleton(cleanL, cms, slotTagsNL, excl);
  const simpleLines = Object.assign({}, ...(await Promise.all([0, 8, 16].map((st) => genSimpleObjectiveV4(cleanL, cms, skelNL.slice(st, st + 8))))));
  const bridgeBank = await buildLevelBridgeBank(L, cms, anchorBank);
  D.slotTagsNL = slotTagsNL; D.simpleLines = simpleLines; D.bridgeBank = bridgeBank; D.excl = excl;
  levelsData[lid] = D;
}
console.log('v6 content ready in', ((Date.now() - t0) / 1000).toFixed(1), 's');

const tagMaps = buildOptionATagMaps(cms);
function makeVariant(kind, lid) {
  const L = cms.levels[lid];
  const D = levelsData[lid];
  switch (kind) {
    case 'base': return null;
    case 'sa': return buildSimpleActionsVariant({ saOutcomes: D.saOut });
    case 'optA_mod': return buildLocationTagsVariant({ cms, locationToAllowedTags: tagMaps.moderate });
    case 'optB': return buildOptBStandaloneV3({ cms, nonlocTags, slotTags: D.slotTagsNL, optBTurns: levelsDataOptB[lid] });
    case 'cr_nl': return buildChainReactionV3({ cms, nonlocTags, slotTags: D.slotTagsNL, simpleLinesBySlot: D.simpleLines, anchorBank, bridgeBank: D.bridgeBank, anchorStyle: 'natural', useSimpleLek: true, saOutcomes: D.saOut, excludeUses: D.excl });
    case 'cr_nl_verb': return buildChainReactionV3({ cms, nonlocTags, slotTags: D.slotTagsNL, simpleLinesBySlot: D.simpleLines, anchorBank, bridgeBank: D.bridgeBank, anchorStyle: 'verbatim', useSimpleLek: true, saOutcomes: D.saOut, excludeUses: D.excl });
    case 'cs_guided': return buildCallStackVariant({ cms, design: D.cs_guided.design, chainSpec: D.cs_guided.spec, crBaseVariant: makeVariant('cr_nl', lid) });
    case 'cs_cryptic': return buildCallStackVariant({ cms, design: D.cs_cryptic.design, chainSpec: D.cs_cryptic.spec, crBaseVariant: makeVariant('cr_nl', lid) });
    default: throw new Error('unknown ' + kind);
  }
}
const { genOptBStandaloneTurns } = await import('./gen_content.mjs');
const levelsDataOptB = {};
for (const lid of ['lvl_039', 'lvl_001', 'lvl_019']) {
  levelsDataOptB[lid] = await genOptBStandaloneTurns(cms.levels[lid], cms, nonlocTags, canonicalNonlocSlotTags(nonlocTags, cms.levels[lid]));
}

// Bench over 24 seeds
const bench = {};
for (const lid of ['lvl_039', 'lvl_001', 'lvl_019']) {
  for (const bk of ['base', 'sa', 'cr_nl', 'cs_guided', 'cs_cryptic']) {
    if (lid !== 'lvl_039' && bk === 'cs_cryptic') continue;
    const stats = [];
    for (let s = 0; s < 24; s++) stats.push(runSim({ cms, levelObj: cms.levels[lid], seedNum: 700 + s * 31, variant: makeVariant(bk, lid) }).stats);
    const mv = stats.map((x) => x.lekMoves).sort((a, b) => a - b);
    bench[`${lid}__${bk}`] = {
      meanLekMoves: +(mv.reduce((a, b) => a + b, 0) / mv.length).toFixed(2), medianLekMoves: mv[12], p90LekMoves: mv[21],
      completionRate: +(stats.filter((x) => x.completed).length / 24).toFixed(3),
      frcGoalWinRate: +(stats.filter((x) => x.frcGoalWon).length / 24).toFixed(3),
      valveRedirects: stats.reduce((a, x) => a + x.valveCards, 0),
    };
  }
}

// Choose matched-median seeds per level for CR vs base (fair, stated rule)
const chosenSeeds = {};
for (const lid of ['lvl_039', 'lvl_001', 'lvl_019']) {
  const medB = bench[`${lid}__base`].medianLekMoves, medC = bench[`${lid}__cr_nl`].medianLekMoves;
  let bestS = 100, bestD = Infinity;
  for (let seed = 100; seed < 160; seed++) {
    const b = runSim({ cms, levelObj: cms.levels[lid], seedNum: seed, variant: makeVariant('base', lid) }).stats.lekMoves;
    const c = runSim({ cms, levelObj: cms.levels[lid], seedNum: seed, variant: makeVariant('cr_nl', lid) }).stats.lekMoves;
    const d = (b - medB) ** 2 + (c - medC) ** 2;
    if (d < bestD) { bestD = d; bestS = seed; }
  }
  chosenSeeds[lid] = { seed: bestS, medBase: medB, medCr: medC };
}

const kindsByLevel = {
  lvl_039: ['base', 'sa', 'optA_mod', 'optB', 'cr_nl', 'cr_nl_verb', 'cs_guided', 'cs_cryptic'],
  lvl_001: ['base', 'sa', 'optB', 'cr_nl', 'cr_nl_verb', 'cs_guided'],
  lvl_019: ['base', 'sa', 'optB', 'cr_nl', 'cs_guided'],
};
const sims = {};
for (const [lid, kinds] of Object.entries(kindsByLevel)) {
  for (const v of kinds) {
    const r = runSim({ cms, levelObj: cms.levels[lid], seedNum: chosenSeeds[lid].seed, variant: makeVariant(v, lid) });
    sims[`${lid}__${v}`] = r;
    writeFileSync(join(LAB_OUT, 'transcripts', `v6_${lid}__${v}.md`), r.transcript);
  }
}
console.log('Judging v6 (uniform tag-free flashcard brackets, 2 samples on lvl_039)...');
const allKeys = Object.keys(sims);
const jA = await mapLimit(allKeys, 12, async (k) => ({ k, j: await judgeTranscript(sims[k].transcript, { mode: 'rubric', temp: 0.2 }) }));
const jMapA = Object.fromEntries(jA.map((x) => [x.k, x.j]));
const key39 = allKeys.filter((k) => k.startsWith('lvl_039__'));
const jB = await mapLimit(key39, 10, async (k) => ({ k, j: await judgeTranscript(sims[k].transcript, { mode: 'rubric', temp: 0.6 }) }));
const jMapB = Object.fromEntries(jB.map((x) => [x.k, x.j]));

const summary = {
  chosenSeeds, bench,
  singles: allKeys.map((k) => ({
    key: k, stats: sims[k].stats,
    sampleA: { score: jMapA[k].coherence_score, cats: jMapA[k].categories, catSum: Object.values(jMapA[k].categories).reduce((a, b) => a + b, 0), overall: jMapA[k].overall_assessment, issues: jMapA[k].issues, strengths: jMapA[k].strengths, quoteVer: jMapA[k].verifiedQuoteRatio },
    sampleB: jMapB[k] ? { score: jMapB[k].coherence_score, cats: jMapB[k].categories, catSum: Object.values(jMapB[k].categories).reduce((a, b) => a + b, 0), overall: jMapB[k].overall_assessment, issues: jMapB[k].issues, quoteVer: jMapB[k].verifiedQuoteRatio } : null,
  })),
};
cacheSet('matrix_summary_v6', summary);
writeFileSync(join(LAB_OUT, 'results', 'matrix_summary_v6.json'), JSON.stringify(summary, null, 2));

for (const s of summary.singles) {
  const b = s.sampleB ? ` | B:${s.sampleB.score}/cat${s.sampleB.catSum}` : '';
  console.log(s.key.padEnd(26), `A:${s.sampleA.score}/cat${s.sampleA.catSum}${b}`, 'moves', s.stats.lekMoves, 'qVer', s.sampleA.quoteVer, 'catsA:', JSON.stringify(s.sampleA.cats));
}
console.log('\nBENCH:');
for (const [k, b] of Object.entries(bench)) console.log(k.padEnd(26), JSON.stringify(b));
console.log('Done in', ((Date.now() - t0) / 1000).toFixed(1), 's');
