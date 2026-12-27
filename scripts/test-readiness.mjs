import { execFile } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const check = fileURLToPath(new URL("../harness/pstack/opencode/scripts/check-readiness.mjs", import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "pstack-readiness-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const builtin = { id: "opencode.agent", source: { type: "builtin" }, state: { status: "active" } };
const pstack = (state) => ({ id: "pstack", source: { type: "local", path: "/p" }, state });
const failedLoad = {
  source: { type: "local", path: "/bad" },
  state: { status: "failed", error: "Plugin failed to load" },
};

// Each method answers its nth call with its nth reply, then repeats the last one.
function fake(plugins, config = [], { agents = [], models = [[]] } = {}) {
  const dir = mkdtempSync(join(scratch, "cli-"));
  const bin = join(dir, "opencode");
  const log = join(dir, "calls.log");
  writeFileSync(
    bin,
    `#!/usr/bin/env node
const fs = require("node:fs");
const log = ${JSON.stringify(log)};
fs.appendFileSync(log, JSON.stringify(process.argv.slice(2)) + "\\n");
if (process.argv.includes("config.get")) {
  const config = ${JSON.stringify(config)};
  process.stdout.write(JSON.stringify(config));
  process.exit(0);
}
const method = process.argv[3];
const replies = ${JSON.stringify({ "plugin.list": plugins, "agent.list": [agents], "model.list": models })}[method];
const n = fs.readFileSync(log, "utf8").split(JSON.stringify(method)).length - 1;
const r = replies[Math.min(n, replies.length) - 1];
if (r.exit) { process.stderr.write(r.stderr ?? "boom\\n"); process.exit(r.exit); }
process.stdout.write(typeof r === "string" ? r : JSON.stringify({ location: { directory: "/x" }, data: r }));
`,
    { mode: 0o755 },
  );
  const calls = () =>
    readFileSync(log, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
  return { bin, log, calls, count: (method) => calls().filter((call) => call.includes(method)).length };
}

function run(bin, args = [], nodeArgs = []) {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [...nodeArgs, check, "--directory", "/proj", "--interval", "10", ...args],
      { env: { ...process.env, OPENCODE_BIN: bin }, timeout: 20_000 },
      (error, stdout, stderr) => resolve({ code: error ? (error.code ?? 1) : 0, stdout, stderr }),
    );
  });
}

const readinessTimeout = 10_000;
// The clock stands still until the nth call to a method, then leaves this many milliseconds.
function runUntil({ bin, log }, method, { calls = 1, left = 0 } = {}) {
  const clock = `import { existsSync, readFileSync } from "node:fs";
    const log = ${JSON.stringify(log)};
    const calls = () => existsSync(log) ? readFileSync(log, "utf8").split(${JSON.stringify(JSON.stringify(method))}).length - 1 : 0;
    Date.now = () => calls() >= ${calls} ? ${readinessTimeout - left} : 0;`;
  return run(
    bin,
    ["--timeout", String(readinessTimeout)],
    ["--import", `data:text/javascript,${encodeURIComponent(clock)}`],
  );
}

test("waits through the empty first answer for the location, then reports active", async () => {
  const f = fake([[], [builtin, pstack({ status: "active" })]]);
  const r = await run(f.bin);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /pstack is active/);
  const calls = f.calls();
  assert.equal(f.count("plugin.list"), 2);
  assert.deepEqual(calls[0].slice(0, 2), ["api", "plugin.list"]);
  assert.ok(calls[0].includes("location[directory]=/proj"), "query is scoped to the location");
});

test("legacy native reviewers in another config layer block readiness even with pstack active", async () => {
  const f = fake(
    [[builtin, pstack({ status: "active" })]],
    [
      { type: "document", path: "/global.jsonc", info: { agents: { "pstack/readonly/old": { model: "qa/test" } } } },
      { type: "document", path: "/project.json", info: { agents: { "pstack/poteto-agent/main": {} } } },
    ],
  );
  const r = await run(f.bin);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /pstack\/readonly\/old/);
  assert.match(r.stderr, /global\.jsonc/);
  assert.match(r.stderr, /repair/);
  assert.ok(f.calls().some((c) => c.includes("config.get") && c.includes("location[directory]=/proj")));
});

function discovered(files) {
  const dir = mkdtempSync(join(scratch, "opencode-"));
  for (const [file, contents] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), contents);
  }
  return { dir, entry: { type: "directory", path: dir } };
}

