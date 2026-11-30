#!/usr/bin/env node
'use strict';

// Codex Computer-OFF transport. The Smart Notes bridge watcher remains the
// authority for tool allowlists, capability checks, and managed API routing.
const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const readline = require('readline');
const { ALLOWED_TOOLS, WORKSPACE_TOOLS, DEEP_WORK_HOST_PAGE_TOOLS } = require('../../server/companion-log-form-bridge');

const root = process.argv[2];
const capability = process.argv[3] || '';
if (!root || !path.isAbsolute(root) || (capability && !/^dwc_[A-Za-z0-9_-]{43}$/.test(capability))) {
  process.stderr.write('Invalid companion bridge scope.\n');
  process.exit(1);
}
// SN-404: host-page tools are listed for Deep Work; the bridge watcher still
// rejects them unless the capability has a verified host page subtree.
const allowedTools = capability ? new Set([...WORKSPACE_TOOLS, ...DEEP_WORK_HOST_PAGE_TOOLS]) : ALLOWED_TOOLS;
const requestsDir = path.join(root, 'requests');
const responsesDir = path.join(root, 'responses');
const schemas = {
  workspace_source_create: {
    properties: { workspace: { type: 'string' }, path: { type: 'string' }, source: { type: 'string', description: 'UTF-8 file contents; for a new notebook, a valid empty nbformat v4 skeleton.' } },
    required: ['workspace', 'path', 'source'],
  },
  workspace_source_delete: {
    properties: { workspace: { type: 'string' }, path: { type: 'string' }, expectedRevision: { type: 'string' }, confirmPath: { type: 'string', description: 'Repeat the exact path only after the owner confirms deletion.' } },
    required: ['workspace', 'path', 'expectedRevision', 'confirmPath'],
  },
  workspace_source_move: {
    properties: { workspace: { type: 'string' }, path: { type: 'string' }, destinationPath: { type: 'string' }, expectedRevision: { type: 'string', description: 'The sha256 revision from a prior read; a truncated read is sufficient.' } },
    required: ['workspace', 'path', 'destinationPath', 'expectedRevision'],
  },
  workspace_git_diff: {
    properties: { workspace: { type: 'string' }, staged: { type: 'boolean' }, stat: { type: 'boolean' }, paths: { type: 'array', items: { type: 'string' } } },
    required: ['workspace'],
  },
  workspace_git_log: {
    properties: { workspace: { type: 'string' }, maxCount: { type: 'integer', minimum: 1, maximum: 100 }, paths: { type: 'array', items: { type: 'string' } } },
    required: ['workspace'],
  },
  workspace_git_stage: {
    properties: { workspace: { type: 'string' }, paths: { type: 'array', items: { type: 'string' }, description: 'Named repository-relative files you changed; never directories.' } },
    required: ['workspace', 'paths'],
  },
  workspace_git_unstage: {
    properties: { workspace: { type: 'string' }, paths: { type: 'array', items: { type: 'string' } } },
    required: ['workspace', 'paths'],
  },
  workspace_git_commit: {
    properties: { workspace: { type: 'string' }, message: { type: 'string' }, paths: { type: 'array', items: { type: 'string' }, description: 'The exact staged set; any other staged path refuses the commit.' } },
    required: ['workspace', 'message', 'paths'],
  },
  workspace_git_fetch: { properties: { workspace: { type: 'string' }, remote: { type: 'string' } }, required: ['workspace'] },
  workspace_git_pull: { properties: { workspace: { type: 'string' }, remote: { type: 'string' } }, required: ['workspace'] },
  workspace_git_push: {
    properties: {
      workspace: { type: 'string' },
      turnId: { type: 'string', description: 'companionTurnId of this turn.' },
      remote: { type: 'string' },
      dryRun: { type: 'boolean', description: 'Show what would be pushed without pushing.' },
    },
    required: ['workspace', 'turnId'],
  },
  workspace_cell_create: {
    properties: { workspace: { type: 'string' }, path: { type: 'string' }, expectedRevision: { type: 'string', description: 'The sha256 revision returned by the prior read or mutation.' }, cellType: { type: 'string', enum: ['markdown', 'code', 'raw'] }, source: { type: 'string' }, index: { type: 'integer' } },
    required: ['workspace', 'path', 'expectedRevision', 'cellType', 'source'],
  },
  // SN-432 navigation-only reveal tools. Specific descriptions below too, so a
  // model can discover them even when a persisted system prompt omits them.
  page_reveal: {
    properties: {
      path: { type: 'string', description: 'Vault-relative page path, e.g. "Notebook/Section/page.html".' },
      heading: { type: 'string', description: 'Rich-text page: heading text to scroll to (exact match preferred).' },
      text: { type: 'string', description: 'Rich-text page: short snippet copied from page_get; scrolls to the block containing it.' },
      blockIndex: { type: 'integer', minimum: 0, description: 'Rich-text page: zero-based top-level block index.' },
      occurrence: { type: 'integer', minimum: 1, description: 'Which match to use when several blocks match (default 1).' },
      cellId: { type: 'string', description: 'Jupyter page: cell id from jupyter_notebook_context.' },
      cellIndex: { type: 'integer', minimum: 0, description: 'Jupyter page: zero-based cell index (when cellId is absent).' },
      timeoutSeconds: { type: 'number', description: 'Wait budget for opening the page (default 20, max 60).' },
    },
    required: ['path'],
    anyOf: ['heading', 'text', 'blockIndex', 'cellId', 'cellIndex'].map(locator => ({ required: [locator] })),
  },
  workspace_cell_reveal: {
    properties: {
      workspace: { type: 'string', description: 'Deep Work capability (bound automatically on Deep Work turns).' },
      path: { type: 'string', description: 'Repository-relative .ipynb in this workspace.' },
      cellId: { type: 'string', description: 'Cell id from workspace_notebook_context.' },
      cellIndex: { type: 'integer', minimum: 0, description: 'Zero-based cell index (when cellId is absent).' },
      timeoutSeconds: { type: 'number', description: 'Wait budget (default 20, max 60).' },
    },
    required: ['workspace', 'path'],
    anyOf: [{ required: ['cellId'] }, { required: ['cellIndex'] }],
  },
};
const REVEAL_ERRORS = 'If the reveal fails (OWNER_TYPING, CELL_NOT_FOUND, NO_VISIBLE_VIEW, *_TIMEOUT), report the error and describe the location in words.';
const descriptions = {
  page_reveal: `Show the owner a location: scroll their visible Smart Notes view to a block of a rich-text page ({ path, heading | text | blockIndex }) or a cell of a Jupyter page ({ path, cellId | cellIndex }), highlight it, and move the caret/active cell there. Opens the page first if it is not active. Navigation only; never edits. Use when the owner asks "show me"/"where is", not after every edit. ${REVEAL_ERRORS}`,
  workspace_cell_reveal: `Show the owner a notebook cell in their open Deep Work JupyterLab. Pass the workspace capability, repository-relative .ipynb path, and cellId or zero-based cellIndex. The existing Lab activates the notebook if needed, then scrolls to and selects the cell. Switching away from unsaved edits returns JUPYTER_BLOCKED. Missing files return FILE_NOT_FOUND, and a closed workspace returns WORKSPACE_NOT_OPEN. ${REVEAL_ERRORS}`,
};

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function callBridge(tool, args) {
  if (!allowedTools.has(tool)) return { ok: false, code: 'TOOL_NOT_ALLOWED' };
  if (!args || typeof args !== 'object' || Array.isArray(args)) return { ok: false, code: 'INVALID_INPUT' };
  // This process is launched bound to exactly one capability and one bridge
  // folder, and the bridge watcher still authorizes only that capability. Bind
  // the call here so a model never has to transcribe the 43-character token;
  // miscopied tokens otherwise fail every Deep Work tool call.
  if (capability) args = { ...args, workspace: capability };
  const id = crypto.randomUUID();
  const request = path.join(requestsDir, `${id}.json`);
  const response = path.join(responsesDir, `${id}.json`);
  await fs.writeFile(`${request}.tmp`, JSON.stringify({ tool, args }), 'utf8');
  await fs.rename(`${request}.tmp`, request);
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    try { return JSON.parse(await fs.readFile(response, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    await sleep(50);
  }
  return { ok: false, code: 'BRIDGE_TIMEOUT', error: 'The Smart Notes bridge did not respond.' };
}

// Plot images from jupyter_cell_run are saved by the server under the vault's
// hidden cell-output folder; attach them as MCP image content so Codex sees them.
const CELL_IMAGE_MARKER = `${path.sep}.companion-images${path.sep}cell-outputs${path.sep}`;
const CELL_IMAGE_MAX_BYTES = 8 * 1024 * 1024;
function findRunImages(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 6) return [];
  if (Array.isArray(value.images) && value.images.every(item => item && typeof item.resolvedDiskPath === 'string')) return value.images;
  for (const child of Object.values(value)) {
    const found = findRunImages(child, depth + 1);
    if (found.length) return found;
  }
  return [];
}
async function cellRunImageContent(result) {
  const content = [];
  for (const image of findRunImages(result).slice(0, 8)) {
    const file = path.resolve(image.resolvedDiskPath);
    if (!file.includes(CELL_IMAGE_MARKER) || !/^image\/(png|jpeg|gif|webp)$/.test(String(image.mimeType))) continue;
    try {
      const bytes = await fs.readFile(file);
      if (bytes.length > 0 && bytes.length <= CELL_IMAGE_MAX_BYTES) content.push({ type: 'image', data: bytes.toString('base64'), mimeType: image.mimeType });
    } catch { /* the text result still lists the path */ }
  }
  return content;
}

function reply(id, result) { process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`); }
function error(id, code, message) { process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } })}\n`); }
async function handle(message) {
  if (message.id === undefined) return;
  if (message.method === 'initialize') {
    reply(message.id, { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'smart_notes_companion', version: '1.0.0' } });
  } else if (message.method === 'tools/list') {
    reply(message.id, { tools: [...allowedTools].map(name => ({
      name,
      description: descriptions[name] || `Smart Notes managed ${capability ? 'Deep Work workspace' : 'vault'} operation. Returns the bridge response as JSON.`,
      inputSchema: { type: 'object', ...schemas[name], additionalProperties: true },
    })) });
  } else if (message.method === 'tools/call') {
    const tool = message.params?.name;
    if (typeof tool !== 'string' || !allowedTools.has(tool)) {
      reply(message.id, { isError: true, content: [{ type: 'text', text: JSON.stringify({ ok: false, code: 'TOOL_NOT_ALLOWED' }) }] });
      return;
    }
    const result = await callBridge(tool, tool === 'page_image_read'
      ? { ...message.params?.arguments, includeImageData: true }
      : message.params?.arguments || {});
    if (tool === 'page_image_read' && result.ok === true) {
      const image = result.result?.result?.data;
      if (image?.dataBase64 && image?.mimeType) {
        const { dataBase64, ...metadata } = image;
        reply(message.id, { isError: false, content: [
          { type: 'text', text: JSON.stringify({ ...result, result: { ...result.result, result: { ...result.result.result, data: metadata } } }) },
          { type: 'image', data: dataBase64, mimeType: image.mimeType },
        ] });
        return;
      }
    }
    const images = tool === 'jupyter_cell_run' && result.ok === true ? await cellRunImageContent(result) : [];
    reply(message.id, { isError: result.ok !== true, content: [{ type: 'text', text: JSON.stringify(result) }, ...images] });
  } else {
    error(message.id, -32601, 'Method not found');
  }
}

readline.createInterface({ input: process.stdin }).on('line', line => {
  try { Promise.resolve(handle(JSON.parse(line))).catch(err => error(JSON.parse(line).id, -32603, err.message)); }
  catch { error(null, -32700, 'Parse error'); }
});
