#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
// Outside pstack/ so Cursor, which copies the whole plugin folder, does not install this tree too.
const OUT = join(ROOT, "harness", "pstack");
// Generate the OpenCode plugin tree instead of Claude Code's.
const TREE = "opencode";
// Point skills and docs at the OpenCode adapter instead of claude-code.md.
const ADAPTER = "docs/harness/opencode.md";
const OVERNIGHT_WAKES = `${ADAPTER}#overnight-wakes`;
const GUIDE = "docs/guide";
// OpenCode V2 loads plugins through package.json exports rather than plugin.json manifests.
const MANIFESTS = [];
const SCRIPT = "scripts/generate-pstack-harness-trees.mjs";
const COMMAND = `node ${SCRIPT}`;
const GITHUB = "https://github.com/cursor/plugins";
const LINK = /\]\(([^)\s]+)\)/g;
// Describe the OpenCode harness tree without Claude Code wording.
const README = `# pstack harness tree

This folder is generated from upstream \`pstack/skills\`, \`pstack/agents\`, \`pstack/${GUIDE}\`, \`pstack/README.md\`, and \`pstack/LICENSE\`, combined with the hand-written OpenCode plugin files in \`${TREE}/\`. Do not edit generated files by hand.

Cursor uses \`pstack/\` directly, and OpenCode installs \`${TREE}/\`. The tree leaves out the rest of \`pstack/\`, such as \`pstack/automations\` and \`pstack/assets\`. A relative link to a pstack file that the tree leaves out points at that file on GitHub \`main\` instead.

After editing the generator or hand-written files, run \`${COMMAND}\` from the repository root and commit the result.
`;

// Hand-written replacements for upstream files, with the SHA-256 of the upstream version each one was ported from.
const OVERRIDES = new Map([
  ["skills/poteto-mode/scripts/worktree-audit.sh", "06be04b38346ded24ce761d373726f98cd9b9737f20ec98214e88b5f08f521b8"],
  [
    "skills/poteto-mode/playbooks/worktree-cleanup.md",
    "2d4d3dcc9e4ddff4770c5f2a254c7915e6bbed968861cfa0c3c45bd04f99b3a5",
  ],
  ["skills/sharpen/SKILL.md", "aac4f8e6a1ffd70e3763314db37d3c2eb0cfea08bc63e98907aca6dae0343031"],
]);

// List every hand-written file in harness/pstack/opencode/ so the generator reads them in place and never rewrites them.
const HAND_WRITTEN = [
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  "src/index.ts",
  "src/agent-files.mjs",
  "src/model-plan.ts",
  "src/permissions.mjs",
  "src/seats.mjs",
  "src/setup.mjs",
  "scripts/check-readiness.mjs",
  "scripts/worktree-sessions.mjs",
  "docs/harness/opencode.md",
  "skills/deslop/SKILL.md",
  "skills/control-cli/SKILL.md",
  "skills/control-ui/SKILL.md",
  "skills/verify-this/SKILL.md",
  "skills/statechart/scripts/strip-types.cjs",
  ...OVERRIDES.keys(),
];
const HAND_WRITTEN_SET = new Set(HAND_WRITTEN);

// Keep only OpenCode-supported skill frontmatter fields and drop Cursor's icon, color, and paths.
const SKILL_FRONTMATTER_KEYS = new Set([
  "name",
  "description",
  "metadata",
  "disable-model-invocation",
  "license",
  "compatibility",
]);

