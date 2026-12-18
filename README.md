# pstack for OpenCode

This repository packages [Lauren Tan's pstack](https://github.com/cursor/plugins/tree/main/pstack) as a native OpenCode V2 plugin under [`harness/pstack/opencode/`](harness/pstack/opencode/).

## Install

Requires OpenCode 2.5.1 or compatible V2 release.

```sh
opencode plugin add 'github:just-joshn/pstack-opencode-adaptor#main::path:harness/pstack/opencode'
```

A `#main` entry checks for updates on startup and every 24 hours, installs newer versions automatically, and reloads the plugin.

### Check that pstack is ready

OpenCode loads plugins separately for each project directory, and only after the first request for that directory. Until then, `opencode plugin list` prints `No plugins found` and `opencode plugin check` prints `No package plugins found`, even when pstack is installed. This also happens after a restart. Don't take an empty list as proof that the install failed.

Instead, ask about the directory you will work in, and repeat the request until `data` is no longer empty:

```sh
opencode api plugin.list --param "location[directory]=$PWD"
```

pstack is ready when the list has a `pstack` entry with `"status":"active"`. A `"failed"` entry means the plugin did not load. Its `error` says why, for example `Duplicate plugin ID: pstack` when two `plugins` entries point to pstack.

From a checkout of this repository, `node scripts/check-readiness.mjs` runs that check for you. It waits up to 30 seconds and exits with 0 when pstack is active, 1 when pstack is missing, failed, duplicated or not loaded in time, and 2 when OpenCode can't be run or answers with something unexpected. Options: `--directory <dir>` (default: the current directory), `--server <url>`, `--timeout <ms>`, and `--id <plugin-id>`. Set `OPENCODE_BIN` to use a different `opencode` binary.

The plugin ID is `pstack`. To disable it by ID, add `"-pstack"` to `plugins` in `opencode.json(c)`.

## Use pstack

1. Run `/pstack:setup-pstack` to choose models and reasoning effort for each role. It records models on native OpenCode agents and keeps the ordered role mapping in `<config>/rules/pstack-models.md`.
2. Start a task with `/pstack:poteto-mode <task>` or `@poteto-mode <task>`.
3. Run `/pstack:poteto-help` for guidance on workflows and setup.

If your pstack model rule still lists model references, rerun setup to move those choices to native agent settings.

Prefer `/pstack:<id>` for bundled commands. Bare aliases are best effort and can be disabled with the `bareAliases` plugin option. Use `@<id>` to select the effective skill for that ID. pstack provides `pstack/poteto-agent`, `pstack/comment-sicko`, `pstack/readonly`, and `pstack/bootstrap`.

See the [pstack guide](harness/pstack/opencode/docs/guide/README.md) and the [OpenCode adapter](harness/pstack/opencode/docs/harness/opencode.md) for workflow details and Cursor-to-OpenCode mappings.

## Regenerate and verify

Use Node.js 22.18 or later. Run `npm run generate` to update the bundled files from `cursor/plugins` `main`. Run `npm run generate:check` to check for drift. Both commands work before you install dependencies.

Install the repository tools and the plugin dependencies, then run the checks:

```sh
npm ci
npm ci --prefix harness/pstack/opencode
npm run check
npm run test:adapter
npm run test:skills
```

`npm run test:adapter` requires OpenCode on `PATH` and starts an isolated server with fixture configuration.

`npm run check` checks formatting with Oxfmt, runs type-aware linting with Oxlint, and type-checks the plugin with TypeScript. Run `npm run format` to apply formatting. The checks cover repository-owned code and skip the bundled upstream skills. The [Oxc editor integrations](https://oxc.rs/docs/guide/usage/linter/editors.html) read the same configuration from the repository root.
