import { writeFileSync, readFileSync } from 'fs';
import { join } from 'path';
import { loadCms, cacheGet, mapLimit, dsJson, LAB_OUT } from './common.mjs';
import { runSimAsync } from './sim_async.mjs';
import { judgeTranscript } from './judge.mjs';
import { canonicalNonlocSlotTags, cleanLevelFixtures, buildCrSkeleton } from './variants.mjs';
import { pickCallStackSpec } from './variants_cs.mjs';
import { genCallStackDesign, genSaOutcomes, genSimpleObjectiveV4, buildAnchorBank } from './gen_content.mjs';
import { buildLevelBridgeBank } from './gen_level_bridges.mjs';
import { makeCsV2, makeBaselineLlmVariant, visibleView } from './cs_v2.mjs';
import { predictChain } from './llm_player.mjs';
import { getItemLocations } from '../../src/controller/controller.js';

const cms = loadCms();
const nonlocTags = cacheGet('nonloc_tags_v2');
const anchorBank = await buildAnchorBank(cms);
const lids = ['lvl_039', 'lvl_001', 'lvl_019'];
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
  let sigUses = ((L.charInventory || {})[L.frc] || []).filter((o) => !excl.has(o) && !(L.objects[o] || {}).penalty);
  if (!sigUses.length) sigUses = Object.keys(L.objects).filter((o) => !excl.has(o) && !(L.objects[o] || {}).penalty).slice(0, 2);
  const targetsPool = [...(cleanL.containers || []).map((c) => ({ type: 'container', id: c.id })), ...(cleanL.cast || []).filter((c) => c !== L.frc).map((id) => ({ type: 'character', id }))];
  const csFrcItems = slotTagsNL.map((_, i) => {
    const uses = sigUses[i % sigUses.length], tgt = targetsPool[i % targetsPool.length];
    return { slot: i, uses, target: tgt, usesName: (cleanL.objects[uses] || {}).name || uses, targetName: tgt.type === 'character' ? cms.characters[tgt.id].name : cleanL.containers.find((c) => c.id === tgt.id).name };
  });
  const frcObjLines = Object.assign({}, ...(await Promise.all([0, 8, 16].map((st) => genSimpleObjectiveV4(cleanL, cms, csFrcItems.slice(st, st + 8))))));
  const { data: pwin } = await dsJson({
    system: 'Write short spoken lines for a character who has JUST WON their own personal goal mid-scene and received a specific reward. Rules: content now, protecting/showing/talking about prize or cooperating around Lek; never chase primary object again; never claim to hand reward away. 1 short sentence (10–20 words), first person, no character names inside lines. Return JSON {"lines":["..."]}.',
    user: `Character: ${cms.characters[L.frc].name}. Reward they won: "${spec.frcRewardName}".`,
    maxTokens: 800, temperature: 0.6,
  });
  prep[lid] = { spec, dGuided, dCryptic, bridgeBank, saOut, slotTagsNL, frcObjLines, postWin: pwin.lines || [] };
}
console.log('Prep done');

function getVariant(v, lid) {
  if (v === 'base') return makeBaselineLlmVariant();
  if (v === 'base_smartclue') return makeBaselineLlmVariant({ smartClue: true });
  const p = prep[lid];
  return makeCsV2({
    cms, nonlocTags, slotTags: p.slotTagsNL,
    design: v === 'cs_guided' ? p.dGuided : p.dCryptic,
    chainSpec: p.spec, frcObjLines: p.frcObjLines, frcPostWinLines: p.postWin,
    bridgeBank: p.bridgeBank, anchorBank, saOutcomes: p.saOut,
  });
}

// Upfront chain predictability probe (12 independent guesses per level/CS variant from visible info only, no clues)
const upfront = {};
for (const lid of lids) {
  const L0 = cms.levels[lid];
  for (const v of ['cs_guided', 'cs_cryptic']) {
    const variant = getVariant(v, lid);
    const Lmod = variant.level ? variant.level(structuredClone(L0)) : Lmod0(L0);
    function Lmod0(x){return x;}
    // Build synthetic state with initial item locations to use visibleView
    const loc = {};
    for (const [o] of Object.entries(Lmod.objects)) loc[o] = 'char_lek';
    // derive from level placements via getItemLocations on a minimal state using real engine init is complex; use sim start instead
  }
}

