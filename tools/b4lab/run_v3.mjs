import { writeFileSync } from 'fs';
import { join } from 'path';
import { LAB_OUT, mapLimit, cacheGet, cacheSet } from './common.mjs';
import { runSim } from './sim.mjs';
import { judgeTranscript } from './judge.mjs';
import {
  makeSimpleLekPlayer, buildSimpleActionsVariant, buildLocationTagsVariant,
  buildOptionATagMaps, buildOptBStandaloneV3, buildChainReactionV3,
  canonicalNonlocSlotTags, buildCrSkeleton,
} from './variants.mjs';
import { genSimpleObjectiveBatch } from './gen_content.mjs';
import { buildBridgeTripleBank } from './bridge_bank.mjs';
import { buildCallStackVariant } from './variants_cs.mjs';
import { prepareAll } from './prep_content.mjs';

const { cms, nonlocTags, anchorBank, levelsData } = await prepareAll();
const bridgeBank = await buildBridgeTripleBank(cms, anchorBank);
const tagMaps = buildOptionATagMaps(cms);

// Generate physical-causality simpleLine/outcome lines for each level's NL skeleton
const simpleLines = {};
for (const lid of ['lvl_039', 'lvl_001', 'lvl_019']) {
  const L = cms.levels[lid];
  const skel = buildCrSkeleton(L, cms, canonicalNonlocSlotTags(nonlocTags, L));
  const parts = await Promise.all([0, 8, 16].map((st) => genSimpleObjectiveBatch(L, cms, skel.slice(st, st + 8))));
  simpleLines[lid] = Object.assign({}, ...parts);
}

function makeVariant(kind, lid) {
  const L = cms.levels[lid];
  const D = levelsData[lid];
  switch (kind) {
    case 'base': return null;
    case 'sa': return buildSimpleActionsVariant({ saOutcomes: D.saOut });
    case 'optA_mod': return buildLocationTagsVariant({ cms, locationToAllowedTags: tagMaps.moderate });
    case 'optA_strict': return buildLocationTagsVariant({ cms, locationToAllowedTags: tagMaps.strict });
    case 'optB': return buildOptBStandaloneV3({ cms, nonlocTags, slotTags: canonicalNonlocSlotTags(nonlocTags, L), optBTurns: D.optB });
    case 'cr_nl_v3': return buildChainReactionV3({ cms, nonlocTags, slotTags: canonicalNonlocSlotTags(nonlocTags, L), simpleLinesBySlot: simpleLines[lid], anchorBank, bridgeBank, anchorStyle: 'natural', useSimpleLek: true, saOutcomes: D.saOut });
    case 'cr_nl_v3_verb': return buildChainReactionV3({ cms, nonlocTags, slotTags: canonicalNonlocSlotTags(nonlocTags, L), simpleLinesBySlot: simpleLines[lid], anchorBank, bridgeBank, anchorStyle: 'verbatim', useSimpleLek: true, saOutcomes: D.saOut });
    case 'cs_v3_guided': {
      const pack = D.cs['0_guided'];
      return buildCallStackVariant({ cms, design: pack.design, chainSpec: pack.spec, crBaseVariant: makeVariant('cr_nl_v3', lid), mode: 'guided' });
    }
    case 'cs_v3_guided_s1': {
      const pack = D.cs['1_guided'];
      return buildCallStackVariant({ cms, design: pack.design, chainSpec: pack.spec, crBaseVariant: makeVariant('cr_nl_v3', lid), mode: 'guided' });
    }
    case 'cs_v3_cryptic': {
      const pack = D.cs['0_cryptic'];
      return buildCallStackVariant({ cms, design: pack.design, chainSpec: pack.spec, crBaseVariant: makeVariant('cr_nl_v3', lid), mode: 'cryptic' });
    }
    default: throw new Error('unknown ' + kind);
  }
}

const levelSeeds = { lvl_039: 101, lvl_001: 118, lvl_019: 135 };
const plan = [
  ...['lvl_039', 'lvl_001', 'lvl_019'].flatMap((lid) => [
    { lid, v: 'base' }, { lid, v: 'sa' }, { lid, v: 'optA_mod' }, { lid, v: 'optB' }, { lid, v: 'cr_nl_v3' }, { lid, v: 'cs_v3_guided' },
  ].map((p) => ({ ...p, seed: levelSeeds[lid] }))),
  { lid: 'lvl_039', v: 'cr_nl_v3_verb', seed: 101 },
  { lid: 'lvl_001', v: 'cr_nl_v3_verb', seed: 118 },
  { lid: 'lvl_039', v: 'optA_strict', seed: 101 },
  { lid: 'lvl_039', v: 'cs_v3_cryptic', seed: 101 },
];

