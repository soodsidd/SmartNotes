'use strict';

// SN-431: keep a warm Codex process between Companion turns.
//
// `codex exec` pays process start, auth/config load and MCP server start on
// every turn. `codex app-server` is Codex's long-lived JSON-RPC mode: one
// process hosts many threads, and a turn is just `turn/start` on a thread. This
// module keeps such a process warm per launch configuration and exposes each
// turn as a process-like object (stdin / stdout / stderr / exit / close), so
// cli-chat's existing spawn-per-turn handling (parseLine, idle timers, cancel,
// rejected-resume relaunch, done/close bookkeeping) applies unchanged:
//
//   - stdin collects the prompt exactly as `codex exec -` would read it, and
//     the turn starts on stdin.end();
//   - stdout carries `codex exec --json` shaped lines translated from app-server
//     notifications (thread.started, item.started/completed, turn.completed,
//     turn.failed) plus agent_message_delta lines for streamed reply text;
//   - close fires as soon as the turn ends, so a follow-up never waits for a
//     process to exit;
//   - `turn.warmFallback` on close means the warm process failed before the
//     turn produced anything: the caller reruns the same turn with spawn-per-turn.

const { spawn: nodeSpawn } = require('child_process');
const { EventEmitter } = require('events');
const { PassThrough } = require('stream');

const DEFAULT_IDLE_MS = 10 * 60 * 1000;
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_PROCESSES = 3;
const THREAD_BUSY_WAIT_MS = 15_000;
const RESPAWN_BACKOFF_MS = 60_000;
// One host-exit hook for every pool: warm processes never outlive the server.
const livePools = new Set();
let hostExitHookInstalled = false;
function installHostExitHook() {
  if (hostExitHookInstalled) return;
  hostExitHookInstalled = true;
  process.once('exit', () => { for (const pool of livePools) pool.shutdown('host exit'); });
}
const BENIGN_EXIT_REASONS = /^(idle shutdown|evicted|host exit|shutdown)$/;

function killTree(proc) {
  if (!proc || proc.pid === undefined) return;
  if (process.platform === 'win32') {
    try {
      require('child_process').execSync(`taskkill /PID ${Number(proc.pid)} /T /F`, { windowsHide: true, stdio: 'ignore' });
      return;
    } catch { /* already gone */ }
  }
  try { proc.kill(); } catch {}
}

/** Codex `exec --json` item shape for an app-server v2 ThreadItem. */
function toExecItem(item) {
  if (!item || typeof item !== 'object') return null;
  const id = String(item.id || '');
  switch (item.type) {
    case 'agentMessage':
      return { id, type: 'agent_message', text: String(item.text || '') };
    case 'reasoning': {
      const parts = [...(Array.isArray(item.summary) ? item.summary : []), ...(Array.isArray(item.content) ? item.content : [])];
      return { id, type: 'reasoning', text: parts.map(p => (typeof p === 'string' ? p : p?.text || '')).filter(Boolean).join('\n') };
    }
    case 'commandExecution':
      return {
        id,
        type: 'command_execution',
        command: String(item.command || ''),
        aggregated_output: typeof item.aggregatedOutput === 'string' ? item.aggregatedOutput : '',
        ...(typeof item.exitCode === 'number' ? { exit_code: item.exitCode } : {}),
        status: item.status === 'failed' ? 'failed' : item.status === 'completed' ? 'completed' : 'in_progress',
      };
    case 'mcpToolCall':
      return { id, type: 'mcp_tool_call', server: item.server || '', tool: item.tool || '', status: item.status || '' };
    case 'webSearch':
      return { id, type: 'web_search', query: item.query || '' };
    case 'fileChange':
      return { id, type: 'file_change', status: item.status || '' };
    default:
      return { id, type: String(item.type || 'unknown') };
  }
}

