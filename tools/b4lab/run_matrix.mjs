import { writeFileSync } from 'fs';
import { join } from 'path';
import { LAB_OUT, mapLimit, cacheSet } from './common.mjs';
import { runSim } from './sim.mjs';
import { judgeTranscript, judgePair } from './judge.mjs';
import {
  makeSimpleLekPlayer,
  buildChainReactionVariant,
  buildLocationTagsVariant,
  buildOptionATagMaps,
  buildOptBStandaloneVariant,
  buildSimpleActionsVariant,
  canonicalNonlocSlotTags,
} from './variants.mjs';
import { buildCallStackVariant } from './variants_cs.mjs';
import { prepareAll } from './prep_content.mjs';

const { cms, nonlocTags, anchorBank, levelsData } = await prepareAll();
const tagMaps = buildOptionATagMaps(cms);

// Tag compatibility check
console.log('Option A neutral tags count:', tagMaps.neutralIds.length);
console.log('Option A moderate tag counts per place:', Object.fromEntries(Object.entries(tagMaps.moderate).map(([k, v]) => [k, v.length])));
console.log('Option A strict tag counts per place:', Object.fromEntries(Object.entries(tagMaps.strict).map(([k, v]) => [k, v.length])));

function makeVariant(kind, lid) {
  const L = cms.levels[lid];
  const D = levelsData[lid];
  switch (kind) {
    case 'base': return null;
    case 'sa': return buildSimpleActionsVariant({ saOutcomes: D.saOut });
    case 'optA_mod': return buildLocationTagsVariant({ cms, locationToAllowedTags: tagMaps.moderate });
    case 'optA_strict': return buildLocationTagsVariant({ cms, locationToAllowedTags: tagMaps.strict });
    case 'optB': return buildOptBStandaloneVariant({ cms, nonlocTags, slotTags: canonicalNonlocSlotTags(nonlocTags, L), optBTurns: D.optB });
    case 'cr_orig': return buildChainReactionVariant({ cms, nonlocTags, slotTags: L.turns.map((t) => t.tag), crContentBySlot: D.crOrig, tagMode: 'orig', anchorBank, anchorStyle: 'natural', useSimpleLek: true, saOutcomes: D.saOut });
    case 'cr_nl_nat': return buildChainReactionVariant({ cms, nonlocTags, slotTags: canonicalNonlocSlotTags(nonlocTags, L), crContentBySlot: D.crNL, tagMode: 'nonloc', anchorBank, anchorStyle: 'natural', useSimpleLek: true, saOutcomes: D.saOut });
    case 'cr_nl_verb': return buildChainReactionVariant({ cms, nonlocTags, slotTags: canonicalNonlocSlotTags(nonlocTags, L), crContentBySlot: D.crNL, tagMode: 'nonloc', anchorBank, anchorStyle: 'verbatim', useSimpleLek: true, saOutcomes: D.saOut });
    case 'cs_guided': {
      const pack = D.cs['0_guided'];
      const baseCr = makeVariant('cr_nl_nat', lid);
      return buildCallStackVariant({ cms, design: pack.design, chainSpec: pack.spec, crBaseVariant: baseCr, mode: 'guided' });
    }
    case 'cs_guided_s1': {
      const pack = D.cs['1_guided'];
      const baseCr = makeVariant('cr_nl_nat', lid);
      return buildCallStackVariant({ cms, design: pack.design, chainSpec: pack.spec, crBaseVariant: baseCr, mode: 'guided' });
    }
    case 'cs_cryptic': {
      const pack = D.cs['0_cryptic'];
      const baseCr = makeVariant('cr_nl_nat', lid);
      return buildCallStackVariant({ cms, design: pack.design, chainSpec: pack.spec, crBaseVariant: baseCr, mode: 'cryptic' });
    }
    default: throw new Error('unknown variant ' + kind);
  }
}

