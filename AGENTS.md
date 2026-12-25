# AGENTS.md

This repo repackages upstream `cursor/plugins` `pstack/` as an OpenCode V2 plugin. The shipped package is `harness/pstack/opencode/` (entrypoint `src/index.ts`). The root `package.json` holds dev tooling only.

## Most of `harness/pstack/` is generated

`scripts/generate-pstack-harness-trees.mjs` fetches upstream `main`, transforms it and writes the tree. Before you edit a file under `harness/pstack/`, check the `HAND_WRITTEN` list in that script.

- **Listed files** (`src/`, `scripts/`, `docs/harness/opencode.md`, the package manifests, a few skills): edit in place.
- **Everything else**, including `agents/`, `docs/guide/`, most `skills/` and both READMEs under `harness/pstack/`: never edit directly. Add or change an entry in `INSTALL_REPLACEMENTS` or `SOURCE_REPLACEMENTS`, then run `npm run generate` and commit the result. `harness/pstack/README.md` comes from the `README` constant.
- **New files under `harness/pstack/opencode/`** must be added to `HAND_WRITTEN` first. `npm run generate` silently deletes unlisted files.
- `OVERRIDES` are hand-written files that replace an upstream file, so upstream changes to them must be ported by hand.
- The generator exits with `FAIL` if a replacement's `find` text no longer matches upstream, or if a skill uses a Cursor term from `TERMS` that `docs/harness/opencode.md` does not mention.
- `generate:check` compares against live upstream, so it can fail on a branch that changed nothing. Regenerate and review the upstream diff.

## Commands

Install both packages. Repeat the second command when plugin dependencies change. `npm run check` can pass while a dependency is missing, but the adapter tests then fail with `ERR_MODULE_NOT_FOUND`.

```sh
npm ci
npm ci --prefix harness/pstack/opencode
```

| Command                                                                 | Notes                                                                                                                        |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `npm run check`                                                         | Format check, lint and typecheck. Only `src/*.ts` is type-checked, not the `.mjs` files.                                     |
| `npm run generate:check`                                                | Needs network access.                                                                                                        |
| `npm run test:helpers`                                                  | Readiness and worktree audit. Needs Git, Bash and `jq`.                                                                      |
| `npm run test:skills`                                                   | Statechart scripts.                                                                                                          |
| `npm exec --yes --package=@opencode/cli@latest -- npm run test:adapter` | Starts the `opencode` on `PATH` as an isolated server with a fake model provider. CI uses the latest CLI, on Node 22 and 26. |

Run one test with `node --test --test-name-pattern='<name>' scripts/test-opencode-adapter.mjs`.

Do not set `PSTACK_SHARPEN_MODEL` or run `scripts/test-sharpen.mjs` with it unless asked. It uses the user's real OpenCode credentials and can incur charges.

## Source layout

- `src/index.ts` is the plugin: it registers skills, agents, commands and the permission and context hooks.
- `src/setup.mjs` is a standalone CLI that edits a user's `opencode.json(c)`. It predicts what OpenCode will allow, so `setup.mjs`, `permissions.mjs` and `agent-files.mjs` deliberately mirror OpenCode's config loading, wildcard matching and agent discovery. Check a change there against real OpenCode behavior. The `verify-pstack` skill drives the plugin in an isolated OpenCode.
- `scripts/check-readiness.mjs` imports `src/agent-files.mjs`, and `skills/poteto-mode/scripts/worktree-audit.sh` calls `scripts/worktree-sessions.mjs` by relative path.
- Adapter tests also assert on the text of some bundled skills and playbooks, so wording changes can break them.

## Conventions

- Formatting differs by folder: `harness/pstack/opencode/src/` has no semicolons and a width of 100. Other formatted code uses semicolons and 120. Run `npm run format`.
- `@opencode/plugin` and `@opencode/schema` stay at `latest`. Pin `effect` to the exact version they depend on. Only the latest OpenCode V2 release is supported.
- Users install from `#main` and update automatically, so merging to `main` ships the change. For a user-visible change, bump `version` in `harness/pstack/opencode/package.json` and its `package-lock.json`, and add a `CHANGELOG.md` entry.
- Commit and PR titles follow Conventional Commits with a scope, such as `fix(opencode): ...`. CI runs on pull requests only.