const INSTALL_REPLACEMENTS = [
  {
    path: "skills/setup-pstack/SKILL.md",
    find: "Write `~/.cursor/rules/pstack-models.mdc`, an always-applied rule that sets pstack's model per role.",
    replace:
      "In OpenCode, follow the adapter's setup-pstack section for every setup and migration. Use its bundled `src/setup.mjs` helper for preview and writes. Never hand-edit live config. Arena runners need write access. Interrogate reviewers must write and run reproductions. Keep Arena cross-judges read-only. The Cursor steps below supply defaults only.",
  },
  {
    path: "README.md",
    find: [
      "in claude code:",
      "",
      "```bash",
      "/plugin marketplace add cursor/plugins",
      "/plugin install pstack@cursor-plugins",
      "```",
      "",
      "claude code leaves auto-update off for third-party marketplaces, so pstack stays on the version you installed. to turn it on, run `/plugin`, open the **marketplaces** tab, select `cursor-plugins`, and choose **enable auto-update**. to update once by hand, run `claude plugin update pstack@cursor-plugins`.",
      "",
      "claude code prefixes plugin commands and agents, so `/poteto-mode` is `/pstack:poteto-mode`. the [claude code adapter](./docs/harness/claude-code.md) maps every other cursor name. in claude code, `/pstack:setup-pstack` writes your model choices to `~/.claude/rules/pstack-models.md`, and a step that needs a cursor-only feature, such as bugbot or automations, is skipped with a one-line note.",
      "",
      "claude code installs a generated copy of pstack, including this readme and the guide, from [`harness/pstack/`](https://github.com/cursor/plugins/tree/main/harness/pstack) at the repository root. after you change pstack, run `node scripts/generate-pstack-harness-trees.mjs` from the repository root and commit the result. ci fails while the generated copy is out of date.",
    ].join("\n"),
    replace: [
      "in opencode:",
      "",
      "```bash",
      "opencode plugin add 'github:just-joshn/pstack-opencode-adaptor#main::path:harness/pstack/opencode'",
      "```",
      "",
      "a `#main` entry checks for updates on startup and every 24 hours, then updates and reloads itself.",
      "",
      "in opencode, prefer `/pstack:<id>` for pstack commands. bare aliases are best effort. `/pstack:setup-pstack` configures native agent models and writes the role mapping to `<config>/rules/pstack-models.md`. the [opencode adapter](./docs/harness/opencode.md) explains the mappings and how to handle cursor-only features.",
      "",
      "opencode installs a generated copy of pstack, including this readme and the guide, from [`harness/pstack/opencode/`](https://github.com/just-joshn/pstack-opencode-adaptor/tree/main/harness/pstack/opencode) at the repository root. after you change the generator or hand-written files, run `node scripts/generate-pstack-harness-trees.mjs` from the repository root and commit the result. ci fails while the generated copy is out of date.",
    ].join("\n"),
  },
  {
    path: "docs/guide/01-setup.md",
    find: "In Claude Code, run `/plugin marketplace add cursor/plugins`, then `/plugin install pstack@cursor-plugins`. Claude Code prefixes plugin commands, so each command in this guide takes a `pstack:` prefix there, such as `/pstack:setup-pstack`, which writes its model rule to `~/.claude/rules/pstack-models.md`. The [Claude Code adapter](../harness/claude-code.md) covers the other differences.",
    replace:
      "In OpenCode, run `opencode plugin add 'github:just-joshn/pstack-opencode-adaptor#main::path:harness/pstack/opencode'`. Prefer `/pstack:<id>` for pstack commands. Bare aliases are best effort. Run `/pstack:setup-pstack` to configure native agent models and write the role mapping to `<config>/rules/pstack-models.md`. The [OpenCode adapter](../harness/opencode.md) covers setup and the other differences.",
  },
  {
    path: "skills/poteto-help/SKILL.md",
    find: "pstack is built for Cursor, and it also installs in Claude Code with `/plugin marketplace add cursor/plugins`, then `/plugin install pstack@cursor-plugins`. There, each command takes a `pstack:` prefix, such as `/pstack:poteto-mode`. The [Claude Code adapter](../../docs/harness/claude-code.md) maps the Cursor names, and a step that needs a Cursor-only feature, such as Bugbot or Automations, is skipped with a one-line note.",
    replace:
      "pstack is built for Cursor, and it also installs in OpenCode with `opencode plugin add 'github:just-joshn/pstack-opencode-adaptor#main::path:harness/pstack/opencode'`. There, each command is available as `/pstack:<id>` (and `/<id>` when free), such as `/pstack:poteto-mode`. The [OpenCode adapter](../../docs/harness/opencode.md) maps the Cursor names, and a step that needs a Cursor-only feature, such as Bugbot or Automations webhooks, is skipped with a one-line note.",
  },
];

