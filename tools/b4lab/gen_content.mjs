import { dsJson, mapLimit, cacheGet, cacheSet } from './common.mjs';

export function cleanPhrase(s) {
  let x = String(s || '').split(' / ')[0].trim();
  x = x.replace(/\(([^)]*)\)/g, (m, inner) => {
    const t = inner.trim();
    if (t.split(/\s+/).length <= 1 && t.length <= 10 && !/etc/i.test(t)) return t;
    return '';
  });
  return x.replace(/\s+/g, ' ').trim();
}

export function spokenFrontFor(card, vocabById) {
  const v = vocabById[card.vocabId];
  if (!v) return card.front;
  return card.direction === 'thai-eng' ? cleanPhrase(v.thai) : cleanPhrase(v.english);
}

export async function buildAnchorBank(cms) {
  const ck = 'anchor_bank_v1';
  const hit = cacheGet(ck);
  if (hit) return hit;
  const items = cms.vocabItems;
  const batches = [];
  for (let i = 0; i < items.length; i += 40) batches.push(items.slice(i, i + 40));
  const parts = await mapLimit(batches, 4, async (batch) => {
    const sys = `You write short, natural spoken dialogue lines for adult Bangkok characters in a slice-of-life drama. Each line must naturally express ONE specific English flashcard meaning in a real conversational moment. Never mention specific venues (no laundromat, som tam cart, temple, copy shop, market), never mention specific props (no microSD card, stapler, cable), never use character names inside the line, and do not write quotation marks inside the line. Keep it 1 sentence (occasionally 2 short sentences if the phrase is an exclamation pair).`;
    const list = batch.map((v) => ({ id: v.id, meaning: v.english, thai: v.thai }));
    const { data } = await dsJson({
      system: sys,
      user: `Write natural spoken English lines for each item below. Return JSON {"lines":[{"id":"...","line":"..."}]}. Copy each id EXACTLY (preserve trailing dot like "441-12."). Make the meaning of the line unmistakably match the flashcard meaning.\n\nITEMS:\n${JSON.stringify(list)}`,
      maxTokens: 6000, temperature: 0.5,
    });
    return data.lines || [];
  });
  const out = {};
  for (const arr of parts) for (const l of arr) out[l.id] = l.line;
  // verify coverage, fallback to cleaned english
  for (const v of items) if (!out[v.id]) out[v.id] = cleanPhrase(v.english);
  cacheSet(ck, out);
  return out;
}

export async function genSaOutcomes(L, cms, cleanLevelFn = null) {
  if (cleanLevelFn) L = cleanLevelFn(L);
  const ck = `sa_outcomes_${L.id}_v6`;
  const hit = cacheGet(ck);
  if (hit) return hit;
  const objs = { ...L.objects };
  const oname = (id) => (objs[id] && objs[id].name) || id;
  const cname = (id) => (cms.characters[id] && cms.characters[id].name) || (L.containers.find((c) => c.id === id) || {}).name || id;
  const placeName = (cms.places[L.location] || {}).name || L.location;

  const stagesInfo = (L.quest.stages || []).map((s) => {
    const addLek = (s.world && s.world.addToLek) || [];
    return {
      id: s.id,
      item: oname(s.item),
      target: cname(s.target),
      targetIsPerson: !!cms.characters[s.target],
      speaker: cms.characters[s.speaker] ? cms.characters[s.speaker].name : null,
      alsoGivenToLek: addLek.map((id) => oname(id)),
      afterLine: s.afterLine || '',
      bubble: s.bubble || '',
      originalLine: s.line,
    };
  });

  const { data } = await dsJson({
    system: `You are a stage-play writer for a grounded Bangkok slice-of-life game. Write concrete, physically plausible outcome beats. Hard rules:
- Never contradict object ownership: in a "transfer" outcome, Lek hands over or places the named stage item on the named target (it leaves Lek's possession and ends up with the target); in a "converse" outcome, Lek only asks about / discusses the item and KEEPS it in his possession the whole time — the item never leaves Lek's hand and nobody uses it as a physical tool on the target (the progress happens through what the conversation arranges, what the other person agrees to do, or checking/inspecting the item without taking it).
- "give" and "lend" BOTH end with the target holding the item — write natural text that fits either (e.g. Lek passes it over / hands it across; never say "permanently" or "lent for ten minutes only").
- Do NOT introduce new props, new places, monks, nurses, relatives or other people not listed as present. Stay in the stated setting.
- If targetIsPerson is false (target is an inanimate container/shelf/table/tray/counter), a "converse" outcome MUST be purely physical comparison or fitting check by Lek with the item held above/beside the container: Lek NEVER speaks to the container, NEVER reads aloud to it, and NOBODY speaks or responds on behalf of the container. And he NEVER places or leaves the item on the container — it stays in Lek's hand. Also in "transfer" on a container target, NEVER personify the container (no "the tray watches", no "reading to the tray"); the item is placed on it and a present character may comment.
- If "alsoGivenToLek" lists objects, they are physically passed from their current holder in the scene to Lek during this same beat — name who or what container each one comes from, so the transfer is motivated. Never leave an item arriving from thin air.
- Write BOTH "transfer" and "converse" as third-person stage-play outcome prose (italic-style narration describing what Lek and others do, with at most one short embedded quote if natural). NEVER write second-person "you".
- Keep the originalLine's concrete plot event where compatible, dropping any "You" second-person voice (write third person: Lek, Note, Kwang...). Keep each outcome 2–3 sentences (35–65 words), vivid and plain, not purple prose.`,
    user: `Setting: ${placeName}. People present (besides Lek): ${(L.cast || []).map((id) => cms.characters[id]?.name).join(', ')}. FRC lead: ${cms.characters[L.frc]?.name}. Containers: ${(L.containers || []).map((c) => c.name).join(', ')}.
Lek's overall premise: ${L.quest.statement}

For each stage write TWO outcome texts: "transfer" (speaker reacts as Lek passes the item to target) and "converse" (speaker responds to Lek asking about the item while it stays in Lek's pocket/hand, and the objective still advances believably through that exchange).
Also return per stage: "clue0" = spoken hint (spoken by a present person, never third-person self-reference like calling yourself by your own name) that MUST explicitly name the exact needed item (use the exact item name string from input) and never name the target person/container name; "clue1" = spoken hint that MUST explicitly name the exact target (use exact target name string from input; if speaker IS the target person, say "me" and NEVER refer to yourself in third person by name) and never name the item name. Both 1–2 sentences (15–30 words), natural spoken words that make sense right after an opener saying the previous try failed. Also return "transferMem" (6–14 word logbook memory for the transfer outcome, naming exact item and where it ended up) and "converseMem" (6–14 word logbook memory for converse outcome, stating item stayed with Lek and what was settled). Return JSON {"stages":[{"id":"...","transfer":"...","converse":"...","clue0":"...","clue1":"...","converseSpeaker":null,"transferSpeaker":null}]} using character IDs from cast ${JSON.stringify(L.cast)} (or ${L.frc}) or null.

STAGES:
${JSON.stringify(stagesInfo, null, 1)}`,
    maxTokens: 6000, temperature: 0.6,
  });
  const out = {};
  for (const s of (data.stages || [])) out[s.id] = s;
  cacheSet(ck, out);
  return out;
}

