// test-visual-smoke.mjs — visual regression net for v2 (no CMS mirror).
//
// Four layers, all same-origin:
//  1. ASSET INTEGRITY: every picture URL referenced by the bundled content
//     (characters, places, level objects) must return HTTP 200 from the app
//     itself. Catches extension mismatches (.png vs .jpg), missing files,
//     and stale cache names — the class of bug that shipped 2026-11-23
//     (all pictures 404'd because JSONs pointed at .png while art was .jpg).
//  2. RENDERED DECODE: drive a level into narrator → FRC turn → playerMove
//     and assert every <img> in the DOM actually decoded (no broken-image
//     icons), exactly what the user's screenshots showed.
//  3. CONTAINER-SCENE RESULT LAYOUT: park a persisted Beta 3 state on the FRC-result
//     screen and measure geometry — the acknowledge FAB must not overlap any
//     fixed footer, the dialogue must precede the scene in DOM order, and
//     the header pill must name the FRC (2026-12-08 user report).
//  4. BROWSER-LEVEL FIREWALL: tapping Beta 3 and Beta 4 sets explicit betaVersion
//     uses the container-scene result layout (in-flow continue button).
//
// Setup:
//   python3 -m http.server 8088 --bind 127.0.0.1 --directory dist
//   node src/test/test-visual-smoke.mjs
import { chromium } from 'playwright';
import { readFileSync, readdirSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const BASE = process.argv[2] || 'http://127.0.0.1:8088';
const here = dirname(fileURLToPath(import.meta.url));
const cms = (f) => JSON.parse(readFileSync(join(here, '../../public/cms', f), 'utf8'));

let passed = 0, failed = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
  cond ? passed++ : failed++;
};

// ---- collect every picture URL the content references -------------------
const urls = new Set();
for (const f of ['characters.json', 'places.json']) {
  for (const e of cms(f)) if (e.picture) urls.add(e.picture);
}
for (const f of readdirSync(join(here, '../../public/cms/levels')).filter((f) => f.endsWith('.json'))) {
  const L = cms('levels/' + f);
  for (const o of Object.values(L.objects || {})) if (o.picture) urls.add(o.picture);
}
// thumbnails are derived from /img/ names — verify each has a source file
const imgNames = new Set(readdirSync(join(here, '../../public/cms/img')).filter((f) => f.endsWith('.jpg')));
const lvl1Fixture = cms('levels/lvl_001.json');
const lvl1EpId = (cms('episodes.json').find((e) => e.level === 'lvl_001') || { id: 'lvl_001' }).id;
const frcName = (cms('characters.json').find((c) => c.id === lvl1Fixture.frc) || { name: 'Note' }).name;
const firstCtnId = lvl1Fixture.containers[0].id;
const penId = Object.keys(lvl1Fixture.objects).find((k) => lvl1Fixture.objects[k].penalty);


console.log(`LAYER 1: ${urls.size} referenced picture URLs must exist on the app origin`);
let bad = [];
for (const u of urls) {
  const r = await fetch(BASE + '/cms' + u);
  if (r.status !== 200) bad.push(`${u} → ${r.status}`);
  const name = u.split('/').pop();
  if (!imgNames.has(name)) bad.push(`${u} → no source file in cms/img`);
}
check('all referenced pictures resolve 200 with a real file', bad.length === 0, bad.slice(0, 5).join(', '));

// ---- rendered decode through the first screens of a level ---------------
console.log('LAYER 2: images must decode in the DOM through narrator → charTurn → playerMove');
const browser = await chromium.launch({ headless: true, executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] });
const context = await browser.newContext({ serviceWorkers: 'allow' });
await context.addInitScript(() => {
  if (!localStorage.getItem('__seeded')) {
    localStorage.setItem('thai-rpg-2-state', JSON.stringify({
      pageIndex: 0, isSettingsOpen: false, currentView: 'welcome', dateshift: 0, toast: null,
    }));
    localStorage.setItem('__seeded', '1');
  }
});
const page = await context.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e)));

// Race-free seeding: Store.componentDidUpdate writes thai-rpg-2-state on every
// render, so a plain localStorage.setItem before reload() can be clobbered by
// an in-flight React render. Queue the seed into sessionStorage and apply it
// from addInitScript BEFORE any app script runs on the next load.
const seedAndReload = async (stateObj, url) => {
  await page.evaluate((st) => sessionStorage.setItem('__test_seed', JSON.stringify(st)), stateObj);
  await page.addInitScript(() => {
    const raw = sessionStorage.getItem('__test_seed');
    if (raw) {
      sessionStorage.removeItem('__test_seed');
      localStorage.setItem('thai-rpg-2-state', raw);
    }
  });
  if (url) await page.goto(url, { waitUntil: 'load', timeout: 60000 });
  else await page.reload({ waitUntil: 'load', timeout: 60000 });
};


await page.goto(BASE + '/', { waitUntil: 'load', timeout: 60000 });
await page.waitForSelector('text=Beta 3', { timeout: 60000 });
await page.reload({ waitUntil: 'load' });          // let the SW take control
await page.waitForSelector('text=Beta 3', { timeout: 60000 });

