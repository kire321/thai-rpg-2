// IMAGE VERSION / CONTENT-REGENERATION TEST
// (v2 rewrite of test-image-version-cache.mjs) — same-origin throughout.
//
// The original drove a CMS mirror and rewrote its content to simulate a
// regeneration that renamed every image. v2 has no CMS, so this rewrite
// stages a THROWAWAY COPY of dist and mutates the staged JSONs/files —
// the served origin stays one and the same.
//
// Scenario (mirrors the Oct-17 diagnostics bug family):
//   PHASE 1 "v1 content": pictures renamed to v1_<name>; first load caches
//     everything at stamp T1.
//   PHASE 2 "regeneration": current names restored (+touch), 2 images
//     unreachable → version bumps to T2, fresh URLs cached, v1_ orphans pruned.
//   PHASE 3 back online: repair fills the 2 gaps under CURRENT names.
//   PHASE 4 content touch (T3) + ALL images unreachable → offline with only
//     old-variant entries: SW must serve across ?v= stamps; ghosts still 503.
//   PHASE 5 back online: converge to exactly the current set at ?v=T3.
//   PHASE 6 unchanged reload: version stable, zero re-download churn.
//
// Run: node src/test/test-image-version-cache-v2.mjs
//      (stages its own dist copy on 8095, deletes it afterwards)
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const SRC_DIST = process.argv[2] || new URL('../../dist', import.meta.url).pathname;
const STAGE = '/tmp/iv2-dist';
const PRISTINE = '/tmp/iv2-dist-pristine';
const PORT = 8095;
const BASE = `http://127.0.0.1:${PORT}`;
// JSON-picture pair: content bumps re-stamp these (?v=T), so blocking
// them models the 'unreachable at refresh' device state. (The hardcoded
// narrator/welcome URLs carry no stamp and are legitimately already
// cached across versions — blocking narrator.jpg there proved that.)
const BLOCKED = ['place_wat.jpg', 'place_somtam_cart.jpg'];
// Level-object/container/tag/welcome pictures carry ART_VERSION; only
// character/place pictures are re-stamped with imageVersion (T). See Store.collectImageUrls.
const ART_VERSION = (fs.readFileSync(new URL('../artVersion.ts', import.meta.url), 'utf8').match(/ART_VERSION\s*=\s*'([^']+)'/) || [])[1];
let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
  if (!cond) failures++;
};

// ---- staging --------------------------------------------------------------
for (const d of [STAGE, PRISTINE]) fs.rmSync(d, { recursive: true, force: true });
fs.cpSync(SRC_DIST, STAGE, { recursive: true });
fs.cpSync(SRC_DIST, PRISTINE, { recursive: true });
const sj = (p) => JSON.parse(fs.readFileSync(path.join(STAGE, 'cms', p), 'utf8'));
const pj = (p) => JSON.parse(fs.readFileSync(path.join(PRISTINE, 'cms', p), 'utf8'));
const writeStage = (p, data) => fs.writeFileSync(path.join(STAGE, 'cms', p), JSON.stringify(data));

