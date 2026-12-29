import { writeFileSync } from 'fs';
import { join } from 'path';
import { loadCms, mapLimit, LAB_OUT } from './common.mjs';
import { runSim } from './sim.mjs';
import { judgeTranscript } from './judge.mjs';

const cms = loadCms();
const ids = process.argv[2] ? process.argv[2].split(',') : ['lvl_039', 'lvl_001', 'lvl_019'];

const GREEN_CONTROL = `# Playthrough transcript — The Borrowed Scale (green_control)

SETTING: Khun Sanga's copy-and-documents shop (place_copy_shop).
PEOPLE IN THE SCENE: Lek (the player); Note, Kwang.
STARTING POSSESSIONS (game's single-location state): Lek: a brass key ring, a laminated score report, a folded receipt | Note: a USB cable, a microSD card | Kwang: a call sheet, a gimbal | the out-tray counter: a jammed stapler

*The copy machine hums in the back. Rain ticks against the shopfront glass. Note is waiting for a file from Kwang's camera; Kwang wants the jammed stapler fixed before she binds her shoot list.*

NOTE: "Lek, I can't send Kwang's raw files until she clears the card reader slot. Do you still carry the small brass keys that fit the stapler's base plate?"

--- FRC move #1 ---
[On-screen highlight: a microSD card (currently with Note) toward the out-tray counter]
*Note sets the microSD card on the out-tray counter, keeping one finger on it so it doesn't slide.*
NOTE: "I'll leave this here while we work. Once the stapler is fixed, Kwang can print the shot list and I can go."
[Flashcard quiz — tag "Copy shop counter" | Front (eng-thai): Please print two copies.]
[Player answer: Good — Back: ช่วยถ่ายเอกสารสองฉบับ (chûay thǎi ek-ka-sǎan sǎawng chà-bàp)]
NOTE: "Two copies of the list will be plenty — one for the binder and one for me."

--- Lek's move (quest stage 1/2) ---
[Lek's action buttons on screen for the brass key ring + the out-tray counter: A. "Lek puts the brass key ring on the out-tray counter" (6/10 chance)  B. "Lek asks Note about the brass key ring" (5/10 chance)  C. "Lek uses the brass key ring on the out-tray counter" (5/10 chance)]
Lek selects A: "Lek puts the brass key ring on the out-tray counter"
NARRATOR: Lek sets the brass key ring on the counter beside the jammed stapler. Note picks up the ring and fits the smallest key into the base plate of the stapler.
[Stage movement (actual game state): brass key ring moved from Lek to the out-tray counter.]
[Quest log: stage 1 marked complete. New logbook: DONE — Lek put the brass keys by the stapler // CURRENT — Unjam the stapler with Note]

--- FRC move #2 ---
[On-screen highlight: a USB cable (currently with Note) toward Kwang]
*Note coils the USB cable loosely in his palm and turns to Kwang.*
NOTE: "While he does that — Kwang, can your camera write straight to a USB stick, or do I need the card reader?"
[Flashcard quiz — tag "Explaining a problem" | Front (eng-thai): It isn't working.]
[Player answer: Good — Back: มันใช้ไม่ได้ (man chái mâi dâai)]
KWANG: "The reader's fine; it's the stapler that's jammed. Once that's out, I can print the list myself."
NOTE: "Good. If the stapler works after one more try, I'll take the memory card back and finish the upload tonight."
*Note picks the microSD card back up off the out-tray counter and pockets it.*
[Stage movement (actual game state): microSD card moved from the out-tray counter to Note.]

--- Lek's move (quest stage 2/2) ---
[Lek's action buttons on screen for a folded receipt + Kwang: A. "Lek gives a folded receipt to Kwang" (5/10 chance)  B. "Lek asks Kwang about a folded receipt" (6/10 chance)  C. "Lek uses a folded receipt on Kwang" (4/10 chance)]
Lek selects A: "Lek gives a folded receipt to Kwang"
KWANG: "I can use the stiff edge of this receipt to poke the bent staple out — there. The jaw closes cleanly now. Thanks, Lek."
[Stage movement (actual game state): folded receipt moved from Lek to Kwang.]

--- Finale ---
*Note slides the memory card back into the reader. The progress bar climbs to full and Kwang staples her first clean sheet without a hitch.*
[VICTORY screen: headline="The jaw closes cleanly now", power-up award=1 free reading]
`;

async function main() {
  const jobs = ids.map((lid, i) => ({ lid, seed: 101 + i * 17 }));
  const results = await mapLimit(jobs, 3, async (j) => {
    const L = cms.levels[j.lid];
    const r = runSim({ cms, levelObj: L, seedNum: j.seed });
    const path = join(LAB_OUT, 'transcripts', `baseline_${j.lid}_s${j.seed}.md`);
    writeFileSync(path, r.transcript);
    const [blind, rubric] = await Promise.all([
      j.lid === 'lvl_039' ? judgeTranscript(r.transcript, { mode: 'blind' }) : Promise.resolve(null),
      judgeTranscript(r.transcript, { mode: 'rubric' }),
    ]);
    return { ...j, stats: r.stats, path, blind, rubric, text: r.transcript };
  });
  const greenJudge = await judgeTranscript(GREEN_CONTROL, { mode: 'rubric' });
  writeFileSync(join(LAB_OUT, 'results', 'red_test_initial.json'), JSON.stringify({ results: results.map(({ text, ...rest }) => rest), greenJudge }, null, 2));
  for (const r of results) {
    console.log(`\n=== ${r.lid} === stats:`, JSON.stringify(r.stats), 'len chars:', r.text.length);
    if (r.blind) {
      console.log('BLIND score:', r.blind.coherence_score, r.blind.verdict, 'quoteVerified:', r.blind.verifiedQuoteRatio);
      for (const it of (r.blind.issues || []).slice(0, 8)) console.log('  [blind]', it.issue_kind, '|', it.quote.slice(0, 90), '|', it.explanation.slice(0, 160));
    }
    const rb = r.rubric;
    console.log('RUBRIC score:', rb.coherence_score, rb.verdict, 'cats:', JSON.stringify(rb.categories), 'quoteVerified:', rb.verifiedQuoteRatio);
    for (const it of (rb.issues || []).slice(0, 10)) console.log(`  [${it.category}/${it.severity}]`, JSON.stringify(it.quote.slice(0, 100)), '|', it.explanation.slice(0, 170));
  }
  console.log('\n=== GREEN CONTROL ===', greenJudge.coherence_score, greenJudge.verdict, JSON.stringify(greenJudge.categories), 'issues:', (greenJudge.issues || []).length, 'quoteVerified:', greenJudge.verifiedQuoteRatio);
  for (const it of (greenJudge.issues || [])) console.log('  [green issue]', it.category, it.quote, it.explanation);
}
main().catch((e) => { console.error(e); process.exit(1); });