const brokenImgs = () => page.evaluate(() =>
  [...document.querySelectorAll('img')]
    .filter((im) => im.src && !(im.complete && im.naturalWidth > 0))
    .map((im) => im.src.split('/').slice(-2).join('/')));

await page.click('text=Beta 3');
await page.waitForTimeout(1500);
// narrator phase (up to 3 lines)
for (let i = 0; i < 3; i++) {
  const next = await page.$('button:has-text("Next")');
  if (!next) break;
  await next.click();
  await page.waitForTimeout(800);
}
let broken = await brokenImgs();
check('narrator/FRC screens: every image decoded', broken.length === 0, broken.join(', '));

// through the quiz (rate whatever appears) into the move screen
let tagChipFront = null, tagChipBack = null;
for (let i = 0; i < 24; i++) {
  if (await page.$('text=The scene')) break;
  const show = await page.$('button:has-text("Show Answer")');
  if (show) {
    // 2026-12-13: the situation tag must NOT show on the Thai front of the
    // card (it leaks the answer) — only after Show Answer.
    tagChipFront = await page.$('span.bg-purple-100');
    await show.click();
    await page.waitForTimeout(500);
    tagChipBack = await page.$('span.bg-purple-100');
    continue;
  }
  const grade = await page.$('button:has-text("Good")');
  if (grade) { await grade.click(); await page.waitForTimeout(800); continue; }
  const cont = await page.$('button:has-text("acts"), button:has-text("continue"), button:has-text("Your move")');
  if (cont) { await cont.click(); await page.waitForTimeout(800); continue; }
  // Narrator lines beyond the three the narrator loop handled (P6 appended
  // a fourth line to every opening) — keep walking instead of stalling.
  const next2 = await page.$('button:has-text("Next")');
  if (next2) { await next2.click(); await page.waitForTimeout(600); continue; }
  break;
}
const onMoveScreen = await page.$('text=The scene');
check('reached the playerMove screen', !!onMoveScreen);
check('quiz front hides the situation tag (no answer leak)', tagChipFront === null);
check('quiz back shows the situation tag', tagChipBack !== null);
broken = await brokenImgs();
check('move screen: every image decoded', broken.length === 0, broken.join(', '));

// ---- LAYER 3: container-scene result layout (ported from Beta 2 to Beta 3) ---
console.log('LAYER 3: result layout — button clears footer, dialogue above scene, header names FRC');

// Park a persisted Beta 3 state on the FRC-result screen of lvl_001.
await seedAndReload({
  pageIndex: 0, isSettingsOpen: false, currentView: 'level', currentEpisodeId: 'lvl_001',
  dateshift: 0, toast: null, betaVersion: 3,
  lvlPhase: 'result', lvlResultSource: 'frc', lvlQuestStage: 0,
  lvlInventory: [], lvlTurnIndex: 0, lvlTurnsTaken: 1,
  lvlResult: { speaker: lvl1Fixture.frc, line: 'LAYOUT MARKER — the retender counts what the night sent back.', bubble: '' },
});
await page.waitForSelector('[data-testid="result-continue"]', { timeout: 30000 });
await page.waitForTimeout(1200);
const ackSel = '[data-testid="result-continue"]';
const ack = await page.$(ackSel);
check('FRC-result screen shows its in-flow continue button', !!ack);
check("FRC result continue button says continue to Lek's turn", !!ack && (await ack.textContent()).trim() === "continue to Lek's turn", ack ? (await ack.textContent()).trim() : 'missing');
const ackClear = await page.evaluate(() => {
  const btn = document.querySelector('[data-testid="result-continue"]');
  const footers = [...document.querySelectorAll('div.fixed.bottom-0')].filter((d) => d.offsetHeight > 0);
  if (!btn || footers.length === 0) return { ok: false, why: 'missing elements' };
  const f = btn.getBoundingClientRect();
  for (const el of footers) {
    const r = el.getBoundingClientRect();
    if (f.bottom > r.top + 1 && f.top < r.bottom && f.right > r.left && f.left < r.right) {
      return { ok: false, why: `overlaps a fixed footer (${Math.round(r.height)}px tall)` };
    }
  }
  return { ok: true };
});
check('continue button does not overlap any fixed footer', ackClear.ok, ackClear.why || '');
const headerText = await page.evaluate(() => document.querySelector('header')?.textContent || '');
check('header pill names the FRC, never "FRC"', headerText.includes(frcName + "'s move") && !headerText.includes("FRC's move"), headerText.trim().slice(0, 80));
const order = await page.evaluate(() => {
  const marker = [...document.querySelectorAll('p, span, div')].find((e) => e.children.length === 0 && e.textContent.includes('LAYOUT MARKER'));
  const footer = document.querySelector('div.fixed.bottom-0');
  if (!marker || !footer) return 'missing';
  return (marker.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING) ? 'dialogue-first' : 'footer-first';
});
check('dialogue renders above the scene/footer in DOM order', order === 'dialogue-first', order);