/** One `codex app-server` process speaking newline-delimited JSON-RPC on stdio. */
class CodexAppServer extends EventEmitter {
  constructor({ key, cmd, args, spawnOpts, spawnFn, logTrace, allowedMcpServers, requiredMcpServers, requestTimeoutMs }) {
    super();
    this.key = key;
    this.cmd = cmd;
    this.args = args;
    this.spawnOpts = spawnOpts;
    this.spawnFn = spawnFn || nodeSpawn;
    this.logTrace = logTrace || (() => {});
    this.allowedMcpServers = allowedMcpServers ? new Set(allowedMcpServers) : null;
    this.requiredMcpServers = requiredMcpServers || [];
    this.requestTimeoutMs = requestTimeoutMs || DEFAULT_REQUEST_TIMEOUT_MS;
    this.state = 'starting'; // starting | ready | dead
    this.nextId = 1;
    this.pending = new Map();
    this.threadListeners = new Map();   // threadId -> turn
    this.loadedThreads = new Set();
    this.activeThreads = new Map();     // threadId -> Promise resolved when its turn settles
    this.activeTurns = 0;
    this.lastUsedAt = Date.now();
    this.buffer = '';
    this.proc = null;
    this.ready = null;
  }

  get pid() { return this.proc?.pid; }
  get alive() { return this.state !== 'dead'; }

  start() {
    if (this.ready) return this.ready;
    const startedAt = Date.now();
    this.ready = (async () => {
      const proc = this.spawnFn(this.cmd, this.args, this.spawnOpts);
      this.proc = proc;
      proc.stdout.on('data', d => this._onData(d));
      proc.stderr.on('data', d => {
        const text = String(d || '').trim();
        if (text) this.logTrace('codex_warm_stderr', { child_pid: proc.pid || 0, text: text.slice(0, 2000) });
      });
      proc.on('error', err => this._die(`spawn error: ${err.message}`));
      proc.on('close', (code, signal) => this._die(`exited (code ${code}${signal ? `, ${signal}` : ''})`));
      if (proc.stdin && typeof proc.stdin.on === 'function') proc.stdin.on('error', () => {});
      await this.request('initialize', { clientInfo: { name: 'smart-notes-companion', title: 'Smart Notes Companion', version: '1' } });
      this.notify('initialized');
      if (this.allowedMcpServers) await this._checkToolSurface();
      if (this.state === 'dead') throw new Error(this.deathReason || 'warm Codex process exited');
      this.state = 'ready';
      this.logTrace('codex_warm_ready', { child_pid: proc.pid || 0, key_hash: this.key.slice(0, 12), start_ms: Date.now() - startedAt });
      return this;
    })();
    this.ready.catch(err => {
      this.logTrace('codex_warm_start_failed', { child_pid: this.proc?.pid || 0, error: String(err?.message || err) });
      this.kill('start failed');
    });
    return this.ready;
  }

  // Computer access OFF: the warm process must expose no tools beyond the ones
  // the spawn-per-turn path allows. Any other MCP server with tools makes the
  // process unhealthy and the turn runs through `codex exec` instead.
  async _checkToolSurface() {
    const res = await this.request('mcpServerStatus/list', {});
    const servers = Array.isArray(res?.data) ? res.data : [];
    const exposed = servers.filter(s => s && Object.keys(s.tools || {}).length > 0).map(s => String(s.name));
    const unexpected = exposed.filter(name => !this.allowedMcpServers.has(name));
    const missing = this.requiredMcpServers.filter(name => !exposed.includes(name));
    if (unexpected.length || missing.length) {
      throw new Error(`tool surface check failed (unexpected: ${unexpected.join(',') || 'none'}; missing: ${missing.join(',') || 'none'})`);
    }
  }

