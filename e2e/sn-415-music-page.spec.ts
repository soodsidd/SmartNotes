import { test, expect } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import {
  readNoteInk,
  renderedStrokeSelector,
  setInkEnginePreference,
  standaloneCanvasSelector,
  strokePathSelector,
  useAnnotationInkEngine,
} from "./annotation-ink-parity";

useAnnotationInkEngine();

test("SN-427: density presets persist and restore the exact paper layout", async ({ page }) => {
  test.setTimeout(120_000);
  const evidenceDir = path.join(process.cwd(), "evidence", "SN-427");
  await fs.mkdir(evidenceDir, { recursive: true });
  for (const [label, width, height] of [["desktop", 1024, 768], ["mobile", 390, 844]] as const) {
    await page.setViewportSize({ width, height });
    const response = await page.request.post("/api/page", {
      data: { sectionPath: "Personal Notebook/Quick Notes", title: `sn427-${label}-${Date.now()}`, noteType: "music" },
    });
    expect(response.status()).toBe(201);
    const { page: created } = await response.json() as { page: { path: string } };
    try {
      await page.goto(`/?page=${encodeURIComponent(created.path)}`);
      const music = page.getByTestId("music-page");
      const density = music.getByLabel("Music density");
      const paper = music.locator(".music-page__paper");
      await expect(density).toBeVisible();
      const screenshots: Record<string, Buffer> = {};
      for (const [preset, lineCount] of [["normal", 50], ["compact", 72], ["dense", 91]] as const) {
        await density.selectOption(preset);
        await expect(music.locator(".music-staff__line")).toHaveCount(lineCount);
        const screenshot = await paper.screenshot({ path: path.join(evidenceDir, `${label}-${preset}.png`) });
        screenshots[preset] = screenshot;
      }
      await page.reload();
      await expect(density).toHaveValue("dense");
      await density.selectOption("normal");
      await expect(music.locator(".music-staff__line")).toHaveCount(50);
      expect(await paper.screenshot()).toEqual(screenshots.normal);
    } finally {
      await page.request.delete(`/api/page?path=${encodeURIComponent(created.path)}`);
    }
  }
});

test("SN-418: large touch targets flip pages in fullscreen Play mode and keep fresh ink", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const context = await browser.newContext({ baseURL, viewport: { width: 768, height: 1024 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await setInkEnginePreference(page);
  const paths: string[] = [];
  try {
    const response = await context.request.post("/api/page", {
      data: { sectionPath: "Personal Notebook/Quick Notes", title: `sn418-song-${Date.now()}`, noteType: "music" },
    });
    expect(response.status()).toBe(201);
    const { page: created } = await response.json() as { page: { path: string } };
    paths.push(created.path);
    await page.goto(`/?page=${encodeURIComponent(created.path)}`);
    const music = page.getByTestId("music-page");
    const enterPlay = music.getByRole("button", { name: "Play mode", exact: true });
    const exitPlay = music.getByRole("button", { name: "Exit play mode" });
    const turns = music.getByRole("navigation", { name: "Turn music page" });
    const previous = turns.getByRole("button", { name: "Previous page" });
    const next = turns.getByRole("button", { name: "Next page" });
    await enterPlay.tap();
    await expect(turns).toHaveCount(0);
    await exitPlay.tap();

    for (const pageNumber of [2, 3]) {
      const pending = page.waitForResponse((r) => r.url().endsWith("/api/page") && r.request().method() === "POST" && r.status() === 201);
      await music.getByRole("button", { name: "Add next page" }).tap({ timeout: 15_000 });
      const { page: added } = await (await pending).json() as { page: { path: string } };
      paths.push(added.path);
      await expect(music.getByLabel(`Page ${pageNumber} of ${pageNumber}`)).toBeVisible();
    }

    const canvas = music.locator(standaloneCanvasSelector);
    await expect(canvas).toBeVisible();
    const paper = (await canvas.boundingBox())!;
    await page.mouse.move(paper.x + paper.width / 3, paper.y + paper.height / 3);
    await page.mouse.down();
    await page.mouse.move(paper.x + paper.width / 2, paper.y + paper.height / 3, { steps: 6 });
    await page.mouse.up();
    const ink = music.locator(renderedStrokeSelector);
    await expect(ink).toHaveCount(1);

    await enterPlay.tap();
    await expect(music).toHaveClass(/music-page--fullscreen/);
    await expect(music.getByRole("toolbar", { name: "Music ink tools" })).toHaveCount(0);
    await expect(next).toBeDisabled();
    const target = (await previous.boundingBox())!;
    expect(target.width).toBeGreaterThan(250);
    expect(target.height).toBeGreaterThanOrEqual(56);
    await page.mouse.move(target.x + 15, target.y + 20);
    await page.mouse.down();
    await page.mouse.move(target.x + 100, target.y + 20, { steps: 6 });
    await page.mouse.up();
    await expect(music.getByLabel("Page 3 of 3")).toBeVisible();

    const touch = await context.newCDPSession(page);
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: target.x + 20, y: target.y + 20 }, { x: target.x + 60, y: target.y + 20 }],
    });
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await touch.detach();
    await expect(music.getByLabel("Page 3 of 3")).toBeVisible();

    for (const [button, pageNumber] of [[previous, 2], [previous, 1], [next, 2], [next, 3]] as const) {
      await button.tap();
      await expect(music.getByLabel(`Page ${pageNumber} of 3`)).toBeVisible();
      await expect(music).toHaveClass(/music-page--fullscreen/);
      if (pageNumber === 1) await expect(previous).toBeDisabled();
    }
    await expect(ink).toBeVisible();
    await exitPlay.tap();
    await expect(music.getByRole("toolbar", { name: "Music ink tools" })).toBeVisible();
    await expect(turns).toHaveCount(0);
  } finally {
    for (const pagePath of paths.reverse()) await context.request.delete(`/api/page?path=${encodeURIComponent(pagePath)}`);
    await context.close();
  }
});

