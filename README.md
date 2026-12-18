# pstack for OpenCode

This repository packages [Lauren Tan's pstack](https://github.com/cursor/plugins/tree/main/pstack) as a native OpenCode V2 plugin under [`harness/pstack/opencode/`](harness/pstack/opencode/).

## Install

Requires OpenCode 2.5.1 or compatible V2 release.

```sh
opencode plugin add 'github:just-joshn/pstack-opencode-adaptor#main::path:harness/pstack/opencode'
```

A `#main` entry checks for updates on startup and every 24 hours, installs newer versions automatically, and reloads the plugin.

The plugin ID is `pstack`. To disable it by ID, add `"-pstack"` to `plugins` in `opencode.json(c)`.

## Use pstack

1. Run `/pstack:setup-pstack` (or `/setup-pstack`) to choose models and reasoning effort for each role. It writes `<config>/rules/pstack-models.md` and adds its path to global `instructions`.
2. Start a task with `/pstack:poteto-mode <task>`, `/poteto-mode <task>`, or `@poteto-mode <task>`.
3. Run `/pstack:poteto-help` (or `/poteto-help`) for guidance on workflows and setup.

Every bundled skill registers as `/pstack:<id>`, plus `/<id>` when that command name is free, and can be mentioned as `@<id>`. Both plugin subagents register as `pstack/poteto-agent` and `pstack/comment-sicko`.

See the [pstack guide](harness/pstack/opencode/docs/guide/README.md) and the [OpenCode adapter](harness/pstack/opencode/docs/harness/opencode.md) for workflow details and Cursor-to-OpenCode mappings.

## Regenerate and verify

Use Node.js 22.18 or later. Run `npm run generate` to update the bundled files from `cursor/plugins` `main`. Run `npm run generate:check` to check for drift. Both commands work before you install dependencies.

Install the repository tools and the plugin dependencies, then run the checks:

```sh
npm ci
npm ci --prefix harness/pstack/opencode
npm run check
npm run test:skills
```

`npm run check` checks formatting with Oxfmt, runs type-aware linting with Oxlint, and type-checks the plugin with TypeScript. Run `npm run format` to apply formatting. The checks cover repository-owned code and skip the bundled upstream skills. The [Oxc editor integrations](https://oxc.rs/docs/guide/usage/linter/editors.html) read the same configuration from the repository root.
