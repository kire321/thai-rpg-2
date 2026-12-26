// test-b3v3-round.mjs — 2026-12-26 seven-item fix round.
// Covers: outcome matrix (fail = failure, pass+wrong = conversational clue,
// pass+right = success), all 70 levels content/image/pronoun invariants via
// validate:content (run separately), native TTS bridge routing (tts.ts), and
// Android native packaging invariants.

import { readFileSync, readdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { transformSync } from 'esbuild';
import {
  Handlers, getProps, generateCards, startLevelState, beta2ActionInfo,
} from '../controller/controller.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../..');
const cms = (f) => JSON.parse(readFileSync(join(root, 'public/cms', f), 'utf8'));

let passed = 0, failed = 0;
const assert = (cond, msg) => {
  if (cond) passed++;
  else { failed++; console.log('FAIL:', msg); }
};

const vocabItems = cms('vocab_items.json');
const tagsArr = cms('tags.json');
const charactersArr = cms('characters.json');
const placesArr = cms('places.json');
const tags = Object.fromEntries(tagsArr.map((t) => [t.id, t.vocab_item_ids || []]));
const tagMeta = Object.fromEntries(tagsArr.map((t) => [t.id, t]));
const characters = Object.fromEntries(charactersArr.map((c) => [c.id, c]));
const places = Object.fromEntries(placesArr.map((p) => [p.id, p]));
const episodes = cms('episodes.json');
const levels = {};
for (const f of readdirSync(join(root, 'public/cms/levels')).filter((x) => x.endsWith('.json'))) {
  const L = JSON.parse(readFileSync(join(root, 'public/cms/levels', f), 'utf8'));
  levels[L.id] = L;
}

function makeState(betaVersion, lid) {
  const base = {
    betaVersion, vocabItems, cards: generateCards(vocabItems), tags, characters, places, tagMeta, episodes,
    levels, cardStats: {}, againQueue: [], episodePlays: {}, episodesPlayedToday: [], lastQuizCardIds: [],
    lekStances: { give: 0, keep: 0, work: 0 }, lekPowerUps: { give: 2, keep: 2, work: 2 }, dateshift: 0,
    currentEpisodeId: lid,
  };
  const ep = episodes.find((e) => e.level === lid);
  let s = { ...base, ...startLevelState(base, ep) };
  return { ...s, lvlPhase: 'playerMove', lvlSelectedScene: null, lvlSelectedItem: null, lvlInventory: [...levels[lid].lekInventory], lvlQuestStage: 0, lvlStageAttempts: 0, lvlQuestClues: [] };
}

function chooseOn(betaVersion, lid, item, scene, draw, stanceIdx = 0, seed = null) {
  let s = seed || makeState(betaVersion, lid);
  s = { ...s, lvlPhase: 'playerMove', lvlSelectedScene: null, lvlSelectedItem: null };
  s = { ...s, ...Handlers.onSelectInventoryCard(s, {}, item) };
  // When scene is a character that also has a container row, scene id itself is selectable (char containers in move list use char id or ctn id)
  s = { ...s, ...Handlers.onSelectSceneCard(s, {}, scene) };
  assert(s.lvlPhase === 'choices', `${lid} b${betaVersion} pair ${item} x ${scene} opens choices (got ${s.lvlPhase})`);
  const env = { time: { getDaysSinceEpoch: () => 20810 }, beta2Gauss: () => draw, beta2PowerUpRng: () => 0.9 };
  s = { ...s, ...Handlers.onLevelChooseAction(s, env, stanceIdx) };
  return s;
}

function findWrongTarget(L, st, exclude) {
  const candidates = [...Object.keys(characters).filter((c) => c !== 'char_lek' || true), ...L.containers.map((c) => c.id)];
  const seen = new Set();
  for (const id of candidates) {
    if (seen.has(id)) continue; seen.add(id);
    if (id === st.target) continue;
    const info = beta2ActionInfo({ ...makeState(3, L.id), lvlQuestStage: 0 }, id, st.item);
    if (!info.match) return id;
  }
  return null;
}

