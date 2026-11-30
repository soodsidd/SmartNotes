/** @jest-environment node */
/**
 * SN-431: Computer-OFF Codex Companion turns reuse a warm `codex app-server`.
 *
 * Covers: warm reuse across consecutive turns, streamed reply text, resume of
 * the provider session, cancel (interrupt, the warm process survives), crash
 * and unhealthy fallback to spawn-per-turn with no lost turn, idle shutdown,
 * Computer-access gating (ON always spawns `codex exec`), desktop-tool
 * stripping and user-config neutralisation on the warm process, and provider
 * fallback (missing thread, non-Codex providers, warm mode off).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { PassThrough, Readable } from "node:stream";

jest.mock("child_process", () => ({
  ...jest.requireActual("child_process"),
  execSync: jest.fn(() => ""),
  execFileSync: jest.fn(() => ""),
  spawn: jest.fn(),
}));

const { createChatModule } = require("../packages/cli-chat/index");
const { createCodexWarmPool } = require("../packages/cli-chat/codex-warm");
const { spawn, execSync } = require("child_process") as { spawn: jest.Mock; execSync: jest.Mock };

const realTimers = jest.requireActual<typeof import("timers")>("timers");
const sleep = (ms: number) => new Promise((resolve) => realTimers.setTimeout(resolve, ms));
async function until(condition: () => boolean, label = "condition", timeoutMs = 3000) {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${label}`);
    await sleep(5);
  }
}

let nextPid = 52000;

/** `codex exec --json` stand-in (spawn-per-turn path). */
class FakeExec extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  stdin = new PassThrough();
  pid = nextPid++;
  killed = false;
  input = "";
  constructor(readonly args: string[]) {
    super();
    this.stdin.on("data", (d) => { this.input += String(d); });
  }
  kill() { this.killed = true; return true; }
  write(event: Record<string, unknown>) { this.stdout.write(`${JSON.stringify(event)}\n`); }
  reply(threadId: string, text: string) {
    this.write({ type: "thread.started", thread_id: threadId });
    this.write({ type: "turn.started" });
    this.write({ type: "item.completed", item: { id: "item_0", type: "agent_message", text } });
    this.write({ type: "turn.completed", usage: {} });
  }
  exit(code = 0) {
    this.stdout.end();
    this.emit("exit", code, null);
    this.emit("close", code, null);
  }
}

type RpcMessage = { id?: number; method?: string; params?: Record<string, any>; result?: any; error?: any };

