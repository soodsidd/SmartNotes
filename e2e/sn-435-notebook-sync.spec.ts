import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { expect, test, type Frame } from "@playwright/test";

const stateDir = path.resolve(__dirname, "../.e2e-state");
const title = "SN-435 Notebook Sync";
const existingSource = "print('existing output')";
const runSource = "print('companion output')";
const ownerSource = "# unsaved owner edit";
const companionSource = "# competing Companion edit";
const notebook = {
  cells: [
    { cell_type: "markdown", id: "notes", metadata: {}, source: "# workshop notes" },
    {
      cell_type: "code", id: "existing", metadata: {}, source: existingSource,
      execution_count: 7, outputs: [{ output_type: "stream", name: "stdout", text: "existing output\n" }],
    },
  ],
  metadata: { kernelspec: { name: "python3", display_name: "Python 3", language: "python" } },
  nbformat: 4,
  nbformat_minor: 5,
};

function edit(frame: Frame, source: string) {
  return frame.evaluate((value) => {
    (window as any).jupyterapp.shell.currentWidget.content.widgets[0].model.sharedModel.setSource(value);
  }, source);
}

function save(frame: Frame) {
  return frame.evaluate(() => {
    void (window as any).jupyterapp.commands.execute("docmanager:save").catch(() => {});
  });
}