  _onData(chunk) {
    this.buffer += String(chunk);
    const lines = this.buffer.split('\n');
    this.buffer = lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      this._onMessage(msg);
    }
  }

  _onMessage(msg) {
    if (msg.id !== undefined && msg.method === undefined) {
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.error) entry.reject(Object.assign(new Error(msg.error.message || 'app-server error'), { rpcError: msg.error }));
      else entry.resolve(msg.result);
      return;
    }
    if (msg.id !== undefined && msg.method) {
      // Server → client request (approvals, elicitations, dynamic tools). The
      // spawn-per-turn path runs with approvals off, so nothing is granted here.
      this.logTrace('codex_warm_server_request_declined', { child_pid: this.pid || 0, method: msg.method });
      this._write({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Not supported by Smart Notes Companion' } });
      return;
    }
    const threadId = msg.params?.threadId;
    const turn = threadId ? this.threadListeners.get(threadId) : null;
    if (turn) turn._onNotification(msg.method, msg.params || {});
  }

  _write(obj) {
    if (this.state === 'dead' || !this.proc?.stdin) return false;
    try { this.proc.stdin.write(`${JSON.stringify(obj)}\n`); return true; } catch { return false; }
  }

  request(method, params, timeoutMs = this.requestTimeoutMs) {
    if (this.state === 'dead') return Promise.reject(new Error(this.deathReason || 'warm Codex process exited'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();
      this.pending.set(id, { resolve, reject, timer });
      if (!this._write({ jsonrpc: '2.0', id, method, params })) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(new Error('warm Codex process is not writable'));
      }
    });
  }

  /** Unload a thread another process advanced, so the next warm turn re-reads it from disk. */
  forgetThread(threadId) {
    if (!this.loadedThreads.has(threadId) || this.activeThreads.has(threadId)) return;
    this.loadedThreads.delete(threadId);
    if (this.state === 'ready') this.request('thread/unsubscribe', { threadId }, 10_000).catch(() => {});
  }

  notify(method, params) {
    this._write(params === undefined ? { jsonrpc: '2.0', method } : { jsonrpc: '2.0', method, params });
  }

  _die(reason) {
    if (this.state === 'dead') return;
    this.state = 'dead';
    this.deathReason = reason;
    this.logTrace('codex_warm_exit', { child_pid: this.pid || 0, reason });
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(`warm Codex process ${reason}`));
    }
    this.pending.clear();
    for (const turn of [...this.threadListeners.values()]) turn._onServerDeath(reason);
    this.threadListeners.clear();
    this.emit('dead', reason);
  }

  kill(reason = 'killed') {
    const proc = this.proc;
    this._die(reason);
    if (proc) killTree(proc);
  }
}

/**
 * A single Companion turn on a warm app-server, shaped like a ChildProcess.
 * Emits codex-exec JSONL on stdout, then exit/close.
 */
class WarmCodexTurn extends EventEmitter {
  constructor({ server, chatId, threadId, threadStartParams, threadResumeParams, turnParams, logTrace }) {
    super();
    this.server = server;
    this.chatId = chatId;
    this.existingThreadId = threadId || '';
    this.threadStartParams = threadStartParams;
    this.threadResumeParams = threadResumeParams;
    this.turnParams = turnParams;
    this.logTrace = logTrace || (() => {});
    this.pid = server.pid;
    this.warm = true;
    server.activeTurns += 1;
    server.lastUsedAt = Date.now();
    this.exitCode = null;
    this.killed = false;
    this.stdout = new PassThrough();
    this.stderr = new PassThrough();
    this.threadId = '';
    this.turnId = '';
    this.turnAccepted = false;
    this.itemStarted = false;
    this.anyOutput = false;
    this.closed = false;
    this.cancelled = false;
    this.warmFallback = false;
    this.inputText = '';
    this.streamedText = new Map(); // itemId -> text already emitted as deltas
    let settle;
    this.settled = new Promise(resolve => { settle = resolve; });
    this._settle = settle;
    const turn = this;
    this.stdin = {
      write(data) { turn.inputText += String(data ?? ''); return true; },
      end(data) { if (data !== undefined) turn.inputText += String(data); setImmediate(() => turn._begin()); },
      on() { return this; },
    };
  }

  _emitLine(event) {
    if (this.closed) return;
    this.stdout.write(`${JSON.stringify(event)}\n`);
  }

