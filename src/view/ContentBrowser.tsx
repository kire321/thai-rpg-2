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

const CONTENT_SECTIONS = ['Characters', 'Places', 'Vocab', 'Tags', 'Beta 4 Tags', 'Triplets', 'Containers', 'Action Slots', 'Objects', 'Levels', 'Beta 4 Levels'] as const;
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
              All quest stages complete in the container model: stage targets are people or
              containers already in the scene, and stage tools reach Lek's pockets on the
              stage that precedes them.
            </p>
          </div>
        </div>
      )}    </div>
  );
};

const picUrl = (p: string | null | undefined) => (p ? (p.startsWith('/') ? `cms${p}` : p) : null);

const targetNav = (t: any): { section: BrowserSection; id: string } => ({
  section: (t && (t.type === 'character' || t.kind === 'character') ? 'Characters' : t && (t.type === 'object' || t.kind === 'object') ? 'Objects' : 'Containers'),
  id: t && t.id,
});

const SmallThumb: React.FC<{ picture?: string | null; label: string }> = ({ picture, label }) => (
  picUrl(picture)
    ? <img src={picUrl(picture)!} alt="" className="w-12 h-12 rounded-lg object-cover flex-shrink-0" />
    : <div className="w-12 h-12 rounded-lg bg-slate-100 dark:bg-slate-800 flex-shrink-0 flex items-center justify-center text-[10px] text-slate-400">{label}</div>
);

