/**
 * File-backed bridge for sandboxed Smart Notes companions.
 *
 * The editor sandbox can Read/Write files in the application workspace but
 * cannot issue HTTP POST requests.  A request written under the bridge
 * directory is forwarded by the local server to the existing vault endpoint,
 * so snapshots, projection, and reload side effects stay server-owned.
 *
 * SN-203/SN-271: the same sandboxed transport also carries App authoring,
 * query, and `app_send` tools. This bridge is the tool INVOCATION transport;
 * all App validation, persistence, and side effects remain owned by
 * POST /api/agent/vault. app_send's own ephemeral socket delivery to the
 * running iframe is a separate layer and never touches log/app data.
 */

const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");

// SN-258 project-workspace operations. The server dispatcher routes these to
// capability-authenticated /api/workspace/* endpoints, never vault tools. A
// Deep Work bridge is bound to exactly this set plus one capability.
const WORKSPACE_TOOLS = new Set([
  "workspace_source_list",
  "workspace_source_read",
  "workspace_source_create",
  "workspace_source_edit",
  "workspace_source_delete",
  "workspace_source_move",
  "workspace_annotations_get",
  "workspace_annotations_put",
  // SN-359 capability-scoped notebook cell tools (/api/workspace/notebook).
  "workspace_notebook_context",
  "workspace_cell_create",
  "workspace_cell_edit",
  "workspace_cell_reorder",
  "workspace_cell_delete",
  // SN-432 navigation only: scroll the owner's open Deep Work Lab to a cell.
  "workspace_cell_reveal",
  // The sole Deep Work execute tool; still capability-bound to /api/workspace.
  "jupyter_cell_run",
  // SN-409 capability-bound Git (/api/workspace/git). Fixed operations only;
  // there is no free-form command or argv tool.
  "workspace_git_status",
  "workspace_git_diff",
  "workspace_git_log",
  "workspace_git_stage",
  "workspace_git_unstage",
  "workspace_git_commit",
  "workspace_git_fetch",
  "workspace_git_pull",
  "workspace_git_push",
]);

// SN-404: page tools a page-bound Deep Work bridge also accepts, but only for
// its server-verified host page and the pages nested under it.
const DEEP_WORK_HOST_PAGE_TOOLS = new Set([
  "page_get",
  "page_image_read",
  "page_children",
  "page_create",
  "page_write",
  "page_edit",
]);
const HOST_PAGE_MAX_DEPTH = 16;

function canonicalPagePath(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim().replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
  if (!trimmed || trimmed.split("/").some((segment) => segment === ".." || segment === ".")) return "";
  return /\.[A-Za-z0-9]+$/.test(trimmed) ? trimmed : `${trimmed}.html`;
}

/**
 * SN-404: build the authorizer + tool invoker for one Deep Work capability.
 * workspace_* tools must carry the capability. When the capability has a
 * verified host page, page_get/page_children/page_write/page_edit may target that page or a
 * descendant (walked via page_parent), and page_create must name such a page
 * as parentPath. The capability arg is stripped before vault forwarding.
 */
function createDeepWorkBridgeScope({ capability, hostPagePath, invokeTool }) {
  const host = canonicalPagePath(hostPagePath || "");
  const allowedTools = new Set(WORKSPACE_TOOLS);
  if (host) for (const tool of DEEP_WORK_HOST_PAGE_TOOLS) allowedTools.add(tool);

  async function withinHost(pagePath) {
    let current = canonicalPagePath(pagePath);
    for (let depth = 0; current && depth <= HOST_PAGE_MAX_DEPTH; depth += 1) {
      if (current.toLowerCase() === host.toLowerCase()) return true;
      const parent = await invokeTool("page_parent", { path: current }).catch(() => null);
      const data = parent?.result?.data || parent?.data || {};
      current = canonicalPagePath(data.parentPage?.path || data.parentId || "");
    }
    return false;
  }

  async function authorizeTool(tool, args) {
    if (args.workspace !== capability) return false;
    if (WORKSPACE_TOOLS.has(tool)) return true;
    if (!host || !DEEP_WORK_HOST_PAGE_TOOLS.has(tool)) return false;
    if (tool === "page_create") {
      if (args.noteType !== undefined && args.noteType !== "text") return false;
      return withinHost(args.parentPath || args.parentId || "");
    }
    return withinHost(args.path || "");
  }

  async function invokeScopedTool(tool, args) {
    if (!DEEP_WORK_HOST_PAGE_TOOLS.has(tool)) return invokeTool(tool, args);
    const { workspace: _workspace, sectionPath: _sectionPath, ...rest } = args;
    return invokeTool(tool, rest);
  }

  return { allowedTools, authorizeTool, invokeTool: invokeScopedTool };
}