// Chain reaction turn-level writing: simpleLine (action tied to FRC objective),
// segue1 (speaker, sd, line) bridging toward a place-neutral conversational move,
// segue2 (speaker, sd, line) returning from the exchange to the object task,
// outcomeLineA (FRC reflects that outcome advanced their objective) & outcomeLineB (not yet advanced).

export async function genCrTurnsBatch(L, cms, items) {
  const ck = `cr_batch_v2_${L.id}_${items[0].slot}_${items.length}_${items.map((x) => x.tagId).join('')}_${items.length ? String(items[0].purpose || '').slice(0, 10) : ''}`;
  const hit = cacheGet(ck);
  if (hit) return hit;
  const placeName = (cms.places[L.location] || {}).name || L.location;
  const castNames = (L.cast || []).map((id) => ({ id, name: cms.characters[id]?.name }));
  const frcName = cms.characters[L.frc]?.name;
  const fgObj = (L.frcGoal && L.frcGoal.objective) || '';
  const premise = L.quest.statement;

  const { data } = await dsJson({
    system: `You are a stage-play dialogue writer for a grounded Bangkok slice-of-life game. You are writing a repeating 7-beat turn structure for the character ${frcName} inside ONE continuous scene at ${placeName}. People in the room: ${(L.cast || []).map((id) => cms.characters[id]?.name).join(', ')} and Lek (the player, also in the room).

STRICT RULES:
1. The physical action stage direction is FIXED and given to you — never contradict it or have the character handle other objects in your lines. Write dialogue and light conversational stage directions that fit someone standing in ${placeName}.
2. NO monologue collage: each spoken line is 1–2 sentences (15–35 words), natural spoken speech, never cramming multiple topics into one speech.
3. simpleLine: spoken by ${frcName} right after the simple physical action. It ties THAT specific action/object/target to ${frcName}'s own objective. Do NOT mention vocabulary tags or Thai phrases here.
4. segue1: comes IMMEDIATELY BEFORE an anchor sentence (which says one specific phrase of the kind shown in the slot's "sampleAnchors"). Segue 1 is a brief conversational bridge spoken by a person in the room that leads naturally into ANY of the slot's sampleAnchors without contradiction. CRITICAL: do NOT ask a specific narrow question that the sampleAnchors would not answer (e.g. never ask 'did you hear what happened across the street?' if anchors are about eyesight or prices); instead, use a grounded action-related bridge (e.g. 'While I've got a second —' / 'Look, about what we just touched on —' / a concrete remark about the current task that invites the kind of phrase in sampleAnchors). "purpose" is a BACKSTAGE WRITER NOTE ONLY: NEVER speak the purpose words or abstract tag labels in dialogue (never write 'clinic injury', 'laundromat queue', 'market plan', 'motorbike taxi', or 'asking someone to repeat' unless those exact words are in sampleAnchors). Keep segue1's line to 1 short natural sentence (10–25 words) and "sd" to 6–12 words of simple gesture/posture in the room with NO props beyond the slot's object. Never mention monks, nurses, relatives, neighbours' dogs, shops down the street, or venues other than the current room.
5. segue2: comes AFTER the anchor sentence and flashcard exchange have happened. Speaker may be ${frcName} or another person in the room. It reacts briefly and naturally to having just exchanged a thought/request/opinion (without quoting or summarizing specific vocabulary words, so it fits any anchor sentence of this purpose) and turns attention back to the physical task. Brief "sd" (6–14 words, pure gesture/posture, no new objects).
6. outcomeLineAdv and outcomeLineNot: spoken by ${frcName} as a brief reflection (1 sentence, 12–25 words) on whether how the physical action turned out moves their own objective forward (outcomeLineAdv = it genuinely moved them closer; outcomeLineNot = it didn't move them much further yet). Write both so either could follow segue2 naturally.
7. Pronouns: get every character's gender right. Known gender facts: Lek = he/him; Bank = he/him; Ko Naing = he/him; Note = he/him; Kwang = she/her; Je Fah = she/her; Mae Tim = she/her. When unsure, use names or "they". NEVER write "FRC" — use the character's name.`,
    user: `Setting: ${placeName}. ${frcName}'s own objective/want tonight: "${fgObj}". Level premise: "${premise}".
Cast present: ${JSON.stringify(castNames)} (plus Lek, he/him, who is also physically present in the room and can be spoken to).

Write content for these ${items.length} turn slots. Each slot's fixed physical action is given as "sdFixed" (which object is moved and onto/who is target). Return JSON:
{"slots":[{"slot":0,"simpleLine":"...","segue1":{"speaker":"character_id or null for Narrator","sd":"...","line":"..."},"segue2":{"speaker":"character_id or null for Narrator","sd":"...","line":"..."},"outcomeLineAdv":"...","outcomeLineNot":"..."}]}
For speaker field use one of these exact ids: ${JSON.stringify([L.frc, ...(L.cast || []).filter((c) => c !== L.frc), 'char_lek'])}, or null (only for sd-only lines — line must still be spoken by someone so prefer a character id). Never use "char_lek" for segue1 or segue2 speaker more than once in 4 slots (Lek is mostly reacting, other characters carry dialogue).

SLOTS:
${JSON.stringify(items, null, 1)}`,
    maxTokens: 12000, temperature: 0.7,
  });
  const out = {};
  for (const s of (data.slots || [])) out[s.slot] = s;
  cacheSet(ck, out);
  return out;
}

