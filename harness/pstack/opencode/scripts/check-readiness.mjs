#!/usr/bin/env node
import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs, promisify } from "node:util";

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
  const plugins = await query("plugin.list");
  loaded ||= plugins.length > 0;
  const problems = plugins
    .filter((p) => p.source?.type !== "builtin" && p.state?.status === "failed" && (!p.id || p.id === options.id))
    .map((p) => `${p.id ?? "unknown plugin"} failed: ${p.state.error ?? "unknown error"} (${source(p)})`);
  if (problems.length) fail(1, problems.join("\n"));
  const matches = plugins.filter((p) => p.id === options.id);
  if (matches.length > 1) fail(1, `${options.id} is configured ${matches.length} times for ${directory}`);
  if (matches[0]?.state?.status === "active") {
    active = matches[0];
    break;
  }
  const remaining = deadline - Date.now();
  if (remaining > 0) await delay(Math.min(interval, remaining));
} while (Date.now() < deadline);

if (!loaded) fail(1, `OpenCode did not load plugins for ${directory} within ${timeout} ms`);
if (!active) fail(1, `${options.id} is not installed for ${directory}`);
if (options.id === "pstack") {
  for (const entry of await query("config.get")) {
    const native = Object.keys(entry.info?.agents ?? {}).filter((id) => /^pstack\/readonly(?:\/|$)/.test(id));
    if (!native.length) continue;
    fail(
      1,
      `Native reviewers in ${entry.path ?? "config"} can outlive pstack: ${native.join(", ")}. Run setup or use --repair before delegating.`,
    );
  }
}
console.log(`${options.id} is active for ${directory} (${source(active)})`);

async function query(method) {
  const timeout = Math.max(1, deadline - Date.now());
  let result;
  try {
    result = await run(bin, ["api", method, ...args], { timeout });
  } catch (error) {
    if (error.killed && method === "plugin.list") return [];
    if (error.code === "ENOENT") fail(2, `could not run ${bin}: not found`);
    fail(2, `${bin} api ${method} failed: ${(error.stderr || error.message).trim()}`);
  }
  try {
    const response = JSON.parse(result.stdout);
    const data = method === "plugin.list" ? response.data : response;
    if (!Array.isArray(data)) throw new Error("Expected an array");
    return data;
  } catch {
    fail(2, `unexpected output from ${bin} api ${method}`);
  }
}

function source(p) {
  return p.source?.path ?? p.source?.target ?? p.source?.type ?? "unknown source";
}

function fail(code, message) {
  console.error(message);
  process.exit(code);
}