const WORKSPACE_CELL_OPERATIONS = new Map([
  ["workspace_cell_create", "cell_create"],
  ["workspace_cell_edit", "cell_edit"],
  ["workspace_cell_reorder", "cell_reorder"],
  ["workspace_cell_delete", "cell_delete"],
  ["workspace_cell_reveal", "cell_reveal"],
]);

/**
 * Map one workspace_* tool call onto its capability-authenticated
 * /api/workspace/* HTTP request. Returns null for non-workspace tools.
 */
function workspaceToolRequest(tool, args, baseUrl) {
  const input = args && typeof args === "object" ? args : {};
  if (tool === "workspace_source_list" || tool === "workspace_source_read" || tool === "workspace_annotations_get") {
    const route = tool === "workspace_annotations_get" ? "annotations" : "source";
    const query = new URLSearchParams({ workspace: String(input.workspace || "") });
    if (tool === "workspace_source_list") {
      query.set("operation", "list");
      if (input.maxCount !== undefined) query.set("maxCount", String(input.maxCount));
    } else {
      query.set("path", String(input.path || ""));
      if (tool === "workspace_source_read" && input.maxBytes !== undefined) {
        query.set("maxBytes", String(input.maxBytes));
      }
    }
    return { endpoint: `${baseUrl}/api/workspace/${route}?${query}`, method: "GET", body: undefined };
  }
  if (tool === "workspace_source_create" || tool === "workspace_source_edit" || tool === "workspace_annotations_put") {
    return {
      endpoint: `${baseUrl}/api/workspace/${tool === "workspace_annotations_put" ? "annotations" : "source"}`,
      method: tool === "workspace_source_create" ? "POST" : "PUT",
      body: input,
    };
  }
  if (tool === "workspace_source_delete") {
    return { endpoint: `${baseUrl}/api/workspace/source`, method: "DELETE", body: input };
  }
  if (tool === "workspace_source_move") {
    return { endpoint: `${baseUrl}/api/workspace/source`, method: "PATCH", body: input };
  }
  if (tool === "workspace_notebook_context") {
    const query = new URLSearchParams({
      workspace: String(input.workspace || ""),
      path: String(input.path || ""),
    });
    for (const key of ["index", "cellId", "startIndex"]) {
      if (input[key] !== undefined && input[key] !== null) query.set(key, String(input[key]));
    }
    return { endpoint: `${baseUrl}/api/workspace/notebook?${query}`, method: "GET", body: undefined };
  }
  if (WORKSPACE_CELL_OPERATIONS.has(tool)) {
    return {
      endpoint: `${baseUrl}/api/workspace/notebook`,
      method: "POST",
      body: { ...input, operation: WORKSPACE_CELL_OPERATIONS.get(tool) },
    };
  }
  if (tool.startsWith("workspace_git_") && WORKSPACE_TOOLS.has(tool)) {
    const { operation: _ignored, ...rest } = input;
    return {
      endpoint: `${baseUrl}/api/workspace/git`,
      method: "POST",
      body: { ...rest, operation: tool.slice("workspace_git_".length) },
    };
  }
  if (tool === "jupyter_cell_run" && input.workspace) {
    return {
      endpoint: `${baseUrl}/api/workspace/notebook`,
      method: "POST",
      body: { ...input, operation: "cell_run" },
    };
  }
  return null;
}