// ---- LAYER 5: FRC highlight on container rows and badges --------------------
console.log('LAYER 5: FRC turn — FRC row highlights at full brightness, others dimmed');
{
  const lvl1 = lvl1Fixture;
  await seedAndReload({
    pageIndex: 0, isSettingsOpen: false, currentView: 'level', currentEpisodeId: 'lvl_001',
    dateshift: 0, toast: null, betaVersion: 3,
    lvlPhase: 'charTurn', lvlCurrentTurn: lvl1.turns[0], lvlQuestStage: 0,
    lvlInventory: [], lvlTurnIndex: 0, lvlTurnsTaken: 1,
  });
  await page.waitForSelector('button:has-text("acts"), [data-testid="result-continue"]', { timeout: 30000 });
  await page.waitForTimeout(1000);
  const probe = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('[data-container-id]')].map((el) => ({
      id: el.getAttribute('data-container-id'),
      opacity: getComputedStyle(el).opacity,
      hl: el.getAttribute('data-frc-highlight'),
      tgt: el.getAttribute('data-frc-target'),
    }));
    const frcBadges = [...document.querySelectorAll('span[data-frc-highlight="true"][data-object-id]')].map((b) => b.getAttribute('data-object-id'));
    return { rows, frcBadges };
  });
  const rows = probe.rows.filter((r) => r.id !== 'char_lek');
  const hlRows = rows.filter((r) => r.hl === 'true');
  check('FRC turn highlights used-item holder row and target row', hlRows.length >= 2 && hlRows.some((r) => r.tgt === 'true'), JSON.stringify(hlRows).slice(0, 200));
  check('highlighted rows render at FULL brightness (opacity 1)', hlRows.every((r) => r.opacity === '1'));
  check('every non-highlighted scene row stays dimmed (opacity 0.5)', rows.filter((r) => r.hl !== 'true').every((r) => r.opacity === '0.5'));
  check('used item badge inside FRC container carries FRC highlight', probe.frcBadges.includes(lvl1.turns[0].uses), JSON.stringify(probe.frcBadges));
  const header5 = await page.evaluate(() => document.querySelector('header')?.textContent || '');
  check('header pill still names the FRC on their turn', header5.includes(frcName + "'s move"), header5.trim().slice(0, 60));

  await seedAndReload({
    pageIndex: 0, isSettingsOpen: false, currentView: 'level', currentEpisodeId: 'lvl_001',
    dateshift: 0, toast: null, betaVersion: 3,
    lvlPhase: 'charTurn', lvlCurrentTurn: lvl1.turns[3], lvlQuestStage: 0,
    lvlInventory: [], lvlTurnIndex: 3, lvlTurnsTaken: 4,
  });
  await page.waitForSelector('[data-container-id]', { timeout: 30000 });
  await page.waitForTimeout(1200);
  const hlBadgeIds = await page.evaluate(() =>
    [...document.querySelectorAll('span[data-frc-highlight="true"][data-object-id]')].map((b) => b.getAttribute('data-object-id')));
  check('turn 4 FRC used-object badge highlighted by id', hlBadgeIds.includes(lvl1.turns[3].uses), JSON.stringify(hlBadgeIds));
}

// ---- LAYER 6: container scene badges, inversion, chance power-up drawer (Beta 3) ----
console.log('LAYER 6: single −1 chip, color inversion, chance power-up buttons, continue labels (Beta 3)');
{
  const penSel = '[data-object-id="' + penId + '"]';
  await seedAndReload({
    pageIndex: 0, isSettingsOpen: false, currentView: 'level', currentEpisodeId: 'lvl_001',
    dateshift: 0, toast: null, betaVersion: 3, lvlPhase: 'playerMove', lvlQuestStage: 0,
  });
  await page.waitForSelector('[data-container-id]', { timeout: 30000 });
  await page.waitForTimeout(1000);

  const penaltyChips = await page.evaluate((sel) => {
    return [...document.querySelectorAll(sel)].map((b) => {
      const reds = [...b.querySelectorAll('span')].filter((s) => s.textContent.trim() === '−1');
      return { badgeText: b.textContent, minusCount: reds.length };
    });
  }, penSel);
  check('penalty object badge rendered in scene', penaltyChips.length >= 1, JSON.stringify(penaltyChips));
  check('penalty badge has exactly ONE −1 mark', penaltyChips.length >= 1 && penaltyChips.every((x) => x.minusCount === 1 && (x.badgeText.match(/−1/g) || []).length === 1), JSON.stringify(penaltyChips));

  const selCtn = '[data-container-id="' + firstCtnId + '"]';
  const beforeSel = await page.evaluate((q) => {
    const el = document.querySelector(q);
    return { bg: getComputedStyle(el).backgroundColor, fg: getComputedStyle(el.querySelector('p')).color, sel: el.getAttribute('data-selected') };
  }, selCtn);
  await page.click(selCtn);
  await page.waitForTimeout(400);
  const afterSel = await page.evaluate((q) => {
    const el = document.querySelector(q);
    return { bg: getComputedStyle(el).backgroundColor, fg: getComputedStyle(el.querySelector('p')).color, sel: el.getAttribute('data-selected') };
  }, selCtn);
  check('container selection inverts fg/bg',
    afterSel.sel === 'true' && afterSel.bg === 'rgb(15, 23, 42)' && afterSel.fg === 'rgb(255, 255, 255)' && beforeSel.bg !== afterSel.bg,
    JSON.stringify({ beforeSel, afterSel }));
  await page.click(selCtn); // deselect half

  await seedAndReload({
    pageIndex: 0, isSettingsOpen: false, currentView: 'level', currentEpisodeId: 'lvl_001',
    dateshift: 0, toast: null, betaVersion: 3, lvlPhase: 'playerMove', lvlQuestStage: 0,
    lekPowerUps: { give: 2, keep: 0, work: 1 },
  });
  await page.waitForSelector('[data-container-id="char_lek"] [data-object-id]', { timeout: 30000 });
  await page.waitForTimeout(1000);
  const sa = lvl1Fixture.quest.stages[0];
  await page.click(`[data-container-id="char_lek"] [data-object-id="${sa.item}"]`);
  await page.waitForTimeout(300);
  await page.click(`[data-container-id="${sa.target}"]`);
  await page.waitForSelector('[data-testid="powerup-button-0"]', { timeout: 15000 });
  const puBtns = await page.evaluate(() => [0, 1, 2].map((i) => {
    const b = document.querySelector(`[data-testid="powerup-button-${i}"]`);
    return { disabled: b.disabled, text: b.textContent };
  }));
  check('Beta 3 drawer has 3 power-up buttons with +1 chance labels', puBtns.every((b) => b.text.includes('+1 chance')), JSON.stringify(puBtns));
  check('Beta 3 power-up button disabled at 0 copies, enabled at 2', puBtns[1].disabled === true && puBtns[0].disabled === false, JSON.stringify(puBtns));

  await seedAndReload({
    pageIndex: 0, isSettingsOpen: false, currentView: 'level', currentEpisodeId: 'lvl_001',
    dateshift: 0, toast: null, betaVersion: 3, lvlPhase: 'result', lvlResultSource: 'lek', lvlQuestStage: 0,
    lvlResult: { speaker: null, line: 'LEK RESULT MARKER', bubble: '' },
  });
  await page.waitForSelector('[data-testid="result-continue"]', { timeout: 30000 });
  const lekContText = (await page.textContent('[data-testid="result-continue"]')).trim();
  check('Lek result continue button names FRC turn', lekContText === `continue to ${frcName}'s turn`, lekContText);
}