  async _begin() {
    if (this.closed || this.cancelled) return;
    const server = this.server;
    try {
      let threadId = this.existingThreadId;
      // One turn at a time per thread: wait for an interrupted/finishing turn.
      const busy = threadId ? server.activeThreads.get(threadId) : null;
      if (busy) {
        await Promise.race([busy, new Promise(r => { const t = setTimeout(r, THREAD_BUSY_WAIT_MS); t.unref?.(); })]);
        if (server.activeThreads.get(threadId) === busy) throw Object.assign(new Error('previous turn on this thread is still running'), { fallback: true, healthy: true });
      }
      if (this.closed || this.cancelled) return;
      if (threadId && !server.loadedThreads.has(threadId)) {
        try {
          await server.request('thread/resume', { ...this.threadResumeParams, threadId, excludeTurns: true });
        } catch (err) {
          // Codex rejected the thread itself (e.g. no rollout). Nothing ran, so
          // rerun the turn with `codex exec resume`: its rejected-resume and
          // missing-thread handling then apply exactly as before. A healthy
          // process stays warm.
          if (err.rpcError) throw Object.assign(err, { fallback: true, healthy: true });
          throw err;
        }
        server.loadedThreads.add(threadId);
      } else if (!threadId) {
        const res = await server.request('thread/start', this.threadStartParams);
        threadId = String(res?.thread?.id || '');
        if (!threadId) throw new Error('thread/start returned no thread id');
        server.loadedThreads.add(threadId);
        this.logTrace('codex_warm_thread_started', {
          turn_id: this.chatId,
          thread_id: threadId,
          model: res?.model || '',
          reasoning_effort: res?.reasoningEffort || '',
          sandbox: typeof res?.sandbox === 'string' ? res.sandbox : res?.sandbox?.type || '',
          approval_policy: typeof res?.approvalPolicy === 'string' ? res.approvalPolicy : '',
        });
      }
      if (this.closed || this.cancelled) return;
      this.threadId = threadId;
      server.threadListeners.set(threadId, this);
      server.activeThreads.set(threadId, this.settled);
      const res = await server.request('turn/start', {
        ...this.turnParams,
        threadId,
        input: [{ type: 'text', text: this.inputText, text_elements: [] }],
      });
      this.turnAccepted = true;
      if (!this.turnId) this.turnId = String(res?.turn?.id || '');
      if (this.cancelled) { this._interrupt(); return; }
      // Reported only once Codex accepted the turn, so a fallback before this
      // point never records an empty thread as the provider session.
      this._emitLine({ type: 'thread.started', thread_id: threadId });
      this._emitLine({ type: 'turn.started' });
    } catch (err) {
      if (this.cancelled) this._release();
      this._failBeforeOutput(err);
    }
  }

  _failBeforeOutput(err) {
    if (this.closed) return;
    const reason = String(err?.message || err);
    if (!this.itemStarted && !this.anyOutput) {
      // Nothing reached the owner and no tool ran: rerun via spawn-per-turn.
      this.warmFallback = true;
      this.fallbackReason = reason;
      this.logTrace('codex_warm_fallback', { turn_id: this.chatId, child_pid: this.pid || 0, reason, turn_accepted: this.turnAccepted });
      if (!err?.healthy && this.server.alive) this.server.kill(`unhealthy: ${reason}`);
      this._finish(1);
      return;
    }
    this._emitLine({ type: 'turn.failed', error: { message: `Codex stopped mid-turn: ${reason}` } });
    this._finish(1);
  }

  _onServerDeath(reason) {
    if (this.closed) return;
    this._failBeforeOutput(new Error(`warm Codex process ${reason}`));
  }

