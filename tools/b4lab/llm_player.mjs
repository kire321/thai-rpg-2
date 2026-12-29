import { dsJson } from './common.mjs';

const SYS = `You are playing a detective-quest RPG level as a smart human player. You are given ONLY what is visible on screen: pocket items, who/what container currently holds each item (visible badges), item descriptions, the opening goal dialogue you just read, the visible quest logbook, clues already collected, pairs you already tried on this stage with their results, and recent story lines. You are NEVER given the hidden answer.
Game-design inference you SHOULD use:
- Each stage has ONE exact (item from your pocket, target) solution pair. Once you find that pair, a skill check may still fail on some rolls — if a line says the skill check failed / try failed with NO clue and you had reason to think the pair was right, you may retry the same pair or switch stance.
- Never blindly repeat a pair already listed in triedPairsThisStage with the exact same item and target unless it failed only by a skill roll on a pair you strongly believe is right.
- Look at functional fit between item descriptions and what characters say they want or lack, and at who currently holds what (badges). Guess the most plausible (item, target) pair EARLY from game-design logic and descriptions — do NOT deliberately farm random wrong attempts to earn clues. A human player who spots a plausible match from the start uses it on move 1 even with sub-goals still hidden.
- Stance (0, 1, 2) affects flavor and check difficulty, not which pair is logically right (0 = give/put, 1 = lend/set, 2 = ask/hold over). Prefer stance 0 unless flavor strongly favors another.
Return ONLY valid JSON {"itemId":"...","sceneId":"...","stance":0,"why":"short 8-14 word reason"} — itemId MUST be an exact id from pocketItems, sceneId an exact id from validTargets.`;

export async function llmChoosePair(view, attemptNote = '') {
  for (let i = 0; i < 3; i++) {
    const { data } = await dsJson({ system: SYS, user: JSON.stringify(view) + (attemptNote ? '\n\n' + attemptNote : ''), maxTokens: 240, temperature: 0.35, effort: 'none' });
    const itemOk = view.pocketItems.some((x) => x.id === data.itemId);
    const sceneOk = view.validTargets.some((x) => x.id === data.sceneId);
    const stance = (data.stance === 0 || data.stance === 1 || data.stance === 2) ? data.stance : 0;
    if (itemOk && sceneOk) return { itemId: data.itemId, sceneId: data.sceneId, stance, why: String(data.why || '').slice(0, 140) };
    attemptNote = `Invalid ids (${data.itemId} / ${data.sceneId}). Pick ONLY exact ids from pocketItems and validTargets.`;
  }
  return { itemId: view.pocketItems[0].id, sceneId: view.validTargets[0].id, stance: 0, why: 'fallback after invalid player output', fallback: true };
}

export async function predictChain(view, labels) {
  const sys = `You are a smart RPG player about to start a quest. Based ONLY on opening dialogue, logbook labels, item descriptions, and who/where items are, predict the three links you think the quest needs:
Link 0 (inner): use a pocket item on someone to obtain the preliminary item.
Link 1 (middle): use the preliminary item on whoever holds (or will hold) the primary item to obtain the primary item.
Link 2 (outer): use the primary item on the final target named in the outer goal.
Guess in advance — this measures how predictable the quest is from labels alone. Return JSON {"link0":{"itemId":"...","sceneId":"..."},"link1ItemName":"...","link1TargetId":"...","link2TargetId":"..."}.`;
  const { data } = await dsJson({ system: sys, user: JSON.stringify({ view, labels }), maxTokens: 300, temperature: 0.35, effort: 'none' });
  return data;
}