// ---- LAYER 7: Beta 3 browser UI, quiz-before-result, and Beta 3 / Beta 4 firewall ----
console.log('LAYER 7: Beta 3 chances UI, quiz-before-result, footer power-ups, firewall with Beta 4');
const goHome = async () => {
  for (let i = 0; i < 6; i++) {
    try { await page.click('button[aria-label="Home — leave the night"]', { timeout: 4000 }); break; }
    catch (e) { await page.waitForTimeout(600); if (i === 5) throw e; }
  }
  await page.waitForSelector('button:has-text("Beta 3")', { timeout: 15000 });
};

await seedAndReload({
  pageIndex: 0, isSettingsOpen: false, currentView: 'welcome', betaVersion: 3,
  dateshift: 0, toast: null, lekPowerUps: { give: 2, keep: 0, work: 1 },
}, BASE + '/');
await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {});
await page.waitForSelector('button:has-text("Beta 3")', { timeout: 30000 });
await page.waitForTimeout(800);
const doorBtns = await page.evaluate(() => [...document.querySelectorAll('button')].map((b) => b.textContent));
const hasB3 = doorBtns.some((t) => t.startsWith('Beta 3'));
const hasB4 = doorBtns.some((t) => t.startsWith('Beta 4'));
const hasB2 = doorBtns.some((t) => t.startsWith('Beta 2'));
const hasB1 = doorBtns.some((t) => t.startsWith('Beta 1'));
check('welcome shows Beta 3 and Beta 4 and NO Beta 2 / NO Beta 1', hasB3 && hasB4 && !hasB2 && !hasB1, JSON.stringify(doorBtns));

// Enter Beta 3 (persisted betaVersion — must be set to 3).
await page.click('button:has-text("Beta 3")');
await page.waitForTimeout(1200);
const door3Ver = await page.evaluate(() => JSON.parse(localStorage.getItem('thai-rpg-2-state')).betaVersion);
check('tapping Beta 3 sets betaVersion 3 explicitly', door3Ver === 3, String(door3Ver));

let sawQuizBeforeFrcResult = false, quizFollowedAction = false, lastPhaseWasCharTurn = false;
for (let i = 0; i < 40; i++) {
  if (await page.$('text=The scene')) break;
  const isQuiz = await page.$('button:has-text("Show Answer")');
  const resBtn = await page.$('[data-testid="result-continue"]');
  if (lastPhaseWasCharTurn && isQuiz) quizFollowedAction = true;
  if (isQuiz) {
    await isQuiz.click(); await page.waitForTimeout(400);
    lastPhaseWasCharTurn = false; continue;
  }
  const good = await page.$('button:has-text("Good")');
  if (good) {
    await good.click(); await page.waitForTimeout(700);
    if (await page.$('[data-testid="result-continue"]')) sawQuizBeforeFrcResult = true;
    lastPhaseWasCharTurn = false; continue;
  }
  if (resBtn) { await resBtn.click(); await page.waitForTimeout(700); lastPhaseWasCharTurn = false; continue; }
  const actsBtn = await page.$('button:has-text("acts")');
  if (actsBtn) { await actsBtn.click(); await page.waitForTimeout(700); lastPhaseWasCharTurn = true; continue; }
  const nextB = await page.$('button:has-text("Next")');
  if (nextB) { await nextB.click(); await page.waitForTimeout(600); lastPhaseWasCharTurn = false; continue; }
  break;
}
check('Beta 3 browser flow: FRC action leads to quiz (not result)', quizFollowedAction);
check('Beta 3 browser flow: rating quiz reveals FRC result (quiz BEFORE result)', sawQuizBeforeFrcResult);
check('Beta 3 reached playerMove in browser', !!(await page.$('text=The scene')));

