# pstack in OpenCode

pstack skills use Cursor names. Read this file once per OpenCode session. These mappings take precedence over Cursor-specific instructions in a skill, including model selection and setup. `<pstack>` means the folder that holds `skills/` and `docs/`. If a Cursor field has no mapping, drop it and say so. Use the schema of the tool the session exposes.

## Tools

| Cursor | OpenCode |
| --- | --- |
| `Task` | `subagent` with `agent`, a short `description`, and a complete `prompt`. Use `sessionID` to resume a child. A child runs in the background and reports when it goes idle. Pass `model` only for an explicit user request for that model or variant. |
| `AskQuestion` | `question`. When a client does not support interactive questions, ask in plain text. |
| Open a todolist, or copy steps into the todolist tool | Use `todowrite` if the session exposes it. Enable it with [`experimental.todo: true`](https://opencode.ai/docs/config/#todos). Otherwise keep the list in your reply and update it at each phase. |
| Run another pstack skill (`/name` or "the **name** skill") | Call `skill` with `{ "id": "<name>" }`. Users invoke skills with `/pstack:<name>`, `@<name>`, or `/<name>` when the bare alias is available. [`metadata.opencode/autoinvoke: false`](https://opencode.ai/docs/skills/#frontmatter) hides a skill from the model's list while keeping it loadable by ID. `disable-model-invocation: true` does the same unless `opencode/autoinvoke` is set. |
| `/deslop`, `control-cli`, `control-ui`, or `verify-this` from `cursor-team-kit` | The plugin bundles all four skills, so load them with `skill` `{ "id": "<name>" }` like any other pstack skill. |
| `Read` | `read`. |
| `Write` | `write` replaces a text file or creates it. Use `patch` when that is the editing tool OpenCode exposes. |
| `Edit` | `edit` replaces matching text. Use `patch` when that is the editing tool OpenCode exposes. |
| `Bash` | `shell`. |
| `Grep` | `grep`. |
| `Glob` | `glob`. |

Prefer `/pstack:<name>`. pstack checks whether the bare name is free at load time. OpenCode [replays command registrations](https://opencode.ai/docs/build/plugins/server/#transforms) in order. An alias can take a bare name that another plugin adds on replay. To reserve bare names for other commands, set `options.bareAliases` to `false` on the pstack entry in `plugins`. Any value other than `true` or `false` turns bare aliases off, adds a warning to each `/pstack:<name>` description, and makes setup refuse to publish until you fix it. If a project overrides the pstack entry, include any global `roleSeats` and `readonlySkills` you still need. Other plugins can register the same prefixed command. When a user or project already defines a skill with that ID, the pstack command loads the effective skill.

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

Nest only when the caller sees `subagent` and has permission to use it with the target agent. Check the installed version, [`experimental.subagent_depth`](https://opencode.ai/docs/config/#subagent-depth), and the caller's effective `subagent` permissions to diagnose a denial. The depth limit and the agent permission are separate checks. Use the playbook's non-delegating path when the tool is unavailable.

Stock `explore` can run shell commands and denies skill loading by default. A clean working tree does not prove the agent only read files.

For `pstack/readonly` and its registered seats, start the kickoff with the task. Omit the `Read <path>/worker.md` line, including on resume. This overrides the general kickoff rule in `poteto-mode` and `worker.md`. Keep `pstack/bootstrap` idle until you switch to the intended worker.

pstack reads the bundled `skills/poteto-mode/worker.md` when the plugin loads. If the file is missing, unreadable or blank, plugin setup fails. The session `context` hook prepends the rules as a system message to each read-only request. This keeps custom agent prompts intact and reaches Claude Agent, which replaces OpenCode's default system prompt. The rules arrive before the task without a file read by the agent or a change to saved history.

`pstack/readonly` allows `read`, `glob`, `grep`, and [`external_directory`](https://opencode.ai/docs/permissions/#directories), so it can read files outside the project, such as Arena candidates in another worktree. An `external_directory` deny in your rules still applies. Its default rules ask before reading sensitive environment files. To opt into local skills, list their exact IDs in `options.readonlySkills` on the pstack plugin entry. IDs containing `*` or `?` are excluded. pstack ignores a value that is not an array and any entry that is not a string, and names what it ignored in each `/pstack:<name>` description. Listing an MCP skill ID alone does not allow its [version-qualified permission check](https://opencode.ai/docs/skills/#mcp-skills). Loading a skill gives the agent its instructions. Its supporting files still need `read` permission. The profile denies shell, Code Mode, and delegation. Check effective agent and session rules for the tools you intend to use. These tool permissions do not create an operating-system sandbox.

### Worktree handoff

#### Prepare and move the child

1. Resolve the starting ref to a commit in the source checkout. Use `tools.opencode.worktree_create({ name })` if the strategy already defaults to that commit. Otherwise, call [`POST /api/worktree`](https://opencode.ai/docs/build/api/#tag-worktree) with `projectID`, `name`, and `branch` set to the commit. Set `from` if the source is not the canonical checkout. Stop if the strategy cannot use that ref.
2. Check that the returned directory appears in the project's worktree list. For HTTP, use `GET /api/worktree?projectID=<project-id>`. In the returned Git directory, run `git rev-parse HEAD` and compare it with the pinned commit. The built-in Git strategy starts detached. If the task needs a branch, create and verify it in the new directory.
3. Prepare an idle child at the source. With `subagent`, start `pstack/bootstrap` with a bootstrap-only prompt, omit `model`, and wait for the idle notification. With the authorized [session API](https://opencode.ai/docs/build/api/#tag-session), use `POST /api/session` with `parentID` and `agent: "pstack/bootstrap"`. Do not send a prompt. A linked child starts at the parent's location even if creation specifies another directory. API creation does not copy the parent's model. For inheritance, read the parent's session and copy its verified reference into the creation body's `model`, including `providerID`, `id`, and any `variant`.
4. Move the idle child with `tools.opencode.session.move({ sessionID, directory })` or `POST /api/session/<id>/move` with `{ "directory": "<absolute-worktree-path>" }`.
5. In a later call, use `GET /api/session/<id>` to verify the child's `parentID` and `location.directory`. Recheck the destination ref. Use `GET /api/agent` and `GET /api/model` with the destination's `location[directory]` to verify the effective worker, model, and variant. An initial lookup can run before plugins finish loading. If a required plugin is still starting, keep the child idle and recheck after activation. If verification still fails, report what is missing and leave the child idle.

When comparing models, match the provider, model ID, and explicit variant. If no variant was requested, a missing `variant` and the session's `"default"` marker both mean the model default. The marker does not have to appear in the catalog.

#### Continue with `subagent`

`subagent` resolves `agent` and its configured model at the caller's location. Verify that the caller's worker has [`mode: "subagent"` or `mode: "all"`](https://opencode.ai/docs/agents/#modes) and that the caller may delegate to it. Verify that the caller and destination agree on the worker's configured model. If neither sets a model, verify the child's selected model instead.

If any native check fails or you need actual attachments, use the authorized session API route below. Otherwise, call `subagent` with the child's `sessionID`, the verified `agent`, a short `description`, and the task brief in `prompt`. List file paths in the brief.

#### Continue with the session API

1. Target the moved child by session ID. Call `POST /api/session/<id>/agent` with `{ "agent": "<worker-id>" }`. A direct prompt does not switch agents.
2. Use `GET /api/session/<id>` to verify the selected `agent`. Check the selected `model` against the worker's configured model or, for inheritance, the verified parent model. The agent switch can leave the selected model unset or unchanged. If needed, use `POST /api/session/<id>/model` with the verified reference in `model`, then read the session again. If you cannot verify the worker and model, leave the child idle and report what failed.
3. Call `POST /api/session/<id>/prompt` with the task brief in `text`. For actual attachments, pass `files: [{ "uri": "file:///absolute/path" }]` with an absolute file URL available to the server. See [Attachments](https://opencode.ai/docs/attachments/).

Review the work in the target directory. Keep dirty worktrees for review or recovery. Remove a worktree you no longer need with `tools.opencode.worktree_remove({ directory, force: false })` or `DELETE /api/worktree` with `{ projectID, directory, force: false }` in the body.

A worktree separates the checkout and working directory. The child still shares host access and Git state.

## Models

| Cursor | OpenCode |
| --- | --- |
| `claude-<family>-<version>-<effort>[-fast]`, such as `claude-opus-5-5-xhigh` | Choose an exact catalog model and variant for the native agent. Never rewrite or pass a Cursor slug. |
| A `gemini-*`, `grok-*`, `gpt-*`, or other non-Claude slug | Use the same native reference syntax. Verify provider, model, and variant independently. |
| `auto` or `inherit-parent` | Start a new child with an agent that has no effective model and omit the invocation override. Do not assume `general` or any custom agent is model-free. |
| The `pstack-models.mdc` rule, `~/.cursor/rules/pstack-models.mdc` | In OpenCode, role order lives in `<config>/rules/pstack-models.md`. Models live in `agents.<id>.model` for writers and `options.readonlyAgents.<id>.model` on the plugin entry for reviewers. Find `<config>` with `opencode debug paths config`. |
| A role value in `pstack-models.md` | With `# format: opencode-agents`, each value is an agent ID or an inheritance alias. Preserve panel order, duplicate seats, and cross-judge preferences. |

Choose an agent with the permissions and instructions the workflow requires. To reuse a pstack profile, add the agent ID to `options.roleSeats` on the effective pstack `plugins` entry. The reserved IDs are `pstack/poteto-agent/<seat>`, `pstack/comment-sicko/<seat>`, and `pstack/readonly/<seat>`. Use lowercase letters, numbers, and single hyphens in `<seat>`. pstack ignores any other entry, or a `roleSeats` value that is not an array, and names what it ignored in each `/pstack:<name>` description. pstack blocks delegation to an unregistered seat, or to any other ID under those three prefixes, and denies its tool calls, even if it still appears as a native agent.

Keep `pstack/readonly` and its seats out of native `agents` in every config layer. OpenCode creates independent agents for those entries even when pstack cannot load. A model-only entry then has default write access. Setup moves existing reviewer settings, including custom prompts, to `options.readonlyAgents`. A reviewer's `permissions` there still override global rules, except that a global `deny` beats a reviewer `allow`, because ["an explicit configured `deny` is final and does not invoke the hook"](https://opencode.ai/docs/build/plugins/server/#permissions). The plugin alone registers these reviewers. Include both `roleSeats` and `readonlyAgents` when overriding the plugin entry. If a different config still defines a native reviewer, stop and repair that config before delegating.

For a writer, set native settings on the matching `agents` entry. The plugin adds the bundled `pstack/poteto-agent` instructions to each model step, including when the writer has a native `system` prompt. If you restrict a write-capable base agent through native config, apply the same restrictions to its seats. Use independent native agent IDs in the rule without adding them to `roleSeats`.

For a new child, OpenCode uses the explicit invocation override, then the configured agent model, then the parent model. Check the child's selected variant if it inherits the parent's model. For example, OpenCode 2.6 does not implicitly inherit OpenAI's `persistent` variant. A resumed child keeps its selected model when it continues with the same agent and no model override. Switching to a different agent can select that agent's configured model.

If no native seat is configured, check the available profiles and say which fallback the workflow uses. Run setup to configure a native seat before relying on it. For a panel that requires distinct models or vendors, do not silently substitute the parent or claim a vendor check for an alias or unidentified routed model.

## setup-pstack

Use the following steps instead of steps 1 through 6 in the bundled `setup-pstack` skill. Keep the role labels and panel semantics from its step 5. Skip the Cursor-specific migration, family, effort-suffix, and fast-mode rules.

1. **Detect.** Use the active [OpenCode model catalog](https://opencode.ai/docs/build/api/#model.list), for example `opencode api model.list --param "location[directory]=$PWD"` from the target directory. Choose enabled chat models and exact variant IDs. Everything after the first slash and before `#` is the model ID. Preserve its spelling and case.
2. **Load.** Read `<config>/rules/pstack-models.md` if it uses `# format: opencode-agents`. Reuse native agent IDs and verified explicit choices. With no native rule, use the bundled role defaults as a guide to model families and panel composition. Resolve candidates from the live catalog. Ask for a choice for an unavailable or unmapped value. Keep `auto`, `inherit-parent`, user-selected vendors, and panel order. Determine a routed model's vendor from verified metadata or confirmed user choices.
3. **Budget.** Keep the skill's budget labels and target-effort policy. When the budget changes, select a verified variant at or below the target without changing the model ID. Use `tools.pstack.model_plan` in Code Mode, or `pstack_model_plan` if exposed directly. It takes ordered `seats`, each with `model`, optional `target`, and an optional `efforts` map from exact variant IDs to confirmed effort levels. Use the map when catalog settings do not specify a recognized effort. The planner reads [provider-specific catalog settings](https://opencode.ai/docs/models/#options) and skips variants whose raw request body makes effort unverifiable. [Request hooks](https://opencode.ai/docs/build/plugins/server/#provider-options) can change the effort at runtime. With no target, the planner reports an issue if the selected variant or model default has a known effort above `xhigh`. Otherwise, it preserves valid selections, including those with unknown effort. Resolve any reported issue before writing. Do not assume that a custom name, `-fast`, `max`, or a Cursor effort token maps to an OpenCode variant.
   - OpenRouter Chat can send both `reasoning.effort` from `settings.reasoning.effort` and `reasoning_effort` from `settings.reasoningEffort`. OpenCode merges the provider, model, and variant layers before applying the raw body over the generated request. A raw effort replaces the effort in the same field. A raw `null` leaves that field's effort unknown. `reasoning.exclude` controls the response, not the effort. Either field can prove an effort above `xhigh`. Competing effort controls, token budgets, and toggles do not verify a variant for a budget change.
   - The planner distinguishes Chat, Responses, and Messages packages, including the hyphenated OpenAI-compatible Responses catalog alias and the corresponding Azure and Vertex routes. Bedrock Converse uses the model family's field inside `additionalModelRequestFields`; Mantle Responses uses `reasoning.effort`. For Vercel AI Gateway, the `/chat`, `/messages`, and `/responses` package suffixes select the protocol. Only the base Gateway package dispatches by API model ID. The Claude Agent package uses the SDK's `settings.effort`, not the HTTP Messages mapping.
   - Cloudflare AI Gateway uses Responses for `openai/` model IDs, Messages for `anthropic/` model IDs, and Chat otherwise. Venice Chat writes `reasoning.effort` even though it uses the Chat endpoint.
   - The built-in `sap-ai-core` provider's default orchestration route uses `settings.modelParams`. The planner reads `reasoning_effort` for GPT, `additionalModelRequestFields.output_config.effort` for Claude, and `thinkingConfig.thinkingLevel` for Gemini. For GPT, `settings.api: "foundation-models"` also uses `settings.modelParams.reasoning_effort`, while `settings.api: "responses"` uses `settings.responses.reasoningEffort`. The SDK does not apply OpenCode's raw body overlay to these fields. The planner does not infer effort from provider aliases, unverified API modes, stored orchestration configurations, or token budgets.
4. **Preview.** Run the helper below with `--preview`. It checks the proposed settings against the supplied config and local [Markdown agent definitions](https://opencode.ai/docs/agents/#locations). A frontmatter `name` overrides the filename. Check the target location for additional config layers and agents. Show roles, ordered IDs, capabilities, inheritance and effective models. Confirm before writing.
   - [Plugin policies](https://opencode.ai/docs/policies/#mcp-servers-skills-and-plugins) identify a local plugin by its absolute path. Use `pstack` as the plugin ID for enable and disable entries in `plugins`.
   - Preview checks for blanket denials. An exception in [permissions](https://opencode.ai/docs/permissions/#matching) only helps if [tool policy](https://opencode.ai/docs/policies/#tools) permits the same resource. If setup reports that rules are too complex to check, simplify overlapping wildcards without widening access. Check the actual paths and commands after reload.
   - Choose agents with `mode` set to `subagent` or `all`. New custom agents default to `primary`. Allow at least two [steps](https://opencode.ai/docs/agents/#steps) because the last step has no tools.
   - Choose writers for the four code roles, Arena runners and Interrogate reviewers. Use `pstack/poteto-agent/<seat>` for runners and reviewers. Interrogate reviewers also need `shell` for local commands. [Code Mode](https://opencode.ai/docs/tools/#execute) cannot import the project or access files directly.
   - Every role needs `read` and one directory outside the project that it can both enter (`external_directory`) and read. pstack's instructions live in the installed plugin, and workers use worktrees outside the project. Swarm workers also need `edit` for mechanical changes and `shell` for verification commands.
   - Use [native V2 agent definitions](https://opencode.ai/docs/agents/) and [ordered `permissions`](https://opencode.ai/docs/permissions/). Setup stops if the supplied file has global `permission` or `tools` fields, or if a selected agent uses legacy settings. Fix the file named in the error or choose another agent. Setup does not translate older definitions or change unrelated entries.
   - `disabled: true` removes an agent at that point in config loading. A later definition starts over. Set its mode and model where it is enabled.
   - Setup edits the config by key. Write `agents`, `instructions`, `plugins`, the pstack entry's `options`, `roleSeats` and `readonlyAgents`, and each agent ID setup moves or gives a model, with that agent's `model` and `mode`, as literal keys. Setup refuses an `{env:...}` or `{file:...}` key there. It also refuses a model that a local Markdown file for the same agent overrides.
   - Use separate `pstack/readonly/<seat>` IDs for Arena cross-judges. They must be able to read the candidates. The pool can retain `auto` and `inherit-parent` entries, but those aliases never judge. If a role that writes files has a read-only agent, propose a writer with the same model. Never widen the read-only agent's permissions.
5. **Write.** For fresh setup and reruns, pass the confirmed plan to the same helper with `--apply`. Never patch the live config or rule by hand. Stop on any error. The helper validates the plugin entry and stages changes beside their destinations. It replaces the config in one rename and restores it if publishing the rule fails.
6. **Confirm.** Run `node "<pstack>/scripts/check-readiness.mjs" --directory "$PWD"` after reload. It names each `pstack/` agent whose model or variant is not in this location's catalog. Rerun setup with an available choice for each one. Check each effective agent's mode and step limit, and the model of each role agent outside `pstack/`, including agents defined in other files. Keep workers idle until verification succeeds. Report any unresolved or overridden choices.
   - Use `POST /api/session/<id>/permission` with `{"action":"edit","resources":["candidate.txt"]}` to check each writer. Substitute the intended path. Check `shell` with the commands each Interrogate reviewer and Swarm worker needs to run.
   - Check `read` on the candidate files for each Arena judge. For candidates outside the workspace, also check `external_directory` for the [directory boundary](https://opencode.ai/docs/permissions/#directories). Verify that judges deny `edit`, `shell` and `execute`.

Run `node "<pstack>/src/setup.mjs" "<config>/opencode.jsonc" "<exact package string>" --preview` with the plan on standard input. Use the actual `.json` or `.jsonc` file containing the plugin. Match its installed directory or Git target exactly. Use all nine role labels with arrays of IDs or aliases. Include every newly selected pstack seat in `models`. For example, substitute verified models in this plan:

```json
{
  "budget": "small",
  "roles": {
    "feature, refactoring": ["pstack/poteto-agent/main"],
    "bug-fix": ["pstack/poteto-agent/main"],
    "perf-issue": ["auto"],
    "hillclimb": ["inherit-parent"],
    "judgment and prose": ["auto"],
    "arena runners": ["pstack/poteto-agent/main", "pstack/poteto-agent/other"],
    "arena cross-judge pool": ["pstack/readonly/other"],
    "swarm workers": ["pstack/poteto-agent/main"],
    "interrogate reviewers": ["pstack/poteto-agent/other"]
  },
  "models": {
    "pstack/poteto-agent/main": "provider/model#medium",
    "pstack/poteto-agent/other": "another/model",
    "pstack/readonly/other": "another/model"
  }
}
```

For an existing installation, `--repair` takes no input. It moves native reviewer settings from `agents` into the matching plugin entry without changing the role rule or registering new seats. If setup reports a reviewer in a legacy map, put its settings in a native `agents` entry before running `--repair`. Rename or remove independent Markdown reviewers. Setup never rewrites agent files.

For one reviewer the plugin entry looks like this:

```json
{"package":"/installed/pstack","options":{"roleSeats":["pstack/readonly/other"],"readonlyAgents":{"pstack/readonly/other":{"mode":"subagent","model":"another/model"}}}}
```

## Author a skill

When upstream calls for Cursor's `create-skill`, [create a native OpenCode skill](https://opencode.ai/docs/skills/#create) at `.opencode/skills/<skill-id>/SKILL.md` in the target project, or revise the existing `SKILL.md` in place. Use `~/.config/opencode/skills/` for a personal skill outside the project. Put supporting files beside `SKILL.md` and write their paths relative to that file.

Use a unique lowercase kebab-case directory name as the ID. Set `name` and a `description` that says when to use the skill. Check the frontmatter, supporting files, and cross-skill links before testing discovery.

From the target worktree, run `opencode api skill.list --param "location[directory]=$PWD"` to query the [OpenCode skill catalog](https://opencode.ai/docs/build/api/#skill.list). Verify that the ID resolves to the intended file and that the catalog shows the current description and body. Load the skill by ID with the `skill` tool or `@<skill-id>`.

If the catalog stays stale, [reload the server's locations](https://opencode.ai/docs/build/api/#location.reload) with `opencode api location.reload` and check again. Reloading cancels pending permissions and forms on that server.

Continue the calling workflow's style checks, tests, and PR steps.

## Paths

| Cursor | OpenCode |
| --- | --- |
| `.cursor/skills/`, `~/.cursor/skills/` | `.opencode/skills/`, `~/.config/opencode/skills/` |
| `~/.cursor/plugins/`, `.cursor-plugin/plugin.json` | Install with `opencode plugin add 'github:just-joshn/pstack-opencode-adaptor#main::path:harness/pstack/opencode'` (a `#main` entry checks for updates on startup and every 24 hours, then updates and reloads itself), or add a package/directory to `plugins` in `opencode.json(c)`. A plugin package declares its server part in `package.json` `exports`. |
| `.cursor/rules/*.mdc`, always-applied rules | `AGENTS.md` (with `CLAUDE.md` fallback), or the `instructions` array in `opencode.json(c)`. The model rule is the exception. See Models. |
| `https://github.com/cursor/plugins/blob/main/pstack/<path>` | `<pstack>/<path>` when that file exists. The plugin ships the skills, `docs/guide/`, and `README.md`. Read the local copy and never fetch it. Give the user the URL when they need a link. |
| Transcripts in `~/.cursor/projects/<slug>/agent-transcripts/` | Run `opencode session list --format json` for the current project's top-level sessions. Use the [session list API](https://opencode.ai/docs/build/api/#session.list) to filter by directory or parent ID, then export an in-scope session with `opencode session export <id>`. |

## Overnight wakes

Use OpenCode V2 [automation](https://opencode.ai/docs/build/api/#tag-experimental) in place of Cursor's `/loop`. The automation wakes the session. Follow the calling playbook's own finish rule.

Use the tool names the session exposes. [Without Code Mode](https://opencode.ai/docs/tools/#execute), the watch and prompt wake use the direct tools:

| Code Mode | Direct tool |
| --- | --- |
| `tools.opencode.list_mcp_events` | `opencode_list_mcp_events` |
| `tools.automation.create` | `automation_create` |
| `tools.automation.list` | `automation_list` |
| `tools.automation.pause` | `automation_pause` |
| `tools.automation.resume` | `automation_resume` |

1. In the session that owns the run, create an automation with `trigger: { type: "every", every: "30 minutes" }` and adjust the interval to when a recheck is useful. Use `action: { type: "prompt", prompt: "<wake brief>" }` and omit `to` to wake the same session. Give the brief the predicate, the decision log path, and the next check. Tell the session to reread the checkpoint and do nothing if the run is paused or ended.
2. If there is an event worth watching, keep a longer timer as fallback. Use `tools.opencode.list_mcp_events` for a connected MCP server that advertises push delivery. Create a second automation with `trigger: { type: "event", server, event }` and supply advertised `args` if needed. Create the event watch from the local session tool. HTTP cannot authorize it. If there's no push event, use a watcher subagent only if it can await the real signal and report back. Re-arm it only if the run needs another event. If there's no watcher, use the heartbeat to check for the event.
3. Record each automation ID and any watcher subagent ID in the decision log. Use `tools.automation.list` to verify the automations are active. Keep the OpenCode service running. If the session doesn't expose the automation tools, use the documented API for timers and pass the owning `sessionID` when you create them. If no wake can be armed, report that the run has no unattended wake.
4. When the playbook verifies its finish condition, reaches a real blocker, or gets an explicit stop, pause each active automation for the run with `tools.automation.pause({ id })`. Stop any watcher subagent and verify no wake remains active. With `execute` permission, a `type: "code"` action can persist JSON `state`, wake the same session with `{ send: { prompt } }`, and return `done: true` when its own check verifies the finish condition. That stops only the current automation. Stop its siblings too. Use `expires` only for an agreed time limit, never as proof of completion.
5. On an explicit pause, stop the wakes and record their IDs in the resume note. Resume only on request. In the original session, call `tools.automation.resume({ id })` for the paused automations the run still needs. In a new session, leave the old automations paused and create new ones after you reconstruct the run. Re-arm any watcher subagent the run still needs.

## Cursor-only features

OpenCode has no Cursor Automations webhooks, Bugbot integration, Cursor cloud agents, or built-in PR tool. When a step needs one, put one line in your reply, `Skipped in OpenCode: <step>. <reason>.`, then go on to the next step. Do not stop, ask, or retry. When a later step needs what the skipped step made, such as a URL or a key, leave a placeholder and name it in the line.

| Cursor | OpenCode |
| --- | --- |
| Cursor Automations: routines, `update_state` routine calls, `api2.cursor.sh/automations` webhooks, routine wakes, and `SendToUser` secret requests | Use OpenCode's automation tools when available for the timed part; skip Cursor webhooks, `update_state` calls, routine wakes, and `SendToUser` secret requests with the line. |
| Bugbot | Bugbot comments on a GitHub PR are ordinary review threads, so triage them with the forge command that the step gives. Skip a step that starts, waits for, or configures Bugbot when the PR has no Bugbot check or comment. |
| Cursor cloud agents | `environment: "cloud"` maps to a local worktree, as in Subagent fields. Skip a step that needs the cloud agent itself, such as its dashboard status or its own machine. |
| A built-in PR tool | Use the forge command that the step gives, such as `gh pr create`. That is not a skip, so write no line. |
