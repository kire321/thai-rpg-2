// OTA client — checks for, downloads, verifies and installs web-layer
// updates in the native (Capacitor) build. Lets web-layer fixes reach the
// phone without a full APK rebuild (the "dictate a bug, come back later, tap
// once" workflow).
//
// Update channel: a GitHub release tagged `ota` on kire321/thai-rpg-2 holds
// manifest.json + the flat bundle files as release assets. The manifest is
// ECDSA-signed (P-256); only the public key below is baked into the app, so a
// compromised GitHub account cannot push a malicious bundle — signature
// verification fails and the update is skipped. Private key lives outside any
// repo (kire321 keystore, same custody as the GitHub PAT).
//
// Install layout (Directory.Data = files/):
//   ota/next/<path>     staging dir, fully written + hash-verified first
//   ota/current/<path>  the live update; atomically swapped via rename
//   ota/attempted.json  / ota/confirmed.json — see index.html for the
//                       boot-failure / auto-rollback state machine
//
// Verify-before-swap: every file's SHA-256 must match the signed manifest
// before the rename happens. A boot that crashes before app init rolls the
// update back (bootloader) and records the version in localStorage
// 'ota-rejected' so we never re-download a bundle the device can't boot.

import { Capacitor, CapacitorHttp } from '@capacitor/core';

declare const __OTA_VERSION__: string;
const CURRENT_VERSION = typeof __OTA_VERSION__ !== 'undefined' ? __OTA_VERSION__ : '0.0.0';

const RELEASE_BASE = 'https://github.com/kire321/thai-rpg-2/releases/download/ota';
const MANIFEST_URL = `${RELEASE_BASE}/manifest.json`;
const CHECK_THROTTLE_MS = 6 * 60 * 60 * 1000;

// ECDSA P-256 public key (JWK) matching thairpg2-ota-signing-private.pem
const SIGNING_PUBLIC_KEY = {"kty":"EC","x":"l3ZLyl_u-5x_g188ILdt9TvLb48B9Qoq7jR0qVojMas","y":"WSmMkhs-RV3FluHu74Z4Ff3lXf9GpAOqZ2RqzAjCTrk","crv":"P-256"};

function versionTuple(v: string): number[] {
  return v.split('.').map((part) => {
    const m = part.match(/\d+/);
    return m ? parseInt(m[0], 10) : 0;
  });
}

export function compareVersions(a: string, b: string): number {
  const ta = versionTuple(a);
  const tb = versionTuple(b);
  for (let i = 0; i < Math.max(ta.length, tb.length); i++) {
    const d = (ta[i] || 0) - (tb[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}

function toBase64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function verifyManifest(manifest: any): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey(
      'jwk', SIGNING_PUBLIC_KEY as any,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false, ['verify'],
    );
    const payload = JSON.stringify({ version: manifest.version, files: manifest.files });
    return await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      fromBase64(manifest.signature).buffer as ArrayBuffer,
      new TextEncoder().encode(payload),
    );
  } catch (e) {
    console.warn('[OTA] signature verification error:', e);
    return false;
  }
}

async function fsRemove(Filesystem: any, path: string) {
  await Filesystem.deleteFile({ path, directory: 'DATA' as any }).catch(() => {});
  await Filesystem.rmdir({ path, directory: 'DATA' as any, recursive: true }).catch(() => {});
}

// Confirm a successful boot of an OTA bundle. Called from Store init when
// running from /_ota/. Completes the state machine: attempted+confirmed =
// "this bundle boots", so the next launch keeps it (see index.html).
export async function confirmOtaBoot(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  if (!location.pathname.startsWith('/_ota/')) return;
  try {
    const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem');
    await Filesystem.writeFile({ path: 'ota/confirmed.json', data: String(Date.now()), directory: Directory.Data, recursive: true, encoding: Encoding.UTF8 });
    await fsRemove(Filesystem, 'ota/attempted.json');
  } catch (e) {
    console.warn('[OTA] confirm failed:', e);
  }
}

