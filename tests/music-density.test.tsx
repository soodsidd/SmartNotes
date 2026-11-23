import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PATCH } from "@/app/api/page/route";
import { MusicStaff } from "@/components/music-staff";
import { createPage, readPage, saveInkScene } from "@/server/vault/pages";

function densityRequest(pagePath: string, musicDensity: string) {
  return PATCH(new Request("http://localhost/api/page", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "musicDensity", path: pagePath, musicDensity }),
  }));
}

it("persists density through the song chain and leaves ink coordinates untouched", async () => {
  const previousVault = process.env.SMART_NOTES_VAULT;
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sn-427-density-"));
  process.env.SMART_NOTES_VAULT = root;
  try {
    await fs.mkdir(path.join(root, "Notebook", "Section"), { recursive: true });
    const first = await createPage({ sectionPath: "Notebook/Section", title: "Song", noteType: "music" });
    const second = await createPage({ sectionPath: "Notebook/Section", title: "Song (page 2)", noteType: "music", parentId: first.path });
    const other = await createPage({ sectionPath: "Notebook/Section", title: "Other song", noteType: "music" });
    const scene = { document: { store: { "shape:note": { typeName: "shape", x: 120, y: 145 } } } };
    await saveInkScene(second.path, scene);
    const inkPath = path.join(root, second.path.replace(/\.html$/, ".ink.json"));
    const beforeInk = await fs.readFile(inkPath);
    const beforeBody = (await readPage(second.path)).body;

    expect((await densityRequest(second.path, "dense")).status).toBe(200);
    expect((await readPage(first.path)).metadata.music_density).toBe("dense");
    expect((await readPage(second.path)).metadata.music_density).toBe("dense");
    expect((await readPage(other.path)).metadata.music_density).toBeUndefined();
    expect((await fs.readFile(inkPath)).equals(beforeInk)).toBe(true);
    expect((await readPage(second.path)).body).toBe(beforeBody);

    const third = await createPage({ sectionPath: "Notebook/Section", title: "Song (page 3)", noteType: "music", parentId: first.path });
    expect((await readPage(third.path)).metadata.music_density).toBe("dense");
    expect((await densityRequest(first.path, "normal")).status).toBe(200);
    for (const page of [first, second, third]) expect((await readPage(page.path)).metadata.music_density).toBeUndefined();
    expect((await fs.readFile(inkPath)).equals(beforeInk)).toBe(true);
    expect((await densityRequest(first.path, "invalid")).status).toBe(400);
  } finally {
    if (previousVault === undefined) delete process.env.SMART_NOTES_VAULT;
    else process.env.SMART_NOTES_VAULT = previousVault;
    await fs.rm(root, { recursive: true, force: true });
  }
});

it("renders each preset deterministically with more systems and measures", () => {
  const normal = renderToStaticMarkup(<MusicStaff title="Song" density="normal" />);
  const compact = renderToStaticMarkup(<MusicStaff title="Song" density="compact" />);
  const dense = renderToStaticMarkup(<MusicStaff title="Song" density="dense" />);
  expect(normal.match(/<g>/g)).toHaveLength(5);
  expect(compact.match(/<g>/g)).toHaveLength(6);
  expect(dense.match(/<g>/g)).toHaveLength(7);
  expect(normal.match(/music-staff__line/g)).toHaveLength(50);
  expect(compact.match(/music-staff__line/g)).toHaveLength(72);
  expect(dense.match(/music-staff__line/g)).toHaveLength(91);
  expect(renderToStaticMarkup(<MusicStaff title="Song" density="normal" />)).toBe(normal);
  expect(renderToStaticMarkup(<MusicStaff title="Song" density="compact" />)).toBe(compact);
  expect(renderToStaticMarkup(<MusicStaff title="Song" density="dense" />)).toBe(dense);
});