test("SN-tablet-pinch: two-finger pinch zooms and pans a music page on tablet", async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 768, height: 1024 });
  const response = await page.request.post("/api/page", {
    data: { sectionPath: "Personal Notebook/Quick Notes", title: `sn-tablet-pinch-music-${Date.now()}`, noteType: "music" },
  });
  expect(response.status()).toBe(201);
  const { page: created } = await response.json() as { page: { path: string } };
  try {
    await page.goto(`/?page=${encodeURIComponent(created.path)}`);
    const music = page.getByTestId("music-page");
    const canvas = music.locator(standaloneCanvasSelector);
    await expect(canvas).toBeVisible();
    const paper = music.locator(".music-page__paper");
    const viewport = music.locator(".music-page__viewport");
    const paperScale = async () => Number((await paper.getAttribute("style"))?.match(/scale\(([\d.]+)\)/)?.[1]);
    const before = await paperScale();

    const box = (await canvas.boundingBox())!;
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    const touch = await page.context().newCDPSession(page);
    // Pinch apart, centered on the canvas, over several incremental touchmove
    // steps (a real continuous drag, not one jump) - musicUserZoom should
    // compound those steps up to roughly the overall separation ratio.
    // A single jump can't catch a frame-to-frame-ratio-against-a-stale-base
    // bug (SN-tablet-pinch jitter): it only shows up across multiple moves.
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ id: 1, x: cx - 40, y: cy }, { id: 2, x: cx + 40, y: cy }],
    });
    for (const half of [50, 60, 70, 80, 90, 100]) {
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ id: 1, x: cx - half, y: cy }, { id: 2, x: cx + half, y: cy }],
      });
    }
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect.poll(paperScale).toBeGreaterThan(before);
    const afterZoom = await paperScale();
    // Overall separation went 80px -> 200px, a 2.5x ratio (clamped to the
    // shared editor-zoom max of 2x): the compounded steps should land near
    // that, not jitter back toward the starting scale.
    expect(afterZoom / before).toBeGreaterThan(1.8);

    // Two fingers dragging straight up (without changing their separation)
    // should pan .music-page__viewport's scroll position - the only way to
    // see the rest of a multi-system page on a tablet with no scroll bar.
    const scrollBefore = await viewport.evaluate((el) => el.scrollTop);
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ id: 1, x: cx - 100, y: cy + 150 }, { id: 2, x: cx + 100, y: cy + 150 }],
    });
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ id: 1, x: cx - 100, y: cy }, { id: 2, x: cx + 100, y: cy }],
    });
    await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await touch.detach();
    const scrollAfter = await viewport.evaluate((el) => el.scrollTop);
    expect(scrollAfter).toBeGreaterThan(scrollBefore);
    // The pan gesture didn't also change the finger separation, so zoom holds.
    expect(await paperScale()).toBeCloseTo(afterZoom, 5);
  } finally {
    await page.request.delete(`/api/page?path=${encodeURIComponent(created.path)}`);
  }
});