export type OtaResult =
  | { kind: 'up-to-date' }
  | { kind: 'installed'; version: string }
  | { kind: 'error'; message: string }
  | { kind: 'skipped'; reason: string };

// Native HTTP: release-assets.githubusercontent.com serves no
// Access-Control-Allow-Origin, so WebView fetch() cannot read the bodies.
// CapacitorHttp executes the request in the native layer (HttpURLConnection),
// which ignores CORS. arraybuffer responses arrive base64-encoded.
async function downloadArrayBuffer(url: string): Promise<ArrayBuffer> {
  const resp = await CapacitorHttp.request({ method: 'GET', url, responseType: 'arraybuffer' });
  if (resp.status < 200 || resp.status >= 300) throw new Error(`HTTP ${resp.status}`);
  return fromBase64(String(resp.data)).buffer as ArrayBuffer;
}

async function downloadJson(url: string): Promise<any> {
  const resp = await CapacitorHttp.request({ method: 'GET', url, responseType: 'json' });
  if (resp.status < 200 || resp.status >= 300) throw new Error(`HTTP ${resp.status}`);
  return resp.data;
}

// --- Live progress + single-flight lock (2026-12-25) ---
// A check downloads 200+ files and takes tens of seconds. Before this, taps
// on "Check for updates" gave NO feedback and stacked parallel downloads
// that shared ota/next and clobbered each other (and the boot-time auto-check
// collided with manual taps the same way). Now: one install at a time, shared
// live progress readable by the UI, and parallel file downloads.
export interface OtaProgress {
  phase: 'idle' | 'checking' | 'downloading' | 'installing' | 'done' | 'error';
  done: number;
  total: number;
  message?: string;
}

let otaProgress: OtaProgress = { phase: 'idle', done: 0, total: 0 };
let inFlightOta: Promise<OtaResult> | null = null;

function emitProgress(p: OtaProgress): void {
  otaProgress = p;
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('ota-progress', { detail: p }));
    }
  } catch { /* UI notification is best-effort */ }
}

export function getOtaProgress(): OtaProgress {
  return otaProgress;
}

// Check for (and optionally install) a web-layer update.
// Single-flight: if an install is already running (e.g. the boot-time auto
// check), returns immediately with { kind: 'skipped', reason: 'in-progress' };
// the caller watches getOtaProgress()/events instead of starting a rival.
export function checkForOtaUpdate(manual: boolean): Promise<OtaResult> {
  if (!Capacitor.isNativePlatform()) return Promise.resolve({ kind: 'skipped', reason: 'not-native' });
  if (inFlightOta) {
    if (manual) {
      emitProgress(otaProgress);
      return Promise.resolve({ kind: 'skipped', reason: 'in-progress' });
    }
    return inFlightOta;
  }
  const p = runOtaUpdate(manual).finally(() => { inFlightOta = null; });
  inFlightOta = p;
  return p;
}

