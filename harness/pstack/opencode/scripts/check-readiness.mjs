#!/usr/bin/env node
import { execFile } from "node:child_process";
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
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
const ignored = new Set(["node_modules", ".git", ".venv", "venv", "__pycache__"]);
const run = promisify(execFile);
const args = ["--param", `location[directory]=${directory}`];
if (options.server) args.push("--server", options.server);

const deadline = Date.now() + timeout;
let loaded = false;
let active;
do {
  const plugins = await query("plugin.list");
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
  const remaining = deadline - Date.now();
  if (remaining > 0) await delay(Math.min(interval, remaining));
} while (Date.now() < deadline);

if (!loaded) fail(1, `OpenCode did not load plugins for ${directory} within ${timeout} ms`);
if (!active) fail(1, `${options.id} is not installed for ${directory}`);
if (options.id === "pstack") {
  const reviewer = (id) => /^pstack\/readonly(?:\/|$)/.test(id);
  for (const entry of await query("config.get")) {
    if (entry.type === "directory" && typeof entry.path === "string") {
      for (const file of agentFiles(entry.path)) {
        const id = await markdownID(entry.path, file);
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

function* agentFiles(root) {
  function* walk(dir, deep, ancestors = []) {
    try {
      const real = realpathSync(dir);
      if (ancestors.includes(real)) return;
      for (const name of readdirSync(dir)) {
        if (ignored.has(name)) continue;
        const path = join(dir, name);
        const stat = statSync(path, { throwIfNoEntry: false });
        if (deep && stat?.isDirectory()) yield* walk(path, true, [...ancestors, real]);
        else if (stat?.isFile() && /\.md$/i.test(name)) yield path;
      }
    } catch (error) {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return;
      fail(1, `could not verify native reviewers in ${dir}: ${error.code}`);
    }
  }
  for (const name of ["agent", "agents"]) yield* walk(join(root, name), true);
  for (const name of ["mode", "modes"]) yield* walk(join(root, name), false);
}

async function markdownID(root, file) {
  try {
    const name = (await frontmatter(readFileSync(file, "utf8")))?.name;
    if (typeof name === "string") return name;
  } catch (error) {
    fail(1, `could not verify native reviewers in ${file}: ${error.code ?? "invalid frontmatter"}`);
  }
  return relative(root, file).replaceAll("\\", "/").split("/").slice(1).join("/").replace(/\.md$/, "");
}

// OpenCode reads agent files with gray-matter: an optional language after the opening ---,
// and a block that ends at the next line starting with --- or at the end of the file.
async function frontmatter(text) {
  const content = text.replace(/^\uFEFF/, "");
  if (!content.startsWith("---") || content[3] === "-") return;
  const rest = content.slice(3);
  const line = rest.search(/\r?\n|$/);
  if (!["", "yaml", "yml", "json"].includes(rest.slice(0, line).trim().toLowerCase())) throw new Error();
  const end = rest.indexOf("\n---");
  const yaml = await import("yaml");
  return yaml.parse(rest.slice(line, end === -1 ? undefined : end));
}

function source(p) {
  return p.source?.path ?? p.source?.target ?? p.source?.type ?? "unknown source";
}

function fail(code, message) {
  console.error(message);
  process.exit(code);
}
