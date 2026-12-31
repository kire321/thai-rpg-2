// Store.tsx - React component that wires controller and View
// Boilerplate - create once, never touch

import React, { Component } from 'react';
import { getProps, Handlers, daysSinceEpochLocal } from '../controller/controller.js';
import { ART_VERSION } from '../artVersion';
import { View } from '../view/View';
import type { Time, Env } from '../types';
import { isNativeBackend, loadStateNative, saveStateNative, loadStateBrowser } from './persistence';
import { speakThai } from './tts';
import { checkForOtaUpdate, confirmOtaBoot, otaBootCheck } from '../ota/client';
import { exportTextFile } from './share-export';

// Build-time version constant injected by Vite
declare const __APP_VERSION__: string;
const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev';

// All content is bundled with the app — there is no configurable CMS base
// URL anymore (D4.2, user: "the CMS base url is irrelevant and could be
// stripped out entirely"). Content and pictures resolve RELATIVE to the app
// ('cms/...'), which also keeps it working from any subpath (GitHub Pages
// project site at kire321.github.io/thai-rpg-2).
const CMS_BASE = 'cms';

// ---- SW heartbeat log (offline-death forensics) ---------------------------
// Durable trail in localStorage for diagnosing the recurring "browser shows
// 'You're offline' for ~a day, fixed by one online visit" bug. localStorage
// survives Cache-API loss and SW unregistration; only a FULL origin wipe
// takes it — which is itself one of the hypotheses we need to distinguish.
// The install ID cannot be recreated by the seed, so an ID change proves a
// total wipe happened; an unchanged ID + missing registration proves the SW
// registration alone was discarded.
const SWLOG_KEY = 'thai-rpg-2-swlog';
const INSTALL_ID_KEY = 'thai-rpg-2-install-id';
const SWLOG_CAP = 80;

function getInstallId(): string {
  try {
    const existing = localStorage.getItem(INSTALL_ID_KEY);
    if (existing) return existing;
    const c: any = typeof crypto !== 'undefined' ? crypto : null;
    const id: string = (c?.randomUUID?.() || '') || (Math.random().toString(36).slice(2) + Date.now().toString(36));
    localStorage.setItem(INSTALL_ID_KEY, id);
    return id;
  } catch (e: any) {
    return 'unavailable: ' + (e?.message || 'no localStorage');
  }
}

function swLog(ev: string, detail?: any) {
  try {
    const raw = localStorage.getItem(SWLOG_KEY);
    const log = raw ? JSON.parse(raw) : [];
    const last = log[log.length - 1];
    // Collapse identical consecutive entries (e.g. a swd-ok check fired on
    // every foreground return would otherwise flood out the history).
    if (last && last.ev === ev && JSON.stringify(last.detail) === JSON.stringify(detail)) return;
    log.push({ t: new Date().toISOString(), ev, ...(detail !== undefined ? { detail } : {}) });
    while (log.length > SWLOG_CAP) log.shift();
    localStorage.setItem(SWLOG_KEY, JSON.stringify(log));
  } catch { /* diagnostics must never break the app */ }
}

export function getSwHeartbeat(): { installId: string; log: any[] } {
  try {
    return {
      installId: getInstallId(),
      log: JSON.parse(localStorage.getItem(SWLOG_KEY) || '[]'),
    };
  } catch {
    return { installId: 'unavailable', log: [] };
  }
}

// Read-only storage snapshot. CRITICAL: never call caches.open() for a cache
// that is absent — that would CREATE an empty cache and contaminate the very
// forensic evidence we are trying to capture. Only open names from keys().
async function captureStorageSnapshot(): Promise<Record<string, any>> {
  const snap: Record<string, any> = {
    controlled: !!navigator.serviceWorker?.controller,
    script: navigator.serviceWorker?.controller?.scriptURL || null,
  };
  try {
    const regs = await navigator.serviceWorker?.getRegistrations?.();
    snap.regs = (regs || []).map((r) => ({
      scope: new URL(r.scope).pathname,
      state: r.active?.state || (r.installing ? 'installing' : (r.waiting ? 'waiting' : 'none')),
    }));
  } catch (e: any) {
    snap.regsError = e?.message || 'unknown';
  }
  try {
    const names = await caches.keys();
    const entries: Record<string, number> = {};
    for (const name of names) {
      const cache = await caches.open(name);
      entries[name] = (await cache.keys()).length;
    }
    snap.caches = entries;
  } catch (e: any) {
    snap.cachesError = e?.message || 'unknown';
  }
  try {
    const est: any = await navigator.storage?.estimate?.();
    if (est?.usage != null) snap.usageMB = Math.round(est.usage / 1048576);
    // Chromium's non-standard but useful split: caches / indexedDB /
    // serviceWorkerRegistrations. Quota is an eviction ceiling, NOT free disk.
    if (est?.usageDetails) {
      snap.usageDetails = Object.fromEntries(Object.entries(est.usageDetails)
        .map(([k, v]) => [k, Math.round(Number(v) / 104857.6) / 10]));
    }
  } catch { /* optional */ }
  return snap;
}

// Time interface
const time: Time = {
  getTimestamp: () => Date.now(),
  getDayStart: () => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  },
  getDaysSinceEpoch: () => {
    // LOCAL-calendar day (flips at local midnight, not UTC midnight). With a
    // UTC-midnight reckoning, users east of Greenwich opening the app in the
    // morning (local 00:00–07:00 at UTC+7) got "yesterday": due cards were
    // not counted, the new-card allowance didn't reset, and yesterday's
    // episodes stayed excluded (2026-11-09 header-count bug).
    return daysSinceEpochLocal();
  },
};

// Convert array of {id, ...} objects to a map keyed by id
// Also handles object maps (for local fallback files)
function arrayToMap(arr: any[] | Record<string, any> | null): Record<string, any> {
  if (!arr) return {};
  // Already an object map (from local files)
  if (!Array.isArray(arr)) {
    const map: Record<string, any> = {};
    for (const key of Object.keys(arr)) {
      const item = arr[key];
      if (item && item.id) {
        map[item.id] = item;
      }
    }
    return map;
  }
  // Array from CMS
  const map: Record<string, any> = {};
  for (const item of arr) {
    if (item && item.id) {
      map[item.id] = item;
    }
  }
  return map;
}

// Convert CMS tags array [{id, name, vocab_item_ids}] to map {tag_id: [vocabIds]}
function tagsArrayToMap(tags: any[] | null): Record<string, string[]> {
  if (!tags || !Array.isArray(tags)) return {};
  const map: Record<string, string[]> = {};
  for (const tag of tags) {
    if (tag && tag.id) {
      map[tag.id] = tag.vocab_item_ids || [];
    }
  }
  return map;
}

// Build tag metadata map {tag_id: {name, description, picture}} from CMS tags array.
// This provides human-readable tag names for the quiz card diagnostic display.
function tagsArrayToMeta(tags: any[] | null): Record<string, { name: string; description?: string; picture?: string }> {
  if (!tags || !Array.isArray(tags)) return {};
  const map: Record<string, any> = {};
  for (const tag of tags) {
    if (tag && tag.id) {
      map[tag.id] = {
        name: tag.name || tag.id,
        description: tag.description || '',
        picture: tag.picture || null,
      };
    }
  }
  return map;
}

// Cheap content fingerprint: two djb2 passes over the JSON of the
// image-bearing files. Used to decide whether a fresh CMS read actually
// CHANGED the pictures — without this, every online reload bumped
// imageVersion (new ?v= stamp for identical bytes), orphaned all previously
// cached image entries, and re-downloaded all 48 images on every launch.
function contentFingerprint(...parts: any[]): string {
  let h1 = 5381;
  let h2 = 52711;
  const s = JSON.stringify(parts);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = (h1 * 33) ^ c;
    h2 = (h2 * 31) ^ c;
  }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36) + '.' + s.length.toString(36);
}

// Stamp picture URLs with the content version so (a) the browser re-renders
// images whose bytes changed under an unchanged path, and (b) the offline
// cache stores them under a fresh URL. Applied in BOTH loadAllContent and
// useCachedData so online and offline renders request identical URLs.
function stampPictures(maps: Record<string, any>[], imageVersion?: number) {
  if (!imageVersion) return;
  for (const map of maps) {
    for (const item of Object.values(map) as any[]) {
      if (item && typeof item.picture === 'string' && item.picture && !item.picture.includes('?v=')) {
        item.picture = `${item.picture}?v=${imageVersion}`;
      }
    }
  }
}

// CMS sends stage_directions as a string; our View expects an array.
// Normalize all episode lines so stage_directions is always string[].
function normalizeEpisode(ep: any): any {
  if (!ep) return ep;
  const normalized = { ...ep };
  if (Array.isArray(normalized.acts)) {
    normalized.acts = normalized.acts.map(normalizeAct);
  }
  return normalized;
}

// NOTE: We do NOT expand segmented acts here — the controller handles
// segments natively via getVirtualAct() / getActAtIndex(). This avoids
// double-normalization bugs with saved state. We only normalize the lines
// (stage_directions string → array), including lines inside segments.
function normalizeAct(act: any): any {
  if (!act) return act;
  const normalized = { ...act };
  normalized.lines_before = (act.lines_before || []).map(normalizeLine);
  normalized.lines_after = (act.lines_after || []).map(normalizeLine);
  if (Array.isArray(act.segments)) {
    normalized.segments = act.segments.map((seg: any) => {
      if (seg && seg.type === 'narrative' && Array.isArray(seg.lines)) {
        return { ...seg, lines: seg.lines.map(normalizeLine) };
      }
      return seg;
    });
  }
  if (act.decision) {
    normalized.decision = normalizeDecision(act.decision);
  }
  return normalized;
}

function normalizeLine(line: any): any {
  if (!line) return line;
  const normalized = { ...line };
  // stage_directions: string → [string], null/undefined → [], already array → keep
  const sd = normalized.stage_directions;
  if (sd === null || sd === undefined) {
    normalized.stage_directions = [];
  } else if (typeof sd === 'string') {
    normalized.stage_directions = sd.trim() ? [sd] : [];
  } else if (!Array.isArray(sd)) {
    normalized.stage_directions = [];
  }
  // Ensure dialogue exists
  if (!normalized.dialogue) normalized.dialogue = '';
  return normalized;
}