const sims = {};
for (const p of plan) {
  const k = `${p.lid}__${p.v}`;
  const r = runSim({ cms, levelObj: cms.levels[p.lid], seedNum: p.seed, variant: makeVariant(p.v, p.lid) });
  sims[k] = r;
  writeFileSync(join(LAB_OUT, 'transcripts', `v3_${k}.md`), r.transcript);
}

// Multi-seed action benchmarks
const bench = {};
for (const lid of ['lvl_039', 'lvl_001']) {
  for (const bk of ['base', 'sa', 'cr_nl_v3', 'cs_v3_guided', 'cs_v3_guided_s1', 'cs_v3_cryptic']) {
    if (lid !== 'lvl_039' && bk.startsWith('cs_')) continue;
    const stats = [];
    for (let s = 0; s < 24; s++) stats.push(runSim({ cms, levelObj: cms.levels[lid], seedNum: 700 + s * 31, variant: makeVariant(bk, lid) }).stats);
    const mv = stats.map((x) => x.lekMoves).sort((a, b) => a - b);
    bench[`${lid}__${bk}`] = {
      meanLekMoves: +(mv.reduce((a, b) => a + b, 0) / mv.length).toFixed(2),
      medianLekMoves: mv[12], minMoves: mv[0], maxMoves: mv[mv.length - 1],
      completionRate: +(stats.filter((x) => x.completed).length / 24).toFixed(3),
      frcGoalWinRate: +(stats.filter((x) => x.frcGoalWon).length / 24).toFixed(3),
      meanFrcTurns: +(stats.reduce((a, x) => a + x.frcTurns, 0) / 24).toFixed(2),
      valveRedirects: stats.reduce((a, x) => a + x.valveCards, 0),
    };
  }
}

// Rubric judges: sample A at temp 0.2 for all; sample B at temp 0.6 for lvl_039 variants
console.log('Judging v3 transcripts (2 samples on lvl_039)...');
const allKeys = Object.keys(sims);
const jA = await mapLimit(allKeys, 12, async (k) => ({ k, j: await judgeTranscript(sims[k].transcript, { mode: 'rubric', temp: 0.2 }) }));
const jMapA = Object.fromEntries(jA.map((x) => [x.k, x.j]));
const lvl39Keys = allKeys.filter((k) => k.startsWith('lvl_039__'));
const jB = await mapLimit(lvl39Keys, 10, async (k) => ({ k, j: await judgeTranscript(sims[k].transcript, { mode: 'rubric', temp: 0.6 }) }));
const jMapB = Object.fromEntries(jB.map((x) => [x.k, x.j]));

const summary = {
  bench,
  singles: allKeys.map((k) => ({
    key: k, stats: sims[k].stats,
    sampleA: { score: jMapA[k].coherence_score, cats: jMapA[k].categories, catSum: Object.values(jMapA[k].categories).reduce((a, b) => a + b, 0), overall: jMapA[k].overall_assessment, issues: jMapA[k].issues, strengths: jMapA[k].strengths, quoteVer: jMapA[k].verifiedQuoteRatio },
    sampleB: jMapB[k] ? { score: jMapB[k].coherence_score, cats: jMapB[k].categories, catSum: Object.values(jMapB[k].categories).reduce((a, b) => a + b, 0), quoteVer: jMapB[k].verifiedQuoteRatio } : null,
  })),
  costs: {
    judgeUsd: [...jA, ...jB].reduce((acc, x) => acc + (x.j.usage?.cost || 0), 0),
  },
};
cacheSet('matrix_summary_v3', summary);
writeFileSync(join(LAB_OUT, 'results', 'matrix_summary_v3.json'), JSON.stringify(summary, null, 2));

console.log('\n=== V3 SINGLES ===');
for (const s of summary.singles) {
  const b = s.sampleB ? ` | B score ${s.sampleB.score} catSum ${s.sampleB.catSum}` : '';
  console.log(s.key.padEnd(30), `A: score ${s.sampleA.score} catSum ${s.sampleA.catSum}${b}`, 'catsA:', JSON.stringify(s.sampleA.cats), 'moves', s.stats.lekMoves, 'valve', s.stats.valveCards, 'qVer', s.sampleA.quoteVer);
}
console.log('\n=== V3 BENCH ===');
for (const [k, b] of Object.entries(bench)) console.log(k.padEnd(30), JSON.stringify(b));
console.log('Judge USD cost:', summary.costs.judgeUsd.toFixed(4));
