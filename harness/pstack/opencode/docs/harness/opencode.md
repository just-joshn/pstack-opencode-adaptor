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

Prefer `/pstack:<name>` over the bare alias. pstack adds a bare alias if the command name is free when the plugin loads. OpenCode can replay registrations later, so this check is best effort. Set `"options": { "bareAliases": false }` on the pstack entry in `plugins` to leave all bare names to other commands. The prefix does not reserve a command name. pstack preserves an existing skill ID, so even `/pstack:<name>` can invoke the user or project skill for that ID.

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

Stock `explore` keeps shell access and denies skill loading by default. A clean working tree does not establish that it only read files. `pstack/readonly` denies actions by default, allows `read`, `glob`, and `grep`, and asks before sensitive environment-file reads. Allow specific skills with `"options": { "readonlySkills": ["<id>"] }` on the pstack plugin entry. The strict profile has no shell, Code Mode, or delegation. Ordinary discovery and Comment Sicko keep their existing capabilities. Check effective agent and session rules when you need a permission boundary. These are OpenCode tool permissions. They do not create an operating-system sandbox.

### Worktree handoff

1. Resolve the intended starting ref to a commit in the source checkout. `tools.opencode.worktree_create({ name })` is suitable when the strategy's default base is the intended one. For an explicit ref, use the [V2 worktree API](https://opencode.ai/docs/build/api/#tag-worktree), `POST /api/worktree` with `projectID`, `name`, and `branch` set to the resolved commit. Set `from` when using a source checkout other than the canonical one. Stop if the strategy cannot use that ref.
2. Wait for worktree creation and verify the returned directory, project, and starting commit. The built-in Git strategy starts detached. Create and verify a new working branch **in that directory** if the task needs one.
3. Start `pstack/bootstrap` with a bootstrap-only prompt and omit `model`. This reserved agent ships without a model or task tools. Wait for its idle notification. Move that child with `tools.opencode.session.move({ sessionID, directory })` or the [session move API](https://opencode.ai/docs/build/api/#tag-session). An authorized orchestrator can instead create a linked child without a prompt and move it while idle. A linked child starts at the parent location even if creation supplies another directory.
4. In a later call, read `/api/session/<id>` and confirm the child's parent and location. Confirm the destination ref and worker configuration before resuming the same child with the intended `agent` and the implementation brief. If the worker must inherit the parent's model, confirm the bootstrap child inherited that model. Switching to an agent without a configured model keeps the child's current selection. If you cannot verify the handoff, do not send the brief.
5. Review the work in the target directory. Remove it only when the results no longer need it, with `tools.opencode.worktree_remove({ directory, force: false })` or the equivalent API. Keep a dirty worktree for review or recovery. A worktree isolates the starting checkout and working directory, not host access or shared Git state.

## Models

| Cursor | OpenCode |
| --- | --- |
| `claude-<family>-<version>-<effort>[-fast]`, such as `claude-opus-5-5-xhigh` | Choose an exact catalog model and variant for the native agent. Never rewrite or pass a Cursor slug. |
| A `gemini-*`, `grok-*`, `gpt-*`, or other non-Claude slug | Use the same native reference syntax. Verify provider, model, and variant independently. |
| `auto` or `inherit-parent` | Start a new child with an agent that has no effective model and omit the invocation override. Do not assume `general` or any custom agent is model-free. |
| The `pstack-models.mdc` rule, `~/.cursor/rules/pstack-models.mdc` | In OpenCode, role order lives in `<config>/rules/pstack-models.md`; model choices live in `agents.<id>.model`. Find `<config>` with `opencode debug paths config`. |
| A role value in `pstack-models.md` | With `# format: opencode-agents`, each value is an agent ID or an inheritance alias. Older lines with model references are migration inputs. Preserve panel order, duplicate seats, and cross-judge preferences. |

Select a named agent with the permissions and instructions the workflow requires. To reuse a pstack profile, list the seat's ID in `options.roleSeats` on the pstack `plugins` entry. Use `pstack/poteto-agent/<seat>`, `pstack/comment-sicko/<seat>`, or `pstack/readonly/<seat>`, with lowercase letters, numbers, and single hyphens in the seat name. The plugin registers those profiles before native agent configuration applies. Put the model and other native settings on each matching `agents` entry. If you restrict a write-capable base agent through native config, apply the same restrictions to its seats. You can also point a role at a separately configured native agent without adding it to `roleSeats`.

A new child's model resolves in this order: explicit invocation override, configured agent model, then parent model. OpenCode's persistent OpenAI variant is an exception to ordinary parent variant inheritance in v2.6.0 and v2.6.1. Resuming an existing child without an override normally keeps that child's model. Reserve `subagent.model` for a user explicitly requesting a model or variant for that call. A role default or budget in a skill does not require an invocation override.

If no native seat is configured, check the available profiles and say which fallback the workflow uses. Run setup to migrate a saved model choice to a native seat before relying on it. For a panel that requires distinct models or vendors, do not silently substitute the parent or claim a vendor check for an alias or unidentified routed model.

## setup-pstack

Use the following steps instead of steps 1 through 6 in the bundled `setup-pstack` skill. Keep the role labels and panel semantics from its step 5. Skip the Cursor-specific migration, family, effort-suffix, and fast-mode rules.

1. **Detect.** Use the active OpenCode model catalog, such as `opencode api get '/api/model?location[directory]=<absolute-path>'`. Choose enabled chat models and exact variant IDs. Everything after the first slash and before `#` is the model ID. Preserve its spelling and case.
2. **Load.** Read `<config>/rules/pstack-models.md` if it exists. Reuse native agent IDs and verified explicit choices. Migrate an older native model reference to a named agent with that exact model. With no rule, use the bundled role defaults as a guide to model families and panel composition. Resolve candidates from the live catalog. Ask for a choice for an unavailable or unmapped value. Keep `auto`, `inherit-parent`, user-selected vendors, and panel order. Determine a routed model's vendor from verified metadata or confirmed user choices.
3. **Budget.** Keep the skill's budget labels and target-effort policy. When the budget changes, select a verified variant at or below the target without changing the model ID. Use `tools.pstack.model_plan` in Code Mode, or `pstack_model_plan` if exposed directly. It takes ordered `seats`, each with `model`, optional `target`, and an optional `efforts` map from exact variant IDs to confirmed effort levels. With no target it validates and preserves the selection. When it reports an issue, resolve it before writing. Use available catalog metadata or ask about an unranked variant. Do not assume that a custom name, `-fast`, `max`, or a Cursor effort token maps to an OpenCode variant.
4. **Preview.** Show each role, its agent IDs in order, and their effective models. Include roles that inherit and values that need a choice. Confirm the changes before writing. Keep verified explicit choices unchanged on reruns unless the user requests a change.
5. **Write.** Preserve unrelated JSON or JSONC fields and higher-priority configuration. Put each model on a native `agents.<id>.model` entry with `mode: "subagent"`. Append IDs that use pstack profiles to `options.roleSeats` on the existing plugin entry once. For example, register `pstack/poteto-agent/feature` there and set `agents["pstack/poteto-agent/feature"].model` to `"anthropic/claude-sonnet-5-5#high"` only if present in the active catalog. Reuse existing IDs on reruns. Add the absolute rule path to `instructions` once and write a plain Markdown rule with `# format: opencode-agents`, `# defaults: 3`, `# budget:`, and one line per role. For example, `feature, refactoring: pstack/poteto-agent/feature`. Store just the IDs or aliases on role lines. Leave the generated skill and agent files alone.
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
