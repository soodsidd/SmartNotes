// SN-432: Companion page_reveal. Target parsing and block resolution, the
// open-then-scroll sequencing, server-side validation, the socket channel,
// (bridge coverage: sn-432-companion-reveal-bridge.test.ts).

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  collectCompanionRevealBlocks,
  companionRevealResultFromFollow,
  parseCompanionRevealRequest,
  parseCompanionRevealTarget,
  resolveCompanionRevealBlock,
  runCompanionReveal,
  type CompanionRevealDeps,
  type CompanionRevealRequest,
} from "@/lib/companion-reveal";
import { revealCompanionTarget, type CompanionRevealChannel } from "@/server/vault/companion-reveal";
import { getVaultToolDefinition, formatVaultToolsPrompt } from "@/server/vault/agent-tools";
import { invalidateVaultTreeCacheForTesting } from "@/server/vault/pages";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createCompanionAppChannel } = require("../server/companion-app-channel.js");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DEFAULT_SYSTEM_PROMPT } = require("../server/agent-settings.js");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { ALLOWED_TOOLS: BRIDGE_ALLOWED_TOOLS } = require("../server/companion-log-form-bridge.js");

const BLOCKS = [
  { index: 0, type: "heading", text: "Results appendix" },
  { index: 1, type: "paragraph", text: "Intro text about the  experiment." },
  { index: 2, type: "heading", text: "Results" },
  { index: 3, type: "paragraph", text: "We measured the loss." },
  { index: 4, type: "heading", text: "Results" },
];

describe("SN-432 reveal targets", () => {
  it("requires exactly one block locator and a cell id or index", () => {
    expect(parseCompanionRevealTarget({ kind: "block", heading: " Results " })).toEqual({ kind: "block", heading: "Results" });
    expect(parseCompanionRevealTarget({ kind: "block", blockIndex: 3, occurrence: 2 })).toEqual({ kind: "block", blockIndex: 3, occurrence: 2 });
    expect(parseCompanionRevealTarget({ kind: "block" })).toMatch(/exactly one/);
    expect(parseCompanionRevealTarget({ kind: "block", heading: "a", text: "b" })).toMatch(/exactly one/);
    expect(parseCompanionRevealTarget({ kind: "block", blockIndex: -1 })).toMatch(/non-negative/);
    expect(parseCompanionRevealTarget({ kind: "block", text: "x".repeat(501) })).toMatch(/at most/);
    expect(parseCompanionRevealTarget({ kind: "cell", cellId: "c1" })).toEqual({ kind: "cell", cellId: "c1", cellIndex: null });
    expect(parseCompanionRevealTarget({ kind: "cell" })).toMatch(/cellId or cellIndex/);
    expect(parseCompanionRevealTarget({ kind: "other" })).toMatch(/block or cell/);
    expect(parseCompanionRevealRequest({ requestId: "r1", path: "a.html", target: { kind: "cell", cellIndex: 0 }, timeoutMs: 999_999 }))
      .toMatchObject({ requestId: "r1", timeoutMs: 60_000 });
    expect(parseCompanionRevealRequest({ requestId: "r1", path: "a.html", target: { kind: "block" } })).toBeNull();
  });

  it("prefers an exact heading, honours occurrence, and matches text or index", () => {
    expect(resolveCompanionRevealBlock(BLOCKS, { kind: "block", heading: "results" })).toMatchObject({ ok: true, block: { index: 2 } });
    expect(resolveCompanionRevealBlock(BLOCKS, { kind: "block", heading: "## Results", occurrence: 2 })).toMatchObject({ ok: true, block: { index: 4 } });
    expect(resolveCompanionRevealBlock(BLOCKS, { kind: "block", heading: "appendix" })).toMatchObject({ ok: true, block: { index: 0 } });
    expect(resolveCompanionRevealBlock(BLOCKS, { kind: "block", text: "about the experiment" })).toMatchObject({ ok: true, block: { index: 1 } });
    expect(resolveCompanionRevealBlock(BLOCKS, { kind: "block", blockIndex: 3 })).toMatchObject({ ok: true, block: { index: 3 } });
  });

  it("reports missing blocks instead of guessing", () => {
    expect(resolveCompanionRevealBlock(BLOCKS, { kind: "block", heading: "Methods" })).toMatchObject({ ok: false, code: "BLOCK_NOT_FOUND" });
    // Body text never satisfies a heading target.
    expect(resolveCompanionRevealBlock(BLOCKS, { kind: "block", heading: "We measured" })).toMatchObject({ ok: false });
    expect(resolveCompanionRevealBlock(BLOCKS, { kind: "block", heading: "Results", occurrence: 3 }))
      .toMatchObject({ ok: false, error: expect.stringContaining("Only 2 blocks") });
    expect(resolveCompanionRevealBlock(BLOCKS, { kind: "block", blockIndex: 9 })).toMatchObject({ ok: false, error: expect.stringContaining("out of range") });
  });

  it("collects top-level blocks with positions and skips the page TOC", () => {
    const children = [
      { type: { name: "pageToc" }, textContent: "Results", nodeSize: 1 },
      { type: { name: "heading" }, textContent: "Results", nodeSize: 9 },
      { type: { name: "paragraph" }, textContent: "Body", nodeSize: 6 },
    ];
    const blocks = collectCompanionRevealBlocks({ childCount: 3, child: (i) => children[i] }, new Set(["pageToc"]));
    expect(blocks).toEqual([
      { index: 0, type: "heading", text: "Results", pos: 1 },
      { index: 1, type: "paragraph", text: "Body", pos: 10 },
    ]);
  });
});

