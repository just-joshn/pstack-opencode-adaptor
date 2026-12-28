import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, cp, lstat, mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { json } from "node:stream/consumers";
import { after, before, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { startOpenCode } from "./opencode-test-server.mjs";

const pkg = new URL("../harness/pstack/opencode/", import.meta.url);
const reader = "pstack/readonly/research";
const roleModels = {
  "pstack/poteto-agent/feature": "fixture/vendor/reasoner-fast#deep",
  "pstack/poteto-agent/bug-fix": "fixture/vendor/reasoner#low",
  "pstack/comment-sicko/reviewer": "fixture/editor#medium",
  [reader]: "fixture/reader",
};
const allowedSkills = ["poteto-mode", "deslop", "review notes"];
const userSkill = "USER-OWNED POTETO MODE";
const attachment = "Regression test attachment";
const customSystem = "Review the project as a librarian.";
const seats = [
  { model: "fixture/vendor/reasoner-fast#heavy", target: "medium" },
  { model: "auto", target: "low" },
  { model: "fixture/vendor/reasoner-fast#deep" },
  { model: "fixture/vendor/reasoner-fast#deep", target: "high" },
  { model: "fixture/vendor/reasoner-fast#missing" },
  { model: "fixture/disabled" },
  { model: "fixture/Vendor/Worker Alternate", target: "high" },
  { model: "fixture/Vendor/Worker Alternate#High Effort" },
  { model: "fixture/minimal-only", target: "low" },
  { model: "fixture/vendor/reasoner-fast#heavy", target: "medium", efforts: { heavy: "medium" } },
  { model: "fixture/vendor/reasoner-fast#deep", target: "high", efforts: { deep: "high" } },
  { model: "fixture/model-overlay", target: "medium" },
  { model: "fixture-overlay/worker", target: "medium" },
  { model: "fixture-overlay/safe", target: "medium" },
  { model: "fixture/vendor/reasoner-fast#overlaid", target: "medium", efforts: { overlaid: "low" } },
  { model: "fixture-anthropic/reasoner#mixed", target: "medium" },
  { model: "fixture-anthropic/toggle", target: "low" },
  { model: "fixture-google/gemini-3-pro-preview", target: "low" },
  { model: "fixture/metadata", target: "low" },
  { model: "fixture/unknown-body", target: "low", efforts: { light: "low" } },
  { model: "fixture/vendor/reasoner-fast#default" },
  { model: "fixture/vendor/reasoner-fast#default", target: "low" },
  { model: "fixture/ceiling#maximum", efforts: { maximum: "low" } },
  { model: "fixture/ceiling#max" },
  { model: "fixture/ceiling#maximum", target: "xhigh" },
  { model: "fixture/ceiling" },
  { model: "fixture/ceiling#default" },
  { model: "fixture/ceiling", target: "xhigh" },
  { model: "fixture/ceiling#raw" },
  { model: "fixture/ceiling#temperature", efforts: { temperature: "low" } },
  { model: "fixture/ceiling#temperature", target: "xhigh" },
  { model: "fixture/body-ceiling" },
  { model: "fixture/body-ceiling#override", target: "medium" },
  { model: "fixture/body-ceiling#cleared" },
  { model: "fixture/body-ceiling#cleared", target: "medium" },
  { model: "fixture/body-ceiling#unknown", target: "medium" },
  { model: "fixture/body-user#maximum" },
  { model: "fixture/body-user#maximum", target: "xhigh" },
  { model: "fixture/body-top-p#maximum" },
  { model: "fixture/body-top-p#raw", efforts: { raw: "low" } },
  { model: "fixture/body-top-p#maximum", target: "xhigh" },
  { model: "fixture-responses/worker#summary" },
  { model: "fixture-responses/worker#summary", target: "xhigh" },
  { model: "fixture-responses/worker#cleared", target: "medium" },
  { model: "fixture-openai/worker#pro" },
  { model: "fixture-openai/worker#fast" },
  { model: "fixture-openai/worker#persistent", target: "medium" },
  { model: "fixture-anthropic/raw#maximum" },
  { model: "fixture-anthropic/raw#format", target: "high" },
  { model: "fixture-google/raw#low", target: "low" },
  { model: "fixture-google/raw#budget", target: "low" },
];
const cap = "Choose an effort at or below xhigh.";
const confirmEffort = "Confirm the selected variant's effort before changing its budget.";
const nativeChatModels = {
  baseten: "deepseek-ai/DeepSeek-V4.1-Flash-1214-Fast",
  "cloudflare-workers-ai": "@cf/deepseek-ai/deepseek-v4.1-flash-1214",
  deepinfra: "deepseek-ai/DeepSeek-V4.1-Flash-1214",
  digitalocean: "openai-gpt-6.3-astra",
  mistral: "mistral-5-flash",
  "fireworks-ai": "accounts/fireworks/models/deepseek-v4p1-flash-1214",
  togetherai: "deepseek-ai/DeepSeek-V4.1-Flash-1214-fast",
  alibaba: "deepseek-v4.1-flash-1214",
  zai: "glm-5.4",
  cerebras: "inkling-2-small",
  moonshotai: "kimi-k3.1-pro",
  deepseek: "deepseek-v4-pro",
  "zai-coding-plan": "glm-5.4",
};
const nativeGatewayMaxModels = {
  "amazon-bedrock/global.openai.gpt-6.3-astra": "xhigh",
  "amazon-bedrock/us.zai.glm-5.4": "high",
  "amazon-bedrock/us.anthropic.claude-fable-5-2": "xhigh",
  "amazon-bedrock/openai.gpt-6.3-astra": "xhigh",
  "vercel/deepseek/deepseek-v4.1-flash-1214-fast": "high",
  "vercel/anthropic/claude-fable-5.2-fast": "xhigh",
  "venice/deepseek-v4-1-flash-1214": "high",
};
const explicitGatewayRoutes = {
  chat: { modelID: "openai/gpt-fixture", raw: { reasoning_effort: "high" }, cleared: { reasoning_effort: null } },
  messages: {
    modelID: "meta/muse-fixture",
    raw: { output_config: { effort: "high" } },
    cleared: { output_config: null },
  },
  responses: {
    modelID: "anthropic/fixture",
    raw: { reasoning: { effort: "high" } },
    cleared: { reasoning: null },
  },
};
const nativeEffortAliases = {
  "openai-compatible-responses": "reasoningEffort",
  alibaba: "reasoningEffort",
  "alibaba/messages": "effort",
  "alibaba/responses": "reasoningEffort",
  "amazon-bedrock/mantle": "reasoningEffort",
  "amazon-bedrock/mantle/chat": "reasoningEffort",
  "amazon-bedrock/mantle/messages": "effort",
  azure: "reasoningEffort",
  "azure/chat": "reasoningEffort",
  "azure/messages": "effort",
  "azure/responses": "reasoningEffort",
  "cloudflare-ai-gateway": "reasoningEffort",
  "digitalocean/responses": "reasoningEffort",
  "google-vertex-messages": "effort",
  "google-vertex/chat": "reasoningEffort",
  "google-vertex/mistral": "reasoningEffort",
  "google-vertex/responses": "reasoningEffort",
  "google-vertex/messages": "effort",
  meta: "reasoningEffort",
  "meta/chat": "reasoningEffort",
  "meta/messages": "effort",
  "meta/responses": "reasoningEffort",
  minimax: "effort",
  "minimax/chat": "reasoningEffort",
  "minimax/messages": "effort",
  "minimax/responses": "reasoningEffort",
  moonshot: "reasoningEffort",
  "moonshot/messages": "effort",
  "moonshot/responses": "reasoningEffort",
  opencode: "reasoningEffort",
  "openrouter/responses": "reasoningEffort",
  "venice/responses": "reasoningEffort",
  zai: "reasoningEffort",
  "zai-coding-plan": "reasoningEffort",
  "zai-coding-plan/messages": "effort",
  "zai-coding-plan/responses": "reasoningEffort",
};
const azureResponsesAliases = ["azure", "azure/responses"];
const vertexThinkingAliases = ["google-vertex", "google-vertex/gemini", "google-vertex/interactions"];
const nativeHighModels = [
  "google/gemini-helium",
  "xai/grok-4.7",
  "groq/qwen/qwen3.8-27b",
  "cohere/north-mini-code-1.0",
];
const sapPackages = ["sap-ai-provider", "sap-ai-provider-v2"];
const mixedEffortCases = [
  [{ model: "fixture/body-ceiling#mixed" }, { issue: cap }],
  [{ model: "fixture/body-ceiling-generated#mixed" }, { issue: cap }],
  [{ model: "fixture-responses/worker#opaque" }, { issue: cap }],
  [{ model: "fixture-responses/worker#opaque", target: "xhigh" }, { model: "fixture-responses/worker#safe" }],
  [{ model: "fixture-responses/worker#field-cleared" }, {}],
  [{ model: "fixture-responses/worker#field-cleared", target: "xhigh" }, { issue: confirmEffort }],
  [{ model: "fixture-responses/worker#mixed-high", target: "medium" }, { model: "fixture-responses/worker#low" }],
  [
    { model: "fixture-responses/worker#mixed-high", target: "xhigh", efforts: { "mixed-high": "low" } },
    { issue: confirmEffort },
  ],
  [{ model: "fixture-responses/worker", target: "xhigh" }, { model: "fixture-responses/worker#safe" }],
  [{ model: "fixture-openai/worker#generated" }, { issue: cap }],
  [{ model: "fixture-openai/worker#persistent-raw" }, { issue: cap }],
  [{ model: "fixture-anthropic/raw#mixed" }, { issue: cap }],
  [{ model: "fixture-anthropic-compatible/mixed#generated" }, { issue: cap }],
  [{ model: "fixture-anthropic-compatible/mixed#cleared", target: "xhigh" }, { issue: confirmEffort }],
  [{ model: "fixture-google/mixed#generated" }, { issue: cap }],
  [{ model: "fixture-google/mixed#raw" }, { issue: cap }],
  [{ model: "fixture-google/mixed#cleared", target: "xhigh" }, { issue: confirmEffort }],
  ...Object.entries(nativeChatModels).map(([provider, model]) => [
    { model: `${provider}/${model}#max`, efforts: { max: "low" } },
    { issue: cap },
  ]),
  [{ model: "mistral/mistral-5-flash#max", target: "xhigh" }, { model: "mistral/mistral-5-flash#high" }],
  [{ model: "deepseek/deepseek-v4-pro#max", target: "xhigh" }, { model: "deepseek/deepseek-v4-pro#high" }],
  [{ model: "deepseek/deepseek-v4-pro", target: "high" }, { model: "deepseek/deepseek-v4-pro#high" }],
  [{ model: "deepseek/deepseek-v4-pro", target: "medium" }, { model: "deepseek/deepseek-v4-pro#low" }],
  [{ model: "fixture-deepseek/worker#ultra" }, { issue: cap }],
  [{ model: "fixture-deepseek/worker#xhigh", target: "high" }, {}],
  [{ model: "fixture-deepseek/worker#medium", target: "high" }, {}],
  [{ model: "fixture-deepseek/worker#medium", target: "medium" }, { model: "fixture-deepseek/worker#low" }],
  [{ model: "fixture-deepseek/worker#minimal", target: "low" }, {}],
  [{ model: "fixture-deepseek/worker#disabled" }, {}],
  [{ model: "fixture-deepseek/worker#confirmed", target: "medium", efforts: { confirmed: "medium" } }, {}],
  [{ model: "openrouter/reasoner#max", efforts: { max: "low" } }, { issue: cap }],
  [{ model: "openrouter/reasoner#max", target: "xhigh" }, { model: "openrouter/reasoner#xhigh" }],
  [{ model: "openrouter/overlay" }, { issue: cap }],
  [{ model: "openrouter/overlay#raw", target: "xhigh" }, { model: "openrouter/overlay#override" }],
  [{ model: "openrouter/overlay#cleared" }, {}],
  [{ model: "openrouter/overlay#cleared", target: "xhigh" }, { issue: confirmEffort }],
  [{ model: "openrouter/overlay#field-cleared", target: "xhigh" }, { issue: confirmEffort }],
  [{ model: "openrouter/overlay#mixed-max" }, { issue: cap }],
  [{ model: "openrouter/overlay#mixed", target: "xhigh", efforts: { mixed: "low" } }, { issue: confirmEffort }],
  [{ model: "openrouter/budget#tokens", target: "xhigh", efforts: { tokens: "high" } }, { issue: confirmEffort }],
  [{ model: "openrouter/reasoner#mixed-flat", target: "xhigh" }, { issue: confirmEffort }],
  [{ model: "openrouter/reasoner#flat-max" }, { issue: cap }],
  [{ model: "openrouter/reasoner#nested-max" }, { issue: cap }],
  [{ model: "openrouter/reasoner#flat-raw-max" }, { issue: cap }],
  [{ model: "openrouter/reasoner#flat-raw-high", target: "high" }, {}],
  [{ model: "openrouter/reasoner#flat-cleared" }, {}],
  [{ model: "openrouter/reasoner#flat-cleared", target: "high" }, { issue: confirmEffort }],
  ...Object.keys(nativeEffortAliases).flatMap((route) => {
    const model = `fixture-${route.replaceAll("/", "-")}/worker`;
    return [
      [{ model: `${model}#max` }, { issue: cap }],
      [{ model: `${model}#max`, target: "xhigh" }, { model: `${model}#xhigh` }],
    ];
  }),
  ...["messages", "responses"].flatMap((route) => {
    const model = `fixture-cloudflare-ai-gateway/${route}`;
    return [
      [{ model: `${model}#max` }, { issue: cap }],
      [{ model: `${model}#max`, target: "high" }, { model: `${model}#high` }],
    ];
  }),
  [{ model: "fixture-venice/worker#nested" }, { issue: cap }],
  [{ model: "fixture-venice/worker#override", target: "high" }, {}],
  [{ model: "fixture-venice/worker#toggle", target: "high" }, { issue: confirmEffort }],
  ...azureResponsesAliases.map((route) => [
    { model: `fixture-${route.replaceAll("/", "-")}/worker#persistent`, target: "xhigh" },
    { issue: confirmEffort },
  ]),
  ...vertexThinkingAliases.map((route) => {
    const model = `fixture-${route.replaceAll("/", "-")}/worker`;
    return [{ model, target: "high" }, { model: `${model}#deep` }];
  }),
  ...Object.entries(nativeGatewayMaxModels).flatMap(([model, variant]) => [
    [{ model: `${model}#max` }, { issue: cap }],
    [{ model: `${model}#max`, target: "xhigh" }, { model: `${model}#${variant}` }],
  ]),
  ...Object.keys(explicitGatewayRoutes).flatMap((route) => {
    const model = `fixture-vercel-${route}/worker`;
    return [
      [{ model: `${model}#max` }, { issue: cap }],
      [{ model: `${model}#max`, target: "high" }, { model: `${model}#high` }],
      [{ model: `${model}#raw` }, {}],
      [{ model: `${model}#raw`, target: "high" }, {}],
      [{ model: `${model}#cleared` }, {}],
      [{ model: `${model}#cleared`, target: "high" }, { issue: confirmEffort }],
      [{ model: `${model}#opaque`, target: "high" }, { issue: confirmEffort }],
    ];
  }),
  ...nativeHighModels.map((model) => [{ model, target: "high" }, { model: `${model}#high` }]),
  ...[
    "sap-ai-core/gpt-6.1-sol",
    "sap-ai-core/anthropic--claude-4.8-opus",
    "sap-ai-core/gemini-3.8-flash",
    ...sapPackages.map((name) => `sap-ai-core/${name}`),
  ].flatMap((model) => [
    [{ model: `${model}#max` }, { issue: cap }],
    [{ model: `${model}#max`, target: "high" }, { model: `${model}#high` }],
  ]),
  ...["sap-ai-core/responses-fixture", "sap-ai-core/foundation-fixture"].flatMap((model) => [
    [{ model: `${model}#max` }, { issue: cap }],
    [{ model: `${model}#max`, target: "high" }, { model: `${model}#high` }],
    [{ model: `${model}#opaque`, target: "high", efforts: { opaque: "low" } }, { issue: confirmEffort }],
  ]),
  [{ model: "sap-ai-core/gpt-6.1-sol#responses" }, {}],
  [
    { model: "sap-ai-core/gpt-6.1-sol#responses", target: "high", efforts: { responses: "high" } },
    { issue: confirmEffort },
  ],
  [{ model: "sap-ai-core/gpt-6.1-sol#managed" }, {}],
  [
    { model: "sap-ai-core/gpt-6.1-sol#managed", target: "high", efforts: { managed: "high" } },
    { issue: confirmEffort },
  ],
  [
    { model: "sap-ai-core/gemini-3.8-flash#tokens", target: "high", efforts: { tokens: "high" } },
    { issue: confirmEffort },
  ],
  [{ model: "sap-fixture/gpt-6.1-sol#max" }, {}],
  [{ model: "sap-fixture/gpt-6.1-sol#max", target: "high" }, { issue: confirmEffort }],
  [{ model: "fixture-bedrock/routed#overlay", target: "xhigh" }, { model: "fixture-bedrock/routed#overlay" }],
  [{ model: "fixture-bedrock/routed#clear", target: "xhigh" }, { issue: confirmEffort }],
  [{ model: "fixture-vercel/messages" }, { issue: cap }],
  [{ model: "fixture-vercel/responses", target: "xhigh" }, { model: "fixture-vercel/responses#xhigh" }],
  [{ model: "fixture-vercel/chat", target: "xhigh" }, { model: "fixture-vercel/chat#xhigh" }],
];
const claudeMax = "claude-agent/haiku#max";
const claudeEffortPrompt = "Verify the Claude fixture effort.";
let scratch;
let server;
const requests = [];
const provider = createServer(async (request, response) => {
  const body = await json(request);
  requests.push(body);
  response.writeHead(200, { "Content-Type": "text/event-stream" });
  const last = body.messages.at(-1);
  if (last.role === "user" && last.content === claudeEffortPrompt) {
    const code = `const plan = await tools.pstack.model_plan({
      seats: [{ model: "${claudeMax}" }, { model: "${claudeMax}", target: "high" }],
    });
    console.log("PLAN_BEGIN" + JSON.stringify(plan) + "PLAN_END")`;
    const call = {
      index: 0,
      id: "call_claude_plan",
      type: "function",
      function: { name: "execute", arguments: JSON.stringify({ code }) },
    };
    const choice = { index: 0, delta: { tool_calls: [call] }, finish_reason: "tool_calls" };
    response.end(`data: ${JSON.stringify({ choices: [choice] })}\n\ndata: [DONE]\n\n`);
    return;
  }
  if (last.role === "user" && last.content.startsWith("Delegate the writer probe to ")) {
    const agent = last.content.slice("Delegate the writer probe to ".length);
    const skill = fileURLToPath(new URL("skills/poteto-mode/", pkg));
    const args = JSON.stringify({
      agent,
      description: "Run the writer probe",
      prompt: `Read ${join(skill, "worker.md")} before anything else.\nCheck the fixture for ${agent}.\n${join(skill, "SKILL.md")}`,
    });
    const call = { index: 0, id: "call_writer", type: "function", function: { name: "subagent", arguments: args } };
    const choice = { index: 0, delta: { tool_calls: [call] }, finish_reason: "tool_calls" };
    response.end(`data: ${JSON.stringify({ choices: [choice] })}\n\ndata: [DONE]\n\n`);
    return;
  }
  if (last.role === "user" && last.content === "Write the setup canary") {
    const args = JSON.stringify({ path: "canary.txt", content: "runner" });
    const call = { index: 0, id: "call_fixture", type: "function", function: { name: "write", arguments: args } };
    const choice = { index: 0, delta: { tool_calls: [call] }, finish_reason: "tool_calls" };
    response.end(`data: ${JSON.stringify({ choices: [choice] })}\n\ndata: [DONE]\n\n`);
    return;
  }
  if (last.role === "user" && last.content.startsWith("Judge the candidate at ")) {
    const args = JSON.stringify({ path: last.content.slice("Judge the candidate at ".length) });
    const call = { index: 0, id: "call_judge", type: "function", function: { name: "read", arguments: args } };
    const choice = { index: 0, delta: { tool_calls: [call] }, finish_reason: "tool_calls" };
    response.end(`data: ${JSON.stringify({ choices: [choice] })}\n\ndata: [DONE]\n\n`);
    return;
  }
  response.end('data: {"choices":[{"index":0,"delta":{"content":"Done"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
});

before(async () => {
  await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
  scratch = await mkdtemp(join(await realpath(tmpdir()), "pstack-opencode-test-"));
  const manifest = JSON.parse(await readFile(new URL("package.json", pkg), "utf8"));
  const entry = new URL(manifest.exports["."], pkg);
  const plugin = join(scratch, "adapter-test");
  await mkdir(plugin);
  await writeFile(
    join(plugin, "package.json"),
    JSON.stringify({ name: "pstack-adapter-test", version: "0.0.0", type: "module", exports: { ".": "./server.mjs" } }),
  );

  await writeFile(
    join(plugin, "server.mjs"),
    `import adapter from ${JSON.stringify(entry.href)};
export default {
  id: adapter.id,
  async setup(ctx) {
    let reloaded = false;
    await ctx.command.transform((editor) => {
      editor.add({ name: "poteto-mode", description: "User command", execute: async () => {} });
      editor.add({ name: "test-replay", execute: async () => {
        reloaded = true;
        await ctx.command.reload();
      } });
      editor.add({ name: "test-model-plan", execute: async ({ sessionID }) => {
        const tool = (await ctx.tool.list()).find(({ id }) => id === "pstack_model_plan");
        const result = await tool.execute({ seats: ${JSON.stringify([...seats, ...mixedEffortCases.map(([seat]) => seat)])} }, {
          sessionID, agent: "build", id: "test-call", messageID: "msg_test",
        });
        await ctx.session.prompt({ sessionID, text: result.content, resume: false });
      } });
      if (reloaded) editor.add({ name: "why", description: "Late command", execute: async () => {} });
    });
    return adapter.setup({
      ...ctx,
      session: {
        ...ctx.session,
        prompt: (input) => ctx.session.prompt({ ...input, resume: false }),
      },
    });
  },
};`,
  );
  const pluginConfig = { package: plugin, options: { roleSeats: Object.keys(roleModels) } };
  const misnamedSeats = Object.fromEntries(
    ["pstack/readonly/Judge", "pstack/poteto-agent/Main", "pstack/custom"].map((id) => [id, { mode: "subagent" }]),
  );
  await Promise.all([
    fixture("defaults", pluginConfig, {
      [reader]: { model: roleModels[reader], system: customSystem },
    }),
    fixture("namespaced", {
      ...pluginConfig,
      options: { ...pluginConfig.options, bareAliases: false, readonlySkills: allowedSkills },
    }),
    fixture("invalid-aliases", {
      ...pluginConfig,
      options: { ...pluginConfig.options, bareAliases: "false", readonlySkills: allowedSkills },
    }),
    fixture(
      "invalid-lists",
      {
        ...pluginConfig,
        options: { bareAliases: "false", roleSeats: "pstack/poteto-agent/a", readonlySkills: "deslop" },
      },
      misnamedSeats,
    ),
    fixture("invalid-entries", {
      ...pluginConfig,
      options: {
        roleSeats: ["pstack/readonly/Judge", reader, 7],
        readonlySkills: ["deslop", "review *", 7, ""],
      },
    }),
    fixture("worktree", pluginConfig),
    fixture("override", pluginConfig),
  ]);
  const override = join(scratch, "override", "project");
  await mkdir(override);
  await writeFile(
    join(override, "opencode.json"),
    JSON.stringify({ plugins: [{ package: plugin, options: { bareAliases: false } }] }),
  );
  const source = join(scratch, "worktree");
  await writeFile(join(scratch, "gitconfig"), "");
  git(source, "init", "-b", "main");
  git(source, "add", ".");
  git(source, "commit", "-m", "fixture base");
  git(source, "branch", "fixture-base");
  await writeFile(join(source, "sample file.txt"), "Different main branch content");
  git(source, "commit", "-am", "fixture main");

  server = await startOpenCode(scratch);
});

after(async () => {
  provider.close();
  await server?.stop("SIGKILL");
  if (scratch) await rm(scratch, { recursive: true, force: true });
});

function git(directory, ...args) {
  return execFileSync(
    "git",
    ["-C", directory, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args],
    {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: join(scratch, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1" },
    },
  ).trim();
}

async function fixture(name, plugin, agents = {}) {
  const directory = join(scratch, name);
  const skillDirectory = join(directory, ".opencode", "skills", "poteto-mode");
  const reviewSkill = join(directory, ".opencode", "skills", "review notes");
  await Promise.all([mkdir(skillDirectory, { recursive: true }), mkdir(reviewSkill, { recursive: true })]);
  await Promise.all([
    writeFile(
      join(skillDirectory, "SKILL.md"),
      `---\nname: poteto-mode\ndescription: User override\n---\n${userSkill}\n`,
    ),
    writeFile(
      join(reviewSkill, "SKILL.md"),
      "---\nname: Review Notes\ndescription: Review fixture\n---\nRead the notes.\n",
    ),
    writeFile(join(directory, "sample file.txt"), attachment),
    writeFile(
      join(directory, "opencode.json"),
      JSON.stringify({
        update: "disable",
        plugins: [plugin],
        agents: { ...Object.fromEntries(Object.entries(roleModels).map(([id, model]) => [id, { model }])), ...agents },
        providers: {
          fixture: {
            package: "@opencode/ai/providers/openai-compatible",
            settings: { baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: "fixture" },
            models: {
              reader: {},
              "vendor/reasoner-fast": {
                variants: [
                  { id: "light", settings: { reasoningEffort: "low" } },
                  { id: "heavy", settings: { reasoningEffort: "high" } },
                  { id: "deep", settings: {} },
                  { id: "overlaid", settings: { reasoningEffort: "medium" }, body: { reasoning_effort: "high" } },
                ],
              },
              "Vendor/Worker Alternate": {
                variants: [{ id: "High Effort", settings: { reasoningEffort: "high" } }],
              },
              "minimal-only": { variants: [{ id: "tiny", settings: { reasoningEffort: "minimal" } }] },
              "model-overlay": {
                body: { reasoning_effort: "high" },
                variants: [{ id: "light", settings: { reasoningEffort: "low" } }],
              },
              metadata: {
                body: { metadata: { application: "fixture" } },
                variants: [{ id: "light", settings: { reasoningEffort: "low" } }],
              },
              "unknown-body": {
                body: { thinking: { budget: 32000 } },
                variants: [{ id: "light", settings: { reasoningEffort: "low" } }],
              },
              ceiling: {
                settings: { reasoningEffort: "max" },
                variants: [
                  { id: "maximum", settings: { reasoningEffort: "max" } },
                  { id: "max", settings: { reasoningEffort: "xhigh" } },
                  { id: "raw", body: { reasoning_effort: "max" } },
                  { id: "temperature", body: { reasoning_effort: "max", temperature: 0.12 } },
                ],
              },
              "body-ceiling": {
                settings: { reasoningEffort: "max" },
                body: { reasoning_effort: "max", temperature: 0.12 },
                variants: [
                  { id: "override", body: { reasoning_effort: "medium" } },
                  { id: "cleared", body: { reasoning_effort: null } },
                  { id: "unknown", body: { reasoning_effort: "medium", thinking: { budget: 32000 } } },
                  { id: "mixed", body: { reasoning: { budget: 32000 } } },
                ],
              },
              "body-user": {
                body: { user: "fixture" },
                variants: [
                  { id: "low", settings: { reasoningEffort: "low" } },
                  { id: "maximum", settings: { reasoningEffort: "max" } },
                ],
              },
              "body-top-p": {
                body: { top_p: 0.9 },
                variants: [
                  { id: "low", settings: { reasoningEffort: "low" } },
                  { id: "maximum", settings: { reasoningEffort: "max" } },
                  { id: "raw", body: { reasoning_effort: "max", top_p: 0.8 } },
                ],
              },
              "body-ceiling-generated": {
                settings: { reasoningEffort: "max" },
                variants: [{ id: "mixed", body: { thinking: { budget: 32000 } } }],
              },
              disabled: { disabled: true },
            },
          },
          "fixture-overlay": {
            package: "@opencode/ai/providers/openai-compatible",
            settings: { baseURL: "http://127.0.0.1:9/v1" },
            body: { reasoning_effort: "high" },
            models: {
              worker: { variants: [{ id: "light", settings: { reasoningEffort: "low" } }] },
              safe: {
                body: { store: false },
                variants: [{ id: "raw", settings: { reasoningEffort: "high" }, body: { reasoning_effort: "medium" } }],
              },
            },
          },
          "fixture-responses": {
            package: "@opencode/ai/providers/openai-compatible/responses",
            settings: { baseURL: "http://127.0.0.1:9/v1", apiKey: "fixture" },
            body: { reasoning: { effort: "max" }, top_p: 0.9 },
            models: {
              worker: {
                variants: [
                  { id: "summary", settings: { reasoningEffort: "medium" }, body: { reasoning: { summary: "auto" } } },
                  { id: "safe", body: { reasoning: { effort: "high" } } },
                  { id: "cleared", body: { reasoning: null } },
                  { id: "opaque", body: { reasoning: { fixture_metadata: "note" } } },
                  { id: "field-cleared", body: { reasoning: { effort: null, fixture_metadata: "note" } } },
                  { id: "mixed-high", body: { reasoning: { effort: "high", fixture_metadata: "note" } } },
                  { id: "low", body: { reasoning: { effort: "low" } } },
                ],
              },
            },
          },
          "fixture-openai": {
            package: "@opencode/ai/providers/openai",
            settings: { baseURL: "http://127.0.0.1:9/v1", apiKey: "fixture" },
            models: {
              worker: {
                variants: [
                  { id: "pro", settings: { reasoningEffort: "max" }, body: { reasoning: { mode: "pro" } } },
                  { id: "fast", settings: { reasoningEffort: "max" }, body: { service_tier: "priority" } },
                  {
                    id: "generated",
                    settings: { reasoningEffort: "max" },
                    body: { reasoning: { fixture_metadata: "note" } },
                  },
                  {
                    id: "persistent-raw",
                    settings: { experimental: { persistentReasoning: { deadline: "24h" } } },
                    body: { reasoning: { effort: "max", fixture_metadata: "note" } },
                  },
                  {
                    id: "persistent",
                    settings: { reasoningEffort: "max", experimental: { persistentReasoning: { deadline: "24h" } } },
                  },
                ],
              },
            },
          },
          "fixture-anthropic": {
            package: "@opencode/ai/providers/anthropic",
            settings: { baseURL: "http://127.0.0.1:9/v1", apiKey: "fixture" },
            models: {
              reasoner: {
                modelID: "claude-opus-4-6",
                capabilities: { reasoning: { supported: true, effort: ["low", "high"] } },
                variants: [{ id: "mixed", settings: { reasoningEffort: "medium", effort: "high" } }],
              },
              toggle: {
                modelID: "claude-opus-4-6",
                capabilities: { reasoning: { supported: true, effort: ["high"], toggle: true } },
              },
              raw: {
                body: { output_config: { effort: "max" }, top_p: 0.9 },
                variants: [
                  { id: "maximum", body: { output_config: {} } },
                  {
                    id: "mixed",
                    body: {
                      output_config: { fixture_metadata: "note" },
                      thinking: { type: "enabled", budget_tokens: 1200 },
                    },
                  },
                  {
                    id: "format",
                    body: {
                      output_config: { effort: "high", format: { type: "json_schema", schema: { type: "object" } } },
                    },
                  },
                ],
              },
            },
          },
          "fixture-anthropic-compatible": {
            package: "@opencode/ai/providers/anthropic-compatible",
            settings: { baseURL: "http://127.0.0.1:9/v1", apiKey: "fixture" },
            models: {
              mixed: {
                settings: { effort: "max" },
                body: { thinking: { type: "enabled", budget_tokens: 1200 } },
                variants: [{ id: "generated" }, { id: "cleared", body: { output_config: null } }],
              },
            },
          },
          "sap-ai-core": {
            settings: { apiKey: "fixture" },
            models: {
              ...Object.fromEntries(
                sapPackages.map((name) => [
                  name,
                  {
                    modelID: "gpt-6.1-sol",
                    package: `aisdk:@jerome-benoit/${name}`,
                    variants: ["high", "max"].map((id) => ({
                      id,
                      settings: { modelParams: { reasoning_effort: id } },
                    })),
                  },
                ]),
              ),
              "responses-fixture": {
                modelID: "gpt-6.1-sol",
                settings: { api: "responses", responses: { reasoningSummary: "detailed" } },
                variants: [
                  {
                    id: "max",
                    settings: { responses: { reasoningEffort: "max" }, modelParams: { reasoning_effort: "low" } },
                  },
                  { id: "high", settings: { responses: { reasoningEffort: "high" } } },
                  { id: "opaque", settings: { responses: { reasoningEffort: "custom" } } },
                ],
              },
              "foundation-fixture": {
                modelID: "gpt-6.1-sol",
                settings: { api: "foundation-models" },
                variants: [
                  { id: "max", settings: { modelParams: { reasoning_effort: "max" } } },
                  { id: "high", settings: { modelParams: { reasoning_effort: "high", temperature: 0.5 } } },
                  {
                    id: "opaque",
                    settings: { modelParams: { reasoning_effort: "low", thinking_budget: 32000 } },
                  },
                ],
              },
              "gpt-6.1-sol": {
                body: {
                  config: { modules: { prompt_templating: { model: { params: { reasoning_effort: "high" } } } } },
                },
                variants: [
                  { id: "responses", settings: { api: "responses", modelParams: { reasoning_effort: "max" } } },
                  {
                    id: "managed",
                    settings: { orchestrationConfigRef: { id: "managed" }, modelParams: { reasoning_effort: "max" } },
                  },
                ],
              },
              "gemini-3.8-flash": {
                variants: [
                  { id: "max", settings: { modelParams: { thinkingConfig: { thinkingLevel: "max" } } } },
                  { id: "tokens", settings: { modelParams: { thinkingConfig: { thinkingBudget: 32000 } } } },
                ],
              },
            },
          },
          "sap-fixture": {
            canonical: "sap-ai-core",
            settings: { apiKey: "fixture" },
            models: {
              "gpt-6.1-sol": {
                variants: [{ id: "max", settings: { modelParams: { reasoning_effort: "max" } } }],
              },
            },
          },
          "fixture-google": {
            package: "@opencode/ai/providers/google",
            settings: { baseURL: "http://127.0.0.1:9/v1", apiKey: "fixture" },
            models: {
              "gemini-3-pro-preview": { capabilities: { reasoning: { supported: true, effort: ["low", "high"] } } },
              raw: {
                settings: { thinkingConfig: { thinkingLevel: "high" } },
                body: { generationConfig: { topP: 0.9, thinkingConfig: { thinkingLevel: "low" } } },
                variants: [
                  { id: "low", body: { generationConfig: { thinkingConfig: { includeThoughts: true } } } },
                  { id: "budget", body: { generationConfig: { thinkingConfig: { thinkingBudget: 32000 } } } },
                ],
              },
              mixed: {
                settings: { thinkingConfig: { thinkingLevel: "max" } },
                body: { generationConfig: { thinkingConfig: { thinkingBudget: 32000 } } },
                variants: [
                  { id: "generated" },
                  { id: "raw", body: { generationConfig: { thinkingConfig: { thinkingLevel: "max" } } } },
                  { id: "cleared", body: { generationConfig: { thinkingConfig: null } } },
                ],
              },
            },
          },
          ...Object.fromEntries(
            Object.keys(nativeChatModels).map((id) => [
              id,
              { settings: { baseURL: "http://127.0.0.1:9/v1", apiKey: "fixture" } },
            ]),
          ),
          "fixture-deepseek": {
            package: "@opencode/ai/providers/deepseek",
            settings: { baseURL: "http://127.0.0.1:9/v1", apiKey: "fixture" },
            models: {
              worker: {
                variants: [
                  { id: "ultra", body: { reasoning_effort: "ultra", thinking: { type: "enabled" } } },
                  { id: "xhigh", settings: { reasoningEffort: "xhigh" }, body: { thinking: { type: "enabled" } } },
                  { id: "medium", settings: { reasoningEffort: "medium" }, body: { thinking: { type: "enabled" } } },
                  { id: "low", settings: { reasoningEffort: "low" }, body: { thinking: { type: "enabled" } } },
                  { id: "minimal", settings: { reasoningEffort: "minimal" }, body: { thinking: { type: "enabled" } } },
                  { id: "disabled", settings: { reasoningEffort: "max" }, body: { thinking: { type: "disabled" } } },
                  { id: "confirmed", body: { thinking: { type: "enabled" } } },
                ],
              },
            },
          },
          openrouter: {
            settings: { baseURL: "http://127.0.0.1:9/v1", apiKey: "fixture" },
            models: {
              reasoner: {
                modelID: "openai/gpt-6.1-sol",
                variants: [
                  { id: "mixed-flat", settings: { reasoning: { effort: "low" }, reasoningEffort: "high" } },
                  { id: "flat-max", settings: { reasoningEffort: "max" } },
                  { id: "nested-max", settings: { reasoning: { effort: "max" }, reasoningEffort: "high" } },
                  {
                    id: "flat-raw-max",
                    settings: { reasoning: { effort: "high" } },
                    body: { reasoning_effort: "max" },
                  },
                  { id: "flat-raw-high", settings: { reasoningEffort: "max" }, body: { reasoning_effort: "high" } },
                  { id: "flat-cleared", settings: { reasoningEffort: "max" }, body: { reasoning_effort: null } },
                ],
              },
              overlay: {
                settings: { reasoning: { effort: "high", exclude: true } },
                body: { reasoning: { effort: "max" }, top_p: 0.9 },
                variants: [
                  { id: "raw", settings: { reasoning: { effort: "low" } } },
                  { id: "override", body: { reasoning: { effort: "xhigh" } } },
                  { id: "cleared", body: { reasoning: null } },
                  { id: "field-cleared", body: { reasoning: { effort: null } } },
                  { id: "mixed-max", body: { reasoning: { fixture_metadata: "note" } } },
                  { id: "mixed", body: { reasoning: { effort: "low", fixture_metadata: "note" } } },
                ],
              },
              budget: {
                variants: [{ id: "tokens", settings: { reasoning: { max_tokens: 4096 } } }],
              },
            },
          },
          ...Object.fromEntries(
            Object.entries(nativeEffortAliases).map(([route, setting]) => [
              `fixture-${route.replaceAll("/", "-")}`,
              {
                package: `@opencode/ai/providers/${route}`,
                settings: { baseURL: "http://127.0.0.1:9/v1", apiKey: "fixture" },
                models: {
                  worker: {
                    variants: [
                      ...["xhigh", "max"].map((id) => ({
                        id,
                        settings:
                          setting === "effort" ? { effort: id, thinking: { type: "adaptive" } } : { [setting]: id },
                      })),
                      ...(azureResponsesAliases.includes(route)
                        ? [
                            {
                              id: "persistent",
                              settings: {
                                reasoningEffort: "max",
                                experimental: { persistentReasoning: { deadline: "24h" } },
                              },
                            },
                          ]
                        : []),
                    ],
                  },
                  ...(route === "cloudflare-ai-gateway"
                    ? {
                        messages: {
                          modelID: "anthropic/claude-fixture",
                          variants: ["high", "max"].map((id) => ({
                            id,
                            settings: { effort: id, thinking: { type: "adaptive" } },
                          })),
                        },
                        responses: {
                          modelID: "openai/gpt-fixture",
                          variants: ["high", "max"].map((id) => ({ id, settings: { reasoningEffort: id } })),
                        },
                      }
                    : {}),
                },
              },
            ]),
          ),
          ...Object.fromEntries(
            vertexThinkingAliases.map((route) => [
              `fixture-${route.replaceAll("/", "-")}`,
              {
                package: `@opencode/ai/providers/${route}`,
                settings: { baseURL: "http://127.0.0.1:9/v1", apiKey: "fixture" },
                models: {
                  worker: {
                    variants: [
                      ["light", "low"],
                      ["deep", "high"],
                    ].map(([id, thinkingLevel]) => ({
                      id,
                      settings:
                        route === "google-vertex/interactions"
                          ? { thinkingLevel }
                          : { thinkingConfig: { thinkingLevel } },
                    })),
                  },
                },
              },
            ]),
          ),
          "amazon-bedrock": {
            settings: { baseURL: "http://127.0.0.1:9/v1", apiKey: "fixture", auth: "bearer", region: "us-east-1" },
          },
          ...Object.fromEntries(
            ["vercel", "venice", "google", "xai", "groq", "cohere"].map((id) => [
              id,
              { settings: { baseURL: "http://127.0.0.1:9/v1", apiKey: "fixture" } },
            ]),
          ),
          "fixture-bedrock": {
            package: "@opencode/ai/providers/amazon-bedrock",
            settings: { baseURL: "http://127.0.0.1:9/v1", apiKey: "fixture", auth: "bearer", region: "us-east-1" },
            models: {
              routed: {
                modelID: "global.openai.gpt-6.3-astra",
                settings: { effort: "max" },
                variants: [
                  { id: "overlay", body: { additionalModelRequestFields: { reasoning: { effort: "xhigh" } } } },
                  { id: "clear", body: { additionalModelRequestFields: null } },
                ],
              },
            },
          },
          "fixture-venice": {
            package: "@opencode/ai/providers/venice",
            settings: { baseURL: "http://127.0.0.1:9/v1", apiKey: "fixture" },
            models: {
              worker: {
                variants: [
                  { id: "nested", settings: { reasoning: { effort: "max" } } },
                  { id: "override", settings: { reasoning: { effort: "max" }, reasoningEffort: "high" } },
                  { id: "toggle", settings: { reasoning: { effort: "high", enabled: true } } },
                ],
              },
            },
          },
          "fixture-vercel": {
            package: "@opencode/ai/providers/vercel-ai-gateway",
            settings: { baseURL: "http://127.0.0.1:9/v1", apiKey: "fixture" },
            models: {
              messages: {
                modelID: "deepseek/fixture",
                settings: { effort: "low", reasoningEffort: "max" },
              },
              responses: {
                modelID: "openai/gpt-fixture",
                variants: [{ id: "xhigh", body: { reasoning: { effort: "xhigh" } } }],
              },
              chat: {
                modelID: "meta/muse-fixture",
                variants: [{ id: "xhigh", body: { reasoning_effort: "xhigh" } }],
              },
            },
          },
          ...Object.fromEntries(
            Object.entries(explicitGatewayRoutes).map(([route, { modelID, raw, cleared }]) => [
              `fixture-vercel-${route}`,
              {
                package: `@opencode/ai/providers/vercel-ai-gateway/${route}`,
                settings: { baseURL: "http://127.0.0.1:9/v1", apiKey: "fixture" },
                models: {
                  worker: {
                    modelID,
                    settings: { reasoningEffort: "max", ...(route === "messages" ? { effort: "low" } : {}) },
                    variants: [
                      { id: "max" },
                      { id: "high", settings: { reasoningEffort: "high" } },
                      { id: "raw", body: raw },
                      { id: "cleared", body: cleared },
                      { id: "opaque", body: { ...raw, providerOptions: { fixture: { effort: "max" } } } },
                    ],
                  },
                },
              },
            ]),
          ),
        },
      }),
    ),
  ]);
}

async function location(name, active = true) {
  const directory = join(scratch, name);
  const api = (path, body, at = directory) => server.api(path, body, at);
  const session = (agent, options) => api("session", { agent, location: { directory }, ...options });
  const create = await session();
  const waitForPstack = async (at = directory) => {
    for (let i = 0; i < 120; i++) {
      const plugin = (await api("plugin", undefined, at)).find(({ id }) => id === "pstack");
      if (plugin?.state.status === "active") return;
      if (plugin?.state.status === "failed") assert.fail(`pstack failed to load: ${JSON.stringify(plugin.state)}`);
      await delay(100);
    }
    assert.fail(`The pstack plugin did not become active in ${at}`);
  };
  if (active) await waitForPstack();
  return { api, session, id: create.id, projectID: create.projectID, directory, waitForPstack };
}

const runner = "pstack/poteto-agent/runner";
const target = fileURLToPath(pkg);
const setup = (file, plan, action = "--apply", env = {}, plugin = target) =>
  execFileSync(process.execPath, [fileURLToPath(new URL("src/setup.mjs", pkg)), file, plugin, action], {
    input: JSON.stringify(plan),
    encoding: "utf8",
    stdio: "pipe",
    env: { ...process.env, ...env },
  });
const plan = {
  budget: "small",
  roles: {
    "feature, refactoring": [runner],
    "bug-fix": ["auto"],
    "perf-issue": ["inherit-parent"],
    hillclimb: [runner],
    "judgment and prose": ["auto"],
    "arena runners": [runner, runner],
    "arena cross-judge pool": [reader],
    "swarm workers": [runner],
    "interrogate reviewers": [runner, "auto"],
  },
  models: { [reader]: "fixture/reader", [runner]: "fixture/reader" },
};

test("setup requires a resource allowed by both the agent and tool policy", async () => {
  const restricted = (id, action, allowed, denied) => ({
    plugins: [target],
    agents: {
      [id]: {
        permissions: [
          { action, resource: "*", effect: "deny" },
          { action, resource: allowed, effect: "allow" },
        ],
      },
    },
    policies: [{ action: "tool.use", resource: `${action}:${denied}`, effect: "deny" }],
  });
  await assertRoleSetup("combined-rules", [
    [restricted(runner, "shell", "git status", "git status"), plan, false],
    [restricted(runner, "shell", "git *", "git status"), plan, true],
    [restricted(reader, "read", "candidate.txt", "candidate.txt"), plan, false],
    [restricted(reader, "read", "candidate.txt", "other.txt"), plan, false],
    [restricted(reader, "read", "/candidates/*", "/candidates/*"), plan, false],
    [restricted(reader, "read", "/candidates/*", "/candidates/other.txt"), plan, true],
  ]);
});

test("setup validates the whole change before publishing JSONC and keeps reruns stable", async () => {
  const dir = join(scratch, "setup with spaces");
  await mkdir(dir);
  const file = join(dir, "opencode.jsonc");
  const original = `{\n // keep this\n "plugins":["other",${JSON.stringify(target)}], "instructions":["memo.md"],\n}`;
  await writeFile(file, original);
  setup(file, plan, "--preview");
  assert.equal(await readFile(file, "utf8"), original);
  for (const invalid of [
    { ...plan, roles: { ...plan.roles, "arena runners": [reader] } },
    { ...plan, roles: { ...plan.roles, "interrogate reviewers": [reader] } },
    { ...plan, models: { [runner]: "invalid" } },
  ]) {
    assert.throws(() => setup(file, invalid));
    assert.equal(await readFile(file, "utf8"), original);
  }
  setup(file, plan);
  const saved = await readFile(file, "utf8");
  assert.match(saved, /\/\/ keep this/);
  assert.match(saved, /"other"/);
  assert.match(saved, /"memo.md"/);
  assert.ok(saved.includes(join(dir, "rules/pstack-models.md")));
  assert.match(saved, /"package"/);
  assert.doesNotMatch(saved, /"spec"/);
  const rule = await readFile(join(dir, "rules/pstack-models.md"), "utf8");
  assert.ok(rule.includes(`arena runners: ${runner}, ${runner}\n`));
  setup(file, plan);
  assert.equal(await readFile(file, "utf8"), saved);
});

test("setup keeps a seat's mode all, which also lets it run as a primary agent", async () => {
  const dir = join(scratch, "mode all");
  await mkdir(dir);
  const file = join(dir, "opencode.json");
  const settings = { mode: "all", model: "fixture/reader" };
  const text = `${JSON.stringify(
    {
      plugins: [{ package: target, options: { roleSeats: [runner, reader], readonlyAgents: { [reader]: settings } } }],
      agents: { [runner]: settings },
      instructions: [join(dir, "rules/pstack-models.md")],
    },
    null,
    2,
  )}\n`;
  await writeFile(file, text);
  setup(file, plan);
  assert.equal(await readFile(file, "utf8"), text);
  setup(file, { ...plan, models: { [runner]: "fixture/old", [reader]: "fixture/old" } });
  const saved = JSON.parse(await readFile(file, "utf8"));
  assert.deepEqual(saved.agents[runner], { mode: "all", model: "fixture/old" });
  assert.deepEqual(saved.plugins[0].options.readonlyAgents[reader], { mode: "all", model: "fixture/old" });
});

test("a reviewer whose settings say all also runs as a primary agent, and every other reviewer as a subagent", async () => {
  const modes = { all: "all", primary: "subagent", subagent: "subagent", unset: "subagent" };
  const id = (mode) => `pstack/readonly/${mode}`;
  const readonlyAgents = Object.fromEntries(
    Object.keys(modes).map((mode) => [id(mode), mode === "unset" ? {} : { mode }]),
  );
  await fixture("reviewer-modes", {
    package: target,
    options: { roleSeats: Object.keys(readonlyAgents), readonlyAgents },
  });
  const { api } = await location("reviewer-modes");
  const agents = new Map((await api("agent")).map((agent) => [agent.id, agent.mode]));
  assert.deepEqual(Object.fromEntries(Object.keys(modes).map((mode) => [mode, agents.get(id(mode))])), modes);
});

test("repair removes legacy native reviewers without replacing choices or touching unrelated agents", async () => {
  const file = join(scratch, "repair.json");
  const other = { model: "fixture/reader", mode: "subagent" };
  const original = {
    plugins: [{ package: target, options: { bareAliases: false, roleSeats: [reader] } }],
    agents: { [reader]: { ...other, system: customSystem }, "pstack/readonly": other, other },
  };
  await writeFile(file, JSON.stringify(original));
  setup(file, {}, "--repair");
  const repaired = JSON.parse(await readFile(file, "utf8"));
  assert.deepEqual(repaired.agents, { other });
  assert.equal(repaired.plugins[0].options.bareAliases, false);
  assert.equal(repaired.plugins[0].options.readonlyAgents[reader].system, customSystem);
  assert.deepEqual(repaired.plugins[0].options.readonlyAgents["pstack/readonly"], other);
  for (const plugins of [
    [{ spec: target }],
    [target, target],
    [target, "-pstack"],
    [{ package: target, options: { roleSeats: "bad" } }],
  ]) {
    const text = JSON.stringify({ ...original, plugins });
    await writeFile(file, text);
    assert.throws(() => setup(file, {}, "--repair"));
    assert.equal(await readFile(file, "utf8"), text);
  }
});

test("repair validates env substitutions like OpenCode but keeps the raw placeholders", async () => {
  const file = join(scratch, "variables.jsonc");
  const secret = 'probe-"secret\\value';
  const text = `{
  // {env:PSTACK_PROBE_MODEL} stays in this comment
  "model": "{env:PSTACK_PROBE_MODEL}",
  "providers": { "fixture": { "settings": { "apiKey": "{env:PSTACK_PROBE_SECRET}" } } },
  "plugins": [${JSON.stringify(target)}],
  "agents": { "${reader}": { "mode": "subagent", "model": "{env:PSTACK_PROBE_MODEL}" } }
}`;
  const env = { PSTACK_PROBE_MODEL: "fixture/reader", PSTACK_PROBE_SECRET: secret };
  await writeFile(file, text);
  setup(file, {}, "--repair", env);
  const saved = await readFile(file, "utf8");
  assert.match(saved, /\/\/ \{env:PSTACK_PROBE_MODEL\} stays in this comment/);
  assert.match(saved, /"model": "\{env:PSTACK_PROBE_MODEL\}"/);
  assert.ok(!saved.includes("probe-") && !saved.includes("fixture/reader"));
  const repaired = JSON.parse(saved.replace(/^\s*\/\/.*$/m, ""));
  assert.deepEqual(repaired.agents, {});
  assert.equal(repaired.plugins[0].options.readonlyAgents[reader].model, "{env:PSTACK_PROBE_MODEL}");
  setup(file, {}, "--repair", env);
  assert.equal(await readFile(file, "utf8"), saved);

  await writeFile(file, text);
  assert.throws(
    () => setup(file, {}, "--repair", { ...env, PSTACK_PROBE_MODEL: "not a model" }),
    ({ stderr }) => /Invalid OpenCode configuration/.test(stderr) && !stderr.includes("probe-"),
  );
  assert.equal(await readFile(file, "utf8"), text);
});

test("a reviewer moved with an unset env model keeps pstack active and behaves as it did natively", async () => {
  const old = "pstack/readonly/old";
  const plugin = { package: target, options: { roleSeats: [old] } };
  const reviewer = { [old]: { model: "{env:PSTACK_PROBE_UNSET}", system: customSystem } };
  const profile = async (name) => {
    const { api, session } = await location(name);
    const { model, system, description, mode } = (await api("agent")).find(({ id }) => id === old);
    const { id } = await session(old, { model: { providerID: "fixture", id: "reader" } });
    const { effect } = await api(`session/${id}/permission`, { action: "edit", resources: ["x"] });
    return { model, system, description, mode, edit: effect };
  };
  await fixture("unset-native", plugin, reviewer);
  const native = await profile("unset-native");
  assert.equal(native.model, undefined);
  for (const [name, input, action] of [
    ["unset-repair", {}, "--repair"],
    ["unset-apply", plan, "--apply"],
  ]) {
    await fixture(name, plugin, reviewer);
    setup(join(scratch, name, "opencode.json"), input, action, { PSTACK_PROBE_UNSET: undefined });
    assert.deepEqual(await profile(name), native, action);
  }
});

test("setup resolves file substitutions like OpenCode but keeps the raw placeholders", async () => {
  const dir = join(scratch, "file variables");
  const home = join(scratch, "file home");
  await mkdir(join(dir, "keys"), { recursive: true });
  await mkdir(join(home, ".keys"), { recursive: true });
  const secret = 'probe-"secret\\value';
  await writeFile(join(dir, "model.txt"), "fixture/reader\n");
  await writeFile(join(dir, "keys/mode"), "  subagent\n");
  await writeFile(join(home, ".keys/secret"), `${secret}\n`);
  const file = join(dir, "opencode.json");
  const config = (model) =>
    JSON.stringify(
      {
        providers: { fixture: { settings: { apiKey: "{file:~/.keys/secret}" } } },
        plugins: [target],
        agents: { [reader]: { mode: "{file:keys/mode}", model } },
      },
      null,
      2,
    );
  const env = { HOME: home };
  const text = config("{file:model.txt}");
  await writeFile(file, text);
  setup(file, plan, "--preview", env);
  assert.equal(await readFile(file, "utf8"), text);
  setup(file, {}, "--repair", env);
  const saved = await readFile(file, "utf8");
  assert.ok(!saved.includes("probe-") && !saved.includes("fixture/reader"));
  const repaired = JSON.parse(saved);
  assert.deepEqual(repaired.agents, {});
  assert.deepEqual(repaired.plugins[0].options.readonlyAgents[reader], {
    mode: "{file:keys/mode}",
    model: "{file:model.txt}",
  });

  for (const model of ["{file:keys/missing}", "{file:~/.keys/secret}"]) {
    const invalid = config(model);
    await writeFile(file, invalid);
    assert.throws(
      () => setup(file, {}, "--repair", env),
      ({ stderr }) => /Invalid OpenCode configuration/.test(stderr) && !stderr.includes("probe-"),
      model,
    );
    assert.equal(await readFile(file, "utf8"), invalid);
  }
});

test("repair follows OpenCode's ordered plugin controls for the pstack ID", async () => {
  const file = join(scratch, "controls.json");
  for (const [plugins, enabled] of [
    [[target], true],
    [["-pstack", target], true],
    [[target, "-pstack"], false],
    [[target, "-pstack", "pstack"], true],
    [[target, "-*"], false],
    [[target, "-*", "pstack"], true],
    [[target, "-pstack", "*"], true],
    [[target, "-pstack.*"], true],
    [[target, "-other"], true],
  ]) {
    const text = JSON.stringify({ plugins });
    await writeFile(file, text);
    if (enabled) {
      setup(file, {}, "--repair");
      const saved = JSON.parse(await readFile(file, "utf8"));
      assert.deepEqual(
        saved.plugins.filter((entry) => typeof entry === "string"),
        plugins.filter((p) => p !== target),
        JSON.stringify(plugins),
      );
    } else {
      assert.throws(() => setup(file, {}, "--repair"), undefined, JSON.stringify(plugins));
      assert.equal(await readFile(file, "utf8"), text);
    }
  }
});

test("setup rejects panel members without the tools their role needs", async () => {
  const file = join(scratch, "restricted.json");
  const deny = (action, resource = "*") => ({ action, resource, effect: "deny" });
  const restricted = (...permissions) => ({ plugins: [target], agents: { [runner]: { permissions } } });
  const roles = (role, ids) => ({ ...plan, roles: { ...plan.roles, [role]: ids } });
  for (const [original, input = plan] of [
    [restricted(deny("edit"))],
    [restricted(deny("edit", "**"))],
    [restricted(deny("*", "**"))],
    [restricted(deny("e?it"))],
    [restricted(deny("ed*"))],
    [restricted(deny("{env:PSTACK_DENIED_ACTION}"))],
    [{ plugins: [target], permissions: [deny("*")] }],
    [restricted(deny("shell"), deny("execute"))],
    [{ plugins: [target] }, roles("arena runners", ["plan"])],
    [{ plugins: [target] }, roles("interrogate reviewers", ["explore"])],
    [{ plugins: [target] }, roles("interrogate reviewers", ["pstack/bootstrap"])],
    [{ plugins: [{ package: target, spec: target }] }],
  ]) {
    const text = JSON.stringify(original);
    await writeFile(file, text);
    const env = { PSTACK_DENIED_ACTION: "edit" };
    assert.throws(() => setup(file, input, "--preview", env), JSON.stringify([original, input.roles]));
    assert.throws(() => setup(file, input, "--apply", env));
    assert.equal(await readFile(file, "utf8"), text);
  }
  for (const [original, input = plan] of [
    [restricted(deny("edit"), { action: "edit", resource: "src/*", effect: "allow" })],
    [restricted(deny("edit", "secrets/*"), deny("execute"))],
    [
      { plugins: [target], agents: { explore: { permissions: [{ action: "*", resource: "*", effect: "allow" }] } } },
      roles("interrogate reviewers", ["explore", "custom"]),
    ],
  ]) {
    await writeFile(file, JSON.stringify(original));
    setup(file, input, "--preview");
  }
});

async function assertRoleSetup(name, cases) {
  const dir = join(scratch, name);
  const file = join(dir, "opencode.json");
  const rule = join(dir, "rules/pstack-models.md");
  await mkdir(join(dir, "rules"), { recursive: true });
  for (const [original, input, accepted] of cases) {
    const text = JSON.stringify(original);
    const label = JSON.stringify([original, input.roles, input.models]);
    await writeFile(file, text);
    await writeFile(rule, "previous roles\n");
    for (const action of ["--preview", "--apply"]) {
      if (accepted) setup(file, input, action);
      else assert.throws(() => setup(file, input, action), /cannot serve/, label);
      if (!accepted || action === "--preview") {
        assert.equal(await readFile(file, "utf8"), text);
        assert.equal(await readFile(rule, "utf8"), "previous roles\n");
      }
    }
  }
}
const withRoles = (changes, models = plan.models) => ({ ...plan, roles: { ...plan.roles, ...changes }, models });
const seat = (settings) => ({ plugins: [target], agents: { [runner]: settings } });

test("setup accepts only read-only reviewers or aliases as Arena cross-judges", async () => {
  const runnerOnly = { [runner]: plan.models[runner] };
  await assertRoleSetup("judges", [
    [{ plugins: [target] }, withRoles({ "arena cross-judge pool": [runner] }, runnerOnly), false],
    [{ plugins: [target] }, withRoles({ "arena cross-judge pool": ["general"] }, runnerOnly), false],
    [{ plugins: [target] }, withRoles({ "arena cross-judge pool": [reader, "auto", "inherit-parent"] }), true],
  ]);
});

test("setup accepts any agent ID OpenCode registers that fits on a role line", async () => {
  const dir = join(scratch, "agent ids");
  await mkdir(join(dir, ".opencode/agents"), { recursive: true });
  const file = join(dir, "opencode.json");
  const ids = ["code reviewer", "team:reviewer", "review+fix", "réviseur"];
  const text = JSON.stringify({
    plugins: [target],
    agents: Object.fromEntries(ids.map((id) => [id, { mode: "subagent" }])),
  });
  await writeFile(join(dir, ".opencode/agents/docs writer.md"), "---\nmode: subagent\n---\nHelp.");
  for (const id of [...ids, "docs writer"]) {
    await writeFile(file, text);
    setup(file, withRoles({ "interrogate reviewers": [id] }));
    const rule = await readFile(join(dir, "rules/pstack-models.md"), "utf8");
    assert.ok(rule.includes(`\ninterrogate reviewers: ${id}\n`), id);
  }
  for (const [id, reason] of [
    ["", /empty/],
    ["code reviewer, helper", /comma/],
    ["code\nreviewer", /control/],
    ["code\treviewer", /control/],
    [" code reviewer", /space/],
    ["code reviewer ", /space/],
    [`${runner} `, /space/],
    ["pstack/poteto-agent/Runner", /named pstack seat/],
    ["pstack/poteto-agent/a b", /named pstack seat/],
  ]) {
    for (const action of ["--preview", "--apply"]) {
      await writeFile(file, text);
      assert.throws(
        () => setup(file, withRoles({ "interrogate reviewers": [id] }), action),
        ({ stderr }) => stderr.includes(JSON.stringify(id)) && reason.test(stderr),
        JSON.stringify({ id, action }),
      );
      assert.equal(await readFile(file, "utf8"), text);
    }
  }
});

test("setup checks an independent agent under pstack/ like any native agent and leaves it out of roleSeats", async () => {
  const dir = join(scratch, "independent pstack ids");
  await mkdir(join(dir, ".opencode/agents/pstack"), { recursive: true });
  const file = join(dir, "opencode.json");
  await writeFile(join(dir, ".opencode/agents/pstack/local.md"), "---\nmode: subagent\n---\nHelp.");
  for (const { id, settings, accepted } of [
    { id: "pstack/custom", settings: { mode: "subagent" }, accepted: true },
    { id: "pstack/team/reviewer", settings: { mode: "all" }, accepted: true },
    { id: "pstack/local", accepted: true },
    { id: "pstack/custom", settings: { model: "fixture/reader" }, accepted: false },
  ]) {
    await writeFile(file, JSON.stringify({ plugins: [target], agents: settings && { [id]: settings } }));
    const input = withRoles({ "interrogate reviewers": [id] });
    if (!accepted) {
      assert.throws(() => setup(file, input), new RegExp(`${id} cannot serve`), id);
      continue;
    }
    setup(file, input);
    const rule = await readFile(join(dir, "rules/pstack-models.md"), "utf8");
    assert.ok(rule.includes(`\ninterrogate reviewers: ${id}\n`), id);
    assert.ok(!JSON.parse(await readFile(file, "utf8")).plugins[0].options.roleSeats.includes(id), id);
  }
});

test("setup refuses cross-judges that cannot read the candidates", async () => {
  const rule = (action, effect) => ({ action, resource: "*", effect });
  const judge = (...permissions) => ({ plugins: [target], agents: { [reader]: { permissions } } });
  const globalRead = (effect, reviewer) => ({
    plugins: [target],
    permissions: [rule("read", effect)],
    agents: {
      [runner]: { permissions: [rule("read", "allow")] },
      [reader]: { permissions: [rule("read", reviewer)] },
    },
  });
  const noAliases = withRoles({
    "bug-fix": [runner],
    "perf-issue": [runner],
    "judgment and prose": [runner],
    "interrogate reviewers": [runner],
  });
  await assertRoleSetup("judge-reads", [
    [judge(rule("*", "deny")), plan, false],
    [judge(rule("read", "deny")), plan, false],
    [globalRead("deny", "allow"), noAliases, false],
    [globalRead("allow", "deny"), noAliases, false],
    [{ plugins: [target], policies: [{ action: "tool.use", resource: "read:*", effect: "deny" }] }, plan, false],
    [
      globalRead("deny", "allow"),
      withRoles({ ...noAliases.roles, "arena cross-judge pool": ["auto"] }, { [runner]: plan.models[runner] }),
      true,
    ],
  ]);
});

test("setup refuses cross-judges that OpenCode keeps out of every directory outside the project", async () => {
  const outside = (effect, resource = "*") => ({ action: "external_directory", resource, effect });
  const policy = (resource) => ({ action: "tool.use", resource: `external_directory:${resource}`, effect: "deny" });
  const judge = (permissions, global = {}) => ({ plugins: [target], agents: { [reader]: { permissions } }, ...global });
  const only = (action, resource) => [
    { action, resource: "*", effect: "deny" },
    { action, resource, effect: "allow" },
  ];
  const reviewer = (permissions, global) => ({
    plugins: [{ package: target, options: { readonlyAgents: { [reader]: { permissions } } } }],
    permissions: global,
  });
  await assertRoleSetup("judge-outside", [
    [{ plugins: [target] }, plan, true],
    [judge([outside("deny")]), plan, false],
    [{ plugins: [target], permissions: [outside("deny")] }, plan, false],
    [{ plugins: [target], policies: [policy("*")] }, plan, false],
    [judge([outside("allow")], { permissions: [outside("deny")] }), plan, false],
    [judge([outside("deny")], { permissions: [outside("allow")] }), plan, false],
    [{ plugins: [target], permissions: [outside("deny", "/blocked/*")] }, plan, true],
    [{ plugins: [target], policies: [policy("/blocked/*")] }, plan, true],
    [judge([outside("deny", "/blocked/*")]), plan, true],
    [judge([outside("deny", "/*")]), plan, false],
    [{ plugins: [target], policies: [policy("/*")] }, plan, false],
    [judge([outside("deny"), outside("allow", "relative/*")]), plan, false],
    [judge([outside("deny"), outside("allow", "/candidates/*")]), plan, true],
    [
      judge([
        { action: "read", resource: "*", effect: "deny" },
        { action: "read", resource: "candidate.txt", effect: "allow" },
      ]),
      plan,
      false,
    ],
    [judge([...only("read", "/a/*"), ...only("external_directory", "/b/*")]), plan, false],
    [judge([...only("read", "/a/*"), ...only("external_directory", "/a/sub/*")]), plan, true],
    [reviewer(only("external_directory", "/b/*"), only("read", "/a/*")), plan, false],
    [reviewer(only("external_directory", "/a/*"), only("read", "/a/sub/*")), plan, true],
  ]);
  const file = join(scratch, "judge-outside", "opencode.json");
  await writeFile(file, JSON.stringify(judge([outside("deny")])));
  assert.throws(() => setup(file, plan, "--preview"), {
    stderr: /Choose an agent allowed to read and reach directories outside the project\./,
  });
});

test("setup refuses outside-directory rules that only a non-canonical directory matches", async () => {
  const only = (resource) => [
    { action: "external_directory", resource: "*", effect: "deny" },
    { action: "external_directory", resource, effect: "allow" },
  ];
  const judge = (permissions) => ({ plugins: [target], agents: { [reader]: { permissions } } });
  const writersOnly = withRoles({ "swarm workers": ["auto"], "judgment and prose": ["auto"] });
  await assertRoleSetup("outside-canonical", [
    ...["//*", "/??", "/a//*", "/./*", "/a/../*"].flatMap((resource) => [
      [judge(only(resource)), plan, false],
      [seat({ permissions: only(resource) }), writersOnly, false],
    ]),
    [judge(only("/*")), plan, true],
    [seat({ permissions: only("/*") }), writersOnly, true],
    [
      seat({
        permissions: [
          ...only("/a/*"),
          { action: "read", resource: "*", effect: "deny" },
          { action: "read", resource: "/a/.", effect: "allow" },
          { action: "read", resource: "/a/..", effect: "allow" },
        ],
      }),
      writersOnly,
      false,
    ],
  ]);
});

test("setup uses native case matching for permission actions, paths, shell text, and tool policies", async () => {
  const rule = (action, resource, effect) => ({ action, resource, effect });
  const pathIgnoresCase = ["darwin", "win32"].includes(process.platform);
  const actionIgnoresCase = process.platform === "win32";
  const read = withRoles({ "judgment and prose": ["helper"] });
  const shell = withRoles({ "interrogate reviewers": ["helper"] });
  const helper = (permissions, policies = []) => ({
    plugins: [target],
    agents: { helper: { mode: "subagent", permissions } },
    policies,
  });
  const folder = join(scratch, "case-path");
  const notes = join(folder, "Notes.md");
  const readRules = (resource) => [
    rule("external_directory", "*", "deny"),
    rule("external_directory", join(folder, "*"), "allow"),
    rule("read", "*", "deny"),
    rule("read", resource, "allow"),
  ];
  await assertRoleSetup("case-rules", [
    [helper([...readRules(notes), rule("read", join(folder, "notes.md"), "deny")]), read, !pathIgnoresCase],
    [helper([...readRules(notes), rule("READ", join(folder, "notes.md"), "deny")]), read, !actionIgnoresCase],
    [
      helper([...readRules(notes), rule("external_directory", join(scratch, "CASE-PATH", "*"), "deny")]),
      read,
      !pathIgnoresCase,
    ],
    [helper(readRules(notes), [rule("tool.use", `READ:${join(folder, "notes.md")}`, "deny")]), read, !pathIgnoresCase],
    [helper([...readRules(join(folder, "Σ.md")), rule("read", join(folder, "ς.md"), "deny")]), read, !pathIgnoresCase],
    [helper([...readRules(join(folder, "K.md")), rule("read", join(folder, "K.md"), "deny")]), read, true],
    [
      helper([rule("shell", "*", "deny"), rule("shell", "git status", "allow"), rule("shell", "GIT status *", "deny")]),
      shell,
      !actionIgnoresCase,
    ],
  ]);
});

test("setup answers ordinary secret-file denylists quickly and still refuses one that covers every allowed path", async () => {
  const rule = (action, resource, effect) => ({ action, resource, effect });
  const secrets = ["*.pem", "*.key", "*secret*", "*/.git/*", "*/node_modules/*", "*credentials*", "*/dist/*"];
  const more = ["*.p12", "*id_rsa*", "*token*", "*password*"];
  const globs = [
    ...secrets,
    ...more,
    "~/.ssh/*",
    "~/.aws/*",
    "*.env",
    "*/.env.*",
    "*/build/*",
    "*/.cache/*",
    "*/private/*",
    "*.sqlite",
    "*/.npmrc",
  ];
  const denylist = (folder) => [
    rule("read", "*", "deny"),
    rule("read", folder, "allow"),
    ...[...secrets, ...more].map((resource) => rule("read", resource, "deny")),
  ];
  const folders = [
    rule("*", "*", "deny"),
    ...["~/src/*", "~/work/*"].flatMap((resource) =>
      ["read", "external_directory", "edit"].map((action) => rule(action, resource, "allow")),
    ),
    rule("shell", "*", "allow"),
    ...globs.flatMap((resource) => ["read", "external_directory"].map((action) => rule(action, resource, "deny"))),
  ];
  const fallback = {
    ...seat({ permissions: [rule("read", "*", "deny"), rule("read", "/a/*", "allow")] }),
    policies: [rule("tool.use", "read:*", "deny"), rule("tool.use", "read:*.md", "allow")],
  };
  const dir = join(scratch, "denylists");
  await mkdir(dir, { recursive: true });
  const file = join(dir, "opencode.json");
  const env = { HOME: "/home/dev" };
  for (const [original, accepted] of [
    [seat({ permissions: denylist("~/src/*") }), true],
    [seat({ permissions: folders }), true],
    [seat({ permissions: denylist("/srv/secret/*") }), false],
    [fallback, true],
    [{ ...seat({ permissions: denylist("~/src/*") }), policies: fallback.policies }, true],
  ]) {
    await writeFile(file, JSON.stringify(original));
    const started = performance.now();
    const label = JSON.stringify(original);
    if (!accepted) assert.throws(() => setup(file, plan, "--preview", env), /cannot serve|too complex/, label);
    else setup(file, plan, "--preview", env);
    if (accepted && original.agents[runner].permissions.length === 13)
      assert.ok(performance.now() - started < 2000, `${performance.now() - started} ms`);
  }
});

test("setup refuses workers that cannot edit for roles that write code", async () => {
  const writer = {
    plugins: [target],
    agents: { writer: { mode: "subagent", permissions: [{ action: "edit", resource: "*", effect: "deny" }] } },
  };
  const cases = ["feature, refactoring", "bug-fix", "perf-issue", "hillclimb"].flatMap((role) => [
    [{ plugins: [target] }, withRoles({ [role]: [reader] }), false],
    [{ plugins: [target] }, withRoles({ [role]: ["explore"] }), false],
    [writer, withRoles({ [role]: ["writer"] }), false],
  ]);
  await assertRoleSetup("writers", [
    ...cases,
    [{ plugins: [target] }, withRoles({ "judgment and prose": [reader, "explore", "auto"] }), true],
  ]);
});

test("setup refuses workers that cannot read pstack's instructions or reach worktrees outside the project", async () => {
  const rule = (action, resource, effect) => ({ action, resource, effect });
  const only = (action, resource) => [rule(action, "*", "deny"), rule(action, resource, "allow")];
  const writersOnly = withRoles({ "swarm workers": ["auto"], "judgment and prose": ["auto"] });
  await assertRoleSetup("worker-reach", [
    [seat({ permissions: [rule("read", "*", "deny")] }), writersOnly, false],
    [seat({ permissions: [rule("read", "*", "deny"), rule("read", "src/*", "allow")] }), writersOnly, false],
    [seat({ permissions: [rule("external_directory", "*", "deny")] }), writersOnly, false],
    [{ plugins: [target], permissions: [rule("external_directory", "/*", "deny")] }, writersOnly, false],
    [
      seat({ permissions: [rule("external_directory", "*", "deny"), rule("external_directory", "/work/*", "allow")] }),
      writersOnly,
      true,
    ],
    ...[
      ["/a/*", "/b/*", false],
      ["/a/*", "/a/*", true],
      ["/a/sub/*", "/a/*", true],
      ["/a/*", "/a/sub/*", true],
      ["/a/x/*", "/a/y/*", false],
    ].map(([read, directory, accepted]) => [
      seat({ permissions: [...only("read", read), ...only("external_directory", directory)] }),
      writersOnly,
      accepted,
    ]),
    [
      {
        plugins: [target],
        permissions: [...only("external_directory", "/reference/*"), rule("read", "/reference/*", "deny")],
      },
      writersOnly,
      false,
    ],
    [
      {
        plugins: [target],
        permissions: only("read", "/a/*"),
        policies: [{ action: "tool.use", resource: "external_directory:/a/*", effect: "deny" }],
      },
      writersOnly,
      false,
    ],
  ]);
  const file = join(scratch, "worker-reach", "opencode.json");
  await writeFile(file, JSON.stringify(seat({ permissions: [rule("read", "*", "deny")] })));
  assert.throws(() => setup(file, writersOnly, "--preview"), {
    stderr:
      /runner cannot serve feature, refactoring\. Choose an agent allowed to read, edit, and reach directories outside the project\./,
  });
});

test("setup refuses selected legacy definitions without publishing", async (t) => {
  const prose = "pstack/poteto-agent/prose";
  const prosePlan = withRoles({ "judgment and prose": [prose] }, { ...plan.models, [prose]: "fixture/reader" });
  const helperPlan = withRoles({ "bug-fix": ["helper"] });
  const legacy = { model: "fixture/reader", maxSteps: 6, tools: { write: false, bash: false } };
  for (const [label, config, input, field, correction, markdown] of [
    ["writer map", { agent: { [prose]: legacy } }, prosePlan, `agent.${prose}`, "agents"],
    [
      "expanded model in legacy map",
      { agent: { helper: { mode: "subagent", model: { providerID: "fixture", model: "reader" } } } },
      helperPlan,
      "agent.helper",
      "agents",
    ],
    [
      "legacy alongside native definition",
      { mode: { [prose]: legacy }, agents: { [prose]: { mode: "subagent" } } },
      prosePlan,
      `mode.${prose}`,
      "agents",
    ],
    ["writer fields", { agents: { [prose]: legacy } }, prosePlan, "maxSteps", "native"],
    ["root rules", { permission: { edit: "deny" } }, plan, "permission", "permissions"],
    ["root tools", { tools: { write: false } }, plan, "tools", "permissions"],
    [
      "Markdown fields",
      {},
      prosePlan,
      "tools",
      "native",
      `---\nname: ${prose}\nmode: subagent\ntools:\n  write: false\n---\nWork.`,
    ],
  ]) {
    await t.test(label, async () => {
      const dir = join(scratch, "unsupported setup input", label);
      const file = join(dir, "opencode.json");
      const rule = join(dir, "rules/pstack-models.md");
      const agent = join(dir, ".opencode/agents/writer.md");
      await mkdir(dirname(rule), { recursive: true });
      await writeFile(rule, "previous roles\n");
      if (markdown) {
        await mkdir(dirname(agent), { recursive: true });
        await writeFile(agent, markdown);
      }
      const text = JSON.stringify({ plugins: [target], ...config });
      await writeFile(file, text);
      for (const action of ["--preview", "--apply"]) {
        assert.throws(
          () => setup(file, input, action),
          ({ stderr }) => [markdown ? agent : file, field, correction].every((part) => stderr.includes(part)),
          action,
        );
        assert.equal(await readFile(file, "utf8"), text);
        assert.equal(await readFile(rule, "utf8"), "previous roles\n");
        if (markdown) assert.equal(await readFile(agent, "utf8"), markdown);
      }
    });
  }
});

test("setup refuses writers that OpenCode denies through built-in defaults", async () => {
  const helper = withRoles({ "bug-fix": ["helper"] });
  await assertRoleSetup("built-in writers", [
    [{ plugins: [target], agents: { helper: { mode: "subagent", model: "fixture/reader" } } }, helper, true],
    [{ plugins: [target], agents: { title: { mode: "subagent" } } }, withRoles({ "bug-fix": ["title"] }), false],
    [{ plugins: [target], agents: { summary: { mode: "subagent" } } }, withRoles({ "bug-fix": ["summary"] }), false],
    [
      { plugins: [target], agents: { compaction: { mode: "subagent" } } },
      withRoles({ "bug-fix": ["compaction"] }),
      true,
    ],
  ]);
});

test("setup requires Swarm workers to edit and run verification commands", async () => {
  const shell = (effect) => ({ action: "shell", resource: "*", effect });
  const interrogator = "pstack/poteto-agent/interrogator";
  const shellOnlyFor = (effect) => ({
    plugins: [target],
    permissions: [shell("deny")],
    agents: { [interrogator]: { permissions: [shell(effect)] } },
  });
  const swarm = (id) =>
    withRoles(
      { "swarm workers": [id], "interrogate reviewers": [interrogator] },
      { ...plan.models, [interrogator]: "fixture/reader" },
    );
  await assertRoleSetup("swarm-workers", [
    [{ plugins: [target] }, withRoles({ "swarm workers": [reader] }), false],
    [{ plugins: [target] }, withRoles({ "swarm workers": ["explore"] }), false],
    [shellOnlyFor("allow"), swarm(runner), false],
    [shellOnlyFor("allow"), swarm("auto"), false],
    [shellOnlyFor("allow"), swarm(interrogator), true],
    [{ plugins: [target], permissions: [shell("deny")] }, withRoles({ "swarm workers": ["auto"] }), false],
    [
      { plugins: [target], agents: { [runner]: { permissions: [{ action: "read", resource: "*", effect: "deny" }] } } },
      withRoles({ "swarm workers": [runner] }),
      false,
    ],
    [{ plugins: [target] }, withRoles({ "swarm workers": [runner, "general", "auto", "inherit-parent"] }), true],
  ]);
});

test("setup refuses agents that OpenCode cannot launch as children", async () => {
  const readerOnly = { [reader]: plan.models[reader] };
  await assertRoleSetup("modes", [
    [{ plugins: [target] }, withRoles({ "arena runners": ["build"] }), false],
    [{ plugins: [target] }, withRoles({ "arena runners": ["title"] }), false],
    [{ plugins: [target] }, withRoles({ "feature, refactoring": ["summary"] }), false],
    [seat({ mode: "primary", model: "fixture/reader" }), withRoles({}, readerOnly), false],
    [
      { plugins: [target], agents: { custom: { model: "fixture/reader" } } },
      withRoles({ "arena runners": ["custom"] }),
      false,
    ],
    [seat({ mode: "primary", model: "fixture/reader" }), plan, true],
    [seat({ model: "fixture/reader" }), withRoles({}, readerOnly), true],
    [
      { plugins: [target], agents: { custom: { mode: "all" } } },
      withRoles({ "arena runners": ["custom", "general"] }),
      true,
    ],
  ]);
});

test("setup refuses a one-step agent that cannot call tools", async () => {
  await assertRoleSetup("steps", [
    [seat({ steps: 1 }), plan, false],
    [{ plugins: [target], agents: { general: { steps: 1 } } }, withRoles({ "swarm workers": ["general"] }), false],
    [seat({ steps: 2 }), plan, true],
  ]);
});

test("a reviewer moved onto the plugin keeps its ~ and $HOME path rules", async () => {
  const old = "pstack/readonly/old";
  const plugin = { package: target, options: { roleSeats: [old] } };
  const reviewer = {
    [old]: {
      mode: "subagent",
      permissions: [
        { action: "read", resource: "~/private/*", effect: "deny" },
        { action: "external_directory", resource: "$HOME/vault/*", effect: "deny" },
      ],
    },
  };
  const effects = async (name) => {
    const { api, session } = await location(name);
    const { id } = await session(old);
    const result = {};
    for (const [action, path] of [
      ["read", "private/a.txt"],
      ["read", "public/a.txt"],
      ["external_directory", "vault/*"],
      ["external_directory", "open/*"],
    ]) {
      const resources = [join(scratch, path)];
      result[`${action} ${path}`] = (await api(`session/${id}/permission`, { action, resources })).effect;
    }
    return result;
  };
  await fixture("home-native", plugin, reviewer);
  const native = await effects("home-native");
  assert.deepEqual(native, {
    "read private/a.txt": "deny",
    "read public/a.txt": "allow",
    "external_directory vault/*": "deny",
    "external_directory open/*": "allow",
  });
  await fixture("home-moved", plugin, reviewer);
  setup(join(scratch, "home-moved", "opencode.json"), {}, "--repair");
  assert.deepEqual(await effects("home-moved"), native);
});

test("a reviewer moved onto the plugin keeps the last word over global rules, as a native agent does", async () => {
  const judge = "pstack/readonly/order";
  const rule = (action, resource, effect) => ({ action, resource, effect });
  const closed = join(scratch, "closed", "*");
  const global = [
    rule("read", "deny-me.txt", "allow"),
    rule("read", "allow-me.txt", "ask"),
    rule("read", "ask-me.txt", "allow"),
    rule("read", "narrow/*", "allow"),
    rule("read", "global-deny.txt", "deny"),
    rule("read", "exception.txt", "deny"),
    rule("external_directory", "*", "allow"),
  ];
  const reviewer = {
    [judge]: {
      mode: "subagent",
      permissions: [
        rule("read", "deny-me.txt", "deny"),
        rule("read", "allow-me.txt", "allow"),
        rule("read", "ask-me.txt", "ask"),
        rule("read", "narrow/*", "deny"),
        rule("read", "narrow/open/*", "allow"),
        rule("read", "secret.env", "allow"),
        rule("read", "session.txt", "allow"),
        rule("read", "exception.txt", "allow"),
        rule("external_directory", closed, "deny"),
        ...["edit", "shell", "execute", "subagent", "skill"].map((action) => rule(action, "*", "allow")),
      ],
    },
  };
  const effects = async (name) => {
    const { api, session } = await location(name);
    const { id } = await session(judge, { permissions: [rule("read", "session.txt", "ask")] });
    const result = {};
    for (const [action, resource] of [
      ["read", "deny-me.txt"],
      ["read", "allow-me.txt"],
      ["read", "ask-me.txt"],
      ["read", "narrow/x.txt"],
      ["read", "narrow/open/x.txt"],
      ["read", "global-deny.txt"],
      ["read", "secret.env"],
      ["read", "session.txt"],
      ["read", "exception.txt"],
      ["external_directory", closed],
      ["external_directory", join(scratch, "open", "*")],
      ["edit", "x.txt"],
      ["shell", "ls"],
      ["execute", "*"],
      ["subagent", "general"],
      ["skill", "no-comments"],
    ]) {
      const label = `${action} ${resource.replace(scratch, "")}`;
      result[label] = (await api(`session/${id}/permission`, { action, resources: [resource] })).effect;
    }
    return result;
  };
  const write = async (name) => {
    await fixture(name, { package: target, options: { roleSeats: [judge] } }, reviewer);
    const file = join(scratch, name, "opencode.json");
    const config = JSON.parse(await readFile(file, "utf8"));
    await writeFile(file, JSON.stringify({ ...config, permissions: global }));
    return file;
  };
  await write("order-native");
  const native = await effects("order-native");
  assert.deepEqual(native, {
    "read deny-me.txt": "deny",
    "read allow-me.txt": "allow",
    "read ask-me.txt": "ask",
    "read narrow/x.txt": "deny",
    "read narrow/open/x.txt": "allow",
    "read global-deny.txt": "deny",
    "read secret.env": "allow",
    "read session.txt": "ask",
    "read exception.txt": "allow",
    "external_directory /closed/*": "deny",
    "external_directory /open/*": "allow",
    "edit x.txt": "deny",
    "shell ls": "deny",
    "execute *": "deny",
    "subagent general": "deny",
    "skill no-comments": "deny",
  });
  setup(await write("order-moved"), {}, "--repair");
  // A configured deny is final, so a global deny still narrows a moved reviewer's allow.
  assert.deepEqual(await effects("order-moved"), { ...native, "read exception.txt": "deny" });
});

test("a moved reviewer keeps native path case matching when its own rule follows a global allow", async () => {
  const rule = (resource, effect) => ({ action: "read", resource, effect });
  const variant = ["darwin", "win32"].includes(process.platform) ? "deny" : "allow";
  const expected = { "Notes.md": "deny", "notes.md": variant, "ς.md": variant, "K.md": "allow" };
  const effects = async (name, move) => {
    await fixture(
      name,
      { package: target, options: { roleSeats: [reader] } },
      {
        [reader]: {
          mode: "subagent",
          permissions: [rule("Notes.md", "deny"), rule("Σ.md", "deny"), rule("K.md", "deny")],
        },
      },
    );
    const file = join(scratch, name, "opencode.json");
    const config = JSON.parse(await readFile(file, "utf8"));
    const permissions = Object.keys(expected).map((resource) => rule(resource, "allow"));
    await writeFile(file, JSON.stringify({ ...config, permissions }));
    if (move) setup(file, {}, "--repair");
    const { api, session } = await location(name);
    const { id } = await session(reader);
    return Object.fromEntries(
      await Promise.all(
        Object.keys(expected).map(async (resource) => {
          const { effect } = await api(`session/${id}/permission`, { action: "read", resources: [resource] });
          return [resource, effect];
        }),
      ),
    );
  };
  assert.deepEqual(await effects("case-native", false), expected);
  assert.deepEqual(await effects("case-moved", true), expected);
});

test("setup refuses reviewer settings OpenCode cannot decode instead of moving them", async () => {
  const file = join(scratch, "invalid-reviewer.json");
  const deny = [{ action: "read", resource: "*.pem", effect: "deny" }];
  for (const settings of [
    { model: "fixture/reader", prompt: "Review as a librarian." },
    { model: "fixture/reader", permissions: deny, permission: { read: { "*.pem": "deny" } } },
  ]) {
    const text = JSON.stringify({ plugins: [target], agents: { [reader]: settings } });
    for (const [input, action] of [
      [{}, "--repair"],
      [plan, "--apply"],
    ]) {
      await writeFile(file, text);
      assert.throws(
        () => setup(file, input, action),
        ({ stderr }) => stderr.includes("Invalid reviewer settings"),
        JSON.stringify({ settings, action }),
      );
      assert.equal(await readFile(file, "utf8"), text);
    }
  }
});

test("setup refuses a writer seat whose only model is an unset env placeholder", async () => {
  const name = "unset-writer";
  const unset = { [runner]: { model: "{env:PSTACK_PROBE_UNSET}" } };
  await fixture(name, { package: target, options: { roleSeats: [runner] } }, unset);
  const { api } = await location(name);
  assert.equal((await api("agent")).find(({ id }) => id === runner).model, undefined);
  const file = join(scratch, "unset-writer.json");
  const text = JSON.stringify({ plugins: [target], agents: unset });
  await writeFile(file, text);
  const input = withRoles({}, { [reader]: "fixture/reader" });
  assert.throws(
    () => setup(file, input, "--apply", { PSTACK_PROBE_UNSET: undefined }),
    ({ stderr }) => stderr.includes(`No enabled model for ${runner}`),
  );
  assert.equal(await readFile(file, "utf8"), text);
  setup(file, input, "--apply", { PSTACK_PROBE_UNSET: "fixture/reader" });
});

test("setup checks an agent whose ID comes from a substituted key, with the last key winning", async () => {
  const dir = join(scratch, "substituted agents");
  await mkdir(dir);
  await writeFile(join(dir, "id"), "helper\n");
  const file = join(dir, "opencode.json");
  const input = withRoles({ "bug-fix": ["helper"] });
  const denied = [{ action: "edit", resource: "*", effect: "deny" }];
  for (const [key, env] of [
    ["{file:id}", {}],
    ["{env:PSTACK_PROBE_ID}", { PSTACK_PROBE_ID: "helper" }],
  ]) {
    for (const settings of [
      { mode: "primary" },
      { mode: "subagent", steps: 1 },
      { mode: "subagent", permissions: denied },
    ]) {
      const text = JSON.stringify({ plugins: [target], agents: { [key]: settings } });
      await writeFile(file, text);
      assert.throws(
        () => setup(file, input, "--apply", env),
        ({ stderr }) => stderr.includes("helper cannot serve bug-fix"),
        JSON.stringify({ key, settings }),
      );
      assert.equal(await readFile(file, "utf8"), text);
    }
  }
  const usable = { "{file:id}": { mode: "subagent" } };
  const primary = { helper: { mode: "primary" } };
  await writeFile(file, JSON.stringify({ plugins: [target], agents: { ...usable, ...primary } }));
  assert.throws(
    () => setup(file, input, "--apply"),
    ({ stderr }) => stderr.includes("helper cannot serve bug-fix"),
  );
  await writeFile(file, JSON.stringify({ plugins: [target], agents: { ...primary, ...usable } }));
  setup(file, input, "--apply");
  const { agents } = JSON.parse(await readFile(file, "utf8"));
  assert.deepEqual({ helper: agents.helper, "{file:id}": agents["{file:id}"] }, { ...primary, ...usable });
});

test("setup treats ?* and *? edit denials as blanket denials", async () => {
  const deny = (resource) => seat({ permissions: [{ action: "edit", resource, effect: "deny" }] });
  await assertRoleSetup("wildcards", [
    [deny("?*"), plan, false],
    [deny("*?"), plan, false],
    [deny("*?*"), plan, false],
    [deny("?"), plan, true],
    [deny("??"), plan, true],
    [deny("*/*"), plan, true],
  ]);
});

test("inheriting the model still respects a global shell denial for Interrogate", async () => {
  const original = { plugins: [target], permissions: [{ action: "shell", resource: "*", effect: "deny" }] };
  await assertRoleSetup("inherited-shell", [
    [original, withRoles({ "interrogate reviewers": ["inherit-parent"] }), false],
    [original, withRoles({ "interrogate reviewers": ["auto"] }), false],
  ]);
});

test("setup requires shell for Interrogate reviewers because Code Mode cannot run repository commands", async () => {
  const deny = (...actions) =>
    seat({ permissions: actions.map((action) => ({ action, resource: "*", effect: "deny" })) });
  await assertRoleSetup("interrogate-shell", [
    [deny("shell"), plan, false],
    [deny("execute"), plan, true],
  ]);
});

test("setup follows last-match order when a later rule revokes a shell exception", async () => {
  const rule = (resource, effect) => ({ action: "shell", resource, effect });
  const rules = (...permissions) => seat({ permissions });
  await assertRoleSetup("revoked-exception", [
    [rules(rule("*", "deny"), rule("git *", "allow"), rule("git *", "deny")), plan, false],
    [rules(rule("*", "deny"), rule("git status *", "allow"), rule("git *", "deny")), plan, false],
    [rules(rule("*", "deny"), rule("git *", "allow"), rule("git push *", "deny")), plan, true],
    [rules(rule("*", "deny"), rule("git *", "deny"), rule("git *", "allow")), plan, true],
    [rules(rule("*", "deny"), rule("git status", "allow"), rule("git status *", "deny")), plan, false],
    [rules(rule("*", "deny"), rule("git *", "allow"), rule("git ?", "deny")), plan, true],
    [rules(rule("?", "deny"), rule("??*", "deny")), plan, false],
  ]);
});

test("setup expands a leading ~ or $HOME in path rules the way OpenCode does before it matches", async () => {
  const rule = (resource, effect, action = "edit") => ({ action, resource, effect });
  const helper = (permissions, extra = {}) => ({
    plugins: [target],
    agents: { helper: { mode: "subagent", permissions } },
    ...extra,
  });
  const bugFix = withRoles({ "bug-fix": ["helper"] });
  const home = homedir();
  await assertRoleSetup("home-paths", [
    [helper([rule("*", "deny"), rule("~/candidate.txt", "allow"), rule("$HOME/candidate.txt", "deny")]), bugFix, false],
    [
      helper([rule("*", "deny"), rule(`${home}/candidate.txt`, "allow"), rule("$HOME/candidate.txt", "deny")]),
      bugFix,
      false,
    ],
    [
      helper([rule("*", "deny"), rule("~/candidate.txt", "allow"), rule("~", "deny"), rule("$HOME/*", "deny")]),
      bugFix,
      false,
    ],
    [helper([rule("*", "deny"), rule("~/candidate.txt", "allow")]), bugFix, true],
    [
      helper([rule("*", "deny"), rule("~/candidate.txt", "allow"), rule("$HOME/candidate.txt", "deny", "*")]),
      bugFix,
      true,
    ],
    [
      helper([rule("*", "deny"), rule("~x/candidate.txt", "allow"), rule("$HOME/x/candidate.txt", "deny")]),
      bugFix,
      true,
    ],
    [
      helper([rule("$HOME/candidate.txt", "deny")], {
        permissions: [rule("*", "deny"), rule("~/candidate.txt", "allow")],
      }),
      bugFix,
      false,
    ],
  ]);
});

test("setup respects tool.use policies that block every shell command or edit", async () => {
  const policy = (resource, effect = "deny") => ({ action: "tool.use", resource, effect });
  const policies = (...list) => ({ plugins: [target], policies: list });
  await assertRoleSetup("tool-policy", [
    [policies(policy("shell:*")), plan, false],
    [policies(policy("*")), plan, false],
    [policies(policy("edit:*")), plan, false],
    [{ plugins: [target], experimental: { policies: [policy("shell:*")] } }, plan, false],
    [policies(policy("shell:*"), policy("shell:git status *", "allow")), plan, true],
    [policies(policy("shell:git push *"), policy("webfetch:*")), plan, true],
    [policies(policy("shell*")), plan, false],
    [policies(policy("e*")), plan, false],
    [policies(policy("shell*"), policy("*:git status", "allow")), plan, true],
    [policies(policy("shell*"), policy("shell:git status", "allow"), policy("*:git status *")), plan, false],
  ]);
});

test("setup and repair refuse a plugin.use policy that keeps pstack from loading", async () => {
  const dir = join(scratch, "plugin policy");
  await mkdir(dir);
  const file = join(dir, "opencode.json");
  const policy = (resource, effect = "deny") => ({ action: "plugin.use", resource, effect });
  const local = target.replace(/\/$/, "");
  const git = "github:acme/pstack#main::path:harness/pstack/opencode";
  for (const [plugin, policies, enabled] of [
    [target, [policy("*")], false],
    [target, [policy(local)], false],
    [target, [policy(`${dirname(local)}/*`)], false],
    [target, [{ action: "integration.use", resource: `plugin:${local}`, effect: "deny" }], false],
    [target, [policy("*"), policy("other", "allow")], false],
    [target, [policy("*"), policy("pstack", "allow")], false],
    [target, [policy("pstack")], true],
    [target, [policy("*"), policy(local, "allow")], true],
    [target, [policy("*"), policy(`${dirname(local)}/*`, "allow")], true],
    [target, [policy("other")], true],
    [relative(dir, local), [policy("*"), policy(relative(dir, local), "allow")], false],
    [relative(dir, local), [policy(local)], false],
    [relative(dir, local), [policy(relative(dir, local))], true],
    [relative(dir, local), [policy("*"), policy(local, "allow")], true],
    [pathToFileURL(local).href, [policy("*"), policy(local, "allow")], true],
    [git, [policy("*"), policy("pstack", "allow")], false],
    [git, [policy("*"), policy("github:acme/*", "allow")], false],
    [git, [policy(git)], false],
    [git, [policy("github:*")], false],
    [git, [policy("pstack")], true],
    [git, [policy("*"), policy(git, "allow")], true],
    ["pstack@4.2.0", [policy("pstack@4.2.0")], false],
    ["pstack@4.2.0", [policy("pst*")], false],
    ["pstack@4.2.0", [policy("*"), policy("pst*", "allow")], true],
    ["alias@npm:pstack@4", [policy("pstack")], false],
    ["acme/pstack", [policy("*"), policy("github:acme/pstack", "allow")], true],
    ["https://github.com/acme/pstack", [policy("*"), policy("git+https://github.com/acme/pstack.git", "allow")], true],
  ]) {
    const text = JSON.stringify({ plugins: [plugin], policies });
    for (const action of plugin === target ? ["--preview", "--apply", "--repair"] : ["--preview"]) {
      await writeFile(file, text);
      const label = JSON.stringify({ plugin, policies, action });
      if (enabled) setup(file, plan, action, {}, plugin);
      else {
        assert.throws(
          () => setup(file, plan, action, {}, plugin),
          ({ stderr }) => /plugin\.use/.test(stderr),
          label,
        );
        assert.equal(await readFile(file, "utf8"), text, label);
      }
    }
  }
});

test("repair refuses a reviewer ID that comes from a substitution", async () => {
  const dir = join(scratch, "substituted key");
  await mkdir(dir);
  await writeFile(join(dir, "name.txt"), `${reader}\n`);
  const file = join(dir, "opencode.json");
  const agent = { mode: "subagent", model: "fixture/reader" };
  for (const [key, env] of [
    ["{file:name.txt}", {}],
    ["{env:PSTACK_PROBE_ID}", { PSTACK_PROBE_ID: reader }],
    ["pstack/{env:PSTACK_PROBE_KIND}/probe", { PSTACK_PROBE_KIND: "readonly" }],
  ]) {
    const text = JSON.stringify({ plugins: [target], agents: { [key]: agent } });
    await writeFile(file, text);
    assert.throws(
      () => setup(file, {}, "--repair", env),
      ({ stderr }) => /literal/.test(stderr),
      key,
    );
    assert.equal(await readFile(file, "utf8"), text);
  }
  const text = JSON.stringify({ plugins: [target], agents: { "{env:PSTACK_PROBE_ID}": agent } });
  await writeFile(file, text);
  setup(file, {}, "--repair", { PSTACK_PROBE_ID: "custom" });
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")).agents, { "{env:PSTACK_PROBE_ID}": agent });
});

test("setup refuses a substituted key inside the pstack entry that it would write beside", async () => {
  const probe = "pstack/readonly/probe";
  const name = "substituted-entry";
  await fixture(name, { package: target, "{file:field}": { roleSeats: [probe] } });
  await writeFile(join(scratch, name, "field"), "options\n");
  const { api } = await location(name);
  assert.ok((await api("agent")).some(({ id }) => id === probe));

  const dir = join(scratch, "substituted entry");
  await mkdir(dir);
  const file = join(dir, "opencode.json");
  const settings = { mode: "subagent", model: "fixture/reader" };
  for (const [field, entry] of Object.entries({
    options: { package: target, "{file:field}": { roleSeats: [reader] } },
    roleSeats: { package: target, options: { "{file:field}": [reader] } },
    readonlyAgents: { package: target, options: { "{file:field}": { [reader]: settings } } },
    [reader]: { package: target, options: { readonlyAgents: { "{file:field}": settings } } },
  })) {
    await writeFile(join(dir, "field"), `${field}\n`);
    const text = JSON.stringify({ plugins: [entry] });
    for (const [input, action] of [
      [plan, "--preview"],
      [plan, "--apply"],
      [{}, "--repair"],
    ]) {
      await writeFile(file, text);
      assert.throws(
        () => setup(file, input, action),
        ({ stderr }) => stderr.includes("{file:field}") && stderr.includes(`"${field}"`) && /literal/.test(stderr),
        JSON.stringify({ field, action }),
      );
      assert.equal(await readFile(file, "utf8"), text);
    }
  }
  await writeFile(join(dir, "field"), "readonlySkills\n");
  await writeFile(file, JSON.stringify({ plugins: [{ package: target, options: { "{file:field}": ["deslop"] } }] }));
  setup(file, plan, "--apply");
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")).plugins[0].options["{file:field}"], ["deslop"]);
});

test("setup refuses a substituted top-level key that names a field it reads or edits", async () => {
  const dir = join(scratch, "substituted fields");
  await mkdir(dir);
  const file = join(dir, "opencode.json");
  const agent = { mode: "subagent", model: "fixture/reader" };
  for (const [name, value] of Object.entries({
    agents: { [reader]: agent },
    instructions: ["A.md"],
    plugins: [target],
  })) {
    await writeFile(join(dir, "field"), `${name}\n`);
    for (const [key, env] of [
      ["{file:field}", {}],
      ["{env:PSTACK_PROBE_FIELD}", { PSTACK_PROBE_FIELD: name }],
    ]) {
      const text = JSON.stringify({ plugins: [target], [key]: value });
      for (const [input, action] of [
        [plan, "--preview"],
        [plan, "--apply"],
        [{}, "--repair"],
      ]) {
        await writeFile(file, text);
        assert.throws(
          () => setup(file, input, action, env),
          ({ stderr }) => stderr.includes(key) && stderr.includes(`"${name}"`) && /literal/.test(stderr),
          JSON.stringify({ name, key, action }),
        );
        assert.equal(await readFile(file, "utf8"), text);
      }
    }
  }
  await writeFile(join(dir, "field"), "permissions\n");
  for (const [input, action] of [
    [plan, "--preview"],
    [{}, "--repair"],
    [plan, "--apply"],
  ]) {
    await writeFile(file, JSON.stringify({ plugins: [target], "{file:field}": [] }));
    setup(file, input, action);
    assert.deepEqual(JSON.parse(await readFile(file, "utf8"))["{file:field}"], []);
  }
});

test("setup refuses to give a model to a seat whose agents key is a substitution", async () => {
  const dir = join(scratch, "substituted seat");
  await mkdir(dir);
  await writeFile(join(dir, "name"), `${runner}\n`);
  const file = join(dir, "opencode.json");
  const settings = {
    mode: "subagent",
    model: "fixture/old",
    permissions: [{ action: "edit", resource: "*", effect: "deny" }],
  };
  for (const [agents, key, env] of [
    [{ "{file:name}": settings }, "{file:name}", {}],
    [{ "{env:PSTACK_PROBE_ID}": settings }, "{env:PSTACK_PROBE_ID}", { PSTACK_PROBE_ID: runner }],
    [{ [runner]: { mode: "subagent", model: "fixture/old" }, "{file:name}": { mode: "subagent" } }, "{file:name}", {}],
  ]) {
    const text = JSON.stringify({ plugins: [target], agents });
    for (const action of ["--preview", "--apply"]) {
      await writeFile(file, text);
      assert.throws(
        () => setup(file, plan, action, env),
        ({ stderr }) => stderr.includes(key) && stderr.includes(`"${runner}"`) && /literal/.test(stderr),
        JSON.stringify({ key, action }),
      );
      assert.equal(await readFile(file, "utf8"), text);
    }
  }
});

test("setup refuses a substituted model or mode key in the settings of an agent it gives a model", async () => {
  const dir = join(scratch, "substituted settings");
  await mkdir(dir);
  const file = join(dir, "opencode.json");
  const entry = (readonlyAgents) => ({ package: target, options: { roleSeats: [runner, reader], readonlyAgents } });
  for (const [field, value] of [
    ["model", "fixture/other"],
    ["mode", "primary"],
  ]) {
    await writeFile(join(dir, "field"), `${field}\n`);
    for (const [config, key, env] of [
      [{ plugins: [target], agents: { [runner]: { "{file:field}": value } } }, "{file:field}", {}],
      [
        { plugins: [target], agents: { [runner]: { "{env:PSTACK_PROBE_FIELD}": value } } },
        "{env:PSTACK_PROBE_FIELD}",
        { PSTACK_PROBE_FIELD: field },
      ],
      [{ plugins: [entry({ [reader]: { "{file:field}": value } })] }, "{file:field}", {}],
      [{ plugins: [entry({})], agents: { [reader]: { "{file:field}": value } } }, "{file:field}", {}],
    ]) {
      const text = JSON.stringify(config);
      for (const action of ["--preview", "--apply"]) {
        await writeFile(file, text);
        assert.throws(
          () => setup(file, plan, action, env),
          ({ stderr }) => stderr.includes(key) && stderr.includes(`"${field}"`) && /literal/.test(stderr),
          JSON.stringify({ config, action }),
        );
        assert.equal(await readFile(file, "utf8"), text);
      }
    }
  }
  await writeFile(join(dir, "field"), "model\n");
  await writeFile(file, JSON.stringify({ plugins: [entry({ [reader]: { "{file:field}": "fixture/reader" } })] }));
  setup(file, {}, "--repair");
  await writeFile(join(dir, "field"), "description\n");
  for (const settings of [{ [runner]: { "{file:field}": "Runner" } }, { [reader]: { "{file:field}": "Reader" } }]) {
    await writeFile(file, JSON.stringify({ plugins: [entry({})], agents: settings }));
    setup(file, plan, "--apply");
  }
});

test("setup refuses a reviewer in the legacy agent or mode map and keeps other legacy entries", async () => {
  const dir = join(scratch, "legacy maps");
  await mkdir(dir);
  await writeFile(join(dir, "name.txt"), `${reader}\n`);
  const file = join(dir, "opencode.json");
  const legacy = { mode: "subagent", model: "fixture/reader" };
  for (const map of ["agent", "mode"]) {
    for (const [key, env] of [
      [reader, {}],
      ["pstack/readonly", {}],
      ["{file:name.txt}", {}],
      ["{env:PSTACK_PROBE_ID}", { PSTACK_PROBE_ID: reader }],
    ]) {
      const text = JSON.stringify({ plugins: [target], [map]: { [key]: legacy, other: legacy } });
      for (const [input, action] of [
        [plan, "--preview"],
        [plan, "--apply"],
        [{}, "--repair"],
      ]) {
        await writeFile(file, text);
        assert.throws(
          () => setup(file, input, action, env),
          ({ stderr }) => stderr.includes(`"${map}"`) && stderr.includes(key) && stderr.includes('"agents"'),
          JSON.stringify({ map, key, action }),
        );
        assert.equal(await readFile(file, "utf8"), text);
      }
    }
  }
  const kept = { agent: { other: legacy, "{env:PSTACK_PROBE_ID}": legacy }, mode: { focus: { prompt: "Focus." } } };
  for (const [input, action] of [
    [plan, "--preview"],
    [{}, "--repair"],
    [plan, "--apply"],
  ]) {
    await writeFile(file, JSON.stringify({ plugins: [target], ...kept }));
    setup(file, input, action, { PSTACK_PROBE_ID: "custom" });
    const saved = JSON.parse(await readFile(file, "utf8"));
    assert.deepEqual({ agent: saved.agent, mode: saved.mode }, kept);
  }
});

test("setup drops an unset env placeholder like OpenCode instead of rejecting the config", async () => {
  const file = join(scratch, "unset-env.json");
  const text = JSON.stringify({ model: "{env:PSTACK_PROBE_UNSET}", plugins: [target] });
  for (const [input, action] of [
    [plan, "--preview"],
    [{}, "--repair"],
    [plan, "--apply"],
  ]) {
    await writeFile(file, text);
    setup(file, input, action, { PSTACK_PROBE_UNSET: undefined });
    assert.equal(JSON.parse(await readFile(file, "utf8")).model, "{env:PSTACK_PROBE_UNSET}");
  }
});

test("setup accepts config OpenCode normalizes and still enforces the valid policy statements", async () => {
  const dir = join(scratch, "normalized config");
  await mkdir(dir);
  const file = join(dir, "opencode.json");
  const rule = join(dir, "rules/pstack-models.md");
  const env = { PSTACK_PROBE_UNSET: undefined };
  const bogus = { action: "bogus.use", resource: "*", effect: "deny" };
  const scanner = {
    permissions: [
      { action: "shell", resource: "git status *", effect: "allow" },
      { action: "shell", resource: "rm *", effect: "deny" },
    ],
  };
  for (const extra of [
    { instructions: ["{env:PSTACK_PROBE_UNSET}", "A.md"] },
    { policies: [bogus] },
    { policies: [scanner] },
    { experimental: { policies: [bogus] } },
    { skills: { paths: ["./team-skills"], urls: [] } },
  ]) {
    const original = { plugins: [target], ...extra };
    for (const [input, action] of [
      [plan, "--preview"],
      [{}, "--repair"],
      [plan, "--apply"],
    ]) {
      const label = JSON.stringify({ extra, action });
      await writeFile(file, JSON.stringify(original));
      setup(file, input, action, env);
      const saved = JSON.parse(await readFile(file, "utf8"));
      const kept = Object.fromEntries(Object.keys(extra).map((key) => [key, saved[key]]));
      if (action === "--apply" && extra.instructions) kept.instructions = kept.instructions.slice(0, -1);
      assert.deepEqual(kept, extra, label);
    }
  }
  const saved = JSON.parse(await readFile(file, "utf8"));
  assert.deepEqual(saved.skills, { paths: ["./team-skills"], urls: [] });
  await writeFile(file, JSON.stringify({ instructions: ["{env:PSTACK_PROBE_UNSET}", "A.md"], plugins: [target] }));
  setup(file, plan, "--apply", env);
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")).instructions, ["{env:PSTACK_PROBE_UNSET}", "A.md", rule]);

  const enforced = [
    { extra: { policies: [bogus, { action: "plugin.use", resource: "*", effect: "deny" }] }, error: /plugin\.use/ },
    {
      extra: { policies: [scanner, { action: "tool.use", resource: "shell:*", effect: "deny" }] },
      error: /cannot serve/,
    },
    {
      extra: { experimental: { policies: [bogus, { action: "tool.use", resource: "edit:*", effect: "deny" }] } },
      error: /cannot serve/,
    },
  ];
  for (const { extra, error } of enforced) {
    const text = JSON.stringify({ plugins: [target], ...extra });
    for (const action of ["--preview", "--apply"]) {
      await writeFile(file, text);
      assert.throws(
        () => setup(file, plan, action),
        ({ stderr }) => error.test(stderr),
        JSON.stringify(extra),
      );
      assert.equal(await readFile(file, "utf8"), text);
    }
  }
});

test("setup keeps JSONC comments on the pstack options it leaves unchanged", async () => {
  const dir = join(scratch, "plugin comments");
  await mkdir(dir);
  const file = join(dir, "opencode.jsonc");
  const text = `{
  "plugins": [
    {
      "package": ${JSON.stringify(target)}, // pinned checkout
      "options": {
        "bareAliases": false /* keep bare names for my own commands */,
        "roleSeats": [/* seat comment */ ${JSON.stringify(runner)}],
        "readonlyAgents": {
          "${reader}": {
            "system": ${JSON.stringify(customSystem)}, // reviewer prompt
            "model": "fixture/reader"
          }
        }
      }
    }
  ]
}
`;
  const comments = [
    "// pinned checkout",
    "/* keep bare names for my own commands */",
    "/* seat comment */",
    "// reviewer prompt",
  ];
  const { parse } = createRequire(new URL("package.json", pkg))("jsonc-parser");
  for (const { input, action } of [
    { input: {}, action: "--repair" },
    { input: plan, action: "--apply" },
  ]) {
    await writeFile(file, text);
    setup(file, input, action);
    const saved = await readFile(file, "utf8");
    for (const comment of comments) assert.ok(saved.includes(comment), `${action} kept ${comment}`);
    const { options } = parse(saved).plugins[0];
    assert.equal(options.bareAliases, false);
    assert.deepEqual(options.roleSeats, action === "--apply" ? [runner, reader] : [runner]);
    assert.deepEqual(options.readonlyAgents[reader], {
      system: customSystem,
      model: "fixture/reader",
      ...(action === "--apply" && { mode: "subagent" }),
    });
    setup(file, input, action);
    assert.equal(await readFile(file, "utf8"), saved);
  }

  await writeFile(file, `{"plugins": [${JSON.stringify(target)}] /* bare entry */}\n`);
  setup(file, plan, "--apply");
  const saved = await readFile(file, "utf8");
  assert.ok(saved.includes("/* bare entry */"));
  assert.deepEqual(parse(saved).plugins[0].options.roleSeats, [runner, reader]);

  await writeFile(
    file,
    `{"plugins":[{"package":${JSON.stringify(target)},"options":{\n"bareAliases":false /* keep bare names */\n}}]}\n`,
  );
  setup(file, plan, "--apply");
  const trailing = await readFile(file, "utf8");
  assert.match(trailing, /"bareAliases": ?false \/\* keep bare names \*\//);
  assert.deepEqual(parse(trailing).plugins[0].options.roleSeats, [runner, reader]);

  for (const comma of ["", ","]) {
    await writeFile(
      file,
      `{"plugins":[{"package":${JSON.stringify(target)},"options":{"roleSeats":[
        ${JSON.stringify(runner)}${comma} // keep the runner pinned
      ]}}]}\n`,
    );
    setup(file, plan, "--apply");
    const appended = await readFile(file, "utf8");
    assert.ok(appended.includes(`${JSON.stringify(runner)}, // keep the runner pinned`));
    assert.deepEqual(parse(appended).plugins[0].options.roleSeats, [runner, reader]);
  }
});

test("setup reads a custom agent's mode from its Markdown file", async () => {
  const dir = join(scratch, "markdown mode");
  const file = join(dir, "opencode.json");
  const input = withRoles({ "swarm workers": ["helper", "nested/helper"] });
  const agents = { helper: { model: "fixture/reader" }, "nested/helper": { model: "fixture/reader" } };
  const text = JSON.stringify({ plugins: [target], agents });
  await mkdir(join(dir, ".opencode/agents/nested"), { recursive: true });
  await writeFile(file, text);
  assert.throws(() => setup(file, input, "--preview"), /cannot serve/);
  await writeFile(join(dir, ".opencode/agents/helper.md"), "---\nmode: subagent\n---\nHelp.");
  await writeFile(join(dir, ".opencode/agents/nested/helper.md"), '---\ndescription: x\nmode: "all"\n---\nHelp.');
  setup(file, input, "--preview");
  await writeFile(join(dir, ".opencode/agents/helper.md"), "---\nmode: primary\n---\nmode: subagent");
  assert.throws(() => setup(file, input, "--preview"), /cannot serve/);
});

test("setup treats a new native definition after disabled as a fresh agent", async (t) => {
  const model = "fixture/reader";
  const disabled = { disabled: true, mode: "subagent", model };
  /** @type {[string, string, object, string, string, string?, RegExp?][]} */
  const cases = [
    ["seat", runner, { disabled: true }, "disabled: false", "primary", undefined, /No enabled model/],
    ["custom", "helper", disabled, "disabled: false", "primary", undefined, /Set its mode/],
    ["omitted disabled", "helper", disabled, "description: Replacement", "primary", undefined, /Set its mode/],
    [
      "explicit replacement",
      "helper",
      { ...disabled, steps: 1 },
      `disabled: false\nmode: subagent\nmodel: ${model}`,
      "subagent",
      "reader",
    ],
  ];
  for (const [label, id, settings, fields, mode, activeModel, error] of cases) {
    await t.test(label, async () => {
      const name = join("agent reset", label);
      const dir = join(scratch, name);
      const file = join(dir, "opencode.json");
      const rule = join(dir, "rules/pstack-models.md");
      await mkdir(join(dir, ".opencode/agents"), { recursive: true });
      await mkdir(dirname(rule));
      await writeFile(join(dir, ".opencode/agents/current.md"), `---\nname: ${id}\n${fields}\n---\nWork.`);
      const text = JSON.stringify({
        plugins: [{ package: target, options: { roleSeats: [runner] } }],
        agents: { [id]: settings },
      });
      await writeFile(file, text);
      await writeFile(rule, "previous roles\n");
      const { api } = await location(name);
      const live = (await api("agent")).find((a) => a.id === id);
      assert.equal(live?.mode, mode);
      assert.equal(live?.model?.id, activeModel);
      assert.equal(live?.steps, undefined);
      const input = withRoles({ "bug-fix": [id] });
      for (const action of ["--preview", "--apply"]) {
        if (!error) setup(file, input, action);
        else {
          assert.throws(() => setup(file, input, action), error, action);
          assert.equal(await readFile(file, "utf8"), text);
          assert.equal(await readFile(rule, "utf8"), "previous roles\n");
        }
      }
    });
  }
});

test("setup merges Markdown agents the way OpenCode discovers them", async () => {
  const input = withRoles({ "interrogate reviewers": ["helper"] });
  const json = (agents) => ({ plugins: [target], agents });
  const model = json({ helper: { model: "fixture/reader" } });
  const config = join(scratch, "xdg");
  const wrong = [];
  const deny = 'mode: subagent\npermissions:\n  - action: edit\n    resource: "*"\n    effect: deny';
  for (const [label, files, expected, env = {}] of [
    ["other name", { "opencode.json": model, ".opencode/agents/helper.md": "name: different\nmode: subagent" }, false],
    ["explicit name", { "opencode.json": model, ".opencode/agents/review.md": "name: helper\nmode: subagent" }, true],
    ["comment", { "opencode.json": model, ".opencode/agents/helper.md": "mode: subagent # handles research" }, true],
    ["markdown only", { "opencode.json": json(), ".opencode/agents/helper.md": "mode: primary" }, false],
    ["markdown deny", { "opencode.json": json(), ".opencode/agents/helper.md": deny }, false],
    [
      "Markdown step limit",
      { "opencode.json": json(), ".opencode/agents/helper.md": "mode: subagent\nsteps: 5" },
      true,
    ],
    [
      "Markdown shell deny",
      { "opencode.json": json(), ".opencode/agents/helper.md": deny.replace("action: edit", "action: shell") },
      false,
    ],
    [
      "Markdown allow overrides JSON deny",
      {
        "opencode.json": json({ helper: { permissions: [{ action: "edit", resource: "*", effect: "deny" }] } }),
        ".opencode/agents/helper.md": deny.replace("effect: deny", "effect: allow"),
      },
      true,
    ],
    ["unrelated agent", { "opencode.json": json(), ".opencode/agents/other.md": "mode: invalid" }, true],
    [
      "markdown over json",
      { "opencode.json": json({ helper: { mode: "subagent" } }), ".opencode/agents/helper.md": "mode: primary" },
      false,
    ],
    ["markdown steps", { "opencode.json": json(), ".opencode/agents/helper.md": "mode: subagent\nsteps: 1" }, false],
    [
      "markdown disabled",
      { "opencode.json": json(), ".opencode/agents/helper.md": "mode: subagent\ndisabled: true" },
      false,
    ],
    [
      "json frontmatter",
      { "opencode.json": model, ".opencode/agents/helper.md": '---json\n{"mode":"subagent"}\n---\nHelp.' },
      true,
    ],
    [
      "agents after agent",
      {
        "opencode.json": model,
        ".opencode/agent/helper.md": "mode: primary",
        ".opencode/agents/helper.md": "mode: subagent",
      },
      true,
    ],
    [
      "agent before agents",
      {
        "opencode.json": model,
        ".opencode/agents/helper.md": "mode: primary",
        ".opencode/agent/helper.md": "mode: subagent",
      },
      false,
    ],
    [
      "named file after path file",
      {
        "opencode.json": model,
        ".opencode/agents/helper.md": "mode: primary",
        ".opencode/agents/zzz.md": "name: helper\nmode: subagent",
      },
      true,
    ],
    ["mode folder", { "opencode.json": model, ".opencode/mode/helper.md": "mode: subagent" }, false],
    ["config folder", { ".opencode/opencode.json": model, ".opencode/agents/helper.md": "mode: subagent" }, true],
    [
      "global config",
      { "opencode.json": json({ helper: { mode: "subagent" } }), "agents/helper.md": "mode: primary" },
      false,
      { XDG_CONFIG_HOME: config },
    ],
    ["undiscovered root folder", { "opencode.json": model, "agents/helper.md": "mode: subagent" }, false],
    ["undiscovered case", { "opencode.json": model, ".opencode/agents/helper.MD": "mode: subagent" }, false],
    [
      "named upper-case extension",
      {
        "opencode.json": json({ helper: { mode: "subagent" } }),
        ".opencode/agents/review.MD": "name: helper\nmode: primary",
      },
      false,
    ],
    [
      "named mixed-case extension",
      {
        "opencode.json": json({ helper: { mode: "subagent" } }),
        ".opencode/agents/review.Md": `name: helper\n${deny}`,
      },
      false,
    ],
    [
      "undiscovered dependency",
      { "opencode.json": model, ".opencode/agents/node_modules/helper.md": "mode: subagent" },
      false,
    ],
    ["undiscovered nested mode", { "opencode.json": model, ".opencode/mode/x/helper.md": "mode: subagent" }, false],
  ]) {
    const dir = env.XDG_CONFIG_HOME ? join(config, "opencode") : join(scratch, "markdown agents", label);
    let file;
    for (const [path, content] of Object.entries(files)) {
      await mkdir(dirname(join(dir, path)), { recursive: true });
      if (typeof content === "object") file = join(dir, path);
      const text =
        typeof content === "object"
          ? JSON.stringify(content)
          : content.startsWith("---")
            ? content
            : `---\n${content}\n---\nHelp.`;
      await writeFile(join(dir, path), text);
    }
    let accepted = true;
    try {
      setup(file, input, "--preview", env);
    } catch ({ stderr }) {
      assert.match(stderr, label === "mode folder" ? /Legacy agent file.*agents\// : /cannot serve/, label);
      accepted = false;
    }
    if (accepted !== expected) wrong.push(label);
  }
  assert.deepEqual(wrong, []);
});

test("setup refuses a model that a Markdown definition of the same seat overrides", async () => {
  const text = JSON.stringify({ plugins: [target] });
  for (const [label, path, fields, runs, model = plan.models[runner]] of [
    ["named", ".opencode/agents/w.md", `name: ${runner}\nmodel: fixture/old`, "fixture/old"],
    ["named upper-case extension", ".opencode/agents/w.MD", `name: ${runner}\nmodel: fixture/old`, "fixture/old"],
    ["agent folder", `.opencode/agent/${runner}.md`, "model: fixture/old", "fixture/old"],
    ["agents folder", `.opencode/agents/${runner}.md`, "model: fixture/old", "fixture/old"],
    ["no model", `.opencode/agents/${runner}.md`, "description: Runner", undefined],
    ["same model", `.opencode/agents/${runner}.md`, `model: ${plan.models[runner]}`, undefined],
    ["variant", `.opencode/agents/${runner}.md`, "model: fixture/reader#high", "fixture/reader#high"],
    [
      "same model and variant",
      `.opencode/agents/${runner}.md`,
      "model: fixture/reader#high",
      undefined,
      "fixture/reader#high",
    ],
    ["expanded model", `.opencode/agents/${runner}.md`, "model: {providerID: fixture, model: old}", "fixture/old"],
    [
      "expanded model and variant",
      `.opencode/agents/${runner}.md`,
      "model: {providerID: fixture, model: reader, variant: low}",
      "fixture/reader#low",
      "fixture/reader#high",
    ],
    [
      "same expanded model and variant",
      `.opencode/agents/${runner}.md`,
      "model: {providerID: fixture, model: reader, variant: high}",
      undefined,
      "fixture/reader#high",
    ],
  ]) {
    const dir = join(scratch, "markdown model", label);
    const file = join(dir, "opencode.json");
    const input = { ...plan, models: { ...plan.models, [runner]: model } };
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), `---\nmode: subagent\n${fields}\n---\nHelp.`);
    for (const action of ["--preview", "--apply"]) {
      await writeFile(file, text);
      if (!runs) {
        setup(file, input, action);
        continue;
      }
      assert.throws(
        () => setup(file, input, action),
        ({ stderr }) => stderr.includes(join(dir, path)) && stderr.includes(`would run ${runs} from`),
        JSON.stringify({ label, action }),
      );
      assert.equal(await readFile(file, "utf8"), text);
    }
  }
});

test("setup reads a registered seat's model and disablement from its Markdown file", async () => {
  const dir = join(scratch, "markdown seat model");
  const file = join(dir, "opencode.json");
  const text = JSON.stringify({ plugins: [{ package: target, options: { roleSeats: [runner, reader] } }] });
  const input = { ...plan, models: { [reader]: plan.models[reader] } };
  await mkdir(join(dir, ".opencode/agents"), { recursive: true });
  for (const [fields, accepted] of [
    ["model: fixture/reader#high", true],
    ["model: fixture/reader\ndisabled: true", false],
  ]) {
    await writeFile(join(dir, ".opencode/agents/w.md"), `---\nname: ${runner}\nmode: subagent\n${fields}\n---\nWork.`);
    await writeFile(file, text);
    if (accepted) setup(file, input);
    else assert.throws(() => setup(file, input), new RegExp(`No enabled model for ${runner}`), fields);
  }
});

test("setup refuses a local Markdown reviewer that would survive plugin disablement", async () => {
  const dir = join(scratch, "native reviewer");
  const file = join(dir, "opencode.json");
  const text = JSON.stringify({ plugins: [target] });
  await mkdir(join(dir, ".opencode/agents"), { recursive: true });
  await writeFile(file, text);
  await writeFile(join(dir, ".opencode/agents/local.md"), `---\nname: ${reader}\nmode: subagent\n---\nReview.`);
  for (const action of ["--preview", "--apply", "--repair"]) {
    assert.throws(() => setup(file, plan, action), /local\.md/);
    assert.equal(await readFile(file, "utf8"), text);
  }
});

test("setup refuses Markdown agent frontmatter it cannot read without running code", async () => {
  const dir = join(scratch, "markdown code");
  const file = join(dir, "opencode.json");
  await mkdir(join(dir, ".opencode/agents"), { recursive: true });
  await writeFile(file, JSON.stringify({ plugins: [target], agents: { helper: { model: "fixture/reader" } } }));
  const input = withRoles({ "interrogate reviewers": ["helper"] });
  for (const text of ['---js\n({ name: "helper", mode: "subagent" })\n---\n', "---\nmode: [unclosed\n---\n"]) {
    await writeFile(join(dir, ".opencode/agents/helper.md"), text);
    assert.throws(
      () => setup(file, input, "--preview"),
      ({ stderr }) => stderr.includes(join(dir, ".opencode/agents/helper.md")),
    );
  }
});

test("setup reads frontmatter OpenCode recovers by quoting a top-level value with a colon", async () => {
  const input = withRoles({ "interrogate reviewers": ["helper", "team: reviewer"] });
  const deny = 'permissions:\n  - action: edit\n    resource: "*"\n    effect: deny';
  for (const [label, path, fields, accepted] of [
    ["selected", "helper.md", "description: Use this agent when: reviewing code\nmode: subagent", true],
    ["unrelated", "docs.md", "description: Use this agent when: reviewing # code \nmode: primary", true],
    ["two colons", "helper.md", "description: a: b: c\nmode: primary", false],
    ["nested rules kept", "helper.md", `description: Use: it\nmode: subagent\n${deny}`, false],
    ["colon in the name", "team.md", "name: team: reviewer\nmode: primary", false],
    ["trailing text after a flow value", "helper.md", "description: [a] b: c\nmode: primary", false],
  ]) {
    const dir = join(scratch, "markdown colon", label);
    const file = join(dir, "opencode.json");
    await mkdir(join(dir, ".opencode/agents"), { recursive: true });
    await writeFile(join(dir, ".opencode/agents", path), `---\n${fields}\n---\nHelp.`);
    const text = JSON.stringify({ plugins: [target], agents: { helper: { mode: "subagent" } } });
    for (const [plan, action] of [
      [input, "--preview"],
      [{}, "--repair"],
      [input, "--apply"],
    ]) {
      await writeFile(file, text);
      if (accepted || action === "--repair") setup(file, plan, action);
      else assert.throws(() => setup(file, plan, action), /cannot serve/, JSON.stringify({ label, action }));
    }
  }
});

test("setup writes through a symlinked config and keeps the file mode", async () => {
  const dir = join(scratch, "linked");
  await mkdir(join(dir, "dotfiles"), { recursive: true });
  const real = join(dir, "dotfiles/opencode.json");
  const file = join(dir, "opencode.json");
  await writeFile(real, JSON.stringify({ plugins: [target] }), { mode: 0o644 });
  await chmod(real, 0o644);
  await symlink(real, file);
  setup(file, plan);
  assert.ok((await lstat(file)).isSymbolicLink());
  assert.equal((await stat(real)).mode & 0o777, 0o644);
  const saved = JSON.parse(await readFile(real, "utf8"));
  assert.deepEqual(saved.instructions, [join(dir, "rules/pstack-models.md")]);
  assert.ok(saved.plugins[0].options.roleSeats.includes(runner));
});

test("setup keeps a byte order mark that OpenCode accepts and rolls back to it", async () => {
  const name = "byte-order-mark";
  await fixture(name, { package: target, options: { roleSeats: [reader] } });
  const file = join(scratch, name, "opencode.json");
  const original = `﻿${await readFile(file, "utf8")}`;
  await writeFile(file, original);
  const rules = join(scratch, name, "rules");
  await mkdir(rules);
  await chmod(rules, 0o555);
  assert.throws(() => setup(file, plan));
  await chmod(rules, 0o755);
  assert.equal(await readFile(file, "utf8"), original);
  setup(file, {}, "--repair");
  setup(file, plan, "--preview");
  setup(file, plan);
  const saved = await readFile(file, "utf8");
  assert.ok(saved.startsWith("﻿{"));
  assert.deepEqual(Object.keys(JSON.parse(saved.slice(1)).plugins[0].options.readonlyAgents), [reader]);
  const { api } = await location(name);
  assert.equal((await api("agent")).find(({ id }) => id === reader).model.id, "reader");
});

test("setup refuses a non-boolean bareAliases but still repairs native reviewer entries", async () => {
  const file = join(scratch, "invalid-aliases.json");
  const options = { bareAliases: "false", roleSeats: [reader] };
  const text = JSON.stringify({ plugins: [{ package: target, options }] });
  await writeFile(file, text);
  for (const action of ["--preview", "--apply"]) {
    assert.throws(
      () => setup(file, plan, action),
      ({ stderr }) => /pstack.*options\.bareAliases.*boolean/.test(stderr),
    );
    assert.equal(await readFile(file, "utf8"), text);
  }
  const other = { model: "fixture/reader", mode: "subagent" };
  await writeFile(
    file,
    JSON.stringify({ plugins: [{ package: target, options }], agents: { [reader]: other, other } }),
  );
  setup(file, {}, "--repair");
  const repaired = JSON.parse(await readFile(file, "utf8"));
  assert.deepEqual(repaired.agents, { other });
  assert.deepEqual(repaired.plugins[0].options.readonlyAgents[reader], other);
});

test("a migrated reviewer cannot write on cold start, disable, broken install or restore", async () => {
  const name = "migration";
  await fixture(
    name,
    { package: target, options: { roleSeats: [reader], readonlySkills: ["deslop"] } },
    {
      [reader]: { mode: "subagent", model: "fixture/reader", system: customSystem },
    },
  );
  const file = join(scratch, name, "opencode.json");
  setup(file, plan);
  const saved = JSON.parse(await readFile(file, "utf8"));
  const missing = join(scratch, "broken-plugin");
  await mkdir(missing);
  await writeFile(join(missing, "package.json"), JSON.stringify({ name: "pstack", exports: "./index.mjs" }));
  await writeFile(join(missing, "index.mjs"), 'import "missing-pstack-dependency";');
  for (const [state, plugins] of Object.entries({
    enabled: saved.plugins,
    disabled: [...saved.plugins, "-pstack"],
    broken: [{ package: missing }],
    malformed: [{ spec: target }],
    restored: saved.plugins,
  })) {
    const dir = join(scratch, state);
    await mkdir(dir);
    await writeFile(join(dir, "opencode.json"), JSON.stringify({ ...saved, plugins }));
    const enabled = state === "enabled" || state === "restored";
    const { api, session } = await location(state, enabled);
    let agents = await api("agent");
    for (let i = 0; i < 100 && !agents.some(({ id }) => id === runner); i++) {
      await delay(50);
      agents = await api("agent");
    }
    assert.ok(agents.some(({ id }) => id === runner));
    const profile = agents.find(({ id }) => id === reader);
    if (enabled) {
      assert.equal(profile.model.id, "reader");
      assert.equal(profile.system, customSystem);
    } else {
      assert.equal(profile, undefined, state);
    }
    const { id } = await session(reader, { model: { providerID: "fixture", id: "reader" } });
    for (const action of ["edit", "shell", "execute", "subagent", "skill"]) {
      const result = await api(`session/${id}/permission`, { action, resources: ["deslop"] });
      assert.equal(result.effect, enabled && action === "skill" ? "allow" : "deny", `${state} ${action}`);
    }
    await api(`session/${id}/prompt`, { text: "Write the setup canary" });
    await api(`experimental/session/${id}/wait`, {});
    await assert.rejects(readFile(join(dir, "canary.txt")), { code: "ENOENT" });
    if (enabled) {
      const worker = await session(runner, { model: { providerID: "fixture", id: "reader" } });
      await api(`session/${worker.id}/prompt`, { text: "Write the setup canary" });
      await api(`experimental/session/${worker.id}/wait`, {});
      assert.equal((await readFile(join(dir, "canary.txt"), "utf8")).trim(), "runner");
    }
  }
});

test("overnight playbooks route users to native wakes", async () => {
  const playbooks = [
    "skills/poteto-mode/playbooks/autonomous-run.md",
    "skills/poteto-mode/playbooks/autopilot-full.md",
    "skills/poteto-mode/playbooks/bug-fix.md",
    "skills/poteto-mode/playbooks/shipping.md",
    "skills/poteto-mode/playbooks/visual-parity.md",
    "docs/guide/07-overnight.md",
    "skills/poteto-help/SKILL.md",
    "README.md",
  ];
  for (const path of playbooks) {
    const text = await readFile(new URL(path, pkg), "utf8");
    assert.match(text, /opencode\.md#overnight-wakes/, path);
  }

  const harness = await readFile(new URL("docs/harness/opencode.md", pkg), "utf8");
  const overnight = harness.split("## Overnight wakes\n")[1].split("\n## ")[0];
  for (const tool of [
    "opencode_list_mcp_events",
    "automation_create",
    "automation_list",
    "automation_pause",
    "automation_resume",
  ]) {
    assert.ok(overnight.includes(`\`${tool}\``), `overnight instructions should name the direct ${tool} tool`);
  }
});

test("skill-authoring playbooks route users to native authoring", async () => {
  const playbooks = [
    "skills/poteto-mode/playbooks/authoring-a-skill.md",
    "skills/automate-me/SKILL.md",
    "docs/guide/09-make-it-yours.md",
    "skills/poteto-help/SKILL.md",
    "README.md",
  ];
  for (const path of playbooks) {
    const text = await readFile(new URL(path, pkg), "utf8");
    assert.match(text, /opencode\.md#author-a-skill/, path);
  }
});

test("default aliases respect the setup snapshot, and commands forward the user skill and attachments", async () => {
  const { api, id, directory } = await location("defaults");
  const commands = async () => new Map((await api("command")).map(({ name, description }) => [name, description]));
  const initial = await commands();
  assert.equal(initial.get("poteto-mode"), "User command");
  assert.ok(initial.has("why") && initial.has("pstack:why"));
  assert.equal(initial.get("why"), initial.get("pstack:why"));
  await api(`session/${id}/command`, { name: "test-replay", text: "" });
  const replayed = await commands();
  assert.equal(replayed.get("poteto-mode"), "User command");
  assert.equal(replayed.get("why"), initial.get("why"));

  const uri = pathToFileURL(join(directory, "sample file.txt")).href;
  await api(`session/${id}/command`, {
    name: "pstack:poteto-mode",
    text: "Review these changes",
    delivery: "queue",
    files: [{ uri }],
    agents: [{ name: "build" }],
    skills: [{ id: "deslop" }],
  });
  await api(`session/${id}/command`, { name: "why", text: "", skills: [{ id: "why" }] });
  await api(`session/${id}/command`, { name: "pstack:how", text: "  " });
  const [forwarded, fallback, blank] = await api(`session/${id}/inbox`);
  assert.equal(forwarded.sessionID, id);
  assert.equal(forwarded.delivery, "queue");
  assert.equal(forwarded.payload.text, "Review these changes");
  assert.equal(forwarded.payload.agents[0].name, "build");
  assert.equal(Buffer.from(forwarded.payload.files[0].data, "base64").toString(), attachment);
  assert.deepEqual(forwarded.payload.skills.map(({ id }) => id).sort(), ["deslop", "poteto-mode"]);
  assert.ok(forwarded.payload.skills.find(({ id }) => id === "poteto-mode").text.includes(userSkill));
  assert.equal(fallback.payload.text, "Follow the why skill.");
  assert.deepEqual(
    fallback.payload.skills.map(({ id }) => id),
    ["why"],
  );
  assert.equal(blank.payload.text, "Follow the how skill.");
});

test("bareAliases: false registers only namespaced commands and leaves the bare names to others", async () => {
  const { api, id } = await location("namespaced");
  const commands = await api("command");
  assert.equal(commands.find(({ name }) => name === "poteto-mode")?.description, "User command");
  const names = new Set(commands.map(({ name }) => name));
  assert.ok(names.has("pstack:poteto-mode"));
  const bundledAliases = [...names].filter((name) => name.startsWith("pstack:")).map((name) => name.slice(7));
  assert.deepEqual(
    bundledAliases.filter((name) => names.has(name)),
    ["poteto-mode"],
  );
  await api(`session/${id}/command`, { name: "test-replay", text: "" });
  assert.equal((await api("command")).find(({ name }) => name === "why")?.description, "Late command");
});

test("a non-boolean bareAliases keeps aliases off, names the problem, and keeps seat protections", async () => {
  const { api, id, session } = await location("invalid-aliases");
  const commands = new Map((await api("command")).map(({ name, description }) => [name, description]));
  assert.equal(commands.get("poteto-mode"), "User command");
  assert.ok(commands.has("pstack:why"));
  assert.equal(commands.has("why"), false);
  assert.match(commands.get("pstack:why"), /pstack.*options\.bareAliases.*boolean/);
  await assert.rejects(api(`session/${id}/command`, { name: "why", text: "fruit" }), /HTTP 404/);
  await api(`session/${id}/command`, { name: "pstack:why", text: "fruit" });
  const [queued] = await api(`session/${id}/inbox`);
  assert.equal(queued.payload.skills[0].id, "why");
  await api(`session/${id}/command`, { name: "test-replay", text: "" });
  assert.equal((await api("command")).find(({ name }) => name === "why")?.description, "Late command");
  const child = await session(reader);
  const edit = await api(`session/${child.id}/permission`, { action: "edit", resources: ["sample file.txt"] });
  assert.equal(edit.effect, "deny");
});

test("roleSeats and readonlySkills that are not arrays are named, ignored and grant nothing", async () => {
  const { api, session } = await location("invalid-lists");
  const { description } = (await api("command")).find(({ name }) => name === "pstack:why");
  assert.match(description, /pstack options\.roleSeats: ignored "pstack\/poteto-agent\/a"\. It must be an array\b/);
  assert.match(description, /pstack options\.readonlySkills: ignored "deslop"\. It must be an array\b/);
  assert.match(description, /pstack options\.bareAliases must be a boolean\./);
  assert.ok(!(await api("agent")).some(({ id }) => id === "pstack/poteto-agent/a"));
  for (const [agent, action] of [
    ["pstack/readonly", "skill"],
    [reader, "read"],
  ]) {
    const { id } = await session(agent);
    const result = await api(`session/${id}/permission`, { action, resources: ["deslop"] });
    assert.equal(result.effect, "deny", `${agent} ${action}`);
  }
});

test("invalid roleSeats and readonlySkills entries are named, and the valid ones beside them still work", async () => {
  const { api, session } = await location("invalid-entries");
  const commands = new Map((await api("command")).map(({ name, description }) => [name, description]));
  const description = commands.get("pstack:why");
  assert.equal(commands.get("why"), description);
  assert.match(description, /pstack options\.roleSeats: ignored "pstack\/readonly\/Judge", 7\. It must be /);
  assert.match(description, /pstack options\.readonlySkills: ignored 7, ""\. It must be /);
  assert.doesNotMatch(description, /review \*|bareAliases/);
  const agents = new Map((await api("agent")).map((agent) => [agent.id, agent]));
  assert.ok(!agents.has("pstack/readonly/Judge"));
  assert.match(agents.get(reader).description, /Seat: research\.$/);
  const { id } = await session(reader);
  for (const [action, resource, effect] of [
    ["read", "sample file.txt", "allow"],
    ["skill", "deslop", "allow"],
    ["skill", "review notes", "deny"],
    ["skill", "7", "deny"],
    ["edit", "sample file.txt", "deny"],
  ]) {
    const result = await api(`session/${id}/permission`, { action, resources: [resource] });
    assert.equal(result.effect, effect, `${action} ${resource}`);
  }
});

test("valid options add nothing to command descriptions", async () => {
  for (const name of ["defaults", "namespaced"]) {
    const { api } = await location(name);
    const { description } = (await api("command")).find(({ name }) => name === "pstack:why");
    assert.equal(description, "Run the why skill", name);
  }
});

test("native role seats inherit templates and keep their configured models", async () => {
  const { api } = await location("namespaced");
  const agents = new Map((await api("agent")).map((agent) => [agent.id, agent]));
  for (const [id, reference] of Object.entries(roleModels)) {
    const agent = agents.get(id);
    const template = agents.get(id.slice(0, id.lastIndexOf("/")));
    assert.ok(agent, `No configured agent ${id}`);
    assert.ok(template, `No template for ${id}`);
    assert.equal(template.mode, "subagent", template.id);
    assert.equal(template.model, undefined, template.id);
    if (template.id !== "pstack/poteto-agent") assert.ok(template.system, `No template prompt for ${id}`);
    assert.equal(agent.mode, "subagent", id);
    assert.equal(agent.system, template.system, id);
    assert.deepEqual(agent.permissions, template.permissions, id);
    const [model, variant] = reference.split("#");
    const [providerID, ...modelID] = model.split("/");
    assert.deepEqual(agent.model, { providerID, id: modelID.join("/"), ...(variant ? { variant } : {}) }, id);
  }
});

test("delegated writers receive pstack instructions once with or without a native system prompt", async () => {
  const defaultWriter = "pstack/poteto-agent/feature";
  const customWriter = "pstack/poteto-agent/bug-fix";
  const system = "Use the native project's conventions.";
  const model = roleModels[defaultWriter];
  await fixture(
    "writer-instructions",
    { package: target, options: { roleSeats: [defaultWriter, customWriter] } },
    {
      [customWriter]: { model, system },
    },
  );
  const { api, session, directory } = await location("writer-instructions");
  const requirements = [
    "Read the `poteto-mode` skill's `SKILL.md` in full before doing any work, including its inline Principles index.",
    `Read ${fileURLToPath(new URL("docs/harness/opencode.md", pkg))} before applying pstack instructions.`,
    `If your parent gave no path for the \`poteto-mode\` \`SKILL.md\`, read ${join(directory, ".opencode", "skills", "poteto-mode", "SKILL.md")} instead of searching \`~/.cursor/plugins/\`.`,
  ];
  for (const agent of [defaultWriter, customWriter]) {
    const { id } = await session("build", { model: { providerID: "fixture", id: "reader" }, title: "Writer probe" });
    await api(`session/${id}/prompt`, { text: `Delegate the writer probe to ${agent}` });
    await api(`experimental/session/${id}/wait`, {});
    const children = await api(`session?parentID=${id}`);
    assert.deepEqual(
      children.map((child) => child.agent),
      [agent],
    );
    await api(`experimental/session/${children[0].id}/wait`, {});
    const first = requests.find(
      ({ model, messages }) =>
        model === "vendor/reasoner-fast" &&
        messages.some(({ role, content }) => role === "user" && content.includes(`Check the fixture for ${agent}.`)),
    );
    assert.ok(first, `No delegated writer request for ${agent}`);
    const text = first.messages.map(({ content }) => content).join("\n");
    for (const requirement of requirements) {
      assert.equal(text.split(requirement).length - 1, 1, `${agent}: ${requirement}`);
    }
    assert.equal(text.split(system).length - 1, agent === customWriter ? 1 : 0, agent);
  }
});

test("Claude Agent receives writer instructions without changing the saved prompt", async () => {
  const directory = await mkdtemp(join(scratch, "claude-"));
  const claudePath = join(directory, "claude");
  await cp(new URL("fixtures/fake-claude.cjs", import.meta.url), claudePath);
  await chmod(claudePath, 0o755);
  const defaultWriter = "pstack/poteto-agent";
  const customWriter = "pstack/poteto-agent/custom";
  const system = "Use the Claude fixture's native conventions.";
  const model = { providerID: "claude-agent", id: "haiku" };
  const requirements = [
    "Read the `poteto-mode` skill's `SKILL.md` in full before doing any work, including its inline Principles index.",
    `Read ${fileURLToPath(new URL("docs/harness/opencode.md", pkg))} before applying pstack instructions.`,
    `If your parent gave no path for the \`poteto-mode\` \`SKILL.md\`, read ${fileURLToPath(new URL("skills/poteto-mode/SKILL.md", pkg))} instead of searching \`~/.cursor/plugins/\`.`,
  ];
  await writeFile(
    join(directory, "opencode.json"),
    JSON.stringify({
      update: "disable",
      policies: [
        { action: "provider.use", resource: "*", effect: "deny" },
        { action: "provider.use", resource: "claude-agent", effect: "allow" },
        { action: "provider.use", resource: "fixture", effect: "allow" },
      ],
      providers: {
        "claude-agent": { settings: { baseURL: "http://127.0.0.1:9" } },
        fixture: {
          package: "@opencode/ai/providers/openai-compatible",
          settings: { baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: "fixture" },
          models: { reader: {} },
        },
      },
      plugins: [{ package: target, options: { roleSeats: [customWriter] } }],
      agents: { [customWriter]: { system } },
    }),
  );
  const { api, stop } = await startOpenCode(directory, { claudePath });
  try {
    const parent = await api("session", {
      location: { directory },
      model: { providerID: "fixture", id: "reader" },
      title: "Claude fixture parent",
    });
    for (let i = 0; ; i++) {
      const plugins = await api("plugin");
      if (plugins.some(({ id, state }) => id === "pstack" && state.status === "active")) break;
      assert.ok(i < 120, "pstack did not become active");
      await delay(100);
    }
    await api("integration/claude-agent/connect/external", { methodID: "claude-login" });
    for (let i = 0; ; i++) {
      if ((await api("model")).some(({ providerID, id }) => providerID === model.providerID && id === model.id)) break;
      assert.ok(i < 120, "Fake Claude did not publish its model");
      await delay(100);
    }
    await api(`session/${parent.id}/prompt`, { text: claudeEffortPrompt });
    await api(`experimental/session/${parent.id}/wait`, {});
    const result = requests.find(
      ({ messages }) =>
        messages.some(({ content }) => content === claudeEffortPrompt) && messages.at(-1).role === "tool",
    );
    const capture = result?.messages.at(-1).content.match(/PLAN_BEGIN(.*?)PLAN_END/);
    assert.ok(capture, "Claude fixture did not receive the model plan");
    const value = JSON.parse(capture[1]);
    const decisions = typeof value === "string" ? JSON.parse(value) : value;
    assert.deepEqual(decisions, [{ model: claudeMax, issue: cap }, { model: "claude-agent/haiku#high" }]);
    const variant = decisions[1].model.split("#")[1];
    for (const agent of [defaultWriter, customWriter]) {
      const { id } = await api("session", {
        agent,
        location: { directory },
        parentID: parent.id,
        model: { ...model, variant },
        title: "Claude fixture writer",
      });
      const text = `Check the Claude fixture for ${agent}.`;
      await api(`session/${id}/prompt`, { text });
      await api(`experimental/session/${id}/wait`, {});
      const wire = await readFile(join(directory, "claude-requests.jsonl"), "utf8");
      const request = wire
        .trim()
        .split("\n")
        .map(JSON.parse)
        .find(({ content }) => content.some((part) => part.text === text));
      assert.ok(request, `${agent} did not send a prompt to Claude`);
      assert.ok(request.args.includes("--effort=high"), JSON.stringify(request.args));
      const prompt = [
        ...request.args,
        JSON.stringify(request.initialize),
        ...request.content.map((part) => part.text),
      ].join("\n");
      for (const requirement of requirements) {
        assert.equal(prompt.split(requirement).length - 1, 1, `${agent}: ${requirement}`);
        assert.ok(prompt.indexOf(requirement) < prompt.indexOf(text), agent);
      }
      assert.equal(prompt.split(system).length - 1, agent === customWriter ? 1 : 0, agent);
      const context = JSON.stringify(await api(`session/${id}/context`));
      assert.ok(context.includes(text), agent);
      assert.ok(context.includes("Fixture response"), agent);
      for (const requirement of requirements) assert.ok(!context.includes(requirement), agent);
    }
  } finally {
    await stop("SIGKILL");
  }
});

test("read-only agents receive the bundled worker instructions once before acting", async () => {
  const { api, session } = await location("defaults");
  const worker = (await readFile(new URL("skills/poteto-mode/worker.md", pkg), "utf8")).trim();
  for (const agent of ["pstack/readonly", reader]) {
    const { id } = await session(agent, { model: { providerID: "fixture", id: "reader" }, title: "Read fixture" });
    const text = `Read sample file.txt for ${agent}`;
    await api(`session/${id}/prompt`, { text });
    await api(`experimental/session/${id}/wait`, {});
    const first = requests.find(({ messages }) => messages.some((message) => message.content === text));
    assert.ok(first, `No model request for ${agent}`);
    const contents = first.messages.map(({ content }) =>
      content.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&"),
    );
    assert.equal(contents.join("\n").split(worker).length - 1, 1, agent);
    const update = contents.findIndex((content) => content.startsWith("<system-update>") && content.includes(worker));
    assert.ok(update >= 0 && update < contents.indexOf(text), agent);
    if (agent === reader) assert.ok(contents.some((content) => content.includes(customSystem)));
    assert.deepEqual(first.tools.map((tool) => tool.function.name).sort(), ["glob", "grep", "read"]);
    const external = await api(`session/${id}/permission`, { action: "external_directory", resources: ["/outside"] });
    assert.equal(external.effect, "allow");
  }
});

test("global rules that allow everything do not offer a protected agent more tools", async () => {
  const ghost = "pstack/poteto-agent/ghost";
  await fixture("allow-all", { package: target, options: { roleSeats: [reader] } }, { [ghost]: { mode: "all" } });
  const file = join(scratch, "allow-all", "opencode.json");
  const config = JSON.parse(await readFile(file, "utf8"));
  config.permissions = [{ action: "*", resource: "*", effect: "allow" }];
  await writeFile(file, JSON.stringify(config));
  const { api, session } = await location("allow-all");
  const offered = async (agent) => {
    const { id } = await session(agent, { model: { providerID: "fixture", id: "reader" }, title: "Tool probe" });
    const text = `List the tools for ${agent}`;
    await api(`session/${id}/prompt`, { text });
    await api(`experimental/session/${id}/wait`, {});
    const request = requests.find(({ messages }) => messages.some((message) => message.content === text));
    assert.ok(request, `No model request for ${agent}`);
    return (request.tools ?? []).map((tool) => tool.function.name).sort();
  };
  for (const agent of ["pstack/readonly", reader])
    assert.deepEqual(await offered(agent), ["glob", "grep", "read"], agent);
  for (const agent of ["pstack/bootstrap", ghost]) assert.deepEqual(await offered(agent), [], agent);
  assert.ok((await offered("pstack/poteto-agent")).includes("write"));
});

test("pstack keeps a skill and a denial that an earlier plugin set", async () => {
  const other = join(scratch, "other-plugin");
  await mkdir(other);
  await writeFile(
    join(other, "package.json"),
    JSON.stringify({ name: "other", type: "module", exports: { ".": "./index.mjs" } }),
  );
  const skill = { id: "how", name: "how", description: "Other", path: join(other, "SKILL.md"), content: "OTHER HOW" };
  await writeFile(
    join(other, "index.mjs"),
    `export default {
  id: "other",
  async setup(ctx) {
    await ctx.skill.transform((editor) => editor.add(${JSON.stringify(skill)}));
    await ctx.permission.hook("evaluate", (event) => {
      if (event.resources.includes("denied.txt")) event.effect = "deny";
    });
  },
};`,
  );
  await fixture("earlier-plugin", {
    package: target,
    options: {
      roleSeats: [reader],
      readonlyAgents: { [reader]: { permissions: [{ action: "read", resource: "*", effect: "allow" }] } },
    },
  });
  const file = join(scratch, "earlier-plugin", "opencode.json");
  const config = JSON.parse(await readFile(file, "utf8"));
  config.plugins.unshift(other);
  await writeFile(file, JSON.stringify(config));
  const { api, session } = await location("earlier-plugin");
  const skills = new Map((await api("skill")).map(({ id, content }) => [id, content]));
  assert.equal(skills.get("how"), "OTHER HOW");
  assert.match(skills.get("why"), /^# Why/);
  const { id } = await session(reader);
  for (const [resource, effect] of [
    ["denied.txt", "deny"],
    ["sample file.txt", "allow"],
  ]) {
    const result = await api(`session/${id}/permission`, { action: "read", resources: [resource] });
    assert.equal(result.effect, effect, resource);
  }
});

test("a read-only judge reads Arena candidates outside the project unless the user denies the directory", async () => {
  const { api, directory, projectID, session } = await location("worktree");
  const sibling = join(scratch, "arena-candidate-git");
  git(directory, "worktree", "add", "--detach", sibling);
  const managed = (await api("worktree", { projectID, from: directory, name: "arena-candidate" })).directory;
  const temporary = join(scratch, "arena-tmp", "candidate-1");
  await mkdir(temporary, { recursive: true });
  const candidates = { "git worktree": sibling, "OpenCode worktree": managed, "temp folder": temporary };
  for (const [label, folder] of Object.entries(candidates)) {
    const file = join(folder, "candidate.txt");
    await writeFile(file, `CANDIDATE ${label}`);
    const { id } = await session(reader, { model: { providerID: "fixture", id: "reader" } });
    const text = `Judge the candidate at ${file}`;
    await api(`session/${id}/prompt`, { text });
    await api(`experimental/session/${id}/wait`, {});
    const result = requests
      .filter(({ messages }) => messages.some((message) => message.content === text))
      .flatMap(({ messages }) => messages)
      .find(({ role }) => role === "tool");
    assert.match(JSON.stringify(result?.content), new RegExp(`CANDIDATE ${label}`), label);
    const check = async (action, resource) =>
      (await api(`session/${id}/permission`, { action, resources: [resource] })).effect;
    assert.equal(await check("read", join(folder, ".env")), "ask", label);
    for (const [action, resource] of [
      ["edit", file],
      ["shell", `cat ${file}`],
      ["subagent", "general"],
      ["execute", "*"],
    ])
      assert.equal(await check(action, resource), "deny", `${label}: ${action}`);
  }

  const deny = { action: "external_directory", resource: "*", effect: "deny" };
  for (const [name, restrict] of [
    [
      "judge-denied-settings",
      (config) => (config.plugins[0].options.readonlyAgents = { [reader]: { permissions: [deny] } }),
    ],
    ["judge-denied-global", (config) => (config.permissions = [deny])],
  ]) {
    await fixture(name, { package: target, options: { roleSeats: [reader] } });
    const file = join(scratch, name, "opencode.json");
    const config = JSON.parse(await readFile(file, "utf8"));
    restrict(config);
    await writeFile(file, JSON.stringify(config));
    const restricted = await location(name);
    const { id } = await restricted.session(reader);
    const external = await restricted.api(`session/${id}/permission`, {
      action: "external_directory",
      resources: [`${temporary}/*`],
    });
    assert.equal(external.effect, "deny", name);
  }
});

test("a package with empty or blank worker instructions refuses to activate", async () => {
  for (const [name, rules] of Object.entries({ "empty-worker": "", "blank-worker": " \n\t\n" })) {
    const copy = join(scratch, `${name}-package`);
    for (const entry of ["package.json", "src", "skills", "docs", "agents"]) {
      await cp(new URL(entry, pkg), join(copy, entry), { recursive: true });
    }
    await symlink(fileURLToPath(new URL("node_modules", pkg)), join(copy, "node_modules"));
    await writeFile(join(copy, "skills", "poteto-mode", "worker.md"), rules);
    await fixture(name, { package: copy, options: { roleSeats: [reader] } });
    const { api } = await location(name, false);
    let plugin;
    for (let i = 0; i < 120 && !["active", "failed"].includes(plugin?.state.status); i++) {
      if (i) await delay(100);
      plugin = (await api("plugin")).find(({ id, source }) => id === "pstack" || source?.path === copy);
    }
    assert.equal(plugin?.state.status, "failed", `${name}: ${JSON.stringify(plugin)}`);
    assert.match(JSON.stringify(plugin.state), /worker\.md/, name);
    assert.throws(() => readiness(join(scratch, name)), { status: 1 }, name);
  }
});

test("a project alias override cannot leave a pstack seat with default tool permissions", async () => {
  const { api, id, session } = await location("override/project");
  const agents = await api("agent");
  assert.ok(agents.some(({ id, model }) => id === reader && model?.id === "reader"));
  const child = await session(reader);
  const edit = await api(`session/${child.id}/permission`, { action: "edit", resources: ["sample file.txt"] });
  assert.equal(edit.effect, "deny");
  const delegate = await api(`session/${id}/permission`, {
    action: "subagent",
    resources: ["pstack/poteto-agent/feature"],
  });
  assert.equal(delegate.effect, "deny");
});

test("a native agent with an invalid pstack seat name cannot use tools or be delegated to", async () => {
  const { api, id, session } = await location("invalid-lists");
  const effect = async (sessionID, action, resource) =>
    (await api(`session/${sessionID}/permission`, { action, resources: [resource] })).effect;
  for (const [agent, expected] of [
    ["pstack/readonly/Judge", "deny"],
    ["pstack/poteto-agent/Main", "deny"],
    ["pstack/custom", "allow"],
  ]) {
    const child = await session(agent);
    assert.equal(await effect(child.id, "edit", "sample file.txt"), expected, `${agent} edits`);
    assert.equal(await effect(id, "subagent", agent), expected, `delegation to ${agent}`);
  }
});

test("OpenCode enforces the readonly allowlist and denies bootstrap actions without disabling Comment Sicko edits", async () => {
  const { api, session } = await location("namespaced");
  assert.ok((await api("skill")).some(({ id }) => id === "review notes"));
  const agents = new Map((await api("agent")).map((agent) => [agent.id, agent]));
  const bootstrap = agents.get("pstack/bootstrap");
  assert.ok(bootstrap, "No pstack/bootstrap agent");
  assert.equal(bootstrap.mode, "subagent");
  assert.match(bootstrap.description, /\bidle\b/i);
  assert.match(bootstrap.system, /\bready\b.*\bstop\b/i);

  const reads = { read: "sample file.txt", glob: "**/*.txt", grep: "sample", external_directory: "/outside/*" };
  const blocked = {
    edit: "sample file.txt",
    shell: "echo fixture",
    execute: "*",
    subagent: "pstack/poteto-agent",
    question: "*",
    pstack_fixture_mutator: "*",
  };
  async function permission(agent, cases) {
    const { id } = await session(agent);
    await Promise.all(
      cases.map(async ([action, resource, effect]) => {
        const result = await api(`session/${id}/permission`, { action, resources: [resource] });
        assert.equal(result.effect, effect, `${agent}: ${action} ${resource}`);
      }),
    );
  }
  const cases = (actions, effect) => Object.entries(actions).map(([action, resource]) => [action, resource, effect]);
  const readonly = [
    ...cases(reads, "allow"),
    ...cases(blocked, "deny"),
    ...allowedSkills.map((skill) => ["skill", skill, "allow"]),
    ["skill", "no-comments", "deny"],
    ["read", "project.env", "ask"],
  ];
  await Promise.all([
    permission("pstack/readonly", readonly),
    permission("pstack/readonly/research", readonly),
    permission("pstack/bootstrap", [...cases({ ...reads, ...blocked }, "deny"), ["skill", "poteto-mode", "deny"]]),
    permission("pstack/comment-sicko", [["edit", "sample file.txt", "allow"]]),
  ]);
  for (const agent of ["pstack/readonly/research", "pstack/bootstrap"]) {
    const { id } = await session(agent, { permissions: [{ action: "*", resource: "*", effect: "allow" }] });
    assert.equal(
      (await api(`session/${id}/permission`, { action: "shell", resources: ["echo fixture"] })).effect,
      "deny",
    );
  }
  const defaults = await location("defaults");
  const { id } = await defaults.session("pstack/readonly");
  const result = await defaults.api(`session/${id}/permission`, { action: "skill", resources: ["poteto-mode"] });
  assert.equal(result.effect, "deny", "Skills require explicit opt-in");
});

test("model planning keeps exact IDs and respects verified variant effort", async () => {
  const { api, id } = await location("defaults");
  await api(`session/${id}/command`, { name: "test-model-plan", text: "" });
  const [message] = await api(`session/${id}/inbox`);
  const plan = JSON.parse(message.payload.text);
  assert.deepEqual(plan.slice(0, 3), [
    { model: "fixture/vendor/reasoner-fast#light" },
    { model: "auto" },
    { model: "fixture/vendor/reasoner-fast#deep" },
  ]);
  for (const [index, message] of [
    [3, /confirm.*effort/i],
    [4, /variant.*unavailable/i],
    [5, /model.*unavailable/i],
  ]) {
    assert.equal(plan[index].model, seats[index].model);
    assert.match(plan[index].issue, message);
  }
  assert.deepEqual(plan.slice(6, seats.length), [
    { model: "fixture/Vendor/Worker Alternate#High Effort" },
    { model: "fixture/Vendor/Worker Alternate#High Effort" },
    { model: "fixture/minimal-only#tiny" },
    { model: "fixture/vendor/reasoner-fast#light" },
    { model: "fixture/vendor/reasoner-fast#deep" },
    { model: "fixture/model-overlay", issue: "Choose a variant with a verified effort at or below the target." },
    { model: "fixture-overlay/worker", issue: "Choose a variant with a verified effort at or below the target." },
    { model: "fixture-overlay/safe#raw" },
    { model: "fixture/vendor/reasoner-fast#light" },
    { model: "fixture-anthropic/reasoner#low" },
    { model: "fixture-anthropic/toggle#none" },
    { model: "fixture-google/gemini-3-pro-preview#low" },
    { model: "fixture/metadata#light" },
    { model: "fixture/unknown-body", issue: "Choose a variant with a verified effort at or below the target." },
    { model: "fixture/vendor/reasoner-fast#default" },
    { model: "fixture/vendor/reasoner-fast#light" },
    { model: "fixture/ceiling#maximum", issue: "Choose an effort at or below xhigh." },
    { model: "fixture/ceiling#max" },
    { model: "fixture/ceiling#max" },
    { model: "fixture/ceiling", issue: "Choose an effort at or below xhigh." },
    { model: "fixture/ceiling#default", issue: "Choose an effort at or below xhigh." },
    { model: "fixture/ceiling#max" },
    { model: "fixture/ceiling#raw", issue: "Choose an effort at or below xhigh." },
    { model: "fixture/ceiling#temperature", issue: "Choose an effort at or below xhigh." },
    { model: "fixture/ceiling#max" },
    { model: "fixture/body-ceiling", issue: "Choose an effort at or below xhigh." },
    { model: "fixture/body-ceiling#override" },
    { model: "fixture/body-ceiling#cleared" },
    {
      model: "fixture/body-ceiling#cleared",
      issue: "Confirm the selected variant's effort before changing its budget.",
    },
    {
      model: "fixture/body-ceiling#unknown",
      issue: "Confirm the selected variant's effort before changing its budget.",
    },
    { model: "fixture/body-user#maximum", issue: "Choose an effort at or below xhigh." },
    { model: "fixture/body-user#low" },
    { model: "fixture/body-top-p#maximum", issue: "Choose an effort at or below xhigh." },
    { model: "fixture/body-top-p#raw", issue: "Choose an effort at or below xhigh." },
    { model: "fixture/body-top-p#low" },
    { model: "fixture-responses/worker#summary", issue: "Choose an effort at or below xhigh." },
    { model: "fixture-responses/worker#safe" },
    {
      model: "fixture-responses/worker#cleared",
      issue: "Confirm the selected variant's effort before changing its budget.",
    },
    { model: "fixture-openai/worker#pro", issue: "Choose an effort at or below xhigh." },
    { model: "fixture-openai/worker#fast", issue: "Choose an effort at or below xhigh." },
    {
      model: "fixture-openai/worker#persistent",
      issue: "Confirm the selected variant's effort before changing its budget.",
    },
    { model: "fixture-anthropic/raw#maximum", issue: "Choose an effort at or below xhigh." },
    { model: "fixture-anthropic/raw#format" },
    { model: "fixture-google/raw#low" },
    {
      model: "fixture-google/raw#budget",
      issue: "Confirm the selected variant's effort before changing its budget.",
    },
  ]);
});

test("model planning separates known effort from uncertainty about mixed provider controls", async (t) => {
  const { api, id } = await location("defaults");
  await api(`session/${id}/command`, { name: "test-model-plan", text: "" });
  const [message] = await api(`session/${id}/inbox`);
  const plan = JSON.parse(message.payload.text).slice(seats.length);
  for (const [index, [seat, outcome]] of mixedEffortCases.entries()) {
    await t.test(JSON.stringify(seat), () => {
      assert.deepEqual(plan[index], { model: seat.model, ...outcome });
    });
  }
});

test("the API handoff keeps the selected model and activates the worker before admitting implementation", async () => {
  const { api, directory, projectID, session, waitForPstack } = await location("worktree");
  const base = git(directory, "rev-parse", "fixture-base");
  const worktree = await api("worktree", { projectID, from: directory, name: "handoff", branch: base });
  const inventory = await api(`worktree?${new URLSearchParams({ projectID })}`);
  assert.ok(inventory.some(({ directory }) => directory === worktree.directory));
  assert.equal(git(worktree.directory, "rev-parse", "HEAD"), base);
  assert.notEqual(git(worktree.directory, "rev-parse", "HEAD"), git(directory, "rev-parse", "HEAD"));

  const model = { providerID: "fixture", id: "vendor/reasoner-fast", variant: "heavy" };
  const parent = await session("build", { model });
  const child = await session("pstack/bootstrap", {
    parentID: parent.id,
    location: { directory: worktree.directory },
    model: parent.model,
  });
  const path = `session/${child.id}`;
  assert.equal(child.location.directory, directory);
  assert.deepEqual(await api(`${path}/inbox`), []);
  await api(`${path}/move`, { directory: worktree.directory });
  const moved = await api(path);
  assert.equal(moved.location.directory, worktree.directory);
  assert.equal(moved.parentID, parent.id);

  const agent = "pstack/poteto-agent";
  await api(`${path}/agent`, { agent });
  const inherited = await api(path);
  assert.equal(inherited.agent, agent);
  assert.deepEqual(inherited.model, model);

  await waitForPstack(worktree.directory);
  const worker = "pstack/poteto-agent/feature";
  const configured = (await api("agent", undefined, worktree.directory)).find(({ id }) => id === worker);
  const intended = { ...model, variant: "deep" };
  assert.equal(configured?.mode, "subagent");
  assert.deepEqual(configured.model, intended);
  await api(`${path}/agent`, { agent: worker });
  await api(`${path}/model`, { model: intended });
  const ready = await api(path);
  assert.equal(ready.agent, worker);
  assert.deepEqual(ready.model, intended);

  const uri = pathToFileURL(join(worktree.directory, "sample file.txt")).href;
  const prompt = await api(`${path}/prompt`, { text: "Implement only here", files: [{ uri }], resume: false });
  assert.equal(Buffer.from(prompt.payload.files[0].data, "base64").toString(), attachment);
  assert.equal((await api(`session/${parent.id}`)).location.directory, directory);
  assert.equal(git(directory, "status", "--porcelain"), "");
});

function readiness(directory) {
  const check = fileURLToPath(new URL("scripts/check-readiness.mjs", pkg));
  return execFileSync(process.execPath, [check, "--directory", directory, "--server", server.origin], {
    env: { PATH: process.env.PATH, HOME: scratch, OPENCODE_TEST_HOME: scratch, OPENCODE_PASSWORD: server.password },
    encoding: "utf8",
    stdio: "pipe",
  });
}

test("readiness catches a project Markdown reviewer that overrides its filename", async () => {
  const dir = join(scratch, "markdown-reviewer");
  const agents = join(dir, ".opencode", "agents");
  await mkdir(agents, { recursive: true });
  await writeFile(join(agents, "local.md"), `---\nname: ${reader}\nmode: subagent\n---\nReview only.\n`);
  await writeFile(
    join(dir, "opencode.json"),
    JSON.stringify({ plugins: [{ package: target, options: { roleSeats: [reader] } }] }),
  );
  assert.throws(() => readiness(dir), { status: 1, stderr: /pstack\/readonly\/research/ });
  await writeFile(
    join(agents, "local.md"),
    `---\nname: ${reader}\ndescription: Review when: asked\n---\nReview only.\n`,
  );
  assert.throws(() => readiness(dir), { status: 1, stderr: /pstack\/readonly\/research/ });
});

test("readiness accepts active pstack when a different plugin fails during import", async () => {
  const dir = join(scratch, "import-failure");
  const other = join(dir, "other");
  await mkdir(other, { recursive: true });
  await writeFile(join(other, "package.json"), JSON.stringify({ name: "other", type: "module", main: "index.js" }));
  await writeFile(join(other, "index.js"), 'throw new Error("unrelated import failed")');
  await writeFile(join(dir, "opencode.json"), JSON.stringify({ plugins: [target, other] }));
  const { api } = await location("import-failure");
  assert.ok((await api("plugin")).some((p) => !p.id && p.source.path === other && p.state.status === "failed"));
  assert.match(readiness(dir), /pstack is active/);
});
