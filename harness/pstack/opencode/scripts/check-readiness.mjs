#!/usr/bin/env node
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs, promisify } from "node:util";
import { agentFiles, agentID, frontmatter } from "../src/agent-files.mjs";

const usage =
  "usage: check-readiness.mjs [--directory DIR] [--server URL] [--id pstack] [--timeout MS] [--interval MS]";

let options;
try {
  ({ values: options } = parseArgs({
    options: {
      directory: { type: "string", default: process.cwd() },
      server: { type: "string" },
      id: { type: "string", default: "pstack" },
      timeout: { type: "string", default: "30000" },
      interval: { type: "string", default: "500" },
    },
  }));
} catch (error) {
  fail(2, `${error.message}\n${usage}`);
}
const directory = resolve(options.directory);
const timeout = Number(options.timeout);
const interval = Number(options.interval);
if (![timeout, interval].every((value) => Number.isSafeInteger(value) && value > 0 && value <= 2147483647))
  fail(2, usage);

const bin = process.env.OPENCODE_BIN || "opencode";
const run = promisify(execFile);
const args = ["--param", `location[directory]=${directory}`];
if (options.server) args.push("--server", options.server);

const deadline = Date.now() + timeout;
let loaded = false;
let active;
do {
  const plugins = (await query("plugin.list")) ?? [];
  loaded ||= plugins.length > 0;
  const matches = plugins.filter((p) => p.id === options.id);
  const running = matches.find((p) => p.state?.status === "active");
  const problems = plugins
    .filter(
      (p) =>
        p.source?.type !== "builtin" &&
        p.state?.status === "failed" &&
        (p.id === options.id || (!p.id && (!running || source(p) === source(running)))),
    )
    .map((p) => `${p.id ?? "unknown plugin"} failed: ${p.state.error ?? "unknown error"} (${source(p)})`);
  if (problems.length) fail(1, problems.join("\n"));
  if (matches.length > 1) fail(1, `${options.id} is configured ${matches.length} times for ${directory}`);
  if (running) {
    active = running;
    break;
  }
  await pause();
} while (Date.now() < deadline);

if (!loaded) fail(1, `OpenCode did not load plugins for ${directory} within ${timeout} ms`);
if (!active) fail(1, `${options.id} is not installed for ${directory}`);
if (options.id === "pstack") {
  const reviewer = (id) => /^pstack\/readonly(?:\/|$)/.test(id);
  for (const entry of await query("config.get")) {
    if (entry.type === "directory" && typeof entry.path === "string") {
      for (const file of files(entry.path)) {
        const id = markdownID(entry.path, file);
        if (reviewer(id))
          fail(
            1,
            `Native reviewer ${id} in ${file} can outlive pstack. Remove or rename this Markdown agent before delegating.`,
          );
      }
      continue;
    }
    if (entry.type !== "document") fail(1, "could not verify native reviewers: unexpected config entry");
    const native = Object.keys(entry.info?.agents ?? {}).filter(reviewer);
    if (!native.length) continue;
    fail(
      1,
      `Native reviewers in ${entry.path ?? "config"} can outlive pstack: ${native.join(", ")}. Run setup or use --repair before delegating.`,
    );
  }

  let unavailable;
  do {
    const [agents, models] = await Promise.all([query("agent.list"), query("model.list")]);
    if (!agents || !models) break;
    unavailable = agents.filter(({ id, model }) => id.startsWith("pstack/") && model && !available(model, models));
    if (!unavailable.length) break;
    await pause();
  } while (Date.now() < deadline);
  if (!unavailable) fail(1, `OpenCode did not list agents and models for ${directory} within ${timeout} ms`);
  const problems = unavailable.map(
    ({ id, model }) =>
      `${id} uses ${reference(model)}, which this location's model catalog does not have. Rerun /pstack:setup-pstack or fix the model.`,
  );
  if (problems.length) fail(1, problems.join("\n"));
}
console.log(`${options.id} is active for ${directory} (${source(active)})`);

async function pause() {
  await delay(Math.max(0, Math.min(interval, deadline - Date.now())));
}

// The same rule as planSeat in src/model-plan.ts. Node cannot load TypeScript from an installed package.
function available({ providerID, id, variant }, models) {
  const model = models.find((entry) => entry.enabled && entry.providerID === providerID && entry.id === id);
  return model && (!variant || variant === "default" || model.variants.some((entry) => entry.id === variant));
}

function reference({ providerID, id, variant }) {
  return `${providerID}/${id}${variant ? `#${variant}` : ""}`;
}

// Returns nothing when the deadline stops a list that the caller polls.
async function query(method) {
  const timeout = Math.max(1, deadline - Date.now());
  let result;
  try {
    result = await run(bin, ["api", method, ...args], { timeout, maxBuffer: Infinity });
  } catch (error) {
    if (error.killed && method !== "config.get") return;
    if (error.code === "ENOENT") fail(2, `could not run ${bin}: not found`);
    fail(2, `${bin} api ${method} failed: ${(error.stderr || error.message).trim()}`);
  }
  try {
    const response = JSON.parse(result.stdout);
    const data = Array.isArray(response) ? response : response.data;
    if (!Array.isArray(data)) throw new Error("Expected an array");
    return data;
  } catch {
    fail(2, `unexpected output from ${bin} api ${method}`);
  }
}

function* files(root) {
  try {
    for (const { path } of agentFiles(root)) yield path;
  } catch (error) {
    fail(1, `could not verify native reviewers in ${error.path ?? root}: ${error.code}`);
  }
}

function markdownID(root, file) {
  try {
    return agentID(root, file, frontmatter(readFileSync(file, "utf8")));
  } catch (error) {
    fail(1, `could not verify native reviewers in ${file}: ${error.code ?? "invalid frontmatter"}`);
  }
}

function source(p) {
  return p.source?.path ?? p.source?.target ?? p.source?.type ?? "unknown source";
}

function fail(code, message) {
  console.error(message);
  process.exit(code);
}
