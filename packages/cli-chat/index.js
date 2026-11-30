/**
 * cli-chat-node — Drop-in Node.js chat module powered by local CLI tools.
 *
 * Usage:
 *   const { createChatModule } = require('cli-chat-node');
 *   const chat = createChatModule(httpServer, io, {
 *     systemPrompt: '...',
 *     workingDirectory: __dirname,
 *     sandbox: 'readonly',        // 'none' | 'readonly' | 'editor' | 'full' | custom object
 *   });
 *
 *   // In your HTTP router:
 *   if (url.startsWith('/api/chat/')) { chat.handleRequest(req, res); return; }
 *
 * The module handles:
 *   - Provider discovery, auth checking
 *   - Chat send/cancel with SocketIO streaming
 *   - Image upload, URL content fetch
 *   - Settings load/save
 *   - CLI sandboxing (read-only by default)
 */

const { spawn, execSync } = require('child_process');
const crypto = require('crypto');
const fs     = require('fs');
const path   = require('path');
const os     = require('os');
const {
  resolveSandbox,
  claudeSandboxArgs,
  codexExecArgs,
  cursorHeadlessArgs,
  applyComputerAccess,
  computerAccessSessionKey,
  buildComputerAccessGuidance,
} = require('./sandbox');
const { createTraceLogger } = require('./trace-log');
const { createCommandTracker } = require('./command-activity');
const { createProviderCatalog } = require('./provider-catalog');
const { createCodexWarmPool } = require('./codex-warm');

// On Windows providers are launched through a cmd.exe shim (shell: true), so a
// plain proc.kill() ends only the shell and leaves the provider CLI running in
// the background after Stop. Kill the whole tree instead.
function killProcessTree(proc) {
  // SN-431: a turn on the shared warm Codex process is interrupted, never killed.
  if (proc && typeof proc.cancelWarmTurn === 'function') { proc.cancelWarmTurn(); return; }
  if (!proc || proc.pid === undefined) return;
  if (process.platform === 'win32') {
    try {
      execSync(`taskkill /PID ${Number(proc.pid)} /T /F`, { windowsHide: true, stdio: 'ignore' });
      return;
    } catch { /* already exited; fall back to the direct child */ }
  }
  try { proc.kill(); } catch {}
}

function normalizePinnedCompanionModels(value) {
  if (!Array.isArray(value)) return [];
  const pins = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object' ||
        typeof entry.providerId !== 'string' || typeof entry.model !== 'string' || typeof entry.effort !== 'string') continue;
    const pin = { providerId: entry.providerId.trim(), model: entry.model.trim(), effort: entry.effort.trim() };
    if (!pin.providerId || !pin.model || pins.some((existing) =>
      existing.providerId === pin.providerId && existing.model === pin.model && existing.effort === pin.effort)) continue;
    pins.push(pin);
    if (pins.length === 3) break;
  }
  return pins;
}

// pdf-parse (v2) is used for server-side text extraction from PDF attachments.
// Loaded lazily so the module still starts if the package is absent.
let _PdfParser = null;
let _pdfParserResolved = false;
function getPdfParser() {
  if (_pdfParserResolved) return _PdfParser;
  _pdfParserResolved = true;
  try {
    const m = require('pdf-parse');
    _PdfParser = m.PDFParse || null;
  } catch {
    _PdfParser = null;
  }
  return _PdfParser;
}

/* ──────────────────── Default Config ─────────────────────────── */

const DEEP_WORK_TRANSCRIPT_MESSAGES = 16;
const DEEP_WORK_TRANSCRIPT_MESSAGE_CHARS = 4096;
// SN-430: sent instead of the page on a resumed provider session that already
// holds this exact page context from an earlier completed turn.
const UNCHANGED_PAGE_CONTEXT_NOTE = 'Current note content: unchanged since your previous turn in this conversation, so it is not repeated here. Use the copy you already have; call page_get only if you need to re-read it.';

const DEFAULTS = {
  systemPrompt: 'You are a friendly, conversational AI assistant. Be helpful and natural in conversation.',
  workingDirectory: process.cwd(),
  projects: null,              // optional project catalog for per-project cwd/context
  uploadDir: path.join(os.tmpdir(), 'cli_chat_uploads'),
  stateDir: null,              // path to mutable runtime state (jobs/history/sessions/usage)
  configPath: null,            // path to JSON settings file (optional)
  urlPrefix: '/api/chat',
  maxBodySize: 200 * 1024,
  requestTimeout: 0,           // deprecated alias for idleKillMs (0 = disabled)
  idleWarningMs: 30_000,
  idleKillMs: 0,               // 0 = no idle-kill (codex/claude tool calls can run silently for >90s)
  providerExitGraceMs: 10_000, // SN-429: after a provider's completion event, kill it if it has not exited by then
  codexWarmProcess: false,     // SN-431: run Computer-OFF Codex turns on a warm `codex app-server` (Smart Notes enables it)
  codexWarmIdleMs: 10 * 60_000, // SN-431: shut the warm Codex process down after this long without turns
  maxHistoryJobs: 20,
  urlFetchMaxChars: 8000,
  verbose: true,
  sandbox: 'readonly',         // sandbox profile — see sandbox.js
  providers: null,             // custom provider config (or auto-detect)
  providerCatalogUrl: null,    // AV sidecar catalog endpoint
  providerCatalogFetch: null,  // injectable fetch for tests
  agent: null,                 // { name?, instructions?, sandbox? } | null
  recoverInterruptedOnStartup: null,
  traceFilePath: null,
  traceBootId: '',
  traceLogger: null,
};

/* ──────────────────── Agent Resolution ───────────────────────── */

/**
 * Resolve agent config into { name, instructions, sandbox } or null.
 * Accepts:
 *   - falsy            → no agent override
 *   - string           → inline instructions
 *   - object           → { name?, instructions?, sandbox? }
 */
function resolveAgent(agentCfg) {
  if (!agentCfg) return null;

  if (typeof agentCfg === 'string') {
    return {
      name: 'Custom Agent',
      instructions: agentCfg.trim(),
      sandbox: null,
    };
  }

  if (typeof agentCfg === 'object') {
    return {
      name: agentCfg.name || 'Custom Agent',
      instructions: typeof agentCfg.instructions === 'string' ? agentCfg.instructions.trim() : '',
      sandbox: agentCfg.sandbox || null,
    };
  }

  return null;
}

const ALLOWED_IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg']);
const ALLOWED_UPLOAD_EXT = new Set([...ALLOWED_IMAGE_EXT, '.pdf']);
const UPLOAD_MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
};
const STALE_RUNNING_GRACE_MS = 5_000;
const SYNTHETIC_TOOL_TRANSCRIPT_RE = /^\s*\[tool:\s*[^\]]+\]/i;

/* ──────────────────── Helpers ────────────────────────────────── */

function normalizeBrowserOrigin(value) {
  try {
    const url = new URL(String(value || '').trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : '';
  } catch {
    return '';
  }
}

function normalizeBoundPort(value) {
  const port = Number.parseInt(String(value ?? ''), 10);
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : 0;
}

function resolveCompanionApiTarget({ boundPort, browserOrigin } = {}) {
  let configuredPort = boundPort;
  if (typeof configuredPort === 'function') {
    try { configuredPort = configuredPort(); } catch { configuredPort = 0; }
  }
  const port =
    normalizeBoundPort(configuredPort) ||
    normalizeBoundPort(typeof globalThis !== 'undefined' && globalThis._smartNotesListenPort) ||
    normalizeBoundPort(process.env.PORT) ||
    normalizeBoundPort(process.env.SMART_NOTES_PORT);
  return {
    browserOrigin: normalizeBrowserOrigin(browserOrigin),
    port,
    apiBaseUrl: port ? `http://127.0.0.1:${port}` : '',
  };
}

const DEEP_WORK_CONTEXT_MARKER = 'Smart Notes Deep Work operating context:';
const DEEP_WORK_CAPABILITY_PATTERN = /^dwc_[A-Za-z0-9_-]{43}$/;

function extractDeepWorkCapability(appContext) {
  const context = String(appContext || '');
  if (!context.includes(DEEP_WORK_CONTEXT_MARKER)) return null;
  const capability = context.match(/^- workspaceCapability:\s*(\S+)\s*$/mi)?.[1] || '';
  return DEEP_WORK_CAPABILITY_PATTERN.test(capability) ? capability : '';
}

function rewriteCompanionAppContext(appContext, target) {
  let context = String(appContext || '').trim();
  const deepWorkCapability = extractDeepWorkCapability(context);
  const isDeepWork = deepWorkCapability !== null;
  // SN-404: page-bound folders name a server-verified host page in context.
  const hostPagePath = isDeepWork ? (context.match(/^- Host Smart Notes page:\s*(.+?)(?:\s+\(".*"\))?\s*$/mi)?.[1] || '') : '';
  const markerOrigin = context.match(/^- (?:browserOrigin|apiBaseUrl)[^:]*:\s*(https?:\/\/\S+)\s*$/mi)?.[1] || '';
  const browserOrigin = target.browserOrigin || normalizeBrowserOrigin(markerOrigin);
  const companionBridgeRoot = String(target.companionBridgeRoot || '').trim();
  const codexMcp = target.codexMcp === true;

  // A stale PWA can still submit the former apiBaseUrl line. Remove connection
  // metadata owned by the browser, rewrite any embedded remote URLs, and append
  // one server-authoritative loopback contract.
  context = context
    .replace(/^- (?:browserOrigin|apiBaseUrl)[^\r\n]*$/gmi, '')
    .replace(/^- Vault tool shell:[^\r\n]*$/gmi, '')
    .replace(/^- Shell-less editor sandbox:[^\r\n]*$/gmi, '')
    .replace(/^- companionTurnId:[^\r\n]*$/gmi, '')
    .replace(/^- For page_get\/page_write, the sandboxed vault bridge[^\r\n]*$/gmi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (companionBridgeRoot) {
    context = context
      .split('.smart-notes-companion-log-form-bridge/requests/<unique-id>.json')
      .join(path.join(companionBridgeRoot, 'requests', '<unique-id>.json'))
      .split('.smart-notes-companion-log-form-bridge/responses/<unique-id>.json')
      .join(path.join(companionBridgeRoot, 'responses', '<unique-id>.json'));
  }
  if (browserOrigin && target.apiBaseUrl) {
    context = context.split(browserOrigin).join(target.apiBaseUrl);
  }

  const connectionLines = isDeepWork ? [
    'Host-side Deep Work connection (server-authoritative):',
    browserOrigin
      ? `- browserOrigin (browser-visible only; never call from host tools): ${browserOrigin}`
      : '- browserOrigin: unavailable (not needed by host tools)',
    target.apiBaseUrl
      ? `- apiBaseUrl (host-local Smart Notes server): ${target.apiBaseUrl}`
      : '- apiBaseUrl: unavailable because the server bound port could not be resolved',
    companionBridgeRoot
      ? codexMcp
        ? `- Codex Computer-OFF: call the smart_notes_companion MCP workspace_* tools (and, when a host page is named, its page_* tools) directly and read their returned JSON. Do not Write/Read bridge files. The Codex read-only filesystem sandbox restricts direct file access; it does not determine whether these managed MCP tools can edit. When Access above is editable, attempt workspace_cell_edit or the relevant workspace_* mutation through MCP before claiming a write restriction. Report the actual tool error if it refuses. Every call must carry workspace ${JSON.stringify(deepWorkCapability)}. Create an empty .ipynb skeleton with workspace_source_create, then add cells with workspace_cell_create using each returned revision. jupyter_cell_run also needs turnId from companionTurnId below. Git uses the workspace_git_* tools (never a shell); workspace_git_push also needs turnId and pushes in one call when the owner's message asked to push.`
        : `- Exact capability-bound bridge paths (use these literal absolute paths; do not search, inspect a README, or resolve them against cwd, the vault root, or the disk workspace): Write { tool, args } to ${path.join(companionBridgeRoot, 'requests', '<unique-id>.json')}, then Read ${path.join(companionBridgeRoot, 'responses', '<unique-id>.json')}. If the response is not present yet, retry only that same response path briefly. This bridge accepts only workspace_source_list, workspace_source_read, workspace_source_create, workspace_source_edit, workspace_source_move, workspace_source_delete, workspace_annotations_get, workspace_annotations_put, workspace_notebook_context, workspace_cell_create/edit/reorder/delete, workspace_cell_reveal, jupyter_cell_run, and workspace_git_status/diff/log/stage/unstage/commit/fetch/pull/push (plus page_get/page_image_read/page_children/page_create/page_write/page_edit for a named host page subtree); every request must carry workspace ${JSON.stringify(deepWorkCapability)}. workspace_source_move takes path, unused destinationPath, and expectedRevision from a bounded read; it returns the final paths and revision without needing the full source. workspace_source_delete is irreversible: summarize the named file and wait for the owner's explicit confirmation, then pass its current expectedRevision and repeat its exact path as confirmPath. jupyter_cell_run also needs turnId from companionTurnId below and a repository-relative .ipynb path. Author .ipynb cells with the workspace_cell_* tools, not hand-written nbformat JSON. Git runs only through the workspace_git_* tools (never a shell or cwd switch); workspace_git_push also needs turnId; when the owner's message asks to push (for example "commit and push"), push in that same turn with one call. Do not ask for a second confirmation.`
      : '- Capability-bound shell-less bridge is unavailable for this turn.',
    hostPagePath
      ? `- This turn is isolated to the active disk workspace plus its host Smart Notes page ${hostPagePath} and that page's children. Use page_children with path = host page (or a returned child path) to discover existing children before asking the owner for a path. page_get, page_image_read, page_children, page_create (parentPath = host or child page), page_write, and page_edit are accepted only for that subtree and must carry the workspace capability; all other vault page/tree/Jupyter-note tools stay outside its authority.`
      : '- This turn is isolated to the active disk workspace. Vault page/tree/Jupyter-note tools are outside its authority and must not be used for discovery, reads, creation, or edits, even when prior conversation mentions a similarly named vault page.',
    '- Never switch provider cwd to the disk workspace, probe processes, assume port 3002, or call browserOrigin. Use only the capability-authenticated workspace API/bridge operations above. The sole direct file-read exceptions are an image-capable Read on a resolvedDiskPath returned by an authorized page_image_read or in jupyter_cell_run run.images (plot outputs); do not read other vault paths.',
  ] : [
    'Host-side companion connection (server-authoritative):',
    browserOrigin
      ? `- browserOrigin (browser-visible only; never call from host tools): ${browserOrigin}`
      : '- browserOrigin: unavailable (not needed by host tools)',
    target.apiBaseUrl
      ? `- apiBaseUrl (host-local Smart Notes server): ${target.apiBaseUrl}`
      : '- apiBaseUrl: unavailable because the server bound port could not be resolved',
    target.port
      ? `- Vault tool shell: use inherited PORT=${target.port} / SMART_NOTES_PORT=${target.port} with node scripts/vault-tool.mjs.`
      : '- Vault tool shell: requires the server-inherited PORT/SMART_NOTES_PORT.',
    companionBridgeRoot
      ? codexMcp
        ? '- Codex Computer-OFF: call smart_notes_companion MCP vault tools directly and read their returned JSON. Do not Write/Read bridge files. Managed vault edits still work through those tools.'
        : `- Exact shell-less companion bridge paths (use these literal absolute paths; do not search, inspect a README, or resolve them against cwd, the vault root, or resolvedDiskPath): Write { tool, args } to ${path.join(companionBridgeRoot, 'requests', '<unique-id>.json')}, then Read ${path.join(companionBridgeRoot, 'responses', '<unique-id>.json')}. If the response is not present yet, retry only that same response path briefly. The bridge accepts the existing vault tools, including the four spreadsheet tools, plus workspace_source_list, workspace_source_read, workspace_source_create, workspace_source_edit, workspace_annotations_get, workspace_annotations_put, workspace_notebook_context, workspace_cell_create/edit/reorder/delete, and workspace_cell_reveal; workspace tools require the server-issued capability from app_context and route only to /api/workspace/*.`
      : '- Shell-less vault bridge: use .smart-notes-companion-log-form-bridge in the Smart Notes app workspace.',
    codexMcp
      ? '- Use only the smart_notes_companion MCP tools for vault operations on this Computer-OFF turn. Do not probe processes, assume port 3002, call browserOrigin, or fall back to direct filesystem edits.'
      : '- Use apiBaseUrl for page_get/page_write when POST or the vault-tool shell is available; otherwise use the shell-less vault bridge. For Deep Work, never switch provider cwd to the project root: use only capability-authenticated workspace_* bridge/API operations. Do not probe processes, assume port 3002, call browserOrigin, or fall back to direct filesystem edits.',
  ];
  return [context, connectionLines.join('\n')].filter(Boolean).join('\n\n');
}

function buildCompanionProviderEnv(baseEnv, boundPort, turnId = '') {
  const port = normalizeBoundPort(boundPort);
  return {
    ...baseEnv,
    ...(port ? { PORT: String(port), SMART_NOTES_PORT: String(port) } : {}),
    // SN-377: vault-tool.mjs forwards this so host tools know the calling turn/thread.
    ...(turnId ? { SMART_NOTES_TURN_ID: String(turnId) } : {}),
  };
}

function which(cmd) {
  try {
    const r = execSync(
      process.platform === 'win32' ? `where ${cmd}` : `which ${cmd}`,
      { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }
    );
    return r.trim().split('\n')[0].trim();
  } catch { return null; }
}

/**
 * Claude receives the full Smart Notes system prompt (agent instructions, vault
 * tools, page context). Passing it via --system-prompt blows past the Windows
 * cmd.exe ~8 KB command-line limit. Deliver through --system-prompt-file instead.
 */
function writeClaudeSystemPromptFile(systemPrompt, chatId) {
  const filePath = path.join(os.tmpdir(), `cli-chat-claude-sp-${chatId}.txt`);
  fs.writeFileSync(filePath, String(systemPrompt || ''), 'utf8');
  return filePath;
}

function removeClaudeSystemPromptFile(filePath) {
  if (!filePath) return;
  try { fs.unlinkSync(filePath); } catch {}
}

function buildClaudeSystemPromptArgs(systemPrompt, chatId) {
  const normalized = String(systemPrompt || '');
  if (!normalized.trim()) {
    return { args: [], cleanup: null, viaFile: false };
  }
  const filePath = writeClaudeSystemPromptFile(normalized, chatId);
  return {
    args: ['--system-prompt-file', filePath],
    cleanup: () => removeClaudeSystemPromptFile(filePath),
    viaFile: true,
  };
}

/**
 * Resolve how to invoke cursor-agent.  On Windows, bypass the .cmd shim and
 * invoke node.exe + index.js directly to avoid the 8 KB cmd.exe command-line
 * limit for long prompts.  Returns null if cursor-agent is not installed.
 */
function getCursorAgentSpec() {
  // Verify cursor-agent is on PATH at all
  const onPath = which('cursor-agent');
  if (!onPath) return null;

  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA
      || path.join(process.env.USERPROFILE || os.homedir(), 'AppData', 'Local');
    const versionsDir = path.join(localAppData, 'cursor-agent', 'versions');
    try {
      const entries = fs.readdirSync(versionsDir)
        .filter(e => /^\d{4}\.\d{1,2}\.\d{1,2}-[a-f0-9]+$/.test(e))
        .sort((a, b) => {
          const toNum = s => {
            const [date] = s.split('-');
            const [y, m, d] = date.split('.');
            return parseInt(y) * 10000 + parseInt(m) * 100 + parseInt(d);
          };
          return toNum(b) - toNum(a);
        });
      const latest = entries[0];
      if (latest) {
        const nodePath = path.join(versionsDir, latest, 'node.exe');
        const indexPath = path.join(versionsDir, latest, 'index.js');
        if (fs.existsSync(nodePath) && fs.existsSync(indexPath)) {
          // Invoke node.exe directly — no shell escaping, no 8K limit
          return { cmd: nodePath, baseArgs: [indexPath], shell: false, displayCommand: 'cursor-agent' };
        }
      }
    } catch {}
  }

  // Fallback: use cursor-agent command directly
  return { cmd: 'cursor-agent', baseArgs: [], shell: process.platform === 'win32', displayCommand: 'cursor-agent' };
}

function decodeJwtPayload(token) {
  try {
    const parts = String(token || '').split('.');
    if (parts.length < 2) return null;
    const normalized = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
    return JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
  } catch {
    return null;
  }
}

function getCodexAuthState() {
  const envKey = process.env.CODEX_API_KEY || process.env.OPENAI_API_KEY;
  if (envKey) return { ok: true, mode: 'api-key' };

  const authPath = path.join(os.homedir(), '.codex', 'auth.json');
  try {
    const auth = JSON.parse(fs.readFileSync(authPath, 'utf8'));
    const fileKey = typeof auth.OPENAI_API_KEY === 'string' ? auth.OPENAI_API_KEY.trim() : '';
    if (fileKey) return { ok: true, mode: 'api-key' };

    const token = auth?.tokens?.access_token || auth?.tokens?.id_token || auth?.tokens?.refresh_token;
    if (!token) return { ok: false, error: "Not logged in. Open Codex or run 'codex login'." };

    const payload = decodeJwtPayload(auth?.tokens?.access_token || auth?.tokens?.id_token);
    return {
      ok: true,
      mode: 'chatgpt',
      email: payload?.['https://api.openai.com/profile']?.email || payload?.email || '',
    };
  } catch {
    return { ok: false, error: "Not logged in. Open Codex or run 'codex login'." };
  }
}

function getCodexCommandSpec(commandOverride = '') {
  const override = String(commandOverride || '').trim();
  const useShell = cmd => process.platform === 'win32' && /\.(cmd|bat)$/i.test(cmd);

  if (override) {
    return {
      cmd: override,
      baseArgs: [],
      shell: useShell(override),
      displayCommand: override,
    };
  }

  const codexCmd = process.platform === 'win32' ? which('codex.cmd') : which('codex');
  if (codexCmd && !/\\Program Files\\WindowsApps\\/i.test(codexCmd)) {
    return {
      cmd: process.platform === 'win32' ? 'codex.cmd' : codexCmd,
      baseArgs: [],
      shell: process.platform === 'win32',
      displayCommand: 'codex',
    };
  }

  const npx = process.platform === 'win32' ? (which('npx.cmd') || 'npx.cmd') : (which('npx') || 'npx');
  if (!npx) return null;

  return {
    cmd: process.platform === 'win32' ? 'npx.cmd' : npx,
    baseArgs: ['-y', '@openai/codex'],
    shell: process.platform === 'win32',
    displayCommand: 'npx @openai/codex',
  };
}

function normalizeHistoryMessage(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const role = String(entry.role || '').trim().toLowerCase();
  if (!role) return null;
  return {
    ...entry,
    role,
    content: typeof entry.content === 'string'
      ? entry.content
      : entry.content == null
        ? ''
        : String(entry.content),
  };
}

function isPersistentHistoryStatus(entry) {
  const code = String(entry && (entry.code || entry.statusCode) || '');
  const kind = String(entry && entry.kind || '');
  return code === 'cancelled'
    || code === 'interrupted'
    || code === 'idle_warning'
    || code === 'idle_timeout'
    || kind === 'cancelled'
    || kind === 'interrupted'
    || kind === 'idle_warning'
    || kind === 'timeout';
}

function isLegacyVerboseHistoryTrace(entry) {
  const content = String(entry && entry.content || '');
  if (entry?.role !== 'system') return false;
  return content.indexOf('_Thinking_:') === 0
    || content === '_Thinking…_'
    || content.indexOf('▶ **') === 0
    || content.indexOf('Tool result from **') === 0;
}

function isVerboseHistoryTrace(entry) {
  return entry?.verboseTrace === true
    || entry?.eventType === 'thinking'
    || entry?.eventType === 'tool_call'
    || entry?.eventType === 'tool_result'
    || (entry?.eventType === 'status' && !isPersistentHistoryStatus(entry))
    || isLegacyVerboseHistoryTrace(entry);
}

function isSyntheticToolTranscriptEntry(entry) {
  if (!entry || (entry.role !== 'assistant' && entry.role !== 'system')) return false;
  const content = String(entry.content || '').trim();
  if (!content) return false;
  return SYNTHETIC_TOOL_TRANSCRIPT_RE.test(content);
}

function sanitizeStoredHistory(messages) {
  if (!Array.isArray(messages)) return [];
  return messages
    .map(normalizeHistoryMessage)
    .filter(Boolean)
    .filter((entry) => !isVerboseHistoryTrace(entry))
    .filter((entry) => !isSyntheticToolTranscriptEntry(entry));
}

function sanitizeConversationHistory(messages) {
  return sanitizeStoredHistory(messages)
    .filter((entry) => entry.role === 'user' || entry.role === 'assistant')
    .map((entry) => ({
      role: entry.role,
      content: entry.content,
    }));
}

function getProviderModelKey(provider) {
  if (provider === 'claude') return 'claudeModel';
  if (provider === 'ghcopilot') return 'ghcopilotModel';
  if (provider === 'codex') return 'codexModel';
  if (provider === 'cursor') return 'cursorModel';
  return 'model';
}

function getProviderEffortKey(provider) {
  if (provider === 'ghcopilot') return 'ghcopilotEffort';
  if (provider === 'codex') return 'codexEffort';
  if (provider === 'cursor') return 'cursorEffort';
  return '';
}

function getProviderModel(settings, provider) {
  const modelKey = getProviderModelKey(provider);
  return (settings?.[modelKey] || settings?.model || '').trim();
}

function getProviderEffort(settings, provider) {
  const effortKey = getProviderEffortKey(provider);
  return effortKey ? (settings?.[effortKey] || '').trim() : '';
}

function getProviderEffortForModel(settings, provider, model) {
  const normalizedModel = String(model || '').trim().toLowerCase();
  if (provider === 'ghcopilot' && normalizedModel === 'auto') return '';
  return resolveProviderEffort(settings, provider);
}

function uniqueStrings(values) {
  const seen = new Set();
  const result = [];
  for (const value of values || []) {
    const normalized = String(value || '').trim();
    if (!normalized) continue;
    const key = normalized.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(normalized);
  }
  return result;
}

function normalizeProjectDescriptor(project) {
  if (!project || typeof project !== 'object') return null;
  const id = String(project.id || project.key || '').trim();
  if (!id) return null;

  const name = String(project.name || project.label || id).trim() || id;
  const repoRoot = String(
    project.repoRoot
    || project.repo_root
    || project.directory
    || project.workingDirectory
    || ''
  ).trim();
  if (!repoRoot) return null;

  return {
    id,
    name,
    repoRoot: path.resolve(repoRoot),
    instructions: typeof project.instructions === 'string' ? project.instructions.trim() : '',
  };
}

function normalizeProjectList(projects) {
  if (!Array.isArray(projects)) return [];
  const seen = new Set();
  const result = [];
  for (const project of projects) {
    const normalized = normalizeProjectDescriptor(project);
    if (!normalized) continue;
    const key = normalized.id.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(normalized);
  }
  return result;
}

function sanitizeScopeKeyFragment(value) {
  const trimmed = String(value || '').trim();
  if (!trimmed) return '';
  return trimmed.replace(/[^a-zA-Z0-9._-]+/g, '_');
}

function buildScopeKey(appId, projectId) {
  const base = sanitizeScopeKeyFragment(appId) || 'chat';
  const project = sanitizeScopeKeyFragment(projectId);
  return project ? `${base}__${project}` : base;
}

function quoteShellArg(value) {
  return `"${String(value || '').replace(/(["\\$`])/g, '\\$1')}"`;
}

