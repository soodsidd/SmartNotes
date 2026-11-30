// ---------------------------------------------------------------------------
// SN-432: Companion view reveal
//
// `page_reveal` lets Companion show the owner where it is pointing: scroll a
// rich-text page to a block, or a Jupyter notebook to a cell. The request
// travels over the same Companion→app socket channel as `app_send`; the
// browser opens the page when needed, waits for it (including JupyterLab frame
// readiness), then scrolls. Navigation only: nothing here edits content, and
// a reveal never moves the view while the owner is typing.
//
// This module holds the shared contract plus the pure decisions (target
// parsing, block resolution, open-then-scroll sequencing) so they are unit
// testable without a DOM editor or a live Lab frame.
// ---------------------------------------------------------------------------

import { sameDeepWorkRootPath } from "@/lib/deep-work-refresh";

export type CompanionRevealBlockTarget = {
  kind: "block";
  /** Heading text: exact (case/whitespace-insensitive) match first, then a contains match. */
  heading?: string;
  /** Text snippet from page_get output; matches the block whose text contains it. */
  text?: string;
  /** Zero-based top-level block index. */
  blockIndex?: number;
  /** 1-based occurrence when several blocks match (default 1). */
  occurrence?: number;
};

export type CompanionRevealCellTarget = {
  kind: "cell";
  cellId: string | null;
  cellIndex: number | null;
};

export type CompanionRevealTarget = CompanionRevealBlockTarget | CompanionRevealCellTarget;

export interface CompanionRevealRequest {
  requestId: string;
  path: string;
  target: CompanionRevealTarget;
  timeoutMs: number;
  /**
   * SN-432 Deep Work: real root of the capability's workspace. When set, `path`
   * is a workspace-relative .ipynb inside the owner's open Deep Work Lab rather
   * than a vault page, and no page is opened.
   */
  workspaceRoot?: string;
}

export type CompanionRevealErrorCode =
  | "OWNER_TYPING"
  | "PAGE_NOT_FOUND"
  | "PAGE_OPEN_TIMEOUT"
  | "EDITOR_TIMEOUT"
  | "BLOCK_NOT_FOUND"
  | "CELL_NOT_FOUND"
  | "JUPYTER_TIMEOUT"
  | "JUPYTER_BLOCKED"
  | "WORKSPACE_NOT_OPEN"
  | "UNSUPPORTED_PAGE";

export type CompanionRevealResult =
  | {
      ok: true;
      path: string;
      /** True when the page was not active and the reveal opened it first. */
      opened: boolean;
      /** True when the caret/active cell moved to the target (not just scrolled). */
      focused: boolean;
      block?: { index: number; type: string; text: string };
      cell?: { index: number | null; id: string | null };
    }
  | { ok: false; code: CompanionRevealErrorCode | string; error: string };

/** A reveal handed to a mounted Jupyter frame (SN-432). `workspacePath` only for Deep Work frames. */
export interface CompanionFrameReveal {
  requestId: string;
  expiresAt: number;
  cellId: string | null;
  cellIndex: number | null;
  workspacePath?: string | null;
}

/** A page-owned Lab session is rooted at the page's .jupyter folder; mirrors JUPYTER_NOTEBOOK_FILE_NAME. */
export const COMPANION_REVEAL_PAGE_NOTEBOOK = "notebook.ipynb";
export const COMPANION_REVEAL_TEXT_MAX = 500;
export const COMPANION_REVEAL_MAX_TIMEOUT_MS = 60_000;
/** A keystroke within this window counts as the owner actively typing. */
export const COMPANION_REVEAL_TYPING_WINDOW_MS = 1500;

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function boundedText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim();
  return text && text.length <= COMPANION_REVEAL_TEXT_MAX ? text : null;
}

function boundedIndex(value: unknown, max = 1_000_000): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= max ? value : null;
}

/**
 * Validate a reveal target. Block targets need exactly one of heading, text,
 * or blockIndex; cell targets need a cell id and/or index. Returns an error
 * string for a malformed target so callers can surface it verbatim.
 */
