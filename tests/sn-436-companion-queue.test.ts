import { CompanionMessageQueues, COMPANION_QUEUE_LIMIT, type CompanionQueuedMessage } from "@/lib/companion-message-queue";

const item = (threadKey: string, id: string, source: string): CompanionQueuedMessage => ({
  threadKey, id, source, text: `Question ${id}`, mode: "Fast",
});

it("shares a three-message cap across sidebar, PDF, Jupyter and editor on one thread", () => {
  const queues = new CompanionMessageQueues<CompanionQueuedMessage>();
  const thread = "Experiments::section";
  queues.start(thread, "active");
  expect(queues.enqueue(item(thread, "1", "Sidebar"))).toBe(true);
  expect(queues.enqueue(item(thread, "2", "PDF · page 4"))).toBe(true);
  expect(queues.enqueue(item(thread, "3", "Jupyter · cell 6"))).toBe(true);
  expect(queues.get(thread).waiting).toHaveLength(COMPANION_QUEUE_LIMIT);
  expect(queues.enqueue(item(thread, "4", "Editor · selection"))).toBe(false);
  expect(queues.enqueue(item("Other::whole", "4", "Editor · selection"))).toBe(true);
  expect(queues.remove(thread, "2")?.source).toBe("PDF · page 4");
  expect(queues.enqueue(item(thread, "4", "Editor · selection"))).toBe(true);
  expect(queues.get(thread).waiting.map(message => message.source)).toEqual([
    "Sidebar", "Jupyter · cell 6", "Editor · selection",
  ]);
});

it("dispatches once in FIFO order, pauses on Stop, and resumes without losing captured request data", async () => {
  const queues = new CompanionMessageQueues<CompanionQueuedMessage & { capturedCell: number; attachment: string }>();
  const thread = "Experiments::section";
  const sent: string[] = [];
  const send = async (request: CompanionQueuedMessage & { capturedCell: number; attachment: string }) => {
    sent.push(`${request.id}:${request.capturedCell}:${request.attachment}`);
    queues.start(thread, request.id);
    return true;
  };
  queues.start(thread, "active");
  queues.enqueue({ ...item(thread, "first", "PDF"), capturedCell: 4, attachment: "file-a" });
  queues.enqueue({ ...item(thread, "second", "Jupyter"), capturedCell: 6, attachment: "file-b" });
  expect(await queues.dispatch(thread, send)).toBe(false);
  expect(queues.terminal("active", true)).toBe(thread);
  expect(await queues.dispatch(thread, send)).toBe(true);
  expect(await queues.dispatch(thread, send)).toBe(false);
  queues.stop(thread);
  expect(await queues.dispatch(thread, send)).toBe(false);
  queues.resume(thread);
  expect(await queues.dispatch(thread, send)).toBe(true);
  expect(sent).toEqual(["first:4:file-a", "second:6:file-b"]);
  expect(queues.get(thread).waiting).toHaveLength(0);
});

it("retains the head and pauses after a failed dispatch, then retries it once", async () => {
  const queues = new CompanionMessageQueues<CompanionQueuedMessage>();
  const thread = "Experiments::section";
  queues.enqueue(item(thread, "first", "Sidebar"));
  queues.enqueue(item(thread, "second", "PDF"));
  const attempts: string[] = [];
  const failed = await queues.dispatch(thread, async request => { attempts.push(request.id); return false; });
  expect(failed).toBe(false);
  expect(queues.get(thread)).toMatchObject({ paused: true, error: expect.any(String) });
  expect(queues.get(thread).waiting.map(request => request.id)).toEqual(["first", "second"]);
  queues.resume(thread);
  expect(await queues.dispatch(thread, async request => { attempts.push(request.id); queues.start(thread, request.id); return true; })).toBe(true);
  expect(attempts).toEqual(["first", "first"]);
  expect(queues.get(thread).waiting.map(request => request.id)).toEqual(["second"]);
});
