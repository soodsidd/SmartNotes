import fs from "node:fs/promises";
import path from "node:path";
import { expect, test, type Frame, type Page } from "@playwright/test";

const title = "SN-434 Live Widgets";
const pagePath = `Personal Notebook/Quick Notes/${title}.html`;
const workspaceRoot = path.resolve(__dirname, "../.e2e-state/sn434-workspace");
const providerFixture = path.resolve(__dirname, "fixtures/sn-434-companion.mjs");
const widgetSource = [
  "import threading, time",
  "import ipywidgets as widgets",
  "from IPython.display import display",
  "if 'stop_ticks' in globals(): stop_ticks.set()",
  "stop_ticks = threading.Event()",
  "label = widgets.Label(value='tick 0')",
  "display(widgets.VBox([widgets.HBox([label])]))",
  "def tick(label, stop):",
  "    for count in range(1, 300):",
  "        if stop.wait(0.2): break",
  "        label.value = f'tick {count}'",
  "threading.Thread(target=tick, args=(label, stop_ticks), daemon=True).start()",
  "print('widgets launched')",
].join("\n");
const busySource = "import time\nprint('busy start', flush=True)\ntime.sleep(5)\nprint('busy end')";
const notebook = JSON.stringify({
  cells: [widgetSource, busySource].map((source, index) => ({
    cell_type: "code", id: `cell-${index}`, metadata: {}, source, outputs: [], execution_count: null,
  })),
  metadata: { kernelspec: { name: "python3", display_name: "Python 3", language: "python" } },
  nbformat: 4,
  nbformat_minor: 5,
});

async function waitForNotebook(page: Page, notebookPath: string, open: boolean) {
  const frameLocator = page.frameLocator('iframe[title^="Jupyter notebook:"]');
  await frameLocator.locator("#jupyter-config-data").waitFor({ state: "attached", timeout: 120_000 });
  const frame = page.frames().find((candidate) => candidate.url().includes("/lab"))!;
  await frame.waitForFunction(() => Boolean((window as any).jupyterapp?.commands.hasCommand("docmanager:open")), undefined, { timeout: 90_000 });
  await frame.evaluate(() => (window as any).jupyterapp.restored);
  if (open) {
    await frame.evaluate((file) => (window as any).jupyterapp.commands.execute("docmanager:open", { path: file }), notebookPath);
  }
  await frame.waitForFunction((file) => {
    const widget = (window as any).jupyterapp.shell.currentWidget;
    return widget?.context?.path === file && widget.context.sessionContext.session?.kernel?.status === "idle";
  }, notebookPath, { timeout: 90_000 });
  return frame;
}

async function runManual(frame: Frame, index: number) {
  await frame.evaluate((cellIndex) => {
    const app = (window as any).jupyterapp;
    app.shell.currentWidget.content.activeCellIndex = cellIndex;
    // The command resolves after execution. Leave the test free to check the
    // widget during the cell's execution.
    void app.commands.execute("notebook:run-cell");
  }, index);
}

