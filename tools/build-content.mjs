// D3 content builder: writes vocab_items.json, tags.json, episodes.json
// from the real v1 state vocab (28 items: 18 due + 10 new) + sim levels.
import fs from 'fs';

const vocab = JSON.parse(fs.readFileSync('/tmp/vocab28.json', 'utf8'));
fs.writeFileSync('public/cms/vocab_items.json', JSON.stringify(vocab.map(v => ({
  id: v.id, thai: v.thai, phonetics: v.phonetics, english: v.english,
})), null, 1));

// 14 situation tags. The 6 winner tags lead with the due pair; 8 more carry
// the remaining due + new words. Shape mirrors v1: {id,name,description,picture,vocab_item_ids}
const T = (id, name, description, vocab) => ({ id, name, description, picture: null, vocab_item_ids: vocab });
const tags = [
  T('tag_account_absence', 'account for an absence', 'Said when someone who should be here has not been, and the asking has teeth.', ['424-8.', '409-14.']),
  T('tag_ask_inside', 'ask what is inside', 'Said to make the closed thing — box, room, mouth — declare itself.', ['405-10.', '433-19.']),
  T('tag_press_decision', 'press for a decision', 'Said when patience has run out and the answer must be dated.', ['433-15.', '446-2.']),
  T('tag_admit_struggle', 'admit the struggle', 'Said when the difficulty is finally named out loud, and meant.', ['405-2.', '431-19.']),
  T('tag_ask_way', 'ask the way', 'Said to get bearings — on roads, and on where this whole thing is going.', ['431-9.', '424-7.']),
  T('tag_reassure_fine', 'reassure that it is fine', 'Said to put a small mercy between someone and their worry.', ['402-15.', '446-12.']),
  T('tag_get_working', 'get a thing working', 'Said with sleeves going up and expectations going down.', ['405-6.', '409-18.']),
  T('tag_what_matters', 'say what matters', 'Said to cut the sentence down to the one clause that carries weight.', ['412-12.', '433-2.']),
  T('tag_offer_eyes', 'offer your eyes', 'Said by someone who can read, to someone who cannot.', ['433-16.', '405-19.']),
  T('tag_conclude_gone', 'conclude someone is gone', 'Said when the empty chair has made its argument and won.', ['412-19.', '439-2.']),
  T('tag_approach_house', 'approach a house', 'Said at a threshold, wondering who is home and whether to knock.', ['446-16.', '435-3.']),
  T('tag_cite_rule', 'cite the rule', 'Said when the way out is printed somewhere and someone must read it.', ['448-14.', '402-9.']),
  T('tag_confirm_formally', 'confirm formally', 'Said to close a matter with the correct words and a small bow.', ['405-14.', '405-8.']),
  T('tag_remember_abundance', 'remember the plenty', 'Said to hold onto how much there was before counting what is left.', ['415-10.', '439-17.']),
];
fs.writeFileSync('public/cms/tags.json', JSON.stringify(tags, null, 1));

// 170 episode stubs in v1 episode schema. Winner level carries the full
// situation-tag act; the other 169 are placeholders whose first act uses one
// of their sim tags so selection has a real distribution to chew on.
const sim = JSON.parse(fs.readFileSync('tools/sim-result.json', 'utf8'));
const SIT = new Set(tags.map(t => t.id));
const episodes = sim.levels.map(lv => {
  const isWinner = lv.id === sim.winner;
  const firstTag = isWinner ? 'tag_account_absence' : lv.tags[0];
  return {
    id: isWinner ? 'lvl_pawnshop' : lv.id,
    title: isWinner ? 'The Spectacles at the Intersection' : `Canal level ${lv.id.replace('lvl_sim_', '')}`,
    ...(isWinner ? { level: true } : { stub: true }),
    acts: [
      {
        tag: firstTag,
        lines_before: [
          { character: null, place: 'place_pawnshop', dialogue: isWinner
            ? 'The pawnshop at the canal landing, last lamp lit. A notice from the canal office is folded in Lek\'s pocket, and behind the caged counter an old woman is weighing a pair of brass-rimmed spectacles that are not hers.'
            : `The canal at low water. Somewhere a lesson in ${firstTag} waits to be written.` },
        ],
        lines_after: [],
        decision: null,
      },
    ],
  };
});
fs.writeFileSync('public/cms/episodes.json', JSON.stringify(episodes, null, 1));

// Seed progress: the attached v1 state's due pile, so a FRESH player starts
// the demo with the same 18 due + 1 again card as the real save. Store applies
// it once (seedApplied flag); reset/import waive it.
const state = JSON.parse(fs.readFileSync('/mnt/agents/temp/state-1794906190689.md', 'utf8'));
const cardIds = new Set();
for (const v of vocab) { cardIds.add(`card-${v.id}-eng-thai`); cardIds.add(`card-${v.id}-thai-eng`); }
const cardStats = {};
for (const [id, s] of Object.entries(state.cardStats || {})) if (cardIds.has(id)) cardStats[id] = s;
const againQueue = (state.againQueue || []).filter((id) => cardIds.has(id));
const levelPath = 'public/cms/level.json';
const levelJson = JSON.parse(fs.readFileSync(levelPath, 'utf8'));
levelJson.seedProgress = { cardStats, againQueue };
fs.writeFileSync(levelPath, JSON.stringify(levelJson, null, 1));
const dueN = Object.entries(cardStats).filter(([id, s]) => againQueue.includes(id) || (s.lastReviewed + (s.interval || 0)) <= 20774).length;
console.log('wrote', vocab.length, 'vocab,', tags.length, 'tags,', episodes.length, 'episodes; winner stub:', episodes.find(e => e.level).id, '; seed:', Object.keys(cardStats).length, 'stats,', againQueue.length, 'again,', dueN, 'due');
