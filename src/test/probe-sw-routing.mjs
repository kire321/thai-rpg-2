// Probe: does playwright route interception affect service-worker fetches?
// If yes, "same-origin blocking" of specific images works via route.abort.
import { chromium } from 'playwright';

const BASE = 'http://127.0.0.1:8090';
const browser = await chromium.launch({ headless: true, executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] });
const context = await browser.newContext({ serviceWorkers: 'allow' });
const page = await context.newPage();
page.on('console', (m) => { const t = m.text(); if (/\[Images\]|\[SW\]/.test(t)) console.log('   [page]', t.slice(0, 160)); });

await page.goto(BASE + '/', { waitUntil: 'load', timeout: 60000 });
await page.waitForSelector('text=Start Episode', { timeout: 90000 });
// wait for ensure pass to finish: poll cache for narrator.jpg
const waitCached = async () => {
  for (let i = 0; i < 60; i++) {
    const ok = await page.evaluate(async () => {
      for (const n of await caches.keys()) {
        if (!n.startsWith('lek2') || n.includes('content')) continue;
        const c = await caches.open(n);
        if (await c.match('http://127.0.0.1:8090/cms/img/narrator.jpg', { ignoreSearch: true, ignoreVary: true })) return true;
      }
      return false;
    });
    if (ok) return true;
    await page.waitForTimeout(1000);
  }
  return false;
};
console.log('narrator cached:', await waitCached());

// delete the place_wat entry, then block its route and trigger repair
await page.evaluate(async () => {
  for (const n of await caches.keys()) {
    if (!n.startsWith('lek2') || n.includes('content')) continue;
    const c = await caches.open(n);
    for (const req of await c.keys()) {
      if (req.url.includes('place_wat')) await c.delete(req);
    }
  }
});
let routeHits = 0;
await context.route('**/img/place_wat.jpg*', (route) => { routeHits++; route.abort('connectionrefused'); });
console.log('route installed, triggering online event...');
await page.evaluate(() => window.dispatchEvent(new Event('online')));
// bypass repair throttle by calling ensure directly? just wait
for (let i = 0; i < 45; i++) {
  const back = await page.evaluate(async () => {
    for (const n of await caches.keys()) {
      if (!n.startsWith('lek2') || n.includes('content')) continue;
      const c = await caches.open(n);
      if (await c.match('http://127.0.0.1:8090/cms/img/place_wat.jpg', { ignoreSearch: true, ignoreVary: true })) return true;
    }
    return false;
  });
  if (back) { console.log(`place_wat re-cached after ${i}s DESPITE route abort (routeHits=${routeHits})`); break; }
  await page.waitForTimeout(1000);
}
console.log('final routeHits:', routeHits);
await browser.close();