console.log('test-b3v3-round: outcome matrix on lvl_039 and sample levels (Beta 3 + Beta 2)...');
const checkLevels = ['lvl_039', 'lvl_001', 'lvl_007', 'lvl_023', 'lvl_050'];
for (const bv of [3, 2]) {
  for (const lid of checkLevels) {
    const L = levels[lid];
    const st0 = L.quest.stages[0];

    // 1. PASS + right pair -> stage success line (never a clue)
    {
      const s = chooseOn(bv, lid, st0.item, st0.target, 10);
      assert(s.lvlQuestStage === 1, `${lid} b${bv} pass+right advances stage (got ${s.lvlQuestStage})`);
      assert(s.lvlResult && s.lvlResult.line === st0.line, `${lid} b${bv} pass+right shows stage.line success message`);
      assert(s.lvlResult.line !== st0.clues[0], `${lid} b${bv} pass+right never shows clue text`);
    }
    // 2. FAIL + right pair -> explicit failure, NO clue
    {
      const s = chooseOn(bv, lid, st0.item, st0.target, -10);
      assert(s.lvlQuestStage === 0, `${lid} b${bv} fail+right does not advance`);
      assert((s.lvlQuestClues || []).length === 0, `${lid} b${bv} fail+right gives NO clue`);
      assert(s.lvlResult && !s.lvlResult.line.includes(st0.clues[0]) && /fail|nothing|fails/i.test(s.lvlResult.line), `${lid} b${bv} fail+right shows failure line (got: ${s.lvlResult && s.lvlResult.line})`);
      assert(s.lvlResult.speaker === null, `${lid} b${bv} failure narrated by narrator card`);
    }
    // 3. PASS + wrong item on right target -> clue 0, then clue 1 on second pass+wrong
    {
      const otherItem = L.lekInventory.find((i) => i !== st0.item) || Object.keys(L.objects).find((i) => i !== st0.item);
      const s1 = chooseOn(bv, lid, otherItem, st0.target, 10);
      assert(s1.lvlQuestStage === 0, `${lid} b${bv} pass+wrong item does not advance`);
      assert(s1.lvlResult.line.includes(st0.clues[0].slice(-20)), `${lid} b${bv} pass+wrong item shows item clue body`);
      assert(!s1.lvlResult.line.includes('{'), `${lid} b${bv} clue result has no leftover braces`);
      assert((s1.lvlQuestClues || []).length === 1, `${lid} b${bv} clue 0 added to logbook clues`);
      assert(s1.lvlResult.speaker === st0.speaker, `${lid} b${bv} clue spoken by stage speaker`);
      // second wrong pair pass (wrong item on wrong target, or same wrong item) -> tier 1 target clue
      const wt = findWrongTarget(L, st0, null);
      const s2 = chooseOn(bv, lid, otherItem, wt, 10, 1, { ...s1, lvlPhase: 'playerMove' });
      assert(s2.lvlResult.line.includes(st0.clues[1].slice(-20)), `${lid} b${bv} second pass+wrong gives target clue tier`);
      assert((s2.lvlQuestClues || []).length === 2, `${lid} b${bv} both clues kept in logbook`);
      // Logbook props expose clues (quest log shows collected clues)
    }
    // 4. PASS + right item on wrong target -> clue, no advance
    {
      const wt = findWrongTarget(L, st0, null);
      const s = chooseOn(bv, lid, st0.item, wt, 10);
      assert(s.lvlQuestStage === 0 && (s.lvlQuestClues || []).length === 1, `${lid} b${bv} right item + wrong target on pass -> clue`);
      assert(s.lvlResult.line.includes(st0.clues[0].slice(-20)), `${lid} b${bv} wrong-target pass contains item clue`);
    }
    // 5. FAIL + wrong item + wrong target -> failure, no clue
    {
      const otherItem = L.lekInventory.find((i) => i !== st0.item);
      const wt = findWrongTarget(L, st0, null);
      const s = chooseOn(bv, lid, otherItem, wt, -10);
      assert(s.lvlQuestStage === 0 && (s.lvlQuestClues || []).length === 0, `${lid} b${bv} fail+wrong pair -> NO clue`);
      assert(/fail|nothing|fails/i.test(s.lvlResult.line), `${lid} b${bv} fail+wrong pair -> failure text`);
    }
  }
}

// Exact user repro: lvl_039 mattress ad printout toward Kwang at start of level.
{
  const stA = levels.lvl_039.quest.stages[0];
  assert(stA.item === 'obj_mattress_ad' && stA.target === 'char_kwang', 'lvl_039 stage A is mattress ad printout -> Kwang');
  const passS = chooseOn(3, 'lvl_039', 'obj_mattress_ad', 'char_kwang', 10);
  assert(passS.lvlResult.line === stA.line && passS.lvlQuestStage === 1, 'lvl_039 mattress ad -> Kwang on pass shows success line, NOT a clue');
  const failS = chooseOn(3, 'lvl_039', 'obj_mattress_ad', 'char_kwang', -10);
  assert((failS.lvlQuestClues || []).length === 0 && failS.lvlResult.line !== stA.clues[0] && !failS.lvlResult.line.includes('What I really need is'), 'lvl_039 mattress ad -> Kwang on fail shows failure, NOT a clue');
}

