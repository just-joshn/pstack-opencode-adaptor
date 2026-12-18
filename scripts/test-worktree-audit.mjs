// Behavioral tests for the OpenCode worktree audit against real Git fixtures and a stub `opencode` CLI.
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TREE = join(ROOT, "harness/pstack/opencode");
const SCRIPT = join(TREE, "skills/poteto-mode/scripts/worktree-audit.sh");
const PLAYBOOK = join(TREE, "skills/poteto-mode/playbooks/worktree-cleanup.md");
const SCRATCH = realpathSync(mkdtempSync(join(tmpdir(), "worktree-audit-")));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));

const JQ = execFileSync("sh", ["-c", "command -v jq"], { encoding: "utf8" }).trim();
const DAY = 86_400_000;
let count = 0;

function git(cwd, ...args) {
  return execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
  });
}

// A repository on main with one commit, plus a stub bin directory that shadows opencode, gh, and origin.
function fixture() {
  const dir = join(SCRATCH, `case-${++count}`);
  const repo = join(dir, "repo");
  const bin = join(dir, "bin");
  mkdirSync(repo, { recursive: true });
  mkdirSync(bin);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.email", "t@example.invalid");
  git(repo, "config", "user.name", "t");
  writeFileSync(join(repo, "a.txt"), "one\n");
  git(repo, "add", "a.txt");
  git(repo, "commit", "-qm", "init");
  // Expose jq without exposing the rest of the caller's PATH, which may hold a real opencode.
  symlinkSync(JQ, join(bin, "jq"));
  for (const name of ["gh", "origin"]) {
    writeFileSync(join(bin, name), "#!/bin/sh\nexit 1\n");
    chmodSync(join(bin, name), 0o755);
  }
  return { dir, repo, bin, map: join(dir, "sessions.json"), calls: join(dir, "calls.log") };
}

// Stub `opencode api session.list`: answer per `directory=` from a JSON map; "fail" exits 1, a string is raw output.
function stubOpencode(fx, sessionsByDir) {
  writeFileSync(fx.map, JSON.stringify(sessionsByDir));
  const stub = `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(fx.calls)}, JSON.stringify(args) + "\\n");
const map = JSON.parse(fs.readFileSync(${JSON.stringify(fx.map)}, "utf8"));
const dir = (args.find((a) => a.startsWith("directory=")) ?? "").slice("directory=".length);
const entry = Object.hasOwn(map, dir) ? map[dir] : { data: [], cursor: { previous: null, next: null } };
if (entry === "fail") { process.stderr.write("boom\\n"); process.exit(1); }
process.stdout.write(typeof entry === "string" ? entry : JSON.stringify(entry));
`;
  writeFileSync(join(fx.bin, "opencode"), stub);
  chmodSync(join(fx.bin, "opencode"), 0o755);
}

function page(...sessions) {
  return { data: sessions, cursor: { previous: null, next: null } };
}

function session(id, dir, updated, extra = {}) {
  return {
    id,
    projectID: "p",
    cost: 0,
    tokens: {},
    time: { created: updated, updated },
    location: { directory: dir },
    ...extra,
  };
}

// Run the audit with only the stub bin plus system tools on PATH, so a missing opencode really is missing.
function audit(fx, ...extra) {
  const res = spawnSync("bash", [SCRIPT, "-b", "main", ...extra, fx.repo], {
    encoding: "utf8",
    env: {
      PATH: `${fx.bin}:${dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin`,
      HOME: fx.dir,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
    },
  });
  const lines = res.stdout.split("\n").filter(Boolean);
  const header = lines.find((line) => line.startsWith("SIZE\t"))?.split("\t") ?? [];
  const rows = lines
    .filter((line) => !line.startsWith("#") && !line.startsWith("SIZE\t"))
    .map((line) => Object.fromEntries(line.split("\t").map((value, i) => [header[i], value])));
  return { ...res, header, rows };
}

function row(result, path) {
  const found = result.rows.find((r) => r.WORKTREE === path);
  assert.ok(found, `no row for ${JSON.stringify(path)} in:\n${result.stdout}\n${result.stderr}`);
  return found;
}

test("a worktree path with spaces keeps its exact path and tracked edits hold it", () => {
  const fx = fixture();
  stubOpencode(fx, {});
  const wt = join(fx.dir, "wt 1");
  git(fx.repo, "worktree", "add", "-q", "--detach", wt, "main");
  writeFileSync(join(wt, "a.txt"), "changed\n");
  const result = audit(fx);
  assert.equal(result.status, 0, result.stderr);
  const r = row(result, wt);
  assert.equal(r.DIRTY, "wip:1");
  assert.equal(r.BUCKET, "hold-wip");
});

