// Unified test runner for the maintained Beta 3 + Beta 4 suite (Beta 1 and Beta 2 removed).
// Runs content validators, unit/integration node suites, and maintained browser
// suites against a fresh production build. Exits non-zero on any failure.
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function runCmd(label, cmd, args, timeoutMs = 240000) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    console.log(`\n=== [START] ${label} ===`);
    const child = spawn(cmd, args, { cwd: ROOT, stdio: 'inherit' });
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
    }, timeoutMs);
    child.on('close', (code) => {
      clearTimeout(timer);
      const sec = ((Date.now() - t0) / 1000).toFixed(1);
      const ok = code === 0;
      console.log(`=== [${ok ? 'PASS' : 'FAIL'}] ${label} (exit ${code}, ${sec}s) ===`);
      resolve({ label, ok, code, sec });
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      console.error(`spawn error for ${label}:`, err.message);
      resolve({ label, ok: false, code: -1, sec: '0' });
    });
  });
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

const results = [];
results.push(await runCmd('validate:content (b3v3 + b4)', 'npm', ['run', 'validate:content'], 180000));
if (!results[0].ok) {
  console.log('Content validation failed — aborting remaining suites.');
  process.exit(1);
}

for (const f of [
  'test.mjs',
  'test-beta3.mjs',
  'test-b3v3-round.mjs',
  'test-b3v4-round.mjs',
  'test-beta4.mjs',
  'test-b4v5-round.mjs',
]) {
  results.push(await runCmd(f, 'node', [`src/test/${f}`], 180000));
}

// Fresh build before browser suites
results.push(await runCmd('production build (tsc + vite)', 'npm', ['run', 'build'], 240000));
const buildOk = results[results.length - 1].ok;
if (buildOk) {
  // Visual smoke expects an external static server; give it a dedicated free port.
  const port = await getFreePort();
  const srv = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1', '--directory', 'dist'], {
    cwd: ROOT, stdio: 'ignore',
  });
  // Wait briefly for server readiness
  for (let i = 0; i < 30; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/app.html`); if (r.ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  try {
    results.push(await runCmd('test-visual-smoke.mjs (browser DOM)', 'node', ['src/test/test-visual-smoke.mjs', `http://127.0.0.1:${port}`], 240000));
  } finally {
    try { srv.kill(); } catch {}
  }

  // Self-contained browser suites (each stages/serves dist itself on its own port).
  for (const f of [
    'test-offline-images-v2.mjs',
    'test-first-visit-v2.mjs',
    'test-legacy-cache-v2.mjs',
    'test-image-version-cache-v2.mjs',
    'test-image-freshness.mjs',
  ]) {
    results.push(await runCmd(f, 'node', [`src/test/${f}`], 240000));
  }
}

console.log('\n==================== TEST SUMMARY ====================');
let failed = 0;
for (const r of results) {
  if (!r.ok) failed++;
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.label}  (${r.sec}s)`);
}
console.log(`${results.length - failed}/${results.length} suites passed`);
process.exit(failed ? 1 : 0);