test("music page keeps ink aligned through reload, full screen, and print", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1024, height: 768 });
  const title = `sn415-melody-${Date.now()}`;
  const response = await page.request.post("/api/page", {
    data: { notebookPath: "Personal Notebook", sectionPath: "Personal Notebook/Quick Notes", title, noteType: "music" },
  });
  expect(response.status()).toBe(201);
  const { page: created } = await response.json() as { page: { path: string; noteType: string } };
  expect(created.noteType).toBe("music");

  await page.goto(`/?page=${encodeURIComponent(created.path)}`);
  await expect(page.getByTestId("app-shell")).toBeVisible();
  const music = page.getByTestId("music-page");
  await expect(music).toBeVisible({ timeout: 20000 });
  await expect(music.locator(".music-staff__line")).toHaveCount(50);
  await music.getByRole("button", { name: "Full screen" }).click();
  await expect(music).toHaveClass(/music-page--fullscreen/);
  await expect(music.locator(standaloneCanvasSelector)).toBeVisible({ timeout: 15000 });

  const paper = music.locator(".music-page__paper");
  const box = await paper.boundingBox();
  expect(box).not.toBeNull();
  await page.keyboard.press("d");
  await page.mouse.move(box!.x + box!.width * 0.32, box!.y + box!.height * 0.24);
  await page.mouse.down();
  await page.mouse.move(box!.x + box!.width * 0.48, box!.y + box!.height * 0.22, { steps: 16 });
  await page.mouse.up();
  await expect.poll(async () => (await readNoteInk(page.request, created.path)).origins.length).toBe(1);
  const { origins: [origin] } = await readNoteInk(page.request, created.path);
  expect(Math.hypot(origin.x - 794 * 0.32, origin.y - 1123 * 0.24)).toBeLessThan(8);
  await page.screenshot({ path: testInfo.outputPath("tablet-fullscreen-ink.png") });

  await page.reload();
  await expect(page.getByTestId("music-page")).toBeVisible({ timeout: 20000 });
  const ink = music.locator(strokePathSelector).last();
  await expect(ink).toBeVisible({ timeout: 15000 });
  await page.emulateMedia({ media: "print" });
  await expect(music.getByLabel("Grand staff music paper")).toBeVisible();
  await expect(music.locator(".music-staff__line")).toHaveCount(50);
  await expect(ink).toBeVisible();
  await expect.poll(async () => (await paper.boundingBox())?.width).toBeCloseTo(794, 0);
  await expect.poll(async () => {
    const printPaper = (await paper.boundingBox())!;
    const printInk = (await ink.boundingBox())!;
    return Math.hypot(printInk.x - printPaper.x - 794 * 0.32, printInk.y - printPaper.y - 1123 * 0.22);
  }).toBeLessThan(8);
  await page.screenshot({ path: testInfo.outputPath("print-staff-ink.png"), fullPage: true });
  await page.pdf({ path: testInfo.outputPath("music-page.pdf"), format: "A4", printBackground: true });
  await page.request.delete(`/api/page?path=${encodeURIComponent(created.path)}`);
});

test("music page stores ink in paper coordinates when the paper is scaled down", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 600, height: 900 });
  const title = `sn415-narrow-${Date.now()}`;
  const response = await page.request.post("/api/page", {
    data: { notebookPath: "Personal Notebook", sectionPath: "Personal Notebook/Quick Notes", title, noteType: "music" },
  });
  expect(response.status()).toBe(201);
  const { page: created } = await response.json() as { page: { path: string } };

  await page.goto(`/?page=${encodeURIComponent(created.path)}`);
  const music = page.getByTestId("music-page");
  await expect(music).toBeVisible({ timeout: 20000 });
  await expect(music.locator(standaloneCanvasSelector)).toBeVisible({ timeout: 15000 });
  const paper = music.locator(".music-page__paper");
  const box = (await paper.boundingBox())!;
  expect(box.width).toBeLessThan(794 - 50);

  // Start the stroke at a known fraction of the visible paper.
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.3);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.3, { steps: 12 });
  await page.mouse.up();

  await expect.poll(async () => (await readNoteInk(page.request, created.path)).origins.length).toBe(1);
  const { origins: [origin] } = await readNoteInk(page.request, created.path);
  expect(Math.abs(origin.x - 794 * 0.5)).toBeLessThan(12);
  expect(Math.abs(origin.y - 1123 * 0.3)).toBeLessThan(12);
  const ink = music.locator(renderedStrokeSelector);
  const beforeZoom = await ink.boundingBox();
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -120);
  await page.keyboard.up("Control");
  await expect.poll(() => ink.boundingBox()).toEqual(beforeZoom);
  await page.screenshot({ path: testInfo.outputPath("narrow-scaled-ink.png") });
  await page.request.delete(`/api/page?path=${encodeURIComponent(created.path)}`);
});

