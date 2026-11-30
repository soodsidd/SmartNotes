import {
  COMPANION_REVEAL_MAX_TIMEOUT_MS,
  parseCompanionRevealTarget,
  type CompanionRevealResult,
  type CompanionRevealTarget,
} from "@/lib/companion-reveal";
import { resolveWorkspaceNotebookCellForReveal } from "@/server/jupyter/workspace-notebook";
import type { ProjectWorkspaceRequest } from "@/server/jupyter/workspace-root";
import { VaultError } from "./errors";
import { resolveNotebookCellForReveal } from "./jupyter-notebook";
import { readPage } from "./pages";

/**
 * SN-432 `page_reveal`: validate the target server-side (page exists, note
 * type, notebook cell exists on disk), then ask the owner's visible Smart
 * Notes window to open/scroll through the SN-203 Companion→app socket
 * coordinator (`server/companion-app-channel.js`, published on
 * `globalThis._smartNotesCompanionAppChannel`). Navigation only.
 */
export interface CompanionRevealChannel {
  /** `workspaceRoot` (SN-432 Deep Work) makes `path` workspace-relative inside that open Lab. */
  reveal(input: { path: string; target: CompanionRevealTarget; timeoutMs?: number; workspaceRoot?: string }): Promise<CompanionRevealResult>;
}

const REVEALABLE_TEXT_TYPES = new Set(["text", undefined, null, ""]);

function getCompanionRevealChannel(): CompanionRevealChannel | null {
  const channel = (globalThis as Record<string, unknown>)["_smartNotesCompanionAppChannel"];
  if (channel && typeof (channel as CompanionRevealChannel).reveal === "function") {
    return channel as CompanionRevealChannel;
  }
  return null;
}

function optionalInteger(value: unknown, field: string): number | undefined {
  if (value === undefined || value === null) return undefined;
  const number = typeof value === "string" && value.trim() ? Number(value) : value;
  if (typeof number !== "number" || !Number.isInteger(number) || number < 0) {
    throw new VaultError("INVALID_INPUT", `"${field}" must be a non-negative integer.`);
  }
  return number;
}

export async function revealCompanionTarget(
  args: Record<string, unknown>,
  options: { channel?: CompanionRevealChannel | null } = {}
) {
  if (typeof args.path !== "string" || !args.path.trim()) {
    throw new VaultError("INVALID_INPUT", "page_reveal requires the vault-relative page path.");
  }
  let page: Awaited<ReturnType<typeof readPage>>;
  try {
    page = await readPage(args.path);
  } catch (error) {
    if (error instanceof VaultError && error.status === 404) {
      throw new VaultError("PAGE_NOT_FOUND", `Page ${args.path} was not found, so nothing was scrolled.`, 404);
    }
    throw error;
  }
  const noteType = typeof page.metadata.note_type === "string" ? page.metadata.note_type : undefined;

  let target: CompanionRevealTarget;
  let cellCount: number | undefined;
  if (noteType === "jupyter") {
    const cellIndex = optionalInteger(args.cellIndex ?? args.index, "cellIndex");
    const cellId = typeof args.cellId === "string" ? args.cellId : undefined;
    if (cellIndex === undefined && cellId === undefined) {
      throw new VaultError("INVALID_INPUT", "page_reveal on a Jupyter page requires cellId or cellIndex.");
    }
    const resolved = await resolveNotebookCellForReveal({ path: page.path, index: cellIndex, cellId });
    target = { kind: "cell", cellId: resolved.cellId, cellIndex: resolved.index };
    cellCount = resolved.cellCount;
  } else if (REVEALABLE_TEXT_TYPES.has(noteType)) {
    const parsed = parseCompanionRevealTarget({
      kind: "block",
      heading: args.heading ?? undefined,
      text: args.text ?? undefined,
      blockIndex: optionalInteger(args.blockIndex, "blockIndex"),
      occurrence: optionalInteger(args.occurrence, "occurrence"),
    });
    if (typeof parsed === "string") throw new VaultError("INVALID_INPUT", parsed);
    target = parsed;
  } else {
    throw new VaultError(
      "UNSUPPORTED_PAGE",
      `page_reveal supports rich-text and Jupyter pages; ${page.path} is a ${noteType} page.`,
      400
    );
  }

  const timeoutMs = revealTimeoutMs(args);
  const result = await requireChannel(options.channel).reveal({ path: page.path, target, ...(timeoutMs ? { timeoutMs } : {}) });
  return revealSucceeded(result, target, cellCount, "page");
}

