/**
 * Deep Work Companion continuity across a reissued workspace capability.
 *
 * Smart Notes issues a fresh dwc_ capability whenever the owner reopens a
 * Deep Work page, and addresses the Companion thread by it. Provider session
 * resume and the live-turn lookup must use the workspace's stable root scope,
 * or returning to the page loses the conversation and the running turn.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { PassThrough, Readable } from "node:stream";
import { GET, PATCH, PUT } from "@/app/api/workspace/companion/route";
import { fetchCompanionSessions, restoreDeepWorkCompanionScope, saveDeepWorkCompanionScope } from "@/lib/api/companion";
import { buildAiTurnRequest, resolveCompanionThreadAddress, type AiScope } from "@/lib/ai-sidebar";
import { issueWorkspaceCapability, resetWorkspaceCapabilitiesForTesting, resolveWorkspaceCapability } from "@/server/jupyter/workspace-capability";
import { resolveProjectWorkspace } from "@/server/jupyter/workspace-root";

jest.mock("child_process", () => ({
  ...jest.requireActual("child_process"),
  execSync: jest.fn(() => ""),
  execFileSync: jest.fn(() => ""),
  spawn: jest.fn(),
}));

const { createChatModule } = require("../packages/cli-chat/index");
const { spawn } = require("child_process") as { spawn: jest.Mock };

function request(url: string, method: string, body?: Record<string, unknown>) {
  const stream = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []) as Readable & {
    url: string;
    method: string;
    headers: Record<string, string>;
  };
  stream.url = url;
  stream.method = method;
  stream.headers = { "content-type": "application/json" };
  return stream;
}

function capture() {
  let finish!: (value: { status: number; body: Record<string, any> }) => void;
  const result = new Promise<{ status: number; body: Record<string, any> }>((resolve) => {
    finish = resolve;
  });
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

const CAP_OLD = `dwc_${"a".repeat(43)}`;
const CAP_NEW = `dwc_${"b".repeat(43)}`;
const CAP_OTHER_ROOT = `dwc_${"c".repeat(43)}`;
const SCOPES: Record<string, string> = {
  [CAP_OLD]: "deep-work:lerobot-root",
  [CAP_NEW]: "deep-work:lerobot-root",
  [CAP_OTHER_ROOT]: "deep-work:other-root",
};

function deepWorkContext(capability: string) {
  return [
    "Smart Notes Deep Work operating context:",
    "- Registered workspace root identity: C:\Projects\LeRobot",
    `- workspaceCapability: ${capability}`,
  ].join("\n");
}

describe("Deep Work Companion continuity across capability reissue", () => {
  let root = "";
  let stateDir = "";
  let chat: ReturnType<typeof createChatModule>;
  let immediate: jest.SpyInstance;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "deep-work-continuity-"));
    stateDir = path.join(root, "state");
    fs.mkdirSync(stateDir, { recursive: true });
    fs.mkdirSync(path.join(root, "bridge"), { recursive: true });
    chat = createChatModule(null, { emit: jest.fn() }, {
      appId: "smart-notes",
      workingDirectory: root,
      stateDir,
      configPath: path.join(stateDir, "settings.json"),
      recoverInterruptedOnStartup: false,
      uploadDir: path.join(root, "uploads"),
      resolveDeepWorkTurn: jest.fn(async (capability: string) => SCOPES[capability]
        ? { scopeKey: SCOPES[capability], workingDirectory: root, companionBridgeRoot: path.join(root, "bridge") }
        : null),
      resolveDeepWorkScopeKey: (capability: string) => SCOPES[capability] ?? null,
    });
    // Keep accepted turns running without launching a provider process.
    immediate = jest.spyOn(global, "setImmediate").mockImplementation(() => ({}) as NodeJS.Immediate);
  });

  afterEach(() => {
    immediate.mockRestore();
    fs.rmSync(root, { recursive: true, force: true });
  });

  async function send(capability: string, message: string) {
    const { response, result } = capture();
    chat.handleRequest(request("/api/chat/send", "POST", {
      message,
      provider: "test-unknown-provider",
      thread_key: `${capability}::whole`,
      app_context: deepWorkContext(capability),
    }), response);
    const sent = await result;
    expect(sent.status).toBe(200);
    return JSON.parse(fs.readFileSync(path.join(stateDir, "jobs", `${sent.body.turn_id}.json`), "utf8"));
  }

  it("resumes one provider session per workspace root, not per capability", async () => {
    const before = await send(CAP_OLD, "Push the LeRobot work");
    const after = await send(CAP_NEW, "did you lose the chat");

    // Tools still authorize by the capability thread key...
    expect(before.thread_key).toBe(`${CAP_OLD}::whole`);
    expect(after.thread_key).toBe(`${CAP_NEW}::whole`);
    // ...but provider continuity is keyed by the stable root scope.
    expect(before.session_thread_key).toBe("deep-work:lerobot-root::whole");
    expect(after.session_thread_key).toBe(before.session_thread_key);
  });

  it("finds a turn started under the old capability from the reopened thread", async () => {
    const running = await send(CAP_OLD, "Run the long detector review");
    await send(CAP_OTHER_ROOT, "unrelated workspace");

    const { response, result } = capture();
    chat.handleRequest(
      request(`/api/chat/history?all_scopes=1&thread_key=${encodeURIComponent(`${CAP_NEW}::whole`)}`, "GET"),
      response
    );
    const { status, body } = await result;

    expect(status).toBe(200);
    expect(body.thread_session_key).toBe("deep-work:lerobot-root::whole");
    expect(body.thread_active_turns).toHaveLength(1);
    expect(body.thread_active_turns[0]).toMatchObject({
      turn_id: running.turn_id,
      thread_key: `${CAP_OLD}::whole`,
      request_message: "Run the long detector review",
    });
  });

  it("keeps vault-page thread keys unchanged", async () => {
    const { response, result } = capture();
    chat.handleRequest(request("/api/chat/send", "POST", {
      message: "Summarize this page",
      provider: "test-unknown-provider",
      thread_key: "AI/Robotic Arm/master-repo.html::whole",
    }), response);
    const sent = await result;
    const record = JSON.parse(fs.readFileSync(path.join(stateDir, "jobs", `${sent.body.turn_id}.json`), "utf8"));
    expect(record.session_thread_key).toBe("AI/Robotic Arm/master-repo.html::whole");
  });
});

class FakeCodex extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  stdin = new PassThrough();
  prompt = "";

  constructor(readonly args: string[]) {
    super();
    this.stdin.on("data", (chunk) => { this.prompt += String(chunk); });
  }

  complete(sessionId: string, text: string) {
    for (const event of [
      { type: "thread.started", thread_id: sessionId },
      { type: "item.completed", item: { type: "agent_message", text } },
    ]) this.stdout.write(`${JSON.stringify(event)}\n`);
    this.emit("close", 0);
  }
}

describe("SN-428 reopening the active Deep Work conversation", () => {
  const vaultRootPage = "Fixture/Research/sensor-notebook.html";
  const wholeTurnId = "c9cc806f-d44d-4667-9b96-95e210b88749";
  const pageTreeTurnId = "cac7168c-e155-47f3-b7e6-9aaacac72762";
  const staleWholeTranscript = [{ id: "whole-u", role: "user", content: "Continue classifying the greenhouse fan." },
    { id: "whole-a", role: "assistant", content: "The circulation fan is in zone C." }] as const;
  const workshopRequest = "Plan a calibration workshop for volunteers.\n".padEnd(4013, "Review the training station and its checklist. ") +
    " End with a supervised blind calibration of sensor B.";
  const workshopReply = "Workshop plan: assign rotating groups to three calibration stations.\n".padEnd(850, "Log each reading before checking the reference. ") +
    " Finish with a blind comparison against the reference sensor.";
  const pageTreeTranscript = [
    ...Array.from({ length: 31 }, (_, i) => ({
      id: `tree-archived-${i}`,
      role: i % 2 === 0 ? "user" : "assistant",
      content: `Archived calibration fixture message ${i + 1}.`,
    })),
    { id: "tree-workshop-u", role: "user", content: workshopRequest },
    { id: "tree-workshop-a", role: "assistant", content: workshopReply },
    ...Array.from({ length: 12 }, (_, i) => ({
      id: `tree-recent-${i}`,
      role: i % 2 === 0 ? "user" : "assistant",
      content: `Recent calibration fixture message ${i + 1}.`,
    })),
    { id: "tree-u", role: "user", content: "Which calibration sensor drifted?" },
    { id: "tree-a", role: "assistant", content: "Sensor B drifted after the second sweep." },
  ];

  let root: string;
  let chat: ReturnType<typeof createChatModule>;
  let launch: Array<() => void>;
  let providers: FakeCodex[];
  let issued: string;
  let reopened: string;
  let other: string;
  let vaultScopes: Record<string, unknown>;
  let immediate: jest.SpyInstance;
  let fetchMock: jest.SpyInstance;
  let previousState: string | undefined;
  let previousCodexKey: string | undefined;

  async function issue(rootPath: string) {
    const request = { rootPath, requestedAccess: "read-only" as const };
    return issueWorkspaceCapability(request, await resolveProjectWorkspace(request)).capability;
  }

  function scopeKey(capability: string) {
    return `deep-work:${path.basename(resolveWorkspaceCapability(capability).realRoot)}`;
  }

  function address(capability: string, scope: AiScope) {
    return resolveCompanionThreadAddress({ scope, activePath: capability, subtreeRootPath: vaultRootPage });
  }

  function restore(capability: string) {
    return restoreDeepWorkCompanionScope(capability, (["whole", "page_tree"] as const).map((scope) => ({
      scope, address: address(capability, scope),
    })));
  }

  async function http(url: string, method = "GET", body?: Record<string, unknown>) {
    const { response, result } = capture();
    chat.handleRequest(request(url, method, body), response);
    return result;
  }

  async function continueOn(capability: string, scope: AiScope, options: {
    turnId?: string; resumeTurnId?: string; computerAccess?: boolean;
  } = {}) {
    const { storePath, scopeKey } = address(capability, scope);
    const session = (await fetchCompanionSessions(storePath)).scopes[scopeKey];
    const history = session.messages.map(({ role, content }) => ({ role, content }));
    const result = await http("/api/chat/send", "POST", buildAiTurnRequest({
      ...options,
      threadKey: `${storePath}::${scopeKey}`,
      resumeTurnId: options.resumeTurnId ?? session.messages.at(-1)?.resumeTurnId,
      message: "Continue",
      history,
      providerId: "codex",
      operatingContext: deepWorkContext(capability),
      pageContext: "",
    }));
    expect(result.status).toBe(200);
    launch.shift()?.();
    return { turnId: result.body.turn_id as string, provider: providers.at(-1)! };
  }

  function lookup(capability: string, scope: AiScope) {
    const { storePath, scopeKey } = address(capability, scope);
    return `all_scopes=1&workspace=${capability}&thread_key=${encodeURIComponent(`${storePath}::${scopeKey}`)}`;
  }

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "sn428-continuity-"));
    previousState = process.env.SMART_NOTES_STATE_DIR;
    previousCodexKey = process.env.CODEX_API_KEY;
    process.env.SMART_NOTES_STATE_DIR = path.join(root, "app-state");
    process.env.CODEX_API_KEY = "synthetic-test-key";
    const workspace = path.join(root, "calibration");
    const unrelated = path.join(root, "unrelated");
    fs.mkdirSync(workspace);
    fs.mkdirSync(unrelated);
    issued = await issue(workspace);
    reopened = await issue(workspace);
    other = await issue(unrelated);
    const stateDir = path.join(root, "chat-state");
    fs.mkdirSync(stateDir);
    fs.writeFileSync(path.join(stateDir, "settings.json"), JSON.stringify({ codexCommand: "fixture-codex" }));
    // Seed the pre-SN-428 registry layout for the stale Whole provider session.
    fs.writeFileSync(path.join(stateDir, "copilot-sessions.json"), JSON.stringify({ codex: {
      [`${JSON.stringify(["thread", `${scopeKey(issued)}::whole`])}#computer-off`]: "obsolete-whole-session",
    } }));
    chat = createChatModule(null, { emit: jest.fn() }, {
      appId: "smart-notes", workingDirectory: root, stateDir,
      configPath: path.join(stateDir, "settings.json"), recoverInterruptedOnStartup: false,
      uploadDir: path.join(root, "uploads"), sandbox: "editor",
      resolveDeepWorkScopeKey: scopeKey,
      resolveDeepWorkTurn: async (capability: string) => ({
        scopeKey: scopeKey(capability), workingDirectory: root, companionBridgeRoot: path.join(root, "bridge"),
      }),
    });
    vaultScopes = { page_tree: { messages: pageTreeTranscript, updatedAt: "2026-11-22T12:00:00Z" } };
    fetchMock = jest.spyOn(global, "fetch").mockImplementation(async (input, init) => {
      const req = new Request(new URL(String(input), "http://fixture.local"), init);
      const url = new URL(req.url);
      if (url.pathname === "/api/workspace/companion") return req.method === "PATCH" ? PATCH(req) : GET(req);
      if (url.pathname === "/api/companion" && url.searchParams.get("path") === vaultRootPage) {
        return Response.json({ scopes: vaultScopes });
      }
      throw new Error(`Unexpected fixture request: ${req.url}`);
    });
    const seed = await PUT(new Request("http://fixture.local/api/workspace/companion", {
      method: "PUT", body: JSON.stringify({ workspace: issued, scopes: {
        whole: { messages: staleWholeTranscript, updatedAt: "2026-11-23T12:00:00Z" },
      } }),
    }));
    expect(seed.status).toBe(200);
    providers = [];
    spawn.mockImplementation((_command, args) => {
      const provider = new FakeCodex(args);
      providers.push(provider);
      return provider;
    });
    launch = [];
    immediate = jest.spyOn(global, "setImmediate").mockImplementation((callback) => {
      launch.push(callback as () => void);
      return {} as NodeJS.Immediate;
    });
  });

  afterEach(() => {
    immediate?.mockRestore();
    fetchMock?.mockRestore();
    spawn.mockReset();
    resetWorkspaceCapabilitiesForTesting();
    if (previousState === undefined) delete process.env.SMART_NOTES_STATE_DIR;
    else process.env.SMART_NOTES_STATE_DIR = previousState;
    if (previousCodexKey === undefined) delete process.env.CODEX_API_KEY;
    else process.env.CODEX_API_KEY = previousCodexKey;
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("requires a choice with older Page tree and newer stale Whole activity, then continues the chosen conversation across reissue", async () => {
    expect(issued).not.toBe(reopened);
    expect(await restore(reopened)).toBeNull();
    expect(providers).toHaveLength(0);
    await saveDeepWorkCompanionScope(reopened, "page_tree");
    const reissued = await issue(resolveWorkspaceCapability(reopened).realRoot);
    expect(reissued).not.toBe(reopened);
    const selected = await restore(reissued);
    expect(selected).toBe("page_tree");
    if (!selected) throw new Error("The explicit selection was lost.");

    expect(pageTreeTranscript).toHaveLength(47);
    expect(pageTreeTranscript.at(-16)?.content).toBe(workshopRequest);
    expect(workshopRequest).toHaveLength(4066);
    expect(pageTreeTranscript.at(-15)?.content).toBe(workshopReply);
    const tree = await continueOn(reissued, selected, { turnId: pageTreeTurnId });
    expect(tree.provider.args).not.toContain("resume");
    expect(tree.provider.prompt).toContain(workshopRequest);
    expect(tree.provider.prompt).toContain(workshopReply);
    expect(tree.provider.prompt).not.toContain("Archived calibration fixture");
    expect(tree.provider.prompt).toContain("Sensor B drifted after the second sweep.");
    expect(tree.provider.prompt).not.toContain("circulation fan");
    tree.provider.complete("calibration-session", "Re-run the sweep using sensor B.");
    const treeDetail = await http(`/api/chat/sessions/${tree.turnId}?${lookup(issued, "page_tree")}`);
    expect(treeDetail.body).toMatchObject({
      resume_turn_id: pageTreeTurnId,
      continuity_notice: expect.stringContaining("Continuing from the saved transcript"),
    });

    await saveDeepWorkCompanionScope(issued, "whole");
    vaultScopes.page_tree = { messages: pageTreeTranscript, activeTurn: {
      turnId: "a-page-tree-reply", assistantMessageId: "tree-a", startedAt: Date.now(), lastSeq: -1,
    } };
    expect(await restore(reissued)).toBe("whole");
    expect(await fetchCompanionSessions(other)).toMatchObject({ scopes: {} });
    expect((await fetchCompanionSessions(other)).activeScope).toBeUndefined();
    const whole = await continueOn(reissued, "whole", { turnId: wholeTurnId });
    expect(whole.provider.args).not.toContain("obsolete-whole-session");
    expect(whole.provider.prompt).toContain("The circulation fan is in zone C.");
    expect(whole.provider.prompt).not.toContain("Sensor B drifted");
    whole.provider.complete("new-whole-session", "Inspect the fan in zone C.");
    expect((await fetchCompanionSessions(vaultRootPage)).scopes.page_tree.messages.at(-1)?.content).toBe(pageTreeTranscript.at(-1)?.content);
  });

  it("automatically restores a lone active pointer and defaults an empty workspace to Whole", async () => {
    const cleared = await PUT(new Request("http://fixture.local/api/workspace/companion", {
      method: "PUT", body: JSON.stringify({ workspace: reopened, scopes: {
        whole: { messages: [{ role: "assistant", content: " " }] },
      } }),
    }));
    expect(cleared.status).toBe(200);
    vaultScopes = {};
    expect(await restore(reopened)).toBe("whole");
    vaultScopes = { page_tree: { messages: pageTreeTranscript } };
    expect(await restore(reopened)).toBe("page_tree");
    vaultScopes = { page_tree: { messages: [], activeTurn: {
      turnId: pageTreeTurnId, assistantMessageId: "pending", startedAt: 1000, lastSeq: -1,
    } } };
    expect(await restore(reopened)).toBe("page_tree");
  });

  it("bounds Deep Work fallback and keeps the non-Deep Work history window", async () => {
    const oversizedReply = "a".repeat(5000) + "Reply overflow";
    const history = [...pageTreeTranscript.slice(0, -1), { role: "assistant" as const, content: oversizedReply }];
    vaultScopes.page_tree = { messages: [...history, { role: "assistant", content: " " }] };
    const tree = await continueOn(issued, "page_tree");
    expect(tree.provider.prompt).toContain(workshopRequest);
    expect(tree.provider.prompt).toContain(`Assistant: ${"a".repeat(4096)}…`);
    expect(tree.provider.prompt).not.toContain("Reply overflow");
    tree.provider.complete("bounded-calibration-session", "Calibration results recorded.");

    const note = await http("/api/chat/send", "POST", buildAiTurnRequest({
      threadKey: `${vaultRootPage}::page_tree`, message: "Continue", history,
      providerId: "codex", pageContext: "", operatingContext: "",
    }));
    expect(note.status).toBe(200);
    launch.shift()?.();
    const provider = providers.at(-1)!;
    expect(provider.prompt).toContain(`Assistant: ${"a".repeat(400)}…`);
    expect(provider.prompt).not.toContain(workshopRequest);
    provider.complete("vault-calibration-session", "Vault note results recorded.");
  });

  it("uses only the verified provider binding after reissue and falls back if Codex rejects it", async () => {
    const tree = await continueOn(issued, "page_tree");
    tree.provider.complete("verified-calibration-session", "Use the reference sensor.");
    vaultScopes.page_tree = { messages: [...pageTreeTranscript, {
      id: "tree-bound", role: "assistant", content: "Use the reference sensor.", resumeTurnId: tree.turnId,
    }] };

    const unrelated = await http("/api/chat/send", "POST", buildAiTurnRequest({
      threadKey: `${vaultRootPage}::page_tree`, resumeTurnId: tree.turnId,
      message: "Continue", history: [], providerId: "codex", pageContext: "",
      operatingContext: deepWorkContext(other),
    }));
    expect(unrelated.status).toBe(200);
    launch.shift()?.();
    expect(providers.at(-1)!.args).not.toContain("resume");
    expect(providers.at(-1)!.prompt).not.toContain("Use the reference sensor.");
    providers.at(-1)!.complete("unrelated-session", "Unrelated result.");
    const armed = await continueOn(reopened, "page_tree", { computerAccess: true });
    expect(armed.provider.args).not.toContain("resume");
    armed.provider.complete("armed-session", "Armed result.");

    const resumed = await continueOn(reopened, "page_tree");
    expect(resumed.provider.args).toEqual(expect.arrayContaining(["resume", "verified-calibration-session"]));
    expect(resumed.provider.args.join(" ")).toContain(reopened);
    expect(resumed.provider.prompt).not.toContain("Earlier in this conversation");
    // Reattach via the stable workspace + vault-store address during the turn.
    expect((await http(`/api/chat/history?${lookup(issued, "page_tree")}`)).body.thread_active_turns)
      .toEqual([expect.objectContaining({ turn_id: resumed.turnId })]);
    expect((await http(`/api/chat/history?${lookup(other, "page_tree")}`)).body.thread_active_turns).toEqual([]);
    expect((await http(`/api/chat/history?${lookup(reopened, "whole")}`)).body.thread_active_turns).toEqual([]);

    resumed.provider.stderr.write("ERROR codex_core::session: thread verified-calibration-session not found\n");
    resumed.provider.emit("close", 1);
    const fallback = providers.at(-1)!;
    expect(fallback).not.toBe(resumed.provider);
    expect(fallback.args).not.toContain("resume");
    expect(fallback.args).toEqual(expect.arrayContaining(["--sandbox", "read-only"]));
    expect(fallback.args.join(" ")).toContain(reopened);
    expect(fallback.prompt).toContain("Use the reference sensor.");
    expect(fallback.prompt).not.toContain("Unrelated result.");
    fallback.complete("replacement-calibration-session", "Continue with the reference sensor.");
    expect((await http(`/api/chat/sessions/${resumed.turnId}?${lookup(reopened, "page_tree")}`)).body).toMatchObject({
      session: { status: "completed" },
      continuity_notice: expect.stringContaining("Continuing from the saved transcript"),
      resume_turn_id: resumed.turnId,
    });
    expect((await http(`/api/chat/sessions/${resumed.turnId}?${lookup(other, "page_tree")}`)).status).toBe(404);
  });
});
