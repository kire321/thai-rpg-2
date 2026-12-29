# Beta 4 One-Level Demo — Implementation Plan (`lvl_039`)

Status: **planning document only** — nothing in this plan has been merged into `app`, deployed to `gh-pages`, shipped to PWA, or pushed OTA. Live Beta 3 remains at b3v4. All work to date lives on branch `beta4-lab` and in the headless lab (`/mnt/agents/work/b4/`).

Demo target: **one fully playable level — `lvl_039` ("the proof of light", Khun Sanga's copy-and-documents shop)** — built behind a Beta 4 demo switch/door so the rest of the game's Beta 3 behavior is untouched until explicitly approved.

---

## 1. Locked decisions from your review (all incorporated)

| Area | Decision in this demo plan |
|---|---|
| Segue 1 + anchor + Segue 2 | Fixed together as a **triplet written for the exact card** (card front/anchor surface fixed per direction). Never recombined at runtime from unrelated pool parts. |
| English-to-Thai switching | **No meta justification, ever.** Characters speak Thai lines naturally as part of bilingual play. Plain stage directions only (`Note says.`, `Note answers.`). No `switches into Thai`, no "let me say that in Thai", no educational excuse. Quiz insertions must be thematically related to surrounding story. |
| Tag chip on UI | **Keep current UI rule unchanged**: tag name on **back of card only, never front** (`View.tsx:359–361` gates on `showingAnswer`; controller reads `state.lvlQuizTag` at `controller.js:1066`). |
| Tag in transcripts | **User debug transcripts show the tag chip on the card-back line plus a `[Debug internals]` line** (turn tag, served `card.id`, triplet tag) so you can trace and debug internals. **DeepSeek judge copy omits tag-chip text and debug-internals lines** so judge scoring is not distracted. |
| Tagging architecture | **T2 (recommended, detailed §3)**: triplets as a whole carry a non-location tag and are matched to FRC turns by tag; triplets are keyed by exact `card.id` inside that tag's bucket. Tags still drive turn choice and card picking → front-end dynamic matching is fully preserved. |
| Non-location tags | **20 non-location tags** (`tag_pn_01`..`tag_pn_20`, sizes 15×8 + 5×7 = 155 vocab slots, 154 unique vocab items). Level's 24 FRC turn slots cover all 20 tags (4 tags appear twice as distinct turn slots). τ = 24, k ≈ 8, valve threshold `due > new`, 10 new/day unchanged. |
| Simple actions | Pure deterministic `f(object, target, stance)` — no bespoke per-pair buttons, no answer leak. A/B transfer (`give`/`lend` to person; `put`/`set` on container) vs C non-transfer (`asks {person} about {obj}` / `holds {obj} over {container}`). Outcomes and logbook memory computed from real state diffs. Smart clue tiers. |
| Call stack | Nested call-stack quest with **cryptic [functional] sub-goal labels**, **inside-out nested logbook UI**, **backwards clues**, **dynamic primary-holder targeting**, **personality-matched non-persistent FRC reward**, and player can win even after FRC wins. |
| FRC after winning | Explicit post-win mode (`frcPhase: 'postWin'`): reward stays safely with FRC, FRC never chases primary again, post-win dialogue pool, payoff emitted once (not every turn). |
| "Again" vs physical repeats | **Decouple tag choice from physical action choice**: tags follow R2 (revisit allowed only for Again-queue demand), physical simple actions are drawn **without replacement** from a 24-slot pool (never repeat a physical action in a level). |
| Chips → tiles | Object badges become tiles in container rows and Lek's footer — **pure UI restyle, zero gameplay change**. Same props, handlers, selection state, and `data-*` attributes. |
| Misc non sequiturs | All approved fixes adopted (venue-specific containers, no `asks <container>`, speaker self-name ban, venue fixture whitelist, cast whitelist, position consistency, etc.). |
| Hard validator gates | **All mandatory programmatic gates + LLM entailment gates**, listed exhaustively in §8 with where they run and how failures are repaired/blocked. |

---

## 2. Demo scope and level choice

**Chosen demo level: `lvl_039`**
- Setting: Khun Sanga's copy-and-documents shop (`place` already named in level data).
- Cast: Lek (player), Note (FRC), Kwang. Small, clean cast makes cast/fixture whitelists easy to audit by eye.
- Already used in all red tests and prototypes, so before/after comparisons are direct and apples-to-apples.
- Lek's starting pocket items: `obj_mattress_ad` (mattress ad printout), `obj_score_report` (laminated score report), `obj_stamp_keys` (stamp-drawer keys).

**Concrete demo chain bindings (tested `s0` binding, with clean label semantics):**
- `primaryObj` = `obj_brand_board` (`the brand look-book`), starts with **Kwang** (`holder1 = char_kwang`).
- `prelimObj` = `obj_usb_cable` (`the braided charging cable`), starts with **Note** (`holder2 = char_note`, a person — never furniture).
- `pocketItem` = `obj_mattress_ad` (`the mattress ad printout`), starts in **Lek's pocket**.
- `finalTarget` = `char_note` (Note) — or `ctn_039_a` (the venue container, `the out-tray counter`) if you prefer testing a container final target. Default recommendation: **keep `finalTarget = char_note`** (person-to-person closing beat, cleanest lines), and set outer label to a functional settlement that stays true for both transfer and non-transfer stances (§5.4).
- Note is both FRC and `holder2`/`finalTarget`. This overlap was exercised in our corrected simulations and completed 100%; the FRC-hand rules below handle Note holding multiple items cleanly.
- Reward object (level-only, non-persistent): `obj_b4_reward_039` — e.g. Note's personality-matched prize (`a printed signal test log showing four bars` or remittance/photo-style reward chosen to fit Note's signal-testing personality). `frcRewardName` is a single clean noun phrase with no run-on modifiers.

**Content pool and scaling invariants for the demo:**
- `L.turns` on demo level = **24 simple-action turn slots** (FRC physical action pool), covering **all 20 nonloc tags** across 24 turn slots via canonical assignment (4 tags assigned twice). Each physical slot is a distinct `(uses, target, actionKind)` combination.
- `state.tags` and `state.tagMeta` for a level running on the demo door include the **20 `tag_pn_*` tags** (never fall back to old 33 place tags — forgetting `tagMeta` is what produced raw tag IDs or 100% valve fallback in early lab runs).
- `τ = 24` (SM-2/new-card scheduling horizon unchanged), `k ≈ 8` (tag vocab pool sizes 7–8 after cleanup), `newCardsPerDay = 10`, overpressure valve condition `due > new` and `GLOBAL_QUIZ_COOLDOWN` unchanged.
- The level draws its review cards from the 154 nonloc vocab items (308 direction cards) mapped into `state.tags[tagId]`. SM-2 rating (`onRateCard`) is untouched — Beta 4 demo changes *when* a card is reviewed and *what story surrounds it*, never SM-2 scheduling math.

---

## 3. Fate of the tagging system — options, tradeoffs, and demo choice

Your question: if the triplet is fixed together, do tags vanish, does the triplet itself have a tag, or do tags still mediate? And does removing tags blow up writing volume?

### 3.1 Key insight: writing volume depends on *what the triplet is keyed by*, not on whether tags exist

Story triplets are about **a specific vocab card**, not about a level. Once triplets are shared across levels:
- Removing tags does **not** force you to write per-level story — you still look up a triplet for the card being quizzed.
- What would explode writing is keying story triplets to **(level, turn)** instead of card:
  - Per-(level, turn) bespoke writing that still adapts to any due card in that turn's tag would need `140 levels × 24 turns = 3,360` turn-scenarios per week batch, and each still cannot fit an arbitrary due card's exact wording.
  - Per-level, per-card bespoke writing = `140 × 154 = 21,560` triplets (**~65,000 lines**) — completely unnecessary.
- With **shared card-keyed triplets**, the full bank size is fixed by deck size, independent of level count `L`:
  - 154 unique nonloc vocab items → **308 direction cards** in `state.cards` (`cardId` distinguishes `-eng-thai` vs `-thai-eng`).
  - Grouped by tag as `(tagId, cardId)` pairs: **at most 310 tagged triplets** (310 card-tag slots across the 20 tags; two cards sit in two tags).
  - Total shared writing: **310 triplets ≈ 930 short lines (~3,000–3,500 words)**. One-time cost well under USD 0.10–0.30 at DeepSeek flash rates. Compare 21,560 triplets: **~70× less writing**.
  - Reused identically for 1 level, 140 levels, or 2 weeks of content (`L = 140`, `3,360` FRC turn slots).

Why key by **`card.id`** (direction-specific) rather than `vocabId` alone:
- `card.id` pins `card.front` (and `card.direction`). The anchor line in the play **is `card.front`** — exact string match between spoken anchor and quiz front, zero drift.
- In the lab we keyed bridges by `vocabId` while the runtime card direction sometimes made the anchor Thai and sometimes English. Segues written around the English anchor then landed awkwardly around the Thai surface (or vice versa), which is one direct cause of the residual `quiz_nonsequitur` flags. Keying by `card.id` eliminates that mismatch by construction.

### 3.2 The four fate options compared

