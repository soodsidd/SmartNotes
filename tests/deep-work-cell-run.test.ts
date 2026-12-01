import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket as ServerSocket } from "ws";

import { POST as notebookPost } from "@/app/api/workspace/notebook/route";
import { __resetCellRunsForTesting, cellSourceRevision, getJupyterCellRun } from "@/server/jupyter/cell-run";
import {
  __configureCellRunWakesForTesting,
  __flushCellRunWakesForTesting,
  cancelCellRunWake,
  listCellRunWakes,
  registerCellRunWake,
  type CompanionTurnInfo,
  type CompanionWakeHost,
} from "@/server/jupyter/cell-run-wake";
import { issueWorkspaceCapability, resetWorkspaceCapabilitiesForTesting } from "@/server/jupyter/workspace-capability";
import { __resetForTesting } from "@/server/jupyter/runtime";
import { readWorkspaceCompanion, writeWorkspaceCompanion } from "@/server/jupyter/workspace-state";
import { resolveProjectWorkspace } from "@/server/jupyter/workspace-root";
import { readCompanionSessions, saveCompanionSessions } from "@/server/vault/pages";

const BASE = "/api/jupyter/proxy/project-test/";
const TOKEN = "project-token";
const KERNEL = "project-kernel";
const HOST_PAGE = "Notebook/Section/analysis.html";
const QUEUED_CODE = "raise ValueError('queued failure')";
const NOTEBOOK = {
  cells: [
    { id: "quick", cell_type: "code", source: ["print('quick')"], outputs: [], metadata: {}, execution_count: null },
    { id: "slow", cell_type: "code", source: ["train()"], outputs: [], metadata: {}, execution_count: null },
    { id: "plot", cell_type: "code", source: ["plot()"], outputs: [{ output_type: "stream", name: "stdout", text: "old\n" }], metadata: {}, execution_count: 3 },
    { id: "queued", cell_type: "code", source: [QUEUED_CODE], outputs: [], metadata: {}, execution_count: null },
  ],
  metadata: {}, nbformat: 4, nbformat_minor: 5,
};

function reply(request: any, channel: string, type: string, content: Record<string, unknown>) {
  return { channel, msg_type: type, header: { msg_type: type }, parent_header: request.header, content };
}

