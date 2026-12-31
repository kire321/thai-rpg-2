// FIRST-VISIT RACE TEST (v2 rewrite of test-first-visit.mjs) — same-origin,
// no mirror, no cmsBaseUrl seeding, NO reload: a single cold load must end
// with every referenced picture in the SW cache despite the SW-startup race.
//
// Original bug this guards: the prefetch fired before the page was
// SW-controlled, bypassed the SW entirely, cached NOTHING, and the log still
// claimed success. Detection: after ONE load the page must (a) be
// SW-controlled, (b) have the full expected picture set in lek2 asset caches,
// (c) have reported a COMPLETE (not INCOMPLETE) ensure pass.
//
// Run: node src/test/test-first-visit-v2.mjs  (serves dist itself on 8093)
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const DIST = process.argv[2] || new URL('../../dist', import.meta.url).pathname;
const PORT = 8093;
const BASE = `http://127.0.0.1:${PORT}`;
let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
  if (!cond) failures++;
};

// ---- expected picture set (mirrors Store.collectImageUrls) ---------------
const cms = (p) => join(DIST, 'cms', p);
const j = (p) => JSON.parse(readFileSync(cms(p), 'utf8'));
const chars = j('characters.json'), places = j('places.json'), tags = j('tags.json');
const levelIndex = j('level.json');
const expected = new Set();
const addPic = (pic) => {
  if (!pic) return;
  const u = pic.startsWith('/') ? `/cms${pic}` : `/cms/${pic}`;
  expected.add(u);
  if (u.includes('/img/') && !u.includes('/img/thumbs/')) expected.add(u.replace('/img/', '/img/thumbs/'));
};
for (const item of [...Object.values(chars), ...Object.values(places)]) addPic(item.picture);
for (const lvlRef of levelIndex.levels || []) {
  const lvl = j(join('levels', `${lvlRef.id || lvlRef}.json`));
  for (const o of Object.values(lvl.objects || {})) addPic(o.picture);
}
for (const t of Object.values(tags)) addPic(t.picture);
const b4Bundle = j('b4/bundle.json');
for (const lvl of Object.values(b4Bundle.levels || {})) {
  for (const o of Object.values(lvl.objects || {})) addPic(o.picture);
  for (const c of (lvl.containers || [])) addPic(c.picture);
}
addPic('/img/narrator.jpg');
addPic('/img/welcome.jpg');
addPic('/img/thumbs/narrator.jpg');
console.log(`expected picture set: ${expected.size} URLs`);

// ---- server --------------------------------------------------------------
const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', DIST], { stdio: 'ignore' });
for (let i = 0; i < 50; i++) {
  try { const r = await fetch(BASE + '/index.html'); if (r.ok) break; } catch {}
  await new Promise((r) => setTimeout(r, 200));
}

// ---- one single cold load, NO reload --------------------------------------
const browser = await chromium.launch({ headless: true, executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] });
const context = await browser.newContext({ serviceWorkers: 'allow' });
const page = await context.newPage();
let completeLogged = 0, incompleteLogged = 0;
page.on('console', (m) => {
  const t = m.text();
  if (/\[Images\]/.test(t)) console.log('   [page]', t.slice(0, 200));
  if (/Offline cache complete/.test(t)) completeLogged++;
  if (/Offline cache INCOMPLETE/.test(t)) incompleteLogged++;
});
page.on('pageerror', (e) => console.log('   [pageerror]', String(e).slice(0, 200)));

try {
  await page.goto(BASE + '/', { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('button:has-text("Beta 3")', { timeout: 90000 });

  // Wait for the ensure pass to report. With the levels race fixed there is
  // exactly ONE full-set pass ("Ensuring 78... complete"); the old two-pass
  // sequence (small characters/places pass, then a full pass only after a
  // reload) was itself the symptom of the bug this suite guards.
  const t0 = Date.now();
  while (completeLogged < 1 && Date.now() - t0 < 120000) await page.waitForTimeout(1000);

  const controlled = await page.evaluate(() => !!navigator.serviceWorker.controller);
  check('page ended SW-controlled after a single load', controlled);

  const missing = await page.evaluate(async (expectedArr) => {
    const have = new Set();
    for (const n of await caches.keys()) {
      if (!n.startsWith('lek2') || n.includes('content')) continue;
      const c = await caches.open(n);
      for (const k of await c.keys()) {
        if (k.url.includes('/cms/img/')) have.add(new URL(k.url).pathname);
      }
    }
    return expectedArr.filter((u) => !have.has(new URL(u, location.href).pathname));
  }, [...expected]);
  check('every referenced picture is cached after ONE load (no reload)', missing.length === 0,
    missing.length ? `missing: ${missing.slice(0, 5).join(', ')} (${missing.length})` : `${expected.size} URLs`);
  check('ensure pass reported COMPLETE (never INCOMPLETE)', completeLogged >= 1 && incompleteLogged === 0,
    `complete=${completeLogged} incomplete=${incompleteLogged}`);

  // Negative control: a ghost URL must NOT be cached (guards a vacuous pass).
  const ghost = await page.evaluate(async () => {
    for (const n of await caches.keys()) {
      if (!n.startsWith('lek2') || n.includes('content')) continue;
      const c = await caches.open(n);
      if (await c.match('/cms/img/ghost_never_cached.jpg', { ignoreSearch: true })) return true;
    }
    return false;
  });
  check('ghost image is not cached (negative control)', !ghost);
} finally {
  await browser.close();
  try { server.kill(); } catch {}
}
console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
