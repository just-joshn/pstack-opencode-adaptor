# Configure models and seats

A user chooses a model for each pstack role. Setup previews the choice, writes it to the OpenCode config and a role file, and refuses choices that cannot work. Repair moves old read-only reviewers somewhere safe.

## Sub-features

- `setup-plan` suggests a variant within a reasoning budget.
- `setup-preview` shows the role file and writes nothing.
- `setup-refuse` rejects an agent that cannot do its role and writes nothing.
- `setup-apply` writes the config and `rules/pstack-models.md`, and the seats become live agents.
- `setup-judge` keeps a configured judge read-only on its own model.
- `setup-repair` moves a native reviewer into the plugin's options.

## How to get to it (user POV)

- Run `/pstack:setup-pstack` and answer its questions. The agent then runs `src/setup.mjs` with `--preview` and `--apply`.
- Run `src/setup.mjs` with `--repair` from a terminal, as the README describes.

## Driving it with verify.mjs

Preconditions:

- A fresh run with a passing doctor.
- `fixtures/plan.json` has a valid plan with the seats `main`, `other` and `judge`.

**Plan.** Ask the planning tool about a model above the effort limit. Without a target it reports `Choose an effort at or below xhigh`. With a `medium` target it returns `fixture/reasoner#medium`.

```sh
$V sh "$R" setup-plan <<'EOF'
opencode run 'CALL execute {"code":"return await tools.pstack.model_plan({ seats: [{ model: \"fixture/reasoner#max\" }, { model: \"fixture/reasoner#max\", target: \"medium\" }] })"}'
EOF
```

**Preview.** Preview the plan. It prints nine role lines and exits `0`. The config is unchanged and there is no `rules` folder.

```sh
$V sh "$R" setup-preview <<'EOF'
cp "$CONFIG" "$HOME/before.json"
node "$PKG/src/setup.mjs" "$CONFIG" "$PLUGIN" --preview < "$FIXTURES/plan.json"; echo "exit $?"
cmp "$CONFIG" "$HOME/before.json" && echo "config unchanged"
test ! -e "$(dirname "$CONFIG")/rules" && echo "no rules folder"
EOF
```

**Refuse.** Give a coding role to the read-only judge. Setup exits `1` with `pstack/readonly/judge cannot serve bug-fix`, and the config is unchanged.

```sh
$V sh "$R" setup-refuse <<'EOF'
jq '.roles["bug-fix"] = ["pstack/readonly/judge"]' "$FIXTURES/plan.json" > "$HOME/bad.json"
node "$PKG/src/setup.mjs" "$CONFIG" "$PLUGIN" --apply < "$HOME/bad.json"; echo "exit $?"
cmp "$CONFIG" "$HOME/before.json" && echo "config unchanged"
EOF
```

**Apply.** Apply the plan and reload. The role file matches the preview. The live agents are `main` on `reasoner` `medium`, `other` on `scripted`, and `judge` on `reasoner` `low`.

```sh
$V sh "$R" setup-apply <<'EOF'
node "$PKG/src/setup.mjs" "$CONFIG" "$PLUGIN" --apply < "$FIXTURES/plan.json"; echo "exit $?"
cat "$(dirname "$CONFIG")/rules/pstack-models.md"
opencode api location.reload
node "$PKG/scripts/check-readiness.mjs" --directory "$PROJECT"
opencode api agent.list --param "location[directory]=$PROJECT" | jq -c '.data[] | select(.id | test("^pstack/.+/")) | {id, mode, model}'
EOF
```

**Judge.** Delegate a write to the new judge. `judge.txt` does not exist, and the judge's requests show `low` effort and `glob,grep,read`.

```sh
$V sh "$R" setup-judge <<'EOF'
opencode run 'CALL subagent {"agent":"pstack/readonly/judge","description":"Judge","prompt":"CALL write {\"path\":\"judge.txt\",\"content\":\"x\"}"}'
test ! -e judge.txt && echo "judge.txt is absent"
jq -r 'select(.model == "reasoner") | "\(.reasoning_effort) \([.tools[].function.name] | sort | join(","))"' "$EVIDENCE/requests.jsonl" | sort -u
EOF
```

**Repair.** Add a native reviewer, as an old setup did. Readiness exits `1` and names it. After `--repair`, readiness exits `0`, and the reviewer is under `readonlyAgents` and not under `agents`.

```sh
$V sh "$R" setup-repair <<'EOF'
jq '.agents["pstack/readonly/old"] = {mode: "subagent", model: "fixture/scripted"}' "$CONFIG" > "$HOME/next.json"
cp "$HOME/next.json" "$CONFIG"
opencode api location.reload
node "$PKG/scripts/check-readiness.mjs" --directory "$PROJECT"; echo "readiness before: $?"
node "$PKG/src/setup.mjs" "$CONFIG" "$PLUGIN" --repair; echo "repair: $?"
opencode api location.reload
node "$PKG/scripts/check-readiness.mjs" --directory "$PROJECT"; echo "readiness after: $?"
jq -c '{agents: (.agents | keys), readonlyAgents: (.plugins[0].options.readonlyAgents | keys)}' "$CONFIG"
EOF
```

## Gotchas

- The interactive part of `/pstack:setup-pstack` needs a real model. These steps prove the tool and the helper that it calls.
- Setup matches the package string exactly. Use `$PLUGIN`, not `$PKG`.
- `--preview` and `--apply` read the plan from standard input. `--repair` does not.
- A new seat is not live until the location reloads.