function revealTimeoutMs(args: Record<string, unknown>) {
  const timeoutSeconds = args.timeoutSeconds === undefined ? undefined : Number(args.timeoutSeconds);
  return timeoutSeconds !== undefined && Number.isFinite(timeoutSeconds) && timeoutSeconds > 0
    ? Math.min(COMPANION_REVEAL_MAX_TIMEOUT_MS, Math.round(timeoutSeconds * 1000))
    : undefined;
}

function requireChannel(channel: CompanionRevealChannel | null | undefined): CompanionRevealChannel {
  const resolved = channel ?? getCompanionRevealChannel();
  if (!resolved) {
    throw new VaultError("CHANNEL_UNAVAILABLE", "The Companion view channel is not available on this server; nothing was scrolled.", 503);
  }
  return resolved;
}

function revealSucceeded(
  result: CompanionRevealResult,
  target: CompanionRevealTarget,
  cellCount: number | undefined,
  noun: "page" | "file"
) {
  if (!result.ok) {
    const status = result.code === "BLOCK_NOT_FOUND" || result.code === "CELL_NOT_FOUND" || result.code === "PAGE_NOT_FOUND" || result.code === "FILE_NOT_FOUND"
      ? 404
      : result.code === "OWNER_TYPING" || result.code === "JUPYTER_BLOCKED" || result.code === "WORKSPACE_NOT_OPEN"
        ? 409
        : result.code === "UNSUPPORTED_PAGE" ? 400 : 504;
    throw new VaultError(result.code, result.error, status);
  }
  return {
    ...result,
    target,
    ...(cellCount !== undefined ? { cellCount } : {}),
    hint: result.opened
      ? `Opened the ${noun} in the owner's view and scrolled to the target.`
      : "Scrolled the owner's view to the target.",
  };
}

/**
 * SN-432 `workspace_cell_reveal`: the Deep Work counterpart of page_reveal.
 * The caller has already authenticated the capability (the workspace notebook
 * route resolves it exactly like workspace_cell_*); this validates the .ipynb
 * and cell inside that workspace, then asks the visible window whose open Deep
 * Work Lab is rooted at the same folder to open/activate the file in that Lab
 * (never a remount or relaunch) and scroll to the cell.
 */
export async function revealWorkspaceCell(
  request: ProjectWorkspaceRequest,
  args: Record<string, unknown>,
  options: { channel?: CompanionRevealChannel | null } = {}
) {
  if (typeof args.path !== "string" || !/\.ipynb$/i.test(args.path.trim())) {
    throw new VaultError("INVALID_INPUT", "workspace_cell_reveal requires a repository-relative .ipynb path.");
  }
  const cellIndex = optionalInteger(args.cellIndex ?? args.index, "cellIndex");
  const cellId = typeof args.cellId === "string" && args.cellId.trim() ? args.cellId : undefined;
  if (cellIndex === undefined && cellId === undefined) {
    throw new VaultError("INVALID_INPUT", "workspace_cell_reveal requires cellId or cellIndex.");
  }
  const resolved = await resolveWorkspaceNotebookCellForReveal(request, args.path, { index: cellIndex, cellId });
  const target: CompanionRevealTarget = { kind: "cell", cellId: resolved.cellId, cellIndex: resolved.index };
  const timeoutMs = revealTimeoutMs(args);
  const result = await requireChannel(options.channel).reveal({
    path: resolved.path,
    target,
    workspaceRoot: resolved.rootPath,
    ...(timeoutMs ? { timeoutMs } : {}),
  });
  return revealSucceeded(result, target, resolved.cellCount, "file");
}
