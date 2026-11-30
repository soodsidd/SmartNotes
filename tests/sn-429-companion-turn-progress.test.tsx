/**
 * @jest-environment jsdom
 */
/**
 * SN-429: the Companion shows a working status as soon as the provider starts
 * (before any model output) using the existing muted role=status styling, and
 * the browser records Send / first-text / done render times for the chat trace.
 */
import * as React from "react";
import { render, screen } from "@testing-library/react";
import { AiSidebar, type AiSidebarMessage } from "@/components/ai-sidebar";
import { createCompanionTurnTiming } from "@/lib/companion-turn-timing";

jest.mock("react-markdown", () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) =>
    require("react").createElement("div", null, children),
}));
jest.mock("remark-gfm", () => ({ __esModule: true, default: jest.fn() }));
jest.mock("remark-math", () => ({ __esModule: true, default: jest.fn() }));
jest.mock("rehype-katex", () => ({ __esModule: true, default: jest.fn() }));

function renderSidebar(messages: AiSidebarMessage[]) {
  return render(
    <AiSidebar
      pageTitle="Operations handbook"
      scopeLabel="Whole note"
      tokenLabel="direct edit"
      activeScope="whole"
      scopeOptions={[{ value: "whole", label: "Whole note" }]}
      keepConversation={false}
      onKeepConversationChange={jest.fn()}
      activeProviderLabel="Codex"
      activeModelLabel="gpt-6.2-sol"
      assistantLabel="James"
      messages={messages}
      verboseEnabled={false}
      onSubmit={jest.fn()}
      onScopeChange={jest.fn()}
    />
  );
}

const user: AiSidebarMessage = { id: "u1", role: "user", content: "What is this page about?" };

describe("SN-429 Companion working status", () => {
  it("shows the working status while the turn streams with no reply text", () => {
    renderSidebar([user, { id: "a1", role: "assistant", content: "", isStreaming: true, workingStatus: "Working…" }]);
    const status = screen.getByTestId("ai-turn-status");
    expect(status.textContent).toBe("Working…");
    expect(status.getAttribute("role")).toBe("status");
    expect(status.className).toContain("text-muted-foreground");
  });

  it("hides the working status once reply text arrives or the turn ends", () => {
    const { rerender } = renderSidebar([user, { id: "a1", role: "assistant", content: "It is", isStreaming: true, workingStatus: "Working…" }]);
    expect(screen.queryByTestId("ai-turn-status")).toBeNull();
    rerender(
      <AiSidebar
        pageTitle="Operations handbook" scopeLabel="Whole note" tokenLabel="direct edit" activeScope="whole"
        scopeOptions={[{ value: "whole", label: "Whole note" }]} keepConversation={false}
        onKeepConversationChange={jest.fn()} activeProviderLabel="Codex" activeModelLabel="gpt-6.2-sol"
        assistantLabel="James" verboseEnabled={false} onSubmit={jest.fn()} onScopeChange={jest.fn()}
        messages={[user, { id: "a1", role: "assistant", content: "", isStreaming: false, workingStatus: "Working…", errorMessage: "Stopped." }]}
      />
    );
    expect(screen.queryByTestId("ai-turn-status")).toBeNull();
  });
});

describe("SN-429 Companion turn timing", () => {
  it("records send, first text and done once per turn, joinable by turn_id", () => {
    const posts: Array<{ event: string; turn_id: string; detail: Record<string, unknown> }> = [];
    let clock = 1_000;
    const timing = createCompanionTurnTiming({
      post: (body) => posts.push(body),
      now: () => clock,
      afterPaint: (callback) => callback(),
    });

    timing.send("turn-1", 900, { origin: "composer" });
    clock = 6_000;
    timing.firstText("turn-1");
    clock = 6_100;
    timing.firstText("turn-1");
    clock = 7_000;
    timing.done("turn-1", "completed");
    timing.done("turn-1", "completed");
    timing.send("turn-1", 950);

    expect(posts).toEqual([
      { event: "companion_send", turn_id: "turn-1", detail: { origin: "composer", at: 900 } },
      { event: "companion_first_text_render", turn_id: "turn-1", detail: { at: 6_000 } },
      { event: "companion_done_render", turn_id: "turn-1", detail: { at: 7_000, status: "completed" } },
    ]);
  });

  it("stamps render events after paint, not when the event arrives", () => {
    const posts: Array<{ event: string; detail: Record<string, unknown> }> = [];
    let clock = 0;
    const painted: Array<() => void> = [];
    const timing = createCompanionTurnTiming({
      post: (body) => posts.push(body),
      now: () => clock,
      afterPaint: (callback) => { painted.push(callback); },
    });
    clock = 100;
    timing.firstText("turn-2");
    expect(posts).toHaveLength(0);
    clock = 116;
    painted.shift()?.();
    expect(posts).toEqual([{ event: "companion_first_text_render", turn_id: "turn-2", detail: { at: 116 } }]);
  });

  it("ignores events without a turn id", () => {
    const post = jest.fn();
    const timing = createCompanionTurnTiming({ post, afterPaint: (callback) => callback() });
    timing.send("", 1);
    timing.firstText("");
    timing.done("", "completed");
    expect(post).not.toHaveBeenCalled();
  });
});