// Top-level await keeps Node 26 from printing a source frame for a caught view error.
const STATECHART_WORKER = "skills/statechart/scripts/worker.ts";
const STATECHART_LAUNCHER = "skills/statechart/scripts/statechart";
const AUTOMATE_ME = "skills/automate-me/SKILL.md";
const AUTHORING_GUIDE = "docs/guide/09-make-it-yours.md";
const SOURCE_REPLACEMENTS = [
  {
    path: "README.md",
    count: 1,
    find: "works extremely well with cursor's `/loop` command. you can make cursor work for many hours without sacrificing rigor.",
    replace: `uses [OpenCode automation](./${OVERNIGHT_WAKES}) to wake an unattended run until its verification condition passes.`,
  },
  {
    path: "README.md",
    count: 1,
    find: [
      "## not shipped here",
      "",
      "a few things `poteto-mode` references but doesn't bundle:",
      "",
      "- `/deslop` and the `deslop` skill ship in the `cursor-team-kit` plugin.",
      "- `control-cli` (for CLIs and TUIs) and `control-ui` (for browser, Electron, web) ship in `cursor-team-kit` too.",
      "- `/create-skill` is a cursor built-in. cursor also ships a built-in `/autopilot` that watches a pr. inside `poteto-mode`, pr-status requests go to the [babysit playbook](./skills/poteto-mode/playbooks/babysit.md) instead.",
      "",
      "install `cursor-team-kit` alongside pstack if you want the full set.",
    ].join("\n"),
    replace: [
      "## also in this plugin",
      "",
      "in cursor, these skills come from the separate `cursor-team-kit` plugin. the opencode plugin includes them, so you don't need to install anything else:",
      "",
      "- `/pstack:deslop` removes ai-generated slop from a diff.",
      "- `/pstack:control-cli` drives clis and tuis.",
      "- `/pstack:control-ui` drives browser, electron, and web uis.",
      "- `/pstack:verify-this` tests a claim against fresh local evidence.",
      "",
      `to create a skill, use [native skill authoring](./${ADAPTER}#author-a-skill). inside \`poteto-mode\`, pr-status requests go to the [babysit playbook](./skills/poteto-mode/playbooks/babysit.md).`,
    ].join("\n"),
  },
  {
    path: "README.md",
    count: 1,
    find: "a read-only comment reviewer available as",
    replace: "a comment reviewer that deletes comments but never edits code, available as",
  },
  {
    path: "docs/guide/05-build-and-clean.md",
    count: 1,
    find: "a read-only reviewer with a short keep list:",
    replace: "a reviewer that deletes comments but never edits code. It has a short keep list:",
  },
  {
    path: "skills/poteto-mode/playbooks/autonomous-run.md",
    count: 1,
    find: "Pick the wake mechanism using Cursor's `/loop` command (a built-in, not a pstack skill). An event to watch (CI, a merge, a ref advancing) gets a watcher subagent that wakes you on the event, with a long time-based heartbeat as fallback. No event gets a fixed-interval heartbeat sized to when the result is worth re-checking.",
    replace: `Set up [native OpenCode wakes](../../../${OVERNIGHT_WAKES}). Watch CI, a merge, or a ref if there is a signal to watch, and keep a longer heartbeat as fallback. Without an event, use a fixed heartbeat sized to when the result is worth rechecking.`,
  },
  {
    path: "skills/poteto-mode/playbooks/autonomous-run.md",
    count: 1,
    find: "never relax the predicate to declare victory.",
    replace: `never relax the predicate to declare victory. Follow [overnight wake cleanup](../../../${OVERNIGHT_WAKES}) before the final reply.`,
  },
  {
    path: "skills/poteto-mode/playbooks/autopilot-full.md",
    count: 1,
    find: "arm `/loop 1h` to audit until no delegated work is left, because long runs drift and agents stall silently.",
    replace: `arm a [native hourly heartbeat](../../../${OVERNIGHT_WAKES}) to audit until no delegated work is left, because long runs drift and agents stall silently. Stop the heartbeat when the audit ends or the operator calls a hold.`,
  },
  {
    path: "skills/poteto-mode/playbooks/pause-safely.md",
    count: 1,
    find: "Start nothing new, and cancel any nested subagents.",
    replace: `Start nothing new, and cancel any nested subagents. If the run has [OpenCode wakes](../../../${OVERNIGHT_WAKES}), pause them and record their IDs in the resume note.`,
  },
  {
    path: "skills/poteto-mode/playbooks/bug-fix.md",
    count: 1,
    find: "Drive a long or stubborn hunt with Cursor's `/loop` command.",
    replace: `Drive a long or stubborn hunt with [OpenCode wakes](../../../${OVERNIGHT_WAKES}).`,
  },
  {
    path: "skills/poteto-mode/playbooks/shipping.md",
    count: 1,
    find: "under `/loop` until it reports `COMPLETE` at the ceiling.",
    replace: `with [OpenCode wakes](../../../${OVERNIGHT_WAKES}) until it reports \`COMPLETE\` at the ceiling.`,
  },
  {
    path: "skills/poteto-mode/playbooks/visual-parity.md",
    count: 1,
    find: "`/loop` per component until the diff is zero.",
    replace: `Repeat per component until the diff is zero. For an unattended run, use [OpenCode wakes](../../../${OVERNIGHT_WAKES}).`,
  },
  {
    path: "docs/guide/05-build-and-clean.md",
    count: 1,
    find: "`/deslop` ships in the `cursor-team-kit` plugin, not in pstack. If you don't have it, ask for the same outcome in plain words: remove narrating comments, unsupported guards, dead compatibility paths, and unrelated edits.",
    replace: "The OpenCode plugin includes `/deslop`, so you don't need the `cursor-team-kit` plugin.",
  },
  {
    path: "docs/guide/07-overnight.md",
    count: 1,
    find: "an isolated worktree or cloud agent",
    replace: "an isolated worktree",
  },
  {
    path: "docs/guide/07-overnight.md",
    count: 1,
    find: "/loop until done. if you're truly stuck after a few hours, stop and write up why.",
    replace:
      "use OpenCode automation to wake this session until done. if you're truly stuck after a few hours, stop and write up why.",
  },
  {
    path: "docs/guide/07-overnight.md",
    count: 1,
    find: "`/loop` is Cursor's built-in wake mechanism, not a pstack skill. The [Autonomous run playbook](../../skills/poteto-mode/playbooks/autonomous-run.md) uses it to re-check the finish condition on events or a heartbeat.",
    replace: `The [Autonomous run playbook](../../skills/poteto-mode/playbooks/autonomous-run.md) uses [OpenCode automation](../../${OVERNIGHT_WAKES}) to wake this session on a heartbeat or a watched event. Keep the OpenCode service running. The agent stops the wakes when it verifies the finish condition.`,
  },
  {
    path: "docs/guide/07-overnight.md",
    count: 1,
    find: "To stop a run on purpose, tell the agent to pause, or that you're about to go offline or restart Cursor.",
    replace:
      "To pause a run on purpose, tell the agent to pause its wakes and checkpoint the work before you stop the OpenCode service.",
  },
  {
    path: "docs/guide/07-overnight.md",
    count: 1,
    find: "Point an agent at its [`FOR_AGENTS.md`](../../automations/benny/FOR_AGENTS.md) and name the target repository to set it up.",
    replace: `Benny is a separate Cursor-only pack, not a set of slash skills. Its [setup instructions](../../automations/benny/FOR_AGENTS.md) require Cursor's reviewed Automations editor handoff and Slack access. For an overnight run in OpenCode, use [native OpenCode wakes](../../${OVERNIGHT_WAKES}) instead.`,
  },
  {
    path: "docs/guide/07-overnight.md",
    count: 1,
    find: "Give `/loop` a predicate that can pass or fail.",
    replace: "Give the run a predicate that can pass or fail.",
  },
  {
    path: "docs/guide/10-recipes-and-pitfalls.md",
    count: 1,
    find: '"make it better" gives `/loop` nothing to check.',
    replace: '"make it better" gives an overnight run nothing to check.',
  },
  {
    path: "skills/poteto-help/SKILL.md",
    count: 1,
    find: "Not in pstack:\n\n- `/deslop`, `control-cli`, and `control-ui` ship in the `cursor-team-kit` plugin.\n",
    replace: [
      "Also in this plugin, so the user doesn't need `cursor-team-kit`:",
      "",
      "- `/pstack:deslop`, `/pstack:control-cli`, `/pstack:control-ui`, and `/pstack:verify-this`.",
      "",
      "Not in pstack:",
      "",
      "",
    ].join("\n"),
  },
  {
    path: "skills/poteto-help/SKILL.md",
    count: 1,
    find: "`/loop` needs a check that can pass or fail, not a duration.",
    replace: "OpenCode wakes need a check that can pass or fail, not a duration.",
  },
  {
    path: "skills/poteto-help/SKILL.md",
    count: 1,
    find: "`/loop` and `/create-skill` are Cursor built-ins.",
    replace: `Use [OpenCode wakes](../../${OVERNIGHT_WAKES}) for unattended runs and [native skill authoring](../../${ADAPTER}#author-a-skill) to create or revise skills.`,
  },
  {
    path: "skills/poteto-help/references/prompting.md",
    count: 1,
    find: "give `/loop` that predicate.",
    replace: "include that predicate in the OpenCode wake brief.",
  },
  {
    path: "skills/poteto-help/references/recipes.md",
    count: 1,
    find: "/loop until done. if you're truly stuck after a few hours, stop and write up why.",
    replace:
      "use OpenCode automation to wake this session until done. if you're truly stuck after a few hours, stop and write up why.",
  },
  {
    path: STATECHART_WORKER,
    count: 1,
    find: "const [mode, stage, ...rest] = process.argv.slice(2);\n",
    replace: [
      "const [mode, stage, ...rest] = process.argv.slice(2);",
      "",
      "async function importView(file: string) {",
      "  const url = pathToFileURL(path.resolve(file)).href;",
      "  await import(`data:text/javascript,${encodeURIComponent(`await 0;\\nimport ${JSON.stringify(url)};\\n`)}`);",
      "  return import(url);",
      "}",
      "",
    ].join("\n"),
  },
  {
    path: STATECHART_WORKER,
    count: 2,
    find: "await import(pathToFileURL(path.resolve(viewFile)).href)",
    replace: "await importView(viewFile)",
  },
  {
    path: "skills/statechart/scripts/test/cli.test.ts",
    count: 1,
    find: "path.relative(second, launcher)",
    replace: "path.relative(fs.realpathSync(second), launcher)",
  },
  {
    path: STATECHART_LAUNCHER,
    count: 1,
    find: 'entry=$(dirname "$self")/statechart.ts\n',
    replace: [
      'entry=$(dirname "$self")/statechart.ts',
      "# --require reads a relative path such as scripts/strip-types.cjs as a package name.",
      'strip=$(CDPATH= cd -- "$(dirname "$self")" && pwd)/strip-types.cjs',
      "",
    ].join("\n"),
  },
  {
    path: STATECHART_LAUNCHER,
    count: 1,
    find: "exec node --disable-warning=ExperimentalWarning",
    replace: 'exec node --disable-warning=ExperimentalWarning --require "$strip"',
  },
  {
    path: STATECHART_LAUNCHER,
    count: 1,
    find: [
      "-ge 2000000 ]; then",
      '  exec deno run --quiet --no-prompt --allow-read --allow-write --allow-run --allow-env "$entry" "$@"',
      "fi",
      'echo "statechart needs Node 22.18 to 22.x, Node 23.6 or later, Bun 1.1.5 or later, or Deno 2.0 or later."',
    ].join("\n"),
    replace: [
      "-ge 2009000 ]; then",
      '  exec deno run --quiet --no-prompt --allow-read --allow-write --allow-run --allow-env --require "$strip" "$entry" "$@"',
      "fi",
      'echo "statechart needs Node 22.18 to 22.x, Node 23.6 or later, Bun 1.1.5 or later, or Deno 2.9 or later."',
    ].join("\n"),
  },
  {
    path: "skills/statechart/scripts/statechart.ts",
    count: 1,
    find: '          "--allow-env",\n',
    replace: [
      '          "--allow-env",',
      '          "--require",',
      '          path.join(import.meta.dirname, "strip-types.cjs"),',
      "",
    ].join("\n"),
  },
  {
    path: "skills/statechart/SKILL.md",
    count: 1,
    find: "Deno 2.0 or later. On native Windows, run `node --disable-warning=ExperimentalWarning <skill dir>/scripts/statechart.ts`",
    replace:
      "Deno 2.9 or later. On native Windows, run `node --disable-warning=ExperimentalWarning --require <skill dir>/scripts/strip-types.cjs <skill dir>/scripts/statechart.ts`",
  },
  {
    // Hold the command in its first write. Upstream races to signal it before it finishes, and loses on a busy machine.
    path: "skills/statechart/scripts/test/cli.test.ts",
    count: 1,
    find: `      signalWhile(signal, () => ({
        dir: gridCase(150),
        reached: (parent) => {
          for (const f of fs.readdirSync(parent, { recursive: true, encoding: "utf8" }))
            if (
              path.basename(f) === "chart.mmd" &&
              fs.statSync(path.join(parent, f), { throwIfNoEntry: false })?.size
            )
              return true;
          return false;
        },
      })),
`,
    replace: `      signalWhile(signal, (fakes) => {
        const writing = path.join(fakes, "writing");
        const dir = gridCase(2);
        fs.writeFileSync(
          path.join(dir, "view.mjs"),
          \`import fs from "node:fs";\\n\` +
            \`const { writeSync } = fs;\\n\` +
            \`fs.writeSync = (...args) => {\\n\` +
            \`  const written = writeSync(...args);\\n\` +
            \`  fs.closeSync(fs.openSync(\${JSON.stringify(writing)}, "w"));\\n\` +
            \`  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30_000);\\n\` +
            \`  return written;\\n\` +
            \`};\\n\`,
        );
        return { dir, reached: () => fs.existsSync(writing) };
      }),
`,
  },
  {
    path: "skills/statechart/scripts/test/cli.test.ts",
    count: 1,
    find: "or Deno 2.0 or later.",
    replace: "or Deno 2.9 or later.",
  },
  {
    path: "skills/poteto-mode/playbooks/authoring-a-skill.md",
    count: 1,
    find: "Use the **create-skill** skill (Cursor's built-in for authoring SKILL.md files).",
    replace: `Follow [Author a skill](../../../${ADAPTER}#author-a-skill) to create or revise the native OpenCode skill.`,
  },
  {
    path: "skills/poteto-mode/playbooks/authoring-a-skill.md",
    count: 1,
    find: "referenced files exist, cross-skill links resolve.",
    replace: "referenced files exist, and cross-skill links resolve. Verify discovery in the OpenCode skill catalog.",
  },
  {
    path: AUTOMATE_ME,
    count: 1,
    find: "via create-skill + unslop",
    replace: "with native OpenCode authoring and unslop",
  },
  {
    path: AUTOMATE_ME,
    count: 1,
    find: "This skill orchestrates three others: an inline mining pass (see step 1), Cursor's built-in `create-skill` (authoring), and the **unslop** skill (prose discipline). It sequences them. It doesn't replace them.",
    replace: "Mine the user's history, draft or revise a native OpenCode skill, then apply the **unslop** skill.",
  },
  {
    path: AUTOMATE_ME,
    count: 2,
    find: "~/.cursor/skills/",
    replace: "~/.config/opencode/skills/",
  },
  {
    path: AUTOMATE_ME,
    count: 4,
    find: "`.cursor/skills/",
    replace: "`.opencode/skills/",
  },
  {
    path: AUTOMATE_ME,
    count: 1,
    find: "Use Cursor's built-in `create-skill` skill to author the skill. Placement:",
    replace: `Follow [Author a skill](../../${ADAPTER}#author-a-skill) to create or revise the skill and verify discovery. Placement:`,
  },
  {
    path: AUTOMATE_ME,
    count: 1,
    find: "trigger on their name + `/<handle>-mode` +",
    replace: "trigger on their name + `@<handle>-mode` +",
  },
  {
    path: AUTOMATE_ME,
    count: 1,
    find: "follow `create-skill`'s YAML rules. Keep `description`",
    replace: "keep `description`",
  },
  {
    path: AUTOMATE_ME,
    count: 1,
    find: "Opt out only if the user explicitly wants their mode to apply on every turn.",
    replace: "Remove it only if the user wants OpenCode to advertise the mode to the model.",
  },
  {
    path: AUTOMATE_ME,
    count: 1,
    find: "Apply the **unslop** skill and `create-skill`'s writing guidelines to every line.",
    replace:
      "Apply the **unslop** skill to every line. Keep only instructions that change what the agent does. Verify discovery again after the final edits.",
  },
  {
    path: AUTOMATE_ME,
    count: 1,
    find: "A `create-skill`-style test/iterate benchmark loop isn't useful here.",
    replace: "Skip the structural benchmark loop.",
  },
  {
    path: AUTOMATE_ME,
    count: 1,
    find: "`create-skill` alone, no mining required.",
    replace:
      "use the [Authoring a skill playbook](../poteto-mode/playbooks/authoring-a-skill.md) without mining history.",
  },
  {
    path: AUTHORING_GUIDE,
    count: 1,
    find: "It drafts `.cursor/skills/<your-name>-mode/SKILL.md` through Cursor's built-in `create-skill` flow, runs the draft through [`/unslop`](../../skills/unslop/SKILL.md), and opens a PR from a worktree so you review it like any other change.",
    replace:
      "It drafts `.opencode/skills/<your-name>-mode/SKILL.md` and checks discovery in the OpenCode skill catalog. It runs the draft through [`/unslop`](../../skills/unslop/SKILL.md) and opens a PR from a worktree so you can review it.",
  },
  {
    path: AUTHORING_GUIDE,
    count: 1,
    find: "which routes through Cursor's built-in `create-skill`, validates the frontmatter and links, and ships the result through the Opening a PR playbook.",
    replace:
      "which [creates or revises a native OpenCode skill](../harness/opencode.md#author-a-skill). The playbook validates the frontmatter and links, checks the live skill catalog, and ships the result through the Opening a PR playbook.",
  },
  {
    path: "skills/poteto-help/SKILL.md",
    count: 1,
    find: "runs the authoring playbook. The eval playbook tests a skill change blind.",
    replace:
      "runs the [authoring playbook](../poteto-mode/playbooks/authoring-a-skill.md). It creates or revises a native OpenCode skill, checks discovery, and keeps the usual validation and PR steps. Load the resulting skill with `@<skill-id>`. The eval playbook tests a skill change blind.",
  },
];

