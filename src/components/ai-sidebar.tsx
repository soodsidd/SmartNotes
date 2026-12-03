"use client";

import * as React from "react";
import type { CompanionCellWakeItem } from "@/lib/api/companion-cell-wakes";
import { COMPANION_QUEUE_LIMIT, type CompanionQueuedMessage } from "@/lib/companion-message-queue";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatexImport from "rehype-katex";
// rehype-katex bundles an older vfile; cast away the type mismatch (works at runtime)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const rehypeKatex = rehypeKatexImport as any;
import { AlertCircle, AlignJustify, ArrowDown, Check, ChevronDown, Code2, Copy, FileText, ListOrdered, Monitor, MoreHorizontal, Paperclip, Send, Settings, Sparkles, Square, X, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DictationButton, DictationStatus } from "@/components/dictation-button";
import { useDictation, useDictationPushToTalk } from "@/hooks/use-dictation";
import { appendTranscript } from "@/lib/speech/dictation-text";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import {
  COMPANION_DENSITY_OPTIONS,
  COMPANION_DENSITY_STORAGE_KEY,
  copyTextToClipboard,
  getAiProviderModelOptions,
  filterAiProviderModels,
  samePinnedCompanionModel,
  MAX_PINNED_COMPANION_MODELS,
  type PinnedCompanionModel,
  getAssistantMessageCopyText,
  getAiScopeSharedLabel,
  getAiScopeOptionDescription,
  normalizeCompanionDensity,
  providerSupportsEffort,
  resolveComposerEnterAction,
  type AiScope,
  type AiScopeOption,
  type AiSidebarTimelineEntry,
  type AiSidebarTraceEvent,
  type AiDocumentAttachmentKind,
  type CompanionDensity,
} from "@/lib/ai-sidebar";
import {
  classifyTranscriptChange,
  isNearBottom,
  resolveCompanionScroll,
  snapshotTranscript,
  type TranscriptSnapshot,
} from "@/lib/companion-scroll";
import { cn } from "@/lib/utils";
import { CHAT_REMARK_MATH_OPTIONS, normalizeChatMath } from "@/lib/math-delimiters";
import { inlineAiVisiblePrompt } from "@/lib/inline-ai";

export interface AiSidebarMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  modelLabel?: string;
  isStreaming?: boolean;
  errorMessage?: string | null;
  resumeTurnId?: string;
  continuityNotice?: string;
  /** SN-429: live "provider is working" status; shown only until reply text arrives. */
  workingStatus?: string;
  timeline?: AiSidebarTimelineEntry[];
}

interface AiProvider {
  id: string;
  name: string;
  models?: string[];
  modelLabels?: Record<string, string>;
}

const EFFORT_OPTIONS = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
] as const;

/**
 * Links in Companion messages open in a new tab so clicking one never
 * navigates away from (replaces) the running Smart Notes instance. In-message
 * "#" anchors (e.g. GFM footnotes) keep default same-page behavior.
 */
export function ChatMarkdownLink({ href, children, title }: React.AnchorHTMLAttributes<HTMLAnchorElement>) {
  if (typeof href === "string" && href.startsWith("#")) {
    return (
      <a href={href} title={title}>
        {children}
      </a>
    );
  }
  return (
    <a href={href} title={title} target="_blank" rel="noopener noreferrer" data-testid="companion-chat-link">
      {children}
    </a>
  );
}

const CHAT_MARKDOWN_COMPONENTS = {
  a: ChatMarkdownLink,
  table: ({ children }: React.PropsWithChildren) => (
    <div className="chat-prose-table-wrap">
      <table>{children}</table>
    </div>
  ),
  img: ({ alt, src, title }: React.ImgHTMLAttributes<HTMLImageElement>) => (
    <CompanionChatImage alt={alt} src={typeof src === "string" ? src : undefined} title={title} />
  ),
};

// SN-369: currency-safe math. remark-math only sees explicit `$$` math; the
// shared rule in normalizeChatMath decides which single `$` pairs are math.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const CHAT_REMARK_PLUGINS: any[] = [remarkGfm, [remarkMath, CHAT_REMARK_MATH_OPTIONS]];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const CHAT_REHYPE_PLUGINS: any[] = [[rehypeKatex, { throwOnError: false, strict: "ignore" }]];

/**
 * SN-370: inline image in a Companion message (agent-displayed via
 * companion_image_put or any markdown image). Bounded size, alt text, opens
 * full size in a new tab, and a readable fallback when the image fails.
 */
export function CompanionChatImage({ alt, src, title }: { alt?: string; src?: string; title?: string }) {
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => setFailed(false), [src]);
  const label = (alt ?? "").trim();

  if (!src || failed) {
    return (
      <span
        role="img"
        aria-label={label ? `Image unavailable: ${label}` : "Image unavailable"}
        data-testid="companion-chat-image-fallback"
        className="companion-chat-image-fallback"
      >
        <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{label ? `Image unavailable: ${label}` : "Image unavailable"}</span>
      </span>
    );
  }

  return (
    <a
      href={src}
      target="_blank"
      rel="noreferrer noopener"
      className="companion-chat-image"
      data-testid="companion-chat-image"
      title={title || label || undefined}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img alt={label} src={src} loading="lazy" decoding="async" onError={() => setFailed(true)} />
    </a>
  );
}

const COMPOSER_MAX_HEIGHT_DESKTOP = 160;
const COMPOSER_MAX_LINES_MOBILE = 4;
const COMPANION_ATTACHMENT_ACCEPT = "image/*,.txt,.md,.markdown,.html,.htm,.pdf,text/plain,text/markdown,text/html,application/pdf";
const QUICK_PROMPTS_STORAGE_KEY = "smart-notes-companion-quick-prompts";
type QuickPrompt = { id: string; label: string; prompt: string; enabled: boolean };
const DEFAULT_QUICK_PROMPTS: QuickPrompt[] = [
  { id: "add-short-note", label: "Add short note", prompt: "Add a short note about this to the current note.", enabled: true },
];

function readQuickPrompts(): QuickPrompt[] {
  try {
    const stored = window.localStorage.getItem(QUICK_PROMPTS_STORAGE_KEY);
    if (stored === null) return DEFAULT_QUICK_PROMPTS;
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed) || !parsed.every((item) =>
      item && typeof item === "object" && typeof item.id === "string" &&
      typeof item.label === "string" && typeof item.prompt === "string" && typeof item.enabled === "boolean"
    )) return DEFAULT_QUICK_PROMPTS;
    return parsed;
  } catch {
    return DEFAULT_QUICK_PROMPTS;
  }
}

export type AiComposerAttachment =
  | { id: string; kind: "image"; name: string; path: string; url: string }
  | { id: string; kind: "pdf"; name: string; path: string; mimeType: "application/pdf" }
  | { id: string; kind: AiDocumentAttachmentKind; name: string; content: string };

export interface AiComposerSnapshot {
  draft: string;
  attachments: AiComposerAttachment[];
}

/**
 * SN-287: a composer send that did not reach an accepted server-owned turn.
 * The shell owns the record (it survives composer remounts) and the retry
 * identity; the composer only renders it and offers Retry / Edit.
 */
export interface AiComposerFailedSend {
  id: string;
  prompt: string;
  attachments: AiComposerAttachment[];
  error: string;
}

function getFileExtension(name: string) {
  const match = name.toLowerCase().match(/\.[^.]+$/);
  return match?.[0] ?? "";
}

function getTextAttachmentKind(file: File): AiDocumentAttachmentKind | null {
  const extension = getFileExtension(file.name);
  const type = file.type.toLowerCase();
  if (extension === ".md" || extension === ".markdown" || type === "text/markdown") {
    return "markdown";
  }
  if (extension === ".html" || extension === ".htm" || type === "text/html") {
    return "html";
  }
  if (extension === ".txt" || type === "text/plain") {
    return "text";
  }
  return null;
}

function isPdfAttachment(file: File) {
  return getFileExtension(file.name) === ".pdf" || file.type.toLowerCase() === "application/pdf";
}

function isSupportedCompanionAttachment(file: File) {
  return file.type.startsWith("image/") || isPdfAttachment(file) || getTextAttachmentKind(file) !== null;
}

function readFileAsText(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error(`Could not read ${file.name}.`));
    reader.readAsText(file);
  });
}

async function uploadChatAttachment(file: File) {
  const formData = new FormData();
  formData.append("file", file);
  const response = await fetch("/api/chat/upload", { method: "POST", body: formData });
  const payload = (await response.json()) as { path?: string; name?: string; error?: string; mimeType?: string };
  if (!response.ok || payload.error || !payload.path) {
    throw new Error(payload.error ?? `Could not attach ${file.name}.`);
  }
  return {
    path: payload.path,
    name: payload.name || file.name,
    mimeType: payload.mimeType || file.type,
  };
}

function useAutoResizeTextarea(value: string, maxHeight: number, maxLines?: number) {
  const ref = React.useRef<HTMLTextAreaElement | null>(null);

  React.useLayoutEffect(() => {
    const node = ref.current;
    if (!node) {
      return;
    }

    const styles = window.getComputedStyle(node);
    const lineHeight = styles.lineHeight.endsWith("px")
      ? Number.parseFloat(styles.lineHeight)
      : (Number.parseFloat(styles.fontSize) || 15) * (Number.parseFloat(styles.lineHeight) || 1.5);
    const verticalPadding = (Number.parseFloat(styles.paddingTop) || 0) + (Number.parseFloat(styles.paddingBottom) || 0);
    const heightLimit = maxLines ? Math.ceil(lineHeight * maxLines + verticalPadding) : maxHeight;
    node.style.maxHeight = `${heightLimit}px`;
    node.style.height = "0px";
    const nextHeight = Math.min(node.scrollHeight, heightLimit);
    node.style.height = `${nextHeight}px`;
    node.style.overflowY = node.scrollHeight > heightLimit ? "auto" : "hidden";
  }, [maxHeight, maxLines, value]);

  return ref;
}

function AssistantMessageCopyButton({
  contentRef,
  fallbackText,
}: {
  contentRef: React.RefObject<HTMLDivElement | null>;
  fallbackText: string;
}) {
  const [copied, setCopied] = React.useState(false);

  React.useEffect(() => {
    if (!copied) {
      return;
    }

    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const handleCopy = React.useCallback(async () => {
    const renderedText = contentRef.current?.innerText?.trim() ?? "";
    const text = renderedText || fallbackText;
    const didCopy = await copyTextToClipboard(text);
    if (didCopy) {
      setCopied(true);
    }
  }, [contentRef, fallbackText]);

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-60 transition-[opacity,color,background-color] hover:bg-muted hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent)]/35 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/message:opacity-100 [@media(hover:hover)]:group-focus-within/message:opacity-100"
      aria-label={copied ? "Copied response" : "Copy response"}
      title={copied ? "Copied" : "Copy response"}
      data-testid="ai-message-copy"
    >
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
    </button>
  );
}

function ComposerTextarea({
  value,
  onChange,
  onKeyDown,
  onPaste,
  onCompositionStart,
  onCompositionEnd,
  placeholder,
  disabled,
  mobile,
  "data-testid": dataTestId,
}: {
  value: string;
  onChange: (value: string) => void;
  onKeyDown?: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  onPaste?: (event: React.ClipboardEvent<HTMLTextAreaElement>) => void;
  onCompositionStart?: () => void;
  onCompositionEnd?: () => void;
  placeholder: string;
  disabled?: boolean;
  mobile?: boolean;
  "data-testid"?: string;
}) {
  const textareaRef = useAutoResizeTextarea(value, COMPOSER_MAX_HEIGHT_DESKTOP, mobile ? COMPOSER_MAX_LINES_MOBILE : undefined);

  return (
    <textarea
      ref={textareaRef}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={onKeyDown}
      onPaste={onPaste}
      onCompositionStart={onCompositionStart}
      onCompositionEnd={onCompositionEnd}
      // SN-287: mobile Enter inserts a newline (only the Send button submits);
      // desktop Enter sends, so label the soft-keyboard key accordingly.
      enterKeyHint={mobile ? "enter" : "send"}
      placeholder={placeholder}
      rows={1}
      disabled={disabled}
      data-testid={dataTestId}
      className={cn(
        "companion-composer-input w-full resize-none border-0 bg-transparent p-0 text-foreground outline-none placeholder:text-muted-foreground disabled:opacity-60",
        mobile ? "col-span-4 row-start-1 min-h-0 px-1 py-1 text-[15px] leading-[1.5]" : "min-h-10 text-[13px] leading-[1.45]"
      )}
    />
  );
}

