---
name: verify-pstack
description: Drive the pstack OpenCode plugin from this checkout in an isolated, real OpenCode (TUI, CLI and API) with a scripted model, and capture evidence. Use to prove a change to harness/pstack/opencode works for users, to reproduce a plugin bug, or to compare a branch with main. Covers install, commands, agents, setup, readiness and the worktree audit.
---

# Verify pstack

`scripts/verify.mjs` starts a private OpenCode server that loads the plugin from this checkout. You then use the real TUI and CLI against it. The model is a local script, so runs are free and repeatable.

Pick a recipe from the [feature map](features/README.md) before you drive anything. Run every command from the repository root.

## Launch

Install the dependencies once, and again when `harness/pstack/opencode/package-lock.json` changes:

```sh
npm ci --prefix harness/pstack/opencode
```

You also need `opencode`, `tmux`, `jq`, Git and Bash on `PATH`. Start a run:

```sh
V=.opencode/skills/verify-pstack/scripts/verify.mjs
R=$($V launch)
```

`launch` returns after pstack is active, usually within 3 seconds, and prints the run folder. If your shell does not keep variables between calls, set `V` and `R` again each time. A failed launch prints the reason and the path to `server.log`.

To test a committed version the way users install it, pass a Git package. OpenCode copies and installs it, which needs access to the npm registry and takes about 10 seconds. Use this for a before/after comparison with `main`, or to prove packaging:

```sh
R=$($V launch "git+file://$PWD#main::path:harness/pstack/opencode")
```

Each run has its own port, home, config, data and tmux socket, so several runs can be live at once. A run never touches your real OpenCode service, sessions or credentials.

## Doctor

```sh
$V doctor "$R"
```

Run it first, and again whenever something looks wrong. It is read-only. It checks that the server belongs to this run, `opencode` has not changed version, exactly one pstack is active from the expected source, and every bundled skill has a `/pstack:` command. Any `FAIL` line means the run is not worth driving.

## Drive

**TUI.** This is what users touch. `wait` polls the screen, so never sleep.

```sh
$V tui "$R" start
$V tui "$R" type '/pstack:how explain sample.txt'
$V tui "$R" key Enter
$V tui "$R" wait 'Scripted reply to: explain'
$V tui "$R" show how-reply
```

**CLI, API and bundled scripts.** `sh` runs Bash in the fixture project and returns the script's exit status. Pass a quoted heredoc to avoid escaping:

```sh
$V sh "$R" read-file <<'EOF'
opencode run 'CALL read {"path":"sample.txt"}'
EOF
```

These variables are set inside `sh`:

| Variable    | Value                                                               |
| ----------- | ------------------------------------------------------------------- |
| `$PROJECT`  | The fixture Git repository, on `main`, with `sample.txt`            |
| `$CONFIG`   | The run's global `opencode.json`                                    |
| `$PLUGIN`   | The package string in `$CONFIG`                                     |
| `$PKG`      | The folder pstack loaded from: this checkout, or the installed copy |
| `$SERVER`   | The server URL. `opencode` in `sh` already uses it.                 |
| `$FIXTURES` | This skill's `fixtures/` folder                                     |
| `$EVIDENCE` | The evidence folder                                                 |
| `$HOME`     | The run's disposable home. Put scratch files here.                  |

After you edit `$CONFIG` or a skill file, reload and wait for pstack:

```sh
$V sh "$R" reload 'opencode api location.reload && node "$PKG/scripts/check-readiness.mjs" --directory "$PROJECT"'
```

**Scripted model.** A prompt with the line `CALL <tool> <json>` makes the model call that tool with those arguments, and then report the result. Any other prompt gets `Scripted reply to: <prompt>`. Nest a `CALL` inside a `subagent` prompt to script the child. The fixture models are `fixture/scripted` and `fixture/reasoner`, which has `low`, `medium`, `high` and `max` variants.

## Evidence

Everything goes to `$R/evidence/`:

- `<name>.txt`: each `sh` transcript (script, stdout, stderr, exit status) and each `tui show` screen. A reused name gets a number.
- `requests.jsonl`: every model request, with the messages and tools OpenCode sent. This is the strongest proof of what an agent received. `$V requests "$R"` prints a summary.
- `server.log`: the server's stderr.

Proof standards:

- Enter through the path a user would take. Reading `src/` or calling a function from it is not proof.
- Capture the action and the state after it. For a write, show the file. For a denial, show that the file is absent and quote the error.
- A registered command or agent proves nothing about what it delivers. Check `requests.jsonl`.
- Do not trust the name of a safe mode. For `setup.mjs --preview`, compare the config before and after.
- Compare with a run of `main` when you claim a fix.

The scripted model proves what OpenCode registers, delivers, allows and denies. It does not prove that a real model follows a skill's instructions. Report that as unverified. `scripts/test-sharpen.mjs` checks one skill with a real model, but it uses the user's credentials and can cost money, so ask first.

## Cleanup

```sh
$V stop "$R"
```

`stop` ends this run's tmux server and OpenCode process, deletes `$R/work` and keeps `$R/evidence`. Run it after every attempt, including failed ones. Never kill `opencode` by name: the user's own service has the same name. The evidence is in the system temp folder, so copy anything you need to keep.

## Helper

`scripts/verify.mjs` with no arguments prints all commands. It starts the server with `scripts/opencode-test-server.mjs`, which the adapter tests also use.
