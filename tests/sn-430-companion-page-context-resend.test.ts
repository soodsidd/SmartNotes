/** @jest-environment node */
/**
 * SN-430: a resumed provider session that already holds the current page gets a
 * short reference instead of the full page again. A changed page, a page
 * switch on the same session, a fresh session, a failed turn, and every
 * provider fallback (rejected resume relaunch, SN-428 transcript replay) still
 * send the full current page. Claude gets the page once, not twice.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { PassThrough, Readable } from "node:stream";

jest.mock("child_process", () => ({
  ...jest.requireActual("child_process"),
  execSync: jest.fn((command: string) => (/^where |^which /.test(command) ? "C:\\fake\\claude.cmd\n" : "")),
  execFileSync: jest.fn(() => ""),
  spawn: jest.fn(),
}));

const { createChatModule } = require("../packages/cli-chat/index");
const { spawn } = require("child_process") as { spawn: jest.Mock };

const UNCHANGED = "Current note content: unchanged since your previous turn";
const PAGE_A = "# Irrigation handbook\n\nDrip lines run 40 minutes at dawn. Soil probe threshold is 22% VWC.";
const PAGE_A_EDITED = `${PAGE_A}\n\nNew: check the filter every Friday.`;
const PAGE_B = "# Greenhouse vents\n\nOpen roof vents above 27 C; close side vents in wind over 30 km/h.";
const CAP = `dwc_${"d".repeat(43)}`;

let nextPid = 43000;

class FakeProvider extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  stdin = new PassThrough();
  pid = nextPid++;
  killed = false;
  input = "";
  systemPrompt = "";

  constructor(readonly command: string, readonly args: string[]) {
    super();
    this.stdin.on("data", (chunk) => { this.input += String(chunk); });
    const file = args.indexOf("--system-prompt-file");
    if (file >= 0) this.systemPrompt = fs.readFileSync(args[file + 1], "utf8");
  }

  kill() {
    this.killed = true;
    return true;
  }

  write(event: Record<string, unknown>) {
    this.stdout.write(`${JSON.stringify(event)}\n`);
  }

  completeCodex(threadId: string, text = "Answer.") {
    this.write({ type: "thread.started", thread_id: threadId });
    this.write({ type: "turn.started" });
    this.write({ type: "item.completed", item: { id: "item_0", type: "agent_message", text } });
    this.write({ type: "turn.completed", usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 5 } });
    this.exit(0);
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
      setHeader: () => undefined,
      end: (body: string) => finish({ status, body: JSON.parse(body || "{}") }),
    },
    result,
  };
}

const flush = () => new Promise((resolve) => jest.requireActual<typeof import("timers")>("timers").setImmediate(resolve));

type ChatEvent = { turn_id: string; type: string; seq: number; payload: Record<string, unknown> };

describe("SN-430 Companion page context on resumed sessions", () => {
  let root = "";
  let chat: ReturnType<typeof createChatModule>;
  let events: ChatEvent[];
  let providers: FakeProvider[];
  let launch: Array<() => void>;
  let immediate: jest.SpyInstance;
  let previousKey: string | undefined;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "sn430-page-context-"));
    previousKey = process.env.CODEX_API_KEY;
    process.env.CODEX_API_KEY = "synthetic-test-key";
    fs.mkdirSync(path.join(root, "bridge"), { recursive: true });
    fs.writeFileSync(path.join(root, "settings.json"), JSON.stringify({ codexCommand: "fixture-codex" }));
    events = [];
    providers = [];
    spawn.mockImplementation((command: string, args: string[]) => {
      const provider = new FakeProvider(command, args);
      providers.push(provider);
      return provider;
    });
    launch = [];
    immediate = jest.spyOn(global, "setImmediate").mockImplementation((callback) => {
      launch.push(callback as () => void);
      return {} as NodeJS.Immediate;
    });
    chat = createChatModule(null, { emit: (name: string, event: ChatEvent) => { if (name === "chat_event") events.push(event); } }, {
      appId: "smart-notes",
      workingDirectory: root,
      stateDir: root,
      configPath: path.join(root, "settings.json"),
      recoverInterruptedOnStartup: false,
      uploadDir: path.join(root, "uploads"),
      systemPrompt: "You are the Smart Notes companion.",
      resolveDeepWorkTurn: async (capability: string) => (capability === CAP
        ? { scopeKey: "deep-work:sn430-root", workingDirectory: root, companionBridgeRoot: path.join(root, "bridge") }
        : null),
      resolveDeepWorkScopeKey: (capability: string) => (capability === CAP ? "deep-work:sn430-root" : null),
    });
  });

  afterEach(() => {
    immediate.mockRestore();
    spawn.mockReset();
    if (previousKey === undefined) delete process.env.CODEX_API_KEY;
    else process.env.CODEX_API_KEY = previousKey;
    fs.rmSync(root, { recursive: true, force: true });
  });

  async function send(pageContext: string, extra: Record<string, unknown> = {}) {
    const capture = responseCapture();
    chat.handleRequest(sendRequest({
      message: "What changed?",
      provider: "codex",
      thread_key: "Farm/Ops/handbook.html::whole",
      page_context: pageContext,
      ...extra,
    }), capture.response);
    const result = await capture.result;
    expect(result.status).toBe(200);
    while (launch.length) launch.shift()?.();
    await flush();
    return { turnId: result.body.turn_id, provider: providers.at(-1)! };
  }

  function sendDeepWork(pageContext: string, extra: Record<string, unknown> = {}) {
    return send(pageContext, {
      thread_key: `${CAP}::whole`,
      app_context: ["Smart Notes Deep Work operating context:", `- workspaceCapability: ${CAP}`].join("\n"),
      ...extra,
    });
  }

  function done(turnId: string) {
    return events.filter((event) => event.turn_id === turnId && event.type === "done").map((event) => event.payload.status);
  }

  it("sends the full page on a fresh session and a reference when a resumed session already has it", async () => {
    const first = await send(PAGE_A);
    expect(first.provider.args).not.toContain("resume");
    expect(first.provider.input).toContain(PAGE_A);
    first.provider.completeCodex("thread-a");
    await flush();

    const second = await send(PAGE_A);
    expect(second.provider.args).toEqual(expect.arrayContaining(["resume", "thread-a"]));
    expect(second.provider.input).not.toContain("Drip lines run 40 minutes");
    expect(second.provider.input).toContain(UNCHANGED);
    expect(second.provider.input).toContain("What changed?");
    second.provider.completeCodex("thread-a");
    await flush();

    // Still unchanged on the next resume: the reference carries over.
    const third = await send(PAGE_A);
    expect(third.provider.input).toContain(UNCHANGED);
    third.provider.completeCodex("thread-a");
  });

  it("resends the full page after an edit, and references the edited page after that", async () => {
    (await send(PAGE_A)).provider.completeCodex("thread-edit");
    await flush();
    const edited = await send(PAGE_A_EDITED);
    expect(edited.provider.args).toEqual(expect.arrayContaining(["resume", "thread-edit"]));
    expect(edited.provider.input).toContain("check the filter every Friday");
    expect(edited.provider.input).not.toContain(UNCHANGED);
    edited.provider.completeCodex("thread-edit");
    await flush();

    const after = await send(PAGE_A_EDITED);
    expect(after.provider.input).toContain(UNCHANGED);
    after.provider.completeCodex("thread-edit");
    await flush();
    // Reverting to the old text is a change relative to what the session last got.
    const reverted = await send(PAGE_A);
    expect(reverted.provider.input).toContain(PAGE_A);
    expect(reverted.provider.input).not.toContain(UNCHANGED);
  });

  it("sends the full page on a page switch within one session and on a fresh session for the same page", async () => {
    (await send(PAGE_A, { thread_key: "Farm/Ops/root.html::page_tree" })).provider.completeCodex("thread-tree");
    await flush();
    const switched = await send(PAGE_B, { thread_key: "Farm/Ops/root.html::page_tree" });
    expect(switched.provider.args).toEqual(expect.arrayContaining(["resume", "thread-tree"]));
    expect(switched.provider.input).toContain(PAGE_B);
    switched.provider.completeCodex("thread-tree");
    await flush();

    // Same page text, different thread: no session yet, so the full page.
    const fresh = await send(PAGE_B, { thread_key: "Farm/Ops/other.html::whole" });
    expect(fresh.provider.args).not.toContain("resume");
    expect(fresh.provider.input).toContain(PAGE_B);
    expect(fresh.provider.input).not.toContain(UNCHANGED);
  });

  it("does not trust a session whose full-page turn failed", async () => {
    (await send(PAGE_A)).provider.completeCodex("thread-fail");
    await flush();
    const failed = await send(PAGE_B);
    expect(failed.provider.input).toContain(PAGE_B);
    failed.provider.write({ type: "thread.started", thread_id: "thread-fail" });
    failed.provider.exit(1);
    await flush();
    expect(done(failed.turnId)).toEqual(["failed"]);

    // The session may or may not hold page B now; page A must go in full.
    const next = await send(PAGE_A);
    expect(next.provider.args).toEqual(expect.arrayContaining(["resume", "thread-fail"]));
    expect(next.provider.input).toContain(PAGE_A);
    expect(next.provider.input).not.toContain(UNCHANGED);
  });

  it("gives the full page to a Deep Work transcript fallback and to a rejected-resume relaunch", async () => {
    const seed = await sendDeepWork(PAGE_A);
    seed.provider.completeCodex("dw-session");
    await flush();
    expect(done(seed.turnId)).toEqual(["completed"]);

    const resumed = await sendDeepWork(PAGE_A, { resume_turn_id: seed.turnId });
    expect(resumed.provider.args).toEqual(expect.arrayContaining(["resume", "dw-session"]));
    expect(resumed.provider.input).toContain(UNCHANGED);
    resumed.provider.completeCodex("dw-session");
    await flush();

    // Codex lost the thread: the same turn relaunches fresh with the full page.
    const rejected = await sendDeepWork(PAGE_A, { resume_turn_id: resumed.turnId });
    expect(rejected.provider.input).toContain(UNCHANGED);
    rejected.provider.stderr.write("ERROR codex_core::session: thread dw-session not found\n");
    await flush();
    rejected.provider.exit(1);
    await flush();
    const relaunch = providers.at(-1)!;
    expect(relaunch).not.toBe(rejected.provider);
    expect(relaunch.args).not.toContain("resume");
    expect(relaunch.input).toContain(PAGE_A);
    expect(relaunch.input).not.toContain(UNCHANGED);
    relaunch.completeCodex("dw-replacement");
    await flush();

    // SN-428 transcript replay (no verified binding) also carries the full page.
    const replay = await sendDeepWork(PAGE_A, {
      resume_turn_id: "not-the-bound-turn",
      history: [{ role: "user", content: "Earlier question" }, { role: "assistant", content: "Earlier answer" }],
    });
    expect(replay.provider.args).not.toContain("resume");
    expect(replay.provider.input).toContain("Earlier in this conversation");
    expect(replay.provider.input).toContain(PAGE_A);
    expect(replay.provider.input).not.toContain(UNCHANGED);
  });

  it("gives Claude the page once: in the message, not also in the system prompt", async () => {
    const turn = await send(PAGE_A, { provider: "claude" });
    expect(turn.provider.args).toContain("--system-prompt-file");
    expect(turn.provider.systemPrompt).toContain("You are the Smart Notes companion.");
    expect(turn.provider.systemPrompt).not.toContain("Drip lines run 40 minutes");
    expect(turn.provider.input.split("Drip lines run 40 minutes")).toHaveLength(2);
    turn.provider.exit(0);
  });
});
