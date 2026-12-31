#!/usr/bin/env node
// ota-release.mjs — publish a web-layer OTA bundle for the Thai RPG 2 Android app.
//
// What it does:
//   1. bumps ota-version.json (or takes --version X.Y.Z.N)
//   2. builds the web bundle (npm run build)
//   3. hashes every bundle file (SHA-256), ECDSA-signs the manifest (P-256,
//      private key from OTA_SIGNING_KEY_PATH, default the project keystore)
//   4. (re)creates the GitHub release tagged `ota` on kire321/thai-rpg-2 with
//      manifest.json + all bundle files as assets
//
// The app (src/ota/client.ts) polls the manifest, verifies the signature
// against the baked-in public key, downloads/verifies/swap into
// files/ota/current, and the bootloader boots it with crash-rollback.
//
// thai-rpg-2 vs freeder: this app's bundle has NESTED paths (cms/levels/*.json).
// GitHub release ASSET names cannot contain '/', so each file gets a flat
// `asset` name (slashes → dots) for upload/download while the manifest records
// the real bundle `path` used on disk. The client downloads by `asset` and
// writes to `path`.
//
// Secrets: GitHub PAT from env THAIRPG_GITHUB_PAT or GH_PAT (never hardcoded,
// never committed). Signing key likewise env-overridable.
//
// Usage: node scripts/ota-release.mjs [--version X.Y.Z.N] [--dry-run]

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const DIST = path.join(ROOT, 'dist');
const REPO = 'kire321/thai-rpg-2';
const TAG = 'ota';
const KEY_PATH = process.env.OTA_SIGNING_KEY_PATH || '/mnt/agents/keystore/thairpg2-ota-signing-private.pem';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const versionIdx = args.indexOf('--version');
if (!fs.existsSync(KEY_PATH)) {
  console.error(`signing key not found: ${KEY_PATH} (set OTA_SIGNING_KEY_PATH)`);
  process.exit(1);
}

// --- 1. version bump ---
const versionFile = path.join(ROOT, 'ota-version.json');
const current = JSON.parse(fs.readFileSync(versionFile, 'utf8')).version;
let version = current;
if (versionIdx >= 0) {
  version = args[versionIdx + 1];
} else {
  const parts = current.split('.');
  parts[parts.length - 1] = String(parseInt(parts[parts.length - 1], 10) + 1);
  version = parts.join('.');
}
if (!/^\d{4}\.\d{2}\.\d{2}\.\d+$/.test(version)) {
  console.error(`version must look like 2026.12.24.1, got: ${version}`);
  process.exit(1);
}
console.log(`OTA release: ${current} -> ${version}${dryRun ? ' (dry run)' : ''}`);
fs.writeFileSync(versionFile, JSON.stringify({ version }, null, 2) + '\n');

// --- 2. build ---
console.log('building…');
execFileSync('npm', ['run', 'build'], { cwd: ROOT, stdio: 'inherit' });

// --- 3. collect + hash files ---
// The update bundle is the full app EXCEPT the bootloader (index.html) and
// sw.js (native WebView registers no service worker). app.html becomes the
// bundle's index.html. The PWA manifest.json is ALSO skipped: the signed OTA
// manifest occupies the 'manifest.json' asset name.
const SKIP = new Set(['index.html', 'sw.js', 'manifest.json']);
// GitHub allows max 1,000 release assets. Shipping 840 extra thumbnails for the
// 420 new b4 art files would exceed it; native thumb <img>s fall back to the full
// image via onError, and PWA keeps all thumbs in dist on GitHub Pages.
const SKIP_B4_THUMB_RE = /^$/;
const files = [];
const walk = (dir, prefix) => {
  for (const name of fs.readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const full = path.join(dir, name);
    const rel = prefix ? `${prefix}/${name}` : name;
    if (fs.statSync(full).isDirectory()) walk(full, rel);
    else if (!SKIP.has(rel) && !SKIP_B4_THUMB_RE.test(rel)) files.push({ rel, full });
  }
};
walk(DIST, '');

