#!/usr/bin/env node
const { randomUUID } = require("node:crypto");
const { appendFileSync } = require("node:fs");
const { join } = require("node:path");
const { createInterface } = require("node:readline");

const args = process.argv.slice(2);
const sessionID = args.find((arg) => arg.startsWith("--session-id="))?.split("=")[1] ?? randomUUID();
const send = (value) => console.log(JSON.stringify({ session_id: sessionID, ...value }));
const usage = { input_tokens: 1, output_tokens: 1 };
let servers = [];
let initialize;

createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.type === "control_request") {
    const { subtype, sdkMcpServers } = message.request;
    let response = {};
    if (subtype === "initialize") {
      initialize = message.request;
      servers = (sdkMcpServers ?? []).map((name) => ({ name, status: "connected", source: "sdk" }));
      response = {
        account: { tokenSource: "fixture" },
        claude_code_version: "2.1.301",
        models: [{ value: "haiku", displayName: "Haiku", supportedEffortLevels: ["low", "high", "max"] }],
        commands: [],
      };
    }
    if (subtype === "get_context_usage") response = { rawMaxTokens: 200_000 };
    send({ type: "control_response", response: { subtype: "success", request_id: message.request_id, response } });
  }
  if (message.type === "user") {
    appendFileSync(
      join(__dirname, "claude-requests.jsonl"),
      JSON.stringify({ args, initialize, content: message.message.content }) + "\n",
    );
    send({ type: "system", subtype: "init", mcp_servers: servers, uuid: randomUUID() });
    send({
      type: "assistant",
      uuid: randomUUID(),
      parent_tool_use_id: null,
      message: { id: "fixture-message", model: "haiku", content: [{ type: "text", text: "Fixture response" }], usage },
    });
    send({ type: "result", subtype: "success", is_error: false, stop_reason: "end_turn", num_turns: 1, usage });
  }
});
