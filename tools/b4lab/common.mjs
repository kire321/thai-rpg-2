import { readFileSync, readdirSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { join } from 'path';
import {
  generateCards, Handlers, startLevelState, getItemLocations,
  getItemLocation, levelObjects, getLevelChoices, beta2ActionInfo,
  chooseLevelTurn, pickLevelQuizCard, pickDirectDueCardForTag, getLevel,
} from '../../src/controller/controller.js';

export const ROOT = process.env.B4_REPO_ROOT || new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
export const CMS_DIR = join(ROOT, 'public/cms');
export const LAB_OUT = process.env.B4_LAB_OUT || join(ROOT, 'b4-lab-output');
export const CACHE_DIR = join(LAB_OUT, 'cache');
export const FIXED_DAY = 20812;

export function loadCms() {
  const read = (f) => JSON.parse(readFileSync(join(CMS_DIR, f), 'utf8'));
  const vocabItems = read('vocab_items.json');
  const levels = {};
  for (const f of readdirSync(join(CMS_DIR, 'levels')).filter((f) => f.endsWith('.json')).sort()) {
    const d = read('levels/' + f);
    levels[d.id] = d;
  }
  const tagsArr = read('tags.json');
  const charactersArr = read('characters.json');
  const placesArr = read('places.json');
  const tags = Object.fromEntries(tagsArr.map((t) => [t.id, t.vocab_item_ids]));
  const characters = Object.fromEntries(charactersArr.map((c) => [c.id, c]));
  const places = Object.fromEntries(placesArr.map((p) => [p.id, p]));
  const tagMeta = Object.fromEntries(tagsArr.map((t) => [t.id, { name: t.name, description: t.description, picture: t.picture }]));
  return { vocabItems, levels, tagsArr, charactersArr, placesArr, tags, characters, places, tagMeta, episodes: read('episodes.json'), seed: read('seed.json'), level: read('level.json') };
}

// Deterministic PRNG (mulberry32)
export function rngFromSeed(seed = 1) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gaussFromRng(rng) {
  let spare = null;
  return () => {
    if (spare !== null) { const v = spare; spare = null; return v; }
    let u = 0, v = 0;
    while (u === 0) u = rng();
    v = rng();
    const r = Math.sqrt(-2 * Math.log(u));
    spare = r * Math.sin(2 * Math.PI * v);
    return r * Math.cos(2 * Math.PI * v);
  };
}

export function makeEnv(cms, gauss) {
  return {
    content: { pageTitles: [], vocabItems: cms.vocabItems, level: cms.level, tags: cms.tags, characters: cms.characters, places: cms.places, tagMeta: cms.tagMeta, episodes: cms.episodes },
    time: {
      getTimestamp: () => FIXED_DAY * 86400000,
      getDayStart: () => FIXED_DAY * 86400000,
      getDaysSinceEpoch: () => FIXED_DAY,
    },
    downloadFile: () => {},
    checkForUpdates: () => {},
    loadContent: () => cms.vocabItems,
    saveContent: () => {},
    speakThai: () => {},
    beta2Gauss: gauss,
  };
}

export const play = (s, env, evt, ...a) => {
  const u = Handlers[evt](s, env, ...a);
  return u && Object.keys(u).length ? { ...s, ...u } : s;
};

// Build a realistic morning-mixed deck state: reviewed due cards inside some of
// the level's tags, reviewed due cards outside the level (global backlog), and
// unseen cards. Quality mix avoids instant valve saturation while allowing
// again-queue entries during play.
export function seedDeck(cms, L, seedNum = 42, opts = {}) {
  const rng = rngFromSeed(seedNum);
  const allCards = generateCards(cms.vocabItems);
  const cardStats = {};
  const tagIds = [...new Set(L.turns.map((t) => t.tag))];
  const chosenTags = new Set(opts.focusTags || tagIds.slice(0, Math.min(4, tagIds.length)));
  const focusVids = new Set();
  for (const t of chosenTags) for (const v of (cms.tags[t] || [])) focusVids.add(v);
  const outsideDueTarget = opts.outsideDue ?? 24;
  const focusDuePerTag = opts.focusDuePerTag ?? 2;
  let outsideDue = 0;
  for (const v of cms.vocabItems) {
    for (const dir of ['eng-thai', 'thai-eng']) {
      const cid = `card-${v.id}-${dir}`;
      const r = rng();
      if (focusVids.has(v.id)) {
        // ~35% reviewed-due, ~45% reviewed-not-due, ~20% unseen
        if (r < 0.35) cardStats[cid] = { repetitions: 2, interval: 5, ef: 2.5, lastReviewed: FIXED_DAY - 7 - Math.floor(rng() * 5), failedToday: false };
        else if (r < 0.8) cardStats[cid] = { repetitions: 3, interval: 12, ef: 2.5, lastReviewed: FIXED_DAY - 3, failedToday: false };
      } else if (outsideDue < outsideDueTarget && r < 0.08) {
        cardStats[cid] = { repetitions: 2, interval: 6, ef: 2.5, lastReviewed: FIXED_DAY - 10 - Math.floor(rng() * 6), failedToday: false };
        outsideDue++;
      } else if (r < 0.72) {
        cardStats[cid] = { repetitions: 3, interval: 15, ef: 2.5, lastReviewed: FIXED_DAY - 4, failedToday: false };
      }
    }
  }
  return { allCards, cardStats };
}

export function makeBaseState(cms, levelObj, tagsOverride, tagsArrOverride, deck, episodeId) {
  const tags = tagsOverride || cms.tags;
  const tagMeta = tagsArrOverride
    ? Object.fromEntries(tagsArrOverride.map((t) => [t.id, { name: t.name, description: t.description, picture: t.picture }]))
    : cms.tagMeta;
  const levels = { ...cms.levels, [levelObj.id]: levelObj };
  return {
    vocabItems: cms.vocabItems,
    cards: deck.allCards,
    tags, characters: cms.characters, places: cms.places, tagMeta, episodes: cms.episodes,
    level: cms.level, levels,
    currentView: 'welcome', currentEpisodeId: episodeId || `ep_${levelObj.id}`,
    attributeScores: {}, attributes: {},
    episodePlays: {}, episodesPlayedToday: [], episodesPlayedTodayDay: FIXED_DAY,
    cardStats: JSON.parse(JSON.stringify(deck.cardStats)),
    againQueue: [...(deck.againQueue || [])], againDelayCounter: 0,
    newCardsRatedToday: 0, newCardsRatedTodayDay: FIXED_DAY,
    lastQuizCardIds: [], dateshift: 0,
    lekPowerUps: { give: 1, keep: 1, work: 1 },
    lekStances: {},
  };
}

export function startSpecificLevel(state, env, L) {
  // find episode whose .level matches L.id
  const ep = state.episodes.find((e) => e.level === L.id) || { id: `ep_${L.id}`, level: L.id };
  const s2 = { ...state, currentEpisodeId: ep.id, betaVersion: 3, currentView: 'welcome' };
  // Note: getLevel uses ep.level to look up levels[ref]. If ep.id didn't match an
  // existing episode id, startLevelState uses currentEpisodeId in returned state;
  // ensure currentEpisodeId maps to an episode with .level === L.id.
  const realEp = state.episodes.find((e) => e.level === L.id);
  const s3 = realEp ? s2 : { ...s2, episodes: [...state.episodes, ep] };
  let s = { ...s3, ...startLevelState(s3, ep) };
  return s;
}

export function nameOf(id, chars, objs, containersById) {
  if (!id) return 'someone';
  if (chars[id]) return chars[id].name;
  if (containersById && containersById[id]) return containersById[id].name;
  if (objs[id]) return objs[id].name;
  return id;
}

// DeepSeek OpenRouter client (key from runtime env or skill file — never written into repo)
const SKILL_KEY = (() => {
  try {
    const txt = readFileSync('/app/.user/skills/deepseek/SKILL.md', 'utf8');
    const m = txt.match(/sk-or-v1-[a-f0-9]+/);
    return m ? m[0] : null;
  } catch { return null; }
})();
export const OR_KEY = process.env.OPENROUTER_API_KEY || SKILL_KEY;
export const DS_MODEL = process.env.DS_MODEL || 'deepseek/deepseek-v4.1-flash-1214';

export async function dsChat({ system, user, maxTokens = 4000, temperature = 0.7, effort = 'none', retries = 4, jsonMode = true }) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 180000);
    try {
      const body = {
        model: DS_MODEL,
        max_tokens: maxTokens,
        temperature,
        reasoning: { effort },
        messages: [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: user }],
      };
      if (jsonMode) body.response_format = { type: 'json_object' };
      let res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${OR_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      if (res.status === 400 && body.response_format) {
        delete body.response_format;
        res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${OR_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: ctrl.signal,
        });
      }
      clearTimeout(timer);
      if (!res.ok) {
        const errTxt = await res.text();
        throw new Error(`HTTP ${res.status}: ${errTxt.slice(0, 300)}`);
      }
      const data = await res.json();
      const content = data.choices?.[0]?.message?.content;
      if (!content) throw new Error(`Empty content, finish=${data.choices?.[0]?.finish_reason}`);
      return { content, usage: data.usage || {} };
    } catch (e) {
      clearTimeout(timer);
      if (attempt === retries) throw e;
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
}

