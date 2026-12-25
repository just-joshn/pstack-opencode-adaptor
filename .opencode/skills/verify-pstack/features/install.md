# Install and check pstack

A user installs pstack from Git with one command, checks that it is ready, and can turn it off without uninstalling it. The readiness check tells apart a working plugin, a missing one and an unreachable server.

## Sub-features

- `install-git` installs the package from a Git repository.
- `install-ready` exits `0` when pstack is active.
- `install-disable` removes pstack's commands and agents with `"-pstack"`, and readiness exits `1`.
- `install-unreachable` exits `2` when the CLI cannot reach the server.

## How to get to it (user POV)

- Run `opencode plugin add '<git package>'`.
- Run `node <pstack>/scripts/check-readiness.mjs --directory "$PWD"`.
- Add `"-pstack"` to `plugins` in `opencode.json`.

## Driving it with verify.mjs

Preconditions:

- A fresh run with a passing doctor. Launch it from the checkout, not from a Git package.
- The change you want to install is committed. Git packages do not include uncommitted work.
- The npm registry is reachable.

**Install.** Remove the checkout's plugin entry, then add the current commit from Git. `plugin add` exits `0`, readiness exits `0`, and `plugin list` shows the commit.

```sh
$V sh "$R" install-git <<'EOF'
REPO=$(git -C "$PKG" rev-parse --show-toplevel)
COMMIT=$(git -C "$REPO" rev-parse HEAD)
jq '.plugins = []' "$CONFIG" > "$HOME/next.json"
cp "$HOME/next.json" "$CONFIG"
opencode api location.reload
opencode plugin list
opencode plugin add "git+file://$REPO#$COMMIT::path:harness/pstack/opencode"; echo "add: $?"
opencode api location.reload
node "$PKG/scripts/check-readiness.mjs" --directory "$PROJECT"; echo "readiness: $?"
opencode plugin list
EOF
```

**Disable.** Add `"-pstack"` and reload. Readiness exits `1` with `pstack is not installed`, and there are no `pstack` commands or agents.

```sh
$V sh "$R" install-disable <<'EOF'
cp "$CONFIG" "$HOME/enabled.json"
jq '.plugins += ["-pstack"]' "$HOME/enabled.json" > "$CONFIG"
opencode api location.reload
node "$PKG/scripts/check-readiness.mjs" --directory "$PROJECT" --timeout 5000; echo "readiness: $?"
opencode api command.list --param "location[directory]=$PROJECT" | jq '[.data[] | select(.name | startswith("pstack:"))] | length'
opencode api agent.list --param "location[directory]=$PROJECT" | jq '[.data[] | select(.id | startswith("pstack/"))] | length'
EOF
```

**Enable again.** Restore the entry and reload. Readiness exits `0`.

```sh
$V sh "$R" install-ready <<'EOF'
cp "$HOME/enabled.json" "$CONFIG"
opencode api location.reload
node "$PKG/scripts/check-readiness.mjs" --directory "$PROJECT"; echo "readiness: $?"
EOF
```

**Unreachable server.** Point the check at a closed port. It exits `2`.

```sh
$V sh "$R" install-unreachable \
  'node "$PKG/scripts/check-readiness.mjs" --directory "$PROJECT" --server http://127.0.0.1:9; echo "readiness: $?"'
```

## Gotchas

- The doctor expects the checkout's plugin, so it reports `FAIL` after the install step. That is correct here.
- `launch "git+file://...#<branch>::path:harness/pstack/opencode"` starts a run with an installed copy. Use it to run the other feature files against a committed branch.
- A checkout run links to local `node_modules`. Only a Git install proves that the published dependencies resolve.
- This installs from the local repository. It does not prove the `github:` address, the update check or automatic updates.
- Writers configured under `agents` stay available when pstack is disabled. That is documented behavior.
- `opencode plugin remove` needs the full package string. `opencode plugin remove pstack` changes nothing and still exits `0`.