function normalizeDecision(decision: any): any {
  if (!decision) return decision;
  const normalized = { ...decision };
  if (decision.line) {
    normalized.line = normalizeLine(decision.line);
  }
  if (Array.isArray(decision.choices)) {
    normalized.choices = decision.choices.map(normalizeChoice);
  }
  return normalized;
}

function normalizeChoice(choice: any): any {
  if (!choice) return choice;
  const normalized = { ...choice };
  if (choice.pass_outcome?.line) {
    normalized.pass_outcome = { ...choice.pass_outcome, line: normalizeLine(choice.pass_outcome.line) };
  }
  if (choice.fail_outcome?.line) {
    normalized.fail_outcome = { ...choice.fail_outcome, line: normalizeLine(choice.fail_outcome.line) };
  }
  return normalized;
}

// Loading spinner component — with diagnostics (now shows Cache API status)
const LoadingScreen = () => {
  const [diag, setDiag] = React.useState<string>('Loading diagnostics...');
  React.useEffect(() => {
    (async () => {
      try {
        const lsKeys = Object.keys(localStorage).filter(k => k.startsWith('thai-rpg'));
        const stateItem = localStorage.getItem('thai-rpg-2-state');
        const stateSize = stateItem ? Math.round(stateItem.length / 1024) + 'KB' : 'none';
        
        // Check Cache API
        let cacheInfo = 'Cache API: ';
        try {
          const cacheNames = await caches.keys();
          const contentCache = cacheNames.find(n => n.includes('lek2-content'));
          if (contentCache) {
            const cache = await caches.open(contentCache);
            const keys = await cache.keys();
            const files: string[] = [];
            for (const req of keys) {
              const url = req.url;
              const name = url.split('/').pop() || url;
              const resp = await cache.match(req);
              const size = resp ? Math.round((await resp.blob()).size / 1024) + 'KB' : '?';
              files.push(`${name}:${size}`);
            }
            cacheInfo += files.join(', ') || 'empty';
          } else {
            cacheInfo += 'NO content cache';
          }
        } catch (e: any) {
          cacheInfo += 'ERROR: ' + e.message;
        }
        
        setDiag(`localStorage: ${lsKeys.length} keys, state=${stateSize} | ${cacheInfo}`);
      } catch (e: any) {
        setDiag(`Error: ${e.message}`);
      }
    })();
  }, []);
  return (
    <div className="min-h-screen bg-slate-100 dark:bg-slate-950 flex items-center justify-center flex-col gap-4">
      <div className="w-12 h-12 border-4 border-amber-600 border-t-transparent rounded-full animate-spin" />
      <p className="text-slate-600 dark:text-slate-400 text-sm">Loading Thai RPG...</p>
      <p className="text-[10px] text-slate-500 font-mono max-w-xs text-center break-all">{diag}</p>
    </div>
  );
};

// Error screen component — with FULL diagnostics (Cache API + localStorage + state)
const ErrorScreen = ({ message, onRetry }: { message: string; onRetry: () => void }) => {
  const [diag, setDiag] = React.useState<Record<string, any>>({ loading: true });
  const [copyState, setCopyState] = React.useState<'idle' | 'copied' | 'failed'>('idle');
  React.useEffect(() => {
    (async () => {
      try {
        const d: Record<string, any> = {};
        
        // 1. localStorage keys
        d.lsKeys = Object.keys(localStorage).filter(k => k.startsWith('thai-rpg'));
        
        // 2. thai-rpg-2-state contents
        const stateRaw = localStorage.getItem('thai-rpg-2-state');
        d.stateSize = stateRaw ? stateRaw.length : 0;
        if (stateRaw) {
          const state = JSON.parse(stateRaw);
          d.hasVocabItems = Array.isArray(state.vocabItems);
          d.vocabCount = state.vocabItems?.length ?? 'missing';
          d.hasEpisodes = Array.isArray(state.episodes);
          d.epCount = state.episodes?.length ?? 'missing';
          d.hasCharacters = !!state.characters;
          d.hasPlaces = !!state.places;
          d.hasAttributes = !!state.attributes;
          d.hasTags = !!state.tags;
          d.hasCards = Array.isArray(state.cards);
          d.cardCount = state.cards?.length ?? 'missing';
          d.cmsBaseUrl = CMS_BASE; // kept as a diagnostic label only
          d.currentView = state.currentView ?? 'missing';
        } else {
          d.statePresent = false;
        }
        
        // 3. Storage/SW snapshot. Use the shared read-only helper: it reports
        // cache ENTRY COUNTS without reading response bodies (the old version
        // materialized every body as a blob, which could churn hundreds of MB
        // of freeder images while the app is already in a failure state), and
        // it never creates a cache absent from caches.keys().
        const snap = await captureStorageSnapshot();
        d.storage = snap;
        d.cacheNames = Object.keys(snap.caches || {});
        d.cacheEntryCounts = snap.caches || {};
        d.usageMB = snap.usageMB ?? 'unavailable';
        d.usageDetailsMB = snap.usageDetails || 'unavailable';
        
        // 4. Service worker & network
        d.swController = snap.controlled;
        d.swState = navigator.serviceWorker?.controller?.state ?? 'none';
        d.onLine = navigator.onLine;
        try {
          d.storagePersisted = navigator.storage?.persisted
            ? await navigator.storage.persisted()
            : 'unsupported';
        } catch (e: any) {
          d.storagePersisted = 'error: ' + e.message;
        }
        d.ua = navigator.userAgent;
        
        // 5. Durable forensics: prove install continuity and expose the last
        // heartbeat events even when the Settings panel cannot be reached.
        const hb = getSwHeartbeat();
        d.installId = hb.installId;
        d.heartbeat = hb.log.slice(-12).reverse();
        swLog('load-failed', {
          message,
          usageMB: d.usageMB,
          caches: d.cacheEntryCounts,
          regs: snap.regs || [],
          controlled: snap.controlled,
          persisted: d.storagePersisted,
          online: d.onLine,
        });
        
        // 6. App version
        d.appVersion = APP_VERSION;
        
        setDiag(d);
      } catch (e: any) {
        setDiag({ error: e.message });
      }
    })();
  }, []);
  return (
    <div className="min-h-screen bg-slate-100 dark:bg-slate-950 flex items-center justify-center p-4">
      <div className="bg-slate-800 rounded-2xl p-6 max-w-md w-full">
        <div className="text-4xl mb-4 text-center">⚠️</div>
        <h2 className="text-xl font-bold text-white mb-2 text-center">Loading Failed</h2>
        <p className="text-slate-400 text-sm mb-2 text-center">{message}</p>
        {diag.onLine === false && (
          <p className="text-amber-300/90 text-xs mb-4 text-center">
            Your saved progress is still present. Connect to the internet once, then press Retry to rebuild the offline service worker and cache.
          </p>
        )}
        <div className="flex gap-2 mb-4">
          <button onClick={onRetry}
            className="flex-1 px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-lg transition-colors">
            Retry
          </button>
          <button
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(JSON.stringify(diag, null, 2));
                setCopyState('copied');
              } catch {
                setCopyState('failed');
              }
            }}
            disabled={!!diag.loading}
            className="px-3 py-2 bg-slate-700 hover:bg-slate-600 disabled:opacity-50 text-slate-200 rounded-lg transition-colors">
            {copyState === 'copied' ? 'Copied' : copyState === 'failed' ? 'Copy failed' : 'Copy'}
          </button>
        </div>
        <details open className="text-left">
          <summary className="text-xs text-slate-500 cursor-pointer">Diagnostics</summary>
          <pre className="text-[10px] text-slate-400 font-mono mt-2 overflow-x-auto whitespace-pre-wrap break-all">
            {JSON.stringify(diag, null, 2)}
          </pre>
        </details>
      </div>
    </div>
  );
};

