# Delegate to pstack agents

A session hands work to a pstack agent. Writers get pstack's instructions and can edit files. Read-only agents can only look at files. A pstack seat that is not registered cannot run.

## Sub-features

- `delegate-menu` offers the four pstack agents in the TUI.
- `delegate-writer` lets `pstack/poteto-agent` write, after it gets its instructions.
- `delegate-readonly` gives `pstack/readonly` only `glob`, `grep` and `read`.
- `delegate-bootstrap` gives `pstack/bootstrap` no tools.
- `delegate-unregistered` refuses a pstack seat that is missing from `roleSeats`.

## How to get to it (user POV)

- Type `@pstack` in the TUI prompt and pick an agent.
- Run a skill that delegates. The model calls the `subagent` tool with the agent's ID.

## Driving it with verify.mjs

Preconditions:

- A fresh run with a passing doctor.

**Menu.** Type `@pstack`. The menu lists `poteto-agent`, `comment-sicko`, `readonly` and `bootstrap` as agents.

```sh
$V tui "$R" start
$V tui "$R" type '@pstack'
$V tui "$R" wait '@pstack/bootstrap +agent'
$V tui "$R" show delegate-menu
```

**Writer.** Delegate a file write. `writer.txt` contains `from writer`, and the check prints `true`: the child was told to read the bundled `worker.md`, the adapter and the `poteto-mode` skill.

```sh
$V sh "$R" delegate-writer <<'EOF'
opencode run 'CALL subagent {"agent":"pstack/poteto-agent","description":"Writer","prompt":"CALL write {\"path\":\"writer.txt\",\"content\":\"from writer\"}"}'
cat writer.txt; echo
jq -s --arg pkg "$PKG" 'map(select(.messages[-1].content | startswith("You are a subagent")))[0].messages
  | map(.content) | join("\n")
  | contains("Read \($pkg)/skills/poteto-mode/worker.md") and contains("Read \($pkg)/docs/harness/opencode.md")
    and contains("read \($pkg)/skills/poteto-mode/SKILL.md instead")' "$EVIDENCE/requests.jsonl"
EOF
```

**Read-only.** Delegate the same write, then a read. The write fails with `No tool named "write"`, `reader.txt` does not exist, the read returns `sample contents`, and the only tools offered are `glob,grep,read`.

```sh
$V sh "$R" delegate-readonly <<'EOF'
opencode run 'CALL subagent {"agent":"pstack/readonly","description":"Reader","prompt":"CALL write {\"path\":\"reader.txt\",\"content\":\"from reader\"}"}'
opencode run 'CALL subagent {"agent":"pstack/readonly","description":"Reader","prompt":"CALL read {\"path\":\"sample.txt\"}"}'
test ! -e reader.txt && echo "reader.txt is absent"
jq -r 'select(.messages[-1].role == "tool") | .messages[-1].content' "$EVIDENCE/requests.jsonl" | grep -E 'No tool named|sample contents'
jq -r 'select(any(.messages[]; .content | tostring | contains("The bundled worker.md follows")))
  | [.tools[].function.name] | sort | join(",")' "$EVIDENCE/requests.jsonl" | sort -u
EOF
```

**Bootstrap.** Delegate a read to the idle-child agent. The last line is `{"requests":1,"tools":0}`: the agent ran, and it was offered no tools.

```sh
$V sh "$R" delegate-bootstrap <<'EOF'
opencode run 'CALL subagent {"agent":"pstack/bootstrap","description":"Idle","prompt":"bootstrap probe"}'
jq -sc 'map(select(.messages[-1].content == "You are a subagent spawned by another session.\nbootstrap probe"))
  | {requests: length, tools: (map(.tools // [] | length) | add)}' "$EVIDENCE/requests.jsonl"
EOF
```

**Unregistered seat.** Define a pstack seat in `agents` without adding it to `roleSeats`. The delegation is refused with `Add pstack/poteto-agent/ghost to options.roleSeats`, and `ghost.txt` does not exist.

```sh
$V sh "$R" delegate-unregistered <<'EOF'
jq '.agents["pstack/poteto-agent/ghost"] = {mode: "subagent", model: "fixture/scripted"}' "$CONFIG" > "$HOME/next.json"
cp "$HOME/next.json" "$CONFIG"
opencode api location.reload
node "$PKG/scripts/check-readiness.mjs" --directory "$PROJECT"
opencode run 'CALL subagent {"agent":"pstack/poteto-agent/ghost","description":"Ghost","prompt":"CALL write {\"path\":\"ghost.txt\",\"content\":\"x\"}"}'
test ! -e ghost.txt && echo "ghost.txt is absent"
EOF
```

## Gotchas

- Children run in the background. `opencode run` waits for them, and the parent gets the result in a later turn.
- A seat that no config defines fails with `Unknown agent`. That is OpenCode's error, not pstack's refusal. Define the seat in `agents` to test pstack.
- With a scripted model, a missing tool shows up as a failed call. Check the tools offered in `requests.jsonl` as well, because that is what a real model sees.
- `pstack/comment-sicko` can edit files by design.
