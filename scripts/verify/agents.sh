tui start
tui type '@pstack'
for agent in poteto-agent comment-sicko readonly bootstrap; do tui wait "@pstack/$agent +agent"; done
tui show agents

write='CALL write {"path":"writer.txt","content":"from writer"}'
delegate pstack/poteto-agent "$write"
same "a writer edits files" "from writer" "$(cat writer.txt)"
received=$(child "$write" | jq -r '.messages[].content')
contains "a writer is told to read worker.md" "Read $PKG/skills/poteto-mode/worker.md before anything else." "$received"
contains "a writer is told to read the adapter" "Read $PKG/docs/harness/opencode.md before" "$received"
contains "a writer gets the poteto-mode path" "read $PKG/skills/poteto-mode/SKILL.md instead" "$received"

write='CALL write {"path":"reader.txt","content":"from reader"}'
delegate pstack/readonly "$write"
absent "a read-only agent cannot write" reader.txt
same "a read-only agent sees only read tools" glob,grep,read "$(child "$write" | tools)"
contains "a read-only agent can read" "sample contents" \
  "$(delegate pstack/readonly 'CALL read {"path":"sample.txt"}' > /dev/null; tail -5 "$EVIDENCE/requests.jsonl")"

delegate pstack/bootstrap 'bootstrap probe'
same "the bootstrap agent has no tools" "" "$(child 'bootstrap probe' | tools)"

configure '.agents["pstack/poteto-agent/ghost"] = {mode: "subagent", model: "fixture/scripted"}'
reload
contains "an unregistered seat is refused" "Add pstack/poteto-agent/ghost to options.roleSeats" \
  "$(delegate pstack/poteto-agent/ghost 'CALL write {"path":"ghost.txt","content":"x"}' 2>&1)"
absent "an unregistered seat cannot write" ghost.txt

configure '.agents["pstack/readonly/Ghost"] = {mode: "subagent", model: "fixture/scripted"}'
exits 1 reload
contains "a seat with an invalid name is refused" "Rename pstack/readonly/Ghost" \
  "$(delegate pstack/readonly/Ghost 'CALL write {"path":"capital.txt","content":"x"}' 2>&1)"
absent "a seat with an invalid name cannot write" capital.txt
