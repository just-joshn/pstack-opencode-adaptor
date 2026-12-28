// Checks the worktree audit against chats that keep working while it reads. SKILL.md explains the results.
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const helper = fileURLToPath(
  new URL("../../../harness/pstack/opencode/scripts/worktree-sessions.mjs", import.meta.url),
);
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "verify-worktree-audit-")));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));
// Node exits 1 for an uncaught error, which here means "only known findings".
process.on("uncaughtException", (error) => {
  console.error(error);
  process.exit(2);
});

const inTree = "ChatInTreeIsNoticed";
const message = "MessageAboutTreeIsNoticed";
const waiting = "WaitingItemAboutTreeIsNoticed";
const rules = [inTree, message, waiting];
const sizes = {
  "4 sessions on one page": 4,
  "4 sessions, 2 a page": 2,
  "4 sessions, 1 a page": 1,
};

// Rules that the code breaks today, as { size: { rule: "finding 1" } }. SKILL.md describes each finding.
const known = {};

// A design that keeps every rule, and one broken variant for each guard. Each variant must break the rule it names.
const sound = {
  SessionLimit: "= 1",
  LimitOnEveryPage: "= TRUE",
  ListOrder: '= "asc"',
  ScanOrder: "<- InboxThenMessages",
};
const variants = [
  { name: "session.list newest first", change: { ListOrder: '= "desc"' }, guard: inTree },
  { name: "the inbox read after the messages", change: { ScanOrder: "<- MessagesThenInbox" }, guard: waiting },
  { name: "no inbox read", change: { ScanOrder: "<- MessagesOnly" }, guard: waiting },
  { name: "only the first session page", change: { FollowSessionPages: "= FALSE" }, guard: inTree },
  {
    name: "a limit on the first session page only",
    change: { SessionLimit: "= 2", LimitOnEveryPage: "= FALSE" },
    guard: inTree,
  },
  { name: "only the first message page", change: { FollowMessagePages: "= FALSE" }, guard: message },
  { name: "no session location check", change: { ChecksLocation: "= FALSE" }, guard: inTree },
];

const TLC =
  "http:tla2tools[url=https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar,checksum=sha256:936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88]@1.7.4";
const JAVA = "java@temurin-25";

function run(file, args, options = {}) {
  return new Promise((resolve) => {
    execFile(file, args, { encoding: "utf8", maxBuffer: 1 << 28, ...options }, (error, stdout, stderr) =>
      resolve({ status: error ? (error.code ?? 1) : 0, stdout, stderr }),
    );
  });
}

async function mise(...args) {
  const { status, stdout, stderr } = await run("mise", args);
  if (status !== 0)
    throw new Error(
      `mise ${args[0]} failed: ${stderr || status}. Without mise, set TLA2TOOLS to tla2tools.jar 1.7.4 and JAVA to Java 11 or later.`,
    );
  return stdout.trim();
}

async function findTlc() {
  let { TLA2TOOLS: jar, JAVA: java = "java" } = process.env;
  if (!jar) {
    await mise("install", JAVA, TLC);
    jar = join(await mise("where", TLC), "tla2tools.jar");
    java = await mise("which", "java", "--tool", JAVA);
  }
  const digest = createHash("sha256").update(readFileSync(jar)).digest("hex");
  if (!TLC.includes(`sha256:${digest}`)) throw new Error(`${jar} is not the pinned tla2tools.jar 1.7.4`);
  return { jar, java };
}

async function each(items, limit, work) {
  const results = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await work(items[i], i);
      }
    }),
  );
  return results;
}

// Model: one TLC run for each case.
const spec = join(here, "WorktreeAudit.tla");
const config = readFileSync(join(here, "WorktreeAudit.cfg"), "utf8");

function configure(values, checked) {
  let text = config.slice(0, config.indexOf("INVARIANTS"));
  for (const [name, value] of Object.entries(values)) {
    const line = new RegExp(`^  ${name} (?:=|<-) .*$`, "m");
    if (!line.test(text)) throw new Error(`WorktreeAudit.cfg does not set ${name}`);
    text = text.replace(line, `  ${name} ${value}`);
  }
  return `${text}INVARIANTS ${checked.join(" ")}\n`;
}

async function model({ jar, java }, { values, checked }, i) {
  const dir = join(scratch, `model-${i}`);
  mkdirSync(dir);
  writeFileSync(join(dir, "WorktreeAudit.tla"), readFileSync(spec));
  writeFileSync(join(dir, "WorktreeAudit.cfg"), configure(values, checked));
  // TLC unpacks its standard modules into the temp folder, so parallel runs must not share one.
  const flags = [
    `-Djava.io.tmpdir=${dir}`,
    "-XX:+UseParallelGC",
    "-cp",
    jar,
    "tlc2.TLC",
    "-workers",
    "2",
    "-lncheck",
    "final",
  ];
  const { status, stdout, stderr } = await run(java, [...flags, "WorktreeAudit.tla"], { cwd: dir });
  if (status === 0) return "holds";
  if (status === 12) return "breaks";
  throw new Error(`TLC stopped with status ${status}\n${stdout}${stderr}`);
}

// Code: the real helper against simulated-server.mjs, with one server step before each of its calls.
const main = join(scratch, "repo");
const tree = join(scratch, "tree");
const active = "the chat is active";
const uses = [
  { rule: inTree, chat: { location: { directory: tree } }, steps: [active, "the chat moves out of the worktree"] },
  {
    rule: message,
    chat: {
      messages: [
        { type: "user", text: `Continue in ${tree}` },
        { type: "user", text: "Thanks" },
      ],
    },
    steps: [active],
  },
  {
    rule: waiting,
    chat: { inbox: [{ type: "user", payload: { text: `Continue in ${tree}` } }] },
    steps: [active, "the waiting prompt is delivered"],
  },
  {
    rule: waiting,
    chat: { inbox: [{ type: "move", payload: { location: { directory: tree } } }] },
    steps: [active, "the queued move into the worktree runs"],
  },
];