describe("SN-432 open-then-scroll sequencing", () => {
  const blockRequest: CompanionRevealRequest = { requestId: "r1", path: "N/S/long.html", target: { kind: "block", heading: "Results" }, timeoutMs: 1000 };
  const cellRequest: CompanionRevealRequest = { requestId: "r2", path: "N/S/nb.html", target: { kind: "cell", cellId: "c3", cellIndex: 3 }, timeoutMs: 1000 };

  function deps(overrides: Partial<CompanionRevealDeps> & { active?: string | null } = {}) {
    let active: string | null = overrides.active === undefined ? "N/S/other.html" : overrides.active;
    const calls: string[] = [];
    const base: CompanionRevealDeps = {
      activePath: () => active,
      ownerTyping: () => false,
      openPage: (pagePath) => { calls.push(`open:${pagePath}`); active = pagePath; },
      waitFor: async (ready) => ready(),
      editorReady: () => true,
      revealBlock: (target, options) => {
        calls.push(`block:${options.focus}`);
        return { ok: true, path: "", opened: false, focused: options.focus, block: { index: 2, type: "heading", text: "Results" } };
      },
      revealCell: async (cellPath, target) => {
        calls.push(`cell:${cellPath}:${target.cellId}`);
        return { ok: true, path: cellPath, opened: false, focused: true, cell: { index: 3, id: "c3" } };
      },
      now: () => 0,
    };
    return { deps: { ...base, ...overrides }, calls };
  }

  it("scrolls an already-open page without navigating", async () => {
    const { deps: d, calls } = deps({ active: "N/S/long.html" });
    await expect(runCompanionReveal(blockRequest, d)).resolves.toMatchObject({ ok: true, opened: false, focused: true });
    expect(calls).toEqual(["block:true"]);
  });

  it("opens an inactive page first, waits, then reveals", async () => {
    const { deps: d, calls } = deps();
    await expect(runCompanionReveal(blockRequest, d)).resolves.toMatchObject({ ok: true, opened: true });
    expect(calls).toEqual(["open:N/S/long.html", "block:true"]);
  });

  it("opens a notebook that was not open, then reveals the cell in its frame", async () => {
    const { deps: d, calls } = deps();
    await expect(runCompanionReveal(cellRequest, d)).resolves.toMatchObject({ ok: true, opened: true, cell: { id: "c3" } });
    expect(calls).toEqual(["open:N/S/nb.html", "cell:N/S/nb.html:c3"]);
  });

  it("reveals a cell in an already-open notebook without navigating", async () => {
    const { deps: d, calls } = deps({ active: "N/S/nb.html" });
    await expect(runCompanionReveal(cellRequest, d)).resolves.toMatchObject({ ok: true, opened: false });
    expect(calls).toEqual(["cell:N/S/nb.html:c3"]);
  });

  it("refuses while the owner is typing, before moving anything", async () => {
    const { deps: d, calls } = deps({ ownerTyping: () => true });
    await expect(runCompanionReveal(blockRequest, d)).resolves.toMatchObject({ ok: false, code: "OWNER_TYPING" });
    expect(calls).toEqual([]);
  });

  it("times out clearly when the page or editor never arrives", async () => {
    const stuck = deps({ openPage: () => undefined, waitFor: async () => false });
    await expect(runCompanionReveal(blockRequest, stuck.deps)).resolves.toMatchObject({ ok: false, code: "PAGE_OPEN_TIMEOUT" });
    const noEditor = deps({ active: "N/S/long.html", waitFor: async () => false });
    await expect(runCompanionReveal(blockRequest, noEditor.deps)).resolves.toMatchObject({ ok: false, code: "EDITOR_TIMEOUT" });
    expect(noEditor.calls).toEqual([]);
  });

  it("passes block and cell errors through unchanged", async () => {
    const missingBlock = deps({ active: "N/S/long.html", revealBlock: () => ({ ok: false, code: "BLOCK_NOT_FOUND", error: "none" }) });
    await expect(runCompanionReveal(blockRequest, missingBlock.deps)).resolves.toEqual({ ok: false, code: "BLOCK_NOT_FOUND", error: "none" });
    const frameTimeout = deps({ active: "N/S/nb.html", revealCell: async () => ({ ok: false, code: "JUPYTER_TIMEOUT", error: "late" }) });
    await expect(runCompanionReveal(cellRequest, frameTimeout.deps)).resolves.toMatchObject({ ok: false, code: "JUPYTER_TIMEOUT" });
  });

  it("maps a bridge follow-result onto a reveal outcome", () => {
    const target = { kind: "cell" as const, cellId: "c3", cellIndex: 3 };
    expect(companionRevealResultFromFollow("nb.html", target, { reason: null, cellFound: true, focus: { activeCellIndex: 3, activeCellId: "c3" } }))
      .toMatchObject({ ok: true, cell: { index: 3, id: "c3" } });
    expect(companionRevealResultFromFollow("nb.html", target, { reason: null, cellFound: false })).toMatchObject({ ok: false, code: "CELL_NOT_FOUND" });
    expect(companionRevealResultFromFollow("nb.html", target, { reason: "unsaved edits", blocked: true })).toMatchObject({ ok: false, code: "JUPYTER_BLOCKED" });
    expect(companionRevealResultFromFollow("nb.html", target, { reason: "typing", blocked: true, code: "OWNER_TYPING" }))
      .toMatchObject({ ok: false, code: "OWNER_TYPING" });
  });
});