const footerPu = await page.evaluate(() => {
  return [...document.querySelectorAll('[data-powerup-inventory="true"]')].map((el) => ({
    text: el.textContent, ariaDisabled: el.getAttribute('aria-disabled'), opacity: parseFloat(getComputedStyle(el).opacity),
  }));
});
check('Beta 3 Lek inventory shows ONLY owned grayed-out power-ups (2 owned, 0-count hidden)',
  footerPu.length === 2 && footerPu.every((x) => x.ariaDisabled === 'true' && x.opacity < 1) && !(await page.$('[data-testid="inventory-powerup-powerup_amulet"]')), JSON.stringify(footerPu));

await page.click('[data-testid="inventory-powerup-powerup_candy_bar"]');
await page.waitForTimeout(400);
check('tapping footer power-up never opens action drawer', !(await page.$('[data-testid="powerup-button-0"]')));

// Level-agnostic stage-0 lookup for the level Beta 3 actually started.
const epList = cms('episodes.json');
const curLidB3 = await page.evaluate(() => JSON.parse(localStorage.getItem('thai-rpg-2-state')).currentEpisodeId);
const levelIdB3 = (epList.find((e) => e.id === curLidB3) || { level: curLidB3 }).level;
const saB3 = cms('levels/' + levelIdB3 + '.json').quest.stages[0];
await page.click(`[data-container-id="char_lek"] [data-object-id="${saB3.item}"]`);
await page.waitForTimeout(300);
await page.click(`[data-container-id="${saB3.target}"]`);
await page.waitForSelector('[data-testid="chance-badge-0"]', { timeout: 10000 });
const b3Drawer = await page.evaluate(() => ({
  chances: [0, 1, 2].map((i) => (document.querySelector(`[data-testid="chance-badge-${i}"]`) || {}).textContent),
  diffBadges: document.querySelectorAll('[title="difficulty — lower is easier"]').length,
  pu0: (document.querySelector('[data-testid="powerup-effect-0"]') || {}).textContent,
  drawerNote: document.body.innerText.includes('not part of the median modifier'),
  hasPowerRow: !!document.querySelector('[data-testid="modifier-row-power"]'),
  hasContainerRow: !!document.querySelector('[data-testid="modifier-row-container"]'),
  hasPhaseRow: !!document.querySelector('[data-testid="modifier-row-phase"]'),
}));
check('Beta 3 choice badges show chances (not difficulty)',
  b3Drawer.chances.every((v) => /^\d+$/.test(v)) && b3Drawer.diffBadges === 0, JSON.stringify(b3Drawer));
check('Beta 3 power-up button shows positive +1 chance and boosted value',
  typeof b3Drawer.pu0 === 'string' && b3Drawer.pu0.startsWith('+1 chance (') && !b3Drawer.pu0.includes('diff'), b3Drawer.pu0);
check('Beta 3 modifier table has ONLY container + phase rows and NO explanatory note',
  !b3Drawer.drawerNote && !b3Drawer.hasPowerRow && b3Drawer.hasContainerRow && b3Drawer.hasPhaseRow, JSON.stringify(b3Drawer));

// Close drawer via scrim click, Home, enter Beta 4 (firewall: 3 -> 4).
await page.evaluate(() => {
  const el = [...document.querySelectorAll('div.fixed.inset-0.z-50 > div')][0];
  if (el) el.click();
});
await page.waitForTimeout(500);
await goHome();
await page.click('button:has-text("Beta 4")');
await page.waitForTimeout(1200);
const door4Ver = await page.evaluate(() => JSON.parse(localStorage.getItem('thai-rpg-2-state')).betaVersion);
check('tapping Beta 4 sets betaVersion 4 over persisted 3 (firewall)', door4Ver === 4, String(door4Ver));