test("a linked child session in the worktree marks it recent and names the session", () => {
  const fx = fixture();
  const wt = join(fx.dir, "child-wt");
  git(fx.repo, "worktree", "add", "-q", "--detach", wt, "main");
  writeFileSync(join(wt, "receipt.json"), "{}\n");
  stubOpencode(fx, { [wt]: page(session("ses_child", wt, Date.now() - 60_000, { parentID: "ses_parent" })) });
  const result = audit(fx);
  assert.equal(result.status, 0, result.stderr);
  const r = row(result, wt);
  assert.match(r.LAST_CHAT, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(r.SESSION, "ses_child<ses_parent");
  assert.equal(r.DIRTY, "untracked:1");
  assert.equal(r.BUCKET, "verify-recent-chat");
  const call = readFileSync(fx.calls, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.ok(call.some((args) => args.includes(`directory=${wt}`) && args.includes("session.list")));
});

test("a busy session counts as recent even when its last update is old", () => {
  const fx = fixture();
  const wt = join(fx.dir, "busy-wt");
  git(fx.repo, "worktree", "add", "-q", "--detach", wt, "main");
  const old = Date.now() - 30 * DAY;
  stubOpencode(fx, { [wt]: page(session("ses_busy", wt, old, { time: { created: old, updated: old, busy: old } })) });
  const r = row(audit(fx), wt);
  assert.equal(r.BUCKET, "verify-recent-chat");
});

test("untracked files are never safe to drop and survive the audit", () => {
  const fx = fixture();
  stubOpencode(fx, {});
  const wt = join(fx.dir, "receipt-wt");
  git(fx.repo, "worktree", "add", "-q", "--detach", wt, "main");
  writeFileSync(join(wt, "receipt.json"), "{}\n");
  const r = row(audit(fx), wt);
  assert.equal(r.LAST_CHAT, "none");
  assert.equal(r.DIRTY, "untracked:1");
  assert.equal(r.BUCKET, "review-untracked");
  assert.ok(existsSync(join(wt, "receipt.json")));
});

test("a clean merged worktree with no sessions is safe", () => {
  const fx = fixture();
  stubOpencode(fx, {});
  const wt = join(fx.dir, "done-wt");
  git(fx.repo, "worktree", "add", "-q", "--detach", wt, "main");
  const r = row(audit(fx), wt);
  assert.equal(r.DIRTY, "clean");
  assert.equal(r.LAST_CHAT, "none");
  assert.equal(r.BUCKET, "safe");
});

/** @type {{ name: string, setup: (fx: ReturnType<typeof fixture>, wt: string) => void }[]} */
const UNKNOWN_CASES = [
  { name: "opencode is missing", setup: () => {} },
  { name: "the session query fails", setup: (fx, wt) => stubOpencode(fx, { [wt]: "fail" }) },
  { name: "the session query returns invalid JSON", setup: (fx, wt) => stubOpencode(fx, { [wt]: "not json" }) },
  { name: "the session query lacks a data array", setup: (fx, wt) => stubOpencode(fx, { [wt]: "{}" }) },
  {
    name: "an empty page still has a next cursor",
    setup: (fx, wt) => stubOpencode(fx, { [wt]: { data: [], cursor: { previous: null, next: "abc" } } }),
  },
  {
    name: "a session has no usable time",
    setup: (fx, wt) => stubOpencode(fx, { [wt]: page({ id: "ses_x", time: {} }) }),
  },
];
for (const { name, setup } of UNKNOWN_CASES) {
  test(`session evidence is unknown, never safe, when ${name}`, () => {
    const fx = fixture();
    const wt = join(fx.dir, "unknown-wt");
    git(fx.repo, "worktree", "add", "-q", "--detach", wt, "main");
    setup(fx, wt);
    const r = row(audit(fx), wt);
    assert.equal(r.LAST_CHAT, "unknown");
    assert.equal(r.BUCKET, "verify-unknown-chat");
  });
}

test("a failed git status read is unknown and held, not clean", () => {
  const fx = fixture();
  stubOpencode(fx, {});
  const wt = join(fx.dir, "broken-wt");
  git(fx.repo, "worktree", "add", "-q", "--detach", wt, "main");
  writeFileSync(join(wt, ".git"), "gitdir: /nonexistent\n");
  const r = row(audit(fx), wt);
  assert.equal(r.DIRTY, "unknown");
  assert.equal(r.BUCKET, "hold-unknown");
});

test("the cleanup playbook protects untracked output and unknown session evidence", () => {
  const text = readFileSync(PLAYBOOK, "utf8");
  assert.doesNotMatch(text, /safe to drop/);
  assert.match(text, /untracked:N/);
  assert.match(text, /verify-unknown-chat/);
  assert.match(text, /OpenCode session/);
});
