# Run a bundled skill

A user starts any bundled skill from the prompt. OpenCode attaches the skill's text to the message, and the model receives it together with the user's request.

## Sub-features

- `command-slash` runs a skill with `/pstack:<id>`.
- `command-alias` offers the same skill as `/<id>` when that name is free.
- `command-mention` attaches a skill with `@<id>`.
- `command-delivery` sends the bundled skill text to the model.
- `command-override` uses the project's own skill when it has the same ID.
- `command-aliases-off` removes the bare aliases with `bareAliases: false`.

## How to get to it (user POV)

- Type `/pstack:` in the TUI prompt and pick a skill.
- Type `/` and the skill's bare name.
- Type `@` and the skill's name anywhere in a message.

## Driving it with verify.mjs

Preconditions:

- A fresh run with a passing doctor.

**Slash command.** Submit a skill command. The message shows a `skill  how` chip, and the reply repeats the request without the command.

```sh
$V tui "$R" start
$V tui "$R" type '/pstack:how slash probe'
$V tui "$R" key Enter
$V tui "$R" wait 'Scripted reply to: slash probe'
$V tui "$R" show command-slash
```

**Bare alias.** Type part of the bare name. The menu lists both `/how` and `/pstack:how`.

```sh
$V tui "$R" type '/how'
$V tui "$R" wait '/how  +Run the how skill'
$V tui "$R" show command-alias
$V tui "$R" key C-u
```

**Mention.** Pick the skill from the `@` menu. The new message has its own `skill  how` chip.

```sh
$V tui "$R" type '@how'
$V tui "$R" wait '@how .*skill'
$V tui "$R" key Enter
$V tui "$R" type 'mention probe'
$V tui "$R" key Enter
$V tui "$R" wait 'Scripted reply to: .*mention probe'
$V tui "$R" show command-mention
```

**Delivery.** Compare what the model received with the shipped file. Both probes print `true`.

```sh
$V sh "$R" command-delivery <<'EOF'
body=$(sed '1,/^---$/d' "$PKG/skills/how/SKILL.md" | sed '1,/^---$/d')
for probe in 'slash probe' 'mention probe'; do
  jq -s --arg body "$body" --arg probe "$probe" \
    'any(.[]; (.tools | length > 0) and (.messages[-1].content | contains($body) and endswith($probe)))' \
    "$EVIDENCE/requests.jsonl"
done
EOF
```

**Project override.** Add a project skill with the same ID, reload and run the same command. The last line is `1`: the model received the project's text.

```sh
$V sh "$R" command-override <<'EOF'
mkdir -p .opencode/skills/how
printf -- '---\nname: how\ndescription: Project override\n---\nPROJECT HOW\n' > .opencode/skills/how/SKILL.md
opencode api location.reload
node "$PKG/scripts/check-readiness.mjs" --directory "$PROJECT"
EOF
$V tui "$R" type '/pstack:how override probe'
$V tui "$R" key Enter
$V tui "$R" wait 'Scripted reply to: override probe'
$V sh "$R" command-override-delivery \
  'jq -r ".messages[-1].content" "$EVIDENCE/requests.jsonl" | grep "override probe" -B 20 | grep -c "PROJECT HOW"'
```

**Aliases off.** Set the option and reload. `namespaced` is the number of bundled skills, and `bare` is empty.

```sh
$V sh "$R" command-aliases-off <<'EOF'
jq '.plugins = [{package: .plugins[0], options: {bareAliases: false}}]' "$CONFIG" > "$HOME/next.json"
cp "$HOME/next.json" "$CONFIG"
opencode api location.reload
node "$PKG/scripts/check-readiness.mjs" --directory "$PROJECT"
opencode api command.list --param "location[directory]=$PROJECT" | jq -c '[.data[].name]
  | (map(select(startswith("pstack:")) | ltrimstr("pstack:"))) as $ids
  | {namespaced: ($ids | length), bare: map(select(. as $name | $ids | index($name)))}'
EOF
```

## Gotchas

- The first `Enter` after `@how` accepts the menu item. It does not submit the message.
- OpenCode puts the skill text and the user's request in one message, with the request last.
- OpenCode also asks the model for a session title. Those requests have no tools, so filter them out.
- Some skills, such as `poteto-mode`, are hidden from the model's own skill list by design. Their commands still work.
