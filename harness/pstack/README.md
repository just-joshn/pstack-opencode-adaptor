# pstack harness tree

This folder is generated from upstream `pstack/skills`, `pstack/agents`, `pstack/docs/guide`, `pstack/README.md`, and `pstack/LICENSE`, combined with the hand-written OpenCode plugin files in `opencode/`. Do not edit generated files by hand.

Cursor uses `pstack/` directly, and OpenCode installs `opencode/`. The tree leaves out the rest of `pstack/`, such as `pstack/automations` and `pstack/assets`. A relative link to a pstack file that the tree leaves out points at that file on GitHub `main` instead.

After editing the generator or hand-written files, run `node scripts/generate-pstack-harness-trees.mjs` from the repository root and commit the result.
