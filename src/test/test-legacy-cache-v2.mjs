// LEGACY CACHE TEST (v2 rewrite of test-legacy-cache.mjs) — same-origin,
// no mirror. Models a device whose image was cached by a SUPERSEDED lek2 SW
// (old cache name) and exists in NO current cache.
//
// Original guarantee this guards: findInAnyCache() must serve entries across
// cache generations (old cache names are a fallback for offline image
// loading, matched ignoreVary + ignoreSearch) and migrate them into the
// current cache on the next online hit. v1's 'thai-rpg*' purge and the
// content cache are never touched.
//
// Run: node src/test/test-legacy-cache-v2.mjs  (serves dist itself on 8094)
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const DIST = process.argv[2] || new URL('../../dist', import.meta.url).pathname;
const PORT = 8094;
const BASE = `http://127.0.0.1:${PORT}`;
const LEGACY_CACHE = 'lek2-2026-11-23-paksoi-v3'; // superseded lek2-era SW cache name
const LEGACY_IMG = '/cms/img/place_somtam_cart.jpg';
let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
  if (!cond) failures++;
};
const CURRENT_CACHE = /const CACHE_NAME = '([^']+)'/.exec(readFileSync(join(DIST, 'sw.js'), 'utf8'))[1];
console.log('current cache:', CURRENT_CACHE);

// ---- server --------------------------------------------------------------
const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', DIST], { stdio: 'ignore' });
for (let i = 0; i < 50; i++) {
  try { const r = await fetch(BASE + '/index.html'); if (r.ok) break; } catch {}
  await new Promise((r) => setTimeout(r, 200));
}

const browser = await chromium.launch({ headless: true, executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] });
const context = await browser.newContext({ serviceWorkers: 'allow' });
const page = await context.newPage();

try {
  // Two online loads: the second routes the shell through the SW so the app
  // can boot offline, and guarantees the page is SW-controlled.
  await page.goto(BASE + '/', { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('button:has-text("Beta 3")', { timeout: 90000 });
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('button:has-text("Beta 3")', { timeout: 90000 });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30000 });

  // Seed the legacy state: image present ONLY in the old cache name.
  const setup = await page.evaluate(async ({ LEGACY_CACHE, LEGACY_IMG }) => {
    const resp = await fetch(LEGACY_IMG);
    if (!resp.ok) return { error: 'source fetch failed: ' + resp.status };
    const legacy = await caches.open(LEGACY_CACHE);
    await legacy.put(LEGACY_IMG, resp.clone());
    for (const n of await caches.keys()) {
      if (!n.startsWith('lek2') || n.includes('content') || n === LEGACY_CACHE) continue;
      const c = await caches.open(n);
      for (const req of await c.keys()) {
        if (new URL(req.url).pathname === LEGACY_IMG) await c.delete(req);
      }
    }
    const legacyHas = !!(await legacy.match(LEGACY_IMG));
    return { legacyHas };
  }, { LEGACY_CACHE, LEGACY_IMG });
  check('setup: image stored ONLY in the legacy cache', setup.legacyHas === true, JSON.stringify(setup));

  console.log('airplane mode: legacy entry must still serve through the SW');
  await context.setOffline(true);
  const offline = await page.evaluate(async (LEGACY_IMG) => {
    try {
      const r = await fetch(LEGACY_IMG);
      const blob = await r.blob();
      return { status: r.status, size: blob.size };
    } catch (e) { return { error: String(e).slice(0, 100) }; }
  }, LEGACY_IMG);
  check('legacy entry serves offline (cross-cache fallback)', offline.status === 200 && offline.size > 1000,
    JSON.stringify(offline));
  const ghost = await page.evaluate(async () => {
    const r = await fetch('/cms/img/ghost_never_cached.jpg').catch(() => ({ status: 'EXC' }));
    return r.status;
  });
  check('never-cached image 503s offline (negative control)', ghost === 503, `status=${ghost}`);

  console.log('back online: the SW migrates the legacy entry into the current cache');
  await context.setOffline(false);
  const onlineStatus = await page.evaluate(async (LEGACY_IMG) => (await fetch(LEGACY_IMG)).status, LEGACY_IMG);
  check('online hit serves 200', onlineStatus === 200, `status=${onlineStatus}`);
  // Migration is a BACKGROUND side effect of the fetch handler — poll.
  const migrated = await (async () => {
    const t0 = Date.now();
    while (Date.now() - t0 < 15000) {
      const m = await page.evaluate(async ({ LEGACY_IMG, CURRENT_CACHE }) => ({
        cur: !!(await (await caches.open(CURRENT_CACHE)).match(LEGACY_IMG, { ignoreSearch: true, ignoreVary: true })),
        old: !!(await (await caches.open('lek2-2026-11-23-paksoi-v3')).match(LEGACY_IMG, { ignoreSearch: true })),
      }), { LEGACY_IMG, CURRENT_CACHE });
      if (m.cur) return m;
      await page.waitForTimeout(500);
    }
    return null;
  })();
  check('entry migrated into the current cache', !!migrated);
  check('legacy copy untouched (purge is the app\'s own decision, not the SW\'s)', !!migrated && migrated.old === true);
} finally {
  await context.setOffline(false).catch(() => {});
  await browser.close();
  try { server.kill(); } catch {}
}
console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
