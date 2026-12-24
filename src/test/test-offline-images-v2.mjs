// USER JOURNEY TEST (v2 rewrite of test-offline-images.mjs) — same-origin,
// NO CMS mirror, NO cmsBaseUrl seeding (v2 has no CMS layer; D4.2).
//
// Original journey (kept): load online with 2 images unreachable → network
// recovers → repair fills the gaps → device offline → app boots + episode
// plays with zero broken images / zero 'retry pending' placeholders.
//
// Same-origin blocking: Playwright route interception DOES intercept
// service-worker fetches (verified 2026-11-24 with a probe: an aborted
// route stayed missing from the SW cache despite the file being served),
// so the old mirror's `block=` control is replaced by context.route, and
// airplane mode is context.setOffline(true) — both same-origin faithful.
//
// New coverage the mirror version could not see: the WELCOME screen and
// every avatar thumb offline (CachedImage + thumbUrl() are View-side, so
// a prefetch list that only trusts JSON leaves them permanently broken —
// this suite caught exactly that: pruneStaleImageVariants reaped
// welcome.jpg as an "orphan" on every second pass).
//
// Interactions mirror test-visual-smoke.mjs (never click unknown buttons —
// a stray click opens the long-press bottom sheet and swallows the flow).
//
// Run: node src/test/test-offline-images-v2.mjs  (serves dist itself on 8092)
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';

const DIST = process.argv[2] || new URL('../../dist', import.meta.url).pathname;
const PORT = 8092;
const BASE = `http://127.0.0.1:${PORT}`;
const BLOCKED = ['narrator.jpg', 'place_wat.jpg'];
let failures = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
  if (!cond) failures++;
};

// ---- server --------------------------------------------------------------
const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', DIST], { stdio: 'ignore' });
const stopServer = () => { try { server.kill(); } catch {} };
for (let i = 0; i < 50; i++) {
  try { const r = await fetch(BASE + '/index.html'); if (r.ok) break; } catch {}
  await new Promise((r) => setTimeout(r, 200));
}

// ---- browser --------------------------------------------------------------
const browser = await chromium.launch({ headless: true, executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] });
const context = await browser.newContext({ serviceWorkers: 'allow' });
// Same-origin blocking with a toggle: aborts every /cms/img/<name> request
// (page-level AND service-worker-level) while `blocking` is on.
let blocking = true;
await context.route(`**/cms/img/${BLOCKED[0]}*`, (route) => blocking ? route.abort('connectionrefused') : route.fallback());
await context.route(`**/cms/img/${BLOCKED[1]}*`, (route) => blocking ? route.abort('connectionrefused') : route.fallback());

const page = await context.newPage();
let completePasses = 0;
let incompleteLogged = false;
page.on('console', (m) => {
  const t = m.text();
  if (/\[Images\]/.test(t)) console.log('   [page]', t.slice(0, 200));
  if (/Offline cache complete/.test(t)) completePasses++;
  if (/Offline cache INCOMPLETE/.test(t)) incompleteLogged = true;
});
page.on('pageerror', (e) => console.log('   [pageerror]', String(e).slice(0, 200)));

const cacheKeys = () => page.evaluate(async () => {
  const out = new Set();
  for (const n of await caches.keys()) {
    if (!n.startsWith('lek2') || n.includes('content')) continue;
    const c = await caches.open(n);
    for (const k of await c.keys()) if (k.url.includes('/cms/img/')) out.add(new URL(k.url).pathname);
  }
  return [...out];
});
const waitFor = async (fn, desc, timeout = 90000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const v = await fn().catch(() => null);
    if (v) return v;
    await page.waitForTimeout(1000);
  }
  console.log(`   (timeout waiting for ${desc})`);
  return null;
};
// Ready = real content rendered (welcome or episode), never the loading screen.
const waitForApp = () => page.waitForFunction(() => {
  const txt = document.body.innerText;
  if (/loading|กำลังโหลด/i.test(txt)) return false;
  return txt.includes('Beta 1')
    || [...document.querySelectorAll('button')].some((b) => b.textContent.includes('Next'));
}, null, { timeout: 90000 });
const imgState = () => page.evaluate(() => {
  const imgs = [...document.querySelectorAll('img')].filter((im) => im.src.includes('/cms/img/'));
  return {
    total: imgs.length,
    broken: imgs.filter((im) => !(im.complete && im.naturalWidth > 0)).map((im) => im.src.split('/').pop()),
    placeholder: document.body.innerText.includes('retry pending'),
  };
});
// One safe step of episode flow (same button vocabulary as visual-smoke).
const stepEpisode = async () => {
  const show = await page.$('button:has-text("Show Answer")');
  if (show) { await show.click(); await page.waitForTimeout(500); return true; }
  const grade = await page.$('button:has-text("Good")');
  if (grade) { await grade.click(); await page.waitForTimeout(800); return true; }
  const cont = await page.$('button:has-text("acts"), button:has-text("continue"), button:has-text("Your move")');
  if (cont) { await cont.click(); await page.waitForTimeout(800); return true; }
  const next = await page.$('button:has-text("Next")');
  if (next) { await next.click(); await page.waitForTimeout(900); return true; }
  return false;
};