export async function genOptBStandaloneTurns(L, cms, nonlocTags, slotTags) {
  const ck = `optb_turns_v3_${L.id}_${slotTags[0]}`;
  const hit = cacheGet(ck);
  if (hit) return hit;
  const placeName = (cms.places[L.location] || {}).name || L.location;
  const castNames = (L.cast || []).map((id) => ({ id, name: cms.characters[id]?.name }));
  const frcName = cms.characters[L.frc]?.name;
  const sig = (L.charInventory && L.charInventory[L.frc] ? L.charInventory[L.frc] : []).filter((oid) => !(L.objects[oid] && L.objects[oid].penalty));
  const usesPool = sig.length ? sig : Object.keys(L.objects).slice(0, 3);
  const otherChars = (L.cast || []).filter((c) => c !== L.frc);
  const ctns = (L.containers || []).map((c) => c.id);
  const targetsPool = [...otherChars.map((id) => ({ type: 'character', id })), ...ctns.map((id) => ({ type: 'container', id }))];
  const oname = (id) => (L.objects[id] || {}).name || id;
  const tname = (t) => t.type === 'character' ? cms.characters[t.id].name : (L.containers.find((c) => c.id === t.id) || {}).name || t.id;

  const skeleton = slotTags.slice(0, 24).map((tagId, i) => ({
    index: i + 1,
    tag: tagId,
    purpose: (nonlocTags.find((t) => t.id === tagId) || {}).name || tagId,
    sampleMeanings: ((nonlocTags.find((t) => t.id === tagId) || {}).vocab_item_ids || []).slice(0, 3).map((id) => (cms.vocabItems.find((v) => v.id === id) || {}).english || ''),
    uses: usesPool[i % usesPool.length],
    usesName: oname(usesPool[i % usesPool.length]),
    target: targetsPool[i % targetsPool.length],
    targetName: tname(targetsPool[i % targetsPool.length]),
  }));

  const { data } = await dsJson({
    system: `You write FRC turn content for a grounded Bangkok slice-of-life RPG. Each turn has ONE fixed physical action (object + target), ONE communicative situation purpose, and must feel like a single coherent human moment inside ONE room. Rules:
- Stage direction "sd" MUST simply describe performing the exact given physical action on the exact given object and target (you may phrase it as a clean simple sentence, e.g. "Note puts the microSD card on the out-tray counter" or "Note holds the USB cable out toward Kwang"). Never add props, monks, nurses, relatives, doorways or venues not in the scene.
- Dialogue is spoken by ${frcName}: 1–2 natural sentences (15–30 words) that fit the speaker's physical action AND could naturally be followed by one of the slot's "sampleMeanings" phrases. "purpose" is a backstage label — NEVER say the purpose label words in dialogue (never say 'asking for a favour' or 'complaining about a nuisance' as abstract labels); speak like a real person in ${placeName}. Never mention other venues (no laundromat, som tam, temple, condo, market unless it IS ${placeName}), never use the words "FRC". Pronouns: Note/Bank/Ko Naing/Lek = he/him, Kwang/Je Fah/Mae Tim = she/her. Never teleport to another venue.`,
    user: `Room: ${placeName}. Cast present: ${JSON.stringify(castNames)}. ${frcName}'s own want tonight: ${L.frcGoal?.objective || ''}.
Write 24 turns (indices 1..24 matching the input order exactly). "sd" is the simple physical action on usesName and targetName (putting/holding on the target container or holding out toward the person). "dialogue" is ${frcName}'s spoken line during that action, naturally fitting BOTH the action and the communicative purpose, never wandering to another place. "outcome" is ONE short narrator sentence (12-22 words) describing the physical result after the conversation: the named object (usesName) ends up at the target (for a person target: "ends up in front of X"; for a container: "ends up on X" or "stays on X" — write so that the object ends up with/at the target id). Return JSON {"turns":[{"index":1,"tag":"...","speaker":"${L.frc}","sd":"...","dialogue":"...","outcome":"..."}]} — copy index from input.
INPUT SKELETON:
${JSON.stringify(skeleton, null, 1)}`,
    maxTokens: 12000, temperature: 0.6,
  });
  const byIdx = {};
  for (const t of (data.turns || [])) byIdx[t.index] = t;
  const out = skeleton.map((s) => byIdx[s.index] || { tag: s.tag, speaker: L.frc, uses: s.uses, target: s.target, sd: `${frcName} handles ${s.usesName}.`, dialogue: 'Let us keep things moving.' });
  cacheSet(ck, out);
  return out;
}