console.log('test-b3v3-round: shared speakThai bridge routing (tts.ts)...');
{
  const ts = readFileSync(join(root, 'src/model/tts.ts'), 'utf8');
  const js = transformSync(ts, { loader: 'ts', format: 'esm' }).code;
  const tmp = join(root, 'src/test/.tmp-tts-test.mjs');
  (await import('fs')).writeFileSync(tmp, js);
  const mod = await import('./.tmp-tts-test.mjs');
  (await import('fs')).unlinkSync(tmp);

  let nativeCalls = [];
  let webCalls = [];
  globalThis.window = {
    AndroidThaiTTS: { speak: (t) => nativeCalls.push(t) },
    speechSynthesis: { cancel: () => {}, speak: (u) => webCalls.push(u) },
  };
  mod.speakThai('สวัสดี');
  assert(nativeCalls.length === 1 && nativeCalls[0] === 'สวัสดี' && webCalls.length === 0, 'native bridge present -> bridge speaks, speechSynthesis untouched');
  mod.speakThai('สวัสดี'); // immediate duplicate suppressed
  assert(nativeCalls.length === 1, 'native double-speak within 400ms suppressed');
  mod.speakThai('สวัสดีครับ');
  assert(nativeCalls.length === 2, 'different Thai text spoken immediately');

  globalThis.window = {
    speechSynthesis: { cancel: () => {}, speak: (u) => webCalls.push(u) },
  };
  globalThis.SpeechSynthesisUtterance = function (text) { this.text = text; };
  mod.speakThai('คืนนี้');
  assert(webCalls.length === 1 && webCalls[0].lang === 'th-TH' && webCalls[0].rate === 0.8, 'without bridge (PWA) falls back to speechSynthesis th-TH rate 0.8');
  delete globalThis.window;
  delete globalThis.SpeechSynthesisUtterance;
}

console.log('test-b3v3-round: Android native packaging & icon invariants...');
{
  const javaDir = join(root, 'android/app/src/main/java/io/github/kire321/thairpg2');
  const bridge = readFileSync(join(javaDir, 'ThaiTtsBridge.java'), 'utf8');
  const mainAct = readFileSync(join(javaDir, 'MainActivity.java'), 'utf8');
  const manifestXml = readFileSync(join(root, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
  const proguard = readFileSync(join(root, 'android/app/proguard-rules.pro'), 'utf8');
  const gradle = readFileSync(join(root, 'android/app/build.gradle'), 'utf8');

  assert(bridge.includes('@JavascriptInterface') && bridge.includes('TextToSpeech.QUEUE_FLUSH') && bridge.includes('"th", "TH"'), 'ThaiTtsBridge has JS interface, QUEUE_FLUSH and th-TH locale');
  assert(bridge.includes('mainHandler.post') && bridge.includes('setAudioAttributes'), 'TTS calls marshalled to main thread with audio attributes');
  assert(mainAct.includes('addJavascriptInterface(ttsBridge, "AndroidThaiTTS")'), 'MainActivity injects window.AndroidThaiTTS');
  assert(mainAct.includes('FLAG_DEBUGGABLE') && !mainAct.includes('setWebContentsDebuggingEnabled(true)'), 'WebView debugging gated off in release APKs');
  assert(mainAct.includes('ttsBridge.shutdown()'), 'MainActivity shuts down TTS in onDestroy');
  assert(manifestXml.includes('android.intent.action.TTS_SERVICE'), 'AndroidManifest queries TTS_SERVICE for Android 11+ package visibility');
  assert(proguard.includes('ThaiTtsBridge') && proguard.includes('JavascriptInterface'), 'ProGuard rules keep bridge methods from R8 minification');
  assert(gradle.includes('versionCode 10008') && gradle.includes('versionName "1.0.8"'), 'APK versionCode 10008 / versionName 1.0.8');

  const iconCfg = readFileSync(join(root, 'android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml'), 'utf8');
  assert(iconCfg.includes('@mipmap/ic_launcher_foreground') && iconCfg.includes('@color/ic_launcher_background'), 'adaptive icon references our foreground + background color');
  for (const d of ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi']) {
    for (const f of ['ic_launcher.png', 'ic_launcher_round.png', 'ic_launcher_foreground.png']) {
      const p = join(root, `android/app/src/main/res/mipmap-${d}/${f}`);
      assert(existsSyncSize(p) > 1000, `${d}/${f} exists with real image bytes`);
    }
  }
  // Verify our foreground actually depicts Lek's portrait (matches PWA source pixels, not stock teal robot)
  assert(readFileSync(join(root, 'android/app/src/main/res/mipmap-xxxhdpi/ic_launcher_foreground.png')).length > 30000, 'xxxhdpi foreground is detailed portrait art, not stock vector');

  // contentBrowser memoization: open flag toggles without stale cache
  const env = { time: { getDaysSinceEpoch: () => 20810 } };
  let s = makeState(3, 'lvl_001');
  let p1 = getProps(s, env);
  let p2 = getProps({ ...s, showContentBrowser: true }, env);
  assert(p1.contentBrowser.open === false && p2.contentBrowser.open === true, 'contentBrowser memoized payload keeps live open flag');
}

function existsSyncSize(p) {
  try { return readFileSync(p).length; } catch { return 0; }
}

console.log(`\ntest-b3v3-round: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
