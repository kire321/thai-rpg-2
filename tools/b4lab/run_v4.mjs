import { writeFileSync } from 'fs';
import { join } from 'path';
import { LAB_OUT, mapLimit, cacheSet } from './common.mjs';
import { runSim } from './sim.mjs';
import { judgeTranscript } from './judge.mjs';
import {
  buildSimpleActionsVariant, buildLocationTagsVariant, buildOptionATagMaps,
  buildOptBStandaloneV3, buildChainReactionV3, canonicalNonlocSlotTags, buildCrSkeleton,
} from './variants.mjs';
import { genSimpleObjectiveV2 } from './gen_content.mjs';
import { buildLevelBridgeBank } from './gen_level_bridges.mjs';
import { buildBridgeTripleBank } from './bridge_bank.mjs';
import { buildCallStackVariant } from './variants_cs.mjs';
import { prepareAll } from './prep_content.mjs';

const t0 = Date.now();
const { cms, nonlocTags, anchorBank, levelsData } = await prepareAll();
const fallbackBridge = await buildBridgeTripleBank(cms, anchorBank);
const tagMaps = buildOptionATagMaps(cms);

const levelBridges = {}, simpleLines = {};
for (const lid of ['lvl_039', 'lvl_001', 'lvl_019']) {
  const L = cms.levels[lid];
  levelBridges[lid] = await buildLevelBridgeBank(L, cms, anchorBank);
  const skel = buildCrSkeleton(L, cms, canonicalNonlocSlotTags(nonlocTags, L));
  const parts = await Promise.all([0, 8, 16].map((st) => genSimpleObjectiveV2(L, cms, skel.slice(st, st + 8))));
  simpleLines[lid] = Object.assign({}, ...parts);
  console.log(lid, 'bridge & objlines ready, sample s1:', Object.values(levelBridges[lid])[0].s1);
}
console.log('Content ready in', ((Date.now() - t0) / 1000).toFixed(1), 's');

function makeVariant(kind, lid) {
  const L = cms.levels[lid];
  const D = levelsData[lid];
  switch (kind) {
    case 'base': return null;
    case 'sa': return buildSimpleActionsVariant({ saOutcomes: D.saOut });
    case 'optA_mod': return buildLocationTagsVariant({ cms, locationToAllowedTags: tagMaps.moderate });
    case 'optB': return buildOptBStandaloneV3({ cms, nonlocTags, slotTags: canonicalNonlocSlotTags(nonlocTags, L), optBTurns: D.optB });
    case 'cr_nl_v4': return buildChainReactionV3({ cms, nonlocTags, slotTags: canonicalNonlocSlotTags(nonlocTags, L), simpleLinesBySlot: simpleLines[lid], anchorBank, bridgeBank: levelBridges[lid], anchorStyle: 'natural', useSimpleLek: true, saOutcomes: D.saOut });
    case 'cr_nl_v4_verb': return buildChainReactionV3({ cms, nonlocTags, slotTags: canonicalNonlocSlotTags(nonlocTags, L), simpleLinesBySlot: simpleLines[lid], anchorBank, bridgeBank: levelBridges[lid], anchorStyle: 'verbatim', useSimpleLek: true, saOutcomes: D.saOut });
    case 'cs_v4_guided': {
      const pack = D.cs['0_guided'];
      return buildCallStackVariant({ cms, design: pack.design, chainSpec: pack.spec, crBaseVariant: makeVariant('cr_nl_v4', lid), mode: 'guided' });
    }
    case 'cs_v4_guided_s1': {
      const pack = D.cs['1_guided'];
      return buildCallStackVariant({ cms, design: pack.design, chainSpec: pack.spec, crBaseVariant: makeVariant('cr_nl_v4', lid), mode: 'guided' });
    }
    case 'cs_v4_cryptic': {
      const pack = D.cs['0_cryptic'];
      return buildCallStackVariant({ cms, design: pack.design, chainSpec: pack.spec, crBaseVariant: makeVariant('cr_nl_v4', lid), mode: 'cryptic' });
    }
    default: throw new Error('unknown ' + kind);
  }
}