test.describe("SN-435 notebook sync in real JupyterLab", () => {
  test.skip(!process.env.SMART_NOTES_E2E_JUPYTER_SYNC, "Requires a local JupyterLab and Python kernel.");
  test.skip(Boolean(process.env.SMART_NOTES_E2E_PREVIEW_URL), "Requires the isolated Playwright webServer.");
  test.setTimeout(180_000);

  test.beforeAll(({ baseURL }) => {
    if (new URL(baseURL!).port === "3002") throw new Error("SN-435 must use the isolated Playwright webServer.");
  });

  for (const workspace of [true, false]) {
    for (const scenario of ["clean", "different cell", "same cell"] as const) {
      test(`${workspace ? "Deep Work" : "vault page"}: ${scenario}`, async ({ page, request }, testInfo) => {
        const pageTitle = `${title} ${testInfo.project.name} ${scenario}`;
        const pagePath = `Personal Notebook/Quick Notes/${pageTitle}.html`;
        const file = workspace ? "workshop.ipynb" : "notebook.ipynb";
        const root = workspace
          ? path.join(stateDir, "sn435-workspace", testInfo.project.name, scenario)
          : path.resolve(__dirname, `../.e2e-vault/${pagePath.replace(/\.html$/, ".jupyter")}`);
        const notebookPath = path.join(root, file);
        const legacy = !workspace && scenario === "different cell" && testInfo.project.name === "mobile";
        await page.route("**/api/companion/fast-lane**", (route) => route.fulfill({ json: {} }));
        await fs.mkdir(root, { recursive: true });
        await fs.writeFile(notebookPath, JSON.stringify(legacy ? {
          ...notebook, nbformat_minor: 4, cells: notebook.cells.map(({ id, ...cell }) => cell),
        } : notebook));
        if (workspace) {
          await page.addInitScript((rootPath) => {
            localStorage.setItem("smart-notes-last-deep-work-workspace", JSON.stringify({
              version: 1, rootPath, projectName: "SN435 Scratch", requestedAccess: "editable", savedAt: Date.now(),
            }));
          }, root);
        } else {
          await fs.writeFile(path.resolve(__dirname, "../.e2e-vault", pagePath), `---\ntitle: ${pageTitle}\nnote_type: jupyter\n---\n`);
        }
        try {
          const sessionResponse = workspace ? page.waitForResponse((response) =>
            response.url().endsWith("/api/jupyter/workspace/session") && response.request().method() === "POST" && response.ok(),
          { timeout: 120_000 }) : null;
          await page.goto(workspace ? "/" : `/?page=${encodeURIComponent(pagePath)}`);
          const capability = (await (await sessionResponse)?.json())?.capability;
          if (workspace) expect(capability).toMatch(/^dwc_/);
          await page.frameLocator('iframe[title^="Jupyter notebook:"]').locator("#jupyter-config-data")
            .waitFor({ state: "attached", timeout: 120_000 });
          const frame = page.frames().find((candidate) => candidate.url().includes("/lab"))!;
          await frame.waitForFunction(() => (window as any).jupyterapp?.restored, undefined, { timeout: 90_000 });
          if (workspace) {
            await frame.evaluate((name) => (window as any).jupyterapp.commands.execute("docmanager:open", { path: name }), file);
          }
          await frame.waitForFunction((name) => {
            const widget = (window as any).jupyterapp.shell.currentWidget;
            return widget?.context?.path === name && widget.context.isReady &&
              widget.context.sessionContext.session?.kernel?.status === "idle";
          }, file, { timeout: 90_000 });
          const initialContext = await frame.evaluateHandle(() => (window as any).jupyterapp.shell.currentWidget.context);
          const labDialog = frame.locator(".jp-Dialog").filter({ hasText: /File Changed|Overwrite|Reload Notebook/ });
          const readDisk = async () => JSON.parse(await fs.readFile(notebookPath, "utf8"));
          const readLive = () => frame.evaluate(() => (window as any).jupyterapp.shell.currentWidget.context.model.toJSON());
          async function saveAndWait() {
            const write = page.waitForResponse((response) =>
              response.ok() && response.request().method() === "PUT" && new URL(response.url()).pathname.endsWith(`/api/contents/${file}`));
            await save(frame);
            expect((await write).ok()).toBe(true);
          }
          async function mutate(operation: string, args: Record<string, unknown>) {
            const response = await request.post(workspace ? "/api/workspace/notebook" : "/api/agent/vault", { data: workspace
              ? { workspace: capability, path: file, operation, expectedRevision: `sha256:${createHash("sha256").update(await fs.readFile(notebookPath)).digest("hex")}`, ...args }
              : { tool: `jupyter_${operation}`, args: { path: pagePath, ...args } },
            });
            expect(response.ok(), await response.text()).toBe(true);
            const body = await response.json();
            return workspace ? body : body.result.data;
          }
          async function run(cellId: string | undefined) {
            const cell = cellId ? { cellId } : { index: 2 };
            if (!workspace) {
              const response = await request.post("/api/agent/vault", { data: { tool: "jupyter_cell_run", args: { path: pagePath, ...cell } } });
              expect(response.ok(), await response.text()).toBe(true);
              return (await response.json()).result.data.run;
            }
            // The workspace run gate requires a real, capability-bound Companion turn.
            const fixture = path.resolve(__dirname, "fixtures/sn-434-companion.mjs");
            const stub = path.join(stateDir, process.platform === "win32" ? "sn435-codex.cmd" : "sn435-codex");
            await fs.writeFile(stub, process.platform === "win32"
              ? `@echo off\r\n"${process.execPath}" "${fixture}" %*\r\n`
              : `#!/bin/sh\nexec "${process.execPath}" "${fixture}" "$@"\n`, { mode: 0o755 });
            const settings = await request.post("/api/chat/settings", { data: { codexCommand: stub } });
            expect(settings.ok()).toBe(true);
            try {
              const target = Buffer.from(JSON.stringify({ path: file, workspace: capability, ...cell })).toString("base64url");
              const response = await request.post("/api/chat/send", { data: {
                message: `SN434_TARGET=${target}`, provider: "codex", thread_key: `${capability}::whole`,
                app_context: `Smart Notes Deep Work operating context:\n- workspaceCapability: ${capability}\n- Active repository-relative file: ${file}\n- Deep Work notebook run: enabled.`,
              } });
              expect(response.ok(), await response.text()).toBe(true);
              const outcomeFile = path.join(stateDir, `sn434-${(await response.json()).turn_id}.json`);
              await expect.poll(() => fs.readFile(outcomeFile, "utf8").catch(() => ""), { timeout: 60_000 }).not.toBe("");
              const outcome = JSON.parse(await fs.readFile(outcomeFile, "utf8"));
              expect(outcome.status, JSON.stringify(outcome.body)).toBe(200);
              return outcome.body.result.run;
            } finally {
              expect((await request.post("/api/chat/settings", { data: { codexCommand: "" } })).ok()).toBe(true);
            }
          }

          if (scenario !== "clean") await edit(frame, ownerSource);
          if (scenario === "same cell") {
            await mutate("cell_edit", { cellId: "notes", source: companionSource });
            const conflict = frame.getByRole("dialog", { name: "Notebook conflict" });
            await expect(conflict).toContainText("Cell 1 (notes)");
            await expect(conflict).toContainText(ownerSource);
            await expect(conflict).toContainText(companionSource);
            await expect(labDialog).toHaveCount(0);
            expect(JSON.stringify((await readDisk()).cells[0].source)).toContain(companionSource);
            const screenshot = testInfo.outputPath("cell-conflict.png");
            await conflict.screenshot({ path: screenshot });
            await testInfo.attach("Cell versions", { path: screenshot, contentType: "image/png" });
            const useCompanion = testInfo.project.name === "mobile";
            await conflict.getByRole("button", { name: useCompanion ? "Keep Companion version" : "Keep my version" }).click();
            await saveAndWait();
            await expect.poll(async () => JSON.stringify((await readDisk()).cells[0].source)).toContain(useCompanion ? companionSource : ownerSource);
          } else {
            const added = await mutate("cell_create", { cellType: "code", source: runSource });
            const cellId = added.mutation.cellId ?? (await readDisk()).cells[2].id;
            const outcome = await run(cellId);
            expect(outcome).toMatchObject({ status: "completed", stdout: { text: "companion output\n" } });
            if (workspace) expect(outcome.persistence.status).toBe("saved");
            await expect.poll(async () => JSON.stringify((await readLive()).cells[2]?.outputs ?? [])).toContain("companion output");
            const race = workspace && scenario === "different cell" && testInfo.project.name === "desktop";
            const staleWrite = race ? page.waitForResponse((response) =>
              response.status() === 409 && response.request().method() === "PUT" &&
              new URL(response.url()).pathname.endsWith(`/api/contents/${file}`)) : null;
            if (race) {
              // Land a Companion edit between the editor's read and its PUT.
              // Save must re-read the newer file and retain all three changes.
              let advanced = false;
              await page.route(`**/api/contents/${file}*`, async (route) => {
                if (!advanced && route.request().method() === "PUT") {
                  advanced = true;
                  await mutate("cell_edit", { cellId: "existing", source: existingSource + "\n# racing edit" });
                }
                await route.continue();
              });
            }
            await saveAndWait();
            if (staleWrite) {
              await staleWrite;
              expect(JSON.stringify((await readDisk()).cells[1].source)).toContain("# racing edit");
            }
            await expect.poll(async () => JSON.stringify((await readDisk()).cells[2]?.outputs ?? [])).toContain("companion output");
            if (scenario === "different cell") {
              await expect.poll(async () => JSON.stringify((await readDisk()).cells[0].source)).toContain(ownerSource);
            }
          }
          expect(JSON.stringify((await readDisk()).cells[1].outputs)).toContain("existing output");
          expect(await frame.evaluate((original) => original === (window as any).jupyterapp.shell.currentWidget.context, initialContext)).toBe(true);
          await expect(labDialog).toHaveCount(0);
        } finally {
          const endpoint = workspace
            ? "/api/jupyter/workspace/session?" + new URLSearchParams({ root, requestedAccess: "editable", ownerOpen: "true" })
            : "/api/jupyter/session?" + new URLSearchParams({ path: pagePath });
          const stopped = await request.delete(endpoint, { timeout: 15_000 });
          expect(stopped.ok()).toBe(true);
        }
      });
    }
  }
});