export async function genCallStackDesign(L, cms, chainSpec, clueStyle = 'guided') {
  const ck = `cs_design_v2_${L.id}_${chainSpec.key}_${clueStyle}`;
  const hit = cacheGet(ck);
  if (hit) return hit;
  const placeName = (cms.places[L.location] || {}).name || L.location;
  const oname = (id) => (L.objects[id] && L.objects[id].name) || id;
  const cname = (id) => (cms.characters[id] && cms.characters[id].name) || (L.containers.find((c) => c.id === id) || {}).name || id;

  const specForPrompt = {
    place: placeName,
    lekReading: L.readings?.lek || '',
    frcReading: L.readings?.frc || '',
    primaryObject: oname(chainSpec.primaryObj),
    primaryInitialHolder: cname(chainSpec.holder1) + ` (${chainSpec.holder1IsPerson ? 'person' : 'container'})`,
    preliminaryObject: oname(chainSpec.prelimObj),
    preliminaryHolder: cname(chainSpec.holder2) + ` (${chainSpec.holder2IsPerson ? 'person' : 'container'})`,
    pocketItem: oname(chainSpec.pocketItem),
    finalTarget: cname(chainSpec.finalTarget) + ` (${cms.characters[chainSpec.finalTarget] ? 'person' : 'container'})`,
    frcCharacter: cname(L.frc),
    frcRewardFlavor: chainSpec.frcRewardName,
    peopleInScene: (L.cast || []).map((id) => cname(id)).concat(['Lek']),
  };

  const { data } = await dsJson({
    system: `You are a mystery-quest writer for a grounded Bangkok slice-of-life stage-play game. Write clean, causally tight dialogue and clues. Rules:
- All action happens INSIDE ${placeName}. Never send anyone to another venue. Never reference absent people (no monks, nurses, police, customers unless they are in peopleInScene — shop staff/counter only if a container name).
- Every object name you use for physical items MUST be one of these exact names: ${JSON.stringify([specForPrompt.primaryObject, specForPrompt.preliminaryObject, specForPrompt.pocketItem])} (plus ${specForPrompt.frcRewardFlavor} which is the FRC's reward). Do not invent extra magic tools.
- Pronouns: Lek/Bank/Ko Naing/Note = he/him; Kwang/Je Fah/Mae Tim = she/her. Never write "FRC". Never use second person "you" in NARRATOR stage directions (write Lek's name); spoken dialogue naturally uses "you" to address Lek.`,
    user: `Design content for a 3-link "call stack" quest in ${placeName}.

FACTS (respect exact object identities and holders):
- Primary object: "${specForPrompt.primaryObject}" — initially held by ${specForPrompt.primaryInitialHolder}. Lek wants to use it on ${specForPrompt.finalTarget} for LEK's own reading of it: "${specForPrompt.lekReading}". ${specForPrompt.frcCharacter} wants a DIFFERENT thing from the same object (FRC's reading: "${specForPrompt.frcReading}").
- Preliminary object: "${specForPrompt.preliminaryObject}" — NOT in Lek's inventory. It is held by ${specForPrompt.preliminaryHolder}. Lek needs to obtain "${specForPrompt.preliminaryObject}" in order to successfully get "${specForPrompt.primaryObject}" from its current holder.
- Pocket item: "${specForPrompt.pocketItem}" — ALREADY in Lek's pockets at the start. Using "${specForPrompt.pocketItem}" on ${specForPrompt.preliminaryHolder} is what gets Lek "${specForPrompt.preliminaryObject}".
- Final step: once Lek has "${specForPrompt.primaryObject}", Lek uses it on ${specForPrompt.finalTarget} to complete Lek's outer goal.
- The FRC reward when ${specForPrompt.frcCharacter} completes their own side goal: "${specForPrompt.frcRewardFlavor}".

Return JSON with EXACT keys:
{
  "introLek": "spoken line by Lek (2 sentences, 25-45 words) stating his overall goal in plain terms (why he needs ${specForPrompt.primaryObject} and what he wants to do with it on ${specForPrompt.finalTarget}) — outer objective known from the start",
  "introFrc": "spoken line by ${specForPrompt.frcCharacter} (2 sentences, 20-40 words) stating their own competing understanding and want for the same ${specForPrompt.primaryObject}, and what they are doing tonight",
  "outerObjectiveLabel": "short label for the outer logbook goal (6-12 words) phrased so BOTH handing the primary object to the target AND settling its use through conversation complete it — never phrase it as Give X to Y; do NOT include preliminary item names",
  "midObjectiveLabel": "short label revealed when player first tries to get primary object too early: Lek needs something to get past ${specForPrompt.primaryInitialHolder}'s reluctance (6-12 words — ${clueStyle === 'guided' ? `may name ${specForPrompt.preliminaryObject} explicitly` : `do NOT name ${specForPrompt.preliminaryObject} — describe only its functional role`})",
  "innerObjectiveLabel": "short label revealed when investigating how to get the preliminary object (6-12 words, hints Lek already carries what can get it without naming the exact item)",
  "blockPrimaryClue": "spoken by ${cname(chainSpec.holder1)} (1-2 sentences, 20-35 words) when Lek tries to grab/use something on them for ${specForPrompt.primaryObject} too early: explains why they won't part with / act on ${specForPrompt.primaryObject} without ${clueStyle === 'guided' ? `naming ${specForPrompt.preliminaryObject} explicitly` : `a specific kind of help/item — describe what ${specForPrompt.preliminaryObject} does or its size/material/use WITHOUT speaking its exact full name (${specForPrompt.preliminaryObject})`}",
  "holder2ClueItem": "spoken by ${cname(chainSpec.holder2)} (1-2 sentences, 15-30 words) when Lek tries the WRONG item on them first: hints at what property/kind of thing in Lek's possession would convince them to hand over ${specForPrompt.preliminaryObject}, WITHOUT naming ${specForPrompt.pocketItem} — ${clueStyle === 'guided' ? 'a clear hint about its function' : 'a cryptic functional description that still requires Lek to check his own pockets'}",
  "holder2ClueHolder": "spoken by ${cname(chainSpec.holder2)} (1-2 sentences, 15-30 words) given when Lek needs a stronger hint about WHERE/WHO can get ${specForPrompt.preliminaryObject} (it is ${specForPrompt.preliminaryHolder} — speak in first person if ${specForPrompt.holder2IsPerson})",
  "pocketItemClue": "spoken by Lek to himself (1-2 sentences, 15-30 words) after two failed tries on ${specForPrompt.preliminaryHolder}: connects ${specForPrompt.pocketItem} in Lek's own pocket to getting ${specForPrompt.preliminaryObject} (name ${specForPrompt.pocketItem} explicitly here)",
  "link0Transfer": "Narrator outcome (2-3 sentences, 35-55 words) for Lek GIVING/HANDING ${specForPrompt.pocketItem} over to ${specForPrompt.preliminaryHolder}: ${specForPrompt.pocketItem} LEAVES Lek and goes to ${specForPrompt.preliminaryHolder}, and in exchange ${specForPrompt.preliminaryHolder} physically hands ${specForPrompt.preliminaryObject} over into Lek's hands. Never say ${specForPrompt.pocketItem} turns into ${specForPrompt.preliminaryObject}; both objects end up in exactly those named hands.",
  "link0Converse": "Narrator outcome (2-3 sentences, 35-55 words) for Lek ASKING ${specForPrompt.preliminaryHolder} about getting ${specForPrompt.preliminaryObject} (mentioning or showing ${specForPrompt.pocketItem} without giving it away): ${specForPrompt.pocketItem} STAYS with Lek the whole time, and persuaded by the exchange ${specForPrompt.preliminaryHolder} hands ${specForPrompt.preliminaryObject} over to Lek. Never say anyone uses ${specForPrompt.pocketItem} as a tool on an object.",
  "link1TransferFromHolder1": "Narrator outcome (2-3 sentences, 35-55 words): Lek hands ${specForPrompt.preliminaryObject} over to ${cname(chainSpec.holder1)} (${specForPrompt.preliminaryObject} moves from Lek to ${cname(chainSpec.holder1)}) and receives ${specForPrompt.primaryObject} back into his own hands in exchange (or gets them to release ${specForPrompt.primaryObject} to him while ${specForPrompt.preliminaryObject} stays with ${cname(chainSpec.holder1)}). State clearly that ${specForPrompt.preliminaryObject} ends up with ${cname(chainSpec.holder1)} and ${specForPrompt.primaryObject} ends up with Lek.",
  "link1ConverseFromHolder1": "Narrator outcome (2-3 sentences, 35-55 words): Lek asks ${cname(chainSpec.holder1)} about ${specForPrompt.primaryObject}, keeping ${specForPrompt.preliminaryObject} in his own hand/pocket (it never leaves Lek). Convinced by the talk, ${cname(chainSpec.holder1)} hands ${specForPrompt.primaryObject} to Lek. State clearly ${specForPrompt.preliminaryObject} stays with Lek and ${specForPrompt.primaryObject} moves to Lek.",
  "link1TransferFromFrc": "Narrator outcome (2-3 sentences, 35-55 words) for the case where ${specForPrompt.frcCharacter} NOW holds ${specForPrompt.primaryObject}: Lek hands ${specForPrompt.preliminaryObject} to ${specForPrompt.frcCharacter} (it ends up with ${specForPrompt.frcCharacter}) and ${specForPrompt.frcCharacter}, having finished their own pressing need or struck a bargain, hands ${specForPrompt.primaryObject} over to Lek (ends up with Lek).",
  "link1ConverseFromFrc": "Narrator outcome (2-3 sentences, 35-55 words) for the case where ${specForPrompt.frcCharacter} NOW holds ${specForPrompt.primaryObject}: Lek asks ${specForPrompt.frcCharacter} for ${specForPrompt.primaryObject} while keeping ${specForPrompt.preliminaryObject} with him (never leaves Lek); ${specForPrompt.frcCharacter} agrees (their own business with it is done for now) and hands ${specForPrompt.primaryObject} to Lek. State both positions clearly.",
  "link2Transfer": "Narrator outcome (2-3 sentences, 35-55 words): Lek brings ${specForPrompt.primaryObject} to ${specForPrompt.finalTarget} and leaves/hands ${specForPrompt.primaryObject} there (it ends up with ${specForPrompt.finalTarget}), completing LEK's overall goal (paying off LEK's reading: ${specForPrompt.lekReading}, NOT ${specForPrompt.frcCharacter}'s).",
  "link2Converse": "Narrator outcome (2-3 sentences, 35-55 words): Lek asks/talks with ${specForPrompt.finalTarget} about what to do with ${specForPrompt.primaryObject} while KEEPING ${specForPrompt.primaryObject} in his possession (it stays with Lek, never handed over), and the conversation brings his overall aim home (paying off LEK's reading: ${specForPrompt.lekReading}). Say plainly that Lek still holds ${specForPrompt.primaryObject} at the end.",
  "frcTakesPrimary": { "sd": "1 sentence stage direction: how ${specForPrompt.frcCharacter} physically takes or picks up ${specForPrompt.primaryObject} from ${specForPrompt.holder1} into ${specForPrompt.frcCharacter}'s own hand (pure physical action, no venue jump)", "line": "spoken by ${specForPrompt.frcCharacter} (1 sentence 15-30 words, fits their reading of the object)" },
  "frcCompletesGoal": { "sd": "stage direction (1-2 sentences) of ${specForPrompt.frcCharacter} using ${specForPrompt.primaryObject} to complete their own goal right now and visibly receiving/setting down their reward ${specForPrompt.frcRewardFlavor} in front of everyone, keeping ${specForPrompt.primaryObject} with them too (or placing it in plain view — say they KEEP hold of ${specForPrompt.primaryObject})", "line": "spoken by ${specForPrompt.frcCharacter} (1-2 sentences, 20-35 words) savouring their own small victory in their own personality-driven way (e.g. a photographer collecting proof frames, a worker collecting remittance money — fit ${specForPrompt.frcRewardFlavor}).", "keepPrimary": true }
}
Return ONLY valid JSON.`,
    maxTokens: 9000, temperature: 0.6,
  });
  cacheSet(ck, data);
  return data;
}

