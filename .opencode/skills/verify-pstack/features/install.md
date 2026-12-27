# Install and check pstack

A user installs pstack from Git with one command, checks that it is ready, and can turn it off without uninstalling it. The bundled `statechart` command runs from the installed copy. The readiness check tells apart a working plugin, a missing one and an unreachable server.

## Sub-features

- `install-git` installs the package from a Git repository.
- `install-statechart` draws a chart with the installed copy of `statechart`.
- `install-disable` removes pstack's commands and agents with `"-pstack"`, and readiness exits `1`.
- `install-enable` brings them back, and readiness exits `0`.
- `install-unreachable` exits `2` when the CLI cannot reach the server.

## How to get to it (user POV)

- Run `opencode plugin add '<git package>'`.
- Run `/pstack:statechart`, which runs `<skill dir>/scripts/statechart SPEC.tla`.
- Run `node <pstack>/scripts/check-readiness.mjs --directory "$PWD"`.
- Add `"-pstack"` to `plugins` in `opencode.json`.

## Driving it with verify.mjs

Preconditions:

- A fresh run with a passing doctor, launched from the checkout.
- The npm registry is reachable.
- The change that you want to install is committed. To install uncommitted work, run `npm run verify -- install`, which commits a copy of the working tree in its own temporary repository.

**Install.** Remove the checkout's plugin entry, then add the current commit from Git. The first list is `No plugins found`, `add` and readiness exit `0`, and the last list shows the commit.

```sh
$V sh "$R" install-git <<'EOF'
. "${VERIFY%.mjs}/lib.sh"
repo=$(git -C "$PKG" rev-parse --show-toplevel)
commit=$(git -C "$repo" rev-parse HEAD)
configure '.plugins = []'
opencode api location.reload
opencode plugin list
opencode plugin add "git+file://$repo#$commit::path:harness/pstack/opencode"; echo "add: $?"
reload; echo "readiness: $?"
echo "expected commit: $commit"
opencode plugin list
EOF
```

**Statechart.** Run the installed copy on a saved TLC run, so it needs no Java and no network. The printed folder is under `node_modules/pstack`, `statechart` exits `0`, and `diff` prints nothing.

```sh
$V sh "$R" install-statechart <<'EOF'
. "${VERIFY%.mjs}/lib.sh"
installed=$(dirname "$(list skill 'select(.id == "statechart") | .path' | jq -r '.[0]')")
replay="$PKG/skills/statechart/scripts/test"
spec="$replay/corpus/Login"
echo "$installed"
JAVA="$replay/java.ts" TLA2TOOLS=tla2tools.jar STATECHART_REPLAY="$spec" \
  "$installed/scripts/statechart" "$spec/Login.tla" --view "$spec/view.mjs" --out "$HOME/chart"; echo "statechart: $?"
diff "$spec/report.md" "$HOME/chart/report.md"
diff "$spec/chart.mmd" "$HOME/chart/chart.mmd"
EOF
```

**Disable.** Add `"-pstack"` and reload. Readiness exits `1` with `pstack is not installed`, and both lists are `[]`.

```sh
$V sh "$R" install-disable <<'EOF'
. "${VERIFY%.mjs}/lib.sh"
cp "$CONFIG" "$HOME/enabled.json"
configure '.plugins += ["-pstack"]'
reload --timeout 5000; echo "readiness: $?"
list command '.name | select(startswith("pstack:"))'
list agent '.id | select(startswith("pstack/"))'
EOF
```

**Enable again.** Restore the config and reload. Readiness exits `0`, and the agents are back.

```sh
$V sh "$R" install-enable <<'EOF'
. "${VERIFY%.mjs}/lib.sh"
cp "$HOME/enabled.json" "$CONFIG"
reload; echo "readiness: $?"
list agent '.id | select(startswith("pstack/"))'
EOF
```

**Unreachable server.** Point the check at a closed port. It exits `2`.

```sh
$V sh "$R" install-unreachable <<'EOF'
node "$PKG/scripts/check-readiness.mjs" --directory "$PROJECT" --server http://127.0.0.1:9; echo "readiness: $?"
EOF
```

## Gotchas

- The doctor expects the checkout's plugin, so it reports `FAIL` after the install step. That is correct here.
- A run from the checkout uses local `node_modules`. Only a Git install proves that the published dependencies resolve.
- Node refuses to run TypeScript under `node_modules`, so a script can work from the checkout and fail for users. The statechart step takes `java.ts`, its stand-in for Java, from the checkout for the same reason.
- This installs from the local repository. It does not prove the `github:` address or automatic updates.
- Writers that a user configured under `agents` stay available when pstack is disabled. The README documents this.
