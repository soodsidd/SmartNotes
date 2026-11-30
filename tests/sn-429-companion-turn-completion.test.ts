/** @jest-environment node */
/**
 * SN-429: a Codex Companion turn is done on Codex's `turn.completed` event, not
 * at process exit. Process exit stays the fallback (a provider that exits
 * without the event still finishes the turn), the exiting process is never
 * leaked, and a resumed follow-up never races the previous process for the
 * same provider session. A working status is emitted as soon as the provider
 * starts, before any model output.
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
const { spawn, execSync } = require("child_process") as { spawn: jest.Mock; execSync: jest.Mock };

let nextPid = 41000;

class FakeCodex extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  stdin = new PassThrough();
  pid = nextPid++;
  killed = false;

  constructor(readonly args: string[]) {
    super();
  }

  kill() {
    this.killed = true;
    return true;
  }

  write(event: Record<string, unknown>) {
    this.stdout.write(`${JSON.stringify(event)}\n`);
  }

  reply(threadId: string, text: string) {
    this.write({ type: "thread.started", thread_id: threadId });
    this.write({ type: "turn.started" });
    this.write({ type: "item.completed", item: { id: "item_0", type: "agent_message", text } });
  }

  completeEvent() {
    this.write({ type: "turn.completed", usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 5 } });
  }

  exit(code = 0) {
    this.stdout.end();
    this.emit("exit", code, null);
    this.emit("close", code, null);
  }
}

function sendRequest(body: Record<string, unknown>) {
  const request = Readable.from([Buffer.from(JSON.stringify(body))]) as Readable & {
    url: string;
    method: string;
    headers: Record<string, string>;
  };
  request.url = "/api/chat/send";
  request.method = "POST";
  request.headers = { "content-type": "application/json" };
  return request;
}

function responseCapture() {
  let finish!: (value: { status: number; body: Record<string, string> }) => void;
  const result = new Promise<{ status: number; body: Record<string, string> }>((resolve) => { finish = resolve; });
  let status = 200;
  return {
    response: {
      writeHead: (value: number) => { status = value; },
      end: (body: string) => finish({ status, body: JSON.parse(body || "{}") }),
    },
    result,
  };
}

const flush = () => new Promise((resolve) => jest.requireActual<typeof import("timers")>("timers").setImmediate(resolve));

type ChatEvent = { turn_id: string; type: string; seq: number; payload: Record<string, unknown> };

describe("SN-429 Codex turn completion", () => {
  let root = "";
  let chat: ReturnType<typeof createChatModule>;
  let events: ChatEvent[];
  let providers: FakeCodex[];
  let launch: Array<() => void>;
  let immediate: jest.SpyInstance;
  let previousKey: string | undefined;

  function create(extra: Record<string, unknown> = {}) {
    return createChatModule(null, { emit: (name: string, event: ChatEvent) => { if (name === "chat_event") events.push(event); } }, {
      appId: "smart-notes",
      workingDirectory: root,
      stateDir: root,
      configPath: path.join(root, "settings.json"),
      recoverInterruptedOnStartup: false,
      uploadDir: path.join(root, "uploads"),
      ...extra,
    });
  }

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "sn429-completion-"));
    previousKey = process.env.CODEX_API_KEY;
    process.env.CODEX_API_KEY = "synthetic-test-key";
    fs.writeFileSync(path.join(root, "settings.json"), JSON.stringify({ codexCommand: "fixture-codex" }));
    events = [];
    providers = [];
    spawn.mockImplementation((_command: string, args: string[]) => {
      const provider = new FakeCodex(args);
      providers.push(provider);
      return provider;
    });
    execSync.mockClear();
    launch = [];
    immediate = jest.spyOn(global, "setImmediate").mockImplementation((callback) => {
      launch.push(callback as () => void);
      return {} as NodeJS.Immediate;
    });
    chat = create({ providerExitGraceMs: 200 });
  });

  afterEach(() => {
    immediate.mockRestore();
    spawn.mockReset();
    if (previousKey === undefined) delete process.env.CODEX_API_KEY;
    else process.env.CODEX_API_KEY = previousKey;
    fs.rmSync(root, { recursive: true, force: true });
  });

  async function send(threadKey = "Notebook/Section/page.html::page") {
    const capture = responseCapture();
    chat.handleRequest(sendRequest({ message: "What is this page about?", provider: "codex", thread_key: threadKey }), capture.response);
    const result = await capture.result;
    expect(result.status).toBe(200);
    return result.body.turn_id;
  }

  function turnEvents(turnId: string, type?: string) {
    return events.filter((event) => event.turn_id === turnId && (!type || event.type === type));
  }

  async function runLaunched() {
    while (launch.length) launch.shift()?.();
    await flush();
  }

  it("emits done on turn.completed without waiting for the process to exit", async () => {
    const turnId = await send();
    await runLaunched();
    const provider = providers[0];
    provider.reply("thread-1", "It is about irrigation.");
    await flush();
    expect(turnEvents(turnId, "done")).toHaveLength(0);

    provider.completeEvent();
    await flush();
    const done = turnEvents(turnId, "done");
    expect(done).toHaveLength(1);
    expect(done[0].payload.status).toBe("completed");
    expect(provider.killed).toBe(false);

    // The later exit is cleanup only: no second terminal event, no error.
    provider.exit(0);
    await flush();
    expect(turnEvents(turnId, "done")).toHaveLength(1);
    expect(turnEvents(turnId, "error")).toHaveLength(0);
    expect(turnEvents(turnId, "token").map((event) => event.payload.text)).toEqual(["It is about irrigation."]);
  });

  it("still finishes the turn at process exit when the provider never sends the completion event", async () => {
    const turnId = await send();
    await runLaunched();
    const provider = providers[0];
    provider.reply("thread-2", "Partial but whole answer.");
    await flush();
    provider.exit(0);
    await flush();
    const done = turnEvents(turnId, "done");
    expect(done).toHaveLength(1);
    expect(done[0].payload.status).toBe("completed");
  });

  it("fails the turn when the provider exits non-zero without the completion event", async () => {
    const turnId = await send();
    await runLaunched();
    const provider = providers[0];
    provider.write({ type: "thread.started", thread_id: "thread-3" });
    await flush();
    provider.exit(1);
    await flush();
    const done = turnEvents(turnId, "done");
    expect(done).toHaveLength(1);
    expect(done[0].payload.status).toBe("failed");
    expect(turnEvents(turnId, "error")).toHaveLength(1);
  });

  it("kills a provider that lingers after its completion event so no process is leaked", async () => {
    const turnId = await send();
    await runLaunched();
    const provider = providers[0];
    provider.reply("thread-4", "Done.");
    provider.completeEvent();
    await flush();
    expect(turnEvents(turnId, "done")).toHaveLength(1);

    await new Promise((resolve) => jest.requireActual<typeof import("timers")>("timers").setTimeout(resolve, 400));
    const treeKill = execSync.mock.calls.some(([command]) => String(command).includes(`taskkill /PID ${provider.pid}`));
    expect(treeKill || provider.killed).toBe(true);
    // Closing after the kill still emits nothing further.
    provider.exit(1);
    await flush();
    expect(turnEvents(turnId, "done")).toHaveLength(1);
    expect(turnEvents(turnId, "error")).toHaveLength(0);
  });

  it("starts a resumed follow-up only after the previous provider process has exited", async () => {
    const first = await send();
    await runLaunched();
    providers[0].reply("thread-5", "First answer.");
    providers[0].completeEvent();
    await flush();
    expect(turnEvents(first, "done")).toHaveLength(1);

    await send();
    await runLaunched();
    // Same thread, same provider session, previous process still exiting.
    expect(providers).toHaveLength(1);

    providers[0].exit(0);
    await flush();
    expect(providers).toHaveLength(2);
    expect(providers[1].args).toEqual(expect.arrayContaining(["resume", "thread-5"]));
  });

  it("emits a working status when the provider starts, before any model output", async () => {
    const turnId = await send();
    await runLaunched();
    const status = turnEvents(turnId, "status");
    expect(status).toHaveLength(1);
    expect(status[0].payload).toEqual(expect.objectContaining({ code: "provider_working", provider: "codex" }));
    expect(turnEvents(turnId).filter((event) => ["token", "thinking", "tool_call", "tool_result"].includes(event.type))).toHaveLength(0);
    providers[0].exit(0);
    await flush();
  });
});
