# Audit worktrees

Before a cleanup, a user lists every linked worktree with a verdict. The audit protects uncommitted work and worktrees that a recent OpenCode session used, and it never deletes anything.

## Sub-features

- `audit-safe` marks a clean, merged, unused worktree `safe`.
- `audit-wip` holds a worktree with tracked edits.
- `audit-untracked` sends a worktree with untracked files to review.
- `audit-recent` flags a worktree that a recent session used, and names the session.
- `audit-no-delete` leaves every worktree in place.

## How to get to it (user POV)

- Ask `/pstack:poteto-mode` to clean up worktrees. Its cleanup playbook runs the script.
- Run `skills/poteto-mode/scripts/worktree-audit.sh -b <base> <repo>` from a terminal.

## Driving it with verify.mjs

Preconditions:

- A fresh run with a passing doctor.

**Audit.** Create four worktrees and a session in one of them, then run the audit. The `BUCKET` column shows `safe` for `idle`, `hold-wip` for `wip`, `review-untracked` for `untracked`, and `verify-recent-chat` with a session ID for `talked`. All five worktrees, including the main one, still exist.

```sh
$V sh "$R" audit <<'EOF'
for name in idle wip untracked talked; do git worktree add -q -b "$name" "$HOME/trees/$name"; done
echo edit >> "$HOME/trees/wip/sample.txt"
echo new > "$HOME/trees/untracked/new.txt"
(cd "$HOME/trees/talked" && opencode run 'hello from talked')
bash "$PKG/skills/poteto-mode/scripts/worktree-audit.sh" -b main "$PROJECT"
git worktree list
EOF
```

## Gotchas

- Always pass `-b main`. The fixture has no remote, so the script has no default base.
- The `PR` column is always `-` here, because the run has no GitHub login. Pull request verdicts stay unverified. `npm run test:helpers` covers them with a fake `gh`.
- If the audit cannot read sessions, the bucket is `verify-unknown-chat`. In a healthy run, that is a failure.