  _onNotification(method, params) {
    if (this.closed) return;
    if (params.turnId && this.turnId && params.turnId !== this.turnId) return;
    if (method === 'turn/completed' && this.turnId && params.turn?.id && params.turn.id !== this.turnId) return;
    switch (method) {
      case 'turn/started':
        if (!this.turnId) this.turnId = String(params.turn?.id || '');
        return;
      case 'item/started': {
        const item = toExecItem(params.item);
        if (!item || item.type === 'user_message' || params.item?.type === 'userMessage') return;
        this.itemStarted = true;
        this._emitLine({ type: 'item.started', item });
        return;
      }
      case 'item/agentMessage/delta': {
        const delta = String(params.delta || '');
        if (!delta) return;
        this.anyOutput = true;
        const id = String(params.itemId || '');
        this.streamedText.set(id, (this.streamedText.get(id) || '') + delta);
        this._emitLine({ type: 'agent_message_delta', delta });
        return;
      }
      case 'item/completed': {
        const raw = params.item;
        if (!raw || raw.type === 'userMessage') return;
        const item = toExecItem(raw);
        if (item.type === 'agent_message') {
          const streamed = this.streamedText.get(item.id);
          if (streamed !== undefined) {
            // Text already streamed: emit only what the deltas missed.
            const rest = item.text.startsWith(streamed) ? item.text.slice(streamed.length) : '';
            if (rest) this._emitLine({ type: 'agent_message_delta', delta: rest });
            return;
          }
          if (item.text) this.anyOutput = true;
        } else {
          this.itemStarted = true;
        }
        this._emitLine({ type: 'item.completed', item });
        return;
      }
      case 'turn/completed': {
        const status = params.turn?.status;
        if (status === 'completed') {
          this._emitLine({ type: 'turn.completed', usage: params.turn?.usage || {} });
          this._finish(0);
        } else if (status === 'interrupted' && this.cancelled) {
          this._finish(null, 'SIGTERM');
        } else {
          const message = params.turn?.error?.message || (status === 'interrupted' ? 'Codex turn was interrupted' : 'Codex run failed');
          this._emitLine({ type: 'turn.failed', error: { message } });
          this._finish(1);
        }
        return;
      }
      default:
    }
  }

  _interrupt() {
    if (!this.threadId || !this.turnId || this.server.state === 'dead') return;
    this.server.request('turn/interrupt', { threadId: this.threadId, turnId: this.turnId }, 10_000).catch(() => {});
  }

  /** Stop button: interrupt the Codex turn; the warm process stays up. */
  cancelWarmTurn() {
    if (this.cancelled || this.closed) return;
    this.cancelled = true;
    this.killed = true;
    this.logTrace('codex_warm_turn_cancel', { turn_id: this.chatId, child_pid: this.pid || 0, turn_started: !!this.turnId });
    // turn/start is in flight or the turn is running: keep the thread busy until
    // Codex confirms the interrupt, so a quick follow-up waits for it.
    const holdThread = !!this.threadId;
    if (holdThread) {
      this.placeholder = {
        _onNotification: (method) => { if (method === 'turn/completed') this._release(); },
        _onServerDeath: () => this._release(),
      };
      this.server.threadListeners.set(this.threadId, this.placeholder);
      const t = setTimeout(() => this._release(), THREAD_BUSY_WAIT_MS);
      t.unref?.();
    }
    this._interrupt();
    this._finish(null, 'SIGTERM', { keepThreadBusy: holdThread });
  }

  _release() {
    if (this.released) return;
    this.released = true;
    const server = this.server;
    if (this.placeholder && server.threadListeners.get(this.threadId) === this.placeholder) server.threadListeners.delete(this.threadId);
    if (server.activeThreads.get(this.threadId) === this.settled) server.activeThreads.delete(this.threadId);
    server.loadedThreads.delete(this.threadId);
    this._settle();
  }

  kill() { this.cancelWarmTurn(); return true; }

  _finish(code, signal = null, { keepThreadBusy = false } = {}) {
    if (this.closed) return;
    this.closed = true;
    this.exitCode = code;
    const server = this.server;
    server.activeTurns = Math.max(0, server.activeTurns - 1);
    server.lastUsedAt = Date.now();
    if (!keepThreadBusy) {
      if (this.threadId && server.threadListeners.get(this.threadId) === this) server.threadListeners.delete(this.threadId);
      if (this.threadId && server.activeThreads.get(this.threadId) === this.settled) server.activeThreads.delete(this.threadId);
      // A failed turn may leave the thread in an unknown state in this process;
      // resume it from disk next time.
      if (code !== 0 && this.threadId) server.loadedThreads.delete(this.threadId);
      this._settle();
    }
    setImmediate(() => {
      this.stdout.end();
      this.stderr.end();
      this.emit('exit', code, signal);
      this.emit('close', code, signal);
      server.emit('turn_finished');
    });
  }
}