// Expected picture set under the CURRENT staged content (pathnames).
function expectedPaths(root) {
  const j = (p) => JSON.parse(fs.readFileSync(path.join(root, 'cms', p), 'utf8'));
  const out = new Set();
  const add = (pic) => {
    if (!pic) return;
    // Store.collectImageUrls prefixes CMS_BASE for absolute '/img/...' paths;
    // a leading slash is ORIGIN-absolute in URL resolution — join manually.
    const p = pic.startsWith('/') ? `/cms${pic}` : new URL(pic, BASE + '/cms/').pathname;
    out.add(p);
    if (p.includes('/img/') && !p.includes('/img/thumbs/')) out.add(p.replace('/img/', '/img/thumbs/'));
  };
  for (const it of [...Object.values(j('characters.json')), ...Object.values(j('places.json'))]) add(it.picture);
  for (const id of j('level.json').levels) {
    for (const o of Object.values(j(path.join('levels', `${id}.json`)).objects || {})) add(o.picture);
  }
  for (const t of Object.values(j('tags.json'))) add(t.picture);
  const b4b = j('b4/bundle.json');
  for (const L of Object.values(b4b.levels || {})) {
    for (const o of Object.values(L.objects || {})) add(o.picture);
    for (const c of (L.containers || [])) add(c.picture);
  }
  add('/img/narrator.jpg'); add('/img/welcome.jpg'); add('/img/thumbs/narrator.jpg');
  return out;
}
// Characters/places pictures ARE ?v-stamped by stampPictures(); level object
// pictures and the hardcoded narrator/welcome URLs are not — convergence
// rules differ accordingly.
function stampedPaths(root) {
  const j = (p) => JSON.parse(fs.readFileSync(path.join(root, 'cms', p), 'utf8'));
  const out = new Set();
  const add = (pic) => {
    if (!pic) return;
    const p = pic.startsWith('/') ? `/cms${pic}` : new URL(pic, BASE + '/cms/').pathname;
    out.add(p);
    if (p.includes('/img/') && !p.includes('/img/thumbs/')) out.add(p.replace('/img/', '/img/thumbs/'));
  };
  for (const it of [...Object.values(j('characters.json')), ...Object.values(j('places.json'))]) add(it.picture);
  return out;
}

// v1 content: same records, picture files renamed v1_<name> (files copied too)
function installV1Content() {
  for (const f of ['characters.json', 'places.json']) {
    const data = pj(f);
    for (const c of Object.values(data)) {
      const p = c.picture;
      if (!p) continue;
      const v1 = p.replace(/([^/]+)$/, 'v1_$1');
      for (const base of ['img', path.join('img', 'thumbs')]) {
        const srcF = path.join(PRISTINE, 'cms', base, path.basename(p));
        const dstF = path.join(STAGE, 'cms', base, `v1_${path.basename(p)}`);
        if (fs.existsSync(srcF)) fs.copyFileSync(srcF, dstF);
      }
      c.picture = v1;
    }
    writeStage(f, data);
  }
}
// current content + a marker edit so the fingerprint changes even when paths are identical
let touchCount = 0;
function installCurrentContent({ touch = false } = {}) {
  const chars = pj('characters.json');
  if (touch) {
    // Monotonic marker: toggling would make alternate touches byte-identical
    // to two phases back (same contentFingerprint → no imageVersion bump).
    const first = Object.values(chars)[0];
    first.name = first.name.replace(/ ✦.*$/, '') + ` ✦${++touchCount}`;
  }
  writeStage('characters.json', chars);
  writeStage('places.json', pj('places.json'));
}

// ---- server + browser ------------------------------------------------------
const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', STAGE], { stdio: 'ignore' });
for (let i = 0; i < 50; i++) {
  try { const r = await fetch(BASE + '/index.html'); if (r.ok) break; } catch {}
  await new Promise((r) => setTimeout(r, 200));
}

const browser = await chromium.launch({ headless: true, executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] });
const context = await browser.newContext({ serviceWorkers: 'allow' });
// 0 = allow, 1 = block the BLOCKED pair, 2 = block every /cms/img/ request
let blockMode = 0;
await context.route('**/cms/img/**', (route) => {
  const p = new URL(route.request().url()).pathname;
  if (blockMode === 2) return route.abort('connectionrefused');
  if (blockMode === 1 && BLOCKED.some((b) => p === `/cms/img/${b}`)) return route.abort('connectionrefused');
  return route.fallback();
});

const page = await context.newPage();
page.on('console', (m) => { const t = m.text(); if (/\[Images\]/.test(t)) console.log('   [page]', t.slice(0, 180)); });
page.on('pageerror', (e) => console.log('   [pageerror]', String(e).slice(0, 200)));