// Error Boundary — catches React render errors anywhere in the component tree below it.
// Displays full diagnostics including error stack, component stack, and app state.
class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { hasError: boolean; error: Error | null; errorInfo: React.ErrorInfo | null }> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null, errorInfo: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('[ErrorBoundary] Caught error:', error);
    console.error('[ErrorBoundary] Component stack:', errorInfo.componentStack);
    this.setState({ errorInfo });
  }

  render() {
    if (this.state.hasError) {
      const { error, errorInfo } = this.state;
      return (
        <div className="min-h-screen bg-slate-100 dark:bg-slate-950 flex items-center justify-center p-4">
          <div className="bg-slate-800 rounded-2xl p-6 max-w-lg w-full">
            <div className="text-4xl mb-4 text-center">💥</div>
            <h2 className="text-xl font-bold text-white mb-2 text-center">Render Error Caught</h2>
            <p className="text-red-400 text-sm mb-2 text-center font-mono">{error?.name}: {error?.message}</p>
            <div className="flex gap-2 mb-4">
              <button onClick={() => window.location.reload()}
                className="flex-1 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-colors">
                Reload Page
              </button>
              <button onClick={() => this.setState({ hasError: false, error: null, errorInfo: null })}
                className="flex-1 px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-lg transition-colors">
                Try Again
              </button>
            </div>
            <details className="text-left" open>
              <summary className="text-xs text-slate-500 cursor-pointer mb-2">Diagnostics</summary>
              <div className="space-y-2">
                <div className="bg-slate-900 rounded p-2">
                  <p className="text-[10px] text-slate-500 uppercase">Error Stack</p>
                  <pre className="text-[10px] text-red-300 font-mono whitespace-pre-wrap break-all">{error?.stack || 'N/A'}</pre>
                </div>
                <div className="bg-slate-900 rounded p-2">
                  <p className="text-[10px] text-slate-500 uppercase">Component Stack</p>
                  <pre className="text-[10px] text-amber-300 font-mono whitespace-pre-wrap break-all">{errorInfo?.componentStack || 'N/A'}</pre>
                </div>
                <div className="bg-slate-900 rounded p-2">
                  <p className="text-[10px] text-slate-500 uppercase">App State (localStorage)</p>
                  <pre className="text-[10px] text-slate-400 font-mono whitespace-pre-wrap break-all">
                    {(() => {
                      try {
                        const raw = localStorage.getItem('thai-rpg-2-state');
                        if (!raw) return 'No state in localStorage';
                        const s = JSON.parse(raw);
                        return JSON.stringify({
                          currentView: s.currentView,
                          currentEpisodeId: s.currentEpisodeId,
                          actPhase: s.actPhase,
                          currentLineIndex: s.currentLineIndex,
                          currentActIndex: s.currentActIndex,
                          hasEpisodes: Array.isArray(s.episodes),
                          epCount: s.episodes?.length,
                          hasVocabItems: Array.isArray(s.vocabItems),
                          vocabCount: s.vocabItems?.length,
                          hasCards: Array.isArray(s.cards),
                          cardCount: s.cards?.length,
                        }, null, 2);
                      } catch (e: any) {
                        return 'Error reading state: ' + e.message;
                      }
                    })()}
                  </pre>
                </div>
                <div className="bg-slate-900 rounded p-2">
                  <p className="text-[10px] text-slate-500 uppercase">Environment</p>
                  <pre className="text-[10px] text-slate-400 font-mono whitespace-pre-wrap break-all">
                    {JSON.stringify({
                      online: navigator.onLine,
                      sw: !!navigator.serviceWorker?.controller,
                      ua: navigator.userAgent,
                      version: APP_VERSION,
                      swCache: (this.state as any).swCacheName || 'querying…',
                    }, null, 2)}
                  </pre>
                </div>
              </div>
            </details>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
const prodEnv: Env = {
  content: { pageTitles: ['Thai RPG', 'Lesson 1', 'Lesson 2', 'Lesson 3'] },
  time,
  loadContent: () => [],
  downloadFile: (filename: string, content: string) => {
    // 2026-12-24 (Capacitor migration): anchor downloads are unreliable in
    // Android WebViews — exportTextFile routes through the Capacitor Share
    // sheet on native and keeps the anchor path in the browser.
    exportTextFile(filename, content);
  },
  checkForUpdates: async () => {
    // 2026-12-24 (Capacitor migration): on native there is no service worker;
    // updates flow through the signed OTA channel (src/ota/client.ts). The
    // result rides the same localStorage markers + reload the SW path uses,
    // so the toast machinery is unchanged.
    if (isNativeBackend()) {
      try {
        localStorage.setItem('thai-rpg-2-checking-updates', 'true');
        const r = await checkForOtaUpdate(true);
        if (r.kind === 'skipped' && r.reason === 'in-progress') {
          // Another download (auto-check or a previous tap) is already
          // running. Do NOT reload — reloading kills the in-page download.
          // The drawer's live progress bar shows status; tell the user.
          localStorage.removeItem('thai-rpg-2-checking-updates');
          localStorage.setItem('thai-rpg-2-update-result', 'in-progress');
          // Surface immediately via the same mount-toast path without reload:
          window.dispatchEvent(new CustomEvent('ota-toast', { detail: 'Update already downloading — see progress below.' }));
          return;
        }
        if (r.kind === 'installed') localStorage.setItem('thai-rpg-2-update-result', 'updated');
        else if (r.kind === 'error') localStorage.setItem('thai-rpg-2-update-result', 'error');
        else localStorage.setItem('thai-rpg-2-update-result', 'no-update');
      } catch (e: any) {
        localStorage.setItem('thai-rpg-2-update-result', 'error');
        localStorage.setItem('ota-last-error', e?.message || String(e));
      }
      window.location.href = '/';
      return;
    }
    // 2026-12-16 (b2v13): the previous 10s timeout resolved "no-update" while
    // the new worker was still INSTALLING over a slow connection, the reload
    // then served the old shell, and killing the app mid-install aborted the
    // update — the device stayed stale forever with a lying toast. Now: the
    // guard only covers "updatefound never fired"; once a worker installs we
    // wait for its TERMINAL state (activated or redundant) however long the
    // precache takes, and report distinct outcomes.
    try {
      localStorage.setItem('thai-rpg-2-checking-updates', 'true');

      const reg = await navigator.serviceWorker.ready;

      const result = await new Promise<string>((resolve) => {
        let resolved = false;
        const done = (v: string) => {
          if (resolved) return;
          resolved = true;
          clearTimeout(guard);
          resolve(v);
        };
        // 30s guard ONLY for "the update check itself never answered".
        const guard = setTimeout(() => done('no-update'), 30000);

        if (reg.waiting) { done('updated'); return; }

        reg.addEventListener('updatefound', () => {
          const w = reg.installing;
          if (!w) { done('no-update'); return; }
          const onState = () => {
            if (w.state === 'activated') done('updated');
            else if (w.state === 'redundant') done('install-failed');
          };
          w.addEventListener('statechange', onState);
          onState();
        });

        reg.update();
      });

      localStorage.setItem('thai-rpg-2-update-result', result);
    } catch (e) {
      localStorage.setItem('thai-rpg-2-update-result', 'error');
    }
    // Cache-busted navigation, not reload(): a bare reload can restore the
    // pre-update page from the back-forward cache (old bundle keeps running).
    window.location.href = window.location.pathname + '?fresh=' + Date.now();
  },
  speakThai: (text: string) => {
    speakThai(text);
  },
};

// Load state from localStorage
const loadState = () => {
  try {
    const saved = localStorage.getItem('thai-rpg-2-state');
    if (saved) {
      const parsed = JSON.parse(saved);
      delete parsed.cachedContent;
      // Legacy Beta 1 / Beta 2 removed: migrate stale door versions to Beta 3;
      // a legacy level session without container locations restarts from welcome.
      if (parsed.betaVersion === 1 || parsed.betaVersion === 2) {
        parsed.betaVersion = 3;
        if (parsed.currentView === 'level' && !parsed.lvlItemLocations) {
          parsed.currentView = 'welcome';
        }
      }
      return parsed;
    }
  } catch (e) {
    console.error('Failed to load state:', e);
  }
  return { pageIndex: 0, isSettingsOpen: false, currentView: 'welcome', dateshift: 0, toast: null };
};

// Check for update toast after "check for updates" navigation.
// Uses the SW update detection result (set by checkForUpdates) instead of
// unreliable JS bundle timestamp comparison. Returns the raw result too so
// the caller can refine the message with the ACTIVE SW cache name — the only
// ground truth for what the device actually runs.
function getUpdateToast(): { result: string; message: string } | null {
  try {
    const wasChecking = localStorage.getItem('thai-rpg-2-checking-updates');
    if (!wasChecking) return null;
    localStorage.removeItem('thai-rpg-2-checking-updates');

    const result = localStorage.getItem('thai-rpg-2-update-result') || 'unknown';
    localStorage.removeItem('thai-rpg-2-update-result');

    const M: Record<string, string> = {
      updated: 'Update installed',
      'no-update': 'No new version found',
      'install-failed': 'Update downloaded but failed to install',
      error: 'Update check failed',
    };
    return { result, message: M[result] || 'Update check finished' };
  } catch (e) {
    return null;
  }
}

// Ask the ACTIVE service worker for its stats. The reply arrives on
// navigator.serviceWorker (event.source.postMessage), never on window.
function querySWStats(timeoutMs = 5000): Promise<any | null> {
  return new Promise((resolve) => {
    try {
      const ctrl = navigator.serviceWorker?.controller;
      if (!ctrl) return resolve(null);
      let done = false;
      const finish = (v: any) => {
        if (done) return;
        done = true;
        navigator.serviceWorker.removeEventListener('message', h);
        resolve(v);
      };
      const h = (ev: MessageEvent) => { if (ev.data?.type === 'SW_STATS') finish(ev.data.stats); };
      navigator.serviceWorker.addEventListener('message', h);
      ctrl.postMessage('GET_SW_STATS');
      setTimeout(() => finish(null), timeoutMs);
    } catch {
      resolve(null);
    }
  });
}

interface StoreState {
  pageIndex: number;
  isSettingsOpen: boolean;
  currentView: string;
  dateshift: number;
  toast: string | null;
  vocabItems?: any[];
  cards?: any[];
  cardStats?: Record<string, any>;
  currentCardIndex?: number;
  showingAnswer?: boolean;
  [key: string]: any;
}

export class Store extends Component<{}, StoreState> {
  // Native persistence gate (2026-12-24, Capacitor migration): no native
  // file save may run until the state file has been READ and resolved —
  // otherwise the localStorage-bootstrapped initial state would clobber the
  // durable file before its contents were loaded.
  private nativeStateReady = false;
  private nativeSaveDisabled = false;
  private nativeSaveTimer: any = null;
  private nativeSavePending: string | null = null;

  constructor(props: {}) {
    super(props);
    // CRITICAL DIAGNOSTIC: log what loadState returns
    const loaded = loadState();
    console.log('[Store] constructor loadState:', {
      hasVocab: Array.isArray(loaded.vocabItems),
      vocabLen: loaded.vocabItems?.length,
      hasEp: Array.isArray(loaded.episodes),
      epLen: loaded.episodes?.length,
      keys: Object.keys(loaded).filter(k => !['pageIndex','isSettingsOpen','currentView','dateshift','toast'].includes(k)),
    });
    // Check for update toast
    const updateToast = getUpdateToast();
    if (updateToast) {
      loaded.toast = updateToast.message;
      this.pendingUpdateResult = updateToast.result;
    }

    // Start with just the basic state - all content loaded at runtime
    this.state = {
      ...loaded,
      isLoading: true,
      loadError: null,
    };
  }

  async componentDidMount() {
    console.log('[Store] componentDidMount');
    // Native: resolve the durable state file FIRST, before any save path can
    // run (see nativeStateReady). Also arms the OTA boot-check and confirms a
    // successful boot of a staged update bundle.
    await this.initNativeStateLayer();
    // Repair the offline image cache whenever we come back online or the
    // app returns to the foreground (covers gaps left by aborted prefetches)
    window.addEventListener('online', this.repairImageCacheIfOnline);
    window.addEventListener('online', this.ensurePersistentStorage);
    window.addEventListener('online', this.checkSWRegistration);
    window.addEventListener('online', async () => swLog('net-online', await captureStorageSnapshot()));
    window.addEventListener('offline', async () => swLog('net-offline', await captureStorageSnapshot()));
    document.addEventListener('visibilitychange', this.handleVisibilityForImages);
    window.addEventListener('ota-toast', this.handleOtaToast);

    // Ground-truth diagnostics: which SW cache is actually running + refine
    // the update toast with it. "Updated" means nothing if the active cache
    // is still the old one (2026-12-16: device kept serving stale content
    // while every toast claimed success).
    querySWStats().then((stats) => {
      const cache = stats?.cacheName || 'unknown-cache';
      this.setState({ swCacheName: cache });
      const result = this.pendingUpdateResult;
      if (result) {
        this.pendingUpdateResult = undefined;
        if (result === 'updated') {
          this.setState({ toast: `Updated — running ${cache}. New content is live.` });
        } else if (result === 'no-update') {
          this.setState({ toast: `No update found — still running ${cache}.` });
        } else if (result === 'in-progress') {
          // already surfaced via ota-toast before any reload
        } else {
          const detail = localStorage.getItem('ota-last-error') || '';
          if (detail) localStorage.removeItem('ota-last-error');
          this.setState({ toast: `Update check failed${detail ? ': ' + detail : ''} — running ${cache}.` });
        }
      }
    });

    // A new service worker taking control mid-session = an auto-update was
    // delivered. The running page still executes the OLD bundle — tell the
    // user to restart into the new build. Guarded so the FIRST control
    // (fresh registration at boot) doesn't toast.
    let hadController = !!navigator.serviceWorker?.controller;
    navigator.serviceWorker?.addEventListener?.('controllerchange', () => {
      swLog('controllerchange', { controlled: !!navigator.serviceWorker?.controller });
      if (hadController) {
        this.setState({ toast: 'New version ready — kill and reopen the app to switch.' });
      }
      hadController = true;
    });

    // Boot-time update check: standalone PWAs can go a long time between
    // browser-initiated update checks. Cheap (the SW script is tiny) and the
    // controllerchange toast above handles the "found one" case.
    navigator.serviceWorker?.ready?.then((reg) => reg.update?.()).catch(() => {});

    // Ask the browser to exempt this origin from automatic storage eviction.
    // Without this, Chrome can silently evict the SW registration + all caches
    // under disk pressure — the recurring "works for a week, then 'You're
    // offline' on an otherwise fine phone" failure.
    this.ensurePersistentStorage();

    // Forensic trail + watchdog for the offline-death bug. The storage
    // estimate is the wipe-detector: a big usage DROP between two boots
    // proves caches were destroyed while localStorage (which holds this log)
    // survived — or an installId change proves a full wipe.
    let est: any = null;
    try { est = await navigator.storage?.estimate?.(); } catch { /* unsupported */ }
    // Snapshot BEFORE useCachedData()/cacheGet(), which can create an empty
    // content cache and erase the distinction between "never present" and
    // "present but emptied".
    const bootSnapshot = await captureStorageSnapshot();
    swLog('open', {
      id: getInstallId().slice(0, 8),
      online: navigator.onLine,
      v: APP_VERSION,
      persisted: this.storagePersisted,
      quotaMB: est?.quota != null ? Math.round(est.quota / 1048576) : null,
      ...bootSnapshot,
    });
    this.checkSWRegistration();

    // First: use cached data immediately so the app renders without waiting
    // This ensures offline users see content right away
    const hasCache = await this.useCachedData();
    console.log('[Store] useCachedData returned:', hasCache);

    // Then: try to refresh from CMS in the background
    // If offline, this will silently fall back to cache (no error screen)
    if (hasCache) {
      // Refresh in background after a short delay
      console.log('[Store] scheduling background refresh in 100ms');
      setTimeout(() => this.loadAllContent(), 100);
    } else {
      // No cache — must load from CMS
      console.log('[Store] no cache, loading from CMS');
      this.loadAllContent();
    }
  }

  // Native durable state layer (Capacitor migration, 2026-12-24). See
  // src/model/persistence.ts for the seam and its quarantine discipline.
  private async initNativeStateLayer() {
    if (!isNativeBackend()) return;
    try {
      const json = await loadStateNative();
      if (json) {
        const parsed = JSON.parse(json);
        delete parsed.cachedContent;
        this.setState(parsed);
        console.log('[persist] native state file loaded:', Math.round(json.length / 1024) + 'KB');
      } else {
        // First native launch: adopt whatever the PWA era kept in
        // localStorage (Chrome preserved it through every wipe event).
        const existing = loadStateBrowser();
        if (existing) {
          await saveStateNative(existing);
          console.log('[persist] seeded native state file from localStorage');
        }
      }
    } catch (e: any) {
      // loadStateNative only throws when quarantine itself failed — the
      // unrecoverable case. Disable native saves for the session rather than
      // risk overwriting data we cannot read (freeder self-wipe discipline).
      console.error('[persist] native state init failed:', e?.message || e);
      this.nativeSaveDisabled = true;
      this.setState({ toast: 'Storage problem — progress is NOT being saved this session' });
    } finally {
      this.nativeStateReady = true;
    }
    // Mop up any stray service worker registered in the WebView profile.
    // Before 2026-12-24 app.html evaluated isNative at parse time, which
    // raced the Capacitor bridge injection and could register the PWA
    // service worker INSIDE the APK. Registrations persist in the app
    // profile and would serve cached shells — the stale-content disease
    // inside the APK. app.html now checks at 'load' (race-free); this
    // unregister converges any device that already caught a stray (takes
    // effect from the next navigation). On a healthy device it's a no-op.
    try {
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.getRegistrations()
          .then((regs) => { for (const r of regs) { r.unregister(); } })
          .catch(() => {});
      }
    } catch { /* never blocks boot */ }
    // OTA state machine: mark this boot confirmed when running from a staged
    // bundle, then the throttled boot-time update check.
    confirmOtaBoot();
    otaBootCheck().then((t) => { if (t) this.setState({ toast: t }); });
    // Hardware back button: without this listener the WebView silently exits
    // the app on back (Capacitor BridgeActivity finds no listener). The app
    // has no router history to walk — back closes the settings drawer when
    // open, otherwise exits at the root.
    import('@capacitor/app').then(({ App }) => {
      App.addListener('backButton', () => {
        if ((this.state as any).isSettingsOpen) {
          this.setState({ isSettingsOpen: false } as any);
        } else {
          App.exitApp();
        }
      });
    }).catch(() => {});
    // Flush pending native saves when the app hides or the page unloads —
    // a user closing the app inside the debounce window must not lose the
    // last save (freeder reproduced exactly this).
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.flushNativeSave(); });
    window.addEventListener('pagehide', () => this.flushNativeSave());
  }

  // Debounced native file write. SAVE failures are surfaced (console) but do
  // NOT disable persistence — disk-full is transient; silent persistence
  // death is the worst outcome.
  private persistStateNative(json: string) {
    this.nativeSavePending = json;
    clearTimeout(this.nativeSaveTimer);
    this.nativeSaveTimer = setTimeout(() => this.flushNativeSave(), 300);
  }

  private async flushNativeSave() {
    const json = this.nativeSavePending;
    this.nativeSavePending = null;
    clearTimeout(this.nativeSaveTimer);
    if (!json || !isNativeBackend()) return;
    try {
      await saveStateNative(json);
    } catch (e: any) {
      console.error('[persist] native save failed:', e?.message || e);
    }
  }

  // Cache API cache name for content files
  private static CONTENT_CACHE = 'lek2-content-v1';

  // Save data to Cache API (handles files of any size, unlike localStorage)
  private async cachePut(filename: string, data: any) {
    try {
      const cache = await caches.open(Store.CONTENT_CACHE);
      const json = JSON.stringify(data);
      const response = new Response(json, {
        headers: { 'Content-Type': 'application/json' }
      });
      await cache.put(`${CMS_BASE}/${filename}`, response);
      console.log(`[Cache] Saved ${filename}: ${Math.round(json.length / 1024)}KB`);
    } catch (e: any) {
      console.error(`[Cache] Failed to save ${filename}:`, e.message);
    }
  }

  // Load data from Cache API
  // D5 multi-level: level.json's `levels` array lists level ids, each living
  // at cms/levels/<id>.json. Legacy single-level files (turns but no `levels`
  // key) wrap into a one-entry map so getLevel() has a single code path.
  private async loadLevelsMap(levelData: any, fromCacheOnly = false): Promise<Record<string, any>> {
    if (!levelData) return {};
    const ids: string[] = Array.isArray(levelData.levels) ? levelData.levels : [];
    if (!ids.length) {
      return levelData.id && Array.isArray(levelData.turns) ? { [levelData.id]: levelData } : {};
    }
    const entries = await Promise.all(ids.map(async (id) => {
      let d = null;
      if (fromCacheOnly) {
        d = await this.cacheGet(`levels/${id}.json`);
      } else {
        const r = await this.fetchFromCMS(`levels/${id}.json`);
        d = r.data || await this.cacheGet(`levels/${id}.json`);
      }
      return d ? [id, d] : null;
    }));
    const map: Record<string, any> = {};
    for (const e of entries) if (e) map[(e as any)[0]] = (e as any)[1];
    if (!Object.keys(map).length && levelData.id && Array.isArray(levelData.turns)) {
      map[levelData.id] = levelData;
    }
    return map;
  }

  private async cacheGet(filename: string): Promise<any | null> {
    try {
      const cache = await caches.open(Store.CONTENT_CACHE);
      const response = await cache.match(`${CMS_BASE}/${filename}`);
      if (response) {
        const data = await response.json();
        console.log(`[Cache] Loaded ${filename} from cache`);
        return data;
      }
    } catch (e: any) {
      console.log(`[Cache] No cache for ${filename}:`, e.message);
    }
    return null;
  }

  // Fetch JSON from CMS with Cache API fallback
  async fetchFromCMS(filename: string): Promise<{ data: any; fromCache: boolean }> {

    // Try CMS first
    try {
      const response = await fetch(`${CMS_BASE}/${filename}?t=${Date.now()}`, {
        method: 'GET',
        headers: { 'Accept': 'application/json' },
      });
      if (response.ok) {
        const data = await response.json();
        const count = Array.isArray(data) ? data.length : Object.keys(data).length;
        console.log(`[CMS] ${filename} fetched: ${count} items`);
        // Cache via Cache API (handles 10MB+ files that localStorage can't)
        await this.cachePut(filename, data);
        return { data, fromCache: false };
      }
      console.log(`[CMS] ${filename} HTTP ${response.status}`);
    } catch (e) {
      console.log(`[CMS] ${filename} fetch failed (offline?)`);
    }

    // Fallback to Cache API
    const cached = await this.cacheGet(filename);
    if (cached) return { data: cached, fromCache: true };

    // No bundled-JSON fallback: content comes only from the CMS (network)
    // or the Cache API (offline). Stale bundled fixtures caused silent
    // content regressions.
    return { data: null, fromCache: true };
  }

  async loadAllContent() {
    console.log('[Store] loadAllContent started, state.vocabItems:', this.state.vocabItems?.length, 'state.episodes:', this.state.episodes?.length);
    this.setState({ isLoading: true, loadError: null });

    // Fetch all CMS data in parallel
    const results = await Promise.all([
      this.fetchFromCMS('vocab_items.json'),
      this.fetchFromCMS('episodes.json'),
      this.fetchFromCMS('characters.json'),
      this.fetchFromCMS('places.json'),
      this.fetchFromCMS('attributes.json'),
      this.fetchFromCMS('tags.json'),
    ]);

    // Track which files came from cache (CMS fetch failed)
    const cachedFiles: string[] = [];
    let vocabItems = results[0].data;
    if (results[0].fromCache) cachedFiles.push('vocabulary');
    let episodes = results[1].data;
    if (results[1].fromCache) cachedFiles.push('episodes');
    let characters = results[2].data;
    if (results[2].fromCache) cachedFiles.push('characters');
    let places = results[3].data;
    if (results[3].fromCache) cachedFiles.push('places');
    let attributes = results[4].data;
    if (results[4].fromCache) cachedFiles.push('attributes');
    let tags = results[5].data;
    if (results[5].fromCache) cachedFiles.push('tags');

    // IMAGE CACHE INVALIDATION: when image-bearing content CHANGES, pictures
    // may appear under OLD URLs with NEW bytes (regenerated portrait at the
    // same path). Bump imageVersion then, and only then — a fresh CMS read of
    // UNCHANGED content keeps the old stamp, so previously cached ?v= entries
    // stay valid and no images are re-downloaded. (2026-10-17: bumping on
    // every fresh read orphaned the whole cache on each launch.)
    const freshFromCms = results.some(r => !r.fromCache && r.data);
    let imageVersion: number = this.state.imageVersion || 0;
    const newFingerprint = contentFingerprint(characters, places, tags, ART_VERSION);
    const contentChanged = freshFromCms
      && (!this.state.contentFingerprint || this.state.contentFingerprint !== newFingerprint);
    if (contentChanged) imageVersion = Date.now();

    // For any null results, try falling back to existing state
    const existing = loadState();

    // D2: the turn-based demo level is bundled content at the same URL
    // (single-source hosting: frontend + content updated by one button).
    const levelResult = await this.fetchFromCMS('level.json');
    let b4Bundle: any = null;
    try {
      const b4Res = await this.fetchFromCMS('b4/bundle.json');
      b4Bundle = b4Res.data || (await this.cacheGet('b4/bundle.json'));
    } catch (e) {
      b4Bundle = await this.cacheGet('b4/bundle.json');
    }
    let levelData = levelResult.data;
    if (!levelData) levelData = this.state.level || existing?.level || null;
    const levelsMap = await this.loadLevelsMap(levelData);

    if (!vocabItems) vocabItems = this.state.vocabItems || existing.vocabItems;
    if (!episodes)   episodes   = this.state.episodes   || existing.episodes;
    if (!characters) characters = this.state.characters || existing.characters;
    if (!places)     places     = this.state.places     || existing.places;
    if (!attributes)   attributes   = this.state.attributes   || existing.attributes;
    if (!tags)       tags       = this.state.tags       || existing.tags;

    // If we still have no essential data, check if we already have cached data in state
    // (from useCachedData) before showing an error
    if (!vocabItems || !episodes) {
      const hasCachedData = this.state.vocabItems && Array.isArray(this.state.vocabItems) && this.state.vocabItems.length > 0
                         && this.state.episodes && Array.isArray(this.state.episodes) && this.state.episodes.length > 0;
      console.log('[Store] No CMS data. hasCachedData:', hasCachedData, 'this.state.vocabItems:', this.state.vocabItems?.length);
      if (hasCachedData) {
        // Already have data from useCachedData — just show a toast
        console.log('[Store] Using existing cached data, showing toast');
        this.setState({
          isLoading: false,
          toast: 'Content refresh failed. Using previously cached content.',
        });
        return;
      }
      console.log('[Store] No cached data available, showing error');
      this.setState({
        isLoading: false,
        loadError: 'Failed to load content. No cached data available.',
      });
      return;
    }

    // Normalize episodes: CMS sends stage_directions as string, we need arrays
    const normalizedEpisodes = (episodes as any[]).map(normalizeEpisode);

    // Convert array data to maps for controller compatibility
    const charactersMap = arrayToMap(characters);
    const placesMap = arrayToMap(places);

    // Stamp picture URLs with the content version (see stampPictures).
    stampPictures([charactersMap, placesMap], imageVersion);
    const attributesMap = arrayToMap(attributes);
    const tagsMap = tagsArrayToMap(tags);
    const tagsMeta = tagsArrayToMeta(tags);

    // Update prodEnv content
    prodEnv.content = {
      ...prodEnv.content,
      vocabItems,
      episodes: normalizedEpisodes,
      characters: charactersMap,
      places: placesMap,
      attributes: attributesMap,
      tags: tagsMap,
      tagMeta: tagsMeta,
    };
    prodEnv.loadContent = () => vocabItems;
    prodEnv.content.level = levelData;
    prodEnv.content.levels = levelsMap;
    if (b4Bundle && b4Bundle.levels) {
      prodEnv.content.b4Levels = b4Bundle.levels;
      prodEnv.content.b4Episodes = b4Bundle.episodes || [];
      prodEnv.content.b4TagMap = b4Bundle.tagMap || {};
      prodEnv.content.b4TagMeta = b4Bundle.tagMeta || {};
      prodEnv.content.b4TripletsByKey = b4Bundle.tripletsByKey || {};
      prodEnv.content.b4TripletsByCard = b4Bundle.tripletsByCard || {};
    }

    // Merge stats with any new cards. Fresh players (no local progress, seed
    // not yet consumed) start the demo with the bundled seed — the attached
    // v1 state's due pile — so the right cards are due from the first load.
    const cards = this.state.cards || [];
    const oldStats = this.state.cardStats || {};
    const newCards = cards.length === 0 ? this.generateCards(vocabItems as any[]) : cards;
    const seed = levelData && levelData.seedProgress;
    const freshPlayer = !this.state.seedApplied && Object.keys(oldStats).length === 0 && (this.state.againQueue || []).length === 0;
    const cardStats = this.mergeStats(freshPlayer && seed ? seed.cardStats : oldStats, newCards);
    const seededAgain = freshPlayer && seed ? (seed.againQueue || []) : null;

    // Apply handler updates
    const loadHandler = (Handlers as Record<string, Function>)['onLoadContent'];
    const epHandler = (Handlers as Record<string, Function>)['onLoadEpisodes'];

    let updates: any = {
      isLoading: false,
      loadError: null,
      imageVersion,
      contentFingerprint: newFingerprint,
      vocabItems,
      episodes: normalizedEpisodes,
      characters: charactersMap,
      places: placesMap,
      attributes: attributesMap,
      tags: tagsMap,
      tagMeta: tagsMeta,
      cards: newCards,
      cardStats,
      level: levelData,
      levels: levelsMap,
      againQueue: seededAgain !== null ? seededAgain : (this.state.againQueue || []),
      seedApplied: freshPlayer ? true : (this.state.seedApplied || false),
      ...(b4Bundle && b4Bundle.levels ? {
        b4Levels: b4Bundle.levels,
        b4Episodes: b4Bundle.episodes || [],
        b4TagMap: b4Bundle.tagMap || {},
        b4TagMetaMap: b4Bundle.tagMeta || {},
        b4TripletsByKey: b4Bundle.tripletsByKey || {},
        b4TripletsByCard: b4Bundle.tripletsByCard || {},
      } : {}),
    };
    // If the app reloaded mid-Beta-4-level, keep nonloc tags merged for quiz picking.
    if (b4Bundle && b4Bundle.tagMap && (this.state.betaVersion === 4 || updates.betaVersion === 4)) {
      updates.tags = { ...tagsMap, ...(b4Bundle.tagMap || {}) };
      updates.tagMeta = { ...tagsMeta, ...(b4Bundle.tagMeta || {}) };
    }

    // Show toast when any CMS fetch fell back to cache
    if (cachedFiles.length > 0) {
      const pretty = cachedFiles.join(', ');
      updates.toast = `Failed to refresh ${pretty}. Using cached content.`;
    }

    // The handlers merge stats against the state they receive — give them the
    // SEEDED state, or a fresh player's seed would be clobbered by the
    // handler's merge against the pre-seed (empty) cardStats.
    const stateForHandlers = {
      ...this.state,
      cardStats,
      againQueue: seededAgain !== null ? seededAgain : (this.state.againQueue || []),
    };
    if (loadHandler) {
      const loadUpdates = loadHandler(stateForHandlers, prodEnv);
      updates = { ...updates, ...loadUpdates };
    }
    if (epHandler) {
      const epUpdates = epHandler(stateForHandlers, prodEnv);
      updates = { ...updates, ...epUpdates };
    }

    this.setState(updates, () => {
      // Save state after successful load
      this.saveState();
      // Prefetch INSIDE the completion callback: collectImageUrls reads
      // this.state.levels, which is still {} when called synchronously
      // after setState — a first visit cached only characters/places and
      // never the level object art (found by test-first-visit-v2: a single
      // cold load left 44 of 78 picture URLs uncached).
      this.ensureImagesCached(charactersMap, placesMap);
    });

    console.log('[CMS] Loaded:', {
      vocabItems: (vocabItems as any[]).length,
      episodes: (episodes as any[]).length,
      characters: Object.keys(charactersMap).length,
      places: Object.keys(placesMap).length,
      attributes: Object.keys(attributesMap).length,
      tags: Object.keys(tagsMap).length,
      cachedFiles,
    });

    // Prefetch (and repair) all images so the app works fully offline. When
    // image-bearing content actually CHANGED, the URLs carry a fresh ?v=
    // stamp and the SW re-fetches them; pruneStaleImageVariants() (inside the
    // ensure pass) deletes superseded entries (old stamps, renamed orphans)
    // — never BEFORE the fresh bytes land (deleting first left the cache
    // empty when the fetch failed, worse than temporarily serving old bytes).
    // (The ensureImagesCached call itself lives in the setState completion
    // callback above: collectImageUrls reads this.state.levels, which is not
    // yet applied at this point — calling it here cached only characters/
    // places on a first visit, never the level object art.)
  }

  // Inline card generation (same logic as controller)
  private generateCards(vocabItems: any[]) {
    if (!vocabItems || !Array.isArray(vocabItems)) return [];
    const cards: any[] = [];
    for (const item of vocabItems) {
      cards.push({ id: `card-${item.id}-eng-thai`, vocabId: item.id, direction: 'eng-thai', front: item.english, back: item.thai, phonetics: item.phonetics });
      cards.push({ id: `card-${item.id}-thai-eng`, vocabId: item.id, direction: 'thai-eng', front: item.thai, back: item.english, phonetics: item.phonetics });
    }
    // Shuffle
    for (let i = cards.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [cards[i], cards[j]] = [cards[j], cards[i]];
    }
    return cards;
  }

  // ===================== OFFLINE IMAGE CACHE (verify-and-repair) =====================
  //
  // Images are cached by the Service Worker. Two failure modes caused the
  // "broken image after backgrounding" bug:
  //   1. Prefetch fired while the page was NOT yet SW-controlled (first
  //      visit, slow SW startup): fetches bypassed the SW entirely, nothing
  //      was cached — yet the log claimed "Prefetched 20/20".
  //   2. Transient failures (navigation aborting in-flight prefetches,
  //      flaky network, cache eviction) left PERMANENT gaps: nothing ever
  //      re-checked whether all images actually made it into the cache.
  //
  // ensureImagesCached() fixes both:
  //   - waits for SW control before doing any fetching
  //   - delegates bulk caching to the SW (CACHE_URLS message), so requests
  //     are guaranteed to be intercepted and cache.put()ed by the SW itself
  //   - VERIFIES every URL against the Cache API afterwards and re-fetches
  //     stragglers through the SW as a second chance
  //   - runs on content load, on 'online', and on every foreground return,
  //     so gaps are repaired whenever the device is online
  //
  // 2026-10-17 (the "cache never updated to reflect new content" bug):
  //   - imageVersion is bumped ONLY when image-bearing content changes
  //     (contentFingerprint), not on every fresh read — every bump orphans
  //     previous ?v= entries and re-downloads all images
  //   - when a bump does happen, the SW serves across ?v= stamps
  //     (ignoreSearch fallback) until the fresh bytes are cached, and only
  //     then pruneStaleImageVariants() deletes superseded entries — never
  //     before (old code evicted first; a failed refresh left the cache
  //     EMPTY, strictly worse than serving stale bytes)
  private imageCacheUrls: string[] = [];
  private ensureImagesPromise: Promise<void> | null = null;

  private collectImageUrls(charactersMap?: Record<string, any>, placesMap?: Record<string, any>): string[] {
    const urls: string[] = [];
    // 2026-12-15 (third stale-art incident): the prefetch list MUST emit
    // exactly the URLs the View requests. The View stamps every /img/ URL
    // with ?v=ART_VERSION (imgUrl in View.tsx); previously this collector
    // emitted UNSTAMPED URLs, so a device holding stale bytes under the
    // unstamped URL passed the SW's exact-version check ("alreadyCached")
    // forever, and the View's stamped request fell back (ignoreSearch) to
    // those same stale bytes. Nothing ever revalidated. Stamping here makes
    // "exact match present" mean "fresh for this build" — an ART_VERSION
    // bump orphans old entries and forces a real re-fetch, and the pruner
    // then deletes the superseded variants. (Verified by
    // test-image-freshness.mjs, which fails if this stamp is removed.)
    const stamp = (pic: string) =>
      pic.includes('?v=') || !pic.includes('/img/') ? pic : `${pic}?v=${ART_VERSION}`;
    const chars = charactersMap || (this.state.characters as Record<string, any>) || {};
    const places = placesMap || (this.state.places as Record<string, any>) || {};
    for (const item of [...Object.values(chars), ...Object.values(places)]) {
      if (item && item.picture) {
        const pic = stamp(item.picture);
        urls.push(pic.startsWith('/') ? `${CMS_BASE}${pic}` : pic);
      }
    }
    // D2/D5: prefetch level object pictures and tag glyphs too, so the
    // whole level set is available offline, not just the cast and set.
    const levelsAll: Record<string, any> = { ...(this.state.levels || {}) };
    if (this.state.level && (this.state.level as any).id) {
      levelsAll[(this.state.level as any).id] = this.state.level;
    }
    // Beta 4 levels live in b4Levels (public/cms/b4/bundle.json): prefetch their
    // object and unique container art too, and protect them from the pruner.
    const b4LevelsAll: Record<string, any> = { ...((this.state.b4Levels as Record<string, any>) || {}) };
    for (const lvl of Object.values(b4LevelsAll)) {
      for (const item of Object.values((lvl as any).objects || {})) {
        if (item && (item as any).picture) {
          const pic = stamp((item as any).picture);
          urls.push(pic.startsWith('/') ? `${CMS_BASE}${pic}` : pic);
        }
      }
      for (const c of (lvl as any).containers || []) {
        if (c && c.picture) {
          const pic = stamp(c.picture);
          urls.push(pic.startsWith('/') ? `${CMS_BASE}${pic}` : pic);
        }
      }
    }
    for (const lvl of Object.values(levelsAll)) {
      for (const item of Object.values((lvl as any).objects || {})) {
        if (item && (item as any).picture) {
          const pic = stamp((item as any).picture);
          urls.push(pic.startsWith('/') ? `${CMS_BASE}${pic}` : pic);
        }
      }
      // Container pictures (b2v7): keyed by container NAME, referenced only
      // from level JSON containers[].picture — never prefetched before this
      // line, which is why they broke offline (and looked "missing").
      for (const c of (lvl as any).containers || []) {
        if (c && c.picture) {
          const pic = stamp(c.picture);
          urls.push(pic.startsWith('/') ? `${CMS_BASE}${pic}` : pic);
        }
      }
    }
    const tagMeta = (this.state.tagMeta as Record<string, any>) || {};
    for (const item of Object.values(tagMeta)) {
      if (item && (item as any).picture) {
        const pic = stamp((item as any).picture);
        urls.push(pic.startsWith('/') ? `${CMS_BASE}${pic}` : pic);
      }
    }
    // The narrator speaks in every level but is not a characters.json entry;
    // without this its image is never prefetched and breaks offline.
    urls.push(`${CMS_BASE}/img/narrator.jpg?v=${ART_VERSION}`);
    // View-side artwork that no JSON references: the welcome mural and the
    // loading-screen narrator thumb are hardcoded in View.tsx, and thumbUrl()
    // rewrites every /img/<name> request to /img/thumbs/<name> (avatars,
    // small cards). pruneStaleImageVariants() treats /cms/img/** as managed,
    // so without these the pruner reaps them as "orphans" and they break
    // offline (found by test-offline-images-v2: welcome.jpg was pruned on
    // every second ensure pass).
    urls.push(`${CMS_BASE}/img/welcome.jpg?v=${ART_VERSION}`);
    urls.push(`${CMS_BASE}/img/thumbs/narrator.jpg?v=${ART_VERSION}`);
    const withThumbs = urls.flatMap((u) =>
      u.includes('/img/') && !u.includes('/img/thumbs/')
        ? [u, u.replace('/img/', '/img/thumbs/')]
        : [u]);
    return [...new Set(withThumbs)];
  }

  // Wait until the page is controlled by a service worker, so that image
  // requests are actually intercepted (and therefore cached).
  private waitForSWController(timeoutMs = 30000): Promise<boolean> {
    return new Promise((resolve) => {
      if (!('serviceWorker' in navigator)) return resolve(false);
      if (navigator.serviceWorker.controller) return resolve(true);
      let done = false;
      const finish = (ok: boolean) => { if (!done) { done = true; resolve(ok); } };
      navigator.serviceWorker.addEventListener('controllerchange', () => finish(true), { once: true });
      navigator.serviceWorker.ready.then(() => {
        // ready means an active SW exists; if the page still isn't
        // controlled, keep waiting for controllerchange until timeout
        if (navigator.serviceWorker.controller) finish(true);
      }).catch(() => {});
      setTimeout(() => finish(!!navigator.serviceWorker.controller), timeoutMs);
    });
  }

  // Ask the SW to bulk-cache URLs; resolves with the SW's result report or
  // null on timeout. The SW skips already-cached URLs and retries failures.
  private requestSWCacheUrls(urls: string[], timeoutMs = 90000): Promise<any | null> {
    return new Promise((resolve) => {
      const ctrl = navigator.serviceWorker?.controller;
      if (!ctrl) return resolve(null);
      let done = false;
      const finish = (val: any) => { if (!done) { done = true; navigator.serviceWorker.removeEventListener('message', h); resolve(val); } };
      const h = (ev: MessageEvent) => {
        if (ev.data?.type === 'CACHE_URLS_DONE') finish(ev.data.results);
      };
      navigator.serviceWorker.addEventListener('message', h);
      ctrl.postMessage({ type: 'CACHE_URLS', urls });
      setTimeout(() => finish(null), timeoutMs);
    });
  }

  private async isUrlCached(url: string): Promise<boolean> {
    try {
      const names = await caches.keys();
      for (const name of names) {
        if (!name.startsWith('lek2') || name.includes('content')) continue;
        const cache = await caches.open(name);
        // ignoreVary: entries cached by <img> requests carry the Origin
        // header in their vary key — a plain string match (no Origin) must
        // still see them, otherwise we report false gaps and re-repair forever.
        // ignoreSearch: the SW serves cache entries across ?v= stamps
        // (findInAnyCache falls back to ignoreSearch), so a URL is "cached"
        // when any variant of its path is present.
        if (await cache.match(url, { ignoreVary: true, ignoreSearch: true })) return true;
      }
    } catch (e) { /* ignore */ }
    return false;
  }

  private ensureImagesCached(charactersMap?: Record<string, any>, placesMap?: Record<string, any>): Promise<void> {
    // Coalesce concurrent calls (load + online + visibilitychange can overlap)
    if (this.ensureImagesPromise) return this.ensureImagesPromise;
    this.ensureImagesPromise = this.doEnsureImagesCached(charactersMap, placesMap)
      .finally(() => { this.ensureImagesPromise = null; });
    return this.ensureImagesPromise;
  }

  // Delete superseded image entries from all lek2 asset caches, so the
  // cache reflects the CURRENT content instead of accumulating dead weight:
  //   - variants of current paths cached under a DIFFERENT ?v= stamp
  //     (only deleted once the current stamp is safely cached somewhere)
  //   - orphans: files the current content no longer references (e.g.
  //     renamed away during a content regeneration)
  // Old entries are deliberately kept until the fresh bytes are in place —
  // the SW still serves them as a fallback while the new version downloads.
  private async pruneStaleImageVariants(currentUrls: string[]) {
    try {
      const currentByPath = new Map<string, string>();
      const managedPrefixes = new Set<string>();
      for (const u of currentUrls) {
        const pu = new URL(u, location.href);
        // Store the ABSOLUTE href: cache keys are absolute, a raw (possibly
        // relative) URL would mismatch and prune everything in sight.
        currentByPath.set(pu.pathname, pu.href);
        managedPrefixes.add(pu.pathname.replace(/[^/]+$/, ''));
      }
      const isManagedImage = (pathname: string) =>
        [...managedPrefixes].some((pre) => pathname.startsWith(pre))
        && /\.(png|jpe?g|webp|gif|svg)$/i.test(pathname);

      // Which current paths have their EXACT current URL cached somewhere?
      const names = (await caches.keys()).filter((n) => n.startsWith('lek2') && !n.includes('content'));
      // DETERMINISM: superseded-variant deletion is only safe once the
      // CURRENT bytes are actually cached. The bulk CACHE_URLS pass can
      // report "already cached" while DOM-driven fetches are still in
      // flight (its exact-match check sees entries the fetch handler is
      // about to write), which used to leave the prune pass with an empty
      // exactPaths and keep every stale variant until the next boot.
      // Re-check each current URL here and fetch whatever is still missing
      // through the SW — the SW populates the current cache with the fresh
      // response before answering — so pruning below is deterministic.
      const exactlyCached = async (u: string) => {
        for (const name of names) {
          const cache = await caches.open(name);
          if (await cache.match(u, { ignoreVary: true })) return true;
        }
        return false;
      };
      for (const u of currentUrls) {
        if (await exactlyCached(u)) continue;
        try {
          await fetch(u);
          // The SW migrates legacy bytes to the current cache in the
          // BACKGROUND (fetch handler returns the legacy response
          // immediately), so the exact entry may not exist yet — wait for
          // it before deciding what is superseded. Bounded: offline devices
          // keep their legacy variants as the fallback path.
          const t0 = Date.now();
          while (Date.now() - t0 < 15000 && !(await exactlyCached(u))) {
            await new Promise((r) => setTimeout(r, 500));
          }
        } catch { /* offline: keep legacy variants as fallback */ }
      }
      const exactPaths = new Set<string>();
      for (const name of names) {
        const cache = await caches.open(name);
        for (const u of currentUrls) {
          if (await cache.match(u, { ignoreVary: true })) exactPaths.add(new URL(u, location.href).pathname);
        }
      }

      for (const name of names) {
        const cache = await caches.open(name);
        for (const req of await cache.keys()) {
          const p = new URL(req.url).pathname;
          if (!isManagedImage(p)) continue;
          if (!currentByPath.has(p)) {
            console.log('[Images] Pruning orphan (no longer referenced):', req.url);
            await cache.delete(req);
          } else if (req.url !== currentByPath.get(p) && exactPaths.has(p)) {
            console.log('[Images] Pruning superseded variant:', req.url);
            await cache.delete(req);
          }
        }
      }
    } catch (e: any) {
      console.warn('[Images] Prune failed (non-fatal):', e?.message);
    }
  }

  private async doEnsureImagesCached(charactersMap?: Record<string, any>, placesMap?: Record<string, any>): Promise<void> {
    const urls = this.collectImageUrls(charactersMap, placesMap);
    if (urls.length === 0) return;
    this.imageCacheUrls = urls;

    // Offline right now? Don't burn retries — we'll run again on 'online'
    // and on the next foreground return.
    if (!navigator.onLine) {
      console.log(`[Images] Offline — will cache ${urls.length} images when back online`);
      return;
    }

    // 1. Wait for SW control (first visits / SW restarts need this)
    const controlled = await this.waitForSWController();
    if (!controlled) {
      console.warn('[Images] No service worker control — falling back to direct prefetch (NOT guaranteed to cache)');
      await Promise.all(urls.map((url) => fetch(url, { mode: 'cors' }).catch(() => null)));
      return;
    }

    // 2. Bulk-cache via the SW itself (guaranteed interception + cache.put)
    console.log(`[Images] Ensuring ${urls.length} images are cached for offline use...`);
    const report = await this.requestSWCacheUrls(urls);

    // 3. VERIFY against the Cache API — never trust the fetch alone
    const missing: string[] = [];
    for (const url of urls) {
      if (!(await this.isUrlCached(url))) missing.push(url);
    }

    // 4. Second chance for stragglers: fetch through the (now controlling)
    //    SW so its fetch handler caches them
    if (missing.length > 0 && navigator.onLine) {
      console.log(`[Images] ${missing.length} images still missing after SW pass, re-fetching...`);
      await Promise.all(missing.map((url) => fetch(url, { mode: 'cors' }).catch(() => null)));
      const stillMissing: string[] = [];
      for (const url of missing) {
        if (!(await this.isUrlCached(url))) stillMissing.push(url);
      }
      missing.length = 0;
      missing.push(...stillMissing);
    }

    const cachedCount = urls.length - missing.length;
    if (missing.length === 0) {
      console.log(`[Images] Offline cache complete: ${cachedCount}/${urls.length} images` +
        (report ? ` (SW: ${report.cached?.length ?? '?'} new, ${report.alreadyCached ?? '?'} already cached)` : ''));
    } else {
      console.warn(`[Images] Offline cache INCOMPLETE: ${cachedCount}/${urls.length} images. Missing:`,
        missing.map((u) => u.split('/').pop()).join(', '));
    }

    // Remove superseded cache entries (old ?v= stamps, renamed orphans)
    // whenever a pass completes — pruneStaleImageVariants itself refuses to
    // delete a variant until the EXACT current URL is cached somewhere, so
    // an interrupted refresh degrades to "serving the old version", never
    // to "nothing at all". Gating this on forceRefresh alone never prunes:
    // the bump pass often runs while the new bytes can't download yet
    // (offline/flaky), and later passes have forceRefresh=false.
    await this.pruneStaleImageVariants(urls);
  }

  // Called when the device comes back online or the app returns to the
  // foreground: repair any gaps in the offline image cache.
  // Does a cheap gap check first — the full pass only runs when something
  // is actually missing (and at most once per 30s for persistent failures).
  private lastGapRepairAt = 0;

  // Request persistent storage so the browser never silently evicts the SW
  // registration or caches under disk pressure. Cheap and idempotent; the
  // grant decision is engagement-based, so we re-ask on every 'online' too.
  // Status is exposed via storagePersisted for the diagnostics panel.
  public storagePersisted: boolean | null = null;
  private ensurePersistentStorage = async () => {
    try {
      if (typeof navigator === 'undefined' || !navigator.storage?.persist) return;
      const persisted = await navigator.storage.persisted();
      this.storagePersisted = persisted;
      if (persisted) { swLog('persist', { granted: true }); return; }
      const granted = await navigator.storage.persist();
      this.storagePersisted = granted;
      swLog('persist', { granted });
      console.log(`[Store] storage.persist(): ${granted ? 'GRANTED' : 'denied (will re-ask on next online)'}`);
    } catch (e: any) {
      console.warn('[Store] persist request failed (non-fatal):', e?.message);
    }
  };

  // Watchdog: Chrome DISCARDS a service worker registration if an update
  // check gets a 404 (e.g. GitHub Pages blips during a force-push deploy) —
  // localStorage survives, the SW and its caches stop serving, and the next
  // offline launch dies at the browser level with the "You're offline"
  // interstitial. Detect the missing registration and re-heal at the first
  // online moment instead of waiting for the user to notice.
  private swHealInFlight = false;
  private pendingUpdateResult?: string;
  private handleOtaToast = (ev: Event) => {
    const msg = (ev as CustomEvent).detail;
    if (typeof msg === 'string' && msg) this.setState({ toast: msg });
  };

  private checkSWRegistration = async () => {
    try {
      // NATIVE: never register or heal a service worker. The OTA channel
      // (files/ota/current + OtaWebViewClient) replaces the SW offline cache
      // on Android. The healer also matched `scope.includes('/thai-rpg-2/')`,
      // which never matches https://localhost/, so on native it re-registered
      // sw.js on EVERY boot — right after initNativeStateLayer unregistered it.
      // A SW controlling https://localhost/ then intercepts /_ota/ navigation
      // and its fetch() bypasses OtaWebViewClient -> 404 -> rollback loop
      // (diagnosed on device 2026-12-25: ota-rejected:["2026.12.24.8"]).
      if (isNativeBackend()) return;
      if (typeof navigator === 'undefined' || !navigator.serviceWorker?.getRegistrations) return;
      const regs = await navigator.serviceWorker.getRegistrations();
      const ours = regs.filter((r) => r.scope.includes('/thai-rpg-2/'));
      const active = ours.find((r) => r.active);
      if (active) {
        swLog('swd-ok', { state: active.active!.state });
        return;
      }
      if (this.swHealInFlight) return;
      this.swHealInFlight = true;
      swLog('swd-missing', {
        totalRegs: regs.length,
        ours: ours.length,
        online: navigator.onLine,
        ...(await captureStorageSnapshot()),
      });
      if (!navigator.onLine) {
        // Can't heal without network — the 'online' listener will re-run us.
        swLog('swd-heal-deferred', { reason: 'offline' });
        return;
      }
      const swUrl = 'sw.js?v=' + new Date().toISOString().slice(0, 10);
      const reg = await navigator.serviceWorker.register(swUrl, { updateViaCache: 'none' });
      swLog('swd-healed', { active: !!reg.active, installing: !!reg.installing });
      reg.update?.().catch(() => {});
    } catch (e: any) {
      swLog('swd-error', e?.message || 'unknown');
    } finally {
      this.swHealInFlight = false;
    }
  };

  private repairImageCacheIfOnline = async () => {
    if (!navigator.onLine) return;
    if (this.imageCacheUrls.length === 0) return; // content not loaded yet
    if (this.ensureImagesPromise) return; // a pass is already running
    if (Date.now() - this.lastGapRepairAt < 30_000) return;
    for (const url of this.imageCacheUrls) {
      if (!(await this.isUrlCached(url))) {
        console.log('[Images] Cache gap detected while online — repairing...');
        this.lastGapRepairAt = Date.now();
        this.ensureImagesCached();
        return;
      }
    }
  };

  private handleVisibilityForImages = () => {
    if (document.hidden) return;
    this.repairImageCacheIfOnline();
    // Re-render on foreground return: the local day may have rolled over
    // while the page was backgrounded/frozen (mobile PWA resume), and every
    // date-dependent number (header counters, due dates, played-today
    // exclusions) is derived at render time. Without this, a resumed page
    // kept showing yesterday's counts until the first tap.
    this.forceUpdate();
  };

  // Inline stats merge (same logic as controller)
  private mergeStats(oldStats: Record<string, any>, cards: any[]) {
    if (!oldStats) return {};
    const newStats: Record<string, any> = {};
    for (const card of cards) {
      if (oldStats[card.id]) newStats[card.id] = { ...oldStats[card.id] };
    }
    return newStats;
  }

  // Use cached data from Cache API to render immediately.
  // The Cache API handles 10MB+ files that localStorage cannot.
  async useCachedData(): Promise<boolean> {
    console.log('[Store] useCachedData called');
    // 1. Load lightweight state (settings, cardStats, etc.)
    const lightweight = loadState();

    // 2. Load content arrays from Cache API
    const [vocabItems, episodes, characters, places, attributes, tags, levelCached] = await Promise.all([
      this.cacheGet('vocab_items.json'),
      this.cacheGet('episodes.json'),
      this.cacheGet('characters.json'),
      this.cacheGet('places.json'),
      this.cacheGet('attributes.json'),
      this.cacheGet('tags.json'),
      this.cacheGet('level.json'),
    ]);
    const b4Cached: any = await this.cacheGet('b4/bundle.json');

    const hasContent = vocabItems && Array.isArray(vocabItems) && vocabItems.length > 0
                    && episodes && Array.isArray(episodes) && episodes.length > 0;
    console.log('[Store] useCachedData hasContent:', hasContent, 'vocab:', vocabItems?.length, 'ep:', episodes?.length);

    if (!hasContent) return false;

    // 3. Normalize and convert
    const normalizedEpisodes = episodes.map(normalizeEpisode);
    const charactersMap = arrayToMap(characters);
    const placesMap = arrayToMap(places);
    // Stamp with the persisted imageVersion so the offline first paint
    // requests the SAME versioned URLs as online renders (previously this
    // path rendered unversioned URLs, 503-ing against versioned cache entries
    // and producing duplicate "broken" diagnostics entries).
    stampPictures([charactersMap, placesMap], lightweight.imageVersion);
    const attributesMap = arrayToMap(attributes);
    const tagsMap = tagsArrayToMap(tags);
    const tagsMeta = tagsArrayToMeta(tags);

    // 4. Update prodEnv
    prodEnv.content = {
      ...prodEnv.content,
      vocabItems,
      episodes: normalizedEpisodes,
      characters: charactersMap,
      places: placesMap,
      attributes: attributesMap,
      tags: tagsMap,
      tagMeta: tagsMeta,
    };
    prodEnv.loadContent = () => vocabItems;
    prodEnv.content.level = levelCached || lightweight.level || null;
    if (b4Cached && b4Cached.levels) {
      prodEnv.content.b4Levels = b4Cached.levels;
      prodEnv.content.b4Episodes = b4Cached.episodes || [];
      prodEnv.content.b4TagMap = b4Cached.tagMap || {};
      prodEnv.content.b4TagMeta = b4Cached.tagMeta || {};
      prodEnv.content.b4TripletsByKey = b4Cached.tripletsByKey || {};
      prodEnv.content.b4TripletsByCard = b4Cached.tripletsByCard || {};
    }
    const cachedLevelForMap: any = levelCached || lightweight.level || null;
    const levelsMap = await this.loadLevelsMap(cachedLevelForMap, true);
    prodEnv.content.levels = levelsMap;

    // 5. Generate cards from vocab. Same one-time seed as loadAllContent:
    // fresh players start with the bundled due pile (offline first paint).
    const cards = this.generateCards(vocabItems);
    const cachedLevel: any = levelCached || lightweight.level || null;
    const seed = cachedLevel && cachedLevel.seedProgress;
    const freshPlayer = !lightweight.seedApplied && Object.keys(lightweight.cardStats || {}).length === 0 && (lightweight.againQueue || []).length === 0;
    const cardStats = this.mergeStats(freshPlayer && seed ? seed.cardStats : (lightweight.cardStats || {}), cards);
    const seededAgain = freshPlayer && seed ? (seed.againQueue || []) : null;

    // 6. Set full state
    this.setState({
      ...lightweight,
      isLoading: false,
      loadError: null,
      vocabItems,
      episodes: normalizedEpisodes,
      characters: charactersMap,
      places: placesMap,
      attributes: attributesMap,
      tags: (lightweight.betaVersion === 4 && b4Cached && b4Cached.tagMap) ? { ...tagsMap, ...b4Cached.tagMap } : tagsMap,
      tagMeta: (lightweight.betaVersion === 4 && b4Cached && b4Cached.tagMeta) ? { ...tagsMeta, ...b4Cached.tagMeta } : tagsMeta,
      cards,
      cardStats,
      ...(b4Cached && b4Cached.levels ? {
        b4Levels: b4Cached.levels,
        b4Episodes: b4Cached.episodes || [],
        b4TagMap: b4Cached.tagMap || {},
        b4TagMetaMap: b4Cached.tagMeta || {},
        b4TripletsByKey: b4Cached.tripletsByKey || {},
        b4TripletsByCard: b4Cached.tripletsByCard || {},
      } : {}),
      level: levelCached || lightweight.level || null,
      levels: levelsMap,
      againQueue: seededAgain !== null ? seededAgain : (lightweight.againQueue || []),
      seedApplied: freshPlayer ? true : (lightweight.seedApplied || false),
    }, () => {
      this.saveState();
    });

    console.log('[Store] Using cached data from Cache API');
    return true;
  }

  // Save lightweight state.
  // CRITICAL: does NOT save content arrays (too big, causes quota exceeded).
  // Content is reconstructed from per-file CMS caches on load.
  // 2026-12-24 (Capacitor migration): localStorage on BOTH platforms (keeps
  // the PWA path and all its diagnostics intact), PLUS the durable
  // app-private file on native (gated until initNativeStateLayer resolves).
  private lastBrowserSavedJson: string | null = null;
  private handlerCache: Record<string, (...args: any[]) => any> = {};

  private persistStateJson(json: string) {
    try {
      // Skip synchronous localStorage writes when the serialized state has
      // not changed since our last write (componentDidUpdate fires on every
      // render, including pure re-renders / drawer animations).
      if (this.lastBrowserSavedJson !== json) {
        localStorage.setItem('thai-rpg-2-state', json);
        this.lastBrowserSavedJson = json;
      }
    } catch (e: any) {
      console.error('[Store] localStorage save failed:', e?.message || e);
    }
    if (isNativeBackend() && this.nativeStateReady && !this.nativeSaveDisabled) {
      this.persistStateNative(json);
    }
  }

  private saveState() {
    try {
      const { isLoading, loadError, toast, vocabItems, episodes, characters, places, attributes, tags, cards, levels, level, tagMeta, b4Levels, b4Episodes, b4TripletsByKey, b4TripletsByCard, b4TagMap, b4TagMetaMap, ...lightweight } = this.state as any;
      const json = JSON.stringify(lightweight);
      this.persistStateJson(json);
      console.log('[Store] State saved:', Math.round(json.length / 1024) + 'KB');
    } catch (e: any) {
      console.error('[Store] Failed to save state:', e.message);
    }
  }

  componentDidUpdate() {
    // Backup: save lightweight state on any render
    try {
      const { isLoading, loadError, toast, vocabItems, episodes, characters, places, attributes, tags, cards, levels, level, tagMeta, b4Levels, b4Episodes, b4TripletsByKey, b4TripletsByCard, b4TagMap, b4TagMetaMap, ...lightweight } = this.state as any;
      this.persistStateJson(JSON.stringify(lightweight));
    } catch (e) {
      // Silent — explicit saveState is the primary path
    }
  }

  getHandler = (event: string) => {
    if (this.handlerCache[event]) return this.handlerCache[event];
    const fn = (...args: any[]) => {
      // 'Check for New Content' must re-fetch ALL CMS tables (tags, episodes,
      // vocab, ...). The sync controller handler can only rebuild vocab
      // cards, so tag->card links stayed stale until the next app restart
      // (2026-11-03: CMS showed reassigned cards, quiz still served old ones).
      if (event === 'onCheckForNewContent') {
        this.loadAllContent().catch((e: any) => {
          console.error('[Store] Manual content refresh failed:', e?.message || e);
        });
      }
      this.setState((prevState) => {
        const handler = (Handlers as Record<string, Function>)[event];
        if (handler) {
          return handler(prevState, prodEnv, ...args);
        }
        return {};
      });
    };
    this.handlerCache[event] = fn;
    return fn;
  };

  render() {
    // Show loading screen
    if (this.state.isLoading) {
      return <LoadingScreen />;
    }

    // Show error screen
    if (this.state.loadError) {
      return <ErrorScreen message={this.state.loadError} onRetry={() => this.loadAllContent()} />;
    }

    return (
      <ErrorBoundary>
        {(() => {
          try {
            const props = getProps(this.state, prodEnv);
            const viewProps = props;
            return <View {...(viewProps as any)} getHandler={this.getHandler} />;
          } catch (e: any) {
            return (
              <div className="min-h-screen bg-slate-100 dark:bg-slate-950 flex items-center justify-center p-4">
                <div className="bg-slate-800 rounded-2xl p-6 max-w-md text-center">
                  <div className="text-4xl mb-4">⚠️</div>
                  <h2 className="text-xl font-bold text-white mb-2">Render Error</h2>
                  <p className="text-slate-600 dark:text-slate-400 text-sm mb-4">{e?.message || 'Unknown error'}</p>
                  <button onClick={() => window.location.reload()}
                    className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-colors">
                    Reload
                  </button>
                </div>
              </div>
            );
          }
        })()}
      </ErrorBoundary>
    );
  }
}