const agentFile = (frontmatter = "") =>
  `---\nmode: subagent\n${frontmatter}description: Local reviewer\n---\nReview only.\n`;

for (const { label, files, id } of [
  { label: "nested path", files: { "agents/pstack/readonly/old.md": agentFile() }, id: "pstack/readonly/old" },
  {
    label: "name override",
    files: { "agents/local.md": agentFile("name: pstack/readonly/old\n") },
    id: "pstack/readonly/old",
  },
  {
    label: "quoted name override",
    files: { "agent/x/y.md": agentFile('name: "pstack/readonly"\n') },
    id: "pstack/readonly",
  },
  {
    label: "singular agent directory",
    files: { "agent/pstack/readonly/deep/er.md": "Plain body\n" },
    id: "pstack/readonly/deep/er",
  },
  { label: "mode file", files: { "mode/local.md": agentFile("name: pstack/readonly/m\n") }, id: "pstack/readonly/m" },
  {
    label: "delimiter with trailing blanks",
    files: { "agents/local.md": "---  \nname: pstack/readonly/old\n---\t\nReview only.\n" },
    id: "pstack/readonly/old",
  },
  {
    label: "file with an uppercase extension",
    files: { "agents/local.MD": agentFile("name: pstack/readonly/old\n") },
    id: "pstack/readonly/old",
  },
  {
    label: "path with an uppercase extension",
    files: { "agents/pstack/readonly/old.MD": "Plain\n" },
    id: "pstack/readonly/old.MD",
  },
  {
    label: "frontmatter without a closing line",
    files: { "agents/local.md": "---\nname: pstack/readonly/old\n" },
    id: "pstack/readonly/old",
  },
  {
    label: "closing line that only starts with ---",
    files: { "agents/local.md": "---\nname: pstack/readonly/old\n----\nReview only.\n" },
    id: "pstack/readonly/old",
  },
  {
    label: "language after the opening delimiter",
    files: { "agents/local.md": '--- json\n{ "name": "pstack/readonly/old" }\n---\nReview only.\n' },
    id: "pstack/readonly/old",
  },
  {
    label: "YAML merge key",
    files: { "agents/local.md": agentFile("defaults: &defaults {name: pstack/readonly/old}\n<<: *defaults\n") },
    id: "pstack/readonly/old",
  },
  {
    label: "closing delimiter with inline text",
    files: { "agents/local.md": "---\nname: pstack/readonly/old\n--- Review.\n" },
    id: "pstack/readonly/old",
  },
]) {
  test(`a native Markdown reviewer from a ${label} blocks readiness`, async () => {
    const { dir, entry } = discovered(files);
    const f = fake([[builtin, pstack({ status: "active" })]], [entry]);
    const r = await run(f.bin);
    assert.equal(r.code, 1, r.stdout);
    assert.ok(r.stderr.includes(id), r.stderr);
    assert.ok(r.stderr.includes(dir), r.stderr);
    assert.match(r.stderr, /outlive pstack/);
  });
}

test("unrelated Markdown agents and other files in discovery directories do not block readiness", async () => {
  const { entry } = discovered({
    "agents/reviewer.md": agentFile(),
    "agents/team/pstack/readonly.md": agentFile(),
    "agents/body.md": "---\nmode: subagent\n---\nname: pstack/readonly/old\n",
    "agents/pstack/readonly/notes.txt": "not an agent",
    "agents/node_modules/pstack/readonly/x.md": agentFile(),
    "commands/pstack/readonly/old.md": agentFile(),
    "modes/pstack/readonly.md": agentFile(),
    "agents/late.md": "\n---\nname: pstack/readonly/old\n---\n",
    "agents/dashes.md": "----\nname: pstack/readonly/old\n----\n",
    "agents/long.markdown": agentFile("name: pstack/readonly/old\n"),
    "agents/pstack/readonly/other.md": agentFile("<<: {name: unrelated}\n"),
    "agents/override.md": agentFile("<<: {name: pstack/readonly/old}\nname: unrelated\n"),
  });
  const f = fake(
    [[builtin, pstack({ status: "active" })]],
    [{ type: "directory", path: join(scratch, "missing") }, entry],
  );
  const r = await run(f.bin);
  assert.equal(r.code, 0, r.stderr);
});