const TERMS = [
  { key: "`Task`", re: /`Task`|\bTask (tool|subagent|call)/ },
  { key: "`AskQuestion`", re: /AskQuestion/ },
  { key: "todolist", re: /\btodo ?list\b/i },
  { key: "generalPurpose", re: /generalPurpose/ },
  { key: "poteto-agent", re: /poteto-agent/ },
  { key: "comment-sicko", re: /comment-sicko/ },
  { key: "`readonly: true`", re: /readonly: (true|false)|readonly\/Ask/ },
  { key: '`environment: "cloud"`', re: /environment: "(cloud|local)"/ },
  { key: "cloud_base_branch", re: /cloud_base_branch/ },
  { key: "`run_in_background: true`", re: /run_in_background/ },
  { key: "`resume`", re: /`resume`/ },
  { key: "`file_attachments`", re: /file_attachments/ },
  { key: "claude-", re: /\bclaude-[a-z]+-\d/ },
  { key: "grok-", re: /\bgrok-\d/ },
  { key: "gpt-", re: /\bgpt-\d/ },
  { key: "inherit-parent", re: /inherit-parent/ },
  { key: "pstack-models.mdc", re: /pstack-models\.mdc/ },
  { key: ".cursor/skills/", re: /\.cursor\/skills/ },
  { key: "~/.cursor/plugins/", re: /\.cursor\/plugins|\.cursor-plugin/ },
  { key: ".cursor/rules/", re: /\.cursor\/rules|always-applied rule/ },
  { key: "agent-transcripts", re: /agent-transcripts|\.cursor\/projects/ },
  {
    key: "Cursor-only features",
    re: /Bugbot|Cursor [Aa]utomation|cursor\.(sh|com)\/automations|[Cc]loud [Aa]gent|built-in PR tool/,
  },
  // Add the OpenCode adapter line to skills that reference bundled cursor-team-kit skills.
  { key: "cursor-team-kit", re: /cursor-team-kit/ },
];
const ROUTE_KEY = "Run another pstack skill";
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    if (name === ".DS_Store" || name === "node_modules") return [];
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

