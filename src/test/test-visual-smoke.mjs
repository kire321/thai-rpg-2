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
//  3. BETA-2 RESULT LAYOUT: park a persisted beta-2 state on the FRC-result
//     screen and measure geometry — the acknowledge FAB must not overlap any
//     fixed footer, the dialogue must precede the scene in DOM order, and
//     the header pill must name the FRC (2026-12-08 user report).
//  4. BROWSER-LEVEL FIREWALL: with persisted betaVersion=2, tapping Beta 1
//     must render the beta-1 layout (no Lek footer, no beta-2 FAB).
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

await page.goto(BASE + '/', { waitUntil: 'load', timeout: 60000 });
await page.waitForSelector('text=Beta 1', { timeout: 60000 });
await page.reload({ waitUntil: 'load' });          // let the SW take control
await page.waitForSelector('text=Beta 1', { timeout: 60000 });

const brokenImgs = () => page.evaluate(() =>
  [...document.querySelectorAll('img')]
    .filter((im) => im.src && !(im.complete && im.naturalWidth > 0))
    .map((im) => im.src.split('/').slice(-2).join('/')));

await page.click('text=Beta 1');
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

// ---- LAYER 3: beta-2 result layout (2026-12-08 bug report) -----------------
// The user's screenshots showed the FRC-result FAB stranded behind the Lek
// footer, "FRC's move" in the header, and dialogue buried between the
// container list and the inventory. These are view-layer bugs no unit test
// can see — a headless browser must park on the actual screen and measure.
console.log('LAYER 3: beta-2 result layout — FAB clears the footer, dialogue tops the scene, header names the FRC');

// Park a persisted beta-2 state on the FRC-result screen of lvl_001.
await page.evaluate(() => {
  localStorage.setItem('thai-rpg-2-state', JSON.stringify({
    pageIndex: 0, isSettingsOpen: false, currentView: 'level', currentEpisodeId: 'ep_001',
    dateshift: 0, toast: null, betaVersion: 2,
    lvlPhase: 'result', lvlResultSource: 'frc', lvlQuestStage: 0,
    lvlInventory: [], lvlTurnIndex: 0, lvlTurnsTaken: 1,
    lvlResult: { speaker: 'char_bank', line: 'LAYOUT MARKER — the retender counts what the night sent back.', bubble: '' },
  }));
});
await page.reload({ waitUntil: 'load', timeout: 60000 });

// 2026-12-13: the floating play FAB is gone — the FRC result is acknowledged
// with the same in-flow continue button as every other phase.
const ackSel = '[data-testid="result-continue"]';
await page.waitForSelector(ackSel, { timeout: 30000 }).catch(() => {});
// The header/footer/marker mount a beat after the button — probing
// immediately races the render pass and reports spurious "missing elements".
await page.waitForTimeout(1500);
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
    const overlapY = f.bottom > r.top + 1 && f.top < r.bottom;
    const overlapX = f.right > r.left && f.left < r.right;
    if (overlapY && overlapX) return { ok: false, why: `overlaps a fixed footer (${Math.round(r.height)}px tall)` };
  }
  return { ok: true };
});
check('continue button does not overlap any fixed footer', ackClear.ok, ackClear.why || '');

const headerText = await page.evaluate(() => document.querySelector('header')?.textContent || '');
check('header pill names the FRC, never "FRC"', headerText.includes("Bank's move") && !headerText.includes("FRC's move"), headerText.trim().slice(0, 80));

const order = await page.evaluate(() => {
  const marker = [...document.querySelectorAll('p, span, div')].find((e) => e.children.length === 0 && e.textContent.includes('LAYOUT MARKER'));
  const footer = document.querySelector('div.fixed.bottom-0');
  if (!marker || !footer) return 'missing';
  return (marker.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING) ? 'dialogue-first' : 'footer-first';
});
check('dialogue renders above the scene/footer in DOM order', order === 'dialogue-first', order);

