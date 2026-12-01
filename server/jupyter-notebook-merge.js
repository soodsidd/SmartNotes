// Kept self-contained so the same merge runs in the injected Lab bridge and in Jest.
function notebookMergeRules() {
  const stable = (value) => JSON.stringify(value, (_, item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    return Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]]));
  });
  const same = (left, right) => left === right || stable(left) === stable(right);
  const text = (source) => Array.isArray(source) ? source.join('') : source ?? '';
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const normalizeCell = (cell) => {
    const { trusted, ...metadata } = cell.metadata ?? {};
    const normalized = { ...cell, source: text(cell.source), metadata };
    if (cell.cell_type === 'code') {
      normalized.outputs = (cell.outputs ?? []).map((output) => output.output_type === 'stream'
        ? { ...output, text: text(output.text) }
        : output);
      normalized.execution_count = cell.execution_count ?? null;
    }
    return normalized;
  };
  const contentKey = ({ id, ...cell }) => stable(cell);
  const newId = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(16)).join('-');

  // Lab assigns in-memory IDs to pre-4.5 files. Recover those IDs from
  // unchanged cells first, then match replacements within unchanged anchors.
  // An ambiguous delete/insert stays a delete/insert rather than guessing.
  const alignLegacyCells = (before, incoming) => {
    const knownIds = new Set(before.map((cell) => cell.id));
    const used = new Set(incoming.map((cell) => cell.id).filter(Boolean));
    if (incoming.every((cell) => cell.id) && (used.size === incoming.length)) return incoming;
    const byContent = new Map();
    for (const cell of before) {
      if (used.has(cell.id)) continue;
      const key = contentKey(cell);
      const matches = byContent.get(key) ?? [];
      matches.push(cell.id);
      byContent.set(key, matches);
    }
    const seen = new Set();
    const aligned = incoming.map((cell) => {
      const id = cell.id && !seen.has(cell.id) ? cell.id : byContent.get(contentKey(cell))?.shift();
      if (id) seen.add(id);
      return { ...cell, id };
    });
    const beforeIndex = new Map(before.map((cell, index) => [cell.id, index]));
    let previousBefore = -1;
    let previousIncoming = -1;
    for (let index = 0; index <= aligned.length; index++) {
      const nextBefore = index === aligned.length ? before.length : beforeIndex.get(aligned[index].id);
      if (nextBefore === undefined) continue;
      if (nextBefore - previousBefore === index - previousIncoming) {
        for (let offset = 1; offset < index - previousIncoming; offset++) {
          const candidate = before[previousBefore + offset].id;
          const cell = aligned[previousIncoming + offset];
          if (!cell.id && !seen.has(candidate)) {
            cell.id = candidate;
            seen.add(candidate);
          }
        }
      }
      previousBefore = nextBefore;
      previousIncoming = index;
    }
    for (const cell of aligned) {
      if (!cell.id) {
        do { cell.id = newId(); } while (knownIds.has(cell.id) || seen.has(cell.id));
        seen.add(cell.id);
      }
    }
    return aligned;
  };

  // Use the changed ordering of the cells common to all three versions as
  // the spine. Additions and cells surviving a one-sided deletion keep their
  // placement next to the nearest surviving neighbor.
  const addInOrder = (order, incoming) => {
    const known = new Set(order);
    let pending = [];
    for (const id of incoming) {
      if (known.has(id)) {
        if (pending.length) order.splice(order.indexOf(id), 0, ...pending);
        pending = [];
      } else {
        pending.push(id);
      }
    }
    order.push(...pending);
  };

  // Pairwise order changes compose unless the resulting order is cyclic.
  // Only needed when both sides reordered the surviving baseline cells.
  const combineOrder = (base, local, disk) => {
    const localIndex = new Map(local.map((id, i) => [id, i]));
    const diskIndex = new Map(disk.map((id, i) => [id, i]));
    const ranks = new Map(base.map((id) => [id, 0]));
    for (let i = 0; i < base.length; i++) {
      for (let j = i + 1; j < base.length; j++) {
        const first = base[i];
        const second = base[j];
        const later = localIndex.get(first) > localIndex.get(second) || diskIndex.get(first) > diskIndex.get(second)
          ? first : second;
        ranks.set(later, ranks.get(later) + 1);
      }
    }
    return new Set(ranks.values()).size === base.length
      ? base.slice().sort((a, b) => ranks.get(a) - ranks.get(b))
      : null;
  };

  const merge = (before, editor, file, choose = () => undefined, companionOutput = () => undefined) => {
    const conflicts = [];
    const base = before.cells.map(normalizeCell);
    const local = editor.cells.map(normalizeCell);
    const disk = alignLegacyCells(base, file.cells.map(normalizeCell));
    const index = (cells) => new Map(cells.map((cell, i) => [cell.id, { cell, i }]));
    const [baseIndex, localIndex, diskIndex] = [base, local, disk].map(index);
    const decide = (id, field, initial, mine, theirs) => {
      if (same(mine, theirs) || same(theirs, initial)) return mine;
      if (same(mine, initial)) return theirs;
      const position = localIndex.get(id)?.i ?? diskIndex.get(id)?.i ?? baseIndex.get(id)?.i;
      const conflict = { id, position, field, initial, mine, theirs };
      const choice = choose(conflict);
      if (choice === 'companion') return theirs;
      if (choice !== 'owner') conflicts.push(conflict);
      return mine;
    };
    const keys = (...records) => new Set(records.flatMap((record) => Object.keys(record ?? {})));
    const mergeMetadata = (id, initial = {}, mine = {}, theirs = {}) => Object.fromEntries(
      Array.from(keys(initial, mine, theirs), (key) => {
        // Kernel handshake metadata is maintained by Lab for this session.
        if (id === null && (key === 'kernelspec' || key === 'language_info')) return [key, mine[key] ?? theirs[key]];
        return [key, decide(id, 'Metadata: ' + key, initial[key], mine[key], theirs[key])];
      }).filter(([, value]) => value !== undefined)
    );
    const execution = (cell) => [cell.outputs, cell.execution_count];
    const merged = new Map();
    for (const id of new Set([...baseIndex.keys(), ...localIndex.keys(), ...diskIndex.keys()])) {
      const initial = baseIndex.get(id)?.cell;
      const mine = localIndex.get(id)?.cell;
      const theirs = diskIndex.get(id)?.cell;
      let cell;
      if (!initial || !mine || !theirs || mine.cell_type !== theirs.cell_type) {
        cell = decide(id, 'Cell contents', initial, mine, theirs);
      } else {
        cell = { id, cell_type: mine.cell_type };
        for (const field of keys(initial, mine, theirs)) {
          if (['id', 'cell_type', 'metadata', 'outputs', 'execution_count'].includes(field)) continue;
          const value = decide(id, field === 'source' ? 'Source' : field, initial[field], mine[field], theirs[field]);
          if (value !== undefined) cell[field] = value;
        }
        cell.metadata = mergeMetadata(id, initial.metadata, mine.metadata, theirs.metadata);
        if (cell.cell_type === 'code') {
          const output = companionOutput(mine, theirs)
            ?? decide(id, 'Outputs', execution(initial), execution(mine), execution(theirs));
          [cell.outputs, cell.execution_count] = output;
        }
      }
      if (cell) merged.set(id, cell);
    }

    const included = (cells) => cells.map((cell) => cell.id).filter((id) => merged.has(id));
    const common = (id) => baseIndex.has(id) && localIndex.has(id) && diskIndex.has(id);
    const [baseOrder, localOrder, diskOrder] = [base, local, disk].map((cells) => included(cells).filter(common));
    const order = same(baseOrder, localOrder) ? diskOrder
      : same(baseOrder, diskOrder) || same(localOrder, diskOrder) ? localOrder
        : combineOrder(baseOrder, localOrder, diskOrder)
          ?? decide(null, 'Cell order', baseOrder, localOrder, diskOrder);
    const ids = order.slice();
    addInOrder(ids, included(disk));
    addInOrder(ids, included(local));
    const metadata = mergeMetadata(null, before.metadata, editor.metadata, file.metadata);
    return {
      conflicts,
      disk: { ...file, cells: disk },
      document: { ...editor, metadata, cells: ids.map((id) => merged.get(id)) },
    };
  };

  return { clone, merge, normalizeCell, same, stable };
}

module.exports = { notebookMergeRules };
