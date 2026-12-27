# Delegate to pstack agents

A session hands work to a pstack agent. Writers get pstack's instructions and can edit files. Read-only agents can only look at files. A pstack seat that is not registered cannot run.

## Sub-features

- `delegate-menu` offers the four pstack agents in the TUI.
- `delegate-writer` lets `pstack/poteto-agent` write, after it gets its instructions.
- `delegate-readonly` gives `pstack/readonly` only `glob`, `grep` and `read`.
- `delegate-bootstrap` gives `pstack/bootstrap` no tools.
- `delegate-unregistered` refuses a pstack seat that is missing from `roleSeats`.
- `delegate-misnamed` refuses a native agent with an invalid pstack seat name.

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

**Writer.** Delegate a file write. `writer.txt` contains `from writer`. The child was told to read `worker.md`, the OpenCode adapter and the `poteto-mode` skill, each with a path in `$PKG`.

```sh
$V sh "$R" delegate-writer <<'EOF'
. "${VERIFY%.mjs}/lib.sh"
write='CALL write {"path":"writer.txt","content":"from writer"}'
delegate pstack/poteto-agent "$write"
cat writer.txt; echo
child "$write" | jq -r '.messages[].content' | grep -E '^Read /|SKILL.md` *, read /'
EOF
```

**Read-only.** Delegate the same write, then a read. `reader.txt` is absent, the agent was offered `glob,grep,read`, and the read returns `sample contents`.

```sh
$V sh "$R" delegate-readonly <<'EOF'
. "${VERIFY%.mjs}/lib.sh"
write='CALL write {"path":"reader.txt","content":"from reader"}'
delegate pstack/readonly "$write"
absent "reader.txt is absent" reader.txt
child "$write" | tools
delegate pstack/readonly 'CALL read {"path":"sample.txt"}'
jq -r '.messages[-1] | select(.role == "tool") | .content' "$EVIDENCE/requests.jsonl" | grep 'sample contents'
EOF
```

**Bootstrap.** Delegate to the idle agent. The last line is `tools=` with nothing after it: the agent ran and was offered no tools.

```sh
$V sh "$R" delegate-bootstrap <<'EOF'
. "${VERIFY%.mjs}/lib.sh"
delegate pstack/bootstrap 'bootstrap probe'
request=$(child 'bootstrap probe') && echo "tools=$(tools <<< "$request")"
EOF
```

**Unregistered seat.** Define a pstack seat in `agents` without adding it to `roleSeats`. The delegation is refused with `Add pstack/poteto-agent/ghost to options.roleSeats`, and `ghost.txt` is absent.

```sh
$V sh "$R" delegate-unregistered <<'EOF'
. "${VERIFY%.mjs}/lib.sh"
configure '.agents["pstack/poteto-agent/ghost"] = {mode: "subagent", model: "fixture/scripted"}'
reload
delegate pstack/poteto-agent/ghost 'CALL write {"path":"ghost.txt","content":"x"}'
absent "ghost.txt is absent" ghost.txt
EOF
```

**Misnamed seat.** Define a native agent with a capital letter in its seat name. Readiness exits `1`, because it is also a native reviewer. The delegation is refused with `Rename pstack/readonly/Ghost`, and `capital.txt` is absent.

```sh
$V sh "$R" delegate-misnamed <<'EOF'
. "${VERIFY%.mjs}/lib.sh"
configure '.agents["pstack/readonly/Ghost"] = {mode: "subagent", model: "fixture/scripted"}'
reload; echo "readiness: $?"
delegate pstack/readonly/Ghost 'CALL write {"path":"capital.txt","content":"x"}'
absent "capital.txt is absent" capital.txt
EOF
```

## Gotchas

- OpenCode puts `You are a subagent spawned by another session.` on the line before the child's prompt. The `child` helper allows for it.
- pstack's own instructions reach the child in a separate `user` message, not in the `system` message.
- Children run in the background. `opencode run` waits for them, and the parent gets the result in a later turn. The first `Tool result` line only says that the child started.
- A seat that no config defines fails with `Unknown agent`. That is OpenCode's error, not pstack's refusal. Define the seat in `agents` to test pstack.
- The scripted model can call a tool that was never offered, and the call fails. Check the tools in `requests.jsonl` as well, because that is what a real model sees.
- `pstack/comment-sicko` can edit files by design.
