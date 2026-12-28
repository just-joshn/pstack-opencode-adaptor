#!/usr/bin/env node
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, join, resolve } from "node:path";
import { json } from "node:stream/consumers";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

const self = fileURLToPath(import.meta.url);
const repo = resolve(self, "../..");
const checkout = join(repo, "harness/pstack/opencode");
const features = resolve(self, "../verify");
// OpenCode puts an attached skill's text directly before the prompt, on the same line.
const skillEnd = "</skill_content>";
const processGroups = new Set();
let interrupted = false;
const usage = `usage: verify.mjs <command>
  test [--package <package>] [feature]...
                             run scripts/verify/*.sh, each in its own run, and print PASS or FAIL
  launch [package]           start an isolated OpenCode with pstack (default: this checkout) and print the run folder
  doctor <run>               read-only check that the run is healthy and has the expected plugin
  sh <run> <name> [script]   run a Bash script (or standard input) in the run's project and save its transcript.
                             Sets PROJECT, CONFIG, PKG, PLUGIN, SERVER, EVIDENCE and a disposable HOME.
  tui <run> start            open the real TUI in tmux
  tui <run> type <text>      type text without submitting it
  tui <run> key <key>...     press tmux keys, such as Enter, Escape or Down
  tui <run> wait <regex>     wait up to 20 seconds for the screen to match
  tui <run> show <name>      print the screen and save it as evidence
  requests <run>             list the model requests OpenCode sent
  stop <run>                 stop everything the run started and keep its evidence. Never kill opencode by name:
                             the user's own service has the same name.

The scripted model obeys a prompt line \`CALL <tool> <json>\` and echoes any other prompt.
A package is a folder or a Git package, such as "git+file://$PWD#main::path:harness/pstack/opencode".`;

class Failure extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

const [command, ...args] = process.argv.slice(2);
if (command === "test" || command === "launch") {
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, interrupt);
}
const commands = { test, launch, serve, doctor, sh, tui, requests, stop };
try {
  if (!Object.hasOwn(commands, command ?? "")) fail(usage, 2);
  await commands[command](...args);
} catch (error) {
  if (!(error instanceof Failure)) throw error;
  // process.exit would truncate this on a macOS pipe.
  console.error(error.message);
  process.exitCode = error.status;
}

function interrupt() {
  if (interrupted) return;
  interrupted = true;
  process.exitCode = 130;
  for (const pid of processGroups) {
    try {
      process.kill(-pid);
    } catch (error) {
      // macOS reports EPERM for a group that has just exited.
      if (!["ESRCH", "EPERM"].includes(error.code)) throw error;
    }
  }
}

function fail(message, status = 1) {
  throw new Failure(message, status);
}

function open(run) {
  if (!run) fail(usage, 2);
  const root = resolve(run);
  const work = join(root, "work");
  if (!existsSync(join(work, "run.json"))) fail(`No live run at ${root}`);
  return { root, work, evidence: join(root, "evidence"), ...JSON.parse(readFileSync(join(work, "run.json"), "utf8")) };
}

function environment({ root, work, evidence, origin, password, plugin, pkg }) {
  return {
    PATH: [join(work, "bin"), process.env.PATH].join(delimiter),
    TERM: "xterm-256color",
    LANG: "en_US.UTF-8",
    HOME: work,
    OPENCODE_TEST_HOME: work,
    XDG_CONFIG_HOME: join(work, "config"),
    XDG_CACHE_HOME: join(work, "cache"),
    XDG_DATA_HOME: join(work, "data"),
    XDG_STATE_HOME: join(work, "state"),
    GIT_CONFIG_GLOBAL: join(work, "gitconfig"),
    GIT_CONFIG_NOSYSTEM: "1",
    OPENCODE_DISABLE_FREE_MODELS: "1",
    OPENCODE_PASSWORD: password,
    PSTACK_OPENCODE_SERVER: origin,
    SERVER: origin,
    PROJECT: join(work, "project"),
    CONFIG: join(work, "config/opencode/opencode.json"),
    PKG: pkg,
    PLUGIN: plugin,
    RUN: root,
    VERIFY: self,
    EVIDENCE: evidence,
  };
}

async function test(...names) {
  const custom = names[0] === "--package";
  const plugin = custom ? names.splice(0, 2)[1] : undefined;
  if (custom && !plugin) fail("--package needs a folder or a Git package.", 2);
  const known = readdirSync(features)
    .filter((file) => file !== "lib.sh")
    .map((file) => basename(file, ".sh"));
  const unknown = names.filter((name) => !known.includes(name));
  if (unknown.length) fail(`Unknown feature: ${unknown.join(", ")}. Choose from ${known.join(", ")}.`, 2);
  const results = await Promise.all((names.length ? names : known).map((name) => testFeature(name, plugin)));
  if (interrupted) console.error("Interrupted. Every run is stopped.");
  else if (results.includes(false)) process.exitCode = 1;
}

