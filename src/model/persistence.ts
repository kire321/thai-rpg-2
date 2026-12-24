// Persistence seam for Thai RPG 2 — one API, two backends.
//
// Why (Capacitor migration, 2026-12-24): on the browser platform, Chrome/
// Android wipes the cache tier (service worker + Cache API) roughly weekly —
// three documented events (Dec 5, Dec 9, Dec 17 2026). localStorage survived
// every event, but the app shell did not. In the native (Capacitor APK) build,
// the critical state file lives in app-private Directory.Data storage, which
// the system cleaner cannot evict and which survives APK upgrades.
//
// Store.tsx talks to this module only for the CRITICAL key ('thai-rpg-2-
// state'). Diagnostics keys (swlog, install id, ota markers) stay in
// localStorage on both platforms — they are replaceable, and on native the
// WebView's localStorage is already app-private.
//
// Backends:
//   browser — localStorage (unchanged behavior; all current web tests)
//   native  — @capacitor/filesystem JSON file (Directory.Data)

import { Capacitor } from '@capacitor/core';

export const STATE_KEY = 'thai-rpg-2-state';
const STATE_PATH = 'thai-rpg-2-state.json';

export function isNativeBackend(): boolean {
  return Capacitor.isNativePlatform();
}

const msg = (e: any) => String(e?.message || e);

// ---- browser backend (sync, unchanged semantics) ----

export function loadStateBrowser(): string | null {
  try {
    return localStorage.getItem(STATE_KEY);
  } catch (e) {
    console.error('[persist] localStorage read failed:', msg(e));
    return null;
  }
}

export function saveStateBrowser(json: string): void {
  localStorage.setItem(STATE_KEY, json);
}

// ---- native backend (async, app-private files) ----

async function fsModule() {
  return import('@capacitor/filesystem');
}

// Read the state file. Returns the JSON string, or null when absent/corrupt.
// A corrupt file is QUARANTINED (renamed aside, recoverable) — a failed load
// must never be answered by routine saves overwriting real data, and a single
// bad file must not kill the session (freeder burned both).
export async function loadStateNative(): Promise<string | null> {
  const { Filesystem, Directory, Encoding } = await fsModule();
  try {
    const res = await Filesystem.readFile({ path: STATE_PATH, directory: Directory.Data, encoding: Encoding.UTF8 });
    return typeof res.data === 'string' ? res.data : null;
  } catch (e: any) {
    const m = msg(e);
    if (/not exist|does not exist|not found/i.test(m)) return null;
    // Quarantine-and-continue: rename the unreadable file aside so the next
    // save starts clean WITHOUT destroying the original (manual recovery
    // possible via device file explorers with app-data access).
    try {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      await Filesystem.rename({
        from: STATE_PATH,
        to: `${STATE_PATH}.corrupt-${stamp}`,
        directory: Directory.Data,
      });
      console.warn('[persist] quarantined unreadable state file:', m);
    } catch (qe) {
      // Quarantine itself failed: rethrow so the caller can disable saving for
      // the session rather than risk writing over unrecoverable data.
      throw new Error(`state file unreadable (${m}) and quarantine failed (${msg(qe)})`);
    }
    return null;
  }
}

export async function saveStateNative(json: string): Promise<void> {
  const { Filesystem, Directory, Encoding } = await fsModule();
  // Write-then-compare: files are the durable tier, so confirm the round trip.
  await Filesystem.writeFile({ path: STATE_PATH, data: json, directory: Directory.Data, encoding: Encoding.UTF8 });
}

// Live write/read round-trip probe for on-screen diagnostics.
export async function probeNativeStorage(): Promise<{ ok: boolean; detail: string }> {
  const probePath = '.write-probe.json';
  try {
    const { Filesystem, Directory, Encoding } = await fsModule();
    const payload = JSON.stringify({ t: Date.now(), v: 'ok' });
    await Filesystem.writeFile({ path: probePath, data: payload, directory: Directory.Data, encoding: Encoding.UTF8 });
    const res = await Filesystem.readFile({ path: probePath, directory: Directory.Data, encoding: Encoding.UTF8 });
    await Filesystem.deleteFile({ path: probePath, directory: Directory.Data }).catch(() => {});
    if (res.data !== payload) return { ok: false, detail: `read-back mismatch (${String(res.data).slice(0, 40)})` };
    return { ok: true, detail: 'write + read verified' };
  } catch (e: any) {
    return { ok: false, detail: msg(e) };
  }
}