// 24-seed benchmarks FIRST (defines median lengths transparently)
const bench = {}, benchMedians = {};
for (const lid of ['lvl_039', 'lvl_001', 'lvl_019']) {
  for (const bk of ['base', 'sa', 'cr_nl_v4', 'cs_v4_guided', 'cs_v4_guided_s1', 'cs_v4_cryptic']) {
    if (lid !== 'lvl_039' && bk === 'cs_v4_cryptic') continue;
    const stats = [];
    for (let s = 0; s < 24; s++) stats.push(runSim({ cms, levelObj: cms.levels[lid], seedNum: 700 + s * 31, variant: makeVariant(bk, lid) }).stats);
    const mv = stats.map((x) => x.lekMoves).sort((a, b) => a - b);
    const med = mv[12];
    bench[`${lid}__${bk}`] = {
      meanLekMoves: +(mv.reduce((a, b) => a + b, 0) / mv.length).toFixed(2),
      medianLekMoves: med, p90LekMoves: mv[21], minMoves: mv[0], maxMoves: mv[mv.length - 1],
      completionRate: +(stats.filter((x) => x.completed).length / 24).toFixed(3),
      frcGoalWinRate: +(stats.filter((x) => x.frcGoalWon).length / 24).toFixed(3),
      valveRedirects: stats.reduce((a, x) => a + x.valveCards, 0),
    };
    if (bk === 'base' || bk === 'cr_nl_v4') (benchMedians[lid] = benchMedians[lid] || {})[bk] = med;
  }
}

// Choose showcase seed per level minimizing squared distance to (median base moves, median CR moves)
const chosenSeeds = {};
for (const lid of ['lvl_039', 'lvl_001', 'lvl_019']) {
  const medB = benchMedians[lid].base, medC = benchMedians[lid].cr_nl_v4;
  let bestS = 100, bestD = Infinity;
  for (let seed = 100; seed < 160; seed++) {
    const b = runSim({ cms, levelObj: cms.levels[lid], seedNum: seed, variant: makeVariant('base', lid) }).stats.lekMoves;
    const c = runSim({ cms, levelObj: cms.levels[lid], seedNum: seed, variant: makeVariant('cr_nl_v4', lid) }).stats.lekMoves;
    const d = (b - medB) ** 2 + (c - medC) ** 2;
    if (d < bestD) { bestD = d; bestS = seed; }
  }
  chosenSeeds[lid] = { seed: bestS, medBase: medB, medCr: medC };
}
console.log('Chosen showcase seeds:', chosenSeeds);

const kindsByLevel = {
  lvl_039: ['base', 'sa', 'optA_mod', 'optB', 'cr_nl_v4', 'cr_nl_v4_verb', 'cs_v4_guided', 'cs_v4_cryptic'],
  lvl_001: ['base', 'sa', 'optA_mod', 'optB', 'cr_nl_v4', 'cr_nl_v4_verb', 'cs_v4_guided'],
  lvl_019: ['base', 'sa', 'optB', 'cr_nl_v4', 'cs_v4_guided'],
};
const sims = {};
for (const [lid, kinds] of Object.entries(kindsByLevel)) {
  for (const v of kinds) {
    const seed = chosenSeeds[lid].seed;
    const r = runSim({ cms, levelObj: cms.levels[lid], seedNum: seed, variant: makeVariant(v, lid) });
    sims[`${lid}__${v}`] = r;
    writeFileSync(join(LAB_OUT, 'transcripts', `v4_${lid}__${v}.md`), r.transcript);
  }
}

console.log('Judging v4 transcripts...');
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
  judgeUsd: [...jA, ...jB].reduce((acc, x) => acc + (x.j.usage?.cost || 0), 0),
};
cacheSet('matrix_summary_v4', summary);
writeFileSync(join(LAB_OUT, 'results', 'matrix_summary_v4.json'), JSON.stringify(summary, null, 2));

console.log('\n=== V4 SINGLES ===');
for (const s of summary.singles) {
  const b = s.sampleB ? ` | B:${s.sampleB.score}/cat${s.sampleB.catSum}` : '';
  console.log(s.key.padEnd(30), `A:${s.sampleA.score}/cat${s.sampleA.catSum}${b}`, 'moves', s.stats.lekMoves, 'qVer', s.sampleA.quoteVer, 'catsA:', JSON.stringify(s.sampleA.cats));
}
console.log('\n=== V4 BENCH ===');
for (const [k, b] of Object.entries(bench)) console.log(k.padEnd(30), JSON.stringify(b));
console.log('Total v4 time:', ((Date.now() - t0) / 1000).toFixed(1), 's; judge USD:', summary.judgeUsd.toFixed(4));