/** `codex app-server` stand-in speaking newline-delimited JSON-RPC. */
class FakeAppServer extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  stdin = new PassThrough();
  pid = nextPid++;
  killed = false;
  exited = false;
  requests: RpcMessage[] = [];
  mcpServers: Array<{ name: string; tools: Record<string, unknown> }> = [
    { name: "node_repl", tools: {} },
    { name: "smart_notes_companion", tools: { page_get: {}, page_write: {} } },
  ];
  rejectResume = "";
  threadCount = 0;
  turnCount = 0;
  activeTurn: { threadId: string; turnId: string } | null = null;
  private buffer = "";

  constructor(readonly args: string[]) {
    super();
    this.stdin.on("data", (d) => {
      this.buffer += String(d);
      const lines = this.buffer.split("\n");
      this.buffer = lines.pop() || "";
      for (const line of lines) if (line.trim()) this.handle(JSON.parse(line));
    });
  }

  kill() { this.killed = true; this.crash(); return true; }

  send(message: Record<string, unknown>) {
    if (!this.exited) this.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  }

  notify(method: string, params: Record<string, unknown>) { this.send({ method, params }); }

  calls(method: string) { return this.requests.filter((r) => r.method === method); }

  handle(msg: RpcMessage) {
    this.requests.push(msg);
    if (msg.id === undefined) return;
    const respond = (result: unknown) => this.send({ id: msg.id, result });
    const p = msg.params || {};
    switch (msg.method) {
      case "initialize": return respond({ userAgent: "fake" });
      case "mcpServerStatus/list": return respond({ data: this.mcpServers });
      case "thread/start":
        return respond({
          thread: { id: `warm-thread-${++this.threadCount}` },
          model: p.model, reasoningEffort: p.config?.model_reasoning_effort, sandbox: p.sandbox, approvalPolicy: p.approvalPolicy,
        });
      case "thread/resume":
        if (this.rejectResume) return this.send({ id: msg.id, error: { code: -32600, message: this.rejectResume } });
        return respond({ thread: { id: p.threadId } });
      case "turn/start": {
        const turnId = `turn-${++this.turnCount}`;
        this.activeTurn = { threadId: p.threadId, turnId };
        respond({ turn: { id: turnId, status: "inProgress", items: [] } });
        this.notify("turn/started", { threadId: p.threadId, turn: { id: turnId, status: "inProgress" } });
        return;
      }
      case "turn/interrupt":
        respond({});
        this.notify("turn/completed", { threadId: p.threadId, turn: { id: p.turnId, status: "interrupted" } });
        if (this.activeTurn?.turnId === p.turnId) this.activeTurn = null;
        return;
      case "thread/unsubscribe": return respond({ status: "unsubscribed" });
      default: return this.send({ id: msg.id, error: { code: -32601, message: "unknown" } });
    }
  }

  /** Stream a reply on the active turn and complete it. */
  reply(parts: string[], { complete = true } = {}) {
    const turn = this.activeTurn!;
    const base = { threadId: turn.threadId, turnId: turn.turnId };
    this.notify("item/started", { ...base, item: { id: "msg-1", type: "agentMessage", text: "" } });
    for (const delta of parts) this.notify("item/agentMessage/delta", { ...base, itemId: "msg-1", delta });
    this.notify("item/completed", { ...base, item: { id: "msg-1", type: "agentMessage", text: parts.join("") } });
    if (complete) this.complete();
  }

  complete(status = "completed") {
    const turn = this.activeTurn!;
    this.notify("turn/completed", { threadId: turn.threadId, turn: { id: turn.turnId, status, items: [] } });
    this.activeTurn = null;
  }

  crash(code = 1) {
    if (this.exited) return;
    this.exited = true;
    this.stdout.end();
    this.emit("exit", code, null);
    this.emit("close", code, null);
  }
}

function sendRequest(body: Record<string, unknown>, url = "/api/chat/send") {
  const request = Readable.from([Buffer.from(JSON.stringify(body))]) as Readable & { url: string; method: string; headers: Record<string, string> };
  request.url = url;
  request.method = "POST";
  request.headers = { "content-type": "application/json" };
  return request;
}

function call(chat: { handleRequest: (req: unknown, res: unknown) => void }, body: Record<string, unknown>, url?: string) {
  return new Promise<{ status: number; body: Record<string, string> }>((resolve) => {
    let status = 200;
    chat.handleRequest(sendRequest(body, url), {
      writeHead: (value: number) => { status = value; },
      end: (text: string) => resolve({ status, body: JSON.parse(text || "{}") }),
    });
  });
}

type ChatEvent = { turn_id: string; type: string; seq: number; payload: Record<string, any> };

const THREAD = "Notebook/Section/page.html::page";

