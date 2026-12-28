# Changelog

## [4.2.7] - 2026-12-27

### Fixed

- In a project with more than 250 sessions, the worktree audit missed the newest chats. It could mark a worktree `safe` while a chat was using it. OpenCode returned 200 sessions on the first page and 50 on the next, and the audit took the shorter page as the last one. It now asks for 200 on every page. Versions 4.2.3 to 4.2.6 have this problem, so run the audit again before you delete worktrees that one of them marked `safe`.
- `/pstack:poteto-help` said that `/deslop`, `control-cli` and `control-ui` come from another plugin. It now lists them, and `verify-this`, as part of pstack.

## [4.2.6] - 2026-12-27

### Fixed

- The readiness check said that pstack was ready when a `pstack/` agent was set to a model or variant that the location's model catalog did not have, and the first delegation to that agent failed. The check now exits `1` and names each such agent and its model. The catalog can still be loading after a restart, so the check waits until its deadline before it reports a model.
- pstack dropped a `roleSeats` or `readonlySkills` option that was not an array, and entries such as the seat ID `pstack/readonly/Judge`, without a message. Each `/pstack:<id>` command description now names the option, the ignored values and what the option must be. Valid entries beside them still work.
- A native agent whose ID starts like a pstack seat but has an invalid seat name, such as `pstack/readonly/Judge`, ran with every tool, so an agent that looked read-only could edit files. pstack now blocks it, as it blocks a valid seat that is not registered, and tells you to rename it. An agent such as `pstack/custom` still works.

## [4.2.5] - 2026-12-27

### Fixed

- `/pstack:statechart` crashed with `ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING` when Node was on `PATH`. OpenCode installs plugins under `node_modules`, where Node does not run TypeScript files. It now draws the chart. Deno has the same limit, so statechart now needs Deno 2.9 or later and says so on an older version.

## [4.2.4] - 2026-12-26

### Fixed

- A pstack command followed only by spaces, such as `/pstack:how` and an extra space, now tells the model to follow the skill. It sent a blank message, so the model received the skill with no instruction.

## [4.2.3] - 2026-12-26

### Fixed

- The worktree audit no longer marks a worktree `safe` when a chat that uses it acts during the audit. It missed a waiting prompt that was delivered while the audit read that chat. In a project with more than 200 sessions, it also missed a chat that became active between two pages of the session list.

## [4.2.2] - 2026-12-25

### Fixed

- Setup applies the effort limit to SAP AI Core models again. The live model catalog renamed their provider package from `@jerome-benoit/sap-ai-provider-v2` to `@jerome-benoit/sap-ai-provider`, so setup accepted variants above `xhigh` without a warning and could not pick a variant for a budget. It now recognizes both names.

## [4.2.1] - 2026-12-22

### Fixed

- Poteto writers find the poteto-mode `SKILL.md` when the parent's prompt gives no path. Their instructions now include the path of the effective skill, including a project or user override, so they do not search `~/.cursor/plugins/`, which OpenCode does not use. A path in the parent's prompt still takes precedence.

## [4.2.0] - 2026-12-18

### Added

