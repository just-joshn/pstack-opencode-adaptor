# pstack in OpenCode

pstack skills use Cursor names. In OpenCode, read this file once per session, then map each Cursor name in a skill with the tables below. `<pstack>` means the folder that holds `skills/` and `docs/`. If a Cursor field has no row, drop it and say so. Never pass a field or value the tool schema rejects.

## Tools

| Cursor | OpenCode |
| --- | --- |
| `Task` | `subagent`, with `agent`, a short `description`, a complete `prompt`, an optional `model` (`providerID/modelID#variant`), and `sessionID` to resume a child. Subagents always run in the background and report back when they go idle. |
| `AskQuestion` | `question`. When a client does not support interactive questions, ask in plain text. |
| Open a todolist, or copy steps into the todolist tool | Use `todowrite` if the session exposes it (requires `experimental.todo: true`). Otherwise keep the list in your reply and update it at each phase. |
| Run another pstack skill (`/name` or "the **name** skill") | Call `skill` with `{ "id": "<name>" }`. Users invoke skills with `/pstack:<name>`, `/<name>`, or `@<name>`. `disable-model-invocation: true` hides a skill from the model's list while keeping it loadable by ID. |
| `/deslop`, `control-cli`, `control-ui`, or `verify-this` from `cursor-team-kit` | The plugin bundles all four skills, so load them with `skill` `{ "id": "<name>" }` like any other pstack skill. |
| `Grep`, `Glob` | `grep` and `glob`. |

## Subagent fields

| Cursor | OpenCode |
| --- | --- |
| `subagent_type: generalPurpose` | `agent: "general"`. `general` cannot launch subagents or ask questions. |
| `poteto-agent`, `comment-sicko` | `agent: "pstack/poteto-agent"`, `agent: "pstack/comment-sicko"`. Custom subagents inherit the parent's model when `model` is omitted, and their default permissions allow every tool (including edits for `pstack/comment-sicko`). Subagents cannot start subagents unless `experimental.subagent_depth` is above `1` (defaults to `1`). |
| The `model:` line in `poteto-agent`'s file | Dropped from the packaged agent so it inherits the parent model by default. Pass `model` as `providerID/modelID#variant` (or `providerID/modelID`) from the live catalog when the role specifies one. |
| `readonly: true` | `agent: "explore"`. `explore` reads without editing, but keeps `shell`, so tell it not to edit files anyway and check `git status` afterward. |
| `readonly: false` | `agent: "general"`, or `agent: "pstack/poteto-agent"` when the workflow requires `poteto-agent`. |
| `environment: "cloud"` | Use a local OpenCode worktree: create it with `tools.opencode.worktree_create({ name })`, move the child session with `tools.opencode.session.move({ sessionID, directory })` after it goes idle, and clean up with `tools.opencode.worktree_remove({ directory, force: false })`. |
| `environment: "local"` | Omit. |
| `cloud_base_branch: <b>` | Tell the worker to check out `<b>` first, or create the worktree from `<b>`. |
| `run_in_background: true` | Omit. Subagents always run in the background and report back when they go idle. |
| `resume` | Pass `sessionID` to `subagent` to continue that child conversation. |
| `file_attachments` | List the paths in the brief. |

## Models

| Cursor | OpenCode |
| --- | --- |
| `claude-<family>-<version>-<effort>[-fast]`, such as `claude-opus-5-5-xhigh` | Look up a verified `providerID/modelID#variant` ID in the live model catalog. Never pass a Cursor slug. |
| A `gemini-*`, `grok-*`, `gpt-*`, or other non-Claude slug | Look up a verified `providerID/modelID#variant` ID in the live model catalog. Omit `model` so the subagent inherits the parent's model if no matching ID exists, and say so. |
| `auto` or `inherit-parent` | Omit `model` so the subagent inherits the parent session's model. |
| The `pstack-models.mdc` rule, `~/.cursor/rules/pstack-models.mdc` | `<config>/rules/pstack-models.md`, where `opencode debug paths config` prints `<config>`, loaded into every session through the global `instructions` array. If the file or role line is missing, use the live catalog to resolve the skill's default or omit `model`. |
| A role value in `pstack-models.md` | Use `providerID/modelID#variant` (or `providerID/modelID`) from the live model catalog, or `inherit-parent` / `auto`. |

