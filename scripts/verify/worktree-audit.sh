for name in idle wip untracked talked; do git worktree add -q -b "$name" "$HOME/trees/$name"; done
echo edit >> "$HOME/trees/wip/sample.txt"
echo new > "$HOME/trees/untracked/new.txt"
(cd "$HOME/trees/talked" && opencode run 'hello')

before=$(git worktree list)
audit=$(bash "$PKG/skills/poteto-mode/scripts/worktree-audit.sh" -b main "$PROJECT")
echo "$audit"
bucket() { awk -F'\t' -v tree="/trees/$1" 'substr($10, length($10) - length(tree) + 1) == tree { print $9 }' <<< "$audit"; }
same "a clean, merged, unused worktree is safe" safe "$(bucket idle)"
same "tracked edits hold a worktree" hold-wip "$(bucket wip)"
same "untracked files need review" review-untracked "$(bucket untracked)"
same "a recent session flags its worktree" verify-recent-chat "$(bucket talked)"
same "the audit removes nothing" "$before" "$(git worktree list)"
