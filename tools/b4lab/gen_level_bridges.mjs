import { dsJson, mapLimit, cacheGet, cacheSet } from './common.mjs';
import { cleanSpoken } from './bridge_bank.mjs';

// Per-level bridge triples: s1 -> anchor (card) -> quiz -> s2, all grounded in THIS room, premise, cast, and time of one continuous evening.
export async function buildLevelBridgeBank(L, cms, anchorBank) {
  const ck = `level_bridge_${L.id}_v2`;
  const hit = cacheGet(ck);
  if (hit) return hit;

  const placeName = (cms.places[L.location] || {}).name || L.location;
  const castNames = (L.cast || []).map((id) => `${cms.characters[id].name} (${id})`).join(', ');
  const premise = L.quest.statement;
  const fgObj = (L.frcGoal && L.frcGoal.objective) || '';
  const items = cms.vocabItems;
  const batches = [];
  for (let i = 0; i < items.length; i += 26) batches.push(items.slice(i, i + 26));

  const results = await mapLimit(batches, 6, async (batch) => {
    const list = batch.map((v) => ({ id: v.id, anchorForThisCard: anchorBank[v.id] || cleanSpoken(v.english), thaiMeaning: cleanSpoken(v.thai), rule: 'Anchor is ALWAYS spoken by FRC. Either s1Who=frc (FRC leads into own line) or s1Who=other (other person asks a question FRC answers in anchor — never write s1 as a statement that would be weird if FRC then says anchor).' }));
    const { data } = await dsJson({
      system: `You write short spoken bridges for ONE continuous scene in a stage-play RPG. The whole scene happens inside ONE location in ONE evening: ${placeName}. Nobody leaves the room during ordinary turns; it is NOT bedtime and the evening is NOT ending.

CONTEXT OF THE ROOM:
- Level premise: ${premise}
- FRC's own practical goal tonight: ${fgObj}
- People physically in the room: Lek (he/him), ${castNames}. NO other people exist in the scene (no monks, nurses, waiters, neighbours, friends outside unless explicitly named above).

You will get a list of cards, each with an "anchorForThisCard" English sentence (or its meaning — anchor may be spoken in English OR its Thai translation). Write {s1Who, s1, s2Who, s2} for each:
- "s1" (spoken by s1Who: "frc" or "other") is ONE short sentence (8–18 words) that connects the work/premise of THIS room naturally to the topic of the anchor sentence. Start from a concrete shared concern of this room (the task, the paperwork/menu/list, fixing/finding/organizing, cost, timing, help, what's on the table, how someone looks/sounds, making a small plan) and pivot smoothly into what anchor says — so anchor reads as the natural continuation or answer of s1, never a non sequitur.
  GOOD pattern: s1 = "If we're sorting out costs for this job, one thing I keep wondering —" -> anchor about price/discount.
  GOOD pattern: s1 = "Before we get through any more work tonight, you look like you barely slept." -> anchor about feeling tired.
  GOOD pattern for anchor about girlfriend jealousy: s1 = "Speaking of people waiting on us at home — my girlfriend had words for me last week." -> anchor (said by FRC or appropriate person — keep speaker consistent: if s1 is about YOUR girlfriend then anchor should be spoken by the SAME person who said s1, so set s1Who = the anchor speaker in that case!). IMPORTANT: for first-person anchors ("My girlfriend...", "I'm so excited..."), s1Who must be "frc" and s1 must be FRC introducing his own thought so FRC saying the anchor next makes sense.
- CRITICAL CONTINUITY BANS:
  * NEVER have characters physically act in or travel to another place in your lines. TALKING ABOUT a past or outside thing in speech (an anecdote from a meeting earlier, someone's girlfriend at home, a fare paid on a bike earlier, a garment that went missing at home) IS ALLOWED and is encouraged when the anchor implies it — set that context up clearly in s1 so the anchor's phrase has a real referent! Do not NAME another venue unless unavoidable (say 'earlier today' / 'last night at home' rather than naming a shop).
  * NEVER say good night, call it a night, talk tomorrow, let's start without her, we can start without them, get home safe, ride carefully, or wrap up for the night — the scene continues for many more turns after your lines!
  * NEVER assume food is being ordered or eaten right now unless "${placeName}" is a food venue (even then never order food mid-task if premise doesn't involve it).
  * NEVER mention specific props in your lines (no microSD card, stapler, cable, incense, lime) — keep s1/s2 about the shared concern/people so they never collide with beat 1's object.
  * Never use character names inside spoken lines. Never mention quizzes, cards, or flashcards.
- "s2" (spoken by s2Who: "frc" or "other", right AFTER the anchor and flashcard exchange) reacts naturally to what was just said in the anchor (NOT to whether anyone passed/failed a test) and steers gently back toward the ongoing work or task at hand. 1 short sentence (8–20 words), no closing-the-evening phrases.
Return ONLY valid JSON {"triples":[{"id":"exact id including trailing dot","s1Who":"frc|other","s1":"...","s2Who":"frc|other","s2":"..."}]}. Copy every id EXACTLY including trailing dot.`,
      user: JSON.stringify(list),
      maxTokens: 7500, temperature: 0.6,
    });
    return { list, triples: data.triples || [] };
  });

  const out = {};
  for (const { list, triples } of results) {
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
        s1: t.s1 || 'While we are working through this tonight, one thing comes to mind.',
        s2Who: t.s2Who === 'other' ? 'other' : 'frc',
        s2: t.s2 || 'Right, good to hear — let us keep at what is in front of us.',
      };
    });
  }
  cacheSet(ck, out);
  return out;
}