describe("SN-431 warm Codex process", () => {
  let root = "";
  let codexHome = "";
  let events: ChatEvent[];
  let execs: FakeExec[];
  let servers: FakeAppServer[];
  let chat: ReturnType<typeof createChatModule>;
  let env: Record<string, string | undefined>;
  let configureServer: (server: FakeAppServer) => void;

  function create(extra: Record<string, unknown> = {}) {
    return createChatModule(null, { emit: (name: string, event: ChatEvent) => { if (name === "chat_event") events.push(event); } }, {
      appId: "smart-notes",
      workingDirectory: root,
      stateDir: root,
      configPath: path.join(root, "settings.json"),
      recoverInterruptedOnStartup: false,
      uploadDir: path.join(root, "uploads"),
      sandbox: "editor",
      codexWarmProcess: true,
      ...extra,
    });
  }

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "sn431-warm-"));
    codexHome = fs.mkdtempSync(path.join(os.tmpdir(), "sn431-codex-home-"));
    fs.writeFileSync(path.join(codexHome, "config.toml"), [
      'model = "owner-default"',
      "[mcp_servers.node_repl]",
      'command = "node"',
      "[mcp_servers.node_repl.env]",
      'X = "1"',
      '[plugins."computer-use@openai-bundled"]',
      "enabled = true",
    ].join("\n"));
    env = { CODEX_API_KEY: process.env.CODEX_API_KEY, CODEX_HOME: process.env.CODEX_HOME };
    process.env.CODEX_API_KEY = "synthetic-test-key";
    process.env.CODEX_HOME = codexHome;
    fs.writeFileSync(path.join(root, "settings.json"), JSON.stringify({ codexCommand: "fixture-codex", codexModel: "gpt-test", codexEffort: "high" }));
    events = [];
    execs = [];
    servers = [];
    configureServer = () => {};
    spawn.mockImplementation((_command: string, args: string[]) => {
      if (args.includes("app-server")) {
        const server = new FakeAppServer(args);
        configureServer(server);
        servers.push(server);
        return server;
      }
      const exec = new FakeExec(args);
      execs.push(exec);
      return exec;
    });
    execSync.mockClear();
    chat = create();
  });

  afterEach(() => {
    for (const server of servers) server.crash(0);
    spawn.mockReset();
    for (const [key, value] of Object.entries(env)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(codexHome, { recursive: true, force: true });
  });

  const turnEvents = (turnId: string, type?: string) => events.filter((e) => e.turn_id === turnId && (!type || e.type === type));
  const doneOf = (turnId: string) => turnEvents(turnId, "done");
  const treeKilled = (pid: number) => execSync.mock.calls.some(([command]) => String(command).includes(`taskkill /PID ${pid} `));

  async function send(body: Record<string, unknown> = {}) {
    const result = await call(chat, { message: "What is this page about?", provider: "codex", thread_key: THREAD, ...body });
    expect(result.status).toBe(200);
    return result.body.turn_id;
  }

  /** First turn: spawn-per-turn exec (no warm process yet) that starts the warm process. */
  async function coldTurn(threadId = "exec-thread-1") {
    const turnId = await send();
    await until(() => execs.length === 1 && servers.length === 1, "cold exec + warm spawn");
    execs[0].reply(threadId, "Cold answer.");
    await until(() => doneOf(turnId).length === 1, "cold done");
    execs[0].exit(0);
    await until(() => servers[0].calls("mcpServerStatus/list").length === 1, "warm ready check");
    await sleep(10);
    return turnId;
  }

  it("reuses one warm process for consecutive turns and streams reply text", async () => {
    await coldTurn();
    const server = servers[0];
    expect(server.args).toEqual(expect.arrayContaining(["app-server"]));

    const second = await send();
    await until(() => server.calls("turn/start").length === 1, "warm turn/start");
    // The session from the cold exec turn is resumed in the warm process.
    expect(server.calls("thread/resume")[0].params).toEqual(expect.objectContaining({
      threadId: "exec-thread-1", model: "gpt-test", sandbox: "read-only", approvalPolicy: "never",
    }));
    server.reply(["The page ", "is about ", "irrigation."]);
    await until(() => doneOf(second).length === 1, "warm done");
    expect(doneOf(second)[0].payload.status).toBe("completed");
    expect(turnEvents(second, "token").map((e) => e.payload.text)).toEqual(["The page ", "is about ", "irrigation."]);
    expect(turnEvents(second, "error")).toHaveLength(0);

    const third = await send();
    await until(() => server.calls("turn/start").length === 2, "second warm turn/start");
    server.reply(["Again."]);
    await until(() => doneOf(third).length === 1, "third done");

    // One exec (cold), one warm process, and the loaded thread is not resumed twice.
    expect(execs).toHaveLength(1);
    expect(servers).toHaveLength(1);
    expect(server.calls("thread/resume")).toHaveLength(1);
    const turnStarts = server.calls("turn/start").map((r) => r.params!);
    expect(turnStarts.every((p) => p.threadId === "exec-thread-1" && p.model === "gpt-test" && p.effort === "high")).toBe(true);
    // Resumed turns get the same operational follow-up prompt as `codex exec resume`.
    expect(turnStarts[0].input[0].text).toMatch(/^\[Reminder: Prefer vault tools/);
    expect(server.killed).toBe(false);
  });

  it("starts a fresh thread on the warm process with the role prompt, model and effort unchanged", async () => {
    await coldTurn();
    const server = servers[0];
    const turnId = await send({ thread_key: "Notebook/Section/other.html::page" });
    await until(() => server.calls("turn/start").length === 1, "turn/start");
    expect(server.calls("thread/start")[0].params).toEqual(expect.objectContaining({
      model: "gpt-test", sandbox: "read-only", approvalPolicy: "never", config: { model_reasoning_effort: "high" }, ephemeral: false,
    }));
    expect(server.calls("turn/start")[0].params!.input[0].text).toMatch(/^\[Role: /);
    server.reply(["Fresh."]);
    await until(() => doneOf(turnId).length === 1, "done");
    // The new thread becomes the session the next turn on that page resumes.
    const next = await send({ thread_key: "Notebook/Section/other.html::page" });
    await until(() => server.calls("turn/start").length === 2, "next turn/start");
    expect(server.calls("turn/start")[1].params!.threadId).toBe("warm-thread-1");
    server.reply(["Next."]);
    await until(() => doneOf(next).length === 1, "next done");
  });

  it("strips desktop tools and neutralises the owner's Codex config on the warm process", async () => {
    await coldTurn();
    const args = servers[0].args;
    const disabled = args.flatMap((arg, i) => (args[i - 1] === "--disable" ? [arg] : []));
    expect(disabled).toEqual(expect.arrayContaining(["shell_tool", "unified_exec", "computer_use", "browser_use", "plugins", "apps", "hooks"]));
    expect(args).toEqual(expect.arrayContaining(["mcp_servers.node_repl.enabled=false", "notify=[]", "mcp_servers.smart_notes_companion.command=node"]));
    expect(args).not.toContain("--ignore-user-config");
    expect(args).not.toContain("--dangerously-bypass-approvals-and-sandbox");
    // The spawn-per-turn path keeps its own flags.
    expect(execs[0].args).toEqual(expect.arrayContaining(["exec", "--ignore-user-config", "--sandbox", "read-only"]));
  });

  it("never uses a warm process whose tool surface has anything beyond smart_notes_companion", async () => {
    configureServer = (server) => {
      server.mcpServers = [...server.mcpServers, { name: "node_repl_leak", tools: { js: {} } }];
    };
    const first = await send();
    await until(() => execs.length === 1 && servers.length === 1, "cold spawn");
    await until(() => treeKilled(servers[0].pid) || servers[0].killed, "unhealthy process killed");
    execs[0].reply("exec-thread-1", "Cold.");
    await until(() => doneOf(first).length === 1, "first done");
    execs[0].exit(0);

    const second = await send();
    await until(() => execs.length === 2, "second exec");
    expect(servers[0].calls("turn/start")).toHaveLength(0);
    execs[1].reply("exec-thread-1", "Still exec.");
    await until(() => doneOf(second).length === 1, "second done");
    // No respawn loop after a failed check.
    expect(servers).toHaveLength(1);
  });

  it("keeps Computer-ON turns on spawn-per-turn even when a warm process is ready", async () => {
    await coldTurn();
    const turnId = await send({ computer_access: true });
    await until(() => execs.length === 2, "computer-on exec");
    expect(execs[1].args).toEqual(expect.arrayContaining(["exec"]));
    expect(execs[1].args).not.toContain("--ignore-user-config");
    expect(servers[0].calls("turn/start")).toHaveLength(0);
    execs[1].reply("exec-thread-on", "Done with access.");
    await until(() => doneOf(turnId).length === 1, "done");
    execs[1].exit(0);
    expect(servers).toHaveLength(1);
  });

  it("reruns the turn with spawn-per-turn when the warm process crashes before any output", async () => {
    await coldTurn();
    const server = servers[0];
    const turnId = await send();
    await until(() => server.calls("turn/start").length === 1, "warm turn/start");
    server.crash(3);
    await until(() => execs.length === 2, "fallback exec");
    // Same provider session, same prompt.
    expect(execs[1].args).toEqual(expect.arrayContaining(["resume", "exec-thread-1"]));
    await until(() => execs[1].input.length > 0, "fallback prompt");
    expect(execs[1].input).toMatch(/What is this page about\?/);
    execs[1].reply("exec-thread-1", "Recovered answer.");
    await until(() => doneOf(turnId).length === 1, "done");
    execs[1].exit(0);
    expect(doneOf(turnId)[0].payload.status).toBe("completed");
    expect(turnEvents(turnId, "error")).toHaveLength(0);
    expect(turnEvents(turnId, "token").map((e) => e.payload.text)).toEqual(["Recovered answer."]);

    // The next turn starts a replacement warm process only after the backoff;
    // meanwhile turns keep working on spawn-per-turn.
    const next = await send();
    await until(() => execs.length === 3, "next exec");
    execs[2].reply("exec-thread-1", "Next.");
    await until(() => doneOf(next).length === 1, "next done");
  });

  it("fails visibly, without a rerun, when the warm process dies after output reached the owner", async () => {
    await coldTurn();
    const server = servers[0];
    const turnId = await send();
    await until(() => server.calls("turn/start").length === 1, "warm turn/start");
    server.reply(["Half an ans"], { complete: false });
    await until(() => turnEvents(turnId, "token").length === 1, "partial token");
    server.crash(3);
    await until(() => doneOf(turnId).length === 1, "done");
    expect(doneOf(turnId)[0].payload.status).toBe("failed");
    expect(turnEvents(turnId, "error")).toHaveLength(1);
    expect(execs).toHaveLength(1);
  });

  it("cancel interrupts the warm turn, keeps the process, and a follow-up waits for the interrupt", async () => {
    await coldTurn();
    const server = servers[0];
    const turnId = await send();
    await until(() => server.calls("turn/start").length === 1, "warm turn/start");
    server.reply(["Working on"], { complete: false });
    await until(() => turnEvents(turnId, "token").length === 1, "partial token");

    // Hold the interrupt acknowledgement so the follow-up has to wait.
    const handle = server.handle.bind(server);
    let releaseInterrupt: () => void = () => {};
    server.handle = (msg: RpcMessage) => {
      if (msg.method === "turn/interrupt") {
        server.requests.push(msg);
        releaseInterrupt = () => {
          server.send({ id: msg.id, result: {} });
          server.notify("turn/completed", { threadId: msg.params!.threadId, turn: { id: msg.params!.turnId, status: "interrupted" } });
          server.activeTurn = null;
        };
        return;
      }
      handle(msg);
    };
    const cancel = await call(chat, { turn_id: turnId }, "/api/chat/cancel");
    expect(cancel.status).toBe(200);
    await until(() => doneOf(turnId).length === 1, "cancel done");
    expect(doneOf(turnId)[0].payload.status).toBe("cancelled");
    expect(server.calls("turn/interrupt")[0].params).toEqual({ threadId: "exec-thread-1", turnId: "turn-1" });
    expect(server.killed).toBe(false);
    expect(treeKilled(server.pid)).toBe(false);

    const follow = await send();
    await sleep(40);
    expect(server.calls("turn/start")).toHaveLength(1);
    releaseInterrupt();
    await until(() => server.calls("turn/start").length === 2, "follow-up turn/start after interrupt");
    server.reply(["Follow-up."]);
    await until(() => doneOf(follow).length === 1, "follow done");
    expect(doneOf(follow)[0].payload.status).toBe("completed");
    expect(execs).toHaveLength(1);
  });

  it("falls back to `codex exec resume` when the warm process cannot resume the thread", async () => {
    await coldTurn();
    const server = servers[0];
    server.rejectResume = "no rollout found for thread id exec-thread-1";
    const turnId = await send();
    await until(() => execs.length === 2, "fallback exec");
    expect(execs[1].args).toEqual(expect.arrayContaining(["resume", "exec-thread-1"]));
    execs[1].reply("exec-thread-1", "Handled by exec.");
    await until(() => doneOf(turnId).length === 1, "done");
    execs[1].exit(0);
    expect(doneOf(turnId)[0].payload.status).toBe("completed");
    // A rejected thread is not a sick process: it stays warm for the next turn.
    expect(server.killed).toBe(false);
    server.rejectResume = "";
    const next = await send();
    await until(() => server.calls("turn/start").length === 1, "warm again");
    server.reply(["Warm."]);
    await until(() => doneOf(next).length === 1, "next done");
  });

  it("starts a new warm process when the owner's Codex config changes and unloads the thread from the old one", async () => {
    await coldTurn();
    const first = servers[0];
    const warm = await send();
    await until(() => first.calls("turn/start").length === 1, "warm turn");
    first.reply(["Warm."]);
    await until(() => doneOf(warm).length === 1, "warm done");

    // The owner adds an MCP server: the old process no longer matches.
    fs.appendFileSync(path.join(codexHome, "config.toml"), ["", "[mcp_servers.new_tool]", 'command = "x"', ""].join("\n"));
    const changed = await send();
    await until(() => execs.length === 2 && servers.length === 2, "exec turn + new warm process");
    expect(servers[1].args).toEqual(expect.arrayContaining(["mcp_servers.new_tool.enabled=false"]));
    // The exec turn advances the session, so the old process drops its copy.
    await until(() => first.calls("thread/unsubscribe").length === 1, "old copy unloaded");
    expect(first.calls("thread/unsubscribe")[0].params).toEqual({ threadId: "exec-thread-1" });
    execs[1].reply("exec-thread-1", "Exec.");
    await until(() => doneOf(changed).length === 1, "changed done");
    execs[1].exit(0);
    await until(() => servers[1].calls("mcpServerStatus/list").length === 1, "new ready");
    await sleep(10);

    const next = await send();
    await until(() => servers[1].calls("turn/start").length === 1, "new warm turn");
    // Re-read from disk on the new process.
    expect(servers[1].calls("thread/resume")[0].params!.threadId).toBe("exec-thread-1");
    servers[1].reply(["Fresh copy."]);
    await until(() => doneOf(next).length === 1, "next done");
  });

  it("stays on spawn-per-turn when warm mode is off or no model is configured", async () => {
    const off = create({ codexWarmProcess: false });
    const r = await call(off, { message: "hi", provider: "codex", thread_key: THREAD });
    await until(() => execs.length === 1, "exec");
    execs[0].reply("t", "x");
    await until(() => doneOf(r.body.turn_id).length === 1, "done");
    execs[0].exit(0);
    expect(servers).toHaveLength(0);

    // No model to pin: the owner's config default must not leak in through app-server.
    fs.writeFileSync(path.join(root, "settings.json"), JSON.stringify({ codexCommand: "fixture-codex" }));
    const noModel = await send();
    await until(() => execs.length === 2, "model-less exec");
    execs[1].reply("t2", "y");
    await until(() => doneOf(noModel).length === 1, "done");
    execs[1].exit(0);
    expect(servers).toHaveLength(0);
  });
});

describe("SN-431 warm Codex pool idle shutdown", () => {
  beforeEach(() => { execSync.mockClear(); spawn.mockReset(); });

  it("shuts a warm process down after the idle window and never while a turn is active", async () => {
    const spawned: FakeAppServer[] = [];
    const pool = createCodexWarmPool({
      spawnFn: (_c: string, args: string[]) => { const s = new FakeAppServer(args); spawned.push(s); return s; },
      idleMs: 1000,
    });
    const spec = {
      key: "k1", cmd: "fixture-codex", args: ["app-server"], spawnOpts: {},
      allowedMcpServers: ["smart_notes_companion"], requiredMcpServers: ["smart_notes_companion"],
    };
    expect(pool.getReady(spec)).toBeNull();
    await until(() => pool.getReady(spec) !== null, "ready");
    const server = pool.getReady(spec);

    const turn = pool.startTurn(server, { chatId: "c1", threadId: "", threadStartParams: {}, threadResumeParams: {}, turnParams: {} });
    turn.stdin.write("hello");
    turn.stdin.end();
    await until(() => spawned[0].calls("turn/start").length === 1, "turn/start");
    pool.sweepIdle(Date.now() + 5000);
    expect(pool.size).toBe(1);

    spawned[0].reply(["ok"]);
    await new Promise((resolve) => turn.on("close", resolve));
    pool.sweepIdle(Date.now() + 500);
    expect(pool.size).toBe(1);
    pool.sweepIdle(Date.now() + 5000);
    expect(pool.size).toBe(0);
    expect(treeKilledPid(spawned[0].pid) || spawned[0].killed).toBe(true);
    pool.shutdown();
  });

  function treeKilledPid(pid: number) {
    return execSync.mock.calls.some(([command]) => String(command).includes(`taskkill /PID ${pid} `));
  }
});