const B4LevelDetail: React.FC<{ level: any; onNavigate: (s: BrowserSection, id?: string) => void }> = ({ level, onNavigate }) => {
  const [tab, setTab] = React.useState<'callstack' | 'frcgoal' | 'actions' | 'script'>('callstack');
  const nav = (section: BrowserSection, id?: string) => onNavigate(section, id);
  const fb = level.frcB4 || {};
  return (
    <div className="mx-4 mb-4" data-testid="b4-level-detail">
      <div className="bg-white dark:bg-slate-900 border border-indigo-500 rounded-xl p-3">
        <p className="font-semibold text-slate-900 dark:text-white">{level.title} <span className="text-xs font-normal text-indigo-500">Beta 4 · ({level.id})</span></p>
        <div className="flex flex-wrap gap-1 mt-2">
          {level.location && <LinkChip text={`location: ${level.location.name}`} onClick={() => nav('Places', level.location.id)} accent />}
          {level.frc && <LinkChip text={`lead: ${level.frc.name}`} onClick={() => nav('Characters', level.frc.id)} accent />}
          {fb.goalProp && <LinkChip text={`goal prop: ${fb.goalProp.name}`} onClick={() => nav('Objects', fb.goalProp.id)} />}
          {fb.reward && <LinkChip text={`their reward: ${fb.reward.name}`} onClick={() => nav('Objects', fb.reward.id)} accent />}
        </div>
        <div className="flex gap-1.5 mt-3 overflow-x-auto">
          {([['callstack', 'Call stack'], ['frcgoal', `${level.frc ? level.frc.name : 'Lead'}'s goal`], ['actions', 'Tags & actions'], ['script', 'Script & cast']] as const).map(([k, label]) => (
            <button key={k} onClick={() => setTab(k)} data-testid={`b4ld-tab-${k}`}
              className={`flex-1 px-2 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${tab === k ? 'bg-indigo-600 text-white' : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300'}`}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'callstack' && (
        <div className="mt-3 space-y-3" data-testid="b4ld-callstack">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Nested logbook labels (b4Labels) vs abstract informational payloads (b4Media.abstractInfo)</p>
            {[
              { key: 'outer', label: level.labels.outer, info: level.media.outerInfo, who: 'Outer want' },
              { key: 'mid', label: level.labels.mid, info: level.media.midInfo, who: 'Mid step' },
              { key: 'inner', label: level.labels.inner, info: level.media.innerInfo, who: 'Inner link' },
            ].map((r) => (
              <div key={r.key} className="mt-2 pt-2 border-t border-dashed border-slate-200 dark:border-slate-700">
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">{r.who}: {r.label}</p>
                <p className="text-xs italic text-indigo-700 dark:text-indigo-300 mt-0.5">Info payload: {r.info}</p>
              </div>
            ))}
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 mt-3">Candidate media where the abstract info can live</p>
            <div className="flex flex-wrap gap-1 mt-1">
              {level.media.candidateRefs.map((c: any) => <LinkChip key={c.id} text={`${c.name} (${c.type})`} onClick={() => { const t = targetNav(c); nav(t.section, t.id); }} />)}
            </div>
          </div>

          {level.stages.map((st: any) => (
            <div key={st.id} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3" data-testid={`b4-stage-${st.index}`}>
              <p className="text-xs font-semibold text-amber-700 dark:text-amber-400">Stage {st.index}: {st.objective}</p>
              <div className="flex flex-wrap gap-1 mt-1.5">
                <LinkChip text={`tool: ${st.item.name}`} onClick={() => nav('Objects', st.item.id)} />
                <LinkChip text={`pair target: ${st.target.ref.name}`} onClick={() => { nav(st.target.kind === 'character' ? 'Characters' : st.target.kind === 'object' ? 'Objects' : 'Containers', st.target.ref.id); }} accent />
                {st.mediaTargetRef && <LinkChip text={`info medium target: ${st.mediaTargetRef.name}`} onClick={() => { const t = targetNav(st.mediaTargetRef); nav(t.section, t.id); }} />}
                {st.speaker && <LinkChip text={`speaker: ${st.speaker.name}`} onClick={() => nav('Characters', st.speaker.id)} />}
              </div>
              {st.abstractInfo && <p className="text-xs text-indigo-700 dark:text-indigo-300 mt-1.5">Abstract info for this link: {st.abstractInfo}</p>}
              {st.clues.length > 0 && (
                <div className="mt-1.5 space-y-1">
                  {st.clues.map((cl: string, i: number) => <p key={i} className="text-xs text-slate-500 dark:text-slate-400 italic">Clue {i + 1}: {cl}</p>)}
                </div>
              )}
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 mt-2">Moral outcome templates (b4Outcomes) with {'{obj}'} / {'{target}'} filled in below each</p>
              {st.outcomes.map((o: any, i: number) => (
                <div key={i} className="mt-1.5 bg-slate-50 dark:bg-slate-800/70 rounded-lg p-2">
                  <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">{o.stance}</p>
                  {o.template
                    ? <p className="text-xs font-mono text-slate-600 dark:text-slate-300 mt-0.5 break-words">Template: {o.template}</p>
                    : <p className="text-xs italic text-slate-400 mt-0.5">(no bespoke template — canonical label used)</p>}
                  {o.template && <p className="text-xs text-emerald-700 dark:text-emerald-300 mt-0.5">Rendered: {o.preview}</p>}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {tab === 'frcgoal' && (
        <div className="mt-3 space-y-3" data-testid="b4ld-frcgoal">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Two-clock ladder props &amp; tags</p>
            <div className="flex flex-wrap gap-1 mt-1.5">
              {fb.goalProp && <LinkChip text={`primary/goal prop: ${fb.goalProp.name}`} onClick={() => nav('Objects', fb.goalProp.id)} accent />}
              {fb.reward && <LinkChip text={`win reward: ${fb.reward.name}`} onClick={() => nav('Objects', fb.reward.id)} accent />}
            </div>
            <div className="flex flex-wrap gap-1 mt-1.5">
              {fb.goalPropTag && <LinkChip text={`goalPropTag: ${fb.goalPropTag.name}`} onClick={() => nav('Beta 4 Tags', fb.goalPropTag.id)} />}
              {fb.acquireTag && <LinkChip text={`acquireTag: ${fb.acquireTag.name}`} onClick={() => nav('Beta 4 Tags', fb.acquireTag.id)} />}
              {fb.convertTag && <LinkChip text={`convertTag: ${fb.convertTag.name}`} onClick={() => nav('Beta 4 Tags', fb.convertTag.id)} />}
              {fb.convertGoalTag && <LinkChip text={`convertGoalTag: ${fb.convertGoalTag.name}`} onClick={() => nav('Beta 4 Tags', fb.convertGoalTag.id)} />}
            </div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 mt-3">Clock rule</p>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">The goal character acquires their goal prop after half the prior level's rounds; they convert (win their personal reward) after the prior level's full round count.</p>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 mt-3">Routine props</p>
            <div className="flex flex-wrap gap-1 mt-1">
              {fb.routinePropRefs.map((o: any) => <LinkChip key={o.id} text={o.name} onClick={() => nav('Objects', o.id)} />)}
            </div>
          </div>
          {[
            { title: 'Acquire lines (acquireLines)', lines: fb.acquireLines },
            { title: 'Convert lines (convertLines)', lines: fb.convertLines },
            { title: 'Post-win lines (postWinLines)', lines: fb.postWinLines },
          ].map((grp) => (
            <div key={grp.title} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{grp.title}</p>
              <ul className="mt-1.5 space-y-1">
                {(grp.lines || []).map((l: string, i: number) => <li key={i} className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">• {l}</li>)}
              </ul>
            </div>
          ))}
        </div>
      )}

      {tab === 'actions' && (
        <div className="mt-3 space-y-3" data-testid="b4ld-actions">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Tag slots (L.turns) — the tags the goal character's action choice draws from</p>
            <div className="mt-1.5 space-y-1.5">
              {level.tagSlots.map((ts: any) => (
                <div key={ts.id} className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-slate-400 w-8">#{ts.index}</span>
                  <LinkChip text={ts.tag.name} onClick={() => nav('Beta 4 Tags', ts.tag.id)} accent />
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">{ts.vocabCount} vocab cards</span>
                </div>
              ))}
            </div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Action pool (24 slots) with b4LineA spoken templates</p>
            <div className="mt-2 space-y-2.5">
              {level.actionSlots.map((a: any) => (
                <div key={a.id} className="border-t border-dashed border-slate-200 dark:border-slate-700 pt-2" data-testid={`b4-action-slot-${a.id}`}>
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-[11px] font-mono text-slate-400">{a.id}</span>
                    <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">{a.kind} · {a.verbKey} · {a.gestureClass}</span>
                    <LinkChip text={`uses: ${a.uses.name}`} onClick={() => nav('Objects', a.uses.id)} />
                    {a.target && <LinkChip text={`on: ${a.target.name}`} onClick={() => { const t = targetNav(a.target); nav(t.section, t.id); }} />}
                    <LinkChip text={`tag: ${a.tag.name}`} onClick={() => nav('Beta 4 Tags', a.tag.id)} accent />
                  </div>
                  <p className="text-xs italic text-amber-800 dark:text-amber-200 mt-1">“{a.lineA}”</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'script' && (
        <div className="mt-3 space-y-3">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Cast</p>
            <div className="flex flex-wrap gap-1 mt-1.5">{level.cast.map((c: any) => <LinkChip key={c.id} text={c.name} onClick={() => nav('Characters', c.id)} accent />)}</div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 mt-3">Lek's starting inventory</p>
            <div className="flex flex-wrap gap-1 mt-1.5">{level.lekInventory.map((o: any) => <LinkChip key={o.id} text={o.name} onClick={() => nav('Objects', o.id)} />)}</div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 mt-3">Containers in this level (with unique art)</p>
            <div className="mt-1.5 space-y-1.5">
              {level.containers.map((c: any) => (
                <button key={c.id} onClick={() => nav('Containers', c.id)} className="w-full flex items-center gap-2 text-left bg-slate-50 dark:bg-slate-800 rounded-lg p-1.5">
                  <SmallThumb picture={c.picture} label="box" />
                  <span className="text-xs text-slate-700 dark:text-slate-200">{c.name}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Opening</p>
            {level.opening.map((l: any, i: number) => <ScriptLine key={i} line={l} />)}
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 mt-3">Finale</p>
            {level.finale.map((l: any, i: number) => <ScriptLine key={i} line={l} />)}
          </div>
        </div>
      )}
    </div>
  );
};

const ActionSlotDetail: React.FC<{ slot: any; onNavigate: (s: BrowserSection, id?: string) => void }> = ({ slot, onNavigate }) => (
  <div className="mx-4 mb-4 bg-white dark:bg-slate-900 border border-indigo-500 rounded-xl p-4" data-testid="action-slot-detail">
    <p className="font-semibold text-slate-900 dark:text-white">{slot.name}</p>
    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{slot.kind} · {slot.verbKey} · gestureClass: <b>{slot.gestureClass}</b></p>
    <div className="flex flex-wrap gap-1 mt-2">
      <LinkChip text={`level: ${slot.levelTitle}`} onClick={() => onNavigate('Beta 4 Levels', slot.levelId)} accent />
      <LinkChip text={`uses: ${slot.uses.name}`} onClick={() => onNavigate('Objects', slot.uses.id)} />
      {slot.target && <LinkChip text={`target: ${slot.target.name}`} onClick={() => { const t = targetNav(slot.target); onNavigate(t.section, t.id); }} />}
      <LinkChip text={`tag: ${slot.tag.name}`} onClick={() => onNavigate('Beta 4 Tags', slot.tag.id)} accent />
    </div>
    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 mt-3">Spoken template (b4LineA)</p>
    <p className="text-sm italic text-amber-900 dark:text-amber-200 mt-1">“{slot.lineA}”</p>
  </div>
);

const TripletDetail: React.FC<{ t: any; onNavigate: (s: BrowserSection, id?: string) => void; links: any[] }> = ({ t, onNavigate, links }) => (
  <div className="mx-4 mb-4 bg-white dark:bg-slate-900 border border-indigo-500 rounded-xl p-4" data-testid="triplet-detail">
    <p className="font-semibold text-slate-900 dark:text-white">Triplet · <span className="font-mono text-xs text-slate-400">{t.cardId}</span></p>
    <div className="flex flex-wrap gap-1 mt-2">
      <LinkChip text={`tag: ${t.tagRef.name}`} onClick={() => onNavigate('Beta 4 Tags', t.tagId)} accent />
      {t.vocabRef && <LinkChip text={`vocab: ${t.vocabRef.thai}`} onClick={() => onNavigate('Vocab', t.vocabId!)} />}
      <LinkChip text={`gesture: ${t.gestureClass}`} />
    </div>
    {t.vocabRef && <p className="text-xs text-slate-500 dark:text-slate-400 mt-2">Card ({t.direction}): {t.cardFront} → {t.cardBack}</p>}
    <div className="mt-3 space-y-2 bg-slate-50 dark:bg-slate-800/60 rounded-xl p-3">
      <p className="text-xs text-slate-700 dark:text-slate-200"><b className="text-indigo-600 dark:text-indigo-300">s1 ({t.s1Who === 'frc' ? 'goal character' : 'other cast'}):</b> {t.s1}</p>
      <p className="text-xs text-slate-700 dark:text-slate-200"><b className="text-amber-600 dark:text-amber-300">anchor (goal character, card line):</b> {t.anchorSpoken}</p>
      <p className="text-xs text-slate-700 dark:text-slate-200"><b className="text-emerald-600 dark:text-emerald-300">s2 ({t.s2Who === 'frc' ? 'goal character' : 'other cast'}):</b> {t.s2}</p>
    </div>
    <EntityLinks entries={links} onNavigate={onNavigate} />
  </div>
);

const ContentBrowser: React.FC<{ browser: any; onBack: () => void }> = ({ browser, onBack }) => {
  const hasCurrent = !!(browser.currentLevel && browser.currentLevelId);
  const sections: readonly BrowserSection[] = hasCurrent ? (['Current level', ...CONTENT_SECTIONS] as const) : CONTENT_SECTIONS;
  const [stack, setStack] = React.useState<{ section: BrowserSection; id?: string }[]>([{ section: hasCurrent ? 'Current level' : 'Characters' }]);
  const [tripQuery, setTripQuery] = React.useState('');
  const [slotLevel, setSlotLevel] = React.useState<string>('');
  const [slotQuery, setSlotQuery] = React.useState('');
  const top = stack[stack.length - 1];
  const navigate = (section: BrowserSection, id?: string) => setStack((s) => [...s, { section, id }]);
  const goBack = () => { if (stack.length > 1) setStack((s) => s.slice(0, -1)); else onBack(); };
  const jumpSection = (s: BrowserSection) => setStack([{ section: s }]);

  const pic = picUrl;
  const items: any[] =
    top.section === 'Characters' ? browser.characters
    : top.section === 'Places' ? browser.places
    : top.section === 'Vocab' ? browser.vocab
    : top.section === 'Tags' ? browser.tags
    : top.section === 'Beta 4 Tags' ? (browser.b4Tags || [])
    : top.section === 'Triplets' ? (browser.b4Triplets || [])
    : top.section === 'Containers' ? (browser.containers || [])
    : top.section === 'Action Slots' ? (browser.b4ActionSlots || [])
    : top.section === 'Beta 4 Levels' ? (browser.b4Levels || [])
    : top.section === 'Levels' ? (browser.levels || [])
    : (browser.objects || []);

  const selected: any = top.id ? (items.find((it: any) => it.id === top.id) || null) : null;
  const linkKey = top.section === 'Characters' ? 'characters'
    : top.section === 'Places' ? 'places'
    : top.section === 'Tags' ? 'tags'
    : top.section === 'Beta 4 Tags' ? 'b4Tags'
    : top.section === 'Triplets' ? 'triplets'
    : top.section === 'Containers' ? 'containers'
    : top.section === 'Objects' ? 'objects' : null;
  const selectedLinks = selected && linkKey ? (browser.links?.[linkKey]?.[selected.id] || []) : [];

  const filteredTrips = (browser.b4Triplets || []).filter((t: any) => {
    const q = tripQuery.trim().toLowerCase();
    if (!q) return true;
    return [t.anchorSpoken, t.s1, t.s2, t.tagRef?.name, t.cardId, t.vocabRef?.english, t.vocabRef?.thai].some((s) => String(s || '').toLowerCase().includes(q));
  });

  const effSlotLevel = slotLevel || ((browser.b4LevelDetails || [])[0]?.id || '');
  const slotBase = effSlotLevel === '__all__' ? (browser.b4ActionSlots || []) : (browser.b4ActionSlots || []).filter((s: any) => s.levelId === effSlotLevel);
  const filteredSlots = slotBase.filter((s: any) => {
    const q = slotQuery.trim().toLowerCase();
    if (!q) return true;
    return [s.name, s.lineA, s.verbKey, s.kind, s.gestureClass, s.uses?.name, s.tag?.name, s.target?.name].some((v) => String(v || '').toLowerCase().includes(q));
  });

  const gridSections: BrowserSection[] = ['Characters', 'Places', 'Vocab', 'Tags', 'Beta 4 Tags', 'Containers', 'Objects'];
  const genericDetail = selected && ['Characters', 'Places', 'Vocab', 'Tags', 'Beta 4 Tags', 'Objects', 'Containers'].includes(top.section);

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
          {browser.currentLevelIsB4
            ? <B4LevelDetail level={browser.currentLevel} onNavigate={navigate} />
            : <LevelDetail level={browser.currentLevel} onNavigate={navigate} />}
        </div>
      )}

      {top.section === 'Levels' && !selected && (
        <p className="px-4 pb-2 text-xs italic text-slate-500 dark:text-slate-400">
          {browser.levels.length} Beta 3 levels — tap one for its full script, choices, and structure
        </p>
      )}
      {top.section === 'Beta 4 Levels' && !selected && (
        <p className="px-4 pb-2 text-xs italic text-slate-500 dark:text-slate-400">
          {(browser.b4Levels || []).length} Beta 4 levels — call stack, abstract media, goal-character lines, action slots, templates, and outcomes
        </p>
      )}

      {top.section === 'Levels' && selected && (() => {
        const detail = (browser.levelDetails || []).find((d: any) => d.id === selected.id) || (selected.id === browser.levelDetail?.id ? browser.levelDetail : null);
        return detail ? <LevelDetail level={detail} onNavigate={navigate} /> : null;
      })()}
      {top.section === 'Beta 4 Levels' && selected && (() => {
        const detail = (browser.b4LevelDetails || []).find((d: any) => d.id === selected.id);
        return detail ? <B4LevelDetail level={detail} onNavigate={navigate} /> : null;
      })()}

      {/* Selected detail for Triplets and Action Slots */}
      {top.section === 'Triplets' && selected && <TripletDetail t={selected} onNavigate={navigate} links={selectedLinks} />}
      {top.section === 'Action Slots' && selected && <ActionSlotDetail slot={selected} onNavigate={navigate} />}

      {/* Generic entity detail */}
      {genericDetail && (
        <div className="mx-4 mb-4 bg-white dark:bg-slate-900 border border-amber-500 rounded-xl p-4" data-testid="entity-detail">
          <div className="flex items-start gap-3">
            {pic(selected.picture) && <img src={pic(selected.picture)!} alt="" className="w-16 h-16 rounded-lg object-cover" />}
            <div className="flex-1">
              <p className="font-semibold text-slate-900 dark:text-white">{selected.name || selected.title || selected.thai}</p>
              {selected.thai && selected.english && <p className="text-sm text-slate-700 dark:text-slate-300 mt-1">{selected.english}</p>}
              {selected.phonetics && <p className="text-xs italic text-teal-700 dark:text-teal-400 mt-1">{selected.phonetics}</p>}
            </div>
          </div>
          {selected.description && <p className="text-sm text-slate-600 dark:text-slate-400 mt-2 leading-relaxed">{selected.description}</p>}
          {top.section === 'Containers' && selected.itemRefs && selected.itemRefs.length > 0 && (
            <div className="mt-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Contents / items held</p>
              <div className="flex flex-wrap gap-1 mt-1">{selected.itemRefs.map((it: any) => <LinkChip key={it.id} text={it.name} onClick={() => navigate('Objects', it.id)} />)}</div>
            </div>
          )}
          {top.section === 'Vocab' && selected.tagRefs && selected.tagRefs.length > 0 && (
            <div className="mt-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Situation tags (Beta 3)</p>
              <div className="flex flex-wrap gap-1 mt-1">{selected.tagRefs.map((t: any) => <LinkChip key={t.id} text={t.name} onClick={() => navigate('Tags', t.id)} accent />)}</div>
            </div>
          )}
          {top.section === 'Vocab' && selected.b4TagRefs && selected.b4TagRefs.length > 0 && (
            <div className="mt-2" data-testid="vocab-b4-tags">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Beta 4 tags</p>
              <div className="flex flex-wrap gap-1 mt-1">{selected.b4TagRefs.map((t: any) => <LinkChip key={t.id} text={t.name} onClick={() => navigate('Beta 4 Tags', t.id)} accent />)}</div>
            </div>
          )}
          {top.section === 'Vocab' && selected.tripletRefs && selected.tripletRefs.length > 0 && (
            <div className="mt-2" data-testid="vocab-triplets">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Triplets on this vocab's cards</p>
              <div className="flex flex-wrap gap-1 mt-1">{selected.tripletRefs.map((t: any) => <LinkChip key={t.id} text={t.label} onClick={() => navigate('Triplets', t.id)} />)}</div>
            </div>
          )}
          {(top.section === 'Tags' || top.section === 'Beta 4 Tags') && selected.vocabRefs && selected.vocabRefs.length > 0 && (
            <div className="mt-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Vocab in this tag</p>
              <div className="flex flex-wrap gap-1 mt-1">{selected.vocabRefs.map((v: any) => <LinkChip key={v.id} text={`${v.thai} (${v.english})`} onClick={() => navigate('Vocab', v.id)} accent />)}</div>
            </div>
          )}
          <EntityLinks entries={selectedLinks} onNavigate={navigate} />
        </div>
      )}

      {/* List / grid views */}
      {!selected && gridSections.includes(top.section) && (
        <div className="grid grid-cols-3 gap-2 px-4 pb-4">
          {items.map((it: any) => (
            <button key={it.id} onClick={() => navigate(top.section, it.id)} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-2 text-center hover:border-amber-500 transition-colors">
              {pic(it.picture)
                ? <img src={pic(it.picture)!} alt="" className="w-full h-14 rounded-lg object-cover mb-1" />
                : <div className="w-full h-14 rounded-lg bg-slate-100 dark:bg-slate-700 mb-1 flex items-center justify-center text-xs text-slate-400">{top.section === 'Vocab' ? 'คำ' : (top.section === 'Tags' || top.section === 'Beta 4 Tags') ? '#' : '—'}</div>}
              <span className="block text-xs text-slate-800 dark:text-slate-200 leading-tight">{it.name || it.title || it.thai}</span>
            </button>
          ))}
        </div>
      )}

      {top.section === 'Beta 4 Levels' && !selected && (
        <div className="grid grid-cols-2 gap-2 px-4 pb-4" data-testid="b4-levels-grid">
          {(browser.b4Levels || []).map((l: any) => (
            <button key={l.id} onClick={() => navigate('Beta 4 Levels', l.id)} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-2 text-left hover:border-indigo-500 transition-colors flex gap-2 items-center">
              <SmallThumb picture={l.picture} label="B4" />
              <span className="text-xs text-slate-800 dark:text-slate-200 leading-tight">{l.title}<span className="block text-[10px] text-slate-400 mt-0.5">{l.id} · {l.frcName}</span></span>
            </button>
          ))}
        </div>
      )}

      {top.section === 'Triplets' && !selected && (
        <div className="px-4 pb-4" data-testid="triplets-list">
          <input value={tripQuery} onChange={(e) => setTripQuery(e.target.value)} placeholder="Filter triplets by line, tag, Thai, English…" data-testid="triplets-search"
            className="w-full px-3 py-2 mb-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs text-slate-800 dark:text-slate-100" />
          <p className="text-[11px] text-slate-400 pb-2">{filteredTrips.length} of {(browser.b4Triplets || []).length} triplets{filteredTrips.length > 120 ? ' — showing first 120 (narrow filter to see more)' : ''}</p>
          <div className="space-y-1.5">
            {filteredTrips.slice(0, 120).map((t: any) => (
              <button key={t.id} onClick={() => navigate('Triplets', t.id)} data-testid="triplet-row" className="w-full text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg p-2 hover:border-indigo-500">
                <span className="text-xs font-medium text-slate-800 dark:text-slate-100 block">“{t.anchorSpoken}”</span>
                <span className="text-[11px] text-indigo-600 dark:text-indigo-300">{t.tagRef?.name} · {t.gestureClass}</span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 block mt-0.5">s1: {t.s1}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {top.section === 'Action Slots' && !selected && (
        <div className="px-4 pb-4" data-testid="action-slots-list">
          <select value={effSlotLevel} onChange={(e) => setSlotLevel(e.target.value)} data-testid="action-slot-level-filter"
            className="w-full px-3 py-2 mb-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs text-slate-800 dark:text-slate-100">
            <option value="__all__">All Beta 4 levels ({(browser.b4ActionSlots || []).length} slots)</option>
            {(browser.b4Levels || []).map((l: any) => <option key={l.id} value={l.id}>{l.id} — {l.title}</option>)}
          </select>
          <input value={slotQuery} onChange={(e) => setSlotQuery(e.target.value)} placeholder="Filter action slots by object, verb, template line, tag…" data-testid="action-slot-search"
            className="w-full px-3 py-2 mb-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs text-slate-800 dark:text-slate-100" />
          <p className="text-[11px] text-slate-400 pb-2">{filteredSlots.length} matching slots{filteredSlots.length > 100 ? ' — showing first 100' : ''}</p>
          <div className="space-y-1.5">
            {filteredSlots.slice(0, 100).map((s: any) => (
              <button key={s.id} onClick={() => navigate('Action Slots', s.id)} data-testid="action-slot-row" className="w-full text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg p-2 hover:border-indigo-500">
                <span className="text-[11px] font-mono text-slate-400">{s.id}</span>
                <span className="text-xs text-slate-800 dark:text-slate-100 block">{s.uses?.name} · {s.verbKey} · tag: {s.tag?.name}</span>
                <span className="text-xs italic text-amber-800 dark:text-amber-200 block mt-0.5">“{s.lineA}”</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
};

export { ContentBrowser };
