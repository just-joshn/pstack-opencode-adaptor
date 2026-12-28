# pstack for OpenCode

This repository packages [Lauren Tan's pstack](https://github.com/cursor/plugins/tree/main/pstack) as a native OpenCode V2 plugin under [`harness/pstack/opencode/`](harness/pstack/opencode/).

## Install

Requires the latest OpenCode V2 release.

```sh
opencode plugin add 'github:just-joshn/pstack-opencode-adaptor#main::path:harness/pstack/opencode'
```

A `#main` entry checks for updates on startup and every 24 hours, installs newer versions automatically, and reloads the plugin.

### Check that pstack is ready

The first request for a directory starts plugin activation. Before that request, `opencode plugin list` can print `No plugins found` and `opencode plugin check` can print `No package plugins found` immediately after installation or restart. [OpenCode tracks this behavior upstream](https://github.com/anomalyco/opencode/issues/54654).

Run the readiness check in the directory you plan to use:

```sh
node harness/pstack/opencode/scripts/check-readiness.mjs --directory "$PWD"
```

The example uses the repository path. The installed package also includes `scripts/check-readiness.mjs`. Use `--server <url>` for a private server or `--timeout <ms>` to change the 30-second deadline. The model catalog can still be loading after a restart, so the check waits until the deadline before it reports an unavailable model.

- `0`: pstack is active, the check found no independent reviewers in the config documents or Markdown agent directories, and every model set on a `pstack/` agent is available. Other plugins can still have errors.
- `1`: a reviewer needs repair, an agent file could not be verified, a `pstack/` agent uses an unavailable model or variant, or the plugin is missing, failed, duplicated or timed out.
- `2`: the CLI failed or returned an unexpected response.

To inspect the plugin status directly, run `opencode api plugin.list --param "location[directory]=$PWD"`. A failed entry includes an `error` field.

### Upgrade or disable safely

**Before trusting a reviewer from an older setup, rerun `/pstack:setup-pstack`.** A native `agents["pstack/readonly/..."]` entry with just a model can still write when the plugin is disabled or fails to load. Updating the plugin alone cannot remove those independent agents. Check global and project configuration, including native agent files.

Setup stores reviewers in the plugin's `options.readonlyAgents`. Without pstack those seats disappear. Setup plans require [native V2 agent and permission fields](https://opencode.ai/docs/agents/). If setup names an unsupported reviewer definition, put its settings under native `agents` before running repair.

To move just the native reviewer entries in a config that declares the plugin, run this from the repository with the exact installed package string and actual config filename:

```sh
node harness/pstack/opencode/src/setup.mjs "$(opencode debug paths config)/opencode.jsonc" \
  'github:just-joshn/pstack-opencode-adaptor#main::path:harness/pstack/opencode' --repair
```

Run the readiness check after repair on the same filesystem as the server. It checks the directories reported by OpenCode. If a Markdown agent defines `pstack/readonly` or one of its seats, rename the agent ID or move the file out of discovery. Check both its path and its frontmatter `name`. Repair leaves Markdown files untouched. Run readiness again before delegating or disabling pstack.

The check reads YAML and JSON frontmatter. It stops if it cannot verify a file, even when OpenCode ignores that file. If the check reports `could not verify`, fix the named file or move it out of agent discovery. The check never evaluates JavaScript frontmatter.

To disable the plugin, append `"-pstack"` to `plugins` in `opencode.json(c)`. A later `"pstack"` or `"*"` enables it again. Independently configured writers remain available.

## Use pstack

1. Run `/pstack:setup-pstack` with Node 22.18 or later to choose models and reasoning effort. Setup keeps the ordered role mapping in `<config>/rules/pstack-models.md`. Arena runners need write access. Interrogate reviewers must write and run reproductions. Use separate read-only seats for Arena cross-judges.
2. Start a task with `/pstack:poteto-mode <task>` or `@poteto-mode <task>`.
3. Run `/pstack:poteto-help` for guidance on workflows and setup.

Prefer `/pstack:<id>` for bundled commands. Bare aliases are best effort and can be disabled with the `bareAliases` plugin option. Use `@<id>` to select the effective skill for that ID. pstack provides `pstack/poteto-agent`, `pstack/comment-sicko`, `pstack/readonly`, and `pstack/bootstrap`.

See the [pstack guide](harness/pstack/opencode/docs/guide/README.md) and the [OpenCode adapter](harness/pstack/opencode/docs/harness/opencode.md) for workflow details and Cursor-to-OpenCode mappings.

## Regenerate and verify

Use Node.js 22.18 or later. Run `npm run generate` to update the bundled files from `cursor/plugins` `main`. Run `npm run generate:check` to check for drift. Both commands work before you install dependencies.

Install the repository tools and the plugin dependencies, then run the checks:

```sh
npm ci
npm ci --prefix harness/pstack/opencode
npm run check
npm exec --yes --package=@opencode/cli@latest -- npm run test:adapter
npm run test:helpers
npm run test:skills
npm run test:watch-pr
```

The adapter suite starts an isolated server with a loopback model provider. Run it with the latest OpenCode V2 release as shown above. `npm run test:helpers` requires Git, Bash and `jq`. `npm run test:watch-pr` requires Bun.

`npm run test:skills` skips the tests that need TLC or Lean. To run them, set `TLA2TOOLS` to the path of `tla2tools.jar` 1.7.4 and `LEAN_SYSROOT` to a Lean 4.34.1 toolchain. TLC also needs Java 11 or later. CI sets both and fails if a skill test is skipped.

`npm run verify` installs the plugin into an isolated OpenCode and drives it through the TUI and CLI with a scripted model. It also requires `opencode` and `tmux`. Run `node scripts/verify.mjs` to see the commands for exploring by hand.

To check Sharpen against a live model, run `PSTACK_SHARPEN_MODEL='provider/model#variant' node --test scripts/test-sharpen.mjs` with a model you have configured. This optional test uses your OpenCode data directory for authentication and session history. It sends two prompts about a temporary cart module and may incur provider charges.

`npm run check` checks formatting with Oxfmt, runs type-aware linting with Oxlint, and type-checks the plugin with TypeScript. Run `npm run format` to apply formatting. The checks cover repository-owned code and skip the bundled upstream skills. The [Oxc editor integrations](https://oxc.rs/docs/guide/usage/linter/editors.html) read the same configuration from the repository root.