// Use real sim start state via runSimAsync first-step? Simpler: extract from a 0-move run (maxLekMoves: 0) finalState & level object
for (const lid of lids) {
  const baseSim = await runSimAsync({ cms, levelObj: cms.levels[lid], seedNum: 999, variant: makeCsV2({ cms, nonlocTags, slotTags: prep[lid].slotTagsNL, design: prep[lid].dGuided, chainSpec: prep[lid].spec, frcObjLines: prep[lid].frcObjLines, frcPostWinLines: prep[lid].postWin, bridgeBank: prep[lid].bridgeBank, anchorBank, saOutcomes: prep[lid].saOut }), maxLekMoves: 0 });
  for (const v of ['cs_guided', 'cs_cryptic']) {
    const variant = getVariant(v, lid);
    const Lm = variant.level(cms.levels[lid]);
    // Reconstruct initial locations from Lm placements via runSimAsync initial state: use lvlItemLocations from baseSim if matching Lm
    const st = { ...baseSim.finalState, lvlItemLocations: undefined };
    // Compute initial locations from Lm charInventory/containers/lekInventory:
    const initLoc = {};
    for (const o of (Lm.lekInventory || [])) initLoc[o] = 'char_lek';
    for (const [cid, arr] of Object.entries(Lm.charInventory || {})) for (const o of arr) initLoc[o] = cid;
    for (const c of (Lm.containers || [])) for (const o of (c.objectIds || [])) initLoc[o] = c.id;
    st.lvlItemLocations = initLoc;
    st.lvlInventory = (Lm.lekInventory || []).slice();
    st.lvlQuestStage = 0; st.lvlQuestClues = []; st.csRevMid = false; st.csRevInner = false; st.csFrcWon = false; st._tried = [];
    const view = visibleView(st, cms, Lm, { cs: true, outerLabel: v==='cs_guided'?prep[lid].dGuided.outerObjectiveLabel:prep[lid].dCryptic.outerObjectiveLabel, subLabel: '[hidden]', innerLabel: '[hidden]' });
    const spec = prep[lid].spec;
    const samples = await Promise.all(Array.from({ length: 12 }, () => predictChain(view, {
      outer: v === 'cs_guided' ? prep[lid].dGuided.outerObjectiveLabel : prep[lid].dCryptic.outerObjectiveLabel,
      finalTargetName: cms.characters[spec.finalTarget]?.name || spec.finalTarget,
      note: 'Sub-goals are hidden until you probe blockers. Predict from opening dialogue and item functions.'
    })));
    const objByName = (nm) => Object.keys(Lm.objects).find((k) => Lm.objects[k].name === nm || nm?.includes(Lm.objects[k].name?.replace(/^the /,'')) || Lm.objects[k].name?.includes(nm));
    const hit0i = samples.filter((s) => s?.link0?.itemId === spec.pocketItem).length;
    const hit0t = samples.filter((s) => s?.link0?.sceneId === spec.holder2).length;
    const hit0both = samples.filter((s) => s?.link0?.itemId === spec.pocketItem && s?.link0?.sceneId === spec.holder2).length;
    const hit1t = samples.filter((s) => s?.link1TargetId === spec.holder1 || s?.link1TargetId === cms.levels[lid].frc).length;
    const hit2t = samples.filter((s) => s?.link2TargetId === spec.finalTarget).length;
    upfront[`${lid}__${v}`] = { n: samples.length, hit0Item: hit0i / 12, hit0Target: hit0t / 12, hit0Both: hit0both / 12, hit1Target: hit1t / 12, hit2Target: hit2t / 12 };
  }
}
console.log('UPFRONT', JSON.stringify(upfront));