// ---- LAYER 5: FRC highlight is VISIBLE during the FRC's turn (2026-12-15) --
// User report, third round: "still no highlighting for the FRC's actions".
// Root cause was in our own code: B2Scene passed highlighted={!disabled && ...}
// — during the FRC's turn the whole scene is disabled, so the highlight was
// structurally impossible (the "enabled overrides selected" failure the user
// hypothesized, one level up). This layer parks the app on a real charTurn
// and checks COMPUTED STYLE, not class names — the highlighted row must render
// at full opacity with an indigo border while every other row is dimmed —
// and saves a screenshot for eyeballing.
console.log('LAYER 5: FRC turn — the FRC row highlights at full brightness, others stay dimmed');
{
  const lvl1 = cms('levels/lvl_001.json');
  // Seed A — turn 0: the FRC targets the queue board, which sits ON the plank
  // table, so the holder row highlights. (Turn 0's USED object — the basket —
  // is in no container at level start, so it cannot badge; that's seed B.)
  await page.evaluate((turn) => {
    localStorage.setItem('thai-rpg-2-state', JSON.stringify({
      pageIndex: 0, isSettingsOpen: false, currentView: 'level', currentEpisodeId: 'ep_001',
      dateshift: 0, toast: null, betaVersion: 2,
      lvlPhase: 'charTurn', lvlCurrentTurn: turn, lvlQuestStage: 0,
      lvlInventory: [], lvlTurnIndex: 0, lvlTurnsTaken: 1,
    }));
  }, lvl1.turns[0]);
  await page.reload({ waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('button:has-text("acts"), [data-testid="result-continue"]', { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(1500);

  const probe = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('[data-container-id]')].map((el) => {
      const cs = getComputedStyle(el);
      return {
        id: el.getAttribute('data-container-id'),
        border: cs.borderTopColor,
        opacity: cs.opacity,
        hl: el.getAttribute('data-frc-highlight'),
        tgt: el.getAttribute('data-frc-target'),
      };
    });
    const frcBadges = [...document.querySelectorAll('span[data-frc-highlight="true"][data-object-id]')]
      .map((b) => b.getAttribute('data-object-id'));
    return { rows, frcBadges };
  });
  const rows = probe.rows.filter((r) => r.id !== 'char_lek');
  const hlRows = rows.filter((r) => r.hl === 'true');
  check('FRC turn highlights BOTH the used-item holder row and target row', hlRows.length >= 2 && hlRows.some((r) => r.tgt === 'true'),
    JSON.stringify(hlRows).slice(0, 200));
  check('highlighted rows render at FULL brightness (opacity 1)', hlRows.every((r) => r.opacity === '1'));
  const dimmed = rows.filter((r) => r.hl !== 'true');
  check('every non-highlighted scene row stays dimmed (opacity 0.5)', dimmed.length > 0 && dimmed.every((r) => r.opacity === '0.5'));
  check('used item badge inside FRC container carries FRC highlight', probe.frcBadges.includes(lvl1.turns[0].uses), JSON.stringify(probe.frcBadges));

  const header5 = await page.evaluate(() => document.querySelector('header')?.textContent || '');
  check('header pill still names the FRC on their turn', header5.includes("Bank's move"), header5.trim().slice(0, 60));
  await page.screenshot({ path: '/mnt/agents/output/frc-highlight-check.png', fullPage: true });
  console.log('   [screenshot] /mnt/agents/output/frc-highlight-check.png');

  // Seed B — turn index 3: used object is still a signature object FRC holds;
  // highlight must land on that used object's badge by id.
  await page.evaluate((turn) => {
    localStorage.setItem('thai-rpg-2-state', JSON.stringify({
      pageIndex: 0, isSettingsOpen: false, currentView: 'level', currentEpisodeId: 'ep_001',
      dateshift: 0, toast: null, betaVersion: 2,
      lvlPhase: 'charTurn', lvlCurrentTurn: turn, lvlQuestStage: 0,
      lvlInventory: [], lvlTurnIndex: 3, lvlTurnsTaken: 4,
    }));
  }, lvl1.turns[3]);
  await page.reload({ waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('[data-container-id]', { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(1500);
  const hlBadgeIds = await page.evaluate(() =>
    [...document.querySelectorAll('span[data-frc-highlight="true"][data-object-id]')].map((b) => b.getAttribute('data-object-id')));
  check('turn 4 FRC used-object badge highlighted by id (object in FRC inventory)', hlBadgeIds.includes(lvl1.turns[3].uses), JSON.stringify(hlBadgeIds));
}

// ---- LAYER 6: 2026-12-21 items 4, 5, 6, 9 — computed styles, chips, labels, buttons ----
console.log('LAYER 6: single −1 chip, color inversion, continue labels, power-up buttons');
{
  // Park on beta-2 playerMove of lvl_001 with fresh default pockets (omit lvlInventory).
  await page.evaluate(() => {
    localStorage.setItem('thai-rpg-2-state', JSON.stringify({
      pageIndex: 0, isSettingsOpen: false, currentView: 'level', currentEpisodeId: 'ep_001',
      dateshift: 0, toast: null, betaVersion: 2,
      lvlPhase: 'playerMove', lvlQuestStage: 0,
      lvlInventory: [], lvlItemLocations: null,
    }));
  });
  // Use a level whose stage A item/target is known; clear inventory override by seeding locations.
  await page.evaluate(() => {
    const st = JSON.parse(localStorage.getItem('thai-rpg-2-state'));
    delete st.lvlInventory;
    delete st.lvlItemLocations;
    localStorage.setItem('thai-rpg-2-state', JSON.stringify(st));
  });
  await page.reload({ waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('[data-container-id]', { timeout: 30000 });
  await page.waitForTimeout(1200);

  // Item 5: every charger-bank badge has EXACTLY ONE −1 chip.
  const penaltyChips = await page.evaluate(() => {
    return [...document.querySelectorAll('[data-object-id="obj_charger_bank"]')].map((b) => {
      const reds = [...b.querySelectorAll('span')].filter((s) => s.textContent.trim() === '−1');
      return { badgeText: b.textContent, minusCount: reds.length };
    });
  });
  check('charger bank badge rendered in scene', penaltyChips.length >= 1, JSON.stringify(penaltyChips));
  check('charger bank has exactly ONE −1 mark', penaltyChips.every((x) => x.minusCount === 1 && (x.badgeText.match(/−1/g) || []).length === 1), JSON.stringify(penaltyChips));

  // Item 6: unselected row baseline, then tap row -> selected row foreground/background invert.
  const beforeSel = await page.evaluate(() => {
    const el = document.querySelector('[data-container-id="ctn_001_holder"]');
    const p = el.querySelector('p');
    return { bg: getComputedStyle(el).backgroundColor, fg: getComputedStyle(p).color, sel: el.getAttribute('data-selected') };
  });
  await page.click('[data-container-id="ctn_001_holder"]');
  await page.waitForTimeout(500);
  const afterSel = await page.evaluate(() => {
    const el = document.querySelector('[data-container-id="ctn_001_holder"]');
    const p = el.querySelector('p');
    return { bg: getComputedStyle(el).backgroundColor, fg: getComputedStyle(p).color, sel: el.getAttribute('data-selected') };
  });
  check('container selection sets data-selected=true and inverts background color',
    afterSel.sel === 'true' && afterSel.bg !== beforeSel.bg && afterSel.bg === 'rgb(15, 23, 42)' && beforeSel.bg === 'rgb(255, 255, 255)',
    JSON.stringify({ beforeSel, afterSel }));
  check('selected container title text color reverses to light on dark',
    afterSel.fg === 'rgb(255, 255, 255)' && beforeSel.fg !== afterSel.fg, JSON.stringify({ beforeSel, afterSel }));

  // Item 4: select a pocket item too -> drawer opens with adjacent power-up buttons.
  await page.evaluate(() => {
    localStorage.setItem('thai-rpg-2-state', JSON.stringify({
      pageIndex: 0, isSettingsOpen: false, currentView: 'level', currentEpisodeId: 'ep_001',
      dateshift: 0, toast: null, betaVersion: 2,
      lvlPhase: 'playerMove', lvlQuestStage: 0, lekPowerUps: { give: 2, keep: 0, work: 1 },
    }));
  });
  await page.reload({ waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('[data-container-id="char_lek"] [data-object-id]', { timeout: 30000 });
  await page.waitForTimeout(1000);

  // Item selection alone (one half) also inverts badge fg/bg — use stage A item directly.
  const sa = cms('levels/lvl_001.json').quest.stages[0];
  const badgeBefore = await page.evaluate((id) => {
    const el = document.querySelector(`[data-container-id="char_lek"] [data-object-id="${id}"]`);
    return { bg: getComputedStyle(el).backgroundColor, fg: getComputedStyle(el).color };
  }, sa.item);
  await page.click(`[data-container-id="char_lek"] [data-object-id="${sa.item}"]`);
  await page.waitForTimeout(400);
  const badgeAfter = await page.evaluate((id) => {
    const el = document.querySelector(`[data-container-id="char_lek"] [data-object-id="${id}"]`);
    return { bg: getComputedStyle(el).backgroundColor, fg: getComputedStyle(el).color, sel: el.getAttribute('data-selected') };
  }, sa.item);
  check('selected pocket item badge inverts foreground/background',
    badgeAfter.sel === 'true' && badgeAfter.bg === 'rgb(15, 23, 42)' && badgeAfter.fg === 'rgb(255, 255, 255)' && badgeAfter.bg !== badgeBefore.bg,
    JSON.stringify({ badgeBefore, badgeAfter }));

  await page.click(`[data-container-id="${sa.target}"]`);
  await page.waitForSelector('[data-testid="powerup-button-0"]', { timeout: 15000 });
  await page.waitForTimeout(600);

  const puBtns = await page.evaluate(() => [0, 1, 2].map((i) => {
    const b = document.querySelector(`[data-testid="powerup-button-${i}"]`);
    return { exists: !!b, disabled: b ? b.disabled : null, text: b ? b.textContent : '' };
  }));
  check('3 power-up buttons sit next to the 3 stance buttons', puBtns.every((b) => b.exists), JSON.stringify(puBtns));
  check('power-up button grayed out (disabled) when 0 copies owned', puBtns[1].disabled === true && puBtns[0].disabled === false && puBtns[2].disabled === false, JSON.stringify(puBtns));
  check('power-up button with 2 copies shows "2x candy bar" label', /2x candy bar/.test(puBtns[0].text), puBtns[0].text);

  // Lek result continue label: park on lvlPhase=result, resultSource=lek.
  await page.evaluate(() => {
    localStorage.setItem('thai-rpg-2-state', JSON.stringify({
      pageIndex: 0, isSettingsOpen: false, currentView: 'level', currentEpisodeId: 'ep_001',
      dateshift: 0, toast: null, betaVersion: 2,
      lvlPhase: 'result', lvlResultSource: 'lek', lvlQuestStage: 0, lvlResult: { speaker: null, line: 'LEK RESULT MARKER', bubble: '' },
    }));
  });
  await page.reload({ waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('[data-testid="result-continue"]', { timeout: 30000 });
  const lekContText = (await page.textContent('[data-testid="result-continue"]')).trim();
  check("Lek result continue button says continue to Bank's turn", lekContText === "continue to Bank's turn", lekContText);
}

// ---- LAYER 4: the firewall in the browser ----------------------------------
// A returning player whose persisted state says betaVersion=2 must still get
// the beta-1 layout when tapping Beta 1 (the 2026-12-08 beta-1 contamination
// the unit suite couldn't catch: every unit test starts from a fresh state).
console.log('LAYER 4: persisted beta-2 state must not leak into Beta 1 (the firewall)');
const homeBtn = await page.$('button[aria-label="Home — leave the night"]');
check('header home button renders during a level', !!homeBtn);
if (homeBtn) {
  // Resolve the home button by selector at click time — a stale
  // elementHandle detaches when the re-render race lands between $ and click.
  for (let i = 0; i < 6; i++) {
    try { await page.click('button[aria-label="Home — leave the night"]', { timeout: 4000 }); break; }
    catch (e) { await page.waitForTimeout(600); if (i === 5) throw e; }
  }
  await page.waitForSelector('text=Beta 1', { timeout: 15000 });
  // A re-render can detach the resolved element mid-click — retry briefly.
  for (let i = 0; i < 6; i++) {
    try { await page.click('text=Beta 1', { timeout: 4000 }); break; }
    catch (e) { await page.waitForTimeout(600); if (i === 5) throw e; }
  }
  await page.waitForTimeout(1500);
  const b1 = await page.evaluate(() => {
    const lekFooter = [...document.querySelectorAll('div.fixed.bottom-0')]
      .some((d) => d.offsetHeight > 0 && /pockets empty|lek/i.test(d.textContent));
    const fab = !!document.querySelector('[data-testid="result-continue"]');
    return { lekFooter, fab };
  });
  check('Beta 1 renders the beta-1 layout (no Lek footer)', !b1.lekFooter);
  check('Beta 1 renders no beta-2 result-acknowledge button', !b1.fab);
}

check('zero uncaught page errors', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
await browser.close();

console.log(`\ntest-visual-smoke: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
