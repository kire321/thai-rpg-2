import fs from 'node:fs';
import path from 'node:path';
import { dsJson, mapLimit } from './ds.mjs';
import {
  vocabList, vocabById, charsList, charById, GID, CHAR_NAMES, NAME_RE, THAI_RE, PRN3_RE,
  nonlocTags, tagById, buildLevelSkeleton, FAREWELL_RE, RAW_ID_RE, checkTextCommon, findGenderIssues,
  stageToolLabel, targetNameOf, speakerNameOf, promptDesignFor,
} from './skeletons.mjs';

const ROOT = path.resolve(new URL('../..', import.meta.url).pathname);
const GEN_DIR = '/mnt/agents/work/b4ship/gen';
const FIX_CACHE = `${GEN_DIR}/fixcache`;
fs.mkdirSync(FIX_CACHE, { recursive: true });

const LOG_FILE = `${GEN_DIR}/finalize.log`;
function log(...a) {
  const line = `[${new Date().toISOString()}] ${a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`;
  fs.appendFileSync(LOG_FILE, line);
  process.stdout.write(line);
}
function cacheRead(key) {
  const p = `${FIX_CACHE}/${key}.json`;
  if (!fs.existsSync(p)) return null;
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; }
}
function cacheWrite(key, val) {
  fs.writeFileSync(`${FIX_CACHE}/${key}.json`, JSON.stringify(val));
}
const genCacheRead = (key) => {
  const p = `${GEN_DIR}/cache/${key}.json`;
  if (!fs.existsSync(p)) return null;
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; }
};

const THAI_DIR_RE = /[\u0e00-\u0e7f]/;
const LOAN_RE = /\b(loan|lend|lends|lent|borrow|borrowed|for now)\b/i;
const OWNERSHIP_CLAIM_RE = /\b(belongs to|now owns|new owner|permanently|theirs to keep|forever belongs)\b/i;

// ---------------------------------------------------------------------------
// PHASE 1: Nonloc tag partition (154 unique vocab, sizes preserved on swaps)
// ---------------------------------------------------------------------------
async function prepareTagsAndTriplets() {
  const tags = nonlocTags.map((t) => ({ ...t, vocab_item_ids: [...t.vocab_item_ids] }));
  // 1. Remove duplicate 402-14. from tag_pn_11 (keep in tag_pn_10)
  const pn11 = tags.find((t) => t.id === 'tag_pn_11');
  pn11.vocab_item_ids = pn11.vocab_item_ids.filter((v) => v !== '402-14.');

  const origSizes = Object.fromEntries(tags.map((t) => [t.id, t.vocab_item_ids.length]));
  // Curated size-preserving rotations: every moved card lands in a clearly better-fitting tag.
  // 4-cycle: 409-4. -> pn_07 (news/gossip), 448-5. -> pn_14 (sympathy), b2-018 -> pn_02 (order/request), b2-006 -> pn_03 (quantity haggling).
  const tGet = (id) => tags.find((t) => t.id === id).vocab_item_ids;
  const replaceIn = (tid, outVid, inVid) => {
    const arr = tGet(tid);
    const i = arr.indexOf(outVid);
    if (i < 0) throw new Error(`Curated swap: ${outVid} not found in ${tid}`);
    arr[i] = inVid;
  };
  replaceIn('tag_pn_03', '409-4.', 'b2-006');
  replaceIn('tag_pn_02', 'b2-006', 'b2-018');
  replaceIn('tag_pn_14', 'b2-018', '448-5.');
  replaceIn('tag_pn_07', '448-5.', '409-4.');
  // Pairwise swap for water-buffalo card out of help tag
  replaceIn('tag_pn_17', '450-14.', '446-10.');
  replaceIn('tag_pn_09', '446-10.', '450-14.');
  const appliedSwaps = [
    { cycle: [['tag_pn_03', '409-4.'], ['tag_pn_07', '448-5.'], ['tag_pn_14', 'b2-018'], ['tag_pn_02', 'b2-006']] },
    { pair: ['tag_pn_17', '450-14.', 'tag_pn_09', '446-10.'] },
    { dedup: 'Removed duplicate 402-14. from tag_pn_11 (kept in tag_pn_10); tag_pn_11 size 7' },
  ];

  // Verify partition invariants
  const allV = tags.flatMap((t) => t.vocab_item_ids);
  const uniq = new Set(allV);
  if (uniq.size !== allV.length) throw new Error(`Duplicate vocab remains in tagMap: slots=${allV.length} unique=${uniq.size}`);
  for (const t of tags) {
    if (t.vocab_item_ids.length !== origSizes[t.id]) throw new Error(`Tag size changed for ${t.id}: ${t.vocab_item_ids.length} vs ${origSizes[t.id]}`);
  }
  log(`Tag swaps applied (${appliedSwaps.length}):`, JSON.stringify(appliedSwaps));
  log(`Tag partition OK: ${allV.length} slots, ${uniq.size} unique, sizes=${tags.map((t) => t.vocab_item_ids.length).join(',')}`);

  // Rebuild byKey and byCard cleanly on the partition: 308 byKey keys, 308 byCard keys, exact tag alignment
  // Direction convention (identical to gen-b4-content.mjs checkTriplet): eng-thai anchor English; thai-eng anchor Thai;
  // s1/s2 English-only bridges around anchorSpoken.
  const oldBank = JSON.parse(fs.readFileSync(`${GEN_DIR}/triplets_final.json`, 'utf8'));
  const byKey = {};
  const byCard = {};
  const checkAnchor = (tr, cid) => {
    const a = String(tr.anchorSpoken || '').trim();
    const errs = [];
    if (!a) errs.push('empty anchor');
    if (/[()/]/.test(a) || /\.\.\.|…/.test(a)) errs.push('slash/paren/ellipsis in anchor');
    if (cid.endsWith('thai-eng')) {
      if (!THAI_DIR_RE.test(a)) errs.push('thai-eng anchor lacks Thai');
      const latinCount = (a.match(/[A-Za-z]/g) || []).length;
      if (latinCount > 3) errs.push('thai-eng anchor too much Latin');
    } else {
      if (THAI_DIR_RE.test(a)) errs.push('eng-thai anchor contains Thai');
    }
    return errs;
  };
  const checkSeg = (txt) => {
    const e = [];
    if (typeof txt !== 'string' || !txt.trim()) return ['empty'];
    checkTextCommon(txt, 's', e, { noThai: true, noGenderedPronouns: true, banAllCastNames: true, banForeignSanga: true });
    const w = txt.trim().split(/\s+/).length;
    if (w < 4 || w > 32) e.push(`word count ${w}`);
    return e;
  };

  for (const t of tags) {
    for (const vid of t.vocab_item_ids) {
      for (const dir of ['eng-thai', 'thai-eng']) {
        const cid = `card-${vid}-${dir}`;
        let src = oldBank.byCard[cid] || null;
        for (const v of Object.values(oldBank.byKey)) {
          if (v.cardId === cid) { src = v; if (t.id === v.tag) break; }
        }
        if (!src) throw new Error(`No source triplet for ${cid}`);
        const tr = { ...src, tag: t.id, cardId: cid };
        if (!['handle_calmly', 'set_down'].includes(tr.gestureClass)) tr.gestureClass = 'handle_calmly';
        if (!['frc', 'other'].includes(tr.s1Who)) tr.s1Who = 'frc';
        if (!['frc', 'other'].includes(tr.s2Who)) tr.s2Who = 'other';
        byKey[`${t.id}|${cid}`] = tr;
        byCard[cid] = tr;
      }
    }
  }

  const collectBadKeys = () => {
    const bad = [];
    for (const [k, tr] of Object.entries(byKey)) {
      const errs = [...checkAnchor(tr, tr.cardId)];
      for (const sk of ['s1', 's2']) if (checkSeg(tr[sk]).length) errs.push(`${sk}: ${checkSeg(tr[sk])[0]}`);
      if (errs.length) bad.push({ k, errs });
    }
    return bad;
  };

  let badNow = collectBadKeys();
  log(`Original-cloned triplet gate failures (direction-correct): ${badNow.length}`);
  for (let round = 0; round < 3 && badNow.length; round++) {
    await mapLimit(badNow, 8, async (item) => {
      const { k } = item;
      const tr = byKey[k];
      const [tid, cid] = [tr.tag, tr.cardId];
      const vid = cid.replace(/^card-/, '').replace(/-(eng-thai|thai-eng)$/, '');
      const v = vocabById[vid];
      const isEth = cid.endsWith('eng-thai');
      const anchorLangRule = isEth
        ? 'anchorSpoken MUST be natural clean ENGLISH spoken text matching the card English (no slash, parens, ellipsis).'
        : 'anchorSpoken MUST be natural clean THAI spoken text matching the card Thai (no slash, parens, ellipsis; under 3 Latin letters).';
      try {
        const r = await dsJson({
          system: `Fix a short bilingual card-bridge triplet so it passes ALL hard gates. Return JSON {"anchorSpoken":"...","s1Who":"frc"|"other","s1":"...","s2Who":"frc"|"other","s2":"...","gestureClass":"handle_calmly"|"set_down"}.
${anchorLangRule}
s1 (spoken right before anchor) and s2 (spoken right after anchor) are conversational ENGLISH-ONLY bridges (4–32 words each, zero Thai script) that lead naturally into and out of anchorSpoken; NO third-person gendered pronouns (he/him/his/she/her), NO character names at all (no Lek, Note, Kwang, Bank, Mae Tim, Je Fah, Ko Naing), NO farewells/goodnights. Return ALL fields complete.`,
          user: JSON.stringify({ tagName: tags.find((t) => t.id === tid).name, cardEnglish: v.english, cardThai: v.thai, current: tr, errors: item.errs }),
          maxTokens: 1200, temperature: 0.4, retries: 3,
        });
        const d = r.data;
        const cand = { ...tr, anchorSpoken: String(d.anchorSpoken || '').trim(), s1Who: d.s1Who === 'other' ? 'other' : 'frc', s1: String(d.s1 || '').trim(), s2Who: d.s2Who === 'other' ? 'other' : 'frc', s2: String(d.s2 || '').trim(), gestureClass: d.gestureClass === 'set_down' ? 'set_down' : 'handle_calmly' };
        const okA = checkAnchor(cand, cid).length === 0;
        const okS = checkSeg(cand.s1).length === 0 && checkSeg(cand.s2).length === 0;
        if (okA && okS) { byKey[k] = cand; byCard[cid] = cand; }
      } catch (e) { }
    });
    badNow = collectBadKeys();
  }
  if (badNow.length) throw new Error('Residual triplet gate issues after 3 repair rounds: ' + JSON.stringify(badNow.slice(0, 5)));
  log(`Triplet bank verified: ${Object.keys(byKey).length} byKey (all in-tag, .tag===key tag), ${Object.keys(byCard).length} byCard; thai-eng anchors Thai, eng-thai anchors English, s1/s2 English.`);
  const tagMap = Object.fromEntries(tags.map((t) => [t.id, t.vocab_item_ids]));
  const tagMeta = Object.fromEntries(tags.map((t) => [t.id, { name: t.name, description: t.description || '' }]));
  return { tagMap, tagMeta, tagsList: tags, byKey, byCard, appliedSwaps };
}