function file(path) {
  return { bytes: readFileSync(path), executable: (statSync(path).mode & 0o111) !== 0 };
}

// Parse YAML frontmatter into top-level key blocks so fields can be filtered without external dependencies.
function splitFrontmatter(text) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---(\r?\n[\s\S]*)$/);
  if (!match) return null;
  const blocks = [];
  for (const line of match[1].split(/\r?\n/)) {
    const keyMatch = line.match(/^([A-Za-z0-9_-]+):/);
    if (keyMatch) {
      blocks.push({ key: keyMatch[1], lines: [line] });
    } else if (blocks.length > 0) {
      blocks[blocks.length - 1].lines.push(line);
    }
  }
  return { blocks, rest: match[2] };
}

// Filter skill frontmatter to OpenCode-supported keys.
function filterSkillFrontmatter(text) {
  const parsed = splitFrontmatter(text);
  if (!parsed) return text;
  const kept = parsed.blocks.filter(({ key }) => SKILL_FRONTMATTER_KEYS.has(key));
  return `---\n${kept.flatMap(({ lines }) => lines).join("\n")}\n---${parsed.rest}`;
}

// Rewrite agent frontmatter to keep name and description, set mode: subagent, and drop Cursor-only fields.
function rewriteAgentFrontmatter(text) {
  const parsed = splitFrontmatter(text);
  if (!parsed) return text;
  const kept = parsed.blocks.filter(({ key }) => key === "name" || key === "description");
  kept.push({ key: "mode", lines: ["mode: subagent"] });
  return `---\n${kept.flatMap(({ lines }) => lines).join("\n")}\n---${parsed.rest}`;
}

