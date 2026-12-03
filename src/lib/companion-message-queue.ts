export const COMPANION_QUEUE_LIMIT = 3;

export interface CompanionQueuedMessage {
  id: string;
  threadKey: string;
  text: string;
  source: string;
  mode: string;
}

export interface CompanionQueueState<T extends CompanionQueuedMessage> {
  waiting: T[];
  paused: boolean;
  error: string | null;
  dispatching: boolean;
  activeTurnId: string | null;
}

/** One browser shell owns these queues; every submission uses its resolved thread key. */
export class CompanionMessageQueues<T extends CompanionQueuedMessage> {
  private threads = new Map<string, CompanionQueueState<T>>();

  get(threadKey: string): CompanionQueueState<T> {
    let state = this.threads.get(threadKey);
    if (!state) {
      state = { waiting: [], paused: false, error: null, dispatching: false, activeTurnId: null };
      this.threads.set(threadKey, state);
    }
    return state;
  }

  activeTurnIds(): string[] {
    return [...this.threads.values()].map(state => state.activeTurnId).filter((id): id is string => Boolean(id));
  }

  enqueue(item: T): boolean {
    const state = this.get(item.threadKey);
    if (state.waiting.length >= COMPANION_QUEUE_LIMIT) return false;
    state.waiting.push(item);
    return true;
  }

  remove(threadKey: string, id: string): T | null {
    const state = this.get(threadKey);
    const index = state.waiting.findIndex(item => item.id === id);
    return index < 0 ? null : state.waiting.splice(index, 1)[0];
  }

  start(threadKey: string, turnId: string): void {
    const state = this.get(threadKey);
    state.activeTurnId = turnId;
    state.error = null;
  }

  stop(threadKey: string): void {
    const state = this.get(threadKey);
    state.activeTurnId = null;
    state.paused = true;
  }

  terminal(turnId: string, successful: boolean): string | null {
    for (const [key, state] of this.threads) {
      if (state.activeTurnId !== turnId) continue;
      state.activeTurnId = null;
      if (!successful) {
        state.paused = true;
        state.error = "The response did not finish. Resume the queue when ready.";
      }
      return key;
    }
    return null;
  }

  resume(threadKey: string): void {
    const state = this.get(threadKey);
    state.paused = false;
    state.error = null;
  }

  fail(threadKey: string, error: string): void {
    const state = this.get(threadKey);
    state.paused = true;
    state.error = error;
  }

  /** Keep the head until the server accepts it; a failed attempt can be retried. */
  async dispatch(threadKey: string, send: (item: T) => Promise<boolean>): Promise<boolean> {
    const state = this.get(threadKey);
    if (state.paused || state.activeTurnId || state.dispatching || !state.waiting.length) return false;
    state.dispatching = true;
    const item = state.waiting[0];
    try {
      if (!await send(item)) throw new Error(state.error ?? "Could not send the next queued message.");
      state.waiting.shift();
      state.error = null;
      return true;
    } catch (error) {
      state.paused = true;
      state.error = error instanceof Error ? error.message : "Could not send the next queued message.";
      return false;
    } finally {
      state.dispatching = false;
    }
  }
}
