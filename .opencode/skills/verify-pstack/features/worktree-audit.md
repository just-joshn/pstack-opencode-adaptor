# Audit worktrees

Before a cleanup, a user lists every linked worktree with a verdict. The audit protects uncommitted work and worktrees that a recent OpenCode session used, and it never deletes anything.

## Sub-features

- `audit-safe` marks a clean, merged, unused worktree `safe`.
- `audit-wip` holds a worktree with tracked edits.
- `audit-untracked` sends a worktree with untracked files to review.
- `audit-recent` flags a worktree that a recent session used, and names the session.
- `audit-no-delete` leaves every worktree in place.
- `audit-crowded` finds the newest session in a project with more sessions than OpenCode returns at once.

## How to get to it (user POV)

- Ask `/pstack:poteto-mode` to clean up worktrees. Its cleanup playbook runs the script.
- Run `skills/poteto-mode/scripts/worktree-audit.sh -b <base> <repo>` from a terminal.

## Driving it with verify.mjs

Preconditions:

- A fresh run with a passing doctor.

**Audit.** Create four worktrees and a session in one of them, then run the audit. The bucket is `safe` for `idle`, `hold-wip` for `wip`, `review-untracked` for `untracked`, and `verify-recent-chat` with a session ID for `talked`. The final list still has all five worktrees, including the main one.

```sh
$V sh "$R" audit <<'EOF'
for name in idle wip untracked talked; do git worktree add -q -b "$name" "$HOME/trees/$name"; done
echo edit >> "$HOME/trees/wip/sample.txt"
echo new > "$HOME/trees/untracked/new.txt"
(cd "$HOME/trees/talked" && opencode run 'hello')
bash "$PKG/skills/poteto-mode/scripts/worktree-audit.sh" -b main "$PROJECT"
git worktree list
EOF
```

**Crowded project.** Create a second repository with one worktree and 250 sessions in it, start one more session there, then run the audit. The `SESSION` column has the same ID as the last session.

```sh
$V sh "$R" audit-crowded <<'EOF'
crowded="$HOME/trees/crowded"
git init -q -b main "$HOME/other"
git -C "$HOME/other" commit -q --allow-empty -m other
git -C "$HOME/other" worktree add -q -b crowded "$crowded"
curl -fsSZ -u "opencode:$OPENCODE_PASSWORD" --json "$(jq -nc --arg directory "$crowded" '{location: {$directory}}')" \
  "$SERVER/api/session?older=[1-250]" > /dev/null
(cd "$crowded" && opencode run --format json 'hello' | jq -rs '"newest: \(.[0].sessionID)"')
bash "$PKG/skills/poteto-mode/scripts/worktree-audit.sh" -b main "$HOME/other"
EOF
```

## Gotchas

- Always pass `-b main`. The fixture has no remote, so the script has no default base.
- The `PR` column is always `-` here, because the fixture has no remote. `npm run test:helpers` covers pull request verdicts with a fake `gh`.
- `verify-unknown-chat` means that the audit could not read the sessions. In a healthy run, that is a failure.
- Every session in the crowded project is in the one worktree, so the audit does not read their messages. Sessions elsewhere take two requests each, and 250 of them take about a minute.
- These journeys use a quiet server. For a change to `scripts/worktree-sessions.mjs`, also run `@verify-worktree-audit`, which covers chats that act during the audit.