// Download upstream /pstack/ from cursor/plugins main into a temporary sparse checkout without storing upstream in this repo.
const TMP = mkdtempSync(join(tmpdir(), "pstack-upstream-"));
process.once("exit", () => rmSync(TMP, { recursive: true, force: true }));

execFileSync("git", ["-C", TMP, "init", "-q"]);
execFileSync("git", ["-C", TMP, "remote", "add", "origin", `${GITHUB}.git`]);
execFileSync("git", ["-C", TMP, "sparse-checkout", "init", "--cone"]);
execFileSync("git", ["-C", TMP, "sparse-checkout", "set", "pstack"]);
execFileSync("git", ["-C", TMP, "fetch", "-q", "--depth=1", "--filter=blob:none", "origin", "main"]);
execFileSync("git", ["-C", TMP, "checkout", "-q", "FETCH_HEAD"]);

const PSTACK = join(TMP, "pstack");
const SKILLS = join(PSTACK, "skills");
const TREE_DIR = join(OUT, TREE);

for (const rel of HAND_WRITTEN) {
  const override = OVERRIDES.has(rel);
  const upstream = existsSync(join(PSTACK, rel));
  if (override && !upstream) {
    console.log(`FAIL upstream pstack/${rel} is gone; remove its OpenCode override`);
    process.exit(1);
  }
  if (override) {
    const hash = createHash("sha256")
      .update(readFileSync(join(PSTACK, rel)))
      .digest("hex");
    if (hash !== OVERRIDES.get(rel)) {
      console.log(
        `FAIL upstream pstack/${rel} changed. Port the change to harness/pstack/${TREE}/${rel}, then set its hash in OVERRIDES to ${hash}`,
      );
      process.exit(1);
    }
  }
  if (!override && upstream) {
    console.log(`FAIL upstream pstack/${rel} conflicts with hand-written file`);
    process.exit(1);
  }
  if (!existsSync(join(TREE_DIR, rel))) {
    console.log(`FAIL missing hand-written file harness/pstack/${TREE}/${rel}`);
    process.exit(1);
  }
}

