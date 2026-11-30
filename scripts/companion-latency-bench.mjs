#!/usr/bin/env node
/**
 * SN-429: Companion turn latency benchmark.
 *
 * Drives REAL Companion turns (default provider/model from the owner's
 * Companion settings — normally Codex) through the real panel in Chromium and
 * reports p50/p90 for:
 *
 *   send_to_first_model_output  Send click → first model-originated chat_event
 *                               (token / thinking / tool_call / tool_result /
 *                               command). Status events do NOT count.
 *   send_to_first_reply_text    Send click → first reply text rendered in the panel.
 *   send_to_done                Send click → turn rendered as finished
 *                               (Stop button replaced by Send).
 *
 * plus server-side breakdown (turn created, provider spawned, last output →
 * done gap, provider exit vs done).
 *
 * Timing sources, in order of preference:
 *   - client_trace records the app writes to chat-trace.jsonl
 *     (companion_send / companion_first_text_render / companion_done_render),
 *     joined to the server turn by turn_id (SN-429 AC4);
 *   - otherwise the benchmark's own in-page observer (used for baselines taken
 *     before the app recorded browser timing). Both are always captured and the
 *     report shows which one fed each number.
 *
 * SN-430: the long-page-resume scenario keeps ONE page open and sends a seed
 * turn (counted as warmup) followed by --runs follow-ups on the same thread, so
 * the provider resumes its session. Every sample also records the prompt size
 * the server handed the provider (turn_run_start.prompt_chars) and, when the
 * app reports it, whether the page went in full or as a reference.
 *
 * Isolation: a throwaway vault, state dir and CLI_CHAT_RUNTIME_DIR under the OS
 * temp dir; only the Companion *settings* files are copied (read-only) from the
 * owner's runtime dir so the model/effort/system prompt match real use. The
 * server runs from THIS checkout on a free non-production port and is killed at
 * the end. The production vault/runtime are never touched.
 *
 * Usage:
 *   node scripts/companion-latency-bench.mjs [--runs=5] [--warmup=1]
 *        [--label=baseline] [--out=evidence/SN-429] [--headed]
 *        [--scenarios=long-page,short-page,long-page-resume]
 *        [--source-runtime-dir=~/.cli-chat/dev-workspace/smart-notes]
 *        [--url=http://localhost:PORT --runtime-dir=<dir> --vault=<dir>]  (reuse a running server)
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv) {
  const out = {};
  for (const arg of argv) {
    const m = /^--([^=]+)(?:=(.*))?$/.exec(arg);
    if (m) out[m[1]] = m[2] === undefined ? true : m[2];
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const RUNS = Math.max(1, Number(args.runs || 5));
const WARMUP = Math.max(0, Number(args.warmup ?? 1));
const LABEL = String(args.label || "run");
const OUT_DIR = path.resolve(ROOT, String(args.out || path.join("evidence", "SN-429")));
const TURN_TIMEOUT_MS = Number(args["turn-timeout"] || 240_000);
const SOURCE_RUNTIME_DIR = path.resolve(
  String(args["source-runtime-dir"] || path.join(os.homedir(), ".cli-chat", "dev-workspace", "smart-notes"))
);
const PROMPT = String(args.prompt || "In two sentences, what is this page about?");
const FOLLOWUP_PROMPT = String(args["followup-prompt"] || "Name one more practical detail from this page in one sentence.");
const SCENARIO_FILTER = args.scenarios ? new Set(String(args.scenarios).split(",").map((x) => x.trim()).filter(Boolean)) : null;
const MODEL_EVENT_TYPES = new Set(["token", "thinking", "tool_call", "tool_result", "command"]);
const CLIENT_EVENTS = {
  send: "companion_send",
  firstText: "companion_first_text_render",
  done: "companion_done_render",
};

// ── Fixtures ────────────────────────────────────────────────────────────────
const NOTEBOOK = "Latency Bench";
const SECTION = "Pages";
const TOPICS = [
  "soil moisture sensing", "drip irrigation scheduling", "greenhouse ventilation",
  "nutrient film technique", "seedling hardening", "integrated pest management",
  "compost thermophilic phase", "cover crop rotation", "rainwater harvesting",
  "frost protection", "pollinator habitat", "harvest logistics",
];

function longPageHtml(targetChars = 20_000) {
  const parts = ["<h1>Small-farm operations handbook</h1>"];
  let i = 0;
  let chars = 0;
  while (chars < targetChars) {
    const topic = TOPICS[i % TOPICS.length];
    const para =
      `<h2>${i + 1}. ${topic[0].toUpperCase()}${topic.slice(1)}</h2>` +
      `<p>Section ${i + 1} covers ${topic}. The working rule is to measure first, change one variable at a time, ` +
      `and keep a dated log so that seasonal effects can be separated from the intervention itself. ` +
      `Field notes from the last three seasons show that ${topic} decisions made from a single reading were ` +
      `reversed about a third of the time, while decisions made from a weekly trend held up. Budget roughly ` +
      `${(i % 5) + 2} hours per week during peak season and record labour, inputs and outcome together.</p>`;
    parts.push(para);
    chars += para.replace(/<[^>]+>/g, "").length;
    i += 1;
  }
  return parts.join("\n");
}

const SHORT_PAGE_HTML =
  "<p>Grocery run Saturday: oat milk, two lemons, basil, coffee beans (medium roast), dish soap.</p>";

function pageFile(title, html) {
  const now = new Date().toISOString();
  return `---\ntitle: ${title}\ncreated: ${now}\nupdated: ${now}\n---\n${html}\n`;
}

// ── Helpers ─────────────────────────────────────────────────────────────────
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function waitForHttp(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Server did not respond at ${url} within ${timeoutMs}ms`);
}

function killTree(pid) {
  if (!pid) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  } else {
    try { process.kill(-pid, "SIGKILL"); } catch { try { process.kill(pid, "SIGKILL"); } catch {} }
  }
}

function percentile(values, p) {
  const xs = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!xs.length) return null;
  // Nearest-rank (inclusive) so p90 of a small sample is an actual observation.
  const rank = Math.ceil((p / 100) * xs.length);
  return xs[Math.min(xs.length, Math.max(1, rank)) - 1];
}

function toMs(ts) {
  if (typeof ts === "number") return ts;
  const n = Date.parse(ts);
  return Number.isFinite(n) ? n : null;
}

function readTrace(runtimeDir) {
  const file = path.join(runtimeDir, "chat-trace.jsonl");
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map((line) => {
    try { return JSON.parse(line); } catch { return null; }
  }).filter(Boolean);
}

function copySettings(fromDir, toDir) {
  fs.mkdirSync(toDir, { recursive: true });
  const copied = [];
  for (const name of ["chat-settings.json", "agent-settings.json", "provider-catalog.json"]) {
    const src = path.join(fromDir, name);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(toDir, name));
      copied.push(name);
    }
  }
  return copied;
}

// ── In-page observer (baseline-capable; independent of app instrumentation) ─
const OBSERVER_SCRIPT = () => {
  const w = window;
  w.__snBench = { sendAt: null, firstTextAt: null, doneAt: null, statusAt: null, statusText: null };
  w.__snBenchArm = () => {
    const state = { sendAt: null, firstTextAt: null, doneAt: null, statusAt: null, statusText: null, sawStop: false };
    w.__snBench = state;
    const send = document.querySelector('[data-testid="ai-send-btn"]');
    if (send) send.addEventListener("click", () => { state.sendAt = Date.now(); }, { capture: true, once: true });
    const check = () => {
      if (state.sendAt === null) return;
      const transcript = document.querySelector('[data-testid="ai-transcript"]');
      if (transcript && state.firstTextAt === null) {
        for (const node of transcript.querySelectorAll(".chat-prose")) {
          const text = (node.textContent || "").replace(/[…▍]/g, "").trim();
          if (text) { state.firstTextAt = Date.now(); break; }
        }
      }
      if (transcript && state.statusAt === null) {
        const status = transcript.querySelector('[data-testid="ai-turn-status"]');
        if (status && (status.textContent || "").trim()) {
          state.statusAt = Date.now();
          state.statusText = (status.textContent || "").trim();
        }
      }
      const stop = document.querySelector('[data-testid="ai-stop-btn"]');
      if (stop) state.sawStop = true;
      if (state.doneAt === null && state.sawStop && !stop && document.querySelector('[data-testid="ai-send-btn"]')) {
        state.doneAt = Date.now();
      }
    };
    const mo = new MutationObserver(check);
    mo.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    w.__snBenchStop = () => mo.disconnect();
  };
};

// ── Main ────────────────────────────────────────────────────────────────────
async function main() {
  const startedAt = new Date();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sn-429-bench-"));
  let vaultDir = args.vault ? path.resolve(String(args.vault)) : path.join(tmp, "vault");
  let runtimeDir = args["runtime-dir"] ? path.resolve(String(args["runtime-dir"])) : path.join(tmp, "runtime");
  const stateDir = path.join(tmp, "state");
  let baseUrl = args.url ? String(args.url).replace(/\/$/, "") : "";
  let serverProc = null;
  let serverLog = null;

  const sectionDir = path.join(vaultDir, NOTEBOOK, SECTION);
  fs.mkdirSync(sectionDir, { recursive: true });
  fs.mkdirSync(stateDir, { recursive: true });

  const copiedSettings = baseUrl ? [] : copySettings(SOURCE_RUNTIME_DIR, runtimeDir);
  const chatSettings = (() => {
    try { return JSON.parse(fs.readFileSync(path.join(runtimeDir, "chat-settings.json"), "utf8")); } catch { return {}; }
  })();

  if (!baseUrl) {
    const port = await freePort();
    baseUrl = `http://localhost:${port}`;
    serverLog = path.join(tmp, "server.log");
    const logFd = fs.openSync(serverLog, "a");
    const env = {
      ...process.env,
      PORT: String(port),
      SMART_NOTES_VAULT: vaultDir,
      SMART_NOTES_STATE_DIR: stateDir,
      CLI_CHAT_RUNTIME_DIR: runtimeDir,
      SMART_NOTES_NEXT_DIST_DIR: ".next-bench",
      SMART_NOTES_SKIP_SW_GENERATE: "1",
    };
    delete env.NODE_ENV;
    delete env.npm_lifecycle_event;
    console.log(`[bench] starting server from ${ROOT} on ${baseUrl} (log: ${serverLog})`);
    serverProc = spawn(process.execPath, ["server.js"], {
      cwd: ROOT, env, stdio: ["ignore", logFd, logFd], windowsHide: true,
    });
    await waitForHttp(`${baseUrl}/api/chat/providers`, 300_000);
  }

  const longHtml = longPageHtml();
  const longChars = longHtml.replace(/<[^>]+>/g, "").length;
  const scenarios = [
    { id: "long-page", title: "Operations handbook", html: longHtml, chars: longChars },
    { id: "short-page", title: "Grocery list", html: SHORT_PAGE_HTML, chars: SHORT_PAGE_HTML.replace(/<[^>]+>/g, "").length },
    // SN-430: same page, same thread; the scored turns are resumed follow-ups.
    { id: "long-page-resume", title: "Operations handbook", html: longHtml, chars: longChars, resume: true },
  ].filter((scenario) => !SCENARIO_FILTER || SCENARIO_FILTER.has(scenario.id));

  const browser = await chromium.launch({ headless: !args.headed });
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  await context.addInitScript(OBSERVER_SCRIPT);
  const page = await context.newPage();
  page.on("pageerror", (err) => console.warn(`[bench] pageerror: ${err.message}`));

  const samples = [];
  try {
    for (const scenario of scenarios) {
      // A resume scenario needs at least one seed turn to create the session.
      const warmup = scenario.resume ? Math.max(1, WARMUP) : WARMUP;
      let resumePagePath = null;
      for (let i = 0; i < warmup + RUNS; i += 1) {
        const warm = i < warmup;
        let pagePath = resumePagePath;
        if (!pagePath) {
          // Fresh page = fresh Companion thread (no provider resume / growing history).
          const fileName = `${scenario.id}-${LABEL}-${i}-${Date.now()}.html`;
          fs.writeFileSync(path.join(sectionDir, fileName), pageFile(scenario.title, scenario.html), "utf8");
          pagePath = `${NOTEBOOK}/${SECTION}/${fileName}`;
          if (scenario.resume) resumePagePath = pagePath;
        }
        const followUp = Boolean(scenario.resume && i > 0);
        const sample = await runTurn(page, baseUrl, pagePath, {
          navigate: !followUp,
          prompt: followUp ? FOLLOWUP_PROMPT : PROMPT,
        });
        sample.scenario = scenario.id;
        sample.warmup = warm;
        sample.run = i;
        samples.push(sample);
        console.log(`[bench] ${scenario.id} ${warm ? "warmup" : `run ${i - warmup + 1}/${RUNS}`}: ` +
          `firstOutput=${sample.observer.firstModelOutputMs}ms firstText=${sample.observer.firstTextMs}ms ` +
          `done=${sample.observer.doneMs}ms status=${sample.observer.statusMs ?? "-"}ms turn=${sample.turnId}`);
      }
    }
  } finally {
    await browser.close().catch(() => {});
  }

  // Let trailing trace lines (provider_exit / provider_closed) land.
  await new Promise((r) => setTimeout(r, 3000));
  const trace = readTrace(runtimeDir);
  for (const sample of samples) joinTrace(sample, trace);
  if (serverProc) killTree(serverProc.pid);

  const report = summarize(samples, {
    label: LABEL,
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    gitHead: spawnSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).stdout.trim(),
    gitDirty: spawnSync("git", ["status", "--porcelain"], { cwd: ROOT, encoding: "utf8" }).stdout.trim().length > 0,
    baseUrl,
    serverMode: args.url ? "external" : "next dev (worktree, isolated vault/runtime)",
    provider: chatSettings.defaultProvider || "(server default)",
    model: samples.find((s) => s.trace.model)?.trace.model || chatSettings.codexModel || "",
    effort: chatSettings.codexEffort || "",
    prompt: PROMPT,
    followUpPrompt: FOLLOWUP_PROMPT,
    runsPerScenario: RUNS,
    warmupPerScenario: WARMUP,
    scenarios: scenarios.map(({ id, chars, resume }) => ({ id, pageChars: chars, resume: Boolean(resume) })),
    copiedSettings,
    runtimeDir,
  });

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const stamp = startedAt.toISOString().replace(/[:.]/g, "-");
  const outFile = path.join(OUT_DIR, `latency-${LABEL}-${stamp}.json`);
  fs.writeFileSync(outFile, `${JSON.stringify({ ...report, samples }, null, 2)}\n`, "utf8");
  console.log(`\n${renderTable(report)}\n`);
  console.log(`[bench] wrote ${path.relative(ROOT, outFile)}`);
  if (!args["keep-tmp"] && !args.url) {
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); } catch {}
  }
}

async function runTurn(page, baseUrl, pagePath, { navigate = true, prompt = PROMPT } = {}) {
  let turnId = null;
  const onRequest = (req) => {
    if (req.url().endsWith("/api/chat/send") && req.method() === "POST") {
      try { turnId = JSON.parse(req.postData() || "{}").turn_id || null; } catch {}
    }
  };
  page.on("request", onRequest);
  try {
    if (navigate) {
      const hydrated = page.waitForResponse((r) => r.url().includes("/api/ui-state") && r.request().method() === "GET", { timeout: 120_000 }).catch(() => null);
      await page.goto(`${baseUrl}/?page=${encodeURIComponent(pagePath)}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
      await hydrated;
    }
    await page.getByTestId("rich-text-editor").first().waitFor({ state: "visible", timeout: 120_000 });
    if (!(await page.getByTestId("ai-input").first().isVisible().catch(() => false))) {
      await page.getByTestId("ai-toggle-btn").first().click();
    }
    const input = page.getByTestId("ai-input").filter({ visible: true }).first();
    await input.waitFor({ state: "visible", timeout: 60_000 });
    await input.fill(prompt);
    await page.evaluate(() => window.__snBenchArm());
    await page.getByTestId("ai-send-btn").filter({ visible: true }).first().click();
    await page.waitForFunction(() => window.__snBench && window.__snBench.doneAt !== null, null, { timeout: TURN_TIMEOUT_MS, polling: 50 });
    const obs = await page.evaluate(() => { window.__snBenchStop?.(); return { ...window.__snBench }; });
    const replyText = await page.locator('[data-testid="ai-transcript"] .chat-prose').last().innerText().catch(() => "");
    let anomalyShot = null;
    if (obs.firstTextAt === null || !replyText.trim()) {
      // The turn ended but no reply text was visible in the panel: keep evidence.
      anomalyShot = path.join(OUT_DIR, `anomaly-${LABEL}-${Date.now()}.png`);
      fs.mkdirSync(OUT_DIR, { recursive: true });
      await page.screenshot({ path: anomalyShot, fullPage: false }).catch(() => { anomalyShot = null; });
      console.warn(`[bench] turn ended with no visible reply text; screenshot ${anomalyShot}`);
    }
    return {
      turnId,
      pagePath,
      replyChars: replyText.trim().length,
      anomalyShot,
      observerRaw: obs,
      observer: {
        statusMs: obs.statusAt !== null ? obs.statusAt - obs.sendAt : null,
        statusText: obs.statusText,
        firstTextMs: obs.firstTextAt !== null ? obs.firstTextAt - obs.sendAt : null,
        doneMs: obs.doneAt - obs.sendAt,
        firstModelOutputMs: null,
      },
      trace: {},
    };
  } finally {
    page.off("request", onRequest);
  }
}

function joinTrace(sample, trace) {
  const rows = trace.filter((r) => r.turn_id === sample.turnId);
  const at = (pred) => { const r = rows.find(pred); return r ? toMs(r.ts) : null; };
  const lastAt = (pred) => { const xs = rows.filter(pred); return xs.length ? toMs(xs[xs.length - 1].ts) : null; };
  const client = (name) => {
    const r = rows.find((x) => x.event === "client_trace" && x.client_event === name);
    if (!r) return null;
    const v = Number(r.detail?.at);
    return Number.isFinite(v) ? v : toMs(r.ts);
  };
  const spawned = rows.find((r) => r.event === "provider_spawned");
  const runStart = rows.find((r) => r.event === "turn_run_start");
  const created = rows.find((r) => r.event === "turn_created");
  const t = {
    resumed: Boolean(spawned?.resume),
    promptChars: Number.isFinite(runStart?.prompt_chars) ? runStart.prompt_chars : null,
    providerInputChars: Number.isFinite(spawned?.provider_input_chars) ? spawned.provider_input_chars : null,
    pageContextChars: typeof created?.page_context === "string" ? created.page_context.length : null,
    pageContextMode: runStart?.page_context_mode || "",
    model: spawned?.model || "",
    provider: spawned?.provider || "",
    turnCreated: at((r) => r.event === "turn_created"),
    providerSpawned: spawned ? toMs(spawned.ts) : null,
    firstModelEvent: at((r) => r.event === "turn_event" && MODEL_EVENT_TYPES.has(r.type)),
    firstToken: at((r) => r.event === "turn_event" && r.type === "token"),
    firstStatusEvent: at((r) => r.event === "turn_event" && r.type === "status"),
    lastModelEvent: lastAt((r) => r.event === "turn_event" && MODEL_EVENT_TYPES.has(r.type) && r.type !== "command"),
    providerCompletion: at((r) => r.event === "provider_completion_event"),
    doneEmitted: at((r) => r.event === "turn_event" && r.type === "done"),
    doneStatus: rows.find((r) => r.event === "turn_event" && r.type === "done")?.payload?.status || "",
    providerExit: at((r) => r.event === "provider_exit"),
    providerClosed: at((r) => r.event === "provider_closed"),
    clientSend: client(CLIENT_EVENTS.send),
    clientFirstText: client(CLIENT_EVENTS.firstText),
    clientDone: client(CLIENT_EVENTS.done),
  };
  sample.trace = t;
  const obs = sample.observerRaw;
  const hasClient = t.clientSend !== null;
  const sendAt = hasClient ? t.clientSend : obs.sendAt;
  const diff = (a, b) => (a !== null && b !== null ? a - b : null);
  sample.observer.firstModelOutputMs = diff(t.firstModelEvent, obs.sendAt);
  sample.metrics = {
    source: hasClient ? "client_trace" : "bench_observer",
    sendToFirstModelOutputMs: diff(t.firstModelEvent, sendAt),
    sendToFirstReplyTextMs: hasClient && t.clientFirstText !== null ? diff(t.clientFirstText, sendAt) : diff(obs.firstTextAt, obs.sendAt),
    sendToDoneMs: hasClient && t.clientDone !== null ? diff(t.clientDone, sendAt) : diff(obs.doneAt, obs.sendAt),
    sendToStatusMs: diff(t.firstStatusEvent, sendAt),
    sendToTurnCreatedMs: diff(t.turnCreated, sendAt),
    sendToProviderSpawnMs: diff(t.providerSpawned, sendAt),
    lastModelOutputToDoneMs: diff(t.doneEmitted, t.lastModelEvent),
    completionEventToDoneMs: diff(t.doneEmitted, t.providerCompletion),
    providerExitToDoneMs: diff(t.doneEmitted, t.providerExit),
    doneEmitToRenderMs: hasClient && t.clientDone !== null ? diff(t.clientDone, t.doneEmitted) : diff(obs.doneAt, t.doneEmitted),
    clientVsObserverSendSkewMs: hasClient ? diff(t.clientSend, obs.sendAt) : null,
    promptChars: t.promptChars,
  };
}

const METRIC_KEYS = [
  ["sendToFirstModelOutputMs", "Send → first model output"],
  ["sendToFirstReplyTextMs", "Send → first reply text (rendered)"],
  ["sendToDoneMs", "Send → done (rendered)"],
  ["sendToStatusMs", "Send → working status event"],
  ["sendToTurnCreatedMs", "Send → server turn created"],
  ["sendToProviderSpawnMs", "Send → provider spawned"],
  ["lastModelOutputToDoneMs", "Last model output → done emitted"],
  ["completionEventToDoneMs", "Provider completion event → done"],
  ["providerExitToDoneMs", "Provider exit → done (neg = done first)"],
  ["doneEmitToRenderMs", "Done emitted → rendered"],
  ["promptChars", "Prompt handed to provider (chars)"],
];

function summarize(samples, meta) {
  const scored = samples.filter((s) => !s.warmup);
  const byScenario = {};
  for (const s of scored) (byScenario[s.scenario] ||= []).push(s);
  const summary = {};
  for (const [scenario, list] of Object.entries(byScenario)) {
    summary[scenario] = {
      n: list.length,
      failed: list.filter((s) => s.trace.doneStatus && s.trace.doneStatus !== "completed").length,
      timingSource: [...new Set(list.map((s) => s.metrics.source))].join(","),
      pageContextModes: [...new Set(list.map((s) => s.trace.pageContextMode || "(not reported)"))].join(","),
    };
    for (const [key] of METRIC_KEYS) {
      const xs = list.map((s) => s.metrics[key]).filter((v) => v !== null && v !== undefined);
      summary[scenario][key] = xs.length ? { p50: percentile(xs, 50), p90: percentile(xs, 90), n: xs.length } : null;
    }
  }
  return { ...meta, summary };
}

function renderTable(report) {
  const lines = [
    `Companion latency — ${report.label} @ ${report.gitHead}${report.gitDirty ? " (dirty)" : ""}`,
    `provider=${report.provider} model=${report.model} effort=${report.effort} runs=${report.runsPerScenario} (+${report.warmupPerScenario} warmup) prompt="${report.prompt}"`,
  ];
  for (const [scenario, s] of Object.entries(report.summary)) {
    const chars = report.scenarios.find((x) => x.id === scenario)?.pageChars;
    lines.push("", `${scenario} (${chars} chars, n=${s.n}, failed=${s.failed}, timing=${s.timingSource}, page=${s.pageContextModes})`);
    lines.push(`  ${"metric".padEnd(42)} ${"p50 ms".padStart(8)} ${"p90 ms".padStart(8)}`);
    for (const [key, label] of METRIC_KEYS) {
      const m = s[key];
      lines.push(`  ${label.padEnd(42)} ${String(m ? m.p50 : "-").padStart(8)} ${String(m ? m.p90 : "-").padStart(8)}`);
    }
  }
  return lines.join("\n");
}

main().catch((err) => {
  console.error(`[bench] failed: ${err && err.stack ? err.stack : err}`);
  process.exitCode = 1;
});
