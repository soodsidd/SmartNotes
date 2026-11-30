/**
 * SN-203 companion→app socket coordinator.
 *
 * `app_send` (server-side vault tool) needs to reach a mini-app running inside a
 * browser iframe. The only server→browser path is socket.io, so this coordinator
 * broadcasts a `companion_app_deliver` request to every connected client and
 * collects `companion_app_deliver_ack` replies within a short window. A client
 * acks only when it currently has a LIVE instance of the target app on the
 * matching page, which is how delivery distinguishes a running instance
 * (cross-page, any open tab) from "app not running".
 *
 * Delivery is ephemeral by construction: nothing is queued and nothing is
 * replayed. If no client acks in the window, the result is delivered:false.
 */

const DEFAULT_DELIVER_TIMEOUT_MS = 1500;
/** SN-432: a reveal may open a page and wait for a JupyterLab frame to launch. */
const DEFAULT_REVEAL_TIMEOUT_MS = 20000;
const MAX_REVEAL_TIMEOUT_MS = 60000;

function createCompanionAppChannel({ io, timeoutMs = DEFAULT_DELIVER_TIMEOUT_MS } = {}) {
  const pending = new Map();
  let counter = 0;

  function deliver({ path, message, timeoutMs: overrideTimeout } = {}) {
    if (!io || typeof io.emit !== "function") {
      return Promise.resolve({ delivered: false, instances: 0, reason: "channel-unavailable" });
    }
    const deliveryId = `d_${Date.now().toString(36)}_${(++counter).toString(36)}`;
    return new Promise((resolve) => {
      const entry = { acks: new Set(), timer: null, resolve };
      const settle = () => {
        if (!pending.has(deliveryId)) return;
        pending.delete(deliveryId);
        if (entry.timer) clearTimeout(entry.timer);
        const instances = entry.acks.size;
        resolve({ delivered: instances > 0, instances });
      };
      entry.settle = settle;
      pending.set(deliveryId, entry);
      entry.timer = setTimeout(settle, Math.max(1, overrideTimeout || timeoutMs));
      if (typeof entry.timer?.unref === "function") entry.timer.unref();
      io.emit("companion_app_deliver", { deliveryId, path, message });
    });
  }

  function ack(deliveryId, clientId) {
    if (typeof deliveryId !== "string") return;
    const entry = pending.get(deliveryId);
    if (!entry) return;
    entry.acks.add(clientId || `anon_${entry.acks.size}`);
    // The broadcast already reached every connected client. The tool only needs
    // to know whether at least one live target accepted it, so do not hold the
    // companion turn open for the rest of the timeout window after the first ack.
    entry.settle();
  }

  // SN-432: Companion view reveal. Same broadcast transport as app_send, but
  // each client answers with an outcome instead of a bare ack. A hidden tab
  // answers { declined: true }; a visible window without the requested Deep
  // Work Lab answers { declined: true, reason: "WORKSPACE_NOT_OPEN" }. The
  // first real outcome (success or error) settles the request; once every
  // connected window has declined it settles early. Navigation only.
  const reveals = new Map();

  function connectedClientCount() {
    try {
      const size = io.sockets && io.sockets.sockets && io.sockets.sockets.size;
      return Number.isInteger(size) ? size : null;
    } catch {
      return null;
    }
  }

  function declinedResult(entry) {
    return entry.workspaceNotOpen > 0
      ? { ok: false, code: "WORKSPACE_NOT_OPEN", error: "No visible Smart Notes window has this Deep Work folder open in JupyterLab, so nothing was scrolled. Ask the owner to open it." }
      : { ok: false, code: "NO_VISIBLE_VIEW", error: "No Smart Notes window is visible, so nothing was scrolled. Ask the owner to bring Smart Notes to the front." };
  }

  function reveal({ path, target, timeoutMs: overrideTimeout, workspaceRoot } = {}) {
    if (!io || typeof io.emit !== "function") {
      return Promise.resolve({ ok: false, code: "CHANNEL_UNAVAILABLE", error: "The Companion view channel is not available on this server." });
    }
    const expected = connectedClientCount();
    if (expected === 0) return Promise.resolve(declinedResult({ workspaceNotOpen: 0 }));
    const requestId = `r_${Date.now().toString(36)}_${(++counter).toString(36)}`;
    const windowMs = Math.min(MAX_REVEAL_TIMEOUT_MS, Math.max(1, overrideTimeout || DEFAULT_REVEAL_TIMEOUT_MS));
    return new Promise((resolve) => {
      const entry = { declines: new Set(), workspaceNotOpen: 0, expected, timer: null };
      entry.settle = (result) => {
        if (!reveals.has(requestId)) return;
        reveals.delete(requestId);
        if (entry.timer) clearTimeout(entry.timer);
        resolve(result);
      };
      reveals.set(requestId, entry);
      entry.timer = setTimeout(() => entry.settle(expected === null && entry.declines.size > 0
        ? declinedResult(entry)
        : { ok: false, code: "REVEAL_TIMEOUT", error: `No Smart Notes window finished the reveal within ${Math.round(windowMs / 1000)}s.` }), windowMs);
      if (typeof entry.timer?.unref === "function") entry.timer.unref();
      // The client gets a slightly shorter budget so its own timeout (with the
      // phase it was waiting on) wins over the generic server timeout.
      io.emit("companion_reveal", {
        requestId,
        path,
        target,
        ...(typeof workspaceRoot === "string" && workspaceRoot ? { workspaceRoot } : {}),
        timeoutMs: Math.max(1, windowMs - 1000),
      });
    });
  }

  function revealResult(payload, socketId) {
    if (!payload || typeof payload.requestId !== "string") return;
    const entry = reveals.get(payload.requestId);
    if (!entry) return;
    if (payload.declined === true) {
      const id = socketId ?? Symbol();
      if (entry.declines.has(id)) return;
      entry.declines.add(id);
      if (payload.reason === "WORKSPACE_NOT_OPEN") entry.workspaceNotOpen += 1;
      if (entry.expected && entry.declines.size >= entry.expected) entry.settle(declinedResult(entry));
      return;
    }
    const result = payload.result && typeof payload.result === "object" ? payload.result : null;
    if (!result || typeof result.ok !== "boolean") return;
    entry.settle(result);
  }

  /** Register the ack handler on a freshly connected socket. */
  function attach(socket) {
    if (!socket || typeof socket.on !== "function") return;
    socket.on("companion_app_deliver_ack", (payload) => {
      if (payload && typeof payload.deliveryId === "string") {
        ack(payload.deliveryId, socket.id);
      }
    });
    socket.on("companion_reveal_result", (payload) => revealResult(payload, socket.id));
  }

  return { deliver, ack, attach, reveal, revealResult };
}

module.exports = { createCompanionAppChannel, DEFAULT_DELIVER_TIMEOUT_MS, DEFAULT_REVEAL_TIMEOUT_MS, MAX_REVEAL_TIMEOUT_MS };