| Option | How card is chosen | How triplet is found | Card-back tag chip | Effect on front-end dynamic matching | Writing (shared bank) | Verdict |
|---|---|---|---|---|---|---|
| **T0 — Discard tags for scheduling; FRC turns directly trigger vocab** | Scheduler picks globally most-overdue / Again card directly (no `turn.tag` lookup) | `tripletsByCardId[card.id]` (card's own canonical nonloc tag stored on card for chip) | Possible if tag kept as static card metadata | Loses `chooseLevelTurn`'s tag-urgency steering. When valve closed, Beta 3's tag-scoped due/Again steps (1–3) are what keep FRC serving due cards *without* opening valve; bypassing tag matching pushes more picks through out-of-tag/global fallback and weakens valve control. FRC physical action choice must also be re-invented to be independent of turn list. | Same 308–310 triplets (no savings, no increase) | Viable, but gives up working scheduling mechanics for no writing benefit |
| **T1 — Tags mediate card choice; triplet keyed by card, has no tag of its own** | Unchanged `chooseLevelTurn` + `pickLevelQuizCard(state, env, turn.tag)` | `tripletsByCardId[card.id]` from previewed card | `state.lvlQuizTag = turn.tag` — can label a loose k=8 card with a bucket name that doesn't fit that card's triplet (e.g. chip says `Inviting someone to join` on `For the adventurous`) | **100% preserved** | 308–310 triplets | Simple, but chip/triplet tag mismatch possible on loose cards or valve fallback |
| **T2 — Triplet as a whole has a tag; triplets matched to FRC turns by tag, and keyed by card inside tag (RECOMMENDED)** | Unchanged `chooseLevelTurn` + `pickLevelQuizCard(state, env, turn.tag)` | `tripletsByTag[turn.tag][card.id]` — preview card `C` first, then fetch triplet in bucket `turn.tag` with key `C.id`; anchor = `C.front` | `state.lvlQuizTag = triplet.tag` → chip on back = triplet's tag; chip can **never** disagree with triplet tag | **100% preserved** — tags still steer FRC turn choice and dynamic vocab matching; card lookup still handles due-first, Again, cooldowns, valve | **At most 310 triplets** (~930 lines) — **same count as T1** (tag is just the bucket key, zero extra lines per triplet) | **Best tradeoff for demo** |
| **T3 — Story written per tag (one generic story per tag reused for all 8 cards in tag)** | Tags choose card | One tag-level triplet stretched to cover all ~7–8 cards in tag | Matches tag | Preserved | Only 20 triplets | **Rejected** — this is what caused forced keyword bridges ("menu... not everyone would want to take it on" → `For the adventurous`). Anchor is a specific sentence; a generic tag bridge cannot bridge 8 unrelated specific sentences well. |

### 3.3 Exact runtime flow for T2 (no extra cards, no RNG divergence)

1. At FRC turn start, engine knows chosen `turn` (with `turn.tag` from 20 nonloc tags and a **non-repeating physical action slot** `actionSlot`, see §6).
2. **Pure preview**: `card = pickLevelQuizCard(state, env, turn.tag)` on current pre-quiz state. This is the exact function `onLevelCharTurnDone` calls to pick the card — in lab runs the previewed card matched the served card deterministically. Unit test asserts `preview.id === state.vocabReviewCardId` on every turn of every simulated playthrough.
3. Look up `triplet = tripletsByTag[turn.tag][card.id]`.
   - Fallback if `card` came from an **out-of-tag global fallback** (valve open): look up `card.id` across the 20 tag buckets (`triplet = findTripletByCardId(card.id)`), set `servedTripletTag = triplet.tag` instead of `turn.tag`. Valve `toast` behavior is unchanged.
4. Emit pre-quiz beats:
   - Beat 1 SD (simple physical action from `actionSlot`, idempotency-checked) + Beat 1 FRC spoken line (`lineA` tying that action to FRC's current phase goal).
   - Segue 1: `triplet.s1` spoken by `triplet.s1Who` (`frc` or specific other cast character resolved by id — never `otherChars[0]` index guessing if cast has non-Lek non-FRC members; store explicit `s1CharId`).
   - Anchor SD: plain speech SD only (`${frcName} says.`) — **no "switches to Thai"**. Anchor line = `${card.front}` spoken by `triplet.anchorSpeakerId` (default FRC).
5. `onLevelCharTurnDone` sets `lvlQuizTag = triplet.tag` and `vocabReviewCardId = card.id`. Quiz front = `card.front`, back = `card.back` (beats 4–5). Card back shows tag chip `state.tagMeta[lvlQuizTag].name`; card front shows **no tag**.
6. After rating, `onLevelRateCard` applies SM-2 and builds `lvlPhase: 'result'` with result beats:
   - Beat 6 Segue 2: `triplet.s2` spoken by `triplet.s2CharId`.
   - Beat 7 simple outcome SD computed from **actual post-`moveItems` state diff** (`getItemLocations` before vs after) + FRC outcome/reflection line consistent with those exact positions.
   - Also appends FRC goal-win beat **once** on the turn where FRC's goal condition is genuinely met (§4), or post-win beat behavior after FRC has won.

### 3.4 Fixing `fidget_vs_speech` (`holds incense packet out toward Kwang` + girlfriend's jealousy)

Tags alone do not make a physical prop fit a card's topic. T2 solves this with **two cheap mechanisms and zero per-level writing**:

1. **Gesture class on each triplet** (`gestureClass`): each of the 310 triplets also stores one of **5 generic physical-register tags** for beat 1's action, e.g.:
   - `handle_calmly` (turn over / inspect a small prop),
   - `set_down` (place prop on container / surface — never repeatedly if already there),
   - `offer_show` (hold out toward person — used for social/asking cards, NOT for raw jealousy/gossip anchors unless character is showing evidence),
   - `tuck_keep` (keep pocketing/adjusting own prop — non-relocating, no duplicate placement SD),
   - `point_indicate` (indicate prop/container while talking).
2. **Action-slot matching at turn start**: from the level's 24 non-repeating simple action slots, prefer an **unused** slot whose default gesture class is compatible with the previewed card's triplet `gestureClass`. Because `pickLevelQuizCard` preview happens *before* emitting beat 1, FRC's physical beat 1 is chosen **knowing the card**, while tags still drove which tag was up. The physical action remains one of the level's pre-defined simple actions — no bespoke per-card prose needed.
3. **Segue 1 bridge duty**: `s1` is written knowing beat 1 is a simple prop handling (`{actionSummary}` slot filled with a generic verb phrase like `setting the packet down`) AND the exact `card.front`, so `s1` performs a **spoken pivot** from what FRC just did to the anchor's content. Validator gate checks `s1` contains no prop contradiction and entails/motivates `card.front`.

---

## 4. FRC behavior after FRC wins

### 4.1 Root problem
In Beta 3, FRC goal latch is `turnIdx >= goalIdx` in script order (`controller.js:3112–3120`), not causal earning. And once FRC has achieved its objective, all remaining `turn.dialogue` lines still chase the objective as if unresolved.

### 4.2 Demo solution: two-stage goal (`pursuit` → `postWin`), instrumental vs terminal object

State fields on level state:
- `frcPhase`: `'pursuit' | 'postWin'` (default `'pursuit'`).
- `csRewardId`: id of level-only reward object (`obj_b4_reward_039`), defined **only** in `L.objects` of demo level, never in global CMS object catalog, never added to `lekKeepsakes` or cross-level carry lists.
- `lvlFrcGoalGiven` / `csFrcWon`: boolean latch set once when reward is actually created in FRC's possession.
- `lvlFrcGoalRound`: integer FRC round number when FRC won (for logbook/debug).

Causal win condition (replaces script-index `goalPassed` for demo level):
- FRC pursues `primaryObj` (takes it from `holder1` on FRC round 2 via a visible story beat with **positions computed from real `getItemLocation` before and after**, never hardcoded "from the counter" if taken from Kwang).
- FRC wins on FRC's post-beat of round `r >= 4` **only if** FRC still holds `primaryObj` (`getItemLocation(state, primaryObj) === L.frc`) and `!state.csFrcWon`.
- Because a fast Lek can take `primaryObj` before round 4, FRC's win is **contested** (in our corrected LLM-player runs FRC's win rate was 92–94% instead of a rigged ~100%). If Lek already took it, FRC does **not** teleport-win: FRC continues pursuit (and can try again on a later pursuit beat), or if Lek wins first the level ends cleanly.

On win turn (in result beats, once):
- Move reward into FRC's actual location map: `locations[csRewardId] = L.frc` and sync `lvlInventory` (`char_lek` only). If reward SD says FRC holds it or sets it beside them, location map matches (gate checks `getItemLocation` after diff).
- Set `csFrcWon: true, csFrcGoalGiven: true, lvlFrcGoalGiven: true, frcPhase: 'postWin'`.
- Emit FRC's payoff SD + payoff spoken line (`design.frcCompletesGoal.sd` / `.line`) and a **single** possession confirmation if needed. **Never** emit `"The X stays safely with Note"` on every subsequent turn (that repetition was flagged by the judge).
- Logbook FRC row flips to `[x DONE] {frcRewardShortLabel}`.

On every turn **after** win (`frcPhase === 'postWin'`):
- Beat 1 physical action: FRC uses a **post-win non-relocating gesture centered on their reward or a neutral prop**, e.g.:
  - `${frcName} looks down at ${rewardShortName} in their hands.`
  - `${frcName} turns ${rewardShortName} slightly toward the light, then sets their attention back on ${otherName}.`
  - Or normal simple non-relocating action from unused `b4ActionPool` with `uses` restricted to non-quest props (`tuck_keep` / `handle_calmly`).
  - **FRC never gives the reward away, never moves the reward off themself repeatedly, and never touches `primaryObj` as pursuer again.** If Lek takes `primaryObj` from FRC later, FRC does not try to steal it back — FRC already got what they wanted the primary object *for* (instrumental want satisfied by terminal reward).
- FRC spoken `lineA` on post-win turns comes from a **level-specific `frcPostWinLines` pool** (6–8 lines, 10–20 words each), cycling by `(round - winRound) % pool.length` (never random adjacent duplicates):
  - content with prize, mentioning what they'll do after tonight, cooperating with or reacting to Lek's remaining step.
  - **Hard content bans on `frcPostWinLines`**: must not mention chasing/taking `primaryObj` or `prelimObj`; must not say they hand the reward to Lek or anyone else; must not contain hostile suspicion clichés (`keep your hands where I can see them`, `don't touch it` unless softened and fitting); must not self-name speaker; must not invent new venues or absent people.
- Quiz triplets continue normally (Segue 1 → Anchor → Quiz → Segue 2) so review volume, τ, k, and valve behavior are completely unchanged after FRC wins.
- Lek can still win 100% legitimately after FRC wins because Link 1's target is **dynamic primary holder** = FRC. Verified in simulations: `cs_guided` and `cs_cryptic` both had **100% Lek completion** with FRC first-goal win rates of **94% and 92%**.

---

## 5. Simple actions + Call stack + Logbook UI spec

### 5.1 Simple action templates — pure `f(object, target, stance)`

No level-specific or character-specific button strings. Function signature:

```ts
simpleActionLabels(objName: string, targetName: string, targetKind: 'character' | 'container', actorName: string): [Label, Label, Label]
```
where `Label = { label: string, sdText: string, movesItem: boolean, stanceKey: 'give' | 'keep' | 'work' }` (stance keys map to existing Beta 3 `LEK_STANCES` / `give`/`keep`/`work` counters and power-up types so power-up economy is untouched).

| Button (stance index) | Target = person (`character`) | Target = container (`container`) | Item moves? |
|---|---|---|---|
| **A (0, give/put)** | `Gives {obj} to {target}` | `Puts {obj} on {target}` | Yes: item → target (person or container location id) |
| **B (1, keep/lend)** | `Lends {obj} to {target}` | `Sets {obj} on {target}` | Yes: item → target (both lend and give end with target holding it, as you specified) |
| **C (2, work)** | `Asks {target} about {obj}` | `Holds {obj} over {target}` | No: item stays with actor (`Lek`) |

Hard rules:
- Button labels are identical in template form for matching and non-matching pairs. Unit test: `templateKey(labels)` must be independent of `isRightPair`. (Labels never read `stage.item` or `stage.target`.)
- `asks` **only on persons** — enforced both in label generator (`targetKind` branch) and in validator on FRC simple outcomes. Furniture is never asked, never personified, never given human verbs (`"the shelf can wait"` style metaphors banned on outcome lines).
- Every button's SD and outcome text uses the **literal verb of the button**:
  - A person outcome: `{actor} gives {obj} to {target}...` and on success `getItemLocation(obj)` becomes `{targetId}`.
  - B person outcome: `{actor} lends {obj} to {target}` — `lend` keeps literal verb in SD; final resting location of `{obj}` is still `{targetId}` (documented in judge rubric so judge knows lend ends with recipient holding it; if you prefer zero confusion, `lend` SD can add `and sets it in {target}'s keeping` — flag for your taste check in "To review").
  - C person outcome: `{actor} asks {target} about {obj}` — `{obj}` stays with Lek; never writes `{target} pockets {obj}`.
- Outcome lines are **generated from real state diff**: compute `locBefore = getItemLocations(state)` and `locAfter`, derive human movement sentences from `diffLines(before, after)`. Never print a static `afterLine` asserting a possession that contradicts `locAfter`.
- Failure roll on the **right pair**: item stays put, explicit failure line (normal skill-roll failure — not a clue; `lvlFailCount` increments as in b3v3).
- Failed roll on a **wrong pair**: **for Beta 4 demo we change this rule to smart clue tiers directly** (see below). Justification from our measurement: in Beta 3's b3v3 rule (wrong pair gives clue only on passed roll), a smart inference player averaged **19.31 failed rolls with zero clues out of 26.65 moves** and completed only **25%** of runs within 30 moves; changing *only* the clue rule on identical Beta 3 stages raised completion to **75%** and cut mean moves to **20.33**. Under Beta 4 call stack with smart clues, mean moves drop to **8.1–9.0** with **100%** completion.

### 5.2 Smart clue tiers (wrong-item vs wrong-target, never wrong speaker)

When Lek picks a **wrong pair** (`chosenItem !== dynItem || chosenScene !== dynTarget`), do **not** burn a blind skill roll that yields zero information. Return a clue immediately, chosen by **which component was wrong**, never by `lvlStageAttempts` parity:

- `chosenItem !== dynItem` (**wrong item** → item clue): spoken response names or functionally describes the *needed item* for the current link, e.g. `Note shakes her head. "${holder2ClueItem}"` (where `holder2ClueItem` describes function — "something flat, printed, with a price on it" — and only a later repeat probe offers the sharper pocket hint). Clue gate: named/required item in clue must correspond to `dynItem` for that link (not a different stage's item).
- `chosenItem === dynItem && chosenScene !== dynTarget` (**right item, wrong target** → target clue): explicitly identifies the **correct current target** (`dynTargetName`), computed dynamically at that moment. Example spoken line for person target:
  - `${speakerName} points at ${dynTargetName}. "Try ${dynItemName} with ${dynTargetName} — not with me."` (if speaker is `chosenScene`) or `"Take ${dynItemName} to ${dynTargetName}, not ${tgtName}."`
- Speaker of a clue line must be a **person in cast** (`cms.characters[spk]`), never a container, and never speak their own name. If `chosenScene` is a container, speaker falls back to FRC or stage guide character — never `"the out-tray counter says..."`.
- **Forbidden debug punctuation in spoken text**: never interpolate `${objName} + ${tgtName}` — in v2 lab that produced the verbatim bad line `Kwang: No, the brand look-book + Kwang won't do it...`. Validator regex bans ` + `, `->`, `==`, raw ids (`obj_`, `ctn_`, `char_`, `tag_`), and `won't do it` mechanical templates in spoken lines. Natural conversational prose only.

### 5.3 Backwards clues and call-stack progression

Links (3 nested stages, fixed depth and dependency order; `(object, target)` bindings come from level's randomized chain spec):

- **Link 0 (innermost step — get preliminary tool):**
  - Solution pair: `(pocketItem, holder2)` where `holder2` is a **person**.
  - Effect: `prelimObj` moves from `holder2` to Lek (`locations[prelimObj] = 'char_lek'`). On stances A/B, `pocketItem` also moves to `holder2` (`movesItem === true`); on stance C, `pocketItem` stays with Lek.
  - Outcome line chosen from `link0Transfer` vs `link0Converse` accordingly and **verified against real diff** (must mention `prelimObj` ending up with Lek, and `pocketItem` location matching diff).
- **Link 1 (middle sub-goal — use preliminary tool on primary's current holder):**
  - Solution item: `prelimObj` (now in Lek's pocket).
  - Solution target: **`dynTarget = getItemLocation(state, primaryObj)` at Lek's move time** — dynamic primary-holder targeting. If primary is with Kwang, target Kwang; if FRC Note took primary, target Note; if primary sits on a container, target that container.
  - Effect: `primaryObj` moves to Lek on **all stances** (`locations[primaryObj] = 'char_lek'` — because labels say Lek obtains it). On stances A/B, `prelimObj` moves to `curPrimHolder`; on stance C, `prelimObj` stays with Lek. Outcome variants `link1TransferFromHolder1` / `link1TransferFromFrc` / `link1ConverseFromHolder1` / `link1ConverseFromFrc` selected by **both** `movesItem` and whether `curPrimHolder === L.frc` (so FRC never narrates a trade with themselves in third person as if another person held it).
- **Link 2 (outer goal — original objective action):**
  - Solution pair: `(primaryObj, finalTarget)`.
  - Effect: on stances A/B `primaryObj` moves to `finalTarget`; on stance C `primaryObj` stays with Lek. Then run Beta 3's existing `completeCurrentStage` power-up award logic (most-used stance power-up + `drawPowerUpCount`) and transition via `lvlQuestStage = 3` → `onLevelResultDone` → `finale` → `won`.
  - Phase penalty: `phase_penalty = -1` when `stageIdx >= 1` (active on Links 1 and 2, per your design that penalty turns on once preliminary step is done), `0` on Link 0. Penalty-object `-1` (`container_penalty`) from `beta2ActionInfo` continues to apply; `difficulties` still computed from real `beta2ActionInfo` with stance modifiers.

**Backwards clue gates (only reveal logbook nodes — never block a guessed solution):**
- `csRevMid` (sub-goal visibility): starts `false`. Set `true` when Lek makes a non-solution attempt targeting `primHolder` (current holder of `primaryObj`) on Link 0 — the blocker refuses and says what they need + where that preliminary thing is:
  - `${blockPrimaryClue} ${holder2Name} is holding ${prelimName} — see what they'll trade for it.` (spoken naturally, checked against speaker self-name ban; if speaker **is** `holder2Name` — possible if Note took primary — use non-self-naming route wording: `"I don't part with it without a real charge in hand. Keep checking what's on offer in the shop."` — generator writes two speaker-specific variants or validator rejects self-name, never naive string replace).
- `csRevInner` (inner-step visibility): starts `false`. Set `true` when Lek makes a non-solution attempt targeting `holder2` with wrong item on Link 0 (sets `csRevMid = true` too if it wasn't already). Reveals `holder2ClueItem` (functional description of what `holder2` wants, which matches `pocketItem`'s description).
- **Auto-reveal on clear invariant**: if a player infers early and guesses `(pocketItem, holder2)` on move 1 (no clue needed — **this must always be allowed**), clearing Link 0 sets `lvlQuestStage = 1` and logbook **auto-reveals and ticks inner step** (and reveals parent sub-goal label as open or done as appropriate) so the logbook never displays a completed task as hidden. In our lab view logic, `stg > 0` revealed inner and ticked it while leaving mid visible as `[ ]` — for demo, clearing Link 0 sets `csRevMid = true, csRevInner = true` so parent label is readable (`[ ] {midLabel}` above `[x DONE] {innerLabel}`), making inside-out nesting visually explicit and coherent.

### 5.4 Cryptic [functional] labels — label↔effect alignment

Labels describe **outcomes that actually happen in state**, in functional language (cryptic) rather than handing over raw answers:

- **Outer label (visible from start)** — functional settlement at `finalTarget`, true for all 3 stances (never claims item changes owner on stance C):
  - Example: `Settle how the brand look-book is put to use with Note`.
- **Middle sub-goal label (revealed by `csRevMid`, or auto-revealed on Link 0 clear)** — functional demand of whoever currently holds primary, no exact preliminary item name required in cryptic mode:
  - Cryptic style: `Win over whoever holds the look-book right now (needs what keeps a charge)` — dynamic holder reference handled in View or label refresh so if Note takes look-book from Kwang the sub-goal row updates or uses holder-neutral wording `"Get past the look-book's current holder"` (holder-neutral functional wording is cleanest — never goes stale when FRC steals primary).
- **Inner step label (revealed by `csRevInner` or auto-revealed on Link 0 clear)** — states **acquiring `prelimObj`**, NOT the pocket item (in v2 lab, label `Find what in Lek's pocket can loosen Note's grip` got marked DONE while item came from Note's bag — judge flagged it, rightly):
  - Cryptic functional style: `Secure what can restore a phone charge from ${holder2Name}` — describes functional goal of Link 0 and is **literally true** because `locations[prelimObj] = 'char_lek'` on Link 0 clear.
  - The pocket item (`mattress ad printout`) is named only in the **item clue text**, never as the completion condition label.

### 5.5 Inside-out nested logbook UI

Data on state: reuse `lvlQuestStage` (`0,1,2,3`) plus `csRevMid`, `csRevInner`. Derive view model (pure selector `getB4LogbookRows(state, L, design)`):

```
[ ] Settle how the brand look-book is put to use with Note          (outer — visible from start)
    [ ] Get past the look-book's current holder                    (mid — shown as dim "???" or hidden until csRevMid)
        [x DONE] Secure what can restore a phone charge from Note  (inner — ticks FIRST)
```

Rules:
- Three rows total, indented by depth (`pl-0`, `pl-4`, `pl-8`), with expand/collapse chevron optional (default expanded once revealed).
- Tick order is strictly **inside-out**: inner row ticks at `lvlQuestStage >= 1`, mid row at `lvlQuestStage >= 2`, outer row at `lvlQuestStage >= 3`.
- Hidden rows show a small dim placeholder row `↳ (undiscovered step)` rather than naming contents (keeps visual nesting legible so player understands a hidden layer exists — call this out as a UX choice in To review; alternative is fully hiding unrevealed rows).
- FRC goal row sits in a separate small footer section of logbook: `Note's own goal: {frcGoalShort}` → `[x DONE] Won: ${rewardShortName}` when `csFrcWon` (and stays done even if Lek later takes primary — reward isn't primary).
- Clue history (`lvlQuestClues`) shown under a collapsible "Clues" section as today; entries added only from real clue lines above.

### 5.6 Personality-matched, non-persistent FRC reward

- Reward noun phrase chosen to fit character personality and existing `frcGoal` flavor (Note → signal/line proof log or remittance-style small cash envelope for Ko Naing, printed photographs for Kwang — for Note in demo `a printed signal test log showing four bars` or better natural short phrase `a four-bar signal test printout`).
- Validator checks reward name: ≤ 6 words (prevents run-on names like `"a printed signal test log showing four bars"` repeating 20 times — shorten to `the four-bar test printout` after first introduction via `rewardShortName`).
- Created mid-level into FRC's possession, shown in FRC's `visiblyHolding` badges on UI because FRC container row reads `getItemLocations` — so reward **appears visibly in FRC's inventory tiles** on win. Nice free UI integration.
- Non-persistence: reward is in `L.objects` only for `lvl_039` demo instance and excluded from `computeInitialItemLocations` / cross-level carry and from `lekKeepsakes`. Unit test: finish level with FRC holding reward → start another level (or replay) → reward absent from Lek's pockets and other levels' inventories; `lekPowerUps` / keepsakes unchanged.

---

## 6. "Again" ratings, physical repeats, and overpressure valve

### 6.1 Measured answer: what if FRC actions simply cannot repeat?

We ran the real controller SM-2 (`onRateCard` + `onLevelRateCard` + `pickLevelQuizCard` + `onLevelCharTurnDone`) over 70 levels, 14 FRC rounds per level, 4 seeds each (280 runs per cell), at `pAgain ∈ {0.05, 0.15, 0.25, 0.40}` (rating quality `2` vs `4`), comparing:
- **R0**: b3v4 repeat allowed (`chooseLevelTurn`).
- **R1 / R1_strict**: no physical turn repeats (unused turn pool until exhausted; at ≤14 rounds identical to strict never-repeat).
- **R2**: repeat allowed **only for tags with Again-queue cards** (`pickDirectDueCardForTag(...).againRank >= 0`), else unused pool.

Full data saved at `/mnt/agents/work/b4/results/again_valve_sim.json`.

**Regime A — calm low backlog at level start (`due = 8 < new = 10`, valve closed initially), existing 33 tags** (14 FRC rounds per level):

| `p(Again)` | Strategy | Levels with ≥1 valve toast | Levels with ≥2 valve toasts | Mean valve toasts / level | Mean leftover Again-queue cards at level end | Mean repeated physical turns |
|---|---|---|---|---|---|---|
| 0.05 | R0 (b3v4) | 8.9% | 3.6% | 0.14 | 0.07 | 1.05 |
| 0.05 | R1 no-repeat | 25.7% | 9.3% | 0.37 | 0.39 | 0 |
| 0.05 | R2 Again-only repeat | 18.6% | 5.4% | 0.25 | 0.07 | 0.44 |
| **0.15** | **R0 (b3v4)** | **5.7%** | **1.8%** | **0.08** | **0.17** | **1.93** |
| **0.15** | **R1 no-repeat** | **33.2%** | **11.4%** | **0.51** | **1.07** | **0** |
| **0.15** | **R2 Again-only repeat** | **10.0%** | **2.5%** | **0.13** | **0.17** | **1.25** |
| 0.25 | R0 / R1 / R2 | 2.9% / 42.9% / 5.0% | 0.7% / 15.0% / 0.7% | 0.04 / 0.67 / 0.06 | 0.28 / 1.80 / 0.28 | 2.85 / 0 / 2.25 |
| 0.40 | R0 / R1 / R2 | 1.1% / 55.7% / 1.8% | 0.4% / 32.1% / 0.4% | 0.02 / 1.07 / 0.03 | 0.44 / 2.99 / 0.44 | 4.58 / 0 / 3.90 |

Exact per-cell JSON values are in `/mnt/agents/work/b4/results/again_valve_sim.json`.

**Regime B — morning backlog spike (`due = 45 > new = 10`, valve open from start):**
- Valve toasts were **0%** on all strategies and all Again rates. Why: the valve condition is only checked in `pickLevelQuizCard`'s fallback steps; steps 1–3 direct-due cards inside the turn's tag bypass valve. With 45 due cards spread across tags, almost every turn finds direct-due work inside its tag before reaching the fallback. Strict no-repeat still left **more Again cards unreviewed at level end** (e.g. at `p=0.15`, ~1.23 left in `againQueue` under R1 vs ~0.19 under R0).

**Mechanism (why banning repeats makes the valve *more* likely, not less):**
- Rating "Again" pushes cards into `againQueue` and `failedToday`, which increases `due` relative to `new` (`due = againQueue + due-reviewed`). The valve opens when `due > new`.
- Repeating a turn/tag is *how Beta 3 immediately re-serves an Again card* (via `pickDirectDueCardForTag`, which bypasses `againDelayCounter` and bypasses the valve). If physical actions cannot repeat, you starve those Again cards of turns — they sit in `againQueue` unreviewed (1.07–1.80 leftovers vs 0.17), keeping `due` high across subsequent turns and pushing fallback picks into the valve check.
- So strict physical no-repeat trades a small repeat implausibility for **more valve interruptions and worse Again debt**.

### 6.2 Demo solution: decouple TAG revisits from PHYSICAL action non-repetition

Banning physical repetition entirely is unnecessary because **quiz scheduling reads only `turn.tag`**. We can combine:
1. **Tag choice (R2 rule)**: on each FRC turn:
   - Compute `againTags` = tags in demo's 20 nonloc tags where `pickDirectDueCardForTag(state, env, tag)` returns a card with `againRank >= 0` (an Again-queue card that tag would serve now).
   - If `againTags.length > 0`: choose tag from `againTags` using existing `chooseFromPool` tag-urgency weighting.
   - Else: choose from **unused tags** (tags not yet used by an FRC turn this level); if all 20 used (only possible beyond 20 FRC rounds), choose from all 20 with `chooseFromPool`.
   - Since quiz picking, `onRateCard`, and valve checks see the exact same tag sequence distribution as R2, **R2's valve and Again-clearing numbers apply**: at `pAgain = 0.15` on 20 nonloc tags, valve≥1 ≈ **1.8%**, valve≥2 = **0%**, leftover Again = **0.11** (identical to R0 b3v4), while physical repeats drop **below** R2's 1.65 to **0**.
2. **Physical action choice (strict no-repeat)**:
   - Independently pick an **unused physical action slot** from `L.b4ActionPool` (24 distinct simple actions — distinct `(uses, target, actionKind)` or non-relocating gesture class), filtered by `lvlB4UsedActionIds` and by triplet `gestureClass` compatibility (§3.4).
   - Compose runtime virtual turn `{...chosenActionSlot, tag: chosenTag, id: `${chosenActionSlot.id}__${chosenTag}__${round}`}`.
   - Therefore FRC's physical action **never repeats within a level** even when a tag is revisited to clear an Again card.
3. **Non-relocating & idempotent physical action guardrails** (eliminate remaining physical absurdities):
   - FRC routine `uses` pool excludes **all quest objects** (`primaryObj`, `prelimObj`, and any item currently in Lek's pocket) and excludes penalty objects from random moves unless intended. FRC never moves Lek's stage items behind Lek's back (v7 card-driven action test showed moving `stamp-drawer keys` caused a 36-move lockout).
   - Before emitting `FRC puts X on C` SD, check `getItemLocation(state, X) !== C`: if `X` is already on `C`, **do not place it again** — swap action slot to an unused one or use non-relocating gesture (`turns X in their hand`, `taps X once`). This kills the judge-flagged `"incense packet set down four times"` bug and keeps prose and `moveItems` diffs consistent.
   - On person targets, FRC's non-relocating `uses` stays in FRC's hand (`moveItems` to FRC or `{}` matching text) — never ping-pongs the same prop back and forth to Lek.
   - On Again-driven card repeat (same `card.id` reviewed twice in one level): triplet lookup can support an optional second `s1/s2` variant per triplet (`variants: [...]`, chosen by `timesServedForCard` index) so a repeated card also gets fresh bridge prose. For demo v1, 1 triplet per `(tag, card.id)` is required; adding a 2nd variant for the ~154 core cards is an optional cheap extension (+~462 lines, <USD 0.05).

---

## 7. Chips → tiles UI change (no gameplay change)

Current code facts (`src/view/View.tsx`, branch `app` at b3v4 = commit `a2751d4`):
- Object chip component is `B2Badge` (`View.tsx:1044–1077`): inline `<span>` with `pl-0.5 pr-1.5 py-0.5 text-[10px]`, thumbnail `w-5 h-5`, truncated name `max-w-[7rem] truncate`, and single red `−1` / green `+N` circle.
- Rendered in two places:
  1. Inside `B2ContainerRow` (`View.tsx:1107–1112`, inside `<div className="flex flex-wrap gap-1 mt-1.5">`) for each object a character/container visibly holds (`selectable={false}`).
  2. Lek's pinned footer (`View.tsx:1156–1158`) for Lek's pocket objects (`selectable selected={move.selectedItem === o.id} ...`), with power-ups rendered separately (Beta 3 rule: power-ups shown in footer grayed out / non-interactive — untouched).
- Tag chip on flashcard is a different element (`View.tsx:359–361`), untouched.

Exact tile change (CSS/markup inside `B2Badge` + wrapper layout class only):
- `B2Badge` outer element keeps `<span {...lp}>` and **all existing attributes verbatim**: `data-object-id={o.id}`, `data-location={o.location || ''}`, `data-selected={isSelected ? 'true' : 'false'}`, `data-frc-highlight={highlighted ? 'true' : 'false'}`, `title`, `onTap`/long-press handlers from `useLongPress`, `disabled` opacity behavior, `tone` color logic (selected dark fill, FRC highlight indigo, penalty red border).
- Layout classes change from inline chip to tile:
  - Outer: `inline-flex flex-col items-center justify-start gap-1 rounded-lg border p-1.5 w-[84px] min-h-[84px] text-[10px] leading-tight text-center transition-all` (or `w-20` / `w-22` — final size checked on mobile viewport 360px wide: 4 tiles of ~80px + gaps fit comfortably).
  - Thumbnail: `w-10 h-10 rounded-md object-cover` (up from `w-5 h-5` so picture is recognizable on a tile), fallback icon placeholder block when no picture so tiles stay uniform size.
  - Name: `w-full line-clamp-2 break-words` (instead of single-line `truncate` so full names like `laminated score report` are readable without opening inspect — long-press inspect still works).
  - Penalty/bonus circle: positioned top-right corner of tile (`absolute -top-1 -right-1` with outer `relative`), keeping exactly one badge and same `title` tooltip text.
- Wrapper containers:
  - `B2ContainerRow` object row wrapper: `flex flex-wrap gap-1.5 mt-2` (gap 1.5 instead of 1).
  - Lek footer object wrapper: same `flex flex-wrap gap-1.5` (verify existing footer wrapper class around `View.tsx:1150–1160` and align gap).
- **What does NOT change**: object IDs, `getItemLocations` / selection controller handlers, `onSelectInventoryCard` / `onSelectSceneCard`, target highlighting, long-press inspect (`onInspectObject`), penalty math, power-up logic, turn phases, or any test hooks. Existing DOM-based tests selecting `[data-object-id="..."]` continue to pass unchanged; visual regression snapshots updated intentionally.

---

## 8. Hard validator gates — ALL mandatory (build-blocking)

Generator prompts alone failed repeatedly in our lab (model still wrote self-name third person, stale container names, reward location mismatch). Every gate below runs in **two places**:
1. In `tools/validate-b4-content.mjs` (CI + pre-build content check; exits non-zero on failure) and in generator loop (`gen` → `validate` → targeted repair prompt listing exact failed gate and offending sentence → regenerate only failed item, max 3 attempts, then hard fail).
2. Runtime defensive checks in engine for state-derived facts (positions, speaker IDs) so text can never diverge from state even on cached content.

All gates below are **hard gates** — demo content cannot ship with any violation.

### 8.1 Speaker, identity, and cast gates
1. **Speaker self-name ban**: speaker's own display name (case-insensitive, whole word, including possessive `Name's`) must **not** appear inside `speaker`'s own spoken line (`line`, `s1`, `anchor` speech if character-voiced, `s2`, outcome reflection, clue line, intro dialogue). Also ban third-person self-reference patterns like `"near Bank"` / `"beside Note"` when `Bank`/`Note` is speaker and not preceded by reflexive possessive — simplest rule is total self-name ban in own spoken line. (Stage directions may name speaker once as actor, but ban `"Bank ... near Bank"` duplicate actor/spatial complement in same SD.)
2. **Cast whitelist**: every character mentioned in any line or SD must belong to demo level's allowed cast set (`{Lek, Note, Kwang}` — speaker + addressees + people explicitly present). Bans absent relatives (`Mae`, `relatives`), invented bystanders (`the man in the yellow vest`, `the monk`, `nurse`), and crowd collectives (`the whole soi lean in`) unless venue whitelist explicitly includes a crowd (demo whitelist: **none**).
3. **Speaker type whitelist**: spoken lines (`speaker != null`) must have `speaker` in `L.cast` (or `'char_lek'`). **Containers can never be `speaker` of a spoken line.** SDs about containers must use plain inanimate verbs.
4. **Speaker↔position consistency**: if spoken line addresses someone by name (`"Kwang, ..."`), that character must be present in `L.cast` and not the speaker. Pronoun antecedent check: third-person pronoun (`he/him`, `she/her`, `him`, `her`) in anchor/segue must have a plausible named antecedent in `s1` or visible scene (catches v2's `I overheard him say that` with no `him` antecedent).
5. **Pronoun gender rules**: Note, Bank, Ko Naing, Lek → `he/him/his`; Kwang, Je Fah, Mae Tim → `she/her/hers` — checked in SDs referring to that character (never `their bag` for Note if `their` acceptable as singular they? Project rule in b3v4 used gendered pronouns — enforce configured `pronounMap` for all named characters).

### 8.2 Venue, fixture, and place gates
6. **Venue fixture whitelist**: build `venueFixtures[L.location]` — allowed fixture nouns for copy shop (e.g. `copying glass`, `copier`, `counter`, `out-tray counter`, `paper`, `stapler`, `toner`, `shelf`, `window`, `chair`, `bag`, `shop`). Reject non-whitelisted venue scenes/fixtures in all lines/SDs: `clinic`, `nurse`, `laundromat`, `washing machine`, `wat`, `temple`, `monk`, `offering table`, `living room`, `relative`, `soi crowd`, `food cart`, `som tam` mortar, `camp` barracks, etc. (Maintain explicit `FOREIGN_VENUE_TERMS` blocklist in validator + `venueFixtureWhitelist` allowlist per venue.)
7. **Current-level container-name whitelist**: every container reference in SDs, `lineA`, outcome templates, clues, and intro must be in `currentContainerNames(L)` = set of demo level's `L.containers[].name` (cleaned canonical names, plus possessive form if needed). Bans stale names like `cart's side table` (appears in 18 non-somtam levels in b2v18 content) or `the counter tray` vs `the out-tray counter` synonym drift — pick **one exact canonical name per container id** and use it everywhere.
8. **No `asks <container>` / furniture personification**: any `asks` verb with an object other than a person target fails. Container targets can only use `puts on`, `sets on`, `holds ... over`, `taps`, `places on`. Also ban personifying metaphors of objects/containers having intentions or waiting (`the shelf can wait`, `the counter demands`).
9. **Locale language gate**: non-quiz story lines/SDs/labels are English except the **anchor Thai line itself** (and quiz front/back Thai). Ban stray non-English/non-Thai words (specifically caught `giáo trình` — Vietnamese — in v2 `introLek` and finale). Regex allowlist script blocks: Latin basic + standard Thai Unicode block on anchor line only.

### 8.3 Position, movement, and outcome consistency gates
10. **Position-consistency check against `getItemLocation`**: run scripted validator playthroughs that execute beat 1 and outcome logic and assert every position claim in SD/outcome matches actual `getItemLocations` before/after:
    - Beat-1 SD `puts X on Y` ⇒ post-beat-1 `getItemLocation(state, X) === Y` and pre-beat-1 location was not already `Y` (no duplicate placement).
    - Beat-1 SD `holds X out toward P` ⇒ `X` stays with FRC (or pre-position of X == FRC and post-position == FRC).
    - `frcTakesPrimary.sd` is **generated from real `fromLoc` and `toLoc`**: if primary was with Kwang, SD must say `takes the brand look-book from Kwang` — never hardcoded `"from the counter"` (v2 lab bug). Runtime derives `{fromName}` from `locBefore[primaryObj]` directly.
    - Reward payoff SD position == `getItemLocation(state, csRewardId)` after win patch (v2 lab said `sets a ... log down on the counter` while state put reward at `char_note` — gate fails any mismatch).
11. **Ban FRC `moveItems` on quest items in routine turns**: static check of `turnResultEffects` / `turn.moveItems` for all 24 routine `b4ActionPool` slots — `primaryObj`, `prelimObj`, `pocketItem` (and any current Lek pocket item) must not appear in routine `moveItems` keys. Only explicit scripted `frcTakesPrimary` beat and Link outcomes move quest items. Reward `csRewardId` never appears in `moveItems` after win (never given away, never relocated by routine slots).
12. **Clue-condition ↔ outcome alignment**: for each link, item clue's named or functionally specified item must match `dynItem` (`pocketItem` for Link 0, `prelimObj` for Link 1, `primaryObj` for Link 2); target clue's named target must match `dynTarget` (evaluated dynamically — target clue text generated at runtime from `dynTargetName`, never from static `holder1` when FRC holds primary). Simulated proof: applying a matching solution pair produces state satisfying clue's demand on **all stances** (Link 0 clue demands getting `prelimObj` → `prelimObj` in Lek's pocket on A, B, and C; Link 1 clue demands `primaryObj` → in Lek's pocket on A, B, and C).
13. **Label ↔ effect alignment**: Link 0 label asserts only `prelimObj` acquisition (true on all stances); Link 1 label asserts getting past current holder / obtaining `primaryObj` (true on all stances, uses holder-neutral phrasing so FRC theft never stales label); outer label asserts functional settlement, never `primaryObj` owner transfer on stance C. All three `link*Transfer` and `link*Converse` outcome strings validated against simulated `locAfter` (who holds `pocketItem`, `prelimObj`, `primaryObj` after outcome) and contain no raw `+`, IDs, or speaker self-name.

### 8.4 Triplet / bridge / quiz semantic gates
14. **Exact triplet key & tag match**: for every `(tagId, cardId)` in nonloc tag pools (310 pairs), `tripletsByTag[tagId][cardId]` exists, and every card's anchor line is `card.front` verbatim (cleaned of surrounding quotes only). Runtime assertion `turn.tag` resolves to triplet whose `.tag === turn.tag` (or documented valve-fallback triplet tag), and `state.lvlQuizTag === triplet.tag`.
15. **`s1 → anchor` entailment & non-spoiling check (cheap LLM check + programmatic rules)**:
    - LLM binary check per triplet (~310 calls total, <USD 0.05): does `s1` (together with beat-1 physical action summary) naturally motivate or lead into `anchor` (`card.front`) without being a non sequitur and **without stating `anchor`'s proposition first**?
    - Ban farewells/time-jumps (`good night`, `let's call it a night`, `heading home`, `see you tomorrow`, `I'm off now`) anywhere in `s1`/`s2` (breaks continuous scene time — caught in earlier lab rounds).
    - Ban `s1` pre-stating anchor's news/answer: caught in v2 where Kwang's `s1` already stated the broken-counter rumor and Note's anchor then said `I overheard him say that`. Rule prompt: "`s1` opens a topic or asks a question that makes the anchor a natural response; `s1` never itself states the anchor's specific claim, and `s2` reacts to the anchor naturally without repeating it verbatim."
    - `s2` coherence check: `s2` must not contradict beat-7 outcome (since `s2` is spoken **after** rating and **before/with** outcome — place `s2` reacting to the card conversation only, not claiming an item location, so `s2` never collides with outcome SD; add gate: `s2` contains no item-placement claim).
16. **Triplet `gestureClass` compatibility**: every triplet's `gestureClass` in enum of 5 values; each of the 20 tags has enough level action slots across compatible gesture classes that `chooseB4DemoTurn` can always find an unused compatible action slot for 24 rounds (pre-check on demo level's 24 action pool; if insufficient for any gesture class, adjust action pool distribution before generation).

### 8.5 Intro, goal, and FRC post-win content gates
17. **Opening goals stated clearly & non-colliding**: `introLek` states Lek's outer goal referencing `primaryObj` and `finalTarget` (functional wording); `introFrc` states FRC's own want referencing `primaryObj` as FRC's means and consistent with reward. Each 1–2 short sentences (≤45 words each). No semicolon keyword collages, no imported motifs not present in chain spec or venue (in v2 `introFrc` jammed together `look-book`, `four bars meter`, and `bent stapler` — banned by gate: `introFrc` may mention only `primaryObj` and FRC's pursuit angle, not unrelated props like stapler; reward revealed at payoff or hinted only if consistent).
18. **Outer-goal / converse non-contradiction**: tested programmatically by running Link 2 with stances 0, 1, 2 and checking outer label remains factually true at `lvlQuestStage === 3` in all 3 end states.
19. **Post-win line pool gates**: 6–8 lines per level, 10–20 words each, first person; no `primaryObj` name or `prelimObj` name or synonyms of chasing them; no giving away reward (`here, you take`, `keep it`, `yours now`); no speaker self-name; no venue jump; `rewardShortName` (if mentioned) must match reward phrase.
20. **Debug-tag separation gate**: unit test verifies rendered card front in UI contains **no** tag chip (`showingAnswer === false` → chip not rendered), card back contains tag chip, `debugText` transcript contains `tag chip:` on card-back line only, and `judgeText` contains neither `tag chip:` nor `[Debug internals`.

---

## 9. Exact file-by-file change plan

All changes gated behind a demo check so Beta 2 and Beta 3 doors behave identically (`isB4DemoLevel(state)` = `state.levelId === 'lvl_039' && state.b4Demo === true` — set `b4Demo` on level state when started through Beta 4 demo door; unit tests run both with and without `b4Demo` to prove Beta 3 isolation).

| File | Planned changes |
|---|---|
| `src/controller/controller.js` | 1. Pure helpers: `simpleActionLabels` / `simpleActionMovesItem` (pure `f(objName, targetName, targetKind, stance)`); `getB4LogbookRows(state, L)`; `getB4TripletForCard(state, tagId, card)`; `getB4DynTarget(state, stageIdx)` (dynamic `getItemLocation(primaryObj)` on Link 1). <br> 2. `chooseB4DemoTurn(state, env)` + wire into `takeLevelTurn` / `chooseLevelTurn` entry when `isB4DemoLevel`: R2 tag selection + strict unused `b4ActionPool` slot selection + `lvlB4UsedActionIds` + `gestureClass` compatibility from previewed card. <br> 3. Turn pre-beats builder `buildB4FrcPreBeats(state, env, turn)` called at turn entry (when entering `charTurn` in `onLevelNextLine` / `onLevelResultDone` after Lek result): pure `pickLevelQuizCard` preview, idempotent beat-1 SD, `lineA`, `s1` + speaker, plain anchor SD + `card.front`; stores `state.lvlB4PreBeats` and `state.lvlB4ServedTripletTag` and `state.lvlB4PreviewCardId` in state so `charTurn` and `onLevelCharTurnDone` use exact same card/triplet. Also handles `frcTakesPrimary` beat on FRC round 2 using real before/after holder names and mutating `lvlItemLocations` consistently. <br> 4. `onLevelCharTurnDone`: for demo level use `card` matching `lvlB4PreviewCardId` (verify `pickLevelQuizCard` equality; assert in dev), set `lvlQuizTag = state.lvlB4ServedTripletTag` (so `currentActTag` on back = triplet tag), transition to `quiz` as today. <br> 5. `onLevelRateCard` (non-beta2 branch): apply existing SM-2 via `Handlers.onRateCard`, then for demo level apply simple FRC outcome via pure location diff + `moveItems` consistent with beat-1 class (no quest items), set `lvlResult` with `b4Beats` array = `[Segue 2 line, Beat-7 outcome SD (from real diff), FRC outcome reflection line]` and append FRC goal payoff beats **once** if causal win condition met (`r >= 4`, FRC holds primary, `!csFrcWon`). Set `frcPhase: 'postWin'` and `csFrcWon` when won. Increment `lvlFrcCsRounds` on FRC turns. Keep `lvlQuizTag: null` on rating completion as today. <br> 6. `getLevelChoices(state, scene, item)`: for demo level return 3 simple-action buttons from `simpleActionLabels` (same option shape View expects — inspect `getLevelChoices` return fields `{index, label, chanceText, ...}` and keep `chance` display computed from real `beta2ActionInfo` difficulty + phase penalty so chances are honest). <br> 7. `onLevelChooseAction`: for demo level branch to `b4ChooseSimpleAction(state, env, choiceIndex, usePowerUp)`: wrong pair → smart clue tier (always clue, person speaker, target clue computed from dynamic `dynTarget`); right pair → real skill roll (`NSD = 0.6745`, `beta2ActionInfo` difficulties with phase penalty override `stageIdx >= 1 ? -1 : 0` and `usePowerUp` −1 if used), fail → explicit right-pair fail text; pass → Link 0/1/2 effects (`syncLoc` equivalent updating `lvlItemLocations` and `lvlInventory`), real state-diff outcome text from `link*Transfer`/`link*Converse` chosen by `movesItem` & FRC-holder, set `csRevMid`/`csRevInner` appropriately on clear, increment `lvlQuestStage`, on Link 2 award power-up via same logic as `completeCurrentStage` (reuse `completeCurrentStage` if compatible with dynamic stage target — check its `info.match` assumptions; safer to award via shared helper extracted from `completeCurrentStage`). <br> 8. `lvlItemLocations` update helper: whenever locations patched, recompute `lvlInventory = Object.keys(locations).filter(k => locations[k] === 'char_lek')` and update character inventories if stored redundantly (check how `getItemLocations` reads state — single source of truth `lvlItemLocations` or `charInventory`; use existing engine helper pattern so tiles update immediately). <br> 9. `currentActTag` at `1066`: already reads `state.lvlQuizTag` — no change needed beyond setting `lvlQuizTag` to triplet tag. |
| `src/view/View.tsx` | 1. **Tag chip**: untouched (`View.tsx:359–361` — back only). <br> 2. **`charTurn` beat rendering**: where `charTurn` renders `turn.stage_directions` / `turn.dialogue`, when `state.lvlB4PreBeats?.length` render ordered beats `{kind:'sd', text}` as italic paragraph and `{kind:'line', speaker, text}` with character speaker label (same typography as existing story lines). Non-demo levels unchanged. <br> 3. **Result beat rendering**: where `lvlResult` shown in result phase, when `lvlResult.b4Beats` render ordered beats (Segue 2 spoken line → outcome SD italic → outcome line) instead of single `lvlResult.line` blob; `lvlResult.line` still populated with fallback summary string. <br> 4. **Inside-out nested logbook UI**: replace demo logbook block with 3 indented rows from `getB4LogbookRows` (outer `pl-0`, mid `pl-4`, inner `pl-8`), `[x DONE]` / green check on completed inside-out ticks, hidden label display `???` (or `(undiscovered step)`), plus FRC goal status row and existing clues collapsible. Gate by demo flag so Beta 3 logbook UI unchanged. <br> 5. **Object chips → tiles**: restyle `B2Badge` (`1044–1077`) and `B2ContainerRow` gap wrapper (`1108`) and footer object wrapper (~`1155`) as specified in §7. Keep all props, `useLongPress`, `data-*` attributes, and power-up footer elements unchanged. |
| `src/types` (or state typedef files) | Add optional fields on level state / `lvlResult` (`b4Demo`, `lvlB4PreBeats`, `lvlB4PostBeats`, `lvlB4UsedActionIds`, `lvlB4ServedTripletTag`, `csRevMid`, `csRevInner`, `csFrcWon`, `csRewardId`, `frcPhase`, `csWrongThisStage`) and optional `b4` content fields on level JSON (`triplets` ref or embedded, `b4Chain`, `b4ActionPool`, `frcPostWinLines`, `frcRewardName`, `b4Labels`). Keep fields optional so all existing levels compile unchanged. |
| Content file for demo level | `src/data` level JSON for `lvl_039` (or dedicated `b4-demo` level data bundle loaded only when `b4Demo` flag set — **recommended**: separate demo bundle so live Beta 3's `lvl_039` JSON is byte-for-byte untouched). Bundle contains: cleaned venue container name(s), `b4Chain` bindings, `b4Labels` (functional labels), `link0/1/2` Transfer/Converse strings, `blockPrimaryClue`, `holder2ClueItem`, `pocketItemClue`, `frcTakesPrimary` SD template + line (or runtime template from real holder name), `frcCompletesGoal` SD/line, `frcPostWinLines`, `b4ActionPool` (24 simple slots with `uses`, `target`, `targetKind`, `gestureClass`, `lineA` verified against `uses`/`target` names), `tripletsByTag` (310 shared triplets — can live in shared `b4-triplets.json` referenced by all future levels), and 20 nonloc tag definitions injected into `tagMeta`/`tags`. |
| Shared triplet bank generator | `tools/gen-b4-triplets.mjs` — for each of 20 tags and each `card.id` in that tag's pool (310 pairs): generate `s1CharRole` (`frc`/`other`), `s1`, `anchorCharRole` (`frc` or specified cast), `s2CharRole` (`frc`/`other`), `s2`, `gestureClass` in one call per small batch (8–10 triplets per call, JSON mode). Input per card: `tag.name`, `card.front` (exact anchor string), `card.back`, `vocab.thai`, `vocab.english`, `place`, cast first names (never have character self-name in own line — pass speaker role constraints). Hard gates §8.4 then repair loop. Output `src/data/b4-triplets.json` + provenance hash. |
| Level content generator | `tools/gen-b4-demo-level.mjs` — generates `lvl_039` demo bundle (chain design labels/clues/outcomes, 24 simple action slots `lineA`/`outA` via `simpleActionLabels` SD strings so beat-1 SD is pure template, `frcPostWinLines`, clean `introLek`/`introFrc`/`finale`) with venue container names fixed deterministically (`the out-tray counter`), never model-chosen foreign containers. |
| Validator | `tools/validate-b4-content.mjs` — implements all 20 hard gates in §8 plus headless multi-seed playthrough validation (100 seeded runs with policy bot + 20 runs with LLM inference bot optional in CI-nightly). Exits non-zero on any hard failure; writes human-readable report with exact offending key, line, and failed gate id. |
| Door / start wiring | Add Beta 4 demo entry (behind explicit flag or Beta 4 door replacing Beta 3 door **only when you approve shipping demo**). Level start sets `betaVersion` compatible with Beta 3 flow (`b4Demo: true` flag) and merges `state.tags`/`state.tagMeta` with 20 nonloc tags. Keep PWA `sw.js` precache/cache-bump procedure from b2v12/b3v4 memory in mind **when eventually shipping** (not part of planning-only step). |

---

## 10. Test and acceptance plan for the one-level demo

1. **Unit tests — simple actions (`test-b4-simple-actions.mjs`)**:
   - Label invariance: for 100 random `(item, target)` pairs including matching and non-matching pairs, button label templates are identical.
   - Verb/outcome match: for every link and every stance A/B/C on simulated pass: `getItemLocations` diff matches `movesItem` rule and every position asserted in `outcome` text is true; `asks` never appears with container target; card C never moves item away from actor.
   - `getLevelChoices` never leaks answer (same number of options, same template keys).
2. **Unit tests — tag chip & transcripts**:
   - View test: `showingAnswer === false` → no tag chip node; `showingAnswer === true` → tag chip text equals `state.tagMeta[state.lvlQuizTag].name`; `lvlQuizTag === triplet.tag`.
   - Transcript test: `debugText` has `tag chip:` on every `[Card back:` line and none on `[Flashcard front:`; `judgeText` has zero occurrences of `tag chip:` or `[Debug internals`.
   - No Thai-switch excuse: assert `/switch(es|ing)? (into|to) Thai|say it in Thai|in Thai now/i` never matches any line or SD across 100 simulated playthroughs (seeded quality mix including Again).
3. **Unit tests — call stack & logbook**:
   - Inside-out ticks: on Link 0 clear (`lvlQuestStage` → 1), inner row `done === true`, mid `done === false`, outer `done === false`; on Link 1 clear inner & mid done, outer open; on Link 2 clear all done → finale → `won`.
   - Early inference: bot plays exact `(pocketItem, holder2)` on move 1 without setting `csRevMid`/`csRevInner` first → Link 0 succeeds (modulo skill roll retries) and logbook never displays hidden completed row.
   - Dynamic primary holder: after FRC takes `primaryObj` on FRC round 2, Link 1 solution target == `L.frc`; after Lek gets primary, Link 1 done; after FRC wins, taking `primaryObj` from FRC works and FRC stays `postWin` (never re-chases primary).
4. **Unit tests — FRC post-win & non-persistence**:
   - In 50 simulated runs that reach FRC win: `csFrcWon` stays `true`, reward stays in FRC's possession at level end (never given away or moved by routine slots), payoff SD emitted exactly once per level, no pre-win pursuit line spoken after `frcPhase === 'postWin'`.
   - Non-persistence: reward absent from subsequent level's `getItemLocations` and from `lekKeepsakes`.
5. **Physical no-repeat & valve tests**:
   - Across 200 seeded runs: set of FRC physical action-slot base ids used per level has **zero repeats** (all physical `b4ActionPool` ids distinct for all rounds played). Also assert no duplicate placement SD where item already at target.
   - Valve stats match R2 benchmark within sampling error (for nonloc 20 tags, calm `initialDue = 8`, `pAgain = 0.15`: valve≥2 ≈ 0%, valve≥1 < 5%, leftover Again < 0.3).
6. **LLM inference-player playthrough gate (release criterion)**:
   - Run ≥50 LLM-player playthroughs (`deepseek` flash, effort `none`, visible-info-only policy from `llm_player.mjs`) on `lvl_039` demo bundle with fixed clean labels/templates:
     - Completion ≥ 95% within 30 Lek moves (target 100%).
     - Mean Lek moves in ~7–11 range (our v2 measured 8.1–9.0 on 3 levels), mean wrong-pair guesses ≤ ~2.5, Link 1 & Link 2 first-pair guess clear rates reported.
     - FRC first-goal win rate reported (expected ~85–95%, not forced 100%).
7. **DeepSeek LLM-as-judge rubric gate on demo transcripts**:
   - Judge on `judgeText` (tag chip omitted) at temperatures 0.2 and 0.6 with `PROMPT_VERSION = 'rubric_v3'` (including rules that failed skill rolls are normal and `lend` ends with recipient holding item).
   - Target on 5 sampled demo playthroughs: **all 10 major categories** (`place_tag_conflict`, `fidget_vs_speech`, `choice_outcome_mismatch`, `object_personification_or_selfref`, `foreign_fixture_or_absent_person`, `opening_action_contradiction`, `quiz_nonsequitur`, `motivation_or_goal_disconnect`, `possession_or_continuity`) ≤ 1 each, `choice_outcome_mismatch = 0`, `object_personification_or_selfref = 0`, mean `coherence_score ≥ 7`, verdict `coherent` or better on at least 4/5. Verify every judge quote programmatically (`quoteVerified` check in transcript) before acting on a flag.
8. **UI tile smoke check (when building, before any deploy)**:
   - Headless browser check on 360px and 1280px widths: object tiles render as tiles in container rows and Lek footer, 4+ tiles fit per row on mobile without horizontal overflow, `data-object-id` click selects item and target tap still chooses action, penalty `−1` badge appears once, long-press inspect still fires, FRC highlight class applies.

---

## 11. Content generation budget for 2 weeks later (kept quantitative)

- Shared triplet bank: **310 triplets** (~930 short lines) generated **once** and shared across all levels. Hard LLM entailment gate: ~310 short checks. Total shared bank + gate cost: **well under USD 0.50** (DeepSeek flash at USD 0.015/M prompt, USD 0.06/M completion).
- Per-level content for `L = 140` levels (2 weeks):
  - Per level: 24 simple-action FRC `lineA`/`outA` lines (3 batches of 8) + 1 call-stack chain design/labels/clues/outcomes call + post-win lines (can fold into chain call) ≈ **4–5 calls/level** (~560–700 calls for 140 levels), plus ~0.5 validator repair calls/level.
  - Estimated per-level text cost: **~USD 1–4 total for 140 levels**, within b2v18's sub-USD 5 envelope. Wall-clock at concurrency 12–20: **~10–20 minutes**.
  - Validator LLM `s1→anchor` and line checks run in batch on shared bank once; per-level validator checks are mostly pure programmatic string/state checks (free).
- FRC turn slots per week unchanged at **1,680 turn slots/week** (`70 levels × 24`), τ = 24, k = 7–8, valve `due > new` unchanged. Across 140 levels, each shared triplet recurs ~`3,360 / 310 ≈ 10.8` times/week — vs ~60 situation recurrences/week per template in b2v18's 24-turn levels (and no cross-level repeated exact paragraph because triplet `s1`/`s2` are short spoken lines interleaved with per-level physical actions and varied outcomes).

---

## 12. Rollout boundaries and open choices for you before coding/shipping

1. **Now**: planning doc only. Live `app`, `gh-pages`, PWA and APK OTA stay at b3v4.
2. **When you approve building demo**: implement on branch `beta4-demo` (branched from `app` b3v4), keep demo content in a separate bundle so Beta 3 `lvl_039` is untouched, run all §10 tests + headless playthrough judge until green, show you 2–3 fresh `lvl_039` transcripts (with card-back tag chips in debug copy) **before** any GitHub Pages / PWA / OTA deploy.
3. Choices flagged in this plan for your taste check:
   - `lend` wording (literal `lends` button with recipient holding item at end vs slight SD clarification).
   - Hidden logbook rows shown as dim `(undiscovered step)` placeholders vs fully hidden until discovered.
   - Nonloc tag label cleanup: two proposed renames (`tag_pn_02` → `Requesting a specific service or change`, `tag_pn_18` → `Asking permission or checking ownership`) plus constrained card swaps to evict obvious misfits (`For the adventurous` in `pn_19`, `Can I have a menu?` in `pn_18`); tag IDs never change, so renames are UI-string-only.
   - Where Beta 4 demo door lives (separate door alongside Beta 3, or replace Beta 3 door after you review transcripts).

---

## Appendix A — The 20 non-location tags for the demo (`state.tags` / `state.tagMeta`)

All 20 tags are place-neutral interpersonal/speech situations, so an FRC action in a copy shop never carries a `Clinic injury` or `Wat merit` tag and never pulls a laundromat/clinic scene anchor into a copy shop. Sizes: 15 tags × 8 cards + 5 tags × 7 cards = **155 vocab slots, 154 unique vocab items** (1 item in 2 tags); 310 direction-card slots (`card.id` keys, 308 unique direction cards).

| Tag ID | Name (current) | Size | Demo notes / proposed label cleanup (tag ID never changes) |
|---|---|---|---|
| `tag_pn_01` | Asking for a favour | 8 | Clean. |
| `tag_pn_02` | Placing an order or request | 8 | Proposed rename → `Requesting a specific service or change` (fits non-shop requests better; pending your OK). |
| `tag_pn_03` | Asking the price or bargaining | 8 | Clean. |
| `tag_pn_04` | Making plans together | 8 | Clean. |
| `tag_pn_05` | Greeting and small talk | 8 | Clean. |
| `tag_pn_06` | Complaining about a nuisance | 8 | Clean. |
| `tag_pn_07` | Sharing news and gossip | 8 | Clean. |
| `tag_pn_08` | Giving directions and clarifying | 8 | Clean. |
| `tag_pn_09` | Asking for someone's opinion | 8 | Clean. |
| `tag_pn_10` | Agreeing or disagreeing | 8 | Clean. |
| `tag_pn_11` | Confessing something personal | 8 | Clean. |
| `tag_pn_12` | Asking someone to repeat | 8 | Clean. |
| `tag_pn_13` | Checking how someone feels | 8 | Clean. |
| `tag_pn_14` | Sympathizing and encouraging | 8 | Clean. |
| `tag_pn_15` | Explaining a delay or absence | 8 | Clean. |
| `tag_pn_16` | Warning or urging caution | 7 | Clean. |
| `tag_pn_17` | Offering to help or show | 7 | Clean. |
| `tag_pn_18` | Asking for identification or permission | 7 | Proposed rename → `Asking permission or checking ownership`; constrained swap pass to move stray shopping-service lines like `Can I have a menu?` to `pn_02` (swap with a same-bucket card so all sizes stay 7–8 and 24-slot coverage stays 100%). |
| `tag_pn_19` | Inviting someone to join | 7 | Constrained swap pass to evict stretch card `For the adventurous` (better in a suggestion/making-plans bucket or renamed by swap with `pn_04`/`pn_20` card that genuinely invites joining). |
| `tag_pn_20` | Reacting to surprising news | 7 | Clean. |

**Why this keeps Beta 3 quantitative scaling:**
- 24 FRC physical action slots cover **all 20 tags** (canonical assignment gives 20 tags + 4 second slots), so every tag has at least one turn slot per level — due cards in every tag are reachable directly via steps 1–3 of `pickLevelQuizCard`, which bypass the overpressure valve.
- Tag pool size `k` stays 7–8, `τ = 24` unchanged, 10 new cards/day unchanged, valve threshold `due > new` unchanged.
- Because tags are non-location, FRC's anchor topic never teleports the scene to a clinic, laundromat, wat, or living room. Place conflicts on card-back topic dropped from `place_tag_conflict` ~3.0 in baseline to **0.0** on our v2 call-stack sample transcripts.

## Appendix B — Inference-making player simulation results (corrected v2 runs)

To answer your criticism of the earlier call-stack simulations (where a scripted policy read `stage.item` and always needed 2 clues, so guided and cryptic compared the same thing to itself), we built a real **DeepSeek LLM player** (`llm_player.mjs`) that receives **only player-visible information**: pocket items and their descriptions, visible holder badges (`visiblyHolding` per person/container, with item descriptions), opening goal lines, visible logbook labels and collected clues, `triedPairsThisStage` with prior outcomes, and recent story lines. It **never** receives `stage.item` or `stage.target`. Prompt explicitly instructs game-design inference and guessing the plausible pair early rather than farming clues.

We ran **192 playthroughs** (4 variants × 3 levels `lvl_039`, `lvl_001`, `lvl_019` × 16 seeds, cap 30 Lek moves), driving the real controller phase loop (`runSimAsync` / `Handlers.onLevelRateCard` / SM-2 quizzes):
- `base`: stock Beta 3 b3v3 stages and buttons via real `Handlers.onLevelChooseAction` (wrong pair gives clue only on a passed roll).
- `base_smartclue`: stock Beta 3 stages and buttons, but wrong pair always gives clue (isolates clue rule from quest topology).
- `cs_guided`: 3-link call stack with guided labels + simple-action buttons.
- `cs_cryptic`: 3-link call stack with cryptic functional labels + simple-action buttons.

Two bugs in our *first* LLM run (v1, 90 runs) were found and fixed before trusting v2: v1 rolled skill before wrong-pair clues in CS (causing no-info failures on wrong pairs) and v1 had a broken target clue that didn't name the target. Numbers below are **v2 only** (full JSON `/mnt/agents/work/b4/results/llm_player_results_v2.json`):

| Variant | n | Mean Lek moves | Median / p90 | Completion ≤30 moves | Mean wrong-pair guesses | Mean skill fails | Mean links cleared with 0 wrong pairs (of 3) | FRC first-goal win rate |
|---|---|---|---|---|---|---|---|---|
| `base` (b3v3 clue rule) | 48 | **26.65** | 30 / 30 | **25%** | 5.60 | 19.31 | 0.69 | 60% |
| `base_smartclue` (clue fix only) | 48 | **20.33** | 20 / 30 | **75%** | 8.17 | 9.46 | 0.48 | 94% |
| `cs_guided` | 48 | **9.00** | 9 / 13 | **100%** | 2.35 | 3.65 | 1.54 | **94%** |
| `cs_cryptic` | 48 | **8.10** | 8 / 11 | **100%** | 2.02 | 3.08 | 1.69 | **92%** |

Per-level call-stack detail:
- `lvl_039`: guided mean 7.69 moves (100% comp), cryptic 6.81 (100% comp).
- `lvl_001`: guided 8.88 (100%), cryptic 8.06 (100%).
- `lvl_019`: guided 10.44 (100%), cryptic 9.44 (100%).

Per-link behavior (mean per link across 48 runs each):
- **Link 0 (inner)** — `cs_guided` first-pair clear 0.02, wrong pairs 1.85, skill fails 1.88; `cs_cryptic` first-pair clear 0.00, wrong pairs 1.69, fails 1.46. Players almost never guess the exact inner pair with zero probes because inner step label is hidden at start; they probe once or twice, reveal it, then solve it.
- **Link 1 (middle)** — `cs_guided` first-pair clear **0.90** (wrong pairs only 0.13); `cs_cryptic` **0.77** (wrong pairs 0.25). Once chain is revealed, inference player guesses the preliminary tool on the current primary holder in advance ~77–90% of the time — **without needing two handed-down clues**.
- **Link 2 (outer)** — `cs_guided` first-pair clear **0.63**; `cs_cryptic` **0.92**. Again solved largely from functional inference once primary is obtained.

Upfront chain-guess probe (12 fresh LLM samples per level/variant, shown opening + outer label + item descriptions + badges only, sub-goals hidden, no clues): exact Link 0 `(pocketItem, holder2)` pair guessed on move 0 at average **13.9%** guided / **36.1%** cryptic (range 0–100%; one cryptic level reached 100% when opening dialogue + item function made it obvious). Outer and middle target were guessed 100% of time. So cryptic functional labels **do not** block guessing ahead — they shift guessing from matching literal item names in labels to matching item function descriptions, and informed players skip most clues on Links 1–2.

FRC competition: FRC first-goal win rate dropped from a rigged ~100% (old script-index latch) to **92–94%** against a fast inference player, while Lek still completed **100%** of CS runs — including runs where FRC won and Lek later took primary from FRC.

Remaining quality seams on the v2 CS sample transcripts (2 transcripts judged: scores 5 and 4 `mixed`, with `place_tag_conflict`, `choice_outcome_mismatch`, `object_personification_or_selfref`, `foreign_fixture_or_absent_person` all **0** on both):
- Lab harness seams (fixed by gates in §8 of this plan):
  - Literal `+` in generated wrong-pair line (`No, the brand look-book + Kwang won't do it`) and clue spoken by wrong character (`Kwang` telling Lek to direct book at Note) → Gate 2, 3, 12 + no-`+` ban.
  - Inner label `Find what in Lek's pocket...` marked DONE when item came from Note → §5.4 label↔effect rule (labels state `prelimObj` acquisition). Also mid label mutated character name by string replace as holder changed — later read `Find what Lek needs before she'll part with the look-book` after Lek acquired the book → §5.4 holder-neutral sub-goal label, never runtime name string-replacement.
  - Incense packet placed on counter tray 4 times in SD while moving only once in state; repeated `"X stays safely with Note"` SD every post-win turn → §6.2 idempotent placement guard + strict physical no-repeat + §4.2 payoff-once rule.
  - Reward SD said `sets ... down on the counter` while state placed reward with Note → Gate 10 position consistency.
  - `introLek`/`introFrc` keyword-dump asides (`bootleg giáo trình`, bent stapler mixed with four-bar meter) → Gate 9 locale ban + Gate 17 intro topic whitelist.
  - Residual bridge non sequiturs (3 `quiz_nonsequitur` subscore from weak keyword bridge + Segue 1 pre-stating anchor's rumor with `I overheard him say that` pronoun antecedent gap) → `card.id`-keyed triplets (exact anchor surface) + Gate 15 entailment and non-spoiling check.

Verified positive evidence from real run `lvl_039__cs_cryptic__s300` (full transcript at `/mnt/agents/work/b4/transcripts/llmv2_lvl_039__cs_cryptic__s300.md`; **zero** occurrences of `switch` or `switches into Thai` in the entire transcript):
- Player inferred `(mattress ad printout, Note)` early, failed one skill roll on the right pair (`The right idea is there ... but the roll fails to take`), retried on next turn and cleared Link 0 — logbook ticked inner first while outer and mid were still `[ ]`:
  ```
  [Logbook: [ ] Settle the brand look-book's use with Note | [ ] Find what Note needs before she'll part with the look-book | [x DONE] Check what Lek already carries that Note would want]
  ```
- FRC Note took primary (`brand look-book moved from Kwang to Note` in actual state); on Link 1 player dynamically targeted **Note** with `Gives the braided charging cable to Note` and took the book from Note (not original holder Kwang):
  ```
  Lek chooses A: "Gives the braided charging cable to Note"
  *Lek hands the braided charging cable to Note. Note pockets it, satisfied their own pressing need is met, and hands the brand look-book over to Lek. The braided charging cable ends up with Note; the brand look-book ends up with Lek.*
  [Logbook: [ ] Settle the brand look-book's use with Note | [x DONE] Find what Note needs before she'll part with the look-book | [x DONE] Check what Lek already carries that Note would want]
  [Stage movement (actual game state): braided charging cable moved from Lek to Note. brand look-book moved from Note to Lek.]
  ```
- After FRC won at FRC move #4, FRC's later spoken turn (#5) was post-win and non-pursuing (`NOTE: This printed four-bar log stays with me, so let's focus on the next step.`), and Lek went on to complete Link 2 for the power-up award.