// Minimal, physically grounded FRC action<->objective lines for chain reaction beats 1 & 7
export async function genSimpleObjectiveBatch(L, cms, items) {
  const ck = `objlines_v1_${L.id}_${items[0].slot}_${items.map((x) => x.uses + '-' + x.target.id).join('|')}`;
  const hit = cacheGet(ck);
  if (hit) return hit;
  const placeName = (cms.places[L.location] || {}).name || L.location;
  const frcName = cms.characters[L.frc]?.name;
  const fgObj = (L.frcGoal && L.frcGoal.objective) || '';
  const premise = L.quest.statement;
  const { data } = await dsJson({
    system: `You write brief, physically grounded dialogue for a slice-of-life Bangkok stage play set at ${placeName}. ${frcName} is handling specific objects around the room while pursuing their own goal. STRICT RULES:
- Physical causality must be REAL, never magical or asserted by wishful thinking. Placing a cable/card/packet on a counter does NOT magically fix phone signal, signal bars, or someone else's artwork. Tie the action to the goal only through real physical mechanisms: clearing workspace, keeping a needed part reachable/clean/dry, giving another person a thing they actually use, keeping tools out of the way of work, or buying a moment's attention to talk. If the physical action only helps indirectly, say so plainly ("that keeps the counter clear so I can...").
- Vary your phrasing across slots. Do NOT repeat the same catchphrase ("my line", "four bars", "the menu") in every line — mention it at most twice in the whole batch and otherwise speak about concrete physical tasks and people in the room.
- Never mention other venues (no laundromat, temple, som tam unless this place IS that place), never mention absent people (no monks, nurses, neighbours not in cast). Never write "FRC". Pronouns: Note/Bank/Ko Naing/Lek = he/him; Kwang/Je Fah/Mae Tim = she/her.
Return ONLY valid JSON {"lines":[{"slot":0,"simpleLine":"...","outcomeAdv":"...","outcomeNot":"..."}]} with EVERY requested slot number present.`,
    user: `${frcName}'s stated want tonight: "${fgObj}". Room premise: "${premise}". Cast present: ${(L.cast || []).map((c) => cms.characters[c]?.name).join(', ')} (plus Lek).
Write for these ${items.length} physical action slots. "simpleLine": ${frcName} speaks 1 natural sentence (14–28 words) right as they do the fixed physical action, connecting it honestly to their practical aim. "outcomeAdv": ${frcName} speaks 1 short sentence (10–20 words) noting how the item now sitting at the target helps that aim. "outcomeNot": ${frcName} speaks 1 short sentence (10–20 words) noting this alone isn't enough yet to finish what they want (use only if outcome is partial).
SLOTS:
${JSON.stringify(items.map((x) => ({ slot: x.slot, fixedAction: x.sdFixed, uses: x.usesName, target: x.targetName })), null, 1)}`,
    maxTokens: 5000, temperature: 0.6,
  });
  const out = {};
  const arr = data.lines || [];
  items.forEach((it, i) => {
    const m = arr.find((x) => Number(x.slot) === it.slot) || arr[i] || {};
    out[it.slot] = { simpleLine: m.simpleLine || '', outcomeLineAdv: m.outcomeAdv || '', outcomeLineNot: m.outcomeNot || '' };
  });
  cacheSet(ck, out);
  return out;
}