for (const rel of [ADAPTER, ...OVERRIDES.keys()]) {
  mkdirSync(dirname(join(PSTACK, rel)), { recursive: true });
  copyFileSync(join(TREE_DIR, rel), join(PSTACK, rel));
}

const skills = readdirSync(SKILLS).filter((name) => existsSync(join(SKILLS, name, "SKILL.md")));

function classify(skill) {
  const dir = join(SKILLS, skill);
  const others = skills.filter((name) => name !== skill).join("|");
  const route = new RegExp(`the \\*\\*(?<bold>${others})\\*\\* skill|\`/(?<command>${others})\``, "g");
  const linksToSkill = (line, name) => line.includes(`(../${name}/`);
  const namesBareSkill = (line) =>
    [...line.matchAll(route)].some(({ groups }) => !linksToSkill(line, groups.bold ?? groups.command));
  const usesCursorNames = new Set();
  for (const path of walk(dir).filter((path) => path.endsWith(".md"))) {
    const text = readFileSync(path, "utf8");
    for (const term of TERMS) if (term.re.test(text)) usesCursorNames.add(term.key);
    if (text.split("\n").some(namesBareSkill)) usesCursorNames.add(ROUTE_KEY);
  }
  const text = readFileSync(join(dir, "SKILL.md"), "utf8");
  const wrap = usesCursorNames.size > 0 && /^# /m.test(text);
  return { usesCursorNames, wrap };
}

