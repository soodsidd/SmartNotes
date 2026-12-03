import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { dismissBlockingOverlays } from "./helpers";

test.use({ serviceWorkers: "block" });
const evidence = path.resolve(__dirname, "evidence", "SN-436");
const pdfFixture = path.resolve(__dirname, "fixtures", "catalogue-final.pdf");
const sectionPath = "Personal Notebook/Quick Notes";

async function createPage(page: Page, title: string, content: string) {
  const response = await page.request.post("/api/agent/vault", { data: {
    tool: "page_create", args: { sectionPath, title, content },
  } });
  expect(response.ok(), await response.text()).toBe(true);
  const body = await response.json() as { result?: { data?: { page?: { path?: string } } } };
  return body.result?.data?.page?.path ?? "";
}

function finish(page: Page, turnId: string) {
  return page.evaluate(id => {
    const bridge = (window as typeof window & { __testChatBridge?: { injectChatEvent: (event: unknown) => void } }).__testChatBridge;
    if (!bridge) throw new Error("Chat test bridge is unavailable");
    bridge.injectChatEvent({ turn_id: id, seq: 0, type: "token", payload: { text: `Answer for ${id}` } });
    bridge.injectChatEvent({ turn_id: id, seq: 1, type: "done", payload: { status: "completed" } });
  }, turnId);
}

test("SN-436: the composer queues three follow-ups, pauses on Stop and drains in order", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const sent: Array<{ turn_id: string; message: string; thread_key: string }> = [];
  let failNext = false;
  await page.route("**/api/chat/send", async route => {
    const body = JSON.parse(route.request().postData() ?? "{}") as typeof sent[number];
    sent.push(body);
    if (failNext) {
      failNext = false;
      await route.fulfill({ status: 503, contentType: "application/json", body: '{"error":"Temporary send failure"}' });
    } else {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ turn_id: body.turn_id }) });
    }
  });
  const hydrated = page.waitForResponse(response => response.url().includes("/api/ui-state") && response.request().method() === "GET");
  await page.goto("/");
  await hydrated;
  await dismissBlockingOverlays(page);
  await page.getByTestId("ai-toggle-btn").click();
  const companion = testInfo.project.name === "mobile" ? page.getByTestId("mobile-ai-sheet") : page.getByTestId("ai-sidebar");
  await expect(companion).toBeVisible();
  const input = companion.getByTestId("ai-input");
  await input.fill("Start the analysis");
  await companion.getByTestId("ai-send-btn").click();
  await expect.poll(() => sent.length).toBe(1);
  for (const prompt of ["First follow-up", "Second follow-up", "Third follow-up"]) {
    await input.fill(prompt);
    await companion.getByRole("button", { name: "Queue message" }).click();
  }
  await expect(companion.getByTestId("ai-message-queue")).toContainText("3 / 3");
  await expect(companion.getByTestId("ai-message-queue")).toContainText("Up next · Sidebar");
  await input.fill("Unsent fourth follow-up");
  await expect(companion.getByRole("button", { name: "Queue message" })).toBeDisabled();
  await expect(input).toHaveValue("Unsent fourth follow-up");
  await expect(companion.getByTestId("ai-message-queue")).toContainText("Queue full");
  fs.mkdirSync(evidence, { recursive: true });
  await page.screenshot({ path: path.join(evidence, `${testInfo.project.name}-queue-full.png`), fullPage: true });

  await companion.getByTestId("ai-stop-btn").click();
  await expect(companion.getByRole("button", { name: "Resume queue" })).toBeVisible();
  expect(sent).toHaveLength(1);
  await companion.getByRole("button", { name: "Remove queued message 2: Second follow-up" }).click();
  await expect(companion.getByTestId("ai-message-queue")).toContainText("2 / 3");
  failNext = true;
  await companion.getByRole("button", { name: "Resume queue" }).click();
  await expect.poll(() => sent.length).toBe(2);
  await expect(companion.getByTestId("ai-message-queue")).toContainText("Temporary send failure");
  await companion.getByRole("button", { name: "Resume queue" }).click();
  await expect.poll(() => sent.length).toBe(3);
  expect(sent[2].turn_id).toBe(sent[1].turn_id);
  expect(sent[2].message).toBe("First follow-up");
  await finish(page, sent[2].turn_id);
  await expect.poll(() => sent.length).toBe(4);
  expect(sent[3].message).toBe("Third follow-up");
  expect(sent.every(request => request.thread_key === sent[0].thread_key)).toBe(true);
  await finish(page, sent[3].turn_id);
  await expect(companion.getByTestId("ai-message-queue")).toHaveCount(0);
  await expect(input).toHaveValue("Unsent fourth follow-up");
});