for (const [label, contents] of [
  ["invalid YAML", "---\nname: [unclosed\n---\nbody\n"],
  ["code", '--- js\n({ name: "pstack/readonly/" + "old" })\n---\nbody\n'],
]) {
  test(`agent frontmatter written as ${label} blocks readiness because it cannot be verified`, async () => {
    const { dir, entry } = discovered({ "agents/local.md": contents });
    const f = fake([[builtin, pstack({ status: "active" })]], [entry]);
    const r = await run(f.bin);
    assert.equal(r.code, 1, r.stdout);
    assert.ok(r.stderr.includes(join(dir, "agents/local.md")), r.stderr);
    assert.match(r.stderr, /could not verify/);
  });
}

test("a discovery directory that cannot be read blocks readiness", { skip: process.getuid?.() === 0 }, async () => {
  const { dir, entry } = discovered({ "agents/ok.md": agentFile() });
  chmodSync(join(dir, "agents"), 0);
  try {
    const f = fake([[builtin, pstack({ status: "active" })]], [entry]);
    const r = await run(f.bin);
    assert.equal(r.code, 1, r.stdout);
    assert.match(r.stderr, /could not verify/);
  } finally {
    chmodSync(join(dir, "agents"), 0o755);
  }
});

test("an unknown config entry type blocks readiness", async () => {
  const f = fake([[builtin, pstack({ status: "active" })]], [{ type: "remote", path: "/r" }]);
  const r = await run(f.bin);
  assert.equal(r.code, 1, r.stdout);
  assert.match(r.stderr, /could not verify/);
});

const active = [[builtin, pstack({ status: "active" })]];
const writer = "pstack/poteto-agent/main";
const reasoner = { providerID: "fixture", id: "reasoner", enabled: true, variants: [{ id: "low" }] };
const disabled = { providerID: "fixture", id: "off", enabled: false, variants: [] };
const missing = { id: writer, model: { providerID: "fixture", id: "nope", variant: "zzz" } };

for (const { label, model, reference } of [
  { label: "a model", model: missing.model, reference: "fixture/nope#zzz" },
  {
    label: "a model from another provider",
    model: { providerID: "other", id: "reasoner" },
    reference: "other/reasoner",
  },
  {
    label: "a variant",
    model: { providerID: "fixture", id: "reasoner", variant: "zzz" },
    reference: "fixture/reasoner#zzz",
  },
  { label: "an enabled entry for a model", model: { providerID: "fixture", id: "off" }, reference: "fixture/off" },
]) {
  test(`a pstack agent blocks readiness when the catalog never has ${label} it uses`, async () => {
    const f = fake(active, [], { agents: [{ id: writer, model }], models: [[reasoner, disabled]] });
    const r = await runUntil(f, "model.list", { calls: 3 });
    assert.equal(r.code, 1, r.stdout);
    assert.equal(
      r.stderr,
      `${writer} uses ${reference}, which this location's model catalog does not have. Rerun /pstack:setup-pstack or fix the model.\n`,
    );
    assert.equal(f.count("model.list"), 3, "polls until the deadline");
    for (const call of f.calls()) assert.ok(call.includes("location[directory]=/proj"), call.join(" "));
  });
}