const entries = [];
const contents = new Map();
for (const f of files) {
  const buf = fs.readFileSync(f.full);
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  let bundlePath = f.rel;
  if (f.rel === 'app.html') bundlePath = 'index.html';
  // GitHub asset names reject '/': flat upload name, real path on disk.
  const asset = bundlePath.replace(/\//g, '.');
  entries.push({ path: bundlePath, asset, sha256 });
  contents.set(asset, buf);
}
entries.sort((a, b) => a.path.localeCompare(b.path));
// version.txt lets the bootloader name a rolled-back update
entries.push({ path: 'version.txt', asset: 'version.txt', sha256: crypto.createHash('sha256').update(version).digest('hex') });
contents.set('version.txt', Buffer.from(version, 'utf8'));

// --- 4. sign ---
// crypto.sign returns a DER-encoded ECDSA signature, but WebCrypto
// subtle.verify (used by src/ota/client.ts in the WebView) expects the raw
// IEEE-P1363 form r||s — a DER sig always fails client-side verification
// with "signature mismatch". Convert before publishing.
function derToRawEcdsa(sig) {
  let off = 0;
  if (sig[off++] !== 0x30) throw new Error('bad DER: not a sequence');
  const seqLen = sig[off++];
  if (seqLen & 0x80) throw new Error('bad DER: long-form length');
  if (sig[off++] !== 0x02) throw new Error('bad DER: r');
  const lenR = sig[off++];
  const r = sig.subarray(off, off + lenR); off += lenR;
  if (sig[off++] !== 0x02) throw new Error('bad DER: s');
  const lenS = sig[off++];
  const s = sig.subarray(off, off + lenS);
  // DER integers are signed: a leading 0x00 pad appears when the high bit of
  // the first byte is set. Strip it (possibly more than one, defensively)
  // before the 32-byte P-256 check — unpadded the int can never exceed 32.
  const strip = (b) => { let i = 0; while (i < b.length - 1 && b[i] === 0) i++; return b.subarray(i); };
  const rRaw = strip(r);
  const sRaw = strip(s);
  if (rRaw.length > 32 || sRaw.length > 32) throw new Error('bad DER: P-256 ints too long');
  const raw = Buffer.alloc(64);
  rRaw.copy(raw, 32 - rRaw.length);
  sRaw.copy(raw, 64 - sRaw.length);
  return raw;
}
const payload = JSON.stringify({ version, files: entries });
const privateKey = crypto.createPrivateKey(fs.readFileSync(KEY_PATH));
const signatureDer = crypto.sign('sha256', Buffer.from(payload), privateKey);
const signature = derToRawEcdsa(signatureDer).toString('base64');
const manifest = { version, files: entries, signature };

// self-check: verify with the public key the app embeds (DER form, OpenSSL)
const pub = crypto.createPublicKey(privateKey).export({ format: 'jwk' });
const ok = crypto.verify('sha256', Buffer.from(payload), crypto.createPublicKey({ key: pub, format: 'jwk' }), signatureDer);
if (!ok) { console.error('self-verification failed'); process.exit(1); }
console.log(`manifest: ${entries.length} files, signature OK (pubkey x=${pub.x?.slice(0, 12)}…)`);

if (dryRun) {
  console.log('dry run — not publishing. manifest:', JSON.stringify(manifest, null, 2).slice(0, 400));
  process.exit(0);
}

// --- 5. publish to GitHub release `ota` ---
if (manifest.files.length + 1 > 1000) {
  console.error(`Refusing to publish: ${manifest.files.length + 1} assets exceeds GitHub's 1,000 release-asset cap. Existing OTA release left untouched.`);
  process.exit(1);
}
const PAT = process.env.THAIRPG_GITHUB_PAT || process.env.GH_PAT;
if (!PAT) {
  console.error('THAIRPG_GITHUB_PAT (or GH_PAT) not set — manifest not published');
  process.exit(1);
}
const gh = async (url, opts = {}) => {
  const resp = await fetch(url, {
    ...opts,
    headers: {
      Authorization: `Bearer ${PAT}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(opts.body ? {} : {}),
      ...opts.headers,
    },
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`GitHub ${opts.method || 'GET'} ${url} -> ${resp.status}: ${text.slice(0, 300)}`);
  }
  return resp.status === 204 ? null : resp.json();
};

// Delete the existing RELEASE only — never the git tag ref (freeder burned
// this 2026-12-17: recreating the ref corrupted tag→release resolution and
// every download URL 404'd for 10+ minutes).
const existing = await gh(`https://api.github.com/repos/${REPO}/releases/tags/${TAG}`).catch(() => null);
if (existing) {
  console.log(`deleting previous release ${existing.id}`);
  await gh(`https://api.github.com/repos/${REPO}/releases/${existing.id}`, { method: 'DELETE' });
}

const release = await gh(`https://api.github.com/repos/${REPO}/releases`, {
  method: 'POST',
  body: JSON.stringify({
    tag_name: TAG,
    name: 'thai-rpg-2 web-bundle (OTA channel)',
    prerelease: true,
    body: `OTA web bundle v${version}. Do not delete — the Android app polls this release.`,
  }),
});
console.log(`release ${release.id} created`);

const upload = async (name, buf) => {
  const resp = await fetch(`https://uploads.github.com/repos/${REPO}/releases/${release.id}/assets?name=${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${PAT}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/octet-stream',
    },
    body: buf,
  });
  if (!resp.ok) throw new Error(`asset upload ${name} -> ${resp.status}: ${(await resp.text()).slice(0, 200)}`);
};

// Upload the manifest LAST: publishing it first lets a client see a manifest
// whose assets are still uploading (downloads 404 -> failed install). Only
// point clients at the new manifest once every bundle file exists on GitHub.
const uploadEntries = [...contents.entries()].filter(([name]) => name !== 'manifest.json');
let uploadIdx = 0, uploadDone = 0;
const UPLOAD_CONCURRENCY = 8;
async function uploadWorker() {
  while (uploadIdx < uploadEntries.length) {
    const [name, buf] = uploadEntries[uploadIdx++];
    await upload(name, buf);
    uploadDone++;
    if (uploadDone % 50 === 0 || uploadDone === uploadEntries.length) console.log(`upload progress: ${uploadDone}/${uploadEntries.length}`);
  }
}
await Promise.all(Array.from({ length: Math.min(UPLOAD_CONCURRENCY, uploadEntries.length) }, () => uploadWorker()));
await upload('manifest.json', Buffer.from(JSON.stringify(manifest)));
console.log('uploaded manifest.json (last)');
console.log(`uploaded ${contents.size} bundle files`);
console.log(`DONE. App will fetch https://github.com/${REPO}/releases/download/${TAG}/manifest.json`);