test("SN-436: PDF, Jupyter and editor Ask snapshots share the busy thread", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const sent: Array<{ turn_id: string; message: string; thread_key: string }> = [];
  await page.route("**/api/chat/send", async route => {
    const body = JSON.parse(route.request().postData() ?? "{}") as typeof sent[number];
    sent.push(body);
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ turn_id: body.turn_id }) });
  });
  const hydrated = page.waitForResponse(response => response.url().includes("/api/ui-state") && response.request().method() === "GET");
  await page.goto("/");
  await hydrated;
  await dismissBlockingOverlays(page);
  await page.getByTestId("ai-toggle-btn").click();
  const companion = testInfo.project.name === "mobile" ? page.getByTestId("mobile-ai-sheet") : page.getByTestId("ai-sidebar");
  await expect(companion).toBeVisible();
  await companion.getByTestId("ai-input").fill("Start the analysis");
  await companion.getByTestId("ai-send-btn").click();
  await expect.poll(() => sent.length).toBe(1);
  const sources = [
    { surface: "pdf", target: "PDF page", text: "Confidence interval on page four", question: "Explain this PDF passage" },
    { surface: "jupyter", target: "Cell", text: "score = bootstrap(samples)", question: "Why bootstrap this cell?" },
    { surface: "text", target: "Selection", text: "Compare the interval", question: "Edit this explanation" },
  ];
  for (const source of sources) {
    await page.evaluate(value => {
      window.dispatchEvent(new CustomEvent("smart-notes-ask-companion", { detail: {
        context: { surface: value.surface, target: value.target, text: value.text, pageText: value.text, tableText: "" },
        x: 24, y: 80,
      } }));
    }, source);
    const popover = page.getByTestId("ask-companion-popover");
    await expect(popover).toBeVisible();
    await popover.getByRole("textbox").fill(source.question);
    await popover.getByRole("button", { name: "Queue question" }).click();
    await expect(popover.getByRole("status")).toContainText("Waiting in the Companion queue");
    await popover.getByRole("button", { name: "Close Companion popover" }).click();
  }
  const queue = companion.getByTestId("ai-message-queue");
  await expect(queue).toContainText("3 / 3");
  await expect(queue).toContainText("PDF · pdf page · Fast");
  await expect(queue).toContainText("Jupyter · cell · Fast");
  await expect(queue).toContainText("Editor · selection · Fast");
  fs.mkdirSync(evidence, { recursive: true });
  await page.screenshot({ path: path.join(evidence, `${testInfo.project.name}-inline-sources.png`), fullPage: true });
  for (let index = 0; index < sources.length; index++) {
    await finish(page, sent[index].turn_id);
    await expect.poll(() => sent.length).toBe(index + 2);
    expect(sent[index + 1].thread_key).toBe(sent[0].thread_key);
    expect(sent[index + 1].message).toContain(`"surface":"${sources[index].surface}"`);
    expect(sent[index + 1].message).toContain(sources[index].text);
  }
  await finish(page, sent.at(-1)!.turn_id);
  await expect(queue).toHaveCount(0);
});

test("SN-436: real editor and PDF Ask controls queue on their page thread", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Desktop context menus cover these entry points.");
  test.setTimeout(180_000);
  const sent: Array<{ turn_id: string; message: string; thread_key: string }> = [];
  await page.route("**/api/chat/send", async route => {
    const body = JSON.parse(route.request().postData() ?? "{}") as typeof sent[number];
    sent.push(body);
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ turn_id: body.turn_id }) });
  });
  const pagePath = await createPage(page, `SN-436 Sources ${Date.now()}`, "<p>Compare the reported interval.</p>");
  try {
    const upload = await page.request.post(`/api/assets?path=${encodeURIComponent(pagePath)}`, { multipart: {
      file: { name: "Catalogue.pdf", mimeType: "application/pdf", buffer: fs.readFileSync(pdfFixture) },
    } });
    expect(upload.ok(), await upload.text()).toBe(true);
    const href = (await upload.json()).asset.url as string;
    const content = `<p>Compare the reported interval.</p><p><span data-file-attachment="" data-file-type="pdf" class="file-attachment-chip file-attachment-chip--pdf" contenteditable="false" href="${href}" fileName="Catalogue.pdf"><span class="file-attachment-icon" aria-hidden="true">PDF</span><span class="file-attachment-name" data-href="${href}">Catalogue.pdf</span></span></p>`;
    const write = await page.request.put("/api/page", { data: { path: pagePath, title: "SN-436 Sources", content } });
    expect(write.ok(), await write.text()).toBe(true);
    const hydrated = page.waitForResponse(response => response.url().includes("/api/ui-state") && response.request().method() === "GET");
    await page.goto(`/?page=${encodeURIComponent(pagePath)}`);
    await hydrated;
    await dismissBlockingOverlays(page);
    await page.getByTestId("ai-toggle-btn").click();
    const sidebar = page.getByTestId("ai-sidebar");
    await sidebar.getByTestId("ai-input").fill("Start the analysis");
    await sidebar.getByTestId("ai-send-btn").click();
    await expect.poll(() => sent.length).toBe(1);

    await page.getByTestId("rich-text-editor").getByText("Compare the reported interval.").click({ button: "right" });
    await page.getByTestId("editor-context-menu").getByTestId("ctx-ask-companion").click();
    const popover = page.getByTestId("ask-companion-popover");
    await popover.getByRole("textbox").fill("Explain the editor selection");
    await popover.getByRole("button", { name: "Queue question" }).click();
    await expect(sidebar.getByTestId("ai-message-queue")).toContainText("Editor · clicked paragraph");
    await popover.getByRole("button", { name: "Close Companion popover" }).click();

    await page.locator('[data-file-type="pdf"]').first().click();
    const frame = page.locator(".pdf-reader__page-frame").first();
    await expect(frame).toBeVisible();
    const box = (await frame.boundingBox())!;
    await frame.click({ button: "right", position: { x: box.width / 3, y: Math.min(box.height / 3, 200) } });
    await popover.getByRole("menuitem", { name: /Ask Companion/ }).click();
    await popover.getByRole("textbox").fill("Explain the PDF page");
    await popover.getByRole("button", { name: "Queue question" }).click();
    await expect(sidebar.getByTestId("ai-message-queue")).toContainText("PDF · page 1");
    await page.screenshot({ path: path.join(evidence, "desktop-real-editor-pdf.png"), fullPage: true });
    expect(sent).toHaveLength(1);
    await finish(page, sent[0].turn_id);
    await expect.poll(() => sent.length).toBe(2);
    expect(sent[1].thread_key).toBe(sent[0].thread_key);
    expect(sent[1].message).toContain('"surface":"text"');
    await finish(page, sent[1].turn_id);
    await expect.poll(() => sent.length).toBe(3);
    expect(sent[2].thread_key).toBe(sent[0].thread_key);
    expect(sent[2].message).toContain('"surface":"pdf"');
  } finally {
    await page.request.delete(`/api/page?path=${encodeURIComponent(pagePath)}`).catch(() => undefined);
  }
});