test.describe("SN-434 live widgets in real JupyterLab", () => {
  test.skip(!process.env.SMART_NOTES_E2E_JUPYTER_WIDGETS, "Requires JupyterLab and ipywidgets in the selected kernel, plus the local provider fixture.");
  // The spec stubs the Codex command through /api/chat/settings. Only ever
  // run it against the isolated webServer, never a registered or live server.
  test.skip(Boolean(process.env.SMART_NOTES_E2E_PREVIEW_URL), "Must run on the isolated Playwright webServer.");
  test.setTimeout(180_000);

  test.beforeAll(({ baseURL }) => {
    const port = new URL(baseURL!).port;
    if (port === "3002") throw new Error("SN-434 e2e must never target the production server on :3002.");
  });

  // Defense in depth on top of CLI_CHAT_RUNTIME_DIR isolation: always put the
  // Codex command back, whatever the test outcome.
  test.afterAll(async ({ request }) => {
    const restored = await request.post("/api/chat/settings", { data: { codexCommand: "" } });
    expect(restored.ok()).toBe(true);
  });

  for (const workspace of [false, true]) {
    test(`${workspace ? "Deep Work" : "vault page"} keeps Companion and manual widget views live`, async ({ page, request }, testInfo) => {
      await page.route("**/api/companion/fast-lane**", (route) => route.fulfill({ json: {} }));
      const file = workspace ? "widgets.ipynb" : "notebook.ipynb";
      const root = workspace ? workspaceRoot : path.resolve(__dirname, `../.e2e-vault/${pagePath.replace(/\.html$/, ".jupyter")}`);
      await fs.mkdir(root, { recursive: true });
      await fs.writeFile(path.join(root, file), notebook);
      if (workspace) {
        await page.addInitScript((rootPath) => {
          localStorage.setItem("smart-notes-last-deep-work-workspace", JSON.stringify({
            version: 1, rootPath, projectName: "SN434 Scratch", requestedAccess: "editable", savedAt: Date.now(),
          }));
        }, root);
      } else {
        await fs.writeFile(path.resolve(__dirname, "../.e2e-vault", pagePath), `---\ntitle: ${title}\nnote_type: jupyter\n---\n`);
      }
      const sessionResponse = workspace ? page.waitForResponse((response) =>
        response.url().endsWith("/api/jupyter/workspace/session") && response.request().method() === "POST" && response.ok(),
        { timeout: 120_000 }) : null;
      // Open the page directly: on mobile the page tree is behind the menu.
      await page.goto(workspace ? "/" : `/?page=${encodeURIComponent(pagePath)}`);
      const session = await (await sessionResponse)?.json();
      const capability = session?.capability;
      if (workspace) expect(capability).toMatch(/^dwc_/);

      const frame = await waitForNotebook(page, file, workspace);
      const tickLabel = frame.locator(".widget-vbox .widget-hbox .widget-label").filter({ hasText: /^tick \d+$/ });
      const tickCount = async () => Number((await tickLabel.innerText()).split(" ")[1]);
      const busyOutput = frame.locator(".jp-Notebook-cell").nth(1).locator(".jp-OutputArea");
      const errors: string[] = [];
      page.on("pageerror", (error) => {
        // JupyterLab 4.1 LSP EditorAdapter: a cell editor disposed by the
        // SN-381 Deep Work reload (context.revert) before editor.ready()
        // resolves throws from _injectExtensions. Upstream and invisible.
        if (/reading 'isDisposed'/.test(error.message) && /_injectExtensions/.test(error.stack ?? "")) return;
        errors.push(error.message);
      });
      const frameUrl = frame.url();
      let navigations = 0;
      page.on("framenavigated", (target) => { if (target === frame) navigations++; });

      async function expectUpdatingWhileBusy() {
        await expect(tickLabel).toBeVisible().catch(async (error) => {
          // Say which stage lost the view: model outputs, trust, or render.
          const state = await frame.evaluate(() => {
            const notebook = (window as any).jupyterapp.shell.currentWidget;
            const cell = notebook.content.widgets[0];
            return {
              dirty: notebook.context.model.dirty,
              trusted: cell.model.trusted,
              executionCount: cell.model.executionCount,
              outputs: cell.model.outputs.toJSON(),
              html: cell.node.querySelector(".jp-OutputArea")?.innerHTML.slice(0, 2000),
            };
          });
          await testInfo.attach("cell-0 state", { body: JSON.stringify(state, null, 2), contentType: "application/json" });
          throw error;
        });
        await expect.poll(tickCount).toBeGreaterThan(1);
        await runManual(frame, 1);
        await expect(busyOutput).toContainText("busy start");
        const duringRun = await tickCount();
        await expect.poll(tickCount, { timeout: 3_000 }).toBeGreaterThan(duringRun);
        await expect(busyOutput).not.toContainText("busy end");
        // busySource sleeps 5s; leave room beyond the default 5s expect.
        await expect(busyOutput).toContainText("busy end", { timeout: 15_000 });
        const afterRun = await tickCount();
        await expect.poll(tickCount).toBeGreaterThan(afterRun);
        await expect(tickLabel).toBeVisible();
        expect(frame.url()).toBe(frameUrl);
        expect(navigations).toBe(0);
      }

      // The local provider runs the actual cell tool inside a real Companion
      // turn. It returns the tool JSON verbatim for the assertions below.
      const stub = path.resolve(__dirname, "../.e2e-state", process.platform === "win32" ? "sn434-codex.cmd" : "sn434-codex");
      await fs.writeFile(stub, process.platform === "win32"
        ? `@echo off\r\n"${process.execPath}" "${providerFixture}" %*\r\n`
        : `#!/bin/sh\nexec "${process.execPath}" "${providerFixture}" "$@"\n`, { mode: 0o755 });
      const settings = await request.post("/api/chat/settings", { data: { codexCommand: stub } });
      expect(settings.ok()).toBe(true);
      const turn = await request.post("/api/chat/send", {
        data: {
          message: `SN434_TARGET=${Buffer.from(JSON.stringify({ path: workspace ? file : pagePath, workspace: capability, cellId: "cell-0" })).toString("base64url")}`,
          provider: "codex",
          // Same Deep Work context shape the shell sends, so the real
          // capability/turn authorization gate admits the run.
          app_context: workspace
            ? `Smart Notes Deep Work operating context:\n- workspaceCapability: ${capability}\n- Active repository-relative file: ${file}\n- Deep Work notebook run: enabled.`
            : "",
          ...(workspace ? { thread_key: `${capability}::whole` } : {}),
        },
      });
      expect(turn.ok(), await turn.text()).toBe(true);
      const { turn_id: turnId } = await turn.json();
      const outcomeFile = path.resolve(__dirname, "../.e2e-state", `sn434-${turnId}.json`);
      await expect.poll(async () => fs.readFile(outcomeFile, "utf8").catch(() => ""), { timeout: 60_000 }).not.toBe("");
      const outcome = JSON.parse(await fs.readFile(outcomeFile, "utf8"));
      expect(outcome.status, JSON.stringify(outcome.body ?? outcome)).toBe(200);
      const run = (workspace ? outcome.body.result : outcome.body.result.data).run;
      expect(run).toMatchObject({ status: "completed", stdout: { text: "widgets launched\n" } });
      if (workspace) expect(run.persistence.status).toBe("saved");
      await expectUpdatingWhileBusy();
      await testInfo.attach("Companion live widget", { body: await tickLabel.screenshot(), contentType: "image/png" });

      await runManual(frame, 0);
      await expect.poll(async () => frame.evaluate(() => (window as any).jupyterapp.shell.currentWidget.content.widgets[0].model.executionCount)).toBeGreaterThan(run.executionCount);
      await expectUpdatingWhileBusy();
      await testInfo.attach("Manual live widget", { body: await tickLabel.screenshot(), contentType: "image/png" });
      expect(errors).toEqual([]);
    });
  }
});
