---
name: verify-worktree-audit
description: Check that the worktree audit never reports a worktree as unused while a chat uses it. Use before and after any change to harness/pstack/opencode/scripts/worktree-sessions.mjs, or when OpenCode changes how it pages sessions, pages messages, or delivers queued prompts.
---

# Verify the worktree audit

`worktree-audit.sh` marks worktrees `safe` to delete. It gets chat activity from `worktree-sessions.mjs`, which makes many separate requests to a server where chats keep working. This check covers what happens when a chat acts between two of those requests.

**Promise:** if a recent chat used a worktree when the audit started, the audit does not print `none` for that worktree.

**Harm if broken:** a clean, merged worktree is marked `safe`, and a cleanup can delete it while a chat still needs it.

The promise has three rules, one for each way a chat uses a worktree:

| Rule in `WorktreeAudit.tla`     | A recent chat that is noticed                                                   |
| ------------------------------- | ------------------------------------------------------------------------------- |
| `ChatInTreeIsNoticed`           | Its directory is in the worktree.                                               |
| `MessageAboutTreeIsNoticed`     | It runs elsewhere, and a message names the worktree.                            |
| `WaitingItemAboutTreeIsNoticed` | It has an undelivered prompt that names the worktree, or a queued move into it. |

## Does your change need this check?

Yes, if it touches one of these parts of `harness/pstack/opencode/scripts/worktree-sessions.mjs`:

| Code                                                                                                                     | In the model                                                         |
| ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| The `paged("session.list", ...)` call at the end: its `limit=` and `order=`, and the `longestPage` rule that ends paging | `AuditListsSessions`, `SessionLimit`, `ListOrder`, `StopOnShortPage` |
| `record`                                                                                                                 | `InTree`, `ChecksLocation`, `recent`                                 |
| `scanSession`, and the order of its two `paged` calls                                                                    | `AuditReadsMessages`, `AuditReadsInbox`, `ScanOrder`                 |
| `paged`                                                                                                                  | `LimitOnEveryPage`, `FollowSessionPages`, `FollowMessagePages`       |
| `note`                                                                                                                   | `noted`                                                              |
| `api`                                                                                                                    | One call is one step                                                 |

The server steps describe OpenCode 2.6.7: `SessionStore.list` and `messages` in `packages/core/src/session/store.ts`, and `InboxDelivered`, `Moved` and the `time_updated` stamps in `packages/core/src/session/projector.ts` of `anomalyco/opencode`.

## Run

```sh
node .opencode/skills/verify-worktree-audit/check.mjs
```

It takes about 20 seconds and needs Node 22.18 or later. It uses `mise` to install TLC 1.7.4 and Java 25, which needs network access the first time. Without `mise`, set `TLA2TOOLS` to that `tla2tools.jar` and `JAVA` to a Java 11 or later binary.

The check has two halves:

- **Model:** TLC tries every order of steps in `WorktreeAudit.tla`. `WorktreeAudit.cfg` describes the code as it is now.
- **Code:** `simulated-server.mjs` answers the real `worktree-sessions.mjs` from memory and runs one server step before each request in turn. This half reads your working tree, so it sees your change before you update the model.

## Read the result

| Exit | Meaning                                                                     |
| ---- | --------------------------------------------------------------------------- |
| 0    | Every rule holds.                                                           |
| 1    | Only findings listed in `known` in `check.mjs` break. There are none today. |
| 2    | A line says `UNEXPECTED`, or the check stopped with an error.               |

For an `UNEXPECTED` line, compare its two verdicts:

- **`model holds, code breaks`:** your change broke the promise. The check prints the requests in order, with the server step marked `*`. Follow them through `worktree-sessions.mjs`. If they match the code, it is a real bug. Fix the code.
- **`model breaks, code holds`:** the code is better than the model says. Update the model as described below.
- **Both break and the line is not `known`:** the model already describes your change, and the change is unsafe.
- **Both hold on a `known` line:** the finding is fixed. Remove it from `known` in `check.mjs`.
- **A line under "The model can pass":** the model lost its ability to pass or to fail. Undo your last edit to `WorktreeAudit.tla`.