test("SN-436: JupyterLab cell Ask queues on its Companion thread", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "The desktop Lab selection path supplies this context.");
  test.setTimeout(240_000);
  const sent: Array<{ turn_id: string; message: string; thread_key: string }> = [];
  await page.route("**/api/chat/send", async route => {
    const body = JSON.parse(route.request().postData() ?? "{}") as typeof sent[number];
    sent.push(body);
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ turn_id: body.turn_id }) });
  });
  const created = await page.request.post("/api/page", { data: {
    sectionPath, title: `SN-436 Lab ${Date.now()}`, noteType: "jupyter",
  } });
  expect(created.ok(), await created.text()).toBe(true);
  const pagePath = ((await created.json()) as { page: { path: string } }).page.path;
  const notebookFile = path.resolve(__dirname, "..", ".e2e-vault", ...pagePath.split("/")).replace(/\.html$/, ".jupyter\\notebook.ipynb");
  fs.writeFileSync(notebookFile, JSON.stringify({
    nbformat: 4, nbformat_minor: 5,
    metadata: { kernelspec: { name: "python3", display_name: "Python 3", language: "python" } },
    cells: [
      { cell_type: "markdown", id: "intro", metadata: {}, source: ["# Evaluation"] },
      { cell_type: "code", id: "scores", metadata: {}, execution_count: null, outputs: [], source: ["values = [1, 2, 3]\n", "total = sum(values)"] },
    ],
  }));
  try {
    const hydrated = page.waitForResponse(response => response.url().includes("/api/ui-state") && response.request().method() === "GET");
    await page.goto(`/?page=${encodeURIComponent(pagePath)}`);
    await hydrated;
    await dismissBlockingOverlays(page);
    const frame = page.frameLocator('iframe[title^="Jupyter notebook:"]');
    const code = frame.locator(".jp-CodeCell .cm-content").first();
    await expect(code).toBeVisible({ timeout: 180_000 });
    await page.getByTestId("ai-toggle-btn").click();
    const sidebar = page.getByTestId("ai-sidebar");
    await sidebar.getByTestId("ai-input").fill("Start the analysis");
    await sidebar.getByTestId("ai-send-btn").click();
    await expect.poll(() => sent.length).toBe(1);
    await code.locator(".cm-line").nth(1).click();
    await code.press("End");
    for (let index = 0; index < "sum(values)".length; index++) await code.press("Shift+ArrowLeft");
    await code.click({ button: "right" });
    await page.getByTestId("jupyter-inline-ai-overlay").waitFor({ timeout: 30_000 });
    await page.getByTestId("jupyter-inline-ask").click({ timeout: 20_000 });
    const popover = page.getByTestId("ask-companion-popover");
    await popover.getByRole("textbox").fill("Why bootstrap this cell?");
    await popover.getByRole("button", { name: "Queue question" }).click();
    await expect(sidebar.getByTestId("ai-message-queue")).toContainText("Jupyter · cell 2");
    await page.screenshot({ path: path.join(evidence, "desktop-real-jupyter.png"), fullPage: true });
    await finish(page, sent[0].turn_id);
    await expect.poll(() => sent.length).toBe(2);
    expect(sent[1].thread_key).toBe(sent[0].thread_key);
    expect(sent[1].message).toContain('"surface":"jupyter"');
    expect(sent[1].message).toContain("sum(values)");
  } finally {
    await page.request.delete(`/api/page?path=${encodeURIComponent(pagePath)}`).catch(() => undefined);
  }
});