const ALLOWED_TOOLS = new Set([
  "recipe_list", "recipe_run", "recipe_mark", "notebook_instructions_set",
  "page_get",
  "page_image_read",
  "page_children",
  "page_write",
  // Targeted multi-patch for large App/design HTML (and text pages). Same
  // POST /api/agent/vault path as page_write; without this, shell-less
  // companions are forced into full-source rewrites.
  "page_edit",
  // SN-222 shell-less page creation. Forwards to POST /api/agent/vault on the
  // same request/response path as page_write, so server-owned validation, the
  // create confirmation (path / resolvedDiskPath / vaultRelativePath), and the
  // vault-tree side effect all stay on the server.
  "page_create",
  "log_form_get",
  "log_form_put",
  "log_query",
  "log_form_render",
  "log_form_asset_put",
  // SN-271 shell-less App discovery, authoring, and bounded table reads. These
  // use the same POST /api/agent/vault path as page_write; the bridge adds no
  // App-frame network grants or table authority of its own.
  "app_inventory_list",
  "app_inventory_get",
  "app_template_list",
  "app_template_get",
  "app_query",
  "job_inbox_query", "job_inbox_update",
  "app_create_from_template",
  "app_update",
  // SN-203 companion→app delivery tool (see note above).
  "app_send",
  // SN-432 view reveal (navigation only) over the same socket channel.
  "page_reveal",
  // SN-209 bounded Spreadsheet cell tools (POST /api/agent/vault). The editor
  // sandbox can only reach these write-capable vault tools through this bridge.
  "spreadsheet_list_sheets",
  "spreadsheet_read_range",
  "spreadsheet_write_cells",
  "spreadsheet_summarize",
  // SN-217 focused Jupyter reads/edits. These remain bounded to the canonical
  // notebook.ipynb and preserve the server-owned reload event path.
  "jupyter_notebook_context",
  "jupyter_cell_edit",
  // SN-376 short-await execution on the page's live kernel (blocks <=60s).
  "jupyter_cell_run",
  // SN-387 module files in the page's own .jupyter folder (revision-safe).
  "jupyter_file_read",
  "jupyter_file_write",
  // SN-370 sidebar images. The download/validation runs on the server, so a
  // network-less sandbox can still show a web or generated image inline.
  "companion_image_put",
  // SN-282 Bibliography paper tools. The PDF download runs on the server, so a
  // network-less sandbox can still attach a paper PDF through this bridge.
  "paper_list",
  "paper_create",
  "paper_create_from_pdf",
  "paper_reference_add",
  "paper_remove",
  "paper_attach_pdf",
  ...WORKSPACE_TOOLS,
]);
const MAX_REQUEST_BYTES = 24 * 1024 * 1024;

function responsePathFor(requestsDir, responsesDir, requestPath) {
  const relative = path.relative(requestsDir, requestPath);
  const parsed = path.parse(relative);
  return path.join(responsesDir, parsed.dir, `${parsed.name}.json`);
}

async function writeJsonAtomically(filePath, value) {
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fsp.writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  await fsp.rename(temporary, filePath);
}

function errorResponse(requestPath, code, error) {
  return {
    requestPath,
    ok: false,
    code,
    error,
    completedAt: new Date().toISOString(),
  };
}

async function processBridgeRequest({
  requestPath,
  requestsDir,
  responsesDir,
  invokeTool,
  allowedTools = ALLOWED_TOOLS,
  authorizeTool,
}) {
  const responsePath = responsePathFor(requestsDir, responsesDir, requestPath);
  try {
    const stat = await fsp.stat(requestPath);
    if (stat.size > MAX_REQUEST_BYTES) {
      const response = errorResponse(requestPath, "REQUEST_TOO_LARGE", `Request exceeds ${MAX_REQUEST_BYTES} bytes.`);
      await writeJsonAtomically(responsePath, response);
      return response;
    }

    const raw = await fsp.readFile(requestPath, "utf8");
    const request = JSON.parse(raw);
    const tool = typeof request?.tool === "string" ? request.tool.trim() : "";
    const args = request?.args;
    if (!allowedTools.has(tool)) {
      const response = errorResponse(requestPath, "TOOL_NOT_ALLOWED", "Only allowlisted companion vault bridge tools are allowed.");
      await writeJsonAtomically(responsePath, response);
      return response;
    }
    if (!args || typeof args !== "object" || Array.isArray(args)) {
      const response = errorResponse(requestPath, "INVALID_INPUT", '"args" must be an object.');
      await writeJsonAtomically(responsePath, response);
      return response;
    }
    if (authorizeTool && !(await authorizeTool(tool, args))) {
      const response = errorResponse(
        requestPath,
        "WORKSPACE_CAPABILITY_MISMATCH",
        "This Deep Work bridge accepts only its bound workspace capability and, for a page-bound folder, its host page and that page's children."
      );
      await writeJsonAtomically(responsePath, response);
      return response;
    }

    const result = await invokeTool(tool, args);
    const response = {
      requestPath,
      ok: result.ok === true,
      status: result.status,
      tool,
      result,
      completedAt: new Date().toISOString(),
    };
    await writeJsonAtomically(responsePath, response);
    return response;
  } catch (error) {
    const response = errorResponse(
      requestPath,
      "BRIDGE_FAILED",
      error instanceof Error ? error.message : String(error)
    );
    await writeJsonAtomically(responsePath, response);
    return response;
  }
}