describe("SN-432 reveal channel", () => {
  it("settles on the first visible client's outcome, ignoring hidden-tab declines", async () => {
    const emitted: Array<{ event: string; data: { requestId: string } }> = [];
    const channel = createCompanionAppChannel({ io: { emit: (event: string, data: { requestId: string }) => emitted.push({ event, data }) } });
    const pending = channel.reveal({ path: "a.html", target: { kind: "cell", cellId: null, cellIndex: 0 } });
    const { requestId } = emitted[0].data;
    expect(emitted[0].event).toBe("companion_reveal");
    channel.revealResult({ requestId, declined: true });
    channel.revealResult({ requestId, result: { ok: true, path: "a.html", opened: false, focused: true } });
    await expect(pending).resolves.toMatchObject({ ok: true });
  });

  it("distinguishes no visible window from a plain timeout", async () => {
    const emitted: Array<{ data: { requestId: string } }> = [];
    const channel = createCompanionAppChannel({ io: { emit: (_event: string, data: { requestId: string }) => emitted.push({ data }) } });
    const hidden = channel.reveal({ path: "a.html", target: {}, timeoutMs: 20 });
    channel.revealResult({ requestId: emitted[0].data.requestId, declined: true });
    await expect(hidden).resolves.toMatchObject({ ok: false, code: "NO_VISIBLE_VIEW" });
    await expect(channel.reveal({ path: "a.html", target: {}, timeoutMs: 20 })).resolves.toMatchObject({ ok: false, code: "REVEAL_TIMEOUT" });
    await expect(createCompanionAppChannel({}).reveal({ path: "a.html" })).resolves.toMatchObject({ code: "CHANNEL_UNAVAILABLE" });
  });

  it("waits for the matching workspace when another visible window declines", async () => {
    let requestId = "";
    const emit = jest.fn((_event, data) => { requestId = data.requestId; });
    const channel = createCompanionAppChannel({ io: { emit, sockets: { sockets: new Map([["first", {}], ["second", {}]]) } } });
    const path = "workshop/analysis.ipynb";
    const workspaceRoot = "C:/Projects/Workshop";
    const target = { kind: "cell", cellId: "intro", cellIndex: 0 };
    const pending = channel.reveal({ path, workspaceRoot, target });
    expect(emit).toHaveBeenCalledWith("companion_reveal", expect.objectContaining({ path, workspaceRoot, target }));
    channel.revealResult({ requestId, declined: true, reason: "WORKSPACE_NOT_OPEN" });
    channel.revealResult({ requestId, result: { ok: true, path, opened: true, focused: true } });
    await expect(pending).resolves.toMatchObject({ ok: true, opened: true });

    const noWorkspace = channel.reveal({ path, workspaceRoot, target });
    channel.revealResult({ requestId, declined: true, reason: "WORKSPACE_NOT_OPEN" });
    channel.revealResult({ requestId, declined: true });
    await expect(noWorkspace).resolves.toMatchObject({ ok: false, code: "WORKSPACE_NOT_OPEN" });
  });
});