async function testFeature(name, plugin) {
  const root = await start(plugin);
  const run = open(root);
  const log = join(run.evidence, `${name}.log`);
  const output = openSync(log, "a");
  const script = `. "${features}/lib.sh"; . "${features}/${name}.sh"`;
  const child = spawn("bash", ["-euo", "pipefail", "-c", script], {
    cwd: join(run.work, "project"),
    detached: true,
    env: environment(run),
    stdio: ["ignore", output, output],
  });
  processGroups.add(child.pid);
  const [status] = await once(child, "close");
  processGroups.delete(child.pid);
  closeSync(output);
  await end(run);
  if (interrupted) return false;
  console.log(`${status === 0 ? "PASS" : "FAIL"} ${name} ${log}`);
  if (status !== 0) console.log(readFileSync(log, "utf8").trim().split("\n").slice(-12).join("\n"));
  return status === 0;
}

async function launch(plugin) {
  console.log(await start(plugin));
}

async function start(source = checkout) {
  const plugin = existsSync(source) ? resolve(source) : source;
  if (plugin === checkout && !existsSync(join(checkout, "node_modules/jsonc-parser")))
    fail("Plugin dependencies are missing or stale. Run: npm ci --prefix harness/pstack/opencode");
  const root = mkdtempSync(join(realpathSync(tmpdir()), "verify-pstack-"));
  const work = join(root, "work");
  const evidence = join(root, "evidence");
  mkdirSync(work);
  mkdirSync(evidence);
  const log = openSync(join(evidence, "server.log"), "a");
  const child = spawn(process.execPath, [self, "serve", root, plugin], {
    cwd: work,
    detached: true,
    stdio: ["ignore", log, log],
  });
  closeSync(log);
  processGroups.add(child.pid);
  let exited = false;
  child.once("exit", () => (exited = true));
  while (!exited && (interrupted || !existsSync(join(work, "run.json")))) await delay(100);
  processGroups.delete(child.pid);
  if (exited) {
    const output = readFileSync(join(evidence, "server.log"), "utf8").trim();
    rmSync(work, { recursive: true, force: true });
    fail(interrupted ? "Interrupted." : `Launch failed. Evidence: ${evidence}\n${output}`, interrupted ? 130 : 1);
  }
  child.unref();
  return root;
}

async function serve(root, plugin) {
  const { startOpenCode } = await import(join(repo, "scripts/opencode-test-server.mjs"));
  const work = join(root, "work");
  const project = join(work, "project");
  const provider = createServer((request, response) => void scriptedModel(join(root, "evidence"), request, response));
  await new Promise((done) => provider.listen(0, "127.0.0.1", done));
  seed(work, project, plugin, provider.address().port);

  const server = await startOpenCode(work, { cwd: project });
  const shutdown = async (code) => {
    await server.stop();
    process.exit(code);
  };
  process.once("SIGTERM", () => void shutdown(0));

  const deadline = Date.now() + 120_000;
  let found;
  for (;;) {
    found = (await server.api("plugin")).find((p) => p.source.type !== "builtin");
    if (found?.state.status === "active") break;
    if (found?.state.status === "failed" || Date.now() > deadline) {
      console.error(`pstack did not activate: ${JSON.stringify(found ?? "no plugin loaded")}`);
      await shutdown(1);
    }
    await delay(200);
  }
  const { origin, password } = server;
  const version = execFileSync("opencode", ["--version"], { encoding: "utf8" }).trim();
  const pkg = found.source.path ?? installed(work);
  publishAtomically(join(work, "run.json"), { pid: process.pid, origin, password, plugin, pkg, version });
}

function publishAtomically(file, data) {
  writeFileSync(`${file}.tmp`, JSON.stringify(data));
  renameSync(`${file}.tmp`, file);
}

function installed(work) {
  const cache = join(work, "cache/opencode/npm");
  const found = readdirSync(cache, { recursive: true }).filter((path) =>
    path.endsWith("node_modules/pstack/package.json"),
  );
  if (found.length !== 1) throw new Error(`Expected one installed pstack in ${cache}, found ${found.length}`);
  return join(cache, found[0], "..");
}

