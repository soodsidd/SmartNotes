/**
 * SN-429: browser-side Companion turn timing for the chat trace.
 *
 * The server trace (chat-trace.jsonl) records when a turn is created and when
 * each chat_event is emitted, but not when the owner pressed Send or when the
 * reply actually rendered. This records those three browser moments per turn
 * as `client_trace` rows joinable to the server turn by `turn_id`:
 *
 *   companion_send               Send pressed (handler entry, before any await)
 *   companion_first_text_render  first reply text painted in the panel
 *   companion_done_render        terminal state painted in the panel
 *
 * `detail.at` is the browser epoch-ms timestamp; the server row's own `ts` is
 * arrival time. Posting is best-effort and never affects the turn.
 */

export type CompanionTurnTimingEvent =
  | "companion_send"
  | "companion_first_text_render"
  | "companion_done_render";

export type CompanionTurnTimingPost = (body: {
  event: CompanionTurnTimingEvent;
  turn_id: string;
  detail: Record<string, unknown>;
}) => void;

export type CompanionTurnTimingOptions = {
  post?: CompanionTurnTimingPost;
  now?: () => number;
  /** Runs `callback` once the next frame has painted. */
  afterPaint?: (callback: () => void) => void;
  /** Turns remembered for de-duplication; older entries are forgotten. */
  maxTurns?: number;
};

export function postCompanionTurnTiming(body: Parameters<CompanionTurnTimingPost>[0]) {
  if (typeof fetch !== "function") return;
  try {
    void fetch("/api/chat/trace-event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      keepalive: true,
      body: JSON.stringify(body),
    }).catch(() => undefined);
  } catch {
    // Trace posting must never break a turn.
  }
}

function defaultAfterPaint(callback: () => void) {
  if (typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") {
    callback();
    return;
  }
  // rAF runs before the paint; the nested macrotask lands just after it.
  window.requestAnimationFrame(() => setTimeout(callback, 0));
}

export function createCompanionTurnTiming(options: CompanionTurnTimingOptions = {}) {
  const post = options.post ?? postCompanionTurnTiming;
  const now = options.now ?? (() => Date.now());
  const afterPaint = options.afterPaint ?? defaultAfterPaint;
  const maxTurns = Math.max(1, options.maxTurns ?? 50);
  const recorded = new Map<string, Set<CompanionTurnTimingEvent>>();

  function claim(turnId: string, event: CompanionTurnTimingEvent) {
    if (!turnId) return false;
    let events = recorded.get(turnId);
    if (!events) {
      events = new Set();
      recorded.set(turnId, events);
      while (recorded.size > maxTurns) {
        const oldest = recorded.keys().next().value;
        if (oldest === undefined) break;
        recorded.delete(oldest);
      }
    }
    if (events.has(event)) return false;
    events.add(event);
    return true;
  }

  return {
    /** `sentAt` is captured at Send-handler entry, before the turn id existed. */
    send(turnId: string, sentAt: number, detail: Record<string, unknown> = {}) {
      if (!claim(turnId, "companion_send")) return;
      post({ event: "companion_send", turn_id: turnId, detail: { ...detail, at: sentAt } });
    },
    firstText(turnId: string) {
      if (!claim(turnId, "companion_first_text_render")) return;
      afterPaint(() => post({ event: "companion_first_text_render", turn_id: turnId, detail: { at: now() } }));
    },
    done(turnId: string, status: string) {
      if (!claim(turnId, "companion_done_render")) return;
      afterPaint(() => post({ event: "companion_done_render", turn_id: turnId, detail: { at: now(), status } }));
    },
  };
}

export type CompanionTurnTiming = ReturnType<typeof createCompanionTurnTiming>;