// Fixed seeds per level for paired runs
const levelSeeds = { lvl_039: 101, lvl_001: 118, lvl_019: 135 };
const plan = [
  // main 3 levels
  ...['lvl_039', 'lvl_001', 'lvl_019'].flatMap((lid) => [
    { lid, v: 'base', seed: levelSeeds[lid] },
    { lid, v: 'sa', seed: levelSeeds[lid] },
    { lid, v: 'optA_mod', seed: levelSeeds[lid] },
    { lid, v: 'optB', seed: levelSeeds[lid] },
    { lid, v: 'cr_nl_nat', seed: levelSeeds[lid] },
    { lid, v: 'cs_guided', seed: levelSeeds[lid] },
  ]),
  // extra variants on lvl_039 & lvl_001
  { lid: 'lvl_039', v: 'cr_orig', seed: levelSeeds.lvl_039 },
  { lid: 'lvl_039', v: 'cr_nl_verb', seed: levelSeeds.lvl_039 },
  { lid: 'lvl_039', v: 'cs_cryptic', seed: levelSeeds.lvl_039 },
  { lid: 'lvl_039', v: 'optA_strict', seed: levelSeeds.lvl_039 },
  { lid: 'lvl_001', v: 'cr_orig', seed: levelSeeds.lvl_001 },
  { lid: 'lvl_001', v: 'cr_nl_verb', seed: levelSeeds.lvl_001 },
  { lid: 'lvl_001', v: 'optA_strict', seed: levelSeeds.lvl_001 },
];

console.log('Running', plan.length, 'simulations locally...');
const simResults = {};
for (const p of plan) {
  const key = `${p.lid}__${p.v}`;
  const r = runSim({ cms, levelObj: cms.levels[p.lid], seedNum: p.seed, variant: makeVariant(p.v, p.lid) });
  simResults[key] = r;
  const fname = `${p.lid}__${p.v}.md`;
  writeFileSync(join(LAB_OUT, 'transcripts', fname), r.transcript);
  p.file = fname;
}

// Action count benchmarks over 24 seeds (pure local)
console.log('Running multi-seed action-count benchmarks...');
const benchKinds = ['base', 'sa', 'cr_nl_nat', 'cs_guided', 'cs_guided_s1', 'cs_cryptic'];
const bench = {};
for (const lid of ['lvl_039', 'lvl_001']) {
  for (const bk of benchKinds) {
    if ((bk === 'cs_cryptic' || bk === 'cs_guided_s1') && lid !== 'lvl_039') continue;
    const runs = [];
    for (let s = 0; s < 24; s++) {
      const r = runSim({ cms, levelObj: cms.levels[lid], seedNum: 500 + s * 13, variant: makeVariant(bk, lid) });
      runs.push(r.stats);
    }
    const moves = runs.map((x) => x.lekMoves).sort((a, b) => a - b);
    const mean = moves.reduce((a, b) => a + b, 0) / moves.length;
    bench[`${lid}__${bk}`] = {
      meanLekMoves: +mean.toFixed(2),
      medianLekMoves: moves[Math.floor(moves.length / 2)],
      minMoves: moves[0], maxMoves: moves[moves.length - 1],
      completionRate: +(runs.filter((x) => x.completed).length / runs.length).toFixed(3),
      frcGoalRate: +(runs.filter((x) => x.frcGoalWon).length / runs.length).toFixed(3),
      meanFrcTurns: +(runs.reduce((a, x) => a + x.frcTurns, 0) / runs.length).toFixed(2),
      meanValveRedirects: +(runs.reduce((a, x) => a + x.valveCards, 0) / runs.length).toFixed(2),
      meanRepeatedFrcTurns: +(runs.reduce((a, x) => a + x.repeatedTurnIds, 0) / runs.length).toFixed(2),
    };
  }
}
console.log('BENCH:', JSON.stringify(bench, null, 1));

// Judge all unique transcripts (rubric)
console.log('Judging all transcripts with rubric...');
const allKeys = Object.keys(simResults);
const judged = await mapLimit(allKeys, 12, async (k) => {
  const j = await judgeTranscript(simResults[k].transcript, { mode: 'rubric' });
  return { k, j };
});
const rubricByKey = Object.fromEntries(judged.map(({ k, j }) => [k, j]));

