// ContentBrowser.tsx - the writer's view of the bundled CMS (D4)
//
// Purpose: plan bulk level writing. Shows every piece of writing for the
// written level (opening, turns with dialogue/results, choice sets, outcome
// rules, fallback tiers, finale) and the cross-reference graph between
// entities, so the data structure is visible: which turn carries which
// situation tag, which choice sets which flag, which flag gates what.
// Read-only. Lives inside the settings drawer (see View.tsx).
import React from 'react';
import { ChevronRight } from 'lucide-react';

const CONTENT_SECTIONS = ['Characters', 'Places', 'Vocab', 'Tags', 'Objects', 'Levels'] as const;
type BrowserSection = (typeof CONTENT_SECTIONS)[number] | 'Current level';

// Small chip that jumps to another entity's detail (cross-links).
const LinkChip: React.FC<{ text: string; onClick?: () => void; accent?: boolean }> = ({ text, onClick, accent }) => {
  const base = 'inline-block text-xs px-2 py-1 rounded-full text-left leading-snug';
  const cls = onClick
    ? `${base} cursor-pointer transition-colors ${accent ? 'bg-teal-100 dark:bg-teal-900/40 text-teal-800 dark:text-teal-300 hover:bg-teal-200 dark:hover:bg-teal-900/60' : 'bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 hover:bg-amber-200 dark:hover:bg-amber-900/60'}`
    : `${base} bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300`;
  return onClick ? <button onClick={onClick} className={cls}>{text}</button> : <span className={cls}>{text}</span>;
};

// "Where this entity appears in the level" — from browser.links.
const EntityLinks: React.FC<{ entries: any[]; onNavigate: (s: BrowserSection, id?: string) => void }> = ({ entries, onNavigate }) => {
  if (!entries || entries.length === 0) return null;
  return (
    <div className="mt-3 pt-2 border-t border-slate-200 dark:border-slate-700">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Links — where this appears in the level</p>
      <div className="flex flex-wrap gap-1 mt-1.5">
        {entries.map((l: any, i: number) => (
          <LinkChip key={i} text={l.text} onClick={l.target ? () => onNavigate(l.target.section, l.target.id) : undefined} />
        ))}
      </div>
    </div>
  );
};

