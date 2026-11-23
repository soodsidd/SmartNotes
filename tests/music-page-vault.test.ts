import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createPage, deletePage, readInkScene, readVaultTree, saveInkScene } from "@/server/vault/pages";
import { filterMusicChain } from "@/lib/music-chain";
import { POST } from "@/app/api/page/route";

it("creates a music page through the page API and reloads its ink sidecar", async () => {
  const previousVault = process.env.SMART_NOTES_VAULT;
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sn-415-music-"));
  process.env.SMART_NOTES_VAULT = root;
  try {
    await fs.mkdir(path.join(root, "Notebook", "Section"), { recursive: true });
    const response = await POST(new Request("http://localhost/api/page", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sectionPath: "Notebook/Section", title: "Melody", noteType: "music" }),
    }));
    expect(response.status).toBe(201);
    const { page } = await response.json() as { page: { path: string; noteType: string } };
    expect(page.noteType).toBe("music");
    const source = await fs.readFile(path.join(root, page.path), "utf8");
    expect(source).toContain("note_type: music");
    const scene = { document: { store: { "shape:note": { typeName: "shape", x: 120, y: 145 } } } };
    await saveInkScene(page.path, scene);
    expect((await readInkScene(page.path)).scene).toEqual(scene);
    const tree = await readVaultTree({ skipCache: true });
    const pages = tree.tree.flatMap((notebook) => [...notebook.pages, ...notebook.sections.flatMap((section) => section.pages)]);
    expect(pages.find((entry) => entry.path === page.path)?.noteType).toBe("music");
  } finally {
    if (previousVault === undefined) delete process.env.SMART_NOTES_VAULT;
    else process.env.SMART_NOTES_VAULT = previousVault;
    await fs.rm(root, { recursive: true, force: true });
  }
});

it("deletes a middle music page and keeps its neighbors navigable", async () => {
  const previousVault = process.env.SMART_NOTES_VAULT;
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sn-426-middle-"));
  process.env.SMART_NOTES_VAULT = root;
  try {
    await fs.mkdir(path.join(root, "Notebook", "Section"), { recursive: true });
    const first = await createPage({ sectionPath: "Notebook/Section", title: "Song", noteType: "music" });
    const middle = await createPage({ sectionPath: "Notebook/Section", title: "Song (page 2)", noteType: "music", parentId: first.path });
    const last = await createPage({ sectionPath: "Notebook/Section", title: "Song (page 3)", noteType: "music", parentId: first.path });
    await deletePage(middle.path);
    const { tree } = await readVaultTree({ skipCache: true });
    const pages = tree.flatMap((notebook) => [...notebook.pages, ...notebook.sections.flatMap((section) => section.pages)]);
    expect(filterMusicChain(pages, first).map((page) => page.path)).toEqual([first.path, last.path]);
    await expect(fs.stat(path.join(root, middle.path))).rejects.toMatchObject({ code: "ENOENT" });
  } finally {
    if (previousVault === undefined) delete process.env.SMART_NOTES_VAULT;
    else process.env.SMART_NOTES_VAULT = previousVault;
    await fs.rm(root, { recursive: true, force: true });
  }
});

it("promotes the next music page when deleting the song anchor", async () => {
  const previousVault = process.env.SMART_NOTES_VAULT;
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sn-426-anchor-"));
  process.env.SMART_NOTES_VAULT = root;
  try {
    await fs.mkdir(path.join(root, "Notebook", "Section"), { recursive: true });
    const first = await createPage({ sectionPath: "Notebook/Section", title: "Song", noteType: "music" });
    const middle = await createPage({ sectionPath: "Notebook/Section", title: "Song (page 2)", noteType: "music", parentId: first.path });
    const last = await createPage({ sectionPath: "Notebook/Section", title: "Song (page 3)", noteType: "music", parentId: first.path });
    await deletePage(first.path);
    const { tree } = await readVaultTree({ skipCache: true });
    const pages = tree.flatMap((notebook) => [...notebook.pages, ...notebook.sections.flatMap((section) => section.pages)]);
    expect(pages.find((page) => page.path === middle.path)?.parentId).toBeNull();
    expect(pages.find((page) => page.path === last.path)?.parentId).toBe(middle.path);
    expect(filterMusicChain(pages, middle).map((page) => page.path)).toEqual([middle.path, last.path]);
  } finally {
    if (previousVault === undefined) delete process.env.SMART_NOTES_VAULT;
    else process.env.SMART_NOTES_VAULT = previousVault;
    await fs.rm(root, { recursive: true, force: true });
  }
});