function captureCommandOutput(command, args = []) {
  const fullCommand = [quoteShellArg(command), ...args.map(quoteShellArg)].join(' ');
  try {
    return execSync(fullCommand, {
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 10_000,
      windowsHide: true,
    });
  } catch (error) {
    const stdout = typeof error?.stdout === 'string' ? error.stdout : String(error?.stdout || '');
    const stderr = typeof error?.stderr === 'string' ? error.stderr : String(error?.stderr || '');
    return stdout || stderr || '';
  }
}

function parseCursorModelsOutput(output) {
  const matches = [];
  for (const line of String(output || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('Available models')) continue;
    const match = trimmed.match(/^([a-z0-9][a-z0-9._-]*)\s+-/i);
    if (match?.[1]) matches.push(match[1]);
  }
  return uniqueStrings(matches);
}

// SN-431: `codex exec --help` is a process spawn on the turn path; cache the
// answer per command for a few minutes.
const CODEX_WEB_SEARCH_PROBE_TTL_MS = 10 * 60_000;
const codexWebSearchProbeCache = new Map();
function codexSupportsWebSearchConfig(codexSpec) {
  if (!codexSpec) return false;
  const cacheKey = JSON.stringify([codexSpec.cmd, codexSpec.baseArgs || []]);
  const cached = codexWebSearchProbeCache.get(cacheKey);
  if (cached && Date.now() - cached.at < CODEX_WEB_SEARCH_PROBE_TTL_MS) return cached.value;
  const helpText = captureCommandOutput(codexSpec.cmd, [...(codexSpec.baseArgs || []), 'exec', '--help']);
  const value = /tools\.web_search/i.test(String(helpText || ''));
  codexWebSearchProbeCache.set(cacheKey, { at: Date.now(), value });
  return value;
}

function pickHighestQualityModel(provider, models) {
  if (!Array.isArray(models) || !models.length) return '';
  return models[0] || '';
}

function resolveProviderModel(settings, provider, models) {
  const preferred = getProviderModel(settings, provider);
  if (preferred) {
    const exact = (models || []).find((model) => model.toLowerCase() === preferred.toLowerCase());
    if (exact) return exact;
    if (!models?.length) return preferred;
  }
  return pickHighestQualityModel(provider, models || []);
}

function resolveProviderEffort(settings, provider) {
  const stored = getProviderEffort(settings, provider);
  if (stored) return stored;
  return getProviderEffortKey(provider) ? 'high' : '';
}