async function fakeJupyter() {
  const sockets = new Set<ServerSocket>();
  const executions: string[] = [];
  const finishers = new Map<string, () => void>();
  const queued: Array<() => void> = [];
  let busy = false;
  let interrupts = 0;
  const server = http.createServer((req, res) => {
    res.setHeader("Connection", "close");
    const url = new URL(req.url ?? "/", "http://x");
    if (url.searchParams.get("token") !== TOKEN) return void res.writeHead(403).end();
    if (url.pathname === `${BASE}api/status`) return void res.end("{}");
    if (url.pathname === `${BASE}api/sessions`) {
      res.setHeader("Content-Type", "application/json");
      return void res.end(JSON.stringify([{ path: "analysis.ipynb", kernel: { id: KERNEL, execution_state: busy ? "busy" : "idle" } }]));
    }
    if (url.pathname === `${BASE}api/kernels/${KERNEL}/interrupt` && req.method === "POST") {
      interrupts += 1;
      return void res.writeHead(204).end();
    }
    res.writeHead(404).end();
  });
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", "http://x");
    if (url.pathname !== `${BASE}api/kernels/${KERNEL}/channels` || url.searchParams.get("token") !== TOKEN) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      sockets.add(ws);
      ws.on("close", () => sockets.delete(ws));
      ws.on("message", (bytes) => {
        const request = JSON.parse(String(bytes));
        const source = request.content.code as string;
        executions.push(source);
        const send = (channel: string, type: string, content: Record<string, unknown>) => {
          if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(reply(request, channel, type, content)));
        };
        const finish = () => {
          if (source === "plot()") {
            send("iopub", "display_data", { data: { "image/png": "iVBORw0KGgo=", "text/plain": "<Figure>" }, metadata: { "image/png": { width: 4 } } });
          }
          if (source === QUEUED_CODE) {
            const error = { ename: "ValueError", evalue: "queued failure", traceback: ["ValueError: queued failure"] };
            send("iopub", "error", error);
            send("shell", "execute_reply", { ...error, status: "error", execution_count: 2 });
          } else {
            send("iopub", "stream", { name: "stdout", text: `${source} done\n` });
            send("shell", "execute_reply", { status: "ok", execution_count: 1 });
          }
          send("iopub", "status", { execution_state: "idle" });
          busy = false;
          queued.shift()?.();
        };
        const start = () => {
          busy = true;
          send("iopub", "status", { execution_state: "busy" });
          if (source === "train()" || source === QUEUED_CODE) finishers.set(source, finish);
          else finish();
        };
        if (busy) queued.push(start);
        else start();
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    executions,
    finishers,
    get interrupts() { return interrupts; },
    async close() {
      for (const socket of sockets) socket.terminate();
      wss.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

async function waitFor<T>(probe: () => Promise<T | null | undefined | false>, timeout = 5_000): Promise<T> {
  const until = Date.now() + timeout;
  for (;;) {
    const result = await probe();
    if (result) return result;
    if (Date.now() > until) throw new Error("timed out waiting for cell wake");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe("SN-378 Deep Work notebook execution", () => {
  let root: string;
  let state: string;
  let capability: string;
  let source: CompanionTurnInfo;
  let fake: Awaited<ReturnType<typeof fakeJupyter>>;
  let host: CompanionWakeHost & { started: Array<Parameters<CompanionWakeHost["startHostTurn"]>[0]> };
  let emitted: Array<{ event: string; data: any }>;
  const previousEnv = { ...process.env };

  async function post(pathname: string, cellId = "quick", extra: Record<string, unknown> = {}) {
    const response = await notebookPost(new Request("http://localhost/api/workspace/notebook", {
      method: "POST",
      body: JSON.stringify({ workspace: capability, path: pathname, operation: "cell_run", cellId, turnId: source.turnId, awaitSeconds: 1, ...extra }),
    }));
    return { status: response.status, body: await response.json() as any };
  }

  beforeEach(async () => {
    resetWorkspaceCapabilitiesForTesting();
    __resetForTesting();
    __resetCellRunsForTesting();
    root = await fs.mkdtemp(path.join(os.tmpdir(), "sn378-project-"));
    state = await fs.mkdtemp(path.join(os.tmpdir(), "sn378-state-"));
    process.env.SMART_NOTES_STATE_DIR = state;
    // Plot outputs are written under the vault; keep them out of the real one.
    process.env.SMART_NOTES_VAULT = state;
    await fs.writeFile(path.join(root, "analysis.ipynb"), JSON.stringify(NOTEBOOK), "utf8");
    await fs.writeFile(path.join(root, "plain.py"), "print('plain')", "utf8");
    const request = { rootPath: root, requestedAccess: "editable" as const, branch: "av/sn-378" };
    const resolved = await resolveProjectWorkspace(request);
    capability = issueWorkspaceCapability(request, resolved).capability;
    fake = await fakeJupyter();
    const registry = (globalThis as Record<string, unknown>).__smartNotesJupyterSessions__ as Map<string, unknown>;
    registry.set(resolved.key, {
      key: resolved.key, kind: "project", pagePath: root, folder: root,
      proxyBasePath: BASE, token: TOKEN, baseUrl: fake.baseUrl,
      status: "ready", frameOrigins: [], startedAt: new Date().toISOString(),
    });
    source = {
      turnId: crypto.randomUUID(), status: "running", threadKey: `${capability}::whole`, workspaceCapability: capability, provider: "codex", model: "test",
      appContext: `Smart Notes Deep Work operating context:\n- workspaceCapability: ${capability}\n- Active repository-relative file: analysis.ipynb\n- Deep Work notebook run: enabled.\n- companionTurnId: PLACEHOLDER\n\nHost-side Deep Work connection (server-authoritative):`,
      pageContext: "notebook context",
    };
    source.appContext = source.appContext.replace("PLACEHOLDER", source.turnId);
    const turns = new Map([[source.turnId, source]]);
    const started: Array<Parameters<CompanionWakeHost["startHostTurn"]>[0]> = [];
    host = {
      started,
      getTurn: (id) => turns.get(id) ?? null,
      listRunningTurns: () => [...turns.values()].filter((turn) => turn.status === "running"),
      isThreadBusy: (key) => [...turns.values()].some((turn) => turn.threadKey === key && turn.status === "running"),
      async startHostTurn(input) {
        started.push(input);
        return { ok: true, turnId: input.turnId };
      },
    };
    (globalThis as Record<string, unknown>)._smartNotesCompanionHost = host;
    emitted = [];
    (globalThis as Record<string, unknown>)._smartNotesIo = { emit: (event: string, data: unknown) => emitted.push({ event, data }) };
    __configureCellRunWakesForTesting({ host, pollMs: 10, graceMs: 0, maxIdleWaitMs: 5_000 });
  });

  afterEach(async () => {
    await __flushCellRunWakesForTesting();
    __configureCellRunWakesForTesting(null);
    __resetCellRunsForTesting();
    __resetForTesting();
    resetWorkspaceCapabilitiesForTesting();
    delete (globalThis as Record<string, unknown>)._smartNotesCompanionHost;
    delete (globalThis as Record<string, unknown>)._smartNotesIo;
    await fake.close();
    process.env = { ...previousEnv };
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(state, { recursive: true, force: true });
  });

  it("routes bounded progress to the active notebook and saves the finished output", async () => {
    const before = await fs.readFile(path.join(root, "analysis.ipynb"), "utf8");
    const result = await post("analysis.ipynb");
    expect(result.status).toBe(200);
    expect(result.body.result.run).toMatchObject({ status: "completed", stillRunning: false, stdout: { text: "print('quick') done\n" }, persistence: { status: "saved" } });
    // The returned revision is the file's real revision, so Companion can chain its next cell edit.
    expect(result.body.result.run.persistence.revision).toBe(`sha256:${crypto.createHash("sha256").update(await fs.readFile(path.join(root, "analysis.ipynb"))).digest("hex")}`);
    expect(result.body.result.handoff).toBeUndefined();
    expect(fake.executions).toEqual(["print('quick')"]);
    const saved = JSON.parse(await fs.readFile(path.join(root, "analysis.ipynb"), "utf8"));
    expect(saved.cells[0]).toMatchObject({ execution_count: 1, outputs: [{ output_type: "stream", name: "stdout", text: "print('quick') done\n" }] });
    expect(saved.cells[1]).toEqual(NOTEBOOK.cells[1]);
    expect(await fs.readFile(path.join(root, "analysis.ipynb"), "utf8")).not.toBe(before);
    const updates = emitted.filter((entry) => entry.event === "workspace_cell_run_updated").map((entry) => entry.data);
    expect(updates).toEqual(expect.arrayContaining([
      expect.objectContaining({ rootPath: root, path: "analysis.ipynb", run: expect.objectContaining({ status: "queued" }) }),
      expect.objectContaining({ rootPath: root, path: "analysis.ipynb", run: expect.objectContaining({ persistence: expect.objectContaining({ status: "saved" }) }) }),
    ]));
    expect(JSON.stringify(updates)).not.toContain("dwc_");
    expect(updates[0].run.cell).toMatchObject({ cellId: "quick", sourceRevision: cellSourceRevision("print('quick')") });
    // The save is tagged so the open Lab view reconciles it through the run, not the generic external-write path.
    const sourceUpdates = emitted.filter((entry) => entry.event === "workspace_source_updated").map((entry) => entry.data);
    expect(sourceUpdates).toEqual([expect.objectContaining({ rootPath: root, path: "analysis.ipynb", cellRunId: result.body.result.run.runId })]);
    expect(result.body.result.hint).toContain("saved into the notebook cell");
  });

  it("saves rich display outputs natively rather than as text placeholders", async () => {
    const result = await post("analysis.ipynb", "plot");
    expect(result.body.result.run.persistence).toEqual({ status: "saved", revision: expect.stringMatching(/^sha256:/) });
    const images = result.body.result.run.images;
    expect(images).toEqual([expect.objectContaining({ index: 0, mimeType: "image/png" })]);
    expect(images[0].resolvedDiskPath.startsWith(state)).toBe(true);
    const saved = JSON.parse(await fs.readFile(path.join(root, "analysis.ipynb"), "utf8"));
    expect(saved.cells[2].execution_count).toBe(1);
    expect(saved.cells[2].outputs).toEqual([
      { output_type: "display_data", data: { "image/png": "iVBORw0KGgo=", "text/plain": "<Figure>" }, metadata: { "image/png": { width: 4 } } },
      { output_type: "stream", name: "stdout", text: "plot() done\n" },
    ]);
  });

  it("keeps non-notebook turns and other project paths fenced", async () => {
    source.appContext = source.appContext.replace("- Deep Work notebook run: enabled.", "- Notebook run unavailable.");
    expect((await post("analysis.ipynb")).body.code).toBe("WORKSPACE_NOTEBOOK_RUN_UNAVAILABLE");
    source.appContext += "\n- Deep Work notebook run: enabled.";
    expect((await post("plain.py")).body.code).toBe("WORKSPACE_NOTEBOOK_RUN_UNAVAILABLE");
    expect(fake.executions).toHaveLength(0);
  });

  it("runs a workspace notebook that is not the focused file", async () => {
    source.appContext = source.appContext.replace("- Active repository-relative file: analysis.ipynb", "- Active repository-relative file: (none reported)");
    const result = await post("analysis.ipynb");
    expect(result.status).toBe(200);
    expect(fake.executions).toHaveLength(1);
  });

  it("runs from a page-bound Deep Work chat while rejecting a different capability", async () => {
    source.threadKey = "AI/Robotic Arm/le-robot.html::page_tree";
    const allowed = await post("analysis.ipynb");
    expect(allowed.status).toBe(200);
    expect(fake.executions).toEqual(["print('quick')"]);

    source.workspaceCapability = `dwc_${"x".repeat(43)}`;
    const denied = await post("analysis.ipynb");
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe("WORKSPACE_NOTEBOOK_RUN_UNAVAILABLE");
    expect(fake.executions).toHaveLength(1);
  });

  it("parks both a running and queued cell on a page-bound Deep Work thread and delivers each once", async () => {
    source.threadKey = `${HOST_PAGE}::page_tree`;
    await fs.mkdir(path.dirname(path.join(state, HOST_PAGE)), { recursive: true });
    await fs.writeFile(path.join(state, HOST_PAGE), "---\ntitle: Analysis\n---\n", "utf8");
    await saveCompanionSessions(HOST_PAGE, {
      page_tree: { messages: [{ id: "u1", role: "user", content: "Run both cells" }] },
    });
    const running = (await post("analysis.ipynb", "slow")).body.result;
    const queued = (await post("analysis.ipynb", "queued")).body.result;
    expect(running.run.status).toBe("running");
    expect(queued.run.status).toBe("queued");
    expect(running.wake).toMatchObject({ status: "pending" });
    expect(queued.wake).toMatchObject({ status: "pending" });
    expect((await listCellRunWakes()).map(({ storePath, scopeKey }) => ({ storePath, scopeKey })))
      .toEqual(Array(2).fill({ storePath: HOST_PAGE, scopeKey: "page_tree" }));
    expect((await listCellRunWakes()).map(({ runStatus }) => runStatus)).toEqual(["running", "queued"]);
    expect((await post("analysis.ipynb", "queued")).body.code).toBe("JUPYTER_RUN_IN_PROGRESS");

    const wakeInput = {
      handoff: queued.handoff, runStartedAt: queued.run.startedAt, turnId: source.turnId, workspaceCapability: capability,
    };
    source.workspaceCapability = null;
    // Even matching prompt text and an existing run/wake confer no authority.
    await expect(registerCellRunWake(wakeInput)).resolves.toMatchObject({ wake: null });
    source.workspaceCapability = capability;
    await expect(registerCellRunWake(wakeInput)).resolves.toMatchObject({ wake: { wakeId: queued.wake.wakeId } });

    fake.finishers.get("train()")!();
    await waitFor(async () => emitted.some(({ event, data }) =>
      event === "companion_cell_wake" && data.wakeId === queued.wake.wakeId && data.runStatus === "running"
    ));
    fake.finishers.get(QUEUED_CODE)!();
    await waitFor(async () => (await listCellRunWakes()).every((wake) => wake.status === "resuming"));
    expect(host.started).toHaveLength(0);
    let resumeBusy = false;
    const isThreadBusy = host.isThreadBusy;
    jest.spyOn(host, "isThreadBusy").mockImplementation((key) => resumeBusy || isThreadBusy(key));
    const startHostTurn = host.startHostTurn;
    jest.spyOn(host, "startHostTurn").mockImplementation(async (input) => {
      resumeBusy = true;
      return startHostTurn(input);
    });
    source.status = "completed";
    await waitFor(async () => (await listCellRunWakes()).some((wake) => wake.status === "resumed"));
    expect(host.started).toHaveLength(1);
    resumeBusy = false;
    await waitFor(async () => (await listCellRunWakes()).every((wake) => wake.status === "resumed"));
    expect(fake.executions).toEqual(["train()", QUEUED_CODE]);
    expect(host.started.map(({ threadKey }) => threadKey)).toEqual([source.threadKey, source.threadKey]);
    for (const [result, output] of [[running, "train() done"], [queued, "ValueError: queued failure"]]) {
      const delivered = host.started.filter(({ message }) => message.includes(result.run.runId));
      expect(delivered).toHaveLength(1);
      expect(delivered[0].message).toContain(output);
    }
    const session = (await readCompanionSessions(HOST_PAGE)).scopes.page_tree as { messages: Array<{ id: string }> };
    expect(session.messages.filter(({ id }) => id.startsWith("wake-user-"))).toHaveLength(2);
    expect((await readWorkspaceCompanion({ rootPath: root, requestedAccess: "editable" })).scopes).toEqual({});
  });

  it("rejects cell execution from a read-only Deep Work capability", async () => {
    const request = { rootPath: root, requestedAccess: "read-only" as const, branch: "av/sn-378" };
    capability = issueWorkspaceCapability(request, await resolveProjectWorkspace(request)).capability;
    source.threadKey = `${capability}::whole`;
    source.workspaceCapability = capability;
    source.appContext = `Smart Notes Deep Work operating context:\n- workspaceCapability: ${capability}\n- Active repository-relative file: analysis.ipynb\n- Deep Work notebook run: enabled.\n- companionTurnId: ${source.turnId}`;
    const result = await post("analysis.ipynb");
    expect(result.status).toBe(403);
    expect(result.body.code).toBe("WORKSPACE_READ_ONLY");
    expect(fake.executions).toHaveLength(0);
  });

  it("parks a durable wake on the Deep Work thread and resumes it with outputs and note", async () => {
    await writeWorkspaceCompanion({ rootPath: root, requestedAccess: "editable", branch: "av/sn-378" }, {
      whole: { messages: [{ id: "u1", role: "user", content: "Run the model" }] },
    });
    const result = await post("analysis.ipynb", "slow", { note: "summarize the model" });
    expect(result.body.result.run.stillRunning).toBe(true);
    expect(result.body.result.handoff.runId).toMatch(/^run-/);
    expect(result.body.result.wake).toMatchObject({ status: "pending", wakeId: expect.stringMatching(/^wake-/) });
    expect((await listCellRunWakes())[0]).toMatchObject({ storePath: capability, threadKey: `${capability}::whole` });
    fake.finishers.get("train()")!();
    source.status = "completed";
    await waitFor(async () => (await listCellRunWakes()).find((wake) => wake.status === "resumed"));
    expect(host.started).toHaveLength(1);
    expect(host.started[0]).toMatchObject({ threadKey: `${capability}::whole`, provider: "codex" });
    expect(host.started[0].message).toContain("train() done");
    expect(host.started[0].message).toContain("summarize the model");
    expect(host.started[0].message).toContain("Run outputs were saved to the notebook.");
    const sessions = await readWorkspaceCompanion({ rootPath: root, requestedAccess: "editable", branch: "av/sn-378" });
    expect((sessions.scopes.whole as any).activeTurn.turnId).toBe(host.started[0].turnId);
    expect((await fs.readFile(path.join(root, "analysis.ipynb"), "utf8"))).toContain("train() done");
    expect(fake.executions).toEqual(["train()"]);
  });

  it("saves into the executed cell across autosave and an unrelated owner edit", async () => {
    const pending = await post("analysis.ipynb", "slow");
    const runId = pending.body.result.run.runId;
    // JupyterLab autosave wrote the live (partial) run output with no execution
    // count yet, re-indented the file, and the owner edited another cell.
    const autosaved = {
      ...NOTEBOOK,
      cells: [
        { ...NOTEBOOK.cells[0], source: ["owner edit"] },
        { ...NOTEBOOK.cells[1], outputs: [{ output_type: "stream", name: "stdout", text: "epoch 1\n" }] },
        NOTEBOOK.cells[2],
      ],
    };
    await fs.writeFile(path.join(root, "analysis.ipynb"), JSON.stringify(autosaved, null, 1), "utf8");
    fake.finishers.get("train()")!();
    source.status = "completed";
    await waitFor(async () => getJupyterCellRun(runId)?.persistence?.status === "saved" ? true : null);
    const text = await fs.readFile(path.join(root, "analysis.ipynb"), "utf8");
    const saved = JSON.parse(text);
    expect(saved.cells[0]).toEqual(autosaved.cells[0]);
    expect(saved.cells[1]).toMatchObject({ execution_count: 1, outputs: [{ output_type: "stream", name: "stdout", text: "train() done\n" }] });
    expect(saved.cells[2]).toEqual(NOTEBOOK.cells[2]);
    expect(text.startsWith('{\n "cells"')).toBe(true);
    expect(fake.executions).toEqual(["train()"]);
  });

  it("refuses to save over outputs from another run of the same cell", async () => {
    const pending = await post("analysis.ipynb", "slow");
    const runId = pending.body.result.run.runId;
    const changed = { ...NOTEBOOK, cells: [NOTEBOOK.cells[0], { ...NOTEBOOK.cells[1], execution_count: 9, outputs: [{ output_type: "stream", name: "stdout", text: "owner run\n" }] }, NOTEBOOK.cells[2]] };
    await fs.writeFile(path.join(root, "analysis.ipynb"), JSON.stringify(changed), "utf8");
    fake.finishers.get("train()")!();
    source.status = "completed";
    await waitFor(async () => getJupyterCellRun(runId)?.persistence?.status === "conflict" ? true : null);
    expect(getJupyterCellRun(runId)?.persistence?.message).toContain("changed by another run");
    expect(JSON.parse(await fs.readFile(path.join(root, "analysis.ipynb"), "utf8"))).toEqual(changed);
    expect(fake.executions).toEqual(["train()"]);
  });

  it("keeps an owner edit to the running cell intact and reports the unsaved output in Companion", async () => {
    const pending = await post("analysis.ipynb", "slow");
    const runId = pending.body.result.run.runId;
    const changed = { ...NOTEBOOK, cells: [NOTEBOOK.cells[0], { ...NOTEBOOK.cells[1], source: ["owner edit"] }, NOTEBOOK.cells[2]] };
    await fs.writeFile(path.join(root, "analysis.ipynb"), JSON.stringify(changed), "utf8");
    fake.finishers.get("train()")!();
    source.status = "completed";
    await waitFor(async () => getJupyterCellRun(runId)?.persistence?.status === "conflict" ? true : null);
    expect(getJupyterCellRun(runId)).toMatchObject({ persistence: { status: "conflict", message: expect.stringContaining("source was edited") }, stdout: { text: "train() done\n" } });
    const conflictUpdate = emitted.filter((entry) => entry.event === "workspace_cell_run_updated").map((entry) => entry.data).pop();
    expect(conflictUpdate.run.persistence.status).toBe("conflict");
    expect(emitted.filter((entry) => entry.event === "workspace_source_updated")).toHaveLength(0);
    expect(JSON.parse(await fs.readFile(path.join(root, "analysis.ipynb"), "utf8"))).toEqual(changed);
    expect(fake.executions).toEqual(["train()"]);
  });

  it("cancels a detached Deep Work wake without resuming its thread", async () => {
    await post("analysis.ipynb", "slow");
    const [wake] = await listCellRunWakes();
    expect((await cancelCellRunWake(wake.wakeId, { interrupt: true })).status).toBe("cancelled");
    expect(fake.interrupts).toBe(1);
    fake.finishers.get("train()")!();
    source.status = "completed";
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(host.started).toHaveLength(0);
  });

  it("times out a slow Deep Work cell and resumes with a do-not-rerun warning", async () => {
    process.env.SMART_NOTES_JUPYTER_WAKE_TIMEOUT_MS = "1000";
    const result = await post("analysis.ipynb", "slow");
    expect(result.body.result.wake?.status).toBe("pending");
    source.status = "completed";
    const wake = await waitFor(async () => (await listCellRunWakes()).find((entry) => entry.status === "resumed"));
    expect(wake.outcome).toBe("timed_out");
    expect(host.started[0].message).toContain("may still be executing");
    expect(fake.executions).toEqual(["train()"]);
  });
});