async function runOtaUpdate(manual: boolean): Promise<OtaResult> {
  emitProgress({ phase: 'checking', done: 0, total: 0 });
  let manifest: any;
  try {
    manifest = await downloadJson(MANIFEST_URL);
  } catch (e: any) {
    const message = `Update check failed: ${e?.message || e}`;
    localStorage.setItem('ota-last-error', message);
    emitProgress({ phase: 'error', done: 0, total: 0, message });
    return manual ? { kind: 'error', message } : { kind: 'skipped', reason: 'fetch-failed' };
  }

  if (!manifest?.version || !Array.isArray(manifest.files) || !manifest.signature) {
    const message = 'Update check failed: bad manifest';
    localStorage.setItem('ota-last-error', message);
    emitProgress({ phase: 'error', done: 0, total: 0, message });
    return { kind: 'error', message };
  }

  if (compareVersions(manifest.version, CURRENT_VERSION) <= 0) {
    emitProgress({ phase: 'idle', done: 0, total: 0 });
    return manual ? { kind: 'up-to-date' } : { kind: 'skipped', reason: 'up-to-date' };
  }

  const rejected: string[] = JSON.parse(localStorage.getItem('ota-rejected') || '[]');
  if (rejected.includes(manifest.version)) {
    console.warn('[OTA] skipping previously-rolled-back version', manifest.version);
    emitProgress({ phase: 'idle', done: 0, total: 0 });
    return { kind: 'skipped', reason: 'rejected' };
  }

  if (!(await verifyManifest(manifest))) {
    const message = 'Update rejected: signature mismatch';
    localStorage.setItem('ota-last-error', message);
    emitProgress({ phase: 'error', done: 0, total: 0, message });
    return { kind: 'error', message };
  }

  try {
    const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem');
    // Already staged? (e.g. the boot-time auto-check finished seconds ago and
    // this is a manual tap before restart.) Don't re-download 241 files — the
    // caller's reload will boot straight into ota/current.
    try {
      const v = await Filesystem.readFile({ path: 'ota/current/version.txt', directory: Directory.Data, encoding: Encoding.UTF8 });
      if (String(v.data).trim() === manifest.version) {
        emitProgress({ phase: 'done', done: manifest.files.length, total: manifest.files.length, message: 'Update already staged — restarting…' });
        return { kind: 'installed', version: manifest.version };
      }
    } catch { /* nothing staged */ }
    const prevSha: Record<string, string> = {};
    try {
      const prevRaw = await Filesystem.readFile({ path: 'ota/last-manifest.json', directory: Directory.Data, encoding: Encoding.UTF8 });
      const prevM = JSON.parse(String(prevRaw.data));
      if (Array.isArray(prevM.files)) for (const f of prevM.files) if (f && f.path && f.sha256) prevSha[f.path] = f.sha256;
    } catch { /* first delta-capable update: download everything */ }
    const total = manifest.files.length;
    emitProgress({ phase: 'installing', done: 0, total, message: `Preparing v${manifest.version}` });
    await fsRemove(Filesystem, 'ota/next');
    await Filesystem.mkdir({ path: 'ota/next', directory: Directory.Data, recursive: true }).catch(() => {});

    // Pre-create every parent directory BEFORE parallel writes so two workers
    // never race to mkdir the same folder (v9 mkdir throws when it exists).
    const dirs = new Set<string>();
    for (const file of manifest.files) {
      if (!/^[\w.\-/]+$/.test(file.path)) throw new Error(`bad path in manifest: ${file.path}`);
      const parts = String(file.path).split('/');
      for (let i = 1; i < parts.length; i++) {
        dirs.add('ota/next/' + parts.slice(0, i).join('/'));
      }
    }
    for (const d of dirs) {
      await Filesystem.mkdir({ path: d, directory: Directory.Data, recursive: true }).catch(() => {});
    }

    // Parallel downloads with a small worker pool: 241 sequential HTTP
    // round-trips turned a 10-second download into minutes of silence.
    emitProgress({ phase: 'downloading', done: 0, total, message: `Downloading v${manifest.version}` });
    const files: any[] = manifest.files;
    let nextIndex = 0;
    let doneCount = 0;
    const CONCURRENCY = 8;
    const worker = async () => {
      while (nextIndex < files.length) {
        const i = nextIndex++;
        const file = files[i];
        // Local delta reuse: if this exact file (by sha256) was already installed in
        // ota/current, copy it natively instead of re-downloading it over mobile data.
        if (prevSha[file.path] === file.sha256) {
          try {
            await Filesystem.copy({ from: `ota/current/${file.path}`, to: `ota/next/${file.path}`, directory: Directory.Data });
            doneCount++;
            emitProgress({ phase: 'downloading', done: doneCount, total, message: `Preparing update — ${doneCount}/${total} files` });
            continue;
          } catch { /* not present locally — fall back to download */ }
        }
        // GitHub asset names are flat (no '/'); `asset` is the download name.
        const asset = file.asset || file.path;
        const url = `${RELEASE_BASE}/${asset}`;
        let buf: ArrayBuffer | null = null;
        try {
          buf = await downloadArrayBuffer(url);
        } catch (e) {
          // One retry covers transient mobile-network resets on release CDN.
          buf = await downloadArrayBuffer(url);
        }
        if ((await sha256Hex(buf)) !== file.sha256) throw new Error(`hash mismatch for ${file.path}`);
        await Filesystem.writeFile({ path: `ota/next/${file.path}`, data: toBase64(buf), directory: Directory.Data, recursive: true });
        doneCount++;
        emitProgress({ phase: 'downloading', done: doneCount, total, message: `Downloading update — ${doneCount}/${total} files` });
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, files.length || 1) }, () => worker()));

    await Filesystem.writeFile({ path: 'ota/next/version.txt', data: manifest.version, directory: Directory.Data, encoding: Encoding.UTF8, recursive: true });
    emitProgress({ phase: 'installing', done: doneCount, total, message: 'Installing…' });

    // Swap: drop the live update, promote staging. Any failure before the
    // rename leaves `current` untouched (or absent -> stock app).
    await fsRemove(Filesystem, 'ota/current');
    try {
      await Filesystem.rename({ from: 'ota/next', to: 'ota/current', directory: Directory.Data });
    } catch (e) {
      console.warn('[OTA] rename failed, copying files:', e);
      for (const file of manifest.files) {
        const read = await Filesystem.readFile({ path: `ota/next/${file.path}`, directory: Directory.Data });
        await Filesystem.writeFile({ path: `ota/current/${file.path}`, data: String(read.data), directory: Directory.Data, recursive: true });
      }
      await fsRemove(Filesystem, 'ota/next');
    }
    await Filesystem.writeFile({ path: 'ota/last-manifest.json', data: JSON.stringify({ version: manifest.version, files: manifest.files }), directory: Directory.Data, encoding: Encoding.UTF8, recursive: true }).catch(() => {});
    await fsRemove(Filesystem, 'ota/attempted.json');
    await fsRemove(Filesystem, 'ota/confirmed.json');
    localStorage.setItem('ota-last-check', String(Date.now()));
    emitProgress({ phase: 'done', done: total, total, message: `Update ${manifest.version} ready` });
    console.log('[OTA] installed update', manifest.version);
    return { kind: 'installed', version: manifest.version };
  } catch (e: any) {
    const message = `Update install failed: ${e?.message || e}`;
    localStorage.setItem('ota-last-error', message);
    emitProgress({ phase: 'error', done: 0, total: 0, message });
    return { kind: 'error', message };
  }
}

// Boot-time check, throttled to once per CHECK_THROTTLE_MS. Returns a toast
// string when something noteworthy happened, else null.
export async function otaBootCheck(): Promise<string | null> {
  if (!Capacitor.isNativePlatform()) return null;
  const last = Number(localStorage.getItem('ota-last-check') || 0);
  if (Date.now() - last < CHECK_THROTTLE_MS) return null;
  localStorage.setItem('ota-last-check', String(Date.now()));
  const result = await checkForOtaUpdate(false);
  if (result.kind === 'installed') {
    // The toast says "restarting…" — actually do it (once), after a beat so
    // the user can read it. Previously the app kept running the OLD code and
    // the next manual check re-downloaded the same update again.
    setTimeout(() => {
      try {
        if (location.pathname.startsWith('/_ota/')) return;
        window.location.href = '/';
      } catch { /* ignore */ }
    }, 1800);
    return `Thai RPG 2 updated to ${result.version} — restarting…`;
  }
  if (result.kind === 'error') {
    console.warn('[OTA]', result.message);
  }
  return null;
}