function readBody(req, maxSize) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > maxSize) { reject(new Error('Request body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function parseMultipart(buf, contentType) {
  const boundaryMatch = contentType.match(/boundary=(.+?)(?:;|$)/);
  if (!boundaryMatch) return null;
  const boundary = '--' + boundaryMatch[1].trim();
  const parts = [];
  const str = buf.toString('binary');
  const segments = str.split(boundary);
  for (let i = 1; i < segments.length; i++) {
    const seg = segments[i];
    if (seg.startsWith('--')) break;
    const headerEnd = seg.indexOf('\r\n\r\n');
    if (headerEnd < 0) continue;
    const headers = seg.slice(0, headerEnd);
    const body = seg.slice(headerEnd + 4, seg.length - 2);
    const nameMatch = headers.match(/name="([^"]+)"/);
    const filenameMatch = headers.match(/filename="([^"]+)"/);
    parts.push({
      name: nameMatch ? nameMatch[1] : '',
      filename: filenameMatch ? filenameMatch[1] : null,
      data: Buffer.from(body, 'binary'),
    });
  }
  return parts;
}

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function sendText(res, code, text, contentType = 'text/plain; charset=utf-8') {
  const body = String(text || '');
  res.writeHead(code, { 'Content-Type': contentType, 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function isPathInsideDirectory(candidatePath, directory) {
  const resolvedCandidate = path.resolve(candidatePath);
  const resolvedDirectory = path.resolve(directory);
  return resolvedCandidate === resolvedDirectory || resolvedCandidate.startsWith(resolvedDirectory + path.sep);
}

function sanitizeUploadedAttachments(items, uploadDir, allowedExts) {
  if (!Array.isArray(items)) return [];
  return items
    .map(item => {
      const filePath = String(item?.path || '').trim();
      const name = String(item?.name || path.basename(filePath) || 'attachment').trim();
      if (!filePath) return null;
      const resolvedPath = path.resolve(filePath);
      const ext = path.extname(resolvedPath).toLowerCase();
      if (!allowedExts.has(ext)) return null;
      if (!isPathInsideDirectory(resolvedPath, uploadDir)) return null;
      if (!fs.existsSync(resolvedPath) || !fs.statSync(resolvedPath).isFile()) return null;
      return {
        name,
        path: resolvedPath,
        ext,
        mimeType: UPLOAD_MIME_BY_EXT[ext] || 'application/octet-stream',
      };
    })
    .filter(Boolean);
}

/**
 * Extract plain text from an uploaded PDF file using pdf-parse v2.
 * Returns the extracted text string, or null when extraction is unavailable
 * (package not installed, encrypted PDF, scanned image-only PDF, etc.).
 * Text is suitable for injecting into the CLI prompt as a fenced code block
 * so all providers (Claude, Codex, Cursor, GH Copilot) receive the content
 * through the normal tool-enabled CLI path rather than a direct API bypass.
 */
async function extractPdfText(filePath) {
  const PdfParser = getPdfParser();
  if (!PdfParser) return null;
  try {
    const buf = fs.readFileSync(filePath);
    const parser = new PdfParser({ data: buf });
    const result = await parser.getText();
    return typeof result.text === 'string' ? result.text : null;
  } catch {
    return null;
  }
}

/* ──────────────────── Module Factory ─────────────────────────── */

function createChatModule(httpServer, io, userConfig = {}) {
  const cfg = { ...DEFAULTS, ...userConfig };
  const hasIdleWarningOverride = Object.prototype.hasOwnProperty.call(userConfig, 'idleWarningMs');
  const hasIdleKillOverride = Object.prototype.hasOwnProperty.call(userConfig, 'idleKillMs');
  const hasLegacyTimeoutOverride = Object.prototype.hasOwnProperty.call(userConfig, 'requestTimeout');
  const agentInfo = resolveAgent(cfg.agent);
  const sandboxCfg = resolveSandbox(agentInfo?.sandbox || cfg.sandbox);
  const appId = cfg.appId || path.basename(cfg.workingDirectory);
  const projectCatalog = Object.freeze(normalizeProjectList(cfg.projects));
  const uploadDir = path.resolve(cfg.uploadDir);
  const stateDir = path.resolve(cfg.stateDir || (cfg.configPath ? path.dirname(cfg.configPath) : uploadDir));
  const providerCatalog = createProviderCatalog({
    cachePath: path.join(stateDir, 'provider-catalog.json'),
    ...(cfg.providerCatalogUrl ? { url: cfg.providerCatalogUrl } : {}),
    ...(cfg.providerCatalogFetch ? { fetchImpl: cfg.providerCatalogFetch } : {}),
  });
  const shouldRecoverInterruptedJobs = typeof cfg.recoverInterruptedOnStartup === 'boolean'
    ? cfg.recoverInterruptedOnStartup
    : !!httpServer;

  // Ensure upload directory
  if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
  if (!fs.existsSync(stateDir)) fs.mkdirSync(stateDir, { recursive: true });
  const jobsDir = path.join(stateDir, 'jobs');
  if (!fs.existsSync(jobsDir)) fs.mkdirSync(jobsDir, { recursive: true });

  const traceLogger = cfg.traceLogger && typeof cfg.traceLogger.log === 'function'
    ? (typeof cfg.traceLogger.child === 'function'
        ? cfg.traceLogger.child({ app_id: appId }, { component: 'cli-chat' })
        : cfg.traceLogger)
    : createTraceLogger({
        dir: stateDir,
        filePath: cfg.traceFilePath ? path.resolve(cfg.traceFilePath) : path.join(stateDir, 'chat-trace.jsonl'),
        bootId: cfg.traceBootId || '',
        component: 'cli-chat',
        baseFields: { app_id: appId },
      });
  const traceFilePath = typeof traceLogger.getFilePath === 'function'
    ? traceLogger.getFilePath()
    : path.resolve(cfg.traceFilePath || path.join(stateDir, 'chat-trace.jsonl'));
  const traceBootId = typeof traceLogger.getBootId === 'function'
    ? traceLogger.getBootId()
    : String(cfg.traceBootId || '');

  function logTrace(event, fields = {}) {
    try {
      traceLogger.log(event, fields);
    } catch {
      // Trace logging must never break chat behavior.
    }
  }

  // SN-431: warm `codex app-server` processes for Computer-OFF Codex turns.
  const codexWarmPool = cfg.codexWarmProcess
    ? createCodexWarmPool({
        spawnFn: (command, args, options) => spawn(command, args, options),
        logTrace,
        idleMs: Number.isFinite(cfg.codexWarmIdleMs) ? cfg.codexWarmIdleMs : DEFAULTS.codexWarmIdleMs,
      })
    : null;

  /**
   * Launch config for a warm Codex process that matches this Computer-OFF
   * `codex exec` turn, or null when the turn must use spawn-per-turn.
   * `codex app-server` has no --ignore-user-config, so the owner's config is
   * neutralised explicitly: every user MCP server is disabled, plugins, apps
   * and hooks are off, notify is cleared, and the computer tools stay
   * disabled. The process is then checked at start: if anything other than
   * smart_notes_companion exposes tools, it is not used. Model and effort are
   * always passed explicitly, so the owner's config never changes them.
   */
  function buildCodexWarmSpec({ spec, execArgs, model, effort, workingDirectory, boundPort, companionMcp }) {
    if (!spec || !model || !effort || !companionMcp?.root) return null;
    const userMcpServers = readCodexUserMcpServerNames();
    if (!userMcpServers) return null;
    const processArgs = [];
    for (let i = 0; i < execArgs.length; i++) {
      const arg = execArgs[i];
      if (arg === '--ignore-user-config') continue;
      if (arg === '--sandbox') { i++; continue; } // per thread below
      if (arg === '--disable' || arg === '-c') { processArgs.push(arg, execArgs[++i]); continue; }
      return null; // an exec flag with no app-server equivalent: stay on exec
    }
    for (const feature of ['plugins', 'apps', 'hooks']) processArgs.push('--disable', feature);
    processArgs.push('-c', 'notify=[]');
    for (const name of userMcpServers) {
      if (name !== 'smart_notes_companion') processArgs.push('-c', `mcp_servers.${name}.enabled=false`);
    }
    const args = [...spec.baseArgs, 'app-server', ...processArgs];
    const port = normalizeBoundPort(boundPort);
    const key = crypto.createHash('sha256')
      .update(JSON.stringify([spec.cmd, args, port, workingDirectory, codexUserConfigStamp()]))
      .digest('hex');
    return {
      key,
      cmd: spec.cmd,
      args,
      spawnOpts: {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        cwd: workingDirectory,
        env: buildCompanionProviderEnv(process.env, port, ''),
        shell: spec.shell,
      },
      allowedMcpServers: ['smart_notes_companion'],
      requiredMcpServers: ['smart_notes_companion'],
      thread: {
        cwd: workingDirectory,
        model,
        sandbox: 'read-only',
        approvalPolicy: 'never',
        config: { model_reasoning_effort: effort },
        ephemeral: false,
      },
      turn: { model, effort, approvalPolicy: 'never' },
    };
  }

  function codexUserConfigPath() {
    return path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'config.toml');
  }

  function codexUserConfigStamp() {
    try {
      const st = fs.statSync(codexUserConfigPath());
      return `${st.mtimeMs}:${st.size}`;
    } catch { return 'none'; }
  }

  /** `[mcp_servers.<name>]` tables in the owner's Codex config; null if a name can't be overridden safely. */
  function readCodexUserMcpServerNames() {
    let text = '';
    try { text = fs.readFileSync(codexUserConfigPath(), 'utf8'); } catch { return []; }
    const names = new Set();
    for (const m of text.matchAll(/^\s*\[\s*mcp_servers\s*\.\s*("[^"]*"|'[^']*'|[^\].\s]+)/gm)) {
      const name = m[1].replace(/^["']|["']$/g, '');
      if (!/^[A-Za-z0-9_-]+$/.test(name)) return null;
      names.add(name);
    }
    if (/^\s*mcp_servers\s*=/m.test(text) || /^\s*mcp_servers\s*\.\s*[^=\s]+\s*\.\s*command\s*=/m.test(text)) return null;
    return [...names];
  }

  function getRequestClientDetails(req) {
    if (!req) return { ip: 'host', user_agent: 'smart-notes-host' };
    return {
      ip: String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').trim(),
      user_agent: String(req.headers['user-agent'] || '').trim(),
    };
  }

  function readTraceLog(tail) {
    try {
      if (!fs.existsSync(traceFilePath)) return '';
      const content = fs.readFileSync(traceFilePath, 'utf8');
      if (!tail) return content;
      const lines = content.split(/\r?\n/);
      return lines.slice(Math.max(0, lines.length - tail)).join('\n');
    } catch {
      return '';
    }
  }

  function clearTraceLog() {
    try {
      fs.writeFileSync(traceFilePath, '', 'utf8');
      return true;
    } catch {
      return false;
    }
  }

  logTrace('module_init', {
    upload_dir: uploadDir,
    state_dir: stateDir,
    jobs_dir: jobsDir,
    url_prefix: cfg.urlPrefix,
    has_external_trace_logger: !!cfg.traceLogger,
    startup_recovery_enabled: shouldRecoverInterruptedJobs,
  });

  // In-memory turn registry
  const jobs = {};

  // Provider session IDs — keyed by appId for resume support.
  // Persisted to disk so sessions survive server restarts / HMR reloads.
  const sessionsPath = path.join(stateDir, 'copilot-sessions.json');
  let sessionState = { ghcopilot: {}, codex: {}, cursor: {} };
  try {
    const raw = JSON.parse(fs.readFileSync(sessionsPath, 'utf8'));
    if (raw && typeof raw === 'object' && (raw.ghcopilot || raw.codex || raw.cursor)) {
      sessionState = {
        ghcopilot: raw.ghcopilot || {},
        codex: raw.codex || {},
        cursor: raw.cursor || {},
      };
    } else if (raw && typeof raw === 'object') {
      // Backward compatibility with the old Copilot-only format.
      sessionState.ghcopilot = raw;
    }
  } catch {}
  function saveSessions() {
    try { fs.writeFileSync(sessionsPath, JSON.stringify(sessionState), 'utf8'); } catch {}
  }
  function getProviderSession(provider, scopeKey = buildScopeKey(appId, '')) {
    const session = sessionState?.[provider]?.[scopeKey];
    return typeof session === 'string' ? session : '';
  }

  // SN-430: the page context each provider session already holds, keyed by
  // provider + session id. Written only when a turn completes on that session,
  // so it never claims a page the session did not receive. In memory only: a
  // server restart costs one full resend, never a missing page.
  const sessionPageFingerprints = new Map();
  const MAX_SESSION_PAGE_FINGERPRINTS = 500;
  const pageFingerprintKey = (provider, sessionId) => `${provider}\u0000${sessionId}`;
  function rememberSessionPageFingerprint(provider, sessionId, fingerprint) {
    const key = pageFingerprintKey(provider, sessionId);
    sessionPageFingerprints.delete(key);
    sessionPageFingerprints.set(key, fingerprint);
    while (sessionPageFingerprints.size > MAX_SESSION_PAGE_FINGERPRINTS) {
      sessionPageFingerprints.delete(sessionPageFingerprints.keys().next().value);
    }
  }
  function getSessionScopeKey(scopeKey, threadKey = '', deepWork = false) {
    return threadKey ? JSON.stringify([deepWork ? 'deep-work-thread' : 'thread', threadKey]) : scopeKey;
  }

  // Deep Work capabilities (dwc_...) are reissued whenever the owner reopens a
  // workspace, and Smart Notes addresses Deep Work threads by that capability.
  // Provider continuity and live-turn discovery must survive a reissue, so they
  // use the capability's stable root scope (deep-work:<root hash>) instead. The
  // record keeps the capability thread key that Deep Work tools authorize by.
  function stableThreadKey(threadKey, deepWorkScopeKey = '') {
    const key = String(threadKey || '');
    if (!deepWorkScopeKey || !key) return key || deepWorkScopeKey;
    if (!key.startsWith('dwc_')) return `${deepWorkScopeKey}::${key}`;
    const split = key.indexOf('::');
    return split < 0 ? deepWorkScopeKey : `${deepWorkScopeKey}${key.slice(split)}`;
  }

  function resolveStableThreadKey(threadKey) {
    const key = String(threadKey || '');
    if (!key.startsWith('dwc_') || typeof cfg.resolveDeepWorkScopeKey !== 'function') return key;
    const split = key.indexOf('::');
    const scopeKey = cfg.resolveDeepWorkScopeKey(split < 0 ? key : key.slice(0, split));
    return scopeKey ? stableThreadKey(key, scopeKey) : key;
  }
  function workspaceThreadLookup(url) {
    const threadKey = String(url.searchParams.get('thread_key') || '').trim();
    const capability = url.searchParams.get('workspace');
    if (capability === null) return { sessionThreadKey: resolveStableThreadKey(threadKey) };
    const scopeKey = cfg.resolveDeepWorkScopeKey?.(capability);
    if (!scopeKey || !threadKey || (threadKey.startsWith('dwc_') && !threadKey.startsWith(`${capability}::`))) {
      return null;
    }
    return { sessionThreadKey: stableThreadKey(threadKey, scopeKey), scopeKey, threadKey };
  }

  function matchesWorkspaceThread(record, { sessionThreadKey, scopeKey, threadKey }) {
    if (scopeKey && record.scope_key !== scopeKey) return false;
    // Older Deep Work jobs with shared vault-store addresses kept the raw key.
    return record.session_thread_key === sessionThreadKey ||
      Boolean(scopeKey && record.session_thread_key === threadKey);
  }
  function clearProviderSession(provider, scopeKey = buildScopeKey(appId, '')) {
    if (sessionState[provider]) delete sessionState[provider][scopeKey];
    saveSessions();
  }
  function setProviderSession(provider, sessionId, scopeKey = buildScopeKey(appId, '')) {
    if (!sessionState[provider]) sessionState[provider] = {};
    sessionState[provider][scopeKey] = sessionId;
    saveSessions();
  }
  function rememberProviderSession(chatId, provider, sessionId) {
    const job = ensureJob(chatId);
    job.pageSessionId = sessionId;
    if (job.deepWork) job.providerSessionId = sessionId;
    else setProviderSession(provider, sessionId, job.sessionScopeKey || job.scopeKey || buildScopeKey(appId, job.projectId || ''));
  }
  function clearProviderSessions(scopeKey = buildScopeKey(appId, '')) {
    for (const provider of Object.keys(sessionState)) {
      clearProviderSession(provider, scopeKey);
      // SN-356: armed and hard-off turns run on separate provider sessions.
      clearProviderSession(provider, computerAccessSessionKey(scopeKey, false));
      clearProviderSession(provider, computerAccessSessionKey(scopeKey, true));
    }
  }

  /* ── Usage tracking ── */

  const usagePath = path.join(stateDir, 'usage-stats.json');

  function loadUsageStats() {
    try { return JSON.parse(fs.readFileSync(usagePath, 'utf8')); } catch { return { messages: [] }; }
  }

  function saveUsageStats(stats) {
    try { fs.writeFileSync(usagePath, JSON.stringify(stats), 'utf8'); } catch {}
  }

  function recordUsage(provider, model) {
    const stats = loadUsageStats();
    if (!stats.messages) stats.messages = [];
    stats.messages.push({
      ts: Date.now(),
      provider: provider || 'unknown',
      model: model || '',
    });
    // Keep only last 30 days of data
    const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
    stats.messages = stats.messages.filter(m => m.ts > thirtyDaysAgo);
    saveUsageStats(stats);
  }

  function getUsageSummary() {
    const stats = loadUsageStats();
    const msgs = stats.messages || [];
    const now = Date.now();

    // Today: midnight local time
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayTs = todayStart.getTime();

    // This week: start of current week (Monday)
    const weekStart = new Date();
    const dayOfWeek = weekStart.getDay();
    const diff = dayOfWeek === 0 ? 6 : dayOfWeek - 1; // Monday = 0
    weekStart.setDate(weekStart.getDate() - diff);
    weekStart.setHours(0, 0, 0, 0);
    const weekTs = weekStart.getTime();

    // Last 5 hours (rolling)
    const fiveHoursAgo = now - 5 * 60 * 60 * 1000;

    const todayMsgs = msgs.filter(m => m.ts >= todayTs);
    const weekMsgs = msgs.filter(m => m.ts >= weekTs);
    const rollingMsgs = msgs.filter(m => m.ts >= fiveHoursAgo);

    // Provider/model breakdown for the week
    const providerCounts = {};
    const modelCounts = {};
    weekMsgs.forEach(m => {
      providerCounts[m.provider] = (providerCounts[m.provider] || 0) + 1;
      if (m.model) modelCounts[m.model] = (modelCounts[m.model] || 0) + 1;
    });

    // Time until daily reset (next midnight)
    const nextMidnight = new Date(todayStart);
    nextMidnight.setDate(nextMidnight.getDate() + 1);
    const dailyResetMs = nextMidnight.getTime() - now;
    const dailyResetH = Math.ceil(dailyResetMs / (60 * 60 * 1000));

    // Time until weekly reset (next Monday)
    const nextMonday = new Date(weekStart);
    nextMonday.setDate(nextMonday.getDate() + 7);
    const weeklyResetMs = nextMonday.getTime() - now;
    const weeklyResetD = Math.ceil(weeklyResetMs / (24 * 60 * 60 * 1000));

    // Rolling 5-hour reset: time until oldest message in window expires
    const rollingResetMs = rollingMsgs.length > 0
      ? Math.max(0, rollingMsgs[0].ts + 5 * 60 * 60 * 1000 - now)
      : 0;
    const rollingResetH = Math.ceil(rollingResetMs / (60 * 60 * 1000));

    // Current settings
    const settings = loadConfig();
    const preferredProvider = (settings.defaultProvider || '').trim()
      || (settings.codexModel ? 'codex' : '')
      || (settings.ghcopilotModel ? 'ghcopilot' : '')
      || (settings.claudeModel ? 'claude' : '');
    const currentModel = getProviderModel(settings, preferredProvider);
    const currentEffort = getProviderEffort(settings, preferredProvider);

    return {
      rolling: { count: rollingMsgs.length, resetsInH: rollingResetH },
      daily: { count: todayMsgs.length, resetsInH: dailyResetH },
      weekly: { count: weekMsgs.length, resetsInD: weeklyResetD },
      total: msgs.length,
      providers: providerCounts,
      models: modelCounts,
      currentModel,
      currentEffort,
      appId,
    };
  }

  /* ── Config persistence ── */

  function readStoredConfig() {
    if (!cfg.configPath) return {};
    try { return JSON.parse(fs.readFileSync(cfg.configPath, 'utf8')); } catch { return {}; }
  }

  function getProjectById(projectId) {
    const wanted = String(projectId || '').trim().toLowerCase();
    if (!wanted) return null;
    return projectCatalog.find((project) => project.id.toLowerCase() === wanted) || null;
  }

  function getDefaultProject(settings = {}) {
    return getProjectById(settings.projectId) || projectCatalog[0] || null;
  }

  function getProjectScopeKey(project) {
    return buildScopeKey(appId, project?.id || '');
  }

  function resolveSelectedProject(projectId, settings = {}) {
    if (!projectCatalog.length) return null;
    return getProjectById(projectId) || getDefaultProject(settings);
  }

  function buildPublicConfig(stored = readStoredConfig()) {
    const publicConfig = { ...(stored && typeof stored === 'object' ? stored : {}) };
    publicConfig.pinnedCompanionModels = normalizePinnedCompanionModels(publicConfig.pinnedCompanionModels);
    const project = resolveSelectedProject(publicConfig.projectId, publicConfig);
    if (project) {
      publicConfig.projectId = project.id;
      publicConfig.stateScopeId = getProjectScopeKey(project);
      publicConfig.workingDirectory = project.repoRoot;
    } else {
      delete publicConfig.projectId;
      publicConfig.stateScopeId = buildScopeKey(appId, '');
      publicConfig.workingDirectory = cfg.workingDirectory;
    }
    if (projectCatalog.length) {
      publicConfig.projects = projectCatalog.map((entry) => ({
        id: entry.id,
        name: entry.name,
        repoRoot: entry.repoRoot,
      }));
    }
    return publicConfig;
  }

  function loadConfig() {
    return buildPublicConfig(readStoredConfig());
  }

  function saveConfig(data) {
    if (!cfg.configPath) return;
    const current = readStoredConfig();
    if (typeof data.model === 'string')          current.model = data.model.trim();
    if (typeof data.command === 'string')        current.command = data.command.trim();
    if (typeof data.defaultProvider === 'string') current.defaultProvider = data.defaultProvider.trim();
    if (typeof data.claudeModel === 'string')    current.claudeModel = data.claudeModel.trim();
    if (typeof data.ghcopilotModel === 'string') current.ghcopilotModel = data.ghcopilotModel.trim();
    if (typeof data.ghcopilotEffort === 'string') current.ghcopilotEffort = data.ghcopilotEffort.trim();
    if (typeof data.codexModel === 'string')     current.codexModel = data.codexModel.trim();
    if (typeof data.codexEffort === 'string')    current.codexEffort = data.codexEffort.trim();
    if (typeof data.cursorModel === 'string')    current.cursorModel = data.cursorModel.trim();
    if (typeof data.cursorEffort === 'string')   current.cursorEffort = data.cursorEffort.trim();
    if (Array.isArray(data.pinnedCompanionModels) && data.pinnedCompanionModels.length <= 3) {
      current.pinnedCompanionModels = normalizePinnedCompanionModels(data.pinnedCompanionModels);
    }
    if (typeof data.codexCommand === 'string')   current.codexCommand = data.codexCommand.trim();
    if (typeof data.projectId === 'string') {
      const selectedProject = getProjectById(data.projectId);
      if (selectedProject) current.projectId = selectedProject.id;
      else delete current.projectId;
    }
    if (typeof data.verbose === 'boolean')       current.verbose = data.verbose;
    fs.writeFileSync(cfg.configPath, JSON.stringify(current, null, 2), 'utf8');
    return buildPublicConfig(current);
  }

  /* ── Chat history persistence (server-side, cross-device) ── */

  function getActiveScopeSettings(settings = readStoredConfig()) {
    const project = resolveSelectedProject(settings.projectId, settings);
    return {
      project,
      scopeKey: getProjectScopeKey(project),
      workingDirectory: project?.repoRoot || cfg.workingDirectory,
    };
  }

  function getScopedHistoryPath(scopeKey) {
    const safeScope = sanitizeScopeKeyFragment(scopeKey);
    if (!safeScope || safeScope === sanitizeScopeKeyFragment(appId)) {
      return path.join(stateDir, 'chat-history.json');
    }
    return path.join(stateDir, `chat-history.${safeScope}.json`);
  }

  function loadHistory(scopeKey = getActiveScopeSettings().scopeKey) {
    try { return sanitizeStoredHistory(JSON.parse(fs.readFileSync(getScopedHistoryPath(scopeKey), 'utf8'))); } catch { return []; }
  }

  function saveHistory(messages, scopeKey = getActiveScopeSettings().scopeKey) {
    fs.writeFileSync(getScopedHistoryPath(scopeKey), JSON.stringify(sanitizeStoredHistory(messages)), 'utf8');
  }

  function getJobFilePath(chatId) {
    return path.join(jobsDir, `${chatId}.json`);
  }

  function getLastEventSeq(record) {
    if (!record || !Array.isArray(record.events) || record.events.length === 0) return -1;
    return record.events.reduce((maxSeq, entry) => {
      return typeof entry?.seq === 'number' && entry.seq > maxSeq ? entry.seq : maxSeq;
    }, -1);
  }

  function createJobRecord(chatId, extra = {}) {
    const now = Date.now();
    return {
      version: 2,
      turn_id: chatId,
      status: extra.status || 'running',
      created_at: extra.created_at || now,
      updated_at: extra.updated_at || now,
      provider: extra.provider || '',
      model: extra.model || '',
      project_id: extra.project_id || '',
      scope_key: extra.scope_key || buildScopeKey(appId, ''),
      thread_key: extra.thread_key || '',
      session_thread_key: extra.session_thread_key || extra.thread_key || '',
      request: extra.request && typeof extra.request === 'object' ? extra.request : {},
      events: Array.isArray(extra.events) ? extra.events.slice() : [],
    };
  }

  function normalizePersistedJobRecord(chatId, raw) {
    const record = createJobRecord(chatId);
    if (!raw || typeof raw !== 'object') return record;

    const legacyEvents = Array.isArray(raw.events)
      ? raw.events
      : Array.isArray(raw.log)
        ? raw.log
        : [];

    record.version = Number(raw.version) || 2;
    record.turn_id = raw.turn_id || raw.chat_id || chatId;
    record.status = String(raw.status || record.status || 'running');
    record.created_at = Number(raw.created_at || raw.createdAt || raw.ts || record.created_at) || record.created_at;
    record.updated_at = Number(raw.updated_at || raw.updatedAt || raw.ts || record.updated_at) || record.updated_at;
    record.provider = raw.provider || raw.request?.provider || record.provider;
    record.model = raw.model || raw.request?.model || record.model;
    record.project_id = raw.project_id || raw.projectId || raw.request?.project_id || record.project_id;
    record.scope_key = raw.scope_key || raw.scopeKey || record.scope_key || buildScopeKey(appId, record.project_id);
    record.thread_key = raw.thread_key || record.thread_key;
    record.session_thread_key = raw.session_thread_key || record.thread_key;
    record.request = raw.request && typeof raw.request === 'object' ? raw.request : {};
    record.events = legacyEvents
      .filter(entry => entry && typeof entry === 'object')
      .map((entry, index) => ({
        turn_id: entry.turn_id || entry.chat_id || record.turn_id,
        seq: typeof entry.seq === 'number' ? entry.seq : index,
        ts: Number(entry.ts || record.updated_at || Date.now()) || Date.now(),
        type: entry.type || 'status',
        payload: entry.payload && typeof entry.payload === 'object'
          ? entry.payload
          : { message: String(entry.message || entry.text || '') },
      }))
      .sort((left, right) => left.seq - right.seq);

    const doneEvent = record.events.find(entry => entry.type === 'done');
    if (doneEvent?.payload?.status) record.status = String(doneEvent.payload.status);
    return record;
  }

  function loadPersistedJobRecord(chatId) {
    try {
      const raw = JSON.parse(fs.readFileSync(getJobFilePath(chatId), 'utf8'));
      return maybeFinalizeStaleRunningRecord(chatId, normalizePersistedJobRecord(chatId, raw));
    } catch {
      return null;
    }
  }

  function maybeFinalizeStaleRunningRecord(chatId, record) {
    if (!record || record.status !== 'running') return record;

    const liveJob = jobs[chatId];
    if (liveJob?.proc) return record;

    const staleTimeoutMs = getRuntimeSettings(loadConfig()).idleKillMs;
    if (!staleTimeoutMs) return record;

    const lastUpdatedAt = Number(record.updated_at || record.created_at || 0);
    if (!Number.isFinite(lastUpdatedAt) || lastUpdatedAt <= 0) return record;

    const ageMs = Date.now() - lastUpdatedAt;
    if (ageMs < staleTimeoutMs + STALE_RUNNING_GRACE_MS) return record;

    const provider = record.provider || '';
    const now = Date.now();
    const nextSeq = getLastEventSeq(record) + 1;

    record.status = 'interrupted';
    record.updated_at = now;
    record.events.push({
      turn_id: chatId,
      seq: nextSeq,
      ts: now,
      type: 'status',
      payload: {
        message: 'This turn stopped updating and could not be resumed. It was marked interrupted.',
        provider,
        kind: 'interrupted',
        code: 'interrupted',
      },
    });
    record.events.push({
      turn_id: chatId,
      seq: nextSeq + 1,
      ts: now + 1,
      type: 'done',
      payload: {
        status: 'interrupted',
        provider,
        code: 'interrupted',
      },
    });

    const normalized = savePersistedJobRecord(chatId, record);
    if (liveJob) {
      liveJob.status = normalized.status;
      liveJob.doneEmitted = true;
      liveJob.record = normalized;
    }
    logTrace('stale_running_turn_interrupted', {
      turn_id: chatId,
      provider,
      age_ms: ageMs,
      idle_kill_ms: staleTimeoutMs,
      last_seq: nextSeq - 1,
    });
    return normalized;
  }

  function savePersistedJobRecord(chatId, record) {
    const normalized = normalizePersistedJobRecord(chatId, record);
    normalized.updated_at = Date.now();
    try {
      if (!fs.existsSync(stateDir)) return normalized;
      if (!fs.existsSync(jobsDir)) fs.mkdirSync(jobsDir, { recursive: true });
      fs.writeFileSync(getJobFilePath(chatId), JSON.stringify(normalized, null, 2), 'utf8');
    } catch (err) {
      logTrace('job_persist_failed', {
        turn_id: chatId,
        error: err,
      });
    }
    return normalized;
  }

  function persistJobEvent(chatId, event) {
    const job = ensureJob(chatId);
    const record = job.record || createJobRecord(chatId, {
      provider: job.provider || '',
      model: job.model || '',
      project_id: job.projectId || '',
      scope_key: job.scopeKey || buildScopeKey(appId, job.projectId || ''),
      thread_key: job.threadKey || '',
      request: job.request || {},
    });
    record.turn_id = chatId;
    record.provider = record.provider || job.provider || '';
    record.model = record.model || job.model || '';
    record.project_id = record.project_id || job.projectId || '';
    record.scope_key = record.scope_key || job.scopeKey || buildScopeKey(appId, record.project_id);
    record.thread_key = record.thread_key || job.threadKey || '';
    record.request = record.request && typeof record.request === 'object' ? record.request : {};
    record.events.push(event);
    if (event.type === 'done' && event.payload?.status) record.status = String(event.payload.status);
    else if (job.status) record.status = job.status;
    job.record = savePersistedJobRecord(chatId, record);
  }

  function listPersistedJobRecords() {
    let files = [];
    try { files = fs.readdirSync(jobsDir); } catch { return []; }
    return files
      .filter(name => name.endsWith('.json'))
      .map(name => loadPersistedJobRecord(path.basename(name, '.json')))
      .filter(Boolean)
      .sort((left, right) => left.created_at - right.created_at);
  }

  function listActiveTurnSummaries(scopeKey = getActiveScopeSettings().scopeKey, includeAllScopes = false) {
    return listPersistedJobRecords()
      .filter(record =>
        record.status === 'running' &&
        (includeAllScopes ||
          String(record.scope_key || buildScopeKey(appId, record.project_id)) === String(scopeKey || ''))
      )
      .map(record => ({
        turn_id: record.turn_id,
        status: record.status,
        provider: record.provider || '',
        project_id: record.project_id || '',
        scope_key: record.scope_key,
        thread_key: record.thread_key || '',
        session_thread_key: record.session_thread_key || record.thread_key || '',
        created_at: record.created_at,
        request_message: String(record.request?.message || ''),
        last_seq: getLastEventSeq(record),
        updated_at: record.updated_at,
      }))
      .sort((left, right) => right.updated_at - left.updated_at);
  }

  function truncateSessionText(text, maxLen = 140) {
    const value = String(text || '').trim();
    if (!value) return '';
    return value.length > maxLen ? `${value.slice(0, maxLen)}…` : value;
  }

  function buildSessionMessages(record) {
    const messages = [];
    const requestMessage = String(record?.request?.message || '').trim();
    if (requestMessage) messages.push({ role: 'user', content: requestMessage });

    let assistantText = '';
    let lastSystemMessage = '';
    const events = Array.isArray(record?.events) ? record.events : [];
    for (const entry of events) {
      const payload = entry?.payload && typeof entry.payload === 'object' ? entry.payload : {};
      if (entry?.type === 'token') {
        assistantText += String(payload.text || '');
      } else if (entry?.type === 'error') {
        lastSystemMessage = String(payload.message || '').trim() || lastSystemMessage;
      } else if (entry?.type === 'status' && payload.code !== 'stderr' && payload.code !== 'transcript_fallback') {
        const message = String(payload.message || '').trim();
        if (message) lastSystemMessage = message;
      }
    }

    if (assistantText) {
      let content = assistantText;
      if (record?.status === 'interrupted') content += '\n\n*(interrupted)*';
      else if (record?.status === 'cancelled') content += '\n\n*(cancelled)*';
      else if (record?.status === 'failed') content += '\n\n*(failed)*';
      messages.push({ role: 'assistant', content });
    } else if (lastSystemMessage) {
      messages.push({ role: 'system', content: lastSystemMessage });
    } else if (record?.status && record.status !== 'completed') {
      messages.push({ role: 'system', content: `Turn ${record.status}.` });
    }

    return messages;
  }

  function buildSessionSummary(record) {
    const requestMessage = String(record?.request?.message || '').trim();
    const messages = buildSessionMessages(record);
    return {
      turn_id: record.turn_id,
      status: record.status,
      provider: record.provider || '',
      model: record.model || '',
      project_id: record.project_id || '',
      created_at: record.created_at,
      updated_at: record.updated_at,
      last_seq: getLastEventSeq(record),
      active: record.status === 'running',
      preview: truncateSessionText(requestMessage || messages.at(-1)?.content || ''),
      request_message: requestMessage,
      message_count: messages.length,
    };
  }

  function listSessionSummaries(limit = cfg.maxHistoryJobs, scopeKey = getActiveScopeSettings().scopeKey) {
    const max = asPositiveInt(limit) || cfg.maxHistoryJobs;
    return listPersistedJobRecords()
      .filter((record) => String(record.scope_key || buildScopeKey(appId, record.project_id)) === String(scopeKey || ''))
      .sort((left, right) => right.updated_at - left.updated_at)
      .slice(0, max)
      .map(buildSessionSummary);
  }

  function loadSessionDetail(chatId, scopeKey = getActiveScopeSettings().scopeKey, includeAllScopes = false, lookup = null) {
    const record = loadPersistedJobRecord(chatId);
    if (!record) return null;
    if (lookup && !matchesWorkspaceThread(record, lookup)) return null;
    if (
      !includeAllScopes &&
      String(record.scope_key || buildScopeKey(appId, record.project_id)) !== String(scopeKey || '')
    ) return null;
    return {
      session: buildSessionSummary(record),
      messages: buildSessionMessages(record),
      ...deepWorkContinuityFromEvents(record.events),
    };
  }

  function deepWorkContinuityFromEvents(events) {
    const binding = events.findLast(entry => entry.type === 'done')?.payload?.resume_turn_id;
    const notice = events.findLast(entry => entry.payload?.code === 'transcript_fallback')?.payload?.message;
    return {
      ...(binding ? { resume_turn_id: binding } : {}),
      ...(notice ? { continuity_notice: notice } : {}),
    };
  }

  function replayTurnEvents(target, chatId, lastSeq) {
    const record = loadPersistedJobRecord(chatId);
    if (!record) {
      logTrace('resume_replay_missing', {
        turn_id: chatId,
        last_seq: lastSeq,
        socket_id: target && target.id ? target.id : '',
      });
      target.emit('chat_resume_ack', { turn_id: chatId, status: 'missing', replayed: 0, last_seq: lastSeq });
      return;
    }

    const replayFrom = typeof lastSeq === 'number' ? lastSeq : -1;
    const missed = record.events.filter(entry => typeof entry.seq !== 'number' || entry.seq > replayFrom);
    for (const entry of missed) target.emit('chat_event', entry);
    logTrace('resume_replay', {
      turn_id: chatId,
      socket_id: target && target.id ? target.id : '',
      last_seq: replayFrom,
      replayed: missed.length,
      status: record.status,
      replay_last_seq: getLastEventSeq(record),
    });
    target.emit('chat_resume_ack', {
      turn_id: chatId,
      status: record.status,
      replayed: missed.length,
      last_seq: getLastEventSeq(record),
    });
  }

  function recoverInterruptedJobs() {
    for (const record of listPersistedJobRecords()) {
      if (record.status !== 'running') continue;
      logTrace('startup_recover_interrupted_turn', {
        turn_id: record.turn_id,
        provider: record.provider || '',
        last_seq: getLastEventSeq(record),
      });
      const job = ensureJob(record.turn_id);
      job.status = 'interrupted';
      job.provider = job.provider || record.provider || '';
      job.projectId = job.projectId || record.project_id || '';
      job.scopeKey = job.scopeKey || record.scope_key || buildScopeKey(appId, record.project_id || '');
      emitStatus(record.turn_id, 'The server restarted while this reply was in progress. The turn was interrupted.', {
        provider: job.provider || '',
        kind: 'interrupted',
        code: 'interrupted',
      });
      emitDone(record.turn_id, 'interrupted', {
        provider: job.provider || '',
        code: 'interrupted',
      });
    }
  }

  function ensureJob(chatId) {
    if (!jobs[chatId]) {
      const persisted = loadPersistedJobRecord(chatId);
      jobs[chatId] = {
        status: persisted?.status || 'running',
        proc: null,
        nextSeq: persisted ? getLastEventSeq(persisted) + 1 : 0,
        provider: persisted?.provider || '',
        model: persisted?.model || '',
        request: persisted?.request || {},
        doneEmitted: !!persisted?.events?.some(entry => entry.type === 'done'),
        errorEmitted: !!persisted?.events?.some(entry => entry.type === 'error'),
        idleWarningEmitted: false,
        stderrRemainder: '',
        record: persisted,
      };
    }
    if (typeof jobs[chatId].nextSeq !== 'number') jobs[chatId].nextSeq = 0;
    return jobs[chatId];
  }

  function normalizeEventDetail(value) {
    return String(value || '').replace(/\s+/g, ' ').trim();
  }

  function emitTurnEvent(chatId, type, payload = {}) {
    const job = ensureJob(chatId);
    const event = {
      turn_id: chatId,
      seq: job.nextSeq++,
      ts: Date.now(),
      type,
      payload,
    };
    persistJobEvent(chatId, event);
    io.emit('chat_event', event);
    logTrace('turn_event', event);
    return event;
  }

  function emitToken(chatId, text) {
    if (!text) return;
    emitTurnEvent(chatId, 'token', { text });
  }

  function emitThinking(chatId, text, extra = {}) {
    if (!text && !Object.keys(extra).length) return;
    emitTurnEvent(chatId, 'thinking', { text: text || '', ...extra });
  }

  function emitToolCall(chatId, name, detail = '', extra = {}) {
    emitTurnEvent(chatId, 'tool_call', { name: name || 'tool', detail: normalizeEventDetail(detail), ...extra });
  }

  function emitToolResult(chatId, name, content = '', extra = {}) {
    emitTurnEvent(chatId, 'tool_result', { name: name || 'tool', content: String(content || ''), ...extra });
  }

  // SN-401: shell commands are always reported (not verbose-gated) so the Deep
  // Work view can show what Companion ran. Observation only.
  function emitCommandEvents(chatId, provider, event) {
    const job = ensureJob(chatId);
    if (!job.commandTracker || job.commandTrackerProvider !== provider) {
      job.commandTracker = createCommandTracker(provider);
      job.commandTrackerProvider = provider;
    }
    for (const command of job.commandTracker.observe(event)) emitTurnEvent(chatId, 'command', command);
  }

  function formatCodexCommandExecutionResult(item) {
    const output = typeof item?.aggregated_output === 'string'
      ? item.aggregated_output.trimEnd()
      : String(item?.output || item?.content || item?.result || '').trimEnd();
    const hasExitCode = typeof item?.exit_code === 'number';
    if (output) {
      return hasExitCode && item.exit_code !== 0
        ? `${output}\nExit code: ${item.exit_code}`
        : output;
    }
    if (hasExitCode) return `Exit code: ${item.exit_code}`;
    return '';
  }

  function buildCompactRolePrompt(prompt, systemPrompt, roleName) {
    const paragraphs = String(systemPrompt || '').split(/\n\s*\n/);
    const firstPara = paragraphs[0].replace(/\s+/g, ' ').trim();
    const operatingMarker = 'Smart Notes operating context:';
    const operatingStart = String(systemPrompt || '').indexOf(operatingMarker);
    let operatingContext = '';
    if (operatingStart >= 0) {
      const slice = String(systemPrompt || '').slice(operatingStart);
      const operatingEnd = slice.search(/\n\nThe user is on this page:/);
      operatingContext = (operatingEnd >= 0 ? slice.slice(0, operatingEnd) : slice).replace(/\s+/g, ' ').trim();
    }
    const roleBody = operatingContext ? `${firstPara} ${operatingContext}` : firstPara;
    const executionHint = [
      'When asked to change existing repository files, edit those files directly in the workspace instead of generating whole-file replacements unless the user explicitly asks for a full rewrite.',
      'When generating shell or PowerShell commands, quote any file or directory path that contains spaces.',
      'Before any destructive note edit (rewrite, bulk replace, or delete), summarize the planned change and wait for explicit owner confirmation.',
    ].join(' ');
    return `[Role: ${roleName || 'Assistant'}. ${roleBody} ${executionHint} Answer the user's question directly.] ${prompt}`;
  }

  function buildOperationalFollowupPrompt(prompt) {
    return `[Reminder: Prefer vault tools (POST /api/agent/vault page_write/page_delete) and Page API over raw filesystem edits for Smart Notes pages. Edit existing repository files directly instead of generating whole-file replacements unless explicitly asked. Quote any file or directory path that contains spaces when generating shell or PowerShell commands. Disk-vs-editor: vault writes save to disk immediately; the editor shows stale draft content until the user clicks Reload — a stale editor is NOT write failure. After page_write succeeds, call page_get to confirm content, then tell the user to click Reload.] ${prompt}`;
  }

  function emitStatus(chatId, message, extra = {}) {
    if (!message && !Object.keys(extra).length) return;
    emitTurnEvent(chatId, 'status', { message: message || '', ...extra });
  }

  function hasVisibleTurnOutput(job) {
    const events = Array.isArray(job?.record?.events) ? job.record.events : [];
    return events.some((entry) => ['token', 'thinking', 'tool_call', 'tool_result'].includes(entry?.type));
  }

  function emitError(chatId, message, extra = {}) {
    const job = ensureJob(chatId);
    job.errorEmitted = true;
    emitTurnEvent(chatId, 'error', { message: message || 'Unknown error', ...extra });
  }

  function emitDone(chatId, status, extra = {}) {
    const job = ensureJob(chatId);
    if (job.doneEmitted) return;
    if (typeof job.clearIdleTimers === 'function') job.clearIdleTimers();
    job.doneEmitted = true;
    job.status = status || job.status || 'completed';
    settleSessionPageFingerprint(job);
    if (job.deepWork && job.status === 'completed' && !job.errorEmitted && job.providerSessionId) {
      setProviderSession(job.provider, { id: job.providerSessionId, turnId: chatId }, job.sessionScopeKey);
      extra = { ...extra, resume_turn_id: chatId };
    }
    if (job.commandTracker) for (const command of job.commandTracker.drain()) emitTurnEvent(chatId, 'command', command);
    emitTurnEvent(chatId, 'done', { status: status || 'completed', ...extra });
  }

  function settleSessionPageFingerprint(job) {
    const delivery = job.pageContextDelivery;
    if (!delivery?.fingerprint) return;
    const sessionId = job.pageSessionId || delivery.sessionId;
    if (job.status === 'completed' && !job.errorEmitted && sessionId) {
      // A reference only proves the page to the session that already had it.
      if (delivery.mode === 'full' || sessionId === delivery.sessionId) {
        rememberSessionPageFingerprint(job.provider, sessionId, delivery.fingerprint);
      }
    } else if (delivery.mode === 'full' && delivery.sessionId) {
      // The resumed session may or may not have kept the new page: resend next time.
      sessionPageFingerprints.delete(pageFingerprintKey(job.provider, delivery.sessionId));
    }
  }

  function asPositiveInt(value) {
    const num = Number(value);
    return Number.isFinite(num) && num > 0 ? Math.floor(num) : 0;
  }

  function getRuntimeSettings(settings = {}) {
    const verbose = typeof settings.verbose === 'boolean'
      ? settings.verbose
      : !!cfg.verbose;

    const idleKillMs = asPositiveInt(settings.idleKillMs)
      || (hasIdleKillOverride ? asPositiveInt(cfg.idleKillMs) : 0)
      || asPositiveInt(settings.requestTimeout)
      || (hasLegacyTimeoutOverride ? asPositiveInt(cfg.requestTimeout) : 0)
      || DEFAULTS.idleKillMs;

    let idleWarningMs = asPositiveInt(settings.idleWarningMs)
      || (hasIdleWarningOverride ? asPositiveInt(cfg.idleWarningMs) : 0)
      || DEFAULTS.idleWarningMs;

    if (idleKillMs > 0 && idleWarningMs >= idleKillMs) idleWarningMs = Math.max(0, idleKillMs - 1000);

    return {
      verbose,
      idleWarningMs,
      idleKillMs,
    };
  }

  function isLikelyAuthFailure(provider, message, errorType = '') {
    const text = `${provider || ''} ${errorType || ''} ${message || ''}`.toLowerCase();
    if (!text || text.includes('unknown provider')) return false;
    return /not logged in|auth|login|unauthoriz|forbidden|invalid api key|api key|access token|refresh token|token expired|credentials|permission denied|expired/.test(text);
  }

  // Stderr lines that mean "this turn is dead — stop waiting". Without this,
  // a Codex tool-router exit-1 (or similar) is shown as a passive status note,
  // the CLI then goes silent, and the user only sees a 30s idle warning
  // followed by a 90s timeout — extremely frustrating, especially over a
  // remote connection.
  function isLikelyFatalProviderError(provider, message) {
    const text = String(message || '');
    if (!text) return false;
    if (provider === 'codex') {
      // codex_core::tools::router logs "error=Exit code: N" whenever ANY
      // tool subprocess (rg, git, pwsh, etc.) exits non-zero — that is
      // normal (rg returns 1 on no match, 2 on regex error) and codex
      // recovers from it. Do NOT treat tool-router errors as fatal.
      // Only treat genuine codex crashes / session-level errors as fatal.
      if (/\bERROR\s+codex_core::(?!tools::router\b)/.test(text)) return true;
    }
    if (/\bpanicked at\b/i.test(text)) return true;
    if (/^\s*fatal:/i.test(text)) return true;
    return false;
  }

  function isLikelyMissingCodexThread(message) {
    const text = String(message || '');
    if (!text) return false;
    return /codex_core::session/i.test(text) && /thread .* not found/i.test(text);
  }

  function markRejectedResume(chatId, message) {
    const job = ensureJob(chatId);
    // Retry only an explicit rejection before the provider starts a session or
    // produces output. Re-running a turn that may have used tools is unsafe.
    if (!job.deepWork || !job.resumingProviderSession || job.providerSessionId || job.providerStarted || hasVisibleTurnOutput(job)) return false;
    if (!isLikelyMissingCodexThread(message) &&
        !/\b(?:no rollout found for thread|(?:session|thread|conversation)(?: with)?(?: id)?[^\r\n]{0,120} (?:not found|does not exist))\b/i.test(message)) return false;
    job.resumeRejected = true;
    return true;
  }

  function createErrorPayload(provider, message, extra = {}) {
    const payload = { provider, ...extra };
    if (!payload.kind && isLikelyAuthFailure(provider, message, extra.error_type || '')) {
      payload.kind = 'auth';
      payload.code = 'auth_failed';
    }
    return payload;
  }

  function emitProviderError(chatId, provider, message, extra = {}) {
    emitError(chatId, message, createErrorPayload(provider, message, extra));
  }

  function emitStderrLine(chatId, provider, line) {
    const message = String(line || '').trim();
    if (!message) return;
    const job = ensureJob(chatId);

    if (markRejectedResume(chatId, message) || (job.resumeRejected && !job.providerSessionId && !job.providerStarted)) return;

    const missingCodexThread = provider === 'codex' && isLikelyMissingCodexThread(message);
    if (missingCodexThread) {
      clearProviderSession('codex', job.sessionScopeKey || job.scopeKey || buildScopeKey(appId, job.projectId || ''));
      if (hasVisibleTurnOutput(job)) return;
    }

    if (job.errorEmitted) return;

    if (isLikelyFatalProviderError(provider, message)) {
      emitStatus(chatId, message, { provider, source: 'stderr', code: 'stderr' });
      if (provider === 'codex') {
        clearProviderSession('codex', job.sessionScopeKey || job.scopeKey || buildScopeKey(appId, job.projectId || ''));
      }
      // Don't wait the full idle window for a turn we know is dead.
      job.status = 'failed';
      if (job.proc) {
        killProcessTree(job.proc);
      }
      emitProviderError(chatId, provider, message, {
        source: 'stderr',
        kind: 'provider',
        code: 'provider_fatal',
      });
      emitDone(chatId, 'failed', { provider, code: 'provider_fatal' });
      return;
    }

    if (isLikelyAuthFailure(provider, message)) {
      emitProviderError(chatId, provider, message, { source: 'stderr' });
      return;
    }

    if (job.verbose !== false) {
      emitStatus(chatId, message, { provider, source: 'stderr', code: 'stderr' });
    }
  }

  function handleStderrChunk(chatId, provider, chunk) {
    const job = ensureJob(chatId);
    job.stderrRemainder = (job.stderrRemainder || '') + String(chunk || '');
    const lines = job.stderrRemainder.split(/\r?\n/);
    job.stderrRemainder = lines.pop();
    for (const line of lines) emitStderrLine(chatId, provider, line);
  }

  function flushStderrChunk(chatId, provider) {
    const job = ensureJob(chatId);
    if (job.stderrRemainder && job.stderrRemainder.trim()) {
      emitStderrLine(chatId, provider, job.stderrRemainder);
    }
    job.stderrRemainder = '';
  }

  function cancelJob(chatId, message = 'Request cancelled.') {
    const job = jobs[chatId];
    if (!job) {
      const record = loadPersistedJobRecord(chatId);
      if (!record) return false;
      logTrace('turn_cancel_requested', {
        turn_id: chatId,
        provider: record.provider || '',
        mode: 'persisted_only',
      });
      if (record.status === 'running') {
        const nextSeq = getLastEventSeq(record) + 1;
        const provider = record.provider || '';
        const now = Date.now();
        record.status = 'cancelled';
        record.updated_at = now;
        record.events.push({
          turn_id: chatId,
          seq: nextSeq,
          ts: now,
          type: 'status',
          payload: { message, provider, kind: 'cancelled', code: 'cancelled' },
        });
        record.events.push({
          turn_id: chatId,
          seq: nextSeq + 1,
          ts: now + 1,
          type: 'done',
          payload: { status: 'cancelled', provider, code: 'cancelled' },
        });
        savePersistedJobRecord(chatId, record);
      }
      return true;
    }
    if (job.status !== 'running') return true;
    logTrace('turn_cancel_requested', {
      turn_id: chatId,
      provider: job.provider || '',
      mode: 'live',
    });
    if (job.proc) {
      killProcessTree(job.proc);
    }
    job.status = 'cancelled';
    emitStatus(chatId, message, { provider: job.provider || '', kind: 'cancelled', code: 'cancelled' });
    emitDone(chatId, 'cancelled', { provider: job.provider || '', code: 'cancelled' });
    return true;
  }

  function cancelRunningTurnsInScope(scopeKey, threadKey, sessionThreadKey, deepWork) {
    const cancelled = [];
    for (const record of listPersistedJobRecords()) {
      if (record.status !== 'running') continue;
      if (deepWork) {
        if (!matchesWorkspaceThread(record, { sessionThreadKey, scopeKey, threadKey })) continue;
      } else {
        if (record.scope_key?.startsWith('deep-work:') || String(record.thread_key || '') !== threadKey) continue;
        if (!threadKey && String(record.scope_key || buildScopeKey(appId, record.project_id)) !== scopeKey) continue;
      }
      if (cancelJob(record.turn_id, 'Cancelled because a newer request started in this chat.')) cancelled.push(record.turn_id);
    }
    return cancelled;
  }

  function getProviderModelSuggestions(provider) {
    const catalogId = provider === 'ghcopilot' ? 'copilot' : provider;
    return providerCatalog.get()?.providers.find(item => item.id === catalogId)?.models.map(model => model.id) || [];
  }

  /* ── Provider discovery ── */

  function getProviders() {
    if (cfg.providers) return cfg.providers;
    const settings = loadConfig();
    const claudeCommand = which('claude');
    const ghCommand = which('gh');
    const codexSpec = getCodexCommandSpec(settings.codexCommand);
    const cursorSpec = getCursorAgentSpec();
    const adapters = {
      claude: { id: 'claude', command: 'claude', installed: !!claudeCommand },
      copilot: { id: 'ghcopilot', command: 'gh', installed: !!ghCommand },
      codex: { id: 'codex', command: 'codex', installed: !!codexSpec },
      cursor: { id: 'cursor', command: 'cursor-agent', installed: !!cursorSpec },
    };
    const providers = (providerCatalog.get()?.providers || []).flatMap(item => {
      const adapter = adapters[item.id];
      if (!adapter) return [];
      return [{
        ...adapter, name: item.label, streaming: true,
        models: adapter.installed ? item.models.map(model => model.id) : [],
        modelLabels: Object.fromEntries(item.models.map(model => [model.id, model.label])),
      }];
    });
    const installedProviders = providers.filter(p => p.installed).map(p => p.id);
    const preferredDefault = (settings.defaultProvider || '').trim()
      || (settings.cursorModel || settings.cursorEffort ? 'cursor' : '')
      || (settings.codexModel ? 'codex' : '')
      || (settings.ghcopilotModel || settings.ghcopilotEffort ? 'ghcopilot' : '')
      || (settings.claudeModel ? 'claude' : '')
      || installedProviders[0]
      || 'claude';
    return {
      providers,
      default: preferredDefault,
    };
  }

  /* ── Auth check ── */

  function checkAuth(provider) {
    if (provider === 'claude') {
      const resolved = which('claude');
      if (!resolved) return { ok: false, provider, kind: 'provider', code: 'provider_unavailable', error: 'Claude CLI not installed' };
      try {
        const r = execSync(`"${resolved}" auth status`, {
          encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 10000, windowsHide: true,
        });
        const data = JSON.parse(r);
        if (data.loggedIn) return { ok: true, provider, email: data.email || '' };
        return { ok: false, provider, kind: 'auth', code: 'auth_failed', error: "Not logged in. Run 'claude login'." };
      } catch { return { ok: true, provider }; }
    }
    if (provider === 'ghcopilot') {
      const gh = which('gh');
      if (!gh) return { ok: false, provider, kind: 'provider', code: 'provider_unavailable', error: 'GitHub CLI not installed' };
      try {
        execSync(`"${gh}" auth status`, {
          encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 10000, windowsHide: true,
        });
        return { ok: true, provider };
      } catch { return { ok: false, provider, kind: 'auth', code: 'auth_failed', error: "Not logged in. Run 'gh auth login'." }; }
    }
    if (provider === 'codex') {
      const spec = getCodexCommandSpec(loadConfig().codexCommand);
      if (!spec) return { ok: false, provider, kind: 'provider', code: 'provider_unavailable', error: 'Codex CLI not installed' };
      const auth = getCodexAuthState();
      if (auth.ok) return { ...auth, provider };
      return { ...auth, provider, kind: 'auth', code: 'auth_failed' };
    }
    if (provider === 'cursor') {
      const spec = getCursorAgentSpec();
      if (!spec) return { ok: false, provider, kind: 'provider', code: 'provider_unavailable', error: 'Cursor agent CLI not installed' };
      try {
        const r = execSync('cursor-agent status', {
          encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 10000,
          windowsHide: true, shell: process.platform === 'win32',
        });
        if (r.includes('Logged in')) return { ok: true, provider };
        return { ok: false, provider, kind: 'auth', code: 'auth_failed', error: "Not logged in. Run 'cursor-agent login'." };
      } catch (err) {
        const msg = String(err?.message || '');
        if (msg.includes('Logged in')) return { ok: true, provider };
        return { ok: false, provider, kind: 'auth', code: 'auth_failed', error: "Not logged in. Run 'cursor-agent login'." };
      }
    }
    return { ok: false, provider, kind: 'config', code: 'unknown_provider', error: `Unknown provider: ${provider}` };
  }

  /* ── CLI Runner (sandboxed) ── */

  function runChat(chatId, prompt, systemPrompt, provider, model, runOptions = {}) {
    const job = jobs[chatId];
    // A same-thread send may supersede this turn before its deferred runner starts.
    if (!job || job.status !== 'running') return;
    const settings = readStoredConfig();
    const runtime = getRuntimeSettings(settings);
    const verboseEnabled = runtime.verbose;
    const normalizedSystemPrompt = typeof systemPrompt === 'string' ? systemPrompt : '';
    const hasSystemPrompt = normalizedSystemPrompt.trim().length > 0;
    const workingDirectory = runOptions.workingDirectory || cfg.workingDirectory;
    const computerAccess = runOptions.computerAccess === true;
    // SN-356: per-turn overlay; the module-level sandboxCfg is never mutated.
    const turnSandboxCfg = applyComputerAccess(sandboxCfg, computerAccess);
    const sessionScopeKey = job.sessionScopeKey;
    // SN-429: a turn may finish on its provider's completion event while that
    // process is still exiting (flushing its session). Never start the next
    // turn of the same provider session until the previous process has closed,
    // or a resume could race the session it continues.
    const exiting = Object.entries(jobs).find(([id, other]) => id !== chatId && other && other.proc &&
      other.doneEmitted && other.provider === provider && other.sessionScopeKey === sessionScopeKey && other.procClosed);
    if (exiting) {
      logTrace('turn_run_waiting_for_previous_exit', { turn_id: chatId, provider, previous_turn_id: exiting[0] });
      exiting[1].procClosed.then(() => runChat(chatId, prompt, systemPrompt, provider, model, runOptions));
      return;
    }
    // SN-431: a warm-process fallback reruns on exactly the session it targeted.
    const warmFallbackSession = typeof runOptions.warmFallbackSession === 'string' ? runOptions.warmFallbackSession : null;
    let existingSession = warmFallbackSession ?? getProviderSession(provider, sessionScopeKey);
    if (job.deepWork) {
      const binding = sessionState[provider]?.[sessionScopeKey];
      existingSession = warmFallbackSession ?? (runOptions.resumeTurnId && binding?.turnId === runOptions.resumeTurnId && typeof binding.id === 'string'
        ? binding.id : '');
      // A provider may have advanced its transcript before a turn fails or is
      // cancelled. Only a subsequent successful completion can rebind it.
      if (binding) clearProviderSession(provider, sessionScopeKey);
      if (!existingSession && runOptions.transcriptPrompt) {
        prompt = runOptions.transcriptPrompt;
        emitStatus(chatId, 'Continuing from the saved transcript because the previous provider session was unavailable.', {
          provider, code: 'transcript_fallback',
        });
      }
      job.resumingProviderSession = existingSession;
      job.resumeRejected = false;
    }
    // SN-430: a resumed session that already holds this exact page context gets
    // a short reference instead of the full page. `prompt` itself stays full so
    // a rejected-resume relaunch or transcript fallback still sends the page.
    const pageContext = runOptions.pageContext || null;
    let providerPrompt = prompt;
    let pageContextMode = pageContext?.fingerprint ? 'full' : 'none';
    if (pageContext?.fingerprint && existingSession &&
        sessionPageFingerprints.get(pageFingerprintKey(provider, existingSession)) === pageContext.fingerprint) {
      const at = String(prompt).lastIndexOf(pageContext.part);
      if (at >= 0) {
        providerPrompt = `${prompt.slice(0, at)}${UNCHANGED_PAGE_CONTEXT_NOTE}${prompt.slice(at + pageContext.part.length)}`;
        pageContextMode = 'unchanged_reference';
      }
    }
    job.pageSessionId = '';
    job.pageContextDelivery = pageContext?.fingerprint
      ? { fingerprint: pageContext.fingerprint, mode: pageContextMode, sessionId: existingSession || '' }
      : null;
    let tracedCommand = '';

    job.provider = provider;
    job.verbose = verboseEnabled;
    job.scopeKey = runOptions.scopeKey || buildScopeKey(appId, '');
    job.sessionScopeKey = sessionScopeKey;
    job.projectId = runOptions.projectId || job.projectId || '';

    // NOTE: PDF attachments are extracted to plain text server-side (extractPdfText)
    // before runChat is called, so they arrive as fenced code blocks in `prompt`.
    // There is no direct-API bypass here — all providers use the normal CLI path
    // so vault/action tool capabilities are preserved for every provider and turn.

    logTrace('turn_run_start', {
      turn_id: chatId,
      provider,
      requested_model: model || '',
      prompt_chars: String(providerPrompt || '').length,
      page_context_mode: pageContextMode,
      page_context_chars: pageContext?.chars || 0,
      has_system_prompt: hasSystemPrompt,
      system_prompt_via_file: provider === 'claude' && hasSystemPrompt,
      verbose: verboseEnabled,
      computer_access: computerAccess,
      project_id: job.projectId || '',
      scope_key: sessionScopeKey,
      working_directory: workingDirectory,
    });

    let cmd, args, stdinData;
    let warmTurn = null;
    let claudeSystemPromptCleanup = null;
    const boundPort = normalizeBoundPort(runOptions.boundPort);
    // Ensure vault-tool.mjs / companion shell hits THIS server, including a
    // dynamic preview, rather than a remote browser origin or stale :3002.
    const spawnEnv = buildCompanionProviderEnv(process.env, boundPort, chatId);
    const spawnOpts = {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      cwd: workingDirectory,
      env: spawnEnv,
    };

    if (provider === 'claude') {
      cmd = settings.command || 'claude';
      tracedCommand = cmd;
      spawnOpts.shell = process.platform === 'win32';
      args = [
        '-p',
        '--output-format', 'stream-json',
        // Claude CLI: -p/--print + stream-json requires --verbose (otherwise
        // the process exits with that exact error before any events).
        // UI verbosity still follows runtime.verbose in parseLine below.
        '--verbose',
        '--no-session-persistence',
        // Sandbox flags BEFORE --system-prompt: on Windows (shell: true), a
        // multi-line system prompt mangles later args via cmd.exe tokenisation,
        // causing --dangerously-skip-permissions to be silently dropped.
        ...claudeSandboxArgs(turnSandboxCfg),
      ];
      if (hasSystemPrompt) {
        const systemPromptDelivery = buildClaudeSystemPromptArgs(normalizedSystemPrompt, chatId);
        args.push(...systemPromptDelivery.args);
        claudeSystemPromptCleanup = systemPromptDelivery.cleanup;
      }
      const m = model || getProviderModel(settings, 'claude');
      if (m) args.push('--model', m);
      stdinData = providerPrompt;

    } else if (provider === 'ghcopilot') {
      cmd = 'gh';
      tracedCommand = 'gh copilot --';
      let fullPrompt;
      if (existingSession) {
        // Resuming — session already has role context, just send the message
        fullPrompt = providerPrompt;
      } else if (hasSystemPrompt) {
        // First message — embed compact role context (no --system-prompt flag)
        fullPrompt = buildCompactRolePrompt(providerPrompt, normalizedSystemPrompt, agentInfo?.name || 'Assistant');
      } else {
        fullPrompt = providerPrompt;
      }
      // --output-format and -s MUST come before -p; newlines in the prompt
      // break Windows argument parsing if flags follow the prompt text.
      args = ['copilot', '--', '--output-format', 'json', '-s'];
      // ── Sandbox: only auto-approve if profile allows ──
      if (turnSandboxCfg.ghcopilot.autoApprove) args.push('--yolo');
      if (turnSandboxCfg.ghcopilot.computerAccessDisabled) args.push('--deny-tool=shell');
      // Resume previous session for conversation continuity
      if (existingSession) args.push('--resume', existingSession);
      const m = model || resolveProviderModel(settings, 'ghcopilot', getProviderModelSuggestions('ghcopilot', settings, { claudeCommand: which('claude'), codexSpec: getCodexCommandSpec(settings.codexCommand), cursorSpec: getCursorAgentSpec() }));
      if (m) args.push('--model', m);
      const effort = getProviderEffortForModel(settings, 'ghcopilot', m || resolveProviderEffort(settings, 'ghcopilot'));
      if (effort) args.push('--effort', effort);
      args.push('-p', fullPrompt);
      stdinData = null;

    } else if (provider === 'codex') {
      const spec = getCodexCommandSpec(settings.codexCommand);
      if (!spec) {
        emitProviderError(chatId, provider, 'Codex CLI not installed', { kind: 'provider', code: 'provider_unavailable' });
        job.status = 'failed';
        emitDone(chatId, 'failed');
        return;
      }

      cmd = spec.cmd;
      tracedCommand = spec.displayCommand || spec.cmd;
      spawnOpts.shell = spec.shell;
      const argsPrefix = [...spec.baseArgs, 'exec'];
      if (existingSession) argsPrefix.push('resume', existingSession);
      args = [
        ...argsPrefix,
        '--json',
        ...codexExecArgs(turnSandboxCfg, {
          webSearchSupported: codexSupportsWebSearchConfig(spec),
          resume: !!existingSession,
          companionMcp: runOptions.companionMcp,
        }),
      ];
      const m = model || resolveProviderModel(settings, 'codex', getProviderModelSuggestions('codex', settings, { codexSpec: spec }));
      if (m) args.push('-m', m);
      const effort = resolveProviderEffort(settings, 'codex');
      if (effort) args.push('-c', `model_reasoning_effort=${effort}`);
      args.push('-');
      stdinData = existingSession
        ? buildOperationalFollowupPrompt(providerPrompt)
        : !hasSystemPrompt
            ? providerPrompt
            : buildCompactRolePrompt(providerPrompt, normalizedSystemPrompt, agentInfo?.name || 'Assistant');
      // SN-431: a Computer-OFF turn runs on the warm Codex process when one is
      // ready for this exact config. Otherwise this turn spawns `codex exec` as
      // before and a warm process starts in the background for the next turn.
      // Computer-ON turns always spawn: their shell needs this turn's env.
      if (codexWarmPool && runOptions.codexWarm !== false && !computerAccess && turnSandboxCfg.codex?.computerAccessDisabled) {
        const warmSpec = buildCodexWarmSpec({
          spec,
          execArgs: codexExecArgs(turnSandboxCfg, {
            webSearchSupported: codexSupportsWebSearchConfig(spec),
            resume: false,
            companionMcp: runOptions.companionMcp,
          }),
          model: m,
          effort,
          workingDirectory,
          boundPort,
          companionMcp: runOptions.companionMcp,
        });
        const warmServer = warmSpec ? codexWarmPool.getReady(warmSpec) : null;
        logTrace('codex_warm_select', {
          turn_id: chatId,
          eligible: !!warmSpec,
          warm: !!warmServer,
          child_pid: warmServer?.pid || 0,
        });
        if (warmServer) {
          warmTurn = {
            server: warmServer,
            threadId: existingSession || '',
            threadStartParams: warmSpec.thread,
            threadResumeParams: {
              cwd: warmSpec.thread.cwd,
              model: warmSpec.thread.model,
              sandbox: warmSpec.thread.sandbox,
              approvalPolicy: warmSpec.thread.approvalPolicy,
              config: warmSpec.thread.config,
            },
            turnParams: warmSpec.turn,
          };
          tracedCommand = `${spec.displayCommand || spec.cmd} app-server (warm)`;
        }
      }
      // This turn advances the session outside the warm process: unload any
      // copy a warm process holds so it re-reads the thread next time.
      if (!warmTurn && existingSession && codexWarmPool) codexWarmPool.forgetThread(existingSession);

    } else if (provider === 'cursor') {
      const cursorSpec = getCursorAgentSpec();
      if (!cursorSpec) {
        emitProviderError(chatId, provider, 'Cursor agent CLI not installed', { kind: 'provider', code: 'provider_unavailable' });
        job.status = 'failed';
        emitDone(chatId, 'failed');
        return;
      }

      cmd = cursorSpec.cmd;
      tracedCommand = cursorSpec.displayCommand;
      spawnOpts.shell = cursorSpec.shell;
      if (turnSandboxCfg.cursor.computerAccessDisabled) {
        // Computer OFF = no Shell on the owner's PC. Keep Write so vault
        // page_write / the shell-less bridge still work. Windows has no Cursor
        // sandbox, so a per-process deny config is the Shell enforcement
        // boundary. Never spawn unrestricted if it cannot be set.
        try {
          const offConfigDir = path.join(stateDir, 'cursor-computer-off');
          fs.mkdirSync(offConfigDir, { recursive: true });
          fs.writeFileSync(path.join(offConfigDir, 'cli-config.json'), JSON.stringify({
            version: 1,
            editor: { vimMode: false },
            permissions: { allow: [], deny: ['Shell(*)'] },
          }), 'utf8');
          spawnEnv.CURSOR_CONFIG_DIR = offConfigDir;
        } catch (err) {
          emitProviderError(chatId, provider, `Cannot enforce Computer access OFF: ${err.message}`, { kind: 'config', code: 'computer_access_off_config_failed' });
          job.status = 'failed';
          emitDone(chatId, 'failed');
          return;
        }
      }
      // cursor-agent: --print enables headless/script mode; stream-json + stream-partial-output
      // streams text deltas as they arrive.  The prompt is delivered via stdin.
      args = [
        ...cursorSpec.baseArgs,
        '--print',
        '--output-format', 'stream-json',
        '--stream-partial-output',
        '--trust',
        ...cursorHeadlessArgs(turnSandboxCfg),
      ];
      if (existingSession) args.push('--resume', existingSession);
      const m = model || resolveProviderModel(settings, 'cursor', getProviderModelSuggestions('cursor', settings, { claudeCommand: which('claude'), codexSpec: getCodexCommandSpec(settings.codexCommand), cursorSpec }));
      if (m) args.push('--model', m);
      args.push('--workspace', workingDirectory);
      stdinData = existingSession
        ? buildOperationalFollowupPrompt(providerPrompt)
        : !hasSystemPrompt
            ? providerPrompt
            : buildCompactRolePrompt(providerPrompt, normalizedSystemPrompt, agentInfo?.name || 'Assistant');

    } else {
      emitProviderError(chatId, provider, `Unknown provider: ${provider}`, { kind: 'config', code: 'unknown_provider' });
      job.status = 'failed';
      emitDone(chatId, 'failed');
      return;
    }

    let proc;
    try {
      proc = warmTurn
        ? codexWarmPool.startTurn(warmTurn.server, { chatId, ...warmTurn })
        : spawn(cmd, args, spawnOpts);
      job.proc = proc;
      job.procClosed = new Promise((resolve) => { job.resolveProcClosed = resolve; });
      logTrace('provider_spawned', {
        turn_id: chatId,
        provider,
        command: cmd,
        display_command: tracedCommand || cmd,
        arg_count: Array.isArray(args) ? args.length : 0,
        child_pid: proc.pid || 0,
        model: model || getProviderModel(settings, provider),
        warm: !!warmTurn,
        resume: !!existingSession,
        provider_input_chars: typeof stdinData === 'string'
          ? stdinData.length
          : String(Array.isArray(args) ? args[args.length - 1] || '' : '').length,
        cwd: spawnOpts.cwd || '',
        shell: !!spawnOpts.shell,
        windows_hide: !!spawnOpts.windowsHide,
      });
    } catch (err) {
      if (claudeSystemPromptCleanup) claudeSystemPromptCleanup();
      job.status = 'failed';
      logTrace('provider_spawn_failed', {
        turn_id: chatId,
        provider,
        command: cmd,
        error: err,
      });
      emitProviderError(chatId, provider, `CLI not found: ${cmd}`, { kind: 'provider', code: 'provider_unavailable' });
      emitDone(chatId, 'failed');
      return;
    }

    // SN-429: visible progress as soon as the provider starts. Status events are
    // not model output and never count as visible turn output.
    emitStatus(chatId, 'Working…', { provider, kind: 'progress', code: 'provider_working' });

    if (stdinData) {
      try { proc.stdin.write(stdinData); proc.stdin.end(); } catch {}
    }

    let lineBuffer = '', streamed = false, stderrBuf = '';
    let sawTerminal = false;
    const setSawTerminal = () => { sawTerminal = true; };
    let idleWarningTimer = null;
    let idleKillTimer = null;

    function clearIdleTimers() {
      clearTimeout(idleWarningTimer);
      clearTimeout(idleKillTimer);
      idleWarningTimer = null;
      idleKillTimer = null;
    }
    job.clearIdleTimers = clearIdleTimers;

    function resetIdleTimers() {
      clearIdleTimers();
      if (job.status !== 'running') return;
      job.idleWarningEmitted = false;
      if (runtime.idleWarningMs > 0) {
        idleWarningTimer = setTimeout(() => {
          if (job.status !== 'running' || job.idleWarningEmitted) return;
          job.idleWarningEmitted = true;
          emitStatus(chatId, `No output for ${Math.round(runtime.idleWarningMs / 1000)}s — still waiting on ${provider}.`, {
            provider,
            kind: 'idle_warning',
            code: 'idle_warning',
            timeout_ms: runtime.idleWarningMs,
          });
        }, runtime.idleWarningMs);
        if (typeof idleWarningTimer.unref === 'function') idleWarningTimer.unref();
      }
      if (runtime.idleKillMs > 0) {
        idleKillTimer = setTimeout(() => {
          if (job.status !== 'running') return;
          job.status = 'failed';
          killProcessTree(proc);
          emitProviderError(chatId, provider, `No output for ${Math.round(runtime.idleKillMs / 1000)}s — request timed out`, {
            kind: 'timeout',
            code: 'idle_timeout',
            timeout_ms: runtime.idleKillMs,
          });
          emitDone(chatId, 'failed', { provider, code: 'idle_timeout', timeout_ms: runtime.idleKillMs });
        }, runtime.idleKillMs);
        if (typeof idleKillTimer.unref === 'function') idleKillTimer.unref();
      }
    }

    // SN-429: the turn finished on the provider's completion event; process
    // exit is now cleanup only. Kill the tree if it lingers so nothing leaks.
    let exitGraceTimer = null;
    function finishOnCompletionEvent(status, extra = {}) {
      if (job.doneEmitted || job.status !== 'running') return;
      logTrace('provider_completion_event', { turn_id: chatId, provider, child_pid: proc.pid || 0, status });
      emitDone(chatId, status, { provider, ...extra });
      const graceMs = Number.isFinite(cfg.providerExitGraceMs) && cfg.providerExitGraceMs >= 0
        ? cfg.providerExitGraceMs : DEFAULTS.providerExitGraceMs;
      exitGraceTimer = setTimeout(() => {
        if (job.proc !== proc) return;
        logTrace('provider_exit_grace_kill', { turn_id: chatId, provider, child_pid: proc.pid || 0, grace_ms: graceMs });
        killProcessTree(proc);
      }, graceMs);
      if (typeof exitGraceTimer.unref === 'function') exitGraceTimer.unref();
    }
    job.finishOnCompletionEvent = finishOnCompletionEvent;

    proc.stderr.on('data', d => {
      if (job.status === 'cancelled') return;
      const chunk = d.toString('utf8');
      stderrBuf += chunk;
      resetIdleTimers();
      handleStderrChunk(chatId, provider, chunk);
    });
    resetIdleTimers();

    proc.stdout.on('data', data => {
      if (job.status === 'cancelled') return;
      resetIdleTimers();
      lineBuffer += data.toString('utf8');
      const lines = lineBuffer.split('\n');
      lineBuffer = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        parseLine(line, provider, chatId, streamed, s => { streamed = s; }, verboseEnabled, setSawTerminal);
      }
    });

    proc.on('exit', (code, signal) => {
      logTrace('provider_exit', {
        turn_id: chatId,
        provider,
        child_pid: proc.pid || 0,
        exit_code: code,
        exit_signal: signal || '',
        streamed,
        status_at_exit: job.status,
        done_emitted: !!job.doneEmitted,
      });
    });

    proc.on('close', (code, signal) => {
      if (claudeSystemPromptCleanup) claudeSystemPromptCleanup();
      clearIdleTimers();
      clearTimeout(exitGraceTimer);
      if (job.finishOnCompletionEvent === finishOnCompletionEvent) job.finishOnCompletionEvent = null;
      if (typeof job.resolveProcClosed === 'function') job.resolveProcClosed();
      const statusBeforeClose = job.status;
      const doneEmitted = !!job.doneEmitted;
      const stderrChars = stderrBuf.length;
      const bufferedStdoutChars = lineBuffer.length;
      job.proc = null;
      logTrace('provider_closed', {
        turn_id: chatId,
        provider,
        child_pid: proc.pid || 0,
        exit_code: code,
        exit_signal: signal || '',
        streamed,
        status_before_close: statusBeforeClose,
        done_emitted: doneEmitted,
        stderr_chars: stderrChars,
        buffered_stdout_chars: bufferedStdoutChars,
      });
      flushStderrChunk(chatId, provider);
      if (job.status === 'cancelled') {
        pruneJobs();
        return;
      }
      if (job.doneEmitted) {
        pruneJobs();
        return;
      }

      // Flush remaining buffer
      if (lineBuffer.trim()) {
        parseLine(lineBuffer, provider, chatId, streamed, s => { streamed = s; }, verboseEnabled, setSawTerminal);
        lineBuffer = '';
      }
      // SN-431: the warm Codex process failed before this turn produced output
      // or ran a tool. Rerun the same turn with spawn-per-turn on the same
      // provider session, so the turn is never lost.
      if (proc.warmFallback && !job.providerStarted && !job.errorEmitted && !hasVisibleTurnOutput(job)) {
        logTrace('codex_warm_fallback_relaunch', { turn_id: chatId, reason: proc.fallbackReason || '' });
        runChat(chatId, prompt, systemPrompt, provider, model, { ...runOptions, codexWarm: false, warmFallbackSession: existingSession || '' });
        return;
      }
      if (job.resumeRejected && !job.providerSessionId && !job.providerStarted && !job.errorEmitted && !hasVisibleTurnOutput(job)) {
        // Same durable turn, same tools and access, and a single fresh launch.
        runChat(chatId, prompt, systemPrompt, provider, model, { ...runOptions, resumeTurnId: '' });
        return;
      }

      // Claude in stream-json mode always emits a terminal `result` event
      // before exiting after streaming any output. If we received tokens but
      // exit 0 without one, the response is incomplete (quota hit, killed
      // externally, network drop). Treat as failure rather than silently
      // marking 'completed' — otherwise the UI shows a single opening
      // sentence and then appears to stall, because the bridge already wrote
      // `done` with status:completed.
      const protocolIncomplete = code === 0 && streamed && !sawTerminal && provider === 'claude';

      if (code === 0 && !protocolIncomplete && !(job.deepWork && job.errorEmitted)) {
        job.status = 'completed';
      } else {
        job.status = 'failed';
        let errMsg;
        if (protocolIncomplete) {
          errMsg = `${provider} CLI exited without completing the response. The provider may have hit a quota, lost the network, or been killed externally.`;
        } else {
          errMsg = stderrBuf.trim() || `CLI exited with code ${code}. Check authentication or settings.`;
        }
        if (!job.errorEmitted) {
          emitProviderError(chatId, provider, errMsg, {
            exit_code: code,
            ...(protocolIncomplete ? { kind: 'protocol', code: 'protocol_incomplete' } : {}),
          });
        }
      }
      emitDone(chatId, job.status, code === 0 && !protocolIncomplete
        ? {}
        : { exit_code: code, ...(protocolIncomplete ? { code: 'protocol_incomplete' } : {}) });
      pruneJobs();
    });

    proc.on('error', err => {
      clearIdleTimers();
      clearTimeout(exitGraceTimer);
      if (typeof job.resolveProcClosed === 'function') job.resolveProcClosed();
      const statusBeforeError = job.status;
      job.proc = null;
      job.status = 'failed';
      logTrace('provider_error', {
        turn_id: chatId,
        provider,
        child_pid: proc.pid || 0,
        status_before_error: statusBeforeError,
        error: err,
      });
      if (!job.errorEmitted) emitProviderError(chatId, provider, `CLI error: ${err.message}`);
      emitDone(chatId, 'failed');
    });
  }

  function parseLine(line, provider, chatId, streamed, setStreamed, verboseEnabled, setSawTerminal) {
    const markTerminal = typeof setSawTerminal === 'function' ? setSawTerminal : () => {};
    if (provider === 'claude') {
      try {
        const event = JSON.parse(line);
        const etype = event.type || '';
        emitCommandEvents(chatId, provider, event);
        if (etype === 'assistant') {
          for (const block of (event.message?.content || [])) {
            if (block.type === 'text') { setStreamed(true); emitToken(chatId, block.text); }
            else if (block.type === 'tool_use') {
              const i = block.input || {};
              const detail = i.command || i.file_path || i.path || i.pattern || i.url || i.description || '';
              setStreamed(true);
              if (verboseEnabled) emitToolCall(chatId, block.name, detail, { input: i });
            }
            else if (block.type === 'tool_result') {
              if (verboseEnabled) emitToolResult(chatId, block.name || block.tool_name || 'tool', block.content || block.result || '');
            }
          }
        } else if (etype === 'content_block_delta') {
          const delta = event.delta || {};
          if (delta.type === 'text_delta') { setStreamed(true); emitToken(chatId, delta.text || ''); }
        } else if (etype === 'result') {
          markTerminal();
          if (event.is_error) emitProviderError(chatId, provider, event.result || 'CLI returned an error');
          else if (!streamed) emitToken(chatId, event.result || '');
        }
      } catch {
        if (verboseEnabled) emitStatus(chatId, line, { source: 'stdout', provider, code: 'stdout' });
      }
    } else if (provider === 'ghcopilot') {
      try {
        const event = JSON.parse(line);
        if (/^tool[._]/.test(event.type || '')) ensureJob(chatId).providerStarted = true;
        if (event.type === 'assistant.message_delta') {
          const delta = (event.data || {}).deltaContent || '';
          if (delta) { setStreamed(true); emitToken(chatId, delta); }
        } else if (event.type === 'assistant.message' && !streamed) {
          const content = (event.data || {}).content || '';
          if (content) { setStreamed(true); emitToken(chatId, content); }
        } else if (verboseEnabled && (event.type === 'assistant.thought' || event.type === 'assistant.thought_delta') && !streamed) {
          const thought = (event.data || {}).deltaContent || (event.data || {}).content || '';
          if (thought) emitThinking(chatId, thought, { provider });
        } else if (event.type === 'session.error') {
          const d = event.data || {};
          if (markRejectedResume(chatId, d.message)) return;
          const kind = d.errorType ? `[${d.errorType}] ` : '';
          emitProviderError(chatId, provider, `${kind}${d.message || 'GH Copilot session error'}`, { error_type: d.errorType || '' });
        } else if (event.type === 'result') {
          markTerminal();
          const job = ensureJob(chatId);
          if (job.resumeRejected && !job.providerStarted && !hasVisibleTurnOutput(job)) return;
          if (event.sessionId) rememberProviderSession(chatId, provider, event.sessionId);
          const exitCode = typeof event.exitCode === 'number' ? event.exitCode : 0;
          if (exitCode === 0) {
            job.status = 'completed';
            emitDone(chatId, 'completed', { provider });
          } else {
            job.status = 'failed';
            emitProviderError(chatId, provider, `GH Copilot exited with code ${exitCode}`, {
              exit_code: exitCode,
              kind: 'provider',
              code: 'provider_exit',
            });
            emitDone(chatId, 'failed', { provider, exit_code: exitCode });
          }
        }
      } catch {
        // Non-JSON lines (banners, stats) — ignore silently
      }
    } else if (provider === 'codex') {
      try {
        const event = JSON.parse(line);
        emitCommandEvents(chatId, provider, event);
        if (event.type === 'thread.started' && event.thread_id) {
          rememberProviderSession(chatId, provider, event.thread_id);
        } else if (event.type === 'item.started') {
          ensureJob(chatId).providerStarted = true;
          const item = event.item || {};
          if (verboseEnabled && item.type === 'command_execution' && item.command) {
            emitToolCall(chatId, item.type, item.command, {
              provider,
              command: item.command,
            });
          }
        } else if (event.type === 'item.completed') {
          const item = event.item || {};
          if (item.type === 'agent_message' && item.text) {
            setStreamed(true);
            emitToken(chatId, item.text);
          } else if (item.type === 'error' && item.message) {
            emitProviderError(chatId, provider, item.message);
          } else if (verboseEnabled && (item.type === 'reasoning' || item.type === 'thinking') && item.text) {
            emitThinking(chatId, item.text, { provider });
          } else if (verboseEnabled && item.type === 'command_execution' && (item.command || typeof item.exit_code === 'number' || item.aggregated_output)) {
            emitToolResult(chatId, item.type, formatCodexCommandExecutionResult(item), {
              provider,
              command: item.command || '',
              exit_code: typeof item.exit_code === 'number' ? item.exit_code : undefined,
            });
          } else if (verboseEnabled && (item.type === 'tool_call' || item.type === 'function_call') && (item.name || item.tool_name || item.command)) {
            emitToolCall(chatId, item.name || item.tool_name || 'tool', item.command || item.arguments || item.input || '', { provider });
          } else if (verboseEnabled && item.type === 'tool_result' && (item.output || item.content || item.result)) {
            emitToolResult(chatId, item.name || item.tool_name || 'tool', item.output || item.content || item.result, { provider });
          }
        } else if (event.type === 'agent_message_delta') {
          const delta = event.delta || event.text || event?.data?.delta || '';
          if (delta) {
            setStreamed(true);
            emitToken(chatId, delta);
          }
        } else if (event.type === 'agent_message') {
          const content = event.text || event?.data?.content || '';
          if (content && !streamed) {
            setStreamed(true);
            emitToken(chatId, content);
          }
        } else if (event.type === 'turn.completed') {
          // SN-429: Codex's own completion event ends the turn; process exit is
          // only the fallback (see proc 'close'). A rejected resume with no
          // output is left to the close handler, which relaunches fresh.
          markTerminal();
          const job = ensureJob(chatId);
          if (job.resumeRejected && !job.providerSessionId && !job.providerStarted && !hasVisibleTurnOutput(job)) return;
          if (typeof job.finishOnCompletionEvent === 'function') {
            job.finishOnCompletionEvent(job.deepWork && job.errorEmitted ? 'failed' : 'completed');
          }
        } else if (event.type === 'turn.failed') {
          const err = event.error?.message || event.message || 'Codex run failed';
          if (markRejectedResume(chatId, err)) return;
          if (isLikelyMissingCodexThread(err)) {
            const job = ensureJob(chatId);
            clearProviderSession('codex', job.sessionScopeKey || job.scopeKey || buildScopeKey(appId, job.projectId || ''));
          }
          emitProviderError(chatId, provider, err);
        }
      } catch {
        // Non-JSON lines (banners, stats) — ignore silently
      }
    } else if (provider === 'cursor') {
      // cursor-agent stream-json + --stream-partial-output event protocol:
      //   system         — boot metadata (ignored for token output)
      //   user           — echo of user prompt (ignored)
      //   thinking       — extended reasoning; subtype "delta" carries the text
      //   assistant      — text token; presence of timestamp_ms flags a delta vs
      //                    final assembled message (no timestamp_ms)
      //   tool_call      — tool invocation (verbose only)
      //   result         — terminal event; carries session_id and usage
      try {
        const event = JSON.parse(line);
        if (!event || typeof event.type !== 'string') return;
        emitCommandEvents(chatId, provider, event);
        const etype = event.type;
        const subtype = typeof event.subtype === 'string' ? event.subtype : '';

        if (etype === 'system' || etype === 'user') {
          // Ignore — system is init metadata; user is the prompt echo.
          return;
        }

        if (etype === 'thinking') {
          if (subtype === 'delta' && typeof event.text === 'string' && event.text) {
            if (verboseEnabled) emitThinking(chatId, event.text, { provider });
          }
          return;
        }

        if (etype === 'assistant') {
          const msg = event.message;
          const content = msg && Array.isArray(msg.content) ? msg.content : [];
          const text = content
            .filter(b => b && b.type === 'text' && typeof b.text === 'string')
            .map(b => b.text)
            .join('');
          const isDelta = typeof event.timestamp_ms === 'number';
          if (isDelta) {
            if (text) { setStreamed(true); emitToken(chatId, text); }
          } else if (text && !streamed) {
            // Final assembled message — emit only when no deltas arrived
            setStreamed(true); emitToken(chatId, text);
          }
          return;
        }

        if (etype === 'tool_call') {
          ensureJob(chatId).providerStarted = true;
          if (verboseEnabled) {
            const toolObj = event.tool_call && typeof event.tool_call === 'object' ? event.tool_call : {};
            const toolName = Object.keys(toolObj)[0] || 'tool';
            const subtypeLabel = subtype ? `.${subtype}` : '';
            emitToolCall(chatId, `tool_call${subtypeLabel}`, toolName, { provider });
          }
          return;
        }

        if (etype === 'result') {
          markTerminal();
          const job = ensureJob(chatId);
          if ((event.is_error === true || subtype === 'error') && markRejectedResume(chatId, event.result)) return;
          const sid = typeof event.session_id === 'string' ? event.session_id.trim() : '';
          if (sid) rememberProviderSession(chatId, provider, sid);

          if (event.is_error === true || subtype === 'error') {
            const errMsg = typeof event.result === 'string' ? event.result : 'Cursor agent returned an error.';
            emitProviderError(chatId, provider, errMsg);
            job.status = 'failed';
            emitDone(chatId, 'failed', { provider });
          } else {
            if (!streamed && typeof event.result === 'string' && event.result) {
              setStreamed(true); emitToken(chatId, event.result);
            }
            job.status = 'completed';
            emitDone(chatId, 'completed', { provider });
          }
          return;
        }

        // Unknown event — emit as verbose if enabled
        if (verboseEnabled) emitStatus(chatId, line, { source: 'stdout', provider, code: 'stdout' });
      } catch {
        // Non-JSON lines — ignore silently
      }
    }
  }

  function pruneJobs() {
    const ids = Object.keys(jobs);
    if (ids.length > cfg.maxHistoryJobs + 10) {
      for (const id of ids.slice(0, ids.length - cfg.maxHistoryJobs)) delete jobs[id];
    }
  }

  function attachSocketResumeHandler() {
    if (!io || typeof io.on !== 'function') return;
    io.on('connection', socket => {
      if (!socket || typeof socket.on !== 'function' || typeof socket.emit !== 'function') return;
      logTrace('socket_connected', {
        socket_id: socket.id || '',
        transport: socket.conn && socket.conn.transport ? socket.conn.transport.name : '',
        ip: socket.handshake && socket.handshake.address ? socket.handshake.address : '',
        user_agent: socket.handshake && socket.handshake.headers ? String(socket.handshake.headers['user-agent'] || '') : '',
      });
      socket.on('disconnect', reason => {
        logTrace('socket_disconnected', {
          socket_id: socket.id || '',
          reason: String(reason || ''),
          transport: socket.conn && socket.conn.transport ? socket.conn.transport.name : '',
        });
      });
      socket.on('chat_resume', payload => {
        const resume = payload && typeof payload === 'object' && payload.resume ? payload.resume : (payload || {});
        const turnId = typeof resume.turn_id === 'string' ? resume.turn_id.trim() : '';
        const lastSeq = typeof resume.last_seq === 'number' ? resume.last_seq : -1;
        logTrace('socket_resume_requested', {
          socket_id: socket.id || '',
          turn_id: turnId,
          last_seq: lastSeq,
        });
        if (!turnId) {
          logTrace('socket_resume_invalid', {
            socket_id: socket.id || '',
            payload,
          });
          socket.emit('chat_resume_ack', { turn_id: '', status: 'invalid', replayed: 0, last_seq: -1 });
          return;
        }
        replayTurnEvents(socket, turnId, lastSeq);
      });
    });
  }

  if (shouldRecoverInterruptedJobs) recoverInterruptedJobs();
  attachSocketResumeHandler();

  /* ── Request Router ── */

  // SN-377: one turn-acceptance path shared by POST /send and host-started
  // turns (Jupyter cell wakes). `req` is null for host turns.
  async function acceptTurn(data, req) {
    const reply = (code, body) => ({ code, body });
    const message = (data.message || '').trim();
    const requestSettings = {
      ...readStoredConfig(),
      ...(typeof data.projectId === 'string' ? { projectId: data.projectId.trim() } : {}),
    };
    const configuredScope = getActiveScopeSettings(requestSettings);
    const deepWorkCapability = extractDeepWorkCapability(data.app_context);
    let activeScope = configuredScope;
    let companionBridgeRoot = path.join(cfg.workingDirectory, '.smart-notes-companion-log-form-bridge');
    if (deepWorkCapability !== null) {
      if (!deepWorkCapability || typeof cfg.resolveDeepWorkTurn !== 'function') {
        return reply(403, { error: 'A valid active Deep Work workspace capability is required.' });
      }
      const resolvedDeepWork = await cfg.resolveDeepWorkTurn(deepWorkCapability);
      if (!resolvedDeepWork?.scopeKey || !resolvedDeepWork?.companionBridgeRoot) {
        return reply(403, { error: 'Deep Work capability is invalid or expired; relaunch the workspace.' });
      }
      activeScope = {
        project: null,
        scopeKey: resolvedDeepWork.scopeKey,
        workingDirectory: resolvedDeepWork.workingDirectory || cfg.workingDirectory,
      };
      companionBridgeRoot = resolvedDeepWork.companionBridgeRoot;
    }
    const companionApiTarget = {
      ...resolveCompanionApiTarget({
        boundPort: cfg.boundPort,
        browserOrigin: data.browser_origin,
      }),
      companionBridgeRoot,
    };
    const provider = data.provider || getProviders().default || 'ghcopilot';
    const computerAccess = data.computer_access === true;
    const codexMcp = provider === 'codex' && !computerAccess;
    let appContext = rewriteCompanionAppContext(data.app_context, { ...companionApiTarget, codexMcp });
    const auth = checkAuth(provider);
    if (!auth.ok && auth.code !== 'unknown_provider') {
      return reply(400, {
        error: auth.error,
        provider: auth.provider || provider,
        kind: auth.kind || 'auth',
        code: auth.code || 'auth_failed',
      });
    }
    const uploadedImages = sanitizeUploadedAttachments(data.images, uploadDir, ALLOWED_IMAGE_EXT);
    // PDF attachments: sanitize paths then extract text server-side so every
    // provider receives the document content through the normal CLI path.
    const sanitizedPdfAttachments = sanitizeUploadedAttachments(data.documents, uploadDir, new Set(['.pdf']));
    const hasSanitizedAttachments = uploadedImages.length > 0 || sanitizedPdfAttachments.length > 0;
    if (!message && !hasSanitizedAttachments) return reply(400, { error: 'No message provided' });
    const attachmentOnlyPrompt = hasSanitizedAttachments
      ? `Please review the attached file(s): ${[...uploadedImages, ...sanitizedPdfAttachments].map(file => file.name || path.basename(file.path)).join(', ')}.`
      : '';
    // SN-202: Smart Notes may allocate the durable turn ID before sending so
    // it can persist the reattach pointer before a mobile PWA is frozen or
    // torn down. Accept only UUID-shaped client IDs and never overwrite an
    // existing durable run.
    const requestedTurnId = typeof data.turn_id === 'string' ? data.turn_id.trim() : '';
    if (requestedTurnId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestedTurnId)) {
      return reply(400, { error: 'Invalid turn_id' });
    }
    if (requestedTurnId && (jobs[requestedTurnId] || loadPersistedJobRecord(requestedTurnId))) {
      return reply(409, { error: 'turn_id already exists' });
    }
    const threadKey = typeof data.thread_key === 'string' ? data.thread_key.trim() : '';
    if (data.thread_key !== undefined && (!threadKey || threadKey.length > 2048 || /[\x00-\x1f]/.test(threadKey))) {
      return reply(400, { error: 'Invalid thread_key' });
    }
    if (threadKey.startsWith('dwc_') && (!deepWorkCapability || !threadKey.startsWith(`${deepWorkCapability}::`))) {
      return reply(403, { error: 'The Companion thread does not match the active Deep Work capability.' });
    }
    // SN-356: Computer access is an explicit per-turn opt-in from the
    // Companion checkbox. Absent/false = off. It applies to Deep Work turns
    // too: the owner's checkbox is the only authority, and silently forcing
    // Deep Work turns off made a checked box arm nothing (rework cycle 2).
    // A reopened Deep Work workspace has a new capability; resume the provider
    // session by the stable root scope so the conversation is not lost.
    const deepWork = Boolean(deepWorkCapability);
    const sessionThreadKey = deepWork ? stableThreadKey(threadKey, activeScope.scopeKey) : threadKey;
    const sessionScopeKey = computerAccessSessionKey(getSessionScopeKey(activeScope.scopeKey, sessionThreadKey, deepWork), computerAccess);
    const chatId = requestedTurnId || crypto.randomUUID();
    if (deepWorkCapability) appContext += `\n- companionTurnId: ${chatId}`;
    const pdfTextResults = await Promise.all(sanitizedPdfAttachments.map(doc => extractPdfText(doc.path)));
    const supersededTurnIds = cancelRunningTurnsInScope(activeScope.scopeKey, threadKey, sessionThreadKey, deepWork);
    logTrace('turn_created', {
      ...getRequestClientDetails(req),
      turn_id: chatId,
      provider,
      model: (data.model || '').trim(),
      history_messages: Array.isArray(data.history) ? data.history.length : 0,
      image_count: uploadedImages.length,
      document_count: sanitizedPdfAttachments.length,
      has_link_content: !!data.link_content,
      has_app_context: !!appContext,
      computer_access: computerAccess,
      computer_access_requested: data.computer_access === true,
      deep_work: deepWorkCapability !== null,
      browser_origin: companionApiTarget.browserOrigin,
      host_api_base_url: companionApiTarget.apiBaseUrl,
      host_api_port: companionApiTarget.port,
      page_context: String(data.page_context || ''),
      project_id: activeScope.project?.id || '',
      scope_key: activeScope.scopeKey,
      thread_key: threadKey,
      working_directory: activeScope.workingDirectory,
      superseded_turn_ids: supersededTurnIds,
    });
    // App-supplied agent instructions override the default system prompt.
    const resolvedSystemPrompt = typeof cfg.systemPrompt === 'function'
      ? cfg.systemPrompt()
      : cfg.systemPrompt;
    let sysText = agentInfo?.instructions || resolvedSystemPrompt;
    if (codexMcp) sysText += '\n\nFor this Computer-OFF Codex turn, call smart_notes_companion MCP tools and use their returned JSON. Do not use Write/Read bridge files; any generic bridge-file guidance is for other providers.';
    if (activeScope.project) {
      sysText += `\n\nSelected project: ${activeScope.project.name}\nProject repo root: ${activeScope.project.repoRoot}`;
      if (activeScope.project.instructions) sysText += `\n${activeScope.project.instructions}`;
    }
    if (appContext) sysText += `\n\n${appContext}`;
    const computerAccessGuidance = buildComputerAccessGuidance(computerAccess);
    sysText += `\n\n${computerAccessGuidance}`;
    // SN-430: the page rides in the message body only (below). It used to be
    // appended here as well, which gave Claude the page twice; the compact role
    // prompt for the other providers never kept it.
    const pageContextText = typeof data.page_context === 'string' ? data.page_context : String(data.page_context || '');
    const pageContextPart = pageContextText ? `Current note content:\n${pageContextText}` : '';

    const parts = [];
    // Put current message FIRST so it stays prominent in the prompt.
    // GH Copilot CLI ignores trailing questions after long history blocks.
    parts.push(message || attachmentOnlyPrompt);
    if (uploadedImages.length) {
      parts.push('', 'Attached images (file paths on disk):');
      for (const img of uploadedImages) parts.push(`- ${img.name || 'image'}: ${img.path}`);
    }
    // PDF text is injected as fenced code blocks so all providers (Claude,
    // Codex, Cursor, GH Copilot) receive the document content and vault/action
    // tools remain available throughout the turn.
    for (let i = 0; i < sanitizedPdfAttachments.length; i++) {
      const doc = sanitizedPdfAttachments[i];
      const text = pdfTextResults[i];
      if (text && text.trim()) {
        parts.push('', `Attached PDF: ${doc.name || 'document.pdf'}`, '```text', text.trim(), '```');
      } else {
        parts.push('', `Attached PDF: ${doc.name || 'document.pdf'} (text could not be extracted from this PDF — it may be encrypted or image-only)`);
      }
    }
    if (data.link_content) parts.push('', 'Content from a linked URL the user shared:', data.link_content);
    const sanitizedHistory = sanitizeConversationHistory(data.history);
    // Windows Copilot sends -p through the command line, which has a much
    // smaller budget than the stdin used by the other providers.
    const expandedTranscript = deepWork && !(provider === 'ghcopilot' && process.platform === 'win32');
    const recentHistory = expandedTranscript
      ? sanitizedHistory.filter(({ content }) => content.trim()).slice(-DEEP_WORK_TRANSCRIPT_MESSAGES)
      : sanitizedHistory.slice(-6);
    const historyParts = recentHistory.length ? [
      '', 'Earlier in this conversation:',
      ...recentHistory.map(({ role, content }) => {
        const limit = expandedTranscript ? DEEP_WORK_TRANSCRIPT_MESSAGE_CHARS : role === 'assistant' ? 400 : Infinity;
        const text = content.length > limit ? `${content.slice(0, limit)}…` : content;
        return `${role === 'user' ? 'User' : 'Assistant'}: ${text}`;
      }),
    ] : [];
    const historyIndex = parts.length;
    const legacyHasSession = (provider === 'ghcopilot' || provider === 'codex') && getProviderSession(provider, sessionScopeKey);
    if (!deepWork && !legacyHasSession) parts.push(...historyParts);

    // Include page_context in the message body so all providers receive the
    // note content.  buildCompactRolePrompt (Codex/GH Copilot) only keeps
    // the first paragraph of sysText, so injecting into sysText alone drops
    // the context for every non-Claude provider.
    if (appContext) {
      parts.push('', appContext);
    }
    // Every provider (incl. compact-role Codex/Copilot prompts) must see
    // this turn's Computer access state, so it rides in the message body too.
    parts.push('', computerAccessGuidance);
    if (pageContextPart) {
      parts.push('', pageContextPart);
    }

    jobs[chatId] = {
      status: 'running',
      proc: null,
      nextSeq: 0,
      provider,
      model: (data.model || '').trim(),
      projectId: activeScope.project?.id || '',
      scopeKey: activeScope.scopeKey,
      threadKey,
      sessionThreadKey,
      sessionScopeKey,
      deepWork,
      workingDirectory: activeScope.workingDirectory,
      request: {
        message,
        app_context: appContext,
        browser_origin: companionApiTarget.browserOrigin,
        host_api_base_url: companionApiTarget.apiBaseUrl,
        page_context: data.page_context || '',
        images: uploadedImages.map(image => ({ name: image.name, path: image.path })),
        documents: sanitizedPdfAttachments.map(document => ({ name: document.name, path: document.path, mimeType: document.mimeType })),
        provider,
        model: (data.model || '').trim(),
        project_id: activeScope.project?.id || '',
        working_directory: activeScope.workingDirectory,
        computer_access: computerAccess,
        // SN-409: host-started turns (wakes) are not owner messages.
        host_initiated: req === null,
      },
      doneEmitted: false,
      errorEmitted: false,
      idleWarningEmitted: false,
      stderrRemainder: '',
      record: createJobRecord(chatId, {
        provider,
        model: (data.model || '').trim(),
        project_id: activeScope.project?.id || '',
        scope_key: activeScope.scopeKey,
        thread_key: threadKey,
        session_thread_key: sessionThreadKey,
        request: {
          message,
          app_context: appContext,
          browser_origin: companionApiTarget.browserOrigin,
          host_api_base_url: companionApiTarget.apiBaseUrl,
          page_context: data.page_context || '',
          images: uploadedImages.map(image => ({ name: image.name, path: image.path })),
          documents: sanitizedPdfAttachments.map(document => ({ name: document.name, path: document.path, mimeType: document.mimeType })),
          provider,
          model: (data.model || '').trim(),
          project_id: activeScope.project?.id || '',
          working_directory: activeScope.workingDirectory,
          computer_access: computerAccess,
          host_initiated: req === null,
        },
      }),
    };
    savePersistedJobRecord(chatId, jobs[chatId].record);
    recordUsage(provider, (data.model || '').trim());
    const transcriptPrompt = deepWork && historyParts.length
      ? [...parts.slice(0, historyIndex), ...historyParts, ...parts.slice(historyIndex)].join('\n')
      : '';
    setImmediate(() => runChat(chatId, parts.join('\n'), sysText, provider, (data.model || '').trim(), {
      workingDirectory: activeScope.workingDirectory,
      scopeKey: activeScope.scopeKey,
      resumeTurnId: typeof data.resume_turn_id === 'string' ? data.resume_turn_id : '',
      transcriptPrompt,
      pageContext: pageContextPart ? {
        part: pageContextPart,
        chars: pageContextText.length,
        fingerprint: crypto.createHash('sha256').update(pageContextText).digest('hex'),
      } : null,
      projectId: activeScope.project?.id || '',
      boundPort: companionApiTarget.port,
      computerAccess,
      companionMcp: codexMcp ? {
        root: companionBridgeRoot,
        capability: deepWorkCapability || '',
        script: path.join(__dirname, 'companion-mcp.js'),
      } : null,
    }));
    return reply(200, { status: 'ok', chat_id: chatId, turn_id: chatId });
  }

  function handleRequest(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const apiPath = url.pathname.slice(cfg.urlPrefix.length);

    // Trace every /api/chat/* request hit so we can correlate client send attempts
    // with server-side processing (especially mobile turns that fail before turn_created).
    // Skip /trace-event itself to avoid trace-feedback loops.
    if (apiPath !== '/trace-event') {
      logTrace('http_request', {
        ...getRequestClientDetails(req),
        method: String(req.method || ''),
        path: apiPath,
      });
    }

    if (apiPath === '/providers'  && req.method === 'GET') {
      return void providerCatalog.refresh().then(() => sendJson(res, 200, getProviders()));
    }
    if (apiPath === '/auth'       && req.method === 'GET')  return sendJson(res, 200, checkAuth(url.searchParams.get('provider') || 'claude'));
    if (apiPath === '/settings'   && req.method === 'GET')  return sendJson(res, 200, loadConfig());
    if (apiPath === '/sandbox'    && req.method === 'GET')  return sendJson(res, 200, { profile: typeof cfg.sandbox === 'string' ? cfg.sandbox : 'custom', config: sandboxCfg });
    if (apiPath === '/agent'      && req.method === 'GET')  {
      const scope = getActiveScopeSettings();
      return sendJson(res, 200, agentInfo
        ? {
            name: agentInfo.name,
            active: true,
            appId,
            stateScopeId: scope.scopeKey,
            projectId: scope.project?.id || '',
            workingDirectory: scope.workingDirectory,
          }
        : {
            name: null,
            active: false,
            appId,
            stateScopeId: scope.scopeKey,
            projectId: scope.project?.id || '',
            workingDirectory: scope.workingDirectory,
          });
    }
    if (apiPath === '/usage'      && req.method === 'GET')  return sendJson(res, 200, getUsageSummary());
    if (apiPath === '/trace-info' && req.method === 'GET')  return sendJson(res, 200, { appId, file: traceFilePath, boot_id: traceBootId });
    if (apiPath === '/trace-log'  && req.method === 'GET') {
      const tail = Math.min(5000, asPositiveInt(url.searchParams.get('tail')) || 0);
      return sendText(res, 200, readTraceLog(tail));
    }
    if (apiPath === '/trace-log'  && req.method === 'DELETE') {
      if (!clearTraceLog()) return sendJson(res, 500, { error: 'Could not clear trace log' });
      logTrace('trace_log_cleared', { source: 'http' });
      return sendJson(res, 200, { status: 'ok', file: traceFilePath });
    }
    if (apiPath === '/trace-event' && req.method === 'POST') {
      readBody(req, 64 * 1024).then(buf => {
        const data = JSON.parse(buf.toString('utf8'));
        logTrace('client_trace', {
          ...getRequestClientDetails(req),
          client_event: String(data.event || 'event'),
          turn_id: typeof data.turn_id === 'string' ? data.turn_id.trim() : '',
          socket_id: typeof data.socket_id === 'string' ? data.socket_id.trim() : '',
          detail: data.detail && typeof data.detail === 'object' ? data.detail : {},
        });
        sendJson(res, 200, { status: 'ok' });
      }).catch(err => sendJson(res, 400, { error: err.message }));
      return;
    }

    // ── Static files (chat-widget.js etc.) ──
    if (apiPath.startsWith('/static/') && req.method === 'GET') {
      const safeName = path.basename(apiPath.slice(8));
      const filePath = path.join(__dirname, 'static', safeName);
      if (fs.existsSync(filePath)) {
        const content = fs.readFileSync(filePath);
        const ext = path.extname(safeName);
        const mime = { '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html' }[ext] || 'text/plain';
        res.writeHead(200, { 'Content-Type': mime, 'Content-Length': content.length, 'Cache-Control': 'no-cache' });
        res.end(content);
        return;
      }
    }

    if (apiPath === '/send' && req.method === 'POST') {
      readBody(req, cfg.maxBodySize).then(async buf => {
        const data = JSON.parse(buf.toString('utf8'));
        const result = await acceptTurn(data, req);
        sendJson(res, result.code, result.body);
      }).catch(err => sendJson(res, 400, { error: err.message }));
      return;
    }

    if (apiPath === '/cancel' && req.method === 'POST') {
      readBody(req, 4096).then(buf => {
        const data = JSON.parse(buf.toString('utf8'));
        const turnId = data.cancel || data.turn_id || data.chat_id;
        logTrace('cancel_request_received', {
          ...getRequestClientDetails(req),
          turn_id: turnId || '',
        });
        if (!turnId || !cancelJob(turnId, data.message || 'Request cancelled.')) {
          return sendJson(res, 404, { error: 'Unknown chat_id' });
        }
        sendJson(res, 200, { status: 'ok', chat_id: turnId, turn_id: turnId });
      }).catch(err => sendJson(res, 400, { error: err.message }));
      return;
    }

    if (apiPath === '/reset-session' && req.method === 'POST') {
      readBody(req, 4096).then(buf => {
        const data = buf.length ? JSON.parse(buf.toString('utf8')) : {};
        const activeScope = getActiveScopeSettings();
        const threadKey = typeof data.thread_key === 'string' ? data.thread_key.trim() : '';
        clearProviderSessions(getSessionScopeKey(activeScope.scopeKey, threadKey));
        sendJson(res, 200, { status: 'ok', stateScopeId: activeScope.scopeKey, projectId: activeScope.project?.id || '' });
      }).catch(err => sendJson(res, 400, { error: err.message }));
      return;
    }

    if (apiPath === '/upload' && req.method === 'POST') {
      readBody(req, 10 * 1024 * 1024).then(buf => {
        const parts = parseMultipart(buf, req.headers['content-type'] || '');
        if (!parts?.length) return sendJson(res, 400, { error: 'No file provided' });
        const filePart = parts.find(p => p.name === 'file');
        if (!filePart?.filename) return sendJson(res, 400, { error: 'No filename' });
        const ext = path.extname(filePart.filename).toLowerCase();
        if (!ALLOWED_UPLOAD_EXT.has(ext)) return sendJson(res, 400, { error: `Unsupported file type: ${ext}` });
        const safeName = filePart.filename.replace(/[^a-zA-Z0-9._-]/g, '_');
        const ts = new Date().toISOString().replace(/[:.T-]/g, '').slice(0, 14);
        const savePath = path.join(uploadDir, `${ts}_${safeName}`);
        fs.writeFileSync(savePath, filePart.data);
        sendJson(res, 200, { path: savePath, name: filePart.filename, mimeType: UPLOAD_MIME_BY_EXT[ext] || 'application/octet-stream' });
      }).catch(err => sendJson(res, 400, { error: err.message }));
      return;
    }

    if (apiPath === '/fetch-url' && req.method === 'POST') {
      readBody(req, cfg.maxBodySize).then(async buf => {
        const data = JSON.parse(buf.toString('utf8'));
        const url = (data.url || '').trim();
        if (!url) return sendJson(res, 400, { error: 'No URL provided' });
        if (!url.startsWith('http://') && !url.startsWith('https://')) return sendJson(res, 400, { error: 'URL must start with http:// or https://' });
        const mod = url.startsWith('https') ? require('https') : require('http');
        const text = await new Promise((resolve, reject) => {
          const r = mod.get(url, { headers: { 'User-Agent': 'Mozilla/5.0 (cli-chat-widget)' }, timeout: 15000 }, resp => {
            if (resp.statusCode >= 400) return reject(new Error(`HTTP ${resp.statusCode}`));
            const ct = resp.headers['content-type'] || '';
            if (!ct.includes('text') && !ct.includes('json') && !ct.includes('xml')) { resp.destroy(); return reject(new Error(`Non-text content type: ${ct}`)); }
            let body = '';
            resp.setEncoding('utf8');
            resp.on('data', c => { body += c; if (body.length > 200000) resp.destroy(); });
            resp.on('end', () => resolve(body));
          });
          r.on('error', reject);
        });
        let cleaned = text.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '');
        cleaned = cleaned.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '');
        cleaned = cleaned.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        if (cleaned.length > cfg.urlFetchMaxChars) cleaned = cleaned.slice(0, cfg.urlFetchMaxChars) + '\n\n[...content truncated...]';
        sendJson(res, 200, { content: cleaned, url });
      }).catch(err => sendJson(res, 500, { error: err.message }));
      return;
    }

    if (apiPath === '/settings' && req.method === 'POST') {
      readBody(req, cfg.maxBodySize).then(buf => {
        const data = JSON.parse(buf.toString('utf8'));
        const updated = saveConfig(data);
        sendJson(res, 200, { status: 'ok', config: updated || data });
      }).catch(err => sendJson(res, 400, { error: err.message }));
      return;
    }

    // ── Server-side chat history (persists across devices) ──
    if (apiPath === '/history' && req.method === 'GET') {
      const activeScope = getActiveScopeSettings();
      const includeAllScopes = url.searchParams.get('all_scopes') === '1';
      // Server-authoritative live turns for one companion thread, matched by the
      // stable thread identity so a reopened Deep Work workspace (new
      // capability) still finds the turn it started before navigating away.
      const lookup = workspaceThreadLookup(url);
      if (!lookup) {
        sendJson(res, 403, { error: 'A valid active Deep Work workspace thread is required.' });
        return;
      }
      const threadSessionKey = lookup.sessionThreadKey;
      sendJson(res, 200, {
        messages: loadHistory(activeScope.scopeKey),
        active_turns: listActiveTurnSummaries(activeScope.scopeKey, includeAllScopes),
        ...(threadSessionKey ? {
          thread_session_key: threadSessionKey,
          thread_active_turns: listActiveTurnSummaries(activeScope.scopeKey, true)
            .filter(turn => matchesWorkspaceThread(turn, lookup)),
        } : {}),
        stateScopeId: activeScope.scopeKey,
        projectId: activeScope.project?.id || '',
      });
      return;
    }
    if (apiPath === '/history' && req.method === 'POST') {
      readBody(req, cfg.maxBodySize).then(buf => {
        const data = JSON.parse(buf.toString('utf8'));
        const requestSettings = {
          ...readStoredConfig(),
          ...(typeof data.projectId === 'string' ? { projectId: data.projectId.trim() } : {}),
        };
        const activeScope = getActiveScopeSettings(requestSettings);
        saveHistory(data.messages || [], activeScope.scopeKey);
        sendJson(res, 200, { status: 'ok' });
      }).catch(err => sendJson(res, 400, { error: err.message }));
      return;
    }

    if (apiPath === '/sessions' && req.method === 'GET') {
      const activeScope = getActiveScopeSettings();
      sendJson(res, 200, { appId, stateScopeId: activeScope.scopeKey, sessions: listSessionSummaries(cfg.maxHistoryJobs, activeScope.scopeKey) });
      return;
    }

    const sessionMatch = apiPath.match(/^\/sessions\/([^/]+)$/);
    if (sessionMatch && req.method === 'GET') {
      const chatId = decodeURIComponent(sessionMatch[1]);
      const activeScope = getActiveScopeSettings();
      const lookup = url.searchParams.has('workspace') ? workspaceThreadLookup(url) : undefined;
      if (lookup === null) {
        sendJson(res, 403, { error: 'A valid active Deep Work workspace thread is required.' });
        return;
      }
      const detail = loadSessionDetail(
        chatId,
        activeScope.scopeKey,
        url.searchParams.get('all_scopes') === '1',
        lookup
      );
      if (!detail) {
        sendJson(res, 404, { error: 'Not found' });
        return;
      }
      sendJson(res, 200, detail);
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  }

  /* ── Public API ── */

  // SN-377: in-process host surface for Smart Notes server features (Jupyter
  // cell wakes) that must inspect live turns or start a turn on a thread.
  function describeTurn(chatId) {
    const job = jobs[chatId];
    const record = job?.record || loadPersistedJobRecord(chatId);
    if (!job && !record) return null;
    const request = job?.request || record?.request || {};
    return {
      turnId: chatId,
      status: String(job?.status || record?.status || ''),
      threadKey: String(job?.threadKey || record?.thread_key || ''),
      // This capability was resolved before the turn was accepted. A page-bound
      // Deep Work chat may use a page/scope thread key instead of a dwc_ key.
      workspaceCapability: extractDeepWorkCapability(request.app_context),
      provider: String(job?.provider || record?.provider || request.provider || ''),
      model: String(job?.model || record?.model || request.model || ''),
      appContext: String(request.app_context || ''),
      pageContext: String(request.page_context || ''),
      ownerInitiated: request.host_initiated !== true,
      // SN-409: push authorization checks the owner's own text, never the model's.
      ownerMessage: request.host_initiated === true ? '' : String(request.message || ''),
    };
  }

  const host = {
    getTurn: describeTurn,
    listRunningTurns() {
      return Object.keys(jobs)
        .filter(chatId => jobs[chatId]?.status === 'running')
        .map(describeTurn)
        .filter(Boolean);
    },
    isThreadBusy(threadKey) {
      const key = String(threadKey || '');
      const stable = resolveStableThreadKey(key);
      return Object.values(jobs).some(job => job?.status === 'running' &&
        (job.threadKey === key || (stable !== key && job.sessionThreadKey === stable)));
    },
    async startHostTurn(input) {
      const result = await acceptTurn({
        message: input.message,
        history: input.history,
        provider: input.provider,
        model: input.model,
        app_context: input.appContext,
        page_context: input.pageContext,
        thread_key: input.threadKey,
        resume_turn_id: input.resumeTurnId,
        turn_id: input.turnId,
      }, null);
      return result.code === 200
        ? { ok: true, turnId: result.body.turn_id }
        : { ok: false, error: result.body?.error || `HTTP ${result.code}` };
    },
  };

  return {
    handleRequest,
    host,
    getProviders,
    checkAuth,
    getSandboxConfig: () => sandboxCfg,
    getAgent: () => agentInfo,
    getTraceInfo: () => ({ file: traceFilePath, boot_id: traceBootId }),
  };
}

module.exports = {
  createChatModule,
  parseCursorModelsOutput,
  codexSupportsWebSearchConfig,
  pickHighestQualityModel,
  resolveProviderModel,
  resolveProviderEffort,
  getProviderEffortForModel,
  buildClaudeSystemPromptArgs,
  resolveCompanionApiTarget,
  extractDeepWorkCapability,
  rewriteCompanionAppContext,
  buildCompanionProviderEnv,
  writeClaudeSystemPromptFile,
  removeClaudeSystemPromptFile,
  killProcessTree,
};
