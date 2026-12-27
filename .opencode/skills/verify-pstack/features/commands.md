# Run a bundled skill

A user starts any bundled skill from the prompt. OpenCode attaches the skill's text to the message, and the model receives it together with the user's request.

## Sub-features

- `command-slash` runs a skill with `/pstack:<id>`.
- `command-no-request` sends `Follow the <id> skill.` when the user types no request.
- `command-alias` offers the same skill as `/<id>` when that name is free.
- `command-mention` attaches a skill with `@<id>`.
- `command-delivery` sends the full bundled skill text to the model.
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

**No request.** Pick the command from the menu, type only spaces and submit. The message and the reply both say `Follow the how skill.`

```sh
$V tui "$R" type '/pstack:ho'
$V tui "$R" wait '/pstack:how +'
$V tui "$R" key Enter
$V tui "$R" type '  '
$V tui "$R" key Enter
$V tui "$R" wait 'Scripted reply to: Follow the how skill\.'
$V tui "$R" show command-no-request
```

**Bare alias.** Type the bare name. The menu lists `/how` with `Run the how skill`.

```sh
$V tui "$R" type '/how'
$V tui "$R" wait '/how  +Run the how skill'
$V tui "$R" show command-alias
$V tui "$R" key C-u
```

**Mention.** Pick the skill from the `@` menu, then submit. The new message has its own `skill  how` chip.

```sh
$V tui "$R" type '@how'
$V tui "$R" wait '@how .*skill'
$V tui "$R" key Enter
$V tui "$R" type 'mention probe'
$V tui "$R" key Enter
$V tui "$R" wait 'Scripted reply to: .*mention probe'
$V tui "$R" show command-mention
```

**Delivery.** Compare what the model received with the shipped file. It prints `true` twice, once for each message.

```sh
$V sh "$R" command-delivery <<'EOF'
body=$(awk 'fences == 2; /^---$/ { fences++ }' "$PKG/skills/how/SKILL.md")
jq --arg body "$body" 'select(.tools | length > 0) | .messages[-1].content
  | select(endswith("slash probe") or endswith("mention probe")) | contains($body)' "$EVIDENCE/requests.jsonl"
EOF
```

**Project override.** Add a project skill with the same ID, reload and run the command. The last step prints `true`: the model received the project's text.

```sh
$V sh "$R" command-override <<'EOF'
. "${VERIFY%.mjs}/lib.sh"
mkdir -p .opencode/skills/how
printf -- '---\nname: how\ndescription: Project override\n---\nPROJECT HOW\n' > .opencode/skills/how/SKILL.md
reload
EOF
$V tui "$R" type '/pstack:how override probe'
$V tui "$R" key Enter
$V tui "$R" wait 'Scripted reply to: override probe'
$V sh "$R" command-override-delivery <<'EOF'
jq 'select(.tools | length > 0) | .messages[-1].content
  | select(endswith("override probe")) | contains("PROJECT HOW")' "$EVIDENCE/requests.jsonl"
EOF
```

**Aliases off.** Set the option and reload. `/pstack:how` is listed and `/how` is not.

```sh
$V sh "$R" command-aliases-off <<'EOF'
. "${VERIFY%.mjs}/lib.sh"
configure '.plugins = [{package: .plugins[0], options: {bareAliases: false}}]'
reload
list command '.name | select(. == "how" or . == "pstack:how")'
EOF
```

## Gotchas

- Before the first message, the menu is narrow and cuts off descriptions. Wait for the name only, such as `/how +`.
- The first `Enter` after `@how` accepts the menu item. It does not submit the message.
- OpenCode also asks the model for a session title. Those requests have no tools, so filter them out.
- Some skills, such as `poteto-mode`, are hidden from the model's own skill list by design. Their commands still work.
- A bare alias is missing when another command already has that name. That is by design.