export async function genSimpleObjectiveV2(L, cms, items) {
  const ck = `objlines_v3_${L.id}_${items[0].slot}_${items.map((x) => x.uses + '-' + x.target.id).join('|')}`;
  const hit = cacheGet(ck);
  if (hit) return hit;
  const placeName = (cms.places[L.location] || {}).name || L.location;
  const frcName = cms.characters[L.frc]?.name;
  const fgObj = (L.frcGoal && L.frcGoal.objective) || '';
  const premise = L.quest.statement;
  const { data } = await dsJson({
    system: `You write brief, physically grounded dialogue for a slice-of-life Bangkok stage play at ${placeName}. STRICT RULES:
- Physical causality must be REAL. Never claim putting or holding an object magically fixes phone signal bars or someone else's art. Tie action to goal through practical physical means: clearing workspace, keeping a needed part reachable, showing someone a tool/part to discuss, getting a moment's attention, or making space for work. If the help is indirect, phrase it modestly ("that keeps the tray clear for when I...").
- Two kinds of fixed physical action: (a) onto a CONTAINER: object is placed on that container and stays there; (b) toward a PERSON: FRC holds the object out toward them WITHOUT handing it over (object stays in FRC's hand!). For person targets, outcome reflections talk about getting their attention / making a point / showing them what you mean, NEVER about the object now belonging to or resting with them.
- Vary phrasing. Do NOT repeat catchphrases ("my line", "four bars") more than twice in the batch.
- Never mention other venues, never mention absent people, never write "FRC". Pronouns: Note/Bank/Ko Naing/Lek = he/him; Kwang/Je Fah/Mae Tim = she/her.
Return ONLY valid JSON {"lines":[{"slot":0,"simpleLine":"...","outcomeAdv":"...","outcomeNot":"..."}]} covering EVERY input slot number exactly.`,
    user: `${frcName}'s want tonight: "${fgObj}". Premise: "${premise}". Cast present: ${(L.cast || []).map((c) => cms.characters[c]?.name).join(', ')} (plus Lek).
SLOTS:
${JSON.stringify(items.map((x) => ({ slot: x.slot, objectExactName: x.usesName, targetExactName: x.targetName, fixedAction: x.target.type === 'character' ? `${frcName} holds ${x.usesName} out toward ${x.targetName}` : `${frcName} puts ${x.usesName} on ${x.targetName}` })), null, 1)}

In every slot, simpleLine MUST talk about the exact given objectExactName (call it by that exact name or 'it' — NEVER call it a SIM card, router, toner, tray, paper or any other object) and relate that real action to ${frcName}'s aim. outcomeAdv/outcomeNot refer to that object and its real resulting position only.`,
    maxTokens: 5000, temperature: 0.6,
  });
  const out = {};
  const arr = data.lines || [];
  items.forEach((it, i) => {
    const m = arr.find((x) => Number(x.slot) === it.slot) || arr[i] || {};
    out[it.slot] = { simpleLine: m.simpleLine || '', outcomeLineAdv: m.outcomeAdv || '', outcomeLineNot: m.outcomeNot || '' };
  });
  cacheSet(ck, out);
  return out;
}