const SIDEBAR_CHIP_CLASS =
  "inline-flex shrink-0 items-center gap-1 rounded-full border border-border/60 px-[7px] py-[2px] text-[11px] leading-[1.4] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground";

const SIDEBAR_SCOPE_CHIP_CLASS =
  "inline-flex shrink-0 items-center gap-1 rounded-full bg-[color:var(--accent)]/16 px-[7px] py-[2px] text-[11px] leading-[1.4] font-medium text-foreground transition-colors hover:bg-[color:var(--accent)]/22";

function useCompanionDensity() {
  const [density, setDensity] = React.useState<CompanionDensity>("normal");

  React.useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    setDensity(
      normalizeCompanionDensity(window.localStorage.getItem(COMPANION_DENSITY_STORAGE_KEY))
    );
  }, []);

  const updateDensity = React.useCallback((nextDensity: CompanionDensity) => {
    setDensity(nextDensity);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(COMPANION_DENSITY_STORAGE_KEY, nextDensity);
    }
  }, []);

  return { density, updateDensity };
}

function CompanionDensityMenu({
  density,
  onDensityChange,
  mobile,
  positionerClassName,
}: {
  density: CompanionDensity;
  onDensityChange: (density: CompanionDensity) => void;
  mobile?: boolean;
  positionerClassName?: string;
}) {
  const activeLabel =
    COMPANION_DENSITY_OPTIONS.find((option) => option.value === density)?.label ?? "Normal";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          SIDEBAR_CHIP_CLASS,
          mobile ? "min-h-11 min-w-0 gap-1 px-3" : "px-1.5"
        )}
        data-testid="companion-density-control"
        aria-label={`Companion reading density: ${activeLabel}`}
        title={`Reading density: ${activeLabel}`}
      >
        <AlignJustify className="size-2.5 shrink-0 opacity-70" />
        {mobile ? <span className="truncate">{activeLabel}</span> : null}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[148px]" positionerClassName={positionerClassName}>
        <DropdownMenuRadioGroup
          value={density}
          onValueChange={(value) => onDensityChange(normalizeCompanionDensity(value))}
        >
          {COMPANION_DENSITY_OPTIONS.map((option) => (
            <DropdownMenuRadioItem key={option.value} value={option.value} className="text-xs">
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function getEffortLabel(effort?: string) {
  return EFFORT_OPTIONS.find((option) => option.value === effort)?.label ?? "Medium";
}

function CompanionKeepToggle({
  checked,
  onChange,
  mobile,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  mobile?: boolean;
}) {
  return (
    <label
      className={cn(
        SIDEBAR_CHIP_CLASS,
        "cursor-pointer select-none",
        checked && "text-foreground",
        mobile ? "min-h-11 min-w-0 px-3" : "px-1.5"
      )}
      title="Keep this conversation — saved to the vault and restored when you return to this page and scope."
      data-testid={mobile ? "companion-keep-toggle-mobile-label" : "companion-keep-toggle-label"}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        style={{ accentColor: "var(--accent)" }}
        className="size-3 cursor-pointer rounded"
        data-testid={mobile ? "companion-keep-toggle-mobile" : "companion-keep-toggle"}
        aria-label="Keep conversation"
      />
      <span>Keep</span>
    </label>
  );
}

/**
 * SN-356: explicit, per-session opt-in for Companion computer access (shell +
 * desktop screenshot on the owner's PC). Off by default; toggling applies to
 * the next turn of the same session without restarting the chat.
 */
function CompanionComputerToggle({
  checked,
  onChange,
  mobile,
  compact,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  mobile?: boolean;
  compact?: boolean;
}) {
  return (
    <label
      className={cn(
        SIDEBAR_CHIP_CLASS,
        "cursor-pointer select-none",
        checked && "border-[color:var(--accent)] text-foreground",
        mobile ? "min-h-11 min-w-0 px-3" : "px-1.5"
      )}
      title={
        checked
          ? "Computer access is on — Companion may run commands and take screenshots on this PC on your next turns. Untick to revoke."
          : "Computer access is off. Tick to let Companion inspect this PC (shell commands, desktop screenshot) on your next turns."
      }
      data-testid={mobile ? "companion-computer-toggle-mobile-label" : "companion-computer-toggle-label"}
      data-armed={checked ? "true" : "false"}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        style={{ accentColor: "var(--accent)" }}
        className="size-3 cursor-pointer rounded"
        data-testid={mobile ? "companion-computer-toggle-mobile" : "companion-computer-toggle"}
        aria-label="Computer access"
      />
      <Monitor className="size-3 shrink-0" aria-hidden="true" />
      {compact ? <span className="sr-only">Computer</span> : <span>Computer</span>}
    </label>
  );
}

function AiScopeControl({
  scopeLabel,
  tokenLabel,
  scopeOptions,
  activeScope,
  onScopeChange,
  mobile,
  positionerClassName,
}: {
  scopeLabel: string;
  tokenLabel: string;
  scopeOptions: AiScopeOption[];
  activeScope: AiScope | null;
  onScopeChange: (scope: AiScope) => void;
  mobile?: boolean;
  positionerClassName?: string;
}) {
  const canChooseScope = scopeOptions.length > 1 || activeScope === null;
  // SN-202: make shared-scope behavior legible — section/page_tree are ONE chat
  // shared across pages, not a per-page chat. The chip carries a compact "Shared"
  // tag and the menu spells out each scope's sharing behavior.
  const activeSharedLabel = activeScope ? getAiScopeSharedLabel(activeScope) : null;
  const chipTitle = !activeScope ? scopeLabel : activeSharedLabel
    ? `${scopeLabel} · ${tokenLabel} · ${activeSharedLabel} across pages`
    : `${scopeLabel} · ${tokenLabel}`;

  const sharedTag = activeSharedLabel ? (
    <span
      className="shrink-0 rounded-full bg-[color:var(--accent)]/24 px-[5px] py-px text-[10px] font-semibold uppercase tracking-wide leading-none text-[color:var(--accent-foreground)]"
      data-testid="ai-scope-shared-tag"
    >
      Shared
    </span>
  ) : null;

  if (!canChooseScope) {
    return (
      <span
        className={cn(
          SIDEBAR_SCOPE_CHIP_CLASS,
          mobile ? "min-h-11 min-w-0 flex-1 rounded-lg px-2.5" : "max-w-[min(100%,11rem)] truncate"
        )}
        data-testid={mobile ? "ai-scope-control-mobile" : "ai-scope-control"}
        title={chipTitle}
      >
        <span className="size-1.5 shrink-0 rounded-full bg-[color:var(--accent)]" />
        <span className="truncate">{mobile ? scopeLabel : `${scopeLabel} · ${tokenLabel}`}</span>
        {sharedTag}
      </span>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          SIDEBAR_SCOPE_CHIP_CLASS,
          mobile ? "min-h-11 min-w-0 flex-1 rounded-lg px-2.5" : "max-w-[min(100%,11rem)] truncate"
        )}
        data-testid={mobile ? "ai-scope-control-mobile" : "ai-scope-control"}
        title={chipTitle}
        aria-label={
          !activeScope ? scopeLabel : activeSharedLabel
            ? `Context scope: ${scopeLabel} (shared chat across pages)`
            : `Context scope: ${scopeLabel}`
        }
      >
        <span className="size-1.5 shrink-0 rounded-full bg-[color:var(--accent)]" />
        <span className="truncate">{mobile || !activeScope ? scopeLabel : `${scopeLabel} · ${tokenLabel}`}</span>
        {sharedTag}
        <ChevronDown className="size-2.5 shrink-0 opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-[min(100vw-2rem,17rem)]" positionerClassName={positionerClassName}>
        <DropdownMenuRadioGroup
          value={activeScope ?? ""}
          onValueChange={(value) => onScopeChange(value as AiScope)}
        >
          {scopeOptions.map((option) => {
            const optionShared = getAiScopeSharedLabel(option.value);
            return (
              <DropdownMenuRadioItem
                key={option.value}
                value={option.value}
                className="flex-col items-start gap-0.5 text-xs"
              >
                <span className="flex items-center gap-1.5">
                  <span>{option.label}</span>
                  {optionShared ? (
                    <span className="rounded-full bg-[color:var(--accent)]/24 px-[5px] py-px text-[10px] font-semibold uppercase tracking-wide leading-none text-[color:var(--accent-foreground)]">
                      Shared
                    </span>
                  ) : null}
                </span>
                <span className="text-[10px] leading-tight text-[color:var(--muted-foreground)]">
                  {getAiScopeOptionDescription(option.value)}
                </span>
              </DropdownMenuRadioItem>
            );
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function QuickPromptSettings({ prompts, onChange }: { prompts: QuickPrompt[]; onChange: (prompts: QuickPrompt[]) => void }) {
  const update = (index: number, patch: Partial<QuickPrompt>) =>
    onChange(prompts.map((item, position) => position === index ? { ...item, ...patch } : item));
  const move = (index: number, direction: -1 | 1) => {
    const reordered = [...prompts];
    [reordered[index], reordered[index + direction]] = [reordered[index + direction], reordered[index]];
    onChange(reordered);
  };
  return (
    <section className="border-t border-border pt-4" aria-labelledby="quick-prompts-heading" data-testid="quick-prompt-settings">
      <p id="quick-prompts-heading" className="text-sm font-medium text-foreground">Quick prompts</p>
      <p className="mb-3 text-xs text-muted-foreground">Shortcuts that start a Companion turn immediately.</p>
      <div className="space-y-3">
        {prompts.map((item, index) => (
          <div key={item.id} className="rounded border border-border p-2" data-testid="quick-prompt-editor">
            <div className="mb-2 flex items-center gap-2">
              <label className="flex min-h-11 items-center gap-2 text-xs text-foreground sm:min-h-0">
                <input type="checkbox" checked={item.enabled} onChange={event => update(index, { enabled: event.target.checked })} />
                Enabled
              </label>
              <div className="flex-1" />
              <Button type="button" variant="ghost" size="xs" className="min-h-11 min-w-11 sm:min-h-6 sm:min-w-0" aria-label={`Move ${item.label} up`} disabled={index === 0} onClick={() => move(index, -1)}>↑</Button>
              <Button type="button" variant="ghost" size="xs" className="min-h-11 min-w-11 sm:min-h-6 sm:min-w-0" aria-label={`Move ${item.label} down`} disabled={index === prompts.length - 1} onClick={() => move(index, 1)}>↓</Button>
              <Button type="button" variant="ghost" size="xs" className="min-h-11 sm:min-h-6" aria-label={`Remove ${item.label}`} onClick={() => onChange(prompts.filter((_, position) => position !== index))}>Remove</Button>
            </div>
            <label className="mb-1 block text-xs text-muted-foreground" htmlFor={`quick-prompt-label-${item.id}`}>Dropdown label</label>
            <Input id={`quick-prompt-label-${item.id}`} value={item.label} maxLength={40} onChange={event => update(index, { label: event.target.value })} className="mb-2" />
            <label className="mb-1 block text-xs text-muted-foreground" htmlFor={`quick-prompt-text-${item.id}`}>Prompt text</label>
            <Textarea id={`quick-prompt-text-${item.id}`} value={item.prompt} maxLength={4000} rows={2} onChange={event => update(index, { prompt: event.target.value })} />
          </div>
        ))}
      </div>
      <Button type="button" variant="secondary" size="sm" className="mt-3 min-h-11 sm:min-h-0" onClick={() => onChange([...prompts, { id: `quick-${Date.now()}-${Math.random().toString(36).slice(2)}`, label: "New prompt", prompt: "", enabled: true }])}>Add prompt</Button>
    </section>
  );
}

function AiSettingsDialog({
  open,
  onOpenChange,
  providers,
  activeProviderId,
  activeProviderLabel,
  activeModelLabel,
  activeEffort,
  verboseEnabled,
  systemPrompt,
  defaultSystemPrompt,
  onProviderChange,
  onModelChange,
  onEffortChange,
  onVerboseChange,
  onSystemPromptSave,
  fastLaneProviderId,
  fastLaneProviderLabel,
  fastLaneModelLabel,
  onFastLaneProviderChange,
  onFastLaneModelChange,
  quickPrompts,
  onQuickPromptsChange,
  floatingLayerZ,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  providers: AiProvider[];
  activeProviderId?: string;
  activeProviderLabel: string;
  activeModelLabel: string;
  activeEffort?: string;
  verboseEnabled: boolean;
  systemPrompt?: string;
  defaultSystemPrompt?: string;
  onProviderChange?: (providerId: string) => void;
  onModelChange?: (providerId: string, model: string) => void;
  onEffortChange?: (effort: string) => void;
  onVerboseChange?: (enabled: boolean) => void;
  onSystemPromptSave?: (prompt: string) => Promise<void> | void;
  fastLaneProviderId?: string;
  fastLaneProviderLabel?: string;
  fastLaneModelLabel?: string;
  onFastLaneProviderChange?: (providerId: string) => void;
  onFastLaneModelChange?: (providerId: string, model: string) => void;
  quickPrompts: QuickPrompt[];
  onQuickPromptsChange: (prompts: QuickPrompt[]) => void;
  floatingLayerZ?: string;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={cn("flex max-h-[min(88vh,680px)] w-full flex-col gap-3 overflow-hidden sm:max-w-lg", floatingLayerZ)}
        overlayClassName={floatingLayerZ}
        data-testid="ai-settings-dialog"
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>AI Settings</DialogTitle>
          <DialogDescription>
            Choose the provider and model, then customize the companion instructions.
          </DialogDescription>
        </DialogHeader>
        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
          <div className="space-y-4">
            <section aria-labelledby="companion-lane-heading">
              <div className="mb-3">
                <p id="companion-lane-heading" className="text-sm font-medium text-foreground">Companion</p>
                <p className="text-xs text-muted-foreground">Full note chat and tools</p>
              </div>
              <ChatSettingsPanel
                providers={providers}
                activeProviderId={activeProviderId}
                activeProviderLabel={activeProviderLabel}
                activeModelLabel={activeModelLabel}
                activeEffort={activeEffort}
                verboseEnabled={verboseEnabled}
                onProviderChange={onProviderChange}
                onModelChange={onModelChange}
                onEffortChange={onEffortChange}
                onVerboseChange={onVerboseChange}
              />
            </section>
            <QuickPromptSettings prompts={quickPrompts} onChange={onQuickPromptsChange} />
            <section className="border-t border-border pt-4" aria-labelledby="fast-lane-heading" data-testid="ai-fast-lane-settings">
              <div className="mb-3">
                <p id="fast-lane-heading" className="text-sm font-medium text-foreground">Jupyter inline AI</p>
                <p className="text-xs text-muted-foreground">Fast lane · independent from Companion</p>
              </div>
              <ChatSettingsPanel
                providers={providers}
                activeProviderId={fastLaneProviderId}
                activeProviderLabel={fastLaneProviderLabel ?? "AI"}
                activeModelLabel={fastLaneModelLabel ?? ""}
                onProviderChange={onFastLaneProviderChange}
                onModelChange={onFastLaneModelChange}
                showVerbose={false}
              />
            </section>
          </div>
        </div>
        {onSystemPromptSave ? (
          <div className="shrink-0 border-t border-border pt-3">
            <SystemPromptEditor
              systemPrompt={systemPrompt}
              defaultSystemPrompt={defaultSystemPrompt}
              onSave={onSystemPromptSave}
            />
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
interface AiConversationProps {
  pageTitle: string;
  /** The PDF in the foreground of a paper reading shell. */
  contextPdfName?: string;
  scopeLabel: string;
  tokenLabel: string;
  activeScope: AiScope | null;
  scopeOptions: AiScopeOption[];
  keepConversation: boolean;
  onKeepConversationChange: (checked: boolean) => void;
  /** SN-356: per-session Computer access opt-in (off by default). */
  computerAccess?: boolean;
  onComputerAccessChange?: (checked: boolean) => void;
  activeProviderLabel: string;
  activeModelLabel: string;
  activeEffort?: string;
  assistantLabel: string;
  messages: AiSidebarMessage[];
  composerResetKey?: string | number;
  /** SN-254: bump to load `initialComposerDraft` into the live composer (inject, not clear). */
  composerInjectKey?: string | number;
  initialComposerDraft?: string;
  initialComposerAttachments?: AiComposerAttachment[];
  disabled?: boolean;
  conversationStatus?: string;
  isTurnActive?: boolean;
  queuedMessages?: readonly CompanionQueuedMessage[];
  queuePaused?: boolean;
  queueError?: string | null;
  queueDispatching?: boolean;
  onRemoveQueuedMessage?: (id: string) => void;
  onResumeQueue?: () => void;
  mobile?: boolean;
  providers?: AiProvider[];
  activeProviderId?: string;
  pinnedCompanionModels?: PinnedCompanionModel[];
  verboseEnabled: boolean;
  systemPrompt?: string;
  defaultSystemPrompt?: string;
  onProviderChange?: (providerId: string) => void;
  onModelChange?: (providerId: string, model: string) => void;
  onEffortChange?: (effort: string) => void;
  onTogglePinnedCompanionModel?: (pin: PinnedCompanionModel) => void;
  onPinnedCompanionModelSelect?: (pin: PinnedCompanionModel) => void;
  onVerboseChange?: (enabled: boolean) => void;
  onSystemPromptSave?: (prompt: string) => Promise<void> | void;
  fastLaneProviderId?: string;
  fastLaneProviderLabel?: string;
  fastLaneModelLabel?: string;
  onFastLaneProviderChange?: (providerId: string) => void;
  onFastLaneModelChange?: (providerId: string, model: string) => void;
  onSubmit: (prompt: string, attachments?: AiComposerAttachment[]) => void;
  onCancel?: () => void;
  onScopeChange: (scope: AiScope) => void;
  onAttach?: (attachments: AiComposerAttachment[]) => void;
  onComposerSnapshot?: (snapshot: AiComposerSnapshot) => void;
  /** SN-287: a failed composer send held for Retry / Edit (shell-owned). */
  failedSend?: AiComposerFailedSend | null;
  /** SN-287: retry the failed send under its original turn identity. */
  onRetryFailedSend?: () => void;
  /** SN-287: the composer has taken the failed prompt/attachments back for editing. */
  onEditFailedSend?: () => void;
  onClose?: () => void;
  /** Raises only companion-owned portaled dialogs and menus above the immersive reader. */
  elevateFloatingLayers?: boolean;
  /** Running Jupyter cells parked on this companion thread. */
  cellWakes?: CompanionCellWakeItem[];
  onCancelCellWake?: (wakeId: string, interrupt: boolean) => void;
}

function formatWakeClock(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function CellWakeRow({ wake, mobile, onCancel }: {
  wake: CompanionCellWakeItem;
  mobile?: boolean;
  onCancel?: (wakeId: string, interrupt: boolean) => void;
}) {
  const started = formatWakeClock(wake.startedAt);
  const timeout = formatWakeClock(wake.timeoutAt);
  const wakeState = wake.failed ? "failed" : wake.resuming ? "resuming" : wake.runStatus ?? "waiting";
  const label = {
    failed: "Cell follow-up unavailable",
    resuming: "Cell finished — resuming…",
    queued: "Cell queued",
    running: "Cell running",
    waiting: "Waiting for cell…",
  }[wakeState];
  return (
    <div role="status" aria-live="polite"
      className="flex items-start gap-2 rounded border border-border bg-muted/45 px-2.5 py-2 text-[11px]"
      data-testid="ai-cell-wake" data-wake-id={wake.wakeId}
      data-wake-state={wakeState}>
      <span aria-hidden="true" className={cn("mt-1 size-2 shrink-0 rounded-full", wake.failed
        ? "bg-destructive"
        : "bg-muted-foreground/70 animate-pulse motion-reduce:animate-none")} />
      <div className="min-w-0 flex-1">
        <p className="font-medium text-foreground">{label}</p>
        <p className="text-muted-foreground">
          {wake.cellLabel}{started ? ` · submitted ${started}` : ""}
          {!wake.failed && !wake.resuming && timeout ? ` · gives up at ${timeout}` : ""}
          {!wake.failed ? " · the companion continues automatically when it finishes." : ""}
        </p>
        {wake.note ? <p className="truncate text-muted-foreground" title={wake.note}>Note: {wake.note}</p> : null}
        {wake.error ? <p className="text-destructive">{wake.error}</p> : null}
      </div>
      {!wake.failed && !wake.resuming && onCancel ? (
        <div className="flex shrink-0 gap-1">
          <Button type="button" variant="ghost" size="xs" className={cn(mobile && "min-h-11")}
            disabled={wake.cancelling} onClick={() => onCancel(wake.wakeId, false)} data-testid="ai-cell-wake-stop">
            Stop waiting
          </Button>
          <Button type="button" variant="ghost" size="xs" className={cn("text-destructive", mobile && "min-h-11")}
            disabled={wake.cancelling} onClick={() => onCancel(wake.wakeId, true)} data-testid="ai-cell-wake-interrupt">
            Interrupt
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function EmptyConversation({ disabled }: { disabled?: boolean }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-6 py-10 text-center">
      <div className="flex size-10 items-center justify-center rounded border border-border bg-background/80">
        <Sparkles className="size-4 text-[color:var(--accent)]" />
      </div>
      <p className="mt-4 text-sm font-medium text-foreground">
        {disabled ? "Open a note to chat with Smart Notes AI." : "Ask for a summary, critique, or next draft."}
      </p>
      <p className="mt-2 max-w-[22rem] text-sm text-muted-foreground">
        Vault writes save on disk immediately. Click Reload in the editor to view updates — the editor may still show your pre-save draft until you do.
      </p>
    </div>
  );
}

function ProviderSettingsMenu({
  providers,
  activeProviderId,
  activeProviderLabel,
  activeModelLabel,
  activeEffort,
  onProviderChange,
  onModelChange,
  onEffortChange,
  pinnedCompanionModels = [],
  onTogglePinnedCompanionModel,
  verboseEnabled,
  onVerboseChange,
  includeProviderSection = true,
  includeVerboseSection = true,
}: {
  providers: AiProvider[];
  activeProviderId?: string;
  activeProviderLabel: string;
  activeModelLabel: string;
  activeEffort?: string;
  onProviderChange?: (id: string) => void;
  onModelChange?: (id: string, model: string) => void;
  onEffortChange?: (effort: string) => void;
  pinnedCompanionModels?: PinnedCompanionModel[];
  onTogglePinnedCompanionModel?: (pin: PinnedCompanionModel) => void;
  verboseEnabled?: boolean;
  onVerboseChange?: (enabled: boolean) => void;
  includeProviderSection?: boolean;
  includeVerboseSection?: boolean;
}) {
  const activeProvider =
    providers.find((provider) => provider.id === activeProviderId) ??
    providers[0] ??
    null;
  const activeModels = getAiProviderModelOptions(activeProvider?.models, activeModelLabel);
  const [draftModel, setDraftModel] = React.useState(activeModelLabel);
  const [isFiltering, setIsFiltering] = React.useState(false);
  // Escape closes the menu (and blurs the input); the typed filter must not become the model.
  const discardDraftOnBlurRef = React.useRef(false);
  const modelListId = React.useId();
  const pinLimitHintId = React.useId();
  const currentPin = { providerId: activeProviderId ?? "", model: activeModelLabel, effort: activeEffort ?? "" };
  const isPinned = pinnedCompanionModels.some((pin) => samePinnedCompanionModel(pin, currentPin));
  const pinLimitReached = !isPinned && pinnedCompanionModels.length >= MAX_PINNED_COMPANION_MODELS;
  const visibleModels = isFiltering
    ? filterAiProviderModels(activeProvider?.models ?? [], draftModel)
    : activeModels;

  React.useEffect(() => {
    setDraftModel(activeModelLabel);
    setIsFiltering(false);
  }, [activeModelLabel]);

  React.useEffect(() => {
    setDraftModel(activeModelLabel);
    setIsFiltering(false);
  }, [activeProviderId]);

  const commitDraftModel = React.useCallback(() => {
    if (!onModelChange || !activeProvider?.id) {
      return;
    }

    const nextModel = draftModel.trim();
    if (nextModel === activeModelLabel.trim()) {
      return;
    }

    onModelChange(activeProvider.id, nextModel);
  }, [activeModelLabel, activeProvider?.id, draftModel, onModelChange]);

  return (
    <div className="w-[220px]">
      {includeProviderSection ? (
        <>
          <div className="px-2 pt-1 text-[10px] uppercase tracking-[0.16em] text-muted-foreground">
            Provider
          </div>
          <DropdownMenuRadioGroup value={activeProviderId || ""} onValueChange={(value) => onProviderChange?.(value)}>
            {providers.map((provider) => (
              <DropdownMenuRadioItem key={provider.id} value={provider.id} className="text-xs">
                {provider.name}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
        </>
      ) : null}
      {onTogglePinnedCompanionModel && activeProviderId && activeModelLabel ? (
        <>
          <DropdownMenuCheckboxItem
            checked={isPinned}
            disabled={pinLimitReached}
            onSelect={(event) => event.preventDefault()}
            onCheckedChange={() => onTogglePinnedCompanionModel(currentPin)}
            className="text-xs"
            data-testid="ai-pin-toggle"
            aria-describedby={pinLimitReached ? pinLimitHintId : undefined}
          >
            Pin {activeModelLabel} (max 3)
          </DropdownMenuCheckboxItem>
          {pinLimitReached ? (
            <p id={pinLimitHintId} className="px-1.5 pb-1 text-[10px] text-muted-foreground" data-testid="ai-pin-limit-hint">
              Max 3 pinned. Unpin one to add another.
            </p>
          ) : null}
          <DropdownMenuSeparator />
        </>
      ) : null}
      <div className="flex items-center justify-between px-2 pt-1 text-[10px] uppercase tracking-[0.16em] text-muted-foreground">
        <span>Model</span>
        <span className="truncate text-[9px] normal-case tracking-normal text-muted-foreground">
          {activeProviderLabel}
        </span>
      </div>
      {onModelChange ? (
        <div className="relative px-2 pb-1 pt-2" onPointerDown={(event) => event.stopPropagation()}>
          <Input
            value={draftModel}
            onChange={(event) => {
              discardDraftOnBlurRef.current = false;
              setDraftModel(event.target.value);
              setIsFiltering(true);
            }}
            onBlur={(event) => {
              if (event.currentTarget.closest('[role="menu"]')?.contains(event.relatedTarget)) return;
              if (discardDraftOnBlurRef.current) {
                discardDraftOnBlurRef.current = false;
                return;
              }
              commitDraftModel();
            }}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === "Escape") {
                discardDraftOnBlurRef.current = true;
                setDraftModel(activeModelLabel);
                setIsFiltering(false);
              }
              if (event.key === "Enter") {
                event.preventDefault();
                commitDraftModel();
                event.currentTarget.blur();
              }
            }}
            placeholder="Default"
            role="combobox"
            aria-label="Model"
            aria-controls={modelListId}
            aria-expanded="true"
            data-testid="ai-model-combobox"
            className="h-8 rounded border-border bg-background px-2 pr-7 text-xs focus-visible:ring-ring"
          />
          <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-4 top-4 size-3 text-muted-foreground" />
        </div>
      ) : null}
      {visibleModels.length > 0 && onModelChange ? (
        <DropdownMenuRadioGroup
          id={modelListId}
          value={activeModelLabel || ""}
          onValueChange={(model) => { setIsFiltering(false); onModelChange(activeProvider?.id ?? "", model); }}
        >
          {visibleModels.map((model) => (
            <DropdownMenuRadioItem key={model} value={model} className="text-xs">
              {activeProvider?.modelLabels?.[model] ?? model}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      ) : (
        <DropdownMenuItem disabled className="text-xs text-muted-foreground">
          {isFiltering ? "No matching models" : "No models available"}
        </DropdownMenuItem>
      )}
      {activeProviderId && providerSupportsEffort(activeProviderId) && onEffortChange ? (
        <>
          <DropdownMenuSeparator />
          <div className="px-2 pt-1 text-[10px] uppercase tracking-[0.16em] text-muted-foreground">
            Effort
          </div>
          <DropdownMenuRadioGroup value={activeEffort || ""} onValueChange={(value) => onEffortChange(value)}>
            {EFFORT_OPTIONS.map((opt) => (
              <DropdownMenuRadioItem key={opt.value} value={opt.value} className="text-xs">
                {opt.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </>
      ) : null}
      {includeVerboseSection ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuCheckboxItem
            checked={verboseEnabled}
            onCheckedChange={(checked) => onVerboseChange?.(checked === true)}
            className="text-xs"
          >
            Verbose CLI
          </DropdownMenuCheckboxItem>
        </>
      ) : null}
    </div>
  );
}

function ComposerProviderSwitcher({
  providers,
  activeProviderId,
  activeProviderLabel,
  activeModelLabel,
  activeEffort,
  onProviderChange,
  onModelChange,
  onEffortChange,
  pinnedCompanionModels,
  onTogglePinnedCompanionModel,
  disabled,
  mobile,
  floatingLayerZ,
}: {
  providers: AiProvider[];
  activeProviderId?: string;
  activeProviderLabel: string;
  activeModelLabel: string;
  activeEffort?: string;
  onProviderChange?: (id: string) => void;
  onModelChange?: (id: string, model: string) => void;
  onEffortChange?: (effort: string) => void;
  pinnedCompanionModels?: PinnedCompanionModel[];
  onTogglePinnedCompanionModel?: (pin: PinnedCompanionModel) => void;
  disabled: boolean;
  mobile?: boolean;
  floatingLayerZ?: string;
}) {
  const label = `${activeProviderLabel} · ${activeModelLabel || "default"}`;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        type="button"
        disabled={disabled || providers.length === 0}
        aria-label={`Change AI provider and model. Current: ${label}`}
        data-testid="ai-composer-provider-switcher"
        className={cn(
          SIDEBAR_CHIP_CLASS,
          "min-w-0 max-w-full shrink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60",
          mobile ? "min-h-11 px-3" : "min-h-7"
        )}
      >
        <span className="truncate">{label}</span>
        <ChevronDown className="size-2.5 shrink-0 opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="top"
        className="max-h-[min(70vh,28rem)] w-[220px] overflow-y-auto"
        positionerClassName={floatingLayerZ}
      >
        <ProviderSettingsMenu
          providers={providers}
          activeProviderId={activeProviderId}
          activeProviderLabel={activeProviderLabel}
          activeModelLabel={activeModelLabel}
          activeEffort={activeEffort}
          onProviderChange={onProviderChange}
          onModelChange={onModelChange}
          onEffortChange={onEffortChange}
          pinnedCompanionModels={pinnedCompanionModels}
          onTogglePinnedCompanionModel={onTogglePinnedCompanionModel}
          includeVerboseSection={false}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SystemPromptEditor({
  systemPrompt,
  defaultSystemPrompt,
  onSave,
}: {
  systemPrompt?: string;
  defaultSystemPrompt?: string;
  onSave?: (prompt: string) => Promise<void> | void;
}) {
  const [draftSystemPrompt, setDraftSystemPrompt] = React.useState(systemPrompt ?? "");
  const [systemPromptSaving, setSystemPromptSaving] = React.useState(false);
  const systemPromptId = React.useId();

  React.useEffect(() => {
    setDraftSystemPrompt(systemPrompt ?? "");
  }, [systemPrompt]);

  const systemPromptDirty =
    draftSystemPrompt.trim() !== (systemPrompt ?? "").trim();
  const canResetSystemPrompt =
    Boolean(defaultSystemPrompt) &&
    draftSystemPrompt.trim() !== (defaultSystemPrompt ?? "").trim();

  const handleSystemPromptSave = React.useCallback(async () => {
    if (!onSave || !systemPromptDirty || systemPromptSaving) return;
    setSystemPromptSaving(true);
    try {
      await onSave(draftSystemPrompt.trim());
    } finally {
      setSystemPromptSaving(false);
    }
  }, [draftSystemPrompt, onSave, systemPromptDirty, systemPromptSaving]);

  return (
    <div className="space-y-2.5 rounded-lg border border-border/80 bg-muted/15 p-3">
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={systemPromptId} className="text-sm font-medium text-foreground">
            System prompt
          </label>
          {systemPromptDirty ? (
            <span className="text-[10px] font-medium text-[color:var(--accent)]">Unsaved</span>
          ) : null}
        </div>
        <p className="text-xs leading-snug text-muted-foreground">
          Injected at the start of every AI session. Per-turn operating context is still appended automatically.
        </p>
      </div>
      <Textarea
        id={systemPromptId}
        data-testid="ai-system-prompt"
        value={draftSystemPrompt}
        onChange={(e) => setDraftSystemPrompt(e.target.value)}
        rows={5}
        className="min-h-[108px] max-h-[132px] resize-none overflow-y-auto rounded-md border-border bg-background px-3 py-2.5 font-mono text-[11px] leading-[1.55] text-foreground"
        placeholder="Instructions injected at the start of every AI session"
      />
      <div className="flex items-center justify-between gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-testid="ai-system-prompt-reset"
          onClick={() => setDraftSystemPrompt(defaultSystemPrompt ?? "")}
          disabled={!canResetSystemPrompt || systemPromptSaving}
          className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
        >
          Reset default
        </Button>
        <Button
          type="button"
          size="sm"
          data-testid="ai-system-prompt-save"
          onClick={() => void handleSystemPromptSave()}
          disabled={!systemPromptDirty || systemPromptSaving}
          className="h-7 rounded px-3 text-xs"
        >
          {systemPromptSaving ? "Saving…" : "Save prompt"}
        </Button>
      </div>
    </div>
  );
}

function ChatSettingsPanel({
  providers,
  activeProviderId,
  activeProviderLabel,
  activeModelLabel,
  activeEffort,
  verboseEnabled,
  onProviderChange,
  onModelChange,
  onEffortChange,
  onVerboseChange,
  showVerbose = true,
}: {
  providers: AiProvider[];
  activeProviderId?: string;
  activeProviderLabel: string;
  activeModelLabel: string;
  activeEffort?: string;
  verboseEnabled?: boolean;
  onProviderChange?: (id: string) => void;
  onModelChange?: (id: string, model: string) => void;
  onEffortChange?: (effort: string) => void;
  onVerboseChange?: (enabled: boolean) => void;
  showVerbose?: boolean;
}) {
  const activeProvider =
    providers.find((p) => p.id === activeProviderId) ?? providers[0] ?? null;
  const activeModels = getAiProviderModelOptions(activeProvider?.models, activeModelLabel);
  const [draftModel, setDraftModel] = React.useState(activeModelLabel);
  const modelListId = React.useId();

  React.useEffect(() => {
    setDraftModel(activeModelLabel);
  }, [activeModelLabel]);

  const commitDraftModel = React.useCallback(() => {
    if (!onModelChange || !activeProvider?.id) return;
    const next = draftModel.trim();
    if (next === activeModelLabel.trim()) return;
    onModelChange(activeProvider.id, next);
  }, [activeModelLabel, activeProvider?.id, draftModel, onModelChange]);

  return (
    <div className="space-y-4 pt-1">
      {providers.length > 0 ? (
        <div>
          <p className="mb-2 text-[10px] uppercase tracking-[0.16em] text-muted-foreground">Provider</p>
          <div className="space-y-0.5">
            {providers.map((provider) => (
              <button
                key={provider.id}
                type="button"
                onClick={() => onProviderChange?.(provider.id)}
                className={cn(
                  "flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-muted",
                  provider.id === activeProviderId
                    ? "bg-muted font-medium text-foreground"
                    : "text-muted-foreground"
                )}
              >
                <span
                  className={cn(
                    "size-1.5 rounded-full",
                    provider.id === activeProviderId
                      ? "bg-[color:var(--accent)]"
                      : "bg-border"
                  )}
                />
                {provider.name}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div>
        <div className="mb-2 flex items-center justify-between">
          <p className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">Model</p>
          <span className="text-[9px] normal-case text-muted-foreground">{activeProviderLabel}</span>
        </div>
        {activeModels.length > 0 ? (
          <div className="space-y-0.5">
            {activeModels.map((model) => (
              <button
                key={model}
                type="button"
                onClick={() => onModelChange?.(activeProvider?.id ?? "", model)}
                className={cn(
                  "flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-muted",
                  model === activeModelLabel
                    ? "bg-muted font-medium text-foreground"
                    : "text-muted-foreground"
                )}
              >
                <span
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    model === activeModelLabel ? "bg-[color:var(--accent)]" : "bg-transparent"
                  )}
                />
                {activeProvider?.modelLabels?.[model] ?? model}
              </button>
            ))}
          </div>
        ) : onModelChange ? (
          <>
            <Input
              value={draftModel}
              onChange={(e) => setDraftModel(e.target.value)}
              onBlur={commitDraftModel}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  commitDraftModel();
                  e.currentTarget.blur();
                }
              }}
              placeholder="Default"
              list={modelListId}
              className="h-8 rounded border-border bg-background px-2 text-xs"
            />
            <datalist id={modelListId}>
              {activeModels.map((m) => (
                <option key={m} value={m} label={activeProvider?.modelLabels?.[m] ?? m} />
              ))}
            </datalist>
          </>
        ) : null}
      </div>

      {activeProviderId && providerSupportsEffort(activeProviderId) && onEffortChange ? (
        <div>
          <p className="mb-2 text-[10px] uppercase tracking-[0.16em] text-muted-foreground">Effort</p>
          <div className="space-y-0.5">
            {EFFORT_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => onEffortChange(opt.value)}
                className={cn(
                  "flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-muted",
                  opt.value === activeEffort
                    ? "bg-muted font-medium text-foreground"
                    : "text-muted-foreground"
                )}
              >
                <span
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    opt.value === activeEffort ? "bg-[color:var(--accent)]" : "bg-border"
                  )}
                />
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {showVerbose ? <div className="border-t border-border pt-3">
        <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
          <input
            type="checkbox"
            checked={verboseEnabled ?? false}
            onChange={(e) => onVerboseChange?.(e.target.checked)}
            style={{ accentColor: "var(--accent)" }}
            className="size-3.5 cursor-pointer rounded"
          />
          Verbose CLI
        </label>
      </div> : null}
    </div>
  );
}

function summarizeVerbosePreview(events: AiSidebarTraceEvent[]) {
  const lastLine = events
    .flatMap((event) => event.text.split(/\r?\n/))
    .map((line) => line.trim())
    .filter(Boolean)
    .at(-1);

  if (!lastLine) {
    return null;
  }

  return lastLine.length > 72 ? `${lastLine.slice(0, 69)}...` : lastLine;
}

function VerboseSummary({
  live,
  count,
  unit,
  preview,
}: {
  live: boolean;
  count: number;
  unit: string;
  preview: string | null;
}) {
  return (
    <summary className="cursor-pointer text-[11px] font-mono text-muted-foreground" title={preview ?? undefined}>
      {[
        "CLI activity",
        live ? "live" : null,
        `${count} ${count === 1 ? unit : `${unit}s`}`,
        preview,
      ]
        .filter(Boolean)
        .join(" · ")}
    </summary>
  );
}

function ReasoningPanel({
  reasoning,
  live,
}: {
  reasoning: string;
  live: boolean;
}) {
  const [open, setOpen] = React.useState(live);
  const [showAll, setShowAll] = React.useState(false);
  const previousLive = React.useRef(live);
  const lines = reasoning.split("\n");
  const isLong = lines.length > 10 || reasoning.length > 900;
  const compactReasoning = isLong ? `${lines.slice(0, 10).join("\n")}\n[reasoning compacted]` : reasoning;

  React.useEffect(() => {
    if (live) {
      setOpen(true);
    } else if (previousLive.current) {
      setOpen(false);
    }
    previousLive.current = live;
  }, [live]);

  React.useEffect(() => {
    if (!isLong) {
      setShowAll(false);
    }
  }, [isLong, reasoning]);

  return (
    <details
      className="rounded-md border border-border/70 bg-background/70 px-2.5 py-2"
      open={open}
      onToggle={(event) => setOpen((event.currentTarget as HTMLDetailsElement).open)}
    >
      <summary className="cursor-pointer text-[11px] font-mono text-muted-foreground">Reasoning</summary>
      <pre className="mt-2 whitespace-pre-wrap break-words font-sans text-[12px] leading-[1.5] text-muted-foreground">
        {showAll || !isLong ? reasoning : compactReasoning}
      </pre>
      {isLong ? (
        <button
          type="button"
          className="mt-2 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
          onClick={() => setShowAll((value) => !value)}
        >
          {showAll ? "Show less" : "Show all"}
        </button>
      ) : null}
    </details>
  );
}

function VerboseActivityBlock({
  events,
  live,
}: {
  events: AiSidebarTraceEvent[];
  live: boolean;
}) {
  if (!events.length) {
    return null;
  }

  const body = events
    .map((event) => {
      const prefix = event.label ? `${event.label}: ` : "";
      return `[${event.eventType}] ${prefix}${event.text}`;
    })
    .join("\n");
  const latestPreview = summarizeVerbosePreview(events);

  return (
    <details className="rounded-md border border-dashed border-border/70 bg-background/60 px-2.5 py-2" open={live}>
      <VerboseSummary live={live} count={events.length} unit="update" preview={latestPreview} />
      <pre className="mt-2 whitespace-pre-wrap break-words font-mono text-[11px] leading-[1.5] text-muted-foreground">
        {body}
      </pre>
    </details>
  );
}

function AssistantMessageRow({
  message,
  assistantLabel,
  timeline,
  lastTextEntryId,
  live,
}: {
  message: AiSidebarMessage;
  assistantLabel: string;
  timeline: AiSidebarTimelineEntry[];
  lastTextEntryId: string | null | undefined;
  live: boolean;
}) {
  const contentRef = React.useRef<HTMLDivElement>(null);
  const copyFallback = getAssistantMessageCopyText(message);
  const showCopy = copyFallback.length > 0 || Boolean(message.isStreaming);

  return (
    <div className="group/message flex flex-col items-stretch">
      <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <span>{message.modelLabel ?? assistantLabel}</span>
        {showCopy ? (
          <AssistantMessageCopyButton contentRef={contentRef} fallbackText={copyFallback} />
        ) : null}
      </div>

      <div
        ref={contentRef}
        className="w-full rounded-[var(--radius-lg)] border border-border/70 bg-[color:color-mix(in_srgb,var(--surface)_88%,var(--foreground)_6%)] px-3.5 py-3 text-[length:var(--chat-prose-size)] leading-[var(--chat-prose-leading)] text-foreground"
      >
        {timeline.length > 0 ? (
          <div className="space-y-2">
            {timeline.map((entry) => {
              if (entry.type === "text") {
                return (
                  <div key={entry.id} className="chat-prose break-words">
                    <ReactMarkdown
                      remarkPlugins={CHAT_REMARK_PLUGINS}
                      rehypePlugins={CHAT_REHYPE_PLUGINS}
                      components={CHAT_MARKDOWN_COMPONENTS}
                    >
                      {normalizeChatMath(entry.text, { streaming: message.isStreaming && entry.id === lastTextEntryId })
                        || (message.isStreaming && entry.id === lastTextEntryId ? "…" : "")}
                    </ReactMarkdown>
                    {message.isStreaming && entry.id === lastTextEntryId ? (
                      <span className="ml-0.5 inline-block text-[color:var(--accent)]">▍</span>
                    ) : null}
                  </div>
                );
              }

              if (entry.type === "reasoning") {
                return <ReasoningPanel key={entry.id} reasoning={entry.text.trim()} live={live} />;
              }

              return <VerboseActivityBlock key={entry.id} events={entry.events} live={live} />;
            })}
          </div>
        ) : (
          <div className="chat-prose break-words">
            <ReactMarkdown
              remarkPlugins={CHAT_REMARK_PLUGINS}
              rehypePlugins={CHAT_REHYPE_PLUGINS}
              components={CHAT_MARKDOWN_COMPONENTS}
            >
              {normalizeChatMath(message.content, { streaming: message.isStreaming })
                || (message.isStreaming ? "…" : "")}
            </ReactMarkdown>
            {message.isStreaming ? (
              <span className="ml-0.5 inline-block text-[color:var(--accent)]">▍</span>
            ) : null}
          </div>
        )}
        {message.errorMessage ? (
          <p className="mt-2 text-xs text-destructive">{message.errorMessage}</p>
        ) : null}
        {message.isStreaming && message.workingStatus && !message.content.trim() ? (
          <p className="mt-2 text-xs text-muted-foreground" role="status" data-testid="ai-turn-status">{message.workingStatus}</p>
        ) : null}
        {message.continuityNotice ? (
          <p className="mt-2 text-xs text-muted-foreground" role="status">{message.continuityNotice}</p>
        ) : null}
      </div>
    </div>
  );
}

function AiConversation({
  pageTitle,
  contextPdfName,
  scopeLabel,
  tokenLabel,
  activeScope,
  scopeOptions,
  keepConversation,
  onKeepConversationChange,
  computerAccess = false,
  onComputerAccessChange,
  activeProviderLabel,
  activeModelLabel,
  activeEffort,
  assistantLabel,
  messages,
  composerResetKey,
  composerInjectKey,
  initialComposerDraft = "",
  initialComposerAttachments = [],
  disabled,
  conversationStatus,
  isTurnActive,
  queuedMessages = [],
  queuePaused = false,
  queueError = null,
  queueDispatching = false,
  onRemoveQueuedMessage,
  onResumeQueue,
  mobile,
  providers,
  activeProviderId,
  pinnedCompanionModels = [],
  verboseEnabled,
  systemPrompt,
  defaultSystemPrompt,
  onProviderChange,
  onModelChange,
  onEffortChange,
  onTogglePinnedCompanionModel,
  onPinnedCompanionModelSelect,
  onVerboseChange,
  onSystemPromptSave,
  fastLaneProviderId,
  fastLaneProviderLabel,
  fastLaneModelLabel,
  onFastLaneProviderChange,
  onFastLaneModelChange,
  onSubmit,
  onCancel,
  onScopeChange,
  onAttach,
  onComposerSnapshot,
  failedSend,
  onRetryFailedSend,
  onEditFailedSend,
  onClose,
  elevateFloatingLayers,
  cellWakes = [],
  onCancelCellWake,
}: AiConversationProps) {
  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  // SN-285: follow the stream only while the reader is parked at the live bottom.
  const followingRef = React.useRef(true);
  const transcriptSnapshotRef = React.useRef<TranscriptSnapshot | null>(null);
  const [detachedFromLatest, setDetachedFromLatest] = React.useState(false);
  const queueFull = queuedMessages.length >= COMPANION_QUEUE_LIMIT;
  const willQueue = Boolean(isTurnActive || queuePaused || queuedMessages.length);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const floatingLayerZ = elevateFloatingLayers
    ? "z-[var(--z-companion-overlay)]"
    : undefined;
  const attachmentsRef = React.useRef<AiComposerAttachment[]>(initialComposerAttachments);
  const composerDraftRef = React.useRef(initialComposerDraft);
  const onComposerSnapshotRef = React.useRef(onComposerSnapshot);
  const previousComposerResetKeyRef = React.useRef(composerResetKey);
  const previousComposerInjectKeyRef = React.useRef(composerInjectKey);
  const initialComposerDraftRef = React.useRef(initialComposerDraft);
  initialComposerDraftRef.current = initialComposerDraft;
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [quickPrompts, setQuickPrompts] = React.useState<QuickPrompt[]>(DEFAULT_QUICK_PROMPTS);
  const [composerDraft, setComposerDraft] = React.useState(initialComposerDraft);
  const [attachments, setAttachments] = React.useState<AiComposerAttachment[]>(initialComposerAttachments);
  const [attachmentError, setAttachmentError] = React.useState<string | null>(null);
  const [isAttaching, setIsAttaching] = React.useState(false);
  const { density, updateDensity } = useCompanionDensity();
  // SN-287: a running turn no longer locks the composer — the owner can draft a
  // follow-up (text and attachments) while reading. Only Send is unavailable.
  const composerLocked = Boolean(disabled || isAttaching);
  React.useEffect(() => { setQuickPrompts(readQuickPrompts()); }, []);
  const updateQuickPrompts = React.useCallback((prompts: QuickPrompt[]) => {
    setQuickPrompts(prompts);
    try { window.localStorage.setItem(QUICK_PROMPTS_STORAGE_KEY, JSON.stringify(prompts)); } catch { /* Browser storage may be unavailable. */ }
  }, []);
  const compositionActiveRef = React.useRef(false);
  const compositionEndedAtRef = React.useRef<number | null>(null);

  const revokeAttachmentUrl = React.useCallback((attachment: AiComposerAttachment) => {
    if (attachment.kind === "image") {
      URL.revokeObjectURL(attachment.url);
    }
  }, []);

  const updateComposerDraft = React.useCallback((nextDraft: string) => {
    composerDraftRef.current = nextDraft;
    setComposerDraft(nextDraft);
  }, []);

  // SN-406: dictated text always appends to the live draft (read from the ref
  // at insert time, so text typed while transcribing is kept).
  const dictation = useDictation(
    React.useCallback(
      (transcript: string) => updateComposerDraft(appendTranscript(composerDraftRef.current, transcript)),
      [updateComposerDraft]
    )
  );
  // SN-407: hold the push-to-talk key (default Caps Lock) while focus is in the composer.
  const composerShellRef = React.useRef<HTMLDivElement | null>(null);
  useDictationPushToTalk(
    dictation,
    React.useCallback((active: Element | null) => Boolean(active && composerShellRef.current?.contains(active)), []),
    !composerLocked
  );

  const removeAttachmentAt = React.useCallback((index: number) => {
    setAttachments((current) => {
      const removed = current[index];
      if (removed) {
        revokeAttachmentUrl(removed);
      }
      const nextAttachments = current.filter((_, itemIndex) => itemIndex !== index);
      attachmentsRef.current = nextAttachments;
      return nextAttachments;
    });
  }, [revokeAttachmentUrl]);

  const addFilesAsAttachments = React.useCallback(async (files: File[]) => {
    const supportedFiles = files.filter(isSupportedCompanionAttachment);
    if (supportedFiles.length === 0) {
      return false;
    }

    setAttachmentError(null);
    setIsAttaching(true);
    try {
      const nextAttachments = await Promise.all(
        supportedFiles.map(async (file) => {
          const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
          const textKind = getTextAttachmentKind(file);
          if (textKind) {
            return {
              id,
              kind: textKind,
              name:
                file.name ||
                (textKind === "markdown"
                  ? "pasted-markdown.md"
                  : textKind === "html"
                    ? "pasted-html.html"
                    : "pasted-text.txt"),
              content: await readFileAsText(file),
            } satisfies AiComposerAttachment;
          }

          if (isPdfAttachment(file)) {
            const uploaded = await uploadChatAttachment(file);
            return {
              id,
              kind: "pdf",
              name: uploaded.name,
              path: uploaded.path,
              mimeType: "application/pdf",
            } satisfies AiComposerAttachment;
          }

          const uploaded = await uploadChatAttachment(file);
          return {
            id,
            kind: "image",
            name: uploaded.name,
            path: uploaded.path,
            url: URL.createObjectURL(file),
          } satisfies AiComposerAttachment;
        })
      );

      setAttachments((current) => {
        const mergedAttachments = [...current, ...nextAttachments];
        attachmentsRef.current = mergedAttachments;
        return mergedAttachments;
      });
      return true;
    } catch (error) {
      setAttachmentError(error instanceof Error ? error.message : "Could not attach that file.");
      return false;
    } finally {
      setIsAttaching(false);
    }
  }, []);

  const handleComposerPaste = React.useCallback((event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(event.clipboardData.files).filter(isSupportedCompanionAttachment);
    if (files.length === 0) {
      return;
    }

    event.preventDefault();
    void addFilesAsAttachments(files);
  }, [addFilesAsAttachments]);

  React.useEffect(() => {
    attachmentsRef.current = attachments;
  }, [attachments]);

  React.useEffect(() => {
    composerDraftRef.current = composerDraft;
  }, [composerDraft]);

  React.useEffect(() => {
    onComposerSnapshotRef.current = onComposerSnapshot;
  }, [onComposerSnapshot]);

  React.useEffect(() => {
    if (previousComposerResetKeyRef.current === composerResetKey) {
      return;
    }
    previousComposerResetKeyRef.current = composerResetKey;
    updateComposerDraft("");
    setAttachmentError(null);
    setAttachments((current) => {
      current.forEach(revokeAttachmentUrl);
      attachmentsRef.current = [];
      return [];
    });
    onComposerSnapshotRef.current?.({ draft: "", attachments: [] });
  }, [composerResetKey, revokeAttachmentUrl, updateComposerDraft]);

  // SN-254: inject a prefilled draft (e.g. Jupyter Answer-comment → Companion handoff)
  // without clearing via composerResetKey. Attachments stay untouched.
  React.useEffect(() => {
    if (
      composerInjectKey === undefined ||
      previousComposerInjectKeyRef.current === composerInjectKey
    ) {
      return;
    }
    previousComposerInjectKeyRef.current = composerInjectKey;
    const draft = initialComposerDraftRef.current ?? "";
    updateComposerDraft(draft);
    onComposerSnapshotRef.current?.({
      draft,
      attachments: attachmentsRef.current,
    });
  }, [composerInjectKey, updateComposerDraft]);

  React.useEffect(() => {
    return () => {
      if (onComposerSnapshotRef.current) {
        onComposerSnapshotRef.current({
          draft: composerDraftRef.current,
          attachments: attachmentsRef.current,
        });
        return;
      }
      attachmentsRef.current.forEach(revokeAttachmentUrl);
    };
  }, [revokeAttachmentUrl]);

  const submitComposer = React.useCallback(() => {
    if (isAttaching || disabled || (willQueue && queueFull)) {
      return;
    }

    const prompt = composerDraftRef.current;
    const currentAttachments = attachmentsRef.current;
    if (!prompt.trim() && currentAttachments.length === 0) {
      return;
    }
    if (currentAttachments.length > 0) {
      onAttach?.(currentAttachments);
    }
    // SN-287: attachment ownership (incl. image object URLs) transfers to the
    // send. The shell keeps them on a failed send for Retry / Edit, so the
    // composer must not revoke them here.
    attachmentsRef.current = [];
    setAttachments([]);
    updateComposerDraft("");
    onSubmit(prompt, currentAttachments);
  }, [disabled, isAttaching, onAttach, onSubmit, queueFull, updateComposerDraft, willQueue]);

  const handleComposerKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      const endedAt = compositionEndedAtRef.current;
      const action = resolveComposerEnterAction({
        key: event.key,
        shiftKey: event.shiftKey,
        isComposing: event.nativeEvent.isComposing || compositionActiveRef.current,
        keyCode: event.keyCode,
        msSinceCompositionEnd: endedAt === null ? null : Date.now() - endedAt,
        mobile,
        turnActive: isTurnActive,
      });
      if (action === "submit") {
        event.preventDefault();
        submitComposer();
      } else if (action === "hold") {
        event.preventDefault();
      }
    },
    [isTurnActive, mobile, submitComposer]
  );

  const handleCompositionStart = React.useCallback(() => {
    compositionActiveRef.current = true;
    compositionEndedAtRef.current = null;
  }, []);

  const handleCompositionEnd = React.useCallback(() => {
    compositionActiveRef.current = false;
    compositionEndedAtRef.current = Date.now();
  }, []);

  // SN-287: move a failed send back into the composer, ahead of any follow-up
  // the owner already drafted, so nothing typed in the meantime is lost.
  const editFailedSend = React.useCallback(() => {
    if (!failedSend) {
      return;
    }
    const current = composerDraftRef.current;
    const merged = !current.trim()
      ? failedSend.prompt
      : !failedSend.prompt.trim()
        ? current
        : `${failedSend.prompt}\n\n${current}`;
    updateComposerDraft(merged);
    const restored = [...failedSend.attachments, ...attachmentsRef.current];
    attachmentsRef.current = restored;
    setAttachments(restored);
    onEditFailedSend?.();
  }, [failedSend, onEditFailedSend, updateComposerDraft]);

  const scrollToLatest = React.useCallback(() => {
    const node = scrollRef.current;
    followingRef.current = true;
    setDetachedFromLatest(false);
    if (node) {
      node.scrollTop = node.scrollHeight;
    }
  }, []);

  const handleTranscriptScroll = React.useCallback(() => {
    const node = scrollRef.current;
    if (!node) {
      return;
    }
    const following = isNearBottom(node);
    followingRef.current = following;
    setDetachedFromLatest(!following);
  }, []);

  React.useLayoutEffect(() => {
    const node = scrollRef.current;
    const snapshot = snapshotTranscript(messages);
    const change = classifyTranscriptChange(transcriptSnapshotRef.current, snapshot);
    transcriptSnapshotRef.current = snapshot;
    if (!node) {
      return;
    }

    if (resolveCompanionScroll(change, followingRef.current) === "follow") {
      scrollToLatest();
    }
  }, [messages, scrollToLatest]);

  return (
    <div
      className={cn(
        "companion-surface flex h-full min-h-0 flex-col bg-[color:var(--rail)]",
        `companion-density-${density}`,
        mobile && "bg-[color:var(--surface)]"
      )}
      data-testid={mobile ? "mobile-ai-sheet" : "ai-sidebar"}
    >
      {mobile ? (
        <div className="shrink-0 border-b border-border bg-[color:var(--surface)]">
          <div
            className="flex items-center gap-1 px-2 py-1.5"
            data-testid="ai-mobile-header"
          >
            <AiScopeControl
              scopeLabel={scopeLabel}
              tokenLabel={tokenLabel}
              scopeOptions={scopeOptions}
              activeScope={activeScope}
              onScopeChange={onScopeChange}
              mobile
              positionerClassName={floatingLayerZ}
            />
          {computerAccess ? (
            <span
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-[color:var(--accent)]/16 text-[color:var(--accent)]"
              title="Computer access is on for this conversation"
              aria-label="Computer access is on"
              data-testid="ai-mobile-computer-armed"
            >
              <Monitor className="size-3.5" />
            </span>
          ) : null}
          {isTurnActive || isAttaching ? (
            <span className={cn("shrink-0 px-1 text-[10px]", isTurnActive ? "text-[color:var(--accent)]" : "text-muted-foreground")}>
              {isTurnActive ? "Working…" : "Attaching…"}
            </span>
          ) : null}
          {providers && providers.length > 0 ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                disabled={Boolean(disabled || isTurnActive)}
                aria-label={`Change AI provider and model. Current: ${activeProviderLabel} · ${activeModelLabel || "default"}`}
                title={`${activeProviderLabel} · ${activeModelLabel || "default"}`}
                data-testid="ai-header-provider-switcher"
                className={cn(SIDEBAR_CHIP_CLASS, "min-h-11 min-w-0 max-w-[7rem] shrink rounded-lg px-2.5 disabled:opacity-60")}
              >
                <span className="sr-only">{activeProviderLabel} · </span>
                <span className="truncate">{activeModelLabel || "default"}</span>
                <ChevronDown className="size-2.5 shrink-0 opacity-60" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="max-h-[min(70vh,28rem)] w-[220px] overflow-y-auto" positionerClassName={floatingLayerZ}>
                <ProviderSettingsMenu
                  providers={providers}
                  activeProviderId={activeProviderId}
                  activeProviderLabel={activeProviderLabel}
                  activeModelLabel={activeModelLabel}
                  activeEffort={activeEffort}
                  verboseEnabled={verboseEnabled}
                  onProviderChange={onProviderChange}
                  onModelChange={onModelChange}
                  onEffortChange={onEffortChange}
                  onVerboseChange={onVerboseChange}
                  pinnedCompanionModels={pinnedCompanionModels}
                  onTogglePinnedCompanionModel={onTogglePinnedCompanionModel}
                />
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label="More Companion options"
              data-testid="ai-mobile-more"
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <MoreHorizontal className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-[220px]" positionerClassName={floatingLayerZ}>
              <div className="truncate px-2 pb-1 pt-1 text-[11px] font-medium text-foreground" title={pageTitle}>
                {pageTitle}
              </div>
              <DropdownMenuSeparator />
              <DropdownMenuCheckboxItem
                checked={keepConversation}
                onSelect={(event) => event.preventDefault()}
                onCheckedChange={(checked) => onKeepConversationChange(checked === true)}
                className="text-xs"
                data-testid="companion-keep-toggle-mobile"
                aria-label="Keep conversation"
              >
                Keep conversation
              </DropdownMenuCheckboxItem>
              {onComputerAccessChange ? (
                <DropdownMenuCheckboxItem
                  checked={computerAccess}
                  onSelect={(event) => event.preventDefault()}
                  onCheckedChange={(checked) => onComputerAccessChange(checked === true)}
                  className="text-xs"
                  data-testid="companion-computer-toggle-mobile"
                  aria-label="Computer access"
                >
                  <Monitor className="size-3 shrink-0" aria-hidden="true" />
                  Computer access
                </DropdownMenuCheckboxItem>
              ) : null}
              <DropdownMenuSeparator />
              <div className="px-2 pt-1 text-[10px] uppercase tracking-[0.16em] text-muted-foreground">Reading density</div>
              <DropdownMenuRadioGroup
                value={density}
                onValueChange={(value) => updateDensity(normalizeCompanionDensity(value))}
              >
                {COMPANION_DENSITY_OPTIONS.map((option) => (
                  <DropdownMenuRadioItem key={option.value} value={option.value} className="text-xs" data-testid="companion-density-option-mobile">
                    {option.label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-xs"
                data-testid="ai-settings-mobile"
                onClick={() => setSettingsOpen(true)}
              >
                <Settings className="size-3.5" />
                Companion settings…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-11 shrink-0 rounded-md"
            onClick={onClose}
            aria-label="Close Companion"
          >
            <X className="size-4" />
          </Button>
          </div>
          {pinnedCompanionModels.length > 0 && onPinnedCompanionModelSelect ? (
            <div
              className="companion-mobile-pins flex gap-1.5 px-2 pb-2"
              aria-label="Pinned Companion models"
              data-testid="ai-pinned-models"
            >
              {pinnedCompanionModels.map((pin) => {
                const selected = activeProviderId === pin.providerId && activeModelLabel === pin.model && (activeEffort ?? "") === pin.effort;
                return (
                  <button
                    key={`${pin.providerId}\u0000${pin.model}\u0000${pin.effort}`}
                    type="button"
                    data-testid="ai-pinned-model"
                    aria-label={`Use pinned ${pin.providerId} ${pin.model}${pin.effort ? ` ${pin.effort}` : ""}`}
                    aria-pressed={selected}
                    disabled={Boolean(disabled || isTurnActive)}
                    onClick={() => onPinnedCompanionModelSelect(pin)}
                    className={cn(
                      "flex min-h-11 min-w-0 flex-1 flex-col items-start justify-center rounded-lg border px-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60",
                      selected
                        ? "border-[color:var(--accent)]/50 bg-[color:var(--accent)]/12 text-foreground"
                        : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
                    )}
                  >
                    <span className="max-w-full truncate text-[9px] font-medium uppercase tracking-wide opacity-70">{pin.providerId}</span>
                    <span className="max-w-full truncate text-[11px] font-semibold">{pin.model}</span>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : (
        <div className="flex shrink-0 items-center gap-2 border-b border-border px-2 py-2.5">
          <Sparkles className="size-4 text-[color:var(--accent)]" />
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium text-foreground">Smart Notes AI</p>
            <p className="truncate text-[11px] text-muted-foreground">{`Discussing · ${pageTitle}`}</p>
          </div>
          {contextPdfName ? <span
            className={cn(SIDEBAR_SCOPE_CHIP_CLASS, "max-w-[min(100%,11rem)] truncate")}
            title={`PDF: ${contextPdfName}`}
            data-testid="paper-companion-pdf-context"
          ><span className="size-1.5 shrink-0 rounded-full bg-[color:var(--accent)]" /><span className="truncate">PDF: {contextPdfName}</span></span> : <AiScopeControl
            scopeLabel={scopeLabel}
            tokenLabel={tokenLabel}
            scopeOptions={scopeOptions}
            activeScope={activeScope}
            onScopeChange={onScopeChange}
            positionerClassName={floatingLayerZ}
          />}
          <CompanionKeepToggle checked={keepConversation} onChange={onKeepConversationChange} />
          <CompanionDensityMenu density={density} onDensityChange={updateDensity} positionerClassName={floatingLayerZ} />
          <button
            type="button"
            aria-label="AI settings"
            onClick={() => setSettingsOpen(true)}
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <Settings className="size-3.5" />
          </button>
          {onClose ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="shrink-0 rounded-md"
              onClick={onClose}
              aria-label="Close Smart Notes AI"
              data-testid="pdf-reader-ai-close"
            >
              <X className="size-3.5" />
            </Button>
          ) : null}
        </div>
      )}

      <AiSettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        providers={providers ?? []}
        activeProviderId={activeProviderId}
        activeProviderLabel={activeProviderLabel}
        activeModelLabel={activeModelLabel}
        activeEffort={activeEffort}
        verboseEnabled={verboseEnabled}
        systemPrompt={systemPrompt}
        defaultSystemPrompt={defaultSystemPrompt}
        onProviderChange={onProviderChange}
        onModelChange={onModelChange}
        onEffortChange={onEffortChange}
        onVerboseChange={onVerboseChange}
        onSystemPromptSave={onSystemPromptSave}
        fastLaneProviderId={fastLaneProviderId}
        fastLaneProviderLabel={fastLaneProviderLabel}
        fastLaneModelLabel={fastLaneModelLabel}
        onFastLaneProviderChange={onFastLaneProviderChange}
        onFastLaneModelChange={onFastLaneModelChange}
        quickPrompts={quickPrompts}
        onQuickPromptsChange={updateQuickPrompts}
        floatingLayerZ={floatingLayerZ}
      />


      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={scrollRef}
          className={cn(
            "minimal-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto px-3.5 py-4",
            mobile && "px-3 pb-3"
          )}
          style={{ gap: "var(--chat-message-gap)" }}
          onScroll={handleTranscriptScroll}
          data-testid="ai-transcript"
        >
          {messages.length === 0 && cellWakes.length === 0 ? (
            conversationStatus
              ? <p role="status" className="my-auto py-4 text-center text-sm text-muted-foreground">{conversationStatus}</p>
              : <EmptyConversation disabled={disabled} />
          ) : (
            messages.map((message) => {
              const isUser = message.role === "user";
              const live = !isUser && Boolean(message.isStreaming);
              const timeline = isUser
                ? []
                : (message.timeline ?? []).filter((entry) => {
                    if (entry.type === "text") {
                      return true;
                    }

                    return verboseEnabled;
                  });
              const lastTextEntryId = !isUser
                ? [...timeline].reverse().find((entry) => entry.type === "text")?.id
                : null;

              return (
                <div
                  key={message.id}
                  className={cn("flex flex-col", isUser ? "items-end" : "items-stretch")}
                >
                  {isUser ? (
                    <>
                      <div className="mb-1.5 text-right text-[11px] text-muted-foreground">You</div>
                      <div className="max-w-[88%] rounded-[var(--radius-lg)] border border-border bg-[color:color-mix(in_oklab,var(--accent)_12%,var(--surface))] px-3.5 py-3 text-[length:var(--chat-prose-size)] leading-[var(--chat-prose-leading)] text-foreground">
                        <div className="whitespace-pre-wrap break-words">
                          {inlineAiVisiblePrompt(message.content) || (message.isStreaming ? "…" : "")}
                        </div>
                      </div>
                    </>
                  ) : (
                    <AssistantMessageRow
                      message={message}
                      assistantLabel={assistantLabel}
                      timeline={timeline}
                      lastTextEntryId={lastTextEntryId}
                      live={live}
                    />
                  )}
                </div>
              );
            })
          )}
          {cellWakes.map((wake) => (
            <CellWakeRow key={wake.wakeId} wake={wake} mobile={mobile} onCancel={onCancelCellWake} />
          ))}
        </div>
        {detachedFromLatest && messages.length > 0 ? (
          <div className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={scrollToLatest}
              className={cn(
                "pointer-events-auto rounded-full border border-border shadow-sm",
                mobile && "min-h-11"
              )}
              data-testid="ai-jump-to-latest"
            >
              <ArrowDown className="size-3.5" />
              Jump to latest
            </Button>
          </div>
        ) : null}
      </div>

      <div className={cn("shrink-0 px-3 pb-3", mobile && "border-t border-border px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1.5")}>
        <input
          ref={fileInputRef}
          type="file"
          accept={COMPANION_ATTACHMENT_ACCEPT}
          multiple
          className="hidden"
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            void addFilesAsAttachments(files);
            event.target.value = "";
          }}
        />
        {queuedMessages.length > 0 ? (
          <section className="mb-2 overflow-hidden rounded border border-border bg-surface" aria-label="Queued messages" data-testid="ai-message-queue">
            <header className="flex min-h-8 items-center gap-2 px-2 text-xs">
              <ListOrdered className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <strong className="font-semibold">Queued</strong>
              <span className="min-w-0 flex-1 text-muted-foreground">{queuedMessages.length} / {COMPANION_QUEUE_LIMIT}</span>
              {queuePaused ? <Button type="button" variant="secondary" size="xs" className={cn(mobile && "min-h-11")} onClick={onResumeQueue}>Resume queue</Button>
                : <span className="text-muted-foreground">{queueFull ? "Queue full" : "Sends after this turn"}</span>}
            </header>
            {queueError ? <p role="alert" className="border-t border-border px-2 py-1 text-xs text-destructive">{queueError}</p> : null}
            <ol>
              {queuedMessages.map((item, index) => (
                <li key={item.id} className={cn("flex min-w-0 items-center gap-1 border-t border-border py-1 pl-2 pr-1", index === 0 && "bg-muted/45")}>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-foreground" title={item.text}>{item.text}</p>
                    <p className="truncate text-[11px] text-muted-foreground">{[index === 0 ? "Up next" : "", item.source, item.mode].filter(Boolean).join(" · ")}</p>
                  </div>
                  <Button type="button" variant="ghost" size={mobile ? "icon" : "icon-sm"} className={cn("shrink-0", mobile && "size-11")} aria-label={`Remove queued message ${index + 1}: ${item.text}`} disabled={index === 0 && queueDispatching} onClick={() => onRemoveQueuedMessage?.(item.id)}><X className="size-3.5" /></Button>
                </li>
              ))}
            </ol>
          </section>
        ) : null}
        <div
          className={cn(
            "border bg-[color:var(--surface)]",
            isTurnActive ? "border-[color:var(--accent)]/45" : "border-border",
            mobile ? "rounded-xl px-2 pb-1.5 pt-2" : "rounded px-3 py-2.5"
          )}
          ref={composerShellRef}
          data-testid="ai-composer"
          data-turn-active={isTurnActive ? "true" : "false"}
        >
          {!mobile && pinnedCompanionModels.length > 0 ? (
            <div className="mb-1.5 flex min-w-0 gap-1 overflow-x-auto pb-0.5" aria-label="Pinned Companion models" data-testid="ai-pinned-models">
              {pinnedCompanionModels.map((pin) => {
                const selected = activeProviderId === pin.providerId && activeModelLabel === pin.model && (activeEffort ?? "") === pin.effort;
                const label = pin.model === "auto" || !pin.effort ? pin.model : `${pin.model} · ${pin.effort}`;
                return (
                  <button
                    key={`${pin.providerId}\u0000${pin.model}\u0000${pin.effort}`}
                    type="button"
                    data-testid="ai-pinned-model"
                    aria-label={`Use pinned ${pin.providerId} ${pin.model}${pin.effort ? ` ${pin.effort}` : ""}`}
                    aria-pressed={selected}
                    disabled={Boolean(disabled || isTurnActive || !onPinnedCompanionModelSelect)}
                    onClick={() => onPinnedCompanionModelSelect?.(pin)}
                    className={cn(
                      "shrink-0 rounded border px-1.5 text-[11px] text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60",
                      mobile ? "min-h-11" : "min-h-6",
                      selected ? "border-border text-foreground" : "border-transparent hover:text-foreground"
                    )}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          ) : null}
          {failedSend ? (
            <div
              role="alert"
              className="mb-2 flex items-center gap-2 rounded border border-border bg-muted/45 px-2 py-1.5 text-[11px]"
              data-testid="ai-failed-send"
            >
              <AlertCircle className="size-3.5 shrink-0 text-destructive" />
              <div className="min-w-0 flex-1">
                <p className="font-medium text-destructive">Not sent</p>
                <p className="truncate text-muted-foreground" title={failedSend.error}>
                  {failedSend.error}
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className={cn("shrink-0", mobile && "min-h-11")}
                onClick={editFailedSend}
                data-testid="ai-failed-send-edit"
              >
                Edit
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="xs"
                className={cn("shrink-0", mobile && "min-h-11")}
                onClick={() => onRetryFailedSend?.()}
                disabled={disabled || isTurnActive || !onRetryFailedSend}
                data-testid="ai-failed-send-retry"
              >
                Retry
              </Button>
            </div>
          ) : null}
          {!mobile ? (
            <ComposerTextarea
              value={composerDraft}
              onChange={updateComposerDraft}
              placeholder={isTurnActive ? "Draft a follow-up…" : "Ask anything about this note…"}
              disabled={composerLocked}
              onKeyDown={handleComposerKeyDown}
              onCompositionStart={handleCompositionStart}
              onCompositionEnd={handleCompositionEnd}
              onPaste={handleComposerPaste}
              data-testid="ai-input"
            />
          ) : null}
          {attachments.length > 0 ? (
            <div className="flex flex-wrap gap-1.5 pb-2 pt-1">
              {attachments.map((attachment, index) => (
                <div key={attachment.id} className="relative">
                  {attachment.kind === "image" ? (
                    <img
                      src={attachment.url}
                      alt={attachment.name}
                      className="h-12 w-12 rounded border border-border object-cover"
                    />
                  ) : (
                    <div className="flex h-9 max-w-[13rem] items-center gap-1.5 rounded border border-border bg-muted/45 px-2 pr-5 text-[11px] text-foreground">
                      {attachment.kind === "pdf" ? (
                        <FileText className="size-3.5 shrink-0 text-muted-foreground" />
                      ) : (
                        <Code2 className="size-3.5 shrink-0 text-muted-foreground" />
                      )}
                      <span className="truncate" title={attachment.name}>{attachment.name}</span>
                    </div>
                  )}
                  <button
                    type="button"
                    aria-label={`Remove ${attachment.name}`}
                    onClick={() => removeAttachmentAt(index)}
                    className="absolute -right-1 -top-1 flex size-4 items-center justify-center rounded-full bg-destructive text-[9px] leading-none text-destructive-foreground"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          ) : null}
          <div className={cn(mobile ? "companion-mobile-composer-grid grid grid-cols-[2.75rem_2.75rem_minmax(0,1fr)_2.75rem_2.75rem] items-center gap-x-1 gap-y-0.5" : "mt-2 flex flex-wrap items-end gap-2")}>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className={cn("shrink-0 rounded-md", mobile && "col-start-1 row-start-2 size-11")}
              aria-label="Attach file"
              disabled={composerLocked}
              onClick={() => fileInputRef.current?.click()}
            >
              <Paperclip className="size-3.5" />
            </Button>
            {!mobile ? (
              <>
                <ComposerProviderSwitcher
                  providers={providers ?? []}
                  activeProviderId={activeProviderId}
                  activeProviderLabel={activeProviderLabel}
                  activeModelLabel={activeModelLabel}
                  activeEffort={activeEffort}
                  onProviderChange={onProviderChange}
                  onModelChange={onModelChange}
                  onEffortChange={onEffortChange}
                  pinnedCompanionModels={pinnedCompanionModels}
                  onTogglePinnedCompanionModel={onTogglePinnedCompanionModel}
                  disabled={Boolean(disabled || isTurnActive)}
                  floatingLayerZ={floatingLayerZ}
                />
                {onComputerAccessChange ? (
                  <CompanionComputerToggle checked={computerAccess} onChange={onComputerAccessChange} compact />
                ) : null}
                {isTurnActive || isAttaching ? (
                  <span className={cn("shrink-0 text-[10px]", isTurnActive ? "text-[color:var(--accent)]" : "text-muted-foreground")}>
                    {isTurnActive ? "Working…" : "Attaching…"}
                  </span>
                ) : null}
              </>
            ) : (
              <ComposerTextarea
                value={composerDraft}
                onChange={updateComposerDraft}
                placeholder={isTurnActive ? "Draft a follow-up…" : "Ask anything about this note…"}
                disabled={composerLocked}
                mobile
                onKeyDown={handleComposerKeyDown}
                onCompositionStart={handleCompositionStart}
                onCompositionEnd={handleCompositionEnd}
                onPaste={handleComposerPaste}
                data-testid="ai-input"
              />
            )}
            {!mobile ? <div className="flex-1" /> : null}
            {quickPrompts.some(item => item.enabled && item.label.trim() && item.prompt.trim()) ? (
              <DropdownMenu>
                <DropdownMenuTrigger
                  disabled={composerLocked || (willQueue && queueFull) || Boolean(composerDraft.trim())}
                  aria-label="Quick prompts"
                  title={composerDraft.trim() ? "Clear the composer to use a quick prompt" : undefined}
                  className={cn("flex min-w-0 max-w-[132px] items-center gap-1 rounded border border-border bg-secondary px-2 text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60", mobile ? "col-start-2 row-start-2 size-11 shrink-0 justify-center border-transparent bg-transparent px-0 text-muted-foreground" : "min-h-6 shrink-0")}
                  data-testid="ai-quick-prompts"
                >
                  {mobile ? <Zap className="size-4 shrink-0" aria-hidden="true" /> : null}
                  <span className={mobile ? "sr-only" : "truncate text-[11px]"}>{quickPrompts.find(item => item.enabled && item.label.trim() && item.prompt.trim())?.label}</span>
                  {mobile ? null : <ChevronDown className="size-2.5 shrink-0 opacity-60" />}
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" side="top" className="max-w-[240px]" positionerClassName={floatingLayerZ}>
                  {quickPrompts.filter(item => item.enabled && item.label.trim() && item.prompt.trim()).map(item => (
                    <DropdownMenuItem key={item.id} onClick={() => onSubmit(item.prompt, [])} data-testid="ai-quick-prompt">
                      {item.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
            <DictationButton
              controller={dictation}
              variant={mobile ? "composer-mobile" : "composer"}
              disabled={composerLocked}
              className={mobile ? "col-start-3 row-start-2 justify-self-end" : undefined}
              testId="ai-dictation-btn"
            />
            {queueFull && willQueue ? <span className={cn("self-center text-[11px] text-muted-foreground", mobile && "col-start-3 row-start-3 justify-self-end")}>Queue full</span> : null}
            <div className={cn("flex shrink-0 items-center gap-1", mobile && "col-start-4 col-span-2 row-start-2 justify-end")}>
            {isTurnActive ? (
              <Button
                type="button"
                variant="secondary"
                size={mobile ? "icon" : "icon-sm"}
                onClick={() => onCancel?.()}
                className={cn("rounded-md", mobile && "size-11 shrink-0")}
                aria-label="Stop AI response"
                data-testid="ai-stop-btn"
              >
                <Square className="size-3.5 fill-current" />
              </Button>
            ) : null}
            <Button
                type="button"
                size={mobile ? "icon" : "icon-sm"}
                onClick={submitComposer}
                disabled={disabled || isAttaching || (willQueue && queueFull) || (!composerDraft.trim() && attachments.length === 0)}
                className={cn(
                  "rounded bg-[color:var(--accent)] text-[color:var(--accent-foreground)] hover:bg-[color:var(--accent)]/90",
                  mobile && "size-11 shrink-0"
                )}
                data-testid="ai-send-btn"
                aria-label={willQueue ? "Queue message" : "Send message"}
              >
                {willQueue ? "Q" : <Send className="size-3.5" />}
            </Button>
            </div>
          </div>
          <DictationStatus controller={dictation} className="mt-1.5" testId="ai-dictation-status" />
          {attachmentError ? (
            <p className="mt-1.5 text-[11px] text-destructive">{attachmentError}</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function AiSidebar(props: AiConversationProps) {
  return <AiConversation {...props} />;
}

export function MobileAiSheet(
  props: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    overReader?: boolean;
    children: React.ReactNode;
  }
) {
  const { open, onOpenChange, overReader = false, children } = props;
  const readerLayerClassName = overReader
    ? "z-[var(--z-companion-rail)]"
    : undefined;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        overlayClassName={readerLayerClassName}
        data-testid={overReader ? "pdf-reader-ai-sheet" : undefined}
        className={cn(
          "border-0 bg-[color:var(--surface)] p-0",
          "data-[side=bottom]:inset-0 data-[side=bottom]:top-0 data-[side=bottom]:bottom-0",
          "data-[side=bottom]:h-[100dvh] data-[side=bottom]:max-h-[100dvh]",
          "data-[side=bottom]:rounded-none data-[side=bottom]:border-t-0",
          readerLayerClassName
        )}
      >
        {children}
      </SheetContent>
    </Sheet>
  );
}
