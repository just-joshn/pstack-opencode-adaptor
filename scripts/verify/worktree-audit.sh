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

# OpenCode returns 200 sessions on the first page, and 50 on the next unless that request also sets the limit.
crowded="$HOME/trees/crowded"
git init -q -b main "$HOME/other"
git -C "$HOME/other" commit -q --allow-empty -m other
git -C "$HOME/other" worktree add -q -b crowded "$crowded"
curl -fsSZ -u "opencode:$OPENCODE_PASSWORD" --json "$(jq -nc --arg directory "$crowded" '{location: {$directory}}')" \
  "$SERVER/api/session?older=[1-250]" > /dev/null
newest=$(cd "$crowded" && opencode run --format json 'hello' | jq -rs '.[0].sessionID')
audit=$(bash "$PKG/skills/poteto-mode/scripts/worktree-audit.sh" -b main "$HOME/other")
same "the audit names the newest of 251 sessions" "$newest" "$(awk -F'\t' '/crowded$/ { print $8 }' <<< "$audit")"
