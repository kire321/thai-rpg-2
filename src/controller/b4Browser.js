// b4Browser.js — read-only view models for Beta 4 content in the Content Browser.
// Exposes every Beta 4 content kind and its cross-links:
//   * Beta 4 levels (b4Labels, b4Media abstract info + candidate media + stage targets,
//     b4Outcomes templates, b4Frc goal props/reward/tags/lines, 24 actionPool slots + b4LineA)
//   * Beta 4 place-neutral tags (b4TagMap / b4TagMetaMap)
//   * Unique containers (b3 + 280 b4 containers with their own art and contents)
//   * Triplets (s1 / anchorSpoken / s2, speaker roles, gestureClass, card + vocab + tag links)
//   * Action slots (all 3,360 per-level actionPool slots with uses/target/tag/gestureClass/lineA)
// Pure: takes plain `state`, never mutates it. B4 bundle fields may be absent on
// states that never loaded the Beta 4 bundle — returns empty collections cleanly.

export function parseCardId(cardId) {
  const m = /^card-(.+)-(eng-thai|thai-eng)$/.exec(String(cardId || ''));
  return m ? { vocabId: m[1], direction: m[2] } : { vocabId: null, direction: null };
}

export function buildB4BrowserContent(state) {
  const b4LevelsMap = state.b4Levels || {};
  const b4Eps = state.b4Episodes || [];
  const b4TagMap = state.b4TagMap || {};
  const b4TagMetaMap = state.b4TagMetaMap || {};
  const tripsByKey = state.b4TripletsByKey || {};
  const tripsByCard = (state.b4TripletsByCard && Object.keys(state.b4TripletsByCard).length)
    ? state.b4TripletsByCard
    : Object.fromEntries(Object.values(tripsByKey).filter((t) => t && t.cardId).map((t) => [t.cardId, t]));

  const chars = state.characters || {};
  const places = state.places || {};
  const vocabItems = state.vocabItems || [];
  const vocabById = Object.fromEntries(vocabItems.map((v) => [v.id, v]));

  // Global object & container lookup across Beta 3 levels and Beta 4 levels
  const allObjs = {};
  for (const L of Object.values(state.levels || {})) Object.assign(allObjs, (L && L.objects) || {});
  for (const L of Object.values(b4LevelsMap)) Object.assign(allObjs, (L && L.objects) || {});

  const ctnName = (id) => {
    for (const L of Object.values(b4LevelsMap)) {
      const c = (L.containers || []).find((x) => x.id === id);
      if (c) return c.name;
    }
    for (const L of Object.values(state.levels || {})) {
      const c = ((L && L.containers) || []).find((x) => x.id === id);
      if (c) return c.name;
    }
    return id;
  };

  const cref = (id) => ({ id, name: (chars[id] || {}).name || id });
  const oref = (id) => ({ id, name: (allObjs[id] || {}).name || id });
  const tref = (id) => ({ id, name: (b4TagMetaMap[id] || {}).name || id });
  const targetRef = (L, id, kind) => {
    if (!id) return null;
    if (kind === 'object' || (kind !== 'character' && kind !== 'container' && allObjs[id])) return { type: 'object', id, name: (allObjs[id] || {}).name || id };
    if (chars[id]) return { type: 'character', id, name: charNameOf(chars, id) };
    return { type: 'container', id, name: ctnName(id) || id };
  };
  function charNameOf(map, id) { return (map[id] || {}).name || id; }
  const refTargetSection = (ref) => !ref ? null : ref.type === 'character' ? 'Characters' : ref.type === 'object' ? 'Objects' : 'Containers';

  // Line helper for b4 opening/finale lines (same {character, place, dialogue} shape)
  const lineRefs = (lines) => (lines || []).map((l) => ({
    character: l.character ? cref(l.character) : null,
    place: l.place ? { id: l.place, name: (places[l.place] || {}).name || l.place } : null,
    dialogue: l.dialogue || '',
  }));

  // 1. Beta 4 tags + vocab link maps
  const v2b4Tags = {};
  const b4Tags = Object.entries(b4TagMap).map(([tid, vids]) => {
    for (const vid of vids) (v2b4Tags[vid] = v2b4Tags[vid] || []).push({ id: tid, name: (b4TagMetaMap[tid] || {}).name || tid });
    return {
      id: tid,
      name: (b4TagMetaMap[tid] || {}).name || tid,
      description: (b4TagMetaMap[tid] || {}).description || '',
      vocabRefs: vids.map((vid) => ({ id: vid, thai: (vocabById[vid] || {}).thai || vid, english: (vocabById[vid] || {}).english || '' })),
    };
  });

  // 2. Triplets (one per card; dedupe by cardId)
  const tripsList = Object.entries(tripsByCard).map(([cid, t]) => {
    const { vocabId, direction } = parseCardId(t.cardId || cid);
    const v = vocabById[vocabId] || {};
    const tagId = t.tag || '';
    const label = (t.anchorSpoken || '').slice(0, 60) || cid;
    return {
      id: t.cardId || cid,
      name: label,
      key: `${tagId}|${t.cardId || cid}`,
      tagId,
      tagRef: tref(tagId),
      cardId: t.cardId || cid,
      direction: direction || '',
      vocabId,
      vocabRef: vocabId ? { id: vocabId, thai: v.thai || vocabId, english: v.english || '' } : null,
      cardFront: direction === 'thai-eng' ? (v.thai || '') : (v.english || ''),
      cardBack: direction === 'thai-eng' ? (v.english || '') : (v.thai || ''),
      anchorSpoken: t.anchorSpoken || '',
      s1: t.s1 || '', s1Who: t.s1Who || 'frc',
      s2: t.s2 || '', s2Who: t.s2Who || 'other',
      gestureClass: t.gestureClass || '',
    };
  }).sort((a, b) => a.tagId.localeCompare(b.tagId) || a.vocabId.localeCompare(b.vocabId || '') || a.id.localeCompare(b.id));

  const tripsByTag = {};
  for (const t of tripsList) (tripsByTag[t.tagId] = tripsByTag[t.tagId] || []).push(t.id);

  // 3. Per-level b4 details, containers, action slots, and link graph
  const b4LevelDetails = [];
  const b4LevelSummaries = [];
  const b4ActionSlots = [];
  const links = { b4Tags: {}, triplets: {}, containers: {}, objects: {}, characters: {}, places: {}, b4Levels: {} };

  const addLink = (coll, id, text, target) => {
    if (!id || !target) return;
    (links[coll][id] = links[coll][id] || []).push({ text, target });
  };

  // Track containers by id (deduped across levels they appear in)
  const ctnMap = new Map();
  const registerCtn = (c, L, isB4, lid, ltitle, initialIds) => {
    if (!c || !c.id) return;
    let entry = ctnMap.get(c.id);
    if (!entry) {
      const cid = c.id;
      entry = {
        id: cid,
        name: c.name || cid,
        description: c.description || '',
        picture: c.picture || null,
        isB4,
        itemRefs: [],
        levelRefs: [],
      };
      ctnMap.set(cid, entry);
    }
    if (!entry.description && c.description) entry.description = c.description;
    if (!entry.picture && c.picture) entry.picture = c.picture;
    const haveIds = new Set(entry.itemRefs.map((x) => x.id));
    for (const iid of (initialIds || c.objectIds || [])) {
      if (!haveIds.has(iid)) { entry.itemRefs.push(oref(iid)); haveIds.add(iid); }
    }
    if (!entry.levelRefs.some((x) => x.id === lid)) entry.levelRefs.push({ id: lid, title: ltitle, isB4 });
    addLink('containers', c.id, `${isB4 ? 'Beta 4' : 'Level'} “${ltitle}” (${lid}) contains ${entry.name}`, { section: isB4 ? 'Beta 4 Levels' : 'Levels', id: lid });
  };

  const b3Ltitle = (lid) => (((state.levels || {})[lid] || {}).title || lid);
  for (const lid of Object.keys(state.levels || {})) {
    const L = state.levels[lid];
    if (!L) continue;
    for (const c of (L.containers || [])) {
      const ids = c.objectIds || ((L.charInventory || {})[c.id]) || [];
      registerCtn(c, L, false, lid, b3Ltitle(lid), ids);
    }
  }

  const stageTargetsByMedia = (L) => {
    const m = L.b4Media || {};
    const stgTargets = m.stageTargets || [];
    const stgs = ((L.quest || {}).stages) || [];
    return stgs.map((st, i) => targetRef(L, stgTargets[i] || st.target, st.target && st.target.type) || targetRef(L, st.target));
  };

  const stOrder = Object.keys(b4LevelsMap).sort();
  const epByLevel = {};
  for (const ep of b4Eps) if (ep && ep.level) epByLevel[ep.level] = ep.id;

  for (const lid of stOrder) {
    const L = b4LevelsMap[lid];
    if (!L) continue;
    const bf = L.b4Frc || {};
    const placeName = (places[L.location] || {}).name || L.location || '';
    const placePic = L.location && places[L.location] ? places[L.location].picture || null : null;
    const frcN = (chars[L.frc] || {}).name || L.frc || '';
    const labelL = L.b4Labels || { outer: (L.quest || {}).statement || '', mid: '', inner: '' };
    const bm = L.b4Media || {};
    const abstract = bm.abstractInfo || {};
    const stgs = ((L.quest || {}).stages) || [];
    const mediaTargets = stageTargetsByMedia(L);
    const outcomeArr = L.b4Outcomes || [];
    const laMap = L.b4LineA || {};
    const objs = L.objects || {};

    const stages = stgs.map((st, i) => {
      const item = oref(st.item);
      const target = targetRef(L, st.target, st.target && st.target.type) || { type: 'character', id: st.target, name: st.target };
      const stTargetSection = refTargetSection(target);
      const tpls = outcomeArr[i] || [];
      const stances = ['Give / arrange (generosity)', 'Lend / drop (reciprocity — loan)', 'Keep & ask (guarded inquiry)'];
      return {
        index: i + 1,
        id: st.id,
        objective: st.objective || '',
        item,
        target: { kind: target.type, ref: { id: target.id, name: target.name } },
        speaker: st.speaker ? cref(st.speaker) : null,
        line: st.line || '',
        clues: st.clues || [],
        abstractInfo: [abstract.innerInfo, abstract.midInfo, abstract.outerInfo][i] || '',
        mediaTargetRef: mediaTargets[i] ? { type: mediaTargets[i].type, id: mediaTargets[i].id, name: mediaTargets[i].name } : null,
        outcomes: [0, 1, 2].map((k) => {
          const tpl = tpls[k] || '';
          const preview = tpl.replace(/\{obj\}/g, item.name).replace(/\{target\}/g, target.name);
          return { stance: stances[k], template: tpl, preview };
        }),
      };
    });

    const actionPool = bf.actionPool || [];
    const slotsForLevel = actionPool.map((a) => {
      const uses = oref(a.uses);
      const tgt = targetRef(L, a.targetId, a.targetKind);
      const tag = tref(a.tag);
      const lineA = laMap[a.id] || '';
      const globalId = `${lid}:${a.id}`;
      const label = `${uses.name} · ${a.verbKey || a.kind}`;
      const slot = {
        id: globalId,
        slotId: a.id,
        levelId: lid,
        levelTitle: L.title || lid,
        name: label,
        kind: a.kind || 'gesture',
        verbKey: a.verbKey || '',
        gestureClass: a.gestureClass || '',
        uses,
        target: tgt ? { id: tgt.id, name: tgt.name, type: tgt.type } : null,
        tag: { id: a.tag || '', name: tag.name },
        lineA,
      };
      b4ActionSlots.push(slot);
      addLink('objects', a.uses, `${ltShort(L.title, lid)}: action slot ${a.id} uses ${uses.name}`, { section: 'Beta 4 Levels', id: lid });
      if (tgt) {
        const tcoll = tgt.type === 'character' ? 'characters' : tgt.type === 'object' ? 'objects' : null;
        if (tcoll) addLink(tcoll, tgt.id, `${ltShort(L.title, lid)}: action slot ${a.id} target`, { section: 'Beta 4 Levels', id: lid });
      }
      addLink('b4Tags', a.tag, `${ltShort(L.title, lid)}: action slot ${a.id} (${verbShort(a)})`, { section: 'Beta 4 Levels', id: lid });
      return {
        id: a.id,
        globalId,
        kind: a.kind || 'gesture',
        verbKey: a.verbKey || '',
        gestureClass: a.gestureClass || '',
        uses,
        target: slot.target,
        tag: { id: a.tag || '', name: tag.name },
        lineA,
      };
    });

    for (const c of (L.containers || [])) {
      const initialIds = (c.objectIds && c.objectIds.length ? c.objectIds : (L.charInventory || {})[c.id]) || [];
      registerCtn(c, L, true, lid, L.title || lid, initialIds);
    }
    addLink('characters', L.frc, `Beta 4 “${L.title}” — lead with goal prop ${(allObjs[bf.goalPropId] || {}).name || bf.goalPropId || ''}`, { section: 'Beta 4 Levels', id: lid });
    for (const cid of (L.cast || [])) addLink('characters', cid, `Beta 4 “${L.title}” — cast member`, { section: 'Beta 4 Levels', id: lid });
    addLink('places', L.location, `Beta 4 “${L.title}” — location`, { section: 'Beta 4 Levels', id: lid });

    const goalProp = bf.goalPropId ? oref(bf.goalPropId) : null;
    const rewardObj = bf.rewardId ? oref(bf.rewardId) : null;
    if (goalProp) addLink('objects', goalProp.id, `Beta 4 “${L.title}” — lead concrete goal prop`, { section: 'Beta 4 Levels', id: lid });
    if (rewardObj) addLink('objects', rewardObj.id, `Beta 4 “${L.title}” — personal reward won at conversion`, { section: 'Beta 4 Levels', id: lid });
    for (const oid of (bf.routineProps || [])) addLink('objects', oid, `Beta 4 “${L.title}” — lead routine prop`, { section: 'Beta 4 Levels', id: lid });
    for (const st of stgs) {
      if (st.item) addLink('objects', st.item, `Beta 4 “${L.title}” — quest stage tool`, { section: 'Beta 4 Levels', id: lid });
      if (st.target && chars[st.target]) addLink('characters', st.target, `Beta 4 “${L.title}” — quest stage target`, { section: 'Beta 4 Levels', id: lid });
    }

    // Tag links: which b4 levels and which triplets belong to each b4 tag
    const tagSlotIds = [];
    const tagSlots = (L.turns || []).map((t, i) => {
      const tid = t.tag || '';
      if (tid && !tagSlotIds.includes(tid)) tagSlotIds.push(tid);
      addLink('b4Tags', tid, `Beta 4 “${L.title}” — tag slot #${i + 1}`, { section: 'Beta 4 Levels', id: lid });
      const vids = b4TagMap[tid] || [];
      return { index: i + 1, id: t.id || `tslot_${i}`, tag: { id: tid, name: (b4TagMetaMap[tid] || {}).name || tid }, vocabRefs: vids.slice(0, 30).map((vid) => ({ id: vid, thai: (vocabById[vid] || {}).thai || vid, english: (vocabById[vid] || {}).english || '' })), vocabCount: vids.length };
    });

    b4LevelSummaries.push({ id: lid, title: L.title || lid, picture: placePic, locationName: placeName, frcName: frcN, episodeId: epByLevel[lid] || null });
    b4LevelDetails.push({
      id: lid,
      b4: true,
      title: L.title || lid,
      episodeId: epByLevel[lid] || null,
      location: L.location ? { id: L.location, name: placeName } : null,
      frc: L.frc ? cref(L.frc) : null,
      cast: (L.cast || []).map(cref),
      lekInventory: (L.lekInventory || []).map(oref),
      opening: lineRefs(L.opening),
      finale: lineRefs(L.finale),
      wonLine: L.wonLine || '',
      containers: (L.containers || []).map((c) => ({
        id: c.id, name: c.name, description: c.description || '', picture: c.picture || null,
        itemRefs: (c.objectIds || (L.charInventory || {})[c.id] || []).map(oref),
      })),
      objectsIndex: Object.fromEntries(Object.keys(objs).map((oid) => [oid, { name: (objs[oid] || {}).name || allObjs[oid]?.name || oid }])),
      objects: Object.entries(objs).map(([oid, o]) => ({ id: oid, name: o.name || oid, description: o.description || '', picture: o.picture || null })),
      labels: { outer: labelL.outer || '', mid: labelL.mid || '', inner: labelL.inner || '' },
      media: {
        innerInfo: abstract.innerInfo || '',
        midInfo: abstract.midInfo || '',
        outerInfo: abstract.outerInfo || '',
        candidateRefs: (bm.candidates || []).map((cid) => targetRef(L, cid) || { type: 'container', id: cid, name: cid }),
      },
      stages,
      frcB4: {
        goalProp,
        reward: rewardObj,
        goalPropTag: bf.goalPropTag ? tref(bf.goalPropTag) : null,
        acquireTag: bf.acquireTag ? tref(bf.acquireTag) : null,
        convertTag: bf.convertTag ? tref(bf.convertTag) : null,
        convertGoalTag: bf.convertGoalTag ? tref(bf.convertGoalTag) : null,
        routinePropRefs: (bf.routineProps || []).map(oref),
        acquireLines: bf.acquireLines || [],
        convertLines: bf.convertLines || [],
        postWinLines: bf.postWinLines || [],
      },
      tagSlots,
      actionSlots: slotsForLevel,
    });
  }

  // Links for b4Tags and triplets (built after all levels so tag->level and tag->triplet links complete)
  for (const tg of b4Tags) {
    const usedLevels = b4LevelDetails.filter((d) => d.tagSlots.some((ts) => ts.tag.id === tg.id)).map((d) => ({ id: d.id, title: d.title }));
    for (const ul of usedLevels) addLink('b4Tags', tg.id, `Beta 4 level “${ul.title}” — action tag`, { section: 'Beta 4 Levels', id: ul.id });
    for (const tripId of (tripsByTag[tg.id] || [])) {
      const t = tripsList.find((x) => x.id === tripId);
      addLink('b4Tags', tg.id, `Triplet for “${(t.anchorSpoken || '').slice(0, 36)}”`, { section: 'Triplets', id: tripId });
    }
  }
  for (const t of tripsList) {
    addLink('triplets', t.id, `Situation tag: ${t.tagRef.name}`, { section: 'Beta 4 Tags', id: t.tagId });
    const matchingLevels = b4LevelDetails.filter((d) => d.tagSlots.some((ts) => ts.tag.id === t.tagId));
    for (const ml of matchingLevels.slice(0, 12)) {
      addLink('triplets', t.id, `Tag slot in “${ml.title}”`, { section: 'Beta 4 Levels', id: ml.id });
    }
    // Action slots sharing this gestureClass — link to a sample of them plus the section
    const sameGc = b4ActionSlots.filter((s) => s.gestureClass === t.gestureClass).slice(0, 6);
    for (const s of sameGc) addLink('triplets', t.id, `Action slot (${t.gestureClass}): ${s.verbKey} ${s.uses.name} in ${s.levelId}`, { section: 'Action Slots', id: s.id });
  }

  // Vocab extras for existing Vocab detail pane: b4 tags + triplets on its cards
  const vocabExtras = {};
  for (const v of vocabItems) {
    const tIds = tripsList.filter((t) => t.vocabId === v.id).map((t) => ({ id: t.id, label: `${t.anchorSpoken.slice(0, 34)} (${t.direction === 'thai-eng' ? 'Thai→EN' : 'EN→Thai'})` }));
    vocabExtras[v.id] = { b4TagRefs: v2b4Tags[v.id] || [], tripletRefs: tIds };
  }

  // Object links merged from b4 containers too (so Objects detail shows container membership in b4)
  for (const entry of ctnMap.values()) {
    for (const it of entry.itemRefs) {
      if (entry.isB4) addLink('objects', it.id, `Held in container ${entry.name} (Beta 4)`, { section: 'Containers', id: entry.id });
    }
  }

  const containers = Array.from(ctnMap.values()).sort((a, b) => (a.isB4 === b.isB4 ? a.id.localeCompare(b.id) : a.isB4 ? 1 : -1));

  return {
    b4Tags,
    b4Triplets: tripsList,
    containers,
    b4Levels: b4LevelSummaries,
    b4LevelDetails,
    b4ActionSlots,
    links,
    vocabExtras,
  };
}

function ltShort(title, lid) { return `“${title || lid}”`; }
function verbShort(a) { return a.verbKey || a.kind || 'slot'; }
