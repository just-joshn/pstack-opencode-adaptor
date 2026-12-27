source="$HOME/source"
folder=harness/pstack/opencode
mkdir -p "$source/$folder"
tar -C "$PKG" --exclude node_modules -cf "$HOME/package.tar" .
tar -C "$source/$folder" -xf "$HOME/package.tar"
git -C "$source" init -q
git -C "$source" add -A
git -C "$source" commit -qm "Package under test"
commit=$(git -C "$source" rev-parse HEAD)
package="git+file://$source#$commit::path:$folder"

configure '.plugins = []'
opencode api location.reload
same "pstack is gone before the install" "No plugins found" "$(opencode plugin list)"
exits 0 opencode plugin add "$package"
exits 0 reload
contains "the installed plugin is this commit" "${commit:0:7}" "$(opencode plugin list)"

installed=$(dirname "$(list skill 'select(.id == "statechart") | .path' | jq -r '.[0]')")
replay="$source/$folder/skills/statechart/scripts/test"
spec="$replay/corpus/Login"
JAVA="$replay/java.ts" TLA2TOOLS=tla2tools.jar STATECHART_REPLAY="$spec" \
  exits 0 "$installed/scripts/statechart" "$spec/Login.tla" --view "$spec/view.mjs" --out "$HOME/chart"
same "the installed statechart writes the committed report" "$(< "$spec/report.md")" "$(< "$HOME/chart/report.md")"
same "the installed statechart writes the committed chart" "$(< "$spec/chart.mmd")" "$(< "$HOME/chart/chart.mmd")"

cp "$CONFIG" "$HOME/enabled.json"
configure '.plugins += ["-pstack"]'
exits 1 reload --timeout 5000
contains "readiness reports a disabled plugin" "pstack is not installed" "$output"
same "disabling removes the commands" '[]' "$(list command '.name | select(startswith("pstack:"))')"
same "disabling removes the agents" '[]' "$(list agent '.id | select(startswith("pstack/"))')"

cp "$HOME/enabled.json" "$CONFIG"
exits 0 reload
exits 2 node "$PKG/scripts/check-readiness.mjs" --directory "$PROJECT" --server http://127.0.0.1:9
