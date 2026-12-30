// test-image-freshness.mjs — REPRODUCES the third stale-art incident and proves
// the fix. Same staged-dist + Playwright vein as test-image-version-cache-v2.
//
// The bug (user report 2026-12-15, third time): a device that cached STALE
// bytes under the UNSTAMPED URL (/cms/img/narrator.jpg) never healed, because
// (a) the prefetch collector emitted unstamped URLs — the SW's exact-version
// check in cacheUrls() saw the stale entry as "alreadyCached" and skipped
// the re-fetch, and (b) the View requests ?v=ART_VERSION URLs, which fell back
// (ignoreSearch) to the stale unstamped bytes. Nothing ever revalidated.
//
// Scenario:
//   PHASE 1 "legacy device": narrator.jpg on the server is the OLD bytes;
//     first load caches whatever the current build requests.
//   PHASE 2 "poison": seed the SW cache directly with OLD bytes under the
//     UNSTAMPED URL — exactly the state legacy builds left behind (and a
//     faithful simulation of a device that migrated offline).
//   PHASE 3 "art update": narrator.jpg bytes are swapped for NEW bytes and
//     the build's ART_VERSION stamp is bumped (bundle + sw cache name, like a
//     real deploy). Reload.
//   ASSERT: the page receives the NEW bytes through the SW for the narrator
//     URL (old code served stale here — this assertion is the regression
//     net), the old unstamped variant is pruned after the pass, and no
//     ?v=-stale variant survives.
//
// Run: node src/test/test-image-freshness.mjs   (stages its own dist copy on 8097)
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const SRC_DIST = process.argv[2] || new URL('../../dist', import.meta.url).pathname;
const STAGE = '/tmp/fresh-dist';
const PORT = 8097;
const BASE = `http://127.0.0.1:${PORT}`;
const CURRENT_STAMP = fs.readFileSync(new URL('../../src/artVersion.ts', import.meta.url).pathname, 'utf8').match(/ART_VERSION\s*=\s*'([^']+)'/)[1];
const NEW_STAMP = CURRENT_STAMP + '-fresh9';
let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
  if (!cond) failures++;
};

// ---- staging --------------------------------------------------------------
fs.rmSync(STAGE, { recursive: true, force: true });
fs.cpSync(SRC_DIST, STAGE, { recursive: true });

const realNarrator = fs.readFileSync(path.join(STAGE, 'cms/img/narrator.jpg'));
// The "old" narrator: the loading thumb is a different, smaller jpeg —
// byte length is our old/new marker.
const oldNarrator = fs.readFileSync(path.join(STAGE, 'cms/img/thumbs/narrator.jpg'));
if (oldNarrator.length === realNarrator.length) {
  console.log('FATAL: marker bytes must differ in length');
  process.exit(2);
}
// PHASE 1: server serves OLD narrator bytes.
fs.writeFileSync(path.join(STAGE, 'cms/img/narrator.jpg'), oldNarrator);