export function parseCompanionRevealTarget(value: unknown): CompanionRevealTarget | string {
  if (!isRecord(value)) return "Reveal target is missing.";
  if (value.kind === "cell") {
    const cellId = value.cellId === undefined || value.cellId === null ? null : boundedText(value.cellId);
    if (value.cellId !== undefined && value.cellId !== null && cellId === null) return "cellId must be a non-empty string.";
    const cellIndex = value.cellIndex === undefined || value.cellIndex === null ? null : boundedIndex(value.cellIndex);
    if (value.cellIndex !== undefined && value.cellIndex !== null && cellIndex === null) return "cellIndex must be a non-negative integer.";
    if (cellId === null && cellIndex === null) return "Provide cellId or cellIndex to reveal a notebook cell.";
    return { kind: "cell", cellId, cellIndex };
  }
  if (value.kind !== "block") return "Reveal target kind must be block or cell.";
  const heading = value.heading === undefined ? null : boundedText(value.heading);
  const text = value.text === undefined ? null : boundedText(value.text);
  const blockIndex = value.blockIndex === undefined ? null : boundedIndex(value.blockIndex);
  if (value.heading !== undefined && heading === null) return `heading must be non-empty text of at most ${COMPANION_REVEAL_TEXT_MAX} characters.`;
  if (value.text !== undefined && text === null) return `text must be non-empty text of at most ${COMPANION_REVEAL_TEXT_MAX} characters.`;
  if (value.blockIndex !== undefined && blockIndex === null) return "blockIndex must be a non-negative integer.";
  const provided = [heading, text, blockIndex].filter((entry) => entry !== null).length;
  if (provided !== 1) return "Provide exactly one of heading, text, or blockIndex to reveal a page block.";
  const occurrence = value.occurrence === undefined ? 1 : boundedIndex(value.occurrence, 10_000);
  if (occurrence === null || occurrence < 1) return "occurrence must be a positive integer.";
  return {
    kind: "block",
    ...(heading !== null ? { heading } : {}),
    ...(text !== null ? { text } : {}),
    ...(blockIndex !== null ? { blockIndex } : {}),
    ...(occurrence !== 1 ? { occurrence } : {}),
  };
}

export function parseCompanionRevealRequest(value: unknown): CompanionRevealRequest | null {
  if (!isRecord(value)) return null;
  const requestId = typeof value.requestId === "string" && value.requestId && value.requestId.length <= 200 ? value.requestId : null;
  const path = typeof value.path === "string" && value.path && value.path.length <= 1024 ? value.path : null;
  const target = parseCompanionRevealTarget(value.target);
  if (!requestId || !path || typeof target === "string") return null;
  const timeoutMs = typeof value.timeoutMs === "number" && Number.isFinite(value.timeoutMs)
    ? Math.min(COMPANION_REVEAL_MAX_TIMEOUT_MS, Math.max(1, Math.round(value.timeoutMs)))
    : 15_000;
  const workspaceRoot = typeof value.workspaceRoot === "string" && value.workspaceRoot && value.workspaceRoot.length <= 4096
    ? value.workspaceRoot
    : null;
  if (workspaceRoot && target.kind !== "cell") return null;
  return { requestId, path, target, timeoutMs, ...(workspaceRoot ? { workspaceRoot } : {}) };
}

// ---- Block resolution (rich-text pages) -----------------------------------

/** One top-level editor block, as the editor exposes it for resolution. */
export interface CompanionRevealBlock {
  index: number;
  type: string;
  text: string;
}

function normalizeForMatch(value: string): string {
  return value.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
}

export type CompanionRevealBlockResolution =
  | { ok: true; block: CompanionRevealBlock }
  | { ok: false; code: "BLOCK_NOT_FOUND"; error: string };

/**
 * Resolve a block target against the page's top-level blocks. Heading text is
 * matched exactly first (so "Results" does not land on "Results appendix"),
 * then by containment; `occurrence` picks among repeated matches.
 */