// Beta 4 loop: tile objects (not chips), inside-out nested logbook, card-back-only clutch chips.
let b4SawTiles = false, b4SawLogbook = false, b4SawFrontNoChips = false, b4SawBackChips = false, b4ChipCounts = new Set();
for (let i = 0; i < 60; i++) {
  const tileCount = await page.evaluate(() => document.querySelectorAll('[data-tile="true"]').length);
  if (tileCount > 0) b4SawTiles = true;
  const logToggle = await page.$('[data-testid="b4-logbook-toggle"]');
  if (logToggle) {
    if (!b4SawLogbook) {
      await logToggle.click();
      await page.waitForTimeout(250);
      const rows = await page.evaluate(() => [0, 1, 2].map((r) => !!document.querySelector(`[data-testid="b4-log-row-${r}"]`)));
      check('Beta 4 nested inside-out logbook renders 3 rows when expanded', rows.every(Boolean), JSON.stringify(rows));
      await logToggle.click();
      await page.waitForTimeout(200);
    }
    b4SawLogbook = true;
  }
  const show = await page.$('button:has-text("Show Answer")');
  if (show) {
    b4SawFrontNoChips = !(await page.$('[data-testid="b4-card-tag-chips"]'));
    await show.click();
    await page.waitForTimeout(450);
    const chipInfo = await page.evaluate(() => {
      const root = document.querySelector('[data-testid="b4-card-tag-chips"]');
      if (!root) return null;
      return [...root.querySelectorAll('[data-chip-kind]')].map((el) => el.getAttribute('data-chip-kind'));
    });
    if (chipInfo) {
      b4SawBackChips = true;
      b4ChipCounts.add(chipInfo.length);
      check('Beta 4 back chips: single match chip or ordered [action, triplet] pair',
        (chipInfo.length === 1 && chipInfo[0] === 'match') || (chipInfo.length === 2 && chipInfo[0] === 'action' && chipInfo[1] === 'triplet'),
        JSON.stringify(chipInfo));
    }
    const good = await page.$('button:has-text("Good")');
    if (good) { await good.click(); await page.waitForTimeout(650); continue; }
    const again = await page.$('button:has-text("Again")');
    if (again) { await again.click(); await page.waitForTimeout(650); continue; }
  }
  const resBtn = await page.$('[data-testid="result-continue"]');
  if (resBtn) { await resBtn.click(); await page.waitForTimeout(600); continue; }
  const actsBtn = await page.$('button:has-text("continue")');
  if (actsBtn && (await page.$('text=Vocab Review')) === null) {
    // avoid clicking choice buttons; only click FRC charTurn continue
    const inCharTurn = await page.$('[data-testid="b4-beats"]');
    if (inCharTurn) { await actsBtn.click(); await page.waitForTimeout(650); continue; }
  }
  const nextB = await page.$('button:has-text("Next")');
  if (nextB) { await nextB.click(); await page.waitForTimeout(500); continue; }
  if (b4SawTiles && b4SawLogbook && b4SawFrontNoChips && b4SawBackChips) break;
  // On playerMove pick stage 0 known pair or any item+container to exercise outcome turns
  const sceneClick = await page.$('[data-container-id="char_lek"] [data-object-id]');
  if (sceneClick) {
    await sceneClick.click();
    await page.waitForTimeout(200);
    const conts = await page.$$('[data-container-id]:not([data-container-id="char_lek"])');
    if (conts.length) { await conts[0].click(); await page.waitForTimeout(350); }
    const choiceBtn = await page.$('button:has-text("Gives")') || await page.$('button:has-text("Arranges")') || await page.$('button:has-text("Lends")');
    if (choiceBtn) { await choiceBtn.click(); await page.waitForTimeout(700); continue; }
    // close drawer via scrim if choice not clicked
    await page.evaluate(() => { const el = document.querySelector('div.fixed.inset-0.z-50 > div'); if (el) el.click(); });
    await page.waitForTimeout(300);
  }
  await page.waitForTimeout(400);
}
check('Beta 4 browser renders object TILES (wider tiles with data-tile)', b4SawTiles);
check('Beta 4 browser renders inside-out logbook', b4SawLogbook);
check('Beta 4 card FRONT shows zero tag chips (card-back only)', b4SawFrontNoChips);
check('Beta 4 card BACK renders clutch chips', b4SawBackChips, 'chip counts seen: ' + JSON.stringify([...b4ChipCounts]));

// Beta 4 choices drawer uses Beta 3 chances badges and +1 chance power-ups (and NO difficulty badges)
await seedAndReload({
  pageIndex: 0, isSettingsOpen: false, currentView: 'welcome', betaVersion: 3,
  dateshift: 0, toast: null, lekPowerUps: { give: 2, keep: 2, work: 2 },
}, BASE + '/');
await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {});
await page.waitForSelector('button:has-text("Beta 4")', { timeout: 30000 });
await page.click('button:has-text("Beta 4")');
await page.waitForTimeout(1200);
let b4ChanceDrawer = null;
for (let i = 0; i < 50 && !b4ChanceDrawer; i++) {
  if (await page.$('[data-testid="stance-button-0"]')) {
    b4ChanceDrawer = await page.evaluate(() => {
      const badge = document.querySelector('[data-testid="chance-badge-0"]');
      const puEff = document.querySelector('[data-testid="powerup-effect-0"]');
      const diffBadges = document.querySelectorAll('[title="difficulty — lower is easier"]').length;
      const rows = ['container', 'phase'].map((k) => !!document.querySelector(`[data-testid="modifier-row-${k}"]`));
      return { chanceText: badge ? badge.textContent.trim() : null, puText: puEff ? puEff.textContent : null, diffBadges, rows, bodyHasPowerRow: !!document.querySelector('[data-testid="modifier-row-power-up"]') };
    });
    break;
  }
  const inMove = await page.$('[data-testid="b4-logbook-toggle"]');
  const it = inMove ? await page.$('[data-container-id="char_lek"] [data-object-id]') : null;
  if (it) {
    await it.click(); await page.waitForTimeout(200);
    const cs = await page.$$('[data-container-id]:not([data-container-id="char_lek"])');
    if (cs.length) { await cs[0].click(); await page.waitForTimeout(500); continue; }
  }
  const show = await page.$('button:has-text("Show Answer")');
  if (show) { await show.click(); await page.waitForTimeout(300); const g = await page.$('button:has-text("Good")'); if (g) { await g.click(); await page.waitForTimeout(500); continue; } }
  const acts = await page.$('button:has-text("acts")');
  if (acts) { await acts.click(); await page.waitForTimeout(500); continue; }
  const resBtn = await page.$('[data-testid="result-continue"]');
  if (resBtn) { await resBtn.click(); await page.waitForTimeout(450); continue; }
  const nextB = await page.$('button:has-text("Next")');
  if (nextB) { await nextB.click(); await page.waitForTimeout(400); continue; }
  await page.waitForTimeout(300);
}
check('Beta 4 drawer renders Beta 3 chance badge and +1 chance power-up (zero difficulty badges)',
  !!(b4ChanceDrawer && /^\d+$/.test(b4ChanceDrawer.chanceText || '') && b4ChanceDrawer.puText && b4ChanceDrawer.puText.startsWith('+1 chance') && b4ChanceDrawer.diffBadges === 0),
  JSON.stringify(b4ChanceDrawer));
