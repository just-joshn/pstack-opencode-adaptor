# Configure models

A user chooses a model for each pstack role. Setup previews the choice, writes it to the OpenCode config and a role file, and refuses a choice that cannot work. Repair moves read-only reviewers from an older setup into the plugin's options. Setup does not know which models exist, so the readiness check names an agent whose model is unavailable.

## Sub-features

- `setup-plan` suggests a variant within a reasoning budget.
- `setup-preview` shows the role file and writes nothing.
- `setup-refuse` rejects an agent that cannot do its role and writes nothing.
- `setup-apply` writes the config and `rules/pstack-models.md`, and the seats become live agents.
- `setup-judge` keeps a configured judge read-only and on its own variant.
- `setup-repair` moves a native reviewer into the plugin's options.
- `setup-unavailable` applies a model that the catalog does not have, and readiness names the agent and the model.

## How to get to it (user POV)

- Run `/pstack:setup-pstack` and answer its questions. The agent then calls the planning tool and runs `src/setup.mjs` with `--preview` and `--apply`.
- Run `src/setup.mjs` with `--repair` from a terminal, as the README describes.
- Run `scripts/check-readiness.mjs` after setup and reload.

## Driving it with verify.mjs

Preconditions:

- A fresh run with a passing doctor.

**Plan.** Ask the planning tool about a variant above the effort limit. Without a target it reports `Choose an effort at or below xhigh.` With the target `medium` it returns `fixture/reasoner#medium`.

```sh
$V sh "$R" setup-plan <<'EOF'
opencode run 'CALL execute {"code":"return await tools.pstack.model_plan({ seats: [{ model: \"fixture/reasoner#max\" }, { model: \"fixture/reasoner#max\", target: \"medium\" }] })"}'
EOF
```

**Preview.** Preview a plan. It prints the role file with nine roles and exits `0`. The config is unchanged and there is no role file.

```sh
$V sh "$R" setup-preview <<'EOF'
. "${VERIFY%.mjs}/lib.sh"
jq -n '["feature, refactoring", "bug-fix", "perf-issue", "hillclimb", "judgment and prose", "arena runners",
    "swarm workers", "interrogate reviewers"] as $writers
  | {budget: "small",
     roles: ({"arena cross-judge pool": ["pstack/readonly/judge"]}
       + ($writers | map({(.): ["pstack/poteto-agent/main"]}) | add)),
     models: {"pstack/poteto-agent/main": "fixture/reasoner#medium", "pstack/readonly/judge": "fixture/reasoner#low"}}' \
  > "$HOME/plan.json"
cp "$CONFIG" "$HOME/before.json"
setup --preview < "$HOME/plan.json"; echo "exit $?"
cmp "$CONFIG" "$HOME/before.json" && echo "config unchanged"
absent "no role file" "$(dirname "$CONFIG")/rules/pstack-models.md"
EOF
```

**Refuse.** Give a coding role to the read-only judge. Setup exits `1` with `pstack/readonly/judge cannot serve bug-fix`, and the config is unchanged.

```sh
$V sh "$R" setup-refuse <<'EOF'
. "${VERIFY%.mjs}/lib.sh"
jq '.roles["bug-fix"] = ["pstack/readonly/judge"]' "$HOME/plan.json" > "$HOME/bad.json"
setup --apply < "$HOME/bad.json"; echo "exit $?"
cmp "$CONFIG" "$HOME/before.json" && echo "config unchanged"
EOF
```

**Apply.** Apply the plan and reload. The role file matches the preview. The live seats are `main` on `reasoner medium` and `judge` on `reasoner low`.

```sh
$V sh "$R" setup-apply <<'EOF'
. "${VERIFY%.mjs}/lib.sh"
setup --apply < "$HOME/plan.json"; echo "exit $?"
cat "$(dirname "$CONFIG")/rules/pstack-models.md"
reload
list agent 'select(.id | test("^pstack/.+/")) | "\(.id) \(.model.id) \(.model.variant)"'
EOF
```

**Judge.** Delegate a write to the new judge. `judge.txt` is absent, and the judge's request has `low` effort and `glob,grep,read`.

```sh
$V sh "$R" setup-judge <<'EOF'
. "${VERIFY%.mjs}/lib.sh"
write='CALL write {"path":"judge.txt","content":"x"}'
delegate pstack/readonly/judge "$write"
absent "judge.txt is absent" judge.txt
child "$write" | jq -r .reasoning_effort
child "$write" | tools
EOF
```

**Repair.** Add a native reviewer, as an older setup did. Readiness exits `1` and names it. After `--repair`, readiness exits `0`, and the reviewer is under `readonlyAgents` and not under `agents`.

```sh
$V sh "$R" setup-repair <<'EOF'
. "${VERIFY%.mjs}/lib.sh"
configure '.agents["pstack/readonly/old"] = {mode: "subagent", model: "fixture/scripted"}'
reload; echo "readiness before: $?"
setup --repair; echo "repair: $?"
reload; echo "readiness after: $?"
jq -c '{agents: (.agents | keys), readonlyAgents: (.plugins[0].options.readonlyAgents | keys)}' "$CONFIG"
EOF
```

**Unavailable model.** Apply a plan with a model that does not exist. Setup exits `0`. Readiness exits `1` with `pstack/poteto-agent/main uses fixture/nope#zzz`. Apply the first plan again, and readiness exits `0`.

```sh
$V sh "$R" setup-unavailable <<'EOF'
. "${VERIFY%.mjs}/lib.sh"
jq '.models["pstack/poteto-agent/main"] = "fixture/nope#zzz"' "$HOME/plan.json" > "$HOME/missing.json"
setup --apply < "$HOME/missing.json"; echo "setup: $?"
reload --timeout 5000; echo "readiness before: $?"
setup --apply < "$HOME/plan.json"; echo "setup again: $?"
reload; echo "readiness after: $?"
EOF
```

## Gotchas

- The questions that `/pstack:setup-pstack` asks need a real model. These steps prove the tool and the script that it uses.
- Setup matches the package string in the config exactly. Pass `$PLUGIN`, not `$PKG`. The `setup` helper does this.
- `--preview` and `--apply` read the plan from standard input. `--repair` does not.
- A new seat is not live until `reload`.
- Readiness waits until its deadline before it reports an unavailable model. Without `--timeout`, that takes 30 seconds.
