import {
  COMPANION_REVEAL_MAX_TIMEOUT_MS,
  parseCompanionRevealTarget,
  type CompanionRevealResult,
  type CompanionRevealTarget,
} from "@/lib/companion-reveal";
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
  reveal(input: { path: string; target: CompanionRevealTarget; timeoutMs?: number }): Promise<CompanionRevealResult>;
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

  const timeoutSeconds = args.timeoutSeconds === undefined ? undefined : Number(args.timeoutSeconds);
  const timeoutMs = timeoutSeconds !== undefined && Number.isFinite(timeoutSeconds) && timeoutSeconds > 0
    ? Math.min(COMPANION_REVEAL_MAX_TIMEOUT_MS, Math.round(timeoutSeconds * 1000))
    : undefined;

  const channel = options.channel ?? getCompanionRevealChannel();
  if (!channel) {
    throw new VaultError("CHANNEL_UNAVAILABLE", "The Companion view channel is not available on this server; nothing was scrolled.", 503);
  }
  const result = await channel.reveal({ path: page.path, target, ...(timeoutMs ? { timeoutMs } : {}) });
  if (!result.ok) {
    const status = result.code === "BLOCK_NOT_FOUND" || result.code === "CELL_NOT_FOUND" || result.code === "PAGE_NOT_FOUND"
      ? 404
      : result.code === "OWNER_TYPING" || result.code === "JUPYTER_BLOCKED"
        ? 409
        : result.code === "UNSUPPORTED_PAGE" ? 400 : 504;
    throw new VaultError(result.code, result.error, status);
  }
  return {
    ...result,
    target,
    ...(cellCount !== undefined ? { cellCount } : {}),
    hint: result.opened
      ? "Opened the page in the owner's view and scrolled to the target."
      : "Scrolled the owner's view to the target.",
  };
}
