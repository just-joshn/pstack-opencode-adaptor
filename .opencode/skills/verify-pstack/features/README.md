# pstack verification map

This directory is the maintained source for what users see from the pstack plugin and how to drive it. Read this index, then use the matching feature file as the recipe.

## Baseline preconditions

- Run from the repository root with `V=scripts/verify.mjs`.
- Start each feature file with a fresh `R=$($V launch)` and a passing `$V doctor "$R"`. Recipes change the config, so do not share a run between files.
- Run the steps in a file in order. Later steps can depend on earlier ones.
- Finish with `$V stop "$R"`.

## Driving conventions

- Treat every command as literal.
- Wait for text that only the result contains, such as `Scripted reply to:`. The prompt that you typed is also on the screen.
- `npm run verify -- <feature>` runs the same journeys with assertions. Use the steps here to explore, to reproduce a bug or to capture a screen.

## Proof and skip reporting

- Name each piece of evidence after its sub-feature ID.
- Report a step that you could not run with the command you tried and the unmet precondition.
- Do not report one entry point as verified because a different one passed.

## Feature entry contract

Each feature file has an H1 title, one paragraph on the behavior that users see, and exactly four H2 sections: `Sub-features`, `How to get to it (user POV)`, `Driving it with verify.mjs` and `Gotchas`. Keep implementation details out.

## Features

| Feature                                  | Check            | Covers                                                        |
| ---------------------------------------- | ---------------- | ------------------------------------------------------------- |
| [Run a bundled skill](./commands.md)     | `commands`       | Slash commands, bare aliases, `@` mentions, project overrides |
| [Delegate to pstack agents](./agents.md) | `agents`         | Writers, read-only agents, the idle agent, unregistered seats |
| [Configure models](./setup.md)           | `setup`          | Planning, preview, refusal, apply, repair, unavailable models |
| [Install and check pstack](./install.md) | `install`        | Install from Git, statechart, readiness, disable and enable   |
| [Audit worktrees](./worktree-audit.md)   | `worktree-audit` | Which worktrees the cleanup playbook calls safe               |

## Not mapped

| Behavior                                             | What covers it                                                                 |
| ---------------------------------------------------- | ------------------------------------------------------------------------------ |
| A real model follows a skill's instructions          | Only `scripts/test-sharpen.mjs`, for Sharpen. It can cost money, so ask first. |
| Permission, policy and config edge cases in setup    | `npm run test:adapter`                                                         |
| Moving a child to a worktree through the session API | `npm run test:adapter`                                                         |
| `/statechart` beyond one replayed TLA+ chart         | `npm run test:skills`                                                          |
| The `watch-pr` script that the babysit playbook uses | Its own Bun tests. No npm script or CI job runs them.                          |
| Updates from `github:...#main`                       | Nothing                                                                        |