async function ensureBridgeFiles(rootDir, allowedTools = ALLOWED_TOOLS) {
  const requestsDir = path.join(rootDir, "requests");
  const responsesDir = path.join(rootDir, "responses");
  await Promise.all([fsp.mkdir(requestsDir, { recursive: true }), fsp.mkdir(responsesDir, { recursive: true })]);
  await fsp.writeFile(
    path.join(rootDir, "README.md"),
    "# Smart Notes companion vault bridge\n\n"
      + "Write one JSON request to `requests/<unique-id>.json`, then read `responses/<unique-id>.json`. "
      + `Allowed tools: ${[...allowedTools].sort().join(", ")}. `
      + "The local server performs the actual managed API operation so validation, atomic persistence, and reload side effects remain intact.\n",
    "utf8"
  );
  return { requestsDir, responsesDir };
}

function startCompanionLogFormBridge({
  rootDir,
  invokeTool,
  logger = console,
  allowedTools = ALLOWED_TOOLS,
  authorizeTool,
}) {
  const pending = new Set();
  let watcher = null;
  let closed = false;
  let directories = null;

  const schedule = (fileName) => {
    if (closed || !directories || typeof fileName !== "string" || !fileName.endsWith(".json")) return;
    const requestPath = path.resolve(directories.requestsDir, fileName);
    if (!requestPath.startsWith(`${directories.requestsDir}${path.sep}`)) return;
    if (pending.has(requestPath)) return;
    // SN-409: providers sometimes reuse a request id in a later turn. A
    // response is current only if it is newer than its request; otherwise it
    // answers an earlier request with the same id. Drop it immediately so the
    // companion never reads a stale result (e.g. an old commit "success"),
    // then process the rewritten request.
    const responsePath = responsePathFor(directories.requestsDir, directories.responsesDir, requestPath);
    let requestStat;
    try {
      requestStat = fs.statSync(requestPath);
    } catch {
      return;
    }
    let responseStat = null;
    try {
      responseStat = fs.statSync(responsePath);
    } catch {
      // No prior response: process this new request.
    }
    if (responseStat && responseStat.mtimeMs >= requestStat.mtimeMs) return;
    if (responseStat) {
      try {
        fs.unlinkSync(responsePath);
      } catch {
        // processBridgeRequest overwrites it atomically anyway.
      }
    }
    pending.add(requestPath);
    setTimeout(async () => {
      try {
        await processBridgeRequest({
          requestPath,
          ...directories,
          invokeTool,
          allowedTools,
          authorizeTool,
        });
      } catch (error) {
        logger.warn?.("[smart-notes] companion vault bridge request failed:", error);
      } finally {
        pending.delete(requestPath);
      }
    }, 40);
  };

  const ready = ensureBridgeFiles(rootDir, allowedTools).then((nextDirectories) => {
    directories = nextDirectories;
    watcher = fs.watch(directories.requestsDir, { persistent: false }, (_event, fileName) => schedule(fileName));
    return { rootDir, ...directories };
  });

  return {
    ready,
    close() {
      closed = true;
      watcher?.close();
    },
  };
}

module.exports = {
  ALLOWED_TOOLS,
  WORKSPACE_TOOLS,
  DEEP_WORK_HOST_PAGE_TOOLS,
  createDeepWorkBridgeScope,
  workspaceToolRequest,
  MAX_REQUEST_BYTES,
  responsePathFor,
  processBridgeRequest,
  startCompanionLogFormBridge,
};