try {
  console.log('STEP 1: online load with 2 images same-origin-blocked (transient failure)');
  await page.goto(BASE + '/', { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('button:has-text("Beta 1")', { timeout: 90000 });
  await page.reload({ waitUntil: 'load' }); // shell cached through SW (needed to boot offline later)
  await waitForApp();
  // Ensure passes are sequential through the SW (small first pass, then the
  // full set once levels land); wait for the full-set pass to report.
  await waitFor(async () => {
    const ks = await cacheKeys();
    return ks.length >= 30 && (completePasses >= 2 || incompleteLogged) ? ks : null;
  }, 'full ensure pass with blocked images failing');
  const keys1 = await cacheKeys();
  // Match the full-size path only: `/img/thumbs/<name>` also contains the
  // basename but is a different file (and was NOT route-blocked).
  const blockedMissing = BLOCKED.filter((b) => !keys1.some((k) => k.includes(`/img/${b}`)));
  check('setup: blocked images are indeed NOT in the SW cache', blockedMissing.length === BLOCKED.length,
    `missing=${JSON.stringify(blockedMissing)}`);
  check('the rest of the image set IS cached', keys1.length >= 30, `${keys1.length} keys`);

  console.log('STEP 2: network recovers — repair must re-cache the gaps while online');
  blocking = false;
  await page.reload({ waitUntil: 'load' }); // fresh unthrottled ensure pass
  await waitForApp();
  const healed = await waitFor(async () => {
    const ks = await cacheKeys();
    return BLOCKED.every((b) => ks.some((k) => k.includes(`/img/${b}`))) ? ks : null;
  }, 'repair pass re-caches blocked images');
  check('verify-and-repair caches the 2 previously-missing images', !!healed);

  console.log('STEP 3: airplane mode — app boots offline from SW cache');
  await context.setOffline(true);
  await page.reload({ waitUntil: 'load', timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(4000);
  const booted = await page.evaluate(() => document.body.innerText.length > 50);
  check('app boots offline', booted);

  console.log('STEP 4: welcome screen offline — mural + thumbs must decode');
  const welcome = await imgState();
  check('welcome screen images decode offline', welcome.total > 0 && welcome.broken.length === 0,
    `${welcome.total} imgs, broken: ${welcome.broken.join(', ') || 'none'}`);
  check('no retry-pending placeholder on welcome screen offline', !welcome.placeholder);

  console.log('STEP 5: play an episode offline — every image must render from cache');
  const start = await page.$('button:has-text("Beta 1")');
  if (start) { await start.click(); await page.waitForTimeout(2000); }
  const broken = new Set();
  let placeholders = 0, taps = 0, sawImage = false;
  for (let i = 0; i < 30; i++) {
    const st = await imgState();
    sawImage = sawImage || st.total > 0;
    st.broken.forEach((b) => broken.add(b));
    if (st.placeholder) placeholders++;
    if (!(await stepEpisode())) break;
    taps++;
  }
  check('episode screens showed images (non-vacuous)', sawImage);
  check(`no broken images across ${taps} offline taps`, broken.size === 0, [...broken].slice(0, 5).join(', '));
  check('no retry-pending placeholders while playing offline', placeholders === 0, `${placeholders}`);

  // Negative control: a genuinely never-cached image MUST 503 offline —
  // proves the offline simulation is real, not a no-op pass.
  const ghost = await page.evaluate(async () => {
    const r = await fetch('/cms/img/ghost_never_cached.jpg', { mode: 'cors' }).catch((e) => ({ status: 'EXC' }));
    return r.status;
  });
  check('never-cached image 503s offline (negative control)', ghost === 503, `status=${ghost}`);
} finally {
  await context.setOffline(false).catch(() => {});
  await browser.close();
  stopServer();
}
console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