const ScriptLine: React.FC<{ line: any }> = ({ line }) => (
  <div className="mt-1.5">
    {line.character && <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">{line.character.name}: </span>}
    {!line.character && <span className="text-xs font-semibold text-slate-400">Narrator: </span>}
    <span className={`text-sm leading-relaxed ${line.character ? 'text-slate-700 dark:text-slate-300' : 'italic text-slate-500 dark:text-slate-400'}`}>{line.dialogue}</span>
    {line.place && <span className="block text-[11px] text-slate-400 mt-0.5">@ {line.place.name}</span>}
  </div>
);

const LevelDetail: React.FC<{ level: any; onNavigate: (s: BrowserSection, id?: string) => void }> = ({ level, onNavigate }) => {
  const [tab, setTab] = React.useState<'script' | 'choices' | 'structure'>('script');
  const nav = (section: BrowserSection, id?: string) => onNavigate(section, id);
  // D6: world-effect object ids resolve against this level's object records.
  const allObjs: Record<string, any> = (level.objectsIndex) || {};
  const onameOf = (id: string) => (allObjs[id] || {}).name || id;
  return (
    <div className="mx-4 mb-4">
      <div className="bg-white dark:bg-slate-900 border border-amber-500 rounded-xl p-3">
        <p className="font-semibold text-slate-900 dark:text-white">{level.title} <span className="text-xs font-normal text-slate-400">({level.id})</span></p>
        <div className="flex flex-wrap gap-1 mt-2">
          {level.location && <LinkChip text={`location: ${level.location.name}`} onClick={() => nav('Places', level.location.id)} accent />}
          {level.frc && <LinkChip text={level.frc.name} onClick={() => nav('Characters', level.frc.id)} accent />}
          {level.reward && <LinkChip text={`reward: ${level.reward.name}`} onClick={() => nav('Objects', level.reward.id)} accent />}
        </div>
        <div className="flex gap-2 mt-3">
          {(['script', 'choices', 'structure'] as const).map((t) => (
            <button key={t} onClick={() => setTab(t)}
              className={`flex-1 px-2 py-1.5 rounded-lg text-xs font-medium transition-colors ${tab === t ? 'bg-amber-600 text-white' : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300'}`}>
              {t === 'script' ? 'Script' : t === 'choices' ? 'Choices & outcomes' : 'Structure'}
            </button>
          ))}
        </div>
      </div>

      {tab === 'script' && (
        <div className="mt-3 space-y-3">
          <p className="text-xs italic text-slate-500 dark:text-slate-400 px-1" data-testid="action-order-note">
            Live action order is chosen dynamically, not by script number: {level.frc ? level.frc.name : 'the main character'} picks
            an action whose situation tag serves the most overdue due vocabulary, repeating actions when needed until no due
            cards remain in the level's tags. The script slot numbers below identify written entries only.
          </p>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Opening</p>
            {level.opening.map((l: any, i: number) => <ScriptLine key={i} line={l} />)}
          </div>
          {level.turns.map((t: any) => (
            <div key={t.id} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">Action {t.index} <span className="font-normal text-slate-400">· script slot</span></p>
                <LinkChip text={t.speaker.name} onClick={() => nav('Characters', t.speaker.id)} />
              </div>
              <div className="flex flex-wrap gap-1 mt-1.5">
                {t.tag && (
                  <LinkChip text={`situation: ${t.tag.name}`} onClick={() => nav('Tags', t.tag.id)} accent />
                )}
                {t.uses && <LinkChip text={`uses: ${t.uses.name}`} onClick={() => nav('Objects', t.uses.id)} />}
                {t.target && (t.target.type === 'container'
                  ? <span className="text-[11px] px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">target: {t.target.ref.name}</span>
                  : <LinkChip text={`target: ${t.target.ref.name}`} onClick={() => nav(t.target.type === 'object' ? 'Objects' : 'Characters', t.target.ref.id)} />)}
              </div>
              {t.tag && t.tag.vocab.length > 0 && (
                <p className="text-[11px] text-teal-700 dark:text-teal-400 mt-1.5">
                  Due vocab in this turn: {t.tag.vocab.map((v: any) => `${v.thai} (${v.english})`).join(' · ')}
                </p>
              )}
              {t.stageDirections.map((d: string, i: number) => (
                <p key={i} className="text-sm italic text-slate-500 dark:text-slate-400 mt-2">[{d}]</p>
              ))}
              <p className="text-sm text-slate-800 dark:text-slate-200 mt-2 leading-relaxed">{t.dialogue}</p>
              {t.thai && <p className="text-xs text-teal-700 dark:text-teal-400 mt-1.5">{t.thai}</p>}
              <div className="mt-2 pt-2 border-t border-dashed border-slate-200 dark:border-slate-700">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Result if nothing advances</p>
                {t.result.speaker && <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">{t.result.speaker.name}: </span>}
                <span className="text-sm italic text-slate-600 dark:text-slate-400">{t.result.line}</span>
                {t.result.bubble && <p className="text-[11px] text-slate-400 mt-0.5">bubble: {t.result.bubble}</p>}
                {(t.result.addToLek?.length > 0 || t.result.removeFromLek?.length > 0) && (
                  <p className="text-[11px] text-emerald-600 dark:text-emerald-400 mt-0.5">
                    {t.result.addToLek?.length > 0 && <>Lek receives: {t.result.addToLek.map((o: any) => o.name).join(', ')}</>}
                    {t.result.removeFromLek?.length > 0 && <> · taken: {t.result.removeFromLek.map((o: any) => o.name).join(', ')}</>}
                  </p>
                )}
                {t.result.moveItems && Object.keys(t.result.moveItems).length > 0 && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-0.5">
                    Moves: {Object.entries(t.result.moveItems).map(([oid, dest]) => `${onameOf(oid)} → ${((level.containers || []).find((c: any) => c.id === dest) || level.cast.find((c: any) => c.id === dest) || { name: dest === 'char_lek' ? 'Lek' : dest }).name}`).join(', ')}
                  </p>
                )}
              </div>
            </div>
          ))}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Finale (on level_won)</p>
            {level.finale.map((l: any, i: number) => <ScriptLine key={i} line={l} />)}
          </div>
        </div>
      )}

      {tab === 'choices' && (
        <div className="mt-3 space-y-3">
          <p className="text-xs italic text-slate-500 dark:text-slate-400 px-1">
            D6: the level is a quest. The statement is explicit to the player; each stage names one
            (inventory item x target container/person) pair, and ANY of Lek's three stances on that pair
            completes the stage — the stance choice is role-play, with probabilistic difficulty. Misses
            surface the stage's two clues: first the item, then the target. In beta 2 there is no round-8
            turn gate: each stage is playable as soon as it opens, and the final stage's target is an
            inanimate container already in the scene.
          </p>
          <div className="bg-white dark:bg-slate-900 border border-amber-500 rounded-xl p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-600 dark:text-amber-400">Quest statement (shown to the player)</p>
            <p className="text-sm text-slate-800 dark:text-slate-200 mt-1 leading-relaxed">{level.quest.statement}</p>
          </div>
          {level.quest.stages.map((st: any) => (
            <div key={st.id} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3">
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Stage {st.index}{st.final ? ' — final' : ''}{st.gateTurns ? ' (turn-gated)' : ''}</span>
                <LinkChip text={st.item.name} onClick={() => nav('Objects', st.item.id)} accent />
                <span className="text-slate-400 text-xs">on</span>
                {st.target.kind === 'container'
                  ? <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-indigo-100 dark:bg-indigo-900/60 text-indigo-800 dark:text-indigo-200">{st.target.ref.name}</span>
                  : <LinkChip text={st.target.ref.name} onClick={() => nav(st.target.kind === 'object' ? 'Objects' : 'Characters', st.target.ref.id)} accent />}
              </div>
              <p className="text-sm text-slate-700 dark:text-slate-300 mt-1.5"><b>Objective:</b> {st.objective}</p>
              <ol className="mt-1.5 space-y-0.5">
                <li className="text-xs italic text-slate-500 dark:text-slate-400 pl-3">1. item clue: {st.clues[0]}</li>
                <li className="text-xs italic text-slate-500 dark:text-slate-400 pl-3">2. target clue: {st.clues[1]}</li>
              </ol>
              {st.actions && (
                <ol className="mt-1.5 space-y-0.5">
                  {level.stances.map((s: any) => (
                    <li key={s.key} className="text-xs text-slate-600 dark:text-slate-400 pl-3">
                      <b>{s.name}</b>: {st.actions[s.key] || s.tpl}
                    </li>
                  ))}
                </ol>
              )}
              {st.speaker && <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">{st.speaker.name}: </span>}
              <span className="text-sm text-slate-700 dark:text-slate-300">{st.line}</span>
              {st.bubble && <p className="text-[11px] text-slate-400 mt-0.5">bubble: {st.bubble}</p>}
              <div className="flex flex-wrap gap-1 mt-1.5">
                {(st.world.addToLek || []).map((oid: string) => <LinkChip key={oid} text={`Lek receives: ${onameOf(oid)}`} onClick={() => nav('Objects', oid)} />)}
                {(st.world.removeFromLek || []).map((oid: string) => <LinkChip key={oid} text={`Lek loses: ${onameOf(oid)}`} onClick={() => nav('Objects', oid)} />)}
                {(st.world.hideSceneObjects || []).filter((oid: string) => !(st.world.addToLek || []).includes(oid)).map((oid: string) => <LinkChip key={oid} text={`off open table: ${onameOf(oid)}`} onClick={() => nav('Objects', oid)} />)}
                {(st.world.showSceneObjects || []).map((oid: string) => <LinkChip key={oid} text={`enters the scene: ${onameOf(oid)}`} onClick={() => nav('Objects', oid)} />)}
                {Object.entries(st.world.giveCharObject || {}).map(([who, oid]) => <LinkChip key={who} text={`${(level.cast.find((c: any) => c.id === who) || level.frc || { name: who }).name} carries: ${onameOf(oid as string)}`} onClick={() => nav('Objects', oid as string)} />)}
              </div>
            </div>
          ))}
          {level.frcGoal && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-teal-600 dark:text-teal-400">{level.frc ? `${level.frc.name}'s goal` : 'Goal'} (their own turn-based want)</p>
              <p className="text-sm text-slate-700 dark:text-slate-300 mt-1">{level.frcGoal.objective}</p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">preconditions (quest stages): {(level.frcGoal.needsStages || []).join(', ')} · on turn: <b>{level.frcGoal.turn}</b></p>
              <p className="text-sm italic text-slate-600 dark:text-slate-400 mt-1">{level.frcGoal.line}</p>
              {level.frcGoal.rewardObject && <p className="text-[11px] text-emerald-600 dark:text-emerald-400 mt-0.5">their reward: {level.frcGoal.rewardObject.name}</p>}
            </div>
          )}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Lek's three stances (canonical, modernized from the v1 priority list)</p>
            <ol className="mt-1 space-y-0.5">
              {level.stances.map((s: any, i: number) => <li key={i} className="text-xs text-slate-500 dark:text-slate-400 pl-3">{i + 1}. <b>{s.name}</b> — {s.tpl}</li>)}
            </ol>
          </div>
        </div>
      )}

      {tab === 'structure' && (
        <div className="mt-3 space-y-3">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Cast (only who the story needs)</p>
            <div className="flex flex-wrap gap-1 mt-1.5">
              {level.cast.map((c: any) => <LinkChip key={c.id} text={c.name} onClick={() => nav('Characters', c.id)} accent />)}
            </div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 mt-3">Scene objects at the start</p>
            <div className="flex flex-wrap gap-1 mt-1.5">
              {level.sceneObjects.length === 0 && <span className="text-xs italic text-slate-400">none</span>}
              {level.sceneObjects.map((o: any) => <LinkChip key={o.id} text={o.name} onClick={() => nav('Objects', o.id)} />)}
            </div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 mt-3">Lek's starting inventory</p>
            <div className="flex flex-wrap gap-1 mt-1.5">
              {level.lekInventory.map((o: any) => <LinkChip key={o.id} text={o.name} onClick={() => nav('Objects', o.id)} />)}
            </div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Win condition</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              All quest stages complete. Beta 2 removed the round-8 appearance gate: stage targets are
              people or containers already in the scene, and stage items reach Lek's pockets on the
              stage that precedes them — never after a forced wait.
            </p>
          </div>
        </div>
      )}    </div>
  );
};

const ContentBrowser: React.FC<{ browser: any; onBack: () => void }> = ({ browser, onBack }) => {
  // Nav stack: cross-links push {section, id}; header back pops (or exits).
  const hasCurrent = !!(browser.currentLevel && browser.currentLevelId);
  const sections: readonly BrowserSection[] = hasCurrent ? (['Current level', ...CONTENT_SECTIONS] as const) : CONTENT_SECTIONS;
  const [stack, setStack] = React.useState<{ section: BrowserSection; id?: string }[]>([{ section: hasCurrent ? 'Current level' : 'Characters' }]);
  const top = stack[stack.length - 1];
  const navigate = (section: BrowserSection, id?: string) => setStack((s) => [...s, { section, id }]);
  const goBack = () => { if (stack.length > 1) setStack((s) => s.slice(0, -1)); else onBack(); };
  const jumpSection = (s: BrowserSection) => setStack([{ section: s }]);

  // All content is bundled: pictures resolve under ./cms relative to the app.
  const pic = (p: string | null) => p ? (p.startsWith('/') ? `cms${p}` : p) : null;
  const items: any[] =
    top.section === 'Characters' ? browser.characters
    : top.section === 'Places' ? browser.places
    : top.section === 'Vocab' ? browser.vocab
    : top.section === 'Tags' ? browser.tags
    : top.section === 'Levels' ? browser.levels
    : browser.objects;
  const selected: any = top.id ? (items.find((it: any) => it.id === top.id) || null) : null;
  const linkKey = top.section === 'Characters' ? 'characters'
    : top.section === 'Places' ? 'places'
    : top.section === 'Tags' ? 'tags'
    : top.section === 'Objects' ? 'objects' : null;
  const selectedLinks = selected && linkKey ? (browser.links?.[linkKey]?.[selected.id] || []) : [];

  return (
    <>
      <div className="flex items-center justify-between px-4 pb-3 border-b border-slate-200 dark:border-slate-700">
        <button onClick={goBack} className="p-2 rounded-full hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"><ChevronRight className="w-5 h-5 rotate-180 text-slate-600 dark:text-slate-400" /></button>
        <h3 className="text-base font-semibold text-slate-900 dark:text-white">Content Browser</h3>
        <span className="w-9" />
      </div>
      <div className="flex gap-2 px-4 py-3 overflow-x-auto">
        {sections.map((s) => (
          <button key={s} onClick={() => jumpSection(s)}
            data-testid={s === 'Current level' ? 'content-tab-current' : `content-tab-${s}`}
            className={`px-3 py-1.5 rounded-full text-sm whitespace-nowrap transition-colors ${top.section === s ? 'bg-amber-600 text-white' : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300'}`}>
            {s}
          </button>
        ))}
      </div>

      {top.section === 'Current level' && browser.currentLevel && (
        <div data-testid="content-current-level">
          <LevelDetail level={browser.currentLevel} onNavigate={navigate} />
        </div>
      )}

      {top.section === 'Levels' && !selected && (
        <p className="px-4 pb-2 text-xs italic text-slate-500 dark:text-slate-400">
          {browser.levels.length} written levels — tap one for its full script, choices, and structure
        </p>
      )}

      {top.section === 'Levels' && selected && (() => {
        const detail = (browser.levelDetails || []).find((d: any) => d.id === selected.id) || browser.levelDetail;
        return detail && detail.id === selected.id ? <LevelDetail level={detail} onNavigate={navigate} /> : null;
      })()}

      {top.section !== 'Levels' && selected && (
        <div className="mx-4 mb-4 bg-white dark:bg-slate-900 border border-amber-500 rounded-xl p-4">
          <div className="flex items-start gap-3">
            {pic(selected.picture) && <img src={pic(selected.picture)!} alt="" className="w-16 h-16 rounded-lg object-cover" />}
            <div className="flex-1">
              <p className="font-semibold text-slate-900 dark:text-white">{selected.name || selected.title || selected.thai}</p>
              {selected.thai && selected.english && (
                <p className="text-sm text-slate-700 dark:text-slate-300 mt-1">{selected.english}</p>
              )}
              {selected.phonetics && <p className="text-xs italic text-teal-700 dark:text-teal-400 mt-1">{selected.phonetics}</p>}
            </div>
          </div>
          {selected.description && <p className="text-sm text-slate-600 dark:text-slate-400 mt-2 leading-relaxed">{selected.description}</p>}
          {top.section === 'Vocab' && selected.tagRefs && selected.tagRefs.length > 0 && (
            <div className="mt-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Situation tags</p>
              <div className="flex flex-wrap gap-1 mt-1">
                {selected.tagRefs.map((t: any) => <LinkChip key={t.id} text={t.name} onClick={() => navigate('Tags', t.id)} accent />)}
              </div>
            </div>
          )}
          {top.section === 'Tags' && selected.vocabRefs && selected.vocabRefs.length > 0 && (
            <div className="mt-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Vocab in this tag</p>
              <div className="flex flex-wrap gap-1 mt-1">
                {selected.vocabRefs.map((v: any) => <LinkChip key={v.id} text={`${v.thai} (${v.english})`} onClick={() => navigate('Vocab', v.id)} accent />)}
              </div>
            </div>
          )}
          <EntityLinks entries={selectedLinks} onNavigate={navigate} />
        </div>
      )}

      {top.section !== 'Current level' && !selected && (
        <div className="grid grid-cols-3 gap-2 px-4 pb-4">
          {items.map((it: any) => (
            <button key={it.id} onClick={() => navigate(top.section, it.id)} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-2 text-center hover:border-amber-500 transition-colors">
              {pic(it.picture)
                ? <img src={pic(it.picture)!} alt="" className="w-full h-14 rounded-lg object-cover mb-1" />
                : <div className="w-full h-14 rounded-lg bg-slate-100 dark:bg-slate-700 mb-1 flex items-center justify-center text-xs text-slate-400">{top.section === 'Vocab' ? 'คำ' : top.section === 'Tags' ? '#' : '—'}</div>}
              <span className="block text-xs text-slate-800 dark:text-slate-200 leading-tight">{it.name || it.title || it.thai}</span>
            </button>
          ))}
        </div>
      )}
    </>
  );
};

export { ContentBrowser };
