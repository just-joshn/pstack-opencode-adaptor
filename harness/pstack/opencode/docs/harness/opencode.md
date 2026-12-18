# pstack in OpenCode

pstack skills use Cursor names. Read this file once per OpenCode session. These mappings take precedence over Cursor-specific instructions in a skill, including model selection and setup. `<pstack>` means the folder that holds `skills/` and `docs/`. If a Cursor field has no mapping, drop it and say so. Use the schema of the tool the session exposes.

## Tools

| Cursor | OpenCode |
| --- | --- |
| `Task` | `subagent` with `agent`, a short `description`, and a complete `prompt`. Use `sessionID` to resume a child. A child runs in the background and reports when it goes idle. Pass `model` only for an explicit user request for that model or variant. |
| `AskQuestion` | `question`. When a client does not support interactive questions, ask in plain text. |
| Open a todolist, or copy steps into the todolist tool | Use `todowrite` if the session exposes it (requires `experimental.todo: true`). Otherwise keep the list in your reply and update it at each phase. |
| Run another pstack skill (`/name` or "the **name** skill") | Call `skill` with `{ "id": "<name>" }`. Users invoke skills with `/pstack:<name>`, `@<name>`, or `/<name>` when the bare alias is available. `disable-model-invocation: true` hides a skill from the model's list while keeping it loadable by ID. |
| `/deslop`, `control-cli`, `control-ui`, or `verify-this` from `cursor-team-kit` | The plugin bundles all four skills, so load them with `skill` `{ "id": "<name>" }` like any other pstack skill. |
| `Read` | `read`. |
| `Write` | `write` replaces a text file or creates it. Use `patch` when that is the editing tool OpenCode exposes. |
| `Edit` | `edit` replaces matching text. Use `patch` when that is the editing tool OpenCode exposes. |
| `Bash` | `shell`. |
| `Grep` | `grep`. |
| `Glob` | `glob`. |

Prefer `/pstack:<name>`. pstack checks whether the bare name is free at load time. OpenCode can replay registrations later. To disable bare aliases, set `options.bareAliases` to `false` on the pstack entry in `plugins`. A project entry replaces the global plugin options. Include any `roleSeats` and `readonlySkills` you still need. Other plugins can register the same prefixed command. When a user or project already defines a skill with that ID, the pstack command loads that skill.

## Subagent fields

