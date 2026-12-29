import { dsJson, mapLimit, cacheGet, cacheSet } from './common.mjs';

export function cleanSpoken(s) {
  let x = String(s || '').split(' / ')[0].trim();
  x = x.replace(/\(([^)]*)\)/g, (m, inner) => {
    const t = inner.trim();
    if (t.split(/\s+/).length <= 1 && t.length <= 10 && !/etc/i.test(t)) return t;
    return '';
  });
  return x.replace(/\s+/g, ' ').trim();
}

export async function buildBridgeTripleBank(cms, anchorBank) {
  const ck = 'bridge_triple_bank_v1';
  const hit = cacheGet(ck);
  if (hit) return hit;
  const items = cms.vocabItems;
  const batches = [];
  for (let i = 0; i < items.length; i += 26) batches.push(items.slice(i, i + 26));

  const results = await mapLimit(batches, 6, async (batch, bi) => {
    const list = batch.map((v) => ({
      id: v.id,
      th: cleanSpoken(v.thai),
      en: cleanSpoken(v.english),
      meaning: v.english,
      refLine: (anchorBank && anchorBank[v.id]) || cleanSpoken(v.english),
    }));
    const { data } = await dsJson({
      system: `You write tiny, natural 3-beat conversational exchanges for a slice-of-life Bangkok stage-play RPG. A flashcard quiz happens right AFTER the 2nd beat ("anchor") and BEFORE the 3rd beat ("s2").
Rules for each card's triple {s1Who, s1, s2Who, s2}:
- "s1" (Segue 1, 1 natural sentence of 8–20 words) leads DIRECTLY and logically into the anchor sentence. Either the same person continues speaking ("s1Who" == "frc") or another person prompts them ("s1Who" == "other", so FRC answers in anchor). Give "s1Who": "frc" if FRC speaks s1 and "other" if the other person present speaks s1.
- The anchor line itself is FIXED by us — do not write it. Write s1 to fit the exact anchor line given to you in "anchorForThisCard".
- "s2" (Segue 2, spoken AFTER the flashcard exchange) reacts naturally to what was just said in the anchor and starts to close or shift the topic back to everyday business. It must NOT claim whether anyone got a quiz right or wrong, must NOT repeat the anchor verbatim, and must be speakable by "s2Who" ("frc" or "other"). It should make sense whether the player aced or failed the quiz — so react to the conversational content, not to a quiz score.
- NEVER mention specific venues (no laundromat, som tam cart, copy shop, temple, wat, market, condo, clinic), NEVER mention specific props (no cable, card, stapler, phone mount), never use character names inside lines. Keep lines plain spoken Thai-context Bangkok English, warm and natural, zero melodrama.
Return JSON {"triples":[{"id":"exact id with trailing dot","s1Who":"frc|other","s1":"...","s2Who":"frc|other","s2":"..."}]}. Copy ids EXACTLY including trailing dot.`,
      user: `Write coherent triples for these ${list.length} cards. anchorForThisCard is what FRC or the other person will say right after s1:\n${JSON.stringify(list.map((x) => ({ id: x.id, anchorForThisCard: x.refLine })), null, 0)}`,
      maxTokens: 7000, temperature: 0.6,
    });
    return { list, triples: data.triples || [] };
  });

  const out = {};
  for (const { list, triples } of results) {
    // Map by id with trailing-dot normalization; positional fallback
    const norm = (id) => {
      const v = list.find((x) => x.id === id || x.id === id + '.' || x.id + '.' === id);
      return v ? v.id : null;
    };
    const byId = {};
    for (const t of triples) { const k = norm(t.id); if (k) byId[k] = t; }
    list.forEach((item, i) => {
      const t = byId[item.id] || triples[i] || {};
      out[item.id] = {
        s1Who: t.s1Who === 'other' ? 'other' : 'frc',
        s1: t.s1 || 'While I think of it — let me ask you something.',
        s2Who: t.s2Who === 'other' ? 'other' : 'frc',
        s2: t.s2 || 'Anyway, let us get back to what we were doing.',
      };
    });
  }
  cacheSet(ck, out);
  return out;
}
