---
name: verify-pstack
description: Run the pstack plugin from this checkout in an isolated, real OpenCode with a scripted model. Use to prove that a change to harness/pstack/opencode works for users, to reproduce a plugin bug, or to compare a branch with main.
---

# Verify pstack

`npm run verify` drives every feature through the real TUI and CLI. `npm run verify -- setup` runs one. If no feature covers your change, add a check to `features/*.sh` and watch it fail without the change.

To explore or reproduce a bug by hand, start a run. `$V` alone prints every command.

```sh
V=.opencode/skills/verify-pstack/scripts/verify.mjs
R=$($V launch)
$V sh "$R" probe 'opencode run "CALL read {\"path\":\"sample.txt\"}"'
$V stop "$R"
```

- Never kill `opencode` by name. The user's own service has the same name.
- A registered command proves nothing about what it delivers. Check `$R/evidence/requests.jsonl`, which holds every model request.
- The model is scripted, so a pass does not show that a real model follows a skill's instructions. Report that as unverified.
