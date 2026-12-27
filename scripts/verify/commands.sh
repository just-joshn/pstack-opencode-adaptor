delivered() {
  jq -s --arg body "$1" --arg prompt "$2" \
    'any(.[]; (.tools | length > 0) and (.messages[-1].content | contains($body) and endswith($prompt)))' \
    "$EVIDENCE/requests.jsonl"
}
how=$(awk 'fences == 2; /^---$/ { fences++ }' "$PKG/skills/how/SKILL.md")

tui start
tui type '/pstack:how slash probe'
tui key Enter
tui wait 'Scripted reply to: slash probe'
same "a slash command sends the bundled skill" true "$(delivered "$how" 'slash probe')"

tui type '/pstack:ho'
tui wait '/pstack:how +'
tui key Enter
tui type '  '
tui key Enter
tui wait 'Scripted reply to: Follow the how skill\.'
same "a slash command with no request sends a default one" true "$(delivered "$how" 'Follow the how skill.')"

tui type '/how'
tui wait '/how  +Run the how skill'
tui key C-u
tui type '@how'
tui wait '@how .*skill'
# The first Enter accepts the menu item.
tui key Enter
tui type 'mention probe'
tui key Enter
tui wait 'Scripted reply to: .*mention probe'
same "a mention sends the bundled skill" true "$(delivered "$how" 'mention probe')"
tui show commands

mkdir -p .opencode/skills/how
printf -- '---\nname: how\ndescription: Project override\n---\nPROJECT HOW\n' > .opencode/skills/how/SKILL.md
reload
tui type '/pstack:how override probe'
tui key Enter
tui wait 'Scripted reply to: override probe'
same "a project skill overrides the bundled one" true "$(delivered 'PROJECT HOW' 'override probe')"

configure '.plugins = [{package: .plugins[0], options: {bareAliases: false}}]'
reload
names=$(list command .name)
same "every bundled skill keeps its namespaced command" "$(ls "$PKG/skills" | wc -l | tr -d ' ')" \
  "$(jq 'map(select(startswith("pstack:"))) | length' <<< "$names")"
same "bareAliases: false removes every bare alias" '[]' \
  "$(jq -c 'map(select(startswith("pstack:")) | ltrimstr("pstack:")) - (map(select(startswith("pstack:")) | ltrimstr("pstack:")) - .)' <<< "$names")"