const cacheKeys = () => page.evaluate(async () => {
  const out = new Set();
  for (const n of await caches.keys()) {
    if (!n.startsWith('lek2') || n.includes('content')) continue;
    const c = await caches.open(n);
    for (const k of await c.keys()) if (k.url.includes('/cms/img/')) out.add(k.url);
  }
  return [...out];
});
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
  return txt.includes('Beta 3')
    || [...document.querySelectorAll('button')].some((b) => b.textContent.includes('Next'));
}, null, { timeout: 90000 });
const loadApp = async () => { await page.goto(BASE + '/', { waitUntil: 'load', timeout: 60000 }); await waitForApp(); };
const loadAppWithCachedShell = async () => {
  await loadApp();
  await page.reload({ waitUntil: 'load', timeout: 60000 });
  await waitForApp();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30000 });
};
const imageVersion = () => page.evaluate(() => JSON.parse(localStorage.getItem('thai-rpg-2-state') || '{}').imageVersion || 0);
const allExpectedCached = async (root) => {
  const want = expectedPaths(root);
  const have = new Set((await cacheKeys()).map((u) => new URL(u).pathname));
  return [...want].every((p) => have.has(p));
};

try {
  console.log('PHASE 1: v1 content (renamed pictures), online first load');
  installV1Content();
  await loadAppWithCachedShell();
  const v1 = await waitFor(() => allExpectedCached(STAGE).then((ok) => ok ? true : null), 'all v1 pictures cached');
  check('all v1 pictures cached on first load', !!v1);
  const T1 = await imageVersion();
  check('imageVersion bumped on content load', T1 > 0, `T1=${T1}`);

  console.log('PHASE 2: regeneration (current names + touch), 2 images unreachable');
  blockMode = 1;
  installCurrentContent({ touch: true });
  await loadApp();
  const T2 = await waitFor(async () => {
    const v = await imageVersion();
    return v !== T1 ? v : null;
  }, 'imageVersion bump to T2');
  check('imageVersion bumped on changed content', !!T2 && T2 !== T1, `T1=${T1} T2=${T2}`);
  // The prune pass runs at the END of doEnsureImagesCached — 'no v1_ keys'
  // doubles as the pass-settled signal (captured keys are then complete).
  const pruned = await waitFor(async () => {
    const ks = await cacheKeys();
    return ks.every((k) => !k.includes('v1_')) ? ks : null;
  }, 'pass settled (v1_ orphans pruned)');
  check('renamed v1 orphans pruned after the pass', !!pruned);
  const keys2 = pruned || (await cacheKeys());
  const have2 = new Set(keys2.map((u) => new URL(u).pathname));
  const cur2 = expectedPaths(STAGE);
  const missingBlocked = BLOCKED.filter((b) => have2.has(`/cms/img/${b}`));
  check('the 2 unreachable images are NOT cached (device state)', missingBlocked.length === 0,
    `unexpectedly cached: ${missingBlocked.join(', ') || 'none'}`);
  // The blocked pair's FULL-SIZE paths are legitimately missing (their
  // thumbs under /img/thumbs/ were never blocked and must be present).
  const blockedFull = new Set(BLOCKED.map((b) => `/cms/img/${b}`));
  const missingOther = [...cur2].filter((p) => !have2.has(p) && !blockedFull.has(p));
  check('the rest of the current set IS cached (only the blocked pair may be missing)', missingOther.length === 0,
    missingOther.slice(0, 4).join(', '));

  console.log('PHASE 3: back online — repair fills the gaps under CURRENT names');
  blockMode = 0;
  await loadApp();
  const healed = await waitFor(async () => {
    const have = new Set((await cacheKeys()).map((u) => new URL(u).pathname));
    return BLOCKED.every((b) => have.has(`/cms/img/${b}`)) ? true : null;
  }, 'repair caches the 2 missing images');
  check('verify-and-repair caches the 2 previously-missing images', !!healed);

  console.log('PHASE 4: touch (T3) + ALL images blocked → offline on old-variant entries');
  blockMode = 2;
  installCurrentContent({ touch: true });
  await loadApp();
  const T3 = await waitFor(async () => {
    const v = await imageVersion();
    return v !== T2 ? v : null;
  }, 'imageVersion bump to T3');
  check('imageVersion bumped again on touched content', !!T3 && T3 !== T2, `T2=${T2} T3=${T3}`);
  await page.waitForTimeout(4000); // let the (failing) pass settle
  await context.setOffline(true);
  await page.reload({ waitUntil: 'load', timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(4000);
  const probe = await page.evaluate(async () => {
    const pick = async (p) => {
      try { const r = await fetch(p); return r.status; } catch { return 'EXC'; }
    };
    return {
      cachedAtOldStamp: await pick('/cms/img/place_laundromat.jpg?v=9999999999999'),
      ghost: await pick('/cms/img/ghost_never_cached.jpg?v=9999999999999'),
    };
  });
  check('SW serves cached bytes across ?v= stamps (ignoreSearch fallback)', probe.cachedAtOldStamp === 200, `status=${probe.cachedAtOldStamp}`);
  check('truly-never-cached image 503s offline (negative control)', probe.ghost === 503, `status=${probe.ghost}`);
  const offlineImgs = await page.evaluate(() => {
    const imgs = [...document.querySelectorAll('img')].filter((im) => im.src.includes('/cms/img/'));
    return {
      total: imgs.length,
      broken: imgs.filter((im) => !(im.complete && im.naturalWidth > 0)).map((im) => im.src.split('/').pop()),
      placeholder: document.body.innerText.includes('retry pending'),
    };
  });
  check('welcome images decode offline on old-variant entries', offlineImgs.total > 0 && offlineImgs.broken.length === 0,
    offlineImgs.broken.join(', ') || `${offlineImgs.total} imgs`);
  check('no retry-pending placeholder offline', !offlineImgs.placeholder);

  console.log('PHASE 5: back online — converge to exactly the current set at ?v=T3');
  await context.setOffline(false);
  blockMode = 0;
  await loadApp();
  let diag = null;
  const converged = await waitFor(async () => {
    const ks = await cacheKeys();
    const want = expectedPaths(STAGE);
    const have = new Set(ks.map((u) => new URL(u).pathname));
    // Stamped-required: characters/places (+thumbs). Everything else
    // (level objects, narrator/welcome) is legitimately unstamped.
    const stampedReq = stampedPaths(STAGE);
    const badKeys = ks.filter((k) => {
      const u = new URL(k);
      if (u.search.includes(`v=${T3}`)) return false;
      if (!stampedReq.has(u.pathname) && (!u.search || u.search === `?v=${ART_VERSION}`)) return false; // fine
      return true; // wrong stamp, or missing stamp on a stamped path
    });
    const missing = [...want].filter((p) => !have.has(p));
    diag = { total: ks.length, missing: missing.slice(0, 6), badKeys: badKeys.slice(0, 6) };
    return missing.length === 0 && ks.every((k) => !k.includes('v1_')) && badKeys.length === 0 ? ks : null;
  }, 'cache converges to the current set at T3');
  if (!converged) console.log('   [converge-diag]', JSON.stringify(diag));
  check('every current picture cached, no orphans, no stale stamps', !!converged,
    converged ? `${converged.length} keys` : 'did not converge');

  console.log('PHASE 6: unchanged reload — version stable, zero churn');
  await loadApp();
  await page.waitForTimeout(5000);
  const T4 = await imageVersion();
  const keys6 = await cacheKeys();
  const stampedReq6 = stampedPaths(STAGE);
  const clean6 = keys6.every((k) => {
    const u = new URL(k);
    if (u.search.includes(`v=${T3}`)) return true;
    return !stampedReq6.has(u.pathname) && (!u.search || u.search === `?v=${ART_VERSION}`);
  });
  check('imageVersion NOT re-bumped on unchanged content', T4 === T3, `T3=${T3} T4=${T4}`);
  check('image cache keys untouched (no re-download churn)', !!converged && keys6.length === converged.length && clean6,
    `${keys6.length} keys`);
} finally {
  await context.setOffline(false).catch(() => {});
  await browser.close();
  try { server.kill(); } catch {}
  for (const d of [STAGE, PRISTINE]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} }
}
console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