function seed(work, project, plugin, port) {
  const config = join(work, "config/opencode");
  for (const dir of [project, config, join(work, "bin")]) mkdirSync(dir, { recursive: true });
  const real = execFileSync("bash", ["-c", "command -v opencode"], { encoding: "utf8" }).trim();
  // Without --server the CLI would start a second, background OpenCode that this run does not own.
  // `plugin add` and `plugin remove` edit the config directly and reject the flag.
  writeFileSync(
    join(work, "bin/opencode"),
    `#!/usr/bin/env bash
case "$1 $2" in "plugin add"|"plugin remove") exec '${real}' "$@" ;; esac
for arg in "$@"; do case "$arg" in --server|--server=*|--version|--help) exec '${real}' "$@" ;; esac; done
exec '${real}' "$@" --server "$SERVER"
`,
    { mode: 0o755 },
  );
  writeFileSync(join(work, "gitconfig"), "[user]\n\tname = Fixture\n\temail = fixture@example.invalid\n");
  writeFileSync(join(project, "sample.txt"), "sample contents\n");
  const variants = ["low", "medium", "high", "max"].map((id) => ({ id, settings: { reasoningEffort: id } }));
  const settings = { baseURL: `http://127.0.0.1:${port}/v1`, apiKey: "fixture" };
  writeFileSync(
    join(config, "opencode.json"),
    `${JSON.stringify(
      {
        update: "disable",
        model: "fixture/scripted",
        plugins: [plugin],
        providers: {
          fixture: {
            package: "@opencode/ai/providers/openai-compatible",
            settings,
            models: { scripted: {}, reasoner: { variants } },
          },
        },
      },
      null,
      2,
    )}\n`,
  );
  const git = (...rest) =>
    execFileSync("git", ["-C", project, ...rest], {
      env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: join(work, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1" },
    });
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-q", "-m", "fixture");
}

function scriptedCall({ role, content }) {
  if (role !== "user") return;
  const [, name, args] = new RegExp(`(?:^|${skillEnd})CALL (\\S+) (\\{.*\\})$`, "m").exec(content) ?? [];
  return name && { name, arguments: args };
}

async function scriptedModel(evidence, request, response) {
  const body = await json(request);
  appendFileSync(join(evidence, "requests.jsonl"), `${JSON.stringify(body)}\n`);
  const { role } = body.messages.at(-1);
  const content = text(body.messages.at(-1));
  const call = scriptedCall({ role, content });
  const id = `call_${randomBytes(6).toString("hex")}`;
  const prompt = content.split("\n").at(-1).split(skillEnd).at(-1);
  const said = content.endsWith("Reply with only the title.")
    ? "Fixture session"
    : role === "tool"
      ? `Tool result: ${content.slice(0, 400)}`
      : `Scripted reply to: ${prompt.slice(-80)}`;
  const delta = call ? { tool_calls: [{ index: 0, id, type: "function", function: call }] } : { content: said };
  const choice = { index: 0, delta, finish_reason: call ? "tool_calls" : "stop" };
  response.writeHead(200, { "Content-Type": "text/event-stream" });
  response.end(`data: ${JSON.stringify({ choices: [choice] })}\n\ndata: [DONE]\n\n`);
}

function text({ content }) {
  return typeof content === "string" ? content : (content ?? []).map((part) => part.text ?? "").join("\n");
}

function owned({ pid, root }) {
  const { stdout } = spawnSync("ps", ["-ww", "-o", "command=", "-p", String(pid)], { encoding: "utf8" });
  return stdout.includes(`serve ${root}`);
}

function doctor(path) {
  const run = open(path);
  const env = environment(run);
  const checks = [];
  const check = (name, ok, detail) => checks.push({ name, ok: Boolean(ok), detail });
  check("server process belongs to this run", owned(run), `pid ${run.pid}`);
  const version = spawnSync("opencode", ["--version"], { encoding: "utf8" }).stdout?.trim();
  check("opencode on PATH is the version that launched", version === run.version, `${version} / ${run.version}`);
  const query = (operation) => {
    const { status, stdout, stderr } = spawnSync(
      "opencode",
      ["api", operation, "--param", `location[directory]=${env.PROJECT}`],
      { cwd: env.PROJECT, env, encoding: "utf8", timeout: 20_000 },
    );
    if (status !== 0) return { error: stderr.trim() };
    return { data: JSON.parse(stdout).data };
  };
  const { data: plugins = [], error } = query("plugin.list");
  const found = plugins.filter(({ id }) => id === "pstack");
  const detail = error ?? JSON.stringify(found.map(({ source, state }) => ({ source, state })));
  check("exactly one active pstack", found.length === 1 && found[0].state.status === "active", detail);
  if (run.plugin === checkout)
    check("pstack loaded from this checkout", found[0]?.source.path === checkout, found[0]?.source.path);
  const shipped = readdirSync(join(run.pkg, "skills")).filter((id) =>
    existsSync(join(run.pkg, "skills", id, "SKILL.md")),
  );
  const names = new Set((query("command.list").data ?? []).map(({ name }) => name));
  const missing = shipped.filter((id) => !names.has(`pstack:${id}`));
  check(
    "every bundled skill has a /pstack: command",
    !missing.length,
    missing.join(", ") || `${shipped.length} skills`,
  );
  for (const { name, ok, detail } of checks) console.log(`${ok ? "ok  " : "FAIL"} ${name} (${detail})`);
  if (checks.some(({ ok }) => !ok)) process.exitCode = 1;
}

function checkName(name) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name ?? "")) fail("Evidence names use lowercase letters, digits and hyphens.", 2);
}

