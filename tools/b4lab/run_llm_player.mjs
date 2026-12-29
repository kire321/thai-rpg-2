import { writeFileSync } from 'fs';
import { join } from 'path';
import { loadCms, cacheGet, cacheSet, mapLimit, dsJson, LAB_OUT } from './common.mjs';
import { runSimAsync } from './sim_async.mjs';
import { judgeTranscript } from './judge.mjs';
import { canonicalNonlocSlotTags, cleanLevelFixtures, buildCrSkeleton, makeSimpleLekPlayer } from './variants.mjs';
import { pickCallStackSpec } from './variants_cs.mjs';
import { genCallStackDesign, genSaOutcomes, genSimpleObjectiveV4, buildAnchorBank } from './gen_content.mjs';
import { buildLevelBridgeBank } from './gen_level_bridges.mjs';
import { makeCsV2, makeBaselineLlmVariant } from './cs_v2.mjs';

const cms = loadCms();
const nonlocTags = cacheGet('nonloc_tags_v2');
const anchorBank = await buildAnchorBank(cms);

const lids = ['lvl_039', 'lvl_001', 'lvl_019'];
// Prepare per-level content (mostly cache hits)
const prep = {};
for (const lid of lids) {
  const L = cms.levels[lid];
  const cleanL = cleanLevelFixtures(L, cms);
  const spec = pickCallStackSpec(L, cms, 0);
  const dGuided = await genCallStackDesign(L, cms, spec, 'guided');
  const dCryptic = await genCallStackDesign(L, cms, spec, 'cryptic');
  const bridgeBank = await buildLevelBridgeBank(L, cms, anchorBank);
  const saOut = await genSaOutcomes(L, cms, (x) => cleanLevelFixtures(x, cms));
  const slotTagsNL = canonicalNonlocSlotTags(nonlocTags, L);
  const excl = new Set([spec.primaryObj, spec.prelimObj]);
  const skelNL = buildCrSkeleton(cleanL, cms, slotTagsNL, excl);
  // Note: makeCsV2 internal level builds its own turns with uses=sigUses and targetsPool — align frcObjLines with THAT exact mapping!
  let sigUses = ((L.charInventory || {})[L.frc] || []).filter((o) => !excl.has(o) && !(L.objects[o] || {}).penalty);
  if (!sigUses.length) sigUses = Object.keys(L.objects).filter((o) => !excl.has(o) && !(L.objects[o] || {}).penalty).slice(0, 2);
  const targetsPool = [...(cleanL.containers || []).map((c) => ({ type: 'container', id: c.id })), ...(cleanL.cast || []).filter((c) => c !== L.frc).map((id) => ({ type: 'character', id }))];
  const csFrcItems = slotTagsNL.map((_, i) => {
    const uses = sigUses[i % sigUses.length], tgt = targetsPool[i % targetsPool.length];
    return { slot: i, uses, target: tgt, usesName: (cleanL.objects[uses] || {}).name || uses, targetName: tgt.type === 'character' ? cms.characters[tgt.id].name : cleanL.containers.find((c) => c.id === tgt.id).name };
  });
  const frcObjLines = Object.assign({}, ...(await Promise.all([0, 8, 16].map((st) => genSimpleObjectiveV4(cleanL, cms, csFrcItems.slice(st, st + 8))))));
  const { data: pwin } = await dsJson({
    system: 'Write short spoken lines for a character who has JUST WON their own personal goal mid-scene and received a specific reward. Rules: they are content now, protecting/showing/talking about their prize or cooperating around Lek; they NEVER chase the primary object again. 1 short sentence (10–20 words) each, first-person spoken by the character, never imperative, no venue names other than their own room, no character names inside lines, never claim to hand the reward away (they keep it!). Pronouns: Note/Bank/Ko Naing/Lek = he/him; Kwang/Je Fah/Mae Tim = she/her. Return JSON {"lines":["..."]}.',
    user: `Character: ${cms.characters[L.frc].name}. Reward they just won (theirs to keep all level): "${spec.frcRewardName}". Earlier want/reading: "${L.frcGoal?.objective || ''}". Write 6 varied lines spoken by them over the next several turns after their win.`,
    maxTokens: 800, temperature: 0.6,
  });
  prep[lid] = { spec, dGuided, dCryptic, bridgeBank, saOut, slotTagsNL, frcObjLines, postWin: pwin.lines || [] };
}
console.log('Prep done');

function getVariant(v, lid) {
  if (v === 'base') return makeBaselineLlmVariant();
  const p = prep[lid];
  return makeCsV2({
    cms, nonlocTags, slotTags: p.slotTagsNL,
    design: v === 'cs_guided' ? p.dGuided : p.dCryptic,
    chainSpec: p.spec, frcObjLines: p.frcObjLines, frcPostWinLines: p.postWin,
    bridgeBank: p.bridgeBank, anchorBank, saOutcomes: p.saOut,
  });
}

const jobs = [];
for (const lid of lids) for (const v of ['base', 'cs_guided', 'cs_cryptic']) {
  for (let s = 0; s < 10; s++) jobs.push({ lid, v, seed: 300 + s * 19 });
}