## setup-pstack

OpenCode loads files listed in the global `instructions` array into each new session, so `setup-pstack` writes its rule to `<config>/rules/pstack-models.md` and registers it in `instructions`. Follow its steps with these changes:

- Detect. Read the live model catalog with `opencode api GET "/api/model?location[directory]=<abs-path>"` (using the active working directory's absolute path). Use only enabled models and their `variants[].id` values, formatted as `providerID/modelID#variant` (or `providerID/modelID` when no variant applies). Never write a Cursor slug.
- Defaults. Map each default role to a verified `providerID/modelID#variant` from the live catalog at or below the target effort, or `inherit-parent` when no matching model is available. Keep verified user choices on reruns.
- Write. Run `opencode debug paths config` to get `<config>`. Write `<config>/rules/pstack-models.md` with no frontmatter, keeping the comment lines, `# defaults: 3`, `# budget:`, and one line per role from step 5. Overwrite the whole file. Then append that file's absolute path to the global `instructions` array in `<config>/opencode.json` or `<config>/opencode.jsonc` without touching other entries. Never put the role lines in `AGENTS.md` or `CLAUDE.md`.

## Paths

| Cursor | OpenCode |
| --- | --- |
| `.cursor/skills/`, `~/.cursor/skills/` | `.opencode/skills/`, `~/.config/opencode/skills/` |
| `~/.cursor/plugins/`, `.cursor-plugin/plugin.json` | Install with `opencode plugin add 'github:just-joshn/pstack-opencode-adaptor#main::path:harness/pstack/opencode'` (a `#main` entry checks for updates on startup and every 24 hours, then updates and reloads itself), or add a package/directory to `plugins` in `opencode.json(c)`. A plugin package declares its server part in `package.json` `exports`. |
| `.cursor/rules/*.mdc`, always-applied rules | `AGENTS.md` (with `CLAUDE.md` fallback), or the `instructions` array in `opencode.json(c)`. The model rule is the exception. See Models. |
| `https://github.com/cursor/plugins/blob/main/pstack/<path>` | `<pstack>/<path>` when that file exists. The plugin ships the skills, `docs/guide/`, and `README.md`. Read the local copy and never fetch it. Give the user the URL when they need a link. |
| Transcripts in `~/.cursor/projects/<slug>/agent-transcripts/` | Run `opencode session list --format json` (scoped to the active directory / project) and read an in-scope session with `opencode session export <id>`. |

## Cursor-only features

OpenCode has no Cursor Automations webhooks, Bugbot integration, Cursor cloud agents, or built-in PR tool. When a step needs one, put one line in your reply, `Skipped in OpenCode: <step>. <reason>.`, then go on to the next step. Do not stop, ask, or retry. When a later step needs what the skipped step made, such as a URL or a key, leave a placeholder and name it in the line.

| Cursor | OpenCode |
| --- | --- |
| Cursor Automations: routines, `update_state` routine calls, `api2.cursor.sh/automations` webhooks, routine wakes, and `SendToUser` secret requests | Use OpenCode's automation tools when available for the timed part; skip Cursor webhooks, `update_state` calls, routine wakes, and `SendToUser` secret requests with the line. |
| Bugbot | Bugbot comments on a GitHub PR are ordinary review threads, so triage them with the forge command that the step gives. Skip a step that starts, waits for, or configures Bugbot when the PR has no Bugbot check or comment. |
| Cursor cloud agents | `environment: "cloud"` maps to a local worktree, as in Subagent fields. Skip a step that needs the cloud agent itself, such as its dashboard status or its own machine. |
| A built-in PR tool | Use the forge command that the step gives, such as `gh pr create`. That is not a skip, so write no line. |