export function resolveCompanionRevealBlock(
  blocks: readonly CompanionRevealBlock[],
  target: CompanionRevealBlockTarget
): CompanionRevealBlockResolution {
  const occurrence = target.occurrence ?? 1;
  const pick = (matches: CompanionRevealBlock[], what: string): CompanionRevealBlockResolution => {
    const block = matches[occurrence - 1];
    if (block) return { ok: true, block };
    return {
      ok: false,
      code: "BLOCK_NOT_FOUND",
      error: matches.length
        ? `Only ${matches.length} block${matches.length === 1 ? "" : "s"} match ${what}; occurrence ${occurrence} does not exist.`
        : `No block on this page matches ${what}.`,
    };
  };

  if (target.blockIndex !== undefined) {
    const block = blocks.find((entry) => entry.index === target.blockIndex);
    return block
      ? { ok: true, block }
      : { ok: false, code: "BLOCK_NOT_FOUND", error: `Block index ${target.blockIndex} is out of range (the page has ${blocks.length} blocks).` };
  }
  if (target.heading !== undefined) {
    const wanted = normalizeForMatch(target.heading.replace(/^#+\s*/, ""));
    const headings = blocks.filter((block) => block.type === "heading");
    const exact = headings.filter((block) => normalizeForMatch(block.text) === wanted);
    if (exact.length) return pick(exact, `heading "${target.heading}"`);
    return pick(headings.filter((block) => normalizeForMatch(block.text).includes(wanted)), `heading "${target.heading}"`);
  }
  const wanted = normalizeForMatch(target.text ?? "");
  return pick(blocks.filter((block) => wanted && normalizeForMatch(block.text).includes(wanted)), `text "${target.text}"`);
}

// ---- Open-then-scroll sequencing ------------------------------------------

export interface CompanionRevealDeps {
  /** Path of the page currently shown in the viewport, or null. */
  activePath: () => string | null;
  /** True while the owner is typing in Smart Notes (keystroke within the typing window). */
  ownerTyping: () => boolean;
  /** Ask the shell to open the page in the viewport. Resolves when navigation was requested. */
  openPage: (path: string) => Promise<void> | void;
  /** Resolve true once `ready()` holds, or false after `timeoutMs`. */
  waitFor: (ready: () => boolean, timeoutMs: number) => Promise<boolean>;
  /** True once the active page's rich-text editor has mounted the target page. */
  editorReady: (path: string) => boolean;
  /** Scroll/highlight a block in the mounted editor. */
  revealBlock: (target: CompanionRevealBlockTarget, options: { focus: boolean }) => CompanionRevealResult;
  /** Ask the visible Jupyter frame to reveal a cell; resolves with its outcome or a timeout error. */
  revealCell: (path: string, target: CompanionRevealCellTarget, timeoutMs: number) => Promise<CompanionRevealResult>;
  /**
   * SN-432 Deep Work: ask the open Deep Work Lab rooted at `workspaceRoot` to
   * open/activate `path` in place (no remount) and reveal the cell.
   */
  revealWorkspaceCell: (
    workspaceRoot: string,
    path: string,
    target: CompanionRevealCellTarget,
    timeoutMs: number
  ) => Promise<CompanionRevealResult>;
  now: () => number;
}

function fail(code: CompanionRevealErrorCode, error: string): CompanionRevealResult {
  return { ok: false, code, error };
}

/**
 * Run one reveal: refuse while the owner is typing, open the page if it is
 * not active, wait for it to mount (editor or Jupyter frame), then reveal.
 * Every wait is bounded by the request deadline and fails with a clear code.
 */
export async function runCompanionReveal(
  request: CompanionRevealRequest,
  deps: CompanionRevealDeps
): Promise<CompanionRevealResult> {
  const deadline = deps.now() + request.timeoutMs;
  const remaining = () => Math.max(0, deadline - deps.now());

  if (request.workspaceRoot) {
    // Deep Work: the Lab owns which file is active; never navigate pages.
    if (request.target.kind !== "cell") return fail("UNSUPPORTED_PAGE", "Deep Work reveals target a notebook cell.");
    return deps.revealWorkspaceCell(request.workspaceRoot, request.path, request.target, remaining());
  }

  if (deps.ownerTyping()) {
    return fail("OWNER_TYPING", "The owner is typing, so the view was not moved. Mention the location in your reply instead, or try again later.");
  }

  let opened = false;
  if (deps.activePath() !== request.path) {
    opened = true;
    await deps.openPage(request.path);
    const arrived = await deps.waitFor(() => deps.activePath() === request.path, remaining());
    if (!arrived) {
      return fail("PAGE_OPEN_TIMEOUT", `Smart Notes did not open ${request.path} in time, so nothing was scrolled.`);
    }
  }

  if (request.target.kind === "cell") {
    const result = await deps.revealCell(request.path, request.target, remaining());
    return result.ok ? { ...result, opened } : result;
  }

  const ready = await deps.waitFor(() => deps.editorReady(request.path), remaining());
  if (!ready) {
    return fail("EDITOR_TIMEOUT", `The editor for ${request.path} did not finish loading in time, so nothing was scrolled.`);
  }
  // Re-check: the owner may have started typing while the page opened.
  const focus = !deps.ownerTyping();
  const result = deps.revealBlock(request.target, { focus });
  return result.ok ? { ...result, opened } : result;
}

/** Poll-based waitFor used by the browser shell (state lands via React renders). */
export function pollUntil(ready: () => boolean, timeoutMs: number, intervalMs = 100): Promise<boolean> {
  return new Promise((resolve) => {
    if (ready()) {
      resolve(true);
      return;
    }
    const started = Date.now();
    const timer = setInterval(() => {
      if (ready()) {
        clearInterval(timer);
        resolve(true);
      } else if (Date.now() - started >= timeoutMs) {
        clearInterval(timer);
        resolve(false);
      }
    }, intervalMs);
  });
}

/**
 * SN-432 Deep Work: can this window take a workspace reveal? Only a window
 * whose visible Jupyter surface is the Deep Work Lab with a live session
 * rooted at the capability's folder qualifies ("ready"). A Deep Work surface
 * whose session root has not resolved yet is "waiting"; anything else is
 * "not-open", which the window reports as a decline so another window can win.
 */
export function deepWorkRevealReadiness(input: {
  deepWorkActive: boolean;
  jupyterVisible: boolean;
  sessionRootPath: string | null | undefined;
  requestRoot: string;
}): "ready" | "waiting" | "not-open" {
  if (!input.deepWorkActive || !input.jupyterVisible) return "not-open";
  if (!input.sessionRootPath) return "waiting";
  return sameDeepWorkRootPath(input.sessionRootPath, input.requestRoot) ? "ready" : "not-open";
}

/** Map a Jupyter bridge `follow-result` for a reveal request onto a reveal result. */
export function companionRevealResultFromFollow(
  path: string,
  target: CompanionRevealCellTarget,
  data: {
    reason?: unknown;
    blocked?: unknown;
    code?: unknown;
    cellFound?: unknown;
    /** SN-432: the bridge switched Lab to another document before revealing. */
    switched?: unknown;
    focus?: { activeCellIndex?: unknown; activeCellId?: unknown } | null;
  }
): CompanionRevealResult {
  const reason = typeof data.reason === "string" && data.reason ? data.reason.slice(0, 600) : null;
  if (data.code === "OWNER_TYPING" && reason) return fail("OWNER_TYPING", reason);
  if (reason) return fail(data.blocked === true ? "JUPYTER_BLOCKED" : "JUPYTER_TIMEOUT", reason);
  if (data.cellFound !== true) {
    const label = target.cellId ? `id ${target.cellId}` : `index ${target.cellIndex}`;
    return fail("CELL_NOT_FOUND", `The open notebook has no cell with ${label}.`);
  }
  const focusIndex = data.focus && Number.isInteger(data.focus.activeCellIndex) ? data.focus.activeCellIndex as number : target.cellIndex;
  const focusId = data.focus && typeof data.focus.activeCellId === "string" ? data.focus.activeCellId : target.cellId;
  return { ok: true, path, opened: data.switched === true, focused: true, cell: { index: focusIndex ?? null, id: focusId ?? null } };
}

/** Minimal shape of a ProseMirror doc for block collection (keeps this module DOM/editor free). */
interface RevealDocLike {
  childCount: number;
  child(index: number): { type: { name: string }; textContent: string; nodeSize: number };
}

/**
 * Top-level blocks of an editor doc with their start positions. Atom chrome
 * such as the page TOC is skipped so heading text never resolves to the TOC.
 * `index` counts only the blocks returned, matching page_get's visible order.
 */
export function collectCompanionRevealBlocks(
  doc: RevealDocLike,
  excludedTypes: ReadonlySet<string> = new Set()
): Array<CompanionRevealBlock & { pos: number }> {
  const blocks: Array<CompanionRevealBlock & { pos: number }> = [];
  let pos = 0;
  for (let i = 0; i < doc.childCount; i += 1) {
    const node = doc.child(i);
    if (!excludedTypes.has(node.type.name)) {
      blocks.push({ index: blocks.length, type: node.type.name, text: node.textContent, pos });
    }
    pos += node.nodeSize;
  }
  return blocks;
}