function deployArtUpdate() {
  // PHASE 3: new bytes on the server + a fresh ART_VERSION stamp, plus a new
  // SW cache name so the shell re-installs. Crucially, a REAL deploy also
  // changes the bundle HASH: the new index.html references a filename no old
  // cache can satisfy, so the new code necessarily executes on first load.
  // Replaying the hash change here matters — with an unchanged name, the
  // old cache's copy of the module wins via the SW's legacy fallback and
  // the new page silently runs the PREVIOUS build (found 2026-12-16).
  fs.writeFileSync(path.join(STAGE, 'cms/img/narrator.jpg'), realNarrator);
  const assetsDir = STAGE; // Vite emits chunks flat into dist/ root
  let oldName = null, newName = null;
  for (const f of fs.readdirSync(assetsDir).filter((n) => n.endsWith('.js'))) {
    const p = path.join(assetsDir, f);
    let src = fs.readFileSync(p, 'utf8');
    if (src.includes(CURRENT_STAMP) && !src.includes('self.addEventListener')) {
      src = src.split(CURRENT_STAMP).join(NEW_STAMP);
      oldName = f;
      newName = f.replace(/\.js$/, '.fresh9.js');
      fs.writeFileSync(path.join(assetsDir, newName), src);
      fs.rmSync(p);
      console.log('   [stage] bumped ART_VERSION →', newName);
    }
  }
  if (oldName && newName) {
    for (const htmlName of fs.readdirSync(STAGE).filter((n) => n.endsWith('.html'))) {
      const hp = path.join(STAGE, htmlName);
      const txt = fs.readFileSync(hp, 'utf8');
      if (txt.includes(oldName)) fs.writeFileSync(hp, txt.split(oldName).join(newName));
    }
  }
  const swP = path.join(STAGE, 'sw.js');
  fs.writeFileSync(swP, fs.readFileSync(swP, 'utf8').replace(/lek2-[^']+/, (m) => m + '-fresh9'));
}

// ---- server + browser ------------------------------------------------------
const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', STAGE], { stdio: 'ignore' });
const stopServer = () => { try { server.kill(); } catch {} };
for (let i = 0; i < 50; i++) {
  try { const r = await fetch(BASE + '/index.html'); if (r.ok) break; } catch {}
  await new Promise((r) => setTimeout(r, 200));
}

const browser = await chromium.launch({ headless: true, executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] });
const context = await browser.newContext({ serviceWorkers: 'allow' });
let passSettled = 0;
const attach = (p) => {
  p.on('console', (m) => {
    const t = m.text();
    if (/\[Images\]|\[SW\]/.test(t)) console.log('   [page]', t.slice(0, 160));
    if (/Offline cache (complete|INCOMPLETE)/.test(t)) passSettled++;
  });
  p.on('pageerror', (e) => console.log('   [pageerror]', String(e).slice(0, 200)));
};
let page = await context.newPage();
attach(page);

const waitFor = async (fn, desc, timeout = 120000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const v = await fn().catch(() => null);
    if (v) return v;
    await page.waitForTimeout(1000);
  }
  console.log(`   (timeout waiting for ${desc})`);
  return null;
};
const waitForApp = () => page.waitForFunction(() => {
  const txt = document.body.innerText;
  if (/loading|กำลังโหลด/i.test(txt)) return false;
  return txt.includes('Start Episode') || txt.includes('Beta 3')
    || [...document.querySelectorAll('button')].some((b) => b.textContent.includes('Next'));
}, null, { timeout: 90000 });
// Bytes the page would receive for a URL, through the SW (cache-first path).
const fetchedLength = (url) => page.evaluate(async (u) => {
  const r = await fetch(u, { mode: 'cors' });
  return (await r.arrayBuffer()).byteLength;
}, url);

try {
  console.log('PHASE 1: legacy build — server serves OLD narrator bytes, first load');
  await page.goto(BASE + '/', { waitUntil: 'load', timeout: 60000 });
  await waitForApp();
  await page.reload({ waitUntil: 'load' });  // SW takes control
  await waitForApp();
  await page.waitForTimeout(4000); // let the ensure pass run

  const oldLen1 = await fetchedLength('/cms/img/narrator.jpg');
  check('PHASE 1: narrator serves the OLD bytes', oldLen1 === oldNarrator.length,
    `got ${oldLen1}, want ${oldNarrator.length}`);

  console.log('PHASE 2: poison — seed OLD bytes under the UNSTAMPED URL (legacy device state)');
  await page.evaluate(async (bytes) => {
    const names = await caches.keys();
    for (const n of names) {
      if (!n.startsWith('lek2') || n.includes('content')) continue;
      const c = await caches.open(n);
      // Stale bytes under the exact URL legacy builds cached.
      await c.put('/cms/img/narrator.jpg', new Response(new Uint8Array(bytes), { status: 200 }));
    }
  }, Array.from(oldNarrator));
  const oldLen2 = await fetchedLength('/cms/img/narrator.jpg');
  check('PHASE 2: unstamped URL now serves poisoned OLD bytes', oldLen2 === oldNarrator.length,
    `got ${oldLen2}`);

  console.log('PHASE 3: art update — NEW bytes on server, ART_VERSION bumped, reload');
  deployArtUpdate();
  // The staged sw.js cache name changed, so the new SW must install and take
  // control before the page runs the new bundle. A single reload can still be
  // served by the old SW (old index.html, old bundle, old stamp) — which is
  // exactly the legacy-device trap. Reload until the ACTIVE cache is the new
  // one, then settle.
  const activeCache = () => page.evaluate(() => new Promise((resolve) => {
    const h = (e) => {
      if (e.data && e.data.type === 'SW_STATS') {
        navigator.serviceWorker.removeEventListener('message', h);
        resolve(e.data.stats?.cacheName || null);
      }
    };
    // The SW replies via event.source.postMessage → the event fires on
    // navigator.serviceWorker, NOT on window.
    navigator.serviceWorker.addEventListener('message', h);
    navigator.serviceWorker.getRegistration()
      .then((r) => r?.active?.postMessage('GET_SW_STATS'))
      .catch(() => {});
    setTimeout(() => { navigator.serviceWorker.removeEventListener('message', h); resolve(null); }, 4000);
  }));
  // Explicit activation: kick reg.update(), wait for controllerchange (the new
  // SW calls skipWaiting, so activation is guaranteed once installed), then a
  // SINGLE reload. A reload loop hangs when the old SW is mid-install.
  const activation = await page.evaluate(() => new Promise((resolve) => {
    let done = false;
    const finish = (how) => { if (!done) { done = true; resolve(how); } };
    navigator.serviceWorker.addEventListener('controllerchange', () => finish('controllerchange'), { once: true });
    navigator.serviceWorker.getRegistration().then(async (r) => {
      if (!r) return finish('no-reg');
      r.update().catch(() => {});
      // Poll until the installing worker is gone (installed+activated or no update found)
      const t0 = Date.now();
      const poll = setInterval(() => {
        if (Date.now() - t0 > 90000) { clearInterval(poll); finish('install-timeout'); }
        else if (r.active?.scriptURL && !r.installing && !r.waiting) { clearInterval(poll); }
      }, 500);
      // If no new SW ever appears, bail after a while
      setTimeout(() => { clearInterval(poll); if (!done) finish('no-controllerchange'); }, 90000);
    }).catch(() => finish('eval-error'));
  }));
  console.log('   [stage] activation:', activation);
  // The SW is often busy installing right after controllerchange; poll
  // SW_STATS until the ACTIVE worker reports the fresh9 cache (up to 90s)
  // BEFORE navigating. A navigation that races the SW switch is served by
  // the OLD SW (old shell + old-stamped module from its cache), and
  // page.reload() can also restore the pre-update page from the back-forward
  // cache. Both failure modes look identical from the page side, so we
  // require the active cache to be confirmed first.
  let cacheName = null;
  for (let i = 0; i < 30 && !(cacheName && cacheName.includes('fresh9')); i++) {
    cacheName = await activeCache();
    if (cacheName && cacheName.includes('fresh9')) break;
    await page.waitForTimeout(3000);
  }
  console.log('   [stage] active SW cache:', cacheName);
  check('new SW (fresh9 cache) is active', !!cacheName && cacheName.includes('fresh9'), String(cacheName));
  // NOW load the app through the confirmed-new SW. Closing the page and
  // opening a fresh one (same context → same SW registration + caches)
  // eliminates every stale-context ghost: bfcache restore of the pre-update
  // page, raced navigations served by the old SW, and old-context probes.
  await page.close().catch(() => {});
  page = await context.newPage();
  attach(page);
  await page.goto(`${BASE}/?fresh=${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch((e) => {
    console.log('   [stage] navigation after activation failed:', e.message);
  });
  await waitForApp().catch(() => {});
  const narratorImgSrc = await page.evaluate(() =>
    [...document.querySelectorAll('img')].map((i) => i.src)
      .find((s) => s.includes('narrator.jpg')) || 'no-narrator-img');
  console.log('   [stage] narrator img on home screen:', narratorImgSrc);
  // The home screen may not show the narrator avatar at all — the stamp proof
  // is the prune pass running with current=fresh9 URLs plus the served
  // bundle bytes. Keep this as a log line, not a gate.
  // Served-bytes cross-check: the module the SW hands out must also be fresh9.
  const bundleStamp = await page.evaluate(async () => {
    const names = performance.getEntriesByType('resource')
      .map((e) => e.name).filter((n) => n.endsWith('.js') && !n.endsWith('sw.js'));
    for (const name of names) {
      const t = await (await fetch(name)).text();
      const m = t.match(/2026-\d\d-\d\d-[a-z0-9-]+/);
      if (m) return m[0];
    }
    return 'no-stamp-found';
  });
  console.log('   [stage] served bundle stamp:', bundleStamp);
  check('served bundle carries the fresh9 stamp', bundleStamp === NEW_STAMP, bundleStamp);

  const newLen = await waitFor(async () => {
    const n = await fetchedLength(`/cms/img/narrator.jpg?v=${NEW_STAMP}`);
    return n === realNarrator.length ? n : null;
  }, 'page receiving the NEW narrator bytes through the SW', 180000);
  check('REGRESSION NET: page receives the NEW narrator bytes through the SW',
    newLen === realNarrator.length,
    `got ${newLen}, want ${realNarrator.length} (old poison=${oldNarrator.length})`);

  // Debug: where does each narrator variant live, with what bytes?
  const dbgEntries = await page.evaluate(async () => {
    const rows = [];
    for (const n of await caches.keys()) {
      if (!n.startsWith('lek2') || n.includes('content')) continue;
      const c = await caches.open(n);
      for (const req of await c.keys()) {
        if (!req.url.includes('narrator.jpg')) continue;
        const resp = await c.match(req);
        rows.push({ cache: n, url: req.url, bytes: resp ? (await resp.clone().arrayBuffer()).byteLength : -1 });
      }
    }
    return rows;
  });
  console.log('   [debug] narrator cache entries:', JSON.stringify(dbgEntries));

  const variants = () => page.evaluate(async () => {
    const out = [];
    for (const n of await caches.keys()) {
      if (!n.startsWith('lek2') || n.includes('content')) continue;
      const c = await caches.open(n);
      for (const req of await c.keys()) {
        if (req.url.includes('/cms/img/narrator.jpg')) out.push(req.url);
      }
    }
    return out;
  });
  // The pruner runs at the END of the ensure pass — poll until the variant
  // set converges (the phase-3 pass re-downloads the whole stamped set, so
  // this can take a couple of minutes).
  const converged = await waitFor(async () => {
    const vs = await variants();
    return vs.length === 1 && vs[0].includes(NEW_STAMP) ? vs : null;
  }, 'prune convergence to the single current variant', 300000);
  check('exactly ONE narrator variant survives (the current stamp)',
    !!converged, JSON.stringify(converged || await variants()));

  const stampedSrcLive = await page.evaluate(async (stamp) => {
    let ic = false;
    for (const n of await caches.keys()) {
      if (!n.startsWith('lek2') || n.includes('content')) continue;
      const c = await caches.open(n);
      if (await c.match(`/cms/img/narrator.jpg?v=${stamp}`, { ignoreVary: true })) { ic = true; break; }
    }
    return ic;
  }, NEW_STAMP);
  check('fresh stamped narrator URL is cached in the SW', stampedSrcLive);

  // DOM-level proof: walk into an episode — the narrator screen renders the
  // narrator image through the SAME stamped URL machinery the prefetch used.
  // Home/loading screen images: every rendered content image must be decoded.
  const homeImgs = await page.evaluate(() =>
    [...document.querySelectorAll('img')]
      .filter((im) => im.src.includes('/cms/img/'))
      .map((im) => ({ src: im.src.split('/').pop() + (im.src.includes('?v=') ? '?' + im.src.split('?v=')[1].slice(0, 24) : ''), ok: im.complete && im.naturalWidth > 0 })));
  console.log('   [stage] home-screen imgs:', JSON.stringify(homeImgs));
  check('home screen renders decoded content images',
    homeImgs.length > 0 && homeImgs.every((i) => i.ok), JSON.stringify(homeImgs.filter((i) => !i.ok)));
  const start = await page.$('text=Start Episode');
  if (start) { await start.click(); await page.waitForTimeout(2000); }
  for (let i = 0; i < 4; i++) {
    const next = await page.$('button:has-text("Next")');
    if (!next) break;
    await next.click(); await page.waitForTimeout(800);
  }
  // In-episode images carry the numeric content stamp or the ART_VERSION
  // stamp — fresh by construction after the fingerprint/ART bump. Assert every
  // rendered content image is fully decoded; dump failures (a naturalWidth=0
  // here is exactly the user's "container images are missing" symptom).
  const epImgs = await page.evaluate(() =>
    [...document.querySelectorAll('img')]
      .filter((im) => im.src.includes('/cms/img/'))
      .map((im) => ({ src: im.src.split('/').pop() + (im.src.includes('?v=') ? '?' + im.src.split('?v=')[1].slice(0, 24) : ''), ok: im.complete && im.naturalWidth > 0 })));
  console.log('   [stage] episode imgs:', JSON.stringify(epImgs));
  check('episode renders decoded images at stamped URLs',
    epImgs.length > 0 && epImgs.every((i) => i.ok), JSON.stringify(epImgs.filter((i) => !i.ok)));

  const finalUnstamped = await fetchedLength('/cms/img/narrator.jpg');
  check('unstamped URL no longer serves the poisoned bytes',
    finalUnstamped !== oldNarrator.length,
    `got ${finalUnstamped}`);
} finally {
  await browser.close();
  stopServer();
}
console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