export async function genSimpleObjectiveV4(LClean, cms, items) {
  const ck = `objlines_v5_${LClean.id}_${items[0].slot}_${items.map((x) => x.uses + '-' + x.target.id).join('|')}`;
  const hit = cacheGet(ck);
  if (hit) return hit;
  const placeName = (cms.places[LClean.location] || {}).name || LClean.location;
  const frcName = cms.characters[LClean.frc]?.name;
  const fgObj = (LClean.frcGoal && LClean.frcGoal.objective) || '';
  const premise = LClean.quest.statement;
  const { data } = await dsJson({
    system: `You write brief, physically grounded dialogue for a stage play at ${placeName}. Each slot has ONE fixed physical action (given exactly). Write two alternate phrasings of the spoken line so repeats don't sound identical. STRICT:
- Use ONLY the exact object name ("objectName") and target name ("targetName") from the slot when naming things — never substitute other objects (no router, toner, SIM, receipt tray, back shelf) and never use the OLD container name if targetName differs.
- Physical truth for CONTAINER target: object is placed on targetName and remains on targetName (never say it stays in palm/hand). For PERSON target: object is held out toward personName and STAYS IN ${frcName}'s hand (never say handed over, given, or left with the person).
- Tie action to ${frcName}'s practical aim through REAL physical/social causality (clearing space, keeping a part reachable, getting attention to discuss, showing an item). Never claim placing an object magically changes signal bars or fixes art.
- Never mention other venues or absent people. Never write "FRC". Pronouns: Note/Bank/Ko Naing/Lek = he/him; Kwang/Je Fah/Mae Tim = she/her.
Return ONLY valid JSON {"slots":[{"slot":0,"lineA":"...","lineB":"...","outA":"...","outB":"..."}]} covering EVERY input slot number exactly. Each field 1 short sentence (10–24 words); outA/outB reflect the real physical outcome and FRC's aim without contradicting position.`,
    user: `${frcName}'s aim: "${fgObj}". Premise: "${premise}". Cast: ${(LClean.cast || []).map((c) => cms.characters[c]?.name).join(', ')}.
SLOTS:
${JSON.stringify(items.map((x) => ({ slot: x.slot, objectName: x.usesName, targetName: x.targetName, targetKind: x.target.type })), null, 1)}`,
    maxTokens: 6000, temperature: 0.6,
  });
  const out = {};
  const arr = data.slots || [];
  items.forEach((it, i) => { const m = arr.find((x) => Number(x.slot) === it.slot) || arr[i] || {}; out[it.slot] = m; });
  cacheSet(ck, out);
  return out;
}

