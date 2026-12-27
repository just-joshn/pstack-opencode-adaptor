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
import { fileURLToPath, pathToFileURL } from "node:url";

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

const PROJECT = "project_repo";

function stubOpencode(
  fx,
  reply = page(),
  transcripts = {},
  location = {
    directory: fx.repo,
    project: { id: PROJECT, directory: fx.repo, canonical: fx.repo },
  },
) {
  const stub = `#!/usr/bin/env node
const { appendFileSync, readFileSync } = require("node:fs");
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(join(fx.dir, "calls.log"))}, JSON.stringify(args) + "\\n");
const param = (k) => args.map((a) => a.startsWith(k + "=") ? a.slice(k.length + 1) : null).find((v) => v !== null);
if (args.includes("location.get")) {
  if (param("location[directory]") !== ${JSON.stringify(fx.repo)}) process.exit(1);
  const location = ${JSON.stringify(location)};
  if (location === "fail") process.exit(1);
  process.stdout.write(JSON.stringify(location));
  process.exit(0);
}
const transcripts = ${JSON.stringify(transcripts)};
for (const [operation, key] of [["session.message.list", "messages"], ["session.inbox.list", "inbox"]]) {
  if (!args.includes(operation)) continue;
  const transcript = transcripts[param("sessionID")];
  if (transcript?.deliverAfterFirstRead) {
    const earlier = readFileSync(${JSON.stringify(join(fx.dir, "calls.log"))}, "utf8").split("sessionID=" + param("sessionID"));
    if (earlier.length > 2) {
      transcript.messages = transcript.inbox.map(({ type, payload }) => ({ type, ...payload }));
      transcript.inbox = [];
    }
  }
  const data = transcript?.[key] ?? [];
  const res = key === "messages" && transcript?.messagePages
    ? transcript.messagePages[Number(param("cursor") ?? 0)]
    : key === "inbox" ? { data } : { data, cursor: { previous: null, next: null } };
  if (data === "fail" || res === "fail" || res === undefined) process.exit(1);
  process.stdout.write(JSON.stringify(res));
  process.exit(0);
}
if (!args.includes("session.list")) process.exit(1);
const reply = ${JSON.stringify(reply)};
if (reply === "fail") process.exit(1);
if (typeof reply === "string") { process.stdout.write(reply); process.exit(0); }
if (reply.paged) {
  // As in OpenCode, the cursor does not keep the limit, and a page without one has 50 sessions.
  const { active, largestPage = 200 } = reply.paged;
  const limit = Math.min(Number(param("limit") ?? 50), largestPage);
  const { order, after } = JSON.parse(param("cursor") ?? JSON.stringify({ order: param("order") ?? "desc" }));
  const sign = order === "desc" ? -1 : 1;
  if (active && after !== undefined) reply.data.find((s) => s.id === active).time.updated = Date.now();
  const data = reply.data
    .filter((s) => after === undefined || sign * (s.time.updated - after) > 0)
    .sort((a, b) => sign * (a.time.updated - b.time.updated))
    .slice(0, limit);
  const last = data.at(-1);
  const cursor = last && JSON.stringify({ order, after: last.time.updated });
  process.stdout.write(JSON.stringify({ data, cursor: { next: cursor } }));
  process.exit(0);
}
const pages = Array.isArray(reply) ? reply : [reply];
const res = pages[Number(param("cursor") ?? 0)];
if (res === "fail" || res === undefined) process.exit(1);
const dir = param("directory");
const project = param("project");
const out = !Array.isArray(res.data) ? res : {
  ...res, data: res.data.filter((s) =>
    (dir === undefined || s.location?.directory === dir) && (project === undefined || s.projectID === project))
};
process.stdout.write(JSON.stringify(out));
`;
  writeFileSync(join(fx.bin, "opencode"), stub, { mode: 0o755 });
}

function page(...sessions) {
  return { data: sessions, cursor: { previous: null, next: null } };
}

function pages(...lists) {
  return lists.map((data, i) => ({
    data,
    cursor: { previous: null, next: i + 1 < lists.length ? String(i + 1) : null },
  }));
}

function session(id, directory, time, extra = {}) {
  return { id, projectID: PROJECT, title: "secret title", location: { directory }, time, ...extra };
}

const recent = () => ({ created: Date.now() - 60_000, updated: Date.now() - 60_000 });
const old = () => ({ created: Date.now() - 40 * 86_400_000, updated: Date.now() - 30 * 86_400_000 });

function auditRows(fx, repo = fx.repo) {
  const res = spawnSync("bash", [SCRIPT, "-b", "main", repo], {
    encoding: "utf8",
    env: {
      PATH: `${fx.bin}:/usr/bin:/bin`,
      HOME: fx.dir,
      TZ: "UTC",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
    },
  });
  assert.equal(res.status, 0, res.stderr);
  const [, header, ...lines] = res.stdout.trimEnd().split("\n");
  assert.ok(lines.length, res.stdout);
  const keys = header.split("\t");
  return lines.map((line) => Object.fromEntries(line.split("\t").map((value, i) => [keys[i], value])));
}

function audit(fx) {
  const [row, extra] = auditRows(fx);
  assert.equal(extra, undefined);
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
  stubOpencode(fx, page(session("ses_child", fx.wt, recent(), { parentID: "ses_parent" })));
  const r = audit(fx);
  assert.match(r.LAST_CHAT, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(r.SESSION, "ses_child<ses_parent");
  assert.equal(r.DIRTY, "untracked:1");
  assert.equal(r.BUCKET, "verify-recent-chat");
});