- Run `node harness/pstack/opencode/scripts/check-readiness.mjs --directory "$PWD"` to check plugin activation and find independent reviewers in OpenCode config and Markdown agent files.
- Rerun `/pstack:setup-pstack` to move native read-only reviewers to `options.readonlyAgents`. The [upgrade guide](README.md#upgrade-or-disable-safely) explains how to use `--repair` without changing role choices and how to resolve conflicting definitions.

### Changed

- Setup checks the supplied config and local Markdown agents for primary-only agents, one-step limits and blanket permission denials. Every role needs to read and to reach an absolute path outside the project. Code workers and Arena runners also need edit access. Interrogate reviewers also need shell access for local commands. Use `pstack/readonly/<seat>` for Arena cross-judges.
- `/pstack:sharpen` keeps the upstream four steps, checks project context before rewriting a request and leaves unconfirmed requirements open.
- The cleanup playbook removes a `wip:N` or `untracked:N` worktree with `--force` only after you approve it and the reviewed file list is unchanged.
- The plugin depends on `@opencode/plugin` and `@opencode/schema` at `latest`, as the [plugin guide](https://opencode.ai/docs/build/plugins/#parts) shows, so a new install or update resolves the current SDK. `effect` stays at the exact version those packages use. pstack supports the latest OpenCode V2 release only, and CI tests the adapter against it.
- `pstack/readonly` and its seats can read outside the project, so an Arena judge can read candidates in another worktree or a temp folder. Edits, shell, Code Mode and delegation stay denied, `.env` reads still ask, and an `external_directory` deny in your rules still applies. Setup refuses a judge that your rules keep out of every outside directory.
- Overnight playbooks use OpenCode automation for a heartbeat or an event watch, including direct tools when Code Mode is unavailable. Skill-authoring playbooks use native `SKILL.md` files and check discovery in the live catalog.

### Fixed

- Read-only workers receive their instructions before the task on first and resumed requests, including when they have a custom prompt. A missing or blank `worker.md` stops plugin activation.
- Poteto writers keep their bundled instructions when a native `system` prompt is configured. OpenCode sends both on each model step without changing saved conversation history.
- Setup preserves `{env:...}` and `{file:...}` references, respects plugin enablement order, and catches blanket permission denials such as `?*` and `*?`. Invalid `bareAliases` values leave bare commands off and produce a warning.
- The worktree audit checks paginated session results, prioritizes running turns, and follows symlink paths after a subdirectory rename. Missing evidence prompts verification before cleanup.
- Setup checks that permissions and `tool.use` policies leave a common resource available. It matches local `plugin.use` policies by absolute path and merges Markdown settings by agent ID, including frontmatter `name` overrides.
- Setup accepts an unset `{env:...}` value, writes through a symlinked config and keeps the file mode.
- The worktree audit checks messages and queued prompts within the main checkout's OpenCode project. It resolves structured attachments and past or queued session moves, including symlinked locations. It recognizes standalone `@` path mentions and paths attached to individual or grouped short shell options, as well as compact pipes and ampersands. The audit recovers the newest historical match when no newer session already proves the result.
- Statechart reports errors thrown by custom views on Node 26.
- A reviewer whose model is an unset `{env:...}` value no longer stops the plugin from loading after setup moves it. The plugin skips reviewer settings that do not decode, as OpenCode skips such a native agent. Setup still refuses settings that are invalid for another reason, and refuses a role whose only model is an unset placeholder.
- A reviewer moved to `options.readonlyAgents` keeps its `~` and `$HOME` path rules. Setup expands those prefixes in `read`, `edit` and `external_directory` rules before it checks a role, as OpenCode does.
- Setup resolves `{env:...}` and `{file:...}` in agent IDs, so role checks apply to an agent named through a substitution. It also reads and rewrites a config that starts with a byte order mark.
- The worktree audit marks a clean idle worktree with a closed PR `safe`, as upstream does. It also matches a worktree path written as a `file:` URL in a message or queued prompt, whatever the percent-encoding, including a URL that reaches the worktree through a symlink or sits inside backticks or brackets. A path followed by closing punctuation or an ellipsis still counts. A mention of a sibling whose name extends the worktree's, such as `beta copy` beside `beta`, counts for the sibling only, as upstream's does, including when the mention is a percent-encoded `file:` URL.
- A reviewer moved to `options.readonlyAgents` keeps its own `permissions` as the last word over global rules, as a native agent does. A global `deny` still beats a reviewer `allow`.
- Setup refuses an `{env:...}` or `{file:...}` key on a path it edits: the top-level `agents`, `instructions` and `plugins` keys, the pstack entry's `options`, `roleSeats` and `readonlyAgents`, and an agent ID it moves or gives a model, with that agent's `model` and `mode`. It also refuses a model that a local Markdown agent file for the same seat overrides.
- Setup requires one directory outside the project that a role can both enter and read. Allowances for different directories no longer pass, and neither does a rule only a non-canonical path such as `//*` or `/./*` could match. An ordinary denylist of secret files beside one allowed folder is checked in a fraction of a second.
- Setup accepts a folder allowlist filtered by both a file denylist and a Markdown-only tool policy when an allowed Markdown file can still be read.
- Model planning rejects a known effort above `xhigh` even when keeping the current budget. It reads the effort sent by the selected request protocol after merging model and variant options, including explicit gateway packages, GitLab Duo and the SAP AI Core orchestration, Responses and Foundation Chat routes. Mixed fields no longer hide a known above-cap choice.
- Setup reads Markdown agent files with any case of the `.md` extension. Setup and the readiness check read frontmatter that OpenCode recovers from, such as a description with an unquoted colon.
- Setup accepts any agent ID that fits on a role line and keeps a seat's `mode: "all"`. A reviewer whose `options.readonlyAgents` settings say `all` registers as `all` with the same read-only limits.
- Setup treats an agent such as `pstack/custom` as an independent native agent. Only IDs under `pstack/poteto-agent/`, `pstack/comment-sicko/` and `pstack/readonly/` are seats.
- Setup reads native Markdown agent settings and expanded `{ providerID, model, variant }` references. A definition after `disabled: true` starts fresh. Setup names legacy inputs that affect a selected role and stops before it writes anything.
- Setup and read-only reviewer permission checks honor OpenCode's platform-specific case matching for paths.

## [4.1.0] - 2026-12-17

### Added

- Configure per-role models on native OpenCode agents. Rerun `/pstack:setup-pstack` to migrate saved model references and choose variants within a reasoning budget.
- Use `pstack/readonly` for research with restricted tools and `pstack/bootstrap` to move an idle child into a worktree pinned to a commit.
- Disable bare command aliases with `options.bareAliases: false`. Namespaced `/pstack:<id>` commands remain available.

### Fixed

- Prevent unregistered pstack role seats from falling back to default tool permissions when project plugin options replace global options. Read-only skill opt-ins accept exact IDs with spaces.
- Preserve exact model and variant IDs, including spaces. Use provider-specific reasoning controls and account for raw request overrides when selecting a variant within budget.
- Document how to verify the worker and model before resuming a moved child, including how to preserve the parent's model and send attachments through the destination API.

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
