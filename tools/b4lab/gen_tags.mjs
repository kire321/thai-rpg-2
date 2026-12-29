import { dsJson, cacheGet, cacheSet } from './common.mjs';

const NON_VENUE_BAN = /\b(laundromat|copy shop|som tam|cart|temple|wat|monk|motorbike|taxi rank|win rank|condo|market|clinic|hospital|farm|rice field|farmland|laundry)\b/i;

export async function buildNonLocationTags(cms) {
  const ck = 'nonloc_tags_v1';
  const cached = cacheGet(ck);
  if (cached) return cached;

  const vocabList = cms.vocabItems.map((v) => ({ id: v.id, en: v.english }));
  const system = `You design communicative situation tags for a Thai vocabulary flashcard RPG set in contemporary Bangkok neighbourhood life.
Every tag must be a PLACE-NEUTRAL interpersonal situation or communicative purpose that can naturally arise in ANY venue (a copy shop, a laundromat, a som tam cart, a temple courtyard, a condo lobby, a construction camp, a farm shed, a motorbike stand) with ANY two adult characters talking.
FORBIDDEN in tag names: specific venues, furniture, or place-locked nouns (no laundromat, copy shop, cart, som tam, temple, wat, monk, market, clinic, motorbike, condo, farm, street, etc.).
Tag names should be concrete human situations of 2–6 words, e.g. "Asking someone to repeat", "Negotiating a small debt", "Explaining a delay", "Sharing food or drink", "Checking how someone feels", "Making a plan together".`;

  // Build 20 clusters of 7-8 cards partitioning 154 cards; allow up to 20*8=160 slots
  // with ~6 cards allowed in a second tag so coverage is exact and clusters stay natural.
  let user = `Cluster the 154 vocabulary sentences below into EXACTLY 20 situation tags.
Requirements:
- Every tag id must be "tag_pn_01" .. "tag_pn_20" (use those exact ids).
- Each tag has a "name" (place-neutral, 2–6 words, obey all bans) and "vocab_item_ids": 7 or 8 ids (at most one tag may have 7 if needed to sum cleanly; aim for 7–8 each, total assignments between 154 and 160, so a handful of cards may appear in 2 closely related tags — assign a card twice ONLY if it genuinely fits both situations).
- EVERY vocab id in the input must appear at least once. Never invent ids. Copy ids EXACTLY including trailing dot (e.g. "441-12." — do NOT drop the trailing period!).
- Do not group by topic nouns alone (like "food" or "body"); group by what the speaker is DOING with words (requesting, apologizing, clarifying, refusing, sympathizing, etc.).

INPUT:
${JSON.stringify(vocabList)}`;

  for (let attempt = 0; attempt < 4; attempt++) {
    const { data } = await dsJson({ system, user, maxTokens: 8000, temperature: 0.3 });
    const tags = data.tags || [];
    const validIds = new Set(cms.vocabItems.map((v) => v.id));
    // Normalize missing trailing dot
    const normId = (id) => {
      if (validIds.has(id)) return id;
      if (validIds.has(id + '.')) return id + '.';
      return null;
    };
    const cleaned = [];
    const problems = [];
    const seenTagIds = new Set();
    for (const t of tags) {
      if (!/^tag_pn_\d+$/.test(t.id) || seenTagIds.has(t.id)) { problems.push(`bad/dup id ${t.id}`); continue; }
      seenTagIds.add(t.id);
      const ids = [...new Set((t.vocab_item_ids || []).map(normId).filter(Boolean))];
      if (NON_VENUE_BAN.test(t.name)) problems.push(`venue word in name "${t.name}"`);
      cleaned.push({ id: t.id, name: t.name, description: `A place-neutral situation: ${t.name}.`, picture: null, vocab_item_ids: ids });
    }
    const cov = new Set(cleaned.flatMap((t) => t.vocab_item_ids));
    const missing = [...validIds].filter((id) => !cov.has(id));
    if (cleaned.length !== 20) problems.push(`expected 20 tags, got ${cleaned.length}`);
    if (missing.length) {
      // Fill missing into smallest non-full tag that doesn't have it
      for (const m of missing) {
        const cand = cleaned.filter((t) => t.vocab_item_ids.length < 8 && !t.vocab_item_ids.includes(m)).sort((a, b) => a.vocab_item_ids.length - b.vocab_item_ids.length)[0];
        if (cand) cand.vocab_item_ids.push(m);
      }
    }
    for (const t of cleaned) {
      if (t.vocab_item_ids.length < 6 || t.vocab_item_ids.length > 8) problems.push(`${t.id} size ${t.vocab_item_ids.length}`);
    }
    const finalCov = new Set(cleaned.flatMap((t) => t.vocab_item_ids));
    const finalMissing = [...validIds].filter((id) => !finalCov.has(id));
    if (finalMissing.length === 0 && cleaned.length === 20 && problems.filter((p) => p.startsWith('venue word')).length === 0) {
      const tagsArr = cleaned.sort((a, b) => a.id.localeCompare(b.id));
      cacheSet(ck, tagsArr);
      return tagsArr;
    }
    user += `\n\nPREVIOUS OUTPUT HAD PROBLEMS: ${problems.join('; ')}. Missing ids: ${finalMissing.join(', ')}. Return the corrected complete JSON {"tags": [...]} for all 20 tags covering all 154 exact ids.`;
  }
  throw new Error('Could not build valid non-location tags');
}

export const PN_META_NAMES = (tagsArr) => Object.fromEntries(tagsArr.map((t) => [t.id, { name: t.name, description: t.description }]));