/**
 * Warm process pool. A process is reused only for the exact launch config it
 * was started with (`spec.key`); it is shut down after `idleMs` with no turns.
 */
function createCodexWarmPool({ spawnFn, logTrace, idleMs = DEFAULT_IDLE_MS, maxProcesses = DEFAULT_MAX_PROCESSES, requestTimeoutMs } = {}) {
  const servers = new Map(); // key -> CodexAppServer
  const backoffUntil = new Map(); // key -> epoch ms; a config whose process failed is not respawned before then
  const trace = logTrace || (() => {});
  let idleTimer = null;
  let pool = null;

  function scheduleIdleSweep() {
    if (idleTimer || !(idleMs > 0)) return;
    idleTimer = setInterval(sweepIdle, Math.max(1000, Math.min(idleMs, 60_000)));
    if (typeof idleTimer.unref === 'function') idleTimer.unref();
  }

  function sweepIdle(now = Date.now()) {
    for (const [key, server] of servers) {
      if (!server.alive) { servers.delete(key); continue; }
      if (server.activeTurns === 0 && server.activeThreads.size === 0 && now - server.lastUsedAt >= idleMs) {
        trace('codex_warm_idle_shutdown', { child_pid: server.pid || 0, idle_ms: now - server.lastUsedAt });
        servers.delete(key);
        server.kill('idle shutdown');
      }
    }
    if (!servers.size && idleTimer) { clearInterval(idleTimer); idleTimer = null; }
  }

  /** The ready server for this config, or null (and start one in the background). */
  function getReady(spec) {
    const existing = servers.get(spec.key);
    if (existing && existing.alive) {
      if (existing.state === 'ready') return existing;
      return null; // still starting: this turn uses spawn-per-turn
    }
    if (existing) servers.delete(spec.key);
    prewarm(spec);
    return null;
  }

  function prewarm(spec) {
    const existing = servers.get(spec.key);
    if (existing && existing.alive) return existing;
    if ((backoffUntil.get(spec.key) || 0) > Date.now()) return null;
    // Make room: drop idle processes for other configs first.
    if (servers.size >= maxProcesses) {
      const idle = [...servers.values()].filter(s => s.activeTurns === 0 && s.activeThreads.size === 0)
        .sort((a, b) => a.lastUsedAt - b.lastUsedAt);
      if (!idle.length) return null;
      servers.delete(idle[0].key);
      idle[0].kill('evicted');
    }
    const server = new CodexAppServer({ ...spec, spawnFn, logTrace: trace, requestTimeoutMs });
    servers.set(spec.key, server);
    server.on('dead', (reason) => {
      if (servers.get(spec.key) === server) servers.delete(spec.key);
      // Crashed, failed its start checks, or went unhealthy: no respawn loop.
      if (!BENIGN_EXIT_REASONS.test(String(reason))) backoffUntil.set(spec.key, Date.now() + RESPAWN_BACKOFF_MS);
    });
    livePools.add(pool);
    installHostExitHook();
    scheduleIdleSweep();
    trace('codex_warm_spawn', { key_hash: spec.key.slice(0, 12), command: spec.cmd, arg_count: spec.args.length });
    server.start().catch(() => {});
    return server;
  }

  function startTurn(server, options) {
    return new WarmCodexTurn({ server, logTrace: trace, ...options });
  }

  /** A turn on this thread ran outside the warm process: unload any stale copy. */
  function forgetThread(threadId) {
    if (!threadId) return;
    for (const server of servers.values()) server.forgetThread(threadId);
  }

  function shutdown(reason = 'shutdown') {
    for (const server of servers.values()) server.kill(reason);
    servers.clear();
    if (idleTimer) { clearInterval(idleTimer); idleTimer = null; }
    livePools.delete(pool);
  }

  pool = {
    getReady,
    prewarm,
    startTurn,
    forgetThread,
    sweepIdle,
    shutdown,
    get size() { return servers.size; },
    _servers: servers,
  };
  return pool;
}

module.exports = {
  createCodexWarmPool,
  CodexAppServer,
  WarmCodexTurn,
  toExecItem,
};
