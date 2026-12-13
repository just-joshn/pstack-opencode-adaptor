# Changelog

## [4.0.0] - 2026-12-12

### Breaking changes

- Changed the OpenCode plugin ID and package name from `pstack-opencode-adaptor` to `pstack`. Update any `"-pstack-opencode-adaptor"` disable entry to `"-pstack"`.
- Moved the OpenCode V2 plugin package to `harness/pstack/opencode/`. Existing users must replace their `github:just-joshn/pstack-opencode-adaptor#<commit>` entry with `github:just-joshn/pstack-opencode-adaptor#main::path:harness/pstack/opencode`.

### Changed

- Bundled upstream `pstack` `0.15.51` from `cursor/plugins` `main` (`c6a1d764ee9eb0308ee099e17c04e566c76128b9`), plus the four `cursor-team-kit` skills (`deslop`, `control-cli`, `control-ui`, `verify-this`).
- Ported `scripts/generate-pstack-harness-trees.mjs` from upstream `cursor/plugins` to fetch `/pstack/` via a shallow sparse checkout into a temporary directory, protect hand-written files in place, filter skill and agent frontmatter for OpenCode V2, and verify freshness with `--check`.
- Simplified `harness/pstack/opencode/src/index.ts` to register skills, subagents (`pstack/poteto-agent` and `pstack/comment-sicko` with OpenCode's default custom-subagent permissions), and `/pstack:<id>` plus free `/<id>` commands using only `ctx.skill.transform`, `ctx.agent.transform`, and `ctx.command.transform`.
- Rewrote `harness/pstack/opencode/docs/harness/opencode.md` to mirror upstream's adapter structure against OpenCode V2 docs and OpenCode 2.5.1 behavior.

## [3.0.0] - 2026-12-11

### Breaking changes

- Renamed the repository, npm package, and OpenCode plugin ID to `pstack-opencode-adaptor`. Update any Git install target or local checkout path that uses the old name. If you disable the plugin by ID, replace `-opencode-pstack` with `-pstack-opencode-adaptor` in OpenCode's `plugins` config.

## [2.0.0] - 2026-12-11

### Changed

- Rebuilt the adapter against the documented OpenCode v2.5.1 plugin API. The plugin ID is now `opencode-pstack`; update any `-pstack` disable entry to `-opencode-pstack`. The `pstack/` agent IDs and `/pstack:` commands keep their names.
- Generate skills, agent instructions, and the guide from the pinned `cursor/plugins` sources. Run `npm run check:upstream` to check the generated files.
- Give `pstack/poteto-agent` the packaged instruction paths in its system prompt. Skill activation uses OpenCode's native mentions and commands.
- Use OpenCode sessions in the worktree audit. An absent session record leaves checkout usage unknown.
- Replace the parity matrix and its scripts with a packed-plugin integration test. Add the checkout directory to `plugins` in `opencode.jsonc` for a local installation.

### Reviewer permissions

- Keep `pstack/comment-sicko` limited to `read`, `glob`, and `grep` in model requests. The adapter uses OpenCode's native path permissions for file reads.