check('Beta 4 drawer modifier table has container + phase rows and no power-up row',
  !!(b4ChanceDrawer && b4ChanceDrawer.rows.every(Boolean) && !b4ChanceDrawer.bodyHasPowerRow), JSON.stringify(b4ChanceDrawer));

// Beta 3 chip check (Beta 3 unchanged chips, zero tiles): seed into Beta 3 playerMove
await seedAndReload({
  pageIndex: 0, isSettingsOpen: false, currentView: 'level', currentEpisodeId: 'lvl_001',
  dateshift: 0, toast: null, betaVersion: 3, lvlPhase: 'playerMove', lvlQuestStage: 0,
}, BASE + '/');
await page.waitForSelector('[data-container-id="char_lek"]', { timeout: 30000 });
await page.waitForTimeout(800);
check('Beta 3 scene uses original chips and ZERO tiles', (await page.evaluate(() => document.querySelectorAll('[data-tile="true"]').length)) === 0);

// ---- LAYER 8: b3v4 Content Browser current-level tab, action labels, no FRC acronym ----
console.log('LAYER 8: Content Browser current-level tab and dynamic-order labels');
// Close the open choice drawer via its scrim, then open settings -> Browse content.
await page.evaluate(() => {
  const scrim = document.querySelector('.fixed.inset-0.z-50 > div');
  if (scrim) scrim.dispatchEvent(new MouseEvent('click', { bubbles: true }));
});
await page.waitForTimeout(400);
await page.click('button[aria-label="Open settings"]');
await page.waitForTimeout(400);
await page.click('button:has-text("Browse content")');
await page.waitForTimeout(600);
const cbInLevel = await page.evaluate(() => ({
  tabCount: document.querySelectorAll('[data-testid="content-tab-current"]').length,
  detailVisible: !!document.querySelector('[data-testid="content-current-level"]'),
  bodyText: (document.querySelector('[data-testid="content-current-level"]') || {}).innerText || '',
  browserText: document.body.innerText,
}));
check('in-level content browser shows Current level tab selected by default', cbInLevel.tabCount === 1 && cbInLevel.detailVisible, JSON.stringify({ tabCount: cbInLevel.tabCount, detailVisible: cbInLevel.detailVisible }));
check('script entries labeled as script slots, not Turn 1/Turn 2 order', cbInLevel.bodyText.includes('script slot') && !/\bTurn \d+\b/.test(cbInLevel.bodyText));
check('content browser shows no FRC acronym chip/label', !/\bFRC\b/.test(cbInLevel.browserText), cbInLevel.browserText.match(/.{0,30}\bFRC\b.{0,30}/g) || '');
await page.click('[data-testid="content-tab-Levels"]');
await page.waitForTimeout(250);
await page.click('[data-testid="content-tab-current"]');
await page.waitForTimeout(250);
check('switching away and back to Current level tab restores current level detail', !!(await page.$('[data-testid="content-current-level"]')));

// Leave to Home while browser is open via state-driven seedAndReload (clean welcome).
await seedAndReload({
  pageIndex: 0, isSettingsOpen: false, showContentBrowser: false, currentView: 'welcome', betaVersion: 3,
  dateshift: 0, toast: null, lekPowerUps: { give: 0, keep: 0, work: 0 },
}, BASE + '/');
await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {});
await page.waitForSelector('button:has-text("Beta 3")', { timeout: 30000 });
await page.click('button[aria-label="Open settings"]');
await page.waitForTimeout(300);
await page.click('button:has-text("Browse content")');
await page.waitForTimeout(500);
check('home screen content browser has NO Current level tab', (await page.$$('[data-testid="content-tab-current"]')).length === 0);