export function extractJson(text) {
  const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  try { return JSON.parse(cleaned); } catch {}
  // balanced brace scan
  const start = cleaned.indexOf('{');
  if (start < 0) throw new Error('No JSON object in: ' + cleaned.slice(0, 300));
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) return JSON.parse(cleaned.slice(start, i + 1)); }
  }
  throw new Error('Unbalanced JSON in: ' + cleaned.slice(0, 300));
}

export async function dsJson(opts) {
  let lastErr = null;
  for (let i = 0; i < 3; i++) {
    const r = await dsChat(opts);
    try {
      return { data: extractJson(r.content), usage: r.usage, raw: r.content };
    } catch (e) {
      lastErr = e;
      opts = { ...opts, user: opts.user + '\n\n[IMPORTANT: previous reply was malformed JSON (' + e.message.slice(0, 80) + '). Return strictly valid JSON only, every object separated by commas, all strings double-quoted and properly escaped.]' };
    }
  }
  throw lastErr;
}

export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const i = idx++;
      out[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

import { createHash } from 'crypto';
function cacheFile(key) {
  const safe = key.length > 90 ? key.slice(0, 40) + '_' + createHash('sha1').update(key).digest('hex').slice(0, 16) : key;
  return join(CACHE_DIR, safe + '.json');
}
export function cacheGet(key) {
  const p = cacheFile(key);
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null;
}
export function cacheSet(key, val) {
  mkdirSync(CACHE_DIR, { recursive: true });
  writeFileSync(cacheFile(key), JSON.stringify(val, null, 2));
}