test("a busy session counts as recent even when its last update is old", () => {
  const fx = fixture();
  const t = old();
  stubOpencode(fx, page(session("ses_busy", fx.wt, { ...t, busy: t.updated })));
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

for (const [state, bucket] of Object.entries({
  MERGED: "safe",
  CLOSED: "safe",
  OPEN: "hold-open-pr",
  none: "review",
})) {
  test(`a clean idle unmerged worktree with PR state ${state} is ${bucket}`, () => {
    const fx = fixture();
    stubOpencode(fx);
    git(fx.wt, "switch", "-qc", "feat");
    git(fx.wt, "commit", "-q", "--allow-empty", "-m", "unmerged");
    const prs = state === "none" ? [] : [{ number: 7, state, headRefName: "feat" }];
    writeFileSync(join(fx.bin, "gh"), `#!/bin/sh\necho '${JSON.stringify(prs)}'\n`, { mode: 0o755 });
    const r = audit(fx);
    assert.equal(r.MERGED, "no");
    assert.equal(r.PR, state === "none" ? "-" : `#7/${state.toLowerCase()}`);
    assert.equal(r.BUCKET, bucket);
  });
}

for (const [name, reply] of Object.entries({
  "opencode is missing": undefined,
  "the session query fails": "fail",
  "the session query returns invalid JSON": "not json",
  "the session query lacks a data array": {},
  "a later page fails": [{ data: [], cursor: { next: "1" } }, "fail"],
  "a cursor repeats": [{ data: [], cursor: { next: "0" } }],
  "a session has no usable time": page(session("ses_x", "/x", {})),
  "a session has no directory": page(session("ses_x", undefined, recent())),
})) {
  test(`session evidence is unknown, never safe, when ${name}`, () => {
    const fx = fixture();
    if (reply !== undefined) stubOpencode(fx, reply);
    const r = audit(fx);
    assert.equal(r.LAST_CHAT, "unknown");
    assert.equal(r.BUCKET, "verify-unknown-chat");
  });
}

test("a busy session in a subdirectory of the worktree marks it recent", () => {
  const fx = fixture("wt with spaces");
  mkdirSync(join(fx.wt, "pkg"));
  const t = old();
  stubOpencode(fx, page(session("ses_sub", join(fx.wt, "pkg"), { ...t, busy: t.updated })));
  const r = audit(fx);
  assert.equal(r.SESSION, "ses_sub");
  assert.equal(r.BUCKET, "verify-recent-chat");
});

test("a literal backslash in the Git path survives session matching", () => {
  const fx = fixture("wt\\beta");
  stubOpencode(fx, page(session("ses_backslash", join(fx.wt, "pkg"), recent())));
  assert.equal(audit(fx).SESSION, "ses_backslash");
});

test("a session recorded through a symlink alias counts for the worktree", () => {
  const fx = fixture();
  const alias = join(fx.dir, "alias");
  symlinkSync(fx.wt, alias);
  mkdirSync(join(fx.wt, "pkg"));
  stubOpencode(fx, page(session("ses_alias", join(alias, "pkg"), recent())));
  const r = audit(fx);
  assert.equal(r.SESSION, "ses_alias");
  assert.equal(r.BUCKET, "verify-recent-chat");
});

test("a sibling worktree sharing a name prefix does not lend its sessions", () => {
  const fx = fixture();
  stubOpencode(fx, page(session("ses_sib", `${fx.wt}-2`, recent()), session("ses_up", fx.dir, recent())));
  const r = audit(fx);
  assert.equal(r.LAST_CHAT, "none");
  assert.equal(r.BUCKET, "safe");
});

test("a recent session elsewhere that names a path in the worktree marks it recent", () => {
  for (const key of ["messages", "inbox"]) {
    const fx = fixture("wt 1");
    const text = { type: "user", payload: { text: `Review ${join(fx.wt, "a.txt")}` } };
    stubOpencode(fx, page(session("ses_main", fx.repo, recent())), { ses_main: { [key]: [text] } });
    const r = audit(fx);
    assert.equal(r.SESSION, "ses_main", key);
    assert.equal(r.BUCKET, "verify-recent-chat", key);
  }
});

test("a recent session in one worktree that names a path in a sibling worktree marks both recent", () => {
  for (const key of ["messages", "inbox"]) {
    for (const [home, named] of [
      ["alpha", "beta"],
      ["beta", "alpha"],
    ]) {
      const fx = fixture("alpha");
      git(fx.repo, "worktree", "add", "-q", "--detach", join(fx.dir, "beta"), "main");
      const text = { type: "user", payload: { text: `Review ${join(fx.dir, named, "report.txt")}` } };
      stubOpencode(fx, page(session("ses_home", join(fx.dir, home), recent())), { ses_home: { [key]: [text] } });
      const rows = auditRows(fx);
      assert.deepEqual(
        rows.map((r) => [r.WORKTREE, r.SESSION, r.BUCKET]).sort(),
        ["alpha", "beta"].map((name) => [join(fx.dir, name), "ses_home", "verify-recent-chat"]),
        `${key} ${home}`,
      );
    }
  }
});

test("a session elsewhere that names only a sibling path leaves the worktree alone", () => {
  const fx = fixture();
  const text = { type: "user", payload: { text: `Review ${fx.wt}-2/a.txt and ${fx.wt}.bak` } };
  stubOpencode(fx, page(session("ses_main", fx.repo, recent())), { ses_main: { messages: [text] } });
  const r = audit(fx);
  assert.equal(r.LAST_CHAT, "none");
  assert.equal(r.BUCKET, "safe");
});

test("a literal path mention must start at the worktree path, not inside another path", () => {
  const fx = fixture();
  for (const [text, named] of [
    [`${fx.wt}/a.txt`, true],
    [`Review:\n${fx.wt}/a.txt`, true],
    [`Review ("${fx.wt}").`, true],
    [`Review:(${fx.wt}).`, true],
    [`echo fixture |${fx.wt}/bin/check`, true],
    [`|${fx.wt}/a.txt|review|`, true],
    [`Review ${fx.dir}/foreign${fx.wt}`, false],
    [`Review "${fx.dir}/foreign\\n${fx.wt}/a.txt"`, false],
    [`Review ${fx.dir}/foreign${fx.wt}, then ${fx.wt}/a.txt`, true],
  ]) {
    stubOpencode(fx, page(session("ses_main", fx.repo, recent())), {
      ses_main: { inbox: [{ type: "user", payload: { text } }] },
    });
    const row = audit(fx);
    assert.deepEqual([row.SESSION, row.BUCKET], named ? ["ses_main", "verify-recent-chat"] : ["-", "safe"], text);
  }
});

test("bare ampersands delimit paths in recorded shell commands", () => {
  const fx = fixture();
  const file = join(fx.wt, "a.txt");
  const tool = (command) => ({
    type: "assistant",
    content: [{ type: "tool", name: "shell", state: { status: "completed", input: { command } } }],
  });
  const shell = (command) => ({ type: "shell", status: "exited", command });
  const cases = [
    [tool, `true&&${file}`, true],
    [tool, `true&${file}`, true],
    [shell, `true&&${file}`, true],
    [tool, `true && ${file}`, true],
    [tool, `echo "foreign&${file}"`, false],
    [tool, `echo 'foreign&&${file}'`, false],
    [tool, `echo foreign\\&${file}`, false],
    [tool, `true # ignore&&${file}`, false],
  ];
  const matches = cases.map(([entry, command]) => {
    stubOpencode(fx, page(session("ses_main", fx.repo, recent())), {
      ses_main: { messages: [entry(command)] },
    });
    const row = audit(fx);
    return [command, row.SESSION, row.BUCKET];
  });
  assert.deepEqual(
    matches,
    cases.map(([, command, named]) => [command, ...(named ? ["ses_main", "verify-recent-chat"] : ["-", "safe"])]),
  );
});

test("attached short options name paths only at word starts in recorded shell commands", () => {
  const fx = fixture();
  const dir = join(fx.wt, "dir with spaces");
  const cases = [
    [{ type: "shell", command: `tar -cf - -C${fx.wt} a.txt` }, true],
    [{ type: "shell", command: `tar -cf - -C ${fx.wt} a.txt` }, true],
    [{ type: "shell", command: `tar -cf - -C"${dir}" a.txt` }, true],
    [{ type: "shell", command: `tar -cf - "-C${dir}" a.txt` }, true],
    [{ type: "shell", command: `tar -cf - '-C${dir}' a.txt` }, true],
    [{ type: "shell", command: `true&&tar -cf - -C${fx.wt} a.txt` }, true],
    [
      {
        type: "assistant",
        content: [{ type: "tool", name: "shell", state: { input: { command: `cc -I${fx.wt} a.c` } } }],
      },
      true,
    ],
    [{ type: "user", text: `Review how tar -C${fx.wt} would run` }, false],
    [{ type: "shell", command: `cat ${fx.dir}/foreign/-C${fx.wt}/a.txt` }, false],
    [{ type: "shell", command: `printf '%s' "foreign -C${fx.wt}"` }, false],
    [{ type: "shell", command: `printf '%s' foreign\\ -C${fx.wt}` }, false],
    [{ type: "shell", command: `true # ignore -C${fx.wt}` }, false],
    [{ type: "shell", command: `tar -cf - -C${fx.wt}-other a.txt` }, false],
  ];
  const matches = cases.map(([message]) => {
    stubOpencode(fx, page(session("ses_main", fx.repo, recent())), { ses_main: { messages: [message] } });
    return audit(fx).BUCKET;
  });
  assert.deepEqual(
    matches,
    cases.map(([, named]) => (named ? "verify-recent-chat" : "safe")),
  );
});

test("grouped short options name attached paths only at shell word starts", () => {
  const fx = fixture();
  const file = join(fx.wt, "a.txt");
  const cases = [
    [{ type: "shell", command: `grep -nFf${file} a.txt` }, true],
    [{ type: "shell", command: `grep -1nFf${file} a.txt` }, true],
    [{ type: "shell", command: `grep '-1nFf${file}' a.txt` }, true],
    [{ type: "shell", command: `grep "-nFf${file}" a.txt` }, true],
    [{ type: "shell", command: `grep -nFf ${file} a.txt` }, true],
    [{ type: "user", text: `Review grep -nFf${file} a.txt` }, false],
    [{ type: "shell", command: `cat ${fx.dir}/foreign/-nFf${file}` }, false],
    [{ type: "shell", command: `printf '%s' "foreign -nFf${file}"` }, false],
    [{ type: "shell", command: `printf '%s' foreign\\ -nFf${file}` }, false],
    [{ type: "shell", command: `true # ignore -nFf${file}` }, false],
    [{ type: "shell", command: `grep -nFf${fx.wt}-other/a.txt a.txt` }, false],
    [{ type: "shell", command: `printf '%s' --nFf${file}` }, false],
  ];
  const matches = cases.map(([message]) => {
    stubOpencode(fx, page(session("ses_main", fx.repo, recent())), { ses_main: { messages: [message] } });
    return [message.command ?? message.text, audit(fx).BUCKET];
  });
  assert.deepEqual(
    matches,
    cases.map(([message, named]) => [message.command ?? message.text, named ? "verify-recent-chat" : "safe"]),
  );
});

test("an @ path mention in queued text needs a real token start", () => {
  const fx = fixture();
  for (const [text, bucket] of [
    [`Review @${fx.wt}/a.txt`, "verify-recent-chat"],
    [`Review @${fx.wt}-other/a.txt`, "safe"],
    [`Review ${fx.dir}/foreign@${fx.wt}/a.txt`, "safe"],
    [`Review https://example.invalid/@${fx.wt}/a.txt`, "safe"],
    [`Review @${fx.dir}/foreign${fx.wt}/a.txt`, "safe"],
  ]) {
    stubOpencode(fx, page(session("ses_main", fx.repo, recent())), {
      ses_main: { inbox: [{ type: "user", payload: { text } }] },
    });
    assert.equal(audit(fx).BUCKET, bucket, text);
  }
});

test("a path mention counts for the checkout it names, not a sibling sharing its prefix", () => {
  for (const [mention, named] of [
    ["${beta}.", ["beta"]],
    ["${beta}", ["beta"]],
    ["${beta}.\nThanks", ["beta"]],
    ['(see ${beta}), then "${beta}"', ["beta"]],
    ["(it is ${beta}.) Thanks", ["beta"]],
    ['"${beta}."', ["beta"]],
    ["${beta}...", ["beta"]],
    ["${beta}... then stop", ["beta"]],
    ["${beta}+ui/src/foo.ts", ["beta+ui"]],
    ["${beta}+ui.", ["beta+ui"]],
  ]) {
    const fx = fixture("beta");
    git(fx.repo, "worktree", "add", "-q", "--detach", `${fx.wt}+ui`, "main");
    const text = { type: "user", payload: { text: `Please review ${mention.replaceAll("${beta}", fx.wt)}` } };
    stubOpencode(fx, page(session("ses_main", fx.repo, recent())), { ses_main: { inbox: [text] } });
    assert.deepEqual(
      Object.fromEntries(auditRows(fx).map((r) => [r.WORKTREE.slice(fx.dir.length + 1), r.BUCKET])),
      { beta: "safe", "beta+ui": "safe", ...Object.fromEntries(named.map((n) => [n, "verify-recent-chat"])) },
      mention,
    );
  }
});

test("a sibling whose name extends the worktree's keeps its own mentions, whatever characters it adds", () => {
  for (const [mention, named] of [
    ['"${beta} copy/README.md"', ["beta copy"]],
    ["${beta} copy/README.md", ["beta copy"]],
    ["${beta}@2/README.md", ["beta@2"]],
    ["${beta}é/README.md", ["betaé"]],
    ["${beta} (old)/notes.txt", []],
    ["${beta} copying takes a while", ["beta"]],
    ["${beta} copy/README.md and ${beta}/README.md", ["beta", "beta copy"]],
  ]) {
    const fx = fixture("beta");
    const names = ["beta copy", "beta@2", "betaé"];
    for (const name of names) git(fx.repo, "worktree", "add", "-q", "--detach", join(fx.dir, name), "main");
    mkdirSync(`${fx.wt} (old)`);
    const text = { type: "user", payload: { text: `Please review ${mention.replaceAll("${beta}", fx.wt)}` } };
    stubOpencode(fx, page(session("ses_main", fx.repo, recent())), { ses_main: { inbox: [text] } });
    assert.deepEqual(
      Object.fromEntries(auditRows(fx).map((r) => [r.WORKTREE.slice(fx.dir.length + 1), r.BUCKET])),
      {
        ...Object.fromEntries(["beta", ...names].map((n) => [n, "safe"])),
        ...Object.fromEntries(named.map((n) => [n, "verify-recent-chat"])),
      },
      mention,
    );
  }
});

const escapeAll = (path, hex) =>
  `file://${[...Buffer.from(path)].map((b) => (b === 0x2f ? "/" : `%${hex(b.toString(16).padStart(2, "0"))}`)).join("")}`;
const encoders = {
  node: (path) => pathToFileURL(path).href,
  upper: (path) => escapeAll(path, (h) => h.toUpperCase()),
  lower: (path) => escapeAll(path, (h) => h),
};
const attached = (uri) => ({ mime: "text/plain", name: "a.txt", source: { type: "uri", uri } });
const transcript = {
  messages: (uri) => ({ type: "user", text: "Review", files: [attached(uri)] }),
  inbox: (uri) => ({ type: "user", payload: { text: "Review", files: [attached(uri)] }, delivery: "steer" }),
};

test("ampersands in prose and attachment URLs stay literal", () => {
  const fx = fixture();
  const alias = join(fx.dir, "alias&copy");
  symlinkSync(fx.wt, alias);
  const uri = pathToFileURL(join(alias, "a.txt")).href;
  for (const [message, bucket] of [
    [{ type: "user", text: `Review ${fx.dir}/foreign&${fx.wt}/a.txt` }, "safe"],
    [{ type: "user", text: `Review https://example.invalid/?ref=foreign&${uri}` }, "safe"],
    [{ type: "user", text: `Review ${uri}` }, "verify-recent-chat"],
    [transcript.messages(`${uri}?start=1&end=2`), "verify-recent-chat"],
  ]) {
    stubOpencode(fx, page(session("ses_main", fx.repo, recent())), { ses_main: { messages: [message] } });
    assert.equal(audit(fx).BUCKET, bucket, JSON.stringify(message));
  }
});

test("a file URL attachment marks its worktree recent however the path is encoded", () => {
  for (const name of ["wt 1", "ünï", "h#sh", "pc%20t", "pl+us", "back\\slash"]) {
    const fx = fixture(name);
    for (const [encoding, encode] of Object.entries(encoders)) {
      for (const [key, entry] of Object.entries(transcript)) {
        const uri = encode(join(fx.wt, "a.txt"));
        stubOpencode(fx, page(session("ses_main", fx.repo, recent())), { ses_main: { [key]: [entry(uri)] } });
        assert.equal(audit(fx).BUCKET, "verify-recent-chat", `${name} ${encoding} ${key} ${uri}`);
      }
    }
  }
});

test("a file URL that reaches the worktree through a symlink alias marks it recent", () => {
  for (const [key, entry] of Object.entries(transcript)) {
    for (const mention of [(alias) => join(alias, "pkg", "a.txt"), (alias) => `${alias}.`]) {
      const fx = fixture();
      const alias = join(fx.dir, "alias");
      symlinkSync(fx.wt, alias);
      symlinkSync(fx.wt, `${alias}.`);
      const uri = pathToFileURL(mention(alias)).href;
      stubOpencode(fx, page(session("ses_main", fx.repo, recent())), { ses_main: { [key]: [entry(uri)] } });
      assert.equal(audit(fx).BUCKET, "verify-recent-chat", `${key} ${uri}`);
    }
  }
});

test("an exact directory attachment ending in punctuation marks only its own worktree", () => {
  for (const [key, entry] of Object.entries(transcript)) {
    for (const suffix of ["-", "."]) {
      const fx = fixture("alpha");
      const named = `${fx.wt}${suffix}`;
      git(fx.repo, "worktree", "add", "-q", "--detach", named, "main");
      const uri = pathToFileURL(named).href;
      stubOpencode(fx, page(session("ses_main", fx.repo, recent())), { ses_main: { [key]: [entry(uri)] } });
      assert.deepEqual(Object.fromEntries(auditRows(fx).map((r) => [r.WORKTREE, r.BUCKET])), {
        [fx.wt]: "safe",
        [named]: "verify-recent-chat",
      });
    }
  }
});

test("a prose file URL marks only the longest sibling it names", () => {
  const fx = fixture("alpha");
  const names = ["alpha", "alpha-", "alpha-."];
  for (const name of names.slice(1)) git(fx.repo, "worktree", "add", "-q", "--detach", join(fx.dir, name), "main");
  symlinkSync(fx.wt, join(fx.dir, "alias"));
  symlinkSync(`${fx.wt}-`, join(fx.dir, "alias-"));
  for (const [name, wrap, target = name] of [
    ["alpha-", (uri) => uri],
    ["alpha-", (uri) => `[notes](${uri})`],
    ["alpha-.", (uri) => `(${uri})`],
    ["alpha-.", (uri) => `${uri}...`],
    ["alpha", (uri) => `<${uri}>`],
    ["alpha-", (uri) => `[notes](${uri}).`, "alias-"],
    ["alpha", (uri) => `\`${uri}\``, "alias"],
  ]) {
    const text = `Review ${wrap(pathToFileURL(join(fx.dir, target)).href)}`;
    stubOpencode(fx, page(session("ses_main", fx.repo, recent())), {
      ses_main: { inbox: [{ type: "user", payload: { text } }] },
    });
    assert.deepEqual(
      Object.fromEntries(auditRows(fx).map((r) => [r.WORKTREE, r.BUCKET])),
      Object.fromEntries(
        names.map((sibling) => [join(fx.dir, sibling), sibling === name ? "verify-recent-chat" : "safe"]),
      ),
      text,
    );
  }
});

test("a prose file URL starts at a token boundary, not inside another path", () => {
  const fx = fixture();
  const uri = pathToFileURL(fx.wt).href;
  for (const [text, named] of [
    [`Review ${fx.dir}/foreign${uri}.`, false],
    [`Review ${fx.dir}/foreign/${uri}.`, false],
    [`Review "${fx.dir}/foreign\\n${uri}"`, false],
    [`Review (${uri}).`, true],
    [`Review:\n${uri}`, true],
    [`Review ${fx.dir}/foreign${uri}, then ${uri}`, true],
  ]) {
    stubOpencode(fx, page(session("ses_main", fx.repo, recent())), {
      ses_main: { inbox: [{ type: "user", payload: { text } }] },
    });
    const row = audit(fx);
    assert.deepEqual([row.SESSION, row.BUCKET], named ? ["ses_main", "verify-recent-chat"] : ["-", "safe"], text);
  }
});

test("pipes delimit prose file URLs with no intervening spaces", () => {
  const fx = fixture();
  const alias = join(fx.dir, "alias|copy");
  symlinkSync(fx.wt, alias);
  const uri = pathToFileURL(alias).href;
  const foreign = pathToFileURL(fx.repo).href;
  for (const text of [`|${uri}|review|`, `|${foreign}|${uri}|`]) {
    stubOpencode(fx, page(session("ses_main", fx.repo, recent())), {
      ses_main: { inbox: [{ type: "user", payload: { text } }] },
    });
    assert.equal(audit(fx).BUCKET, "verify-recent-chat", text);
  }
});

test("a file URL through a symlink alias still counts inside backticks, brackets or before punctuation", () => {
  for (const [open, close] of ["``", "<>", "()", "''", ["", "..."], ["[notes](", ")"]]) {
    const fx = fixture();
    const alias = join(fx.dir, "alias");
    symlinkSync(fx.wt, alias);
    const text = `See ${open}${pathToFileURL(alias).href}${close} first`;
    stubOpencode(fx, page(session("ses_main", fx.repo, recent())), {
      ses_main: { inbox: [{ type: "user", payload: { text } }] },
    });
    assert.equal(audit(fx).BUCKET, "verify-recent-chat", text);
  }
});

test("a file URL into a sibling whose name extends the worktree's counts for the sibling only", () => {
  for (const name of ["beta copy", "betaé", "beta (2)", "beta%41"]) {
    const forms = { ...transcript, text: (uri) => ({ text: `Review ${uri}` }) };
    for (const [key, entry] of Object.entries(forms)) {
      const fx = fixture("beta");
      git(fx.repo, "worktree", "add", "-q", "--detach", join(fx.dir, name), "main");
      const uri = pathToFileURL(join(fx.dir, name, "a.txt")).href;
      const item = entry(uri);
      stubOpencode(fx, page(session("ses_main", fx.repo, recent())), {
        ses_main: key === "text" ? { messages: [item] } : { [key]: [item] },
      });
      assert.deepEqual(
        Object.fromEntries(auditRows(fx).map((r) => [r.WORKTREE.slice(fx.dir.length + 1), r.BUCKET])),
        { beta: "safe", [name]: "verify-recent-chat" },
        `${key} ${uri}`,
      );
    }
  }
});

test("a long chain of siblings that extend each other's names does not slow the audit", () => {
  const fx = fixture("a");
  for (let n = 2; n <= 26; n++) mkdirSync(join(fx.dir, "a".repeat(n)));
  const text = { type: "user", payload: { text: `Review ${join(fx.dir, "a".repeat(40))} and ${fx.wt}/a.txt` } };
  stubOpencode(fx, page(session("ses_main", fx.repo, recent())), { ses_main: { inbox: [text] } });
  const started = Date.now();
  assert.equal(audit(fx).BUCKET, "verify-recent-chat");
  assert.ok(Date.now() - started < 5000, `took ${Date.now() - started} ms`);
});

test("a path written after file: without encoding still marks its worktree recent", () => {
  const fx = fixture("pc%20t");
  const text = { type: "user", payload: { text: `Please review file://${fx.wt}/a.txt` } };
  stubOpencode(fx, page(session("ses_main", fx.repo, recent())), { ses_main: { inbox: [text] } });
  assert.equal(audit(fx).BUCKET, "verify-recent-chat");
});

test("a file URL counts for the checkout it names, not a sibling sharing its prefix", () => {
  for (const [mention, named] of [
    [(beta) => `${encoders.lower(`${beta}+ui`)}/src/foo.ts`, ["beta+ui"]],
    [(beta) => `${encoders.node(`${beta}+ui`)}/src/foo.ts`, ["beta+ui"]],
    [(beta) => `${encoders.upper(beta)}.\nThanks`, ["beta"]],
  ]) {
    const fx = fixture("beta");
    git(fx.repo, "worktree", "add", "-q", "--detach", `${fx.wt}+ui`, "main");
    const text = { type: "user", payload: { text: `Please review ${mention(fx.wt)}` } };
    stubOpencode(fx, page(session("ses_main", fx.repo, recent())), { ses_main: { inbox: [text] } });
    assert.deepEqual(
      Object.fromEntries(auditRows(fx).map((r) => [r.WORKTREE.slice(fx.dir.length + 1), r.BUCKET])),
      { beta: "safe", "beta+ui": "safe", ...Object.fromEntries(named.map((n) => [n, "verify-recent-chat"])) },
      mention(fx.wt),
    );
  }
});

test("a dot before a path separator still belongs to the worktree name", () => {
  const fx = fixture("beta");
  const dotted = `${fx.wt}.`;
  git(fx.repo, "worktree", "add", "-q", "--detach", dotted, "main");
  const text = { type: "user", payload: { text: `Review ${join(dotted, "a.txt")}` } };
  stubOpencode(fx, page(session("ses_main", fx.repo, recent())), { ses_main: { inbox: [text] } });
  assert.deepEqual(Object.fromEntries(auditRows(fx).map((r) => [r.WORKTREE, r.BUCKET])), {
    [fx.wt]: "safe",
    [dotted]: "verify-recent-chat",
  });
});

test("unreadable messages from a recent session elsewhere leave the worktree unverified", () => {
  const fx = fixture();
  stubOpencode(fx, page(session("ses_main", fx.repo, recent())), { ses_main: { messages: "fail" } });
  const r = audit(fx);
  assert.equal(r.LAST_CHAT, "unknown");
  assert.equal(r.BUCKET, "verify-unknown-chat");
});

test("the newest historical match can come from a later message page", () => {
  const fx = fixture();
  const when = Date.parse("2020-01-01T12:00:00Z");
  stubOpencode(
    fx,
    page(
      session("ses_older", fx.repo, { updated: when - 86_400_000 }),
      session("ses_match", fx.repo, { updated: when }),
      session("ses_no_match", fx.repo, { updated: when + 86_400_000 }),
    ),
    {
      ses_match: {
        messagePages: pages([{ type: "user", text: "No mention" }], [{ type: "user", text: `Review ${fx.wt}` }]),
      },
      ses_older: { messages: "fail" },
    },
  );
  const row = audit(fx);
  assert.equal(row.LAST_CHAT, "2020-01-01");
  assert.equal(row.SESSION, "ses_match");
  assert.equal(row.BUCKET, "safe");
  assert.doesNotMatch(readFileSync(join(fx.dir, "calls.log"), "utf8"), /sessionID=ses_older/);
});

test("a moved child still holds both worktrees visited through symlink locations", () => {
  const fx = fixture();
  const destination = join(fx.dir, "destination");
  git(fx.repo, "worktree", "add", "-q", "--detach", destination, "main");
  const from = join(fx.dir, "from-alias");
  const to = join(fx.dir, "to-alias");
  symlinkSync(fx.wt, from);
  symlinkSync(destination, to);
  mkdirSync(join(destination, "pkg"));
  const time = recent();
  stubOpencode(fx, page(session("ses_child", fx.repo, time, { parentID: "ses_parent" })), {
    ses_child: {
      messagePages: pages(
        [{ type: "user", text: "Back at the main checkout" }],
        [
          {
            id: "msg_move",
            type: "location-switched",
            time: { created: time.created },
            projectID: PROJECT,
            subpath: "../to-alias/pkg",
            location: { directory: join(to, "pkg") },
            previous: { projectID: PROJECT, subpath: "../from-alias", location: { directory: from } },
          },
        ],
      ),
    },
  });
  const rows = Object.fromEntries(auditRows(fx).map((r) => [r.WORKTREE, [r.SESSION, r.BUCKET]]));
  assert.deepEqual(rows, {
    [fx.wt]: ["ses_child<ses_parent", "verify-recent-chat"],
    [destination]: ["ses_child<ses_parent", "verify-recent-chat"],
  });
});

test("busy children hold queued move destinations before delivery, including symlink aliases", () => {
  const fx = fixture("linked");
  const direct = join(fx.dir, "direct");
  const unused = join(fx.dir, "unused");
  for (const wt of [direct, unused]) git(fx.repo, "worktree", "add", "-q", "--detach", wt, "main");
  const alias = join(fx.dir, "alias");
  symlinkSync(fx.wt, alias);
  mkdirSync(join(fx.wt, "pkg"));

  const t = old();
  const child = (id) => session(id, fx.repo, { ...t, busy: t.updated }, { parentID: "ses_parent" });
  const queued = (directory) => ({
    type: "move",
    delivery: "queue",
    payload: { projectID: PROJECT, location: { directory } },
  });
  stubOpencode(fx, page(child("ses_direct"), child("ses_linked")), {
    ses_direct: { inbox: [queued(direct)] },
    ses_linked: { inbox: [queued(join(alias, "pkg"))] },
  });
  const rows = Object.fromEntries(auditRows(fx).map((r) => [r.WORKTREE, [r.SESSION, r.BUCKET]]));
  assert.deepEqual(rows, {
    [direct]: ["ses_direct<ses_parent", "verify-recent-chat"],
    [fx.wt]: ["ses_linked<ses_parent", "verify-recent-chat"],
    [unused]: ["-", "safe"],
  });
});

test("a waiting prompt delivered while the audit reads its session still holds the worktree it names", () => {
  const fx = fixture();
  const prompt = { type: "user", delivery: "queue", payload: { text: `Continue in ${fx.wt}` } };
  stubOpencode(fx, page(session("ses_main", fx.repo, recent())), {
    ses_main: { inbox: [prompt], deliverAfterFirstRead: true },
  });
  const row = audit(fx);
  assert.equal(row.SESSION, "ses_main");
  assert.equal(row.BUCKET, "verify-recent-chat");
});

test("a session that stays active between session pages still holds its worktree", () => {
  const fx = fixture();
  const { updated } = recent();
  const sessions = [
    session("ses_newest", fx.repo, { updated: updated + 2000 }),
    session("ses_middle", fx.repo, { updated: updated + 1000 }),
    session("ses_worker", fx.wt, { updated }),
  ];
  stubOpencode(fx, { ...page(...sessions), paged: { active: "ses_worker", largestPage: 2 } });
  const row = audit(fx);
  assert.equal(row.SESSION, "ses_worker");
  assert.equal(row.BUCKET, "verify-recent-chat");
});

test("a new chat after 250 older ones still holds its worktree", () => {
  const fx = fixture();
  const { updated } = old();
  const older = Array.from({ length: 250 }, (_, i) => session(`ses_${i}`, fx.repo, { updated: updated + i }));
  stubOpencode(fx, { ...page(...older, session("ses_new", fx.wt, recent())), paged: {} });
  const row = audit(fx);
  assert.equal(row.SESSION, "ses_new");
  assert.equal(row.BUCKET, "verify-recent-chat");
});

test("an unreadable historical page leaves the worktree unverified", () => {
  const fx = fixture();
  const [first] = pages([], []);
  stubOpencode(fx, page(session("ses_main", fx.repo, old())), {
    ses_main: { messagePages: [first, "fail"] },
  });
  const row = audit(fx);
  assert.equal(row.LAST_CHAT, "unknown");
  assert.equal(row.BUCKET, "verify-unknown-chat");
});

test("an old idle session elsewhere is not read once a newer match proves the result", () => {
  const fx = fixture();
  const time = old();
  stubOpencode(
    fx,
    page(session("ses_main", fx.repo, time), session("ses_newer", fx.wt, { ...time, updated: time.updated + 1000 })),
    { ses_main: { messages: "fail" } },
  );
  assert.equal(audit(fx).BUCKET, "safe");
  assert.doesNotMatch(readFileSync(join(fx.dir, "calls.log"), "utf8"), /sessionID=ses_main/);
});

test("a linked child session on a later page still marks the worktree recent", () => {
  const fx = fixture();
  stubOpencode(
    fx,
    pages(
      [session("ses_other", "/elsewhere", recent())],
      [session("ses_kid", join(fx.wt, "deep", "er"), recent(), { parentID: "ses_root" })],
    ),
  );
  const r = audit(fx);
  assert.equal(r.SESSION, "ses_kid<ses_root");
  assert.equal(r.BUCKET, "verify-recent-chat");
});

test("an older busy session wins over a newer idle one", () => {
  const fx = fixture();
  const t = old();
  stubOpencode(
    fx,
    page(
      session("ses_idle", fx.wt, { ...t, updated: t.updated + 1000 }),
      session("ses_busy", join(fx.wt, "x"), { ...t, busy: t.updated }),
    ),
  );
  const r = audit(fx);
  assert.equal(r.SESSION, "ses_busy");
  assert.equal(r.BUCKET, "verify-recent-chat");
});

test("a resumed turn wins over a newer idle session", () => {
  const fx = fixture();
  const t = Date.now() - 60_000;
  stubOpencode(
    fx,
    page(
      session("ses_idle", fx.wt, { created: t + 300, updated: t + 400, busy: t + 310, idle: t + 410 }),
      session("ses_resumed", join(fx.wt, "pkg"), { created: t, updated: t + 260, busy: t + 261, idle: t + 257 }),
    ),
  );
  assert.equal(audit(fx).SESSION, "ses_resumed");
});

test("a busy session whose directory was renamed still counts through its symlink alias", () => {
  const fx = fixture();
  symlinkSync(fx.wt, join(fx.dir, "alias"));
  const t = old();
  stubOpencode(fx, page(session("ses_moved", join(fx.dir, "alias", "empty"), { ...t, busy: t.updated })));
  const r = audit(fx);
  assert.equal(r.SESSION, "ses_moved");
  assert.equal(r.BUCKET, "verify-recent-chat");
});

test("a busy session with a vanished alias leaves unmatched worktrees unverified", () => {
  const fx = fixture();
  const alias = join(fx.dir, "alias");
  symlinkSync(fx.wt, alias);
  const t = recent();
  stubOpencode(fx, page(session("ses_missing", alias, { ...t, busy: t.updated })));
  rmSync(alias);
  assert.equal(audit(fx).BUCKET, "verify-unknown-chat");
});

test("the audit reads a project snapshot without a directory filter and never prints session titles", () => {
  const fx = fixture();
  stubOpencode(fx, page(session("ses_t", fx.wt, recent())));
  const res = spawnSync("bash", [SCRIPT, "-b", "main", fx.repo], {
    encoding: "utf8",
    env: { PATH: `${fx.bin}:/usr/bin:/bin`, HOME: fx.dir, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
  });
  assert.doesNotMatch(res.stdout + res.stderr, /secret title/);
  const calls = readFileSync(join(fx.dir, "calls.log"), "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  const lists = calls.filter((args) => args.includes("session.list"));
  assert.equal(lists.length, 1);
  assert.ok(lists[0].includes(`project=${PROJECT}`), lists[0].join(" "));
  assert.ok(!lists[0].some((a) => a.startsWith("directory=")), lists[0].join(" "));
});

test("the audit excludes unrelated project histories but includes linked child sessions", () => {
  const fx = fixture();
  const sibling = join(fx.dir, "sibling");
  const alias = join(fx.dir, "alias");
  git(fx.repo, "worktree", "add", "-q", "--detach", sibling, "main");
  symlinkSync(fx.wt, alias);
  stubOpencode(
    fx,
    page(
      session("ses_other", fx.dir, recent(), { projectID: "project_other" }),
      session("ses_child", alias, recent(), { parentID: "ses_parent" }),
    ),
    { ses_other: { messages: [{ type: "user", text: `Review ${sibling}/a.txt` }] } },
  );
  const rows = Object.fromEntries(auditRows(fx, alias).map((r) => [r.WORKTREE, [r.SESSION, r.BUCKET]]));
  assert.deepEqual(rows, {
    [fx.wt]: ["ses_child<ses_parent", "verify-recent-chat"],
    [sibling]: ["-", "safe"],
  });
  assert.doesNotMatch(readFileSync(join(fx.dir, "calls.log"), "utf8"), /sessionID=ses_other/);
});

test("an unresolved or synthetic project never falls back to other project histories", () => {
  for (const resolve of ["fail", "missing", "different root"]) {
    const fx = fixture();
    const reply =
      resolve === "fail"
        ? "fail"
        : resolve === "missing"
          ? { directory: fx.repo }
          : {
              directory: fx.repo,
              project: { id: "project_synthetic", directory: fx.repo, canonical: fx.dir },
            };
    stubOpencode(fx, page(), {}, reply);
    assert.equal(audit(fx).BUCKET, "verify-unknown-chat", resolve);
    assert.doesNotMatch(readFileSync(join(fx.dir, "calls.log"), "utf8"), /session\.list|sessionID=/);
  }
});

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
  assert.doesNotMatch(text, /rm -rf/);
  assert.match(text, /Add `--force` only for a `wip:N` or `untracked:N` worktree the user approved/);
  assert.equal(text.match(/--force/g).length, 1);
});
