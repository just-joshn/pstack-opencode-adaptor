---
name: verify-pstack
description: Drive the pstack OpenCode plugin from this checkout in an isolated, real OpenCode (TUI and CLI) with a scripted model, and capture evidence. Use to prove that a change to harness/pstack/opencode works for users, to reproduce a plugin bug, or to compare a branch with main. Covers slash commands, agents, model setup, install and readiness, and the worktree audit.
---

# Verify pstack

`scripts/verify.mjs` starts a private OpenCode server that loads the plugin from this checkout. You drive it through the real TUI and CLI. A local script plays the model, so runs are free and repeatable.

Run every command from the repository root.

## Start here

```sh
npm run verify
```

This drives all five mapped features at the same time, each in its own run, in about 20 seconds. It prints `PASS` or `FAIL` and a log path for each. `npm run verify -- setup agents` runs only those two.

Then choose what else you need:

- **You changed behavior that a check covers.** The passing check is your proof. Quote its log.
- **No check covers your change.** Add one to `scripts/verify/<feature>.sh` with the helpers in `scripts/verify/lib.sh`. Prove that it fails without your change by running it against the plugin on `main`. Your edited check runs, but the plugin comes from the commit:

  ```sh
  npm run verify -- --package "git+file://$PWD#main::path:harness/pstack/opencode" setup
  ```

- **You need to explore, reproduce a bug, or show a screen.** Drive a run by hand with the sections below and the [feature map](features/README.md).

## Launch

You need Node 22.18 or later, `opencode`, `tmux`, `jq`, `curl`, Git and Bash on `PATH`. CI runs these checks on Ubuntu for every pull request, against a copy that OpenCode installs from the pull request's commit. Install the plugin dependencies once, and again when `harness/pstack/opencode/package-lock.json` changes:

```sh
npm ci --prefix harness/pstack/opencode
```

Start a run:

```sh
V=scripts/verify.mjs
R=$($V launch)
```

`launch` returns when pstack is active, in a few seconds, and prints the run folder. The run already has a config, a fixture Git project and a model, so there is nothing to seed. If launch fails, it prints the plugin error and stops what it started.

If your shell tool does not keep variables between calls, note the printed folder and set `V` and `R` again in each call.

`$V launch "git+file://$PWD#main::path:harness/pstack/opencode"` runs a committed version instead. OpenCode installs it as it does for users, which needs the npm registry.

Each run has its own port, home, config, data and tmux socket. Several runs can be live at once, and none of them touches the user's OpenCode service, sessions or credentials.

## Doctor

```sh
$V doctor "$R"
```

Run it before you drive, and again when anything looks wrong. It is read-only and exits `1` if a line says `FAIL`. It checks that the server belongs to this run, that `opencode` has not changed version since launch, that exactly one pstack is active, and that every bundled skill has a `/pstack:` command. For a run launched from the checkout, it also checks that pstack loaded from there.

## Drive

**TUI.** `wait` polls the screen for up to 20 seconds, so never sleep.

```sh
$V tui "$R" start
$V tui "$R" type '/pstack:how explain sample.txt'
$V tui "$R" key Enter
$V tui "$R" wait 'Scripted reply to: explain sample.txt'
$V tui "$R" show how-reply
```

**CLI and bundled scripts.** `sh` runs Bash in the fixture project, saves a transcript and returns the script's exit status. Use a quoted heredoc so that nothing needs escaping:

```sh
$V sh "$R" read-file <<'EOF'
opencode run 'CALL read {"path":"sample.txt"}'
EOF
```

Inside `sh`, `opencode` already talks to this run's server. These variables are set:

| Variable    | Value                                                               |
| ----------- | ------------------------------------------------------------------- |
| `$PROJECT`  | The fixture Git repository, on `main`, with `sample.txt`            |
| `$CONFIG`   | The run's global `opencode.json`                                    |
| `$PLUGIN`   | The package string in `$CONFIG`                                     |
| `$PKG`      | The folder pstack loaded from: this checkout, or the installed copy |
| `$EVIDENCE` | The evidence folder                                                 |
| `$HOME`     | A disposable home for scratch files                                 |

`. "${VERIFY%.mjs}/lib.sh"` adds the helpers that the checks use: `delegate <agent> <prompt>`, `child <prompt>` (the first request that child sent), `tools`, `configure <jq filter>`, `reload`, `list <command|agent> <jq filter>` and `setup`.

**Scripted model.** A prompt line `CALL <tool> <json>` makes the model call that tool. Any other prompt gets `Scripted reply to: <prompt>`. `fixture/scripted` is the default model. `fixture/reasoner` has the variants `low`, `medium`, `high` and `max`.

## Evidence

Everything is in `$R/evidence/`:

- `<name>.txt`: each `sh` transcript (script, stdout, stderr, exit status) and each `tui show` screen.
- `requests.jsonl`: every model request, with the messages and tools that OpenCode sent. `$V requests "$R"` prints a summary.
- `server.log`: the server's stderr.
- `<feature>.log`: the output of an `npm run verify` check.

What counts as proof:

- Use the path that a user takes. Calling a function from `src/` is not proof.
- Capture the action and the state after it. For a write, show the file. For a refusal, quote the error and show that the file is absent.
- A registered command or agent proves nothing about what it delivers. Check `requests.jsonl`.
- `setup.mjs --preview` promises to write nothing. Compare the config before and after instead of trusting the name.
- The scripted model shows what OpenCode registers, delivers, allows and denies. It cannot show that a real model follows a skill's instructions. Report that as unverified.

## Cleanup

```sh
$V stop "$R"
```

`stop` ends this run's OpenCode and tmux, deletes `$R/work` and keeps `$R/evidence`. Run it after every attempt, including failed ones. `npm run verify` stops its own runs.

Never kill `opencode` by name, because the user's own service has the same name. Evidence is in the system temp folder. Copy what you need to keep.

## Helpers

- `scripts/verify.mjs` with no arguments prints every command.
- `scripts/verify/*.sh` are the checks, one per mapped feature.

When a feature changes, update its check and its page in the [feature map](features/README.md) in the same commit. `/maintain-verification-skill` audits the whole map.
