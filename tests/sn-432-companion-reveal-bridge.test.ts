/** @jest-environment jsdom */

// SN-432: the real injected JupyterLab bridge's strict Companion reveal path
// (requestId-tagged follow-companion), driven against a minimal fake Lab.

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { JUPYTER_FOCUS_BRIDGE_SOURCE } = require("../server/jupyter-focus-bridge");

const HOST = "smart-notes-jupyter-host";
const FRAME = "smart-notes-jupyter-focus";

describe("SN-432 bridge strict reveal", () => {
  let posted: Array<Record<string, any>>;
  let content: Record<string, any>;
  let execute: jest.Mock;
  let app: { shell: { currentWidget: any; currentPath: string } };
  const settle = async () => { for (let i = 0; i < 6; i += 1) await new Promise((r) => setTimeout(r, 10)); };
  const send = (message: Record<string, unknown>) => window.dispatchEvent(new MessageEvent("message", {
    data: { source: HOST, version: 2, ...message }, origin: window.location.origin, source: window,
  }));
  const result = () => posted.filter((entry) => entry.source === FRAME && entry.kind === "follow-result").pop();

  beforeEach(async () => {
    posted = [];
    jest.spyOn(window, "postMessage").mockImplementation(((data: Record<string, any>) => { posted.push(data); }) as typeof window.postMessage);
    const widgets = ["c0", "c1", "c2"].map((id) => ({ model: { id, type: "code", sharedModel: { getSource: () => id }, toJSON: () => ({ id, cell_type: "code", source: id, metadata: {}, outputs: [] }) } }));
    content = {
      node: document.createElement("div"),
      outerNode: document.createElement("div"),
      activeCellIndex: 0,
      widgets,
      get activeCell() { return widgets[this.activeCellIndex] ?? null; },
      scrollToItem: jest.fn(async () => undefined),
    };
    const doc = { content, context: { path: "notebook.ipynb", model: { dirty: false }, ready: Promise.resolve() } };
    execute = jest.fn(async () => doc);
    const lab = {
      shell: { currentWidget: doc, currentPath: "notebook.ipynb" },
      commands: { hasCommand: () => true, execute },
      restored: Promise.resolve(),
    };
    app = lab;
    (window as unknown as Record<string, unknown>).jupyterapp = lab;
    new Function(JUPYTER_FOCUS_BRIDGE_SOURCE)();
    await settle();
  });

  afterEach(() => {
    window.dispatchEvent(new Event("pagehide"));
    delete (window as unknown as Record<string, unknown>).jupyterapp;
    jest.restoreAllMocks();
  });

  it("selects and scrolls to the cell in the open notebook without reopening it", async () => {
    send({ kind: "follow-companion", path: "notebook.ipynb", cellId: "c2", cellIndex: 2, requestId: "r1", guardTyping: true });
    await settle();
    expect(execute).not.toHaveBeenCalled();
    expect(content.activeCellIndex).toBe(2);
    expect(content.scrollToItem).toHaveBeenCalledWith(2, "center");
    expect(result()).toMatchObject({ requestId: "r1", cellFound: true, reason: null });
  });

  it("reports an out-of-range cell instead of clamping to the last one", async () => {
    send({ kind: "follow-companion", path: "notebook.ipynb", cellId: null, cellIndex: 7, requestId: "r2", guardTyping: true });
    await settle();
    expect(content.activeCellIndex).toBe(0);
    expect(result()).toMatchObject({ requestId: "r2", cellFound: false });
  });

  it("activates an inactive Deep Work notebook in the existing Lab and waits for its cells before revealing", async () => {
    const path = "workshop/results.ipynb";
    let markReady!: () => void;
    const ready = new Promise<void>((resolve) => { markReady = resolve; });
    const widgets = content.widgets;
    const target = {
      ...content, activeCellIndex: 0, widgets: [],
      scrollToItem: jest.fn(async () => undefined),
    };
    const widget = { content: target, context: { path, model: { dirty: false }, ready } };
    execute.mockImplementation(async () => {
      app.shell.currentWidget = widget;
      app.shell.currentPath = path;
      return widget;
    });

    const request = { kind: "follow-companion", path, cellId: "c2", cellIndex: 2, guardTyping: true };
    send({ ...request, requestId: "workspace-open" });
    send({ ...request, requestId: "workspace-open" });
    await settle();
    expect(execute).toHaveBeenCalledWith("docmanager:open", { path });
    expect(target.scrollToItem).not.toHaveBeenCalled();
    expect(result()).toBeUndefined();

    target.widgets = widgets;
    markReady();
    await settle();
    expect(target.activeCellIndex).toBe(2);
    expect(target.scrollToItem).toHaveBeenCalledWith(2, "center");
    expect(target.scrollToItem).toHaveBeenCalledTimes(1);
    expect(result()).toMatchObject({ requestId: "workspace-open", switched: true, cellFound: true });

    send({ ...request, requestId: "workspace-in-place", cellId: "c1", cellIndex: 1 });
    await settle();
    expect(execute).toHaveBeenCalledTimes(1);
    expect(target.activeCellIndex).toBe(1);
    expect(result()).toMatchObject({ requestId: "workspace-in-place", switched: false, cellFound: true });
  });

  it("does not open an expired workspace reveal or select an index when its requested id is absent", async () => {
    send({ kind: "follow-companion", path: "other.ipynb", cellIndex: 2, requestId: "expired", expiresAt: Date.now() - 1 });
    await settle();
    expect(execute).not.toHaveBeenCalled();
    expect(result()).toBeUndefined();

    send({ kind: "follow-companion", path: "notebook.ipynb", cellId: "deleted", cellIndex: 2, requestId: "stale-cell" });
    await settle();
    expect(content.scrollToItem).not.toHaveBeenCalled();
    expect(result()).toMatchObject({ requestId: "stale-cell", cellFound: false });
  });

  it("does not move the active cell while the owner is typing in Lab", async () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
    send({ kind: "follow-companion", path: "notebook.ipynb", cellIndex: 1, requestId: "r3", guardTyping: true });
    await settle();
    expect(content.activeCellIndex).toBe(0);
    expect(result()).toMatchObject({ requestId: "r3", blocked: true, code: "OWNER_TYPING", reason: expect.stringContaining("typing") });
  });

  it("preserves an unsaved document when a workspace reveal would switch tabs", async () => {
    const widget = app.shell.currentWidget;
    widget.context.model.dirty = true;
    content.widgets.pop();
    send({ kind: "follow-companion", path: "other.ipynb", cellIndex: 0, requestId: "dirty", guardTyping: true });
    await settle();
    expect(execute).not.toHaveBeenCalled();
    expect(app.shell.currentWidget).toBe(widget);
    expect(widget.context.model.dirty).toBe(true);
    expect(content.widgets).toHaveLength(2);
    expect(result()).toMatchObject({ requestId: "dirty", blocked: true, reason: expect.stringContaining("unsaved edits") });
  });
});
