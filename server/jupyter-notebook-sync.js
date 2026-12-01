// This function is injected into the Lab frame with the notebook merge rules.
function createNotebookSync(app, rules, report, isCurrent) {
  const { clone, merge, normalizeCell, same } = rules;
  const states = new WeakMap();
  const activeStates = new WeakMap();
  const companionOutputs = new WeakMap();
  const revisionHeader = 'x-smart-notes-notebook-revision';

  const enqueue = (state, work) => {
    const result = state.pending.then(work);
    state.pending = result.catch(() => {});
    return result;
  };

  // The shared model keeps IDs even when NotebookModel.toJSON() must strip
  // them from a pre-4.5 file on save.
  const snapshot = (context) => {
    const shared = context.model.sharedModel;
    return clone({ ...shared.toJSON(), cells: shared.cells.map((cell) => cell.toJSON()) });
  };

  const cancelled = () => Object.assign(new Error('Notebook save paused'), { name: 'ModalCancelError' });
  const request = async (context, path, method, revision, content) => {
    const settings = app.serviceManager.serverSettings;
    const url = new URL(settings.baseUrl + 'api/contents/' + path.split('/').map(encodeURIComponent).join('/'), location.href);
    if (url.origin !== location.origin) throw new Error('Unexpected notebook server origin.');
    if (method === 'GET') url.searchParams.set('type', 'notebook');
    const headers = { [revisionHeader]: revision };
    if (settings.token) headers.Authorization = 'token ' + settings.token;
    const xsrf = document.cookie.match(/(?:^|;\s*)_xsrf=([^;]*)/);
    if (xsrf) headers['X-XSRFToken'] = xsrf[1];
    if (content) headers['Content-Type'] = 'application/json';
    const response = await fetch(url, {
      method, headers, cache: 'no-store', body: content ? JSON.stringify(content) : undefined,
    });
    if (context.isDisposed || context.path !== path) throw cancelled();
    if (response.status === 409) return null;
    if (response.status === 304) return { revision: revision.slice('read:'.length) };
    const nextRevision = response.headers.get(revisionHeader);
    if (!response.ok || !nextRevision) throw new Error('JupyterLab could not synchronize the notebook (HTTP ' + response.status + ').');
    return { revision: nextRevision, model: await response.json() };
  };

  const syncMetadata = (model, before, after) => {
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (same(before[key], after[key])) continue;
      if (after[key] === undefined) model.deleteMetadata(key);
      else model.setMetadata(key, after[key]);
    }
  };

  // Apply only changed fields. Keeping the native cell and output models
  // alive keeps widget views, editor undo, caret and rendered outputs alive.
  const apply = (widget, before, after) => {
    const context = widget.context;
    const shared = context.model.sharedModel;
    const notebook = widget.content;
    const activeId = notebook.activeCell?.model?.id;
    const scroller = notebook.outerNode || notebook.node;
    const scrollTop = scroller?.scrollTop;
    const oldCells = before.cells.map(normalizeCell);
    const order = oldCells.map((cell) => cell.id);
    const kept = new Set(after.cells.map((cell) => cell.id));
    const oldById = new Map(oldCells.map((cell) => [cell.id, cell]));
    const trust = new Map(notebook.widgets.map((cell) => [cell.model.id, cell.model.trusted]));
    shared.transact(() => {
      for (let index = order.length - 1; index >= 0; index--) {
        if (!kept.has(order[index])) {
          shared.deleteCell(index);
          order.splice(index, 1);
        }
      }
      for (const [index, cell] of after.cells.entries()) {
        const existing = order.indexOf(cell.id, index);
        const old = oldById.get(cell.id);
        if (existing !== index || !old || old.cell_type !== cell.cell_type) {
          if (existing >= 0) {
            shared.deleteCell(existing);
            order.splice(existing, 1);
          }
          const metadata = { ...cell.metadata };
          // Trust is session state. Retain it only for unchanged live outputs.
          if (trust.get(cell.id) && old?.cell_type === cell.cell_type && same(old.outputs, cell.outputs)) metadata.trusted = true;
          shared.insertCell(index, clone({ ...cell, metadata }));
          order.splice(index, 0, cell.id);
          continue;
        }
        const model = shared.getCell(index);
        if (old.source !== cell.source) model.setSource(cell.source);
        syncMetadata(model, old.metadata, cell.metadata);
        if (!same(old.attachments, cell.attachments) && model.setAttachments) model.setAttachments(cell.attachments ?? {});
        if (cell.cell_type === 'code') {
          if (!same(old.outputs, cell.outputs)) model.setOutputs(clone(cell.outputs));
          if (model.execution_count !== cell.execution_count) model.execution_count = cell.execution_count;
        }
      }
      syncMetadata(shared, before.metadata ?? {}, after.metadata);
    }, false);
    const index = order.indexOf(activeId);
    if (index >= 0 && notebook.activeCellIndex !== index) notebook.activeCellIndex = index;
    if (scroller) scroller.scrollTop = scrollTop;
  };

  const closeConflict = (state) => {
    const dialog = state.dialog;
    state.dialog = null;
    dialog?.remove();
  };

  const showConflict = (state, conflict) => {
    if (!isCurrent(state.widget)) return;
    if (state.dialog && same(state.conflict, conflict)) return;
    closeConflict(state);
    state.conflict = conflict;
    const add = (node, type, text) => {
      const child = document.createElement(type);
      if (text !== undefined) child.textContent = text;
      node.appendChild(child);
      return child;
    };
    const dialog = add(document.body, 'dialog');
    dialog.setAttribute('aria-label', 'Notebook conflict');
    dialog.style.cssText = 'box-sizing:border-box;width:min(760px,calc(100% - 24px));max-height:85vh;overflow:auto;' +
      'color:var(--jp-ui-font-color1);background:var(--jp-layout-color1);border:1px solid var(--jp-border-color1);' +
      'border-radius:8px;padding:16px;font:var(--jp-ui-font-size1) var(--jp-ui-font-family);';
    const label = conflict.id ? 'Cell ' + (conflict.position + 1) + ' (' + conflict.id + ')' : 'Notebook';
    add(dialog, 'h2', label + ' · ' + conflict.field);
    add(dialog, 'p', state.widget.context.path + ' changed in the editor and on disk. Choose which version to keep.');
    const columns = add(dialog, 'div');
    columns.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:12px;';
    const version = (value) => value === undefined ? 'Removed'
      : typeof value === 'string' ? value : JSON.stringify(value, null, 2);
    for (const [title, value, choice, action] of [
      ['My version', conflict.mine, 'owner', 'Keep my version'],
      ['Companion version', conflict.theirs, 'companion', 'Keep Companion version'],
    ]) {
      const column = add(columns, 'section');
      add(column, 'h3', title);
      const preview = add(column, 'pre', version(value));
      preview.tabIndex = 0;
      preview.setAttribute('aria-label', title);
      preview.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere;overflow:auto;max-height:30vh;' +
        'padding:8px;background:var(--jp-layout-color2);';
      const button = add(column, 'button', action);
      button.className = 'jp-Dialog-button jp-mod-accept';
      button.onclick = () => {
        if (state.dialog !== dialog) return;
        state.choices.push({ conflict, choice });
        closeConflict(state);
        void sync(state.widget).then((ok) => {
          if (ok && state.saveRequested) void state.widget.context.save().catch(() => {});
        }).catch(() => report('JupyterLab could not synchronize this notebook. Save to retry.'));
      };
    }
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      closeConflict(state);
    });
    state.dialog = dialog;
    dialog.showModal();
  };

  const reconcile = async (state) => {
    const { widget } = state;
    const context = widget.context;
    const path = context.path;
    const disk = await request(context, path, 'GET', state.revision ? 'read:' + state.revision : 'read');
    if (context.isDisposed || context.path !== path) throw cancelled();
    if (disk.revision === state.revision) return true;
    const before = snapshot(context);
    const result = merge(
      state.baseline, before, disk.model.content,
      (conflict) => state.choices.find((entry) => same(entry.conflict, conflict))?.choice,
      (mine, theirs) => {
        const model = widget.content.widgets.find((cell) => cell.model.id === mine.id)?.model;
        const output = companionOutputs.get(model);
        if (output?.saved && mine.execution_count !== null && mine.execution_count === theirs.execution_count &&
            mine.source === theirs.source && same(output.cell, mine)) {
          // Keep the widget handles Lab received from this run's kernel.
          // The disk snapshot is still the new merge baseline.
          return mine.outputs.some((item) => item.data?.['application/vnd.jupyter.widget-view+json'])
            ? [mine.outputs, mine.execution_count] : [theirs.outputs, theirs.execution_count];
        }
      }
    );
    if (result.conflicts.length) {
      showConflict(state, result.conflicts[0]);
      return false;
    }
    apply(widget, before, result.document);
    state.baseline = result.disk;
    state.revision = disk.revision;
    state.choices = [];
    closeConflict(state);
    context._updateContentsModel({ ...disk.model, hash: disk.revision, hash_algorithm: 'sha256' });
    report(null);
    return true;
  };

  const sync = async (widget) => {
    const state = await bind(widget);
    if (!state) return false;
    return enqueue(state, () => reconcile(state));
  };

  const bind = (widget) => {
    const context = widget?.context;
    if (!context || typeof context._maybeSave !== 'function' || typeof context._updateContentsModel !== 'function' ||
        context.model.collaborative || !app.serviceManager?.serverSettings?.baseUrl) return null;
    if (states.has(context)) return states.get(context);
    const ready = Promise.resolve(context.ready).then(() => {
      if (context.isDisposed || !context.model.sharedModel?.cells) return null;
      const state = { widget, baseline: snapshot(context), revision: null, pending: Promise.resolve(), choices: [] };
      activeStates.set(context, state);
      const save = context._save.bind(context);
      const revert = context.revert.bind(context);
      context._save = () => enqueue(state, async () => {
        state.saved = null;
        try {
          return await save();
        } finally {
          if (state.saved && !context.isDisposed && !same(state.saved, snapshot(context))) context.model.dirty = true;
          state.saved = null;
        }
      });
      // Lab still owns Save/checkpoints/errors. Replace only its disk conflict
      // check, which otherwise asks to overwrite the entire notebook.
      context._maybeSave = async (options) => {
        for (let attempt = 0; attempt < 3; attempt++) {
          if (!await reconcile(state)) {
            state.saveRequested = true;
            throw cancelled();
          }
          const saved = snapshot(context);
          const response = await request(context, context.path, 'PUT', state.revision, {
            ...options, content: context.model.toJSON(),
          });
          if (!response) continue;
          state.baseline = saved;
          state.saved = saved;
          state.revision = response.revision;
          state.saveRequested = false;
          return { ...response.model, hash: response.revision, hash_algorithm: 'sha256' };
        }
        throw new Error('The notebook kept changing during Save. Try saving again.');
      };
      context.revert = () => enqueue(state, async () => {
        await revert();
        if (context.isDisposed) return;
        state.baseline = snapshot(context);
        state.revision = null;
        state.choices = [];
        state.saveRequested = false;
        closeConflict(state);
      });
      context.disposed?.connect(() => closeConflict(state));
      return state;
    });
    states.set(context, ready);
    return ready;
  };

  const hasUnsavedCells = (context) => {
    const state = activeStates.get(context);
    if (state) return !same(snapshot(context).cells.map(normalizeCell), state.baseline.cells.map(normalizeCell));
    return null;
  };

  const resolveRunTarget = (context, cell) => {
    if (!cell.cellId && Number.isInteger(cell.index)) {
      const id = activeStates.get(context)?.baseline.cells[cell.index]?.id;
      if (id) return { ...cell, cellId: id };
    }
    return cell;
  };

  const mayShowRunOutput = (context, model) => {
    const state = activeStates.get(context);
    if (!state) return true;
    const cell = normalizeCell(model.sharedModel.toJSON());
    const saved = state.baseline.cells.find((candidate) => candidate.id === cell.id);
    return !saved || (same(cell.outputs, normalizeCell(saved).outputs) && cell.execution_count === saved.execution_count)
      || same(companionOutputs.get(model)?.cell, cell);
  };

  const markRunOutput = (model, runId, saved = false) => {
    if (!model.sharedModel?.toJSON) return;
    if (saved) {
      const output = companionOutputs.get(model);
      if (output?.runId === runId) output.saved = true;
    } else {
      companionOutputs.set(model, { runId, saved, cell: clone(normalizeCell(model.sharedModel.toJSON())) });
    }
  };

  return { bind, sync, hasUnsavedCells, resolveRunTarget, mayShowRunOutput, markRunOutput };
}

module.exports = { createNotebookSync };