console.log('Running', jobs.length, 'LLM-player playthroughs at concurrency 24...');
const t0 = Date.now();
let doneCount = 0;
const results = await mapLimit(jobs, 24, async (j) => {
  const r = await runSimAsync({ cms, levelObj: cms.levels[j.lid], seedNum: j.seed, variant: getVariant(j.v, j.lid), maxLekMoves: 30 });
  doneCount++;
  if (doneCount % 10 === 0) console.log(`progress ${doneCount}/${jobs.length} elapsed ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  const key = `${j.lid}__${j.v}__s${j.seed}`;
  writeFileSync(join(LAB_OUT, 'transcripts', `llm_${key}.md`), r.debugText);
  writeFileSync(join(LAB_OUT, 'transcripts', `llm_judge_${key}.md`), r.judgeText);
  return { ...j, key, stats: r.stats, finalStage: r.finalState.lvlQuestStage || 0, wrongBeforeClears: null, llmSample: r.llmLog.slice(0, 4) };
});

// Aggregate stats per (lid, v)
const agg = {};
for (const lid of lids) {
  for (const v of ['base', 'cs_guided', 'cs_cryptic']) {
    const rs = results.filter((r) => r.lid === lid && r.v === v);
    const mv = rs.map((r) => r.stats.lekMoves).sort((a, b) => a - b);
    const mean = (f) => +(rs.reduce((a, r) => a + f(r), 0) / rs.length).toFixed(2);
    agg[`${lid}__${v}`] = {
      n: rs.length,
      meanLekMoves: mean((r) => r.stats.lekMoves),
      medianLekMoves: mv[Math.floor(mv.length / 2)],
      completionRate: mean((r) => r.stats.completed ? 1 : 0),
      meanWrongPairGuesses: mean((r) => r.stats.wrongPairGuesses),
      meanCluesEarned: mean((r) => r.stats.cluesEarned),
      meanFirstTryClears: mean((r) => r.stats.firstTryClears),
      meanSkillFails: mean((r) => r.stats.skillFails),
      frcFirstGoalWinRate: mean((r) => r.stats.frcGoalWon ? 1 : 0),
      valveCardsTotal: rs.reduce((a, r) => a + r.stats.valveCards, 0),
    };
  }
}
// Overall across 3 levels
const overall = {};
for (const v of ['base', 'cs_guided', 'cs_cryptic']) {
  const rs = results.filter((r) => r.v === v);
  const mean = (f) => +(rs.reduce((a, r) => a + f(r), 0) / rs.length).toFixed(2);
  overall[v] = {
    n: rs.length,
    meanLekMoves: mean((r) => r.stats.lekMoves),
    completionRate: mean((r) => r.stats.completed ? 1 : 0),
    meanWrongPairGuesses: mean((r) => r.stats.wrongPairGuesses),
    meanCluesEarned: mean((r) => r.stats.cluesEarned),
    meanFirstTryClears: mean((r) => r.stats.firstTryClears),
    meanSkillFails: mean((r) => r.stats.skillFails),
    frcFirstGoalWinRate: mean((r) => r.stats.frcGoalWon ? 1 : 0),
  };
}

// Judge 3 representative completed transcripts (prefer cs with FRC goal won, plus baseline)
const samplePicks = [];
const baseSample = results.find((r) => r.lid === 'lvl_039' && r.v === 'base' && r.stats.completed) || results.find((r) => r.v === 'base' && r.stats.completed);
const csFrcWin = results.find((r) => r.lid === 'lvl_039' && r.v === 'cs_cryptic' && r.stats.completed && r.stats.frcGoalWon) || results.find((r) => r.v === 'cs_cryptic' && r.stats.completed && r.stats.frcGoalWon) || results.find((r) => r.v === 'cs_cryptic' && r.stats.completed);
const csGuideS = results.find((r) => r.lid === 'lvl_039' && r.v === 'cs_guided' && r.stats.completed);
if (baseSample) samplePicks.push(baseSample);
if (csGuideS) samplePicks.push(csGuideS);
if (csFrcWin) samplePicks.push(csFrcWin);
const judged = {};
for (const sp of samplePicks) {
  const { readFileSync } = await import('fs');
  const jt = readFileSync(join(LAB_OUT, 'transcripts', `llm_judge_${sp.key}.md`), 'utf8');
  const j = await judgeTranscript(jt, { mode: 'rubric', temp: 0.2, cacheKey: 'llm_judge_' + sp.key + '_v1' });
  judged[sp.key] = { score: j.coherence_score, verdict: j.verdict, cats: j.categories, overall: j.overall_assessment, issues: j.issues.slice(0, 8), key: sp.key };
}

const out = { overall, agg, judged, runs: results };
cacheSet('llm_player_results_v1', out);
writeFileSync(join(LAB_OUT, 'results', 'llm_player_results_v1.json'), JSON.stringify(out, null, 2));
console.log('OVERALL:', JSON.stringify(overall, null, 2));
for (const [k, a] of Object.entries(agg)) console.log(k, JSON.stringify(a));
console.log('JUDGED:', JSON.stringify(judged, null, 2).slice(0, 3500));
console.log('Total LLM-player time:', ((Date.now() - t0) / 1000).toFixed(0), 's');