function simulate(size, position, chat, step) {
  const ids = ["other-1", "other-2", "other-3"].toSpliced(position, 0, "chat");
  const hourAgo = Date.now() - 3_600_000;
  const sessions = ids.map((id, i) => ({
    id,
    projectID: "project",
    location: { directory: main },
    time: { created: hourAgo, updated: hourAgo - i * 1000 },
    messages: [{ type: "user", text: "Hello" }],
    inbox: [],
    ...(id === "chat" && chat),
  }));
  const simulation = { main, tree, sessionLimit: sizes[size], sessions, step };
  return new Promise((resolve, reject) => {
    const preload = new URL("simulated-server.mjs", import.meta.url).href;
    const child = spawn(process.execPath, ["--import", preload, helper, main, tree], {
      env: { ...process.env, SIMULATION: JSON.stringify(simulation) },
      stdio: ["ignore", "pipe", "pipe", "pipe"],
    });
    const text = ["", "", "", ""];
    for (const fd of [1, 2, 3]) child.stdio[fd].setEncoding("utf8").on("data", (data) => (text[fd] += data));
    child.once("error", reject);
    child.once("close", (status) => {
      if (status !== 0) return reject(new Error(`worktree-sessions.mjs failed in the simulation\n${text[2]}`));
      const calls = JSON.parse(text[3]);
      if (!calls.length)
        return reject(new Error("worktree-sessions.mjs made no `opencode api` call through execFileSync"));
      resolve({ line: text[1].trim(), calls });
    });
  });
}

async function replay(limit) {
  const failures = Object.fromEntries(Object.keys(sizes).map((size) => [size, {}]));
  const jobs = Object.keys(sizes).flatMap((size) =>
    [0, 1, 2, 3].flatMap((position) => [undefined, ...uses].map((use) => ({ size, position, use }))),
  );
  const runs = await each(jobs, limit, async ({ size, position, use }) => {
    const quiet = await simulate(size, position, use?.chat);
    if (!use) {
      if (quiet.line !== "none") throw new Error(`The audit printed "${quiet.line}" for an unused worktree`);
      return [];
    }
    const schedules = use.steps.flatMap((name) => quiet.calls.map((_, before) => ({ name, before })));
    return [{ size, use, position }, ...schedules.map((step) => ({ size, use, position, step }))];
  });
  const all = runs.flat();
  await each(all, limit, async ({ size, use, position, step }) => {
    const { line, calls } = await simulate(size, position, use.chat, step);
    if (line !== "none") return;
    const shortest = failures[size][use.rule];
    if (!shortest || calls.length < shortest.length) failures[size][use.rule] = calls;
  });
  return { failures, count: all.length };
}

let unexpected = 0;
let findings = 0;
function report(label, ok, note) {
  if (!ok) unexpected++;
  console.log(`  ${ok ? "ok        " : "UNEXPECTED"}  ${label}: ${note}`);
}

const limit = Math.max(2, Math.floor(availableParallelism() / 2));
const tlc = await findTlc();
const pageOf = (size) => ({ SessionLimit: `= ${sizes[size]}` });
const cases = [
  ...Object.keys(sizes).flatMap((size) => rules.map((rule) => ({ size, rule, values: pageOf(size), checked: [rule] }))),
  ...Object.keys(sizes).map((size) => ({ size, values: { ...sound, ...pageOf(size) }, checked: rules })),
  ...variants.map(({ name, change, guard }) => ({ name, guard, values: { ...sound, ...change }, checked: [guard] })),
];
const verdicts = await each(cases, limit, (item, i) => model(tlc, item, i));
const { failures, count } = await replay(limit);

console.log("The code as it is now (model, then the real worktree-sessions.mjs):");
for (const [i, { size, rule }] of cases.entries()) {
  if (!rule) continue;
  const expected = known[size]?.[rule] ? "breaks" : "holds";
  const code = failures[size][rule] ? "breaks" : "holds";
  if (known[size]?.[rule]) findings++;
  const note = `model ${verdicts[i]}, code ${code}`;
  const ok = verdicts[i] === expected && code === expected;
  report(`${rule}, ${size}`, ok, known[size]?.[rule] ? `${note} (known: ${known[size]?.[rule]})` : note);
}
console.log("The model can pass, and each broken variant fails:");
for (const [i, { size, rule, name, guard }] of cases.entries()) {
  if (rule) continue;
  if (name) report(name, verdicts[i] === "breaks", `${guard} ${verdicts[i]}`);
  else report(`sound design, ${size}`, verdicts[i] === "holds", `every rule ${verdicts[i]}`);
}
for (const [size, broken] of Object.entries(failures)) {
  for (const [rule, calls] of Object.entries(broken)) {
    console.log(`\nThe real audit breaks ${rule} when ${size}:`);
    for (const call of calls) console.log(`  ${call}`);
    console.log('  The audit prints "none" for the worktree.');
  }
}
console.log(`\nRan the real audit ${count} times.`);
if (unexpected) console.log(`Unexpected results: ${unexpected}. See "Read the result" in SKILL.md.`);
else if (findings) console.log("Only the known findings break.");
else console.log("Every rule holds.");
process.exitCode = unexpected ? 2 : findings ? 1 : 0;