test("sidebar page-pane blank menu and page right-click menu create music pages", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop two-pane sidebar menus");
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const title = `sn415-parent-${Date.now()}`;
  const response = await page.request.post("/api/page", {
    data: { notebookPath: "Personal Notebook", sectionPath: "Personal Notebook/Quick Notes", title },
  });
  expect(response.status()).toBe(201);
  const { page: parent } = await response.json() as { page: { path: string } };

  await page.goto(`/?page=${encodeURIComponent(parent.path)}`);
  await expect(page.getByTestId("app-shell")).toBeVisible();
  const row = page.getByTestId(`page-${parent.path}`);
  await expect(row).toBeVisible({ timeout: 20000 });

  // Page right-click -> New child music page.
  await row.click({ button: "right" });
  const pageMenu = page.getByTestId(`page-context-menu-${parent.path}`);
  await expect(pageMenu).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("page-context-menu-music.png") });
  const createChild = page.waitForResponse((r) => r.url().includes("/api/page") && r.request().method() === "POST" && r.status() === 201);
  await pageMenu.getByTestId(`page-context-create-music-${parent.path}`).click();
  const child = await createChild;
  expect(child.request().postDataJSON()).toMatchObject({ noteType: "music", parentId: parent.path, sectionPath: "Personal Notebook/Quick Notes" });
  await expect(page.getByTestId("music-page")).toBeVisible({ timeout: 20000 });

  // Page pane blank space -> New music page in the scoped section.
  const pagePane = page.getByTestId("tree-sidebar-rail");
  const paneBox = (await pagePane.boundingBox())!;
  await page.mouse.click(paneBox.x + paneBox.width / 2, paneBox.y + paneBox.height - 24, { button: "right" });
  const blankMenu = page.getByTestId("sidebar-blank-context-menu");
  await expect(blankMenu).toHaveAttribute("data-pane", "page-tree");
  await expect(blankMenu.getByTestId("blank-menu-new-music")).toBeEnabled();
  await page.screenshot({ path: testInfo.outputPath("blank-context-menu-music.png") });
  const createBlank = page.waitForResponse((r) => r.url().includes("/api/page") && r.request().method() === "POST" && r.status() === 201);
  await blankMenu.getByTestId("blank-menu-new-music").click();
  const blank = await createBlank;
  expect(blank.request().postDataJSON()).toMatchObject({ noteType: "music", notebookPath: "Personal Notebook" });
  await expect(page.getByTestId("music-page")).toBeVisible({ timeout: 20000 });
});