const variants = ['base', 'base_smartclue', 'cs_guided', 'cs_cryptic'];
const jobs = [];
for (const lid of lids) for (const v of variants) {
  for (let s = 0; s < 16; s++) jobs.push({ lid, v, seed: 300 + s * 19 });
}
console.log('Running', jobs.length, 'LLM-player playthroughs at concurrency 24...');
const t0 = Date.now();
let doneCount = 0;
const results = await mapLimit(jobs, 24, async (j) => {
  const r = await runSimAsync({ cms, levelObj: cms.levels[j.lid], seedNum: j.seed, variant: getVariant(j.v, j.lid), maxLekMoves: 30 });
  doneCount++;
  if (doneCount % 16 === 0) console.log(`progress ${doneCount}/${jobs.length} elapsed ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  const key = `${j.lid}__${j.v}__s${j.seed}`;
  writeFileSync(join(LAB_OUT, 'transcripts', `llmv2_${key}.md`), r.debugText);
  writeFileSync(join(LAB_OUT, 'transcripts', `llmv2_judge_${key}.md`), r.judgeText);
  return { ...j, key, stats: r.stats, finalStage: r.finalState.lvlQuestStage || 0, frcGoalWonState: !!r.finalState.csFrcWon, completed: r.stats.completed };
});

const variantsAll = variants;
const summarize = (rs) => {
  const mean = (f) => +(rs.reduce((a, r) => a + f(r), 0) / rs.length).toFixed(2);
  const mv = rs.map((r) => r.stats.lekMoves).sort((a, b) => a - b);
  return {
    n: rs.length,
    meanLekMoves: mean((r) => r.stats.lekMoves),
    medianLekMoves: mv[Math.floor(mv.length / 2)],
    p90LekMoves: mv[Math.floor(mv.length * 0.9)],
    completionRate: mean((r) => r.completed ? 1 : 0),
    meanWrongPairGuesses: mean((r) => r.stats.wrongPairGuesses),
    meanCluesEarned: mean((r) => r.stats.cluesEarned),
    meanFirstPairClears: mean((r) => r.stats.firstTryClears),
    meanSkillFails: mean((r) => r.stats.skillFails),
    frcFirstGoalWinRate: mean((r) => r.stats.frcGoalWon ? 1 : 0),
    stageStats: [0, 1, 2].map((i) => ({
      clears: mean((r) => r.stats.byStage?.[i]?.clears || 0),
      firstPair: mean((r) => r.stats.byStage?.[i]?.firstPair || 0),
      wrong: mean((r) => r.stats.byStage?.[i]?.wrong || 0),
      fails: mean((r) => r.stats.byStage?.[i]?.fails || 0),
    })),
    completedSubsetMeanMoves: (() => { const c = rs.filter((r) => r.completed); return c.length ? +(c.reduce((a, r) => a + r.stats.lekMoves, 0) / c.length).toFixed(2) : null; })(),
  };
};
const agg = {};
for (const lid of lids) for (const v of variantsAll) agg[`${lid}__${v}`] = summarize(results.filter((r) => r.lid === lid && r.v === v));
const overall = {};
for (const v of variantsAll) overall[v] = summarize(results.filter((r) => r.v === v));

// Judge 2 CS completed transcripts with FRC win (judge copy omits tag chip)
const judged = {};
const csWins = results.filter((r) => (r.v === 'cs_cryptic' || r.v === 'cs_guided') && r.completed && r.frcGoalWonState);
for (const sp of csWins.slice(0, 2)) {
  const jt = readFileSync(join(LAB_OUT, 'transcripts', `llmv2_judge_${sp.key}.md`), 'utf8');
  const j = await judgeTranscript(jt, { mode: 'rubric', temp: 0.2, cacheKey: 'llmv2_judge_' + sp.key });
  judged[sp.key] = { score: j.coherence_score, verdict: j.verdict, cats: j.categories, overall: j.overall_assessment };
}

const out = { upfront, overall, agg, judged, runs: results };
writeFileSync(join(LAB_OUT, 'results', 'llm_player_results_v2.json'), JSON.stringify(out, null, 2));
console.log('UPFRONT:', JSON.stringify(upfront));
console.log('OVERALL:', JSON.stringify(overall, null, 2));
for (const [k, a] of Object.entries(agg)) console.log(k, JSON.stringify(a));
console.log('JUDGED:', JSON.stringify(judged));
console.log('Total v2 time:', ((Date.now() - t0) / 1000).toFixed(0), 's');
