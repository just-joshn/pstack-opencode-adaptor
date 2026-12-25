# pstack verification map

This directory is the maintained source for verifying what users see from the pstack plugin. Read this index, then use the matching feature file as the recipe.

## Baseline preconditions

- Set `V=.opencode/skills/verify-pstack/scripts/verify.mjs` and run from the repository root.
- Start each feature file with a fresh `R=$($V launch)` and a passing `$V doctor "$R"`. Launch takes seconds, and recipes change the config.
- Run the steps in a file in order. Later steps can depend on earlier ones.
- Finish with `$V stop "$R"`.

## Driving conventions

- Treat every command as literal.
- `sh` recipes use a quoted heredoc, so the JSON inside is exactly what OpenCode gets.
- Wait for a string that only the new result contains. The prompt you typed is also on the screen.

## Proof and skip reporting

- Record the feature ID with each piece of evidence, such as `delegate-readonly`.
- Report a step you could not run with the command you tried and the unmet precondition.
- Do not report one entry point as verified because another one passed.

## Feature entry contract

Each feature file has an H1 title, one paragraph on the user-visible behavior, and exactly four H2 sections: `Sub-features`, `How to get to it (user POV)`, `Driving it with verify.mjs` and `Gotchas`. Keep implementation details out.

## Features

- [Install and check pstack](./install.md) covers installing from Git, the readiness check, and disabling the plugin.
- [Run a bundled skill](./commands.md) covers slash commands, bare aliases, `@` mentions, and project overrides.
- [Delegate to pstack agents](./agents.md) covers writers, read-only agents, and unregistered seats.
- [Configure models and seats](./setup.md) covers model planning, preview, apply, refusal, and repair.
- [Audit worktrees](./worktree-audit.md) covers which worktrees the cleanup playbook calls safe.

Not mapped: overnight automation, the session API worktree handoff, Statechart, `watch-pr`, and whether a real model follows a skill. Use `npm run test:adapter` and `npm run test:skills` for the parts those suites cover.