// Card-driven physical action map: for each card in the deck, choose an in-room (object, target) and a first-person simpleLine that fit the card's own conversational topic.
export async function genCardActionBatch(LClean, cms, items) {
  const ck = `cardact_${LClean.id}_${items.cards[0].id}_${items.cards[items.cards.length - 1].id}_${items.cards.length}`;
  const hit = cacheGet(ck);
  if (hit) return hit;
  const placeName = (cms.places[LClean.location] || {}).name || LClean.location;
  const frcName = cms.characters[LClean.frc]?.name;
  const objPool = items.objPool;
  const tgtPool = items.tgtPool;
  const fgObj = (LClean.frcGoal && LClean.frcGoal.objective) || '';
  const { data } = await dsJson({
    system: `You design physically coherent stage-play actions for FRC character ${frcName} in ${placeName}. For each card's anchor line, pick an object from objPool and target from tgtPool that FRC can naturally handle/gesture with RIGHT BEFORE speaking that anchor, so the physical action and the spoken topic belong to the same human moment (e.g. a form/receipt/paper-like item for writing or checking text; a personal item or money-like item for price/payment; holding a small object to hand or passing a useful thing for a request). Choose target from tgtPool (a person to address or a container surface to place on).
Rules:
- Pick usesId ONLY from objPool ids, targetId ONLY from tgtPool ids. Do not pick penalty items if listed as penalty.
- "simpleLine" is ONE first-person spoken sentence by ${frcName} (10–25 words) WHILE doing the physical placement/hold that names or clearly refers to the object and bridges into the anchor's exact topic. NO imperative commands, no other venues, no absent people, no props outside the chosen object.
- Physical action convention: if targetType is "container", FRC places object ON target (it ends on target); if targetType is "character", FRC holds/sets it toward that person WITHOUT giving it away (it stays in FRC's hand). Write simpleLine accordingly (never say gave it to them for character target).
- "outLine" is ONE short sentence by ${frcName} (8–18 words) after the exchange reflecting on the object outcome (stays on target container / stays in FRC hand) and their practical goal.
Return ONLY valid JSON {"map":[{"id":"exact id","usesId":"...","targetId":"...","simpleLine":"...","outLine":"..."}]} covering EVERY card id EXACTLY (preserve trailing dot).`,
    user: `FRC's objective context: "${fgObj}". Room: ${placeName}.
objPool: ${JSON.stringify(items.objPool)}
tgtPool: ${JSON.stringify(items.tgtPool)}
CARDS:
${JSON.stringify(items.cards, null, 0)}`,
    maxTokens: 8000, temperature: 0.5,
  });
  return data.map || [];
}