// Pairwise blind comparisons (swap alternating to cancel order bias)
const pairs = [
  ['lvl_039', 'base', 'sa'], ['lvl_001', 'base', 'sa'], ['lvl_019', 'base', 'sa'],
  ['lvl_039', 'base', 'optA_mod'], ['lvl_001', 'base', 'optA_mod'], ['lvl_019', 'base', 'optA_mod'],
  ['lvl_039', 'base', 'optB'], ['lvl_001', 'base', 'optB'], ['lvl_019', 'base', 'optB'],
  ['lvl_039', 'optA_mod', 'optB'], ['lvl_001', 'optA_mod', 'optB'], ['lvl_019', 'optA_mod', 'optB'],
  ['lvl_039', 'base', 'cr_nl_nat'], ['lvl_001', 'base', 'cr_nl_nat'], ['lvl_019', 'base', 'cr_nl_nat'],
  ['lvl_039', 'cr_orig', 'cr_nl_nat'], ['lvl_001', 'cr_orig', 'cr_nl_nat'],
  ['lvl_039', 'cr_nl_nat', 'cr_nl_verb'], ['lvl_001', 'cr_nl_nat', 'cr_nl_verb'],
  ['lvl_039', 'optA_mod', 'optA_strict'],
  ['lvl_039', 'base', 'cs_guided'], ['lvl_001', 'base', 'cs_guided'], ['lvl_019', 'base', 'cs_guided'],
  ['lvl_039', 'cr_nl_nat', 'cs_guided'], ['lvl_039', 'cr_nl_nat', 'cs_cryptic'], ['lvl_039', 'cs_guided', 'cs_cryptic'],
];
console.log('Running', pairs.length, 'pairwise blind judges...');
const pairResults = await mapLimit(pairs, 10, async (p, idx) => {
  const [lid, a, b] = p;
  const ta = simResults[`${lid}__${a}`].transcript;
  const tb = simResults[`${lid}__${b}`].transcript;
  const r = await judgePair(ta, tb, { labelTag: `v2p${idx}` });
  return { lid, a, b, winnerVariant: r.winnerVariant, raw: r };
});

const summary = {
  bench,
  singles: allKeys.map((k) => ({
    key: k,
    stats: simResults[k].stats,
    score: rubricByKey[k].coherence_score,
    verdict: rubricByKey[k].verdict,
    categories: rubricByKey[k].categories,
    verifiedQuoteRatio: rubricByKey[k].verifiedQuoteRatio,
    issues: rubricByKey[k].issues,
    strengths: rubricByKey[k].strengths,
    overall: rubricByKey[k].overall_assessment,
  })),
  pairs: pairResults,
};
cacheSet('matrix_summary_v1', summary);
writeFileSync(join(LAB_OUT, 'results', 'matrix_summary_v1.json'), JSON.stringify(summary, null, 2));

console.log('\n=== SINGLES SUMMARY ===');
for (const s of summary.singles) {
  console.log(s.key.padEnd(28), 'score:', String(s.score).padEnd(3), 'catSum:', Object.values(s.categories).reduce((a, b) => a + b, 0), 'cats:', JSON.stringify(s.categories), 'moves:', s.stats.lekMoves, 'done:', s.stats.completed, 'valve:', s.stats.valveCards);
}
console.log('\n=== PAIRS SUMMARY (winner A = first listed, B = second listed) ===');
for (const p of pairResults) console.log(`${p.lid}  ${p.a} vs ${p.b}  -> winner: ${p.winnerVariant} (orders ${p.raw.order1.winner}/${p.raw.order2.winner})  why: ${p.raw.order1.why.slice(0, 220)}`);
console.log('DONE. Total USD cost (rough):', Object.values(rubricByKey).reduce((acc, j) => acc + (j.usage?.cost || 0), 0).toFixed(4));