| Cursor | OpenCode |
| --- | --- |
| `subagent_type: generalPurpose` | `agent: "general"` when available. Use the active tool list and the effective agent rules to determine whether it can delegate or ask questions. |
| `poteto-agent`, `comment-sicko` | `agent: "pstack/poteto-agent"` or `agent: "pstack/comment-sicko"`. Comment Sicko needs edit permission to remove comments. Give it the scope and inspect its actual diff. |
| The `model:` line in `poteto-agent`'s file | Use the chosen native agent's configured model. See [Models](#models). |
| `readonly: true` | Use `explore` for ordinary discovery. Use `pstack/readonly` or one of its named seats if mutation tools must be denied. |
| `readonly: false` | `agent: "general"`, or `agent: "pstack/poteto-agent"` when the workflow requires `poteto-agent`. |
| `environment: "cloud"` | Use the [worktree handoff](#worktree-handoff). |
| `environment: "local"` | Omit. |
| `cloud_base_branch: <b>` | Resolve `<b>` and pin the worktree to that commit. Never ask the child to check out its base in the parent checkout. |
| `run_in_background: true` | Omit. Subagents always run in the background and report back when they go idle. |
| `resume` | Pass `sessionID` to `subagent` to continue that child conversation. |
| `file_attachments` | List paths and ask the child to read them with its own permissions. The paths do not attach file contents. `subagent` has no `files` input. For actual attachments, an authorized prompt API caller can supply `files: [{ "uri": "file:///absolute/path" }]` to the verified destination session. See [Attachments](https://opencode.ai/docs/attachments/). |

### Delegation and permissions

Nest only when the session exposes `subagent` and permits the target agent. Check the installed version, relevant `experimental.subagent_depth` setting, and effective `subagent` permissions to diagnose a denial. Stock v2.6.0 and v2.6.1 allow two child generations and let `general` delegate within that limit. Earlier releases and local rules can differ. Use the playbook's non-delegating path when the tool is unavailable.

Stock `explore` can run shell commands and denies skill loading by default. A clean working tree does not prove the agent only read files.

`pstack/readonly` allows `read`, `glob`, and `grep`. Its default rules ask before reading sensitive environment files. To allow specific skills, list their IDs in `options.readonlySkills` on the pstack plugin entry. The profile denies shell, Code Mode, and delegation. Check effective agent and session rules for the tools you intend to use. These tool permissions do not create an operating-system sandbox.

### Worktree handoff

#### Prepare and move the child

1. Resolve the starting ref to a commit in the source checkout. Use `tools.opencode.worktree_create({ name })` if the strategy already defaults to that commit. Otherwise, call [`POST /api/worktree`](https://opencode.ai/docs/build/api/#tag-worktree) with `projectID`, `name`, and `branch` set to the commit. Set `from` if the source is not the canonical checkout. Stop if the strategy cannot use that ref.
2. Verify the returned directory, project, and starting commit. The built-in Git strategy starts detached. If the task needs a branch, create and verify it in the new directory.
3. Prepare an idle child at the source. With `subagent`, start `pstack/bootstrap` with a bootstrap-only prompt, omit `model`, and wait for the idle notification. With the authorized [session API](https://opencode.ai/docs/build/api/#tag-session), use `POST /api/session` with `parentID` and `agent: "pstack/bootstrap"`. Do not send a prompt. A linked child starts at the parent's location even if creation specifies another directory. API creation does not copy the parent's model. For inheritance, read the parent's session and copy its verified reference into the creation body's `model`, including `providerID`, `id`, and any `variant`.
4. Move the idle child with `tools.opencode.session.move({ sessionID, directory })` or `POST /api/session/<id>/move` with `{ "directory": "<absolute-worktree-path>" }`.
5. In a later call, use `GET /api/session/<id>` to verify the child's `parentID` and `location.directory`. Recheck the destination ref. At the destination, use `GET /api/agent` to verify the effective worker and `GET /api/model` to verify that the intended model and variant are available. Scope location-specific API requests with `location[directory]` set to the absolute directory. If you cannot verify the destination, worker, or model, leave the child idle and report what failed.

#### Continue with `subagent`

`subagent` resolves `agent` and its configured model at the caller's location, not the moved child's location. Verify that the worker exists at the caller's location and that its configured model matches the intended destination model. If neither configuration sets a model, verify the child's selected model instead. Compare the provider, model ID, and variant. Native bootstrap does not inherit the persistent OpenAI variant on v2.6.0 or v2.6.1.

If you cannot verify a match or need actual attachments, use the authorized session API route below. Otherwise, call `subagent` with the child's `sessionID`, the verified `agent`, a short `description`, and the task brief in `prompt`. List file paths in the brief.

#### Continue with the session API

1. At the destination location, call `POST /api/session/<id>/agent` with `{ "agent": "<worker-id>" }`. A direct prompt does not switch agents.
2. Use `GET /api/session/<id>` at the destination to verify the selected `agent`. Check that the selected `model` matches the worker's configured model or, for inheritance, the verified parent model. The agent switch can leave the selected model unset or unchanged. If needed, use `POST /api/session/<id>/model` with the verified intended reference in `model`, then read the session again. If you cannot verify the worker and exact model, including any variant, leave the child idle and report what failed.
3. At the destination location, call `POST /api/session/<id>/prompt` with the task brief in `text`. For actual attachments, pass `files: [{ "uri": "file:///absolute/path" }]` in that request. See [Attachments](https://opencode.ai/docs/attachments/).

Review the work in the target directory. Keep dirty worktrees for review or recovery. When you no longer need the worktree, use `tools.opencode.worktree_remove({ directory, force: false })` or the equivalent API.

A worktree separates the checkout and working directory. The child still shares host access and Git state.

## Models

| Cursor | OpenCode |
| --- | --- |
| `claude-<family>-<version>-<effort>[-fast]`, such as `claude-opus-5-5-xhigh` | Choose an exact catalog model and variant for the native agent. Never rewrite or pass a Cursor slug. |
| A `gemini-*`, `grok-*`, `gpt-*`, or other non-Claude slug | Use the same native reference syntax. Verify provider, model, and variant independently. |
| `auto` or `inherit-parent` | Start a new child with an agent that has no effective model and omit the invocation override. Do not assume `general` or any custom agent is model-free. |
| The `pstack-models.mdc` rule, `~/.cursor/rules/pstack-models.mdc` | In OpenCode, role order lives in `<config>/rules/pstack-models.md`; model choices live in `agents.<id>.model`. Find `<config>` with `opencode debug paths config`. |
| A role value in `pstack-models.md` | With `# format: opencode-agents`, each value is an agent ID or an inheritance alias. Older lines with model references are migration inputs. Preserve panel order, duplicate seats, and cross-judge preferences. |

Choose an agent with the permissions and instructions the workflow requires. To reuse a pstack profile, add the agent ID to `options.roleSeats` on the effective pstack `plugins` entry. The reserved IDs are `pstack/poteto-agent/<seat>`, `pstack/comment-sicko/<seat>`, and `pstack/readonly/<seat>`. Use lowercase letters, numbers, and single hyphens in `<seat>`. pstack blocks delegation to unregistered seats and denies their tool calls, even if they still appear as native agents.

The plugin registers these profiles before OpenCode applies `agents`. Set the model and other native settings on the matching entry. If you restrict a write-capable base agent through native config, apply the same restrictions to its seats. For a separately configured native agent, use its ID in the role mapping without adding it to `roleSeats`.

For a new child, OpenCode uses the explicit invocation override, then the configured agent model, then the parent model. OpenCode does not inherit the persistent OpenAI variant in v2.6.0 or v2.6.1. A resumed child usually keeps its model unless you supply an override.

If no native seat is configured, check the available profiles and say which fallback the workflow uses. Run setup to migrate a saved model choice to a native seat before relying on it. For a panel that requires distinct models or vendors, do not silently substitute the parent or claim a vendor check for an alias or unidentified routed model.

## setup-pstack

Use the following steps instead of steps 1 through 6 in the bundled `setup-pstack` skill. Keep the role labels and panel semantics from its step 5. Skip the Cursor-specific migration, family, effort-suffix, and fast-mode rules.

1. **Detect.** Use the active OpenCode model catalog, such as `opencode api get '/api/model?location[directory]=<absolute-path>'`. Choose enabled chat models and exact variant IDs. Everything after the first slash and before `#` is the model ID. Preserve its spelling and case.
2. **Load.** Read `<config>/rules/pstack-models.md` if it exists. Reuse native agent IDs and verified explicit choices. Migrate an older native model reference to a named agent with that exact model. With no rule, use the bundled role defaults as a guide to model families and panel composition. Resolve candidates from the live catalog. Ask for a choice for an unavailable or unmapped value. Keep `auto`, `inherit-parent`, user-selected vendors, and panel order. Determine a routed model's vendor from verified metadata or confirmed user choices.
3. **Budget.** Keep the skill's budget labels and target-effort policy. When the budget changes, select a verified variant at or below the target without changing the model ID. Use `tools.pstack.model_plan` in Code Mode, or `pstack_model_plan` if exposed directly. It takes ordered `seats`, each with `model`, optional `target`, and an optional `efforts` map from exact variant IDs to confirmed effort levels. Use the map when catalog settings do not specify a recognized effort. The planner skips variants whose raw request body makes the effective effort unverifiable. With no target it validates and preserves the selection. When it reports an issue, resolve it before writing. Do not assume that a custom name, `-fast`, `max`, or a Cursor effort token maps to an OpenCode variant.
4. **Preview.** Show each role, its agent IDs in order, and their effective models. Include roles that inherit and values that need a choice. Confirm the changes before writing. Keep verified explicit choices unchanged on reruns unless the user requests a change.
5. **Write.** Preserve unrelated JSON or JSONC fields and higher-priority configuration. Leave the generated skill and agent files alone.
   - Set each agent's `model` and `mode: "subagent"` on its `agents` entry. Use a model reference from the active catalog.
   - Add IDs that reuse pstack profiles to `options.roleSeats`. Reuse existing IDs and skip duplicates on reruns.
   - Add the absolute rule path to `instructions` once. Write a plain Markdown rule with `# format: opencode-agents`, `# defaults: 3`, `# budget:`, and one line per role. Store only agent IDs or aliases on role lines. For example, `feature, refactoring: pstack/poteto-agent/feature`.
6. **Confirm.** Inspect the effective agents and catalog in the target location after configuration reloads. Report the saved roles, any that inherit, and any unresolved selections. Do not claim a native agent was configured if another source overrides or disables it.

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