test("readiness names every pstack agent with an unavailable model and no other", async () => {
  const agents = [
    missing,
    { id: "pstack/poteto-agent/ok", model: { providerID: "fixture", id: "reasoner" } },
    { id: "pstack/readonly/judge", model: { providerID: "fixture", id: "reasoner", variant: "high" } },
  ];
  const r = await runUntil(fake(active, [], { agents, models: [[reasoner]] }), "model.list");
  assert.equal(r.code, 1, r.stdout);
  assert.match(r.stderr, /pstack\/poteto-agent\/main uses fixture\/nope#zzz,/);
  assert.match(r.stderr, /pstack\/readonly\/judge uses fixture\/reasoner#high,/);
  assert.doesNotMatch(r.stderr, /pstack\/poteto-agent\/ok/);
});

test("a model that the catalog loads later passes", async () => {
  const agents = [{ id: writer, model: { providerID: "fixture", id: "reasoner", variant: "low" } }];
  const f = fake(active, [], { agents, models: [[], [{ ...reasoner, variants: [] }], [reasoner]] });
  const r = await run(f.bin);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(f.count("model.list"), 3);
});

test("available, inherited and unrelated models pass after one look at the catalog", async () => {
  const agents = [
    { id: writer, model: { providerID: "fixture", id: "reasoner", variant: "low" } },
    { id: "pstack/poteto-agent/default", model: { providerID: "fixture", id: "reasoner", variant: "default" } },
    { id: "pstack/poteto-agent/unset", model: { providerID: "fixture", id: "reasoner" } },
    { id: "pstack/poteto-agent" },
    { ...missing, id: "reviewer" },
    { ...missing, id: "team/pstack/main" },
  ];
  const f = fake(active, [], { agents, models: [[reasoner]] });
  const r = await run(f.bin);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(f.count("agent.list"), 1);
  assert.equal(f.count("model.list"), 1);
});

test("a catalog larger than one mebibyte passes", async () => {
  const large = Array.from({ length: 1100 }, (_, i) => ({ ...reasoner, id: `m${i}`, name: "x".repeat(1024) }));
  const agents = [{ id: writer, model: { providerID: "fixture", id: "m1099" } }];
  const r = await run(fake(active, [], { agents, models: [large] }).bin);
  assert.equal(r.code, 0, r.stderr);
});

test("a last look that the deadline cuts short still reports the unavailable model", async () => {
  const f = fake(active, [], { agents: [missing], models: [[reasoner]] });
  const r = await runUntil(f, "model.list", { left: 1 });
  assert.equal(r.code, 1, r.stderr);
  assert.match(r.stderr, /pstack\/poteto-agent\/main uses fixture\/nope#zzz,/);
});

test("a deadline that passes before the first look at the catalog is a timeout, not ready", async () => {
  const f = fake(active, [], { agents: [missing], models: [[reasoner]] });
  const r = await runUntil(f, "config.get", { left: 1 });
  assert.equal(r.code, 1, r.stderr);
  assert.match(r.stderr, new RegExp(`did not list agents and models for /proj within ${readinessTimeout} ms`));
});

test("passes --server through to opencode", async () => {
  const f = fake([[builtin, pstack({ status: "active" })]]);
  const r = await run(f.bin, ["--server", "http://127.0.0.1:9"]);
  assert.equal(r.code, 0, r.stderr);
  const call = f.calls()[0];
  assert.equal(call[call.indexOf("--server") + 1], "http://127.0.0.1:9");
});

test("reports a missing plugin after the bounded wait", async () => {
  const r = await runUntil(fake([[builtin]]), "plugin.list");
  assert.equal(r.code, 1);
  assert.match(r.stderr, /pstack is not installed for \/proj/);
});

test("reports a location that never loads as a timeout, not as missing", async () => {
  const r = await runUntil(fake([[]]), "plugin.list");
  assert.equal(r.code, 1);
  assert.match(r.stderr, new RegExp(`did not load plugins for /proj within ${readinessTimeout} ms`));
});

test("reports a plugin that failed to load, with its source", async () => {
  const f = fake([[builtin, failedLoad]]);
  const r = await run(f.bin);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /failed: Plugin failed to load \(\/bad\)/);
});

test("reports duplicate pstack entries even when one is active", async () => {
  const f = fake([
    [builtin, pstack({ status: "active" }), pstack({ status: "failed", error: "Duplicate plugin ID: pstack" })],
  ]);
  const r = await run(f.bin);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Duplicate plugin ID: pstack/);
});

test("an unrelated plugin failure cannot hide active pstack", async () => {
  const f = fake([[builtin, pstack({ status: "active" }), { ...failedLoad, id: "other" }]]);
  const r = await run(f.bin);
  assert.equal(r.code, 0, r.stderr);
});

test("an unrelated plugin that fails before reporting an ID cannot hide active pstack", async () => {
  const f = fake([[builtin, pstack({ status: "active" }), failedLoad]]);
  const r = await run(f.bin);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /pstack is active/);
});

test("a failure without an ID from the active pstack source still blocks readiness", async () => {
  const f = fake([[builtin, pstack({ status: "active" }), { ...failedLoad, source: { type: "local", path: "/p" } }]]);
  const r = await run(f.bin);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /unknown plugin failed: Plugin failed to load \(\/p\)/);
});

test("reports a missing opencode binary", async () => {
  const r = await run(join(scratch, "no-such-opencode"));
  assert.equal(r.code, 2);
  assert.match(r.stderr, /could not run/);
});

test("reports opencode errors and unparseable output", async () => {
  const failed = await run(fake([{ exit: 3, stderr: "connection refused\n" }]).bin);
  assert.equal(failed.code, 2);
  assert.match(failed.stderr, /connection refused/);
  const garbled = await run(fake(["not json"]).bin);
  assert.equal(garbled.code, 2);
  assert.match(garbled.stderr, /unexpected output/);
});