function save({ evidence }, name, contents) {
  let file = join(evidence, `${name}.txt`);
  for (let i = 2; existsSync(file); i++) file = join(evidence, `${name}-${i}.txt`);
  writeFileSync(file, contents);
  console.error(`saved ${file}`);
}

function sh(path, name, script) {
  const run = open(path);
  checkName(name);
  script ??= readFileSync(0, "utf8").trim();
  const env = environment(run);
  const result = spawnSync("bash", ["-c", script], {
    cwd: env.PROJECT,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 1 << 28,
  });
  const { status } = result;
  const [stdout, stderr] = [result.stdout, result.stderr].map(stripVTControlCharacters);
  process.stdout.write(stdout);
  process.stderr.write(stderr);
  save(run, name, `$ ${script}\n--- stdout\n${stdout}--- stderr\n${stderr}--- exit ${status}\n`);
  process.exitCode = status ?? 1;
}

function runTmux(run, ...options) {
  return spawnSync("tmux", ["-L", basename(run.root), "-f", "/dev/null", ...options], {
    env: environment(run),
    encoding: "utf8",
  });
}

async function tui(path, action, ...rest) {
  const run = open(path);
  const tmux = (...options) => {
    const { status, stdout, stderr, error } = runTmux(run, ...options);
    if (status !== 0) fail(`tmux ${options[0]} failed: ${error?.message ?? stderr.trim()}`);
    return stdout;
  };
  const screen = () => tmux("capture-pane", "-p", "-t", "tui").replace(/[ \t]+$/gm, "");
  const compact = (shown) => shown.replace(/\n{2,}/g, "\n").trim();
  const waitFor = async (pattern) => {
    const deadline = Date.now() + 20_000;
    while (!pattern.test(screen())) {
      if (Date.now() > deadline) fail(`The screen never matched ${pattern}\n${compact(screen())}`);
      await delay(100);
    }
  };
  if (action === "start") {
    const project = join(run.work, "project");
    tmux("new-session", "-d", "-s", "tui", "-c", project, "-x", "180", "-y", "50", "opencode .");
    await waitFor(/Ask anything/);
  } else if (action === "type" && rest.length === 1) tmux("send-keys", "-t", "tui", "-l", rest[0]);
  else if (action === "key" && rest.length) tmux("send-keys", "-t", "tui", ...rest);
  else if (action === "wait" && rest.length === 1) await waitFor(new RegExp(rest[0], "m"));
  else if (action === "show" && rest.length === 1) {
    checkName(rest[0]);
    const shown = screen();
    console.log(compact(shown));
    save(run, rest[0], shown);
  } else fail(usage, 2);
}

function requests(path) {
  const { evidence } = open(path);
  const file = join(evidence, "requests.jsonl");
  const lines = existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : [];
  for (const [i, line] of lines.entries()) {
    const { model, messages, tools = [] } = JSON.parse(line);
    const asked = text(messages.findLast(({ role }) => role === "user") ?? {}).replace(/\s+/g, " ");
    const names = tools.map((tool) => tool.function.name).join(",");
    console.log(
      `${i + 1}\t${model}\troles=${messages.map(({ role }) => role[0]).join("")}\ttools=${names}\t${asked.slice(-120)}`,
    );
  }
  console.error(`${lines.length} requests in ${file}`);
}

async function stop(path) {
  const run = open(path);
  await end(run);
  console.log(`Stopped. Evidence: ${run.evidence}`);
}

async function end(run) {
  runTmux(run, "kill-server");
  if (owned(run)) {
    process.kill(run.pid, "SIGTERM");
    for (let i = 0; i < 100 && owned(run); i++) await delay(100);
    if (owned(run)) fail(`Process ${run.pid} did not stop. Its files are still in ${run.work}`);
  }
  rmSync(run.work, { recursive: true, force: true });
}

export const mergeGateProbe   =   1
