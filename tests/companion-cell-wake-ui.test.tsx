/**
 * @jest-environment jsdom
 */
/**
 * SN-377: transcript "Waiting for cell…" affordance and per-thread wake selection.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import * as React from "react";
import { fireEvent, render, screen } from "@testing-library/react";

import { AiSidebar, type AiSidebarMessage } from "@/components/ai-sidebar";
import {
  cellWakeReplyError,
  companionCellWakeIndicatorTurnId,
  getCompanionCellWakeResume,
  isCompanionCellWakeWaiting,
  selectThreadCellWakeItems,
  upsertCompanionCellWake,
  type CompanionCellWake,
} from "@/lib/api/companion-cell-wakes";
import {
  EMPTY_COMPANION_THREAD_INDICATORS,
  clearCompanionThreadTurn,
  markCompanionThreadWorking,
  resolveCompanionSidebarIndicators,
  resolveCompanionThreadTerminal,
} from "@/lib/companion-thread-indicators";

jest.mock("react-markdown", () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => require("react").createElement("div", null, children),
}));
jest.mock("remark-gfm", () => ({ __esModule: true, default: jest.fn() }));
jest.mock("remark-math", () => ({ __esModule: true, default: jest.fn() }));
jest.mock("rehype-katex", () => ({ __esModule: true, default: jest.fn() }));

const PAGE_A = "Nb/Sec/a.html";
const PAGE_B = "Nb/Sec/b.html";

function wake(overrides: Partial<CompanionCellWake> = {}): CompanionCellWake {
  return {
    wakeId: "wake-1",
    runId: "run-1",
    pagePath: PAGE_A,
    cellId: "slow-1",
    index: 2,
    note: "summarize the loss",
    status: "pending",
    outcome: null,
    threadKey: `${PAGE_A}::whole`,
    storePath: PAGE_A,
    scopeKey: "whole",
    sourceTurnId: "turn-1",
    runStartedAt: "2026-10-25T10:00:00.000Z",
    registeredAt: "2026-10-25T10:00:45.000Z",
    timeoutAt: "2026-10-25T10:30:45.000Z",
    settledAt: null,
    resumeTurnId: null,
    resumeUserMessageId: null,
    resumeAssistantMessageId: null,
    error: null,
    ...overrides,
  };
}

function renderCompanion(overrides: Partial<React.ComponentProps<typeof AiSidebar>> = {}) {
  const props: React.ComponentProps<typeof AiSidebar> = {
    pageTitle: "Analysis",
    scopeLabel: "Whole note",
    tokenLabel: "direct edit",
    activeScope: "whole",
    scopeOptions: [{ value: "whole", label: "Whole note" }],
    keepConversation: false,
    onKeepConversationChange: jest.fn(),
    activeProviderLabel: "Claude",
    activeModelLabel: "sonnet",
    assistantLabel: "James",
    messages: [] as AiSidebarMessage[],
    composerResetKey: 0,
    disabled: false,
    isTurnActive: false,
    providers: [],
    verboseEnabled: true,
    onSubmit: jest.fn(),
    onCancel: jest.fn(),
    onScopeChange: jest.fn(),
    onAttach: jest.fn(),
    ...overrides,
  };
  return { ...render(<AiSidebar {...props} />), props };
}

describe("SN-377 cell wake selection", () => {
  it("shows only waiting wakes for the displayed thread", () => {
    const wakes = [
      wake(),
      wake({ wakeId: "wake-b", storePath: PAGE_B, threadKey: `${PAGE_B}::whole` }),
      wake({ wakeId: "wake-scope", scopeKey: "parent_context" }),
      wake({ wakeId: "wake-done", status: "resumed", resumeTurnId: "t2" }),
      wake({ wakeId: "wake-resuming", status: "resuming", registeredAt: "2026-10-25T10:05:00.000Z" }),
    ];
    const items = selectThreadCellWakeItems(wakes, { storePath: PAGE_A, scopeKey: "whole" }, { cancelling: ["wake-1"] });
    expect(items.map((item) => item.wakeId)).toEqual(["wake-1", "wake-resuming"]);
    expect(items[0]).toMatchObject({ cellLabel: "Cell 2 (slow-1)", note: "summarize the loss", resuming: false, cancelling: true });
    expect(items[1].resuming).toBe(true);
    expect(selectThreadCellWakeItems(wakes, { storePath: "", scopeKey: "whole" })).toEqual([]);
  });

  it("treats a resuming wake with a started turn as no longer waiting", () => {
    expect(isCompanionCellWakeWaiting(wake({ status: "resuming" }))).toBe(true);
    expect(isCompanionCellWakeWaiting(wake({ status: "resuming", resumeTurnId: "t2" }))).toBe(false);
    expect(isCompanionCellWakeWaiting(wake({ status: "cancelled" }))).toBe(false);
    expect(upsertCompanionCellWake([wake()], wake({ status: "cancelled" }))).toEqual([wake({ status: "cancelled" })]);
  });

  it("drives SN-373 dots: waiting pulses its page only, the resume turn then lights ready, cancel clears", () => {
    const wakeTurn = companionCellWakeIndicatorTurnId("wake-1");
    let state = markCompanionThreadWorking(EMPTY_COMPANION_THREAD_INDICATORS, { storePath: PAGE_A, scopeKey: "whole", turnId: "turn-1" });
    state = markCompanionThreadWorking(state, { storePath: PAGE_A, scopeKey: "whole", turnId: wakeTurn });
    // The parked provider turn finishing does not clear the wake's working dot.
    state = resolveCompanionThreadTerminal(state, { turnId: "turn-1", status: "completed", isViewed: () => false });
    expect(resolveCompanionSidebarIndicators(state).pages).toEqual({ [PAGE_A]: "working" });

    const resumed = markCompanionThreadWorking(clearCompanionThreadTurn(state, wakeTurn), { storePath: PAGE_A, scopeKey: "whole", turnId: "resume-1" });
    const done = resolveCompanionThreadTerminal(resumed, { turnId: "resume-1", status: "completed", isViewed: () => false });
    expect(resolveCompanionSidebarIndicators(done).pages).toEqual({ [PAGE_A]: "ready" });

    expect(resolveCompanionSidebarIndicators(clearCompanionThreadTurn(state, wakeTurn)).pages).toEqual({});
  });
});

describe("SN-437 automatic cell follow-up recovery", () => {
  it("reattaches after reconnect even when the socket missed the resumed event", () => {
    const shell = readFileSync(path.resolve(__dirname, "../src/components/notebook-shell-reliable.tsx"), "utf8");
    expect(shell).toContain('socket.on("connect", handleCellWakeResync)');
    expect(shell).toContain("cellWakeSyncRef.current = () => void syncCompanionCellWakes({ reattach: true })");
    expect(shell).toMatch(/for \(const wake of wakes\)\s*{\s*applyCellWakeUpdate\(wake, options\)/);
    expect(shell).toContain("await reattachOrReconcileTurn(wake.storePath, wake.scopeKey, pointer, canRecover)");

    const recovered = wake({ status: "resumed", resumeTurnId: "turn-2", resumeUserMessageId: "wake-user-2" });
    const pointer = { turnId: "turn-2", assistantMessageId: "wake-assistant-2", lastSeq: -1, startedAt: Date.now() };
    const result = { id: "wake-user-2", role: "user" as const, content: "Cell finished successfully." };
    const session = {
      messages: [result, { id: pointer.assistantMessageId, role: "assistant" as const, content: "" }],
      activeTurn: pointer,
    };
    expect(getCompanionCellWakeResume(recovered, { version: 1, scopes: { whole: session } }))
      .toEqual({ pointer, messages: [result] });
    expect(getCompanionCellWakeResume(recovered, {
      version: 1, scopes: { whole: { ...session, activeTurn: { ...pointer, turnId: "newer-turn" } } },
    })).toBeNull();
  });

  it("explains an empty provider completion while keeping successful replies intact", () => {
    expect(cellWakeReplyError("wake-assistant-1", "completed", " ")).toContain("without a reply");
    expect(cellWakeReplyError("wake-assistant-1", "failed", "")).toContain("failed");
    expect(cellWakeReplyError("wake-assistant-1", "completed", "Cell output summarized")).toBe("");
    expect(cellWakeReplyError("ordinary-assistant-1", "completed", "")).toBe("");
  });

  it("replaces the waiting row with a scoped failure until the saved note is in the transcript", () => {
    const thread = { storePath: PAGE_A, scopeKey: "whole" };
    const failed = wake({ status: "failed", error: "The Companion thread stayed busy.", resumeAssistantMessageId: "wake-assistant-1" });
    const { rerender, props } = renderCompanion({
      cellWakes: selectThreadCellWakeItems([wake()], thread),
      onCancelCellWake: jest.fn(),
    });

    rerender(<AiSidebar {...props} cellWakes={selectThreadCellWakeItems([failed], thread)} />);
    expect(screen.getByTestId("ai-cell-wake").getAttribute("data-wake-state")).toBe("failed");
    expect(screen.getByTestId("ai-cell-wake").textContent).toContain(failed.error);
    expect(screen.queryByTestId("ai-cell-wake-stop")).toBeNull();
    expect(screen.queryByTestId("ai-cell-wake-interrupt")).toBeNull();
    expect(selectThreadCellWakeItems([failed], { ...thread, scopeKey: "section" })).toEqual([]);
    expect(selectThreadCellWakeItems([failed], thread, {
      messages: [{ id: "wake-assistant-1", content: failed.error! }],
    })).toEqual([]);
  });
});

describe("SN-377 Waiting for cell… transcript row", () => {
  it("renders the waiting row with note and owner cancel actions", () => {
    const onCancelCellWake = jest.fn();
    const thread = { storePath: PAGE_A, scopeKey: "whole" };
    const { rerender, props } = renderCompanion({
      cellWakes: selectThreadCellWakeItems([wake({ runStatus: "queued" })], thread),
      onCancelCellWake,
    });

    const row = screen.getByTestId("ai-cell-wake");
    expect(row.getAttribute("role")).toBe("status");
    expect(row.getAttribute("data-wake-state")).toBe("queued");
    expect(row.textContent).toContain("Cell queued");
    expect(row.textContent).toContain("Cell 2 (slow-1)");
    expect(row.textContent).toContain("Note: summarize the loss");
    // Replaces the empty-conversation placeholder.
    expect(screen.queryByText(/Ask anything/)).toBeNull();

    rerender(<AiSidebar {...props} cellWakes={selectThreadCellWakeItems([wake({ runStatus: "running" })], thread)} />);
    expect(row.getAttribute("data-wake-state")).toBe("running");
    expect(row.textContent).toContain("Cell running");

    fireEvent.click(screen.getByTestId("ai-cell-wake-stop"));
    fireEvent.click(screen.getByTestId("ai-cell-wake-interrupt"));
    expect(onCancelCellWake.mock.calls).toEqual([
      ["wake-1", false],
      ["wake-1", true],
    ]);
  });

  it("shows resuming without cancel actions, and disables actions while cancelling", () => {
    const { rerender, props } = renderCompanion({
      cellWakes: [{ ...selectThreadCellWakeItems([wake()], { storePath: PAGE_A, scopeKey: "whole" })[0], resuming: true }],
      onCancelCellWake: jest.fn(),
    });
    expect(screen.getByTestId("ai-cell-wake").textContent).toContain("Cell finished — resuming…");
    expect(screen.queryByTestId("ai-cell-wake-stop")).toBeNull();

    rerender(
      <AiSidebar
        {...props}
        cellWakes={selectThreadCellWakeItems([wake()], { storePath: PAGE_A, scopeKey: "whole" }, { cancelling: ["wake-1"], errors: { "wake-1": "Network down" } })}
      />
    );
    expect((screen.getByTestId("ai-cell-wake-stop") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("ai-cell-wake").textContent).toContain("Network down");
  });
});
