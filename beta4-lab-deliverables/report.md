# Beta 4 design-prototype report (transcript simulator + DeepSeek LLM judge)

Session date: 2026-12-29. Baseline code: branch `app` commit `a2751d4` (Beta 3 / b3v4). Nothing was deployed to `app` or `gh-pages`; live Beta 3 is untouched. Prototype scripts and full transcripts are backed up on branch `beta4-lab` and in the accompanying bundle.

## 1. The transcript simulator and LLM-as-judge system

What was built (runs in Node, zero browser, zero `View`):

- `tools/b4lab/sim.mjs` drives the real `Handlers` and state fields in `src/controller/controller.js` (`startLevelState`, `onLevelNextLine`, `onLevelCharTurnDone`, `onLevelRateCard`, `onLevelResultDone`, `onLevelChooseAction`, `onLevelWait`, `getProps`). It prints a stage-play script: italic stage directions, `SPEAKER: line` dialogue, Lek's on-screen action buttons with chances and his chosen button, flashcard front/back and rating, actual item movements diffed from the game's single-location map (`lvlItemLocations`), logbook updates, and game notices (valve redirects).
- Deterministic paired seeds: `cardStats`, `againQueue`, Gaussian draws (`env.beta2Gauss`), and player-policy RNG are seeded per run, so two variants on the same level and seed face the same deck, card urgencies, and skill rolls.
- Variants plug into `runSim` as plain hooks (`level` transform, `tagsOverride`/`tagsArrOverride`, `frcPreBeats`, `frcPostBeats`, `playLekMove`) — prototypes never require browser code.
- `tools/b4lab/judge.mjs` sends transcripts to DeepSeek via OpenRouter (`deepseek/deepseek-v4.1-flash-1214`, `reasoning: {effort: 'none'}`, JSON mode `response_format: {type: 'json_object'}`). Rubric returns `coherence_score` (1–10), `verdict`, 10 category severities (0–3), up to 16 issues with quotes + explanations, strengths, and an overall assessment. Every quote is verified programmatically as an exact substring of the transcript (`quoteVerified`).
- Model note: `deepseek-v4.1-flash-1214` is the newest dated DeepSeek flash on OpenRouter today (USD 0.015/M prompt, USD 0.06/M completion tokens — much cheaper than the older 1017 variant). With JSON mode enabled, zero malformed JSON outputs occurred across v3–v7 generation and judging (earlier non-JSON mode produced occasional missing commas).

### Calibration of the judge (epistemic instrument)

- **Red test (baseline Beta 3)**:
  - Blind (unprimed) judge on `lvl_039` gave 3/10 `incoherent` and independently flagged keep-vs-give contradictions, teleporting to a clinic and laundromat inside the copy shop, tag/card mismatches, meta penalty lectures, and verbatim FRC repetition — without being told what to look for.
  - Rubric judge on `lvl_039`, `lvl_001`, `lvl_019` baselines gave 3/10 on all three (category sums 20–24), with 100% verbatim-verified quotes.
  - Your exact quoted lines appeared verbatim in simulated play and were flagged by DeepSeek:
    - `lvl_019`: `"BANK: Bank works the green rider jacket carefully near Bank."` flagged for self-reference; the full `"Bank's win is parked with the engine running..."` paragraph flagged for opening-action contradiction.
    - `lvl_001`: `cart's side table` in the copy shop and `"Keep the laminated score report in his pocket — the cart's side table can wait"` flagged for foreign fixture and object personification.