// ---- LAYER 9: b4v5 Beta 4 content browser tabs & cross-links ----
console.log('LAYER 9: Beta 4 Triplets, Action Slots, Containers, Beta 4 Levels, Vocab links');
// Currently on welcome with content browser open from Layer 8
await page.click('[data-testid="content-tab-Triplets"]');
await page.waitForTimeout(400);
check('Triplets tab renders searchable list with rows', !!(await page.$('[data-testid="triplets-search"]')) && (await page.$$('[data-testid="triplet-row"]')).length >= 50);
await page.click('[data-testid="triplet-row"]');
await page.waitForTimeout(300);
const tripDetailText = await page.$eval('[data-testid="triplet-detail"]', (el) => el.innerText);
check('Triplet detail shows s1, anchor, s2 lines', tripDetailText.includes('s1 (') && tripDetailText.includes('anchor (') && tripDetailText.includes('s2 ('));
// Jump via tag chip to Beta 4 Tags detail
await page.click('[data-testid="triplet-detail"] button');
await page.waitForTimeout(300);
check('Triplet tag chip navigates to Beta 4 Tags detail', !!(await page.$('[data-testid="entity-detail"]')));

await page.click('[data-testid="content-tab-Action Slots"]');
await page.waitForTimeout(400);
check('Action Slots tab defaults to one level (24 slots)', (await page.$$('[data-testid="action-slot-row"]')).length === 24);
await page.selectOption('[data-testid="action-slot-level-filter"]', '__all__');
await page.waitForTimeout(300);
const slotCountAll = await page.$$('[data-testid="action-slot-row"]');
check('Action Slots All levels view caps list at 100 with count label', slotCountAll.length === 100);
await page.fill('[data-testid="action-slot-search"]', 'the');
await page.waitForTimeout(300);
const filteredSlotRows = await page.$$('[data-testid="action-slot-row"]');
if (filteredSlotRows.length) { await filteredSlotRows[0].click(); await page.waitForTimeout(300); }
check('Action slot detail opens with spoken template and relation chips', !filteredSlotRows.length || !!(await page.$('[data-testid="action-slot-detail"]')));

await page.click('[data-testid="content-tab-Beta 4 Tags"]');
await page.waitForTimeout(300);
await page.click('.grid.grid-cols-3 button');
await page.waitForTimeout(300);
const b4TagDetailText = await page.$eval('[data-testid="entity-detail"]', (el) => el.innerText).catch(() => '');
check('Beta 4 Tag detail lists its vocab items', b4TagDetailText.toLowerCase().includes('vocab in this tag'));

// Beta 4 in-level Current level tab + container unique art decode
await seedAndReload({
  pageIndex: 0, isSettingsOpen: false, showContentBrowser: false, currentView: 'welcome', betaVersion: 4,
  dateshift: 0, toast: null, lekPowerUps: { give: 1, keep: 1, work: 1 },
}, BASE + '/');
await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {});
await page.waitForSelector('[data-testid="welcome-beta4-button"]', { timeout: 30000 });
await page.click('[data-testid="welcome-beta4-button"]');
await page.waitForTimeout(1200);
await page.click('button[aria-label="Open settings"]');
await page.waitForTimeout(300);
await page.click('button:has-text("Browse content")');
await page.waitForTimeout(500);
check('Beta 4 level has Current level tab in content browser', (await page.$$('[data-testid="content-tab-current"]')).length === 1);
const curB4Text = await page.$eval('[data-testid="b4-level-detail"]', (el) => el.innerText).catch(() => '');
check('Current level for Beta 4 defaults to Call stack detail (labels + abstract info + templates)', curB4Text.includes('Call stack') && !!(await page.$('[data-testid="b4-stage-1"]')));
await page.click('[data-testid="b4ld-tab-frcgoal"]');
await page.waitForTimeout(200);
const fgText = await page.$eval('[data-testid="b4ld-frcgoal"]', (el) => el.innerText);
check('Beta 4 FRC goal tab exposes acquire/convert/postWin lines and clock rule', fgText.toLowerCase().includes('acquire lines') && fgText.toLowerCase().includes('convert lines') && fgText.toLowerCase().includes('post-win lines'));
await page.click('[data-testid="b4ld-tab-actions"]');
await page.waitForTimeout(200);
check('Beta 4 Actions tab renders 24 action slots with b4LineA lines', (await page.$$('[data-testid^="b4-action-slot-"]')).length === 24);
await page.click('[data-testid="b4ld-tab-script"]');
await page.waitForTimeout(300);
const contImgsOk = await page.$$eval('[data-testid="b4ld-tab-script"]', () => true);
const brokenCtn = await page.$$eval('.bg-slate-50 img', (imgs) => imgs.filter((im) => im.src.includes('/cms/img/') && !(im.complete && im.naturalWidth > 0)).map((im) => im.src));
check('Beta 4 level container unique thumbnails decode in browser', contImgsOk && brokenCtn.length === 0, brokenCtn.slice(0, 3).join(','));
const b4BrowserBody = await page.evaluate(() => (document.querySelector('.fixed') || document.body).innerText);
check('Beta 4 content browser shows no FRC acronym', !/\bFRC\b/.test(b4BrowserBody));

check('zero uncaught page errors', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
await browser.close();

console.log(`\ntest-visual-smoke: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