describe("SN-432 page_reveal server validation", () => {
  let vaultRoot = "";
  const previousVault = process.env.SMART_NOTES_VAULT;

  beforeAll(async () => {
    vaultRoot = await fs.mkdtemp(path.join(os.tmpdir(), "smart-notes-reveal-"));
    process.env.SMART_NOTES_VAULT = vaultRoot;
    invalidateVaultTreeCacheForTesting();
    const section = path.join(vaultRoot, "Notebook", "Section");
    await fs.mkdir(path.join(section, "nb.jupyter"), { recursive: true });
    await fs.writeFile(path.join(section, "long.html"), "---\ntitle: Long\n---\n<h2>Results</h2><p>Body</p>\n", "utf8");
    await fs.writeFile(path.join(section, "nb.html"), "---\ntitle: NB\nnote_type: jupyter\n---\n", "utf8");
    await fs.writeFile(path.join(section, "log.html"), "---\ntitle: Log\nnote_type: log\n---\n", "utf8");
    await fs.writeFile(path.join(section, "nb.jupyter", "notebook.ipynb"), JSON.stringify({
      cells: [
        { id: "first", cell_type: "markdown", metadata: {}, source: ["# A"] },
        { id: "second", cell_type: "code", metadata: {}, source: ["1"], outputs: [], execution_count: null },
      ],
      metadata: {}, nbformat: 4, nbformat_minor: 5,
    }), "utf8");
  });

  afterAll(async () => {
    if (previousVault) process.env.SMART_NOTES_VAULT = previousVault;
    else delete process.env.SMART_NOTES_VAULT;
    invalidateVaultTreeCacheForTesting();
    await fs.rm(vaultRoot, { recursive: true, force: true });
  });

  const okChannel = (): CompanionRevealChannel & { reveal: jest.Mock } => ({
    reveal: jest.fn(async ({ path: revealPath }) => ({ ok: true as const, path: revealPath, opened: true, focused: true })),
  });

  it("resolves a cell by id to its index before asking the browser", async () => {
    const channel = okChannel();
    const result = await revealCompanionTarget({ path: "Notebook/Section/nb.html", cellId: "second" }, { channel });
    expect(channel.reveal).toHaveBeenCalledWith({ path: "Notebook/Section/nb.html", target: { kind: "cell", cellId: "second", cellIndex: 1 } });
    expect(result).toMatchObject({ ok: true, opened: true, cellCount: 2, hint: expect.stringContaining("Opened") });
  });

  it("forwards a heading target for a rich-text page", async () => {
    const channel = okChannel();
    await revealCompanionTarget({ path: "Notebook/Section/long", heading: "Results", timeoutSeconds: 5 }, { channel });
    expect(channel.reveal).toHaveBeenCalledWith({ path: "Notebook/Section/long.html", target: { kind: "block", heading: "Results" }, timeoutMs: 5000 });
  });

  it("errors for a missing page, cell, malformed target, or unsupported page without contacting the browser", async () => {
    const channel = okChannel();
    await expect(revealCompanionTarget({ path: "Notebook/Section/missing.html", heading: "x" }, { channel })).rejects.toMatchObject({ code: "PAGE_NOT_FOUND" });
    await expect(revealCompanionTarget({ path: "Notebook/Section/nb.html", cellId: "nope" }, { channel })).rejects.toMatchObject({ code: "CELL_NOT_FOUND" });
    await expect(revealCompanionTarget({ path: "Notebook/Section/nb.html", cellIndex: 5 }, { channel })).rejects.toMatchObject({ code: "CELL_NOT_FOUND" });
    await expect(revealCompanionTarget({ path: "Notebook/Section/nb.html" }, { channel })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(revealCompanionTarget({ path: "Notebook/Section/long.html" }, { channel })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(revealCompanionTarget({ path: "Notebook/Section/log.html", heading: "x" }, { channel })).rejects.toMatchObject({ code: "UNSUPPORTED_PAGE" });
    expect(channel.reveal).not.toHaveBeenCalled();
  });

  it("turns a browser-side failure or timeout into an error, never a silent success", async () => {
    const channel = { reveal: jest.fn(async () => ({ ok: false as const, code: "REVEAL_TIMEOUT", error: "late" })) };
    await expect(revealCompanionTarget({ path: "Notebook/Section/long.html", text: "Body" }, { channel })).rejects.toMatchObject({ code: "REVEAL_TIMEOUT", status: 504 });
    const missing = { reveal: jest.fn(async () => ({ ok: false as const, code: "BLOCK_NOT_FOUND", error: "none" })) };
    await expect(revealCompanionTarget({ path: "Notebook/Section/long.html", text: "Body" }, { channel: missing })).rejects.toMatchObject({ status: 404 });
  });

  it("is registered, documented, and reachable from shell-less companions", () => {
    expect(getVaultToolDefinition("page_reveal")).toMatchObject({ group: "companion", action: "reveal" });
    expect(formatVaultToolsPrompt()).toContain("page_reveal");
    expect(DEFAULT_SYSTEM_PROMPT).toContain('Bridge request example: { "tool": "page_reveal"');
    expect(DEFAULT_SYSTEM_PROMPT).toContain("refuses with OWNER_TYPING");
    expect(BRIDGE_ALLOWED_TOOLS).toContain("page_reveal");
  });
});