function containsWholePhrase(text, phrase) {
  if (!text || !phrase) return false;
  const esc = String(phrase).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!esc) return false;
  return new RegExp('\\b' + esc + '\\b', 'i').test(text);
}

// ---------------------------------------------------------------------------
// PHASE 2: Fixed static validator for a level's combined content
// ---------------------------------------------------------------------------
function validateLevelFixed(sk, data) {
  const byGroup = { design: [], lines: [], frcLines: [] };
  const pushAll = (g, arr) => { byGroup[g].push(...arr); };
  const cNames = sk.containers.map((c) => c.name);
  const placeId = sk.venueId;
  const tgtName = (id) => targetNameOf(sk, id);
  const allMediumNames = [...new Set([
    ...sk.mediaCandidates.map((id) => tgtName(id)),
    ...sk.containers.map((c) => c.name),
  ].filter((n) => n && n.length > 3))];

  // 1. Labels
  const labelTools = { outerLabel: sk.stagesSkeleton[2].item, midLabel: sk.stagesSkeleton[1].item, innerLabel: sk.stagesSkeleton[0].item };
  const labelTargets = { outerLabel: sk.stageTargets[2], midLabel: sk.stageTargets[1], innerLabel: sk.stageTargets[0] };
  for (const k of ['outerLabel', 'midLabel', 'innerLabel']) {
    const label = data[k];
    if (typeof label !== 'string' || label.trim().split(/\s+/).length < 3 || label.trim().split(/\s+/).length > 14) {
      byGroup.design.push(`${k}: must be 3–14 words`);
    }
    const sub = [];
    checkTextCommon(label || '', k, sub, { noThai: true, noGenderedPronouns: true, placeId, allowedContainers: cNames, banForeignSanga: true });
    pushAll('design', sub);
    if (typeof label === 'string') {
      const low = label.toLowerCase();
      const lt = tgtName(labelTargets[k]);
      if (lt && lt.length > 3 && containsWholePhrase(label, lt)) byGroup.design.push(`${k}: names exact target medium (${lt})`);
      const toolFull = (sk.objects[labelTools[k]] || {}).name || '';
      if (toolFull && toolFull.length >= 5 && containsWholePhrase(label, toolFull)) byGroup.design.push(`${k}: names exact stage tool (${toolFull})`);
    }
  }

  // 2. abstractInfo
  for (const k of ['innerInfo', 'midInfo', 'outerInfo']) {
    const v = data.abstractInfo && data.abstractInfo[k];
    if (typeof v !== 'string' || v.trim().length < 12) byGroup.design.push(`abstractInfo.${k} missing or too short`);
    else {
      const sub = [];
      checkTextCommon(v, `abstractInfo.${k}`, sub, { noThai: true, placeId, banForeignSanga: true });
      pushAll('design', sub);
    }
  }

  // 3. Clues
  for (let k = 0; k < 3; k++) {
    const cl = (data.clues || [])[k] || {};
    const st = sk.stagesSkeleton[k];
    const spkName = speakerNameOf(st.speaker);
    const itemFull = (sk.objects[st.item] || {}).name || '';
    const itemBare = stageToolLabel(sk, st.item);
    for (const tier of ['c0', 'c1']) {
      const txt = cl[tier];
      const lbl = `clue[${k}].${tier}`;
      if (typeof txt !== 'string' || txt.trim().length < 12) { byGroup.design.push(`${lbl}: missing/too short`); continue; }
      const sub = [];
      checkTextCommon(txt, lbl, sub, { noThai: true, speakerName: spkName, placeId, allowedContainers: cNames, banForeignSanga: true });
      pushAll('design', sub.map((s) => s.replace(/ \[text=.*$/, '')));
      const words = txt.trim().split(/\s+/).length;
      if (words < 9 || words > 36) byGroup.design.push(`${lbl}: ${words} words (need 9–36)`);
      if (NAME_RE.test(txt)) byGroup.design.push(`${lbl}: contains a character name`);
      const low = txt.toLowerCase();
      if (tier === 'c0') {
        // Must not name any medium candidate container (nor any character — already NAME_RE)
        for (const mName of sk.containers.map((c) => c.name)) {
          const bare = mName.replace(/^the\s+/i, '');
          if ((mName.length > 4 && containsWholePhrase(txt, mName)) || (bare.length > 7 && containsWholePhrase(txt, bare))) {
            byGroup.design.push(`${lbl}: names medium/container (${mName})`);
          }
        }
        // Must not name OTHER stage tools' full names
        for (let j = 0; j < 3; j++) {
          if (j === k) continue;
          const otherTool = (sk.objects[sk.stagesSkeleton[j].item] || {}).name || '';
          if (otherTool && otherTool.length >= 5 && containsWholePhrase(txt, otherTool)) {
            byGroup.design.push(`${lbl}: names wrong stage tool (${otherTool})`);
          }
        }
      } else {
        // c1: no item full name and no multiword bare name
        if (itemFull && containsWholePhrase(txt, itemFull)) byGroup.design.push(`${lbl}: names item full name`);
        else if (itemBare.length >= 8 && itemBare.includes(' ') && containsWholePhrase(txt, itemBare)) byGroup.design.push(`${lbl}: names item bare phrase`);
        // Ban other candidate media names (containers other than st.target; characters already NAME_RE)
        for (const cn of sk.containers.map((c) => c.name)) {
          if (st.target !== sk.containers.find((c) => c.name === cn)?.id) {
            const bare = cn.replace(/^the\s+/i, '');
            if ((cn.length > 4 && containsWholePhrase(txt, cn)) || (bare.length > 7 && containsWholePhrase(txt, bare))) {
              byGroup.design.push(`${lbl}: points to other container medium (${cn})`);
            }
          }
        }
        // Self-target c1 must use I/me/my; container-target c1 must NOT point to speaker ("me"/"my hand")
        if (st.target === st.speaker && !/\b(I|me|my|mine)\b/.test(txt)) {
          byGroup.design.push(`${lbl}: self-target c1 must use first-person I/me/my`);
        }
        if (st.targetKind === 'container' && /\b(to me|give (it|this) to me|bring (it|this) to me|hand (it|this) to me|with me|in my (hand|pocket|bag))\b/i.test(txt)) {
          byGroup.design.push(`${lbl}: container target but c1 points to speaker (me/my)`);
        }
      }
      if (/placeholder|TBD|TODO/i.test(txt)) byGroup.design.push(`${lbl}: placeholder text`);
    }
  }

  // 4. Outcomes 3x3 (only {obj} and {target} placeholders)
  for (let k = 0; k < 3; k++) {
    for (let s = 0; s < 3; s++) {
      const t = data.outcomes && data.outcomes[k] && data.outcomes[k][s];
      const lbl = `outcomes[${k}][${s}]`;
      if (typeof t !== 'string' || t.trim().split(/\s+/).length < 14) { byGroup.design.push(`${lbl}: missing or <14 words`); continue; }
      if (!t.includes('{obj}') || !t.includes('{target}')) { byGroup.design.push(`${lbl}: missing {obj} or {target} placeholder`); continue; }
      const residue = t.replace(/\{obj\}/g, '').replace(/\{target\}/g, '');
      if (/[{}[\]]/.test(residue)) byGroup.design.push(`${lbl}: illegal extra bracket/brace token`);
      const subText = t.replace(/\{obj\}/g, 'the parcel').replace(/\{target\}/g, 'someone');
      const sub = [];
      checkTextCommon(subText, lbl, sub, { noThai: true, noGenderedPronouns: true, placeId, allowedContainers: cNames, banForeignSanga: true });
      pushAll('design', sub.map((x) => x.replace(lbl, lbl)));
      if (PRN3_RE.test(t)) byGroup.design.push(`${lbl}: contains gendered third-person pronoun`);
      if (s === 0 && LOAN_RE.test(t)) byGroup.design.push(`${lbl}: stance 0 gift must not use loan words`);
      if (s === 1 && !LOAN_RE.test(t)) byGroup.design.push(`${lbl}: stance 1 loan must mention loan/lend/for now`);
      if (s === 1 && OWNERSHIP_CLAIM_RE.test(t)) byGroup.design.push(`${lbl}: stance 1 loan claims ownership transfer`);
      if (s === 2 && /\{target\}[^.]{0,30}\b(now )?(holds|takes|receives|gets|keeps) \{obj\}/i.test(t)) {
        byGroup.design.push(`${lbl}: stance 2 must keep item with Lek (not {target} holds {obj})`);
      }
      if (s === 2 && /(hands? \{obj\} (over )?to \{target\}|gives \{obj\} to \{target\})/i.test(t)) {
        byGroup.design.push(`${lbl}: stance 2 must not give {obj} to {target}`);
      }
      if ((s === 0 || s === 1) && /\bLek (still )?(keeps hold of \{obj\}|keeps \{obj\} in his pocket|retains \{obj\})\b/i.test(t)) {
        byGroup.design.push(`${lbl}: transfer stance claims Lek retains {obj}`);
      }
    }
  }

  // 5. lineA 24 slots
  const la = data.lineA || {};
  for (let i = 0; i < 24; i++) {
    const slot = sk.actionPool[i];
    const txt = la[slot.id];
    const lbl = `lineA.${slot.id}`;
    if (typeof txt !== 'string' || txt.trim().length < 6) { byGroup.lines.push(`${lbl}: missing`); continue; }
    const sub = [];
    checkTextCommon(txt, lbl, sub, { noThai: true, noGenderedPronouns: true, speakerName: sk.frcName, placeId, allowedContainers: cNames, banForeignSanga: true });
    pushAll('lines', sub);
    const w = txt.trim().split(/\s+/).length;
    if (w < 6 || w > 26) byGroup.lines.push(`${lbl}: word count ${w} outside 6–26`);
    const propBare = stageToolLabel(sk, slot.uses).toLowerCase();
    if (!txt.toLowerCase().includes(propBare)) {
      const words = propBare.split(/\s+/);
      const lastW = words[words.length - 1];
      if (!(lastW.length > 2 && txt.toLowerCase().includes(lastW))) byGroup.lines.push(`${lbl}: line does not mention its prop (${propBare})`);
    }
  }

  // 6. FRC lines + reward + intros + finale
  const pw = data.postWinLines || [];
  if (!Array.isArray(pw) || pw.length < 6) byGroup.frcLines.push('postWinLines must have >=6 lines');
  (Array.isArray(pw) ? pw : []).forEach((txt, i) => {
    const lbl = `postWinLines[${i}]`;
    const sub = [];
    checkTextCommon(txt, lbl, sub, { noThai: true, noGenderedPronouns: true, speakerName: sk.frcName, placeId, allowedContainers: cNames, banForeignSanga: true });
    pushAll('frcLines', sub);
    const goalBare = stageToolLabel(sk, sk.frcPropId).toLowerCase();
    if (txt && txt.toLowerCase().includes(goalBare)) byGroup.frcLines.push(`${lbl}: post-win line still names goal prop`);
    if (txt && /\b(give it to you|give you|hand it to you|hand you|take it away|yours now|it's yours|it is yours)\b/i.test(txt)) byGroup.frcLines.push(`${lbl}: sounds like giving reward away`);
  });
  const rn = data.rewardName;
  if (typeof rn !== 'string' || rn.trim().split(/\s+/).length < 2 || rn.trim().split(/\s+/).length > 6 || RAW_ID_RE.test(rn)) {
    byGroup.frcLines.push('rewardName must be a clean 2–6 word noun phrase');
  }
  for (const arrKey of ['acquireLines', 'convertLines']) {
    const arr = data[arrKey] || [];
    if (!Array.isArray(arr) || arr.length < 3) { byGroup.frcLines.push(`${arrKey}: need 3 lines`); continue; }
    arr.slice(0, 3).forEach((txt, i) => {
      const sub = [];
      checkTextCommon(txt, `${arrKey}[${i}]`, sub, { noThai: true, noGenderedPronouns: true, speakerName: sk.frcName, placeId, allowedContainers: cNames, banForeignSanga: true });
      pushAll('frcLines', sub);
    });
  }
  for (const [key, txt, spk] of [['introLek', data.introLek, 'Lek'], ['introFrc', data.introFrc, sk.frcName]]) {
    const sub = [];
    checkTextCommon(txt || '', key, sub, { noThai: true, noGenderedPronouns: true, speakerName: spk, placeId, allowedContainers: cNames, banForeignSanga: true });
    const w = txt ? txt.trim().split(/\s+/).length : 0;
    if (w < 10 || w > 45) sub.push(`${key}: ${w} words outside 10–45`);
    pushAll('frcLines', sub);
  }
  if (data.introLek) {
    const outerTgt = tgtName(sk.stageTargets[2]);
    if (outerTgt && containsWholePhrase(data.introLek, outerTgt)) byGroup.frcLines.push('introLek names exact outer target medium');
    const outerToolFull = (sk.objects[sk.stagesSkeleton[2].item] || {}).name || '';
    if (outerToolFull && outerToolFull.length >= 5 && containsWholePhrase(data.introLek, outerToolFull)) byGroup.frcLines.push('introLek names exact outer tool name');
  }
  {
    const sub = [];
    checkTextCommon(data.finale || '', 'finale', sub, { noThai: true, placeId, banForeignSanga: true });
    pushAll('frcLines', sub);
  }

  const errCount = byGroup.design.length + byGroup.lines.length + byGroup.frcLines.length;
  return { ok: errCount === 0, errCount, byGroup };
}

// ---------------------------------------------------------------------------
// PHASE 3: Prompt builders + repair loops + safe fallbacks
// ---------------------------------------------------------------------------
function designPromptFor(sk) {
  const pd = promptDesignFor(sk);
  const system = `You are writing quest content for ONE level of a Thai-language educational RPG in ${sk.placeName}. Lek (player, male, "he") keeps a notebook of foreign words and wants an ABSTRACT/INFORMATIONAL thing (never a physical card/object on screen — pure information such as a photo caption, a chant, a picture concept, a code, a phrase). Characters in cast: Lek, ${sk.frcName} (FRC — competing for their own goal), and ${sk.otherName}. Use ONLY these named people; NEVER name or address Khun Sanga, Pa Yong, Mae (alone), or any absent person.

Generate the ABSTRACT CALL STACK and outcomes:
1. abstractInfo: {innerInfo, midInfo, outerInfo} — three short abstract INFORMATION descriptions (8–16 words each, strings only, never physical objects). innerInfo = preliminary information that reveals where/what middle information is; midInfo = middle information needed to unlock/use outerInfo; outerInfo = Lek's original outer informational want.
2. Labels (cryptic FUNCTIONAL style, English only, 3–11 words, NEVER quote exact container names or exact tool names):
   - outerLabel: functional outer goal label visible from move 1 — states the settlement/outcome in functional terms and NEVER promises Lek physically hands over the tool on every button (true whether tool given, lent, or kept). MUST NOT name exact medium "${targetNameOf(sk, sk.stageTargets[2])}" or exact outer tool "${(sk.objects[sk.stagesSkeleton[2].item] || {}).name}".
   - midLabel: cryptic functional label for middle step (no exact medium name, no exact tool name).
   - innerLabel: cryptic functional label for inner step (NEVER "find what is in Lek's pocket", no exact medium name, no exact tool name).
3. clues: array of 3 items (index 0 inner, 1 middle, 2 outer), each {"c0":"...","c1":"..."} — placeholder-free SPOKEN clue bodies by clueSpeakerName (conversational, cryptic functional style, NO {brackets}, NO square brackets, 9–36 words each). c0 = tool/item clue: functionally hints the properties/use of the stage's physicalToolName (do NOT name other tools, NO character names, NEVER name or point to any medium/container name). c1 = medium/target clue: functionally describes the correct target medium's role/position so player can identify it among the candidate media; do NOT name other media/containers; NEVER quote the stage item's full name; NEVER include any character name (even target person's name — describe their role instead, and if target person is the speaker themselves use I/me/my); if target is a CONTAINER do NOT say "bring it to me" or "in my hand" (speaker is not the container).
4. outcomes: 3 arrays (index 0 inner, 1 middle, 2 outer), each [s0, s1, s2] — third-person narrative prose outcome templates (16–32 words each) for Lek's action with tool {obj} toward medium/person {target}. Use ONLY {obj} and {target} placeholders (no other braces/brackets). Write "Lek" (never he/him/his/she/her — NO gendered pronouns anywhere).
   - s0 (Generosity): Lek gives/arranges {obj} to/on {target} freely; NO loan words (no loan/lend/borrow/for now); {target} receives/uses it while Lek gains the abstract info by reading/hearing/noticing it (NOT by physically receiving a file/photo object).
   - s1 (Reciprocity — loan): Lek lends/drops {obj} for {target} on loan / for now (MUST contain loan or lend or for now); {target} holds it on loan ONLY, NEVER "belongs to" or permanent ownership; Lek gains the abstract info by reading/hearing/understanding.
   - s2 (Guarded inquiry): Lek keeps hold of {obj} (NEVER gives it or says {target} holds/takes {obj}) and asks {target} or examines over {target}, gaining the abstract info verbally/visually.
Return JSON {"abstractInfo":{"innerInfo":"...","midInfo":"...","outerInfo":"..."},"outerLabel":"...","midLabel":"...","innerLabel":"...","clues":[{"c0":"...","c1":"..."},{"c0":"...","c1":"..."},{"c0":"...","c1":"..."}],"outcomes":[[s0,s1,s2],[s0,s1,s2],[s0,s1,s2]]}.`;
  return { system, user: JSON.stringify(pd) };
}

function linesPromptFor(sk, abstractHint) {
  const slotPayload = sk.actionPool.map((s) => {
    const on = (sk.objects[s.uses] || {}).name || s.uses;
    const desc = s.kind === 'place' ? `${sk.frcName} puts ${on} on ${targetNameOf(sk, s.targetId)}` : `${sk.frcName} handles ${on} in a simple non-relocating gesture (${s.verbKey.replace(/_/g, ' ')}) while talking to ${sk.otherName}`;
    return { id: s.id, physicalAction: desc, propName: on };
  });
  const system = `Write spoken lines for ${sk.frcName} (a character in ${sk.placeName}, gender ${GID[sk.frc] === 'F' ? 'female she/her' : 'male he/him'}) and opening framing for a bilingual Thai RPG level. NEVER write the speaker's own name inside their spoken line. NEVER use third-person gendered pronouns (he/him/his/she/her) — use I/me/my for self and you/your for addressee. Never mention absent people (no Khun Sanga, no Mae alone, no Pa Yong unless in cast [${sk.frcName}, ${sk.otherName}, Lek only]). Never write good night/farewells ("call it a night", "heading home"). English ONLY (no Thai script).
1. rewardName: a clean 2–5 word noun phrase for a small personality-fitting physical reward ${sk.frcName} wins mid-level by using ${(sk.objects[sk.frcPropId] || {}).name} (e.g. "a signal test printout", "a remittance envelope", "a stamped permit slip"). Do not wrap in quotes inside value.
2. lineA: object mapping EVERY slot id (as_0..as_23) to ONE spoken first-person line by ${sk.frcName} (6–22 words) said while doing that exact simple physical action — naturally mentioning the prop (its name or clear noun) and ${sk.frcName}'s own practical mood or want, NEVER claiming to place/hand the prop somewhere different from physicalAction, NEVER naming quest stage tools or abstract info topics, NEVER naming other venue containers.
3. acquireLines: 3 first-person spoken variants (10–22 words) ${sk.frcName} says while taking ${(sk.objects[sk.frcPropId] || {}).name} from ${sk.otherName} to pursue own goal — never say own name.
4. convertLines: 3 first-person spoken variants (10–22 words) ${sk.frcName} says when finishing own task using that prop and receiving rewardName — content/pleased, NEVER hands reward to anyone, NEVER chases quest tools, no own name.
5. postWinLines: 6 varied first-person lines (10–20 words) ${sk.frcName} says AFTER winning and keeping rewardName over later turns — protecting/showing/savoring prize or cooperating with Lek, NEVER chasing or naming ${(sk.objects[sk.frcPropId] || {}).name} again, NEVER giving reward away, no own name, no gendered pronouns.
6. introLek: ONE first-person Lek line (14–40 words) spoken by Lek (male, I/me/my) stating Lek's desire to reach abstract information about ${sk.domain.outer} — frame so Lek wants to find which medium in the room holds it — NEVER name any candidate medium ("${sk.mediaCandidates.map((m) => targetNameOf(sk, m)).join('", "')}"), NEVER quote exact tool name needed (${sk.toolOrder.map((t) => (sk.objects[t] || {}).name).join(', ')}). Keep it natural (e.g. wanting a reference for his notebook of foreign words — "his" allowed ONLY for Lek's own notebook? NO — avoid he/his/she/her pronouns completely, write "my notebook").
7. introFrc: ONE first-person ${sk.frcName} line (14–40 words) spoken by ${sk.frcName} stating own want to get ${(sk.objects[sk.frcPropId] || {}).name} and put it toward a personal aim — focus on prop and personal aim, no own name, no gendered pronouns.
8. finale: ONE narrator line in English (15–30 words, third person, NO he/she/his/her pronouns, use names "Lek" and "${sk.frcName}") closing the scene peacefully at ${sk.placeName}.
Return JSON {"rewardName":"...","lineA":{"as_0":"..."},"acquireLines":[...],"convertLines":[...],"postWinLines":[...],"introLek":"...","introFrc":"...","finale":"..."} with lineA containing all 24 keys.`;
  return { system, user: JSON.stringify({ place: sk.placeName, frc: sk.frcName, other: sk.otherName, slots: slotPayload, containerNames: sk.containers.map((c) => c.name), domainOuter: sk.domain.outer, abstractHint }) };
}

function deterministicLineAFallback(sk, i) {
  const slot = sk.actionPool[i];
  const p = stageToolLabel(sk, slot.uses);
  const variants = [
    `Give me a second with ${p} while I get my thoughts straight.`,
    `Handling ${p} for a moment helps me focus on what comes next.`,
    `Bear with me while I sort out ${p} and my own business here.`,
  ];
  return variants[i % variants.length];
}

const SAFE_FALLBACKS = {
  outerLabel: 'Settle the outer thread without giving up the thread itself',
  midLabel: 'Follow the middle clue to its proper keeper',
  innerLabel: 'Unlock the starting thread behind the request',
  abstractInfo: {
    innerInfo: 'the starting hint that reveals where the middle reference is kept',
    midInfo: 'the middle reference needed to interpret the outer notation correctly',
    outerInfo: 'the foreign phrase reference Lek wants for the notebook collection',
  },
};

function applyLineAFallbacks(sk, combined, v) {
  const fixed = { ...combined, lineA: { ...(combined.lineA || {}) } };
  for (let i = 0; i < sk.actionPool.length; i++) {
    const slot = sk.actionPool[i];
    const txt = fixed.lineA[slot.id];
    // Check only this slot's errors by testing a synthetic validator slice
    const sub = [];
    checkTextCommon(txt || '', 'la', sub, { noThai: true, noGenderedPronouns: true, speakerName: sk.frcName, placeId: sk.venueId, allowedContainers: sk.containers.map((c) => c.name), banForeignSanga: true });
    const w = txt ? txt.trim().split(/\s+/).length : 0;
    const propBare = stageToolLabel(sk, slot.uses).toLowerCase();
    const propOk = txt && (txt.toLowerCase().includes(propBare) || (propBare.split(/\s+/).pop().length > 2 && txt.toLowerCase().includes(propBare.split(/\s+/).pop())));
    if (sub.length || w < 6 || w > 26 || !propOk) {
      fixed.lineA[slot.id] = deterministicLineAFallback(sk, i);
    }
  }
  return fixed;
}

async function processLevelContent(index) {
  const sk = buildLevelSkeleton(index);
  const finalCacheKey = `final_combined_v2_${sk.id}`;
  for (const ck of [finalCacheKey, `final_combined_v1_${sk.id}`]) {
    const cachedFinal = cacheRead(ck);
    if (cachedFinal) {
      const vv = validateLevelFixed(sk, cachedFinal);
      if (vv.ok) { cacheWrite(finalCacheKey, cachedFinal); return { sk, combined: cachedFinal, residualErrs: 0 }; }
    }
  }

  let design = genCacheRead(`lvl_${sk.id}_design_v3`);
  let linesWrap = genCacheRead(`lvl_${sk.id}_lines_v3`);
  if (!design || !design.data) {
    const r = await dsJson({ ...designPromptFor(sk), maxTokens: 6000, temperature: 0.65, retries: 5 });
    design = r;
    cacheWrite(`fresh_design_${sk.id}`, r.data);
  }
  let dData = { ...(design.data || design) };
  if (!linesWrap || !linesWrap.data) {
    const r = await dsJson({ ...linesPromptFor(sk, dData.abstractInfo || {}), maxTokens: 6000, temperature: 0.6, retries: 5 });
    linesWrap = r;
    cacheWrite(`fresh_lines_${sk.id}`, r.data);
  }
  let lData = { ...(linesWrap.data || linesWrap) };
  let combined = { ...dData, ...lData };

  // Up to 3 targeted repair rounds on whichever groups fail
  for (let round = 0; round < 3; round++) {
    const v = validateLevelFixed(sk, combined);
    if (v.ok) break;
    const jobs = [];
    if (v.byGroup.design.length) {
      jobs.push(dsJson({
        system: `You are fixing quest design fields of a Thai RPG level to pass strict hard gates. Return the COMPLETE corrected JSON with EXACTLY this top-level shape and ALL fields present: {"abstractInfo":{"innerInfo":"...","midInfo":"...","outerInfo":"..."},"outerLabel":"...","midLabel":"...","innerLabel":"...","clues":[{"c0":"...","c1":"..."},{"c0":"...","c1":"..."},{"c0":"...","c1":"..."}],"outcomes":[[s0,s1,s2],[s0,s1,s2],[s0,s1,s2]]}.
Fix ONLY what is listed in errorsToFix (keep everything else as close as possible, never introduce new errors). Hard rules:
- English ONLY (zero Thai script); NO farewells/goodnights; NO raw ids (obj_, ctn_, char_, tag_, b4_); NO square brackets [] or stray braces {} except EXACTLY {obj} and {target} inside outcomes templates; NO {item}/{name}/other placeholders.
- Labels 3–14 words, cryptic functional, never exact medium or stage tool names listed in solutionMap, outerLabel must not promise physical gift on every stance.
- Clues 9–36 words each, spoken by clueSpeakerName (NEVER write clueSpeakerName's own name in the line, NO character names at all in clues), no exact container names unless it is the stage's correct target medium (best: name NO containers in clues at all — describe role/position functionally!). c0 hints physicalToolName's properties/use without naming other tools or any medium container. c1 points to correctMediumName (if clueSpeakerIsTargetPerson use I/me/my; if correctMediumName is a container NEVER say "me/my hand/with me" or point to the speaker, and NEVER name other candidate media). NEVER quote itemFull in c1.
- Outcomes: 16–34 words each, MUST contain BOTH {obj} and {target} exactly, third-person, write "Lek" (ZERO he/him/his/she/her/herself/himself pronouns anywhere in outcomes), mention how Lek gains abstract information by hearing/reading/understanding (not by receiving a physical file/photo object). Stance 0 = gift (NO loan/lend/borrow/for now words). Stance 1 = loan (MUST include loan or lend or for now; NO "belongs to"/"now owns"/"permanently"). Stance 2 = guarded (Lek keeps {obj}; NEVER says {target} holds/takes/gives {obj} or Lek hands {obj} over).`,
        user: JSON.stringify({ currentDesign: { abstractInfo: combined.abstractInfo, outerLabel: combined.outerLabel, midLabel: combined.midLabel, innerLabel: combined.innerLabel, clues: combined.clues, outcomes: combined.outcomes }, errorsToFix: v.byGroup.design, solutionMap: promptDesignFor(sk).stagesSolutionMap, candidateMedia: sk.mediaCandidates.map((m) => ({ id: m, name: targetNameOf(sk, m) })), levelTools: sk.toolOrder.map((t) => (sk.objects[t] || {}).name), allowedContainers: sk.containers.map((c) => c.name) }),
        maxTokens: 6500, temperature: 0.3, retries: 4,
      }).then((r) => ({ group: 'design', data: r.data })).catch((e) => ({ group: 'design', err: String(e.message) }))
      );
    }
    if (v.byGroup.lines.length || v.byGroup.frcLines.length) {
      jobs.push(dsJson({
        system: `Fix broken spoken/framing fields in this JSON to resolve listed errors while keeping all other fields clean. Return COMPLETE corrected JSON with exact same shape: rewardName, lineA (object with ALL 24 keys as_0..as_23), acquireLines (3), convertLines (3), postWinLines (6+), introLek, introFrc, finale.
Rules: NO character's own name in that character's spoken lines (lineA/acquire/convert/postWin/introFrc spoken by FRC so NEVER write FRC's name in them; introLek NEVER write Lek in own line), NO absent names (no Sanga, Mae alone, Pa Yong), NO third-person gendered pronouns (he/him/his/she/her) in ANY of these strings, English ONLY (zero Thai script), NO farewells/good nights, NO brackets/braces/ids, NEVER write container names other than allowedContainers (prefer none in lines), NEVER foreign venue terms for this venue (errorsToFix will name any to remove). lineA entries 6–26 words and MUST mention their prop's noun name and match physicalAction. introLek (10–40 words, first-person Lek) must NOT name outerMediumExact or outer tool names. introFrc 10–40 words. finale 15–30 words no gendered pronouns. postWinLines must NOT mention goalPropBare and must not give reward away.`,
        user: JSON.stringify({ current: { rewardName: combined.rewardName, lineA: combined.lineA, acquireLines: combined.acquireLines, convertLines: combined.convertLines, postWinLines: combined.postWinLines, introLek: combined.introLek, introFrc: combined.introFrc, finale: combined.finale }, errorsToFix: [...v.byGroup.lines, ...v.byGroup.frcLines].slice(0, 45), slotPropNames: Object.fromEntries(sk.actionPool.map((s) => [s.id, stageToolLabel(sk, s.uses)])), physicalActions: Object.fromEntries(linesWrapSlotDescriptions(sk)), allowedContainers: sk.containers.map((c) => c.name), goalPropBare: stageToolLabel(sk, sk.frcPropId), outerMediumExact: targetNameOf(sk, sk.stageTargets[2]), outerToolFull: (sk.objects[sk.stagesSkeleton[2].item] || {}).name }),
        maxTokens: 6500, temperature: 0.3, retries: 4,
      }).then((r) => ({ group: 'lines', data: r.data })).catch((e) => ({ group: 'lines', err: String(e.message) }))
      );
    }
    const res = await Promise.all(jobs);
    for (const r of res) {
      if (r.data) combined = { ...combined, ...r.data };
    }
  }

  combined = await applyFullDeterministicFallbacks(sk, combined);
  const vFinal = validateLevelFixed(sk, combined);
  if (!vFinal.ok) {
    throw new Error(`Deterministic fallbacks still left static errors on ${sk.id}: ${JSON.stringify(vFinal.byGroup)}`);
  }
  cacheWrite(finalCacheKey, combined);
  return { sk, combined, residualErrs: 0 };
}

function fallbackOutcome(k, s) {
  const bank = [
    [
      'Lek offers {obj} freely to {target} as a gift, and while {target} makes use of it Lek reads through the details and learns the hidden reference.',
      'Lek lets {target} borrow {obj} on loan for now, and during the exchange Lek listens closely to the reply and works out the missing piece of information.',
      'Lek keeps hold of {obj} without letting go and asks {target} about it directly, picking up the key detail from the answer and piecing the reference together.',
    ],
    [
      'Lek places {obj} within reach of {target} as a generous gift, then studies the markings together with {target} and understands what the middle note means.',
      'Lek lends {obj} to {target} for now on a simple loan, and while {target} checks it over Lek catches the spoken clue that unlocks the next bit of information.',
      'Lek keeps a firm grip on {obj} and questions {target} carefully about the matter, learning from the explanation which medium holds the next piece of information.',
    ],
    [
      'Lek gives {obj} to {target} outright with good grace, and as {target} examines it Lek reads the inscription clearly and finally grasps the outer reference.',
      'Lek hands {obj} to {target} on loan for now so both can make use of it, and Lek hears the crucial confirmation spoken aloud and memorizes the reference.',
      'Lek keeps {obj} safely tucked away and presses {target} with a calm direct question, taking in the spoken explanation until the outer reference finally makes sense.',
    ],
  ];
  return bank[k][s];
}

async function applyFullDeterministicFallbacks(sk, combined) {
  let cur = { ...combined, lineA: { ...(combined.lineA || {}) } };
  cur = applyLineAFallbacks(sk, cur, null);

  // Fallback templates for non-clue fields when still failing after targeted LLM rounds
  const safeOutcomes = () => [0, 1, 2].map((k) => [0, 1, 2].map((s) => fallbackOutcome(k, s)));
  const safeFrc = {
    rewardName: 'a stamped keepsake slip',
    acquireLines: [
      'Let me take this for my own errand tonight — I have been needing one like it.',
      'I will put this to use for my own business right now, thank you for understanding.',
      'This is exactly what my errand needs, so I am going to put it to work now.',
    ],
    convertLines: [
      'That worked out cleanly in the end — my errand is finished and this stays with me.',
      'Everything I needed fell into place just now, and I am keeping my prize right here.',
      'Done and settled on my terms — nobody is getting this out of my pocket tonight.',
    ],
    postWinLines: [
      'Glad that part is behind me now — I can keep my prize close and still help you.',
      'My own business is settled for tonight, so I can give you my full attention now.',
      'Nothing beats finishing an errand early; I will keep this safe and carry on.',
      'All settled on my side — ask me what you need next and I will listen properly.',
      'I worked for this little prize and I am pleased with it, so let us keep going.',
      'Now that my task is finished I am in a much better mood for the rest of the evening.',
    ],
    introLek: 'I came tonight to track down a piece of reference information for my study — I just have to figure out which source in this room actually holds it.',
    introFrc: 'If I can get my hands on what I need for my own errand tonight, the rest of the evening will go much more smoothly for me and my plans.',
    finale: 'Lek and the others settle their business for the moment, and the night around them carries on quietly toward morning.',
  };

  // Iteratively replace failing groups' specific failing items with safe values (up to 6 passes)
  for (let pass = 0; pass < 6; pass++) {
    const v = validateLevelFixed(sk, cur);
    if (v.ok) return cur;
    const allErrs = [...v.byGroup.design, ...v.byGroup.lines, ...v.byGroup.frcLines];

    // abstractInfo
    if (allErrs.some((e) => e.startsWith('abstractInfo.'))) cur.abstractInfo = { ...SAFE_FALLBACKS.abstractInfo };
    for (const [k, labelKey] of [['outerLabel', 'outer'], ['midLabel', 'mid'], ['innerLabel', 'inner']]) {
      if (allErrs.some((e) => e.startsWith(k + ':'))) cur[k] = SAFE_FALLBACKS[k];
    }
    // outcomes per failing (k,s)
    const cleanOut = safeOutcomes();
    for (let k = 0; k < 3; k++) for (let s = 0; s < 3; s++) {
      const pre = `outcomes[${k}][${s}]`;
      if (allErrs.some((e) => e.startsWith(pre + ':'))) {
        cur.outcomes = cur.outcomes || safeOutcomes();
        cur.outcomes[k] = cur.outcomes[k] || cleanOut[k];
        cur.outcomes[k][s] = cleanOut[k][s];
      }
    }
    // clues per failing (k,tier): LLM single-field retry up to 3, then safe template fallback
    for (let k = 0; k < 3; k++) {
      for (const tier of ['c0', 'c1']) {
        const pre = `clue[${k}].${tier}`;
        if (!allErrs.some((e) => e.startsWith(pre + ':'))) continue;
        let fixedTxt = null;
        for (let attempt = 0; attempt < 3 && !fixedTxt; attempt++) {
          try {
            const st = sk.stagesSkeleton[k];
            const r = await dsJson({
              system: `Write ONE clean spoken clue string (JSON {"clue":"..."}) of 12–30 English words with NO character names, NO container names, NO braces/brackets, NO Thai script, NO speaker's own name. ${tier === 'c0' ? `Hint the physical tool "${(sk.objects[st.item] || {}).name}" by describing its material or use; never mention a location or other tool.` : `Point to the target medium "${targetNameOf(sk, st.target)}" (${st.targetKind}) without naming the tool "${(sk.objects[st.item] || {}).name}" or any container names. ${st.target === st.speaker ? 'Target is the speaker themselves: use first-person I/me/my.' : st.targetKind === 'container' ? 'Target is a container, never say "me" or "my" for the target — describe location/role in third person or imperative ("Check the...") without naming containers.' : 'Describe the person\'s role in the scene without any name.'}`}`,
              user: JSON.stringify({ errors: allErrs.filter((e) => e.startsWith(pre + ':')), place: sk.placeName }),
              maxTokens: 800, temperature: 0.4, retries: 2,
            });
            const cand = String(r.data.clue || '').trim();
            const trial = { ...cur, clues: cur.clues.map((c, j) => ({ c0: j === k && tier === 'c0' ? cand : c.c0, c1: j === k && tier === 'c1' ? cand : c.c1 })) };
            if (clueErrorsFor(trial, sk, k, tier).length === 0) fixedTxt = cand;
          } catch (e) {}
        }
        if (!fixedTxt) {
          // Guaranteed static-safe deterministic fallback (passes every gate by construction)
          fixedTxt = tier === 'c0'
            ? 'Think about what you carry for everyday tasks that fits neatly in one hand and helps you get a job like this done cleanly.'
            : (st_targetIsSelf(sk, k)
                ? 'Look no further than the person speaking to you right now; what you need sits with me for this step.'
                : sk.stagesSkeleton[k].targetKind === 'container'
                  ? 'Look along the scene for a flat spot used for setting things down rather than anything a person is holding.'
                  : 'Bring your question to the other person standing in this scene rather than anything made of wood or metal.');
        }
        cur.clues = cur.clues.map((c, j) => ({ c0: j === k && tier === 'c0' ? fixedTxt : c.c0, c1: j === k && tier === 'c1' ? fixedTxt : c.c1 }));
      }
    }
    // lineA again
    cur = applyLineAFallbacks(sk, cur, null);
    // frcLines fields
    const fe = [...validateLevelFixed(sk, cur).byGroup.frcLines];
    if (fe.some((e) => e.startsWith('rewardName'))) cur.rewardName = safeFrc.rewardName;
    for (const ak of ['acquireLines', 'convertLines']) {
      const arr = cur[ak] || [];
      for (let i = 0; i < 3; i++) {
        if (fe.some((e) => e.startsWith(`${ak}[${i}]`) || e === `${ak}: need 3 lines`)) {
          cur[ak] = [...arr];
          while (cur[ak].length < 3) cur[ak].push(safeFrc[ak][cur[ak].length]);
          cur[ak][i] = safeFrc[ak][i];
        }
      }
    }
    const pwArr = cur.postWinLines || [];
    for (let i = 0; i < 6; i++) {
      if (fe.some((e) => e.startsWith(`postWinLines[${i}]`) || e === 'postWinLines must have >=6 lines')) {
        cur.postWinLines = [...pwArr];
        while (cur.postWinLines.length < 6) cur.postWinLines.push(safeFrc.postWinLines[cur.postWinLines.length]);
        cur.postWinLines[i] = safeFrc.postWinLines[i];
      }
    }
    if (fe.some((e) => e.startsWith('introLek'))) cur.introLek = safeFrc.introLek;
    if (fe.some((e) => e.startsWith('introFrc'))) cur.introFrc = safeFrc.introFrc;
    if (fe.some((e) => e.startsWith('finale'))) cur.finale = safeFrc.finale;
  }
  return cur;
}

function st_targetIsSelf(sk, k) { return sk.stagesSkeleton[k].target === sk.stagesSkeleton[k].speaker; }

function linesWrapSlotDescriptions(sk) {
  return sk.actionPool.map((s) => {
    const on = (sk.objects[s.uses] || {}).name || s.uses;
    const desc = s.kind === 'place' ? `${sk.frcName} puts ${on} on ${targetNameOf(sk, s.targetId)}` : `${sk.frcName} handles ${on} in a simple non-relocating gesture (${s.verbKey.replace(/_/g, ' ')}) while talking to ${sk.otherName}`;
    return [s.id, desc];
  });
}

function assembleLevelObject(sk, combined) {
  // Safe reward name and object picture
  const rnRaw = String(combined.rewardName || 'a stamped keepsake').trim().replace(/^["']|["']$/g, '');
  const rewardName = rnRaw.split(/\s+/).length >= 2 && rnRaw.split(/\s+/).length <= 6 && !RAW_ID_RE.test(rnRaw) ? rnRaw : 'a stamped keepsake slip';
  const objectRecords = JSON.parse(JSON.stringify(sk.objects));
  // Give reward a real existing prop picture different from Lek's 3 tools where possible
  let rewardPic = '/img/narrator.jpg';
  for (const [oid, rec] of Object.entries(sk.objects)) {
    if (!sk.toolOrder.includes(oid) && rec.picture && fs.existsSync(`${ROOT}/public/cms${rec.picture}`)) { rewardPic = rec.picture; break; }
  }
  objectRecords[sk.rewardId] = { name: rewardName, description: `Personal reward won by ${sk.frcName} during this scene.`, picture: rewardPic, penalty: false };

  const labels = { outer: String(combined.outerLabel).trim(), mid: String(combined.midLabel).trim(), inner: String(combined.innerLabel).trim() };
  const questStages = sk.stagesSkeleton.map((st, k) => ({
    ...st,
    objective: k === 0 ? labels.inner : k === 1 ? labels.mid : labels.outer,
    clues: [String(combined.clues[k].c0).trim(), String(combined.clues[k].c1).trim()],
    line: '', afterLine: '', bubble: '', world: {},
  }));
  const wonLine = `Lek has settled what ${sk.frcName} and ${sk.otherName} each needed room for.`;
  questStages[2].bubble = wonLine;

  const levelObj = {
    id: sk.id, b4: true, title: `${sk.placeName} — ${String(combined.abstractInfo.outerInfo).slice(0, 48)}`,
    location: sk.venueId, frc: sk.frc, cast: sk.cast,
    lekInventory: [...sk.lekInventory], containers: sk.containers, charInventory: sk.charInventory, objects: objectRecords,
    turnResults: {}, turns: sk.slotTags.map((tag, i) => ({ id: `b4turn_${i}`, slotIdx: i, tag, speaker: sk.frc, stage_directions: [], dialogue: '' })),
    frcGoal: null,
    b4Media: { candidates: [...sk.mediaCandidates], stageTargets: [...sk.stageTargets], abstractInfo: { ...combined.abstractInfo } },
    b4Labels: labels,
    b4Outcomes: combined.outcomes.map((arr) => arr.map((s) => String(s).trim())),
    b4LineA: { ...combined.lineA },
    b4Frc: {
      routineProps: sk.charInventory[sk.frc],
      goalPropId: sk.frcPropId, goalPropTag: 'tag_pn_01',
      convertTag: 'tag_pn_15', holdTurnsBeforeConvert: 3,
      actionPool: sk.actionPool,
      rewardId: sk.rewardId,
      acquireLines: (combined.acquireLines || []).slice(0, 3).map((s) => String(s).trim()),
      convertLines: (combined.convertLines || []).slice(0, 3).map((s) => String(s).trim()),
      postWinLines: (combined.postWinLines || []).slice(0, 6).map((s) => String(s).trim()),
      acquireTag: 'tag_pn_01',
      convertGoalTag: 'tag_pn_15',
    },
    opening: [
      { character: null, place: sk.venueId, dialogue: `Evening at ${sk.placeName}.` },
      { character: 'char_lek', place: sk.venueId, dialogue: String(combined.introLek).trim() },
      { character: sk.frc, place: sk.venueId, dialogue: String(combined.introFrc).trim() },
    ],
    finale: [{ character: null, place: sk.venueId, dialogue: String(combined.finale).trim() }],
    quest: { statement: labels.outer, stages: questStages },
    wonLine,
  };
  return levelObj;
}

// ---------------------------------------------------------------------------
// PHASE 5: Semantic clue direction audit (c0 -> stage tool, c1 -> stage medium)
// ---------------------------------------------------------------------------
function clueErrorsFor(combined, sk, k, tier) {
  const v = validateLevelFixed(sk, combined);
  const lbl = `clue[${k}].${tier}`;
  return v.byGroup.design.filter((e) => e.startsWith(lbl + ':'));
}

async function runSemanticClueAudit(levels, skById, combinedById) {
  const items = [];
  for (const L of levels) {
    const sk = skById[L.id];
    L.quest.stages.forEach((st, k) => {
      const tgtName = targetNameOf(sk, st.target);
      items.push({
        levelId: L.id, stage: k,
        physicalToolName: (sk.objects[st.item] || {}).name,
        physicalToolDesc: (sk.objects[st.item] || {}).description || '',
        correctMediumName: tgtName, correctMediumKind: st.targetKind,
        clueSpeakerName: speakerNameOf(st.speaker), isSelfTarget: st.target === st.speaker,
        otherCandidateMedia: sk.mediaCandidates.filter((m) => m !== st.target).map((m) => targetNameOf(sk, m)),
        otherStageTools: sk.stagesSkeleton.filter((_, j) => j !== k).map((s2) => (sk.objects[s2.item] || {}).name),
        c0: st.clues[0], c1: st.clues[1],
      });
    });
  }
  const batches = [];
  for (let i = 0; i < items.length; i += 6) batches.push(items.slice(i, i + 6));
  const flagged = [];
  await mapLimit(batches, 10, async (batch) => {
    try {
      const r = await dsJson({
        system: `You are auditing RPG quest clues for DIRECTIONAL CORRECTNESS ONLY (not style — cryptic functional style is intentional and welcome).
For each entry, there are 3 stages per level (each entry is ONE stage). For each stage check:
- c0 (tool clue): does it functionally point to the player using physicalToolName (and NOT another of otherStageTools, and NOT point to a location/person medium rather than the tool)? Descriptions of material/use/properties count as pointing correctly. Flag ONLY if c0 clearly points to a different tool or doesn't plausibly relate to physicalToolName at all.
- c1 (medium clue): if isSelfTarget is true, correct medium is the speaker themselves — c1 must point to the speaker (I/me/my or clear self-reference by clueSpeakerName? names banned — must use I/me/my) and NOT to a container or other person. If isSelfTarget is false and correctMediumKind is "container", c1 must point to correctMediumName (and NOT to the speaker "me" or another of otherCandidateMedia). If correctMediumKind is "character" (not self), c1 must point to that correct person role (and NOT another person/medium).
Flag ONLY clear misdirections, not borderline taste. Return JSON {"flags":[{"levelId":"...","stage":<0|1|2>,"tier":"c0"|"c1","reason":"short reason"}]} (empty flags array if all fine).`,
        user: JSON.stringify(batch),
        maxTokens: 2500, temperature: 0.1, retries: 3,
      });
      if (Array.isArray(r.data.flags)) {
        for (const f of r.data.flags) {
          if (f && items.some((it) => it.levelId === f.levelId && it.stage === f.stage)) flagged.push(f);
        }
      }
    } catch (e) { log('Semantic clue batch failed:', String(e.message).slice(0, 120)); }
  });
  log(`Semantic clue audit flagged ${flagged.length} clues out of ${items.length * 2} for targeted rewrite.`);
  cacheWrite('semantic_initial_flags_v1', flagged);

  // Rewrite flagged clues (up to 4 attempts each, static gates must pass AND semantic check pass on batch retry)
  const byLevelStage = new Map();
  for (const f of flagged) byLevelStage.set(`${f.levelId}|${f.stage}|${f.tier}`, f);

  await mapLimit([...byLevelStage.values()], 10, async (f) => {
    const L = levels.find((x) => x.id === f.levelId);
    const sk = skById[f.levelId];
    const k = f.stage, tier = f.tier;
    const st = L.quest.stages[k];
    const tgtName = targetNameOf(sk, st.target);
    let body = tier === 'c0' ? st.clues[0] : st.clues[1];
    for (let attempt = 0; attempt < 4; attempt++) {
      const isC0 = tier === 'c0';
      const rules = isC0
        ? `c0 = tool clue (9–36 words, spoken by ${speakerNameOf(st.speaker)}): functionally hints the properties or use of the physical tool "${(sk.objects[st.item] || {}).name}" so a player who holds three different items in Lek's pocket can tell THIS is the one to use. NEVER name or clearly reveal any container/medium (do not use these names: ${sk.containers.map((c) => c.name).join(', ')}), NO character names (no ${CHAR_NAMES.join(', ')}), NEVER mention or name these other tools: ${sk.stagesSkeleton.filter((_, j) => j !== k).map((s2) => (sk.objects[s2.item] || {}).name).join(', ')}. Speaker must NEVER say their own name. No gendered issues, English only, no braces/brackets, no pronouns he/she/his/her needed (use "it"/"this" or imperative like "Look for..." — second person "you" allowed).`
        : `c1 = medium/target clue (9–36 words, spoken by ${speakerNameOf(st.speaker)}): functionally tells the player WHERE/WHO to apply the tool — correct target medium is "${tgtName}" (${st.targetKind}). ${st.target === st.speaker ? `CRITICAL: target IS the speaker themselves — write in FIRST PERSON using I/me/my (e.g. describe what the speaker holds/knows without saying own name), and NEVER point to a container or anyone else.` : st.targetKind === 'container' ? `CRITICAL: target is a container, NOT the speaker — NEVER say "to me", "my hand", "give it to me" or point to the speaker; describe the container's position/role without naming these other media (${sk.mediaCandidates.filter((m) => m !== st.target).map((m) => targetNameOf(sk, m)).join(', ')}) or other container names. Prefer NOT writing exact full container name — describe its physical position and role cryptically so the player can identify it from the 2-3 visible scene rows.` : `Target is another person — NEVER write any character name, describe their role/position in the scene so player picks that person and NOT another person or container.`} Do NOT name the tool "${(sk.objects[st.item] || {}).name}" or its exact phrase. No character names at all, English only, no braces/brackets, 9–36 words.`;
      try {
        const r = await dsJson({
          system: `Write ONE replacement spoken clue string for a Thai RPG quest. Return JSON {"clue":"..."}.\n${rules}`,
          user: JSON.stringify({ setting: sk.placeName, previousBadClue: body, judgeReason: f.reason, attempt, correctTool: (sk.objects[st.item] || {}).name, correctToolDesc: (sk.objects[st.item] || {}).description, correctTarget: tgtName, targetKind: st.targetKind, isSelfTarget: st.target === st.speaker, otherCandidateMedia: sk.mediaCandidates.filter((m) => m !== st.target).map((m) => ({ name: targetNameOf(sk, m), kind: charById[m] ? 'person' : 'container' })), stageToolsInPocket: sk.toolOrder.map((t) => (sk.objects[t] || {}).name) }),
          maxTokens: 1200, temperature: 0.5, retries: 3,
        });
        const cand = String(r.data.clue || '').trim();
        const nextStClues = tier === 'c0' ? [cand, st.clues[1]] : [st.clues[0], cand];
        const trial = { ...combinedById[L.id], clues: L.quest.stages.map((s2, j) => ({ c0: j === k ? nextStClues[0] : s2.clues[0], c1: j === k ? nextStClues[1] : s2.clues[1] })) };
        if (clueErrorsFor(trial, sk, k, tier).length === 0 && cand) {
          body = cand;
          if (tier === 'c0') st.clues[0] = cand; else st.clues[1] = cand;
          combinedById[L.id] = trial;
          break;
        }
      } catch (e) { /* retry */ }
    }
  });
  return flagged.length;
}

// ---------------------------------------------------------------------------
// PHASE 6: Pronoun skeleton-gated audit (only gendered pronoun tokens may change)
// ---------------------------------------------------------------------------
function pronounSkeleton(s) { return s.replace(/\b(he|him|his|himself|she|her|hers|herself)\b/gi, 'PRN'); }
function applyPronounOnly(orig, fixed) {
  if (typeof fixed !== 'string') return null;
  if (pronounSkeleton(orig) !== pronounSkeleton(fixed)) return null;
  return fixed;
}

async function runPronounAudit(levels) {
  const entries = [];
  const walk = (obj, cb, pathArr = []) => {
    if (typeof obj === 'string') cb(obj, pathArr);
    else if (Array.isArray(obj)) obj.forEach((v, i) => walk(v, cb, [...pathArr, i]));
    else if (obj && typeof obj === 'object') Object.entries(obj).forEach(([k, v]) => walk(v, cb, [...pathArr, k]));
  };
  for (const L of levels) {
    walk(L, (str, p) => {
      // Skip canonical base object names/descriptions (CMS strings) and IDs
      const pathStr = p.join('.');
      if (pathStr.startsWith('objects.')) return;
      if (PRN3_RE.test(str)) entries.push({ levelId: L.id, path: pathStr, text: str });
    });
  }
  log(`Pronoun audit: ${entries.length} level strings contain gendered pronouns`);
  const batches = [];
  for (let i = 0; i < entries.length; i += 25) batches.push(entries.slice(i, i + 25));
  const results = await mapLimit(batches, 12, async (batch) => {
    try {
      const { data } = await dsJson({
        system: `Audit gendered English pronouns (he/him/his/she/her) in RPG strings. Canon genders: Lek=he/him/his (male), Note=he/him/his (male), Bank=he/him/his (male), Ko Naing=he/him/his (male); Kwang=she/her/hers (female), Je Fah=she/her/hers (female), Mae Tim=she/her/hers (female). Return ONLY strings that genuinely misgender their referent as JSON {"fixes":[{"i":<index>,"text":"<corrected full string>"}]}. CRITICAL: change ONLY whole-word gendered pronouns — do not change any name, article, punctuation, spacing, or non-pronoun word. Do not change correct strings.`,
        user: JSON.stringify(batch.map((e, i) => ({ i, path: `${e.levelId}:${e.path}`, text: e.text }))),
        maxTokens: 4500, temperature: 0.1, retries: 3,
      });
      return Array.isArray(data.fixes) ? data.fixes : [];
    } catch (e) { return []; }
  });
  const byLevel = Object.fromEntries(levels.map((L) => [L.id, L]));
  let fixedCount = 0, rejected = 0;
  results.forEach((fixArr, bi) => {
    const batch = batches[bi];
    (fixArr || []).forEach((f) => {
      if (!f || typeof f.i !== 'number' || !batch[f.i] || typeof f.text !== 'string') return;
      const target = batch[f.i];
      const fixed = applyPronounOnly(target.text, f.text);
      if (!fixed) { rejected++; return; }
      if (fixed === target.text) return;
      const parts = target.path.split('.').map((x) => (/^\d+$/.test(x) ? Number(x) : x));
      let cur = byLevel[target.levelId];
      for (let k = 0; k < parts.length - 1; k++) cur = cur[parts[k]];
      cur[parts[parts.length - 1]] = fixed;
      fixedCount++;
    });
  });
  log(`Pronoun skeleton-gated fixes applied: ${fixedCount}, rejected (skeleton changed): ${rejected}`);
  return { checked: entries.length, fixedCount, rejected };
}

// ---------------------------------------------------------------------------
// PHASE 7: Build bundle, run hard verification on every level, write outputs
// ---------------------------------------------------------------------------
function verifyBundleHardGates(levelsMap, tagMap, byKey, byCard) {
  const ids = Object.keys(levelsMap);
  if (ids.length !== 140) throw new Error(`Expected 140 B4 levels, got ${ids.length}`);
  const expectedLevels = new Set(Array.from({ length: 140 }, (_, i) => `b4_${String(i + 1).padStart(3, '0')}`));
  for (const lid of expectedLevels) if (!levelsMap[lid]) throw new Error(`Missing level ${lid}`);

  const abstractStrings = [];
  for (const lid of expectedLevels) {
    const L = levelsMap[lid];
    if (!L.b4 || L.id !== lid) throw new Error(`${lid}: b4 flag/id mismatch`);
    // Stage invariants
    const stages = L.quest.stages;
    if (stages.length !== 3) throw new Error(`${lid}: stages != 3`);
    const tools = stages.map((s) => s.item);
    if (new Set(tools).size !== 3) throw new Error(`${lid}: stage tools not distinct`);
    for (const t of tools) if (!L.lekInventory.includes(t)) throw new Error(`${lid}: stage tool ${t} not in Lek initial pocket`);
    const tgts = stages.map((s) => s.target);
    if (new Set(tgts).size !== 3) throw new Error(`${lid}: stage targets not 3 distinct media`);
    for (const t of tgts) if (!L.b4Media.candidates.includes(t)) throw new Error(`${lid}: target ${t} not in b4Media.candidates`);
    for (const st of stages) {
      if (st.clues.length !== 2 || st.clues.some((c) => !c || typeof c !== 'string')) throw new Error(`${lid}: bad clues`);
      if (st.speaker === 'char_lek' || !L.cast.includes(st.speaker)) throw new Error(`${lid}: stage speaker not a cast NPC`);
    }
    // Abstract payloads NEVER in L.objects or initial locations or Lek inventory
    for (const k of ['innerInfo', 'midInfo', 'outerInfo']) {
      const v = L.b4Media.abstractInfo && L.b4Media.abstractInfo[k];
      if (typeof v !== 'string' || !v.trim()) throw new Error(`${lid}: missing abstractInfo.${k}`);
      abstractStrings.push(v);
      if (L.objects[v]) throw new Error(`${lid}: abstractInfo became an object id`);
    }
    // 24 distinct physical action slots + b4LineA complete
    if (!Array.isArray(L.b4Frc.actionPool) || L.b4Frc.actionPool.length !== 24) throw new Error(`${lid}: actionPool size != 24`);
    const aIds = L.b4Frc.actionPool.map((a) => a.id);
    if (new Set(aIds).size !== 24) throw new Error(`${lid}: action slot ids not distinct`);
    for (const a of L.b4Frc.actionPool) {
      if (!L.b4LineA[a.id]) throw new Error(`${lid}: missing b4LineA[${a.id}]`);
      if (L.lekInventory.includes(a.uses) || a.uses === L.b4Frc.goalPropId) throw new Error(`${lid}: routine action uses quest goal/tool prop ${a.uses}`);
    }
    // Tags on action pool must be valid nonloc tag ids
    for (const a of L.b4Frc.actionPool) if (!tagMap[a.tag]) throw new Error(`${lid}: action tag ${a.tag} not in tagMap`);
    // b4Outcomes 3x3
    if (!Array.isArray(L.b4Outcomes) || L.b4Outcomes.length !== 3 || L.b4Outcomes.some((arr) => arr.length !== 3)) throw new Error(`${lid}: b4Outcomes shape bad`);
    // Pictures exist on disk
    for (const rec of Object.values(L.objects)) {
      if (!rec.picture || !fs.existsSync(`${ROOT}/public/cms${rec.picture}`)) throw new Error(`${lid}: missing object picture ${rec.picture}`);
    }
    for (const c of L.containers) {
      if (!c.picture || !fs.existsSync(`${ROOT}/public/cms${c.picture}`)) throw new Error(`${lid}: missing container picture`);
    }
    // Penalty object present somewhere (on container B)
    const penObjs = Object.entries(L.objects).filter(([, o]) => o.penalty);
    if (!penObjs.length) throw new Error(`${lid}: no penalty object defined`);
    // Initial inventories partition check: FRC goal prop starts with otherChar, never Lek
    const frcCharInv = L.charInventory[L.frc] || [];
    const goalProp = L.b4Frc.goalPropId;
    if (frcCharInv.includes(goalProp)) throw new Error(`${lid}: goal prop starts already with FRC`);
  }
  // Clutch triplet completeness on partition: every card of every tag has byKey under that tag with matching .tag
  let byKeyCount = 0;
  for (const [tid, vids] of Object.entries(tagMap)) {
    if (!byKey || !tagMap[tid]) throw new Error('tagMap missing tag');
    for (const vid of vids) {
      for (const dir of ['eng-thai', 'thai-eng']) {
        const cid = `card-${vid}-${dir}`;
        const e = byKey[`${tid}|${cid}`];
        if (!e) throw new Error(`Missing byKey ${tid}|${cid}`);
        if (e.tag !== tid) throw new Error(`byKey tag mismatch ${tid}|${cid}: ${e.tag}`);
        byKeyCount++;
      }
    }
  }
  if (byKeyCount !== 308) throw new Error(`byKey tag-card mappings = ${byKeyCount}, expected 308`);
  return { levelsChecked: 140, byKeyMappingsVerified: byKeyCount, abstractStringsChecked: abstractStrings.length };
}

async function main() {
  const t0 = Date.now();
  log('=== Beta 4 content FINALIZATION start ===');
  const { tagMap, tagMeta, tagsList, byKey, byCard, appliedSwaps } = await prepareTagsAndTriplets();
  cacheWrite('tags_and_triplets_final_v1', { tagMap, tagMeta, tagsList, byKey, byCard, appliedSwaps });

  const indices = Array.from({ length: 140 }, (_, i) => i + 1);
  let doneCount = 0;
  const results = new Array(140);
  await mapLimit(indices, 14, async (idx) => {
    const r = await processLevelContent(idx);
    results[idx - 1] = r;
    doneCount++;
    if (doneCount % 10 === 0 || r.residualErrs) log(`Static pass progress: ${doneCount}/140 done (${r.sk.id} residual=${r.residualErrs})`);
  });

  const levels = results.map(({ sk, combined }) => assembleLevelObject(sk, combined));
  const skById = Object.fromEntries(results.map((r) => [r.sk.id, r.sk]));
  const combinedById = Object.fromEntries(results.map((r) => [r.sk.id, r.combined]));

  await runSemanticClueAudit(levels, skById, combinedById);
  const pronounStats = await runPronounAudit(levels);

  const levelsMap = {};
  for (const L of levels) levelsMap[L.id] = L;
  const episodes = levels.map((L) => ({
    id: L.id.replace('b4_', 'b4ep_'),
    title: L.title,
    level: L.id,
    acts: [],
    stage_directions: [],
  }));

  const bundle = {
    version: 1,
    levels: levelsMap,
    episodes,
    tagMap, tagMeta, tagsList,
    tripletsByKey: byKey,
    tripletsByCard: byCard,
  };
  fs.mkdirSync(`${ROOT}/public/cms/b4`, { recursive: true });
  fs.writeFileSync(`${ROOT}/public/cms/b4/bundle.json`, JSON.stringify(bundle));
  fs.writeFileSync(`${GEN_DIR}/bundle-final.json`, JSON.stringify(bundle));

  // Hard static verification on every assembled level using validateLevelFixed mapped to its original combined shape
  const hardGate = verifyBundleHardGates(levelsMap, tagMap, byKey, byCard);
  // Also run full static text validator on each final assembled level's fields (catches anything pronoun audit touched)
  const textResiduals = [];
  for (const L of levels) {
    const sk = skById[L.id];
    const combinedShape = {
      abstractInfo: L.b4Media.abstractInfo,
      outerLabel: L.b4Labels.outer, midLabel: L.b4Labels.mid, innerLabel: L.b4Labels.inner,
      clues: L.quest.stages.map((s) => ({ c0: s.clues[0], c1: s.clues[1] })),
      outcomes: L.b4Outcomes,
      rewardName: L.objects[L.b4Frc.rewardId].name,
      lineA: L.b4LineA,
      acquireLines: L.b4Frc.acquireLines,
      convertLines: L.b4Frc.convertLines,
      postWinLines: L.b4Frc.postWinLines,
      introLek: L.opening[1].dialogue,
      introFrc: L.opening[2].dialogue,
      finale: L.finale[0].dialogue,
    };
    const v = validateLevelFixed(sk, combinedShape);
    if (!v.ok) textResiduals.push({ id: L.id, errs: [...v.byGroup.design, ...v.byGroup.lines, ...v.byGroup.frcLines] });
  }

  const report = {
    elapsedSec: Math.round((Date.now() - t0) / 1000),
    bundleBytes: fs.statSync(`${ROOT}/public/cms/b4/bundle.json`).size,
    appliedSwaps,
    hardGate,
    pronounStats,
    textResidualCount: textResiduals.reduce((a, b) => a + b.errs.length, 0),
    textResiduals: textResiduals.slice(0, 20),
  };
  fs.writeFileSync(`${GEN_DIR}/finalize-report.json`, JSON.stringify(report, null, 2));
  log('FINALIZATION COMPLETE:', JSON.stringify({ ...report, textResiduals: `${textResiduals.length} levels with residuals` }));
}
main().catch((e) => { console.error('FINALIZE FAILED:', e); process.exit(1); });
