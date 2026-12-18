import { execFileSync, spawnSync } from "node:child_process";
import {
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
import { join } from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const poteto = new URL("../harness/pstack/opencode/skills/poteto-mode/", import.meta.url);
const SCRIPT = fileURLToPath(new URL("scripts/worktree-audit.sh", poteto));
const PLAYBOOK = new URL("playbooks/worktree-cleanup.md", poteto);
const SCRATCH = realpathSync(mkdtempSync(join(tmpdir(), "worktree-audit-")));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));

const tools = ["git", "jq"].map((name) => [
  name,
  execFileSync("sh", ["-c", `command -v ${name}`], { encoding: "utf8" }).trim(),
]);

function git(cwd, ...args) {
  return execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
  });
}

function fixture(name = "wt") {
  const dir = mkdtempSync(join(SCRATCH, "case-"));
  const repo = join(dir, "repo");
  const bin = join(dir, "bin");
  const wt = join(dir, name);
  mkdirSync(repo);
  mkdirSync(bin);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.email", "t@example.invalid");
  git(repo, "config", "user.name", "t");
  writeFileSync(join(repo, "a.txt"), "one\n");
  git(repo, "add", "a.txt");
  git(repo, "commit", "-qm", "init");
  git(repo, "worktree", "add", "-q", "--detach", wt, "main");
  for (const [tool, path] of tools) symlinkSync(path, join(bin, tool));
  symlinkSync(process.execPath, join(bin, "node"));
  for (const name of ["gh", "origin"]) {
    writeFileSync(join(bin, name), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  }
  return { dir, repo, wt, bin };
}

function stubOpencode(fx, reply = page()) {
  const stub = `#!/usr/bin/env node
const args = process.argv.slice(2);
if (!args.includes("session.list") || !args.includes(${JSON.stringify(`directory=${fx.wt}`)})) process.exit(1);
const reply = ${JSON.stringify(reply)};
if (reply === "fail") process.exit(1);
process.stdout.write(typeof reply === "string" ? reply : JSON.stringify(reply));
`;
  writeFileSync(join(fx.bin, "opencode"), stub, { mode: 0o755 });
}

function page(...sessions) {
  return { data: sessions, cursor: { previous: null, next: null } };
}

function audit(fx) {
  const res = spawnSync("bash", [SCRIPT, "-b", "main", fx.repo], {
    encoding: "utf8",
    env: {
      PATH: `${fx.bin}:/usr/bin:/bin`,
      HOME: fx.dir,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
    },
  });
  assert.equal(res.status, 0, res.stderr);
  const [, header, line] = res.stdout.trimEnd().split("\n");
  assert.ok(line, res.stdout);
  const keys = header.split("\t");
  const row = Object.fromEntries(line.split("\t").map((value, i) => [keys[i], value]));
  assert.equal(row.WORKTREE, fx.wt);
  return row;
}

test("a worktree path with spaces keeps its exact path and tracked edits hold it", () => {
  const fx = fixture("wt 1");
  stubOpencode(fx);
  writeFileSync(join(fx.wt, "a.txt"), "changed\n");
  const r = audit(fx);
  assert.equal(r.DIRTY, "wip:1");
  assert.equal(r.BUCKET, "hold-wip");
});

test("a linked child session in the worktree marks it recent and names the session", () => {
  const fx = fixture();
  writeFileSync(join(fx.wt, "receipt.json"), "{}\n");
  stubOpencode(fx, page({ id: "ses_child", parentID: "ses_parent", time: { updated: Date.now() - 60_000 } }));
  const r = audit(fx);
  assert.match(r.LAST_CHAT, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(r.SESSION, "ses_child<ses_parent");
  assert.equal(r.DIRTY, "untracked:1");
  assert.equal(r.BUCKET, "verify-recent-chat");
});

test("a busy session counts as recent even when its last update is old", () => {
  const fx = fixture();
  const old = Date.now() - 30 * 86_400_000;
  stubOpencode(fx, page({ id: "ses_busy", time: { updated: old, busy: old } }));
  const r = audit(fx);
  assert.equal(r.BUCKET, "verify-recent-chat");
});

test("untracked files are never safe to drop and survive the audit", () => {
  const fx = fixture();
  stubOpencode(fx);
  git(fx.repo, "config", "status.showUntrackedFiles", "no");
  const receipt = join(fx.wt, "receipt.json");
  writeFileSync(receipt, "{}\n");
  const r = audit(fx);
  assert.equal(r.LAST_CHAT, "none");
  assert.equal(r.DIRTY, "untracked:1");
  assert.equal(r.BUCKET, "review-untracked");
  assert.ok(existsSync(receipt));
});

test("a clean merged worktree with no sessions is safe", () => {
  const fx = fixture();
  stubOpencode(fx);
  const r = audit(fx);
  assert.equal(r.DIRTY, "clean");
  assert.equal(r.LAST_CHAT, "none");
  assert.equal(r.BUCKET, "safe");
});

for (const [name, reply] of Object.entries({
  "opencode is missing": undefined,
  "the session query fails": "fail",
  "the session query returns invalid JSON": "not json",
  "the session query lacks a data array": {},
  "an empty page still has a next cursor": { data: [], cursor: { next: "abc" } },
  "a session has no usable time": page({ id: "ses_x", time: {} }),
})) {
  test(`session evidence is unknown, never safe, when ${name}`, () => {
    const fx = fixture();
    if (reply !== undefined) stubOpencode(fx, reply);
    const r = audit(fx);
    assert.equal(r.LAST_CHAT, "unknown");
    assert.equal(r.BUCKET, "verify-unknown-chat");
  });
}

test("a failed git status read is unknown and held, not clean", () => {
  const fx = fixture();
  stubOpencode(fx);
  writeFileSync(join(fx.wt, ".git"), "gitdir: /nonexistent\n");
  const r = audit(fx);
  assert.equal(r.DIRTY, "unknown");
  assert.equal(r.BUCKET, "hold-unknown");
});

test("the cleanup playbook protects untracked output and unknown session evidence", () => {
  const text = readFileSync(PLAYBOOK, "utf8");
  assert.doesNotMatch(text, /safe to drop/);
  assert.match(text, /untracked:N/);
  assert.match(text, /verify-unknown-chat/);
  assert.match(text, /OpenCode session/);
  assert.doesNotMatch(text, /worktree remove --force|rm -rf/);
});
