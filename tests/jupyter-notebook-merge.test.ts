const { notebookMergeRules } = require("../server/jupyter-notebook-merge");
const { merge } = notebookMergeRules();

const markdown = (id: string, source = id, metadata = {}) => ({ id, cell_type: "markdown", source, metadata });
const code = (id: string, output?: string, metadata = {}) => ({
  id,
  cell_type: "code",
  source: `print("${id}")`,
  metadata,
  execution_count: output === undefined ? null : 3,
  outputs: output === undefined ? [] : [{ output_type: "stream", name: "stdout", text: output }],
});
const notebook = (...cells: object[]) => ({ cells, metadata: {}, nbformat: 4, nbformat_minor: 5 });

describe("Companion notebook three-way merge", () => {
  it("combines unrelated source edits, newly added cells, and saved outputs", () => {
    const before = notebook(markdown("notes"), code("existing", "leave this"));
    const local = notebook(markdown("notes", "owner's work"), code("existing", "leave this"), markdown("owner-insert"));
    const disk = notebook(markdown("notes"), code("existing", "leave this"), code("companion-insert", "new result"));
    const result = merge(before, local, disk);
    expect(result.conflicts).toEqual([]);
    expect(result.document.cells).toEqual([
      markdown("notes", "owner's work"), code("existing", "leave this"),
      code("companion-insert", "new result"), markdown("owner-insert"),
    ]);
    expect(result.disk.cells[0]).toEqual(markdown("notes"));
  });

  it("names only the overlapping field and keeps independent cell and metadata changes with either choice", () => {
    const before = notebook(markdown("notes"), code("run"));
    const local = notebook(markdown("notes", "mine", { owner: true }), code("run"));
    const disk = notebook(markdown("notes", "theirs", { companion: true }), code("run", "result"));
    expect(merge(before, local, disk).conflicts).toEqual([
      { id: "notes", position: 0, field: "Source", initial: "notes", mine: "mine", theirs: "theirs" },
    ]);
    for (const [choice, source] of [["owner", "mine"], ["companion", "theirs"]]) {
      const result = merge(before, local, disk, () => choice);
      expect(result.conflicts).toEqual([]);
      expect(result.document.cells).toEqual([
        markdown("notes", source, { owner: true, companion: true }), code("run", "result"),
      ]);
    }
  });

  it("keeps local outputs paired with their count and asks on conflicting output changes", () => {
    const before = notebook(code("run", "old"));
    const local = notebook({ ...code("run", "mine"), execution_count: 4 });
    const disk = notebook({ ...code("run", "theirs"), execution_count: 5 });
    expect(merge(before, local, disk).conflicts).toEqual([
      expect.objectContaining({ id: "run", position: 0, field: "Outputs" }),
    ]);
    expect(merge(before, local, disk, () => "companion").document.cells).toEqual(disk.cells);
  });

  it("treats equivalent source and stream representations and transient trust as the same content", () => {
    const baseline = notebook(code("run", "old"));
    const local = notebook(code("run", "new", { trusted: true }));
    const disk = notebook({
      ...code("run", "new"),
      source: ['print("run")'],
      outputs: [{ text: ["new"], name: "stdout", output_type: "stream" }],
    });
    expect(merge(baseline, local, disk).conflicts).toEqual([]);
    expect(merge(baseline, local, disk).document.cells).toEqual([code("run", "new")]);
  });

  it("keeps disjoint reorders and asks when an edited cell was deleted", () => {
    const cells = ["a", "b", "c", "d"].map((id) => markdown(id));
    const [a, b, c, d] = cells;
    const before = notebook(...cells);
    const result = merge(before, notebook(b, a, c, d), notebook(a, b, d, c));
    expect(result.conflicts).toEqual([]);
    expect(result.document.cells).toEqual([b, a, d, c]);
    expect(merge(before, notebook(a, markdown("b", "mine"), c, d), notebook(a, c, d)).conflicts).toEqual([
      expect.objectContaining({ id: "b", position: 1, field: "Cell contents", theirs: undefined }),
    ]);
  });

  it("matches pre-4.5 cells by content and neighboring anchors", () => {
    const before = notebook(markdown("notes"), code("existing", "leave this"), markdown("tail"));
    const local = notebook(markdown("notes", "mine"), code("existing", "leave this"), markdown("tail"));
    const disk = notebook(
      { cell_type: "markdown", source: ["notes"], metadata: {} },
      { ...code("existing", "new output"), id: undefined },
      { cell_type: "markdown", source: ["tail"], metadata: {} },
      { ...code("new", "new cell output"), id: undefined }
    );
    const result = merge(before, local, disk);
    expect(result.conflicts).toEqual([]);
    expect(result.document.cells).toEqual([
      markdown("notes", "mine"), code("existing", "new output"), markdown("tail"),
      { ...code("new", "new cell output"), id: expect.any(String) },
    ]);
  });
});