test("SN-417: continuation page is added immediately after current, prev/next navigates, and ink persists independently after reload", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });

  // Create the first music page.
  const title = `sn417-song-${Date.now()}`;
  const r1 = await page.request.post("/api/page", {
    data: { notebookPath: "Personal Notebook", sectionPath: "Personal Notebook/Quick Notes", title, noteType: "music" },
  });
  expect(r1.status()).toBe(201);
  const { page: page1 } = await r1.json() as { page: { path: string } };

  // Open the first page.
  await page.goto(`/?page=${encodeURIComponent(page1.path)}`);
  const music = page.getByTestId("music-page");
  await expect(music).toBeVisible({ timeout: 20_000 });

  // Add a continuation from the music page view.
  const addBtn = music.getByTestId("music-add-page");
  await expect(addBtn).toBeVisible({ timeout: 10_000 });
  const page2Response = page.waitForResponse(
    (r) => r.url().includes("/api/page") && r.request().method() === "POST" && r.status() === 201
  );
  await addBtn.click();
  const page2Created = await page2Response;
  const { page: page2 } = await page2Created.json() as { page: { path: string; title: string } };

  // Should auto-navigate to the new page.
  await expect(page.getByTestId("music-page")).toBeVisible({ timeout: 20_000 });

  // Page 2 should be titled as a continuation.
  expect(page2.title).toMatch(/page 2/i);

  // Verify prev/next nav appears on page 2.
  const prevBtn = music.getByTestId("music-prev-page");
  const nextBtn = music.getByTestId("music-next-page");
  await expect(prevBtn).toBeVisible({ timeout: 10_000 });
  await expect(nextBtn).toBeVisible({ timeout: 5_000 });
  await expect(prevBtn).not.toBeDisabled();
  await expect(nextBtn).toBeDisabled();

  // Draw a stroke on page 2.
  await expect(music.locator(standaloneCanvasSelector)).toBeVisible({ timeout: 15_000 });
  const paperBox2 = (await music.locator(".music-page__paper").boundingBox())!;
  await page.mouse.move(paperBox2.x + paperBox2.width * 0.4, paperBox2.y + paperBox2.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(paperBox2.x + paperBox2.width * 0.6, paperBox2.y + paperBox2.height * 0.5, { steps: 12 });
  await page.mouse.up();
  // Turn the page while the committed stroke is still in the autosave debounce.
  await prevBtn.click();
  await expect(page.getByTestId("music-page")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".music-page__name")).toHaveText(title, { timeout: 10_000 });

  // Verify page 1's ink sidecar has no shapes (ink is independent).
  expect((await readNoteInk(page.request, page1.path)).origins).toHaveLength(0);
  expect((await readNoteInk(page.request, page2.path)).origins).toHaveLength(1);

  // Page 1 shows no Prev button and an enabled Next button.
  const prevOnPage1 = music.getByTestId("music-prev-page");
  const nextOnPage1 = music.getByTestId("music-next-page");
  await expect(prevOnPage1).toBeDisabled();
  await expect(nextOnPage1).not.toBeDisabled();

  // After reload, page 2 ink persists.
  await page.goto(`/?page=${encodeURIComponent(page2.path)}`);
  await expect(page.getByTestId("music-page")).toBeVisible({ timeout: 20_000 });
  await expect(music.locator(renderedStrokeSelector)).toBeVisible({ timeout: 15_000 });

  // Clean up.
  await page.request.delete(`/api/page?path=${encodeURIComponent(page2.path)}`);
  await page.request.delete(`/api/page?path=${encodeURIComponent(page1.path)}`);
});

test("page ellipsis converts text and music, and Add Page chevron chooses a type", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const title = `sn415-convert-${Date.now()}`;
  const response = await page.request.post("/api/page", {
    data: { notebookPath: "Personal Notebook", sectionPath: "Personal Notebook/Quick Notes", title },
  });
  expect(response.status()).toBe(201);
  const { page: created } = await response.json() as { page: { path: string } };
  let addedPath: string | null = null;
  try {
    await page.goto(`/?page=${encodeURIComponent(created.path)}`);
    const row = page.getByTestId(`page-${created.path}`);
    await expect(row).toBeVisible({ timeout: 20_000 });
    await row.locator("button[data-page-menu]").click();
    const convertedToMusic = page.waitForResponse((result) => result.url().endsWith("/api/page") && result.request().method() === "PATCH" && result.request().postDataJSON()?.action === "convertType");
    await page.getByTestId(`page-convert-${created.path}`).click();
    expect((await convertedToMusic).request().postDataJSON().noteType).toBe("music");
    await expect(page.getByTestId("music-page")).toBeVisible({ timeout: 20_000 });

    await row.locator("button[data-page-menu]").click();
    const convertedToText = page.waitForResponse((result) => result.url().endsWith("/api/page") && result.request().method() === "PATCH" && result.request().postDataJSON()?.action === "convertType");
    await page.getByTestId(`page-convert-${created.path}`).click();
    expect((await convertedToText).request().postDataJSON().noteType).toBe("text");
    await expect(page.getByTestId("annotated-editor-panel")).toBeVisible({ timeout: 20_000 });

    await page.getByTestId("page-pane-add-type").click();
    const createdMusic = page.waitForResponse((result) => result.url().endsWith("/api/page") && result.request().method() === "POST" && result.request().postDataJSON()?.noteType === "music");
    await page.getByRole("menuitem", { name: "Music page" }).click();
    const added = await createdMusic;
    expect(added.status()).toBe(201);
    addedPath = ((await added.json()) as { page: { path: string } }).page.path;
    await expect(page.getByTestId("music-page")).toBeVisible({ timeout: 20_000 });
  } finally {
    if (addedPath) await page.request.delete(`/api/page?path=${encodeURIComponent(addedPath)}`);
    await page.request.delete(`/api/page?path=${encodeURIComponent(created.path)}`);
  }
});
