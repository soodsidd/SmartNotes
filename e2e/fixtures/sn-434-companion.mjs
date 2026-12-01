// SN-434 e2e-only stand-in for the Codex CLI. It runs one real jupyter cell
// tool call inside a real Companion turn, then writes the tool's JSON result
// for the spec to assert on.
//
// Guarded: it only acts inside the isolated Playwright webServer (whose
// CLI_CHAT_RUNTIME_DIR is <repo>/.e2e-state/cli-chat). If it is ever reached
// from any other server — e.g. through a shared chat-settings.json — it
// returns a plain explanatory reply and performs no tool call.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const stateDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../.e2e-state");
const say = (text) => {
  console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text } }));
  console.log(JSON.stringify({ type: "turn.completed", usage: { input_tokens: 0, output_tokens: 0 } }));
};
const insideE2e = () => {
  const runtime = process.env.CLI_CHAT_RUNTIME_DIR;
  return Boolean(runtime) && path.resolve(runtime).toLowerCase().startsWith(stateDir.toLowerCase() + path.sep);
};

// `codex exec --help` is cli-chat's capability probe, not a turn.
if (process.argv.includes("exec") && !process.argv.includes("--help")) {
  let prompt = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) prompt += chunk;
  const turnId = process.env.SMART_NOTES_TURN_ID;
  if (!insideE2e() || !turnId) {
    say("This Companion is configured with the SN-434 test stub instead of the Codex CLI. Clear the Codex command in Companion settings.");
  } else {
    const resultPath = path.join(stateDir, `sn434-${turnId}.json`);
    // cli-chat prefixes a bracketed role/reminder header before the message
    // (buildCompactRolePrompt / buildOperationalFollowupPrompt); the marker
    // is matched anywhere in the piped prompt.
    const target = prompt.match(/SN434_TARGET=([A-Za-z0-9_-]+)/)?.[1];
    if (!target) {
      await fs.writeFile(resultPath, JSON.stringify({ status: "no-target", promptHead: prompt.slice(0, 2000) }));
      say("SN-434 stub: no SN434_TARGET marker in the prompt.");
    } else {
      const args = JSON.parse(Buffer.from(target, "base64url").toString("utf8"));
      const endpoint = args.workspace ? "/api/workspace/notebook" : "/api/agent/vault";
      const response = await fetch(`http://127.0.0.1:${process.env.SMART_NOTES_PORT}${endpoint}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-smart-notes-turn-id": turnId },
        body: JSON.stringify(args.workspace
          ? { ...args, operation: "cell_run" }
          : { tool: "jupyter_cell_run", args }),
      });
      const body = await response.json();
      await fs.writeFile(resultPath, JSON.stringify({ status: response.status, body }));
      say("Widget tool call finished.");
    }
  }
}
