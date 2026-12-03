"use client";
import { InlineAiPopover } from "@/components/inline-ai-popover";
import { inlineAiRelayPrompt, inlineAiTurnProvider, inlineAiVisiblePrompt, type InlineAiRelayObserver, type InlineAiRelayRequest } from "@/lib/inline-ai";
import { CompanionMessageQueues, type CompanionQueuedMessage } from "@/lib/companion-message-queue";
import { applyInlineAiRelayEvent, createInlineAiRelayMirror, type InlineAiRelayMirror } from "@/lib/inline-ai-relay";
import { PdfRecordPanel } from "@/components/pdf-record-panel";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  AppWindow,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Sparkles,
  LoaderCircle,
  Menu,
  MoreHorizontal,
  Music2,
  NotebookPen,
  PanelLeft,
  PanelLeftClose,
  Palette,
  PenLine,
  Plus,
  RotateCw,
  WifiOff,
  CheckCircle2,
  ClipboardList,
  Inbox,
  FolderPlus,
  FolderOpen,
  FileDown,
  FileUp,
  FileText,
  Gem,
  Link2,
  Lock,
  Search,
  Settings,
  Download,
  Printer,
  Table2,
  GripVertical,
  Pin,
  PinOff,
} from "lucide-react";
import { io, type Socket } from "socket.io-client";
import { toast } from "sonner";
import { createCompanionTurnTiming } from "@/lib/companion-turn-timing";
import { AiSidebar, MobileAiSheet, type AiComposerAttachment, type AiComposerFailedSend, type AiComposerSnapshot, type AiSidebarMessage } from "@/components/ai-sidebar";
import { SearchModal } from "@/components/search-modal";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TreeToggleButton, TreeToggleSpacer, isTreeToggleTarget } from "@/components/tree-toggle-button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { RichTextEditor, type EditorSectionContext, type RichTextEditorHandle } from "@/components/rich-text-editor";
import { Bibliography, PaperCountButton } from "@/components/bibliography";
import { PaperAttachDialog } from "@/components/paper-attach-dialog";
import { PromotePdfDialog } from "@/components/promote-pdf-dialog";
import {
  createPaperAndAttach,
  listPagePdfChips,
  promoteVaultPdfViaApi,
  type CreatePaperInput,
} from "@/lib/paper-attach";
import { BIBLIOGRAPHY_PATH, bibliographyEntries, isBibliographyPath, paperBackTarget, paperHomeNotebook, paperReferenceHtml } from "@/lib/papers";
import {
  capturePaperReturnScroll,
  resolvePaperReturnScroll,
  type PaperReturnScroll,
} from "@/lib/paper-return-scroll";
import { flushInlinePapers, flushPaperFrame } from "@/lib/inline-paper-save";
import { PaperNotesDock } from "@/components/paper-notes-dock";
import {
  PAPER_NOTES_DEFAULT_WIDTH,
  PAPER_SPLIT_MIN_VIEWPORT,
  clampPaperNotesWidth,
  isPaperOpenPdfMessage,
  paperShellLayout,
  readPaperNotesOpen,
  readPaperNotesWidth,
  writePaperNotesOpen,
  writePaperNotesWidth,
} from "@/lib/paper-reading-shell";
import type { AnnotationLayerHandle, AnnotationLayerProps } from "@/components/annotation-layer";
import type { InkCanvasHandle, InkCanvasProps } from "@/components/ink-canvas";
import type { JupyterNotebookViewProps } from "@/components/jupyter-notebook-view";
import { jupyterFrameHostClassName } from "@/lib/jupyter-browser-support";
import {
  dropDeepWorkPendingJupyterFrames,
  jupyterFrameIdentity,
  pruneJupyterFrames,
  reloadJupyterFrame,
  touchJupyterFrame,
  type JupyterFrameEntry,
} from "@/lib/jupyter-frame-cache";
import { jupyterFocusForPage, type JupyterFocusState } from "@/lib/jupyter-focus";
import {
  fetchJupyterFastLaneSettings,
  fetchJupyterWorkspaceSessionStatus,
  saveJupyterFastLaneSettings,
  type JupyterSessionView,
} from "@/lib/api/jupyter";
import { pickJupyterFastLaneModel } from "@/lib/jupyter-inline-ai";
import type { LogPageViewProps } from "@/components/log-page-view";
import type { DesignPageViewProps } from "@/components/design-page-view";
import type { AppPageViewProps } from "@/components/app-page-view";
import type { SpreadsheetPageHandle, SpreadsheetPageViewProps } from "@/components/spreadsheet-page-view";
import { focusedLogUrl } from "@/lib/api/log";
import { normalizeVaultRelativePagePath } from "@/lib/app-frame";
import { mergeScopedNotebook, notebooksNeedingHydration, releaseNotebook, sameNotebookSet } from "@/lib/notebook-open-scope";
import { clearQuickCaptureDraft, readQuickCaptureDraft, writeQuickCaptureDraft } from "@/lib/quick-capture-draft";
import { captureDestinationLabel } from "@/lib/quick-capture-destination";
import {
  buildAscentVectorReturnUrl,
  deepWorkPendingPath,
  parseDeepWorkDescriptor,
  workspaceDisplayNameFromPath,
  type DeepWorkDescriptor,
} from "@/lib/deep-work";
import {
  activeDeepWorkWorkspace,
  clearStickyDeepWork,
  readStickyDeepWork,
  shouldLeaveDeepWorkForVaultSelection,
  writeStickyDeepWork,
} from "@/lib/deep-work-sticky";
import {
  activeJupyterPageBindingTarget,
  JUPYTER_PAGE_WORKSPACE_FALLBACK_MESSAGE,
  JUPYTER_PAGE_WORKSPACE_KEY,
  pageWorkspaceFromMetadata,
  pageWorkspaceRecord,
  resolveStickyBootPreference,
  shouldFallbackBoundJupyterWorkspace,
} from "@/lib/jupyter-page-workspace";
import {
  deepWorkSourceRefreshDecision,
  sameDeepWorkRootPath,
  stickyRootRevalidationDisposition,
  type DeepWorkSourceUpdatedEvent,
} from "@/lib/deep-work-refresh";
import {
  deepWorkFollowFromRunEvent,
  deepWorkFollowFromSourceEvent,
  readDeepWorkFollowPreference,
  writeDeepWorkFollowPreference,
  type DeepWorkFollowRequest,
} from "@/lib/deep-work-follow";
import {
  COMPANION_REVEAL_TYPING_WINDOW_MS,
  deepWorkRevealReadiness,
  parseCompanionRevealRequest,
  pollUntil,
  runCompanionReveal,
  type CompanionFrameReveal,
  type CompanionRevealCellTarget,
  type CompanionRevealResult,
} from "@/lib/companion-reveal";
import {
  parseCompanionCommandEvent,
  upsertCompanionCommand,
  type CompanionCommandEntry,
} from "@/lib/companion-command-activity";
import { normalizeJupyterWorkspacePath } from "@/lib/jupyter-focus";
import { safeRandomUUID } from "@/lib/safe-random-uuid";
import type { InkColor, InkEngineId, InkSize, InkTool } from "@/lib/ink-engine";
import { changeInkEngine, DEFAULT_INK_ENGINE, readInkEngine, type AvailableInkEngineId } from "@/lib/ink-engine-preference";
import dynamic from "next/dynamic";
import { resolvePdfAttachmentTarget, type PdfAttachmentTarget } from "@/lib/pdf-attachment";
import {
  closeRetainedPdfReader,
  createRetainedPdfReaderState,
  openRetainedPdfReader,
} from "@/lib/pdf-reader-session";
import { AppSettingsDialog } from "@/components/app-settings-dialog";
import { getShellStatusSummary, type ShellStatusTone } from "@/lib/shell-status";
import { CreateNotebookDialog } from "@/components/create-notebook-dialog";
import { LinkDesignSourceDialog } from "@/components/link-design-source-dialog";
import { OpenClosedNotebooksDialog } from "@/components/open-closed-notebooks-dialog";
import { OpenWorkspaceDialog } from "@/components/open-workspace-dialog";
import { revealNotebookInExplorer, revealPageInExplorer } from "@/lib/api/fs-native";
import type { PortableNotebookRecord } from "@/lib/api/notebook-registry";
import { linkDesignPage as linkDesignPageApi, relinkDesignPage as relinkDesignPageApi, setJupyterPageWorkspace } from "@/lib/api/pages";

const InkCanvas = dynamic(
  () => import("@/components/ink-canvas").then((m) => m.InkCanvas),
  { ssr: false }
) as React.ForwardRefExoticComponent<InkCanvasProps & React.RefAttributes<InkCanvasHandle>>;

const JupyterNotebookView = dynamic(
  () => import("@/components/jupyter-notebook-view").then((m) => m.JupyterNotebookView),
  { ssr: false }
) as React.ComponentType<JupyterNotebookViewProps>;

const LogPageView = dynamic(
  () => import("@/components/log-page-view").then((m) => m.LogPageView),
  { ssr: false }
) as React.ComponentType<LogPageViewProps>;

const DesignPageView = dynamic(
  () => import("@/components/design-page-view").then((m) => m.DesignPageView),
  { ssr: false }
) as React.ComponentType<DesignPageViewProps>;

const AppPageView = dynamic(
  () => import("@/components/app-page-view").then((m) => m.AppPageView),
  { ssr: false }
) as React.ComponentType<AppPageViewProps>;

const SpreadsheetPageView = dynamic(
  () => import("@/components/spreadsheet-page-view").then((m) => m.SpreadsheetPageView),
  { ssr: false }
) as React.ComponentType<SpreadsheetPageViewProps>;

// next/dynamic does not forward `ref`; AnnotationLayer receives its imperative
// handle through the `handleRef` prop instead (SN-153), so a plain
// ComponentType is the accurate type here.
const AnnotationLayer = dynamic(
  () => import("@/components/annotation-layer").then((m) => m.AnnotationLayer),
  { ssr: false }
) as React.ComponentType<AnnotationLayerProps>;

const ImmersivePdfReader = dynamic<import("@/components/immersive-pdf-reader").ImmersivePdfReaderProps>(
  () => import("@/components/immersive-pdf-reader"),
  { ssr: false }
);
import {
  getVersionsControlLabel,
  readTreeSidebarCollapsed,
  readTreeSidebarWidth,
  writeTreeSidebarCollapsed,
  writeTreeSidebarWidth,
  clampTreeSidebarWidth,
  TREE_SIDEBAR_DEFAULT_WIDTH,
  TREE_SIDEBAR_WIDTH_KEY,
  readNotebookRailCollapsed,
  writeNotebookRailCollapsed,
  readNotebookRailWidth,
  writeNotebookRailWidth,
  clampNotebookRailWidth,
  sidebarWidthFromKey,
  NOTEBOOK_RAIL_DEFAULT_WIDTH,
  NOTEBOOK_RAIL_MIN_WIDTH,
  NOTEBOOK_RAIL_MAX_WIDTH,
  TREE_SIDEBAR_MIN_WIDTH,
  TREE_SIDEBAR_MAX_WIDTH,
} from "@/lib/app-settings";
import {
  fetchPageVersionContent,
  fetchPageVersions,
  formatVersionLabel,
  restorePageVersion,
  snapshotPageVersion,
  type PageVersionEntry,
} from "@/lib/api/versions";
import { fetchSearchResults } from "@/lib/api/search";
import {
  appendAiTimelineReasoning,
  appendAiTimelineText,
  appendAiTimelineVerboseEvent,
  buildAiPageTreeMarkdown,
  buildAiPageContext,
  buildAiParentContextMarkdown,
  buildAiSidebarTraceEvent,
  isDuplicateTurnIdRejection,
  AI_SIDEBAR_DEFAULT_WIDTH,
  AI_SIDEBAR_MIN_WIDTH,
  buildAiTurnRequest,
  buildCompanionAppMessagePrompt,
  buildMessageWithDocumentAttachments,
  buildSmartNotesOperatingContext,
  clampAiSidebarWidth,
  countAiPageTreePages,
  getAiSidebarMaxWidth,
  getAiScopeLabel,
  getAiScopeOptions,
  getAiScopeTokenLabel,
  isParentContextScopeAvailable,
  normalizeAiScopeForAvailability,
  resolveAiScopeParentInfo,
  resolveProviderEffort,
  getSectionMarkdown,
  resolveAiProviderSelection,
  normalizePinnedCompanionModels,
  togglePinnedCompanionModel,
  type PinnedCompanionModel,
  companionScopeFromKey,
  resolveCompanionThreadAddress,
  resolveSubtreeRootPath,
  isCompanionThreadDisplayed,
  isCompanionTurnBusyOnThread,
  createEmptyCompanionSidecar,
  describeTerminalTurnStatus,
  companionPointerFromLiveTurn,
  findCompanionActiveTurn,
  getCompanionActiveTurn,
  getCompanionScopeSession,
  readCompanionProviderPreferences,
  readVolatileCompanionSession,
  resolveCompanionIconState,
  resolveLiveTurnReattachAction,
  setCompanionActiveTurn,
  setCompanionScopeSession,
  shouldApplyTurnEventSeq,
  mergeRestoredCompanionMessages,
  shouldLightCompanionReady,
  withCompanionProviderPreferences,
  type AiScope,
  type CompanionActiveTurn,
  type CompanionThreadLiveTurn,
  type CompanionProviderPreferences,
  type CompanionSidecar,
  type CompanionStoredMessage,
  writeVolatileCompanionSession,
} from "@/lib/ai-sidebar";
import {
  EMPTY_COMPANION_THREAD_INDICATORS,
  acknowledgeCompanionThread,
  clearCompanionThreadTurn,
  companionIndicatorThreadKey,
  lookupCompanionSidebarIndicator,
  markCompanionThreadWorking,
  resolveCompanionSidebarIndicators,
  resolveCompanionThreadTerminal,
  type CompanionSidebarIndicators,
  type CompanionThreadIndicatorState,
  type CompanionThreadIndicatorStatus,
} from "@/lib/companion-thread-indicators";
import {
  deleteCompanionSessions,
  fetchCompanionPageContext,
  fetchCompanionSessions,
  restoreDeepWorkCompanionScope,
  saveCompanionSessions,
  saveDeepWorkCompanionScope,
} from "@/lib/api/companion";
import {
  cancelCompanionCellWake,
  cellWakeReplyError,
  companionCellWakeIndicatorTurnId,
  fetchCompanionCellWakes,
  getCompanionCellWakeResume,
  isCellWakeReply,
  isCompanionCellWakeWaiting,
  selectThreadCellWakeItems,
  upsertCompanionCellWake,
  type CompanionCellWake,
} from "@/lib/api/companion-cell-wakes";
import {
  buildRecentSearchResults,
  EMPTY_VAULT_SEARCH_INDEX,
  searchVaultIndex,
  VaultSearchIndexer,
  type SearchResult,
  type VaultSearchIndex,
} from "@/lib/search";
import {
  buildPageNestingActionLookup,
  buildPageTree,
  flattenPageTree,
  getPageNestingActionState,
  mergeTreeExpandState,
  resolveSidebarCrossContainerDrop,
  resolveSidebarPageDrop,
  resolveLiveRefreshExpandPaths,
  resolveTreeExpandPathsForPage,
  type PageNestingActionLookup,
  type TreeExpandEnsurePaths,
} from "@/lib/page-tree";
import {
  type ApiPageDocument,
  type CapturePayload,
  type CreateNotebookPayload,
  type CreatePagePayload,
  type CreateSectionPayload,
  type MovePagePayload,
  type NoteType,
  type NotebookMutationResult,
  type RenameNotebookPayload,
  type RenamePagePayload,
  type RenameSectionPayload,
  type SavePagePayload,
  type SectionMutationResult,
  type VaultNotebook,
  type VaultPage,
  type VaultSection,
  type VaultTreeResponse,
} from "@/lib/vault-contract";
import {
  awaitActiveSaveThenFlush,
  buildReloadDraftSnapshot,
  hasUnsavedLocalDraftChanges,
  getReloadStatusLabel,
  isVaultRefreshPayloadStale,
  rebaseDraftAfterSave,
  resolveAttachmentDraftContent,
  shouldBlockPendingPageReload,
} from "@/lib/page-reload";
import { buildEffectiveEditorHtml, planPageSwap, stripLegacyPageTitle } from "@/lib/editor-swap-helpers";
import {
  canUseKeepaliveBody,
  useConnectionStatus,
  vaultWriteFetch,
} from "@/lib/connection-status";
import { registerReloadDrain } from "@/lib/reload-guard";
import {
  buildStandaloneHtmlBundle,
  clearPagePrintLeadingH1,
  inlineVaultAssetsInHtml,
  mountPrintInkSnapshot,
  removePrintInkSnapshot,
  setPagePrintActive,
  setPagePrintLeadingH1,
  shouldHandlePagePrintShortcutTarget,
  triggerHtmlBundleDownload,
} from "@/lib/page-export";
import {
  applyPrintLayoutStyles,
  clearPrintLayoutStyles,
  loadPrintSettings,
  savePrintSettings,
  type PrintSettings,
} from "@/lib/print-settings";
import { PrintSettingsDialog } from "@/components/print-settings-dialog";
import { pageContentCache } from "@/lib/page-content-cache";
import { inkSidecars } from "@/lib/ink-engine-sidecars";
import { cn } from "@/lib/utils";
import type { PageComment } from "@/lib/comment-types";
import { isPageKeyNote, keyNoteMenuLabel } from "@/lib/key-note";
import { filterMusicChain, musicChainAnchor } from "@/lib/music-chain";
import { MUSIC_DENSITY_METADATA_KEY, normalizeMusicDensity, type MusicDensity } from "@/lib/music-density";
import {
  PAGE_LINES_METADATA_KEY,
  applyPageLinesMetadata,
  pageLinesForNewPage,
  pageLinesFromMetadata,
  type PageLinesSetting,
} from "@/lib/page-lines";
import {
  MAIN_FLOW_WIDTH_METADATA_KEY,
  applyMainFlowWidthMetadata,
  mainFlowWidthFromMetadata,
} from "@/lib/main-flow-width";
import {
  reorderNotebookPaths,
  type NotebookGroup,
} from "@/lib/notebook-sidebar-organization";

const ACTIVE_PAGE_STORAGE_KEY = "smart-notes-active-page";
const ACTIVE_PDF_READER_SESSION_KEY = "smart-notes-active-pdf-reader";
const AI_SIDEBAR_WIDTH_STORAGE_KEY = "smart-notes-ai-sidebar-width";
const CLOSED_NOTEBOOKS_STORAGE_KEY = "smart-notes-closed-notebooks";
const EXPANDED_PAGES_STORAGE_KEY = "smart-notes-expanded-pages";
const VAULT_UI_STATE_SYNC_DELAY_MS = 300;
const COMPANION_SAVE_DELAY_MS = 600;
const VOLATILE_COMPANION_SAVE_DELAY_MS = 100;
const AUTOSAVE_DELAY_MS = 1200;
const GHOST_VERSION_DISMISS_MS = 60_000;
const GHOST_VERSION_FADE_MS = 300;
const EMPTY_PAGE_NESTING_ACTION_LOOKUP: PageNestingActionLookup = new Map();

interface VisibleGhostVersions {
  parentPagePath: string;
  versions: PageVersionEntry[];
  noteType: NoteType;
  dismissing: boolean;
}

interface PageContextMenuState {
  pagePath: string;
  pageTitle: string;
  noteType: NoteType;
  keyNote: boolean;
  recipe?: boolean;
  notebookInstructions?: boolean;
  notebookPath: string;
  notebookName: string;
  sectionPath?: string | null;
  sectionName?: string | null;
  x: number;
  y: number;
}

interface GhostContextMenuState {
  parentPagePath: string;
  versionId: string;
  x: number;
  y: number;
}

interface VersionPreviewState {
  parentPagePath: string;
  versionId: string;
  versionTs: string;
  noteType: NoteType;
  content: string;
  annotationsContent?: string | null;
}

import {
  filterPersistedPaths,
  hasPersistedExpandState,
  resolveClosedNotebooksFromVaultState,
  type VaultUiStatePayload,
} from "@/lib/vault-ui-state-hydration";

// SN-80: companion thread <-> sidecar message conversion. Streaming flags and
// transient state are dropped; message history is the authoritative record.
/**
 * SN-287: a composer send that never reached an accepted server-owned turn.
 * Keeps the original turn identity so Retry re-sends under the SAME turn_id:
 * if the first attempt was in fact accepted, the server rejects the reuse with
 * 409 and the client reattaches instead of launching a duplicate turn.
 */
type AiFailedSendRecord = AiComposerFailedSend & {
  turnId: string | null;
  userMessageId: string | null;
  assistantMessageId: string | null;
  threadKey: string;
};

type AiSubmitOptions = {
  /** "composer" sends own their attachments and are retained on failure. */
  origin?: "composer" | "app" | "inline";
  retryOf?: AiFailedSendRecord | null;
  /** SN-362: one-turn provider/model (Ask Companion Fast); never saved as the sidebar choice. */
  providerOverride?: { providerId: string; model: string };
  assistantLabel?: string;
  relayObserver?: InlineAiRelayObserver;
  queueSource?: string;
  queueText?: string;
  queueMode?: string;
  fromQueue?: boolean;
  queuedThread?: { path: string; scopeKey: string; computerAccess: boolean };
  queueItemId?: string;
};

type QueuedAiRequest = CompanionQueuedMessage & {
  attachments: AiComposerAttachment[];
  retryOf?: AiFailedSendRecord;
  run: () => Promise<boolean>;
};

function revokeComposerAttachmentUrls(attachments: AiComposerAttachment[]) {
  if (typeof URL === "undefined") {
    return;
  }
  attachments.forEach((attachment) => {
    if (attachment.kind === "image") {
      URL.revokeObjectURL(attachment.url);
    }
  });
}

function toStoredCompanionMessages(messages: AiSidebarMessage[]): CompanionStoredMessage[] {
  return messages
    .filter((message) => message.role === "user" || message.role === "assistant")
    .map((message) => {
      const stored: CompanionStoredMessage = {
        id: message.id,
        role: message.role,
        content: message.content,
      };
      if (message.modelLabel) {
        stored.modelLabel = message.modelLabel;
      }
      if (message.errorMessage) {
        stored.errorMessage = message.errorMessage;
      }
      if (message.resumeTurnId) stored.resumeTurnId = message.resumeTurnId;
      if (message.continuityNotice) stored.continuityNotice = message.continuityNotice;
      if (message.timeline && message.timeline.length > 0) {
        stored.timeline = message.timeline;
      }
      return stored;
    });
}

function fromStoredCompanionMessages(messages: CompanionStoredMessage[]): AiSidebarMessage[] {
  return messages.map((message) => ({
    id: message.id,
    role: message.role,
    content: message.content,
    modelLabel: message.modelLabel,
    errorMessage: message.errorMessage ?? null,
    resumeTurnId: message.resumeTurnId,
    continuityNotice: message.continuityNotice,
    timeline: message.timeline,
    isStreaming: false,
  }));
}

function readCurrentCompanionProviderPreferences(
  providerId: string,
  model: string,
  effort: string
): CompanionProviderPreferences | null {
  const normalizedProviderId = providerId.trim();
  if (!normalizedProviderId) {
    return null;
  }
  return {
    providerId: normalizedProviderId,
    model: model.trim() || undefined,
    effort: effort.trim() || undefined,
  };
}

function readPersistedClosedNotebooks() {
  if (typeof window === "undefined") return new Set<string>();
  try {
    const raw = window.localStorage.getItem(CLOSED_NOTEBOOKS_STORAGE_KEY);
    if (!raw) return new Set<string>();
    return new Set(JSON.parse(raw) as string[]);
  } catch {
    return new Set<string>();
  }
}

function readStoredStringSet(storageKey: string) {
  if (typeof window === "undefined") return new Set<string>();
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return new Set<string>();
    return new Set(JSON.parse(raw) as string[]);
  } catch {
    return new Set<string>();
  }
}

function collectVaultPageLookups(tree: VaultNotebook[]) {
  return tree.flatMap((notebook) =>
    [
      ...notebook.pages.map((page) => ({ path: page.path, parentId: page.parentId })),
      ...notebook.sections.flatMap((section) =>
        section.pages.map((page) => ({ path: page.path, parentId: page.parentId }))
      ),
    ]
  );
}

type LoadTreeOptions = {
  expandAll?: boolean;
  ensureExpanded?: TreeExpandEnsurePaths;
  skipCache?: boolean;
  /** Draft snapshot when the fetch began; a changed draft is not re-hydrated. */
  draftSnapshot?: string | null;
};

type PageDraft = ApiPageDocument;

type SaveState = "idle" | "dirty" | "saving" | "saved" | "error";
type PendingPageReload = {
  page: ApiPageDocument;
  detectedAt: number;
  source: "ai" | "file";
};

type PendingVaultReload = {
  detectedAt: number;
};

type SyncConnectionState = "connecting" | "connected" | "disconnected";

interface FileUpdatedEvent {
  path?: string;
  content?: string;
  kind?: "log_form" | "app_data";
  originSocketId?: string;
  originClientId?: string;
}

interface ChatProvidersResponse {
  default?: string;
  providers?: Array<{
    id: string;
    name: string;
    models?: string[];
    modelLabels?: Record<string, string>;
  }>;
}

interface ChatSettingsResponse {
  pinnedCompanionModels?: PinnedCompanionModel[];
  model?: string;
  claudeModel?: string;
  ghcopilotModel?: string;
  ghcopilotEffort?: string;
  codexModel?: string;
  codexEffort?: string;
  cursorModel?: string;
  cursorEffort?: string;
  verbose?: boolean;
}

interface AgentSettingsResponse {
  systemPrompt: string;
  isDefault?: boolean;
  defaultSystemPrompt?: string;
}

type DialogState =
  | { kind: "renameNotebook"; path: string; name: string; isPortable?: boolean }
  | { kind: "deleteNotebook"; path: string; name: string; isPortable?: boolean }
  | { kind: "createSection"; notebookPath: string; notebookName: string }
  | { kind: "renameSection"; path: string; name: string; notebookPath: string }
  | { kind: "deleteSection"; path: string; name: string }
  | {
      kind: "createPage";
      sectionPath?: string | null;
      sectionName?: string | null;
      notebookPath?: string | null;
      notebookName?: string | null;
      noteType?: NoteType;
      parentId?: string | null;
      targetLabel?: string;
    }
  | { kind: "renamePage"; path: string; title: string }
  | { kind: "deletePage"; path: string; title: string }
  | { kind: "movePage"; path: string; title: string; currentSectionPath: string }
  | { kind: "confirmRemoteReload"; path: string; title: string }
  | null;

interface CaptureDialogState {
  open: boolean;
  captureId: string | null;
  destination: "inbox" | "page";
  title: string;
  content: string;
  notebookPath: string;
  sectionPath: string;
  isSubmitting: boolean;
  error: string | null;
  savedPagePath: string | null;
}

interface TreeSelection {
  notebook: VaultNotebook | null;
  section: VaultSection | null;
  page: VaultPage | null;
}

function readActivePdfReaderSession(): PdfAttachmentTarget | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(ACTIVE_PDF_READER_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PdfAttachmentTarget>;
    if (typeof parsed.href !== "string" || typeof parsed.fileName !== "string") {
      return null;
    }
    const page =
      typeof parsed.page === "number" && Number.isInteger(parsed.page) && parsed.page > 0
        ? parsed.page
        : undefined;
    const pageCount =
      typeof parsed.pageCount === "number" && Number.isInteger(parsed.pageCount) && parsed.pageCount > 0
        ? parsed.pageCount
        : undefined;
    const paperPath =
      typeof parsed.paperPath === "string" && isBibliographyPath(parsed.paperPath) ? parsed.paperPath : undefined;
    return { href: parsed.href, fileName: parsed.fileName, page, pageCount, paperPath };
  } catch {
    return null;
  }
}

function writeActivePdfReaderSession(target: PdfAttachmentTarget | null): void {
  if (typeof window === "undefined") return;
  try {
    if (target) {
      window.sessionStorage.setItem(ACTIVE_PDF_READER_SESSION_KEY, JSON.stringify(target));
    } else {
      window.sessionStorage.removeItem(ACTIVE_PDF_READER_SESSION_KEY);
    }
  } catch {
    // Session restore is best-effort; the reader still works without storage.
  }
}

interface CreatePageTarget {
  notebookPath: string;
  notebookName: string;
  sectionPath?: string | null;
  sectionName?: string | null;
  parentId?: string | null;
  targetLabel: string;
}

function deepWorkDraft(descriptor: DeepWorkDescriptor): PageDraft {
  const path = deepWorkPendingPath(descriptor);
  return {
    id: path,
    path,
    title: descriptor.projectName,
    slug: "deep-work",
    createdAt: null,
    updatedAt: null,
    preview: descriptor.branch ?? descriptor.rootPath,
    content: "",
    body: "",
    parentId: null,
    noteType: "jupyter",
    metadata: {},
    notebookPath: "",
    notebookName: descriptor.projectName,
    sectionPath: null,
    sectionName: null,
    resolvedDiskPath: descriptor.rootPath,
  };
}

export function ReliableNotebookShell({ initialVault, initialClosedNotebooks = [] }: { initialVault?: VaultTreeResponse; initialClosedNotebooks?: string[] } = {}) {
  const searchParams = useSearchParams();
  const paperInline = searchParams?.get("paperInline") === "1";
  // SN-281: the paper reading shell's notes frame; Companion stays with the host.
  const paperDock = paperInline && searchParams?.get("paperDock") === "1";
  const [paperReturnPath, setPaperReturnPath] = React.useState<string | null>(null);
  const [paperAttachOpen, setPaperAttachOpen] = React.useState(false);
  const [promotePdfTarget, setPromotePdfTarget] = React.useState<PdfAttachmentTarget | null>(null);
  // SN-292 (#7): last ordinary page shown, so Back to topic returns where the user came from.
  const [paperTopicPath, setPaperTopicPath] = React.useState<string | null>(null);
  // SN-302: restore the referring page's editor scroll after Back to topic.
  const paperReturnScrollRef = React.useRef<PaperReturnScroll | null>(null);
  const pendingPaperReturnScrollRef = React.useRef<PaperReturnScroll | null>(null);
  const searchKey = searchParams?.toString() ?? "";
  const linkedProjectWorkspace = React.useMemo(
    () => parseDeepWorkDescriptor(new URLSearchParams(searchKey)),
    [searchKey]
  );
  // SN-262/SN-347: the last owner-opened Deep Work disk root is durable UI
  // state, read once at mount. When that sticky root is already bound to a
  // vault Jupyter page (jupyter_workspace), boot selects that page instead of
  // a synthetic deep-work-pending orphan. A URL-linked AV descriptor always
  // wins over sticky restore.
  const stickyBootPreference = React.useMemo(() => {
    const lastPagePath =
      typeof window === "undefined" ? null : window.localStorage.getItem(ACTIVE_PAGE_STORAGE_KEY);
    const preference = resolveStickyBootPreference({
      linkedWorkspace: linkedProjectWorkspace,
      sticky: typeof window === "undefined" || paperInline ? null : readStickyDeepWork(window.localStorage),
      tree: initialVault?.tree,
      lastPagePath,
    });
    // Keep the first vault apply on the bound page; otherwise a stale
    // last-active path would replace the sticky→bound-page boot selection.
    if (
      typeof window !== "undefined" &&
      !paperInline &&
      preference.kind === "bound-page"
    ) {
      try {
        window.localStorage.setItem(ACTIVE_PAGE_STORAGE_KEY, preference.match.pagePath);
      } catch {
        // Best effort — selection still seeds from initialVault below.
      }
    }
    return preference;
    // Mount-only: a later URL change must not re-run sticky restore mid-session.
  }, []);
  const restoredStickyWorkspace =
    stickyBootPreference.kind === "sticky" ? stickyBootPreference.workspace : null;
  const bootBoundPageSelection = React.useMemo(() => {
    if (stickyBootPreference.kind !== "bound-page" || !initialVault?.tree) return null;
    return resolveSelection(initialVault.tree, {
      pagePath: stickyBootPreference.match.pagePath,
      sectionPath: stickyBootPreference.match.sectionPath,
      notebookPath: stickyBootPreference.match.notebookPath,
    });
  }, []);
  const [openedWorkspace, setOpenedWorkspace] = React.useState<DeepWorkDescriptor | null>(
    restoredStickyWorkspace
  );
  const projectWorkspace = openedWorkspace ?? linkedProjectWorkspace;
  const projectWorkspaceRef = React.useRef<DeepWorkDescriptor | null>(projectWorkspace);
  const initialWorkspaceDraft = React.useMemo(() => {
    if (projectWorkspace) return deepWorkDraft(projectWorkspace);
    if (bootBoundPageSelection?.page && bootBoundPageSelection.notebook) {
      return draftFromTreePage(bootBoundPageSelection);
    }
    return null;
  }, [projectWorkspace]);
  const startupBaselineMode = searchParams?.get("startupBaseline") === "1";
  const serverVault = startupBaselineMode ? undefined : initialVault;
  const [tree, setTree] = React.useState<VaultNotebook[]>(serverVault?.tree ?? []);
  const [vaultRoot, setVaultRoot] = React.useState(serverVault?.root ?? "");
  const [activeNotebookPath, setActiveNotebookPath] = React.useState<string | null>(
    bootBoundPageSelection?.notebook?.path ?? null
  );
  const [activeSectionPath, setActiveSectionPath] = React.useState<string | null>(
    bootBoundPageSelection?.section?.path ?? null
  );
  const [activePagePath, setActivePagePath] = React.useState<string | null>(
    initialWorkspaceDraft?.path ?? bootBoundPageSelection?.page?.path ?? null
  );
  const [draft, setDraft] = React.useState<PageDraft | null>(initialWorkspaceDraft);
  // SN-347: a page-bound Deep Work folder (persisted in the page's own
  // frontmatter) is trusted optimistically, exactly like the SN-262 sticky
  // root — it re-enters the ordinary /api/jupyter/workspace/session launch
  // (JupyterNotebookView's own POST) rather than a separate pre-flight check.
  // `pageWorkspaceFallback` records a *definitive* launch failure for one
  // (page, root) pair so this render falls back to the page's own notebook;
  // a transient failure deliberately leaves it alone (SN-270 boundary) so the
  // in-view Retry button retries the same bound workspace instead of giving up.
  // SN-348: keep the bound descriptor referentially stable across renders.
  // The frame cache and JupyterNotebookView effects key on this object, so a
  // fresh copy per render caused a setState/remount loop that never let Lab load.
  const boundWorkspaceMetadataKey = draft?.noteType === "jupyter"
    ? JSON.stringify(draft.metadata?.[JUPYTER_PAGE_WORKSPACE_KEY] ?? null)
    : null;
  const boundWorkspaceRequest = React.useMemo(
    () => boundWorkspaceMetadataKey === null
      ? null
      : pageWorkspaceFromMetadata({ [JUPYTER_PAGE_WORKSPACE_KEY]: JSON.parse(boundWorkspaceMetadataKey) ?? undefined }),
    [boundWorkspaceMetadataKey]
  );
  const malformedBoundWorkspace = Boolean(draft?.noteType === "jupyter" &&
    Object.prototype.hasOwnProperty.call(draft.metadata, JUPYTER_PAGE_WORKSPACE_KEY) && !boundWorkspaceRequest);
  const [pageWorkspaceFallback, setPageWorkspaceFallback] = React.useState<{
    pagePath: string;
    rootPath: string;
  } | null>(null);
  const boundWorkspaceFailed = Boolean(
    pageWorkspaceFallback?.pagePath === draft?.path &&
    pageWorkspaceFallback?.rootPath === boundWorkspaceRequest?.rootPath
  );
  const activeBoundWorkspace =
    boundWorkspaceRequest && !boundWorkspaceFailed
      ? boundWorkspaceRequest
      : null;
  const draftPathForPaperTopic = draft?.path ?? null;
  React.useEffect(() => {
    if (draftPathForPaperTopic && !isBibliographyPath(draftPathForPaperTopic)) setPaperTopicPath(draftPathForPaperTopic);
  }, [draftPathForPaperTopic]);
  // SN-262/SN-347: an opened/sticky or page-bound Deep Work root owns the
  // Jupyter surface only while its own pending draft (sticky/AV) or the bound
  // page itself (SN-347) is the active page. Selecting a different vault
  // `.jupyter` note must launch that note's own session, not someone else's
  // disk workspace.
  const activeProjectWorkspace = React.useMemo(
    () => activeBoundWorkspace ?? activeDeepWorkWorkspace(projectWorkspace, draft?.path ?? null),
    [activeBoundWorkspace, draft?.path, projectWorkspace]
  );
  const activeBoundWorkspaceRef = React.useRef<DeepWorkDescriptor | null>(activeBoundWorkspace);
  React.useEffect(() => {
    activeBoundWorkspaceRef.current = activeBoundWorkspace;
  }, [activeBoundWorkspace]);
  const [workspaceSession, setWorkspaceSession] = React.useState<JupyterSessionView | null>(null);
  // Embedded paper frames share the tab's sessionStorage; only the top shell restores a reader.
  // Restore after mount so SSR HTML and the first client render match (React #418/#422).
  const [pdfReaderState, setPdfReaderState] = React.useState(() => createRetainedPdfReaderState(null));
  const pdfReaderInkFlushRef = React.useRef<(() => Promise<void>) | null>(null);
  React.useEffect(() => {
    if (paperInline) return;
    const restored = readActivePdfReaderSession();
    if (restored) setPdfReaderState(createRetainedPdfReaderState(restored));
  }, [paperInline]);
  const pdfReader = pdfReaderState.target;
  const pdfReaderOpen = pdfReaderState.open;
  const [dialogState, setDialogState] = React.useState<DialogState>(null);
  const [inlineSectionPath, setInlineSectionPath] = React.useState<string | null>(null);
  const [inlinePageTitlePath, setInlinePageTitlePath] = React.useState<string | null>(null);
  const [createNotebookDialogOpen, setCreateNotebookDialogOpen] = React.useState(false);
  const [openWorkspaceDialogOpen, setOpenWorkspaceDialogOpen] = React.useState(false);
  const [linkDesignDialog, setLinkDesignDialog] = React.useState<{
    open: boolean;
    mode: "link" | "relink";
    initialPath?: string;
    replacePath?: string;
  }>({ open: false, mode: "link" });
  const [dialogValue, setDialogValue] = React.useState("");
  const [dialogSelectValue, setDialogSelectValue] = React.useState("");
  const [captureDialog, setCaptureDialog] = React.useState<CaptureDialogState>(() => {
    const retained = typeof window === "undefined" ? null : readQuickCaptureDraft(window.localStorage);
    return {
      open: false,
      captureId: retained?.captureId ?? null,
      destination: retained?.destination ?? "inbox",
      title: retained?.title ?? "Quick Capture",
      content: retained?.content ?? "",
      notebookPath: retained?.notebookPath ?? "",
      sectionPath: retained?.sectionPath ?? "",
      isSubmitting: false,
      error: null,
      savedPagePath: null,
    };
  });
  React.useEffect(() => {
    if (!captureDialog.open || !captureDialog.savedPagePath) return;
    const frame = window.requestAnimationFrame(() => {
      document.getElementById("capture-done")?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [captureDialog.open, captureDialog.savedPagePath]);
  React.useEffect(() => {
    if (!captureDialog.captureId) return;
    writeQuickCaptureDraft(window.localStorage, {
      captureId: captureDialog.captureId,
      destination: captureDialog.destination,
      title: captureDialog.title,
      content: captureDialog.content,
      notebookPath: captureDialog.notebookPath,
      sectionPath: captureDialog.sectionPath,
    });
  }, [captureDialog]);
  const [expandedNotebooks, setExpandedNotebooks] = React.useState<Set<string>>(new Set());
  const [expandedSections, setExpandedSections] = React.useState<Set<string>>(new Set());
  const [closedNotebooks, setClosedNotebooks] = React.useState<Set<string>>(() => new Set(initialClosedNotebooks));
  const closedNotebooksRef = React.useRef<Set<string>>(new Set(initialClosedNotebooks));
  // SN-382: keep the closed set's identity stable unless its contents change, so
  // scoped tree requests only discard responses when the scope really moved.
  const commitClosedNotebooks = React.useCallback((next: Set<string>) => {
    if (sameNotebookSet(next, closedNotebooksRef.current)) return;
    closedNotebooksRef.current = next;
    setClosedNotebooks(next);
  }, []);
  const [pinnedNotebooks, setPinnedNotebooks] = React.useState<Set<string>>(new Set());
  const [pinnedPages, setPinnedPages] = React.useState<Set<string>>(new Set());
  const [notebookOrder, setNotebookOrder] = React.useState<string[]>([]);
  const [notebookGroups, setNotebookGroups] = React.useState<NotebookGroup[]>([]);
  const [archivedNotebooks, setArchivedNotebooks] = React.useState<Set<string>>(new Set());
  const [sidebarOpen, setSidebarOpen] = React.useState(false);
  const [mobileSheetView, setMobileSheetView] = React.useState<"rail" | "section-pages">("rail");
  const [mobileDrillSectionPath, setMobileDrillSectionPath] = React.useState<string | null>(null);
  const [mobileDrillNotebookPath, setMobileDrillNotebookPath] = React.useState<string | null>(null);
  const [notebookRailCollapsed, setNotebookRailCollapsed] = React.useState(false);
  const [notebookRailWidth, setNotebookRailWidth] = React.useState(NOTEBOOK_RAIL_DEFAULT_WIDTH);
  const [treeSidebarCollapsed, setTreeSidebarCollapsed] = React.useState(false);
  const [treeSidebarWidth, setTreeSidebarWidth] = React.useState(TREE_SIDEBAR_DEFAULT_WIDTH);
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [advancedPrintSettingsOpen, setAdvancedPrintSettingsOpen] = React.useState(false);
  const [sessionPrintSettings, setSessionPrintSettings] = React.useState<PrintSettings | null>(
    null
  );
  const [searchOpen, setSearchOpen] = React.useState(false);
  const [searchQuery, setSearchQuery] = React.useState("");
  // SN-288: incremental, lazily-synced index — never rebuilt on the typing path.
  const searchIndexerRef = React.useRef<VaultSearchIndexer | null>(null);
  if (!searchIndexerRef.current) {
    searchIndexerRef.current = new VaultSearchIndexer();
  }
  const [serverSearchResults, setServerSearchResults] = React.useState<SearchResult[]>([]);
  const [serverSearchState, setServerSearchState] = React.useState<"idle" | "loading" | "ready" | "error">("idle");
  const [isLoadingTree, setIsLoadingTree] = React.useState(!serverVault || startupBaselineMode);
  const [isReloading, setIsReloading] = React.useState(false);
  const [isRefreshingNote, setIsRefreshingNote] = React.useState(false);
  const [isDialogSubmitting, setIsDialogSubmitting] = React.useState(false);
  const [createNotebookError, setCreateNotebookError] = React.useState<string | null>(null);
  const [docxImportTargetSectionPath, setDocxImportTargetSectionPath] = React.useState<string | null>(null);
  const [pagePackageImportTargetSectionPath, setPagePackageImportTargetSectionPath] = React.useState<string | null>(null);
  const [saveState, setSaveState] = React.useState<SaveState>("idle");
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const [reloadSafetyMessage, setReloadSafetyMessage] = React.useState<string | null>(null);
  const [pendingPageReload, setPendingPageReload] = React.useState<PendingPageReload | null>(null);
  const [pendingVaultReload, setPendingVaultReload] = React.useState<PendingVaultReload | null>(null);
  const [syncConnectionState, setSyncConnectionState] = React.useState<SyncConnectionState>("connecting");
  const [aiOpen, setAiOpen] = React.useState(false);
  const [aiMessages, setAiMessages] = React.useState<AiSidebarMessage[]>([]);
  const [aiComposerResetKey, setAiComposerResetKey] = React.useState(0);
  const [aiComposerInjectKey, setAiComposerInjectKey] = React.useState(0);
  const aiComposerSnapshotRef = React.useRef<AiComposerSnapshot>({ draft: "", attachments: [] });
  const [aiFailedSend, setAiFailedSendState] = React.useState<AiFailedSendRecord | null>(null);
  const aiFailedSendRef = React.useRef<AiFailedSendRecord | null>(null);
  const setAiFailedSend = React.useCallback(
    (next: AiFailedSendRecord | null, options: { revoke?: boolean } = {}) => {
      const previous = aiFailedSendRef.current;
      if (previous && previous !== next && options.revoke) {
        revokeComposerAttachmentUrls(previous.attachments);
      }
      aiFailedSendRef.current = next;
      setAiFailedSendState(next);
    },
    []
  );
  const [vaultAiScope, setVaultAiScope] = React.useState<AiScope>("whole");
  const [workspaceAiScope, setWorkspaceAiScope] = React.useState<{ capability: string; scope: AiScope | null } | null>(null);
  const [checkedWorkspaceThread, setCheckedWorkspaceThread] = React.useState<string | null>(null);
  const workspaceCapability = activeProjectWorkspace ? workspaceSession?.capability : undefined;
  const workspaceScopeSelection = workspaceAiScope?.capability === workspaceCapability ? workspaceAiScope?.scope : undefined;
  const workspaceScopeWriteRef = React.useRef<Promise<void>>(Promise.resolve());
  const [vaultKeepConversation, setKeepConversation] = React.useState(false);
  const keepConversation = Boolean(activeProjectWorkspace) || vaultKeepConversation;
  // SN-356: Companion threads whose owner ticked "Computer" access. In-memory
  // only (never persisted) so every reload / new session starts disarmed.
  const [computerAccessThreads, setComputerAccessThreads] = React.useState<ReadonlySet<string>>(() => new Set());
  const computerAccessThreadsRef = React.useRef<ReadonlySet<string>>(computerAccessThreads);
  computerAccessThreadsRef.current = computerAccessThreads;
  const [aiSectionContext, setAiSectionContext] = React.useState<EditorSectionContext | null>(null);
  const [aiProviders, setAiProviders] = React.useState<Array<{ id: string; name: string; models?: string[]; modelLabels?: Record<string, string> }>>([]);
  const [aiActiveProviderId, setAiActiveProviderId] = React.useState("");
  const [aiActiveModel, setAiActiveModel] = React.useState("");
  const [aiActiveEffort, setAiActiveEffort] = React.useState("");
  const [pinnedCompanionModels, setPinnedCompanionModels] = React.useState<PinnedCompanionModel[]>([]);
  const [fastLaneProviderId, setFastLaneProviderId] = React.useState("claude");
  const [fastLaneModel, setFastLaneModel] = React.useState("haiku");
  const [aiVerboseEnabled, setAiVerboseEnabled] = React.useState(true);
  const [aiSystemPrompt, setAiSystemPrompt] = React.useState("");
  const [aiDefaultSystemPrompt, setAiDefaultSystemPrompt] = React.useState("");
  const [aiSidebarWidth, setAiSidebarWidth] = React.useState(AI_SIDEBAR_DEFAULT_WIDTH);
  const [isWideViewport, setIsWideViewport] = React.useState(false);
  const [expandedPages, setExpandedPages] = React.useState<Set<string>>(() => readStoredStringSet(EXPANDED_PAGES_STORAGE_KEY));
  const [ghostVersions, setGhostVersions] = React.useState<VisibleGhostVersions | null>(null);
  const openPdfReader = React.useCallback((target: PdfAttachmentTarget) => {
    const currentPath = draftRef.current?.path ?? null;
    const currentPaper = currentPath && isBibliographyPath(currentPath) ? currentPath : undefined;
    if (paperInline && window.parent !== window && currentPaper) {
      // SN-281: an embedded paper editor hands its PDF to the top shell, which
      // opens the paper reading shell instead of a reader inside the frame.
      window.parent.postMessage(
        { type: "paper-open-pdf", paperPath: currentPaper, target: { href: target.href, fileName: target.fileName } },
        window.location.origin
      );
      return;
    }
    const paperPath = target.paperPath ?? currentPaper;
    const next = paperPath ? { ...target, paperPath } : target;
    void (async () => {
      await pdfReaderInkFlushRef.current?.();
      writeActivePdfReaderSession(next);
      setPdfReaderState((current) => openRetainedPdfReader(current, next));
    })().catch(() => toast.error("Save the PDF annotations before opening another document."));
  }, [paperInline]);
  // SN-281 paper reading shell: PDF | paper notes dock | Companion overlay.
  const paperShellPath = pdfReaderOpen ? pdfReader?.paperPath ?? null : null;
  const [paperNotesWidth, setPaperNotesWidth] = React.useState(PAPER_NOTES_DEFAULT_WIDTH);
  const [paperNotesOpen, setPaperNotesOpen] = React.useState(true);
  // Narrow viewports show notes as a layer over the PDF; it starts hidden per open.
  const [paperNotesOverlayOpen, setPaperNotesOverlayOpen] = React.useState(false);
  const [viewportWidth, setViewportWidth] = React.useState(1280);
  const [paperFrameReady, setPaperFrameReady] = React.useState(false);
  const [paperDockActivated, setPaperDockActivated] = React.useState(false);
  const [paperShellError, setPaperShellError] = React.useState<string | null>(null);
  const paperFrameRef = React.useRef<HTMLIFrameElement>(null);
  const liveFramesRef = React.useRef(new WeakSet<Window>());
  const paperLayout = paperShellLayout({
    viewportWidth,
    notesWidth: paperNotesWidth,
    notesOpen: paperNotesOpen,
    overlayOpen: paperNotesOverlayOpen,
  });
  const closePdfReader = React.useCallback(async (): Promise<boolean> => {
      try {
        await pdfReaderInkFlushRef.current?.();
      } catch {
        toast.error("Save the PDF annotations before closing the reader.");
        return false;
      }
      const frame = paperFrameRef.current;
      if (frame?.contentWindow && liveFramesRef.current.has(frame.contentWindow)) {
        // Same save handshake as SN-279 inline frames: never discard dock edits.
        setPaperShellError(null);
        if (!(await flushPaperFrame(frame))) {
          setPaperShellError("Paper notes could not be saved. The reader stays open — retry closing.");
          return false;
        }
      }
      writeActivePdfReaderSession(null);
      // Keep exactly one loaded EmbedPDF tree hidden for same-tab same-PDF
      // resume. Opening a different href changes the keyed host and disposes it.
      setPdfReaderState(closeRetainedPdfReader);
      return true;
  }, []);
  const handlePdfReaderPageChange = React.useCallback((page: number, pageCount?: number) => {
    setPdfReaderState((current) => {
      if (
        !current.target ||
        (current.target.page === page && current.target.pageCount === pageCount)
      ) {
        return current;
      }
      const nextTarget = { ...current.target, page, pageCount };
      writeActivePdfReaderSession(nextTarget);
      return { ...current, target: nextTarget };
    });
  }, []);
  const isInitialTreeLoadRef = React.useRef(true);
  const vaultUiStateRef = React.useRef<VaultUiStatePayload | null>(null);
  const [vaultUiStateHydrated, setVaultUiStateHydrated] = React.useState(false);
  const expandedNotebooksRef = React.useRef(expandedNotebooks);
  const expandedSectionsRef = React.useRef(expandedSections);
  const expandedPagesRef = React.useRef(expandedPages);
  const treeRef = React.useRef(tree);
  const [versionPreview, setVersionPreview] = React.useState<VersionPreviewState | null>(null);
  const [pageContextMenu, setPageContextMenu] = React.useState<PageContextMenuState | null>(null);
  const [ghostContextMenu, setGhostContextMenu] = React.useState<GhostContextMenuState | null>(null);
  const [inkReloadNonce, setInkReloadNonce] = React.useState(0);
  const [playingMusicAnchor, setPlayingMusicAnchor] = React.useState<string | null>(null);
  const [spreadsheetReloadNonce, setSpreadsheetReloadNonce] = React.useState(0);
  const [jupyterFrameCache, setJupyterFrameCache] = React.useState<
    JupyterFrameEntry<JupyterNotebookViewProps["workspace"]>[]
  >([]);
  const activeJupyterFrameIdentity = draft?.noteType === "jupyter"
    ? jupyterFrameIdentity(draft.path, activeProjectWorkspace?.rootPath)
    : null;
  const activeJupyterFrameIdentityRef = React.useRef(activeJupyterFrameIdentity);
  activeJupyterFrameIdentityRef.current = activeJupyterFrameIdentity;
  const reloadActiveJupyterFrame = React.useCallback(() => {
    const identity = activeJupyterFrameIdentityRef.current;
    if (identity) setJupyterFrameCache((current) => reloadJupyterFrame(current, identity));
  }, []);
  // SN-360: seed the active frame during render so the first paint already has a
  // height-bearing host. Waiting for the SN-348 touch effect left a blank /
  // zero-height surface on mobile WebKit/PWA.
  if (draft?.noteType === "jupyter" && activeJupyterFrameIdentity) {
    const seeded = touchJupyterFrame(jupyterFrameCache, {
      identity: activeJupyterFrameIdentity,
      pagePath: draft.path,
      title: draft.title,
      workspace: activeProjectWorkspace ?? undefined,
    });
    if (seeded !== jupyterFrameCache) {
      setJupyterFrameCache(seeded);
    }
  }
  React.useEffect(() => {
    setJupyterFrameCache((current) => {
      const validPaths = new Set(tree.flatMap((notebook) => [
        ...notebook.pages.map((page) => page.path),
        ...notebook.sections.flatMap((section) => section.pages.map((page) => page.path)),
      ]));
      // SN-348: only the armed Deep Work root's synthetic page stays cacheable;
      // leaving an opened workspace (SN-266) releases its frame.
      if (projectWorkspace) validPaths.add(deepWorkPendingPath(projectWorkspace));
      const retained = vaultRoot && tree.length > 0 ? pruneJupyterFrames(current, validPaths) : current;
      if (draft?.noteType !== "jupyter" || !activeJupyterFrameIdentity) return retained;
      return touchJupyterFrame(retained, {
        identity: activeJupyterFrameIdentity,
        pagePath: draft.path,
        title: draft.title,
        workspace: activeProjectWorkspace ?? undefined,
      });
    });
  }, [activeJupyterFrameIdentity, activeProjectWorkspace, draft?.noteType, draft?.path, draft?.title, projectWorkspace, tree, vaultRoot]);
  // SN-270: an in-place refresh request for the focused Deep Work document.
  // Deliberately NOT folded into the Jupyter view's React key - see
  // src/lib/deep-work-refresh.ts for why a remount loses the root.
  const [workspaceDocumentReload, setWorkspaceDocumentReload] =
    React.useState<{ path: string; nonce: number } | null>(null);
  const [vaultNotebookSync, setVaultNotebookSync] =
    React.useState<{ pagePath: string; path: string; nonce: number } | null>(null);
  const [workspaceDocumentRemoved, setWorkspaceDocumentRemoved] =
    React.useState<{ path: string; nonce: number } | null>(null);
  const [workspaceDocumentConflict, setWorkspaceDocumentConflict] = React.useState<string | null>(null);
  const [workspaceCellRun, setWorkspaceCellRun] = React.useState<{
    path: string;
    nonce: number;
    run: import("@/server/jupyter/cell-run").JupyterCellRunPayload;
  } | null>(null);
  // SN-400: Follow Companion (default on, remembered per browser).
  const [followCompanion, setFollowCompanionState] = React.useState(() =>
    typeof window === "undefined" ? true : readDeepWorkFollowPreference(window.localStorage)
  );
  const followCompanionRef = React.useRef(followCompanion);
  followCompanionRef.current = followCompanion;
  const setFollowCompanion = React.useCallback((enabled: boolean) => {
    setFollowCompanionState(enabled);
    if (typeof window !== "undefined") writeDeepWorkFollowPreference(window.localStorage, enabled);
  }, []);
  const [workspaceFollow, setWorkspaceFollow] = React.useState<DeepWorkFollowRequest | null>(null);
  const followedRunIdsRef = React.useRef<Set<string>>(new Set());
  // Latest run snapshot for a file that was not focused yet (replayed once it is).
  const pendingWorkspaceRunsRef = React.useRef<Map<string, import("@/server/jupyter/cell-run").JupyterCellRunPayload>>(new Map());
  // SN-401: shell commands Companion ran in turns this tab started or watches.
  const [companionCommands, setCompanionCommands] = React.useState<CompanionCommandEntry[]>([]);
  const companionFrameActionsRef = React.useRef<Set<string>>(new Set());
  const [companionEditingFrame, setCompanionEditingFrame] = React.useState(false);
  React.useEffect(() => {
    companionFrameActionsRef.current.clear();
    setCompanionEditingFrame(false);
  }, [workspaceSession?.rootPath]);
  const [activeJupyterFocus, setActiveJupyterFocus] = React.useState<JupyterFocusState | null>(null);
  const activeJupyterFocusRef = React.useRef<JupyterFocusState | null>(null);
  const workspaceSessionRef = React.useRef<JupyterSessionView | null>(null);
  const workspaceReturnStateRef = React.useRef<{
    draft: PageDraft | null;
    activeNotebookPath: string | null;
    activeSectionPath: string | null;
    activePagePath: string | null;
  } | null>(null);
  const [logReloadNonce, setLogReloadNonce] = React.useState(0);
  const [designReloadNonce, setDesignReloadNonce] = React.useState(0);
  const [appReloadRequestNonce, setAppReloadRequestNonce] = React.useState(0);

  React.useEffect(() => {
    if (
      activeJupyterFocus &&
      (draft?.noteType !== "jupyter" || activeJupyterFocus.pagePath !== draft.path)
    ) {
      setActiveJupyterFocus(null);
    }
  }, [activeJupyterFocus, draft?.noteType, draft?.path]);

  const versionPreviewRef = React.useRef<VersionPreviewState | null>(null);
  const timerRef = React.useRef<number | null>(null);
  const ghostDismissTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const ghostFadeTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const inkCanvasRef = React.useRef<InkCanvasHandle | null>(null);
  const designInkRef = React.useRef<AnnotationLayerHandle | null>(null);
  const [inkEngine, setInkEngine] = React.useState<AvailableInkEngineId>(DEFAULT_INK_ENGINE);
  const inkEngineRef = React.useRef(inkEngine);
  inkEngineRef.current = inkEngine;
  React.useEffect(() => setInkEngine(readInkEngine()), []);
  const spreadsheetPageRef = React.useRef<SpreadsheetPageHandle | null>(null);
  const annotationLayerRef = React.useRef<AnnotationLayerHandle | null>(null);
  const handleInkEngineChange = React.useCallback(async (requested: InkEngineId) => {
    const next = await changeInkEngine(inkEngine, requested, async () => {
      const surface = inkCanvasRef.current ?? designInkRef.current ?? annotationLayerRef.current;
      await surface?.flushPending();
      await pdfReaderInkFlushRef.current?.();
    });
    setInkEngine(next);
  }, [inkEngine]);
  const hydratingRef = React.useRef(false);
  const draftRef = React.useRef<PageDraft | null>(initialWorkspaceDraft);
  const activePagePathRef = React.useRef<string | null>(null);
  const activeNotebookPathRef = React.useRef<string | null>(null);
  const activeSectionPathRef = React.useRef<string | null>(null);
  const lastSavedSnapshotRef = React.useRef<string | null>(
    // SN-263: sticky restore seeds the draft at mount without hydrateDraft.
    initialWorkspaceDraft ? snapshotDraft(initialWorkspaceDraft) : null
  );
  const pendingPageReloadRef = React.useRef<PendingPageReload | null>(null);
  const pendingVaultReloadRef = React.useRef<PendingVaultReload | null>(null);
  const savingRef = React.useRef(false);
  const activeSavePromiseRef = React.useRef<Promise<boolean> | null>(null);
  const queuedSaveRef = React.useRef(false);
  // When a companion/external write lands on an open design page, suppress
  // in-flight and queued Source-tab autosaves so a late PUT cannot overwrite
  // the companion bytes before the owner clicks Reload.
  const designRemoteWriteFenceRef = React.useRef(false);
  const flushSaveRef = React.useRef<() => Promise<boolean>>(async () => true);
  const draftEpochRef = React.useRef(0);
  const editorRef = React.useRef<RichTextEditorHandle | null>(null);
  const paperCaretRef = React.useRef<number | null>(null);
  const docxImportInputRef = React.useRef<HTMLInputElement | null>(null);
  const pagePackageImportInputRef = React.useRef<HTMLInputElement | null>(null);
  const socketRef = React.useRef<Socket | null>(null);
  const syncOriginIdRef = React.useRef<string | null>(null);
  const activeTurnIdRef = React.useRef<string | null>(null);
  const inlineRelayRef = React.useRef<InlineAiRelayMirror | null>(null);
  // SN-362: thread a turn was submitted on before its Keep ON restore resolved.
  const unrestoredSubmitThreadRef = React.useRef<string | null>(null);
  const activeAssistantMessageIdRef = React.useRef<string | null>(null);
  const aiSubmitGenerationRef = React.useRef(0);
  // SN-80 companion session persistence refs.
  const keepConversationRef = React.useRef(false);
  const aiMessagesRef = React.useRef<AiSidebarMessage[]>([]);
  const aiMessagesBindingKeyRef = React.useRef<string | null>(null);
  // The in-memory transcript may only be persisted to the thread it is bound to.
  // Without this, a save racing a thread switch (e.g. leaving Deep Work, whose
  // messages are still in memory) writes one conversation over another page's.
  const isTranscriptBoundTo = (path: string, scopeKey: string) =>
    aiMessagesBindingKeyRef.current === `${path}::${scopeKey}`;
  const companionScopeKeyRef = React.useRef<string>("whole");
  // SN-202: current displayed thread's storePath (shared-scope identity). Async
  // turn-lifecycle gates compare against this, not the active page, so a shared
  // page_tree turn stays bound while navigating within its subtree.
  const companionStorePathRef = React.useRef<string>("");
  const companionSidecarRef = React.useRef<CompanionSidecar | null>(null);
  const companionPageRef = React.useRef<string | null>(null);
  const companionLoadedRef = React.useRef<{ path: string; scopeKey: string } | null>(null);
  const companionResumeIdRef = React.useRef<string | null>(null);
  const aiActiveProviderIdRef = React.useRef("");
  const aiActiveModelRef = React.useRef("");
  const aiActiveEffortRef = React.useRef("");
  const companionLoadGenRef = React.useRef(0);
  // SN-132 live-turn reattach state.
  // Highest applied chat_event seq for the observed turn (the resume cursor).
  const activeTurnLastSeqRef = React.useRef(-1);
  // SN-429: browser Send / first-text / done render times → chat trace.
  const companionTurnTimingRef = React.useRef(createCompanionTurnTiming());
  // Page + scope the in-flight turn belongs to (for durable pointer cleanup).
  const activeTurnContextRef = React.useRef<{ path: string; scopeKey: string } | null>(null);
  const pendingTerminalTurnPersistRef = React.useRef<{ path: string; scopeKey: string; turnId: string; keep: boolean } | null>(null);
  // Dedupe reattach discovery so we probe the durable pointer once per page+scope.
  const reattachDiscoveryKeyRef = React.useRef<string | null>(null);
  const prevCompanionDisposeRef = React.useRef<{ path: string | null; scopeKey: string; deepWork?: boolean }>({
    path: null,
    scopeKey: "whole",
  });
  const prevKeepConversationRef = React.useRef(false);
  const restoredVolatileCompanionRef = React.useRef<string | null>(null);
  const aiStoredSettingsRef = React.useRef<ChatSettingsResponse>({});
  const [aiTurnActive, setAiTurnActive] = React.useState(false);
  const companionQueuesRef = React.useRef(new CompanionMessageQueues<QueuedAiRequest>());
  const queueTurnMetaRef = React.useRef(new Map<string, { path: string; scopeKey: string; assistantMessageId: string; workspaceCapability?: string }>());
  const [companionQueueVersion, setCompanionQueueVersion] = React.useState(0);
  const refreshCompanionQueueRef = React.useRef(() => setCompanionQueueVersion(value => value + 1));
  const pumpCompanionQueueRef = React.useRef<(threadKey: string) => void>(() => undefined);
  const queueTerminalRef = React.useRef<(turnId: string, successful: boolean) => void>(() => undefined);
  // SN-211: closed-panel companion affordance. `companionAnswerReady` lights the
  // companion icon when a turn reaches terminal SUCCESS while the panel is closed
  // (viewed = acknowledged, cleared on open). `companionTurnPending` drives the
  // subtle "working" affordance while a watched turn is still in flight. Both are
  // fed by the existing durable-turn terminal stream — no second turn lifecycle.
  const [companionAnswerReady, setCompanionAnswerReady] = React.useState(false);
  const [companionTurnPending, setCompanionTurnPending] = React.useState(false);
  // SN-373: per-thread (page / notebook-section) working → ready → acknowledged
  // indicators for the page sidebar. Fed by the same signals as SN-211 above, but
  // keyed by thread address so parallel turns (SN-322) each keep their own dot.
  const [companionThreadIndicators, setCompanionThreadIndicators] =
    React.useState<CompanionThreadIndicatorState>(EMPTY_COMPANION_THREAD_INDICATORS);
  // SN-377: host-parked Jupyter cell wakes (pending -> resuming -> resumed |
  // cancelled | failed). Server-owned; this is the tab's mirror from
  // GET /api/companion/cell-wakes + `companion_cell_wake` socket events.
  const [companionCellWakes, setCompanionCellWakes] = React.useState<CompanionCellWake[]>([]);
  const [cancellingCellWakeIds, setCancellingCellWakeIds] = React.useState<string[]>([]);
  const [cellWakeErrors, setCellWakeErrors] = React.useState<Record<string, string>>({});
  const cellWakeEventRef = React.useRef<((wake: CompanionCellWake) => void) | null>(null);
  const recoveringCellWakeIdsRef = React.useRef(new Set<string>());
  // SN-432: Companion page_reveal. The socket effect forwards requests here;
  // the handler (bound after openPage) runs open-then-scroll and answers.
  const companionRevealRef = React.useRef<((payload: unknown) => void) | null>(null);
  const [jupyterReveal, setJupyterReveal] = React.useState<
    (CompanionFrameReveal & { pagePath: string; workspaceRoot?: string }) | null
  >(null);
  const jupyterRevealWaitersRef = React.useRef(new Map<string, (result: CompanionRevealResult) => void>());
  const handleJupyterRevealResult = React.useCallback((requestId: string, result: CompanionRevealResult) => {
    jupyterRevealWaitersRef.current.get(requestId)?.(result);
  }, []);
  const ownerKeyAtRef = React.useRef(0);
  const cellWakeSyncRef = React.useRef<(() => void) | null>(null);
  // "Viewed" = the companion is open AND showing that exact thread right now.
  const isCompanionThreadViewedNow = React.useCallback(
    (threadKey: string) =>
      aiOpenRef.current &&
      Boolean(companionStorePathRef.current) &&
      companionIndicatorThreadKey({
        storePath: companionStorePathRef.current,
        scopeKey: companionScopeKeyRef.current,
      }) === threadKey,
    []
  );
  // Live mirror of `aiOpen` for the socket closure, and the turn id watched for a
  // background (closed-panel) terminal event. `watchedTurnIdRef` survives the
  // detach-on-close path so completion is still observed after the panel closes.
  const aiOpenRef = React.useRef(false);
  const watchedTurnIdRef = React.useRef<string | null>(null);
  const aiSidebarPointerCleanupRef = React.useRef<(() => void) | null>(null);
  const aiSidebarWidthHydratedRef = React.useRef(false);
  const leftSidebarPointerCleanupRef = React.useRef<(() => void) | null>(null);
  const notebookRailWidthHydratedRef = React.useRef(false);
  const treeSidebarWidthHydratedRef = React.useRef(false);
  const notebookRailRef = React.useRef<HTMLElement>(null);
  const treeSidebarRailRef = React.useRef<HTMLElement>(null);
  const aiSidebarRailRef = React.useRef<HTMLElement>(null);

  if (!syncOriginIdRef.current) {
    syncOriginIdRef.current = createSyncOriginId();
  }

  const handleAiComposerSnapshot = React.useCallback((snapshot: AiComposerSnapshot) => {
    const nextAttachmentIds = new Set(snapshot.attachments.map((attachment) => attachment.id));
    aiComposerSnapshotRef.current.attachments.forEach((attachment) => {
      if (
        attachment.kind === "image" &&
        !nextAttachmentIds.has(attachment.id) &&
        typeof URL !== "undefined"
      ) {
        URL.revokeObjectURL(attachment.url);
      }
    });
    aiComposerSnapshotRef.current = {
      draft: snapshot.draft,
      attachments: snapshot.attachments,
    };
  }, []);

  const clearAiComposerSnapshot = React.useCallback(() => {
    handleAiComposerSnapshot({ draft: "", attachments: [] });
  }, [handleAiComposerSnapshot]);

  const resetAiComposer = React.useCallback(() => {
    clearAiComposerSnapshot();
    // SN-287: a failed send belongs to the thread it was typed in.
    setAiFailedSend(null, { revoke: true });
    setAiComposerResetKey((current) => current + 1);
  }, [clearAiComposerSnapshot, setAiFailedSend]);

  // SN-254: Answer-comment prose → open Companion with a prefilled composer draft.
  const handleJupyterAskInCompanion = React.useCallback(
    (payload: { draft: string }) => {
      handleAiComposerSnapshot({
        draft: payload.draft,
        attachments: aiComposerSnapshotRef.current.attachments,
      });
      setAiComposerInjectKey((current) => current + 1);
      setAiOpen(true);
    },
    [handleAiComposerSnapshot]
  );

  React.useEffect(() => {
    setNotebookRailCollapsed(readNotebookRailCollapsed());
    setNotebookRailWidth(readNotebookRailWidth());
    notebookRailWidthHydratedRef.current = true;
    setTreeSidebarCollapsed(readTreeSidebarCollapsed());
    setTreeSidebarWidth(readTreeSidebarWidth());
    treeSidebarWidthHydratedRef.current = true;
  }, []);

  const setNotebookRailCollapsedAndStore = React.useCallback((collapsed: boolean) => {
    setNotebookRailCollapsed(collapsed);
    writeNotebookRailCollapsed(collapsed);
  }, []);

  const setTreeCollapsed = React.useCallback((collapsed: boolean) => {
    setTreeSidebarCollapsed(collapsed);
    writeTreeSidebarCollapsed(collapsed);
  }, []);

  const drillToMobileSection = React.useCallback((sectionPath: string) => {
    const notebook = tree.find((item) => item.sections.some((section) => section.path === sectionPath));
    setMobileDrillNotebookPath(notebook?.path ?? null);
    setMobileDrillSectionPath(sectionPath);
    setMobileSheetView("section-pages");
  }, [tree]);

  const drillToMobileRoot = React.useCallback((notebookPath: string) => {
    setMobileDrillNotebookPath(notebookPath);
    setMobileDrillSectionPath(null);
    setMobileSheetView("section-pages");
  }, []);

  const backToMobileRail = React.useCallback(() => {
    setMobileSheetView("rail");
    setMobileDrillSectionPath(null);
    setMobileDrillNotebookPath(null);
  }, []);

  // SN-365: one Bibliography for both nav panes. The page pane's paper count filters it; the rail
  // shows it, so a collapsed rail (or the mobile sheet's page view) is brought back first.
  const [bibliographyOpen, setBibliographyOpen] = React.useState(false);
  const [bibliographyFilterPage, setBibliographyFilterPage] = React.useState<{ path: string; title: string } | null>(null);
  const [bibliographyRevealNonce, setBibliographyRevealNonce] = React.useState(0);
  const bibliographyRevealPendingRef = React.useRef(false);
  const bibliographyController = React.useMemo<SidebarBibliographyController>(() => ({
    open: bibliographyOpen,
    filterPage: bibliographyFilterPage,
    setOpen: setBibliographyOpen,
    setFilterPage: setBibliographyFilterPage,
    showPagePapers: (page) => {
      setBibliographyFilterPage({ path: page.path, title: page.title });
      setBibliographyOpen(true);
      setNotebookRailCollapsedAndStore(false);
      backToMobileRail();
      bibliographyRevealPendingRef.current = true;
      setBibliographyRevealNonce((nonce) => nonce + 1);
    },
    revealNonce: bibliographyRevealNonce,
    takeReveal: () => {
      const pending = bibliographyRevealPendingRef.current;
      bibliographyRevealPendingRef.current = false;
      return pending;
    },
  }), [backToMobileRail, bibliographyFilterPage, bibliographyOpen, bibliographyRevealNonce, setNotebookRailCollapsedAndStore]);

  React.useEffect(() => {
    if (typeof window === "undefined" || !notebookRailWidthHydratedRef.current) return;
    writeNotebookRailWidth(notebookRailWidth);
  }, [notebookRailWidth]);

  React.useEffect(() => {
    if (typeof window === "undefined" || !treeSidebarWidthHydratedRef.current) {
      return;
    }
    writeTreeSidebarWidth(treeSidebarWidth);
  }, [treeSidebarWidth]);

  React.useEffect(() => {
    versionPreviewRef.current = versionPreview;
  }, [versionPreview]);

  React.useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  React.useEffect(() => {
    projectWorkspaceRef.current = projectWorkspace;
  }, [projectWorkspace]);

  // SN-381: a Companion-reload conflict notice never outlives its workspace session.
  React.useEffect(() => {
    setWorkspaceDocumentConflict(null);
  }, [workspaceSession]);

  React.useEffect(() => {
    const previous = activeJupyterFocusRef.current;
    activeJupyterFocusRef.current = activeJupyterFocus;
    // SN-400: a followed run updated before its file was focused; show its latest state now.
    const focusedPath = activeJupyterFocus?.workspacePath;
    if (focusedPath && focusedPath !== previous?.workspacePath) {
      const pendingRun = pendingWorkspaceRunsRef.current.get(focusedPath);
      if (pendingRun) {
        pendingWorkspaceRunsRef.current.delete(focusedPath);
        setWorkspaceCellRun((current) => ({ path: focusedPath, nonce: (current?.nonce ?? 0) + 1, run: pendingRun }));
      }
    }
    // SN-381: the "unsaved edits blocked a Companion reload" notice is about one
    // document state; it clears once the owner saves/reloads or switches file.
    if (
      previous &&
      (!activeJupyterFocus ||
        previous.workspacePath !== activeJupyterFocus.workspacePath ||
        (previous.isDirty && activeJupyterFocus.isDirty === false))
    ) {
      setWorkspaceDocumentConflict(null);
    }
  }, [activeJupyterFocus]);

  React.useEffect(() => {
    workspaceSessionRef.current = workspaceSession;
  }, [workspaceSession]);

  React.useEffect(() => {
    activePagePathRef.current = activePagePath;
  }, [activePagePath]);

  React.useEffect(() => {
    activeNotebookPathRef.current = activeNotebookPath;
  }, [activeNotebookPath]);

  React.useEffect(() => {
    activeSectionPathRef.current = activeSectionPath;
  }, [activeSectionPath]);

  React.useEffect(() => {
    pendingPageReloadRef.current = pendingPageReload;
  }, [pendingPageReload]);

  React.useEffect(() => {
    pendingVaultReloadRef.current = pendingVaultReload;
  }, [pendingVaultReload]);

  React.useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const syncViewport = () => {
      setIsWideViewport(window.innerWidth >= 1280);
    };

    syncViewport();
    window.addEventListener("resize", syncViewport);
    return () => window.removeEventListener("resize", syncViewport);
  }, []);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(EXPANDED_PAGES_STORAGE_KEY, JSON.stringify([...expandedPages]));
  }, [expandedPages]);

  // SN-288: while search is closed, fold tree changes into the index only once
  // the editor goes idle, so typing never pays per-vault indexing cost. Open
  // search syncs synchronously below (incremental: only changed pages).
  React.useEffect(() => {
    if (searchOpen || typeof window === "undefined") {
      return;
    }
    const indexer = searchIndexerRef.current;
    if (!indexer) {
      return;
    }
    const run = () => {
      indexer.sync(tree);
    };
    if (typeof window.requestIdleCallback === "function") {
      const handle = window.requestIdleCallback(run, { timeout: 5000 });
      return () => window.cancelIdleCallback(handle);
    }
    const handle = window.setTimeout(run, 1500);
    return () => window.clearTimeout(handle);
  }, [searchOpen, tree]);

  React.useEffect(() => {
    treeRef.current = tree;
  }, [tree]);

  React.useEffect(() => {
    expandedNotebooksRef.current = expandedNotebooks;
  }, [expandedNotebooks]);

  React.useEffect(() => {
    expandedSectionsRef.current = expandedSections;
  }, [expandedSections]);

  React.useEffect(() => {
    expandedPagesRef.current = expandedPages;
  }, [expandedPages]);

  React.useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const storedWidth = Number(window.localStorage.getItem(AI_SIDEBAR_WIDTH_STORAGE_KEY) || "");
    if (!Number.isFinite(storedWidth) || storedWidth <= 0) {
      aiSidebarWidthHydratedRef.current = true;
      return;
    }

    const maxWidth = getAiSidebarMaxWidth(window.innerWidth);
    setAiSidebarWidth(clampAiSidebarWidth(storedWidth, AI_SIDEBAR_MIN_WIDTH, maxWidth));
    aiSidebarWidthHydratedRef.current = true;
  }, []);

  React.useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    if (!aiSidebarWidthHydratedRef.current) {
      return;
    }

    const maxWidth = getAiSidebarMaxWidth(window.innerWidth);
    setAiSidebarWidth((currentWidth) => clampAiSidebarWidth(currentWidth, AI_SIDEBAR_MIN_WIDTH, maxWidth));
    window.localStorage.setItem(AI_SIDEBAR_WIDTH_STORAGE_KEY, String(aiSidebarWidth));
  }, [aiSidebarWidth, isWideViewport]);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    if (!vaultUiStateHydrated) return;
    window.localStorage.setItem(CLOSED_NOTEBOOKS_STORAGE_KEY, JSON.stringify([...closedNotebooks]));
  }, [closedNotebooks, vaultUiStateHydrated]);

  const activeSelection = React.useMemo(
    () =>
      resolveSelection(tree, {
        notebookPath: activeNotebookPath,
        sectionPath: activeSectionPath,
        pagePath: activePagePath,
      }),
    [activeNotebookPath, activePagePath, activeSectionPath, tree]
  );
  const activeCreateTarget = React.useMemo(
    () => resolveCreateTargetFromSelection(activeSelection),
    [activeSelection]
  );

  const searchIndex = React.useMemo<VaultSearchIndex>(() => {
    if (!searchOpen) {
      // Closed: stable identity so result memos never recompute while typing.
      return EMPTY_VAULT_SEARCH_INDEX;
    }
    const indexer = searchIndexerRef.current as VaultSearchIndexer;
    // Current draft freshness: the live draft is patched into `tree`, so the
    // active page is re-indexed (alone) when search opens or the tree moves.
    indexer.sync(tree);
    return indexer.getIndex();
  }, [searchOpen, tree]);
  const trimmedSearchQuery = searchQuery.trim();
  const clientSearchResults = React.useMemo(
    () => searchVaultIndex(searchIndex, searchQuery),
    [searchIndex, searchQuery]
  );
  const recentSearchResults = React.useMemo(
    () => buildRecentSearchResults(searchIndex),
    [searchIndex]
  );
  const searchResults = trimmedSearchQuery
    ? clientSearchResults.length > 0
      ? clientSearchResults
      : serverSearchResults
    : recentSearchResults;
  const isShowingServerSearch =
    trimmedSearchQuery.length > 0 &&
    clientSearchResults.length === 0 &&
    serverSearchResults.length > 0;

  React.useEffect(() => {
    if (!searchOpen) {
      return;
    }

    if (!trimmedSearchQuery) {
      setServerSearchResults([]);
      setServerSearchState("idle");
      return;
    }

    if (clientSearchResults.length > 0) {
      setServerSearchResults([]);
      setServerSearchState("idle");
      return;
    }

    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      setServerSearchState("loading");
      void fetchSearchResults(trimmedSearchQuery, controller.signal)
        .then((results) => {
          setServerSearchResults(results);
          setServerSearchState("ready");
        })
        .catch((error: unknown) => {
          if (error instanceof DOMException && error.name === "AbortError") {
            return;
          }
          setServerSearchResults([]);
          setServerSearchState("error");
        });
    }, 120);

    return () => {
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [clientSearchResults.length, searchOpen, trimmedSearchQuery]);

  const allSections = React.useMemo(
    () =>
      tree.flatMap((notebook) =>
        notebook.sections.map((section) => ({
          notebookPath: notebook.path,
          notebookName: notebook.name,
          sectionPath: section.path,
          sectionName: section.name,
        }))
      ),
    [tree]
  );
  const currentCaptureDestination = captureDestinationLabel(captureDialog, tree);

  const aiSection = React.useMemo(() => {
    if (!draft) {
      return null;
    }

    return getSectionMarkdown(draft.content, aiSectionContext?.index ?? 0);
  }, [aiSectionContext?.index, draft]);

  const activePageChildren = React.useMemo(() => {
    if (!activePagePath) return [] as VaultPage[];
    return tree.flatMap((nb) =>
      [
        ...nb.pages.filter((p) => p.parentId === activePagePath),
        ...nb.sections.flatMap((sec) => sec.pages.filter((p) => p.parentId === activePagePath)),
      ]
    );
  }, [activePagePath, tree]);

  const allPages = React.useMemo(
    () => tree.flatMap((notebook) => [
      ...notebook.pages,
      ...notebook.sections.flatMap((section) => section.pages),
    ]),
    [tree]
  );

  /** SN-417: ordered sibling music pages for the active page (same chain anchor + same container).
   *  Uses musicChainAnchor so unrelated top-level music pages (parentId===null) don't group together. */
  const activeMusicSiblings = React.useMemo<Array<{ path: string; title: string }> | undefined>(() => {
    if (!draft || draft.noteType !== "music") return undefined;
    let containerPages: VaultPage[] = [];
    for (const nb of tree) {
      if (draft.sectionPath) {
        const sec = nb.sections.find((s) => s.path === draft.sectionPath);
        if (sec) { containerPages = sec.pages; break; }
      } else if (nb.path === draft.notebookPath) {
        containerPages = nb.pages;
        break;
      }
    }
    return filterMusicChain(containerPages, draft);
  }, [draft, tree]);

  const activeMusicPageIndex = React.useMemo(
    () => (activeMusicSiblings && draft ? activeMusicSiblings.findIndex((p) => p.path === draft.path) : undefined),
    [activeMusicSiblings, draft]
  );
  const activeMusicAnchor = draft?.noteType === "music" ? musicChainAnchor(draft) : null;
  const [musicDensityPending, setMusicDensityPending] = React.useState(false);

  React.useEffect(() => {
    if (playingMusicAnchor && activeMusicAnchor !== playingMusicAnchor) setPlayingMusicAnchor(null);
  }, [activeMusicAnchor, playingMusicAnchor]);

  const companionSubtreeRootPath = React.useMemo(
    () => (draft?.path ? resolveSubtreeRootPath(draft.path, allPages) : null),
    [draft?.path, allPages]
  );
  const companionSubtreeRootPage = React.useMemo(
    () =>
      companionSubtreeRootPath
        ? allPages.find((page) => page.path === companionSubtreeRootPath) ?? null
        : null,
    [allPages, companionSubtreeRootPath]
  );
  const hasPageTreeScope =
    activePageChildren.length > 0 ||
    Boolean(companionSubtreeRootPath && companionSubtreeRootPath !== draft?.path);

  const aiParentInfo = React.useMemo(() => {
    if (!draft) return null;
    return resolveAiScopeParentInfo({
      activePage: { path: draft.path, title: draft.title, parentId: draft.parentId },
      pages: allPages,
      sectionName: draft.sectionName,
      sectionPath: draft.sectionPath,
    });
  }, [allPages, draft]);
  const hasParentContext = isParentContextScopeAvailable(aiParentInfo);
  const hasSections = Boolean(draft?.sectionPath);
  const aiScopeOptions = React.useMemo(
    () =>
      paperShellPath ? getAiScopeOptions({ hasSections: false, hasPageChildren: false, hasParentContext: false }) : getAiScopeOptions({
        hasSections,
        hasPageChildren: hasPageTreeScope,
        hasParentContext,
      }),
    [hasParentContext, hasSections, hasPageTreeScope, paperShellPath]
  );
  const restoredWorkspaceScope = aiScopeOptions.find(({ value }) => value === workspaceScopeSelection)?.value;
  const workspaceScopeChoiceRequired = workspaceScopeSelection !== undefined && !restoredWorkspaceScope;
  const aiScope = activeProjectWorkspace ? restoredWorkspaceScope ?? "whole" : vaultAiScope;
  const aiSectionMarkdown = aiSection?.markdown ?? (aiScope === "section" ? draft?.content ?? "" : "");

  const aiPageTreeContext = React.useMemo(() => {
    if (!companionSubtreeRootPage || aiScope !== "page_tree") return "";
    return buildAiPageTreeMarkdown({
      activePage: {
        path: companionSubtreeRootPage.path,
        title: companionSubtreeRootPage.title,
        parentId: companionSubtreeRootPage.parentId,
      },
      pages: allPages,
    });
  }, [aiScope, allPages, companionSubtreeRootPage]);

  const aiPageTreeCount = React.useMemo(() => {
    if (!companionSubtreeRootPage || aiScope !== "page_tree") return 0;
    return countAiPageTreePages({
      activePage: {
        path: companionSubtreeRootPage.path,
        title: companionSubtreeRootPage.title,
        parentId: companionSubtreeRootPage.parentId,
      },
      pages: allPages,
    });
  }, [aiScope, allPages, companionSubtreeRootPage]);

  const aiParentContextMarkdown = React.useMemo(() => {
    if (!draft || aiScope !== "parent_context" || !aiParentInfo) return "";
    return buildAiParentContextMarkdown({
      pageTitle: draft.title,
      pageContent: draft.content,
      parentInfo: aiParentInfo,
      noteType: draft.noteType,
    });
  }, [aiParentInfo, aiScope, draft]);

  const resolveDisplayedCompanionThread = React.useCallback((scope: AiScope) =>
    resolveCompanionThreadAddress({
      scope,
      activePath: activeProjectWorkspace ? workspaceCapability ?? "" : paperShellPath ?? draft?.path ?? "",
      sectionPath: draft?.sectionPath,
      sectionHeading: scope === "section" ? aiSection?.heading : null,
      subtreeRootPath: companionSubtreeRootPath,
    }), [activeProjectWorkspace, workspaceCapability, paperShellPath, draft?.path, draft?.sectionPath, aiSection?.heading, companionSubtreeRootPath]);

  React.useEffect(() => {
    if (!workspaceCapability || workspaceScopeSelection !== undefined || !vaultUiStateHydrated || isLoadingTree) return;
    let ignore = false;
    void workspaceScopeWriteRef.current.then(() => restoreDeepWorkCompanionScope(workspaceCapability, aiScopeOptions.map(({ value }) => ({
      scope: value,
      address: resolveDisplayedCompanionThread(value),
    })))).then((scope) => {
      if (!ignore) setWorkspaceAiScope((current) => current?.capability === workspaceCapability
        ? current : { capability: workspaceCapability, scope });
    }).catch(() => {
      if (!ignore) toast.error("Could not restore the Deep Work conversation. Reopen Companion to retry.");
    });
    return () => { ignore = true; };
  }, [workspaceCapability, workspaceScopeSelection, vaultUiStateHydrated, isLoadingTree, aiOpen, aiScopeOptions, resolveDisplayedCompanionThread]);

  const persistWorkspaceAiScope = React.useCallback((capability: string, scope: AiScope) => {
    workspaceScopeWriteRef.current = workspaceScopeWriteRef.current
      .then(() => saveDeepWorkCompanionScope(capability, scope))
      .catch(() => { toast.error("Could not remember the selected Deep Work conversation."); });
  }, []);

  const handleAiScopeChange = React.useCallback((scope: AiScope) => {
    if (!activeProjectWorkspace) {
      setVaultAiScope(scope);
    } else if (workspaceCapability) {
      setWorkspaceAiScope({ capability: workspaceCapability, scope });
      persistWorkspaceAiScope(workspaceCapability, scope);
    }
  }, [activeProjectWorkspace, workspaceCapability, persistWorkspaceAiScope]);

  const aiScopeLabel = getAiScopeLabel({
    scope: aiScope,
    sectionName: draft?.sectionName,
    sectionHeading: aiSection?.heading,
    pageTreeCount: aiPageTreeCount,
    parentInfo: aiParentInfo,
  });
  const aiTokenLabel = getAiScopeTokenLabel({
    scope: aiScope,
    sectionMarkdown: aiSectionMarkdown,
    pageTreeMarkdown: aiPageTreeContext,
    parentContextMarkdown: aiParentContextMarkdown,
  });
  const aiActiveProvider = React.useMemo(
    () => aiProviders.find((provider) => provider.id === aiActiveProviderId) ?? aiProviders[0] ?? null,
    [aiActiveProviderId, aiProviders]
  );
  const aiProviderLabel = aiActiveProvider?.name ?? "AI";
  const aiAssistantLabel = aiActiveModel || aiActiveProvider?.name || "assistant";
  const fastLaneProviderLabel =
    aiProviders.find((provider) => provider.id === fastLaneProviderId)?.name ?? "AI";

  // SN-202: resolve the durable thread ADDRESS by scope identity so shared scopes
  // collapse every page under the identity onto one conversation rather than one
  // thread per active-page sidecar.
  const companionThreadAddress = resolveDisplayedCompanionThread(paperShellPath ? "whole" : aiScope);
  // storePath = where the thread physically lives (shared identity); scopeKey =
  // key within that store. Every page under a shared scope resolves to the same
  // storePath, which is what makes the chat shared. Non-'whole'-page effects key
  // on storePath, so navigating within a shared subtree does not reload the thread.
  const companionStorePath = activeProjectWorkspace && !restoredWorkspaceScope ? "" : companionThreadAddress.storePath;
  const companionScopeKey = companionThreadAddress.scopeKey;
  const companionThreadKey = companionStorePath
    ? `${companionStorePath}::${companionScopeKey}`
    : null;
  const deepWorkTranscriptReady = !activeProjectWorkspace || Boolean(
    companionThreadKey && aiMessagesBindingKeyRef.current === companionThreadKey &&
    companionLoadedRef.current?.path === companionStorePath && companionLoadedRef.current.scopeKey === companionScopeKey
  );
  const displayedAiMessages = deepWorkTranscriptReady && aiMessagesBindingKeyRef.current === companionThreadKey ? aiMessages : [];
  const workspaceThreadLookupKey = workspaceCapability && companionThreadKey ? `${workspaceCapability}::${companionThreadKey}` : null;
  const deepWorkReadyToSend = deepWorkTranscriptReady && (!workspaceThreadLookupKey || checkedWorkspaceThread === workspaceThreadLookupKey);
  const deepWorkCompanionOpen = Boolean(activeProjectWorkspace && aiOpen);
  // These refs gate asynchronous socket writes. Update them during render so
  // there is no post-paint effect window where a token can target the previous
  // thread after the new page/scope transcript is already displayed.
  companionStorePathRef.current = companionStorePath;
  companionScopeKeyRef.current = companionScopeKey;
  const companionComputerAccess = companionThreadKey ? computerAccessThreads.has(companionThreadKey) : false;
  const handleComputerAccessChange = React.useCallback((enabled: boolean) => {
    if (!companionThreadKey) return;
    setComputerAccessThreads((previous) => {
      if (previous.has(companionThreadKey) === enabled) return previous;
      const next = new Set(previous);
      if (enabled) next.add(companionThreadKey);
      else next.delete(companionThreadKey);
      return next;
    });
  }, [companionThreadKey]);

  React.useEffect(() => {
    keepConversationRef.current = keepConversation;
  }, [keepConversation]);

  React.useEffect(() => {
    aiMessagesRef.current = aiMessages;
  }, [aiMessages]);

  React.useEffect(() => {
    aiActiveProviderIdRef.current = aiActiveProviderId;
  }, [aiActiveProviderId]);

  React.useEffect(() => {
    aiActiveModelRef.current = aiActiveModel;
  }, [aiActiveModel]);

  React.useEffect(() => {
    aiActiveEffortRef.current = aiActiveEffort;
  }, [aiActiveEffort]);

  // SN-132: persist a durable live-turn pointer (+ current transcript snapshot)
  // for a page+scope. Best-effort and independent of the Keep toggle — an
  // in-flight turn is server-owned run state that must survive navigation and
  // full PWA teardown so the client can reattach or reconcile on return.
  const persistCompanionActiveTurn = React.useCallback(
    async (
      path: string,
      scopeKey: string,
      messages: AiSidebarMessage[],
      activeTurn: CompanionActiveTurn | null,
      options: { keepalive?: boolean } = {}
    ) => {
      try {
        const stored = toStoredCompanionMessages(messages);
        const base =
          companionSidecarRef.current && companionPageRef.current === path
            ? companionSidecarRef.current
            : await fetchCompanionSessions(path).catch(() => createEmptyCompanionSidecar());
        const providerPreferences = readCurrentCompanionProviderPreferences(
          aiActiveProviderIdRef.current,
          aiActiveModelRef.current,
          aiActiveEffortRef.current
        );
        const next = setCompanionScopeSession(
          base,
          scopeKey,
          withCompanionProviderPreferences(
            {
              messages: stored,
              resumeId: companionResumeIdRef.current ?? undefined,
              activeTurn,
            },
            providerPreferences
          )
        );
        companionSidecarRef.current = next;
        companionPageRef.current = path;
        await saveCompanionSessions(path, next, options);
        return true;
      } catch {
        // Best-effort; the in-memory transcript and refs stay authoritative.
        return false;
      }
    },
    []
  );

  // SN-132: clear only the live-turn pointer for a page+scope, leaving any saved
  // transcript intact. Called when a turn reaches a terminal state.
  const clearCompanionActiveTurnPointer = React.useCallback(
    async (path: string, scopeKey: string, expectedTurnId: string) => {
      try {
        // A newer send in another tab may already own this thread. Read the
        // current sidecar before clearing so the older cancelled tab cannot
        // erase the new turn's recovery pointer.
        const base = await fetchCompanionSessions(path);
        if (getCompanionActiveTurn(base, scopeKey)?.turnId !== expectedTurnId) return;
        const next = setCompanionActiveTurn(base, scopeKey, null);
        companionSidecarRef.current = next;
        companionPageRef.current = path;
        await saveCompanionSessions(path, next);
      } catch {
        // Best-effort cleanup.
      }
    },
    []
  );

  // SN-132: reset the provider session (conversation continuity) without touching
  // any running turn. clearProviderSessions only affects the *next* turn's
  // --resume; the server-owned process for an in-flight turn is unaffected.
  const resetProviderSession = React.useCallback(async (threadKey: string | null) => {
    await fetch("/api/chat/reset-session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ thread_key: threadKey }),
    }).catch(() => undefined);
  }, []);

  // SN-132: detach local observers from the active turn WITHOUT cancelling it.
  // A running companion response is a server-owned live turn — page navigation
  // and component unmount must detach only, so returning to the page reattaches
  // to the same turn instead of losing or duplicating it.
  const detachActiveTurn = React.useCallback(() => {
    activeTurnIdRef.current = null;
    activeAssistantMessageIdRef.current = null;
    activeTurnLastSeqRef.current = -1;
    activeTurnContextRef.current = null;
    aiSubmitGenerationRef.current += 1;
    // Allow the reattach-discovery effect to re-probe the durable pointer the next
    // time the companion opens on this page+scope (e.g. after closing the panel
    // over a still-running turn), instead of treating it as already-resolved.
    reattachDiscoveryKeyRef.current = null;
    setCheckedWorkspaceThread(null);
    setAiTurnActive(false);
  }, []);

  // Persist a single scope thread into the page's companion sidecar (best-effort).
  const saveCompanionThread = React.useCallback(
    async (path: string, scopeKey: string, messages: AiSidebarMessage[]) => {
      try {
        const stored = toStoredCompanionMessages(messages);
        const base =
          companionSidecarRef.current && companionPageRef.current === path
            ? companionSidecarRef.current
            : await fetchCompanionSessions(path).catch(() => createEmptyCompanionSidecar());
        const providerPreferences = readCurrentCompanionProviderPreferences(
          aiActiveProviderIdRef.current,
          aiActiveModelRef.current,
          aiActiveEffortRef.current
        );
        // Transcript/provider saves must never erase a live pointer. Navigation
        // can flush an outgoing snapshot while the server-owned turn is active.
        const activeTurn = getCompanionActiveTurn(base, scopeKey);
        const next = setCompanionScopeSession(
          base,
          scopeKey,
          stored.length > 0 || activeTurn
            ? withCompanionProviderPreferences(
                {
                  messages: stored,
                  resumeId: companionResumeIdRef.current ?? undefined,
                  activeTurn: activeTurn ?? undefined,
                },
                providerPreferences
              )
            : null
        );
        companionSidecarRef.current = next;
        companionPageRef.current = path;
        await saveCompanionSessions(path, next);
      } catch {
        // Persistence is best-effort; the in-memory transcript stays authoritative.
      }
    },
    []
  );

  // SN-132: reattach to (or reconcile) a durable live-turn pointer discovered for
  // the page+scope the user just entered. Uses the server-authoritative live-run
  // lookup (GET /api/chat/history active_turns): if the turn is still running we
  // anchor the assistant message and replay missed events via `chat_resume`; if
  // it already reached a terminal state (completed/interrupted/failed while the
  // app was closed) we reconcile the final message from the durable run record
  // (GET /api/chat/sessions/:id) and clear the pointer.
  const reattachOrReconcileTurn = React.useCallback(
    async (path: string, scopeKey: string, pointer: CompanionActiveTurn, canRecover?: () => boolean) => {
      // SN-202: "still on this thread" is a function of the resolved store
      // identity, not the raw active page — a shared page_tree thread stays
      // current across any page under its subtree root.
      const stillOnScope = () =>
        companionStorePathRef.current === path && companionScopeKeyRef.current === scopeKey && (canRecover?.() ?? true);
      const workspaceQuery = workspaceCapability
        ? `&workspace=${encodeURIComponent(workspaceCapability)}&thread_key=${encodeURIComponent(`${path}::${scopeKey}`)}`
        : "";

      // Server-authoritative live-run lookup. Track whether the request actually
      // reached the server: a network blip / mobile radio handoff must NOT be
      // misread as "the turn ended", or a still-running turn's pointer would be
      // deleted and the client could never reattach.
      let activeTurns: Array<{ turn_id?: string; last_seq?: number }> = [];
      let historyOk = false;
      try {
        const response = await fetch(`/api/chat/history?all_scopes=1${workspaceQuery}`, { cache: "no-store" });
        if (response.ok) {
          historyOk = true;
          const data = (await response.json().catch(() => ({}))) as {
            active_turns?: Array<{ turn_id?: string; last_seq?: number }>;
            thread_active_turns?: Array<{ turn_id?: string; last_seq?: number }>;
          };
          const turns = workspaceCapability ? data.thread_active_turns : data.active_turns;
          activeTurns = Array.isArray(turns) ? turns : [];
        }
      } catch {
        historyOk = false;
      }

      if (!stillOnScope()) {
        // The owner moved on while the lookup was in flight. Let discovery probe
        // again on return instead of treating this pointer as already handled.
        reattachDiscoveryKeyRef.current = null;
        return false;
      }

      if (historyOk && resolveLiveTurnReattachAction(pointer, activeTurns) === "reattach") {
        activeTurnIdRef.current = pointer.turnId;
        companionQueuesRef.current.start(`${path}::${scopeKey}`, pointer.turnId);
        refreshCompanionQueueRef.current();
        activeAssistantMessageIdRef.current = pointer.assistantMessageId;
        // The displayed assistant message is rebuilt from the replayed event
        // stream, so resume from the beginning to avoid gaps or duplication.
        activeTurnLastSeqRef.current = -1;
        activeTurnContextRef.current = { path, scopeKey };
        aiMessagesBindingKeyRef.current = `${path}::${scopeKey}`;
        setAiMessages((current) => {
          let next: AiSidebarMessage[];
          if (current.some((message) => message.id === pointer.assistantMessageId)) {
            next = current.map((message) =>
              message.id === pointer.assistantMessageId
                ? // Reset accumulated content/timeline before replay: chat_resume
                  // replays the full event stream from seq -1, so any text already
                  // on the message (e.g. Keep-ON navigate-away mid-stream) would be
                  // duplicated by the replay if not cleared here.
                  { ...message, content: "", timeline: [], isStreaming: true, errorMessage: null }
                : message
            );
          } else {
            next = [
              ...current,
              {
                id: pointer.assistantMessageId,
                role: "assistant",
                content: "",
                isStreaming: true,
                timeline: [],
              },
            ];
          }
          aiMessagesRef.current = next;
          return next;
        });
        setAiTurnActive(true);
        // SN-211: keep watching the reattached turn so closing the panel again
        // before it finishes still lights the ready badge on completion.
        watchedTurnIdRef.current = pointer.turnId;
        setCompanionTurnPending(true);
        // SN-373: the reattached turn is live on this thread's sidebar row.
        setCompanionThreadIndicators((current) =>
          markCompanionThreadWorking(current, { storePath: path, scopeKey, turnId: pointer.turnId })
        );
        socketRef.current?.emit("chat_resume", { turn_id: pointer.turnId, last_seq: -1 });
        return true;
      }

      // Not live (or the live-run lookup was unreachable) → positively confirm the
      // terminal state from the durable run record before touching the pointer.
      let finalContent = "";
      let terminalStatus = "";
      let resumeTurnId: string | undefined;
      let continuityNotice: string | undefined;
      let sessionsOk = false;
      try {
        const response = await fetch(`/api/chat/sessions/${encodeURIComponent(pointer.turnId)}?all_scopes=1${workspaceQuery}`, {
          cache: "no-store",
        });
        if (response.ok) {
          sessionsOk = true;
          const detail = (await response.json()) as {
            session?: { status?: string };
            messages?: Array<{ role?: string; content?: string }>;
            resume_turn_id?: string;
            continuity_notice?: string;
          };
          terminalStatus = detail.session?.status ?? "";
          resumeTurnId = detail.resume_turn_id;
          continuityNotice = detail.continuity_notice;
          const lastMeaningful = Array.isArray(detail.messages)
            ? [...detail.messages]
                .reverse()
                .find((message) => message.role === "assistant" || message.role === "system")
            : null;
          const isCompletedWake = isCellWakeReply(pointer.assistantMessageId) && terminalStatus === "completed";
          finalContent = isCompletedWake && lastMeaningful?.role !== "assistant" ? "" : lastMeaningful?.content ?? "";
        }
      } catch {
        sessionsOk = false;
      }

      // Only clear the pointer when the server POSITIVELY confirms the turn is no
      // longer live: either the live-run lookup succeeded (turn absent from
      // active_turns) or the durable record reports a terminal (non-running)
      // status. If neither request reached the server — or the record still says
      // "running" while history was unreachable — leave the pointer intact so the
      // next panel-open retries instead of orphaning a still-streaming turn.
      const confirmedTerminal =
        (!workspaceCapability && historyOk) || (sessionsOk && terminalStatus !== "" && terminalStatus !== "running");
      if (!stillOnScope()) return false;
      // A shared vault sidecar can contain a pointer from another workspace.
      // A successful scoped lookup can clear the send gate without clearing it.
      if (!confirmedTerminal) return historyOk;

      let reconciledMessages: AiSidebarMessage[] | null = null;
      if (stillOnScope()) {
        const { isFailure, note } = describeTerminalTurnStatus(terminalStatus);
        const wakeError = cellWakeReplyError(pointer.assistantMessageId, terminalStatus, finalContent);
        const reconciledContent = finalContent || (isFailure && !wakeError ? note : "");
        aiMessagesBindingKeyRef.current = `${path}::${scopeKey}`;
        setAiMessages((current) => {
          const patch = (message: AiSidebarMessage): AiSidebarMessage => ({
            ...message,
            content: reconciledContent || message.content,
            isStreaming: false,
            resumeTurnId,
            continuityNotice,
            errorMessage: wakeError || (isFailure && !finalContent ? reconciledContent : message.errorMessage ?? null),
          });
          let next: AiSidebarMessage[];
          if (current.some((message) => message.id === pointer.assistantMessageId)) {
            next = current.map((message) =>
              message.id === pointer.assistantMessageId ? patch(message) : message
            );
          } else if (!reconciledContent && !wakeError) {
            next = current;
          } else {
            next = [
              ...current,
              patch({
                id: pointer.assistantMessageId,
                role: "assistant",
                content: "",
                isStreaming: true,
              }),
            ];
          }
          reconciledMessages = next;
          aiMessagesRef.current = next;
          return next;
        });
      }

      // SN-211: terminal reconcile is the recovery path when the live stream was
      // missed (in-app navigation while closed, cold return, or open→close while
      // the async probe was in flight). Mirror the chat_event watcher: stop the
      // working affordance, and light ready only for SUCCESS while still closed.
      // Failure/cancel/interrupted never badge — the transcript is the source of
      // truth when the companion reopens.
      watchedTurnIdRef.current = null;
      setCompanionTurnPending(false);
      if (shouldLightCompanionReady(terminalStatus, aiOpenRef.current)) {
        setCompanionAnswerReady(true);
      }
      // SN-373: same recovery for this thread's sidebar dot. The fallback address
      // covers a turn this tab never saw start (reload); settled turns are deduped.
      setCompanionThreadIndicators((current) =>
        resolveCompanionThreadTerminal(current, {
          turnId: pointer.turnId,
          status: terminalStatus,
          isViewed: isCompanionThreadViewedNow,
          fallbackThread: { storePath: path, scopeKey },
        })
      );

      if (activeTurnContextRef.current?.path === path && activeTurnContextRef.current.scopeKey === scopeKey) {
        activeTurnContextRef.current = null;
      }
      // Persist the recovered transcript to disk BEFORE clearing the pointer: if the
      // PWA is torn down between these two awaits, the pointer would otherwise be the
      // only thing that could trigger recovery, so the recovered answer must be
      // durable first. (aiMessagesRef lags a render behind setAiMessages, so persist
      // the array captured inside the updater rather than the ref.)
      const latest = await fetchCompanionSessions(path).catch(() => null);
      if (!latest || getCompanionActiveTurn(latest, scopeKey)?.turnId !== pointer.turnId) return true;
      if (reconciledMessages) {
        await saveCompanionThread(path, scopeKey, reconciledMessages);
      }
      await clearCompanionActiveTurnPointer(path, scopeKey, pointer.turnId);
      return true;
    },
    [clearCompanionActiveTurnPointer, isCompanionThreadViewedNow, saveCompanionThread, workspaceCapability]
  );

  // A resumed wake from either the socket or reconnect list can hand off to
  // durable-turn recovery. Off-screen threads recover on return.
  const applyCellWakeUpdate = React.useCallback(
    (wake: CompanionCellWake, options: { reattach?: boolean; fromSocket?: boolean } = {}) => {
      setCompanionCellWakes((current) => upsertCompanionCellWake(current, wake));
      const thread = { storePath: wake.storePath, scopeKey: wake.scopeKey };
      const wakeTurnId = companionCellWakeIndicatorTurnId(wake.wakeId);
      if (isCompanionCellWakeWaiting(wake)) {
        setCompanionThreadIndicators((current) => markCompanionThreadWorking(current, { ...thread, turnId: wakeTurnId }));
        return;
      }
      setCompanionThreadIndicators((current) => clearCompanionThreadTurn(current, wakeTurnId));
      const resumeTurnId = wake.resumeTurnId;
      if (wake.status !== "resumed" || !resumeTurnId || !options.reattach) return;
      if (options.fromSocket) {
        setCompanionThreadIndicators((current) =>
          markCompanionThreadWorking(current, { ...thread, turnId: resumeTurnId })
        );
      }
      const isDisplayed = () =>
        companionStorePathRef.current === wake.storePath && companionScopeKeyRef.current === wake.scopeKey;
      const canRecover = () => {
        const active = activeTurnIdRef.current;
        return active !== resumeTurnId && (!active || active === wake.sourceTurnId);
      };
      const recovering = recoveringCellWakeIdsRef.current;
      if ((!isDisplayed() && !options.fromSocket) || recovering.has(wake.wakeId)) return;
      recovering.add(wake.wakeId);
      void (async () => {
        const sidecar = await fetchCompanionSessions(wake.storePath).catch(() => null);
        if (!sidecar) return;
        // Keep the cached sidecar current so a later transcript flush preserves the new pointer.
        if (companionPageRef.current === wake.storePath) companionSidecarRef.current = sidecar;
        if (!isDisplayed() || !canRecover()) return;
        const resume = getCompanionCellWakeResume(wake, sidecar);
        if (!resume) return;
        const { pointer, messages } = resume;
        const wakeMessages = fromStoredCompanionMessages(messages);
        if (wakeMessages.length > 0) {
          setAiMessages((current) => {
            if (current.some((message) => message.id === wake.resumeUserMessageId)) return current;
            const next = [...current.filter((message) => message.id !== pointer.assistantMessageId), ...wakeMessages];
            aiMessagesRef.current = next;
            return next;
          });
        }
        await reattachOrReconcileTurn(wake.storePath, wake.scopeKey, pointer, canRecover);
      })().finally(() => recovering.delete(wake.wakeId));
    },
    [reattachOrReconcileTurn]
  );

  const syncCompanionCellWakes = React.useCallback(async (options: { reattach?: boolean } = {}) => {
    const wakes = await fetchCompanionCellWakes().catch(() => null);
    if (!wakes) return;
    setCompanionCellWakes(wakes);
    for (const wake of wakes) {
      applyCellWakeUpdate(wake, options);
    }
  }, [applyCellWakeUpdate]);

  React.useEffect(() => {
    cellWakeEventRef.current = (wake) => applyCellWakeUpdate(wake, { reattach: true, fromSocket: true });
    cellWakeSyncRef.current = () => void syncCompanionCellWakes({ reattach: true });
  }, [applyCellWakeUpdate, syncCompanionCellWakes]);

  React.useEffect(() => {
    void syncCompanionCellWakes();
  }, [syncCompanionCellWakes]);

  const handleCancelCellWake = React.useCallback(
    async (wakeId: string, interrupt: boolean) => {
      setCancellingCellWakeIds((current) => (current.includes(wakeId) ? current : [...current, wakeId]));
      setCellWakeErrors((current) => {
        if (!(wakeId in current)) return current;
        const next = { ...current };
        delete next[wakeId];
        return next;
      });
      try {
        const wake = await cancelCompanionCellWake(wakeId, interrupt);
        applyCellWakeUpdate(wake);
        if (wake.error) setCellWakeErrors((current) => ({ ...current, [wakeId]: wake.error as string }));
      } catch (error) {
        // Already settled elsewhere (resumed/timed out) -> resync; otherwise keep the row with the error.
        setCellWakeErrors((current) => ({
          ...current,
          [wakeId]: error instanceof Error ? error.message : "Could not cancel the cell wake.",
        }));
        await syncCompanionCellWakes();
      } finally {
        setCancellingCellWakeIds((current) => current.filter((id) => id !== wakeId));
      }
    },
    [applyCellWakeUpdate, syncCompanionCellWakes]
  );

  // Clear one scope thread on the page being left (navigation dispose with Keep OFF).
  const clearCompanionScopeOnPage = React.useCallback(async (path: string, scopeKey: string) => {
    try {
      // SN-132: never wipe a scope that still holds a live server-owned turn — the
      // durable pointer must survive navigation so the turn can be reattached or
      // reconciled on return. Cleanup happens when the turn reaches a terminal state.
      //
      // Prefer the in-memory sidecar ref (consistent with persistCompanionActiveTurn
      // and reattachOrReconcileTurn): persistCompanionActiveTurn is void-called, so
      // its disk flush may not have landed yet when a fast navigate-after-send fires
      // this cleanup. Reading from disk would then return a stale sidecar without the
      // pointer and delete a scope that is actually live.
      if (companionSidecarRef.current && companionPageRef.current === path) {
        if (getCompanionActiveTurn(companionSidecarRef.current, scopeKey)) {
          return;
        }
      }
      const base = await fetchCompanionSessions(path).catch(() => createEmptyCompanionSidecar());
      if (getCompanionActiveTurn(base, scopeKey)) {
        return;
      }
      const next = setCompanionScopeSession(base, scopeKey, null);
      if (Object.keys(next.scopes).length === 0) {
        await deleteCompanionSessions(path);
      } else {
        await saveCompanionSessions(path, next);
      }
    } catch {
      // Best-effort cleanup for ephemeral sessions.
    }
  }, []);

  const clearVolatileCompanionSession = React.useCallback(() => {
    if (typeof window === "undefined") {
      return;
    }
    writeVolatileCompanionSession(window.sessionStorage, null);
  }, []);

  const handleKeepConversationChange = React.useCallback(
    (checked: boolean) => {
      if (activeProjectWorkspace) return;
      const durable = checked;
      setKeepConversation(durable);
      keepConversationRef.current = durable;

      if (durable) {
        // Immediately persist whatever is on screen so it survives navigation.
        // Address by the resolved store identity so a shared thread is kept once.
        const path = companionStorePathRef.current;
        if (path) {
          const scopeKey = companionScopeKeyRef.current;
          companionLoadedRef.current = { path, scopeKey };
          if (isTranscriptBoundTo(path, scopeKey)) {
            void saveCompanionThread(path, scopeKey, aiMessagesRef.current);
          }
        }
      }

      void fetch("/api/ui-state", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companionPersist: durable }),
      }).catch(() => undefined);
    },
    [activeProjectWorkspace, saveCompanionThread]
  );

  // SN-211: keep the socket closure's view of the panel state current, and clear
  // the ready highlight the moment the companion is opened (viewed = acknowledged).
  // A still-running turn's `companionTurnPending` is left intact so reopening
  // then closing again resumes the quiet working affordance.
  React.useEffect(() => {
    aiOpenRef.current = aiOpen;
    if (aiOpen) {
      setCompanionAnswerReady(false);
    }
  }, [aiOpen]);

  // SN-373: viewing a thread (companion open on it) acknowledges that thread's
  // ready sidebar dot only — other pages/sections keep theirs. Switching pages or
  // scope with the companion open acknowledges the newly displayed thread.
  React.useEffect(() => {
    if (!aiOpen || !companionStorePath) return;
    setCompanionThreadIndicators((current) =>
      acknowledgeCompanionThread(current, { storePath: companionStorePath, scopeKey: companionScopeKey })
    );
  }, [aiOpen, companionStorePath, companionScopeKey, companionThreadIndicators]);

  const updateAiMessage = React.useCallback((messageId: string, updater: (message: AiSidebarMessage) => AiSidebarMessage) => {
    setAiMessages((currentMessages) => {
      const next = currentMessages.map((message) =>
        message.id === messageId ? updater(message) : message
      );
      aiMessagesRef.current = next;
      return next;
    });
  }, []);

  React.useEffect(() => {
    const pending = pendingTerminalTurnPersistRef.current;
    if (!pending) {
      return;
    }
    pendingTerminalTurnPersistRef.current = null;
    void (async () => {
      const latest = await fetchCompanionSessions(pending.path).catch(() => null);
      if (!latest || getCompanionActiveTurn(latest, pending.scopeKey)?.turnId !== pending.turnId) return;
      // Terminal confirmation is the first point where ordinary transcript
      // persistence may release the live pointer.
      if (isTranscriptBoundTo(pending.path, pending.scopeKey)) {
        await saveCompanionThread(pending.path, pending.scopeKey, aiMessages);
      }
      await clearCompanionActiveTurnPointer(pending.path, pending.scopeKey, pending.turnId);
      if (!pending.keep) {
        await clearCompanionScopeOnPage(pending.path, pending.scopeKey);
      }
    })();
  }, [
    aiMessages,
    clearCompanionActiveTurnPointer,
    clearCompanionScopeOnPage,
    saveCompanionThread,
  ]);

  const checkActivePageForExternalUpdate = React.useCallback(async (source: PendingPageReload["source"]) => {
    const currentDraft = draftRef.current;
    if (!currentDraft?.path) {
      return;
    }

    // AppPageView owns explicit Source Save/Reload and its own socket warning so
    // shell freshness checks can never replace an unsaved CodeMirror buffer.
    if (currentDraft.noteType === "app") return;

    // A log page's HTML is intentionally an unchanged stub. Once a form-sidecar
    // update has marked it pending, the normal HTML freshness comparison must
    // not clear that state while the companion turn finishes.
    if (
      currentDraft.noteType === "log" &&
      pendingPageReloadRef.current?.page.path === currentDraft.path
    ) {
      return;
    }
    const detectionDraft = currentDraft;

    try {
      const latestPage = await fetchVaultPage(currentDraft.path);
      const visibleDraft = draftRef.current;
      if (!visibleDraft || visibleDraft.path !== latestPage.path) {
        return;
      }

      if (isPageReloadPending(latestPage, detectionDraft)) {
        // Canonical paper views follow shared edits while clean. Dirty views
        // retain the existing explicit conflict/reload workflow.
        if (isBibliographyPath(latestPage.path) && !savingRef.current && !hasUnsavedLocalDraftChanges(visibleDraft, lastSavedSnapshotRef.current)) {
          const nextDraft = { ...visibleDraft, title: latestPage.title, content: latestPage.content, metadata: latestPage.metadata };
          draftRef.current = nextDraft;
          lastSavedSnapshotRef.current = snapshotDraft(nextDraft);
          pageContentCache.set(nextDraft.path, { html: nextDraft.content });
          setDraft(nextDraft);
          setPendingPageReload(null);
          return;
        }
        setReloadSafetyMessage(null);
        setPendingPageReload({
          page: latestPage,
          detectedAt: Date.now(),
          source,
        });
        return;
      }

      setPendingPageReload((currentPending) =>
        currentPending?.page.path === latestPage.path ? null : currentPending
      );
      setReloadSafetyMessage(null);
    } catch {
      // External reload detection is best-effort; normal chat should continue.
    }
  }, []);

  React.useEffect(() => {
    const socket = io({
      path: "/socket.io/",
      transports: ["websocket", "polling"],
    });

    socketRef.current = socket;
    setSyncConnectionState(socket.connected ? "connected" : "connecting");
    const handleSocketConnect = () => {
      setSyncConnectionState("connected");
      // SN-132: on (re)connect, if we are still observing a live turn, replay any
      // events missed while the socket was down, resuming from our applied cursor.
      const turnId = activeTurnIdRef.current;
      if (turnId) {
        socket.emit("chat_resume", { turn_id: turnId, last_seq: activeTurnLastSeqRef.current });
      }
      for (const queuedTurnId of companionQueuesRef.current.activeTurnIds()) {
        if (queuedTurnId !== turnId) socket.emit("chat_resume", { turn_id: queuedTurnId, last_seq: -1 });
      }
    };
    const handleSocketDisconnect = () => {
      setSyncConnectionState("disconnected");
      companionFrameActionsRef.current.clear();
      setCompanionEditingFrame(false);
    };
    const handleSocketConnectError = () => setSyncConnectionState("disconnected");

    // SN-132: finalize the observed turn on a terminal event — clear local
    // observers and the durable live-turn pointer so no orphaned pointer remains.
    const finalizeActiveTurn = (options: { persistTranscript?: boolean } = {}) => {
      const context = activeTurnContextRef.current;
      const turnId = activeTurnIdRef.current;
      activeTurnIdRef.current = null;
      activeAssistantMessageIdRef.current = null;
      activeTurnLastSeqRef.current = -1;
      activeTurnContextRef.current = null;
      setAiTurnActive(false);
      if (context && turnId && options.persistTranscript) {
        pendingTerminalTurnPersistRef.current = { ...context, turnId, keep: keepConversationRef.current };
      } else if (context && turnId) {
        void clearCompanionActiveTurnPointer(context.path, context.scopeKey, turnId);
      }
    };

    const handleTurnEvent = (event: {
      turn_id?: string;
      type?: string;
      seq?: number;
      payload?: Record<string, unknown>;
    }) => {
      // SN-211: closed-panel ready/working detection. This runs off the same
      // durable-turn terminal stream but BEFORE the transcript-bound guard below,
      // because closing the panel detaches `activeTurnIdRef` (Keep OFF) while the
      // server-owned turn keeps running. Matching the separately-tracked
      // `watchedTurnIdRef` lets us still observe the terminal event after the
      // panel closed — Keep ON and Keep OFF alike — without a second lifecycle.
      if (event.turn_id && event.turn_id === watchedTurnIdRef.current) {
        if (event.type === "done") {
          const status =
            typeof event.payload?.status === "string" ? event.payload.status : "completed";
          watchedTurnIdRef.current = null;
          setCompanionTurnPending(false);
          // Ready lights only for terminal SUCCESS observed while the panel is
          // closed. Error/cancel stay in the transcript for when it reopens.
          if (shouldLightCompanionReady(status, aiOpenRef.current)) {
            setCompanionAnswerReady(true);
          }
        } else if (event.type === "error") {
          watchedTurnIdRef.current = null;
          setCompanionTurnPending(false);
        }
      }

      // SN-373: per-thread sidebar dots. The server broadcasts every turn's
      // events, so any turn this tab started or reattached settles here even
      // after newer sends on other pages replaced the SN-211 watched turn.
      // Unknown (foreign) turn ids are ignored by the state machine.
      if (event.turn_id && (event.type === "done" || event.type === "error")) {
        const terminalTurnId = event.turn_id;
        const terminalStatus =
          event.type === "error"
            ? "failed"
            : typeof event.payload?.status === "string"
              ? event.payload.status
              : "completed";
        queueTerminalRef.current(terminalTurnId, terminalStatus === "completed");
        setCompanionThreadIndicators((current) =>
          resolveCompanionThreadTerminal(current, {
            turnId: terminalTurnId,
            status: terminalStatus,
            isViewed: isCompanionThreadViewedNow,
          })
        );
      }

      // SN-401: Companion shell commands for the Deep Work commands panel. Like the
      // SN-211 watcher this runs before the transcript guard, so a closed panel or
      // another displayed thread does not drop commands from a turn this tab runs.
      if (
        event.type === "command" &&
        event.turn_id &&
        (event.turn_id === activeTurnIdRef.current || event.turn_id === watchedTurnIdRef.current)
      ) {
        const entry = parseCompanionCommandEvent(event.turn_id, event.payload);
        if (entry) setCompanionCommands((current) => upsertCompanionCommand(current, entry));
        return;
      }

      // SN-362: the Ask Companion popup mirrors this shared sidebar turn. Like the
      // SN-211 watcher it runs BEFORE the transcript-binding guard, with its own
      // seq cursor, so a detach (panel close, thread change) never strands the
      // popup; the transcript below stays the single source of truth.
      const inlineRelay = inlineRelayRef.current;
      if (inlineRelay && applyInlineAiRelayEvent(inlineRelay, event) && inlineRelayRef.current === inlineRelay) {
        inlineRelayRef.current = null;
      }

      if (!event.turn_id || event.turn_id !== activeTurnIdRef.current) {
        return;
      }

      const assistantMessageId = activeAssistantMessageIdRef.current;
      if (!assistantMessageId) {
        return;
      }

      // SN-202 transcript-binding guard (Problem 2): a streaming event may only
      // paint the transcript the owner is CURRENTLY looking at. The turn is bound
      // to a thread identity (storePath+scopeKey); if the displayed thread no
      // longer matches (mid-navigation race before detach runs), drop the event
      // rather than render tokens against the wrong page's view until reload.
      if (
        !isCompanionThreadDisplayed(activeTurnContextRef.current, {
          storePath: companionStorePathRef.current,
          scopeKey: companionScopeKeyRef.current,
        })
      ) {
        return;
      }

      // SN-132: sequence-guard so replayed events (after reconnect/reattach) are
      // idempotent — never re-apply an event at or below the resume cursor.
      if (!shouldApplyTurnEventSeq(event.seq, activeTurnLastSeqRef.current)) {
        return;
      }
      if (typeof event.seq === "number") {
        activeTurnLastSeqRef.current = event.seq;
      }

      const payload = event.payload ?? {};

      if (event.type === "token") {
        const text = typeof payload.text === "string" ? payload.text : "";
        if (text.trim()) companionTurnTimingRef.current.firstText(event.turn_id);
        updateAiMessage(assistantMessageId, (message) => ({
          ...message,
          content: `${message.content}${text}`,
          isStreaming: true,
          timeline: appendAiTimelineText(message.timeline, text),
        }));
        return;
      }

      if (event.type === "thinking") {
        const text = typeof payload.text === "string" ? payload.text : "";
        updateAiMessage(assistantMessageId, (message) => ({
          ...message,
          isStreaming: true,
          timeline: appendAiTimelineReasoning(message.timeline, text),
        }));
        return;
      }

      if (event.type === "tool_call" || event.type === "status") {
        if (payload.code === "provider_working") {
          // SN-429: provider started — show the quiet working status (not a
          // verbose timeline entry) until reply text or the terminal event.
          const workingStatus = typeof payload.message === "string" && payload.message.trim() ? payload.message : "Working…";
          updateAiMessage(assistantMessageId, (message) => ({ ...message, workingStatus }));
          return;
        }
        if (payload.code === "transcript_fallback" && typeof payload.message === "string") {
          const continuityNotice = payload.message;
          updateAiMessage(assistantMessageId, (message) => ({ ...message, continuityNotice }));
          return;
        }
        const traceEvent = buildAiSidebarTraceEvent(event.type, payload);
        if (!traceEvent) {
          return;
        }

        updateAiMessage(assistantMessageId, (message) => ({
          ...message,
          isStreaming: true,
          timeline: appendAiTimelineVerboseEvent(message.timeline, traceEvent),
        }));
        return;
      }

      if (event.type === "tool_result") {
        const traceEvent = buildAiSidebarTraceEvent(event.type, payload);
        if (!traceEvent) {
          return;
        }

        updateAiMessage(assistantMessageId, (message) => ({
          ...message,
          isStreaming: true,
          timeline: appendAiTimelineVerboseEvent(message.timeline, traceEvent),
        }));
        return;
      }

      if (event.type === "error") {
        finalizeActiveTurn({ persistTranscript: true });
        updateAiMessage(assistantMessageId, (message) => ({
          ...message,
          isStreaming: false,
          workingStatus: undefined,
          errorMessage: typeof payload.message === "string" ? payload.message : "Something went wrong.",
        }));
        return;
      }

      if (event.type === "done") {
        finalizeActiveTurn({ persistTranscript: true });
        // SN-132: surface non-completed terminal states (interrupted after a
        // server restart, cancelled, or failed) explicitly instead of leaving a
        // silently-truncated bubble.
        const status = typeof payload.status === "string" ? payload.status : "completed";
        const { isFailure, note: failureNote } = describeTerminalTurnStatus(status);
        companionTurnTimingRef.current.done(event.turn_id, status);
        updateAiMessage(assistantMessageId, (message) => ({
          ...message,
          isStreaming: false,
          workingStatus: undefined,
          resumeTurnId: typeof payload.resume_turn_id === "string" ? payload.resume_turn_id : undefined,
          errorMessage:
            message.errorMessage ||
            cellWakeReplyError(assistantMessageId, status, message.content) ||
            (isFailure && !message.content.trim() ? failureNote : null),
          modelLabel:
            (typeof payload.model === "string" && payload.model.trim()) ||
            (typeof payload.provider === "string" && payload.provider.trim()) ||
            message.modelLabel,
        }));
        void checkActivePageForExternalUpdate("ai");
      }
    };

    socket.on("chat_event", handleTurnEvent);

    // Dev-only test bridge: lets Playwright inject mock chat_event payloads
    // without needing a real Socket.IO server or AI backend.
    if (process.env.NODE_ENV !== "production" && typeof window !== "undefined") {
      (
        window as Window & {
          __testChatBridge?: { injectChatEvent: (event: Parameters<typeof handleTurnEvent>[0]) => void };
        }
      ).__testChatBridge = { injectChatEvent: handleTurnEvent };
    }

    // Multi-tab/external file sync: show a pending reload instead of silently
    // replacing the editor draft.
    const handleFileUpdated = (event: FileUpdatedEvent) => {
      if (!event.path) return;
      if (isBibliographyPath(event.path)) {
        window.dispatchEvent(new Event("paper-updated"));
        // Keep inactive reference labels and canonical tree payloads current.
        void fetchVaultPage(event.path).then((page) => setTree((currentTree) => currentTree.map((notebook) => notebook.path === BIBLIOGRAPHY_PATH ? { ...notebook, pages: notebook.pages.map((entry) => entry.path === page.path ? page : entry) } : notebook))).catch(() => undefined);
      }
      if (
        (event.originClientId && event.originClientId === syncOriginIdRef.current) ||
        (event.originSocketId && event.originSocketId === socketRef.current?.id)
      ) {
        return;
      }
      const current = draftRef.current;
      if (!current || current.path !== event.path) return;
      if (event.kind === "log_form" && current.noteType === "log") {
        const pendingLogFormReload = { page: current, detectedAt: Date.now(), source: "file" } as const;
        // The companion terminal event can follow immediately. Keep the ref in
        // sync before React renders so its generic HTML-stub check cannot erase
        // this log-sidecar update.
        pendingPageReloadRef.current = pendingLogFormReload;
        setPendingPageReload(pendingLogFormReload);
        setReloadSafetyMessage(null);
        return;
      }
      if (current.noteType === "app") {
        // AppPageView handles source/data events and preserves its isolated,
        // explicit-save Source buffer. Never arm generic draft autosave/reload.
        return;
      }
      if (current.noteType === "spreadsheet") {
        // SN-209: a companion spreadsheet_write_cells rewrote the authoritative
        // .spreadsheet.json sidecar. Live-reload the open workbook so the change
        // appears — but never let an armed local autosave overwrite it. Pause a
        // dirty workbook and reuse the standard reload/discard confirmation.
        if (spreadsheetPageRef.current?.hasPendingChanges()) {
          spreadsheetPageRef.current.pauseForExternalUpdate();
          const pendingSpreadsheetReload = {
            page: current,
            detectedAt: Date.now(),
            source: "file" as const,
          };
          pendingPageReloadRef.current = pendingSpreadsheetReload;
          setPendingPageReload(pendingSpreadsheetReload);
          setReloadSafetyMessage(null);
          return;
        }
        setPendingPageReload((pending) => (pending?.page.path === event.path ? null : pending));
        setReloadSafetyMessage(null);
        setSpreadsheetReloadNonce((nonce) => nonce + 1);
        return;
      }
      // Cancel pending autosave immediately so a racey flush cannot overwrite
      // the companion/external write before the owner reloads.
      if (timerRef.current) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      // Design pages: mark pending from the event payload when content differs.
      // Avoids a fetch-then-compare race where a stale autosave could rewrite
      // disk and clear the indicator (own-in-place companion edits).
      if (
        current.noteType === "design" &&
        typeof event.content === "string" &&
        event.content !== current.content
      ) {
        // Fence in-flight + queued flushSave: a Source-tab PUT already underway
        // must not land after this companion write; queued retries must not run.
        designRemoteWriteFenceRef.current = true;
        queuedSaveRef.current = false;
        const pendingDesignReload = {
          page: { ...current, content: event.content, body: event.content },
          detectedAt: Date.now(),
          source: "file" as const,
        };
        pendingPageReloadRef.current = pendingDesignReload;
        setPendingPageReload(pendingDesignReload);
        setReloadSafetyMessage(null);
        return;
      }
      void checkActivePageForExternalUpdate("file");
    };

    const handleJupyterNotebookUpdated = (event: { path?: string; contentHash?: string }) => {
      if (!event.path) return;
      const current = draftRef.current;
      if (!current || current.noteType !== "jupyter" || current.path !== event.path) return;
      // A page-bound surface shows a different file in its Deep Work root.
      if (activeDeepWorkWorkspace(projectWorkspaceRef.current, current.path) || activeBoundWorkspaceRef.current) return;
      setPendingPageReload((pending) => (pending?.page.path === event.path ? null : pending));
      setReloadSafetyMessage(null);
      setVaultNotebookSync((previous) => ({
        pagePath: current.path, path: "notebook.ipynb", nonce: (previous?.nonce ?? 0) + 1,
      }));
    };

    // SN-270: a Companion (or any external) write landed inside a Deep Work root.
    // Refresh only the focused document, in place, and leave every piece of
    // session identity - openedWorkspace, the sticky record, the workspace
    // session/capability, the active file, and the rooted Jupyter server -
    // untouched. Notebook conflicts are decided inside the Lab frame.
    const handleWorkspaceSourceUpdated = (event: DeepWorkSourceUpdatedEvent) => {
      const current = draftRef.current;
      if (
        (activeDeepWorkWorkspace(projectWorkspaceRef.current, current?.path ?? null) || activeBoundWorkspaceRef.current) &&
        sameDeepWorkRootPath(event.rootPath, workspaceSessionRef.current?.rootPath)
      ) {
        const removedPath = normalizeJupyterWorkspacePath(event.removedPath);
        if (removedPath) {
          setWorkspaceDocumentRemoved((previous) => ({ path: removedPath, nonce: (previous?.nonce ?? 0) + 1 }));
          if (activeJupyterFocusRef.current?.workspacePath === removedPath) {
            setWorkspaceDocumentConflict(`Companion moved ${removedPath}. Its old editor tab is closing; open the destination to continue editing.`);
          }
        }
      }
      const decision = deepWorkSourceRefreshDecision({
        deepWorkActive:
          Boolean(activeDeepWorkWorkspace(projectWorkspaceRef.current, current?.path ?? null)) ||
          Boolean(activeBoundWorkspaceRef.current),
        sessionRootPath: workspaceSessionRef.current?.rootPath ?? null,
        activeWorkspacePath: activeJupyterFocusRef.current?.workspacePath ?? null,
        // SN-381: Lab's own kernel-metadata churn is not owner work; prefer the
        // bridge's cell-level answer and fall back to plain dirty state.
        activeDocumentDirty:
          activeJupyterFocusRef.current?.hasUnsavedCellEdits ?? activeJupyterFocusRef.current?.isDirty ?? null,
        event,
      });
      const followTarget = deepWorkFollowFromSourceEvent(
        {
          followEnabled: followCompanionRef.current,
          deepWorkActive:
            Boolean(activeDeepWorkWorkspace(projectWorkspaceRef.current, current?.path ?? null)) ||
            Boolean(activeBoundWorkspaceRef.current),
          sessionRootPath: workspaceSessionRef.current?.rootPath ?? null,
          activeWorkspacePath: activeJupyterFocusRef.current?.workspacePath ?? null,
          refreshDecision: decision,
        },
        event
      );
      // SN-400: set after the reload below in the same commit, so the frame reloads before it reveals the cell.
      const requestFollow = () => {
        if (followTarget) setWorkspaceFollow((previous) => ({ ...followTarget, nonce: (previous?.nonce ?? 0) + 1 }));
      };
      if (decision.kind === "blocked-dirty") {
        setWorkspaceDocumentConflict(
          "Companion changed this file on disk, but it has unsaved edits here, so it was not reloaded. Your edits are kept: save to keep them (JupyterLab will warn that the file changed on disk), or reload from disk to take Companion's version."
        );
        return;
      }
      if (decision.kind !== "reload-document") {
        requestFollow();
        return;
      }
      setWorkspaceDocumentConflict(null);
      setWorkspaceDocumentReload((current) => ({
        path: decision.path,
        nonce: (current?.nonce ?? 0) + 1,
      }));
      requestFollow();
    };

    const handleWorkspaceCellRunUpdated = (event: {
      rootPath?: unknown;
      path?: unknown;
      run?: import("@/server/jupyter/cell-run").JupyterCellRunPayload;
    }) => {
      const current = draftRef.current;
      if (!activeDeepWorkWorkspace(projectWorkspaceRef.current, current?.path ?? null) && !activeBoundWorkspaceRef.current) return;
      if (!sameDeepWorkRootPath(event?.rootPath, workspaceSessionRef.current?.rootPath)) return;
      const file = normalizeJupyterWorkspacePath(event.path);
      if (!file || !event.run?.runId) return;
      const followTarget = deepWorkFollowFromRunEvent(
        {
          followEnabled: followCompanionRef.current,
          deepWorkActive: true,
          sessionRootPath: workspaceSessionRef.current?.rootPath ?? null,
          activeWorkspacePath: activeJupyterFocusRef.current?.workspacePath ?? null,
          followedRunIds: followedRunIdsRef.current,
        },
        event
      );
      if (file === activeJupyterFocusRef.current?.workspacePath) {
        pendingWorkspaceRunsRef.current.delete(file);
        setWorkspaceCellRun((previous) => ({ path: file, nonce: (previous?.nonce ?? 0) + 1, run: event.run! }));
      } else if (followCompanionRef.current) {
        // SN-400: following into this file; replay the newest snapshot once it is focused.
        pendingWorkspaceRunsRef.current.set(file, event.run);
        if (pendingWorkspaceRunsRef.current.size > 20) {
          pendingWorkspaceRunsRef.current.delete(pendingWorkspaceRunsRef.current.keys().next().value as string);
        }
      }
      if (followTarget) setWorkspaceFollow((previous) => ({ ...followTarget, nonce: (previous?.nonce ?? 0) + 1 }));
    };

    const handleWorkspaceCompanionAction = (event: {
      id?: unknown;
      rootPath?: unknown;
      phase?: unknown;
    }) => {
      const current = draftRef.current;
      if (!activeDeepWorkWorkspace(projectWorkspaceRef.current, current?.path ?? null) && !activeBoundWorkspaceRef.current) return;
      if (!sameDeepWorkRootPath(event?.rootPath, workspaceSessionRef.current?.rootPath)) return;
      if (typeof event.id !== "string" || (event.phase !== "start" && event.phase !== "finish")) return;
      if (event.phase === "start") companionFrameActionsRef.current.add(event.id);
      else companionFrameActionsRef.current.delete(event.id);
      setCompanionEditingFrame(companionFrameActionsRef.current.size > 0);
    };

    socket.on("connect", handleSocketConnect);
    socket.on("disconnect", handleSocketDisconnect);
    socket.on("connect_error", handleSocketConnectError);
    socket.on("file_updated", handleFileUpdated);
    socket.on("jupyter_notebook_updated", handleJupyterNotebookUpdated);
    socket.on("workspace_source_updated", handleWorkspaceSourceUpdated);
    socket.on("workspace_cell_run_updated", handleWorkspaceCellRunUpdated);
    socket.on("workspace_companion_action", handleWorkspaceCompanionAction);
    // SN-377: Jupyter cell wakes. Reconnect resyncs so a missed event never leaves a stale "Waiting for cell...".
    const handleCellWake = (wake: CompanionCellWake) => cellWakeEventRef.current?.(wake);
    const handleCellWakeResync = () => cellWakeSyncRef.current?.();
    socket.on("companion_cell_wake", handleCellWake);
    socket.on("connect", handleCellWakeResync);
    const handleCompanionReveal = (payload: unknown) => companionRevealRef.current?.(payload);
    socket.on("companion_reveal", handleCompanionReveal);

    return () => {
      socket.off("connect", handleSocketConnect);
      socket.off("disconnect", handleSocketDisconnect);
      socket.off("connect_error", handleSocketConnectError);
      socket.off("chat_event", handleTurnEvent);
      socket.off("file_updated", handleFileUpdated);
      socket.off("jupyter_notebook_updated", handleJupyterNotebookUpdated);
      socket.off("workspace_source_updated", handleWorkspaceSourceUpdated);
      socket.off("workspace_cell_run_updated", handleWorkspaceCellRunUpdated);
      socket.off("workspace_companion_action", handleWorkspaceCompanionAction);
      socket.off("companion_cell_wake", handleCellWake);
      socket.off("connect", handleCellWakeResync);
      socket.off("companion_reveal", handleCompanionReveal);
      socket.disconnect();
      socketRef.current = null;
      setSyncConnectionState("disconnected");
    };
  }, [checkActivePageForExternalUpdate, clearCompanionActiveTurnPointer, isCompanionThreadViewedNow, reloadActiveJupyterFrame, updateAiMessage]);

  React.useEffect(() => {
    let ignore = false;

    async function loadChatModel() {
      try {
        const [providersResponse, settingsResponse, agentSettingsResponse, fastLaneSettings] = await Promise.all([
          fetch("/api/chat/providers"),
          fetch("/api/chat/settings"),
          fetch("/api/agent-settings"),
          fetchJupyterFastLaneSettings().catch(() => ({
            fastLaneProvider: "claude",
            fastLaneModel: "haiku",
            fastLaneEffort: "low",
          })),
        ]);

        const providersPayload = (await providersResponse.json()) as ChatProvidersResponse;
        const settingsPayload = (await settingsResponse.json()) as ChatSettingsResponse;
        const agentSettingsPayload = (await agentSettingsResponse.json()) as AgentSettingsResponse;
        if (ignore) {
          return;
        }

        aiStoredSettingsRef.current = settingsPayload;
        setPinnedCompanionModels(normalizePinnedCompanionModels(settingsPayload.pinnedCompanionModels));
        setAiProviders(providersPayload.providers ?? []);
        const selection = resolveAiProviderSelection(
          providersPayload.providers ?? [],
          settingsPayload,
          providersPayload.default
        );
        setAiActiveProviderId(selection.providerId);
        setAiActiveModel(selection.model);
        setAiActiveEffort(resolveProviderEffort(settingsPayload, selection.providerId));
        setFastLaneProviderId(fastLaneSettings.fastLaneProvider);
        setFastLaneModel(fastLaneSettings.fastLaneModel);
        setAiVerboseEnabled(settingsPayload.verbose !== false);
        setAiSystemPrompt(agentSettingsPayload.systemPrompt ?? "");
        setAiDefaultSystemPrompt(agentSettingsPayload.defaultSystemPrompt ?? agentSettingsPayload.systemPrompt ?? "");
      } catch {
        if (!ignore) {
          setAiProviders([]);
          setAiActiveProviderId("");
          setAiActiveModel("");
          setAiVerboseEnabled(true);
          setAiSystemPrompt("");
          setAiDefaultSystemPrompt("");
        }
      }
    }

    void loadChatModel();

    return () => {
      ignore = true;
    };
  }, []);

  const persistAiProviderSelection = React.useCallback(
    async (providerId: string, model: string) => {
      const body: Record<string, string> = { defaultProvider: providerId };
      if (providerId === "claude" && model) body.claudeModel = model;
      if (providerId === "ghcopilot" && model) body.ghcopilotModel = model;
      if (providerId === "codex" && model) body.codexModel = model;
      if (providerId === "cursor" && model) body.cursorModel = model;
      await fetch("/api/chat/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const s = aiStoredSettingsRef.current;
      if (providerId === "claude" && model) s.claudeModel = model;
      else if (providerId === "ghcopilot" && model) s.ghcopilotModel = model;
      else if (providerId === "codex" && model) s.codexModel = model;
      else if (providerId === "cursor" && model) s.cursorModel = model;
    },
    []
  );

  const handleTogglePinnedCompanionModel = React.useCallback(async (pin: PinnedCompanionModel) => {
    const previous = pinnedCompanionModels;
    const next = togglePinnedCompanionModel(previous, pin);
    if (next === previous) return;
    setPinnedCompanionModels(next);
    try {
      const response = await fetch("/api/chat/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pinnedCompanionModels: next }),
      });
      if (!response.ok) throw new Error("Could not save pinned models");
      aiStoredSettingsRef.current.pinnedCompanionModels = next;
    } catch {
      setPinnedCompanionModels(previous);
    }
  }, [pinnedCompanionModels]);

  const handlePinnedCompanionModelSelect = React.useCallback(async (pin: PinnedCompanionModel) => {
    const body: Record<string, string> = { defaultProvider: pin.providerId };
    if (pin.providerId === "claude") body.claudeModel = pin.model;
    else if (pin.providerId === "ghcopilot") body.ghcopilotModel = pin.model;
    else if (pin.providerId === "codex") body.codexModel = pin.model;
    else if (pin.providerId === "cursor") body.cursorModel = pin.model;
    if (pin.providerId === "ghcopilot") body.ghcopilotEffort = pin.effort;
    else if (pin.providerId === "codex") body.codexEffort = pin.effort;
    else if (pin.providerId === "cursor") body.cursorEffort = pin.effort;
    try {
      const response = await fetch("/api/chat/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error("Could not select pinned model");
      Object.assign(aiStoredSettingsRef.current, body);
      aiActiveProviderIdRef.current = pin.providerId;
      aiActiveModelRef.current = pin.model;
      aiActiveEffortRef.current = pin.effort;
      setAiActiveProviderId(pin.providerId);
      setAiActiveModel(pin.model);
      setAiActiveEffort(pin.effort);
    } catch {
      // Keep the last working selection when settings cannot be saved.
    }
  }, []);

  const persistAiEffortSetting = React.useCallback(
    async (providerId: string, effort: string) => {
      const body: Record<string, string> = {};
      if (providerId === "ghcopilot") body.ghcopilotEffort = effort;
      else if (providerId === "codex") body.codexEffort = effort;
      else if (providerId === "cursor") body.cursorEffort = effort;
      else return; // unsupported provider — no-op
      await fetch("/api/chat/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const s = aiStoredSettingsRef.current;
      if (providerId === "ghcopilot") s.ghcopilotEffort = effort;
      else if (providerId === "codex") s.codexEffort = effort;
      else if (providerId === "cursor") s.cursorEffort = effort;
    },
    []
  );

  const persistAiVerboseSetting = React.useCallback(async (enabled: boolean) => {
    await fetch("/api/chat/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ verbose: enabled }),
    });
    aiStoredSettingsRef.current.verbose = enabled;
  }, []);

  const persistAiSystemPrompt = React.useCallback(async (systemPrompt: string) => {
    const response = await fetch("/api/agent-settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ systemPrompt }),
    });
    const payload = (await response.json()) as AgentSettingsResponse;
    if (!response.ok) {
      throw new Error("Failed to save system prompt");
    }
    setAiSystemPrompt(payload.systemPrompt ?? systemPrompt);
  }, []);

  const handleProviderChange = React.useCallback(
    async (providerId: string) => {
      const storedSettings = aiStoredSettingsRef.current;
      const selection = resolveAiProviderSelection(aiProviders, storedSettings, providerId);
      const nextModel = selection.model;
      const nextEffort = resolveProviderEffort(storedSettings, providerId);

      try {
        await persistAiProviderSelection(providerId, nextModel);
        setAiActiveProviderId(providerId);
        setAiActiveModel(nextModel);
        setAiActiveEffort(nextEffort);
      } catch {
        // silently ignore — stale selector state is acceptable
      }
    },
    [aiProviders, persistAiProviderSelection]
  );

  const handleEffortChange = React.useCallback(
    async (effort: string) => {
      const previousEffort = aiActiveEffort;
      setAiActiveEffort(effort);
      try {
        await persistAiEffortSetting(aiActiveProviderId, effort);
      } catch {
        setAiActiveEffort(previousEffort);
      }
    },
    [aiActiveEffort, aiActiveProviderId, persistAiEffortSetting]
  );

  const handleModelChange = React.useCallback(
    async (providerId: string, model: string) => {
      if (!providerId) {
        return;
      }

      try {
        await persistAiProviderSelection(providerId, model);
        setAiActiveProviderId(providerId);
        setAiActiveModel(model);
      } catch {
        // silently ignore — stale selector state is acceptable
      }
    },
    [persistAiProviderSelection]
  );

  const handleVerboseChange = React.useCallback(
    async (enabled: boolean) => {
      const previousEnabled = aiVerboseEnabled;
      setAiVerboseEnabled(enabled);

      try {
        await persistAiVerboseSetting(enabled);
      } catch {
        setAiVerboseEnabled(previousEnabled);
      }
    },
    [aiVerboseEnabled, persistAiVerboseSetting]
  );

  const handleFastLaneProviderChange = React.useCallback(async (providerId: string) => {
    const provider = aiProviders.find((candidate) => candidate.id === providerId);
    if (!provider) return;
    const previousProvider = fastLaneProviderId;
    const previousModel = fastLaneModel;
    const model = pickJupyterFastLaneModel(providerId, provider.models ?? []);
    setFastLaneProviderId(providerId);
    setFastLaneModel(model);
    try {
      const saved = await saveJupyterFastLaneSettings({
        fastLaneProvider: providerId,
        fastLaneModel: model,
      });
      setFastLaneProviderId(saved.fastLaneProvider);
      setFastLaneModel(saved.fastLaneModel);
    } catch {
      setFastLaneProviderId(previousProvider);
      setFastLaneModel(previousModel);
    }
  }, [aiProviders, fastLaneModel, fastLaneProviderId]);

  const handleFastLaneModelChange = React.useCallback(async (providerId: string, model: string) => {
    if (!providerId) return;
    const previousProvider = fastLaneProviderId;
    const previousModel = fastLaneModel;
    setFastLaneProviderId(providerId);
    setFastLaneModel(model);
    try {
      const saved = await saveJupyterFastLaneSettings({
        fastLaneProvider: providerId,
        fastLaneModel: model,
      });
      setFastLaneProviderId(saved.fastLaneProvider);
      setFastLaneModel(saved.fastLaneModel);
    } catch {
      setFastLaneProviderId(previousProvider);
      setFastLaneModel(previousModel);
    }
  }, [fastLaneModel, fastLaneProviderId]);

  React.useEffect(() => {
    // SN-202/SN-132 — Thread identity changed (different store path or scope):
    // DETACH from any running turn (never cancel it) and reset provider continuity
    // so the new thread starts fresh. Keyed on the resolved (storePath, scopeKey),
    // NOT the raw page: navigating WITHIN a shared scope (e.g. between pages of one
    // page_tree, same subtree root) keeps the same thread, so we neither detach the
    // live turn nor reset the conversation — the reply keeps streaming into the
    // still-displayed shared transcript, and the reattach effect owns re-entry.
    //
    // We intentionally no longer blanket-reset scope to 'whole' on navigation
    // (SN-202 Problem 3/4 root seam); the availability effect below narrows scope
    // only when the destination page cannot honor the current selection.
    if (!isCompanionThreadDisplayed(activeTurnContextRef.current, {
      storePath: companionStorePath,
      scopeKey: companionScopeKey,
    })) {
      detachActiveTurn();
      // Deep Work threads keep provider continuity: the server resumes them by
      // the workspace's stable root identity, so returning to the page must not
      // wipe the conversation the model is still part of.
      if (!activeProjectWorkspace && companionStorePath) {
        void resetProviderSession(companionThreadKey);
      }
    }
  }, [activeProjectWorkspace, companionStorePath, companionScopeKey, companionThreadKey, detachActiveTurn, resetProviderSession]);

  React.useEffect(() => {
    resetAiComposer();
  }, [draft?.path, companionScopeKey, resetAiComposer]);

  // SN-80/SN-202 — Keep ON: restore the saved thread for the active thread IDENTITY
  // (storePath + scope), saving the outgoing thread first so switching scope/page
  // never loses a conversation. Addressing by storePath means the correct shared
  // thread is restored (not silently the 'whole' thread) and navigating within a
  // shared subtree keeps the same thread without a reload.
  React.useEffect(() => {
    if (!vaultUiStateHydrated || !keepConversation) {
      return;
    }
    const path = companionStorePath || null;
    if (!path) {
      companionLoadedRef.current = null;
      return;
    }
    const scopeKey = companionScopeKey;
    const loaded = companionLoadedRef.current;
    if (loaded && loaded.path === path && loaded.scopeKey === scopeKey) {
      return;
    }
    if (loaded && isTranscriptBoundTo(loaded.path, loaded.scopeKey)) {
      void saveCompanionThread(loaded.path, loaded.scopeKey, aiMessagesRef.current);
    }

    const generation = ++companionLoadGenRef.current;
    let ignore = false;
    void (async () => {
      const sidecar =
        companionSidecarRef.current && companionPageRef.current === path
          ? companionSidecarRef.current
          : await fetchCompanionSessions(path).catch(() => activeProjectWorkspace ? null : createEmptyCompanionSidecar());
      if (ignore || generation !== companionLoadGenRef.current) {
        return;
      }
      if (!sidecar) {
        toast.error("Could not load this Companion transcript. Reopen Companion to retry.");
        return;
      }
      companionSidecarRef.current = sidecar;
      companionPageRef.current = path;
      const session = getCompanionScopeSession(sidecar, scopeKey);
      const storedMessages = session ? fromStoredCompanionMessages(session.messages) : [];
      // SN-362: a turn submitted on this thread before the restore resolved
      // (Ask Companion from a closed panel) must not be overwritten by it.
      const threadKey = `${path}::${scopeKey}`;
      const keepLive = unrestoredSubmitThreadRef.current === threadKey &&
        aiMessagesBindingKeyRef.current === threadKey;
      unrestoredSubmitThreadRef.current = null;
      const restoredMessages = keepLive
        ? mergeRestoredCompanionMessages(storedMessages, aiMessagesRef.current)
        : storedMessages;
      aiMessagesRef.current = restoredMessages;
      aiMessagesBindingKeyRef.current = `${path}::${scopeKey}`;
      companionLoadedRef.current = { path, scopeKey };
      setAiMessages(restoredMessages);
      companionResumeIdRef.current = session?.resumeId ?? null;
      const providerPreferences = readCompanionProviderPreferences(session);
      if (providerPreferences) {
        setAiActiveProviderId(providerPreferences.providerId);
        if (providerPreferences.model) {
          setAiActiveModel(providerPreferences.model);
        }
        if (providerPreferences.effort) {
          setAiActiveEffort(providerPreferences.effort);
        }
      }
    })();
    return () => { ignore = true; };
  }, [vaultUiStateHydrated, keepConversation, companionStorePath, companionScopeKey, activeProjectWorkspace, deepWorkCompanionOpen, saveCompanionThread]);

  // SN-80 — Unchecked: dispose the in-memory transcript on page change; clear persisted
  // data only for the page+scope being left (navigation) or the active page (uncheck).
  React.useEffect(() => {
    if (!vaultUiStateHydrated) {
      return;
    }

    if (keepConversation) {
      prevKeepConversationRef.current = keepConversation;
      prevCompanionDisposeRef.current = {
        path: companionStorePath || null,
        scopeKey: companionScopeKey,
        deepWork: Boolean(activeProjectWorkspace),
      };
      return;
    }

    // SN-202: dispose/cleanup by the resolved store identity, so navigating within
    // a shared subtree is not treated as "navigated away" from the shared thread.
    const path = companionStorePath || null;
    const currentKey = path ? `${path}::${companionScopeKey}` : null;
    const previous = prevCompanionDisposeRef.current;
    const previousPath = previous.path;
    const previousScopeKey = previous.scopeKey;
    const navigatedAway =
      previousPath !== null && path !== null && previousPath !== path;
    const turnedOffKeep = prevKeepConversationRef.current && !previous.deepWork;

    const volatileSession =
      path && typeof window !== "undefined"
        ? readVolatileCompanionSession(window.sessionStorage)
        : null;
    const canRestoreVolatile =
      Boolean(volatileSession) &&
      volatileSession?.pagePath === path &&
      volatileSession.scopeKey === companionScopeKey &&
      restoredVolatileCompanionRef.current !== currentKey;

    companionLoadedRef.current = null;
    companionSidecarRef.current = null;
    companionPageRef.current = path;
    companionResumeIdRef.current = canRestoreVolatile ? volatileSession?.resumeId ?? null : null;
    companionLoadGenRef.current += 1;
    const restoredMessages =
      canRestoreVolatile && volatileSession
        ? fromStoredCompanionMessages(volatileSession.messages)
        : [];
    aiMessagesRef.current = restoredMessages;
    aiMessagesBindingKeyRef.current = currentKey;
    setAiMessages(restoredMessages);
    if (canRestoreVolatile && volatileSession) {
      const providerPreferences = readCompanionProviderPreferences(volatileSession);
      if (providerPreferences) {
        setAiActiveProviderId(providerPreferences.providerId);
        if (providerPreferences.model) {
          setAiActiveModel(providerPreferences.model);
        }
        if (providerPreferences.effort) {
          setAiActiveEffort(providerPreferences.effort);
        }
      }
    }
    restoredVolatileCompanionRef.current = currentKey;

    if (navigatedAway && previousPath) {
      if (!previous.deepWork) void clearCompanionScopeOnPage(previousPath, previousScopeKey);
      clearVolatileCompanionSession();
    } else if (turnedOffKeep && path) {
      void clearCompanionScopeOnPage(path, companionScopeKey);
    }

    prevKeepConversationRef.current = keepConversation;
    prevCompanionDisposeRef.current = {
      path,
      scopeKey: companionScopeKey,
    };
  }, [
    vaultUiStateHydrated,
    keepConversation,
    activeProjectWorkspace,
    companionStorePath,
    companionScopeKey,
    clearCompanionScopeOnPage,
    clearVolatileCompanionSession,
  ]);

  // SN-80 — Unchecked: closing the companion disposes the transcript and persisted
  // session for the active page + scope key.
  // SN-132: if a server-owned turn is still in flight, closing the panel DETACHES
  // only — the turn keeps running and its durable pointer is preserved so
  // reopening reattaches instead of orphaning the turn.
  React.useEffect(() => {
    if (!vaultUiStateHydrated || keepConversation || aiOpen) {
      return;
    }
    clearVolatileCompanionSession();
    const hasLiveTurn = Boolean(activeTurnIdRef.current || activeTurnContextRef.current);
    if (hasLiveTurn) {
      detachActiveTurn();
      return;
    }
    aiMessagesRef.current = [];
    aiMessagesBindingKeyRef.current = companionStorePathRef.current
      ? `${companionStorePathRef.current}::${companionScopeKeyRef.current}`
      : null;
    setAiMessages([]);
    const path = companionStorePathRef.current || null;
    if (path) {
      void clearCompanionScopeOnPage(path, companionScopeKeyRef.current);
    }
  }, [
    aiOpen,
    keepConversation,
    vaultUiStateHydrated,
    clearCompanionScopeOnPage,
    detachActiveTurn,
    clearVolatileCompanionSession,
  ]);

  // SN-132: discover any durable live-turn pointer and reattach to (or reconcile)
  // it. Runs independently of the Keep toggle — an in-flight or just-completed
  // server turn must be recovered after page navigation, app backgrounding, or a
  // full PWA relaunch. The vault sidecar is the source of truth; the
  // server-authoritative live-run lookup inside reattachOrReconcileTurn decides
  // reattach vs. terminal reconcile.
  //
  // SN-211: also run while the companion is CLOSED so a turn that finished during
  // in-app navigation (or whose terminal stream event was missed) can light the
  // ready badge without reopening. Terminal reconcile uses aiOpenRef to decide
  // ready vs. silent recovery; opening still clears ready (viewed = acknowledged).
  React.useEffect(() => {
    if (!vaultUiStateHydrated || !deepWorkTranscriptReady) {
      return;
    }
    const path = companionStorePath || null;
    if (!path) {
      return;
    }
    const scopeKey = companionScopeKey;
    // Cold-start scope selection defaults can differ from the turn's origin.
    // Probe every store identity reachable from this page (page, section, and
    // subtree root), then switch to the originating scope before reattaching.
    const candidateStores = workspaceCapability ? [{ path, preferredScopeKey: scopeKey }] : [
      { path, preferredScopeKey: scopeKey },
      draft?.path ? { path: draft.path, preferredScopeKey: "whole" } : null,
      draft?.sectionPath ? { path: draft.sectionPath, preferredScopeKey: "section" } : null,
      companionSubtreeRootPath
        ? { path: companionSubtreeRootPath, preferredScopeKey: "page_tree" }
        : null,
    ].filter(
      (candidate): candidate is { path: string; preferredScopeKey: string } =>
        Boolean(candidate?.path)
    );
    const uniqueCandidateStores = candidateStores.filter(
      (candidate, index, all) =>
        all.findIndex((entry) => entry.path === candidate.path) === index
    );
    const discoveryKey = workspaceThreadLookupKey ?? uniqueCandidateStores
      .map((candidate) => candidate.path)
      .sort()
      .join("::");
    if (reattachDiscoveryKeyRef.current === discoveryKey) {
      return;
    }
    reattachDiscoveryKeyRef.current = discoveryKey;

    let cancelled = false;
    let settled = false;
    let checked = false;
    void (async () => {
     try {
      let found:
        | {
            path: string;
            scopeKey: string;
            pointer: CompanionActiveTurn;
            sidecar: CompanionSidecar | null;
          }
        | null = null;
      let pathSidecar: CompanionSidecar | null = null;
      const findPointer = (sidecar: CompanionSidecar, preferredScopeKey: string) => {
        if (!workspaceCapability) return findCompanionActiveTurn(sidecar, preferredScopeKey);
        const pointer = getCompanionActiveTurn(sidecar, preferredScopeKey);
        return pointer ? { scopeKey: preferredScopeKey, pointer } : null;
      };
      if (companionSidecarRef.current && companionPageRef.current === path) {
        const active = findPointer(companionSidecarRef.current, scopeKey);
        if (active) {
          found = { path, ...active, sidecar: companionSidecarRef.current };
        }
      }
      if (!found && !workspaceCapability && typeof window !== "undefined") {
        const volatile = readVolatileCompanionSession(window.sessionStorage);
        if (volatile?.activeTurn && uniqueCandidateStores.some((candidate) => candidate.path === volatile.pagePath)) {
          found = {
            path: volatile.pagePath,
            scopeKey: volatile.scopeKey,
            pointer: volatile.activeTurn,
            sidecar: null,
          };
        }
      }
      for (const candidate of uniqueCandidateStores) {
        if (found) break;
        const sidecar = await fetchCompanionSessions(candidate.path).catch(() => null);
        if (cancelled) {
          return;
        }
        if (candidate.path === path) pathSidecar = sidecar;
        if (sidecar) {
          const active = findPointer(sidecar, candidate.preferredScopeKey);
          if (active) {
            found = { path: candidate.path, ...active, sidecar };
          }
        }
      }
      // Deep Work fallback: the thread's capability is reissued when the
      // workspace reopens, so the durable pointer can be missing (or filed under
      // the old capability) while the server still runs the turn. Ask the server
      // for live turns on this thread's stable identity and reattach to them.
      if (!found && !cancelled && workspaceCapability) {
        const threadKey = `${path}::${scopeKey}`;
        let liveTurns: CompanionThreadLiveTurn[] = [];
        try {
          const response = await fetch(
            `/api/chat/history?all_scopes=1&thread_key=${encodeURIComponent(threadKey)}&workspace=${encodeURIComponent(workspaceCapability)}`,
            { cache: "no-store" }
          );
          if (response.ok) {
            const data = (await response.json().catch(() => ({}))) as {
              thread_active_turns?: CompanionThreadLiveTurn[];
            };
            liveTurns = Array.isArray(data.thread_active_turns) ? data.thread_active_turns : [];
            checked = true;
          }
        } catch {
          liveTurns = [];
        }
        if (cancelled) {
          return;
        }
        const transcript =
          aiMessagesBindingKeyRef.current === threadKey
            ? aiMessagesRef.current
            : fromStoredCompanionMessages(getCompanionScopeSession(pathSidecar, scopeKey)?.messages ?? []);
        const pointer = companionPointerFromLiveTurn(liveTurns, transcript);
        if (pointer && activeTurnIdRef.current !== pointer.turnId) {
          found = { path, scopeKey, pointer, sidecar: null };
          // Re-file the pointer so terminal cleanup and a later cold return find it.
          void (async () => {
            try {
              const base = await fetchCompanionSessions(path);
              if (getCompanionActiveTurn(base, scopeKey)) return;
              const next = setCompanionActiveTurn(base, scopeKey, pointer);
              companionSidecarRef.current = next;
              companionPageRef.current = path;
              await saveCompanionSessions(path, next);
            } catch {
              // Best-effort; the live reattach below does not depend on it.
            }
          })();
        }
      }
      if (cancelled || !found) {
        return;
      }
      const targetScope = companionScopeFromKey(found.scopeKey);
      if (!targetScope) {
        return;
      }
      if (
        companionStorePathRef.current !== found.path ||
        companionScopeKeyRef.current !== found.scopeKey
      ) {
        companionSidecarRef.current = found.sidecar;
        companionPageRef.current = found.path;
        reattachDiscoveryKeyRef.current = null;
        if (!workspaceCapability) setVaultAiScope(targetScope);
        return;
      }
      if (activeTurnIdRef.current === found.pointer.turnId) {
        checked = true;
        return;
      }
      checked = await reattachOrReconcileTurn(found.path, found.scopeKey, found.pointer);
     } finally {
      settled = true;
      if (!cancelled && workspaceThreadLookupKey) {
        if (checked) setCheckedWorkspaceThread(workspaceThreadLookupKey);
        else {
          reattachDiscoveryKeyRef.current = null;
          toast.error("Could not check this Companion conversation for a running reply. Reopen Companion to retry.");
        }
      }
     }
    })();

    return () => {
      cancelled = true;
      // A probe abandoned mid-flight (navigation, panel toggle) must not leave
      // this thread marked as already probed, or returning to it would skip
      // reattach entirely.
      if (!settled && reattachDiscoveryKeyRef.current === discoveryKey) {
        reattachDiscoveryKeyRef.current = null;
      }
    };
  }, [
    vaultUiStateHydrated,
    aiOpen,
    workspaceCapability,
    workspaceThreadLookupKey,
    deepWorkTranscriptReady,
    companionStorePath,
    companionScopeKey,
    companionSubtreeRootPath,
    draft?.path,
    draft?.sectionPath,
    reattachOrReconcileTurn,
  ]);

  // Keep OFF: preserve the current tab's visible transcript across a hard app
  // reload only. This intentionally uses sessionStorage, not the vault sidecar.
  React.useEffect(() => {
    if (!vaultUiStateHydrated || keepConversation) {
      return;
    }
    const path = companionStorePath || null;
    if (!path) {
      clearVolatileCompanionSession();
      return;
    }
    const scopeKey = companionScopeKey;
    const snapshot = aiMessages;
    const resumeId = companionResumeIdRef.current;
    const timer = window.setTimeout(() => {
      const providerPreferences = readCurrentCompanionProviderPreferences(
        aiActiveProviderIdRef.current,
        aiActiveModelRef.current,
        aiActiveEffortRef.current
      );
      writeVolatileCompanionSession(window.sessionStorage, {
        pagePath: path,
        scopeKey,
        messages: toStoredCompanionMessages(snapshot),
        resumeId,
        ...(providerPreferences ?? {}),
      });
    }, VOLATILE_COMPANION_SAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [
    vaultUiStateHydrated,
    keepConversation,
    aiMessages,
    aiActiveProviderId,
    aiActiveModel,
    aiActiveEffort,
    companionScopeKey,
    companionStorePath,
    clearVolatileCompanionSession,
  ]);

  // SN-80 — Keep ON: debounced persistence of the active thread as it changes.
  React.useEffect(() => {
    if (!vaultUiStateHydrated || !keepConversation) {
      return;
    }
    const path = companionStorePath || null;
    if (!path || aiTurnActive) {
      return;
    }
    const scopeKey = companionScopeKey;
    // Only persist a transcript that belongs to this thread; right after a
    // thread switch the previous thread's messages are still in memory.
    if (!isTranscriptBoundTo(path, scopeKey)) {
      return;
    }
    const snapshot = aiMessages;
    const timer = window.setTimeout(() => {
      if (!isTranscriptBoundTo(path, scopeKey)) return;
      void saveCompanionThread(path, scopeKey, snapshot);
    }, COMPANION_SAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [
    vaultUiStateHydrated,
    keepConversation,
    aiTurnActive,
    aiMessages,
    aiActiveProviderId,
    aiActiveModel,
    aiActiveEffort,
    companionScopeKey,
    companionStorePath,
    saveCompanionThread,
  ]);

  React.useEffect(() => {
    setVaultAiScope((current) =>
      normalizeAiScopeForAvailability(current, {
        hasSections: Boolean(draft?.sectionPath),
        hasPageChildren: hasPageTreeScope,
        hasParentContext: isParentContextScopeAvailable(aiParentInfo),
      })
    );
  }, [aiParentInfo, draft?.path, draft?.sectionPath, hasPageTreeScope]);

  const hydrateDraft = React.useCallback((nextDraft: PageDraft | null) => {
    draftEpochRef.current += 1;
    hydratingRef.current = true;
    draftRef.current = nextDraft;
    if (nextDraft?.noteType === "text") {
      pageContentCache.set(nextDraft.path, { html: nextDraft.content });
    }
    setDraft(nextDraft);
    lastSavedSnapshotRef.current = nextDraft ? snapshotDraft(nextDraft) : null;
    setSaveState(nextDraft ? "saved" : "idle");
    setSaveError(null);
    setReloadSafetyMessage(null);
    setPendingPageReload((currentPending) =>
      currentPending && (!nextDraft || currentPending.page.path === nextDraft.path) ? null : currentPending
    );

    // SN-263: never persist a synthetic Deep Work path as the last vault page.
    if (nextDraft && typeof window !== "undefined" && !paperInline && !nextDraft.path.startsWith("deep-work-")) {
      window.localStorage.setItem(ACTIVE_PAGE_STORAGE_KEY, nextDraft.path);
    }
  }, [paperInline]);

  const applySelection = React.useCallback(
    (selection: TreeSelection) => {
      const nextPath = selection.page?.path ?? null;
      if (nextPath !== draftRef.current?.path) {
        // SN-347: a definitive launch-failure fallback is scoped to one
        // (page, root) pair. Leaving the page clears it so reselecting later
        // (or rebinding) gets a fresh attempt instead of an inherited failure.
        setPageWorkspaceFallback(null);
        setWorkspaceSession(null);
        setActiveJupyterFocus(null);
        setWorkspaceDocumentReload(null);
        setWorkspaceCellRun(null);
        setWorkspaceFollow(null);
        pendingWorkspaceRunsRef.current.clear();
      }
      if (shouldLeaveDeepWorkForVaultSelection(projectWorkspaceRef.current, nextPath)) {
        // SN-266: selecting a vault note has the same live-session boundary as
        // Back to notes. Keep the sticky root in localStorage, but disarm it now
        // so a subsequent vault refresh cannot replace this selection.
        setOpenedWorkspace(null);
        projectWorkspaceRef.current = null;
        setWorkspaceSession(null);
        setActiveJupyterFocus(null);
        setWorkspaceDocumentReload(null);
        setWorkspaceCellRun(null);
        setWorkspaceFollow(null);
        pendingWorkspaceRunsRef.current.clear();
        workspaceReturnStateRef.current = null;
        // SN-347/SN-348: drop the orphan Deep Work frame immediately so a
        // launching/dead sticky frame cannot stay visible during the handoff
        // to the vault page's own (possibly bound) Lab surface.
        setJupyterFrameCache((current) => dropDeepWorkPendingJupyterFrames(current));
      }
      if (nextPath !== draftRef.current?.path) {
        designRemoteWriteFenceRef.current = false;
        queuedSaveRef.current = false;
      }
      setActiveNotebookPath(selection.notebook?.path ?? null);
      setActiveSectionPath(selection.section?.path ?? null);
      setActivePagePath(selection.page?.path ?? null);
      hydrateDraft(selection.page ? draftFromTreePage(selection) : null);
    },
    [hydrateDraft]
  );

  const syncTreePage = React.useCallback((pagePath: string, update: (page: VaultPage) => VaultPage) => {
    setTree((currentTree) =>
      currentTree.map((notebook) => ({
        ...notebook,
        pages: notebook.pages.map((page) => (page.path === pagePath ? update(page) : page)),
        sections: notebook.sections.map((section) => ({
          ...section,
          pages: section.pages.map((page) => (page.path === pagePath ? update(page) : page)),
        })),
      }))
    );
  }, []);

  const replaceTreePage = React.useCallback((previousPath: string, nextPage: ApiPageDocument) => {
    setTree((currentTree) =>
      currentTree.map((notebook) => ({
        ...notebook,
        pages: notebook.pages.map((page) =>
          page.path === previousPath ? apiDocumentToVaultPage(nextPage) : page
        ),
        sections: notebook.sections.map((section) => ({
          ...section,
          pages: section.pages.map((page) =>
            page.path === previousPath
              ? apiDocumentToVaultPage(nextPage)
              : page
          ),
        })),
      }))
    );
  }, []);

  const applyVaultPayload = React.useCallback(
    (
      payload: VaultTreeResponse,
      preferred?: { notebookPath?: string | null; sectionPath?: string | null; pagePath?: string | null },
      options?: LoadTreeOptions
    ) => {
      setTree(payload.tree);
      setVaultRoot(payload.root);

      const shouldExpandAll = options?.expandAll ?? isInitialTreeLoadRef.current;
      const ensureExpanded =
        options?.ensureExpanded ??
        (preferred?.pagePath
          ? resolveTreeExpandPathsForPage(payload.tree, preferred.pagePath)
          : preferred
            ? {
                notebookPath: preferred.notebookPath,
                sectionPath: preferred.sectionPath,
                pagePath: preferred.pagePath,
              }
            : undefined);

      if (shouldExpandAll) {
        const persisted = vaultUiStateRef.current;

        if (hasPersistedExpandState(persisted)) {
          const notebookPaths = new Set(payload.tree.map((notebook) => notebook.path));
          const sectionPaths = new Set(
            payload.tree.flatMap((notebook) => notebook.sections.map((section) => section.path))
          );
          setExpandedNotebooks(filterPersistedPaths(persisted?.expandedNotebooks, notebookPaths));
          setExpandedSections(filterPersistedPaths(persisted?.expandedSections, sectionPaths));
        } else {
          setExpandedNotebooks(new Set(payload.tree.map((notebook) => notebook.path)));
          setExpandedSections(
            new Set(payload.tree.flatMap((notebook) => notebook.sections.map((section) => section.path)))
          );
        }
      } else if (ensureExpanded && (ensureExpanded.notebookPath || ensureExpanded.sectionPath || ensureExpanded.pagePath)) {
        const merged = mergeTreeExpandState(
          {
            notebooks: expandedNotebooksRef.current,
            sections: expandedSectionsRef.current,
            pages: expandedPagesRef.current,
          },
          ensureExpanded,
          collectVaultPageLookups(payload.tree)
        );
        setExpandedNotebooks(merged.notebooks);
        setExpandedSections(merged.sections);
        setExpandedPages(merged.pages);
      }

      isInitialTreeLoadRef.current = false;
      if (paperInline) {
        const requested = searchParams?.get("page") ?? "";
        const library = payload.tree.find((notebook) => notebook.path === BIBLIOGRAPHY_PATH);
        if (!library?.pages.some((page) => page.path === requested)) {
          applySelection({ notebook: null, section: null, page: null });
          setSaveError("This Bibliography paper is unavailable. Return to the referring page and retry.");
          return;
        }
      }
      // SN-262: read the workspace from a ref, not the closure. A sticky restore
      // that fails server validation clears the workspace while the initial tree
      // fetch is still in flight; the stale closure would otherwise re-select the
      // dead Deep Work draft when that fetch resolves.
      const currentWorkspace = activeDeepWorkWorkspace(
        projectWorkspaceRef.current,
        draftRef.current?.path
      );
      if (currentWorkspace) {
        const workspaceDraft = deepWorkDraft(currentWorkspace);
        setActiveNotebookPath(null);
        setActiveSectionPath(null);
        setActivePagePath(workspaceDraft.path);
        draftRef.current = workspaceDraft;
        setDraft(workspaceDraft);
        // SN-263: keep Deep Work out of the vault pending-reload dirty gate.
        lastSavedSnapshotRef.current = snapshotDraft(workspaceDraft);
        setPendingPageReload(null);
        setPendingVaultReload(null);
        setReloadSafetyMessage(null);
        return;
      }
      const selection = resolveSelection(payload.tree, {
        pagePath:
          preferred?.pagePath ??
          (typeof window !== "undefined" ? window.localStorage.getItem(ACTIVE_PAGE_STORAGE_KEY) : null) ??
          activePagePathRef.current,
        sectionPath: preferred?.sectionPath ?? activeSectionPathRef.current,
        notebookPath: preferred?.notebookPath ?? activeNotebookPathRef.current,
      });

      // SN-279: a payload fetched before a local edit or save is stale for the
      // open draft; re-hydrating would drop the edit (e.g. an inserted paper
      // reference) and autosave would persist the old body.
      if (
        options?.draftSnapshot !== undefined &&
        selection.page?.path === draftRef.current?.path &&
        (draftRef.current ? snapshotDraft(draftRef.current) : null) !== options.draftSnapshot
      ) {
        return;
      }
      applySelection(selection);
    },
    [applySelection, paperInline, searchParams]
  );

  const loadTree = React.useCallback(
    async (
      preferred?: { notebookPath?: string | null; sectionPath?: string | null; pagePath?: string | null },
      options?: LoadTreeOptions & { coldStart?: boolean }
    ) => {
      // SN-382: if the closed set changes mid-request, re-read with the new scope
      // instead of dropping the revalidation or applying a mis-scoped tree.
      let closedNotebookPaths = closedNotebooksRef.current;
      let payload: VaultTreeResponse;
      for (let attempt = 0; ; attempt += 1) {
        payload = await fetchVaultTree({
          sequential: startupBaselineMode || undefined,
          skipCache: options?.skipCache || startupBaselineMode || undefined,
          closedNotebookPaths,
        });
        if (closedNotebookPaths === closedNotebooksRef.current || attempt >= 2) break;
        closedNotebookPaths = closedNotebooksRef.current;
      }
      applyVaultPayload(payload, preferred, options);
    },
    [applyVaultPayload, startupBaselineMode]
  );

  const currentDraftSnapshot = React.useCallback(() => (draftRef.current ? snapshotDraft(draftRef.current) : null), []);

  const canAutoRefreshVaultTree = React.useCallback(() => {
    if (savingRef.current || timerRef.current) {
      return false;
    }
    if (
      draftRef.current?.noteType === "spreadsheet" &&
      spreadsheetPageRef.current?.hasPendingChanges()
    ) {
      return false;
    }
    return !hasUnsavedLocalDraftChanges(draftRef.current, lastSavedSnapshotRef.current);
  }, []);

  const refreshVaultTreeFromLive = React.useCallback(async () => {
    if (!canAutoRefreshVaultTree()) {
      setPendingVaultReload({ detectedAt: Date.now() });
      return false;
    }

    try {
      // SN-283: fence the fetch. A file picker closing fires focus, and the
      // attach + durable save can land while this skipCache fetch is in flight;
      // applying the older payload would rehydrate pre-attach HTML and the
      // queued save would write it over the new chip.
      const fence = {
        draftEpoch: draftEpochRef.current,
        lastSavedSnapshot: lastSavedSnapshotRef.current,
      };
      const draftSnapshot = currentDraftSnapshot();
      const pagePath = activePagePathRef.current;
      const closedNotebookPaths = closedNotebooksRef.current;
      const payload = await fetchVaultTree({
        sequential: startupBaselineMode || undefined,
        skipCache: true,
        closedNotebookPaths,
      });
      if (closedNotebookPaths !== closedNotebooksRef.current) return false;
      if (
        isVaultRefreshPayloadStale(fence, {
          draftEpoch: draftEpochRef.current,
          lastSavedSnapshot: lastSavedSnapshotRef.current,
          canAutoRefresh: canAutoRefreshVaultTree(),
        })
      ) {
        return false;
      }
      applyVaultPayload(payload, { pagePath }, {
        draftSnapshot,
        ensureExpanded: resolveLiveRefreshExpandPaths(treeRef.current, payload.tree, pagePath),
      });
      setPendingVaultReload(null);
      return true;
    } catch {
      setPendingVaultReload({ detectedAt: Date.now() });
      return false;
    }
  }, [applyVaultPayload, canAutoRefreshVaultTree, currentDraftSnapshot, startupBaselineMode]);

  const clearGhostDismissTimers = React.useCallback(() => {
    if (ghostDismissTimerRef.current) {
      clearTimeout(ghostDismissTimerRef.current);
      ghostDismissTimerRef.current = null;
    }
    if (ghostFadeTimerRef.current) {
      clearTimeout(ghostFadeTimerRef.current);
      ghostFadeTimerRef.current = null;
    }
  }, []);

  const dismissGhostVersions = React.useCallback(() => {
    clearGhostDismissTimers();
    setGhostVersions(null);
    setGhostContextMenu(null);
    setVersionPreview(null);
  }, [clearGhostDismissTimers]);

  const scheduleGhostDismiss = React.useCallback(() => {
    clearGhostDismissTimers();
    ghostDismissTimerRef.current = setTimeout(() => {
      setGhostVersions((current) => (current ? { ...current, dismissing: true } : null));
      ghostFadeTimerRef.current = setTimeout(() => {
        setGhostVersions(null);
        setGhostContextMenu(null);
      }, GHOST_VERSION_FADE_MS);
    }, GHOST_VERSION_DISMISS_MS);
  }, [clearGhostDismissTimers]);

  const snapshotLeavingPage = React.useCallback(async (pagePath: string | null) => {
    if (!pagePath) {
      return;
    }

    const leavingDraft = draftRef.current;
    // Jupyter notes are owned by the Jupyter runtime; there is no Smart Notes
    // content to snapshot/version for them.
    if (leavingDraft?.path === pagePath && leavingDraft.noteType === "jupyter") {
      return;
    }
    if (leavingDraft?.path === pagePath && (leavingDraft.noteType === "ink" || leavingDraft.noteType === "music")) {
      try {
        await inkCanvasRef.current?.flush();
      } catch {
        // snapshot still attempts with last saved ink sidecar
      }
    }
    if (leavingDraft?.path === pagePath && leavingDraft.noteType === "spreadsheet") {
      try {
        await spreadsheetPageRef.current?.flush();
      } catch {
        // snapshot still attempts with the last saved workbook sidecar
      }
    }
    if (leavingDraft?.path === pagePath && leavingDraft.noteType === "text") {
      try {
        await annotationLayerRef.current?.flushPending();
      } catch {
        // snapshot still attempts with last saved annotations sidecar
      }
    }

    try {
      await snapshotPageVersion(pagePath);
    } catch {
      // non-fatal
    }
  }, []);

  const handleTogglePageVersions = React.useCallback(
    async (pagePath: string) => {
      setPageContextMenu(null);
      if (ghostVersions?.parentPagePath === pagePath && !ghostVersions.dismissing) {
        dismissGhostVersions();
        return;
      }

      try {
        const { versions, noteType } = await fetchPageVersions(pagePath);
        setExpandedPages((current) => new Set([...current, pagePath]));
        setGhostVersions({
          parentPagePath: pagePath,
          versions,
          noteType,
          dismissing: false,
        });
        scheduleGhostDismiss();
      } catch {
        // non-fatal
      }
    },
    [dismissGhostVersions, ghostVersions, scheduleGhostDismiss]
  );

  const exitVersionPreview = React.useCallback(() => {
    setVersionPreview(null);
  }, []);

  const handleRestoreGhostVersion = React.useCallback(
    async (parentPagePath: string, versionId: string) => {
      setGhostContextMenu(null);
      setVersionPreview(null);
      dismissGhostVersions();

      try {
        if (activePagePathRef.current === parentPagePath) {
          const saved = await flushSaveRef.current();
          if (!saved) return;
        }
        const result = await restorePageVersion(parentPagePath, versionId, {
          originSocketId: socketRef.current?.id,
          originClientId: syncOriginIdRef.current ?? undefined,
        });
        if (activePagePathRef.current === parentPagePath) {
          if (result.kind === "ink") {
            setInkReloadNonce((current) => current + 1);
          } else if (result.kind === "spreadsheet") {
            setSpreadsheetReloadNonce((current) => current + 1);
          } else {
            const cached = pageContentCache.get(parentPagePath);
            if (cached) {
              pageContentCache.set(parentPagePath, {
                html: cached.html,
                annotationsReady: false,
                annotationsScene: null,
              });
            }
            if (inkEngineRef.current === "tldraw") {
              void pageContentCache.ensureAnnotations(parentPagePath).then(({ scene }) => {
                if (activePagePathRef.current === parentPagePath && inkEngineRef.current === "tldraw") {
                  annotationLayerRef.current?.loadScene(scene ?? null);
                }
              });
            }
          }
        }
        await loadTree({ pagePath: activePagePathRef.current });
      } catch {
        // non-fatal
      }
    },
    [dismissGhostVersions, loadTree]
  );

  React.useEffect(() => {
    const socket = socketRef.current;
    if (!socket) {
      return;
    }

    const handleVaultUpdated = () => {
      void refreshVaultTreeFromLive();
    };

    socket.on("vault_updated", handleVaultUpdated);
    return () => {
      socket.off("vault_updated", handleVaultUpdated);
    };
  }, [refreshVaultTreeFromLive]);

  const flushSave = React.useCallback(async () => {
    if (!(await flushInlinePapers())) return false;
    const currentDraft = draftRef.current;
    if (!currentDraft) {
      return true;
    }
    if (currentDraft.path.startsWith("deep-work-")) {
      // Project files are saved by JupyterLab or the revision-guarded workspace
      // source API, never by the vault page autosave pipeline.
      return true;
    }

    if (
      shouldBlockPendingPageReload({
        draft: currentDraft,
        pendingPath: pendingPageReloadRef.current?.page.path,
        lastSavedSnapshot: lastSavedSnapshotRef.current,
        hasUnsavedSurfaceChanges:
          currentDraft.noteType === "spreadsheet" &&
          (spreadsheetPageRef.current?.hasPendingChanges() ?? false),
      })
    ) {
      setReloadSafetyMessage("Local unsaved edits must be saved or discarded before reloading external changes.");
      return false;
    }

    const snapshot = snapshotDraft(currentDraft);
    // App source is deliberately isolated from the shell draft autosave path.
    // AppPageView alone may persist it via explicit Save, eliminating late PUT
    // races with companion app_update and preserving unsaved CodeMirror edits.
    if (currentDraft.noteType === "app") return true;
    if (currentDraft.noteType === "spreadsheet") {
      try {
        await spreadsheetPageRef.current?.flush();
        return true;
      } catch (error) {
        setSaveState("error");
        setSaveError(error instanceof Error ? error.message : "Workbook save failed.");
        return false;
      }
    }
    if (snapshot === lastSavedSnapshotRef.current) {
      return true;
    }

    // Companion/external design write wins: do not PUT stale Source-tab content.
    if (designRemoteWriteFenceRef.current && currentDraft.noteType === "design") {
      queuedSaveRef.current = false;
      return true;
    }

    if (savingRef.current) {
      queuedSaveRef.current = true;
      const activeSave = activeSavePromiseRef.current;
      if (!activeSave) {
        return false;
      }
      return awaitActiveSaveThenFlush(activeSave, flushSave);
    }

    savingRef.current = true;
    setSaveState("saving");
    setSaveError(null);

    let resolveSaveAttempt!: (saved: boolean) => void;
    let saveSucceeded = false;
    const saveAttempt = new Promise<boolean>((resolve) => {
      resolveSaveAttempt = resolve;
    });
    activeSavePromiseRef.current = saveAttempt;

    try {
      // Re-check immediately before the network write — file_updated may have
      // armed the fence after we passed the early return above.
      if (designRemoteWriteFenceRef.current && currentDraft.noteType === "design") {
        queuedSaveRef.current = false;
        setSaveState("dirty");
        saveSucceeded = true;
        return true;
      }

      const savedPage = await saveVaultPage({
        path: currentDraft.path,
        title: currentDraft.title,
        content: currentDraft.content,
        originSocketId: socketRef.current?.id,
        originClientId: syncOriginIdRef.current ?? undefined,
      });

      // If a companion write armed the fence during the await, restore the
      // companion body so our stale PUT does not stick past Reload.
      if (designRemoteWriteFenceRef.current && currentDraft.noteType === "design") {
        const pending = pendingPageReloadRef.current;
        const companionContent =
          pending?.page.path === currentDraft.path
            ? (pending.page.content ?? (pending.page as { body?: string }).body)
            : undefined;
        if (typeof companionContent === "string") {
          try {
            await saveVaultPage({
              path: currentDraft.path,
              title: currentDraft.title,
              content: companionContent,
              originSocketId: socketRef.current?.id,
              originClientId: syncOriginIdRef.current ?? undefined,
            });
          } catch {
            // Keep the pending-reload banner; owner Reload still fetches disk.
          }
        }
        queuedSaveRef.current = false;
        setSaveState("dirty");
        saveSucceeded = true;
        return true;
      }

      const savedDraft = {
        ...currentDraft,
        ...savedPage,
      };

      pageContentCache.set(savedPage.path, { html: savedPage.content });
      lastSavedSnapshotRef.current = snapshot;
      replaceTreePage(currentDraft.path, savedPage);

      if (draftRef.current && snapshotDraft(draftRef.current) === snapshot) {
        hydrateDraft(savedDraft);
      } else {
        if (draftRef.current?.path === currentDraft.path) {
          const rebasedDraft = rebaseDraftAfterSave(draftRef.current, savedPage);

          draftRef.current = rebasedDraft;
          setDraft(rebasedDraft);
        }

        queuedSaveRef.current = true;
        setSaveState("dirty");
      }

      saveSucceeded = true;
      return true;
    } catch (error) {
      setSaveState("error");
      setSaveError(error instanceof Error ? error.message : "Save failed.");
      return false;
    } finally {
      savingRef.current = false;
      if (activeSavePromiseRef.current === saveAttempt) {
        activeSavePromiseRef.current = null;
      }
      resolveSaveAttempt(saveSucceeded);
      if (queuedSaveRef.current) {
        if (designRemoteWriteFenceRef.current && draftRef.current?.noteType === "design") {
          queuedSaveRef.current = false;
        } else {
          queuedSaveRef.current = false;
          void flushSave();
        }
      }
    }
  }, [hydrateDraft, replaceTreePage]);
  flushSaveRef.current = flushSave;

  React.useEffect(() => {
    if (!paperInline) return;
    const receive = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== window.parent || event.data?.type !== "paper-flush" || typeof event.data.requestId !== "string") return;
      let saved = false;
      try {
        saved = await flushSaveRef.current();
        await annotationLayerRef.current?.flush();
      } catch { saved = false; }
      window.parent.postMessage({ type: "paper-flushed", requestId: event.data.requestId, saved }, window.location.origin);
    };
    window.addEventListener("message", receive);
    // SN-281: the host may skip the flush handshake for a frame that never got here.
    window.parent.postMessage({ type: "paper-frame-ready" }, window.location.origin);
    return () => window.removeEventListener("message", receive);
  }, [paperInline]);

  // SN-281: messages from embedded paper frames (inline chips and the reading-shell dock).
  React.useEffect(() => {
    if (paperInline) return;
    const receive = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin || !event.source) return;
      const source = Array.from(document.querySelectorAll("iframe")).find((frame) => frame.contentWindow === event.source);
      if (!source?.contentWindow) return;
      if (event.data?.type === "paper-frame-ready") {
        liveFramesRef.current.add(source.contentWindow);
        return;
      }
      if (event.data?.type === "paper-toggle-companion" && source.hasAttribute("data-paper-dock")) {
        setAiOpen((current) => !current);
        return;
      }
      if (!isPaperOpenPdfMessage(event.data)) return;
      // An inline chip editor saves before its paper moves into the reading shell.
      if (source.hasAttribute("data-paper-editor") && !(await flushPaperFrame(source))) return;
      openPdfReader({ ...event.data.target, paperPath: event.data.paperPath });
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [openPdfReader, paperInline]);

  React.useEffect(() => {
    if (paperInline) return;
    setPaperNotesWidth(readPaperNotesWidth(window.localStorage));
    setPaperNotesOpen(readPaperNotesOpen(window.localStorage));
    const syncViewport = () => setViewportWidth(window.innerWidth);
    syncViewport();
    window.addEventListener("resize", syncViewport);
    return () => window.removeEventListener("resize", syncViewport);
  }, [paperInline]);

  // Opening a paper's PDF: flush the host editor first so the notes frame loads
  // the latest canonical paper, and start every narrow-viewport open on the PDF.
  React.useEffect(() => {
    setPaperFrameReady(false);
    setPaperDockActivated(false);
    setPaperShellError(null);
    setPaperNotesOverlayOpen(false);
    if (!paperShellPath) return;
    let cancelled = false;
    void flushSaveRef.current()
      .catch(() => false)
      .then(() => {
        if (!cancelled) setPaperFrameReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [paperShellPath]);

  // The notes frame is a second app instance; mount it only once notes are shown.
  React.useEffect(() => {
    if (paperShellPath && paperLayout.mode !== "hidden") setPaperDockActivated(true);
  }, [paperLayout.mode, paperShellPath]);

  const togglePaperNotes = React.useCallback(() => {
    if (window.innerWidth < PAPER_SPLIT_MIN_VIEWPORT) {
      setPaperNotesOverlayOpen((current) => !current);
      return;
    }
    setPaperNotesOpen((current) => {
      writePaperNotesOpen(window.localStorage, !current);
      return !current;
    });
  }, []);

  const commitPaperNotesWidth = React.useCallback((width: number) => {
    const next = clampPaperNotesWidth(width, window.innerWidth);
    writePaperNotesWidth(window.localStorage, next);
    setPaperNotesWidth(next);
  }, []);

  const handlePreviewGhostVersion = React.useCallback(
    async (parentPagePath: string, versionId: string, versionTs: string) => {
      setGhostContextMenu(null);
      scheduleGhostDismiss();

      if (activePagePathRef.current === parentPagePath) {
        const saved = await flushSave();
        if (!saved) return;
      }

      if (activePagePathRef.current !== parentPagePath) {
        const canLeave = await flushSave();
        if (!canLeave) {
          return;
        }
        if (activePagePathRef.current) {
          await snapshotLeavingPage(activePagePathRef.current);
        }

        const selection = resolveSelection(tree, { pagePath: parentPagePath });
        if (!selection.page) {
          return;
        }
        applySelection(selection);
        setSidebarOpen(false);
      }

      try {
        const payload = await fetchPageVersionContent(parentPagePath, versionId);
        setVersionPreview({
          parentPagePath,
          versionId,
          versionTs,
          noteType: payload.noteType,
          content: payload.content,
          annotationsContent: payload.annotationsContent ?? null,
        });
      } catch {
        // non-fatal
      }
    },
    [applySelection, flushSave, scheduleGhostDismiss, snapshotLeavingPage, tree]
  );

  React.useEffect(() => {
    let ignore = false;

    if (!initialVault) {
      const cached = readPersistedClosedNotebooks();
      commitClosedNotebooks(cached);
    }

    void (async () => {
      try {
        const response = await fetch("/api/ui-state", { cache: "no-store" });
        if (!response.ok) {
          if (!ignore) {
            const cached = readPersistedClosedNotebooks();
            commitClosedNotebooks(cached);
          }
          return;
        }
        const payload = (await response.json()) as { state?: VaultUiStatePayload };
        if (ignore) {
          return;
        }
        vaultUiStateRef.current = payload.state ?? null;
        const state = payload.state ?? null;
        const persistCompanion = Boolean(activeProjectWorkspace) || state?.companionPersist === true;
        keepConversationRef.current = persistCompanion;
        setKeepConversation(state?.companionPersist === true);
        const currentTree = treeRef.current;
        if (state && currentTree.length > 0) {
          const notebookPaths = new Set(currentTree.map((notebook) => notebook.path));
          const sectionPaths = new Set(
            currentTree.flatMap((notebook) => notebook.sections.map((section) => section.path))
          );
          setExpandedNotebooks(filterPersistedPaths(state.expandedNotebooks, notebookPaths));
          setExpandedSections(filterPersistedPaths(state.expandedSections, sectionPaths));
        }
        const closed = resolveClosedNotebooksFromVaultState(state, readPersistedClosedNotebooks());
        const previousClosed = closedNotebooksRef.current;
        commitClosedNotebooks(closed);
        // SN-382: a notebook the server rendered closed but saved state opens has
        // only its identity row; hydrate just that notebook.
        for (const notebookPath of notebooksNeedingHydration(treeRef.current, previousClosed, closed)) {
          void fetchVaultTree({ notebookPath, skipCache: true })
            .then((scoped) => {
              const opened = scoped.tree.find((notebook) => notebook.path === notebookPath);
              if (!opened || closedNotebooksRef.current.has(notebookPath)) return;
              const nextTree = mergeScopedNotebook(treeRef.current, opened);
              treeRef.current = nextTree;
              setTree(nextTree);
            })
            .catch(() => undefined);
        }
        setPinnedNotebooks(new Set(state?.pinnedNotebooks ?? []));
        setPinnedPages(new Set(state?.pinnedPages ?? []));
        setNotebookOrder(state?.notebookOrder ?? []);
        setNotebookGroups(state?.notebookGroups ?? []);
        setArchivedNotebooks(new Set(state?.archivedNotebooks ?? []));
        if (Array.isArray(state?.expandedPages)) {
          setExpandedPages(new Set(state.expandedPages));
        }
      } catch {
        if (!ignore) {
          const cached = readPersistedClosedNotebooks();
          commitClosedNotebooks(cached);
        }
      } finally {
        if (!ignore) {
          setVaultUiStateHydrated(true);
        }
      }
    })();

    return () => {
      ignore = true;
    };
  }, [activeProjectWorkspace, initialVault]);

  React.useEffect(() => {
    if (paperInline || !vaultUiStateHydrated || isLoadingTree) {
      return;
    }

    const timer = window.setTimeout(() => {
      if (isInitialTreeLoadRef.current) {
        return;
      }

      void fetch("/api/ui-state", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expandedNotebooks: [...expandedNotebooks],
          expandedSections: [...expandedSections],
          closedNotebooks: [...closedNotebooks],
          expandedPages: [...expandedPages],
          pinnedNotebooks: [...pinnedNotebooks],
          pinnedPages: [...pinnedPages],
          notebookOrder,
          notebookGroups,
          archivedNotebooks: [...archivedNotebooks],
        }),
      }).catch(() => undefined);
    }, VAULT_UI_STATE_SYNC_DELAY_MS);

    return () => window.clearTimeout(timer);
  }, [
    closedNotebooks,
    paperInline,
    archivedNotebooks,
    expandedNotebooks,
    expandedPages,
    expandedSections,
    isLoadingTree,
    notebookGroups,
    notebookOrder,
    pinnedNotebooks,
    pinnedPages,
    vaultUiStateHydrated,
  ]);

  const didHydrateVaultRef = React.useRef(false);

  React.useLayoutEffect(() => {
    if (didHydrateVaultRef.current) {
      return;
    }
    didHydrateVaultRef.current = true;

    // SN-205: `/?page=<vault-relative>` deep-link honored on first hydration so a
    // focused/installed mini-app that calls openPage lands the main notebook on
    // the target page instead of the last-active page. Nonexistent targets fall
    // back through resolveSelection.
    const deepLinkPagePath = searchParams?.get("page")?.trim() || null;
    const preferred = deepLinkPagePath ? { pagePath: deepLinkPagePath } : undefined;

    void (async () => {
      try {
        if (serverVault) {
          applyVaultPayload(serverVault, preferred);
          await loadTree(preferred, { skipCache: true, draftSnapshot: currentDraftSnapshot() }).catch(() => undefined);
          return;
        }
        await loadTree(preferred, { coldStart: true, skipCache: true });
      } finally {
        setIsLoadingTree(false);
      }
    })();
  }, [applyVaultPayload, currentDraftSnapshot, loadTree, searchParams, serverVault]);

  React.useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") {
      return;
    }

    const handleResume = () => {
      if (document.visibilityState === "hidden") {
        return;
      }
      void refreshVaultTreeFromLive();
      // Own-in-place (SN-167): a design page in a portable notebook is a real file
      // in a target repo that an external agent/editor may rewrite directly on
      // disk — with no vault API write and no companion chat_event to trigger
      // detection. Re-check the open design page on resume so those external
      // edits surface the reload banner instead of silently showing stale
      // content. Scoped to design pages to avoid changing text-page focus
      // behavior (where in-flight autosave could look like an external change).
      if (draftRef.current?.noteType === "design") {
        void checkActivePageForExternalUpdate("file");
      }
    };

    window.addEventListener("focus", handleResume);
    document.addEventListener("visibilitychange", handleResume);
    return () => {
      window.removeEventListener("focus", handleResume);
      document.removeEventListener("visibilitychange", handleResume);
    };
  }, [refreshVaultTreeFromLive, checkActivePageForExternalUpdate]);

  React.useEffect(() => {
    if (!draft) {
      return;
    }
    if (draft.path.startsWith("deep-work-")) {
      return;
    }

    if (hydratingRef.current) {
      hydratingRef.current = false;
      return;
    }

    const snapshot = snapshotDraft(draft);
    if (snapshot === lastSavedSnapshotRef.current) {
      return;
    }

    setSaveState("dirty");
    setSaveError(null);

    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
    }

    timerRef.current = window.setTimeout(() => {
      void flushSave();
    }, AUTOSAVE_DELAY_MS);

    return () => {
      if (timerRef.current) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [draft, flushSave]);

  const updateDraft = React.useCallback(
    (patch: Partial<Pick<PageDraft, "title" | "content">>) => {
      const currentDraft = draftRef.current;
      if (!currentDraft) {
        return;
      }

      const nextDraft = { ...currentDraft, ...patch };
      draftEpochRef.current += 1;
      draftRef.current = nextDraft;
      setDraft(nextDraft);

      syncTreePage(currentDraft.path, (page) => ({
        ...page,
        title: patch.title ?? page.title,
        content: patch.content ?? page.content,
        preview: buildPreview(patch.content ?? page.content),
      }));
    },
    [syncTreePage]
  );

  const persistEditorAttachment = React.useCallback(
    async ({
      pagePath,
      html,
      assetUrl,
    }: {
      pagePath: string;
      html: string;
      assetUrl: string;
    }) => {
      if (draftRef.current?.path !== pagePath) {
        return false;
      }

      // SN-283: do not push the insert-time snapshot over a draft that already
      // carries the chip (and possibly newer edits from onChange).
      const nextContent = resolveAttachmentDraftContent(
        draftRef.current.content,
        html,
        assetUrl
      );
      if (nextContent !== null) {
        updateDraft({ content: nextContent });
      }
      const saved = await flushSave();
      return saved && pageContentCache.get(pagePath)?.html.includes(assetUrl) === true;
    },
    [flushSave, updateDraft]
  );

  const flushPageInk = React.useCallback(async () => {
    if (versionPreviewRef.current) return true;
    try {
      const surface = inkCanvasRef.current ?? designInkRef.current ?? annotationLayerRef.current;
      await surface?.flushPending();
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Save the ink before leaving this page.");
      return false;
    }
  }, []);

  // The mobile pane can drill into a section and open a page while that
  // section is still saving. Only the latest navigation may apply a selection.
  const navigationRequestRef = React.useRef(0);
  const openPage = React.useCallback(
    async (pagePath: string, sourceTree = tree) => {
      const navigationRequest = ++navigationRequestRef.current;
      if (!(await flushInlinePapers())) {
        toast.error("Save the open paper notes before leaving this page.");
        return;
      }
      if (navigationRequest !== navigationRequestRef.current) return;
      if (pagePath === activePagePathRef.current) {
        setVersionPreview(null);
        return;
      }

      const selection = resolveSelection(sourceTree, { pagePath });
      if (!selection.page) {
        return;
      }

      const leavingPagePath = activePagePathRef.current;
      const leavingDraft = draftRef.current;
      const leavingSnapshot = leavingDraft ? snapshotDraft(leavingDraft) : null;
      const leavingSavedSnapshot = lastSavedSnapshotRef.current;

      if (leavingDraft?.noteType === "spreadsheet") {
        const saved = await flushSave();
        if (!saved) return;
      }
      if (!(await flushPageInk()) ||
        navigationRequest !== navigationRequestRef.current ||
        activePagePathRef.current !== leavingPagePath
      ) return;

      setVersionPreview(null);
      dismissGhostVersions();

      applySelection(selection);
      setSidebarOpen(false);

      if (!leavingDraft || !leavingPagePath || leavingPagePath === pagePath) {
        return;
      }

      void (async () => {
        try {
          const needsSave = leavingSnapshot !== null && leavingSnapshot !== leavingSavedSnapshot;
          if (needsSave) {
            const savedPage = await saveVaultPage({
              path: leavingDraft.path,
              title: leavingDraft.title,
              content: leavingDraft.content,
            });
            replaceTreePage(leavingDraft.path, savedPage);
            pageContentCache.set(savedPage.path, { html: savedPage.content });
          }
          await snapshotLeavingPage(leavingPagePath);
        } catch (error) {
          if (navigationRequest !== navigationRequestRef.current) return;
          setSaveState("error");
          setSaveError(error instanceof Error ? error.message : "Save failed.");
          const previousSelection = resolveSelection(tree, { pagePath: leavingPagePath });
          if (previousSelection.page) {
            applySelection(previousSelection);
          }
        }
      })();
    },
    [applySelection, dismissGhostVersions, flushPageInk, flushSave, replaceTreePage, snapshotLeavingPage, tree]
  );
  const openPageRef = React.useRef(openPage);
  openPageRef.current = openPage;

  // SN-432: the owner is "typing" when a plain keystroke landed in an editable
  // surface within the typing window. A reveal then refuses instead of moving
  // the view or caret. Keystrokes inside the Lab frame are guarded by its bridge.
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea, select, [contenteditable='true']"))) {
        ownerKeyAtRef.current = Date.now();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  // Hand a reveal to the visible Jupyter frame and wait (bounded) for its answer.
  const revealInJupyterFrame = (
    frame: { pagePath: string; workspacePath: string | null; workspaceRoot?: string },
    target: CompanionRevealCellTarget,
    timeoutMs: number
  ) => new Promise<CompanionRevealResult>((resolve) => {
    const requestId = `reveal_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const waiters = jupyterRevealWaitersRef.current;
    const finish = (result: CompanionRevealResult) => {
      if (!waiters.has(requestId)) return;
      waiters.delete(requestId);
      window.clearTimeout(timer);
      setJupyterReveal((current) => (current?.requestId === requestId ? null : current));
      resolve(result);
    };
    const waitMs = Math.max(1, timeoutMs);
    const timer = window.setTimeout(() => finish({
      ok: false,
      code: "JUPYTER_TIMEOUT",
      error: "The JupyterLab frame did not become ready in time, so the cell was not revealed.",
    }), waitMs);
    waiters.set(requestId, finish);
    setJupyterReveal({ ...frame, requestId, expiresAt: Date.now() + waitMs, cellId: target.cellId, cellIndex: target.cellIndex });
  });

  companionRevealRef.current = (payload: unknown) => {
    const socket = socketRef.current;
    const requestId = payload && typeof payload === "object" ? (payload as { requestId?: unknown }).requestId : undefined;
    if (!socket || typeof requestId !== "string") return;
    // Only a visible window moves; hidden tabs decline so the server can tell
    // "no visible Smart Notes" apart from a timeout.
    if (typeof document !== "undefined" && document.visibilityState === "hidden") {
      socket.emit("companion_reveal_result", { requestId, declined: true });
      return;
    }
    const request = parseCompanionRevealRequest(payload);
    if (!request) {
      socket.emit("companion_reveal_result", { requestId, result: { ok: false, code: "INVALID_INPUT", error: "The reveal request was malformed." } });
      return;
    }
    const ownerTyping = () => {
      const active = document.activeElement;
      const editable = active instanceof HTMLElement && (active.isContentEditable || active.matches("input, textarea, select"));
      return editable && Date.now() - ownerKeyAtRef.current < COMPANION_REVEAL_TYPING_WINDOW_MS;
    };
    void runCompanionReveal(request, {
      activePath: () => draftRef.current?.path ?? null,
      ownerTyping,
      openPage: (path) => openPageRef.current(path),
      waitFor: (ready, timeoutMs) => pollUntil(ready, timeoutMs),
      editorReady: (path) => draftRef.current?.path === path && editorRef.current?.getPagePath() === path,
      revealBlock: (target, options) =>
        editorRef.current?.revealBlock(target, options) ??
        { ok: false, code: "EDITOR_TIMEOUT", error: "The page editor is not mounted." },
      revealCell: (path, target, timeoutMs) => {
        if (draftRef.current?.noteType !== "jupyter") {
          return Promise.resolve({ ok: false, code: "UNSUPPORTED_PAGE", error: `${path} is not open as a Jupyter page.` });
        }
        return revealInJupyterFrame({ pagePath: path, workspacePath: null }, target, timeoutMs);
      },
      revealWorkspaceCell: async (workspaceRoot, path, target, timeoutMs) => {
        const readiness = () => deepWorkRevealReadiness({
          deepWorkActive:
            Boolean(activeDeepWorkWorkspace(projectWorkspaceRef.current, draftRef.current?.path ?? null)) ||
            Boolean(activeBoundWorkspaceRef.current),
          jupyterVisible: draftRef.current?.noteType === "jupyter",
          sessionRootPath: workspaceSessionRef.current?.rootPath ?? null,
          requestRoot: workspaceRoot,
        });
        const started = Date.now();
        if (readiness() === "waiting") await pollUntil(() => readiness() !== "waiting", timeoutMs);
        const state = readiness();
        if (state === "waiting") {
          return { ok: false, code: "JUPYTER_TIMEOUT", error: "The Deep Work JupyterLab session did not become ready in time, so the cell was not revealed." };
        }
        if (state === "not-open") {
          return { ok: false, code: "WORKSPACE_NOT_OPEN", error: "This window does not have that Deep Work folder open in JupyterLab." };
        }
        if (ownerTyping()) {
          return { ok: false, code: "OWNER_TYPING", error: "The owner is typing, so the view was not moved." };
        }
        return revealInJupyterFrame(
          { pagePath: draftRef.current?.path ?? "", workspacePath: path, workspaceRoot },
          target,
          Math.max(1, timeoutMs - (Date.now() - started))
        );
      },
      now: () => Date.now(),
    }).then((result) => {
      // A window without the requested Deep Work Lab declines, so a window that has it can still answer.
      if (!result.ok && result.code === "WORKSPACE_NOT_OPEN") {
        socket.emit("companion_reveal_result", { requestId: request.requestId, declined: true, reason: "WORKSPACE_NOT_OPEN" });
        return;
      }
      socket.emit("companion_reveal_result", { requestId: request.requestId, result: result.ok ? { ...result, path: request.path } : result });
    });
  };

  const rememberPaperReturnScroll = React.useCallback((referringPath: string | null | undefined) => {
    if (!referringPath || isBibliographyPath(referringPath)) {
      paperReturnScrollRef.current = null;
      return;
    }
    paperReturnScrollRef.current = capturePaperReturnScroll(
      referringPath,
      editorRef.current?.getScrollTop() ?? 0
    );
  }, []);

  React.useEffect(() => {
    if (paperInline) return;
    const openRequestedPaper = (event: Event) => {
      const path = (event as CustomEvent<unknown>).detail;
      if (typeof path !== "string" || !isBibliographyPath(path)) return;
      const referring = activePagePathRef.current;
      if (referring && !isBibliographyPath(referring)) {
        setPaperReturnPath(referring);
        rememberPaperReturnScroll(referring);
      }
      void openPage(path);
    };
    window.addEventListener("paper-open-request", openRequestedPaper);
    return () => window.removeEventListener("paper-open-request", openRequestedPaper);
  }, [openPage, paperInline, rememberPaperReturnScroll]);

  // SN-205: host handler for a mini-app's `smartNotesApp.openPage(pagePath)`.
  // Only a canonical, existing vault-relative page is accepted; navigation reuses
  // the ordinary page-selection leave/save flow (`openPage`). External/absolute/
  // traversing/oversized/missing targets fail safely with an app-visible error.
  const findExistingPagePath = React.useCallback((candidate: string): string | null => {
    for (const notebook of treeRef.current) {
      if (notebook.pages.some((page) => page.path === candidate)) return candidate;
      for (const section of notebook.sections) {
        if (section.pages.some((page) => page.path === candidate)) return candidate;
      }
    }
    return null;
  }, []);

  const handleAppOpenPage = React.useCallback(
    async (pagePath: string): Promise<{ ok: boolean; error?: string }> => {
      const normalized = normalizeVaultRelativePagePath(pagePath);
      if (!normalized) {
        return { ok: false, error: "That is not a valid Smart Notes page path." };
      }
      try {
        let canonical =
          findExistingPagePath(pagePath) ?? findExistingPagePath(normalized);
        let currentTree = treeRef.current;
        if (!canonical) {
          const closedPath = [...closedNotebooksRef.current].find((path) => normalized.startsWith(`${path}/`));
          if (closedPath) {
            const payload = await fetchVaultTree({ notebookPath: closedPath, skipCache: true });
            const opened = payload.tree.find((notebook) => notebook.path === closedPath);
            if (opened) {
              currentTree = mergeScopedNotebook(currentTree, opened);
              treeRef.current = currentTree;
              setTree(currentTree);
              canonical = opened.pages.some((page) => page.path === normalized) ||
                opened.sections.some((section) => section.pages.some((page) => page.path === normalized))
                ? normalized : null;
            }
          }
        }
        if (!canonical) {
          return { ok: false, error: "That Smart Notes page could not be found." };
        }
        const ensureExpanded = resolveTreeExpandPathsForPage(currentTree, canonical);
        const expanded = mergeTreeExpandState(
          {
            notebooks: expandedNotebooksRef.current,
            sections: expandedSectionsRef.current,
            pages: expandedPagesRef.current,
          },
          ensureExpanded,
          collectVaultPageLookups(currentTree)
        );
        setExpandedNotebooks(expanded.notebooks);
        setExpandedSections(expanded.sections);
        setExpandedPages(expanded.pages);
        const notebookPath = ensureExpanded.notebookPath;
        if (notebookPath) {
          const closed = new Set(closedNotebooksRef.current);
          closed.delete(notebookPath);
          commitClosedNotebooks(closed);
        }
        await openPage(canonical, currentTree);
        return { ok: true };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : "That page could not be opened.",
        };
      }
    },
    [findExistingPagePath, openPage]
  );

  const selectSection = React.useCallback(
    async (sectionPath: string) => {
      const navigationRequest = ++navigationRequestRef.current;
      const leavingPagePath = activePagePathRef.current;
      const canLeave = await flushSave();
      if (!canLeave || !(await flushPageInk())) {
        return;
      }
      if (leavingPagePath) {
        await snapshotLeavingPage(leavingPagePath);
      }
      if (navigationRequest !== navigationRequestRef.current) return;
      dismissGhostVersions();

      const selection = resolveSelection(tree, { sectionPath });
      applySelection(selection);
    },
    [applySelection, dismissGhostVersions, flushPageInk, flushSave, snapshotLeavingPage, tree]
  );

  const selectNotebook = React.useCallback(
    async (notebookPath: string, sourceTree = tree, sectionOnly = false) => {
      const navigationRequest = ++navigationRequestRef.current;
      const leavingPagePath = activePagePathRef.current;
      const canLeave = await flushSave();
      if (!canLeave || !(await flushPageInk())) {
        return;
      }
      if (leavingPagePath) {
        await snapshotLeavingPage(leavingPagePath);
      }
      if (navigationRequest !== navigationRequestRef.current) return;
      dismissGhostVersions();

      const selection = resolveSelection(sourceTree, { notebookPath });
      applySelection(sectionOnly ? { ...selection, page: null } : selection);
    },
    [applySelection, dismissGhostVersions, flushPageInk, flushSave, snapshotLeavingPage, tree]
  );

  const selectNotebookRoot = React.useCallback(
    async (notebookPath: string) => {
      const navigationRequest = ++navigationRequestRef.current;
      const leavingPagePath = activePagePathRef.current;
      if (!(await flushSave()) || !(await flushPageInk())) return;
      if (leavingPagePath) await snapshotLeavingPage(leavingPagePath);
      if (navigationRequest !== navigationRequestRef.current) return;
      dismissGhostVersions();
      const notebook = tree.find((item) => item.path === notebookPath);
      if (notebook) applySelection({ notebook, section: null, page: notebook.pages[0] ?? null });
    },
    [applySelection, dismissGhostVersions, flushPageInk, flushSave, snapshotLeavingPage, tree]
  );

  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "s") {
        return;
      }

      if (!activePagePathRef.current || !draftRef.current || versionPreviewRef.current) {
        return;
      }
      if (draftRef.current.path.startsWith("deep-work-")) {
        return;
      }

      event.preventDefault();
      void (async () => {
        await flushSave();
        if (draftRef.current?.noteType === "ink" || draftRef.current?.noteType === "music") {
          try {
            await inkCanvasRef.current?.flush();
          } catch {
            // continue to snapshot last saved ink sidecar
          }
        }
        if (draftRef.current?.noteType === "spreadsheet") {
          try {
            await spreadsheetPageRef.current?.flush();
          } catch {
            // continue to snapshot the last saved workbook sidecar
          }
        }
        const pagePath = activePagePathRef.current;
        if (pagePath) {
          await snapshotPageVersion(pagePath);
        }
      })();
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [flushSave]);

  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k") {
        return;
      }

      const target = event.target instanceof HTMLElement ? event.target : null;
      if (searchOpen || target?.closest(".ProseMirror") || target?.closest('[data-testid="editor-surface"]')) {
        return;
      }

      event.preventDefault();
      setSearchQuery("");
      setServerSearchResults([]);
      setServerSearchState("idle");
      setSearchOpen(true);
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [searchOpen]);

  React.useEffect(() => {
    const handlePageHide = () => {
      const pagePath = activePagePathRef.current;
      if (!pagePath) {
        return;
      }
      void flushSave().then(() => snapshotLeavingPage(pagePath));
    };

    window.addEventListener("pagehide", handlePageHide);
    return () => window.removeEventListener("pagehide", handlePageHide);
  }, [flushSave, snapshotLeavingPage]);

  // SN-85 reviewer fix: register the text-draft flush as a reload guard so
  // that triggerForceReload() (update banner + Settings → Reload app) attempts
  // to save any in-memory edits before the hard page reload.  If the flush
  // throws (e.g. offline), the caller will prompt the user to confirm.
  React.useEffect(() => {
    const drain = async (): Promise<void> => {
      const saved = await flushSaveRef.current();
      if (!saved) {
        throw new Error("Could not save changes — please check your connection.");
      }
    };
    return registerReloadDrain(drain);
  }, []);

  React.useEffect(() => () => clearGhostDismissTimers(), [clearGhostDismissTimers]);

  const closeNotebook = React.useCallback(
    (notebookPath: string) => {
      const closed = new Set([...closedNotebooksRef.current, notebookPath]);
      commitClosedNotebooks(closed);
      setTree((current) => releaseNotebook(current, notebookPath));
      if (activeNotebookPathRef.current === notebookPath) {
        setActiveNotebookPath(null);
        setActiveSectionPath(null);
        setActivePagePath(null);
        setDraft(null);
      }
    },
    []
  );

  const openNotebook = React.useCallback(
    async (notebookPath: string) => {
      const toastId = toast.loading("Opening notebook…");
      try {
        const payload = await fetchVaultTree({ notebookPath, skipCache: true });
        const opened = payload.tree.find((notebook) => notebook.path === notebookPath);
        if (!opened) throw new Error("Notebook not found.");
        const nextTree = mergeScopedNotebook(treeRef.current, opened);
        treeRef.current = nextTree;
        setTree(nextTree);
        const closed = new Set(closedNotebooksRef.current);
        closed.delete(notebookPath);
        commitClosedNotebooks(closed);
        await selectNotebook(notebookPath, nextTree, true);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Could not open notebook.");
      } finally {
        toast.dismiss(toastId);
      }
      setExpandedNotebooks((prev) => new Set([...prev, notebookPath]));
    },
    [selectNotebook]
  );

  const handleSidebarToggleNotebook = React.useCallback((path: string) => {
    setExpandedNotebooks((currentSet) => toggleSetValue(currentSet, path));
  }, []);

  // SN-392: the rail no longer force-expands the active notebook (that made its chevron a no-op),
  // so reveal a notebook's sections when it becomes active or the tree finishes loading.
  React.useEffect(() => {
    if (!activeNotebookPath || isLoadingTree) return;
    setExpandedNotebooks((current) => (current.has(activeNotebookPath) ? current : new Set([...current, activeNotebookPath])));
  }, [activeNotebookPath, isLoadingTree]);

  const handleTogglePinnedNotebook = React.useCallback((path: string) => {
    setPinnedNotebooks((current) => toggleSetValue(current, path));
  }, []);

  const handleTogglePinnedPage = React.useCallback((path: string) => {
    setPinnedPages((current) => toggleSetValue(current, path));
  }, []);

  const handleReorderNotebooks = React.useCallback((sourcePath: string, targetPath: string) => {
    setNotebookOrder((current) =>
      reorderNotebookPaths(current, treeRef.current.map((notebook) => notebook.path), sourcePath, targetPath)
    );
  }, []);

  const handleCreateNotebookGroup = React.useCallback((name: string) => {
    setNotebookGroups((current) => [
      ...current,
      { id: safeRandomUUID(), name, notebookPaths: [], collapsed: false },
    ]);
  }, []);

  const handleRenameNotebookGroup = React.useCallback((id: string, name: string) => {
    setNotebookGroups((current) => current.map((group) => group.id === id ? { ...group, name } : group));
  }, []);

  const handleDeleteNotebookGroup = React.useCallback((id: string) => {
    setNotebookGroups((current) => current.filter((group) => group.id !== id));
  }, []);

  const handleToggleNotebookGroup = React.useCallback((id: string) => {
    setNotebookGroups((current) => current.map((group) =>
      group.id === id ? { ...group, collapsed: !group.collapsed } : group
    ));
  }, []);

  const handleMoveNotebookToGroup = React.useCallback((notebookPath: string, groupId: string | null) => {
    setNotebookGroups((current) => current.map((group) => ({
      ...group,
      notebookPaths: group.id === groupId
        ? [...group.notebookPaths.filter((path) => path !== notebookPath), notebookPath]
        : group.notebookPaths.filter((path) => path !== notebookPath),
    })));
  }, []);

  const handleArchiveNotebook = React.useCallback((notebookPath: string) => {
    setArchivedNotebooks((current) => new Set([...current, notebookPath]));
    setPinnedNotebooks((current) => {
      const next = new Set(current);
      next.delete(notebookPath);
      return next;
    });
    if (activeNotebookPathRef.current === notebookPath) {
      setActiveNotebookPath(null);
      setActiveSectionPath(null);
      setActivePagePath(null);
      setDraft(null);
    }
  }, []);

  const handleUnarchiveNotebook = React.useCallback((notebookPath: string) => {
    setArchivedNotebooks((current) => {
      const next = new Set(current);
      next.delete(notebookPath);
      return next;
    });
  }, []);

  const handleSidebarToggleSection = React.useCallback((path: string) => {
    setExpandedSections((currentSet) => toggleSetValue(currentSet, path));
  }, []);

  const handleSidebarTogglePage = React.useCallback((path: string) => {
    setExpandedPages((currentSet) => toggleSetValue(currentSet, path));
  }, []);

  const handleSidebarSelectNotebook = React.useCallback((path: string) => {
    void selectNotebook(path);
  }, [selectNotebook]);

  const handleSidebarSelectRootPages = React.useCallback((path: string) => {
    void selectNotebookRoot(path);
  }, [selectNotebookRoot]);

  const handleSidebarSelectSection = React.useCallback((path: string) => {
    void selectSection(path);
  }, [selectSection]);

  const handleSidebarOpenPage = React.useCallback((pagePath: string) => {
    setPaperReturnPath(null);
    paperReturnScrollRef.current = null;
    pendingPaperReturnScrollRef.current = null;
    void openPage(pagePath);
  }, [openPage]);

  const goBackToTopic = React.useCallback((topic: string) => {
    pendingPaperReturnScrollRef.current =
      paperReturnScrollRef.current?.path === topic ? paperReturnScrollRef.current : null;
    setPaperReturnPath(null);
    void openPage(topic);
  }, [openPage]);

  // After Back to topic lands on the referring page, restore the saved editor scroll.
  React.useEffect(() => {
    const pending = pendingPaperReturnScrollRef.current;
    const top = resolvePaperReturnScroll(pending, activePagePath);
    if (top == null || !draft || draft.path !== activePagePath) return;
    pendingPaperReturnScrollRef.current = null;
    const apply = () => editorRef.current?.setScrollTop(top);
    apply();
    const raf = window.requestAnimationFrame(apply);
    const timer = window.setTimeout(apply, 50);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [activePagePath, draft]);

  const attachPaperToCurrentPage = React.useCallback((id: string): boolean => {
    const current = draftRef.current;
    const at = paperCaretRef.current;
    if (!current || isBibliographyPath(current.path) || !editorRef.current?.insertHtml(paperReferenceHtml(id), { avoidDocStart: true, at: at && at > 1 ? at : undefined })) {
      toast.error("Could not attach paper to this page.");
      return false;
    }
    paperCaretRef.current = null;
    setExpandedPages((expanded) => new Set([...expanded, current.path]));
    return true;
  }, []);

  const reloadActivePageAfterPromote = React.useCallback(async () => {
    const path = activePagePathRef.current;
    await loadTree({ pagePath: path }, { skipCache: true, draftSnapshot: currentDraftSnapshot() });
    if (!path) return;
    const page = await fetchVaultPage(path);
    updateDraft({ content: page.content, title: page.title });
    setExpandedPages((expanded) => new Set([...expanded, path]));
  }, [currentDraftSnapshot, loadTree, updateDraft]);

  const promotePdfToPaper = React.useCallback(async (input: {
    href: string;
    title: string;
    homeNotebookPath: string;
    replaceChip?: boolean;
  }) => {
    const referenceFromPath = activePagePathRef.current;
    if (!referenceFromPath || isBibliographyPath(referenceFromPath)) {
      throw new Error("Open a normal page that owns the PDF before promoting it.");
    }
    if (!(await flushInlinePapers()) || !(await flushSaveRef.current())) {
      throw new Error("Save the current notes before promoting a PDF.");
    }
    const result = await promoteVaultPdfViaApi(
      {
        href: input.href,
        title: input.title,
        homeNotebookPath: input.homeNotebookPath,
        referenceFromPath,
        replaceChip: input.replaceChip === true,
      },
      vaultWriteFetch
    );
    await reloadActivePageAfterPromote();
    toast.success(result.created ? "Paper created from PDF." : "Attached existing paper for this PDF.");
    return result;
  }, [reloadActivePageAfterPromote]);

  const createAndAttachPaper = React.useCallback(async (input: CreatePaperInput) => {
    if (!(await flushInlinePapers()) || !(await flushSaveRef.current())) throw new Error("Save the current notes before creating a paper.");
    const referenceFromPath = activePagePathRef.current ?? undefined;
    let promoted: { created: boolean } | null = null;
    const { pdfError } = await createPaperAndAttach(
      { ...input, referenceFromPath: input.pagePdfHref ? referenceFromPath : input.referenceFromPath },
      {
      create: async (paperInput) => {
        const response = await vaultWriteFetch("/api/papers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(paperInput) });
        if (!response.ok) throw new Error(await readErrorMessage(response, "Could not create paper."));
        const { page } = await response.json();
        return { id: String(page.metadata.paper_id), path: page.path as string, title: page.title as string };
      },
      attachPdf: async (paper, pdf) => {
        const form = new FormData(); form.set("file", pdf);
        const upload = await vaultWriteFetch(`/api/assets?path=${encodeURIComponent(paper.path)}`, { method: "POST", body: form });
        if (!upload.ok) throw new Error("PDF upload failed.");
        const { asset } = await upload.json();
        const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        const body = `<p><span data-file-attachment="" data-file-type="pdf" class="file-attachment-chip file-attachment-chip--pdf" contenteditable="false"><span class="file-attachment-icon" aria-hidden="true">PDF</span><span class="file-attachment-name" data-href="${escape(asset.url)}">${escape(pdf.name)}</span></span></p>`;
        const save = await vaultWriteFetch("/api/page", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: paper.path, title: paper.title, content: body }) });
        if (!save.ok) throw new Error("PDF attachment save failed.");
      },
      promotePagePdf: async (promoteInput) => {
        if (!promoteInput.referenceFromPath) throw new Error("Promoting a page PDF requires the current page path.");
        const result = await promoteVaultPdfViaApi(promoteInput, vaultWriteFetch);
        promoted = result;
        return result;
      },
      refresh: async () => {
        if (input.pagePdfHref) await reloadActivePageAfterPromote();
        else await loadTree({ pagePath: activePagePathRef.current }, { skipCache: true, draftSnapshot: currentDraftSnapshot() });
      },
      insertReference: attachPaperToCurrentPage,
    });
    if (pdfError) toast.error("Paper attached, but its PDF could not be saved. Add the PDF from the paper page.");
    // SN-366: Choose from this page gives the same feedback as the other promote entry points.
    else if (promoted) toast.success((promoted as { created: boolean }).created ? "Paper created from PDF." : "Attached existing paper for this PDF.");
  }, [attachPaperToCurrentPage, currentDraftSnapshot, loadTree, reloadActivePageAfterPromote]);

  const handleSidebarNestPage = React.useCallback(
    async (pagePath: string, parentId: string | null) => {
      await nestVaultPage(pagePath, parentId);
      await loadTree({ pagePath: activePagePathRef.current });
    },
    [loadTree]
  );

  const handleSidebarSetPageKeyNote = React.useCallback(
    async (pagePath: string, keyNote: boolean, role?: "recipe" | "notebook_instructions") => {
      try {
        if (role) {
          const response = await vaultWriteFetch("/api/page", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: role, path: pagePath, enabled: keyNote }) });
          if (!response.ok) throw new Error((await response.json()).error || "Could not update page role.");
        } else await setVaultPageKeyNote(pagePath, keyNote);
        await loadTree({ pagePath: activePagePathRef.current });
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Something went wrong. Please try again.");
      }
    },
    [loadTree]
  );

  const handleConvertPageType = React.useCallback(async (pagePath: string, noteType: "text" | "music") => {
    if (activePagePathRef.current === pagePath && !(await flushSave())) return;
    try {
      const response = await vaultWriteFetch("/api/page", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "convertType", path: pagePath, noteType }),
      });
      if (!response.ok) throw new Error(await readErrorMessage(response, "Failed to convert page."));
      await loadTree({ pagePath: activePagePathRef.current ?? pagePath }, { skipCache: true });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to convert page.");
    }
  }, [flushSave, loadTree]);

  // SN-297: rule / grid lines live in page frontmatter. Optimistic local
  // update, then flush any pending autosave before the metadata PATCH so the
  // server's read-modify-write never races an in-flight body PUT.
  const handlePageLinesChange = React.useCallback(
    async (next: PageLinesSetting) => {
      const path = activePagePathRef.current;
      const current = draftRef.current;
      if (!path || !current || current.path !== path) return;
      const previousMetadata = current.metadata;
      const applyMetadata = (metadata: Record<string, unknown> | undefined) =>
        applyPageLinesMetadata({ ...(metadata ?? {}) }, next) as PageDraft["metadata"];
      setDraft((d) => (d && d.path === path ? { ...d, metadata: applyMetadata(d.metadata) } : d));
      try {
        await flushSaveRef.current();
        const page = await setVaultPageLines(path, next);
        const stored = page.metadata?.[PAGE_LINES_METADATA_KEY];
        syncTreePage(path, (treePage) => {
          const metadata: Record<string, unknown> = { ...(treePage.metadata ?? {}) };
          if (stored === undefined) delete metadata[PAGE_LINES_METADATA_KEY];
          else metadata[PAGE_LINES_METADATA_KEY] = stored;
          return { ...treePage, metadata };
        });
      } catch (error) {
        setDraft((d) => (d && d.path === path ? { ...d, metadata: previousMetadata } : d));
        toast.error(error instanceof Error ? error.message : "Failed to update page lines.");
      }
    },
    [syncTreePage]
  );

  // SN-318: main flow column width lives in page frontmatter, same flow as page lines.
  const handleMainFlowWidthChange = React.useCallback(
    async (next: number) => {
      const path = activePagePathRef.current;
      const current = draftRef.current;
      if (!path || !current || current.path !== path) return;
      const previousMetadata = current.metadata;
      const applyMetadata = (metadata: Record<string, unknown> | undefined) =>
        applyMainFlowWidthMetadata({ ...(metadata ?? {}) }, next) as PageDraft["metadata"];
      setDraft((d) => (d && d.path === path ? { ...d, metadata: applyMetadata(d.metadata) } : d));
      try {
        await flushSaveRef.current();
        const page = await setVaultMainFlowWidth(path, next);
        const stored = page.metadata?.[MAIN_FLOW_WIDTH_METADATA_KEY];
        syncTreePage(path, (treePage) => {
          const metadata: Record<string, unknown> = { ...(treePage.metadata ?? {}) };
          if (stored === undefined) delete metadata[MAIN_FLOW_WIDTH_METADATA_KEY];
          else metadata[MAIN_FLOW_WIDTH_METADATA_KEY] = stored;
          return { ...treePage, metadata };
        });
      } catch (error) {
        setDraft((d) => (d && d.path === path ? { ...d, metadata: previousMetadata } : d));
        toast.error(error instanceof Error ? error.message : "Failed to update column width.");
      }
    },
    [syncTreePage]
  );

  const [pageOrderOverrides, setPageOrderOverrides] = React.useState<Map<string, string[]>>(new Map());

  const treeWithOverrides = React.useMemo(() => {
    if (pageOrderOverrides.size === 0) return tree;
    const sortPagesByOverride = (pages: VaultPage[], overrideIds: string[]) => {
      const orderMap = new Map(overrideIds.map((id, i) => [id, i]));
      return [...pages].sort((a, b) => {
        const ia = orderMap.has(a.path) ? orderMap.get(a.path)! : Infinity;
        const ib = orderMap.has(b.path) ? orderMap.get(b.path)! : Infinity;
        if (ia !== ib) return ia - ib;
        return a.title.localeCompare(b.title);
      });
    };
    return tree.map((notebook) => {
      const notebookOverrideIds = pageOrderOverrides.get(notebook.path);
      return {
        ...notebook,
        pages: notebookOverrideIds
          ? sortPagesByOverride(notebook.pages, notebookOverrideIds)
          : notebook.pages,
        sections: notebook.sections.map((section) => {
          const overrideIds = pageOrderOverrides.get(section.path);
          if (!overrideIds) return section;
          return { ...section, pages: sortPagesByOverride(section.pages, overrideIds) };
        }),
      };
    });
  }, [tree, pageOrderOverrides]);

  const mobileDrilledSectionName = React.useMemo(() => {
    if (!mobileDrillSectionPath) return NOTEBOOK_ROOT_PAGES_LABEL;
    for (const nb of treeWithOverrides) {
      const sec = nb.sections.find((s) => s.path === mobileDrillSectionPath);
      if (sec) return sec.name;
    }
    return mobileDrillSectionPath.split("/").pop() ?? "";
  }, [treeWithOverrides, mobileDrillSectionPath]);

  const handleSidebarReorderPages = React.useCallback(
    async (sectionPath: string, orderedIds: string[]) => {
      setPageOrderOverrides((prev) => new Map([...prev, [sectionPath, orderedIds]]));
      try {
        await reorderVaultSectionPages(sectionPath, orderedIds);
        await loadTree({ pagePath: activePagePathRef.current });
      } finally {
        setPageOrderOverrides((prev) => {
          const next = new Map(prev);
          next.delete(sectionPath);
          return next;
        });
      }
    },
    [loadTree]
  );

  const handleSidebarApplyPageDrop = React.useCallback(
    async (containerPath: string, pagePath: string, parentId: string | null, orderedIds: string[]) => {
      setPageOrderOverrides((prev) => new Map([...prev, [containerPath, orderedIds]]));
      try {
        const notebook = tree.find((entry) => entry.path === containerPath);
        const section = tree
          .flatMap((entry) => entry.sections)
          .find((entry) => entry.path === containerPath);
        const pages = section?.pages ?? notebook?.pages ?? [];
        const page = pages.find((entry) => entry.path === pagePath);
        const currentParent = page?.parentId ?? null;
        if (currentParent !== parentId) {
          await nestVaultPage(pagePath, parentId);
        }
        await reorderVaultSectionPages(containerPath, orderedIds);
        await loadTree({ pagePath: activePagePathRef.current });
      } finally {
        setPageOrderOverrides((prev) => {
          const next = new Map(prev);
          next.delete(containerPath);
          return next;
        });
      }
    },
    [loadTree, tree]
  );

  /** SN-320: cross-section sidebar drop → movePage (+ optional destination order). */
  const handleSidebarCrossContainerPageDrop = React.useCallback(
    async (
      sourcePath: string,
      sourceContainerPath: string,
      targetSectionPath: string,
      targetPagePath: string | null,
      dropSide: "before" | "after" | null
    ) => {
      const sourceNotebook = tree.find((entry) => entry.path === sourceContainerPath);
      const sourceSection = tree
        .flatMap((entry) => entry.sections)
        .find((entry) => entry.path === sourceContainerPath);
      const sourcePages = sourceSection?.pages ?? sourceNotebook?.pages ?? [];
      const targetSection = tree
        .flatMap((entry) => entry.sections)
        .find((entry) => entry.path === targetSectionPath);
      if (!targetSection) {
        toast.error("That section is no longer available.");
        return;
      }

      const resolved = resolveSidebarCrossContainerDrop({
        sourcePath,
        sourceContainerPath,
        targetSectionPath,
        targetPagePath,
        dropSide,
        sourcePages,
        targetPages: targetSection.pages,
      });
      if (!resolved) {
        toast.error("Cannot move page into that section (name collision or invalid drop).");
        return;
      }

      try {
        const page = await moveVaultPage({
          action: "move",
          path: sourcePath,
          sectionPath: targetSectionPath,
        });
        if (resolved.orderedIds) {
          await reorderVaultSectionPages(targetSectionPath, resolved.orderedIds);
        }
        setExpandedSections((current) => new Set([...current, targetSectionPath]));
        await loadTree({ pagePath: page.path });
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to move page.");
      }
    },
    [loadTree, tree]
  );

  const handleCreateNotebookDialog = React.useCallback(() => {
    setCreateNotebookError(null);
    setCreateNotebookDialogOpen(true);
  }, []);

  const handleCreateVaultNotebookFromDialog = React.useCallback(async (name: string) => {
    setIsDialogSubmitting(true);
    setCreateNotebookError(null);
    try {
      const notebook = await createVaultNotebook({ name });
      setCreateNotebookDialogOpen(false);
      await loadTree({
        notebookPath: notebook.path,
      });
    } catch (error) {
      setCreateNotebookError(error instanceof Error ? error.message : "Failed to create notebook.");
    } finally {
      setIsDialogSubmitting(false);
    }
  }, [loadTree]);

  const handleRemoteNotebookRegistered = React.useCallback(
    async (notebook?: PortableNotebookRecord) => {
      if (notebook) {
        const closed = new Set(closedNotebooksRef.current);
        closed.delete(notebook.path);
        commitClosedNotebooks(closed);
        setExpandedNotebooks((prev) => new Set([...prev, notebook.path]));
      }
      try {
        await loadTree(notebook ? { notebookPath: notebook.path } : undefined);
      } catch (treeError) {
        console.error("[smart-notes] failed to refresh tree after remote notebook change", treeError);
      }
    },
    [loadTree]
  );

  const handleRevealNotebook = React.useCallback(async (notebookPath: string) => {
    try {
      await revealNotebookInExplorer(notebookPath);
    } catch (revealError) {
      console.error("[smart-notes] reveal notebook failed", revealError);
    }
  }, []);

  const handleCreateSectionDialog = React.useCallback(async (notebookPath: string) => {
    if (!(await flushSave())) return;
    const names = new Set(treeRef.current.find((notebook) => notebook.path === notebookPath)?.sections.map((section) => section.name) ?? []);
    let name = "New Section";
    for (let index = 2; names.has(name); index += 1) name = `New Section ${index}`;
    try {
      const section = await createVaultSection({ notebookPath, name });
      setExpandedNotebooks((current) => new Set([...current, notebookPath]));
      // Keep the rename request pending while the refreshed row mounts.
      setInlineSectionPath(section.path);
      if (window.matchMedia("(max-width: 767px)").matches) setSidebarOpen(true);
      await loadTree({ notebookPath, sectionPath: section.path });
    } catch (error) {
      setInlineSectionPath(null);
      toast.error(error instanceof Error ? error.message : "Failed to create section.");
    }
  }, [flushSave, loadTree]);

  const handleCommitSectionName = React.useCallback(async (path: string, name: string) => {
    const currentName = treeRef.current.flatMap((notebook) => notebook.sections).find((section) => section.path === path)?.name;
    if (!name.trim() || name.trim() === currentName) { setInlineSectionPath(null); return; }
    try {
      const section = await renameVaultSection({ path, name: name.trim() });
      setInlineSectionPath(null);
      await loadTree({ notebookPath: section.notebookPath, sectionPath: section.path });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to rename section.");
    }
  }, [loadTree]);

  const handleRenameNotebookDialog = React.useCallback((path: string, name: string, isPortable?: boolean) => {
    setDialogValue(name);
    setDialogState({ kind: "renameNotebook", path, name, isPortable });
  }, []);

  const handleDeleteNotebookDialog = React.useCallback((path: string, name: string, isPortable?: boolean) => {
    setDialogState({ kind: "deleteNotebook", path, name, isPortable });
  }, []);

  const handleCreatePage = React.useCallback(async (target: CreatePageTarget, noteType?: CreatePagePayload["noteType"]) => {
    if (!(await flushSave())) return;
    try {
      const title = noteType === "jupyter" ? "Untitled notebook" : noteType === "log" ? "Untitled log" : noteType === "design" ? "Untitled design" : noteType === "spreadsheet" ? "Untitled spreadsheet" : noteType === "music" ? "Untitled music page" : "Untitled page";
      const page = await createVaultPage({ sectionPath: target.sectionPath, notebookPath: target.notebookPath, title, noteType, parentId: target.parentId ?? null });
      setExpandedNotebooks((current) => new Set([...current, page.notebookPath]));
      if (page.sectionPath) setExpandedSections((current) => new Set([...current, page.sectionPath!]));
      if (target.parentId) setExpandedPages((current) => new Set([...current, target.parentId!]));
      // The title/row can mount during loadTree, so publish the request first.
      setInlinePageTitlePath(page.path);
      if (noteType && window.matchMedia("(max-width: 767px)").matches) setSidebarOpen(true);
      await loadTree({ pagePath: page.path });
    } catch (error) {
      setInlinePageTitlePath(null);
      toast.error(error instanceof Error ? error.message : "Failed to create page.");
    }
  }, [flushSave, loadTree]);

  const handleCreatePageDialog = React.useCallback((target: CreatePageTarget) => {
    void handleCreatePage(target);
  }, [handleCreatePage]);

  const handleCreateJupyterDialog = React.useCallback((target: CreatePageTarget) => {
    void handleCreatePage(target, "jupyter");
  }, [handleCreatePage]);

  const handleCreateMusicDialog = React.useCallback((target: CreatePageTarget) => {
    void handleCreatePage(target, "music");
  }, [handleCreatePage]);

  const handleMusicDensityChange = React.useCallback(async (density: MusicDensity) => {
    const current = draftRef.current;
    if (!current || current.noteType !== "music") return;
    const pagePath = current.path;
    const previous = normalizeMusicDensity(current.metadata?.[MUSIC_DENSITY_METADATA_KEY]);
    if (previous === density) return;
    setMusicDensityPending(true);
    setDraft((page) => page?.path === pagePath ? { ...page, metadata: { ...page.metadata, [MUSIC_DENSITY_METADATA_KEY]: density } } : page);
    try {
      await flushSaveRef.current();
      const response = await vaultWriteFetch("/api/page", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "musicDensity", path: pagePath, musicDensity: density }),
      });
      if (!response.ok) throw new Error(await readErrorMessage(response, "Failed to update music density."));
      for (const sibling of filterMusicChain(allPages, current)) {
        syncTreePage(sibling.path, (page) => ({ ...page, metadata: { ...page.metadata, [MUSIC_DENSITY_METADATA_KEY]: density } }));
      }
    } catch (error) {
      setDraft((page) => page?.path === pagePath ? { ...page, metadata: { ...page.metadata, [MUSIC_DENSITY_METADATA_KEY]: previous } } : page);
      toast.error(error instanceof Error ? error.message : "Failed to update music density.");
    } finally {
      setMusicDensityPending(false);
    }
  }, [allPages, syncTreePage]);

  /** SN-417: create the next page in a song immediately after the current music page. */
  const handleCreateMusicContinuation = React.useCallback(async () => {
    const currentDraft = draftRef.current;
    if (!currentDraft || currentDraft.noteType !== "music") return;
    if (!(await flushSave())) return;

    // Find sibling music pages to determine the next page number.
    const containerPages = (() => {
      for (const nb of treeRef.current) {
        if (currentDraft.sectionPath) {
          const sec = nb.sections.find((s) => s.path === currentDraft.sectionPath);
          if (sec) return sec.pages;
        } else if (nb.path === currentDraft.notebookPath) {
          return nb.pages;
        }
      }
      return [] as typeof tree[0]["pages"];
    })();

    // Chain anchor: top-level pages are their own anchor; continuations share the anchor in parentId.
    const chainAnchor = musicChainAnchor(currentDraft);
    const musicSiblingCount = filterMusicChain(containerPages, currentDraft).length;

    // Strip any "(page N)" suffix from the base title, then append the next page number.
    const baseTitle = currentDraft.title.replace(/ \(page \d+\)$/, "");
    const newTitle = `${baseTitle} (page ${musicSiblingCount + 1})`;

    try {
      const newPage = await createVaultPage({
        sectionPath: currentDraft.sectionPath,
        notebookPath: currentDraft.notebookPath,
        title: newTitle,
        noteType: "music",
        parentId: chainAnchor,
      });

      // Reorder: insert the new page immediately after the current page in the container.
      const containerPath = currentDraft.sectionPath ?? currentDraft.notebookPath;
      if (containerPath) {
        const currentOrder = containerPages.map((p) => p.path);
        const currentIndex = currentOrder.indexOf(currentDraft.path);
        if (currentIndex !== -1) {
          const newOrder = [
            ...currentOrder.slice(0, currentIndex + 1),
            newPage.path,
            ...currentOrder.slice(currentIndex + 1),
          ];
          await reorderVaultSectionPages(containerPath, newOrder);
        }
      }

      setExpandedNotebooks((current) => new Set([...current, newPage.notebookPath]));
      if (newPage.sectionPath) setExpandedSections((current) => new Set([...current, newPage.sectionPath!]));
      if (currentDraft.parentId) setExpandedPages((current) => new Set([...current, currentDraft.parentId!]));
      await loadTree({ pagePath: newPage.path });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to add continuation page.");
    }
  }, [flushSave, loadTree]);

  const handleCreateLogDialog = React.useCallback((target: CreatePageTarget) => {
    void handleCreatePage(target, "log");
  }, [handleCreatePage]);

  const handleCreateDesignDialog = React.useCallback((target: CreatePageTarget) => {
    void handleCreatePage(target, "design");
  }, [handleCreatePage]);

  const handleCreateSpreadsheetDialog = React.useCallback((target: CreatePageTarget) => {
    void handleCreatePage(target, "spreadsheet");
  }, [handleCreatePage]);

  const handleLinkDesign = React.useCallback((initialPath?: string, replacePath?: string) => {
    const notebook =
      treeRef.current.find((entry) => entry.path === draftRef.current?.notebookPath) ??
      treeRef.current.find((entry) => entry.isPortable && entry.rootPath);
    const root = notebook?.rootPath?.trim();
    const pagePath = draftRef.current?.path;
    let browsePath = initialPath?.trim() || root || undefined;

    // When browsing from an open design page, land in that page's section folder
    // even if the caller passed the portable root.
    const normalizedBrowse = browsePath?.replace(/[\\/]+$/, "").toLowerCase();
    const normalizedRoot = root?.replace(/[\\/]+$/, "").toLowerCase();
    if (
      root &&
      pagePath &&
      notebook?.isPortable &&
      (!normalizedBrowse || normalizedBrowse === normalizedRoot)
    ) {
      const parts = pagePath.split("/").filter(Boolean);
      if (parts.length >= 3) {
        const sectionName = parts[1];
        const sep = root.includes("\\") ? "\\" : "/";
        browsePath = `${root.replace(/[\\/]+$/, "")}${sep}${sectionName}`;
      }
    }

    setLinkDesignDialog({
      open: true,
      mode: "link",
      initialPath: browsePath,
      replacePath,
    });
  }, []);

  const handleRelinkDesign = React.useCallback(() => {
    const current = draftRef.current;
    if (!current?.designLinked) {
      return;
    }
    const portableRoot =
      treeRef.current.find((notebook) => notebook.path === current.notebookPath)?.rootPath ??
      current.resolvedDiskPath ??
      undefined;
    setLinkDesignDialog({
      open: true,
      mode: "relink",
      initialPath: portableRoot,
      replacePath: undefined,
    });
  }, []);

  const handleConfirmLinkDesignSource = React.useCallback(
    async (absolutePath: string) => {
      if (linkDesignDialog.mode === "relink") {
        const current = draftRef.current;
        if (!current?.designLinked) {
          throw new Error("Only linked design pages can be relinked.");
        }
        const result = await relinkDesignPageApi(current.path, absolutePath);
        const page = result.page as ApiPageDocument;
        await loadTree({ pagePath: page.path }, { skipCache: true });
        setDesignReloadNonce((value) => value + 1);
        return;
      }

      const result = await linkDesignPageApi(
        absolutePath,
        undefined,
        linkDesignDialog.replacePath
      );
      const page = result.page as ApiPageDocument;
      await loadTree({ pagePath: page.path }, { skipCache: true });
    },
    [linkDesignDialog.mode, linkDesignDialog.replacePath, loadTree]
  );

  const handleRevealDesignSource = React.useCallback(async () => {
    const current = draftRef.current;
    if (!current) return;
    try {
      await revealPageInExplorer(current.path);
    } catch (error) {
      console.error("[smart-notes] reveal design source failed", error);
      window.alert(error instanceof Error ? error.message : "Failed to reveal design source.");
    }
  }, []);

  const handleDirectCreatePage = React.useCallback(async (target: CreatePageTarget) => {
    await handleCreatePage(target);
  }, [handleCreatePage]);

  const handleCommitPageTitle = React.useCallback(async (path: string, title: string) => {
    const current = draftRef.current;
    if (!current || current.path !== path) return;
    setInlinePageTitlePath(null);
    if (!title.trim() || title.trim() === current.title) return;
    updateDraft({ title: title.trim(), content: stripLegacyPageTitle(current.content, current.title) });
    if (!(await flushSave())) return;
    try {
      const page = await renameVaultPage({ path: current.path, title: title.trim() });
      await loadTree({ pagePath: page.path });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to rename page.");
    }
  }, [flushSave, loadTree, updateDraft]);

  const openDocxImportPicker = React.useCallback((sectionPath: string) => {
    setDocxImportTargetSectionPath(sectionPath);
    docxImportInputRef.current?.click();
  }, []);

  const openPagePackageImportPicker = React.useCallback((sectionPath: string) => {
    setPagePackageImportTargetSectionPath(sectionPath);
    pagePackageImportInputRef.current?.click();
  }, []);

  const handleRenameSectionDialog = React.useCallback((path: string, name: string, notebookPath: string) => {
    setDialogValue(name);
    setDialogState({ kind: "renameSection", path, name, notebookPath });
  }, []);

  const handleDeleteSectionDialog = React.useCallback((path: string, name: string) => {
    setDialogState({ kind: "deleteSection", path, name });
  }, []);

  const handleRenamePageDialog = React.useCallback((path: string, title: string) => {
    setDialogValue(title);
    setDialogState({ kind: "renamePage", path, title });
  }, []);

  const handleMovePageDialog = React.useCallback((path: string, title: string, currentSectionPath: string) => {
    setDialogSelectValue(currentSectionPath);
    setDialogState({ kind: "movePage", path, title, currentSectionPath });
  }, []);

  const handleDeletePageDialog = React.useCallback((path: string, title: string) => {
    setDialogState({ kind: "deletePage", path, title });
  }, []);

  const handleSidebarTogglePageVersions = React.useCallback((pagePath: string) => {
    void handleTogglePageVersions(pagePath);
  }, [handleTogglePageVersions]);

  const handleSidebarPreviewGhostVersion = React.useCallback((parentPagePath: string, versionId: string, versionTs: string) => {
    void handlePreviewGhostVersion(parentPagePath, versionId, versionTs);
  }, [handlePreviewGhostVersion]);

  const handleSidebarRestoreGhostVersion = React.useCallback((parentPagePath: string, versionId: string) => {
    void handleRestoreGhostVersion(parentPagePath, versionId);
  }, [handleRestoreGhostVersion]);

  const collapseTreeSidebar = React.useCallback(() => {
    setTreeCollapsed(true);
  }, [setTreeCollapsed]);

  // Ensure the active notebook is always treated as expanded in the page-tree pane,
  // regardless of whether the user has toggled it in the unified mobile sidebar.
  const pageTreeExpandedNotebooks = React.useMemo(() => {
    if (!activeNotebookPath || expandedNotebooks.has(activeNotebookPath)) return expandedNotebooks;
    const next = new Set(expandedNotebooks);
    next.add(activeNotebookPath);
    return next;
  }, [expandedNotebooks, activeNotebookPath]);

  const reloadPendingPage = React.useCallback(async (pendingReload: PendingPageReload, currentDraft: PageDraft) => {
    setIsReloading(true);
    try {
      if (currentDraft.noteType === "log") {
        // Log form scripts live in sidecars; remount to fetch the updated Form contract.
        pendingPageReloadRef.current = null;
        setPendingPageReload((pending) => (pending?.page.path === currentDraft.path ? null : pending));
        setReloadSafetyMessage(null);
        setLogReloadNonce((nonce) => nonce + 1);
        return;
      }
      if (currentDraft.noteType === "spreadsheet") {
        spreadsheetPageRef.current?.discardPendingChanges();
        pendingPageReloadRef.current = null;
        setPendingPageReload((pending) => (pending?.page.path === currentDraft.path ? null : pending));
        setReloadSafetyMessage(null);
        setSpreadsheetReloadNonce((nonce) => nonce + 1);
        return;
      }
      const latestPage = await fetchVaultPage(currentDraft.path).catch(() => pendingReload.page);
      replaceTreePage(currentDraft.path, latestPage);
      hydrateDraft(latestPage);
      if (currentDraft.noteType === "design") {
        // The design view seeds its raw-HTML body from props once per mount, so a
        // same-path content reload must remount it to show the companion's edits.
        setDesignReloadNonce((nonce) => nonce + 1);
        designRemoteWriteFenceRef.current = false;
        queuedSaveRef.current = false;
      }
    } finally {
      setIsReloading(false);
    }
  }, [hydrateDraft, replaceTreePage]);

  const handleReload = React.useCallback(async () => {
    const pendingReload = pendingPageReloadRef.current;
    const currentDraft = draftRef.current;
    if (currentDraft?.noteType === "app") {
      setAppReloadRequestNonce((nonce) => nonce + 1);
      return;
    }
    if (pendingReload && currentDraft && pendingReload.page.path === currentDraft.path) {
      if (
        shouldBlockPendingPageReload({
          draft: currentDraft,
          pendingPath: pendingReload.page.path,
          lastSavedSnapshot: lastSavedSnapshotRef.current,
          hasUnsavedSurfaceChanges:
            currentDraft.noteType === "spreadsheet" &&
            (spreadsheetPageRef.current?.hasPendingChanges() ?? false),
        })
      ) {
        setReloadSafetyMessage("Reload paused: confirm before discarding local unsaved edits.");
        setDialogState({
          kind: "confirmRemoteReload",
          path: currentDraft.path,
          title: currentDraft.title,
        });
        return;
      }

      await reloadPendingPage(pendingReload, currentDraft);
      return;
    }

    const canLeave = await flushSave();
    if (!canLeave) {
      return;
    }

    setIsReloading(true);
    try {
      await loadTree();
      if (currentDraft?.noteType === "jupyter") reloadActiveJupyterFrame();
      setPendingVaultReload(null);
    } finally {
      setIsReloading(false);
    }
  }, [flushSave, loadTree, reloadActiveJupyterFrame, reloadPendingPage]);

  // SN-85: re-fetch the current note's latest saved content and rehydrate the
  // editor in place — no Next.js app reload, independent of the SW update flow.
  // Local edits are flushed first so a refresh never silently discards unsaved work.
  const handleRefreshNote = React.useCallback(async () => {
    const currentDraft = draftRef.current;
    if (!currentDraft || isRefreshingNote) {
      return;
    }

    setIsRefreshingNote(true);
    try {
      if (currentDraft.noteType === "app") {
        setAppReloadRequestNonce((nonce) => nonce + 1);
        return;
      }
      if (currentDraft.noteType === "ink" || currentDraft.noteType === "music") {
        // Ink scenes are owned by the canvas; remount re-fetches the sidecar.
        const saved = await flushSave();
        if (!saved) {
          return;
        }
        setInkReloadNonce((nonce) => nonce + 1);
        return;
      }

      if (currentDraft.noteType === "spreadsheet") {
        await spreadsheetPageRef.current?.flush();
        setSpreadsheetReloadNonce((nonce) => nonce + 1);
        return;
      }

      if (currentDraft.noteType === "jupyter") {
        // Jupyter owns notebook rendering; remount the embedded frame to re-read notebook.ipynb.
        const saved = await flushSave();
        if (!saved) {
          return;
        }
        reloadActiveJupyterFrame();
        return;
      }

      if (currentDraft.noteType === "design") {
        // Design view seeds body once per mount. Flush only when the owner has
        // local Source edits; otherwise prefer disk so companion/external writes
        // are not overwritten, then remount so Preview shows the fresh artifact.
        if (hasUnsavedLocalDraftChanges(currentDraft, lastSavedSnapshotRef.current)) {
          const saved = await flushSave();
          if (!saved) {
            return;
          }
        }
        const latestPage = await fetchVaultPage(currentDraft.path);
        replaceTreePage(currentDraft.path, latestPage);
        hydrateDraft(latestPage);
        setDesignReloadNonce((nonce) => nonce + 1);
        designRemoteWriteFenceRef.current = false;
        queuedSaveRef.current = false;
        return;
      }

      const saved = await flushSave();
      if (!saved) {
        return;
      }

      const latestPage = await fetchVaultPage(currentDraft.path);
      replaceTreePage(currentDraft.path, latestPage);
      hydrateDraft(latestPage);
      editorRef.current?.swapContent(latestPage.content);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Failed to refresh note.");
    } finally {
      setIsRefreshingNote(false);
    }
  }, [flushSave, hydrateDraft, isRefreshingNote, reloadActiveJupyterFrame, replaceTreePage]);

  const closeDialog = React.useCallback(() => {
    setDialogState(null);
    setDialogValue("");
    setDialogSelectValue("");
  }, []);

  const handleDialogSubmit = React.useCallback(async () => {
    if (!dialogState) {
      return;
    }

    const canLeave =
      dialogState.kind === "createSection" ||
      dialogState.kind === "createPage" ||
      dialogState.kind === "renamePage" ||
      dialogState.kind === "movePage" ||
      dialogState.kind === "deletePage" ||
      dialogState.kind === "renameNotebook" ||
      dialogState.kind === "renameSection" ||
      dialogState.kind === "deleteNotebook" ||
      dialogState.kind === "deleteSection"
        ? await flushSave()
        : true;

    if (!canLeave) {
      return;
    }

    setIsDialogSubmitting(true);
    try {
      switch (dialogState.kind) {
        case "confirmRemoteReload": {
          const pendingReload = pendingPageReloadRef.current;
          const currentDraft = draftRef.current;
          if (pendingReload && currentDraft && pendingReload.page.path === currentDraft.path) {
            closeDialog();
            await reloadPendingPage(pendingReload, currentDraft);
          } else {
            closeDialog();
          }
          break;
        }
        case "renameNotebook": {
          const notebook = await renameVaultNotebook({
            path: dialogState.path,
            name: dialogValue,
          });
          closeDialog();
          await loadTree(remapSelectionAfterRename({
            notebook: activeNotebookPathRef.current,
            section: activeSectionPathRef.current,
            page: activePagePathRef.current,
            previousPath: notebook.previousPath ?? dialogState.path,
            nextPath: notebook.path,
          }));
          break;
        }
        case "deleteNotebook": {
          await deleteVaultNotebook(dialogState.path);
          closeDialog();
          await loadTree();
          break;
        }
        case "createSection": {
          const section = await createVaultSection({
            notebookPath: dialogState.notebookPath,
            name: dialogValue,
          });
          closeDialog();
          await loadTree({
            notebookPath: section.notebookPath,
            sectionPath: section.path,
          });
          break;
        }
        case "renameSection": {
          const section = await renameVaultSection({
            path: dialogState.path,
            name: dialogValue,
          });
          closeDialog();
          await loadTree(remapSelectionAfterRename({
            notebook: activeNotebookPathRef.current,
            section: activeSectionPathRef.current,
            page: activePagePathRef.current,
            previousPath: section.previousPath ?? dialogState.path,
            nextPath: section.path,
          }));
          break;
        }
        case "deleteSection": {
          await deleteVaultSection(dialogState.path);
          closeDialog();
          await loadTree();
          break;
        }
        case "createPage": {
          const page = await createVaultPage({
            sectionPath: dialogState.sectionPath,
            notebookPath: dialogState.notebookPath,
            title: dialogValue,
            noteType: dialogState.noteType,
            parentId: dialogState.parentId ?? null,
          });
          closeDialog();
          const vaultPage = apiDocumentToVaultPage(page);
          setTree((currentTree) => appendPageToTree(currentTree, page, vaultPage));
          setExpandedNotebooks((current) => new Set([...current, page.notebookPath]));
          if (page.sectionPath) {
            setExpandedSections((current) => new Set([...current, page.sectionPath!]));
          }
          const parentId = dialogState.parentId;
          if (parentId) {
            setExpandedPages((current) => new Set([...current, parentId]));
          }
          applySelection(selectionFromApiPage(tree, page));
          break;
        }
        case "renamePage": {
          const page = await renameVaultPage({
            path: dialogState.path,
            title: dialogValue,
          });
          closeDialog();
          await loadTree({ pagePath: page.path });
          break;
        }
        case "movePage": {
          const page = await moveVaultPage({
            action: "move",
            path: dialogState.path,
            sectionPath: dialogSelectValue,
          });
          closeDialog();
          await loadTree({ pagePath: page.path });
          break;
        }
        case "deletePage": {
          const fallbackPath = nextPagePathAfterDelete(tree, dialogState.path);
          await deleteVaultPage(dialogState.path);
          closeDialog();
          await loadTree({ pagePath: fallbackPath });
          break;
        }
      }
    } catch (error) {
      // Surface the failure instead of silently swallowing the rejection —
      // the dialog stays open so the user can retry or cancel.
      toast.error(error instanceof Error ? error.message : "Something went wrong. Please try again.");
    } finally {
      setIsDialogSubmitting(false);
    }
  }, [applySelection, closeDialog, dialogState, dialogSelectValue, dialogValue, flushSave, loadTree, reloadPendingPage, tree]);

  const openCaptureDialog = React.useCallback(() => {
    setCaptureDialog((current) => current.captureId
      ? { ...current, open: true }
      : {
          open: true,
          captureId: crypto.randomUUID(),
          destination: "inbox",
          title: "Quick Capture",
          content: "",
          notebookPath: activeSelection.notebook?.path ?? tree[0]?.path ?? "",
          sectionPath: activeSelection.section?.path ?? tree[0]?.sections[0]?.path ?? "",
          isSubmitting: false,
          error: null,
          savedPagePath: null,
        });
  }, [activeSelection.notebook?.path, activeSelection.section?.path, tree]);

  const openSearchModal = React.useCallback(() => {
    setSearchQuery("");
    setServerSearchResults([]);
    setServerSearchState("idle");
    setSearchOpen(true);
  }, []);

  const handleSearchOpenChange = React.useCallback((nextOpen: boolean) => {
    setSearchOpen(nextOpen);
    if (!nextOpen) {
      setSearchQuery("");
      setServerSearchResults([]);
      setServerSearchState("idle");
    }
  }, []);

  const handleSearchResultSelect = React.useCallback(
    (result: SearchResult) => {
      setSearchOpen(false);
      setSearchQuery("");
      setServerSearchResults([]);
      setServerSearchState("idle");
      void openPage(result.path);
    },
    [openPage]
  );

  const handleCaptureSubmit = React.useCallback(async () => {
    if (!captureDialog.content.trim() || !captureDialog.captureId || captureDialog.isSubmitting) {
      return;
    }

    setCaptureDialog((current) => ({ ...current, isSubmitting: true, error: null }));
    let page: ApiPageDocument;
    try {
      page = await captureVaultPage({
        captureId: captureDialog.captureId,
        destination: captureDialog.destination,
        title: captureDialog.title,
        content: captureDialog.content,
        notebookPath: captureDialog.destination === "inbox" ? captureDialog.notebookPath || undefined : undefined,
        sectionPath: captureDialog.destination === "page" ? captureDialog.sectionPath || undefined : undefined,
      });
    } catch (error) {
      setCaptureDialog((current) => ({
        ...current,
        isSubmitting: false,
        error: `Could not save this capture: ${error instanceof Error ? error.message : "Unknown error"}. Check the destination and retry.`,
      }));
      return;
    }

    clearQuickCaptureDraft(window.localStorage);
    setCaptureDialog((current) => ({ ...current, captureId: null, content: "", isSubmitting: false, error: null, savedPagePath: page.path }));
    void fetchVaultTree({ skipCache: true, closedNotebookPaths: closedNotebooksRef.current })
      .then((payload) => {
        setTree(payload.tree);
        setVaultRoot(payload.root);
      })
      .catch(() => undefined);
  }, [captureDialog]);

  const handleOpenSavedCapture = React.useCallback(async () => {
    if (!captureDialog.savedPagePath || captureDialog.isSubmitting) return;
    setCaptureDialog((current) => ({ ...current, isSubmitting: true, error: null }));
    const canLeave = await flushSave();
    if (!canLeave) {
      setCaptureDialog((current) => ({ ...current, isSubmitting: false, error: "Saved, but the current page could not finish saving. Retry Open when it is safe to leave." }));
      return;
    }
    try {
      await loadTree({ pagePath: captureDialog.savedPagePath });
      setSidebarOpen(false);
      setCaptureDialog((current) => ({ ...current, open: false, savedPagePath: null, isSubmitting: false, error: null }));
    } catch {
      setCaptureDialog((current) => ({ ...current, isSubmitting: false, error: "Saved, but could not open the page. Retry Open or find it in the destination." }));
    }
  }, [captureDialog.isSubmitting, captureDialog.savedPagePath, flushSave, loadTree]);

  const handleAiSubmit = React.useCallback(async (
    composerPrompt: string,
    attachments: AiComposerAttachment[] = [],
    options: AiSubmitOptions = {}
  ): Promise<boolean> => {
    // SN-429: Send time for the chat trace, captured before any await.
    const sendStartedAt = Date.now();
    const origin = options.origin ?? "app";
    const retryOf = options.retryOf ?? null;
    if (origin === "composer" && !retryOf && !options.fromQueue) {
      // SN-287: the composer handed its draft + attachments to this send; the
      // stored snapshot no longer owns them (and must not revoke their URLs).
      aiComposerSnapshotRef.current = { draft: "", attachments: [] };
    }
    const textAttachments = attachments.filter(
      (attachment): attachment is Extract<AiComposerAttachment, { kind: "text" | "markdown" | "html" }> =>
        attachment.kind === "text" || attachment.kind === "markdown" || attachment.kind === "html"
    );
    const imageAttachments = attachments.filter(
      (attachment): attachment is Extract<AiComposerAttachment, { kind: "image" }> =>
        attachment.kind === "image"
    );
    const pdfAttachments = attachments.filter(
      (attachment): attachment is Extract<AiComposerAttachment, { kind: "pdf" }> =>
        attachment.kind === "pdf"
    );
    const prompt = buildMessageWithDocumentAttachments(composerPrompt, textAttachments);

    const hasUploadedAttachment = imageAttachments.length > 0 || pdfAttachments.length > 0;

    if (!prompt.trim() && !hasUploadedAttachment) {
      return false;
    }

    const submitScopeKey = options.queuedThread?.scopeKey ?? companionScopeKeyRef.current;
    const submitPath = options.queuedThread?.path ?? (companionStorePathRef.current || draft?.path || "");
    const submitThreadKey = `${submitPath}::${submitScopeKey}`;
    const queueState = companionQueuesRef.current.get(submitThreadKey);
    const busyOnSubmitThread = isCompanionTurnBusyOnThread(
      activeTurnIdRef.current,
      activeTurnContextRef.current,
      { storePath: submitPath, scopeKey: submitScopeKey }
    ) || Boolean(queueState.activeTurnId || queueState.dispatching && !options.fromQueue);
    if (!options.fromQueue && !retryOf && (busyOnSubmitThread || queueState.paused || queueState.waiting.length > 0)) {
      const queuedThread = { path: submitPath, scopeKey: submitScopeKey,
        computerAccess: computerAccessThreadsRef.current.has(submitThreadKey) };
      const request: QueuedAiRequest = {
        id: safeRandomUUID(), threadKey: submitThreadKey,
        text: options.queueText ?? (origin === "inline" ? inlineAiVisiblePrompt(composerPrompt) : composerPrompt),
        source: options.queueSource ?? (origin === "composer" ? "Sidebar" : origin === "app" ? "App" : "Selection"),
        mode: options.queueMode ?? (origin === "inline" ? "Slow" : ""), attachments,
        run: () => handleAiSubmit(composerPrompt, attachments, { ...options, fromQueue: true, queuedThread,
          queueItemId: request.id, retryOf: request.retryOf }),
      };
      if (!companionQueuesRef.current.enqueue(request)) {
        if (origin === "composer") {
          aiComposerSnapshotRef.current = { draft: composerPrompt, attachments };
          setAiComposerInjectKey(value => value + 1);
        }
        return false;
      }
      refreshCompanionQueueRef.current();
      options.relayObserver?.onQueued?.();
      if (!busyOnSubmitThread) queueMicrotask(() => pumpCompanionQueueRef.current(submitThreadKey));
      return true;
    }
    // SN-287: a retry may only reuse its turn identity on the thread it failed on.
    const retryIdentity = retryOf && retryOf.threadKey === submitThreadKey && retryOf.turnId
      ? retryOf
      : null;
    const retainFailedSend = (error: string, turnIdentity: {
      turnId: string | null;
      userMessageId: string | null;
      assistantMessageId: string | null;
    }) => {
      if (origin !== "composer") {
        return;
      }
      setAiFailedSend({
        id: turnIdentity.turnId ?? `failed-${Date.now()}`,
        prompt: composerPrompt,
        attachments,
        error,
        threadKey: submitThreadKey,
        ...turnIdentity,
      }, { revoke: true });
    };

    if (
      !draft ||
      !deepWorkReadyToSend ||
      busyOnSubmitThread
    ) {
      options.relayObserver?.onError(busyOnSubmitThread
        ? "Smart Notes AI is still working on the previous reply."
        : "Smart Notes AI is not available for this page.");
      // Nothing reached the server: keep the draft so it is never silently lost.
      retainFailedSend(
        busyOnSubmitThread
          ? "Smart Notes AI is still working on the previous reply."
          : "Smart Notes AI is not available for this page.",
        retryIdentity ?? { turnId: null, userMessageId: null, assistantMessageId: null }
      );
      return false;
    }

    const submitVisible = companionStorePathRef.current === submitPath && companionScopeKeyRef.current === submitScopeKey;
    let submitMessages = aiMessagesBindingKeyRef.current === submitThreadKey ? aiMessagesRef.current : null;
    if (!submitMessages) {
      try {
        const sidecar = await fetchCompanionSessions(submitPath);
        submitMessages = fromStoredCompanionMessages(getCompanionScopeSession(sidecar, submitScopeKey)?.messages ?? []);
      } catch {
        options.relayObserver?.onError("The Companion thread could not be loaded. The queued question is still waiting.");
        return false;
      }
    }

    const resumeTurnId = workspaceCapability
      ? submitMessages.filter((message) => message.id !== retryIdentity?.userMessageId && message.id !== retryIdentity?.assistantMessageId).at(-1)?.resumeTurnId
      : undefined;
    if (workspaceCapability) persistWorkspaceAiScope(workspaceCapability, aiScope);
    const userMessageId = retryIdentity?.userMessageId ?? `user-${Date.now()}`;
    const assistantMessageId = retryIdentity?.assistantMessageId ?? `assistant-${Date.now()}`;
    let pageContext = paperShellPath ? "" : buildAiPageContext({
      scope: aiScope,
      pageContent: draft.content,
      sectionMarkdown: aiSectionMarkdown,
      pageTreeMarkdown: aiPageTreeContext,
      parentContextMarkdown: aiParentContextMarkdown,
      noteType: draft.noteType,
    });
    const activeNotebook = treeRef.current.find((notebook) => notebook.path === draft.notebookPath);
    const portableRoot = activeNotebook?.rootPath?.trim() || "";
    let resolvedDiskPath = draft.resolvedDiskPath?.trim() || "";
    if (!resolvedDiskPath && portableRoot && draft.path.startsWith(`${activeNotebook?.path}/`)) {
      const remainder = draft.path.slice((activeNotebook?.path.length ?? 0) + 1);
      resolvedDiskPath = `${portableRoot.replace(/[\\/]+$/, "")}/${remainder}`;
    } else if (!resolvedDiskPath && portableRoot && draft.path === activeNotebook?.path) {
      resolvedDiskPath = portableRoot;
    }
    const turnJupyterFocus = jupyterFocusForPage(activeJupyterFocus, draft.path, draft.noteType);
    let operatingContext = buildSmartNotesOperatingContext({
      title: paperShellPath
        ? treeRef.current.find((notebook) => notebook.path === BIBLIOGRAPHY_PATH)?.pages.find((page) => page.path === paperShellPath)?.title ?? draft.title
        : draft.title,
      path: paperShellPath ?? draft.path,
      noteType: draft.noteType,
      vaultRoot,
      resolvedDiskPath: resolvedDiskPath || null,
      portableNotebookRootPath: portableRoot || null,
      // The remote/PWA origin is browser metadata only. The chat server adds the
      // host-local apiBaseUrl from its actual bound port before launching a provider.
      browserOrigin: typeof window !== "undefined" ? window.location.origin : null,
      notebookName: draft.notebookName,
      notebookPath: draft.notebookPath,
      sectionName: draft.sectionName,
      sectionPath: draft.sectionPath,
      scopeLabel: paperShellPath ? "Paper" : aiScopeLabel,
      designLinked: Boolean(draft.designLinked),
      sourceMissing: Boolean(draft.sourceMissing),
      activePdfHref: pdfReaderOpen ? pdfReader?.href : undefined,
      activePdfFileName: pdfReaderOpen ? pdfReader?.fileName : undefined,
      activePdfPage: pdfReaderOpen ? pdfReader?.page : undefined,
      activePdfPageCount: pdfReaderOpen ? pdfReader?.pageCount : undefined,
      activeJupyterFocus: turnJupyterFocus,
      userRequest: prompt,
      // SN-262: only bind the companion to the disk workspace while the Deep Work
      // draft is actually open. On an explicitly selected vault page the turn
      // must operate on that note, not on a lingering disk root.
      projectWorkspace: activeProjectWorkspace ? {
        ...activeProjectWorkspace,
        requestedAccess: workspaceSession?.accessMode ?? activeProjectWorkspace.requestedAccess,
        capability: workspaceSession?.capability,
        notebookSessionReady: workspaceSession?.status === "ready",
        returnUrl: workspaceSession?.returnUrl,
        executionContext: workspaceSession?.executionContext,
        // SN-404: only a server-verified page binding for the open page.
        hostPage: workspaceSession?.hostPagePath && workspaceSession.hostPagePath === draft.path
          ? { path: draft.path, title: draft.title }
          : null,
      } : null,
    });
    const history = submitMessages
      // SN-287: a retried attempt's own (failed) messages are not history.
      .filter((message) => message.id !== userMessageId && message.id !== assistantMessageId)
      .filter((message) => message.role === "user" || message.role === "assistant")
      .map((message) => ({
        role: message.role,
        content: message.content,
      }))
      .filter((message) => message.content.trim().length > 0);

    activeAssistantMessageIdRef.current = assistantMessageId;
    // SN-132: fresh turn — reset the resume cursor and record which page+scope it
    // belongs to for durable pointer persistence and cleanup.
    activeTurnLastSeqRef.current = -1;
    // SN-202: bind the turn to the resolved STORE identity, not the raw page, so
    // its durable pointer is filed under the shared thread and reattach discovery
    // finds it from any page under the subtree (and across navigation/teardown).
    const submitGeneration = aiSubmitGenerationRef.current + 1;
    aiSubmitGenerationRef.current = submitGeneration;
    const turnId = retryIdentity?.turnId ?? safeRandomUUID();
    queueTurnMetaRef.current.set(turnId, { path: submitPath, scopeKey: submitScopeKey, assistantMessageId,
      workspaceCapability: workspaceCapability ?? undefined });
    if (options.relayObserver) inlineRelayRef.current = createInlineAiRelayMirror(turnId, options.relayObserver);
    const pointer: CompanionActiveTurn = {
      turnId,
      assistantMessageId,
      lastSeq: -1,
      startedAt: Date.now(),
    };
    const snapshot: AiSidebarMessage[] = [
      ...submitMessages.filter(
        (message) => message.id !== userMessageId && message.id !== assistantMessageId
      ),
      { id: userMessageId, role: "user", content: prompt },
      { id: assistantMessageId, role: "assistant", content: "", modelLabel: options.assistantLabel ?? aiAssistantLabel, timeline: [] },
    ];
    // Allocate and persist the durable identity BEFORE /api/chat/send. This
    // closes the mobile teardown window where the server accepted a turn but
    // iOS froze the PWA before the pointer flush. Navigation may detach local
    // observers, but it never invalidates this server-owned turn identity.
    if (submitVisible) {
      activeTurnIdRef.current = turnId;
      activeTurnContextRef.current = { path: submitPath, scopeKey: submitScopeKey };
    }
    companionQueuesRef.current.start(submitThreadKey, turnId);
    refreshCompanionQueueRef.current();
    if (submitVisible) setAiTurnActive(true);
    // SN-211: watch this turn for a closed-panel terminal event and start the
    // quiet working affordance. A fresh turn supersedes any prior ready badge.
    watchedTurnIdRef.current = turnId;
    setCompanionTurnPending(true);
    setCompanionAnswerReady(false);
    // SN-373: this thread's sidebar row starts pulsing (supersedes its own
    // unread ready dot only; other pages/sections keep theirs).
    setCompanionThreadIndicators((current) =>
      markCompanionThreadWorking(current, { storePath: submitPath, scopeKey: submitScopeKey, turnId })
    );
    const visibleSnapshot = snapshot.map((message) =>
      message.id === assistantMessageId ? { ...message, isStreaming: true } : message
    );
    if (submitVisible) {
      aiMessagesRef.current = visibleSnapshot;
      aiMessagesBindingKeyRef.current = `${submitPath}::${submitScopeKey}`;
    }
    const loadedThread = companionLoadedRef.current;
    if (!loadedThread || loadedThread.path !== submitPath || loadedThread.scopeKey !== submitScopeKey) {
      unrestoredSubmitThreadRef.current = submitThreadKey;
    }
    if (submitVisible) setAiMessages(visibleSnapshot);
    try {
      const pointerPersisted = await persistCompanionActiveTurn(
        submitPath,
        submitScopeKey,
        snapshot,
        pointer,
        { keepalive: true }
      );
      if (!pointerPersisted) {
        throw new Error("Could not save the durable companion turn. Please try again.");
      }

      try {
        if (activeProjectWorkspace) {
          // Live project focus is already bounded into app_context. The vault
          // companion-context route intentionally remains note-only.
          throw new Error("__DEEP_WORK_CONTEXT_ALREADY_ATTACHED__");
        }
        pageContext = await fetchCompanionPageContext(paperShellPath ?? draft.path, pageContext, {
          activePdfHref: pdfReaderOpen ? pdfReader?.href : undefined,
          activePdfFileName: pdfReaderOpen ? pdfReader?.fileName : undefined,
          pdfPage: pdfReaderOpen ? pdfReader?.page : undefined,
          pdfPageCount: pdfReaderOpen ? pdfReader?.pageCount : undefined,
          // SN-281: in the paper reading shell the companion reasons over the whole paper.
          paperPath: pdfReaderOpen ? pdfReader?.paperPath : undefined,
          activeJupyterCellIndex:
            turnJupyterFocus?.workspacePath === "notebook.ipynb" && turnJupyterFocus.documentKind === "notebook"
              ? turnJupyterFocus.activeCellIndex ?? undefined
              : undefined,
          activeJupyterCellId:
            turnJupyterFocus?.workspacePath === "notebook.ipynb" && turnJupyterFocus.documentKind === "notebook"
              ? turnJupyterFocus.activeCellId ?? undefined
              : undefined,
        }, (instructions) => {
          operatingContext += `\n\nNotebook instructions apply only to this turn's active notebook; discard prior notebook policies.\n${instructions || "No notebook instructions designated."}`;
        });
      } catch (error) {
        if (error instanceof Error && error.message === "__DEEP_WORK_CONTEXT_ALREADY_ATTACHED__") {
          // No vault-page enrichment applies to an in-place project workspace.
        } else {
        const message =
          error instanceof Error
            ? error.message
            : "Companion page context could not be loaded.";
        pageContext = [
          pageContext,
          "## Page file context",
          `[Unavailable: ${message}]`,
        ].filter(Boolean).join("\n\n");
        }
      }

      const turnRequestBody = JSON.stringify(
        buildAiTurnRequest({
          turnId,
          threadKey: submitThreadKey,
          resumeTurnId,
          message: prompt,
          history,
          pageContext,
          operatingContext,
          browserOrigin: typeof window !== "undefined" ? window.location.origin : undefined,
          providerId: options.providerOverride?.providerId ?? aiActiveProviderId,
          model: options.providerOverride?.model ?? aiActiveModel,
          // SN-356: read at send time so a mid-session toggle arms/disarms
          // the very next turn on this thread.
          computerAccess: options.queuedThread?.computerAccess ?? computerAccessThreadsRef.current.has(submitThreadKey),
          images: imageAttachments.map((attachment) => ({
            name: attachment.name,
            path: attachment.path,
          })),
          documents: pdfAttachments.map((attachment) => ({
            name: attachment.name,
            path: attachment.path,
            mimeType: attachment.mimeType,
          })),
        })
      );
      const response = await fetch("/api/chat/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        keepalive: canUseKeepaliveBody(turnRequestBody),
        body: turnRequestBody,
      });

      const payload = (await response.json().catch(() => ({}))) as { error?: string; turn_id?: string; chat_id?: string };
      if (retryIdentity && isDuplicateTurnIdRejection(response.status, payload.error)) {
        // SN-287: the earlier attempt WAS accepted (the server already owns this
        // turn_id). Never start a second turn — attach to (or reconcile) the
        // existing one through the durable-pointer path.
        if (options.fromQueue && !submitVisible) {
          const workspaceQuery = workspaceCapability
            ? `&workspace=${encodeURIComponent(workspaceCapability)}&thread_key=${encodeURIComponent(submitThreadKey)}` : "";
          const statusResponse = await fetch(`/api/chat/sessions/${encodeURIComponent(turnId)}?all_scopes=1${workspaceQuery}`, { cache: "no-store" });
          if (!statusResponse.ok) throw new Error("Could not confirm the previously accepted queued turn.");
          const detail = await statusResponse.json() as { session?: { status?: string } };
          if (!detail.session?.status) throw new Error("The previously accepted queued turn has no status yet.");
          revokeComposerAttachmentUrls(attachments);
          if (detail.session.status !== "running") queueTerminalRef.current(turnId, detail.session.status === "completed");
          return true;
        }
        revokeComposerAttachmentUrls(attachments);
        if (activeTurnIdRef.current === turnId) {
          activeTurnIdRef.current = null;
          activeTurnContextRef.current = null;
          setAiTurnActive(false);
        }
        updateAiMessage(assistantMessageId, (message) => ({ ...message, isStreaming: false }));
        reattachDiscoveryKeyRef.current = null;
        await reattachOrReconcileTurn(submitPath, submitScopeKey, pointer);
        return true;
      }
      if (!response.ok || payload.error) {
        throw new Error(payload.error ?? "Could not reach Smart Notes AI.");
      }

      const acceptedTurnId = payload.turn_id ?? payload.chat_id ?? null;
      if (acceptedTurnId !== turnId) {
        throw new Error("Companion turn identity was not accepted by the server.");
      }
      // Accepted: the composer attachments' preview URLs are no longer needed.
      revokeComposerAttachmentUrls(attachments);
      companionTurnTimingRef.current.send(turnId, sendStartedAt, { origin });
      return true;
    } catch (error) {
      queueTurnMetaRef.current.delete(turnId);
      if (options.queueItemId) {
        const queued = queueState.waiting.find(item => item.id === options.queueItemId);
        if (queued) queued.retryOf = {
          id: turnId, prompt: composerPrompt, attachments, error: "Could not send queued message.",
          threadKey: submitThreadKey, turnId, userMessageId, assistantMessageId,
        };
      }
      companionQueuesRef.current.terminal(turnId, false);
      refreshCompanionQueueRef.current();
      if (inlineRelayRef.current?.turnId === turnId) {
        inlineRelayRef.current = null;
        options.relayObserver?.onError(error instanceof Error ? error.message : "Could not reach Smart Notes AI.");
      }
      await clearCompanionActiveTurnPointer(submitPath, submitScopeKey, turnId);
      // SN-211: the turn never launched — drop the closed-panel watcher so no
      // stale working affordance lingers and a failed send never lights ready.
      if (watchedTurnIdRef.current === turnId) {
        watchedTurnIdRef.current = null;
        setCompanionTurnPending(false);
      }
      setCompanionThreadIndicators((current) => clearCompanionThreadTurn(current, turnId));
      if (activeTurnIdRef.current === turnId && activeTurnContextRef.current?.path === submitPath &&
          activeTurnContextRef.current.scopeKey === submitScopeKey) {
        activeTurnIdRef.current = null;
        activeTurnContextRef.current = null;
      }
      const errorMessage = error instanceof Error ? error.message : "Could not reach Smart Notes AI.";
      if (options.fromQueue) queueState.error = errorMessage;
      if (submitVisible && submitGeneration === aiSubmitGenerationRef.current) {
        setAiTurnActive(false);
        updateAiMessage(assistantMessageId, (message) => ({
          ...message,
          isStreaming: false,
          errorMessage,
        }));
        // SN-287: keep the draft + attachments with the turn identity so Retry
        // cannot duplicate a turn the server may already have accepted. Only for
        // the thread still on screen; a cancelled send is not offered for retry.
        if (!options.fromQueue &&
          companionStorePathRef.current === submitPath &&
          companionScopeKeyRef.current === submitScopeKey
        ) {
          retainFailedSend(errorMessage, { turnId, userMessageId, assistantMessageId });
        } else if (origin === "composer" && !options.fromQueue) {
          revokeComposerAttachmentUrls(attachments);
        }
      } else if (origin === "composer" && !options.fromQueue) {
        revokeComposerAttachmentUrls(attachments);
      }
      return false;
    }
  }, [aiActiveModel, aiActiveProviderId, aiAssistantLabel, aiPageTreeContext, aiParentContextMarkdown, aiScope, aiScopeLabel, aiSectionMarkdown, clearCompanionActiveTurnPointer, draft, pdfReader, pdfReaderOpen, paperShellPath, persistCompanionActiveTurn, activeProjectWorkspace, reattachOrReconcileTurn, setAiFailedSend, updateAiMessage, vaultRoot, workspaceSession, workspaceCapability, persistWorkspaceAiScope, deepWorkReadyToSend]);

  pumpCompanionQueueRef.current = (threadKey) => {
    const dispatch = companionQueuesRef.current.dispatch(threadKey, item => item.run());
    refreshCompanionQueueRef.current();
    void dispatch.then(() => {
      refreshCompanionQueueRef.current();
      const state = companionQueuesRef.current.get(threadKey);
      if (!state.activeTurnId && !state.paused && state.waiting.length) {
        queueMicrotask(() => pumpCompanionQueueRef.current(threadKey));
      }
    });
  };
  queueTerminalRef.current = (turnId, successful) => {
    const threadKey = companionQueuesRef.current.terminal(turnId, successful);
    if (!threadKey) return;
    const meta = queueTurnMetaRef.current.get(turnId);
    queueTurnMetaRef.current.delete(turnId);
    refreshCompanionQueueRef.current();
    if (!successful) return;
    if (!meta || (companionStorePathRef.current === meta.path && companionScopeKeyRef.current === meta.scopeKey)) {
      // Let the terminal transcript state updater commit before the next turn
      // captures this thread's history.
      window.setTimeout(() => pumpCompanionQueueRef.current(threadKey), 0);
      return;
    }
    void (async () => {
      // A queued turn may finish while its source page is closed. Save its final
      // answer before starting the next item so history and the durable pointer
      // remain in order without painting the currently displayed thread.
      const workspaceQuery = meta.workspaceCapability
        ? `&workspace=${encodeURIComponent(meta.workspaceCapability)}&thread_key=${encodeURIComponent(threadKey)}` : "";
      const detailResponse = await fetch(`/api/chat/sessions/${encodeURIComponent(turnId)}?all_scopes=1${workspaceQuery}`, { cache: "no-store" });
      if (!detailResponse.ok) throw new Error("Could not recover the finished Companion response.");
      const detail = await detailResponse.json() as {
        session?: { status?: string };
        messages?: Array<{ role?: string; content?: string }>;
        resume_turn_id?: string;
      };
      if (detail.session?.status !== "completed") throw new Error("The finished Companion response is not available yet.");
      const reply = [...(detail.messages ?? [])].reverse().find(message => message.role === "assistant")?.content ?? "";
      const sidecar = await fetchCompanionSessions(meta.path);
      const session = getCompanionScopeSession(sidecar, meta.scopeKey);
      if (!session || session.activeTurn?.turnId !== turnId) throw new Error("The original Companion thread changed before recovery.");
      const next = setCompanionScopeSession(sidecar, meta.scopeKey, {
        ...session,
        activeTurn: null,
        messages: session.messages.map(message => message.id === meta.assistantMessageId
          ? { ...message, content: reply || message.content, resumeTurnId: detail.resume_turn_id }
          : message),
      });
      await saveCompanionSessions(meta.path, next);
      if (companionPageRef.current === meta.path) companionSidecarRef.current = next;
      pumpCompanionQueueRef.current(threadKey);
    })().catch(error => {
      companionQueuesRef.current.fail(threadKey, error instanceof Error ? error.message : "Could not recover the finished response.");
      refreshCompanionQueueRef.current();
    });
  };
  const handleRemoveQueuedMessage = React.useCallback((threadKey: string, id: string) => {
    const removed = companionQueuesRef.current.remove(threadKey, id);
    if (removed) revokeComposerAttachmentUrls(removed.attachments);
    refreshCompanionQueueRef.current();
  }, []);
  const handleResumeCompanionQueue = React.useCallback((threadKey: string) => {
    companionQueuesRef.current.resume(threadKey);
    refreshCompanionQueueRef.current();
    pumpCompanionQueueRef.current(threadKey);
  }, []);

  const handleInlineAiAsk = React.useCallback((request: InlineAiRelayRequest, observer: InlineAiRelayObserver) => {
    const provider = inlineAiTurnProvider(request.speed,
      { providerId: aiActiveProviderId, model: aiActiveModel },
      { providerId: fastLaneProviderId, model: fastLaneModel });
    const sourceName = { pdf: "PDF", jupyter: "Jupyter", text: "Editor", design: "Design", app: "App" }[request.context.surface];
    const sourceLocation = request.context.surface === "pdf" && pdfReaderOpen && pdfReader?.page
      ? `page ${pdfReader.page}`
      : request.context.surface === "jupyter" && activeJupyterFocus?.activeCellIndex != null
        ? `cell ${activeJupyterFocus.activeCellIndex + 1}`
        : request.context.target.toLowerCase();
    void handleAiSubmit(inlineAiRelayPrompt(request.question, request.context, { edit: request.edit }), [], {
      origin: "inline", providerOverride: provider, relayObserver: observer,
      assistantLabel: request.speed === "fast" ? fastLaneModel || fastLaneProviderLabel : undefined,
      queueSource: `${sourceName} · ${sourceLocation}`,
      queueText: request.question,
      queueMode: `${request.speed === "fast" ? "Fast" : "Slow"}${request.edit ? " · Edit" : ""}`,
    });
  }, [activeJupyterFocus, aiActiveModel, aiActiveProviderId, fastLaneModel, fastLaneProviderId, fastLaneProviderLabel, handleAiSubmit, pdfReader, pdfReaderOpen]);

  // SN-287: Retry re-sends the failed prompt/attachments under the original
  // turn identity (see AiFailedSendRecord). Never runs while a turn is live.
  const handleAiRetryFailedSend = React.useCallback(() => {
    const failed = aiFailedSendRef.current;
    if (!failed || isCompanionTurnBusyOnThread(activeTurnIdRef.current, activeTurnContextRef.current, {
      storePath: companionStorePathRef.current,
      scopeKey: companionScopeKeyRef.current,
    })) {
      return;
    }
    setAiFailedSend(null);
    void handleAiSubmit(failed.prompt, failed.attachments, { origin: "composer", retryOf: failed });
  }, [handleAiSubmit, setAiFailedSend]);

  // SN-287: Edit moves the failed prompt back into the composer (which now owns
  // the attachments) and drops the failed exchange from the transcript so it is
  // neither shown twice nor sent as history.
  const handleAiEditFailedSend = React.useCallback(() => {
    const failed = aiFailedSendRef.current;
    if (!failed) {
      return;
    }
    setAiFailedSend(null);
    if (failed.userMessageId || failed.assistantMessageId) {
      setAiMessages((current) => {
        const next = current.filter(
          (message) => message.id !== failed.userMessageId && message.id !== failed.assistantMessageId
        );
        aiMessagesRef.current = next;
        return next;
      });
    }
  }, [setAiFailedSend]);

  const handleAiCancel = React.useCallback(() => {
    const currentTurnId = activeTurnIdRef.current;
    const assistantMessageId = activeAssistantMessageIdRef.current;
    // SN-132: explicit user cancellation is the one path that stops the
    // server-owned turn; clear the durable pointer for its page+scope too.
    const context = activeTurnContextRef.current;
    if (context) {
      companionQueuesRef.current.stop(`${context.path}::${context.scopeKey}`);
      refreshCompanionQueueRef.current();
    }

    aiSubmitGenerationRef.current += 1;
    activeTurnIdRef.current = null;
    activeTurnLastSeqRef.current = -1;
    activeTurnContextRef.current = null;
    setAiTurnActive(false);
    // SN-211: cancel is a terminal non-success — stop watching and never light
    // the ready badge for it (the transcript stays the source of truth).
    watchedTurnIdRef.current = null;
    setCompanionTurnPending(false);
    // SN-373: a stopped turn never leaves a green sidebar dot.
    setCompanionThreadIndicators((current) => clearCompanionThreadTurn(current, currentTurnId));
    // SN-362: release the popup mirror of a stopped shared turn.
    const relay = inlineRelayRef.current;
    if (relay && relay.turnId === currentTurnId) {
      inlineRelayRef.current = null;
      relay.observer.onError("Companion turn stopped.");
    }

    if (currentTurnId) {
      void fetch("/api/chat/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cancel: currentTurnId }),
      }).catch(() => undefined);
    }
    if (context && currentTurnId) {
      void clearCompanionActiveTurnPointer(context.path, context.scopeKey, currentTurnId);
    }

    if (assistantMessageId) {
      updateAiMessage(assistantMessageId, (message) => ({
        ...message,
        isStreaming: false,
      }));
    }
  }, [clearCompanionActiveTurnPointer, updateAiMessage]);

  // SN-203: host handler for a running app's `smartNotesApp.companion.send`.
  // Injects a main-companion turn (text + payload as context) and auto-runs it
  // through the ordinary turn lifecycle, so kept-session persistence, transcript
  // binding, and reattach are all inherited. The reply lands in the sidebar only;
  // it is never written to app/log data because this path never touches the
  // rpc/accept data channel.
  const handleAppCompanionSend = React.useCallback(
    async ({ text, payload }: { text: string; payload: unknown }): Promise<{ ok: boolean; error?: string }> => {
      const current = draftRef.current;
      if (!current || current.noteType !== "app") {
        return { ok: false, error: "The companion is only available from a running app page." };
      }
      const prompt = buildCompanionAppMessagePrompt({ text, payload, appTitle: current.title });
      // Surface the auto-run turn: the desktop sidebar is always mounted; on mobile
      // this opens the AI sheet so the owner sees the injected turn and its reply.
      setAiOpen(true);
      const accepted = await handleAiSubmit(prompt, [], { origin: "app", queueSource: "App" });
      return accepted ? { ok: true } : { ok: false, error: "The Companion queue is full or unavailable." };
    },
    [handleAiSubmit]
  );

  // Both rails resize by writing the DOM width directly during the drag and
  // committing React state once on pointerup. Per-frame setState re-rendered the
  // whole shell each move, so the AI rail edge trailed the pointer as a ghosted
  // second divider (SN-161). Width writes are batched into one rAF per frame so
  // the visible edge tracks the pointer 1:1 with a single clean divider, and
  // pointer capture keeps the drag alive if the pointer briefly leaves the rail.
  const handleAiSidebarResizeStart = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (typeof window === "undefined") {
      return;
    }

    event.preventDefault();
    const rail = aiSidebarRailRef.current;
    const minWidth = AI_SIDEBAR_MIN_WIDTH;
    const maxWidth = getAiSidebarMaxWidth(window.innerWidth);
    let pendingWidth = clampAiSidebarWidth(
      rail?.offsetWidth ?? AI_SIDEBAR_DEFAULT_WIDTH,
      minWidth,
      maxWidth
    );
    let frame = 0;
    rail?.classList.add("transition-none");
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best-effort; the window listeners still track the drag.
    }

    const applyWidth = () => {
      frame = 0;
      if (rail) {
        rail.style.width = `${pendingWidth}px`;
      }
    };

    const handlePointerMove = (moveEvent: PointerEvent) => {
      pendingWidth = clampAiSidebarWidth(window.innerWidth - moveEvent.clientX, minWidth, maxWidth);
      if (!frame) {
        frame = window.requestAnimationFrame(applyWidth);
      }
    };

    const cleanup = () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", cleanup);
      window.removeEventListener("pointercancel", cleanup);
      if (frame) {
        window.cancelAnimationFrame(frame);
        frame = 0;
      }
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      rail?.classList.remove("transition-none");
      setAiSidebarWidth(pendingWidth);
      aiSidebarPointerCleanupRef.current = null;
    };

    aiSidebarPointerCleanupRef.current?.();
    aiSidebarPointerCleanupRef.current = cleanup;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", cleanup, { once: true });
    window.addEventListener("pointercancel", cleanup, { once: true });
  }, []);

  const handleLeftSidebarResizeStart = React.useCallback((
    event: React.PointerEvent<HTMLDivElement>,
    rail: HTMLElement | null,
    defaultWidth: number,
    clampWidth: (width: number) => number,
    setWidth: React.Dispatch<React.SetStateAction<number>>
  ) => {
    if (typeof window === "undefined") {
      return;
    }

    event.preventDefault();
    const startX = event.clientX;
    const startWidth = rail?.offsetWidth ?? defaultWidth;
    let pendingWidth = startWidth;
    let frame = 0;
    rail?.classList.add("transition-none");
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best-effort; the window listeners still track the drag.
    }

    const applyWidth = () => {
      frame = 0;
      if (rail) {
        rail.style.width = `${pendingWidth}px`;
      }
    };

    const handlePointerMove = (moveEvent: PointerEvent) => {
      pendingWidth = clampWidth(startWidth + (moveEvent.clientX - startX));
      if (!frame) {
        frame = window.requestAnimationFrame(applyWidth);
      }
    };

    const cleanup = () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", cleanup);
      window.removeEventListener("pointercancel", cleanup);
      if (frame) {
        window.cancelAnimationFrame(frame);
        frame = 0;
      }
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      rail?.classList.remove("transition-none");
      setWidth(pendingWidth);
      leftSidebarPointerCleanupRef.current = null;
    };

    leftSidebarPointerCleanupRef.current?.();
    leftSidebarPointerCleanupRef.current = cleanup;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", cleanup, { once: true });
    window.addEventListener("pointercancel", cleanup, { once: true });
  }, []);

  const handleNotebookRailResizeStart = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    handleLeftSidebarResizeStart(event, notebookRailRef.current, NOTEBOOK_RAIL_DEFAULT_WIDTH, clampNotebookRailWidth, setNotebookRailWidth);
  }, [handleLeftSidebarResizeStart]);

  const handleTreeSidebarResizeStart = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    handleLeftSidebarResizeStart(event, treeSidebarRailRef.current, TREE_SIDEBAR_DEFAULT_WIDTH, clampTreeSidebarWidth, setTreeSidebarWidth);
  }, [handleLeftSidebarResizeStart]);

  React.useEffect(() => {
    return () => {
      aiSidebarPointerCleanupRef.current?.();
      leftSidebarPointerCleanupRef.current?.();
    };
  }, []);

  const hasPendingPageReload = Boolean(pendingPageReload && draft?.path === pendingPageReload.page.path);
  const hasPendingVaultReload = Boolean(pendingVaultReload);
  const saveLabel = React.useMemo(
    () =>
      versionPreview
        ? `Viewing version · ${formatVersionLabel(versionPreview.versionTs)}`
        : getReloadStatusLabel({
            reloadSafetyMessage,
            hasPendingPageReload,
            hasPendingVaultReload,
            saveStateLabel: getSaveLabel(saveState, saveError, draft?.updatedAt),
          }),
    [
      draft?.updatedAt,
      hasPendingPageReload,
      hasPendingVaultReload,
      reloadSafetyMessage,
      saveError,
      saveState,
      versionPreview,
    ]
  );

  const activeVersionPreview =
    versionPreview && draft?.path === versionPreview.parentPagePath ? versionPreview : null;

  // Shared by text pages (EditorPanel) and design pages (SN-310): both persist
  // the full comments array through PUT /api/page/comments.
  const persistPageComments = React.useCallback(
    async (comments: PageComment[]) => {
      if (activeVersionPreview) return;
      const path = activePagePathRef.current;
      if (!path) return;
      try {
        // Include the current in-memory content so the comment save
        // never discards text that the autosave hasn't flushed yet.
        const pageBody = draftRef.current?.content;
        await vaultWriteFetch("/api/page/comments", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path, comments, pageBody }),
        });
        syncTreePage(path, (page) => ({
          ...page,
          metadata: {
            ...(page.metadata ?? {}),
            comments,
          },
        }));
        setDraft((d) =>
          d && d.path === path ? { ...d, metadata: { ...d.metadata, comments } } : d
        );
      } catch {
        // non-fatal — comments will re-sync on next page load
      }
    },
    [activeVersionPreview, syncTreePage]
  );
  const isMobileCompanionOpen = aiOpen && !isWideViewport;
  // SN-211: closed-panel companion icon states. Ready wins over working; both are
  // suppressed while the panel is open (viewed = acknowledged / turn is visible).
  const { ready: companionIconReady, working: companionIconWorking } =
    resolveCompanionIconState({
      answerReady: companionAnswerReady,
      turnPending: companionTurnPending,
      panelOpen: aiOpen,
    });
  // SN-373: sidebar row projection of the per-thread indicators (stable identity
  // between changes so the memoized Sidebar does not re-render on every tick).
  const companionSidebarIndicators = React.useMemo(
    () => resolveCompanionSidebarIndicators(companionThreadIndicators),
    [companionThreadIndicators]
  );

  const canExportCurrentTextPage = Boolean(
    draft && draft.noteType === "text" && !activeVersionPreview
  );

  const handleExportCurrentPage = React.useCallback(async () => {
    if (!draft || draft.noteType !== "text" || activeVersionPreview) {
      return;
    }

    try {
      await annotationLayerRef.current?.flush();
      const snapshot = editorRef.current?.getExportSnapshot();
      if (!snapshot) {
        return;
      }

      const ink = await annotationLayerRef.current?.exportInkOverlay();
      const bodyHtml = await inlineVaultAssetsInHtml(snapshot.html);
      const bundle = buildStandaloneHtmlBundle({
        title: draft.title,
        bodyHtml,
        ink,
        frameHeight: snapshot.frameHeight,
        mainFlowWidth: snapshot.mainFlowWidth,
      });
      triggerHtmlBundleDownload(draft.title, bundle);
    } catch (error) {
      console.error("Failed to export page HTML bundle", error);
    }
  }, [activeVersionPreview, draft]);

  const handleExportCurrentPageDocx = React.useCallback(async () => {
    if (!draft || draft.noteType !== "text" || activeVersionPreview) {
      return;
    }

    try {
      const snapshot = editorRef.current?.getExportSnapshot();
      const blob = await exportVaultPageDocx({
        path: draft.path,
        title: draft.title,
        bodyHtml: snapshot?.html ?? draft.content,
      });
      triggerBlobDownload(`${sanitizeDownloadFilename(draft.title)}.docx`, blob);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "DOCX export failed.");
      console.error("Failed to export page DOCX", error);
    }
  }, [activeVersionPreview, draft]);

  const handleExportCurrentPagePackage = React.useCallback(async () => {
    if (!draft || draft.noteType !== "text" || activeVersionPreview) {
      return;
    }

    setSaveError(null);
    try {
      const saved = await flushSaveRef.current();
      if (!saved) {
        throw new Error("Save the page before exporting its package.");
      }
      await annotationLayerRef.current?.flush();
      const blob = await exportVaultPagePackage(draft.path);
      triggerBlobDownload(`${sanitizeDownloadFilename(draft.title)}.snpkg`, blob);
      toast.success("Page package exported.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Page package export failed.";
      setSaveError(message);
      toast.error(message);
    }
  }, [activeVersionPreview, draft]);

  const handleDocxImportFileChange = React.useCallback(
    async (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0] ?? null;
      const sectionPath = docxImportTargetSectionPath;
      event.target.value = "";
      setDocxImportTargetSectionPath(null);
      if (!file || !sectionPath) {
        return;
      }

      setIsReloading(true);
      setSaveError(null);
      try {
        const page = await importVaultPageDocx(sectionPath, file);
        pageContentCache.set(page.path, { html: page.content });
        await loadTree({ pagePath: page.path });
        setExpandedNotebooks((current) => new Set([...current, page.notebookPath]));
        if (page.sectionPath) {
          setExpandedSections((current) => new Set([...current, page.sectionPath!]));
        }
        setSidebarOpen(false);
      } catch (error) {
        setSaveError(error instanceof Error ? error.message : "DOCX import failed.");
        console.error("Failed to import DOCX", error);
      } finally {
        setIsReloading(false);
      }
    },
    [docxImportTargetSectionPath, loadTree]
  );

  const handlePagePackageImportFileChange = React.useCallback(
    async (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0] ?? null;
      const sectionPath = pagePackageImportTargetSectionPath;
      event.target.value = "";
      setPagePackageImportTargetSectionPath(null);
      if (!file || !sectionPath) {
        return;
      }

      setIsReloading(true);
      setSaveError(null);
      try {
        const page = await importVaultPagePackage(sectionPath, file);
        pageContentCache.set(page.path, { html: page.content });
        await loadTree({ pagePath: page.path });
        setExpandedNotebooks((current) => new Set([...current, page.notebookPath]));
        if (page.sectionPath) {
          setExpandedSections((current) => new Set([...current, page.sectionPath!]));
        }
        setSidebarOpen(false);
        toast.success(`Imported “${page.title}” as a new page.`);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Page package import failed.";
        setSaveError(message);
        toast.error(message);
      } finally {
        setIsReloading(false);
      }
    },
    [loadTree, pagePackageImportTargetSectionPath]
  );

  const handlePrintCurrentPage = React.useCallback(
    async (settings?: PrintSettings) => {
      if (!draft || draft.noteType !== "text" || activeVersionPreview) {
        return;
      }

      const resolvedSettings = settings ?? sessionPrintSettings ?? loadPrintSettings();

      try {
        await annotationLayerRef.current?.flush();
        const ink = await annotationLayerRef.current?.exportInkOverlay();
        const contentFrame = document.querySelector<HTMLElement>(
          '[data-testid="editor-content-frame"]'
        );
        if (ink && contentFrame) {
          mountPrintInkSnapshot(ink, contentFrame);
        }

        applyPrintLayoutStyles(resolvedSettings);
        setPagePrintLeadingH1();
        setPagePrintActive(true);
        annotationLayerRef.current?.prepareForPrint();

        const cleanup = () => {
          setPagePrintActive(false);
          clearPagePrintLeadingH1();
          removePrintInkSnapshot();
          clearPrintLayoutStyles();
          annotationLayerRef.current?.restoreAfterPrint();
        };

        window.addEventListener("afterprint", cleanup, { once: true });
        window.print();
      } catch (error) {
        setPagePrintActive(false);
        clearPagePrintLeadingH1();
        removePrintInkSnapshot();
        clearPrintLayoutStyles();
        annotationLayerRef.current?.restoreAfterPrint();
        console.error("Failed to prepare page for print", error);
      }
    },
    [activeVersionPreview, draft, sessionPrintSettings]
  );

  const effectivePrintSettings = sessionPrintSettings ?? loadPrintSettings();
  const handleOpenWorkspace = React.useCallback(async (workspace: DeepWorkDescriptor) => {
    workspace = { ...workspace, projectName: workspaceDisplayNameFromPath(workspace.rootPath) };
    const currentPage = draftRef.current;
    if (currentPage && activeJupyterPageBindingTarget({
      pagePath: currentPage?.path ?? null,
      activePagePath: activePagePathRef.current,
      noteType: currentPage?.noteType ?? null,
      avLinked: Boolean(linkedProjectWorkspace),
    })) {
      try {
        await setJupyterPageWorkspace(currentPage.path, workspace);
        syncTreePage(currentPage.path, (page) => ({
          ...page,
          metadata: { ...page.metadata, [JUPYTER_PAGE_WORKSPACE_KEY]: pageWorkspaceRecord(workspace) },
        }));
        if (draftRef.current?.path === currentPage.path) {
          const next = {
            ...draftRef.current,
            metadata: { ...draftRef.current.metadata, [JUPYTER_PAGE_WORKSPACE_KEY]: pageWorkspaceRecord(workspace) },
          };
          draftRef.current = next;
          setDraft(next);
          // A fresh (re)bind always deserves its own launch attempt, even if
          // this exact (page, root) pair previously failed.
          setPageWorkspaceFallback(null);
          setWorkspaceSession(null);
          setActiveJupyterFocus(null);
          setWorkspaceDocumentReload(null);
          setWorkspaceCellRun(null);
          setWorkspaceFollow(null);
          pendingWorkspaceRunsRef.current.clear();
        }
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Could not bind the Deep Work folder to this page.");
      }
      return;
    }
    // Capture the note the owner is leaving. Keyed on the *active* surface, not
    // on `openedWorkspace`: with a sticky root (SN-262) a workspace can be
    // remembered while a vault note is the page actually on screen.
    if (!activeProjectWorkspace) {
      workspaceReturnStateRef.current = {
        draft,
        activeNotebookPath,
        activeSectionPath,
        activePagePath,
      };
    }
    const workspaceDraft = deepWorkDraft(workspace);
    // SN-262: remember the successfully opened disk root (and the access/unlock
    // choice needed to reopen it). Opening a different folder replaces it.
    if (typeof window !== "undefined") {
      writeStickyDeepWork(window.localStorage, workspace);
    }
    setOpenedWorkspace(workspace);
    projectWorkspaceRef.current = workspace;
    setWorkspaceSession(null);
    setActiveJupyterFocus(null);
    setWorkspaceDocumentReload(null);
    setWorkspaceCellRun(null);
    setWorkspaceFollow(null);
    pendingWorkspaceRunsRef.current.clear();
    setActiveNotebookPath(null);
    setActiveSectionPath(null);
    setActivePagePath(workspaceDraft.path);
    setDraft(workspaceDraft);
    draftRef.current = workspaceDraft;
    // SN-263: seed the saved snapshot so vault live-sync does not treat the
    // synthetic Deep Work draft as permanently unsaved.
    lastSavedSnapshotRef.current = snapshotDraft(workspaceDraft);
    setPendingPageReload(null);
    setPendingVaultReload(null);
    setReloadSafetyMessage(null);
  }, [activeNotebookPath, activePagePath, activeProjectWorkspace, activeSectionPath, draft, linkedProjectWorkspace, syncTreePage]);

  const handleUnlinkJupyterFolder = React.useCallback(async () => {
    const current = draftRef.current;
    if (!current || current.noteType !== "jupyter" || current.path.startsWith("deep-work-")) return;
    try {
      await setJupyterPageWorkspace(current.path, null);
      syncTreePage(current.path, (page) => {
        const metadata = { ...page.metadata };
        delete metadata[JUPYTER_PAGE_WORKSPACE_KEY];
        return { ...page, metadata };
      });
      if (draftRef.current?.path === current.path) {
        const metadata = { ...draftRef.current.metadata };
        delete metadata[JUPYTER_PAGE_WORKSPACE_KEY];
        const next = { ...draftRef.current, metadata };
        draftRef.current = next;
        setDraft(next);
        setPageWorkspaceFallback(null);
        setWorkspaceSession(null);
        setActiveJupyterFocus(null);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not unlink the Deep Work folder.");
    }
  }, [syncTreePage]);

  // SN-347/SN-270: the page-bound root's own launch (JupyterNotebookView's
  // POST to /api/jupyter/workspace/session) is the single source of
  // validation truth — no separate pre-flight check. A *definitive* failure
  // (missing/invalid/symlinked root) falls back to the page's own notebook; a
  // transient one (dropped connection, 5xx) is left alone so the in-view
  // Retry button retries the same bound workspace instead of giving up on it.
  const handleJupyterWorkspaceLaunchError = React.useCallback(
    (error: { code?: string; status?: number } | null | undefined) => {
      const current = draftRef.current;
      const request = current?.noteType === "jupyter" ? pageWorkspaceFromMetadata(current.metadata) : null;
      if (!current || !request) return;
      if (!shouldFallbackBoundJupyterWorkspace(error)) return;
      setPageWorkspaceFallback({ pagePath: current.path, rootPath: request.rootPath });
      toast.error(JUPYTER_PAGE_WORKSPACE_FALLBACK_MESSAGE);
    },
    []
  );

  // SN-262: a Deep Work root restored from sticky state has no in-session
  // "previous note" to go back to, so fall back to the durable last-active vault
  // page instead of dropping the owner onto an empty shell.
  const storedVaultReturnState = React.useCallback(() => {
    const storedPagePath =
      typeof window !== "undefined" ? window.localStorage.getItem(ACTIVE_PAGE_STORAGE_KEY) : null;
    const selection = resolveSelection(treeRef.current, { pagePath: storedPagePath });
    return {
      draft: selection.page && selection.notebook ? draftFromTreePage(selection) : null,
      activeNotebookPath: selection.notebook?.path ?? null,
      activeSectionPath: selection.section?.path ?? null,
      activePagePath: selection.page?.path ?? null,
    };
  }, []);

  // "Back to notes" returns to the prior note selection. It deliberately does
  // NOT clear the sticky root (SN-262): the remembered workspace survives until
  // the owner opens a different folder or the root fails validation.
  const handleLeaveOpenedWorkspace = React.useCallback(() => {
    const previous = workspaceReturnStateRef.current ?? storedVaultReturnState();
    setOpenedWorkspace(null);
    projectWorkspaceRef.current = linkedProjectWorkspace;
    setWorkspaceSession(null);
    setActiveJupyterFocus(null);
    setWorkspaceDocumentReload(null);
    setWorkspaceCellRun(null);
    setWorkspaceFollow(null);
    pendingWorkspaceRunsRef.current.clear();
    setJupyterFrameCache((current) => dropDeepWorkPendingJupyterFrames(current));
    setActiveNotebookPath(previous?.activeNotebookPath ?? null);
    setActiveSectionPath(previous?.activeSectionPath ?? null);
    setActivePagePath(previous?.activePagePath ?? null);
    setDraft(previous?.draft ?? null);
    draftRef.current = previous?.draft ?? null;
    workspaceReturnStateRef.current = null;
  }, [linkedProjectWorkspace, storedVaultReturnState]);

  // SN-262: a restored root is a request, not an authorization. Re-validate it
  // through the ordinary workspace-session check once per mount; a missing,
  // moved, or otherwise invalid root clears the sticky entry and falls back to
  // notes instead of leaving Deep Work stuck on a dead folder.
  React.useEffect(() => {
    if (!restoredStickyWorkspace) return;
    let cancelled = false;
    void (async () => {
      try {
        const status = await fetchJupyterWorkspaceSessionStatus({
          rootPath: restoredStickyWorkspace.rootPath,
          branch: restoredStickyWorkspace.branch,
          requestedAccess: restoredStickyWorkspace.requestedAccess,
          ownerOpen: true,
          defaultBranchEditConfirmed: restoredStickyWorkspace.defaultBranchEditConfirmed,
        });
        if (cancelled) return;
        const resolvedAccess =
          status.resolvedAccessMode ?? status.accessMode ?? restoredStickyWorkspace.requestedAccess;
        setOpenedWorkspace((current) => {
          if (!current || current.rootPath !== restoredStickyWorkspace.rootPath) return current;
          const nextBranch = status.branch ?? current.branch;
          if (
            current.branch === nextBranch &&
            current.requestedAccess === resolvedAccess
          ) {
            return current;
          }
          const refreshed: DeepWorkDescriptor = {
            ...current,
            branch: nextBranch,
            requestedAccess: resolvedAccess,
          };
          projectWorkspaceRef.current = refreshed;
          if (typeof window !== "undefined") {
            writeStickyDeepWork(window.localStorage, refreshed);
          }
          return refreshed;
        });
      } catch (error) {
        if (cancelled) return;
        // SN-270: a failed revalidation is not automatically a dead root. A
        // dropped connection, a restarting dev server, or a single 5xx must
        // leave the remembered root exactly where it is; only a definitive
        // missing/invalid-root answer clears sticky state and falls back.
        if (stickyRootRevalidationDisposition(error) === "keep") return;
        if (typeof window !== "undefined") {
          clearStickyDeepWork(window.localStorage);
        }
        setOpenedWorkspace((current) =>
          current && current.rootPath === restoredStickyWorkspace.rootPath ? null : current
        );
        if (projectWorkspaceRef.current?.rootPath === restoredStickyWorkspace.rootPath) {
          projectWorkspaceRef.current = null;
        }
        const fallback = storedVaultReturnState();
        setActiveNotebookPath(fallback.activeNotebookPath);
        setActiveSectionPath(fallback.activeSectionPath);
        setActivePagePath(fallback.activePagePath);
        setDraft(fallback.draft);
        draftRef.current = fallback.draft;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [restoredStickyWorkspace, storedVaultReturnState]);

  const returnToAscentVector = React.useCallback((surface: "workspace" | "diff") => {
    if (!activeProjectWorkspace) return;
    const target = buildAscentVectorReturnUrl(
      { ...activeProjectWorkspace, returnUrl: workspaceSession?.returnUrl },
      surface,
      activeJupyterFocus,
      { serverValidatedReturnUrl: true }
    );
    if (target) {
      window.location.assign(target);
    } else if (surface === "workspace") {
      window.history.back();
    }
  }, [activeJupyterFocus, activeProjectWorkspace, workspaceSession?.returnUrl]);

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "p") {
        return;
      }

      if (!shouldHandlePagePrintShortcutTarget(event.target)) {
        return;
      }

      if (!canExportCurrentTextPage) {
        return;
      }

      event.preventDefault();
      void handlePrintCurrentPage();
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [canExportCurrentTextPage, handlePrintCurrentPage]);

  if (searchParams?.get("deepWork") === "1" && !linkedProjectWorkspace) {
    return (
      <main className="flex h-screen items-center justify-center bg-background p-6 text-foreground">
        <div role="alert" className="max-w-lg rounded border border-destructive/40 bg-destructive/10 p-4 text-sm">
          This Deep Work link is invalid or incomplete. An absolute existing root and a valid
          access mode are required.
        </div>
      </main>
    );
  }

  if (startupBaselineMode && isLoadingTree) {
    return (
      <main
        className="flex min-h-screen items-center justify-center bg-background text-foreground"
        data-testid="vault-loading-screen"
      >
        <div className="flex items-center gap-3 rounded border border-border bg-surface px-4 py-2 text-sm text-muted-foreground">
          <LoaderCircle className="size-4 animate-spin" />
          Loading vault
        </div>
      </main>
    );
  }

  const paperShellTitle = paperShellPath
    ? tree.find((notebook) => notebook.path === BIBLIOGRAPHY_PATH)?.pages.find((page) => page.path === paperShellPath)?.title ?? draft?.title ?? "Paper"
    : null;
  const displayedTurnActive = aiTurnActive &&
    isCompanionTurnBusyOnThread(activeTurnIdRef.current, activeTurnContextRef.current, {
      storePath: companionStorePath,
      scopeKey: companionScopeKey,
    });
  void companionQueueVersion;
  const displayedThreadKey = `${companionStorePath}::${companionScopeKey}`;
  const displayedQueueState = companionQueuesRef.current.get(displayedThreadKey);
  const displayedCellWakes = selectThreadCellWakeItems(
    companionCellWakes,
    { storePath: companionStorePath, scopeKey: companionScopeKey },
    { cancelling: cancellingCellWakeIds, errors: cellWakeErrors, messages: displayedAiMessages }
  );
  // One shared prop bundle and one AiSidebar element serve every shell presentation.
  const companionProps = {
    pageTitle: paperShellTitle ?? draft?.title ?? "No note selected",
    contextPdfName: paperShellPath ? pdfReader?.fileName : undefined,
    scopeLabel: activeProjectWorkspace && !restoredWorkspaceScope ? "Choose conversation" : aiScopeLabel,
    tokenLabel: aiTokenLabel,
    activeScope: activeProjectWorkspace ? restoredWorkspaceScope ?? null : aiScope,
    scopeOptions: aiScopeOptions,
    keepConversation,
    onKeepConversationChange: handleKeepConversationChange,
    computerAccess: companionComputerAccess,
    onComputerAccessChange: handleComputerAccessChange,
    activeProviderLabel: aiProviderLabel,
    activeModelLabel: aiActiveModel,
    activeEffort: aiActiveEffort,
    pinnedCompanionModels,
    onTogglePinnedCompanionModel: handleTogglePinnedCompanionModel,
    onPinnedCompanionModelSelect: handlePinnedCompanionModelSelect,
    assistantLabel: aiAssistantLabel,
    messages: displayedAiMessages,
    composerResetKey: aiComposerResetKey,
    composerInjectKey: aiComposerInjectKey,
    initialComposerDraft: aiComposerSnapshotRef.current.draft,
    initialComposerAttachments: aiComposerSnapshotRef.current.attachments,
    disabled: !draft || !deepWorkReadyToSend,
    conversationStatus: activeProjectWorkspace && !deepWorkReadyToSend
      ? workspaceScopeChoiceRequired
        ? "Choose a Companion conversation to continue."
        : "Loading the Companion conversation…"
      : undefined,
    isTurnActive: displayedTurnActive,
    queuedMessages: [...displayedQueueState.waiting],
    queuePaused: displayedQueueState.paused,
    queueError: displayedQueueState.error,
    queueDispatching: displayedQueueState.dispatching,
    onRemoveQueuedMessage: (id: string) => handleRemoveQueuedMessage(displayedThreadKey, id),
    onResumeQueue: () => handleResumeCompanionQueue(displayedThreadKey),
    providers: aiProviders,
    activeProviderId: aiActiveProviderId,
    verboseEnabled: aiVerboseEnabled,
    systemPrompt: aiSystemPrompt,
    defaultSystemPrompt: aiDefaultSystemPrompt,
    onProviderChange: handleProviderChange,
    onModelChange: handleModelChange,
    onEffortChange: (effort: string) => void handleEffortChange(effort),
    onVerboseChange: (enabled: boolean) => void handleVerboseChange(enabled),
    onSystemPromptSave: persistAiSystemPrompt,
    fastLaneProviderId,
    fastLaneProviderLabel,
    fastLaneModelLabel: fastLaneModel,
    onFastLaneProviderChange: (providerId: string) => void handleFastLaneProviderChange(providerId),
    onFastLaneModelChange: (providerId: string, model: string) => void handleFastLaneModelChange(providerId, model),
    onSubmit: (prompt: string, attachments?: AiComposerAttachment[]) =>
      void handleAiSubmit(prompt, attachments, { origin: "composer" }),
    failedSend: aiFailedSend,
    cellWakes: displayedCellWakes,
    onCancelCellWake: (wakeId: string, interrupt: boolean) => void handleCancelCellWake(wakeId, interrupt),
    onRetryFailedSend: handleAiRetryFailedSend,
    onEditFailedSend: handleAiEditFailedSend,
    onCancel: handleAiCancel,
    onScopeChange: handleAiScopeChange,
    onComposerSnapshot: handleAiComposerSnapshot,
  } as const;
  const companionOverReader = Boolean(pdfReaderOpen);
  const companionSidebar = (
    <AiSidebar
      {...companionProps}
      mobile={!isWideViewport}
      onClose={companionOverReader || !isWideViewport ? () => setAiOpen(false) : undefined}
      elevateFloatingLayers={companionOverReader}
    />
  );

  return (
    <main className="h-screen overflow-hidden bg-background text-foreground" data-testid="app-shell" data-paper-inline={paperInline ? "true" : undefined} data-paper-dock={paperDock ? "true" : undefined}>
      {draft?.path && <InlineAiPopover pagePath={draft.path} onAsk={handleInlineAiAsk} onOpenCompanion={() => setAiOpen(true)} queueFull={displayedQueueState.waiting.length >= 3} queueBusy={displayedTurnActive || displayedQueueState.paused || displayedQueueState.waiting.length > 0} />}
      <PdfRecordPanel onOpenNote={(path) => { void closePdfReader().then((closed) => { if (closed) handleSidebarOpenPage(path); }); }} />
      <input
        ref={docxImportInputRef}
        type="file"
        accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        className="hidden"
        onChange={handleDocxImportFileChange}
        aria-hidden="true"
        tabIndex={-1}
      />
      <input
        ref={pagePackageImportInputRef}
        type="file"
        accept=".snpkg,application/vnd.smart-notes.page+zip"
        className="hidden"
        onChange={handlePagePackageImportFileChange}
        aria-hidden="true"
        tabIndex={-1}
      />
      <div className={cn("flex h-full min-h-0 flex-col", isMobileCompanionOpen && "hidden")}>
        <AppSettingsDialog
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          inkEngine={inkEngine}
          onInkEngineChange={handleInkEngineChange}
          onVaultRestored={async () => {
            setPendingVaultReload(null);
            await loadTree();
          }}
          onTreeRefresh={handleRemoteNotebookRegistered}
        />
        <OpenWorkspaceDialog
          open={openWorkspaceDialogOpen}
          onOpenChange={setOpenWorkspaceDialogOpen}
          onOpenWorkspace={handleOpenWorkspace}
        />
        <PrintSettingsDialog
          open={advancedPrintSettingsOpen}
          onOpenChange={setAdvancedPrintSettingsOpen}
          initialSettings={effectivePrintSettings}
          onSave={setSessionPrintSettings}
          onSetDefault={(settings) => {
            savePrintSettings(settings);
            setSessionPrintSettings(settings);
          }}
        />

        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Notebook rail — independently resizable and collapsible */}
          <aside
            ref={notebookRailRef}
            className={cn(
              "relative hidden min-h-0 shrink-0 border-r border-border bg-[color:var(--rail)] xl:flex xl:flex-col",
              notebookRailCollapsed ? "w-11" : ""
            )}
            style={notebookRailCollapsed ? undefined : { width: notebookRailWidth }}
            data-testid="notebook-rail-sidebar"
            onContextMenu={suppressSidebarChromeContextMenu}
            data-collapsed={notebookRailCollapsed ? "true" : "false"}
          >
            {notebookRailCollapsed ? (
              <div className="flex h-full flex-col items-center py-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Expand notebook rail"
                  data-testid="notebook-rail-expand"
                  onClick={() => setNotebookRailCollapsedAndStore(false)}
                >
                  <Menu className="size-4" />
                </Button>
              </div>
            ) : (
              <>
              <div
                role="separator"
                tabIndex={0}
                aria-orientation="vertical"
                aria-label="Resize notebook rail"
                aria-valuemin={NOTEBOOK_RAIL_MIN_WIDTH}
                aria-valuemax={NOTEBOOK_RAIL_MAX_WIDTH}
                aria-valuenow={notebookRailWidth}
                className="absolute inset-y-0 right-0 z-10 w-3 translate-x-1.5 cursor-col-resize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onPointerDown={handleNotebookRailResizeStart}
                onKeyDown={(event) => {
                  const width = sidebarWidthFromKey(event.key, notebookRailWidth, NOTEBOOK_RAIL_MIN_WIDTH, NOTEBOOK_RAIL_MAX_WIDTH, clampNotebookRailWidth);
                  if (width === null) return;
                  event.preventDefault();
                  setNotebookRailWidth(width);
                }}
                data-testid="notebook-rail-resize-handle"
              />
              <div className="min-h-0 flex-1">
                <Sidebar
                  sidebarLayout="rail"
                  bibliography={bibliographyController}
                  onCollapseRail={() => setNotebookRailCollapsedAndStore(true)}
                  variant="desktop"
                  tree={treeWithOverrides}
                  companionIndicators={companionSidebarIndicators}
                  isTreeLoading={isLoadingTree}
                  ghostVersions={ghostVersions}
                  activeNotebookPath={activeNotebookPath}
                  activeSectionPath={activeSectionPath}
                  activePagePath={activePagePath}
                  expandedNotebooks={expandedNotebooks}
                  expandedSections={expandedSections}
                  expandedPages={expandedPages}
                  onToggleNotebook={handleSidebarToggleNotebook}
                  onToggleSection={handleSidebarToggleSection}
                  onTogglePage={handleSidebarTogglePage}
                  onSelectNotebook={handleSidebarSelectNotebook}
                  onSelectSection={handleSidebarSelectSection}
                  onSelectRootPages={handleSidebarSelectRootPages}
                  onOpenPage={handleSidebarOpenPage}
                  onNestPage={handleSidebarNestPage}
                  onSetPageKeyNote={handleSidebarSetPageKeyNote}
                  onConvertPageType={handleConvertPageType}
                  onReorderPages={handleSidebarReorderPages}
                  onApplyPageDrop={handleSidebarApplyPageDrop}
                  onCrossContainerPageDrop={handleSidebarCrossContainerPageDrop}
                  onCreateNotebook={handleCreateNotebookDialog}
                  onOpenWorkspace={activeProjectWorkspace && !activeBoundWorkspace ? undefined : () => setOpenWorkspaceDialogOpen(true)}
                  onRevealNotebook={handleRevealNotebook}
                  onCreateSection={handleCreateSectionDialog}
                  inlineSectionPath={inlineSectionPath}
                  onCommitSectionName={handleCommitSectionName}
                  inlinePageTitlePath={inlinePageTitlePath}
                  onCommitPageTitle={handleCommitPageTitle}
                  onRenameNotebook={handleRenameNotebookDialog}
                  onDeleteNotebook={handleDeleteNotebookDialog}
                  onCloseNotebook={closeNotebook}
                  onOpenNotebook={openNotebook}
                  closedNotebooks={closedNotebooks}
                  pinnedNotebooks={pinnedNotebooks}
                  pinnedPages={pinnedPages}
                  onTogglePinnedNotebook={handleTogglePinnedNotebook}
                  onTogglePinnedPage={handleTogglePinnedPage}
                  notebookOrder={notebookOrder}
                  notebookGroups={notebookGroups}
                  archivedNotebooks={archivedNotebooks}
                  onReorderNotebooks={handleReorderNotebooks}
                  onCreateNotebookGroup={handleCreateNotebookGroup}
                  onRenameNotebookGroup={handleRenameNotebookGroup}
                  onDeleteNotebookGroup={handleDeleteNotebookGroup}
                  onToggleNotebookGroup={handleToggleNotebookGroup}
                  onMoveNotebookToGroup={handleMoveNotebookToGroup}
                  onArchiveNotebook={handleArchiveNotebook}
                  onUnarchiveNotebook={handleUnarchiveNotebook}
                  onCreatePage={handleCreatePageDialog}
                  onCreateMusicPage={handleCreateMusicDialog}
                  onCreateJupyterNotebook={handleCreateJupyterDialog}
                  onCreateLogPage={handleCreateLogDialog}
                  onCreateDesignPage={handleCreateDesignDialog}
                  onCreateSpreadsheetPage={handleCreateSpreadsheetDialog}
                  onLinkDesign={(initialPath) => { handleLinkDesign(initialPath); }}
                  onDirectCreatePage={handleDirectCreatePage}
                  onImportDocx={openDocxImportPicker}
                  onImportPagePackage={openPagePackageImportPicker}
                  onRenameSection={handleRenameSectionDialog}
                  onDeleteSection={handleDeleteSectionDialog}
                  onRenamePage={handleRenamePageDialog}
                  onMovePage={handleMovePageDialog}
                  onDeletePage={handleDeletePageDialog}
                  onTogglePageVersions={handleSidebarTogglePageVersions}
                  onPreviewGhostVersion={handleSidebarPreviewGhostVersion}
                  previewedVersionId={activeVersionPreview?.versionId ?? null}
                  onRestoreGhostVersion={handleSidebarRestoreGhostVersion}
                  onDismissGhostVersions={dismissGhostVersions}
                  onExportPage={() => void handleExportCurrentPage()}
                  onExportDocxPage={() => void handleExportCurrentPageDocx()}
                  onExportPagePackage={() => void handleExportCurrentPagePackage()}
                />
              </div>
              </>
            )}
          </aside>

          {/* Page tree pane — resizable, independently collapsible */}
          <aside
            ref={treeSidebarRailRef}
            className={cn(
              "relative hidden min-h-0 shrink-0 border-r border-border bg-surface xl:flex xl:flex-col",
              treeSidebarCollapsed && "w-11"
            )}
            style={treeSidebarCollapsed ? undefined : { width: treeSidebarWidth }}
            data-testid="tree-sidebar-rail"
            onContextMenu={suppressSidebarChromeContextMenu}
            data-collapsed={treeSidebarCollapsed ? "true" : "false"}
          >
            {treeSidebarCollapsed ? (
              <div className="flex h-full flex-col items-center py-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Expand page tree"
                  data-testid="tree-sidebar-expand"
                  onClick={() => setTreeCollapsed(false)}
                >
                  <PanelLeft className="size-4" />
                </Button>
              </div>
            ) : (
              <>
                <div
                  role="separator"
                  tabIndex={0}
                  aria-orientation="vertical"
                  aria-label="Resize page tree"
                  aria-valuemin={TREE_SIDEBAR_MIN_WIDTH}
                  aria-valuemax={TREE_SIDEBAR_MAX_WIDTH}
                  aria-valuenow={treeSidebarWidth}
                  className="absolute inset-y-0 right-0 z-10 w-3 translate-x-1.5 cursor-col-resize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onPointerDown={handleTreeSidebarResizeStart}
                  onKeyDown={(event) => {
                    const width = sidebarWidthFromKey(event.key, treeSidebarWidth, TREE_SIDEBAR_MIN_WIDTH, TREE_SIDEBAR_MAX_WIDTH, clampTreeSidebarWidth);
                    if (width === null) return;
                    event.preventDefault();
                    setTreeSidebarWidth(width);
                  }}
                  data-testid="tree-sidebar-resize-handle"
                />
                <div className="min-h-0 flex-1">
                  <Sidebar
                    sidebarLayout="page-tree"
                    bibliography={bibliographyController}
                    variant="desktop"
                    tree={treeWithOverrides}
                    companionIndicators={companionSidebarIndicators}
                    isTreeLoading={isLoadingTree}
                    ghostVersions={ghostVersions}
                    activeNotebookPath={activeNotebookPath}
                    activeSectionPath={activeSectionPath}
                    activePagePath={activePagePath}
                    expandedNotebooks={pageTreeExpandedNotebooks}
                    expandedSections={expandedSections}
                    expandedPages={expandedPages}
                    onToggleNotebook={handleSidebarToggleNotebook}
                    onToggleSection={handleSidebarToggleSection}
                    onTogglePage={handleSidebarTogglePage}
                    onSelectNotebook={handleSidebarSelectNotebook}
                    onSelectSection={handleSidebarSelectSection}
                    onOpenPage={handleSidebarOpenPage}
                    onNestPage={handleSidebarNestPage}
                    onSetPageKeyNote={handleSidebarSetPageKeyNote}
                    onConvertPageType={handleConvertPageType}
                    onReorderPages={handleSidebarReorderPages}
                    onApplyPageDrop={handleSidebarApplyPageDrop}
                    onCrossContainerPageDrop={handleSidebarCrossContainerPageDrop}
                    onCreateNotebook={handleCreateNotebookDialog}
                    onOpenWorkspace={activeProjectWorkspace && !activeBoundWorkspace ? undefined : () => setOpenWorkspaceDialogOpen(true)}
                    onRevealNotebook={handleRevealNotebook}
                    onCreateSection={handleCreateSectionDialog}
                    inlineSectionPath={inlineSectionPath}
                    onCommitSectionName={handleCommitSectionName}
                    inlinePageTitlePath={inlinePageTitlePath}
                    onCommitPageTitle={handleCommitPageTitle}
                    onRenameNotebook={handleRenameNotebookDialog}
                    onDeleteNotebook={handleDeleteNotebookDialog}
                    onCloseNotebook={closeNotebook}
                    onOpenNotebook={openNotebook}
                    closedNotebooks={closedNotebooks}
                    pinnedNotebooks={pinnedNotebooks}
                    pinnedPages={pinnedPages}
                    onTogglePinnedNotebook={handleTogglePinnedNotebook}
                    onTogglePinnedPage={handleTogglePinnedPage}
                    notebookOrder={notebookOrder}
                    notebookGroups={notebookGroups}
                    archivedNotebooks={archivedNotebooks}
                    onReorderNotebooks={handleReorderNotebooks}
                    onCreateNotebookGroup={handleCreateNotebookGroup}
                    onRenameNotebookGroup={handleRenameNotebookGroup}
                    onDeleteNotebookGroup={handleDeleteNotebookGroup}
                    onToggleNotebookGroup={handleToggleNotebookGroup}
                    onMoveNotebookToGroup={handleMoveNotebookToGroup}
                    onArchiveNotebook={handleArchiveNotebook}
                    onUnarchiveNotebook={handleUnarchiveNotebook}
                    onCreatePage={handleCreatePageDialog}
                    onCreateMusicPage={handleCreateMusicDialog}
                    onCreateJupyterNotebook={handleCreateJupyterDialog}
                    onCreateLogPage={handleCreateLogDialog}
                    onCreateDesignPage={handleCreateDesignDialog}
                    onCreateSpreadsheetPage={handleCreateSpreadsheetDialog}
                    onLinkDesign={(initialPath) => {
                      handleLinkDesign(initialPath);
                    }}
                    onDirectCreatePage={handleDirectCreatePage}
                    onImportDocx={openDocxImportPicker}
                    onImportPagePackage={openPagePackageImportPicker}
                    onRenameSection={handleRenameSectionDialog}
                    onDeleteSection={handleDeleteSectionDialog}
                    onRenamePage={handleRenamePageDialog}
                    onMovePage={handleMovePageDialog}
                    onDeletePage={handleDeletePageDialog}
                    onTogglePageVersions={handleSidebarTogglePageVersions}
                    onPreviewGhostVersion={handleSidebarPreviewGhostVersion}
                    previewedVersionId={activeVersionPreview?.versionId ?? null}
                    onRestoreGhostVersion={handleSidebarRestoreGhostVersion}
                    onDismissGhostVersions={dismissGhostVersions}
                    onCollapseTree={collapseTreeSidebar}
                    onExportPage={() => void handleExportCurrentPage()}
                    onExportDocxPage={() => void handleExportCurrentPageDocx()}
                    onExportPagePackage={() => void handleExportCurrentPagePackage()}
                  />
                </div>
              </>
            )}
          </aside>

          <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface" data-testid="page-main">
            <TopBar
              header={buildHeaderContext(activeSelection, tree)}
              saveLabel={saveLabel}
              saveState={saveState}
              isViewingVersion={Boolean(versionPreview)}
              syncConnectionState={syncConnectionState}
              isReloading={isReloading}
              hasPendingPageReload={hasPendingPageReload}
              hasPendingVaultReload={hasPendingVaultReload}
              isAiOpen={aiOpen}
              isAiReady={companionIconReady}
              isAiWorking={companionIconWorking}
              canCreateSection={Boolean(activeSelection.notebook) && activeNotebookPath !== BIBLIOGRAPHY_PATH}
              canCreatePage={Boolean(activeCreateTarget) && activeNotebookPath !== BIBLIOGRAPHY_PATH}
              canExportPage={canExportCurrentTextPage}
              canRefreshNote={Boolean(draft) && !activeVersionPreview}
              isRefreshingNote={isRefreshingNote}
              onRefreshNote={() => void handleRefreshNote()}
              onReload={handleReload}
              onOpenSearch={openSearchModal}
              onOpenSidebar={() => setSidebarOpen(true)}
              onToggleAi={() => {
                // SN-281: inside the reading-shell dock the host owns Companion.
                if (paperDock) window.parent.postMessage({ type: "paper-toggle-companion" }, window.location.origin);
                else setAiOpen((current) => !current);
              }}
              onOpenSettings={() => setSettingsOpen(true)}
              onExportPage={() => void handleExportCurrentPage()}
              onPrintPage={() => void handlePrintCurrentPage()}
              onOpenAdvancedPrintSettings={() => setAdvancedPrintSettingsOpen(true)}
              onCreateNotebook={handleCreateNotebookDialog}
              onCreateSection={() => {
                if (!activeSelection.notebook) {
                  return;
                }
                void handleCreateSectionDialog(activeSelection.notebook.path);
              }}
              onCreatePage={() => {
                if (activeCreateTarget) handleCreatePageDialog(activeCreateTarget);
              }}
              onCreateMusicPage={() => {
                if (activeCreateTarget) handleCreateMusicDialog(activeCreateTarget);
              }}
              onCreateJupyterPage={() => {
                if (activeCreateTarget) handleCreateJupyterDialog(activeCreateTarget);
              }}
              onCreateDesignPage={() => {
                if (!activeCreateTarget) {
                  return;
                }
                handleCreateDesignDialog(activeCreateTarget);
              }}
              onCreateSpreadsheetPage={() => {
                if (!activeCreateTarget) return;
                handleCreateSpreadsheetDialog(activeCreateTarget);
              }}
              onLinkDesign={() => {
                const notebook = activeSelection.notebook;
                handleLinkDesign(notebook?.rootPath ?? undefined);
              }}
              onOpenCapture={openCaptureDialog}
              onOpenWorkspace={activeProjectWorkspace && !activeBoundWorkspace ? undefined : () => setOpenWorkspaceDialogOpen(true)}
            />
            {draft && isBibliographyPath(draft.path) && (() => {
              // SN-292 (#7): context bar under the standard header.
              const topic = paperBackTarget({ paperPath: draft.path, tree, referringPath: paperReturnPath, previousPath: paperTopicPath });
              return <div className="flex min-h-9 flex-wrap items-center gap-x-5 gap-y-1 bg-surface px-4 py-1.5 text-xs text-muted-foreground xl:pl-10" data-testid="paper-ownership">
                <button type="button" className="min-h-11 rounded-sm hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:no-underline disabled:opacity-60 xl:min-h-0" disabled={!topic} onClick={() => { if (!topic) return; goBackToTopic(topic); }} data-testid="paper-back-to-topic">Back to topic</button>
                <span>Bibliography · shared paper page</span>
              </div>;
            })()}
            <div className="flex min-h-0 flex-1 flex-col">
            {activeVersionPreview ? (
              <VersionPreviewBanner
                versionTs={activeVersionPreview.versionTs}
                onExit={exitVersionPreview}
              />
            ) : hasPendingPageReload && pendingPageReload?.source === "file" ? (
              // AC8 (SN-84): prominent banner when a companion API write has updated the page on disk.
              <PageChangedBanner onReload={handleReload} />
            ) : null}
            {draft ? (
              draft.noteType === "spreadsheet" ? (
                <SpreadsheetPageView
                  key={`${draft.path}:${spreadsheetReloadNonce}:${activeVersionPreview?.versionId ?? "live"}`}
                  pagePath={draft.path}
                  title={draft.title}
                  readOnly={Boolean(activeVersionPreview)}
                  previewWorkbookJson={activeVersionPreview?.content}
                  handleRef={spreadsheetPageRef}
                  onOpenSidebar={() => setSidebarOpen(true)}
                  onSaveStatusChange={(status) => {
                    if (activeVersionPreview) return;
                    if (status === "saving") setSaveState("saving");
                    else if (status === "saved") setSaveState("saved");
                    else if (status === "error") setSaveState("error");
                    else setSaveState("dirty");
                  }}
                />
              ) : draft.noteType === "log" ? (
                <LogPageView
                  key={`${draft.path}:${logReloadNonce}`}
                  pagePath={draft.path}
                  title={draft.title}
                  leading={
                    <button
                      data-testid="log-sidebar-toggle"
                      onClick={() => setSidebarOpen(true)}
                      className="flex size-7 shrink-0 items-center justify-center rounded text-muted-foreground transition hover:bg-surface hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      aria-label="Open sidebar"
                    >
                      <Menu className="size-4" />
                    </button>
                  }
                  focusedShellHref={focusedLogUrl(draft.path)}
                />
              ) : draft.noteType === "jupyter" ? (
                // SN-360: alerts only here — Lab hosts live in the height-bearing
                // jupyter surface below so flex min-h-0 flex-1 is restored.
                null
              ) : draft.noteType === "app" ? (
                <AppPageView
                  key={draft.path}
                  pagePath={draft.path}
                  title={draft.title}
                  bodyHtml={draft.content}
                  onOpenSidebar={() => setSidebarOpen(true)}
                  reloadRequestNonce={appReloadRequestNonce}
                  onOpenPage={handleAppOpenPage}
                  onCompanionSend={handleAppCompanionSend}
                />
              ) : draft.noteType === "design" ? (
                <DesignPageView
                  key={`${draft.path}:${designReloadNonce}`}
                  inkEngine={inkEngine}
                  inkHandleRef={designInkRef}
                  pagePath={draft.path}
                  title={draft.title}
                  bodyHtml={draft.content}
                  designLinked={Boolean(draft.designLinked)}
                  sourceMissing={Boolean(draft.sourceMissing)}
                  resolvedDiskPath={draft.resolvedDiskPath}
                  onOpenSidebar={() => setSidebarOpen(true)}
                  onRevealSource={
                    draft.designLinked ? () => void handleRevealDesignSource() : undefined
                  }
                  onRelinkSource={
                    draft.designLinked ? () => void handleRelinkDesign() : undefined
                  }
                  onLinkFromSource={
                    !draft.designLinked && activeSelection.notebook?.isPortable
                      ? () =>
                          handleLinkDesign(
                            activeSelection.notebook?.rootPath ?? draft.resolvedDiskPath ?? undefined,
                            draft.path
                          )
                      : undefined
                  }
                  onBodyChange={
                    activeVersionPreview || draft.sourceMissing
                      ? undefined
                      : (content) => updateDraft({ content })
                  }
                  comments={extractComments(draft.metadata ?? {})}
                  onCommentsChange={
                    activeVersionPreview || draft.sourceMissing
                      ? undefined
                      : (comments) => void persistPageComments(comments)
                  }
                  onSaveStatusChange={(status) => {
                    if (activeVersionPreview) return;
                    if (status === "saving") setSaveState("saving");
                    else if (status === "saved") setSaveState("saved");
                    else if (status === "error") setSaveState("error");
                    else setSaveState("idle");
                  }}
                />
              ) : draft.noteType === "ink" || draft.noteType === "music" ? (
                <InkCanvas
                  key={`${draft.path}:${inkReloadNonce}:${activeVersionPreview?.versionId ?? "live"}:${inkEngine}`}
                  inkEngine={inkEngine}
                  handleRef={inkCanvasRef}
                  pagePath={draft.path}
                  title={draft.title}
                  music={draft.noteType === "music"}
                  readOnly={Boolean(activeVersionPreview)}
                  previewSidecarJson={activeVersionPreview?.content}
                  onOpenSidebar={() => setSidebarOpen(true)}
                  musicSiblings={draft.noteType === "music" ? activeMusicSiblings : undefined}
                  musicPageIndex={draft.noteType === "music" ? activeMusicPageIndex : undefined}
                  musicPlaying={activeMusicAnchor !== null && playingMusicAnchor === activeMusicAnchor && !activeVersionPreview}
                  onMusicPlayingChange={activeMusicAnchor && !activeVersionPreview ? (playing) => setPlayingMusicAnchor(playing ? activeMusicAnchor : null) : undefined}
                  onAddMusicPage={draft.noteType === "music" && !activeVersionPreview ? handleCreateMusicContinuation : undefined}
                  onNavigateMusicPage={draft.noteType === "music" && !activeVersionPreview ? (pagePath) => { void openPage(pagePath); } : undefined}
                  onDeleteMusicPage={draft.noteType === "music" && !activeVersionPreview ? () => handleDeletePageDialog(draft.path, draft.title) : undefined}
                  musicDensity={draft.noteType === "music" ? normalizeMusicDensity(draft.metadata?.[MUSIC_DENSITY_METADATA_KEY]) : undefined}
                  musicDensityPending={musicDensityPending}
                  onMusicDensityChange={draft.noteType === "music" && !activeVersionPreview ? handleMusicDensityChange : undefined}
                  onSaveStatusChange={(status) => {
                    if (activeVersionPreview) return;
                    if (status === "saving") setSaveState("saving");
                    else if (status === "saved") setSaveState("saved");
                    else if (status === "error") setSaveState("error");
                    else setSaveState("idle");
                  }}
                />
              ) : (
              <EditorPanel
                draft={draft}
                editorRef={editorRef}
                annotationLayerRef={annotationLayerRef}
                inkEngine={inkEngine}
                readOnly={Boolean(activeVersionPreview)}
                previewContent={activeVersionPreview?.content}
                previewAnnotationsJson={activeVersionPreview?.annotationsContent ?? undefined}
                onTitleCommit={handleCommitPageTitle}
                focusPageTitle={inlinePageTitlePath === draft.path}
                onContentChange={(content) => updateDraft({ content })}
                onAttachPaper={!paperInline && !isBibliographyPath(draft.path) && !activeVersionPreview ? () => { paperCaretRef.current = editorRef.current?.getSelectionPosition() ?? null; setPaperAttachOpen(true); } : undefined}
                onPromotePdf={!paperInline && !isBibliographyPath(draft.path) && !activeVersionPreview ? (target) => setPromotePdfTarget(target) : undefined}
                onPersistAttachment={persistEditorAttachment}
                onSelectionContextChange={setAiSectionContext}
                onPdfAttachmentOpen={openPdfReader}
                onAnnotationSaveStatusChange={(status) => {
                  if (activeVersionPreview) return;
                  if (status === "saving") setSaveState("saving");
                  else if (status === "saved") setSaveState("saved");
                  else if (status === "error") setSaveState("error");
                }}
                onCommentsChange={persistPageComments}
                onPageLinesChange={(next) => {
                  if (activeVersionPreview) return;
                  void handlePageLinesChange(next);
                }}
                onMainFlowWidthChange={(next) => {
                  if (activeVersionPreview) return;
                  void handleMainFlowWidthChange(next);
                }}
              />
              )
            ) : (
              <EmptyState
                activeNotebook={activeSelection.notebook}
                activeSection={activeSelection.section}
                onCreateNotebook={handleCreateNotebookDialog}
                onCreatePage={() => {
                  if (activeCreateTarget) handleCreatePageDialog(activeCreateTarget);
                }}
                onOpenCapture={openCaptureDialog}
              />
            )}
            {/*
              SN-348/SN-360: keep-alive Lab frames. While a Jupyter page is open the
              surface owns flex min-h-0 flex-1 height; inactive hosts stay laid out
              (visibility/absolute) instead of display:none so mobile/PWA does not
              collapse the embed or freeze kernel WebSockets. Away from Jupyter the
              surface is hidden (display:none) so note pages reclaim the canvas.
            */}
            {(draft?.noteType === "jupyter" || jupyterFrameCache.length > 0) ? (
              <div
                data-testid="jupyter-surface"
                className={cn(
                  draft?.noteType === "jupyter"
                    ? "relative flex min-h-0 flex-1 flex-col"
                    : "hidden"
                )}
              >
                {draft?.noteType === "jupyter" && (malformedBoundWorkspace || boundWorkspaceFailed) ? (
                  <div role="alert" className="border-b border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                    {malformedBoundWorkspace
                      ? "The saved Deep Work folder binding is invalid. Showing this page's notebook; unlink it or choose another folder."
                      : JUPYTER_PAGE_WORKSPACE_FALLBACK_MESSAGE}
                  </div>
                ) : null}
                {jupyterFrameCache.map((entry) => {
                  const visible = draft?.noteType === "jupyter" && entry.identity === activeJupyterFrameIdentity;
                  return (
                    <div
                      key={`${entry.identity}:${entry.generation}`}
                      data-testid="jupyter-frame-host"
                      aria-hidden={!visible}
                      className={jupyterFrameHostClassName(visible)}
                    >
                      <JupyterNotebookView
                        pagePath={entry.pagePath}
                        title={entry.title}
                        workspace={entry.workspace}
                        isActive={visible}
                        onOpenSidebar={visible ? () => setSidebarOpen(true) : undefined}
                        onBack={visible ? (
                          activeProjectWorkspace?.returnUrl
                            ? () => returnToAscentVector("workspace")
                            : activeProjectWorkspace && openedWorkspace
                              ? handleLeaveOpenedWorkspace
                              : undefined
                        ) : undefined}
                        backLabel={visible ? (
                          activeProjectWorkspace?.returnUrl
                            ? "Return to Ascent Vector"
                            : activeProjectWorkspace && openedWorkspace
                              ? "Back to notes"
                              : undefined
                        ) : undefined}
                        onViewDiff={visible && workspaceSession?.returnUrl ? () => returnToAscentVector("diff") : undefined}
                        onUnlinkFolder={visible && (boundWorkspaceRequest || malformedBoundWorkspace) ? () => void handleUnlinkJupyterFolder() : undefined}
                        onWorkspaceLaunchError={visible && activeBoundWorkspace ? handleJupyterWorkspaceLaunchError : undefined}
                        // SN-348: the view only reports focus/session while visible and
                        // clears both in effect cleanup when hidden, so no guard here.
                        onFocusChange={setActiveJupyterFocus}
                        onWorkspaceReady={setWorkspaceSession}
                        externalReload={visible ? (
                          activeProjectWorkspace ? workspaceDocumentReload
                            : vaultNotebookSync?.pagePath === entry.pagePath ? vaultNotebookSync : null
                        ) : null}
                        externalRemoved={visible && activeProjectWorkspace ? workspaceDocumentRemoved : null}
                        externalConflict={visible && activeProjectWorkspace ? workspaceDocumentConflict : null}
                        externalRun={visible && activeProjectWorkspace ? workspaceCellRun : null}
                        externalFollow={visible && activeProjectWorkspace ? workspaceFollow : null}
                        externalReveal={
                          visible && jupyterReveal &&
                          jupyterReveal.pagePath === entry.pagePath &&
                          (!jupyterReveal.workspaceRoot || sameDeepWorkRootPath(jupyterReveal.workspaceRoot, entry.workspace?.rootPath))
                            ? jupyterReveal
                            : null
                        }
                        onRevealResult={handleJupyterRevealResult}
                        followCompanion={followCompanion}
                        onFollowCompanionChange={visible && activeProjectWorkspace ? setFollowCompanion : undefined}
                        companionCommands={visible && activeProjectWorkspace ? companionCommands : undefined}
                        companionEditing={visible && Boolean(activeProjectWorkspace) && companionEditingFrame}
                        onClearCompanionCommands={() => setCompanionCommands([])}
                        onAskInCompanion={visible ? handleJupyterAskInCompanion : undefined}
                      />
                    </div>
                  );
                })}
              </div>
            ) : null}
            </div>
          </div>

          {aiOpen && isWideViewport ? (
            <aside
              ref={aiSidebarRailRef}
              className={cn(
                "min-h-0 shrink-0 border-l border-border bg-[color:var(--rail)] xl:flex xl:flex-col",
                companionOverReader
                  ? "fixed inset-y-0 right-0 z-[var(--z-companion-rail)] shadow-lg"
                  : "relative hidden"
              )}
              // Over the immersive reader the rail is position:fixed, but it still
              // uses the same persisted width + clamps as the notebook companion so
              // width carries between presentations (SN-161).
              style={{ width: paperShellPath && paperLayout.mode === "split"
                ? Math.max(paperLayout.notesWidth ?? 0, Math.round(viewportWidth * 0.55))
                : aiSidebarWidth }}
              data-testid={companionOverReader ? "pdf-reader-ai-sidebar" : "ai-sidebar-rail"}
              aria-label={companionOverReader ? "Smart Notes AI" : undefined}
            >
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize AI sidebar"
                className="absolute inset-y-0 left-0 z-10 w-3 -translate-x-1.5 cursor-col-resize"
                onPointerDown={handleAiSidebarResizeStart}
                data-testid="ai-sidebar-resize-handle"
              />
              {companionSidebar}
            </aside>
          ) : null}
        </div>
      </div>

      <PaperAttachDialog
        open={paperAttachOpen}
        onOpenChange={setPaperAttachOpen}
        tree={tree}
        vaultName={vaultRoot.split(/[\\/]/).filter(Boolean).pop() || "Bibliography"}
        pagePdfChips={draft && !isBibliographyPath(draft.path) ? listPagePdfChips(draft.content) : []}
        defaultHomeNotebookPath={activeNotebookPath ?? ""}
        onAttach={attachPaperToCurrentPage}
        onCreate={createAndAttachPaper}
      />
      {promotePdfTarget ? (
        <PromotePdfDialog
          open
          onOpenChange={(open) => { if (!open) setPromotePdfTarget(null); }}
          tree={tree}
          fileName={promotePdfTarget.fileName}
          href={promotePdfTarget.href}
          defaultHomeNotebookPath={activeNotebookPath ?? ""}
          onConfirm={async (input) => {
            await promotePdfToPaper(input);
            setPromotePdfTarget(null);
            if (pdfReaderOpen && pdfReader?.href === input.href) {
              await closePdfReader();
            }
          }}
        />
      ) : null}
      {/* Mobile sidebar sheet — drill-down: rail → section pages */}
      <Sheet open={sidebarOpen} onOpenChange={(open) => {
        setSidebarOpen(open);
        if (open) { setMobileSheetView("rail"); setMobileDrillSectionPath(null); setMobileDrillNotebookPath(null); }
      }}>
        <SheetContent side="left" className="flex w-[92vw] max-w-[360px] flex-col border-r border-border bg-[color:var(--rail)] p-0">
          {mobileSheetView === "rail" ? (
            <>
              <SheetHeader className="shrink-0 border-b border-border px-4 py-3">
                <SheetTitle className="font-serif text-2xl">Notes</SheetTitle>
              </SheetHeader>
              <Sidebar
                sidebarLayout="rail"
                bibliography={bibliographyController}
                tree={treeWithOverrides}
                companionIndicators={companionSidebarIndicators}
                isTreeLoading={isLoadingTree}
                activeNotebookPath={activeNotebookPath}
                activeSectionPath={activeSectionPath}
                activePagePath={activePagePath}
                expandedNotebooks={expandedNotebooks}
                expandedSections={expandedSections}
                expandedPages={expandedPages}
                onToggleNotebook={handleSidebarToggleNotebook}
                onToggleSection={handleSidebarToggleSection}
                onTogglePage={handleSidebarTogglePage}
                onSelectNotebook={handleSidebarSelectNotebook}
                onSelectSection={(path) => {
                  handleSidebarSelectSection(path);
                  drillToMobileSection(path);
                }}
                onSelectRootPages={(path) => {
                  handleSidebarSelectRootPages(path);
                  drillToMobileRoot(path);
                }}
                onOpenPage={(path) => { handleSidebarOpenPage(path); setSidebarOpen(false); }}
                onNestPage={handleSidebarNestPage}
                onSetPageKeyNote={handleSidebarSetPageKeyNote}
                onConvertPageType={handleConvertPageType}
                onReorderPages={handleSidebarReorderPages}
                onApplyPageDrop={handleSidebarApplyPageDrop}
                onCrossContainerPageDrop={handleSidebarCrossContainerPageDrop}
                onCreateNotebook={handleCreateNotebookDialog}
                onOpenWorkspace={activeProjectWorkspace && !activeBoundWorkspace ? undefined : () => setOpenWorkspaceDialogOpen(true)}
                onRevealNotebook={handleRevealNotebook}
                onCreateSection={handleCreateSectionDialog}
                inlineSectionPath={inlineSectionPath}
                onCommitSectionName={handleCommitSectionName}
                inlinePageTitlePath={inlinePageTitlePath}
                onCommitPageTitle={handleCommitPageTitle}
                onRenameNotebook={handleRenameNotebookDialog}
                onDeleteNotebook={handleDeleteNotebookDialog}
                onCloseNotebook={closeNotebook}
                onOpenNotebook={openNotebook}
                closedNotebooks={closedNotebooks}
                pinnedNotebooks={pinnedNotebooks}
                pinnedPages={pinnedPages}
                onTogglePinnedNotebook={handleTogglePinnedNotebook}
                onTogglePinnedPage={handleTogglePinnedPage}
                notebookOrder={notebookOrder}
                notebookGroups={notebookGroups}
                archivedNotebooks={archivedNotebooks}
                onReorderNotebooks={handleReorderNotebooks}
                onCreateNotebookGroup={handleCreateNotebookGroup}
                onRenameNotebookGroup={handleRenameNotebookGroup}
                onDeleteNotebookGroup={handleDeleteNotebookGroup}
                onToggleNotebookGroup={handleToggleNotebookGroup}
                onMoveNotebookToGroup={handleMoveNotebookToGroup}
                onArchiveNotebook={handleArchiveNotebook}
                onUnarchiveNotebook={handleUnarchiveNotebook}
                onCreatePage={handleCreatePageDialog}
                onCreateMusicPage={handleCreateMusicDialog}
                onCreateJupyterNotebook={handleCreateJupyterDialog}
                onCreateLogPage={handleCreateLogDialog}
                onCreateDesignPage={handleCreateDesignDialog}
                onCreateSpreadsheetPage={handleCreateSpreadsheetDialog}
                onLinkDesign={(initialPath) => { handleLinkDesign(initialPath); }}
                onDirectCreatePage={handleDirectCreatePage}
                onImportDocx={openDocxImportPicker}
                onImportPagePackage={openPagePackageImportPicker}
                onRenameSection={handleRenameSectionDialog}
                onDeleteSection={handleDeleteSectionDialog}
                onRenamePage={handleRenamePageDialog}
                onMovePage={handleMovePageDialog}
                onDeletePage={handleDeletePageDialog}
                ghostVersions={ghostVersions}
                onTogglePageVersions={handleSidebarTogglePageVersions}
                onPreviewGhostVersion={handleSidebarPreviewGhostVersion}
                previewedVersionId={activeVersionPreview?.versionId ?? null}
                onRestoreGhostVersion={handleSidebarRestoreGhostVersion}
                onDismissGhostVersions={dismissGhostVersions}
                onExportPage={() => void handleExportCurrentPage()}
                onExportDocxPage={() => void handleExportCurrentPageDocx()}
                onExportPagePackage={() => void handleExportCurrentPagePackage()}
              />
            </>
          ) : (
            <>
              <SheetHeader className="shrink-0 border-b border-border px-4 py-2">
                <div className="flex items-center gap-2">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={backToMobileRail}
                    aria-label="Back to notebooks"
                    data-testid="mobile-drill-back"
                  >
                    <ArrowLeft className="size-4" />
                  </Button>
                  <SheetTitle className="truncate text-base font-medium">{mobileDrilledSectionName}</SheetTitle>
                </div>
              </SheetHeader>
              <div className="min-h-0 flex-1 bg-surface">
                <Sidebar
                  sidebarLayout="page-tree"
                  bibliography={bibliographyController}
                  tree={treeWithOverrides}
                  companionIndicators={companionSidebarIndicators}
                  pageScope={mobileDrillNotebookPath ? { notebookPath: mobileDrillNotebookPath, sectionPath: mobileDrillSectionPath } : null}
                  isTreeLoading={isLoadingTree}
                  activeNotebookPath={activeNotebookPath}
                  activeSectionPath={activeSectionPath}
                  activePagePath={activePagePath}
                  expandedNotebooks={expandedNotebooks}
                  expandedSections={expandedSections}
                  expandedPages={expandedPages}
                  onToggleNotebook={handleSidebarToggleNotebook}
                  onToggleSection={handleSidebarToggleSection}
                  onTogglePage={handleSidebarTogglePage}
                  onSelectNotebook={handleSidebarSelectNotebook}
                  onSelectSection={handleSidebarSelectSection}
                  onOpenPage={(path) => { handleSidebarOpenPage(path); setSidebarOpen(false); }}
                  onNestPage={handleSidebarNestPage}
                  onSetPageKeyNote={handleSidebarSetPageKeyNote}
                  onConvertPageType={handleConvertPageType}
                  onReorderPages={handleSidebarReorderPages}
                  onApplyPageDrop={handleSidebarApplyPageDrop}
                  onCrossContainerPageDrop={handleSidebarCrossContainerPageDrop}
                  onCreateNotebook={handleCreateNotebookDialog}
                  onOpenWorkspace={activeProjectWorkspace && !activeBoundWorkspace ? undefined : () => setOpenWorkspaceDialogOpen(true)}
                  onRevealNotebook={handleRevealNotebook}
                  onCreateSection={handleCreateSectionDialog}
                  inlineSectionPath={inlineSectionPath}
                  onCommitSectionName={handleCommitSectionName}
                  inlinePageTitlePath={inlinePageTitlePath}
                  onCommitPageTitle={handleCommitPageTitle}
                  onRenameNotebook={handleRenameNotebookDialog}
                  onDeleteNotebook={handleDeleteNotebookDialog}
                  onCloseNotebook={closeNotebook}
                  onOpenNotebook={openNotebook}
                  closedNotebooks={closedNotebooks}
                  pinnedNotebooks={pinnedNotebooks}
                  pinnedPages={pinnedPages}
                  onTogglePinnedNotebook={handleTogglePinnedNotebook}
                  onTogglePinnedPage={handleTogglePinnedPage}
                  notebookOrder={notebookOrder}
                  notebookGroups={notebookGroups}
                  archivedNotebooks={archivedNotebooks}
                  onReorderNotebooks={handleReorderNotebooks}
                  onCreateNotebookGroup={handleCreateNotebookGroup}
                  onRenameNotebookGroup={handleRenameNotebookGroup}
                  onDeleteNotebookGroup={handleDeleteNotebookGroup}
                  onToggleNotebookGroup={handleToggleNotebookGroup}
                  onMoveNotebookToGroup={handleMoveNotebookToGroup}
                  onArchiveNotebook={handleArchiveNotebook}
                  onUnarchiveNotebook={handleUnarchiveNotebook}
                  onCreatePage={handleCreatePageDialog}
                  onCreateMusicPage={handleCreateMusicDialog}
                  onCreateJupyterNotebook={handleCreateJupyterDialog}
                  onCreateLogPage={handleCreateLogDialog}
                  onCreateDesignPage={handleCreateDesignDialog}
                  onCreateSpreadsheetPage={handleCreateSpreadsheetDialog}
                  onLinkDesign={(initialPath) => { handleLinkDesign(initialPath); }}
                  onDirectCreatePage={handleDirectCreatePage}
                  onImportDocx={openDocxImportPicker}
                  onImportPagePackage={openPagePackageImportPicker}
                  onRenameSection={handleRenameSectionDialog}
                  onDeleteSection={handleDeleteSectionDialog}
                  onRenamePage={handleRenamePageDialog}
                  onMovePage={handleMovePageDialog}
                  onDeletePage={handleDeletePageDialog}
                  ghostVersions={ghostVersions}
                  onTogglePageVersions={handleSidebarTogglePageVersions}
                  onPreviewGhostVersion={handleSidebarPreviewGhostVersion}
                  previewedVersionId={activeVersionPreview?.versionId ?? null}
                  onRestoreGhostVersion={handleSidebarRestoreGhostVersion}
                  onDismissGhostVersions={dismissGhostVersions}
                  onExportPage={() => void handleExportCurrentPage()}
                  onExportDocxPage={() => void handleExportCurrentPageDocx()}
                  onExportPagePackage={() => void handleExportCurrentPagePackage()}
                />
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>

      <MobileAiSheet
        open={aiOpen && !isWideViewport}
        onOpenChange={setAiOpen}
        overReader={companionOverReader}
      >
        {companionSidebar}
      </MobileAiSheet>

      <SearchModal
        open={searchOpen}
        query={searchQuery}
        results={searchResults}
        isServerFallback={isShowingServerSearch}
        fallbackState={serverSearchState}
        onOpenChange={handleSearchOpenChange}
        onQueryChange={setSearchQuery}
        onSelectResult={handleSearchResultSelect}
      />

      {pdfReader ? (
        <ImmersivePdfReader
          key={pdfReader.href}
          inkEngine={inkEngine}
          inkFlushRef={pdfReaderInkFlushRef}
          href={pdfReader.href}
          fileName={pdfReader.fileName}
          onClose={closePdfReader}
          open={pdfReaderOpen}
          companionOpen={pdfReaderOpen && aiOpen}
          companionAnswerReady={companionIconReady}
          companionWorking={companionIconWorking}
          onToggleCompanion={() => setAiOpen((current) => !current)}
          onPageChange={handlePdfReaderPageChange}
          insetRight={paperShellPath ? paperLayout.readerInsetRight : 0}
          modal={!paperShellPath || paperLayout.mode !== "split"}
          notesPanel={paperShellPath ? { open: paperLayout.mode !== "hidden", onToggle: togglePaperNotes } : undefined}
          recordDestinationPath={paperShellPath ?? draft?.path}
          onSaveAsPaper={
            !paperShellPath && draft && !isBibliographyPath(draft.path)
              ? () => setPromotePdfTarget({ href: pdfReader.href, fileName: pdfReader.fileName })
              : undefined
          }
        />
      ) : null}

      {paperShellPath && pdfReaderOpen ? (
        <div className="paper-reading-topbar" data-testid="paper-reading-topbar">
          {/* SN-366: the reader's own close is hidden in the shell, so this is the return to the paper notes. */}
          <button type="button" data-testid="paper-reading-back-to-paper" onClick={() => void (async () => {
            const paperPath = paperShellPath;
            if (!(await closePdfReader())) return;
            if (draft?.path === paperPath) return;
            // PDF opened from a referring page's chip: land on the paper, keeping that page as its topic.
            const referring = activePagePathRef.current;
            if (referring && !isBibliographyPath(referring)) {
              setPaperReturnPath(referring);
              rememberPaperReturnScroll(referring);
            }
            void openPage(paperPath);
          })()}>
            <ArrowLeft className="size-3.5" aria-hidden="true" /> Back to paper
          </button>
          <button type="button" data-testid="paper-reading-back" onClick={() => void (async () => {
            if (!(await closePdfReader())) return;
            if (draft?.path !== paperShellPath) return;
            const topic = paperBackTarget({ paperPath: paperShellPath, tree, referringPath: paperReturnPath, previousPath: paperTopicPath });
            if (topic) goBackToTopic(topic);
          })()}>Back to topic</button>
          <button type="button" data-testid="paper-reading-companion" aria-pressed={aiOpen} onClick={() => setAiOpen((current) => !current)}>
            <Sparkles className="size-3.5" aria-hidden="true" /> Companion
          </button>
        </div>
      ) : null}

      {paperShellPath && (paperDockActivated || paperShellError) ? (
        <PaperNotesDock
          paperPath={paperShellPath}
          title={paperShellTitle ?? "Paper"}
          // A failed save keeps the notes visible so the error and editor are reachable.
          layout={paperShellError && paperLayout.mode === "hidden"
            ? paperShellLayout({ viewportWidth, notesWidth: paperNotesWidth, notesOpen: true, overlayOpen: true })
            : paperLayout}
          preferredWidth={paperNotesWidth}
          frameReady={paperFrameReady}
          error={paperShellError}
          frameRef={paperFrameRef}
          onHide={togglePaperNotes}
          onWidthCommit={commitPaperNotesWidth}
        />
      ) : null}

      <CreateNotebookDialog
        open={createNotebookDialogOpen}
        onOpenChange={setCreateNotebookDialogOpen}
        onCreateVaultNotebook={handleCreateVaultNotebookFromDialog}
        onRemoteRegistered={handleRemoteNotebookRegistered}
        isSubmitting={isDialogSubmitting}
        error={createNotebookError}
      />

      <LinkDesignSourceDialog
        open={linkDesignDialog.open}
        mode={linkDesignDialog.mode}
        initialPath={linkDesignDialog.initialPath}
        replaceCurrent={Boolean(linkDesignDialog.replacePath)}
        onOpenChange={(open) =>
          setLinkDesignDialog((current) => ({
            ...current,
            open,
          }))
        }
        onConfirm={handleConfirmLinkDesignSource}
      />

      <Dialog open={dialogState !== null} onOpenChange={(open) => !open && closeDialog()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{dialogTitle(dialogState)}</DialogTitle>
            <DialogDescription>{dialogDescription(dialogState)}</DialogDescription>
          </DialogHeader>

          {dialogState?.kind === "deleteNotebook" ||
          dialogState?.kind === "deleteSection" ||
          dialogState?.kind === "deletePage" ||
          dialogState?.kind === "confirmRemoteReload" ? (
            <p className="text-sm text-muted-foreground">{deleteDialogCopy(dialogState)}</p>
          ) : dialogState?.kind === "movePage" ? (
            <div className="space-y-2">
              <label className="text-sm font-medium text-foreground">Destination section</label>
              <select
                value={dialogSelectValue}
                onChange={(event) => setDialogSelectValue(event.target.value)}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none ring-offset-background focus-visible:ring-2 focus-visible:ring-ring"
                data-testid="move-page-select"
              >
                {allSections.map((section) => (
                  <option key={section.sectionPath} value={section.sectionPath}>
                    {section.notebookName} / {section.sectionName}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <Input
              value={dialogValue}
              onChange={(event) => setDialogValue(event.target.value)}
              autoFocus
              data-testid="dialog-input"
            />
          )}

          <DialogFooter>
            <Button variant="outline" onClick={closeDialog} disabled={isDialogSubmitting}>
              Cancel
            </Button>
            <Button
              variant={
                dialogState?.kind === "deleteNotebook" ||
                dialogState?.kind === "deleteSection" ||
                dialogState?.kind === "deletePage" ||
                dialogState?.kind === "confirmRemoteReload"
                  ? "destructive"
                  : "default"
              }
              onClick={() => void handleDialogSubmit()}
              disabled={isDialogSubmitting || isDialogInvalid(dialogState, dialogValue, dialogSelectValue)}
            >
              {isDialogSubmitting ? <LoaderCircle className="size-4 animate-spin" /> : dialogActionLabel(dialogState)}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={captureDialog.open}
        onOpenChange={(open) => setCaptureDialog((current) => current.isSubmitting ? current : { ...current, open })}
      >
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Quick capture</DialogTitle>
            <DialogDescription>
              Capture a thought now. Choose where it goes before saving.
            </DialogDescription>
          </DialogHeader>

          {captureDialog.savedPagePath ? (
            <div className="grid gap-2" role="status" data-testid="capture-saved">
              <p className="font-medium text-foreground">Saved</p>
              <p className="text-sm text-muted-foreground">You can keep working here.</p>
            </div>
          ) : (
          <div className="grid gap-4">
            <p className="text-sm text-muted-foreground" data-testid="capture-destination-summary">
              Saving to <span className="font-medium text-foreground">{currentCaptureDestination}</span>
            </p>
            <div className="space-y-2">
              <label htmlFor="capture-content" className="text-sm font-medium text-foreground">Content</label>
              <Textarea
                id="capture-content"
                autoFocus
                value={captureDialog.content}
                onChange={(event) =>
                  setCaptureDialog((current) => ({
                    ...current,
                    content: event.target.value,
                    error: null,
                  }))
                }
                className="min-h-[260px] rounded border-border bg-background/70 px-4 py-3 text-base leading-6"
                placeholder="Paste text, links, or copied AI output."
                data-testid="capture-content-input"
              />
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="space-y-2">
                <label htmlFor="capture-title" className="text-sm font-medium text-foreground">Title (optional)</label>
                <Input
                  id="capture-title"
                  value={captureDialog.title}
                  onChange={(event) =>
                    setCaptureDialog((current) => ({
                      ...current,
                      title: event.target.value,
                      error: null,
                    }))
                  }
                  data-testid="capture-title-input"
                />
              </div>
              <div className="space-y-2">
                <label htmlFor="capture-destination" className="text-sm font-medium text-foreground">Destination</label>
                <select
                  id="capture-destination"
                  value={captureDialog.destination}
                  onChange={(event) =>
                    setCaptureDialog((current) => ({
                      ...current,
                      destination: event.target.value as "inbox" | "page",
                      error: null,
                    }))
                  }
                  className="flex h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-base outline-none ring-offset-background focus-visible:ring-2 focus-visible:ring-ring sm:h-10 sm:text-sm"
                  data-testid="capture-destination-select"
                >
                  <option value="inbox">Inbox</option>
                  <option value="page">New page</option>
                </select>
              </div>
            </div>

            {captureDialog.destination === "inbox" ? (
              <div className="space-y-2">
                <label htmlFor="capture-notebook" className="text-sm font-medium text-foreground">Notebook</label>
                <select
                  id="capture-notebook"
                  value={captureDialog.notebookPath}
                  onChange={(event) =>
                    setCaptureDialog((current) => ({
                      ...current,
                      notebookPath: event.target.value,
                      error: null,
                    }))
                  }
                  className="flex h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-base outline-none ring-offset-background focus-visible:ring-2 focus-visible:ring-ring sm:h-10 sm:text-sm"
                  data-testid="capture-notebook-select"
                >
                  {tree.map((notebook) => (
                    <option key={notebook.path} value={notebook.path}>
                      {notebook.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="space-y-2">
                <label htmlFor="capture-section" className="text-sm font-medium text-foreground">Section</label>
                <select
                  id="capture-section"
                  value={captureDialog.sectionPath}
                  onChange={(event) =>
                    setCaptureDialog((current) => ({
                      ...current,
                      sectionPath: event.target.value,
                      error: null,
                    }))
                  }
                  className="flex h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-base outline-none ring-offset-background focus-visible:ring-2 focus-visible:ring-ring sm:h-10 sm:text-sm"
                  data-testid="capture-section-select"
                >
                  {allSections.map((section) => (
                    <option key={section.sectionPath} value={section.sectionPath}>
                      {section.notebookName} / {section.sectionName}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
          )}

          {captureDialog.error && (
            <p role="alert" className="text-sm text-foreground" data-testid="capture-error">
              {captureDialog.error}
            </p>
          )}

          <DialogFooter>
            {captureDialog.savedPagePath ? (
              <>
                <Button className="min-h-11 sm:min-h-0" variant="outline" onClick={() => void handleOpenSavedCapture()} disabled={captureDialog.isSubmitting} data-testid="capture-open-btn">
                  {captureDialog.isSubmitting ? <LoaderCircle className="size-4 animate-spin" /> : "Open"}
                </Button>
                <Button id="capture-done" className="min-h-11 sm:min-h-0" disabled={captureDialog.isSubmitting} onClick={() => setCaptureDialog((current) => ({ ...current, open: false, savedPagePath: null, error: null }))} data-testid="capture-done-btn">
                  Done
                </Button>
              </>
            ) : (
            <>
            <Button
              className="min-h-11 sm:min-h-0"
              variant="ghost"
              onClick={() => {
                clearQuickCaptureDraft(window.localStorage);
                setCaptureDialog((current) => ({ ...current, open: false, captureId: null, content: "", error: null }));
              }}
              disabled={captureDialog.isSubmitting}
              data-testid="capture-discard-btn"
            >
              Discard draft
            </Button>
            <Button
              className="min-h-11 sm:min-h-0"
              variant="outline"
              onClick={() => setCaptureDialog((current) => ({ ...current, open: false }))}
              disabled={captureDialog.isSubmitting}
              data-testid="capture-cancel-btn"
            >
              Close
            </Button>
            <Button
              className="min-h-11 sm:min-h-0"
              onClick={() => void handleCaptureSubmit()}
              disabled={
                captureDialog.isSubmitting ||
                !captureDialog.content.trim() ||
                (captureDialog.destination === "page" && !allSections.some((section) => section.sectionPath === captureDialog.sectionPath)) ||
                (captureDialog.destination === "inbox" && Boolean(captureDialog.notebookPath) && !tree.some((notebook) => notebook.path === captureDialog.notebookPath))
              }
              data-testid="capture-submit-btn"
            >
              {captureDialog.isSubmitting ? (
                <LoaderCircle className="size-4 animate-spin" />
              ) : captureDialog.error ? (
                "Retry save"
              ) : (
                "Save"
              )}
            </Button>
            </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}

/** SN-289: frequent shell actions use 44px targets below xl; desktop chrome stays compact. */
const SHELL_PRIMARY_ACTION_CLASS = "size-11 shrink-0 xl:size-8";

function shellStatusToneClass(tone: ShellStatusTone): string {
  switch (tone) {
    case "error":
      return "border-destructive/60 bg-destructive/10 text-destructive";
    case "pending":
      return "border-border bg-surface text-foreground";
    case "attention":
      return "border-accent/40 bg-accent/10 text-accent";
    default:
      return "border-border bg-surface text-muted-foreground";
  }
}

function TopBar({
  header,
  saveLabel,
  saveState,
  isViewingVersion,
  syncConnectionState,
  isReloading,
  hasPendingPageReload,
  hasPendingVaultReload,
  isAiOpen,
  isAiReady,
  isAiWorking,
  canCreateSection,
  canCreatePage,
  canExportPage,
  canRefreshNote,
  isRefreshingNote,
  onRefreshNote,
  onReload,
  onOpenSearch,
  onOpenSidebar,
  onToggleAi,
  onOpenSettings,
  onExportPage,
  onPrintPage,
  onOpenAdvancedPrintSettings,
  onCreateNotebook,
  onCreateSection,
  onCreatePage,
  onCreateMusicPage,
  onCreateJupyterPage,
  onCreateDesignPage,
  onCreateSpreadsheetPage,
  onLinkDesign,
  onOpenCapture,
  onOpenWorkspace,
}: {
  header: { title: string; subtitle: string | null };
  saveLabel: string;
  saveState: SaveState;
  isViewingVersion: boolean;
  syncConnectionState: SyncConnectionState;
  isReloading: boolean;
  hasPendingPageReload: boolean;
  hasPendingVaultReload: boolean;
  isAiOpen: boolean;
  isAiReady: boolean;
  isAiWorking: boolean;
  canCreateSection: boolean;
  canCreatePage: boolean;
  canExportPage: boolean;
  canRefreshNote: boolean;
  isRefreshingNote: boolean;
  onRefreshNote: () => void;
  onReload: () => void;
  onOpenSearch: () => void;
  onOpenSidebar: () => void;
  onToggleAi: () => void;
  onOpenSettings: () => void;
  onExportPage: () => void;
  onPrintPage: () => void;
  onOpenAdvancedPrintSettings: () => void;
  onCreateNotebook: () => void;
  onCreateSection: () => void;
  onCreatePage: () => void;
  onCreateMusicPage: () => void;
  onCreateJupyterPage: () => void;
  onCreateDesignPage: () => void;
  onCreateSpreadsheetPage: () => void;
  onLinkDesign: () => void;
  onOpenCapture: () => void;
  onOpenWorkspace?: () => void;
}) {
  const connection = useConnectionStatus();
  const connectionLost = connection.status === "lost";
  const syncConnected = syncConnectionState === "connected";
  const syncLabel = connectionLost
    ? connection.message ?? "Write failed"
    : syncConnected
      ? "Connected / Idle"
      : syncConnectionState === "connecting"
        ? "Connecting"
        : "Disconnected";
  const shellStatus = getShellStatusSummary({
    connectionLost,
    connectionMessage: connection.message,
    syncConnectionState,
    saveState,
    saveLabel,
    hasPendingPageReload,
    hasPendingVaultReload,
    isViewingVersion,
  });
  const pendingReload = hasPendingPageReload || hasPendingVaultReload;
  const reloadLabel = hasPendingPageReload
    ? "Reload latest page changes"
    : hasPendingVaultReload
      ? "Reload vault structure"
      : "Refresh note from saved version";
  const reloadDisabled =
    isReloading || isRefreshingNote || (!canRefreshNote && !pendingReload);

  return (
    <>
    <header
      className="flex h-11 shrink-0 items-center justify-between gap-1.5 border-b border-border bg-background/95 pl-1 pr-2 backdrop-blur md:h-14 md:gap-2 md:pl-2 md:pr-4 xl:h-[var(--desktop-chrome-height)] xl:pr-3"
      data-print-chrome="true"
    >
      <div className="flex min-w-0 flex-1 items-center gap-1.5 xl:gap-1.5">
        <Button
          variant="ghost"
          size="icon"
          className={cn(SHELL_PRIMARY_ACTION_CLASS, "xl:hidden")}
          onClick={onOpenSidebar}
          aria-label="Open menu"
          data-testid="open-sidebar-btn"
        >
          <Menu className="size-4" />
        </Button>
        <div className="flex min-w-0 items-center gap-2 md:gap-3 xl:gap-2">
          <div className="hidden size-10 items-center justify-center rounded border border-border bg-surface sm:flex xl:size-8">
            <NotebookPen className="size-4 text-accent xl:size-3.5" />
          </div>
          <div className="min-w-0">
            <p className="truncate font-serif text-base md:text-lg xl:text-base">{header.title}</p>
            {header.subtitle ? (
              <p className="truncate text-[11px] text-muted-foreground xl:text-[10px]">{header.subtitle}</p>
            ) : null}
          </div>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1 md:gap-2 xl:gap-1">
        {/* Phone: one text-bearing status chip (SN-289). Desktop keeps separate sync/save chips. */}
        <div
          className={cn(
            "flex max-w-[7.5rem] items-center gap-1 rounded border px-1.5 py-1 text-[11px] font-medium md:hidden",
            shellStatusToneClass(shellStatus.tone)
          )}
          data-testid="shell-status-chip"
          role="status"
          aria-live="polite"
          title={shellStatus.label}
          aria-label={shellStatus.label}
        >
          {shellStatus.tone === "error" ? (
            <WifiOff className="size-3 shrink-0" aria-hidden="true" />
          ) : shellStatus.tone === "attention" ? (
            <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
          ) : shellStatus.tone === "ok" ? (
            <CheckCircle2 className="size-3 shrink-0" aria-hidden="true" />
          ) : (
            <LoaderCircle className="size-3 shrink-0 animate-spin" aria-hidden="true" />
          )}
          <span className="truncate">{shellStatus.shortLabel}</span>
        </div>

        {connectionLost ? (
          <div
            className="hidden items-center gap-1.5 rounded border border-destructive/60 bg-destructive/10 px-2 py-1 text-xs font-medium text-destructive md:flex"
            data-testid="connection-lost-indicator"
            role="status"
            aria-live="polite"
            title={connection.message ?? undefined}
          >
            <WifiOff className="size-3.5 shrink-0" />
            <span>{connection.message}</span>
          </div>
        ) : null}
        <div
          className={cn(
            "hidden items-center gap-1.5 rounded border px-2 py-1 text-xs md:flex",
            syncConnected
              ? "border-border bg-surface text-muted-foreground"
              : "border-destructive/40 bg-destructive/10 text-destructive"
          )}
          data-testid="sync-state-indicator"
          role="status"
          aria-live="polite"
          title={syncLabel}
        >
          {syncConnected ? <CheckCircle2 className="size-3.5" /> : <WifiOff className="size-3.5" />}
          <span>{syncLabel}</span>
        </div>
        <div
          className="hidden rounded border border-border bg-surface px-3 py-1 text-xs text-muted-foreground md:block xl:px-2 xl:text-[11px]"
          data-testid="save-status"
        >
          {saveLabel}
        </div>

        <Button
          variant="ghost"
          size="icon"
          className={SHELL_PRIMARY_ACTION_CLASS}
          onClick={onOpenSearch}
          aria-label="Open search"
          data-testid="open-search-btn"
        >
          <Search className="size-4" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className={SHELL_PRIMARY_ACTION_CLASS}
          onClick={onOpenCapture}
          aria-label="Open capture"
          data-testid="capture-btn"
        >
          <Inbox className="size-4" />
        </Button>
        <Button
          variant={isAiOpen ? "default" : "ghost"}
          size="icon"
          onClick={onToggleAi}
          aria-label={
            isAiOpen
              ? "Close Companion"
              : isAiReady
                ? "Open Companion — answer ready"
                : isAiWorking
                  ? "Open Companion — working"
                  : "Open Companion"
          }
          data-testid="ai-toggle-btn"
          className={cn(
            SHELL_PRIMARY_ACTION_CLASS,
            "relative",
            isAiOpen &&
              "bg-[color:var(--accent)] text-[color:var(--accent-foreground)] hover:bg-[color:var(--accent)]/90",
            !isAiOpen && isAiReady && "bg-accent/10 text-accent hover:bg-accent/15"
          )}
        >
          <Sparkles className="size-4" />
          {/* SN-211: closed-panel companion affordance. Ready is a solid accent dot
              (attention); working is a quiet, slower muted pulse that yields to
              reduced-motion. Both clear once the companion is opened. */}
          {isAiReady ? (
            <span
              className="absolute right-1.5 top-1.5 size-2 rounded-full bg-accent xl:right-1 xl:top-1"
              role="status"
              aria-live="polite"
              aria-label="Companion answer ready"
              data-testid="companion-ready-indicator"
            />
          ) : isAiWorking ? (
            <span
              className="absolute right-1.5 top-1.5 size-2 rounded-full bg-muted-foreground/70 animate-pulse motion-reduce:animate-none xl:right-1 xl:top-1"
              aria-hidden="true"
              data-testid="companion-working-indicator"
            />
          ) : null}
        </Button>

        <div className="hidden items-center gap-1 xl:flex" data-testid="desktop-primary-actions">
          <Button variant="ghost" size="icon" className={SHELL_PRIMARY_ACTION_CLASS} onClick={onCreateNotebook} aria-label="New notebook" title="New notebook">
            <Plus className="size-4" />
          </Button>
          {onOpenWorkspace ? <Button variant="ghost" size="icon" className={SHELL_PRIMARY_ACTION_CLASS} onClick={onOpenWorkspace} aria-label="Open workspace…" title="Open workspace…">
            <FolderOpen className="size-4" />
          </Button> : null}
          <Button variant="ghost" size="icon" className={SHELL_PRIMARY_ACTION_CLASS} onClick={onExportPage} disabled={!canExportPage} aria-label="Export page as HTML" title="Export page as HTML">
            <Download className="size-4" />
          </Button>
          <Button variant="ghost" size="icon" className={cn(SHELL_PRIMARY_ACTION_CLASS, pendingReload && "bg-accent/10 text-accent hover:bg-accent/15")} onClick={pendingReload ? onReload : onRefreshNote} disabled={reloadDisabled} aria-label={reloadLabel} title={reloadLabel}>
            {isReloading || isRefreshingNote ? <LoaderCircle className="size-4 animate-spin" /> : <RotateCw className="size-4" />}
          </Button>
          <Button variant="ghost" size="icon" className={SHELL_PRIMARY_ACTION_CLASS} onClick={onPrintPage} disabled={!canExportPage} aria-label="Print page" title="Print page">
            <Printer className="size-4" />
          </Button>
          <Button variant="ghost" size="icon" className={SHELL_PRIMARY_ACTION_CLASS} onClick={onOpenSettings} aria-label="Settings" title="Settings">
            <Settings className="size-4" />
          </Button>
        </div>

        <DropdownMenu>
          <DropdownMenuTrigger
            className={cn(
              "relative inline-flex items-center justify-center gap-1 rounded-lg text-foreground/80 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              SHELL_PRIMARY_ACTION_CLASS,
              "w-auto min-w-11 px-2 xl:min-w-8 xl:px-1.5",
              pendingReload && "bg-accent/10 text-accent hover:bg-accent/15"
            )}
            aria-label="More"
            data-testid="shell-more-menu"
            data-shell-more="true"
          >
            <MoreHorizontal className="size-4" />
            <span className="text-xs font-medium xl:sr-only">More</span>
            {pendingReload ? (
              <span
                className="absolute right-1 top-1 size-2 rounded-full bg-accent"
                aria-hidden="true"
                data-testid={
                  hasPendingPageReload
                    ? "pending-page-reload-indicator"
                    : "pending-vault-reload-indicator"
                }
              />
            ) : null}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-[13.5rem]">
            <DropdownMenuItem onClick={onCreateNotebook} data-testid="create-notebook-menu-item">
              <Plus className="mr-2 size-3.5" />
              New notebook
            </DropdownMenuItem>
            {onOpenWorkspace ? (
              <DropdownMenuItem
                onClick={onOpenWorkspace}
                data-testid="open-workspace-menu-item"
              >
                <FolderOpen className="mr-2 size-3.5" />
                Open workspace…
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem onClick={onCreateSection} disabled={!canCreateSection}>
              New section
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onCreatePage} disabled={!canCreatePage}>
              New page
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onCreateMusicPage} disabled={!canCreatePage} data-testid="create-music-menu-item">
              New music page
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onCreateJupyterPage} disabled={!canCreatePage}>
              New Jupyter notebook
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onCreateDesignPage} disabled={!canCreatePage}>
              New design page
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={onCreateSpreadsheetPage}
              disabled={!canCreatePage}
              data-testid="create-spreadsheet-menu-item"
            >
              <Table2 className="mr-2 size-3.5 text-chart-2" />
              New spreadsheet
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onLinkDesign} data-testid="link-design-menu-item">
              <Link2 className="mr-2 size-3.5" />
              Link design…
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {canExportPage ? (
              <>
                <DropdownMenuItem onClick={onExportPage} data-testid="export-page-btn">
                  <Download className="mr-2 size-3.5" />
                  Export page as HTML
                </DropdownMenuItem>
                <DropdownMenuItem onClick={onPrintPage} data-testid="print-page-btn">
                  <Printer className="mr-2 size-3.5" />
                  Print page
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={onOpenAdvancedPrintSettings}
                  data-testid="print-advanced-settings-item"
                >
                  Advanced print settings…
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            ) : null}
            <DropdownMenuItem
              onClick={pendingReload ? onReload : onRefreshNote}
              disabled={reloadDisabled}
              data-testid="reload-btn"
            >
              {isReloading || isRefreshingNote ? (
                <LoaderCircle className="mr-2 size-3.5 animate-spin" />
              ) : (
                <RotateCw className="mr-2 size-3.5" />
              )}
              {reloadLabel}
            </DropdownMenuItem>
            {pendingReload ? (
              <DropdownMenuItem disabled data-testid="reload-status-indicator">
                <AlertTriangle className="mr-2 size-3.5 text-accent" />
                {hasPendingPageReload ? "Remote note update available" : "Vault structure changed"}
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onOpenSettings} data-testid="app-settings-trigger">
              <Settings className="mr-2 size-3.5" />
              Settings
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
    </>
  );
}

/**
 * SN-373: per-thread companion dot on a page or section sidebar row. Mirrors the
 * SN-211 companion-icon language: working = quiet muted pulse (reduced-motion
 * aware, decorative); ready = solid --accent attention dot announced politely.
 */
function CompanionThreadDot({ status, testId }: { status: CompanionThreadIndicatorStatus | null; testId: string }) {
  if (status === "ready") {
    return (
      <span
        className="size-2 shrink-0 rounded-full bg-accent"
        role="status"
        aria-live="polite"
        aria-label="Companion answer ready"
        title="Companion answer ready"
        data-testid={testId}
        data-companion-indicator="ready"
      />
    );
  }
  if (status === "working") {
    return (
      <span
        className="size-2 shrink-0 rounded-full bg-muted-foreground/70 animate-pulse motion-reduce:animate-none"
        aria-hidden="true"
        title="Companion working"
        data-testid={testId}
        data-companion-indicator="working"
      />
    );
  }
  return null;
}

export function InlineSectionName({ path, name, onCommit, kind = "section" }: { path: string; name: string; onCommit: (path: string, name: string) => Promise<void>; kind?: "section" | "page" }) {
  const [value, setValue] = React.useState(name);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const cancelCommitRef = React.useRef(false);
  React.useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    let selected = false;
    let frame = 0;
    const selectWhenVisible = () => {
      if (selected || (!input.getClientRects().length && typeof IntersectionObserver !== "undefined")) return;
      selected = true;
      input.focus();
      input.select();
      // The tree selection update can rerender the controlled input after this
      // layout effect. Reapply the untouched default selection after paint.
      frame = window.requestAnimationFrame(() => {
        if (document.activeElement === input && input.value === name) input.select();
      });
    };
    selectWhenVisible();
    const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(selectWhenVisible);
    observer?.observe(input);
    return () => {
      observer?.disconnect();
      window.cancelAnimationFrame(frame);
    };
  }, [name]);
  return (
    <input
      ref={inputRef}
      className="min-w-0 flex-1 rounded-sm border border-input bg-background px-1 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      data-testid={`${kind}-name-input-${path}`}
      aria-label={kind === "section" ? "Section name" : "Page name"}
      value={value}
      onChange={(event) => setValue(event.target.value)}
      onClick={(event) => event.stopPropagation()}
      onBlur={() => {
        if (cancelCommitRef.current) { cancelCommitRef.current = false; return; }
        void onCommit(path, value);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); }
        if (event.key === "Escape") { cancelCommitRef.current = true; setValue(name); void onCommit(path, name); event.currentTarget.blur(); }
      }}
    />
  );
}

/** SN-324: page-pane scope — a section, or the notebook root (sectionPath null). */
export type SidebarPageScope = { notebookPath: string; sectionPath: string | null };

/**
 * SN-365: Bibliography state owned by the shell so the page pane's paper count (page-tree
 * layout) can open the Bibliography mounted in the notebook rail (dual-pane nav).
 */
export type SidebarBibliographyController = {
  open: boolean;
  filterPage: { path: string; title: string } | null;
  setOpen: (open: boolean) => void;
  setFilterPage: (page: { path: string; title: string } | null) => void;
  showPagePapers: (page: VaultPage) => void;
  /** Bumped by showPagePapers; the rail scrolls the Bibliography into view once per bump. */
  revealNonce: number;
  takeReveal: () => boolean;
};

const SECTION_TAB_TOKENS = ["--chart-1", "--chart-2", "--chart-3", "--chart-4", "--chart-5"] as const;

/** SN-324: OneNote-style section tab colour, derived deterministically from design-system chart tokens. */
export function sectionTabColor(sectionPath: string): string {
  let hash = 0;
  for (let index = 0; index < sectionPath.length; index += 1) {
    hash = (hash * 31 + sectionPath.charCodeAt(index)) >>> 0;
  }
  return `var(${SECTION_TAB_TOKENS[hash % SECTION_TAB_TOKENS.length]})`;
}

/** SN-324: the rail lists a synthetic "Notebook pages" row for root pages (or as the only target of a section-less notebook). */
export function notebookHasRootPagesRow(notebook: Pick<VaultNotebook, "pages" | "sections">): boolean {
  return notebook.pages.length > 0 || notebook.sections.length === 0;
}

export const NOTEBOOK_ROOT_PAGES_LABEL = "Notebook pages";

export const Sidebar = React.memo(function Sidebar({
  sidebarLayout = "unified",
  onCollapseRail,
  pageScope,
  bibliography,
  onSelectRootPages,
  variant = "mobile",
  tree,
  isTreeLoading = false,
  activeNotebookPath,
  activeSectionPath,
  activePagePath,
  expandedNotebooks,
  expandedSections,
  expandedPages,
  closedNotebooks,
  pinnedNotebooks,
  pinnedPages,
  onTogglePinnedNotebook,
  onTogglePinnedPage,
  notebookOrder,
  notebookGroups,
  archivedNotebooks,
  onReorderNotebooks,
  onCreateNotebookGroup,
  onRenameNotebookGroup,
  onDeleteNotebookGroup,
  onToggleNotebookGroup,
  onMoveNotebookToGroup,
  onArchiveNotebook,
  onUnarchiveNotebook,
  onToggleNotebook,
  onToggleSection,
  onTogglePage,
  onSelectNotebook,
  onSelectSection,
  onOpenPage,
  onNestPage,
  onSetPageKeyNote,
  onConvertPageType,
  onReorderPages,
  onApplyPageDrop,
  onCrossContainerPageDrop,
  onCreateNotebook,
  onOpenWorkspace,
  onRevealNotebook,
  onCreateSection,
  inlineSectionPath,
  onCommitSectionName,
  inlinePageTitlePath,
  onCommitPageTitle,
  onRenameNotebook,
  onDeleteNotebook,
  onCloseNotebook,
  onOpenNotebook,
  onCreatePage,
  onCreateMusicPage,
  onCreateJupyterNotebook,
  onCreateLogPage,
  onCreateDesignPage,
  onCreateSpreadsheetPage,
  onLinkDesign,
  onDirectCreatePage,
  onImportDocx,
  onImportPagePackage,
  onRenameSection,
  onDeleteSection,
  onRenamePage,
  onMovePage,
  onDeletePage,
  ghostVersions,
  onTogglePageVersions,
  onPreviewGhostVersion,
  previewedVersionId,
  onRestoreGhostVersion,
  onDismissGhostVersions,
  onCollapseTree,
  onExportPage,
  onExportDocxPage,
  onExportPagePackage,
  companionIndicators,
}: {
  sidebarLayout?: "unified" | "rail" | "page-tree";
  /** SN-373: per-page / per-section companion working/ready dots. */
  companionIndicators?: CompanionSidebarIndicators;
  onCollapseRail?: () => void;
  /** Page-tree layout only; defaults to the active notebook/section. */
  pageScope?: SidebarPageScope | null;
  /** SN-365: shared Bibliography state (dual-pane); falls back to local state when absent. */
  bibliography?: SidebarBibliographyController;
  onSelectRootPages?: (notebookPath: string) => void;
  variant?: "desktop" | "mobile";
  tree: VaultNotebook[];
  isTreeLoading?: boolean;
  activeNotebookPath: string | null;
  activeSectionPath: string | null;
  activePagePath: string | null;
  expandedNotebooks: Set<string>;
  expandedSections: Set<string>;
  expandedPages: Set<string>;
  closedNotebooks: Set<string>;
  pinnedNotebooks: Set<string>;
  pinnedPages: Set<string>;
  onTogglePinnedNotebook: (path: string) => void;
  onTogglePinnedPage: (path: string) => void;
  notebookOrder: string[];
  notebookGroups: NotebookGroup[];
  archivedNotebooks: Set<string>;
  onReorderNotebooks: (sourcePath: string, targetPath: string) => void;
  onCreateNotebookGroup: (name: string) => void;
  onRenameNotebookGroup: (id: string, name: string) => void;
  onDeleteNotebookGroup: (id: string) => void;
  onToggleNotebookGroup: (id: string) => void;
  onMoveNotebookToGroup: (notebookPath: string, groupId: string | null) => void;
  onArchiveNotebook: (path: string) => void;
  onUnarchiveNotebook: (path: string) => void;
  onToggleNotebook: (path: string) => void;
  onToggleSection: (path: string) => void;
  onTogglePage: (path: string) => void;
  onSelectNotebook: (path: string) => void;
  onSelectSection: (path: string) => void;
  onOpenPage: (pagePath: string) => void;
  onNestPage: (pagePath: string, parentId: string | null) => Promise<void>;
  onSetPageKeyNote: (pagePath: string, keyNote: boolean, role?: "recipe" | "notebook_instructions") => Promise<void>;
  onConvertPageType: (pagePath: string, noteType: "text" | "music") => Promise<void>;
  onReorderPages: (sectionPath: string, orderedIds: string[]) => Promise<void>;
  onApplyPageDrop: (
    sectionPath: string,
    pagePath: string,
    parentId: string | null,
    orderedIds: string[]
  ) => Promise<void>;
  onCrossContainerPageDrop: (
    sourcePath: string,
    sourceContainerPath: string,
    targetSectionPath: string,
    targetPagePath: string | null,
    dropSide: "before" | "after" | null
  ) => Promise<void>;
  onCreateNotebook: () => void;
  onOpenWorkspace?: () => void;
  onRevealNotebook: (notebookPath: string) => void | Promise<void>;
  onCreateSection: (notebookPath: string, notebookName: string) => void;
  inlineSectionPath: string | null;
  onCommitSectionName: (path: string, name: string) => Promise<void>;
  inlinePageTitlePath: string | null;
  onCommitPageTitle: (path: string, title: string) => Promise<void>;
  onRenameNotebook: (path: string, name: string, isPortable?: boolean) => void;
  onDeleteNotebook: (path: string, name: string, isPortable?: boolean) => void;
  onCloseNotebook: (path: string) => void;
  onOpenNotebook: (path: string) => void;
  onCreatePage: (target: CreatePageTarget) => void;
  onCreateMusicPage: (target: CreatePageTarget) => void;
  onCreateJupyterNotebook: (target: CreatePageTarget) => void;
  onCreateLogPage: (target: CreatePageTarget) => void;
  onCreateDesignPage: (target: CreatePageTarget) => void;
  onCreateSpreadsheetPage: (target: CreatePageTarget) => void;
  onLinkDesign: (initialPath?: string) => void;
  onDirectCreatePage: (target: CreatePageTarget) => Promise<void>;
  onImportDocx: (sectionPath: string) => void;
  onImportPagePackage: (sectionPath: string) => void;
  onRenameSection: (path: string, name: string, notebookPath: string) => void;
  onDeleteSection: (path: string, name: string) => void;
  onRenamePage: (pagePath: string, title: string) => void;
  onMovePage: (pagePath: string, title: string, currentSectionPath: string) => void;
  onDeletePage: (pagePath: string, title: string) => void;
  ghostVersions: VisibleGhostVersions | null;
  onTogglePageVersions: (pagePath: string) => void;
  onPreviewGhostVersion: (parentPagePath: string, versionId: string, versionTs: string) => void;
  previewedVersionId: string | null;
  onRestoreGhostVersion: (parentPagePath: string, versionId: string) => void;
  onDismissGhostVersions: () => void;
  onCollapseTree?: () => void;
  onExportPage: () => void;
  onExportDocxPage: () => void;
  onExportPagePackage: () => void;
}) {
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [draggedPagePath, setDraggedPagePath] = React.useState<string | null>(null);
  const [dragOverPagePath, setDragOverPagePath] = React.useState<string | null>(null);
  const [dragOverSectionPath, setDragOverSectionPath] = React.useState<string | null>(null);
  const [dragIntent, setDragIntent] = React.useState<"nest" | "unnest" | "reorder" | "move" | null>(null);
  const [dragDropSide, setDragDropSide] = React.useState<"before" | "after" | null>(null);
  const [pageContextMenu, setPageContextMenu] = React.useState<PageContextMenuState | null>(null);
  const [ghostContextMenu, setGhostContextMenu] = React.useState<GhostContextMenuState | null>(null);
  const [blankContextMenu, setBlankContextMenu] = React.useState<{ x: number; y: number } | null>(null);
  const [sidebarContextMenu, setSidebarContextMenu] = React.useState<{
    notebook: VaultNotebook;
    section?: VaultSection;
    x: number;
    y: number;
  } | null>(null);
  const openSidebarContextMenu = (
    event: React.MouseEvent<HTMLDivElement>, notebook: VaultNotebook, section?: VaultSection
  ) => {
    event.preventDefault();
    event.stopPropagation();
    setPageContextMenu(null);
    setGhostContextMenu(null);
    setBlankContextMenu(null);
    setSidebarContextMenu({
      notebook, section,
      x: Math.max(0, Math.min(event.clientX, window.innerWidth - 208)),
      y: Math.max(0, Math.min(event.clientY, window.innerHeight - 200)),
    });
  };
  const dragStartXRef = React.useRef<number>(0);
  // SN-392: a gesture that starts on an expand/collapse toggle must never become a row drag.
  const dragFromToggleRef = React.useRef(false);
  // Ref (not state) so onDragOver closures see the current section path synchronously
  const draggedPageSectionPathRef = React.useRef<string | null>(null);
  const clearSidebarPageDrag = React.useCallback(() => {
    draggedPageSectionPathRef.current = null;
    setDraggedPagePath(null);
    setDragOverPagePath(null);
    setDragOverSectionPath(null);
    setDragIntent(null);
    setDragDropSide(null);
  }, []);
  const visibleNotebooks = React.useMemo(
    () => tree.filter((notebook) => notebook.path !== BIBLIOGRAPHY_PATH && !closedNotebooks.has(notebook.path) && !archivedNotebooks.has(notebook.path)),
    [archivedNotebooks, closedNotebooks, tree]
  );
  // SN-324: the page-tree pane shows one scope only — the active section's pages,
  // or the notebook's root pages when no section is selected.
  const resolvedPageScope: SidebarPageScope | null = sidebarLayout !== "page-tree"
    ? null
    : pageScope !== undefined
      ? pageScope
      : activeNotebookPath
        ? { notebookPath: activeNotebookPath, sectionPath: activeSectionPath }
        : null;
  const scopedNotebookPath = resolvedPageScope?.notebookPath ?? null;
  const scopedSectionPath = resolvedPageScope?.sectionPath ?? null;
  const pageRowsByNotebook = React.useMemo(() => {
    const byNotebookPath = new Map<
      string,
      {
        flatNodes: ReturnType<typeof flattenPageTree>;
        nestingLookup: ReturnType<typeof buildPageNestingActionLookup>;
      }
    >();

    for (const notebook of visibleNotebooks) {
      if (!expandedNotebooks.has(notebook.path) && notebook.path !== scopedNotebookPath) {
        continue;
      }

      const pageTree = buildPageTree(notebook.pages);
      const flatNodes = flattenPageTree(pageTree, expandedPages);
      byNotebookPath.set(notebook.path, {
        flatNodes,
        nestingLookup: buildPageNestingActionLookup(flatNodes),
      });
    }

    return byNotebookPath;
  }, [expandedNotebooks, expandedPages, scopedNotebookPath, visibleNotebooks, tree]);
  const pageRowsBySection = React.useMemo(() => {
    const bySectionPath = new Map<
      string,
      {
        flatNodes: ReturnType<typeof flattenPageTree>;
        nestingLookup: ReturnType<typeof buildPageNestingActionLookup>;
      }
    >();

    for (const notebook of visibleNotebooks) {
      if (!expandedNotebooks.has(notebook.path) && notebook.path !== scopedNotebookPath) {
        continue;
      }

      for (const section of notebook.sections) {
        if (!expandedSections.has(section.path) && section.path !== scopedSectionPath) {
          continue;
        }

        const pageTree = buildPageTree(section.pages);
        const flatNodes = flattenPageTree(pageTree, expandedPages);
        bySectionPath.set(section.path, {
          flatNodes,
          nestingLookup: buildPageNestingActionLookup(flatNodes),
        });
      }
    }

    return bySectionPath;
  }, [expandedNotebooks, expandedPages, expandedSections, scopedNotebookPath, scopedSectionPath, visibleNotebooks, tree]);

  React.useEffect(() => {
    const dismissMenus = () => {
      setPageContextMenu(null);
      setGhostContextMenu(null);
      setBlankContextMenu(null);
      setSidebarContextMenu(null);
    };
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismissMenus();
    };
    window.addEventListener("click", dismissMenus);
    window.addEventListener("scroll", dismissMenus, true);
    window.addEventListener("keydown", dismissOnEscape);
    return () => {
      window.removeEventListener("click", dismissMenus);
      window.removeEventListener("scroll", dismissMenus, true);
      window.removeEventListener("keydown", dismissOnEscape);
    };
  }, []);

  const compactDesktop = variant === "desktop";
  // One nav label size for both panes (matches owner reference). Sizes/weights live on inner spans:
  // the unlayered global `button { font: inherit }` overrides text-*/font-* utilities placed on <button>.
  const scopedListTextClass = "text-sm";
  const scopedListDesktopRowClass = "min-h-[var(--desktop-tree-page-row-height)] [@media(pointer:coarse)]:min-h-11";
  const notebookRootPageIndentBase = compactDesktop ? 4 : 8;
  const sectionPageIndentBase = compactDesktop ? 14 : 20;
  const ghostIndentOffset = compactDesktop ? 14 : 16;
  const [localBibliographyOpen, setLocalBibliographyOpen] = React.useState(false);
  const [localBibliographyFilterPage, setLocalBibliographyFilterPage] = React.useState<{ path: string; title: string } | null>(null);
  const bibliographyOpen = bibliography ? bibliography.open : localBibliographyOpen;
  const setBibliographyOpen = bibliography ? bibliography.setOpen : setLocalBibliographyOpen;
  const bibliographyFilterPage = bibliography ? bibliography.filterPage : localBibliographyFilterPage;
  const setBibliographyFilterPage = bibliography ? bibliography.setFilterPage : setLocalBibliographyFilterPage;
  const bibliographyRef = React.useRef<HTMLDivElement>(null);
  const paperCounts = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of bibliographyEntries(tree)) {
      for (const referrer of entry.referrers) counts.set(referrer.path, (counts.get(referrer.path) ?? 0) + 1);
    }
    return counts;
  }, [tree]);
  const showPagePapers = (page: VaultPage) => {
    if (bibliography) {
      bibliography.showPagePapers(page);
      return;
    }
    setBibliographyFilterPage({ path: page.path, title: page.title });
    setBibliographyOpen(true);
    requestAnimationFrame(() => bibliographyRef.current?.scrollIntoView({ block: "nearest" }));
  };
  // SN-365: the rail (which may have just expanded/mounted) reveals the Bibliography a page pane asked for.
  const bibliographyRevealNonce = bibliography?.revealNonce ?? 0;
  const takeBibliographyReveal = bibliography?.takeReveal;
  React.useEffect(() => {
    if (sidebarLayout === "page-tree" || !takeBibliographyReveal?.()) return;
    const frame = requestAnimationFrame(() => bibliographyRef.current?.scrollIntoView({ block: "nearest" }));
    return () => cancelAnimationFrame(frame);
  }, [bibliographyRevealNonce, sidebarLayout, takeBibliographyReveal]);
  const resolvePageIndent = (base: number, depth: number) =>
    compactDesktop ? `calc(${base}px + ${depth} * var(--desktop-tree-indent-step))` : base + depth * 12;
  const resolveGhostIndent = (base: number, depth: number) =>
    compactDesktop
      ? `calc(${base}px + ${depth} * var(--desktop-tree-indent-step) + ${ghostIndentOffset}px)`
      : base + depth * 12 + ghostIndentOffset;

  const isRailLayout = sidebarLayout === "rail";
  const isPageTreeLayout = sidebarLayout === "page-tree";
  const activeNotebook = isRailLayout
    ? visibleNotebooks.find((nb) => nb.path === activeNotebookPath) ?? null
    : isPageTreeLayout
      ? visibleNotebooks.find((nb) => nb.path === scopedNotebookPath) ?? null
      : null;
  // A stale/deleted section scope falls back to the notebook root pages.
  const scopedSection = isPageTreeLayout && activeNotebook && scopedSectionPath
    ? activeNotebook.sections.find((section) => section.path === scopedSectionPath) ?? null
    : null;
  const scopedCreateTarget: CreatePageTarget | null = activeNotebook
    ? {
        notebookPath: activeNotebook.path,
        notebookName: activeNotebook.name,
        sectionPath: scopedSection?.path ?? null,
        sectionName: scopedSection?.name ?? null,
        parentId: null,
        targetLabel: scopedSection?.name ?? activeNotebook.name,
      }
    : null;

  const notebookRootTarget = (notebook: VaultNotebook): CreatePageTarget => ({
    notebookPath: notebook.path,
    notebookName: notebook.name,
    sectionPath: null,
    sectionName: null,
    parentId: null,
    targetLabel: notebook.name,
  });
  const sectionTarget = (notebook: VaultNotebook, section: VaultSection): CreatePageTarget => ({
    notebookPath: notebook.path,
    notebookName: notebook.name,
    sectionPath: section.path,
    sectionName: section.name,
    parentId: null,
    targetLabel: section.name,
  });
  // SN-346: notebook/section menu items are shared by the tree and rail layouts so they cannot drift.
  const renderNotebookMenuItems = (notebook: VaultNotebook) => {
    const rootTarget = notebookRootTarget(notebook);
    return (
      <>
        <DropdownMenuItem onClick={() => onCreatePage(rootTarget)} data-testid={`notebook-create-page-${notebook.path}`}>
          New page
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onCreateMusicPage(rootTarget)} data-testid={`notebook-create-music-${notebook.path}`}>
          New music page
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onCreateJupyterNotebook(rootTarget)} data-testid={`notebook-create-jupyter-${notebook.path}`}>
          New Jupyter notebook
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onCreateLogPage(rootTarget)} data-testid={`notebook-create-log-${notebook.path}`}>
          New log
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onCreateDesignPage(rootTarget)} data-testid={`notebook-create-design-${notebook.path}`}>
          New design page
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onCreateSpreadsheetPage(rootTarget)} data-testid={`notebook-create-spreadsheet-${notebook.path}`}>
          <Table2 className="mr-2 size-3.5 text-chart-2" />
          New spreadsheet
        </DropdownMenuItem>
        {notebook.isPortable ? (
          <DropdownMenuItem onClick={() => onLinkDesign(notebook.rootPath)} data-testid={`notebook-link-design-${notebook.path}`}>
            <Link2 className="mr-2 size-3.5" />
            Link design…
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => onCreateSection(notebook.path, notebook.name)}>
          New section
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onRenameNotebook(notebook.path, notebook.name, notebook.isPortable)}>
          Rename notebook
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onCloseNotebook(notebook.path)}>
          Close notebook
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void onRevealNotebook(notebook.path)}>
          Reveal in Explorer
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="text-destructive focus:text-destructive"
          onClick={() => onDeleteNotebook(notebook.path, notebook.name, notebook.isPortable)}
          data-testid={`notebook-delete-${notebook.path}`}
        >
          {notebook.isPortable ? "Remove notebook" : "Delete notebook"}
        </DropdownMenuItem>
      </>
    );
  };
  const renderSectionMenuItems = (notebook: VaultNotebook, section: VaultSection) => {
    const target = sectionTarget(notebook, section);
    return (
      <>
        <DropdownMenuItem onClick={() => onCreatePage(target)}>
          New page
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onCreateMusicPage(target)} data-testid={`section-create-music-${section.path}`}>
          New music page
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onCreateJupyterNotebook(target)} data-testid={`section-create-jupyter-${section.path}`}>
          New Jupyter notebook
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onCreateLogPage(target)} data-testid={`section-create-log-${section.path}`}>
          New log
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onCreateDesignPage(target)} data-testid={`section-create-design-${section.path}`}>
          New design page
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onCreateSpreadsheetPage(target)} data-testid={`section-create-spreadsheet-${section.path}`}>
          <Table2 className="mr-2 size-3.5 text-chart-2" />
          New spreadsheet
        </DropdownMenuItem>
        {notebook.isPortable ? (
          <DropdownMenuItem onClick={() => onLinkDesign(notebook.rootPath)} data-testid={`section-link-design-${section.path}`}>
            <Link2 className="mr-2 size-3.5" />
            Link design…
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onClick={() => onImportDocx(section.path)} data-testid={`section-import-docx-${section.path}`}>
          <FileUp className="mr-2 size-3.5" />
          Import DOCX
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onImportPagePackage(section.path)} data-testid={`section-import-package-${section.path}`}>
          <FileUp className="mr-2 size-3.5" />
          Import page package
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onRenameSection(section.path, section.name, notebook.path)}>
          Rename section
        </DropdownMenuItem>
        <DropdownMenuItem
          className="text-destructive focus:text-destructive"
          onClick={() => onDeleteSection(section.path, section.name)}
          data-testid={`section-delete-${section.path}`}
        >
          Delete section
        </DropdownMenuItem>
      </>
    );
  };
  const sidebarMenuVisibilityClass = "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 data-[popup-open]:opacity-100 [@media(pointer:coarse)]:opacity-100";
  const railMenuTriggerClass = cn(
    "inline-flex shrink-0 items-center justify-center rounded text-muted-foreground transition hover:bg-background hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    sidebarMenuVisibilityClass,
    compactDesktop ? "size-[var(--desktop-tree-affordance-size)] [@media(pointer:coarse)]:size-11" : "size-11"
  );

  return (
    <div
      className={cn("minimal-scrollbar h-full overflow-auto", compactDesktop ? "p-1.5" : "p-2")}
      data-testid="tree"
      data-density-variant={variant}
      data-vault-ready={isTreeLoading ? "false" : "true"}
      onContextMenu={(event) => {
        if (event.defaultPrevented) {
          setBlankContextMenu(null);
          return;
        }
        // Inline rename/title inputs keep the native cut/copy/paste menu.
        if (isEditableContextTarget(event.target)) return;
        event.preventDefault();
        setPageContextMenu(null);
        setGhostContextMenu(null);
        setSidebarContextMenu(null);
        setBlankContextMenu({
          x: event.clientX,
          y: event.clientY,
        });
      }}
    >
      {isPageTreeLayout ? (
        /* Page-tree pane header: Add Page for the scoped section/root + collapse button */
        <div className={cn("flex items-center justify-between gap-1 px-1", compactDesktop ? "mb-2" : "mb-3")}>
          <div className="min-w-0 flex-1">
            {scopedCreateTarget ? (
              <div className="flex min-w-0 items-center">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className={cn("max-w-full justify-start text-muted-foreground", compactDesktop ? "h-9 px-2" : "min-h-11")}
                onClick={() => void onDirectCreatePage(scopedCreateTarget)}
                aria-label={`Add page to ${scopedCreateTarget.targetLabel}`}
                data-testid="page-pane-add-page"
              >
                <Plus className={cn("shrink-0", compactDesktop ? "size-3.5" : "size-4")} />
                <span className="text-sm font-normal">Add Page</span>
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger type="button" className={cn("inline-flex shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", compactDesktop ? "size-9" : "size-11")} aria-label="Choose page type" data-testid="page-pane-add-type">
                  <ChevronDown className="size-3.5" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <DropdownMenuItem onClick={() => void onDirectCreatePage(scopedCreateTarget)}>Text page</DropdownMenuItem>
                  <DropdownMenuItem onClick={() => onCreateMusicPage(scopedCreateTarget)}>Music page</DropdownMenuItem>
                  <DropdownMenuItem onClick={() => onCreateJupyterNotebook(scopedCreateTarget)}>Jupyter notebook</DropdownMenuItem>
                  <DropdownMenuItem onClick={() => onCreateLogPage(scopedCreateTarget)}>Log page</DropdownMenuItem>
                  <DropdownMenuItem onClick={() => onCreateDesignPage(scopedCreateTarget)}>Design page</DropdownMenuItem>
                  <DropdownMenuItem onClick={() => onCreateSpreadsheetPage(scopedCreateTarget)}>Spreadsheet</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">No notebook selected</p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            {onCollapseTree ? (
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                className={cn("shrink-0 text-muted-foreground", compactDesktop ? "size-[var(--desktop-tree-affordance-size)]" : "size-11")}
                aria-label="Collapse page tree"
                data-testid="tree-sidebar-collapse"
                onClick={onCollapseTree}
              >
                <PanelLeftClose className={cn(compactDesktop ? "size-3.5" : "size-4")} />
              </Button>
            ) : null}
          </div>
        </div>
      ) : isRailLayout ? (
        /* Notebook rail header: "Notebooks" label + picker + create + collapse */
        <div className={cn("flex items-center justify-between gap-2 px-1.5", compactDesktop ? "mb-1" : "mb-2")}>
          <p className={cn("font-serif leading-none truncate min-w-0", compactDesktop ? "text-base" : "text-xl")}>Notebooks</p>
          <div className="flex shrink-0 items-center gap-0.5">
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              className={cn("shrink-0 text-muted-foreground", compactDesktop ? "size-[var(--desktop-tree-affordance-size)]" : "size-11")}
              onClick={() => setPickerOpen(true)}
              aria-label="Open notebook picker"
              data-testid="open-closed-notebook-btn"
            >
              <FolderOpen className={cn(compactDesktop ? "size-3.5" : "size-4")} />
            </Button>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              className={cn("shrink-0", compactDesktop ? "size-[var(--desktop-tree-affordance-size)]" : "size-11")}
              onClick={onCreateNotebook}
              data-testid="new-notebook-btn"
              aria-label="New notebook"
            >
              <Plus className={cn(compactDesktop ? "size-3.5" : "size-4")} />
            </Button>
            {onCollapseRail ? (
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                className={cn("shrink-0 text-muted-foreground", compactDesktop ? "size-[var(--desktop-tree-affordance-size)]" : "size-11")}
                aria-label="Collapse notebook rail"
                data-testid="notebook-rail-collapse"
                onClick={onCollapseRail}
              >
                <Menu className={cn(compactDesktop ? "size-3.5" : "size-4")} />
              </Button>
            ) : null}
          </div>
        </div>
      ) : (
        /* Unified header: "Notebooks" label + picker + create + collapse */
        <div className={cn("flex items-center justify-between gap-2 px-1.5", compactDesktop ? "mb-1" : "mb-2")}>
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">Vault</p>
            <p className={cn("mt-0.5 font-serif leading-none", compactDesktop ? "text-base" : "text-xl")}>Notebooks</p>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              className={cn("shrink-0 text-muted-foreground", compactDesktop ? "size-[var(--desktop-tree-affordance-size)]" : "size-11")}
              onClick={() => setPickerOpen(true)}
              aria-label="Open notebook picker"
              data-testid="open-closed-notebook-btn"
            >
              <FolderOpen className={cn(compactDesktop ? "size-3.5" : "size-4")} />
            </Button>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              className={cn("shrink-0", compactDesktop ? "size-[var(--desktop-tree-affordance-size)]" : "size-11")}
              onClick={onCreateNotebook}
              data-testid="new-notebook-btn"
              aria-label="New notebook"
            >
              <Plus className={cn(compactDesktop ? "size-3.5" : "size-4")} />
            </Button>
            {onCollapseTree ? (
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                className={cn("shrink-0 text-muted-foreground", compactDesktop ? "size-[var(--desktop-tree-affordance-size)]" : "size-11")}
                aria-label="Collapse notebook tree"
                data-testid="tree-sidebar-collapse"
                onClick={onCollapseTree}
              >
                <PanelLeftClose className={cn(compactDesktop ? "size-3.5" : "size-4")} />
              </Button>
            ) : null}
          </div>
        </div>
      )}

      {!isPageTreeLayout && onOpenWorkspace ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className={cn(
            "mb-2 w-full justify-start",
            compactDesktop ? "h-9 px-2" : "min-h-11"
          )}
          onClick={onOpenWorkspace}
          data-testid={`sidebar-open-workspace-${variant}`}
        >
          <FolderOpen className={cn(compactDesktop ? "size-3.5" : "size-4")} />
          <span className="text-sm font-normal">Open workspace</span>
        </Button>
      ) : null}

      {/* SN-365: the rail hosts the central Bibliography in dual-pane nav; the page pane only filters it. */}
      {!isPageTreeLayout ? (
        <div ref={bibliographyRef}>
          <Bibliography tree={tree} loading={isTreeLoading} compact={compactDesktop} activePagePath={activePagePath} onOpen={onOpenPage} open={bibliographyOpen} filterPage={bibliographyFilterPage} onClearFilter={() => setBibliographyFilterPage(null)} onToggle={() => {
            if (bibliographyFilterPage) { setBibliographyFilterPage(null); setBibliographyOpen(true); }
            else setBibliographyOpen(!bibliographyOpen);
          }} />
        </div>
      ) : null}

      <OpenClosedNotebooksDialog
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        tree={tree.filter((notebook) => notebook.path !== BIBLIOGRAPHY_PATH)}
        closedNotebooks={closedNotebooks}
        archivedNotebooks={archivedNotebooks}
        pinnedNotebooks={pinnedNotebooks}
        pinnedPages={pinnedPages}
        notebookOrder={notebookOrder}
        notebookGroups={notebookGroups}
        onTogglePinnedNotebook={onTogglePinnedNotebook}
        onTogglePinnedPage={onTogglePinnedPage}
        onReorderNotebooks={onReorderNotebooks}
        onCreateNotebookGroup={onCreateNotebookGroup}
        onRenameNotebookGroup={onRenameNotebookGroup}
        onDeleteNotebookGroup={onDeleteNotebookGroup}
        onToggleNotebookGroup={onToggleNotebookGroup}
        onMoveNotebookToGroup={onMoveNotebookToGroup}
        onArchiveNotebook={onArchiveNotebook}
        onUnarchiveNotebook={onUnarchiveNotebook}
        onOpenNotebook={onOpenNotebook}
        onSelectNotebook={onSelectNotebook}
        onOpenPage={onOpenPage}
      />

      {isTreeLoading ? (
        <div
          className="flex items-center gap-2 rounded border border-border bg-surface px-3 py-2 text-sm text-muted-foreground"
          data-testid="vault-loading"
        >
          <LoaderCircle className="size-4 animate-spin" />
          Loading notebooks…
        </div>
      ) : null}

      {isRailLayout ? (
        /* Rail layout: notebooks with expandable sections under active/expanded notebook */
        <div className={cn(compactDesktop ? "space-y-2" : "space-y-1")}>
          {visibleNotebooks.map((notebook) => {
            const notebookActive = notebook.path === activeNotebookPath;
            // SN-392: honour the expand set even for the active notebook so its chevron can collapse it;
            // the shell adds a notebook to the set when it becomes active.
            const notebookExpanded = expandedNotebooks.has(notebook.path);
            const hasSections = notebook.sections.length > 0;
            return (
              <div key={notebook.path} data-testid={`notebook-rail-row-${notebook.path}`}>
                <div className={cn("group flex items-center rounded transition", notebookActive ? "bg-surface" : "hover:bg-surface/70")}
                  onContextMenu={(event) => openSidebarContextMenu(event, notebook)}>
                {hasSections ? (
                  <TreeToggleButton
                    expanded={notebookExpanded}
                    onToggle={() => onToggleNotebook(notebook.path)}
                    compact={compactDesktop}
                    label={`${notebook.name} sections`}
                    testId={`rail-notebook-toggle-${notebook.path}`}
                  />
                ) : (
                  <TreeToggleSpacer compact={compactDesktop} />
                )}
                <button
                  type="button"
                  className={cn(
                    "flex min-w-0 flex-1 items-center gap-1.5 rounded pr-1.5 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    compactDesktop ? "min-h-[var(--desktop-tree-section-row-height)] py-0.5 [@media(pointer:coarse)]:min-h-11" : "min-h-11 py-1"
                  )}
                  onClick={() => {
                    // Selecting reveals the notebook's sections; collapsing is the chevron's job only.
                    onSelectNotebook(notebook.path);
                    if (!notebookExpanded) onToggleNotebook(notebook.path);
                  }}
                  aria-current={notebookActive ? "page" : undefined}
                >
                  <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: notebook.color }} aria-hidden />
                  <span className={cn("min-w-0 flex-1 truncate text-sm", notebookActive ? "font-semibold" : "font-medium")}>{notebook.name}</span>
                  {notebook.isPortable ? (
                    <span className="shrink-0 text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Remote</span>
                  ) : null}
                </button>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    className={railMenuTriggerClass}
                    aria-label={`${notebook.name} notebook actions`}
                    data-testid={`rail-notebook-menu-${notebook.path}`}
                  >
                    <MoreHorizontal className="size-3.5" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {renderNotebookMenuItems(notebook)}
                  </DropdownMenuContent>
                </DropdownMenu>
                </div>
                {notebookExpanded ? (
                  <div className="mt-1 space-y-0.5 pl-3">
                    {notebookHasRootPagesRow(notebook) && onSelectRootPages ? (
                      <button
                        type="button"
                        data-testid={`rail-root-pages-${notebook.path}`}
                        className={cn(
                          "flex w-full items-center gap-2 rounded-md px-2 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          compactDesktop ? scopedListDesktopRowClass : "min-h-11",
                          notebookActive && !activeSectionPath ? "bg-surface text-foreground" : "text-foreground hover:bg-surface/70"
                        )}
                        onClick={() => onSelectRootPages(notebook.path)}
                        aria-current={notebookActive && !activeSectionPath ? "page" : undefined}
                      >
                        <span className="h-4 w-1 shrink-0 rounded-full bg-muted-foreground/60" aria-hidden />
                        <span className={cn("min-w-0 flex-1 truncate", scopedListTextClass, notebookActive && !activeSectionPath ? "font-medium" : "font-normal")}>{NOTEBOOK_ROOT_PAGES_LABEL}</span>
                      </button>
                    ) : null}
                    {notebook.sections.map((section) => {
                      const sectionActive = notebookActive && section.path === activeSectionPath;
                      return (
                        <div
                          key={section.path}
                          onContextMenu={(event) => openSidebarContextMenu(event, notebook, section)}
                          className={cn(
                            "group flex items-center rounded-md transition",
                            sectionActive ? "bg-surface text-foreground" : "text-foreground hover:bg-surface/70"
                          )}
                        >
                        <button
                          type="button"
                          data-testid={`rail-section-row-${section.path}`}
                          className={cn(
                            "flex min-w-0 items-center gap-2 rounded-md px-2 text-left text-foreground transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                            inlineSectionPath === section.path ? "shrink-0" : "flex-1",
                            compactDesktop ? scopedListDesktopRowClass : "min-h-11"
                          )}
                          onClick={() => {
                            onSelectSection(section.path);
                            if (!expandedSections.has(section.path)) onToggleSection(section.path);
                          }}
                          aria-current={sectionActive ? "page" : undefined}
                        >
                          <span
                            className="h-4 w-1 shrink-0 rounded-full"
                            style={{ backgroundColor: sectionTabColor(section.path) }}
                            aria-hidden
                            data-testid={`rail-section-tab-${section.path}`}
                          />
                          {inlineSectionPath !== section.path ? (
                            <span className={cn("min-w-0 flex-1 truncate", scopedListTextClass, sectionActive ? "font-medium" : "font-normal")}>{section.name}</span>
                          ) : null}
                          <CompanionThreadDot
                            status={lookupCompanionSidebarIndicator(companionIndicators, "section", section.path)}
                            testId={`companion-thread-dot-rail-section-${section.path}`}
                          />
                        </button>
                        {inlineSectionPath === section.path ? (
                          <InlineSectionName path={section.path} name={section.name} onCommit={onCommitSectionName} />
                        ) : null}
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            className={railMenuTriggerClass}
                            aria-label={`${section.name} section actions`}
                            data-testid={`rail-section-menu-${section.path}`}
                          >
                            <MoreHorizontal className="size-3.5" />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {renderSectionMenuItems(notebook, section)}
                          </DropdownMenuContent>
                        </DropdownMenu>
                        </div>
                      );
                    })}
                    {onCreateSection ? (
                      <button
                        type="button"
                        data-testid={`rail-new-section-${notebook.path}`}
                        className={cn(
                          "flex w-full items-center gap-2 rounded px-2 text-left text-muted-foreground transition hover:bg-surface/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          compactDesktop ? "min-h-[var(--desktop-tree-section-row-height)] py-0.5 [@media(pointer:coarse)]:min-h-11" : "min-h-11 py-0.5"
                        )}
                        onClick={() => onCreateSection(notebook.path, notebook.name)}
                      >
                        <Plus className={cn("shrink-0", compactDesktop ? "size-3.5" : "size-4")} />
                        <span className="text-sm font-normal">New section</span>
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}
          {visibleNotebooks.length === 0 && !isTreeLoading ? (
            <div className="rounded border border-dashed border-border bg-background/60 px-3 py-4 text-center text-xs text-muted-foreground" data-testid="notebook-tree-empty">
              {closedNotebooks.size > 0 ? "All notebooks are closed" : archivedNotebooks.size > 0 ? "All notebooks are archived" : "No notebooks yet"}
            </div>
          ) : null}
        </div>
      ) : (
      <div className={cn(compactDesktop ? "space-y-1" : "space-y-2")}>
        {(isPageTreeLayout ? (activeNotebook ? [activeNotebook] : []) : visibleNotebooks).map((notebook) => {
          const notebookOpen = isPageTreeLayout ? true : expandedNotebooks.has(notebook.path);
          const notebookActive = notebook.path === activeNotebookPath;
          const rootTarget: CreatePageTarget = {
            notebookPath: notebook.path,
            notebookName: notebook.name,
            sectionPath: null,
            sectionName: null,
            parentId: null,
            targetLabel: notebook.name,
          };

          return (
            <div
              key={notebook.path}
              className="rounded border border-transparent bg-transparent"
              data-testid={`notebook-${notebook.path}`}
            >
              {!isPageTreeLayout ? (
              <div
                className={cn(
                  "group flex items-center rounded transition",
                  compactDesktop ? "min-h-[var(--desktop-tree-section-row-height)] gap-1 px-1.5 py-0.5" : "gap-1.5 px-2 py-1",
                  notebookActive ? "bg-surface" : "hover:bg-surface"
                )}
                onContextMenu={(event) => openSidebarContextMenu(event, notebook)}
              >
                <button
                  type="button"
                  className={cn("flex min-w-0 flex-1 items-center text-left", compactDesktop ? "gap-2" : "gap-3")}
                  onClick={() => {
                    onSelectNotebook(notebook.path);
                    onToggleNotebook(notebook.path);
                  }}
                >
                  {notebookOpen ? (
                    <ChevronDown className={cn("text-muted-foreground", compactDesktop ? "size-3.5" : "size-4")} />
                  ) : (
                    <ChevronRight className={cn("text-muted-foreground", compactDesktop ? "size-3.5" : "size-4")} />
                  )}
                  <span className="size-2.5 rounded-full" style={{ backgroundColor: notebook.color }} />
                  <span className="min-w-0 truncate text-sm font-medium">{notebook.name}</span>
                  {notebook.isPortable ? (
                    <span className="truncate text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Remote</span>
                  ) : null}
                </button>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    className={cn(
                      "inline-flex shrink-0 items-center justify-center rounded transition hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      sidebarMenuVisibilityClass,
                      compactDesktop ? "size-[var(--desktop-tree-affordance-size)]" : "size-11"
                    )}
                    data-testid={`notebook-menu-${notebook.path}`}
                  >
                    <MoreHorizontal className={cn(compactDesktop ? "size-3.5" : "size-4")} />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {renderNotebookMenuItems(notebook)}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              ) : null}

              {notebookOpen ? (
                <div
                  className={cn(isPageTreeLayout ? "" : (compactDesktop ? "mt-1" : "mt-1"), isPageTreeLayout ? "space-y-0.5" : compactDesktop ? "space-y-0.5 pl-3" : "space-y-1 pl-4")}
                  data-testid={isPageTreeLayout ? "page-pane-scope" : undefined}
                  data-scope={isPageTreeLayout ? (scopedSection?.path ?? "root") : undefined}
                >
                  {isPageTreeLayout && !scopedSection && notebook.pages.length === 0 ? (
                    <div className="rounded border border-dashed border-border px-3 py-3 text-xs text-muted-foreground" data-testid="page-pane-root-empty">
                      No pages yet
                    </div>
                  ) : null}
                  {isPageTreeLayout && scopedSection ? null : (() => {
                    const notebookRows = pageRowsByNotebook.get(notebook.path);
                    const flatNodes = notebookRows?.flatNodes ?? [];
                    const nestingLookup = notebookRows?.nestingLookup ?? EMPTY_PAGE_NESTING_ACTION_LOOKUP;

                    return flatNodes.map((node) => {
                      const nestingState = getPageNestingActionState(nestingLookup, node.page.path);
                      const active = node.page.path === activePagePath;
                      const isInkPage = node.page.noteType === "ink";
                      const isMusicPage = node.page.noteType === "music";
                      const isJupyterPage = node.page.noteType === "jupyter";
                      const isLogPage = node.page.noteType === "log";
                      const isDesignPage = node.page.noteType === "design";
                      const isAppPage = node.page.noteType === "app";
                      const isSpreadsheetPage = node.page.noteType === "spreadsheet";
                      const isDragging = node.page.path === draggedPagePath;
                      const isNestTarget =
                        node.page.path === dragOverPagePath &&
                        dragIntent === "nest" &&
                        !isDragging &&
                        node.depth < 2;
                      const isNestBlocked =
                        node.page.path === dragOverPagePath &&
                        dragIntent === "nest" &&
                        !isDragging &&
                        node.depth >= 2;
                      const isReorderTarget =
                        node.page.path === dragOverPagePath &&
                        (dragIntent === "reorder" || dragIntent === "unnest") &&
                        !isDragging;
                      const indentPx = resolvePageIndent(notebookRootPageIndentBase, node.depth);

                      return (
                        <div
                          key={node.page.path}
                          className={cn(
                            "group relative flex items-center gap-1 rounded pr-1 transition",
                            compactDesktop ? (isPageTreeLayout ? scopedListDesktopRowClass : "min-h-[var(--desktop-tree-page-row-height)]") : "min-h-11",
                            compactDesktop ? "py-0" : "py-0.5",
                            active
                              ? "bg-accent/10 text-foreground ring-1 ring-inset ring-accent/30 before:absolute before:inset-y-1 before:left-0 before:w-0.5 before:rounded-full before:bg-accent"
                              : "hover:bg-surface/70",
                            isDragging && "opacity-40",
                            isNestTarget && "ring-1 ring-inset ring-accent bg-accent/5",
                            isNestBlocked && "ring-1 ring-inset ring-destructive/50",
                          )}
                          style={{ paddingLeft: indentPx }}
                          data-testid={`page-${node.page.path}`}
                          data-selected={active ? "true" : "false"}
                          aria-current={active ? "page" : undefined}
                          onClick={(event) => {
                            const target = event.target as HTMLElement;
                            if (target.closest("button[data-page-menu]") || isTreeToggleTarget(target)) return;
                            onOpenPage(node.page.path);
                          }}
                          onContextMenu={(event) => {
                            event.preventDefault();
                            setSidebarContextMenu(null);
                            setGhostContextMenu(null);
                            setPageContextMenu({
                              pagePath: node.page.path,
                              pageTitle: node.page.title,
                              noteType: node.page.noteType,
                              keyNote: isPageKeyNote(node.page),
                              recipe: node.page.metadata?.recipe === true,
                              notebookInstructions: node.page.metadata?.notebook_instructions === true,
                              notebookPath: notebook.path,
                              notebookName: notebook.name,
                              sectionPath: null,
                              sectionName: null,
                              x: event.clientX,
                              y: event.clientY,
                            });
                          }}
                          draggable
                          onPointerDownCapture={(e) => {
                            dragFromToggleRef.current = isTreeToggleTarget(e.target);
                          }}
                          onDragStart={(e) => {
                            if (dragFromToggleRef.current) {
                              e.preventDefault();
                              return;
                            }
                            dragStartXRef.current = e.clientX;
                            draggedPageSectionPathRef.current = notebook.path;
                            setDraggedPagePath(node.page.path);
                            e.dataTransfer.effectAllowed = "move";
                          }}
                          onDragOver={(e) => {
                            e.preventDefault();
                            const source = draggedPagePath;
                            if (!source) return;
                            const delta = e.clientX - dragStartXRef.current;
                            const rect = e.currentTarget.getBoundingClientRect();
                            const dropSide = e.clientY < rect.top + rect.height / 2 ? "before" : "after";
                            const sourceNesting = getPageNestingActionState(nestingLookup, source);
                            if (delta > 36) {
                              setDragIntent("nest");
                              setDragDropSide(null);
                            } else if (delta < -36 && sourceNesting.canOutdent) {
                              setDragIntent("unnest");
                              setDragDropSide(dropSide);
                            } else if (draggedPageSectionPathRef.current === notebook.path) {
                              setDragIntent("reorder");
                              setDragDropSide(dropSide);
                            } else {
                              // Cross-container onto notebook-root rows is not supported via movePage
                              // (move targets sections only). Section headers/empty zones handle moves in.
                              setDragIntent(null);
                              setDragDropSide(null);
                            }
                            setDragOverPagePath(node.page.path);
                            setDragOverSectionPath(null);
                          }}
                          onDragLeave={(e) => {
                            if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                              setDragOverPagePath(null);
                              setDragDropSide(null);
                            }
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            const source = draggedPagePath;
                            if (
                              source &&
                              dragIntent &&
                              dragIntent !== "move" &&
                              source !== node.page.path
                            ) {
                              const drop = resolveSidebarPageDrop({
                                intent: dragIntent,
                                sourcePath: source,
                                targetPath: node.page.path,
                                dropSide: dragDropSide,
                                pages: notebook.pages,
                                nestingLookup,
                              });
                              if (drop) {
                                void onApplyPageDrop(
                                  notebook.path,
                                  source,
                                  drop.parentId,
                                  drop.orderedIds
                                ).catch(() => {});
                              }
                            }
                            clearSidebarPageDrag();
                          }}
                          onDragEnd={() => {
                            clearSidebarPageDrag();
                          }}
                        >
                          {isReorderTarget && dragDropSide === "before" && (
                            <div className="pointer-events-none absolute inset-x-1 top-0 h-0.5 rounded-full bg-accent" />
                          )}
                          {isReorderTarget && dragDropSide === "after" && (
                            <div className="pointer-events-none absolute inset-x-1 bottom-0 h-0.5 rounded-full bg-accent" />
                          )}
                          <GripVertical
                            className="size-3 shrink-0 cursor-grab text-muted-foreground/30 opacity-0 transition-opacity group-hover:opacity-100"
                            aria-hidden
                          />
                          {node.children.length > 0 ? (
                            <TreeToggleButton
                              expanded={expandedPages.has(node.page.path)}
                              onToggle={() => onTogglePage(node.page.path)}
                              compact={compactDesktop}
                              label={node.page.title}
                              testId={`page-toggle-${node.page.path}`}
                            />
                          ) : (
                            <TreeToggleSpacer compact={compactDesktop} />
                          )}
                          <button
                            type="button"
                            className={cn(
                              "flex min-w-0 items-center gap-1.5 px-1 text-left",
                              inlinePageTitlePath === node.page.path && node.page.noteType !== "text" ? "shrink-0" : "flex-1",
                              compactDesktop ? (isPageTreeLayout ? scopedListDesktopRowClass : "min-h-[var(--desktop-tree-page-row-height)]") : "min-h-11"
                            )}
                            onClick={(event) => {
                              event.stopPropagation();
                              onOpenPage(node.page.path);
                            }}
                          >
                            {isJupyterPage ? (
                              <span
                                className={cn(
                                  "inline-flex shrink-0 items-center justify-center rounded border border-border bg-secondary/70 text-primary",
                                  compactDesktop ? "size-4" : "size-5"
                                )}
                                aria-hidden
                              >
                                <NotebookPen className="size-3" />
                              </span>
                            ) : isLogPage ? (
                              <ClipboardList className="size-3 shrink-0 text-emerald-600 dark:text-emerald-400" aria-label="Log page" />
                            ) : isDesignPage ? (
                              <Palette className="size-3 shrink-0 text-fuchsia-600 dark:text-fuchsia-400" aria-label="Design page" />
                            ) : isAppPage ? (
                              <AppWindow className="size-3 shrink-0 text-accent" aria-label="App page" />
                            ) : isSpreadsheetPage ? (
                              <Table2 className="size-3 shrink-0 text-chart-2" aria-label="Spreadsheet page" />
                            ) : isMusicPage ? (
                              <Music2 className="size-3 shrink-0 text-accent" aria-label="Music page" />
                            ) : isInkPage ? (
                              <PenLine className="size-3 shrink-0 text-indigo-400" aria-hidden />
                            ) : (
                              <FileText className="size-3 shrink-0 text-muted-foreground/60" aria-hidden />
                            )}
                            {isPageKeyNote(node.page) ? (
                              <Gem
                                className="size-3 shrink-0 text-accent"
                                aria-label="Key note"
                                data-testid={`page-key-note-gem-${node.page.path}`}
                              />
                            ) : null}
                            {inlinePageTitlePath === node.page.path && node.page.noteType !== "text" ? null : <p
                              className={cn(
                                "truncate",
                                isPageTreeLayout && compactDesktop ? (active ? "font-medium" : "font-normal") : "font-medium",
                                scopedListTextClass,
                                isInkPage && "text-indigo-600 dark:text-indigo-400",
                                isLogPage && "text-emerald-700 dark:text-emerald-300",
                                isDesignPage && "text-fuchsia-700 dark:text-fuchsia-300",
                                isAppPage && "text-accent",
                                isSpreadsheetPage && "text-chart-2"
                              )}
                            >
                              {node.page.title}
                            </p>}
                            <CompanionThreadDot
                              status={lookupCompanionSidebarIndicator(companionIndicators, "page", node.page.path)}
                              testId={`companion-thread-dot-page-${node.page.path}`}
                            />
                          </button>
                          {inlinePageTitlePath === node.page.path && node.page.noteType !== "text" ? (
                            <InlineSectionName path={node.page.path} name={node.page.title} kind="page" onCommit={onCommitPageTitle} />
                          ) : null}
                          <PaperCountButton page={node.page} count={paperCounts.get(node.page.path) ?? 0} compact={compactDesktop} onClick={() => showPagePapers(node.page)} />
                          <DropdownMenu>
                            <DropdownMenuTrigger
                              data-page-menu="true"
                              className={cn(
                                "inline-flex shrink-0 items-center justify-center rounded transition hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                sidebarMenuVisibilityClass,
                                compactDesktop ? "size-[var(--desktop-tree-affordance-size)]" : "size-11"
                              )}
                              data-testid={`page-menu-${node.page.path}`}
                            >
                              <MoreHorizontal className="size-3.5" />
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem
                                data-testid={`page-create-child-${node.page.path}`}
                                onClick={() =>
                                  onCreatePage({
                                    notebookPath: notebook.path,
                                    notebookName: notebook.name,
                                    sectionPath: null,
                                    sectionName: null,
                                    parentId: node.page.path,
                                    targetLabel: node.page.title,
                                  })
                                }
                              >
                                New child page
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                data-testid={`page-create-child-jupyter-${node.page.path}`}
                                onClick={() =>
                                  onCreateJupyterNotebook({
                                    notebookPath: notebook.path,
                                    notebookName: notebook.name,
                                    sectionPath: null,
                                    sectionName: null,
                                    parentId: node.page.path,
                                    targetLabel: node.page.title,
                                  })
                                }
                              >
                                New child Jupyter notebook
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                data-testid={`page-indent-${node.page.path}`}
                                disabled={!nestingState.canIndent}
                                onClick={() => {
                                  if (!nestingState.indentParentId) return;
                                  void onNestPage(node.page.path, nestingState.indentParentId).catch(() => {});
                                }}
                              >
                                Indent
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                data-testid={`page-outdent-${node.page.path}`}
                                disabled={!nestingState.canOutdent}
                                onClick={() => {
                                  void onNestPage(node.page.path, nestingState.outdentParentId).catch(() => {});
                                }}
                              >
                                Outdent
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                data-testid={`page-export-${node.page.path}`}
                                disabled={activePagePath !== node.page.path || node.page.noteType !== "text"}
                                onClick={onExportPage}
                              >
                                Export HTML
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                data-testid={`page-export-docx-${node.page.path}`}
                                disabled={activePagePath !== node.page.path || node.page.noteType !== "text"}
                                onClick={onExportDocxPage}
                              >
                                <FileDown className="mr-2 size-3.5" />
                                {node.page.noteType !== "text" ? "Export DOCX (text only)" : "Export DOCX"}
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                data-testid={`page-export-package-${node.page.path}`}
                                disabled={activePagePath !== node.page.path || node.page.noteType !== "text"}
                                onClick={onExportPagePackage}
                              >
                                <FileDown className="mr-2 size-3.5" />
                                Export page package
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                data-testid={`page-view-versions-${node.page.path}`}
                                disabled={node.page.noteType === "jupyter"}
                                onClick={() => onTogglePageVersions(node.page.path)}
                              >
                                {node.page.noteType === "jupyter"
                                  ? "Versions unavailable"
                                  : getVersionsControlLabel(node.page.path, ghostVersions)}
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                data-testid={`page-key-note-${node.page.path}`}
                                onClick={() => {
                                  void onSetPageKeyNote(node.page.path, !isPageKeyNote(node.page));
                                }}
                              >
                                {keyNoteMenuLabel(isPageKeyNote(node.page))}
                              </DropdownMenuItem>
                              {node.page.noteType === "text" && <>
                                <DropdownMenuItem onClick={() => void onSetPageKeyNote(node.page.path, node.page.metadata?.recipe !== true, "recipe")}>
                                  {node.page.metadata?.recipe === true ? "Unmark recipe" : "Mark as recipe"}
                                </DropdownMenuItem>
                                <DropdownMenuItem onClick={() => void onSetPageKeyNote(node.page.path, node.page.metadata?.notebook_instructions !== true, "notebook_instructions")}>
                                  {node.page.metadata?.notebook_instructions === true ? "Unset notebook instructions" : "Use as notebook instructions"}
                                </DropdownMenuItem>
                              </>}

                              {(node.page.noteType === "text" || node.page.noteType === "music") && (
                                <DropdownMenuItem data-testid={`page-convert-${node.page.path}`} onClick={() => void onConvertPageType(node.page.path, node.page.noteType === "music" ? "text" : "music")}>
                                  Convert to {node.page.noteType === "music" ? "text" : "music"} page
                                </DropdownMenuItem>
                              )}

                              <DropdownMenuItem onClick={() => onRenamePage(node.page.path, node.page.title)}>
                                Rename
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                className="text-destructive focus:text-destructive"
                                onClick={() => onDeletePage(node.page.path, node.page.title)}
                              >
                                Delete
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      );
                    });
                  })()}

                  {(isPageTreeLayout ? (scopedSection ? [scopedSection] : []) : notebook.sections).map((section) => {
                    const sectionOpen = isPageTreeLayout || expandedSections.has(section.path);
                    const sectionActive = !isPageTreeLayout && section.path === activeSectionPath;

                    const isSectionDropTarget =
                      Boolean(draggedPagePath) &&
                      dragOverSectionPath === section.path &&
                      draggedPageSectionPathRef.current !== section.path;

                    return (
                      <div key={section.path} data-testid={`section-${section.path}`}>
                        {!isPageTreeLayout ? (
                        <div
                          className={cn(
                            "group flex items-center rounded transition",
                            compactDesktop ? "min-h-[var(--desktop-tree-section-row-height)] gap-1 px-1.5 py-0.5" : "gap-1.5 px-1.5 py-1",
                            sectionActive ? "bg-surface/80" : "hover:bg-surface/70",
                            isSectionDropTarget && "ring-1 ring-inset ring-accent bg-accent/5"
                          )}
                          data-testid={`section-drop-${section.path}`}
                          onContextMenu={(event) => openSidebarContextMenu(event, notebook, section)}
                          onDragOver={(e) => {
                            const source = draggedPagePath;
                            const sourceContainer = draggedPageSectionPathRef.current;
                            if (!source || !sourceContainer || sourceContainer === section.path) {
                              return;
                            }
                            e.preventDefault();
                            e.dataTransfer.dropEffect = "move";
                            setDragOverSectionPath(section.path);
                            setDragOverPagePath(null);
                            setDragIntent("move");
                            setDragDropSide(null);
                          }}
                          onDragLeave={(e) => {
                            if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                              setDragOverSectionPath((current) => (current === section.path ? null : current));
                            }
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            const source = draggedPagePath;
                            const sourceContainer = draggedPageSectionPathRef.current;
                            if (source && sourceContainer && sourceContainer !== section.path) {
                              void onCrossContainerPageDrop(
                                source,
                                sourceContainer,
                                section.path,
                                null,
                                null
                              );
                            }
                            clearSidebarPageDrag();
                          }}
                        >
                          <TreeToggleButton
                            expanded={sectionOpen}
                            onToggle={() => onToggleSection(section.path)}
                            compact={compactDesktop}
                            label={section.name}
                            testId={`section-toggle-${section.path}`}
                          />
                          <button
                            type="button"
                            className={cn(
                              "flex min-w-0 items-center self-stretch text-left",
                              inlineSectionPath === section.path ? "shrink-0" : "flex-1",
                              compactDesktop ? "gap-1.5" : "min-h-11 gap-2"
                            )}
                            onClick={() => {
                              onSelectSection(section.path);
                              onToggleSection(section.path);
                            }}
                          >
                            {section.name === "Inbox" ? (
                              <Inbox className={cn("text-accent", compactDesktop ? "size-3" : "size-3.5")} />
                            ) : null}
                            {inlineSectionPath !== section.path ? (
                              <span className="truncate text-sm text-foreground">{section.name}</span>
                            ) : null}
                            <CompanionThreadDot
                              status={lookupCompanionSidebarIndicator(companionIndicators, "section", section.path)}
                              testId={`companion-thread-dot-section-${section.path}`}
                            />
                          </button>
                          {inlineSectionPath === section.path ? (
                            <InlineSectionName path={section.path} name={section.name} onCommit={onCommitSectionName} />
                          ) : null}
                          <DropdownMenu>
                            <DropdownMenuTrigger
                              className={cn(
                                "inline-flex shrink-0 items-center justify-center rounded transition hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                sidebarMenuVisibilityClass,
                                compactDesktop ? "size-[var(--desktop-tree-affordance-size)]" : "size-11"
                              )}
                              data-testid={`section-menu-${section.path}`}
                            >
                              <MoreHorizontal className="size-3.5" />
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              {renderSectionMenuItems(notebook, section)}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                        ) : null}

                        {sectionOpen ? (
                          <div className={cn("space-y-0.5", !isPageTreeLayout && (compactDesktop ? "mt-0.5" : "mt-1"))}>
                            {(() => {
                              const sectionRows = pageRowsBySection.get(section.path);
                              const flatNodes = sectionRows?.flatNodes ?? [];
                              const nestingLookup = sectionRows?.nestingLookup ?? EMPTY_PAGE_NESTING_ACTION_LOOKUP;

                              if (!flatNodes.length) {
                                return (
                                  <div
                                    className={cn(
                                      "space-y-2 rounded border border-dashed px-3 py-3 text-xs text-muted-foreground transition",
                                      !isPageTreeLayout && "ml-5",
                                      isSectionDropTarget
                                        ? "border-accent bg-accent/5 text-foreground"
                                        : "border-border"
                                    )}
                                    data-testid={`section-empty-drop-${section.path}`}
                                    onDragOver={(e) => {
                                      const source = draggedPagePath;
                                      const sourceContainer = draggedPageSectionPathRef.current;
                                      if (!source || !sourceContainer || sourceContainer === section.path) {
                                        return;
                                      }
                                      e.preventDefault();
                                      e.dataTransfer.dropEffect = "move";
                                      setDragOverSectionPath(section.path);
                                      setDragOverPagePath(null);
                                      setDragIntent("move");
                                      setDragDropSide(null);
                                    }}
                                    onDragLeave={(e) => {
                                      if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                                        setDragOverSectionPath((current) =>
                                          current === section.path ? null : current
                                        );
                                      }
                                    }}
                                    onDrop={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      const source = draggedPagePath;
                                      const sourceContainer = draggedPageSectionPathRef.current;
                                      if (source && sourceContainer && sourceContainer !== section.path) {
                                        void onCrossContainerPageDrop(
                                          source,
                                          sourceContainer,
                                          section.path,
                                          null,
                                          null
                                        );
                                      }
                                      clearSidebarPageDrag();
                                    }}
                                  >
                                    <p>No pages yet</p>
                                    {notebook.isPortable ? (
                                      <button
                                        type="button"
                                        className="inline-flex items-center gap-1.5 rounded-sm text-foreground/80 underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                        data-testid={`section-empty-link-design-${section.path}`}
                                        onClick={() => onLinkDesign(notebook.rootPath)}
                                      >
                                        <Link2 className="size-3.5" />
                                        Link an existing HTML design…
                                      </button>
                                    ) : null}
                                  </div>
                                );
                              }

                              return flatNodes.flatMap((node) => {
                                const nestingState = getPageNestingActionState(nestingLookup, node.page.path);
                                const active = node.page.path === activePagePath;
                                const isInkPage = node.page.noteType === "ink";
                                const isMusicPage = node.page.noteType === "music";
                                const isJupyterPage = node.page.noteType === "jupyter";
                                const isLogPage = node.page.noteType === "log";
                                const isDesignPage = node.page.noteType === "design";
                                const isAppPage = node.page.noteType === "app";
                                const isSpreadsheetPage = node.page.noteType === "spreadsheet";
                                const isDragging = node.page.path === draggedPagePath;
                                const isNestTarget =
                                  node.page.path === dragOverPagePath &&
                                  dragIntent === "nest" &&
                                  !isDragging &&
                                  node.depth < 2;
                                const isNestBlocked =
                                  node.page.path === dragOverPagePath &&
                                  dragIntent === "nest" &&
                                  !isDragging &&
                                  node.depth >= 2;
                                const isReorderTarget =
                                  node.page.path === dragOverPagePath &&
                                  (dragIntent === "reorder" || dragIntent === "unnest" || dragIntent === "move") &&
                                  !isDragging;
                                const indentPx = resolvePageIndent(isPageTreeLayout ? notebookRootPageIndentBase : sectionPageIndentBase, node.depth);
                                const visibleGhosts =
                                  ghostVersions?.parentPagePath === node.page.path ? ghostVersions.versions : [];

                                const pageRow = (
                                  <div
                                    key={node.page.path}
                                    className={cn(
                                      "group relative flex items-center gap-1 rounded pr-1 transition",
                                      compactDesktop ? (isPageTreeLayout ? scopedListDesktopRowClass : "min-h-[var(--desktop-tree-page-row-height)]") : "min-h-11",
                                      compactDesktop ? "py-0" : "py-0.5",
                                      active
                                        ? "bg-accent/10 text-foreground ring-1 ring-inset ring-accent/30 before:absolute before:inset-y-1 before:left-0 before:w-0.5 before:rounded-full before:bg-accent"
                                        : "hover:bg-surface/70",
                                      isDragging && "opacity-40",
                                      isNestTarget && "ring-1 ring-inset ring-accent bg-accent/5",
                                      isNestBlocked && "ring-1 ring-inset ring-destructive/50",
                                    )}
                                    style={{ paddingLeft: indentPx }}
                                    data-testid={`page-${node.page.path}`}
                                    data-selected={active ? "true" : "false"}
                                    aria-current={active ? "page" : undefined}
                                    onClick={(event) => {
                                      const target = event.target as HTMLElement;
                                      if (target.closest("button[data-page-menu]") || isTreeToggleTarget(target)) return;
                                      onOpenPage(node.page.path);
                                    }}
                                    onContextMenu={(event) => {
                                      event.preventDefault();
                                      setSidebarContextMenu(null);
                                      setGhostContextMenu(null);
                                      setPageContextMenu({
                                        pagePath: node.page.path,
                                        pageTitle: node.page.title,
                                        noteType: node.page.noteType,
                                        keyNote: isPageKeyNote(node.page),
                                        recipe: node.page.metadata?.recipe === true,
                                        notebookInstructions: node.page.metadata?.notebook_instructions === true,
                                        notebookPath: notebook.path,
                                        notebookName: notebook.name,
                                        sectionPath: section.path,
                                        sectionName: section.name,
                                        x: event.clientX,
                                        y: event.clientY,
                                      });
                                    }}
                                    draggable
                                    onPointerDownCapture={(e) => {
                                      dragFromToggleRef.current = isTreeToggleTarget(e.target);
                                    }}
                                    onDragStart={(e) => {
                                      if (dragFromToggleRef.current) {
                                        e.preventDefault();
                                        return;
                                      }
                                      dragStartXRef.current = e.clientX;
                                      draggedPageSectionPathRef.current = section.path;
                                      setDraggedPagePath(node.page.path);
                                      e.dataTransfer.effectAllowed = "move";
                                    }}
                                    onDragOver={(e) => {
                                      e.preventDefault();
                                      const source = draggedPagePath;
                                      if (!source) return;
                                      const sameContainer = draggedPageSectionPathRef.current === section.path;
                                      const delta = e.clientX - dragStartXRef.current;
                                      const rect = e.currentTarget.getBoundingClientRect();
                                      const dropSide = e.clientY < rect.top + rect.height / 2 ? "before" : "after";
                                      setDragOverSectionPath(null);
                                      if (!sameContainer) {
                                        // Cross-section: move as a section-root block at the drop line.
                                        setDragIntent("move");
                                        setDragDropSide(dropSide);
                                        setDragOverPagePath(node.page.path);
                                        return;
                                      }
                                      const sourceNesting = getPageNestingActionState(nestingLookup, source);
                                      if (delta > 36) {
                                        setDragIntent("nest");
                                        setDragDropSide(null);
                                      } else if (delta < -36 && sourceNesting.canOutdent) {
                                        setDragIntent("unnest");
                                        setDragDropSide(dropSide);
                                      } else {
                                        setDragIntent("reorder");
                                        setDragDropSide(dropSide);
                                      }
                                      setDragOverPagePath(node.page.path);
                                    }}
                                    onDragLeave={(e) => {
                                      if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                                        setDragOverPagePath(null);
                                        setDragDropSide(null);
                                      }
                                    }}
                                    onDrop={(e) => {
                                      e.preventDefault();
                                      const source = draggedPagePath;
                                      const sourceContainer = draggedPageSectionPathRef.current;
                                      if (source && dragIntent && source !== node.page.path) {
                                        if (dragIntent === "move" && sourceContainer && sourceContainer !== section.path) {
                                          void onCrossContainerPageDrop(
                                            source,
                                            sourceContainer,
                                            section.path,
                                            node.page.path,
                                            dragDropSide
                                          );
                                        } else if (dragIntent !== "move") {
                                          const drop = resolveSidebarPageDrop({
                                            intent: dragIntent,
                                            sourcePath: source,
                                            targetPath: node.page.path,
                                            dropSide: dragDropSide,
                                            pages: section.pages,
                                            nestingLookup,
                                          });
                                          if (drop) {
                                            void onApplyPageDrop(
                                              section.path,
                                              source,
                                              drop.parentId,
                                              drop.orderedIds
                                            ).catch(() => {});
                                          }
                                        }
                                      }
                                      clearSidebarPageDrag();
                                    }}
                                    onDragEnd={() => {
                                      clearSidebarPageDrag();
                                    }}
                                  >
                                    {isReorderTarget && dragDropSide === "before" && (
                                      <div className="pointer-events-none absolute inset-x-1 top-0 h-0.5 rounded-full bg-accent" />
                                    )}
                                    {isReorderTarget && dragDropSide === "after" && (
                                      <div className="pointer-events-none absolute inset-x-1 bottom-0 h-0.5 rounded-full bg-accent" />
                                    )}
                                    <GripVertical
                                      className="size-3 shrink-0 cursor-grab text-muted-foreground/30 opacity-0 transition-opacity group-hover:opacity-100"
                                      aria-hidden
                                    />
                                    {node.children.length > 0 ? (
                                      <TreeToggleButton
                                        expanded={expandedPages.has(node.page.path)}
                                        onToggle={() => onTogglePage(node.page.path)}
                                        compact={compactDesktop}
                                        label={node.page.title}
                                        testId={`page-toggle-${node.page.path}`}
                                      />
                                    ) : (
                                      <TreeToggleSpacer compact={compactDesktop} />
                                    )}
                                    <button
                                      type="button"
                                      className={cn(
                                        "flex min-w-0 items-center gap-1.5 px-1 text-left",
                                        inlinePageTitlePath === node.page.path && node.page.noteType !== "text" ? "shrink-0" : "flex-1",
                                            compactDesktop ? (isPageTreeLayout ? scopedListDesktopRowClass : "min-h-[var(--desktop-tree-page-row-height)]") : "min-h-11"
                                      )}
                                      onClick={(event) => {
                                        event.stopPropagation();
                                        onOpenPage(node.page.path);
                                      }}
                                    >
                                      {isJupyterPage ? (
                                        <span
                                          className={cn(
                                            "inline-flex shrink-0 items-center justify-center rounded border border-border bg-secondary/70 text-primary",
                                            compactDesktop ? "size-4" : "size-5"
                                          )}
                                          aria-hidden
                                        >
                                          <NotebookPen className="size-3" />
                                        </span>
                                      ) : isLogPage ? (
                                        <ClipboardList className="size-3 shrink-0 text-emerald-600 dark:text-emerald-400" aria-label="Log page" />
                                      ) : isDesignPage ? (
                                        <Palette className="size-3 shrink-0 text-fuchsia-600 dark:text-fuchsia-400" aria-label="Design page" />
                                      ) : isAppPage ? (
                                        <AppWindow className="size-3 shrink-0 text-accent" aria-label="App page" />
                                      ) : isSpreadsheetPage ? (
                                        <Table2 className="size-3 shrink-0 text-chart-2" aria-label="Spreadsheet page" />
                                      ) : isMusicPage ? (
                                        <Music2 className="size-3 shrink-0 text-accent" aria-label="Music page" />
                                      ) : isInkPage ? (
                                        <PenLine className="size-3 shrink-0 text-indigo-400" aria-hidden />
                                      ) : (
                                        <FileText className="size-3 shrink-0 text-muted-foreground/60" aria-hidden />
                                      )}
                                      {isPageKeyNote(node.page) ? (
                                        <Gem
                                          className="size-3 shrink-0 text-accent"
                                          aria-label="Key note"
                                          data-testid={`page-key-note-gem-${node.page.path}`}
                                        />
                                      ) : null}
                                      {inlinePageTitlePath === node.page.path && node.page.noteType !== "text" ? null : <p className={cn(
                                        "truncate",
                                        isPageTreeLayout && compactDesktop ? (active ? "font-medium" : "font-normal") : "font-medium",
                                        scopedListTextClass,
                                        isInkPage && "text-indigo-600 dark:text-indigo-400",
                                        isLogPage && "text-emerald-700 dark:text-emerald-300",
                                        isDesignPage && "text-fuchsia-700 dark:text-fuchsia-300",
                                        isAppPage && "text-accent",
                                        isSpreadsheetPage && "text-chart-2",
                                      )}>{node.page.title}</p>}
                                    <CompanionThreadDot
                                      status={lookupCompanionSidebarIndicator(companionIndicators, "page", node.page.path)}
                                      testId={`companion-thread-dot-page-${node.page.path}`}
                                    />
                                    </button>
                                    {inlinePageTitlePath === node.page.path && node.page.noteType !== "text" ? (
                                      <InlineSectionName path={node.page.path} name={node.page.title} kind="page" onCommit={onCommitPageTitle} />
                                    ) : null}
                                    <PaperCountButton page={node.page} count={paperCounts.get(node.page.path) ?? 0} compact={compactDesktop} onClick={() => showPagePapers(node.page)} />
                                    <DropdownMenu>
                                      <DropdownMenuTrigger
                                        data-page-menu="true"
                                        className={cn(
                                          "inline-flex shrink-0 items-center justify-center rounded transition hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                          sidebarMenuVisibilityClass,
                                          compactDesktop ? "size-[var(--desktop-tree-affordance-size)]" : "size-11"
                                        )}
                                        data-testid={`page-menu-${node.page.path}`}
                                      >
                                        <MoreHorizontal className="size-3.5" />
                                      </DropdownMenuTrigger>
                                      <DropdownMenuContent align="end">
                                        <DropdownMenuItem
                                          data-testid={`page-create-child-${node.page.path}`}
                                          onClick={() =>
                                            onCreatePage({
                                              notebookPath: notebook.path,
                                              notebookName: notebook.name,
                                              sectionPath: section.path,
                                              sectionName: section.name,
                                              parentId: node.page.path,
                                              targetLabel: node.page.title,
                                            })
                                          }
                                        >
                                          New child page
                                        </DropdownMenuItem>
                                        <DropdownMenuItem
                                          data-testid={`page-create-child-jupyter-${node.page.path}`}
                                          onClick={() =>
                                            onCreateJupyterNotebook({
                                              notebookPath: notebook.path,
                                              notebookName: notebook.name,
                                              sectionPath: section.path,
                                              sectionName: section.name,
                                              parentId: node.page.path,
                                              targetLabel: node.page.title,
                                            })
                                          }
                                        >
                                          New child Jupyter notebook
                                        </DropdownMenuItem>
                                        <DropdownMenuSeparator />
                                        <DropdownMenuItem
                                          data-testid={`page-indent-${node.page.path}`}
                                          disabled={!nestingState.canIndent}
                                          onClick={() => {
                                            if (!nestingState.indentParentId) return;
                                            void onNestPage(node.page.path, nestingState.indentParentId).catch(() => {});
                                          }}
                                        >
                                          Indent
                                        </DropdownMenuItem>
                                        <DropdownMenuItem
                                          data-testid={`page-outdent-${node.page.path}`}
                                          disabled={!nestingState.canOutdent}
                                          onClick={() => {
                                            void onNestPage(node.page.path, nestingState.outdentParentId).catch(() => {});
                                          }}
                                        >
                                          Outdent
                                        </DropdownMenuItem>
                                        <DropdownMenuSeparator />
                                        <DropdownMenuItem
                                          data-testid={`page-export-${node.page.path}`}
                                          disabled={
                                            activePagePath !== node.page.path ||
                                            node.page.noteType !== "text"
                                          }
                                          onClick={onExportPage}
                                        >
                                          Export HTML
                                        </DropdownMenuItem>
                                        <DropdownMenuItem
                                          data-testid={`page-export-docx-${node.page.path}`}
                                          disabled={
                                            activePagePath !== node.page.path ||
                                            node.page.noteType !== "text"
                                          }
                                          onClick={onExportDocxPage}
                                        >
                                          <FileDown className="mr-2 size-3.5" />
                                          {node.page.noteType !== "text" ? "Export DOCX (text only)" : "Export DOCX"}
                                        </DropdownMenuItem>
                                        <DropdownMenuItem
                                          data-testid={`page-export-package-${node.page.path}`}
                                          disabled={
                                            activePagePath !== node.page.path ||
                                            node.page.noteType !== "text"
                                          }
                                          onClick={onExportPagePackage}
                                        >
                                          <FileDown className="mr-2 size-3.5" />
                                          Export page package
                                        </DropdownMenuItem>
                                        <DropdownMenuItem
                                          data-testid={`page-view-versions-${node.page.path}`}
                                          disabled={node.page.noteType === "jupyter"}
                                          onClick={() => onTogglePageVersions(node.page.path)}
                                        >
                                          {node.page.noteType === "jupyter"
                                            ? "Versions unavailable"
                                            : getVersionsControlLabel(node.page.path, ghostVersions)}
                                        </DropdownMenuItem>
                                        <DropdownMenuItem
                                          data-testid={`page-key-note-${node.page.path}`}
                                          onClick={() => {
                                            void onSetPageKeyNote(node.page.path, !isPageKeyNote(node.page));
                                          }}
                                        >
                                          {keyNoteMenuLabel(isPageKeyNote(node.page))}
                                        </DropdownMenuItem>
                                        {node.page.noteType === "text" && <>
                                          <DropdownMenuItem onClick={() => void onSetPageKeyNote(node.page.path, node.page.metadata?.recipe !== true, "recipe")}>
                                            {node.page.metadata?.recipe === true ? "Unmark recipe" : "Mark as recipe"}
                                          </DropdownMenuItem>
                                          <DropdownMenuItem onClick={() => void onSetPageKeyNote(node.page.path, node.page.metadata?.notebook_instructions !== true, "notebook_instructions")}>
                                            {node.page.metadata?.notebook_instructions === true ? "Unset notebook instructions" : "Use as notebook instructions"}
                                          </DropdownMenuItem>
                                        </>}

                                        {(node.page.noteType === "text" || node.page.noteType === "music") && (
                                          <DropdownMenuItem data-testid={`page-convert-${node.page.path}`} onClick={() => void onConvertPageType(node.page.path, node.page.noteType === "music" ? "text" : "music")}>
                                            Convert to {node.page.noteType === "music" ? "text" : "music"} page
                                          </DropdownMenuItem>
                                        )}

                                        <DropdownMenuItem onClick={() => onRenamePage(node.page.path, node.page.title)}>
                                          Rename
                                        </DropdownMenuItem>
                                        <DropdownMenuItem
                                          onClick={() => onMovePage(node.page.path, node.page.title, section.path)}
                                        >
                                          Move
                                        </DropdownMenuItem>
                                        <DropdownMenuItem
                                          className="text-destructive focus:text-destructive"
                                          onClick={() => onDeletePage(node.page.path, node.page.title)}
                                        >
                                          Delete
                                        </DropdownMenuItem>
                                      </DropdownMenuContent>
                                    </DropdownMenu>
                                  </div>
                                );

                                const ghostRows = visibleGhosts.map((version) => {
                                  const ghostIndentPx = resolveGhostIndent(isPageTreeLayout ? notebookRootPageIndentBase : sectionPageIndentBase, node.depth);
                                  const isPreviewing = previewedVersionId === version.id;
                                  return (
                                    <div
                                      key={`${node.page.path}::${version.id}`}
                                      className={cn(
                                        "group flex items-center gap-1 rounded pr-1 transition-opacity duration-300",
                                        compactDesktop ? "py-0.5" : "py-1",
                                        ghostVersions?.dismissing ? "opacity-0" : "opacity-70",
                                        isPreviewing
                                          ? "bg-accent/10 ring-1 ring-inset ring-accent/40 opacity-100"
                                          : "text-muted-foreground hover:bg-surface/50"
                                      )}
                                      style={{ paddingLeft: ghostIndentPx }}
                                      data-testid={`ghost-version-${node.page.path}-${version.id}`}
                                      onContextMenu={(event) => {
                                        event.preventDefault();
                                        event.stopPropagation();
                                        setBlankContextMenu(null);
                                        setPageContextMenu(null);
                                        setGhostContextMenu({
                                          parentPagePath: node.page.path,
                                          versionId: version.id,
                                          x: event.clientX,
                                          y: event.clientY,
                                        });
                                      }}
                                    >
                                      <span className="size-3 shrink-0" />
                                      <button
                                        type="button"
                                        className={cn("flex min-w-0 flex-1 items-center text-left", compactDesktop ? "gap-1" : "gap-1.5")}
                                        onClick={() =>
                                          onPreviewGhostVersion(node.page.path, version.id, version.ts)
                                        }
                                      >
                                        <Lock className="size-3 shrink-0 text-muted-foreground/70" aria-hidden />
                                        <p className="truncate text-xs font-medium italic">
                                          {formatVersionLabel(version.ts)}
                                        </p>
                                      </button>
                                    </div>
                                  );
                                });

                                return [pageRow, ...ghostRows];
                              });
                            })()}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}

                  {!isPageTreeLayout && !notebook.sections.length ? (
                    <div className="rounded border border-dashed border-border px-3 py-3 text-xs text-muted-foreground">
                      No sections yet
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}

        {isPageTreeLayout
          ? (!activeNotebook && !isTreeLoading ? (
              <div className="rounded border border-dashed border-border bg-background/60 px-4 py-6 text-center text-sm text-muted-foreground" data-testid="notebook-tree-empty">
                Select a notebook from the rail
              </div>
            ) : null)
          : (visibleNotebooks.length === 0 ? (
              <div className="rounded border border-dashed border-border bg-background/60 px-4 py-6 text-center text-sm text-muted-foreground" data-testid="notebook-tree-empty">
                {closedNotebooks.size > 0
                  ? "All notebooks are closed"
                  : archivedNotebooks.size > 0
                    ? "All notebooks are archived"
                    : "No notebooks yet"}
              </div>
            ) : null)
        }
      </div>
      )}

      {blankContextMenu ? (() => {
        const itemClass = "flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50";
        const run = (action: () => void) => () => { setBlankContextMenu(null); action(); };
        const separator = <div role="separator" className="-mx-1 my-1 h-px bg-border" />;
        return (
        <div
          className="fixed z-50 min-w-48 rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md"
          style={{ top: blankContextMenu.y, left: blankContextMenu.x }}
          onClick={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.preventDefault()}
          ref={fitMenuToViewport}
          key={`${blankContextMenu.x}:${blankContextMenu.y}`}
          role="menu"
          aria-label={isPageTreeLayout ? "Page pane actions" : "Notebook rail actions"}
          data-testid="sidebar-blank-context-menu"
          data-pane={isPageTreeLayout ? "page-tree" : "rail"}
        >
          {isPageTreeLayout ? (
            <>
              <button type="button" role="menuitem" className={itemClass} disabled={!scopedCreateTarget}
                data-testid="blank-menu-new-page"
                onClick={run(() => { if (scopedCreateTarget) onCreatePage(scopedCreateTarget); })}>
                New page
              </button>
              <button type="button" role="menuitem" className={itemClass} disabled={!scopedCreateTarget}
                data-testid="blank-menu-new-music"
                onClick={run(() => { if (scopedCreateTarget) onCreateMusicPage(scopedCreateTarget); })}>
                New music page
              </button>
              <button type="button" role="menuitem" className={itemClass} disabled={!scopedCreateTarget}
                data-testid="blank-menu-new-jupyter"
                onClick={run(() => { if (scopedCreateTarget) onCreateJupyterNotebook(scopedCreateTarget); })}>
                New Jupyter notebook
              </button>
              <button type="button" role="menuitem" className={itemClass} disabled={!scopedCreateTarget}
                data-testid="blank-menu-new-log"
                onClick={run(() => { if (scopedCreateTarget) onCreateLogPage(scopedCreateTarget); })}>
                New log
              </button>
              <button type="button" role="menuitem" className={itemClass} disabled={!scopedCreateTarget}
                data-testid="blank-menu-new-spreadsheet"
                onClick={run(() => { if (scopedCreateTarget) onCreateSpreadsheetPage(scopedCreateTarget); })}>
                New spreadsheet
              </button>
              {scopedSection ? (
                <>
                  {separator}
                  <button type="button" role="menuitem" className={itemClass}
                    data-testid="blank-menu-import-docx"
                    onClick={run(() => onImportDocx(scopedSection.path))}>
                    Import DOCX
                  </button>
                  <button type="button" role="menuitem" className={itemClass}
                    data-testid="blank-menu-import-package"
                    onClick={run(() => onImportPagePackage(scopedSection.path))}>
                    Import page package
                  </button>
                </>
              ) : null}
              {onCollapseTree ? (
                <>
                  {separator}
                  <button type="button" role="menuitem" className={itemClass}
                    data-testid="blank-menu-collapse-pages"
                    onClick={run(onCollapseTree)}>
                    Collapse page pane
                  </button>
                </>
              ) : null}
            </>
          ) : (
            <>
              <button type="button" role="menuitem" className={itemClass} disabled={!activeNotebook}
                data-testid="blank-menu-new-section"
                onClick={run(() => { if (activeNotebook) onCreateSection(activeNotebook.path, activeNotebook.name); })}>
                {activeNotebook ? `New section in ${activeNotebook.name}` : "New section"}
              </button>
              <button type="button" role="menuitem" className={itemClass}
                data-testid="blank-menu-new-notebook"
                onClick={run(onCreateNotebook)}>
                New notebook
              </button>
              {separator}
              <button type="button" role="menuitem" className={itemClass}
                data-testid="blank-menu-open-notebook"
                onClick={run(() => setPickerOpen(true))}>
                Open notebook…
              </button>
              {onOpenWorkspace ? (
                <button type="button" role="menuitem" className={itemClass}
                  data-testid="blank-menu-open-workspace"
                  onClick={run(onOpenWorkspace)}>
                  Open workspace…
                </button>
              ) : null}
              {onCollapseRail ? (
                <>
                  {separator}
                  <button type="button" role="menuitem" className={itemClass}
                    data-testid="blank-menu-collapse-rail"
                    onClick={run(onCollapseRail)}>
                    Collapse notebook rail
                  </button>
                </>
              ) : null}
            </>
          )}
        </div>
        );
      })() : null}

      {sidebarContextMenu ? (
        <div
          className="fixed z-50 min-w-48 rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md"
          style={{ top: sidebarContextMenu.y, left: sidebarContextMenu.x }}
          onClick={(event) => event.stopPropagation()}
          role="menu"
          aria-label={`${sidebarContextMenu.section ? "Section" : "Notebook"} actions`}
          data-testid={`sidebar-context-menu-${sidebarContextMenu.section?.path ?? sidebarContextMenu.notebook.path}`}
        >
          {!sidebarContextMenu.section ? (
            <button type="button" role="menuitem" className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => {
                setSidebarContextMenu(null);
                onCreateSection(sidebarContextMenu.notebook.path, sidebarContextMenu.notebook.name);
              }}>
              New section
            </button>
          ) : null}
          <button type="button" role="menuitem" className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => {
              setSidebarContextMenu(null);
              onCreatePage(sidebarContextMenu.section
                ? sectionTarget(sidebarContextMenu.notebook, sidebarContextMenu.section)
                : notebookRootTarget(sidebarContextMenu.notebook));
            }}>
            New page
          </button>
          <button type="button" role="menuitem" className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => {
              setSidebarContextMenu(null);
              if (sidebarContextMenu.section) onRenameSection(sidebarContextMenu.section.path, sidebarContextMenu.section.name, sidebarContextMenu.notebook.path);
              else onRenameNotebook(sidebarContextMenu.notebook.path, sidebarContextMenu.notebook.name, sidebarContextMenu.notebook.isPortable);
            }}>
            {sidebarContextMenu.section ? "Rename section" : "Rename notebook"}
          </button>
          {!sidebarContextMenu.section ? (
            <button type="button" role="menuitem" className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => {
                setSidebarContextMenu(null);
                onCloseNotebook(sidebarContextMenu.notebook.path);
              }}>
              Close notebook
            </button>
          ) : null}
          <button type="button" role="menuitem" className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm text-destructive hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => {
              setSidebarContextMenu(null);
              if (sidebarContextMenu.section) onDeleteSection(sidebarContextMenu.section.path, sidebarContextMenu.section.name);
              else onDeleteNotebook(sidebarContextMenu.notebook.path, sidebarContextMenu.notebook.name, sidebarContextMenu.notebook.isPortable);
            }}>
            {sidebarContextMenu.section ? "Delete section" : sidebarContextMenu.notebook.isPortable ? "Remove notebook" : "Delete notebook"}
          </button>
        </div>
      ) : null}

      {pageContextMenu ? (
        <div
          className="fixed z-50 min-w-[12rem] rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md"
          style={{ top: pageContextMenu.y, left: pageContextMenu.x }}
          onClick={(event) => event.stopPropagation()}
          data-testid={`page-context-menu-${pageContextMenu.pagePath}`}
        >
          <button
            type="button"
            className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground"
            onClick={() => {
              setPageContextMenu(null);
              void onDirectCreatePage({
                notebookPath: pageContextMenu.notebookPath,
                notebookName: pageContextMenu.notebookName,
                sectionPath: pageContextMenu.sectionPath ?? null,
                sectionName: pageContextMenu.sectionName ?? null,
                parentId: pageContextMenu.pagePath,
                targetLabel: pageContextMenu.pageTitle,
              });
            }}
            data-testid={`page-context-create-${pageContextMenu.pagePath}`}
          >
            New child page
          </button>
          <button
            type="button"
            className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground"
            onClick={() => {
              setPageContextMenu(null);
              onCreateMusicPage({
                notebookPath: pageContextMenu.notebookPath,
                notebookName: pageContextMenu.notebookName,
                sectionPath: pageContextMenu.sectionPath ?? null,
                sectionName: pageContextMenu.sectionName ?? null,
                parentId: pageContextMenu.pagePath,
                targetLabel: pageContextMenu.pageTitle,
              });
            }}
            data-testid={`page-context-create-music-${pageContextMenu.pagePath}`}
          >
            New child music page
          </button>
          <button
            type="button"
            className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground"
            onClick={() => {
              setPageContextMenu(null);
              onCreateJupyterNotebook({
                notebookPath: pageContextMenu.notebookPath,
                notebookName: pageContextMenu.notebookName,
                sectionPath: pageContextMenu.sectionPath ?? null,
                sectionName: pageContextMenu.sectionName ?? null,
                parentId: pageContextMenu.pagePath,
                targetLabel: pageContextMenu.pageTitle,
              });
            }}
            data-testid={`page-context-create-jupyter-${pageContextMenu.pagePath}`}
          >
            New child Jupyter notebook
          </button>
          <button
            type="button"
            className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground"
            onClick={() => {
              setPageContextMenu(null);
              onCreateLogPage({
                notebookPath: pageContextMenu.notebookPath,
                notebookName: pageContextMenu.notebookName,
                sectionPath: pageContextMenu.sectionPath ?? null,
                sectionName: pageContextMenu.sectionName ?? null,
                parentId: pageContextMenu.pagePath,
                targetLabel: pageContextMenu.pageTitle,
              });
            }}
            data-testid={`page-context-create-log-${pageContextMenu.pagePath}`}
          >
            New child log
          </button>
          <button
            type="button"
            className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground"
            onClick={() => {
              setPageContextMenu(null);
              onCreateSpreadsheetPage({
                notebookPath: pageContextMenu.notebookPath,
                notebookName: pageContextMenu.notebookName,
                sectionPath: pageContextMenu.sectionPath ?? null,
                sectionName: pageContextMenu.sectionName ?? null,
                parentId: pageContextMenu.pagePath,
                targetLabel: pageContextMenu.pageTitle,
              });
            }}
            data-testid={`page-context-create-spreadsheet-${pageContextMenu.pagePath}`}
          >
            New child spreadsheet
          </button>
          <div className="my-1 h-px bg-border" role="separator" />
          <button
            type="button"
            className={cn(
              "flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm",
              pageContextMenu.noteType === "jupyter"
                ? "cursor-not-allowed text-muted-foreground"
                : "hover:bg-accent hover:text-accent-foreground"
            )}
            onClick={() => {
              if (pageContextMenu.noteType === "jupyter") return;
              onTogglePageVersions(pageContextMenu.pagePath);
            }}
            disabled={pageContextMenu.noteType === "jupyter"}
          >
            {pageContextMenu.noteType === "jupyter"
              ? "Versions unavailable"
              : getVersionsControlLabel(pageContextMenu.pagePath, ghostVersions)}
          </button>
          <button
            type="button"
            className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground"
            onClick={() => {
              setPageContextMenu(null);
              void onSetPageKeyNote(pageContextMenu.pagePath, !pageContextMenu.keyNote);
            }}
            data-testid={`page-context-key-note-${pageContextMenu.pagePath}`}
          >
            {keyNoteMenuLabel(pageContextMenu.keyNote)}
          </button>
          {pageContextMenu.noteType === "text" && <>
            <button type="button" className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground"
              onClick={() => { setPageContextMenu(null); void onSetPageKeyNote(pageContextMenu.pagePath, !pageContextMenu.recipe, "recipe"); }}>
              {pageContextMenu.recipe ? "Unmark recipe" : "Mark as recipe"}
            </button>
            <button type="button" className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground"
              onClick={() => { setPageContextMenu(null); void onSetPageKeyNote(pageContextMenu.pagePath, !pageContextMenu.notebookInstructions, "notebook_instructions"); }}>
              {pageContextMenu.notebookInstructions ? "Unset notebook instructions" : "Use as notebook instructions"}
            </button>
          </>}
          {(pageContextMenu.noteType === "text" || pageContextMenu.noteType === "music") && (
            <button type="button" role="menuitem" className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground"
              data-testid={`page-context-convert-${pageContextMenu.pagePath}`}
              onClick={() => { setPageContextMenu(null); void onConvertPageType(pageContextMenu.pagePath, pageContextMenu.noteType === "music" ? "text" : "music"); }}>
              Convert to {pageContextMenu.noteType === "music" ? "text" : "music"} page
            </button>
          )}
          <button
            type="button"
            className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground"
            onClick={() => {
              setPageContextMenu(null);
              onTogglePinnedPage(pageContextMenu.pagePath);
            }}
            data-testid={`page-context-pin-${pageContextMenu.pagePath}`}
          >
            {pinnedPages.has(pageContextMenu.pagePath) ? (
              <PinOff className="mr-2 size-3.5" />
            ) : (
              <Pin className="mr-2 size-3.5" />
            )}
            {pinnedPages.has(pageContextMenu.pagePath) ? "Unpin page" : "Pin page"}
          </button>
          <button
            type="button"
            className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground"
            onClick={() => {
              setPageContextMenu(null);
              onRenamePage(pageContextMenu.pagePath, pageContextMenu.pageTitle);
            }}
          >
            Rename
          </button>
          <button
            type="button"
            className={cn(
              "flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm",
              pageContextMenu.sectionPath
                ? "hover:bg-accent hover:text-accent-foreground"
                : "cursor-not-allowed text-muted-foreground"
            )}
            disabled={!pageContextMenu.sectionPath}
            onClick={() => {
              if (!pageContextMenu.sectionPath) return;
              setPageContextMenu(null);
              onMovePage(pageContextMenu.pagePath, pageContextMenu.pageTitle, pageContextMenu.sectionPath);
            }}
          >
            Move
          </button>
          <button
            type="button"
            className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm text-destructive hover:bg-destructive/10"
            onClick={() => {
              setPageContextMenu(null);
              onDeletePage(pageContextMenu.pagePath, pageContextMenu.pageTitle);
            }}
          >
            Delete
          </button>
        </div>
      ) : null}

      {ghostContextMenu ? (
        <div
          className="fixed z-50 min-w-[12rem] rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md"
          style={{ top: ghostContextMenu.y, left: ghostContextMenu.x }}
          onClick={(event) => event.stopPropagation()}
          data-testid={`ghost-context-menu-${ghostContextMenu.versionId}`}
        >
          <button
            type="button"
            className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground"
            onClick={() => onRestoreGhostVersion(ghostContextMenu.parentPagePath, ghostContextMenu.versionId)}
          >
            Restore this version
          </button>
          <button
            type="button"
            className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground"
            onClick={() => {
              setGhostContextMenu(null);
              onDismissGhostVersions();
            }}
          >
            Dismiss versions
          </button>
        </div>
      ) : null}
    </div>
  );
});

Sidebar.displayName = "Sidebar";

function extractComments(metadata: Record<string, unknown>): PageComment[] {
  const raw = metadata.comments;
  if (!Array.isArray(raw)) return [];
  return raw as PageComment[];
}

function VersionPreviewBanner({
  versionTs,
  onExit,
}: {
  versionTs: string;
  onExit: () => void;
}) {
  return (
    <div
      className="flex shrink-0 items-center gap-2 border-b border-border/70 bg-muted/40 px-3 py-2 text-sm md:px-6"
      data-testid="version-preview-banner"
    >
      <Lock className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 truncate text-muted-foreground">
        Viewing read-only snapshot from {formatVersionLabel(versionTs)}
      </span>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="ml-auto shrink-0"
        onClick={onExit}
        data-testid="version-preview-exit"
      >
        Back to current
      </Button>
    </div>
  );
}

/**
 * AC8 (SN-84): Visible banner that appears when the active page has been
 * changed on disk by an external API write (e.g. companion page_write).
 * Distinct from the subtle toolbar dot — this bar is hard to miss.
 */
function PageChangedBanner({ onReload }: { onReload: () => void }) {
  return (
    <div
      className="flex shrink-0 items-center gap-2 border-b border-accent/30 bg-accent/10 px-3 py-2 text-sm md:px-6"
      data-testid="page-changed-banner"
      role="status"
      aria-live="polite"
    >
      <AlertTriangle className="size-3.5 shrink-0 text-accent" aria-hidden />
      <span className="min-w-0 flex-1 truncate text-accent">
        Page updated externally — click Reload to view the latest content in the editor.
      </span>
      <Button
        type="button"
        size="sm"
        variant="default"
        className="ml-auto shrink-0 bg-accent text-accent-foreground hover:bg-accent/90"
        onClick={onReload}
        data-testid="page-changed-reload-btn"
      >
        Reload
      </Button>
    </div>
  );
}

function EditorPanel({
  draft,
  editorRef,
  annotationLayerRef,
  inkEngine,
  readOnly = false,
  previewContent,
  previewAnnotationsJson,
  onTitleCommit,
  focusPageTitle,
  onContentChange,
  onAttachPaper,
  onPromotePdf,
  onPersistAttachment,
  onSelectionContextChange,
  onPdfAttachmentOpen,
  onAnnotationSaveStatusChange,
  onCommentsChange,
  onPageLinesChange,
  onMainFlowWidthChange,
}: {
  draft: PageDraft;
  editorRef: React.RefObject<RichTextEditorHandle | null>;
  annotationLayerRef: React.RefObject<AnnotationLayerHandle | null>;
  inkEngine: AvailableInkEngineId;
  readOnly?: boolean;
  previewContent?: string;
  previewAnnotationsJson?: string;
  onTitleCommit: (path: string, title: string) => void;
  focusPageTitle: boolean;
  onContentChange: (content: string) => void;
  onAttachPaper?: () => void;
  onPromotePdf?: (target: PdfAttachmentTarget) => void;
  onPersistAttachment: (input: {
    pagePath: string;
    html: string;
    assetUrl: string;
  }) => Promise<boolean>;
  onSelectionContextChange: (context: EditorSectionContext | null) => void;
  onPdfAttachmentOpen?: (target: PdfAttachmentTarget) => void;
  onAnnotationSaveStatusChange?: (status: "idle" | "saving" | "saved" | "error") => void;
  onCommentsChange?: (comments: PageComment[]) => void;
  onPageLinesChange?: (next: PageLinesSetting) => void;
  onMainFlowWidthChange?: (next: number) => void;
}) {
  const [annotationMode, setAnnotationMode] = React.useState<"edit" | "draw">("edit");
  const [annotationHistory, setAnnotationHistory] = React.useState({
    canUndo: false,
    canRedo: false,
  });
  const [annotationScene, setAnnotationScene] = React.useState<unknown | null>(null);
  const [drawableBottom, setDrawableBottom] = React.useState<number | undefined>(undefined);
  const [inkTool, setInkTool] = React.useState<InkTool>("draw");
  const [inkColor, setInkColor] = React.useState<InkColor>("black");
  const [inkStroke, setInkStroke] = React.useState<InkSize>("m");
  const [localPdfReader, setLocalPdfReader] = React.useState<PdfAttachmentTarget | null>(null);
  const isDrawMode = annotationMode === "draw" && !readOnly;
  const panelRef = React.useRef<HTMLDivElement | null>(null);
  const displayedPathRef = React.useRef(draft.path);

  React.useEffect(() => {
    setAnnotationMode("edit");
    setInkTool("draw");
    setInkColor("black");
    setInkStroke("m");
  }, [draft.path]);

  React.useLayoutEffect(() => {
    setAnnotationScene(null);
    setDrawableBottom(undefined);
  }, [draft.path, inkEngine, previewAnnotationsJson]);

  React.useEffect(() => {
    if (previewAnnotationsJson !== undefined) return;
    let cancelled = false;
    const sidecar = inkSidecars[inkEngine].annotation;
    const cached = sidecar.getCached(draft.path);
    if (cached?.drawableBottom != null) setDrawableBottom(cached.drawableBottom);
    void sidecar.load(draft.path).then(({ drawableBottom: bottom }) => {
      if (!cancelled && bottom != null) setDrawableBottom((current) => current ?? bottom);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [draft.path, inkEngine, previewAnnotationsJson]);

  const handleDrawableBottomChange = React.useCallback((value: number) => {
    setDrawableBottom((current) => (current === value ? current : value));
  }, []);

  const openPdfReader = React.useCallback(
    (target: PdfAttachmentTarget) => {
      if (onPdfAttachmentOpen) {
        onPdfAttachmentOpen(target);
        return;
      }
      setLocalPdfReader(target);
    },
    [onPdfAttachmentOpen]
  );

  const handlePdfAttachmentOpenCapture = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement> | React.PointerEvent<HTMLDivElement>) => {
      // SN-366: only a primary press opens the reader; right-click must reach the chip context menu.
      if (readOnly || isDrawMode || event.button !== 0) return;
      const target = resolvePdfAttachmentTarget(
        event.target instanceof Element ? event.target : null
      );
      if (!target) return;
      event.preventDefault();
      event.stopPropagation();
      openPdfReader(target);
    },
    [isDrawMode, openPdfReader, readOnly]
  );

  React.useEffect(() => {
    const panel = panelRef.current;
    if (!panel || readOnly) return;

    const openPdfAttachment = (event: MouseEvent | PointerEvent) => {
      if (isDrawMode || event.button !== 0) return;
      if (!(event.target instanceof Node) || !panel.contains(event.target)) return;
      const target = resolvePdfAttachmentTarget(
        event.target instanceof Element ? event.target : null
      );
      if (!target) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      openPdfReader(target);
    };

    document.addEventListener("pointerdown", openPdfAttachment, true);
    document.addEventListener("click", openPdfAttachment, true);
    return () => {
      document.removeEventListener("pointerdown", openPdfAttachment, true);
      document.removeEventListener("click", openPdfAttachment, true);
    };
  }, [isDrawMode, openPdfReader, readOnly]);

  const handleAnnotationModeChange = React.useCallback(
    (nextMode: "edit" | "draw") => {
      if (annotationMode === "draw" && nextMode === "edit") {
        // SN-245: start the ink save but never gate the mode switch on it.
        // Awaiting the network PUT kept the editor non-editable with
        // `user-select: none` for seconds (or indefinitely on a stalled
        // connection), which broke click-and-drag selection after drawing.
        // The layer stays mounted (read-only) in edit mode, so the save completes.
        const layerRef = annotationLayerRef;
        if (layerRef && typeof layerRef !== "function" && layerRef.current) {
          void layerRef.current.flushPending().catch(() => {
            // keep in-memory ink visible even if flush fails
          });
        }
      }
      setAnnotationMode(nextMode);
    },
    [annotationLayerRef, annotationMode]
  );

  const effectiveContent = React.useMemo(
    () => buildEffectiveEditorHtml(draft, previewContent),
    [draft, previewContent]
  );

  const initialComments = React.useMemo(
    () => extractComments(draft.metadata),
    // Re-derive only when the page changes (key) or metadata.comments reference changes.
    [draft.path, draft.metadata]
  );

  const pageLines = React.useMemo(
    () => pageLinesFromMetadata(draft.metadata),
    [draft.metadata]
  );

  const mainFlowWidth = mainFlowWidthFromMetadata(draft.metadata);

  React.useLayoutEffect(() => {
    if (previewContent !== undefined || previewAnnotationsJson !== undefined) {
      displayedPathRef.current = draft.path;
      return;
    }

    if (draft.path === displayedPathRef.current) {
      return;
    }

    const previousPath = displayedPathRef.current;
    displayedPathRef.current = draft.path;

    if (previousPath && previousPath !== draft.path) {
      void annotationLayerRef.current?.flushPending().catch(() => undefined);
    }

    const swapPlan = planPageSwap(draft, pageContentCache.get(draft.path), previewContent);
    editorRef.current?.swapContent(swapPlan.html);
  }, [annotationLayerRef, draft, editorRef, previewAnnotationsJson, previewContent]);

  function handleContentChange(content: string) {
    if (readOnly) return;
    onContentChange(content);
  }

  return (
    <div
      ref={panelRef}
      className="relative flex h-full min-h-0 flex-col px-0 py-2 md:px-8 md:py-3 xl:px-6 xl:py-2"
      data-testid="annotated-editor-panel"
      onClickCapture={handlePdfAttachmentOpenCapture}
      onPointerDownCapture={handlePdfAttachmentOpenCapture}
    >
      <RichTextEditor
        ref={editorRef as React.Ref<RichTextEditorHandle>}
        content={effectiveContent}
        pagePath={draft.path}
        readOnly={readOnly}
        annotationMode={readOnly ? "edit" : annotationMode}
        onAnnotationModeChange={handleAnnotationModeChange}
        annotationLayerRef={
          annotationLayerRef
        }
        annotationHistory={annotationHistory}
        annotationScene={annotationScene}
        inkTool={inkTool}
        inkColor={inkColor}
        inkStroke={inkStroke}
        onInkToolChange={setInkTool}
        onInkColorChange={setInkColor}
        onInkStrokeChange={setInkStroke}
        annotationOverlay={
          <AnnotationLayer
            key={inkEngine}
            inkEngine={inkEngine}
            handleRef={annotationLayerRef}
            pagePath={draft.path}
            mode={readOnly ? "edit" : annotationMode}
            readOnly={readOnly}
            previewSidecarJson={previewAnnotationsJson}
            onSaveStatusChange={onAnnotationSaveStatusChange}
            onHistoryChange={setAnnotationHistory}
            onSceneChange={setAnnotationScene}
            inkColor={inkColor}
            inkStroke={inkStroke}
            inkTool={inkTool}
          />
        }
        onChange={handleContentChange}
        onAttachPaper={onAttachPaper}
        onPromotePdf={onPromotePdf}
        onPersistAttachment={onPersistAttachment}
        onSelectionContextChange={onSelectionContextChange}
        placeholder="Start writing..."
        pageTitle={draft.title}
        pageCreatedAt={draft.createdAt ?? draft.updatedAt}
        onPageTitleCommit={(title) => onTitleCommit(draft.path, title)}
        focusPageTitle={focusPageTitle}
        drawableBottom={drawableBottom}
        onDrawableBottomChange={handleDrawableBottomChange}
        onPdfAttachmentOpen={openPdfReader}
        className="min-h-0 flex-1"
        initialComments={readOnly ? [] : initialComments}
        onCommentsChange={readOnly ? undefined : onCommentsChange}
        pageLines={pageLines}
        onPageLinesChange={readOnly ? undefined : onPageLinesChange}
        mainFlowWidth={mainFlowWidth}
        onMainFlowWidthChange={readOnly ? undefined : onMainFlowWidthChange}
      />
      {localPdfReader ? (
        <ImmersivePdfReader
          key={localPdfReader.href}
          inkEngine={inkEngine}
          href={localPdfReader.href}
          fileName={localPdfReader.fileName}
          onClose={() => setLocalPdfReader(null)}
        />
      ) : null}
    </div>
  );
}

function EmptyState({
  activeNotebook,
  activeSection,
  onCreateNotebook,
  onCreatePage,
  onOpenCapture,
}: {
  activeNotebook: VaultNotebook | null;
  activeSection: VaultSection | null;
  onCreateNotebook: () => void;
  onCreatePage: () => void;
  onOpenCapture: () => void;
}) {
  return (
    <div className="flex h-full items-center justify-center p-8">
      <div className="max-w-lg rounded border border-border bg-background/80 p-6 text-center">
        <p className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">
          {activeSection ? "Section ready" : activeNotebook ? "Notebook ready" : "Vault empty"}
        </p>
        <p className="mt-2 font-serif text-3xl">
          {activeSection ? `No pages in ${activeSection.name}` : activeNotebook ? `No section selected in ${activeNotebook.name}` : "Start with a notebook"}
        </p>
        <p className="mt-3 text-sm text-muted-foreground">
          {activeSection
            ? "Create a page in this real vault section, or capture text directly to Inbox."
            : activeNotebook
              ? "Add a section, or use capture to let Inbox be created and selected for you."
              : "Create a notebook to establish the vault hierarchy, then add sections and pages."}
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          <Button onClick={activeSection ? onCreatePage : onCreateNotebook}>
            {activeSection ? (
              <>
                <Plus className="size-4" />
                New page
              </>
            ) : (
              <>
                <FolderPlus className="size-4" />
                New notebook
              </>
            )}
          </Button>
          <Button variant="outline" onClick={onOpenCapture}>
            <Inbox className="size-4" />
            Capture to Inbox
          </Button>
        </div>
      </div>
    </div>
  );
}

function apiDocumentToVaultPage(page: ApiPageDocument): VaultPage {
  return {
    id: page.path,
    path: page.path,
    title: page.title,
    slug: page.slug,
    createdAt: page.createdAt,
    updatedAt: page.updatedAt,
    preview: page.preview,
    content: page.content,
    hasFrontmatterError: page.hasFrontmatterError,
    parentId: page.parentId,
    noteType: page.noteType,
    keyNote: isPageKeyNote(page),
    metadata: page.metadata,
    designLinked: page.designLinked,
    sourceMissing: page.sourceMissing,
  };
}

// SN-352: the browser context menu must never win inside the sidebars. The tree
// opens its own pane-specific menus; any chrome outside it (collapsed strip,
// resize handle) just suppresses the native menu. Editable fields are exempt.
function isEditableContextTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(target.closest("input, textarea, [contenteditable='true'], [contenteditable='']"));
}

// Keep a pointer-anchored fixed menu fully on screen (flip/clamp after measuring).
function fitMenuToViewport(node: HTMLElement | null) {
  if (!node) return;
  const margin = 8;
  const rect = node.getBoundingClientRect();
  if (rect.bottom > window.innerHeight - margin) node.style.top = `${Math.max(margin, window.innerHeight - rect.height - margin)}px`;
  if (rect.right > window.innerWidth - margin) node.style.left = `${Math.max(margin, window.innerWidth - rect.width - margin)}px`;
}

function suppressSidebarChromeContextMenu(event: React.MouseEvent) {
  if (event.defaultPrevented || isEditableContextTarget(event.target)) return;
  event.preventDefault();
}

function appendPageToTree(
  tree: VaultNotebook[],
  apiPage: ApiPageDocument,
  page: VaultPage
): VaultNotebook[] {
  return tree.map((notebook) => {
    if (notebook.path !== apiPage.notebookPath) {
      return notebook;
    }

    if (!apiPage.sectionPath) {
      if (notebook.pages.some((existing) => existing.path === page.path)) {
        return notebook;
      }
      return { ...notebook, pages: [...notebook.pages, page] };
    }

    return {
      ...notebook,
      sections: notebook.sections.map((section) => {
        if (section.path !== apiPage.sectionPath) {
          return section;
        }

        if (section.pages.some((existing) => existing.path === page.path)) {
          return section;
        }

        return {
          ...section,
          pages: [...section.pages, page],
        };
      }),
    };
  });
}

function resolveCreateTargetFromSelection(selection: TreeSelection): CreatePageTarget | null {
  if (!selection.notebook) {
    return null;
  }

  if (selection.page) {
    return {
      notebookPath: selection.notebook.path,
      notebookName: selection.notebook.name,
      sectionPath: selection.section?.path ?? null,
      sectionName: selection.section?.name ?? null,
      parentId: selection.page.path,
      targetLabel: selection.page.title,
    };
  }

  if (selection.section) {
    return {
      notebookPath: selection.notebook.path,
      notebookName: selection.notebook.name,
      sectionPath: selection.section.path,
      sectionName: selection.section.name,
      parentId: null,
      targetLabel: selection.section.name,
    };
  }

  return {
    notebookPath: selection.notebook.path,
    notebookName: selection.notebook.name,
    sectionPath: null,
    sectionName: null,
    parentId: null,
    targetLabel: selection.notebook.name,
  };
}

function selectionFromApiPage(tree: VaultNotebook[], page: ApiPageDocument): TreeSelection {
  const vaultPage = apiDocumentToVaultPage(page);
  const notebook = tree.find((item) => item.path === page.notebookPath) ?? null;
  const section = page.sectionPath
    ? notebook?.sections.find((item) => item.path === page.sectionPath) ?? null
    : null;
  return { notebook, section, page: vaultPage };
}

function resolveSelection(
  tree: VaultNotebook[],
  preferred: { notebookPath?: string | null; sectionPath?: string | null; pagePath?: string | null }
): TreeSelection {
  if (preferred.pagePath) {
    for (const notebook of tree) {
      const rootPage = notebook.pages.find((item) => item.path === preferred.pagePath);
      if (rootPage) {
        return { notebook, section: null, page: rootPage };
      }

      for (const section of notebook.sections) {
        const page = section.pages.find((item) => item.path === preferred.pagePath);
        if (page) {
          return { notebook, section, page };
        }
      }
    }
  }

  if (preferred.sectionPath) {
    for (const notebook of tree) {
      const section = notebook.sections.find((item) => item.path === preferred.sectionPath);
      if (section) {
        return {
          notebook,
          section,
          page: section.pages[0] ?? null,
        };
      }
    }
  }

  if (preferred.notebookPath) {
    const notebook = tree.find((item) => item.path === preferred.notebookPath) ?? null;
    if (notebook) {
      return {
        notebook,
        section: notebook.sections[0] ?? null,
        page: notebook.pages[0] ?? notebook.sections[0]?.pages[0] ?? null,
      };
    }
  }

  for (const notebook of tree) {
    if (notebook.pages[0]) {
      return { notebook, section: null, page: notebook.pages[0] };
    }

    for (const section of notebook.sections) {
      if (section.pages[0]) {
        return { notebook, section, page: section.pages[0] };
      }
    }
  }

  const notebook = tree[0] ?? null;
  return {
    notebook,
    section: notebook?.sections[0] ?? null,
    page: null,
  };
}

function draftFromTreePage(selection: TreeSelection): PageDraft {
  if (!selection.notebook || !selection.page) {
    throw new Error("Cannot create a page draft from an empty selection.");
  }

  const portableRoot = selection.notebook.rootPath?.trim() || "";
  let resolvedDiskPath: string | undefined;
  if (portableRoot && selection.page.path.startsWith(`${selection.notebook.path}/`)) {
    const remainder = selection.page.path.slice(selection.notebook.path.length + 1);
    resolvedDiskPath = `${portableRoot.replace(/[\\/]+$/, "")}/${remainder}`;
  }

  return {
    ...selection.page,
    body: selection.page.content,
    metadata: selection.page.metadata ?? {},
    notebookPath: selection.notebook.path,
    notebookName: selection.notebook.name,
    sectionPath: selection.section?.path ?? null,
    sectionName: selection.section?.name ?? null,
    resolvedDiskPath,
    designLinked: selection.page.designLinked,
    sourceMissing: selection.page.sourceMissing,
  };
}

function buildHeaderContext(selection: TreeSelection, tree: VaultNotebook[]) {
  if (selection.page && isBibliographyPath(selection.page.path)) {
    const home = paperHomeNotebook(selection.page, tree);
    return { title: home?.name ?? "Notebook", subtitle: "Bibliography" };
  }
  if (selection.page && selection.section && selection.notebook) {
    return {
      title: selection.notebook.name,
      subtitle: selection.section.name,
    };
  }

  if (selection.page && selection.notebook) {
    return {
      title: selection.notebook.name,
      subtitle: "Root",
    };
  }

  if (selection.section && selection.notebook) {
    return {
      title: selection.section.name,
      subtitle: selection.notebook.name,
    };
  }

  if (selection.notebook) {
    return {
      title: selection.notebook.name,
      subtitle: "Notebook",
    };
  }

  return {
    title: "Smart Notes",
    subtitle: null,
  };
}

function remapSelectionAfterRename(input: {
  notebook: string | null;
  section: string | null;
  page: string | null;
  previousPath: string;
  nextPath: string;
}) {
  return {
    notebookPath: replacePathPrefix(input.notebook, input.previousPath, input.nextPath),
    sectionPath: replacePathPrefix(input.section, input.previousPath, input.nextPath),
    pagePath: replacePathPrefix(input.page, input.previousPath, input.nextPath),
  };
}

function replacePathPrefix(currentPath: string | null, previousPath: string, nextPath: string) {
  if (!currentPath || (currentPath !== previousPath && !currentPath.startsWith(`${previousPath}/`))) {
    return currentPath;
  }

  return `${nextPath}${currentPath.slice(previousPath.length)}`;
}

function snapshotDraft(page: Pick<PageDraft, "path" | "title" | "content">) {
  return buildReloadDraftSnapshot(page);
}

function isPageReloadPending(latestPage: ApiPageDocument, visibleDraft: PageDraft) {
  if (latestPage.path !== visibleDraft.path) {
    return false;
  }

  return (
    latestPage.title !== visibleDraft.title ||
    latestPage.body !== visibleDraft.content ||
    latestPage.content !== visibleDraft.content
  );
}

function toggleSetValue(source: Set<string>, id: string) {
  const next = new Set(source);
  if (next.has(id)) {
    next.delete(id);
  } else {
    next.add(id);
  }
  return next;
}

function getSaveLabel(state: SaveState, error: string | null, updatedAt?: string | null) {
  if (state === "saving") return "Saving...";
  if (state === "dirty") return "Unsaved changes";
  if (state === "error") return error || "Save failed";
  if (updatedAt) return `Saved ${formatTime(updatedAt)}`;
  return "Idle";
}

function wordCount(content: string | undefined | null) {
  if (!content) return 0;
  return content
    .replace(/<[^>]+>/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

function buildPreview(content: string | undefined | null) {
  if (!content) return "Empty page";
  return content.replace(/\s+/g, " ").trim().slice(0, 140) || "Empty page";
}

function nextPagePathAfterDelete(tree: VaultNotebook[], pagePath: string) {
  const paths = tree.flatMap((notebook) =>
    [
      ...notebook.pages.map((page) => page.path),
      ...notebook.sections.flatMap((section) => section.pages.map((page) => page.path)),
    ]
  );
  const index = paths.indexOf(pagePath);
  if (index < 0) return paths[0] ?? null;
  return paths[index + 1] ?? paths[index - 1] ?? null;
}

function formatDateTime(value: string | null | undefined) {
  if (!value) {
    return "just now";
  }

  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

function formatTime(value: string | null | undefined) {
  if (!value) {
    return "just now";
  }

  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

function dialogTitle(dialog: DialogState) {
  switch (dialog?.kind) {
    case "renameNotebook":
      return "Rename notebook";
    case "deleteNotebook":
      return dialog.isPortable ? "Remove notebook" : "Delete notebook";
    case "createSection":
      return "Create section";
    case "renameSection":
      return "Rename section";
    case "deleteSection":
      return "Delete section";
    case "createPage":
      return dialog.noteType === "jupyter"
        ? "Create Jupyter notebook"
        : dialog.noteType === "log"
          ? "Create log"
          : "Create page";
    case "renamePage":
      return "Rename page";
    case "deletePage":
      return "Delete page";
    case "movePage":
      return "Move page";
    case "confirmRemoteReload":
      return "Reload external changes?";
    default:
      return "Edit";
  }
}

function dialogDescription(dialog: DialogState) {
  switch (dialog?.kind) {
    case "renameNotebook":
      return dialog.isPortable
        ? "Change the display name shown in the sidebar."
        : "Rename the backing notebook directory and keep paths in sync.";
    case "deleteNotebook":
      return dialog.isPortable
        ? "Remove this folder from Smart Notes. Files on disk are not deleted."
        : "Delete the notebook directory and everything inside it.";
    case "createSection":
      return `Create a new section inside ${dialog.notebookName}.`;
    case "renameSection":
      return "Rename the backing section directory and keep page paths aligned.";
    case "deleteSection":
      return "Delete this section directory and all of its pages.";
    case "createPage":
      return dialog.noteType === "jupyter"
        ? `Create a Jupyter notebook inside ${dialog.targetLabel ?? dialog.sectionName}. Smart Notes will make a vault folder with a notebook file and launch a local Jupyter server when you open it.`
        : dialog.noteType === "log"
          ? `Create a form-backed log inside ${dialog.targetLabel ?? dialog.sectionName}. Schema and rows are stored in a vault-native sidecar next to the page.`
          : `Create a new page inside ${dialog.targetLabel ?? dialog.sectionName}.`;
    case "renamePage":
      return "Rename the Markdown file and any adjacent asset folder.";
    case "deletePage":
      return "Delete the Markdown file and any adjacent asset folder.";
    case "movePage":
      return "Move this page to a different section in the vault.";
    case "confirmRemoteReload":
      return "The saved page changed while this editor has unsaved local edits.";
    default:
      return "";
  }
}

function deleteDialogCopy(dialog: Exclude<DialogState, null>) {
  switch (dialog.kind) {
    case "deleteNotebook":
      return dialog.isPortable
        ? `This removes "${dialog.name}" from Smart Notes but leaves its files on disk.`
        : `This removes "${dialog.name}" and all sections and pages inside it.`;
    case "deleteSection":
      return `This removes "${dialog.name}" and all pages inside it.`;
    case "deletePage":
      return `This removes "${dialog.title}" from the local vault.`;
    case "confirmRemoteReload":
      return `Reloading "${dialog.title}" will discard the unsaved local edits currently visible in the editor and show the latest saved page from disk.`;
    default:
      return "";
  }
}

function dialogActionLabel(dialog: DialogState) {
  switch (dialog?.kind) {
    case "renameNotebook":
      return "Rename";
    case "deleteNotebook":
      return dialog.isPortable ? "Remove" : "Delete";
    case "createSection":
      return "Create";
    case "renameSection":
      return "Rename";
    case "deleteSection":
      return "Delete";
    case "createPage":
      return "Create";
    case "renamePage":
      return "Rename";
    case "deletePage":
      return "Delete";
    case "movePage":
      return "Move";
    case "confirmRemoteReload":
      return "Discard and reload";
    default:
      return "Save";
  }
}

function isDialogInvalid(dialog: DialogState, value: string, selectValue: string) {
  if (!dialog) {
    return true;
  }

  if (dialog.kind === "movePage") {
    return !selectValue;
  }

  if (
    dialog.kind === "deleteNotebook" ||
    dialog.kind === "deleteSection" ||
    dialog.kind === "deletePage" ||
    dialog.kind === "confirmRemoteReload"
  ) {
    return false;
  }

  return !value.trim();
}

async function fetchVaultTree(options?: { sequential?: boolean; skipCache?: boolean; closedNotebookPaths?: ReadonlySet<string>; notebookPath?: string }): Promise<VaultTreeResponse> {
  const params = new URLSearchParams();
  if (options?.sequential) {
    params.set("sequential", "1");
  }
  if (options?.skipCache) {
    params.set("skipCache", "1");
  }
  if (options?.notebookPath) {
    params.set("notebook", options.notebookPath);
  }
  for (const path of options?.closedNotebookPaths ?? []) {
    params.append("closed", path);
  }
  const query = params.toString();
  const response = await fetch(`/api/vault${query ? `?${query}` : ""}`, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Failed to load vault."));
  }
  return response.json();
}

async function fetchVaultPage(pagePath: string): Promise<ApiPageDocument> {
  const response = await fetch(`/api/page?path=${encodeURIComponent(pagePath)}`, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Failed to load page."));
  }

  const body = (await response.json()) as { page: ApiPageDocument };
  pageContentCache.set(body.page.path, { html: body.page.content });
  return body.page;
}

async function createVaultPage(payload: CreatePagePayload) {
  // SN-297: "Always create pages with these lines" — per-browser default.
  const pageLines = payload.pageLines ?? pageLinesForNewPage(payload.noteType);
  const response = await vaultWriteFetch("/api/page", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(pageLines ? { ...payload, pageLines } : payload),
  });

  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Failed to create page."));
  }

  const body = (await response.json()) as { page: ApiPageDocument };
  return body.page;
}

async function importVaultPageDocx(sectionPath: string, file: File) {
  const formData = new FormData();
  formData.set("sectionPath", sectionPath);
  formData.set("file", file);

  const response = await vaultWriteFetch("/api/page/docx", {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Failed to import DOCX."));
  }

  const body = (await response.json()) as { page: ApiPageDocument };
  return body.page;
}

async function importVaultPagePackage(sectionPath: string, file: File) {
  const formData = new FormData();
  formData.set("sectionPath", sectionPath);
  formData.set("file", file);

  const response = await vaultWriteFetch("/api/page/package", {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Failed to import page package."));
  }

  const body = (await response.json()) as { page: ApiPageDocument };
  return body.page;
}

async function exportVaultPageDocx(payload: { path: string; title: string; bodyHtml: string }) {
  const response = await vaultWriteFetch("/api/page/docx", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Failed to export DOCX."));
  }

  return response.blob();
}

async function exportVaultPagePackage(path: string) {
  const response = await fetch(`/api/page/package?path=${encodeURIComponent(path)}`, {
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Failed to export page package."));
  }
  return response.blob();
}

function sanitizeDownloadFilename(title: string) {
  const sanitized = title
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "")
    .replace(/\s+/g, " ")
    .slice(0, 120);
  return sanitized || "Untitled page";
}

function triggerBlobDownload(fileName: string, blob: Blob) {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = fileName;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
}

async function saveVaultPage(payload: SavePagePayload) {
  const response = await vaultWriteFetch("/api/page", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Failed to save page."));
  }

  const body = (await response.json()) as { page: ApiPageDocument };
  return body.page;
}

function createSyncOriginId() {
  return `smart-notes:${safeRandomUUID()}`;
}

async function renameVaultPage(payload: RenamePagePayload) {
  const response = await vaultWriteFetch("/api/page", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Failed to rename page."));
  }

  const body = (await response.json()) as { page: ApiPageDocument };
  return body.page;
}

async function moveVaultPage(payload: MovePagePayload) {
  const response = await vaultWriteFetch("/api/page", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Failed to move page."));
  }

  const body = (await response.json()) as { page: ApiPageDocument };
  return body.page;
}

async function nestVaultPage(pagePath: string, parentId: string | null) {
  const response = await vaultWriteFetch("/api/page", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "nest", path: pagePath, parentId }),
  });

  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Failed to nest page."));
  }

  const body = (await response.json()) as { page: ApiPageDocument };
  return body.page;
}

async function setVaultMainFlowWidth(pagePath: string, mainFlowWidth: number) {
  const response = await vaultWriteFetch("/api/page", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "mainFlowWidth", path: pagePath, mainFlowWidth }),
  });

  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Failed to update column width."));
  }

  const body = (await response.json()) as { page: ApiPageDocument };
  return body.page;
}

async function setVaultPageLines(pagePath: string, pageLines: PageLinesSetting) {
  const response = await vaultWriteFetch("/api/page", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "pageLines", path: pagePath, pageLines }),
  });

  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Failed to update page lines."));
  }

  const body = (await response.json()) as { page: ApiPageDocument };
  return body.page;
}

async function setVaultPageKeyNote(pagePath: string, keyNote: boolean) {
  const response = await vaultWriteFetch("/api/page", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "keyNote", path: pagePath, keyNote }),
  });

  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Failed to update key note."));
  }

  const body = (await response.json()) as { page: ApiPageDocument };
  return body.page;
}

async function reorderVaultSectionPages(sectionPath: string, orderedIds: string[]) {
  const response = await vaultWriteFetch("/api/section", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sectionPath, orderedIds }),
  });

  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Failed to reorder pages."));
  }
}

async function deleteVaultPage(pagePath: string) {
  const response = await vaultWriteFetch(`/api/page?path=${encodeURIComponent(pagePath)}`, {
    method: "DELETE",
  });

  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Failed to delete page."));
  }
}

async function createVaultNotebook(payload: CreateNotebookPayload) {
  const response = await vaultWriteFetch("/api/notebook", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Failed to create notebook."));
  }

  const body = (await response.json()) as { notebook: NotebookMutationResult };
  return body.notebook;
}

async function renameVaultNotebook(payload: RenameNotebookPayload) {
  const response = await vaultWriteFetch("/api/notebook", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Failed to rename notebook."));
  }

  const body = (await response.json()) as { notebook: NotebookMutationResult };
  return body.notebook;
}

async function deleteVaultNotebook(notebookPath: string) {
  const response = await vaultWriteFetch(`/api/notebook?path=${encodeURIComponent(notebookPath)}`, {
    method: "DELETE",
  });

  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Failed to delete notebook."));
  }
}

async function createVaultSection(payload: CreateSectionPayload) {
  const response = await vaultWriteFetch("/api/section", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Failed to create section."));
  }

  const body = (await response.json()) as { section: SectionMutationResult };
  return body.section;
}

async function renameVaultSection(payload: RenameSectionPayload) {
  const response = await vaultWriteFetch("/api/section", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Failed to rename section."));
  }

  const body = (await response.json()) as { section: SectionMutationResult };
  return body.section;
}

async function deleteVaultSection(sectionPath: string) {
  const response = await vaultWriteFetch(`/api/section?path=${encodeURIComponent(sectionPath)}`, {
    method: "DELETE",
  });

  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Failed to delete section."));
  }
}

async function captureVaultPage(payload: CapturePayload) {
  const response = await vaultWriteFetch("/api/capture", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Failed to capture note."));
  }

  const body = (await response.json()) as { page: ApiPageDocument };
  return body.page;
}

async function readErrorMessage(response: Response, fallback: string) {
  try {
    const body = (await response.json()) as { error?: string };
    return body.error || fallback;
  } catch {
    return fallback;
  }
}