If the printed requests cannot happen on a real server, the simulation is wrong, not the audit. Check `simulated-server.mjs` against the OpenCode source files above.

To see a model result as a path in plain words, load the pstack `/statechart` skill and give it `WorktreeAudit.tla` with `WorktreeAudit.cfg`. The model has more states than `/statechart` draws in full, so it shows the shortest path to each broken rule.

## Past findings

There are no open findings. Version 4.2.3 fixed the first two, and 4.2.7 fixed the third. The check fails if one returns. All three were reproduced on a real OpenCode 2.6.7 server.

1. **A prompt delivered between two reads was missed.** `scanSession` read a chat's messages and then its inbox. Delivery moves a prompt from the inbox to the messages, so a prompt delivered between the reads was in neither result. `scanSession` now reads the inbox first.
2. **A chat that became active between two session pages was missed.** `session.list` was read newest first. Activity moved a chat to the front, behind the cursor. The audit now reads with `order=asc`, so activity moves a chat ahead of the cursor.
3. **The newest chats were missed in a project with more than 250 sessions.** The audit sent `limit=200` with the first `session.list` page only. The cursor keeps the order and the project, but not the limit, so the next page had OpenCode's default of 50. The audit took that shorter page as the last one. `paged` now sends the same parameters with every page. Until 4.2.7, this check gave every page the same size, so it could not see the problem. `npm run verify -- worktree-audit` now repeats this case on a real server.

With `order=asc`, active chats keep adding pages. The audit stops after a page shorter than the longest one, because that page held every session ahead of the cursor. That is true only while every page has the same limit. The model limits server steps, so it cannot show endless paging. The test "a session that stays active between session pages still holds its worktree" in `scripts/test-worktree-audit.mjs` covers it.

## Update the model after an intended change

1. Change `WorktreeAudit.cfg` to describe the new code: `ListOrder`, `ScanOrder`, `LimitOnEveryPage`, or a `Follow...` value. If the code has a new kind of read, add an action for it to `WorktreeAudit.tla`. Keep one `api()` call as one action.
2. If the audit calls a new operation or parameter, add it to `simulated-server.mjs` from the OpenCode source.
3. If the code breaks a rule and the fix must wait, add the rule to `known` in `check.mjs` and describe the finding in this file. Remove both when it is fixed.
4. Run the check. Every line must say `ok`.
5. For a new guard, add a variant without it to `variants` in `check.mjs`, and confirm that the variant breaks a rule.

Do not weaken a rule to make the check pass.

## Bounds and assumptions

- The model has 4 sessions, pages of 1, 2 or 4 sessions, a default page of 1 session, pages of 1 message, up to 2 earlier messages in the chat, and 2 server steps during an audit. The code half runs 1 server step.
- One worktree and one chat that uses it. `note` never clears a result, and it keeps worktrees apart.
- Every chat is recent, and no two updates share a millisecond.
- Not covered: text matching in `mentions` and `evidence`, the search of older chats, sessions that are created, deleted, reverted or moved to another project during the audit, cancelled prompts, failed requests, and the buckets in `worktree-audit.sh`. `npm run test:helpers` tests several of these with fixed data.
- Activity that starts after the audit starts is out of scope. The recheck in step 5 of `worktree-cleanup.md` is for that.

## Sync record

Last confirmed to describe `worktree-sessions.mjs` at blob `966ec56ffb2d`. The record is a blob because a squash merge replaces the branch commit. This finds the sync commit, which is the first commit with that blob, and lists later changes:

```sh
file=harness/pstack/opencode/scripts/worktree-sessions.mjs
sync=$(git log --reverse --format=%h --find-object=966ec56ffb2d -- "$file" | head -1)
git log --oneline "$sync..HEAD" -- "$file"
```

If a commit is listed, read its diff against the table above. After you confirm that the model and the simulation describe the new code, replace the blob in both places here with the output of `git rev-parse --short=12 "HEAD:$file"`.