const classes = new Map(skills.map((skill) => [skill, classify(skill)]));
const problems = [];
const users = new Map();
for (const [skill, { usesCursorNames, wrap }] of classes) {
  if (usesCursorNames.size > 0 && !wrap) problems.push(`skills/${skill}/SKILL.md uses Cursor names but has no H1`);
  for (const key of usesCursorNames) users.set(key, [...(users.get(key) ?? []), skill]);
  // OpenCode derives the skill ID from its folder name, so frontmatter `name` must match the folder name and kebab-case pattern.
  const frontmatter = readFileSync(join(SKILLS, skill, "SKILL.md"), "utf8").match(/^---\n([\s\S]*?)\n---/)?.[1] ?? "";
  const name = frontmatter
    .match(/^name:(.*)$/m)?.[1]
    .trim()
    .replace(/^(["'])(.*)\1$/, "$2");
  if (name !== skill)
    problems.push(`skills/${skill}/SKILL.md has name ${JSON.stringify(name ?? "")}, not its folder name ${skill}`);
  if (!SKILL_NAME.test(skill) || skill.length > 64)
    problems.push(`skills/${skill} is not lowercase words joined by hyphens, at most 64 characters`);
}
const adapter = readFileSync(join(PSTACK, ADAPTER), "utf8");
for (const [key, using] of users) {
  if (!adapter.includes(key)) problems.push(`OpenCode adapter has no row for ${key}, used by ${using.join(", ")}`);
}
for (const problem of problems) console.log(`FAIL ${problem}`);
if (problems.length > 0) process.exit(1);

// The pstack-relative path that a relative link in `from` points at, if that path exists.
function resolve(from, href) {
  const target = href.replace(/[#?].*/, "");
  if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target)) return undefined;
  const path = posix.join(posix.dirname(from), target).replace(/\/$/, "");
  return existsSync(join(PSTACK, path)) ? path : undefined;
}

function has(files, path) {
  return files.has(path) || [...files.keys()].some((key) => key.startsWith(`${path}/`));
}

function render() {
  // Skills read the adapter, the guide, and the README at runtime, so OpenCode never fetches them.
  const copies = [
    ...walk(SKILLS),
    ...walk(join(PSTACK, "agents")),
    ...walk(join(PSTACK, GUIDE)),
    join(PSTACK, ADAPTER),
    join(PSTACK, "README.md"),
  ];
  const files = new Map(copies.map((path) => [relative(PSTACK, path), file(path)]));
  // Include hand-written files from harness/pstack/opencode/ in place without rewriting them.
  for (const rel of HAND_WRITTEN) {
    if (!files.has(rel)) files.set(rel, file(join(TREE_DIR, rel)));
  }
  // Point skills that use Cursor names or cursor-team-kit at the OpenCode adapter.
  const line =
    `In OpenCode, read [the OpenCode adapter](../../${ADAPTER}) once per session before you follow this skill. ` +
    "It maps the Cursor names in pstack skills to OpenCode.";
  for (const [skill, { wrap }] of classes) {
    const path = `skills/${skill}/SKILL.md`;
    let text = filterSkillFrontmatter(files.get(path).bytes.toString("utf8"));
    if (wrap) text = text.replace(/^(# .*)\n+/m, `$1\n\n${line}\n\n`);
    files.get(path).bytes = Buffer.from(text);
  }
  // Rewrite agent frontmatter for OpenCode subagents.
  for (const [path, entry] of files) {
    if (!path.startsWith("agents/") || !path.endsWith(".md")) continue;
    entry.bytes = Buffer.from(rewriteAgentFrontmatter(entry.bytes.toString("utf8")));
  }
  for (const { path, find, replace } of INSTALL_REPLACEMENTS) {
    const entry = files.get(path);
    const text = entry?.bytes.toString("utf8") ?? "";
    if (!text.includes(find)) {
      console.log(`FAIL expected install passage not found in ${path}`);
      process.exit(1);
    }
    entry.bytes = Buffer.from(text.replace(find, replace));
  }
  for (const { path, count, find, replace } of SOURCE_REPLACEMENTS) {
    const entry = files.get(path);
    const text = entry?.bytes.toString("utf8") ?? "";
    if (text.split(find).length - 1 !== count) {
      console.log(`FAIL expected ${count} upstream source passage(s) in ${path}: ${JSON.stringify(find)}`);
      process.exit(1);
    }
    entry.bytes = Buffer.from(text.replaceAll(find, () => replace));
  }
  files.set("LICENSE", file(join(PSTACK, "LICENSE")));
  for (const manifest of MANIFESTS) files.set(manifest, file(join(PSTACK, "plugin.json")));
  for (const [path, entry] of files) {
    if (!path.endsWith(".md")) continue;
    const before = entry.bytes;
    const text = before.toString("utf8").replace(LINK, (link, href) => {
      const target = resolve(path, href);
      if (!target || target.split("/")[0] === ".." || has(files, target)) return link;
      const kind = statSync(join(PSTACK, target)).isDirectory() ? "tree" : "blob";
      return `](${GITHUB}/${kind}/main/pstack/${target}${href.slice(href.search(/[#?]|$/))})`;
    });
    const after = Buffer.from(text);
    // Fail if link rewriting or any transform would alter a hand-written file.
    if (HAND_WRITTEN_SET.has(path) && !after.equals(before)) {
      console.log(`FAIL generator would modify hand-written file harness/pstack/${TREE}/${path}`);
      process.exit(1);
    }
    entry.bytes = after;
  }
  // Verify no hand-written file differs from its on-disk content.
  for (const rel of HAND_WRITTEN) {
    const disk = file(join(TREE_DIR, rel));
    const gen = files.get(rel);
    if (!gen || !gen.bytes.equals(disk.bytes) || gen.executable !== disk.executable) {
      console.log(`FAIL generator would modify hand-written file harness/pstack/${TREE}/${rel}`);
      process.exit(1);
    }
  }
  return files;
}

// OpenCode installs only the tree, so a relative link that works from pstack/ has to work inside the tree too.
// Links to pstack files that the tree leaves out already point at GitHub, so a failure here is a link that leaves pstack/.
const files = render();
const rendered = new Map([["README.md", { bytes: Buffer.from(README), executable: false }]]);
const dangling = [];
for (const [path, entry] of files) {
  rendered.set(`${TREE}/${path}`, entry);
  if (!path.endsWith(".md")) continue;
  for (const [, href] of entry.bytes.toString("utf8").matchAll(LINK)) {
    const target = resolve(path, href);
    if (target && !has(files, target))
      dangling.push(`harness/pstack/${TREE}/${path} links to ${href}, which is not in the tree`);
  }
}
for (const link of dangling) console.log(`FAIL ${link}`);
if (dangling.length > 0) process.exit(1);

const onDisk = new Map(existsSync(OUT) ? walk(OUT).map((path) => [relative(OUT, path), file(path)]) : []);
const extra = [...onDisk.keys()].filter((path) => !rendered.has(path));
if (extra.length > 0) {
  const flags = ["--porcelain", "-z", "--no-renames", "--untracked-files=all", "--ignored"];
  const unsaved = execFileSync("git", ["--literal-pathspecs", "-C", OUT, "status", ...flags, "--", ...extra], {
    encoding: "utf8",
  });
  const lines = unsaved.split("\0").filter(Boolean);
  const paths = new Set(lines.map((line) => line.slice(3)));
  for (const path of paths)
    console.log(`FAIL ${path} has unsaved work and is not in HAND_WRITTEN. List it in ${SCRIPT}, or delete it.`);
  if (paths.size > 0) process.exit(1);
}

if (process.argv.includes("--check")) {
  /** @type {Set<string>} */
  const paths = new Set([...rendered.keys(), ...onDisk.keys()]);
  const drifted = [...paths].sort().filter((path) => {
    const [want, have] = [rendered.get(path), onDisk.get(path)];
    return !want || !have || !want.bytes.equals(have.bytes) || want.executable !== have.executable;
  });
  for (const path of drifted.slice(0, 20)) console.log(`harness/pstack/${path}`);
  if (drifted.length > 0) {
    console.log(
      `harness/pstack differs from what ${SCRIPT} generates from live upstream.
If you edited a file above, \`${COMMAND}\` would discard the edit. Make it in SOURCE_REPLACEMENTS, or list a new file in HAND_WRITTEN.
If you did not, upstream changed. Run \`${COMMAND}\` and commit the result.`,
    );
    process.exit(1);
  }
  console.log("harness/pstack is up to date.");
} else {
  // Preserve hand-written files in place: delete only stale generated files and skip rewriting hand-written files.
  const handWrittenRendered = new Set(HAND_WRITTEN.map((rel) => `${TREE}/${rel}`));
  for (const rel of onDisk.keys()) if (!rendered.has(rel)) rmSync(join(OUT, rel), { force: true });
  for (const [path, { bytes, executable }] of rendered) {
    if (handWrittenRendered.has(path)) continue;
    mkdirSync(dirname(join(OUT, path)), { recursive: true });
    writeFileSync(join(OUT, path), bytes);
    chmodSync(join(OUT, path), executable ? 0o755 : 0o644);
  }
  const wrapped = [...classes.values()].filter(({ wrap }) => wrap).length;
  console.log(`${skills.length} skills, ${wrapped} SKILL.md files with the adapter line`);
}