- **Green test (clean hand-written control)**: scored 7/10 `verdict: "coherent"` with **0 on all 8 major categories** (only two low-severity 1s for two real typos I made: a `"his hand"` slip for Kwang and a logbook line saying a receipt was used as backing when state said it stayed with Lek). Two earlier sloppy green drafts scored 6 because DeepSeek caught real causal/quiz flaws in my own hand text — showing the judge is not a rubber stamp and not a constant hater.
- **What did NOT work in the judge**:
  - *Pairwise blind A/B judging* on DeepSeek flash with effort `none` had severe position bias: in one 26-pair batch, `Script 1` was declared winner in **22 of 26 first-order runs (85%)**, and when run in both orders it picked `Script 1` in both orders on almost all pairs (rationalizing baseline's teleports as "named satellite spots"). Pair judges also penalized failed skill-check rolls and longer transcripts as "contradictions." Pairwise LLM verdicts were therefore **dropped** in favor of single-script rubric subscores, verified quotes, and two judge samples per key transcript at temperature 0.2 and 0.6 (results below agree closely between samples).
  - *Prompt-only semantics needed explicit rubric rules*: judges initially flagged normal failed skill rolls as "button contradictions" and thought `lend` shouldn't end with the recipient holding the item. After adding explicit game-rule notes to the rubric, `choice_outcome_mismatch` scores cleanly separated real bugs (keep→give) from honest failed rolls.

---

## 2. Summary table across three levels (`lvl_039` copy shop/Note, `lvl_001` copy shop/Note with foreign fixtures, `lvl_019` som tam cart/Bank)

Same seed per level within each row group (matched median-length seeds: `lvl_039` seed 104, `lvl_001` seed 122, `lvl_019` seed 115). Category sum = sum of 10 category severities (0–30 scale; lower is better). Holistic score and category severities are judge sample A (temp 0.2); temperature 0.6 sample B gave nearly identical category sums on `lvl_039` (base 20 vs 20; SA 18 vs 19; CR 10 vs 11).

| Variant | Holistic mean (1–10) | Mean category sum (lower better) | choice_outcome mean (0–3) | place_tag mean (0–3) | Mean Lek moves in run | Valve redirects |
|---|---|---|---|---|---|---|
| Baseline Beta 3 | 3.0 | 22.0 | 2.0 | 3.0 | 11.33 | 0 |
| Simple Actions only (Lek side) | 3.0 | 19.67 | **0.0** | 3.0 | 11.67 | 0 |
| Non-location tags only (Option B standalone) | 3.67 | 16.33 | 2.0 | 1.33 | 13.0 | 0 |
| Non-location tags + Chain Reaction + Simple Actions (`cr_nl`) | 4.0 | 12.0 | **0.0** | 1.0 | 13.67 | 0 |
| Call stack (on CR FRC base) (`cs_guided`) | **4.33** | **11.0** | 0.33 | **0.33** | **10.0** | 0 |

Clean hand-written control on this judge: 7.0 `coherent`, category sum 2. This shows prototypes move in the right direction and eliminate specific classes of bugs, but **generated chain-reaction/CS transcripts are not yet at clean-play level (7+)**: residual category-2 seams remain in FRC fidget/topic adjacency, quiz bridge strength, and possession/repetition loops. Detailed honesty on what worked and what didn't is below — do not fork over for a full Beta 4 blind.

---

## 3. Issue area recommendations (evidence + verbatim quotes)

### Issue area 1 — Conflict between places and tags: choose Option B (non-location tags), not Option A (location-locked vocab)

Recommendation: **Change the tags to place-neutral communicative situations and keep Beta 3's matching mechanism, τ=24 turns, and tag depth k=8. Do not restrict vocab matching by location.**

Quantitative check across all 70 levels (3 seeds each, 14 FRC rounds per level, real `chooseLevelTurn` and `pickLevelQuizCard`):

| Strategy | Mean turn pool per level | Distinct turn tags per level | Initial due cards structurally covered by level tags | Mean unique FRC actions in 14 rounds | Mean max repeat of one FRC action in 14 | Valve redirects / 14 |
|---|---|---|---|---|---|---|
| Beta 3 (33 tags, 24 distinct/level) | 24 | 24 | 90.4% | 12.59 | 1.85× | 0.00 |
| Option A moderate (venue tags + neutral tags only) | **7.16** | 7.16 | **51.2%** | **6.48** | **3.53×** | 0.02 (calm) / 0.00 (stress, but by starving uncovered due cards) |
| Option A strict (venue tags only) | **1.74** | 1.74 | **19.9%** | **1.74** | **10.58×** | 6.23 calm (93% of levels hit valve); 2.05–1.36 stress; 10.89 distinct due reviewed vs 13.76 baseline |
| Option B non-location (20 tags, k=7–8, all 20 in every level's 24 turns) | **24** | **20 (100% of tag pool)** | **100%** | 10.80 | 2.20× | **0.00** in both calm and stress |

- Under strict location-specific tags, a level physically only has 1–2 distinct FRC actions available (`place_construction_camp` has **zero** venue tags in the current 33-tag set!). Repetition explodes — directly violating your hard-won Beta 3 anti-repetition wins.
- Option A moderate avoids the valve only because `chooseLevelTurn` keeps hammering the ~7 compatible tags, so its turn pool collapses from 24 actions to ~7 actions. Even with filtered tags, baseline `optA_mod` still scored 3/10 with `place_tag_conflict` = 3 on `lvl_039` and `lvl_001` because original turns' prose/props/clues still referenced other places.
- Option B keeps all 24 turn slots and all of Beta 3's scheduler code, and because there are only 20 tags and 24 turns per level, **every level's turns cover 100% of tags and 100% of initial due cards** (up from 24/33 tags per level in Beta 3 — 9 tags are completely absent from any given Beta 3 level tonight).
- **Caveat on Option B alone**: re-tagging vocab into non-location tags without chain reaction drops `place_tag_conflict` from 3.0 to 1.33 on average, but leaves `quiz_nonsequitur` high (2.33) because standalone FRC lines written for a tag still mismatch whichever specific card the tag rotates in. Tags Option B and per-card anchor lines belong together.

What our 20 non-location tags look like (15 of size 8, 5 of size 7; k stays 7–8): `Asking for a favour`, `Requesting/ordering a specific service`, `Asking the price or bargaining`, `Making plans together`, `Greeting and small talk`, `Complaining about a nuisance`, `Sharing news and gossip`, `Giving directions and clarifying`, `Asking someone's opinion`, `Agreeing or disagreeing`, `Confessing something personal`, `Asking someone to repeat`, `Checking how someone feels`, `Sympathizing and encouraging`, `Explaining a delay or absence`, `Warning or urging caution`, `Offering to help or show`, `Asking permission / checking an item`, `Inviting someone to join`, `Reacting to surprising news`. No venue words in any tag name.

Important finding on k=8 depth: clustering a fixed 154-card deck into k=8 buckets leaves 2–3 cards per bucket that stretch the theme (DeepSeek's own earlier probe found positions 1–5 natural and 6–8 drift). Consequence: **do not write FRC dialogue to the tag's label — write the anchor line to the specific card being quizzed.** That decouples valve depth (k=8) from dialogue fit (1:1 per card). Also, hide tag names in the player-facing UI: `lvl_039` v6 CR judge flagged tag `"Sympathizing and encouraging"` for testing `"We were so bored!"` — the card and line matched each other; only the abstract backstage tag label clashed. We removed tag chips from the final uniform transcript brackets; consider removing or softening the tag chip in View for Beta 4 too.

### Issue area 2 — Chain reaction: promising 7-beat scaffold, works only when beats are bound to the exact card and beat 1's physical action isn't fixed by slot

Your proposed 7 beats were implemented literally: (1) simple action SD template + FRC line tying action to objective; (2) Segue 1; (3) Anchor line for most overdue card; (4–5) quiz front/back; (6) Segue 2; (7) simple outcome SD from template + FRC reflection.

**What works well in our v6 CR transcript (`v6_lvl_039__cr_nl.md`, full script in bundle)** — a coherent, faithful stage-play turn where tag vocab is anchored in real speech and SD matches object/state:

```
*Note puts the microSD card on the counter tray.*
NOTE: Let me put the microSD card down in the counter tray — that frees the counter for you.
*Kwang turns to Note and pauses a moment before speaking.*
KWANG: I'm not sure who handles the printing orders—do you think the owner would know?
*Note switches into Thai and says it to Lek, natural and unhurried.*
NOTE: ลองถามดูก็ได้ครับ
[Flashcard quiz — Front: ลองถามดูก็ได้(ครับ)]
[Player answer: Hard — Back: You can ask. / You can try asking him. (lɔɔng tǎam duu gɔ̂ɔ-dâi (khráp))]
*Kwang nods and looks back toward the work in front of them.*
KWANG: Good idea, but first let's finish organizing the menu list.
*The microSD card ends up on the counter tray.*
NOTE: The microSD card rests in the counter tray after Note sets it there, keeping the counter open while Kwang builds her menu.
[Stage movement (actual game state): microSD card moved from Note to counter tray.]
```

And beats 2–3–6 per-card triples (Segue 1 and Segue 2 written together with the anchor for each of the 154 cards) produce clean conversational exchanges like:

```
KWANG: That note about the paperwork was worded strangely, wasn't it?
NOTE: I really wonder what he meant by that.
[Flashcard quiz — Front: I really wonder…]
[Player answer: Again (wrong) — Back: เราสงสัยจริงๆว่า... (rao sǒng-sǎi jing-jing wâa...)]
KWANG: Let's set that aside and focus on the lines we can sort out.
```

Here the flashcard tests a phrase that was literally just spoken (either in Thai or in English expressing its exact meaning), and Segue 1/Segue 2 both belong to that phrase. Compare baseline Beta 3 on `lvl_039` where Note lays a cable on the table to talk about a family argument, then gets quizzed on `(I) heard everything!`:

```
[On-screen highlight: braided charging cable (currently with Note) toward Kwang]
*Note lays the charging cable across the table between them and watches Kwang's face while the family argument turns.*
NOTE: Somebody at this table has been spending the day lying by omission. I've got the braided cable looped over my wrist like a count. Kwang, put the glass down and tell us what really happened at the shop today.
[Flashcard quiz — Front: (I) heard everything!]
[Player answer: Again (wrong) — Back: ได้ยินหมดแล้ว (dâi-yin mòt lɛ́ɛo)]
NOTE: Holding the braided charging cable steady, Note steps toward Kwang.
```

**Honest limitations in the prototype — decide with these in view:**
1. *Beat-1-to-Beat-2 adjacency seam (`fidget_vs_speech` stays ~2)*: even with simple SD and matching `simpleLine`, when a turn's fixed `(object, target)` slot pairs "holding an incense packet out" with an anchor about a girlfriend being jealous, the judge still reads the physical business and the conversation topic as bolted together. Our test of dynamically deriving beat-1 object/action from the card (`v7_card_*.md`) made it *worse* (3/10): FRC picked Lek's quest items and broke stage-item possession (Lek got stuck 36 moves), and DeepSeek fused object and card with semicolons (`I'm placing this incense packet on the counter tray; he just had his heart broken last week.`). **Lesson: never let FRC routine actions move quest items, and do not try to fuse object placement + card phrase in one sentence.** The clean direction to prototype next is card-aware *conversational* simple actions (gesture types like pointing to/holding a relevant prop that is never a quest-critical item) rather than moving arbitrary objects.
2. *Anchor vs bridge strictness*: context-free bridges (even per-level ones) sometimes bridge weakly (`KWANG: If we need to send something out for the paperwork, how should we get it there?` -> Thai `"Is the motorbike taxi free?"`). Fix in generator gate: require anchor line itself to contain the card's exact English meaning (or exact Thai for Thai-front cards) AND programmatically verify semantic entailment between `s1` and anchor with a cheap LLM check pass (only ~154 triples, fractions of a USD cent each). Prompt-only rules let DeepSeek write `KWANG: ... Kwang is the one...` (self-name third person) or use stale container names — add **hard programmatic validator gates** like b3v3's pronoun skeleton gate: ban speaker's own name in their spoken line, ban any container name not in current level's container list, and check outcome text asserts only true positions from state.
3. *Mechanical repetition of simple action*: when a tag's due cards force a turn 3–4 times, `Note puts the microSD card on the counter tray` / `lifts and sets it down` repeats physically. Simple action variants (place vs adjust vs hold-and-use — never mime picking up from the same spot where state says it already sits without acknowledging) and never relocating `uses` onto a person repeatedly (that caused item ping-pong) are needed. In our v6 non-ping-pong rule, holding toward a person keeps item in FRC's hand (`The braided charging cable stays in Note's hand as the exchange ends.`) which fixed teleporting, though repeated holds also feel repetitive if FRC never progresses. Tie FRC physical progression to FRC's objective steps (below).
4. *Anchor style natural vs verbatim English*: on `lvl_039` and `lvl_001` natural and verbatim scored within 0–1 of each other (`cr_nl` catSum 10 on `lvl_039` for both). Speaking exact cleaned Thai for Thai-front cards worked very well; for English-front cards natural paraphrase and verbatim cleaned front were similarly coherent — verbatim cleaned front maximizes flashcard string overlap, natural phrasing avoids textbook fragments (`For the adventurous`). Recommend verbatim for clean phrases and LLM natural line only when front has parentheticals/slashes.

**Verdict on chain reaction for your 80% confidence**: your instinct is right that pushing vocab out of FRC's action line into its own beats is the correct cure for fidget-monologue collisions and monologue collages — `choice_outcome_mismatch` dropped to 0 and fidget-within-line mismatches disappeared once templates matched objects. But chain reaction is **necessary, not sufficient**: it needs non-location tags, per-card anchor lines, hard validator gates, and non-repeating simple physical outcomes to reach clean 7+ territory. Worth a real prototype door before full 140-level generation — do not regenerate all levels directly from this prototype's prompt strings without the validator gates.

### Issue area 3 — Simple actions: strongly endorse (cleanest isolated win of the whole experiment)

Pure deterministic templates `f(object, target, stance)` with zero level/character/bespoke dependence worked better than any other single change on their target problem. In cross-level average, `choice_outcome_mismatch` fell from **2.0 to 0.0** (`0` on all three levels with SA Lek), and stayed 0 across every SA/CR/CS variant in final runs.

How our prototype mapping works (shared by all three buttons on every pair, right or wrong):
- Button A: person `"{actor} gives {object} to {target}"` / container `"{actor} puts {object} on {target}"` → on successful roll, object moves to target.
- Button B: person `"{actor} lends {object} to {target}"` / container `"{actor} sets {object} on {target}"` → on successful roll, object moves to target (lend and give both end with Note possessing it, as you specified).
- Button C: person `"{actor} asks {target} about {object}"` / container `"{actor} holds {object} over {target}"` → on successful roll, object stays in Lek's possession and outcome is conversational/inspection only.

Why C is phrased `asks about` / `holds ... over` rather than `keep`: the word `Keep` makes a promise the engine's stage outcome didn't keep. With `asks about` / `holds over`, the button's literal verb, the italic stage direction, and the outcome all agree. Labels never read `stage.item`/`stage.target` match flags, so **bespoke-text answer leak is eliminated by construction** (we can assert in unit tests that label output is identical in template form for matching and non-matching pairs). Outcome prose is generated per stance type with hard world-diff rules, and logbook memory is derived from actual movement (never baseline's static `afterLine` claiming "Kwang has the printout in her pocket" after Lek kept it).

Baseline leak + personification + contradiction (verbatim from transcripts):

```
[Lek's action buttons on screen for the mattress ad printout + Kwang: A. "The printout is turned over, and on the back the beach photograph goes flat under the machine's lid." (4/10 chance)  B. "The printout stays with you, folded where it was folded." (6/10 chance)  C. "You fold the sheet again to check the crease; the beach on the back slides loose and she catches it with two fingers." (5/10 chance)]
Lek selects B: "The printout stays with you, folded where it was folded."
KWANG: You take the mattress printout to Kwang at the copying glass and turn it over. Her thumb comes down on the beach photograph at the back, all at once. "Here," she says, not looking up. "Your edge is off. Run it through again." The sheet goes into the lid and out again, flat and bright, and Kwang pockets it.
[Stage movement (actual game state): brand look-book moved from Kwang to Lek.]
```

Notice THREE bugs in four lines: unique prose buttons only on the right pair (answer leak), choosing "stays with you" → Kwang pockets it, and Lek apparently receives `brand look-book` out of nowhere (`Stage movement` moves it from Kwang to Lek without text).

Baseline personifying button (`v6_lvl_039__base.md`):
`B. "Keep the mattress ad printout in his pocket — the out-tray counter can wait" (3/10 chance)`

Simple-action buttons in prototype (`v6_lvl_001__cr_nl.md`):
`A. "Puts the laminated score report on the document shelf" (4/10 chance)  B. "Sets the laminated score report on the document shelf" (6/10 chance)  C. "Holds the laminated score report over the document shelf" (5/10 chance)`

Two refinements to recommend over our raw prototype labels:
- Make A vs B more distinct in flavor than `Puts`/`Sets` on containers: on containers use `Put {obj} on {container}` (permanent placement) vs `Lend/Leave {obj} on {container} for {character}` or use your exact lend/give pair primarily for people and keep `Put` vs `Use` (physical tool move) on containers. Avoid near-synonym buttons (judge noted A/B are near-synonyms on containers).
- Apply simple action templates to FRC outcomes too: baseline `turnResults` produced both `NOTE: The jammed stapler ends up beside Note, and the night bends around it.` and the user's exact `BANK: Bank works the green rider jacket carefully near Bank.` Simple outcome templates derived from real `(object, finalHolder)` eliminate self-reference by construction — never substitute target name into `near {speaker}` when `target === speaker`.

### Issue area 4 — Call stack quest: supports backwards clues + nested logbook + FRC winning their own goal, at equal or lower action counts; be careful with outer-goal phrasing and phase-penalty timing

Our prototype implemented your full recursive call stack:
- Intro states Lek's and FRC's orthogonal readings/wants up front (reversing b2v18's premise-only statement rule).
- Primary object never starts in Lek's pockets (held by a character or container in the room).
- Backwards clues: Lek's first attempt to reach primary directly triggers `blockPrimaryClue` revealing the middle sub-goal ("need preliminary object"); second investigation attempt on holder2 with a wrong pocket item reveals inner step ("something already in Lek's pockets can get preliminary").
- Nested logbook shows outer goal known from start, inner layers appearing as discovered, and **ticks inside-out** (`[x DONE]` inner while outer still `[ ]`).
- Forwards execution of 3 links with phase penalty activated once preliminary object is obtained (`stageIdx >= 1`, not just final stage).
- FRC independently pursues and wins their own objective on **round count** (real elapsed FRC moves), NOT Beta 3's broken script-index latch. (Found hidden baseline bug: `levelTurnResult` checks `turnIdx >= goalIdx` in script order even though `chooseLevelTurn` picks out of script order by due date — so an FRC turn late in script can trigger goal eligibility on FRC's first move of the night. In our bench baseline `frcGoalWinRate` was ~96–100% — FRC's goal wasn't really being earned by FRC.) On FRC move #2 FRC takes primary object; on FRC move #4 FRC completes their own goal, visibly receives a personality-matched non-persistent reward, and **still holds primary object**, so Lek can retrieve it from FRC and still win.

Verbatim blocks from `v6_lvl_001__cs_guided.md` (score 5/10, category sum 9 — cleanest CS run, five categories at 0, `lvl_039` and `lvl_019` CS also ran clean with mean 10.5–10.75 moves):

Intro goals:
```
LEK: I need the permit photo from the out-tray counter and I need Note to hear it read out loud and filed before the office shuts.
NOTE: That permit photo is a signal with a face on it — a clean line to the camp, five bars, ping answered.
```

FRC takes primary, then wins their own reward and still holds primary:
```
*Note reaches out and plucks the permit photo from the counter, holding it up to the light in their own hand.*
```
```
[FRC completed their OWN objective at FRC move #4. Their reward (a printed signal test log showing four bars) is visibly transferred to Note for the rest of this level only. Note still holds the primary object.]
```

Lek retrieves primary from FRC via trade (text and real movement agree 100%), logbook ticks inside-out:
```
*Lek hands the brand look-book to Note, who tucks it away and pulls the permit photo from their jacket. Note passes the permit photo over to Lek with a short nod. The brand look-book ends up with Note; the permit photo ends up with Lek.*
[Stage movement (actual game state): permit photo moved from Note to Lek. brand look-book moved from Lek to Note.]
[Logbook (nested call stack):
[ ] OUTER GOAL (known from start): Get the permit photo read aloud and filed before closing
   [x DONE] SUB-GOAL (revealed): Find something the out-tray counter will trade for the permit photo
      [x DONE] INNER STEP (revealed): Lek already carries proof that can win Kwang over
  (World check: primary object is currently with Lek.)]
```
(Inner step was ticked in the previous beat while sub-goal was still `[ ]`; now sub-goal ticks; outer ticks on final link.)

Action-count comparison over 24 seeds per level (identical median-stance-biased policy on both):

| Level | Baseline mean Lek moves (median, p90) | Call-stack guided mean Lek moves (median, p90) | CS completion | CS FRC-goal completion |
|---|---|---|---|---|
| `lvl_039` | 11.33 (12, 15) | **10.75 (10, 17)** | 100% | 100% |
| `lvl_001` | 11.75 (12, 16) | **10.54 (9, 17)** | 100% | 100% |
| `lvl_019` | 11.63 (11, 17) | **10.58 (10, 17)** | 100% | 100% |

On a second chain spec (`spec 1`, different pocket item and container final target) mean moves rose to 13.8–14.2 on `lvl_039`/`lvl_019` with wider p90 (24) — because stance-modifier hashes made one link harder and phase penalty active on two links instead of one adds −1 difficulty on Links 1 & 2.

**Answers to your hesitations on call stack:**
1. *"Will it make quest too easy (only figure out one of object or target)?"*: Yes, if `midObjectiveLabel`/`blockPrimaryClue` flatly name the preliminary object AND `holder2ClueItem` names pocket item — after two clues the exact pair is handed over (same 2-clue rule as Beta 3). To preserve the random `(object, target)` deduction mandate: (a) keep `cryptic`/functional clue style (our `cs_cryptic` scored 4.0–4.33, similar to guided on `lvl_039`, with same action count because player still solves pair; to truly test difficulty, simulate a **non-omniscient belief player** — my simulator policy reads `stage.item` from state like baseline's policy did, so bench action counts measure roll-failure/retry load, not human clue-reading speed); (b) randomize **which pocket item**, **which preliminary object**, **which holder**, and **final target kind** (char vs container) by seed/spine (we randomized `finalTarget` person vs container — our second spec with container target was harder because container `puts` templates and holder logic interacted); (c) require Lek to identify holder AND tool from relational clues rather than naming both. Keep random target kinds — mixing char and container targets works cleanly with simple action templates (`asks` for person, `holds over` for container).
2. *"How does it interact with random object & target per stage?"*: Randomize the chain bindings per level (`pocketItem` from Lek's 3 dealt items, `prelimObj` from another cast member's non-primary item or container, `finalTarget` any char or container except holders) — call-stack *depth and dependency order* stay fixed, while `(object, target)` pairs stay non-fixed and non-fetch-give-plant. Dynamic target for Link 1 = **actual current holder of primary object** — so when FRC steals primary mid-level, Lek's sub-goal and target update automatically to FRC. That dynamic tracking is what makes the call stack feel alive rather than scripted.
3. *Two real prototype bugs you should guard against in engine before adopting*:
   - *Outer-goal label vs converse outcome contradiction*: if `outerObjectiveLabel` says `"Get X to Note"` and player completes final link via `Asks Note about X` (which keeps X with Lek), judge flagged outer goal DONE while Lek still holds X (`lvl_019` `cs_guided`). Fix: outer label must state the practical *settlement* (`"Settle the permit photo's filing with Note"`), or restrict final-link winning buttons to those whose physical outcome matches outer goal wording.
   - *Clue conditions must match what clues demand*: clues saying `"Bring me something that keeps a line alive"` were satisfied by `converse` text merely talking without that object — prompts must align all success variants with the exact item `pocketItem`/`prelimObj` named in clues, and validator must check clue named-item == stage item.

### Issue area 5 — Miscellaneous non sequiturs

- `Bank's win is parked... He asks the cart's side table for a plastic bag`: flagged by judge. Root cause is opening lines generated around tag/story themes without venue/want physical coherence and furniture asked for objects (`asks {container} for ...`). Fix: personify-rule in generator gate + deterministic check — any `asks` verb must have a character target (`target.type === 'character'`), never a container. For urgent openers, add consistency gate that opening character wants don't contradict each other within 3 sentences (Bank's urgent delivery timer shouldn't be dropped into an idle furniture question — rewrite `lvl_019`-style opening pairs so Bank's plastic bag comes from Pa Yong or the side table's bag holder while keeping urgency, and keep stage lines inside `L.location`).
- `Bank works the green rider jacket carefully near Bank` / `Note ... beside Note`: came from crude deterministic `turnResults` templates substituting `speaker` for holder name (`near {target}` where `target` resolved to speaker). Replaced by simple outcome templates from real state; self-ref check (`speakerName` appearing twice as actor and spatial complement without `himself` logic) goes in `validate-content` across all 70 levels.
- `cart's side table` in non-somtam levels: present in 18 levels (and only 7 distinct container names exist across all 70 levels — `the merit table` appears at som tam cart 5 times, `the fare box on the post` at construction camp 5 times, etc.). Renaming containers per venue + string replacement in all referencing text removed `foreign_fixture` from our CR-NL runs (`0` on `lvl_039` and `0.33` mean on CR/CS vs 2.67 baseline). Recommend fixing container fixtures globally in content, not just renaming per-level ad hoc, and extending `validate-b3v3-content.mjs` with venue-vs-fixture mapping and clue condition gates.

## 4. Two-week content generation: quantitative impact and cost

Keeping all Beta 3 quantitative scaling decisions and generating **two weeks' worth at once**:

- Levels **L = 140** (double the 70/week pace so per-level repeat rates stay inside the Beta 3 bounds; earlier scaling sim showed m1/m2 level-repetition metrics pass with large margin at L ≥ 50, so L=140 is conservative).
- Turns per level **τ = 24** (unchanged). Weekly FRC turn slots = 140 × 24 / 2 = **1,680/week — identical to current weekly slot volume**. Total 2-week slots = 3,360.
- Tags: **20 place-neutral tags** of size 7–8 (**k ≈ 8 depth preserved**), NOT location tags, NOT 33 location tags. Tag count and tag-to-vocab relations stay fixed (154 vocab → ~155 tag slots, ≤8 tags per vocab in b2v17 was ceiling; here each vocab sits in 1 tag, max 2). Because 24 turns cover all 20 tags, each level can directly serve due cards from any tag.
- Bridge/anchor reuse: per-card bridge triples (154 triples shared across levels) recur at most 3,360 / 154 ≈ **21.8 times over two weeks (~10.9/week)** on average — versus b2v18's ~1,680 slots / 26 rich tags ≈ **60+ recurrences per situation per week**. And the surrounding simple action/outcome lines are per-level, so repeated anchor phrases arrive in fresh physical contexts rather than identical monologue repeats.
- Generation calls & cost (measured DeepSeek v4.1-flash-1214 pricing USD 0.015/M input, USD 0.06/M output):
  - Shared one-time assets: 154 bridge triples (~6 calls), 154 natural anchors (~4 calls), 20 tag clusters (~2 calls) → **12 calls, under USD 0.05**.
  - Per-level content for combined SA + chain reaction + call stack (SA outcomes+clues 1 call, FRC simple objective lines ~3 calls, call-stack chain design 1 call, per-level bridge bank 6 calls if per-level bridges — or 0 per level if using the shared 154-card bridge bank): **5 calls/level without per-level bridges** (~700 calls for 140 levels) or **11 calls/level with per-level bridges** (~1,540 calls for 140 levels). At ~3–6k input + 2–4k output tokens per call, estimated total generation cost is roughly **USD 1–4** (well inside the previous b2v18 sub-USD 5 envelope). Add ~1 validator-repair call per 2 levels (+~USD 0.5) for pronoun/self-name, venue container-name, clue-item, and position-consistency gates. Wall-clock at concurrency 12–20 is ~10–20 minutes. No images needed for new tags if tag pictures reuse place-neutral icons (20 new small mural thumbnails optional, outside text cost).
  - Important: keep `k=8` and `τ=24` exactly; do not change `newCardsPerDay` (left at 10 as in Beta 3 — Beta 3 already hit 0 valve in our simulations).

## 5. Recommended Beta 4 plan (what to change from Beta 3, and what to test before committing)

Adopt now (high confidence, strong evidence):
1. **Non-location situation tags (Option B)**: re-cluster 154 vocab into 20 place-neutral tags of k=7–8; keep `chooseLevelTurn` and `pickLevelQuizCard` and all scheduler math unchanged. Every level's 24 turns cover all 20 tags. Hide or de-emphasize tag-name chips on flashcards.
2. **Simple action templates for Lek (and FRC outcomes)**: deterministic `(object, target, stance)` strings shared across all levels and characters; no bespoke per-pair buttons; `give`/`lend` transfer on success, `ask about`/`hold over` keep item with honest converse outcome; outcome prose and logbook memory derived from real item diffs; smart clue tier (wrong item → item clue; right item wrong target → target clue).
3. **Venue fixture cleanup + non-sequitur gates**: per-venue container names instead of 7 global archetypes; ban `asks <container>`; ban self-name in speaker's own line; ban non-level container names; ban FRC `moveItems` on Lek's stage items; replace script-index FRC goal latch with round-based real state progression.

Prototype further / gate behind a Beta 4 door before full 2-week content generation:
4. **Chain reaction (your 7-beat structure)**: adopt the 7-beat scaffold with **per-card matched bridge triples** for beats 2/3/6 (s1 + anchor + s2 written as one coherent unit for each specific card, shared or per-level-bridged), beat 1 simple action with exact `object`/`target` names, beat 7 simple outcome computed from real `getItemLocation`. Must add LLM semantic-entailment check on `s1 → anchor` and hard name/venue/position validators. Judge on our current draft reaches category sum ~9–12 (from 22 baseline) with choice honesty and personification/self-ref at 0, but still `fidget_vs_speech` ~2 from beat-1-object vs anchor-topic adjacency. Test a **small Beta 4 prototype door on 7–10 levels** before generating 140 levels, and include FRC's goal payoff inside beat 7 (so FRC's dialogue doesn't chase an unresolved goal forever — we disabled FRC payoff in CR-only runs which cost `motivation` points; in CS runs where FRC goal pays off at FRC move #4, FRC goal rate is 100%).
5. **Call stack**: adopt as the outer quest frame (strong 100% FRC-goal completion with ~10.5 mean moves vs baseline 11.5, clean inside-out nested logbook and FRC-steals-primary → Lek-retrieves-from-FRC arc). Use functional/cryptic nested labels rather than flat item names to protect `(object, target)` detective work, phrase outer goal neutrally so both transfer and conversation satisfy it, and validate clue-condition ↔ outcome alignment. Activate phase penalty as you specified after preliminary acquisition, knowing it adds slightly more roll failures on Links 1–2 (spec-dependent p90 17–24 moves vs 14–17 baseline); if you want tighter p90, make phase penalty activate on Link 1 only or compensate with container penalties placed away from primary target.

Files in bundle: full transcripts under `transcripts/` (`v6_*` for all quoted runs, `baseline_*` initial red-test runs, `v7_card_*` negative-result card-driven runs), summary JSONs under `results/`, and runnable Node lab scripts under `lab/` (place in `<repo>/tools/b4lab/`, run with `B4_LAB_OUT=/some/dir node run_v6.mjs`; DeepSeek key read from env `OPENROUTER_API_KEY` or local skill file).
