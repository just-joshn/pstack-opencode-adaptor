--------------------------- MODULE WorktreeAudit ---------------------------
(***************************************************************************)
(* The worktree audit reads sessions from a running OpenCode server while  *)
(* chats keep working.                                                     *)
(*                                                                         *)
(* Audit steps: harness/pstack/opencode/scripts/worktree-sessions.mjs.     *)
(* One audit step is one api() call, because each call is one server read. *)
(* Server steps: OpenCode 2.6.7, packages/core/src/session/projector.ts.   *)
(* One server step is one event transaction.                               *)
(*                                                                         *)
(* There is one worktree, "tree". The audit tracks worktrees separately.   *)
(* Every session is recent when the audit starts, so each one must count.  *)
(***************************************************************************)
EXTENDS Integers, Sequences, FiniteSets

CONSTANTS
  SessionCount,       \* sessions in the project
  SessionLimit,       \* the limit= parameter of session.list (200 in the code)
  LimitOnEveryPage,   \* paged() sends limit= with every page, not only the first
  MaxServerSteps,     \* server steps that can happen during one audit
  ListOrder,          \* the order= parameter of session.list
  ScanOrder,          \* the reads scanSession makes, in order
  FollowSessionPages, \* paged() follows cursor.next for session.list
  StopOnShortPage,    \* the session.list callback stops after a page shorter than longestPage
  FollowMessagePages, \* paged() follows cursor.next for session.message.list
  ChecksLocation      \* record() compares the session's directory

\* Values for ScanOrder. A TLC config cannot hold a sequence.
MessagesThenInbox == <<"messages", "inbox">>
InboxThenMessages == <<"inbox", "messages">>
MessagesOnly == <<"messages">>

\* Sessions on a page when the request has no limit=. OpenCode returns 50.
PageWithoutLimit == 1

Sessions == 1..SessionCount

VARIABLES
  \* The server.
  updated,      \* time.updated of each session
  location,     \* location.directory of each session: "tree" or "elsewhere"
  messages,     \* each session's messages, oldest first; TRUE names the tree
  inbox,        \* the undelivered item that names the tree: "none", "prompt", "move"
  serverSteps,  \* server steps so far
  \* The audit.
  phase,        \* "list", "scan" or "done"
  listAnchor,   \* time.updated in the session.list cursor, 0 on the first page
  longestPage,  \* the `longestPage` variable
  recent,       \* the `recent` array
  scanning,     \* index in `recent` of the session that scanSession reads
  read,         \* index in ScanOrder of the current read
  messageAnchor,\* message position in the session.message.list cursor, 0 on the first page
  noted,        \* note() has set tree.last
  \* Kept only to state the rules.
  atStart       \* how a session used the tree when the audit started

server == <<updated, location, messages, inbox>>
audit == <<phase, listAnchor, longestPage, recent, scanning, read, messageAnchor, noted>>
vars == <<server, serverSteps, audit, atStart>>

NamesTree(log) == \E i \in 1..Len(log) : log[i]

(***************************************************************************)
(* Start: one session may use the tree. A second one could only make the   *)
(* audit notice more, because note() never clears tree.last.               *)
(***************************************************************************)
Logs == UNION {[1..n -> BOOLEAN] : n \in 0..2}

Init ==
  /\ \E user \in Sessions, where \in {"tree", "elsewhere"}, log \in Logs,
        waiting \in {"none", "prompt", "move"} :
       /\ location = [s \in Sessions |-> IF s = user THEN where ELSE "elsewhere"]
       /\ messages = [s \in Sessions |-> IF s = user THEN log ELSE <<FALSE>>]
       /\ inbox = [s \in Sessions |-> IF s = user THEN waiting ELSE "none"]
       /\ atStart = [worksInTree |-> where = "tree",
                     messageNamesTree |-> NamesTree(log),
                     waitingItemNamesTree |-> waiting # "none"]
  /\ updated = [s \in Sessions |-> s]
  /\ serverSteps = 0
  /\ phase = "list"
  /\ listAnchor = 0
  /\ longestPage = 0
  /\ recent = <<>>
  /\ scanning = 1
  /\ read = 1
  /\ messageAnchor = 0
  /\ noted = FALSE

(***************************************************************************)
(* Server steps.                                                           *)
(***************************************************************************)
Stamp(s) == [updated EXCEPT ![s] = SessionCount + serverSteps + 1]

ServerStep ==
  /\ phase # "done"
  /\ serverSteps < MaxServerSteps
  /\ serverSteps' = serverSteps + 1
  /\ UNCHANGED <<audit, atStart>>

\* Any event that stamps time_updated, such as Step.Started or Renamed.
ChatIsActive(s) ==
  /\ ServerStep
  /\ updated' = Stamp(s)
  /\ UNCHANGED <<location, messages, inbox>>

\* InboxDelivered: one transaction deletes the inbox row and inserts the message.
\* It does not stamp time_updated.
PromptIsDelivered(s) ==
  /\ ServerStep
  /\ inbox[s] = "prompt"
  /\ inbox' = [inbox EXCEPT ![s] = "none"]
  /\ messages' = [messages EXCEPT ![s] = Append(@, TRUE)]
  /\ UNCHANGED <<updated, location>>

\* InboxDelivered and Moved in one publishAll: the queued move into the tree runs
\* and leaves a location-switched message.
MoveIsDelivered(s) ==
  /\ ServerStep
  /\ inbox[s] = "move"
  /\ inbox' = [inbox EXCEPT ![s] = "none"]
  /\ location' = [location EXCEPT ![s] = "tree"]
  /\ messages' = [messages EXCEPT ![s] = Append(@, TRUE)]
  /\ updated' = Stamp(s)

\* Moved without the inbox. The location-switched message keeps the previous directory.
ChatLeavesTree(s) ==
  /\ ServerStep
  /\ location[s] = "tree"
  /\ inbox[s] # "move"
  /\ location' = [location EXCEPT ![s] = "elsewhere"]
  /\ messages' = [messages EXCEPT ![s] = Append(@, TRUE)]
  /\ updated' = Stamp(s)
  /\ UNCHANGED inbox

(***************************************************************************)
(* Audit steps.                                                            *)
(***************************************************************************)
Before(a, b) == IF ListOrder = "desc" THEN updated[a] > updated[b]
                                      ELSE updated[a] < updated[b]

\* SessionStore.list: rows strictly past the cursor's time, as they are now.
PastAnchor == {s \in Sessions :
  \/ listAnchor = 0
  \/ IF ListOrder = "desc" THEN updated[s] < listAnchor ELSE updated[s] > listAnchor}

ListPage ==
  LET rank(s) == Cardinality({o \in PastAnchor : Before(o, s)}) + 1
      \* The cursor keeps the order and the project, but not the limit.
      limit == IF listAnchor = 0 \/ LimitOnEveryPage THEN SessionLimit ELSE PageWithoutLimit
      size == IF Cardinality(PastAnchor) < limit THEN Cardinality(PastAnchor) ELSE limit
  IN [i \in 1..size |-> CHOOSE s \in PastAnchor : rank(s) = i]

InTree(s) == ChecksLocation /\ location[s] = "tree"

\* main: paged("session.list", ...) calling record() on each session.
AuditListsSessions ==
  /\ phase = "list"
  /\ LET page == ListPage
         outside == SelectSeq(page, LAMBDA s : ~InTree(s))
     IN /\ noted' = (noted \/ \E i \in 1..Len(page) : InTree(page[i]))
        /\ recent' = recent \o outside
        /\ longestPage' = IF Len(page) > longestPage THEN Len(page) ELSE longestPage
        /\ IF /\ Len(page) > 0
              /\ FollowSessionPages
              /\ ~StopOnShortPage \/ Len(page) = longestPage'
           THEN /\ listAnchor' = updated[page[Len(page)]]
                /\ UNCHANGED phase
           ELSE /\ phase' = IF recent' = <<>> THEN "done" ELSE "scan"
                /\ UNCHANGED listAnchor
  /\ UNCHANGED <<server, serverSteps, atStart, scanning, read, messageAnchor>>

\* scanSession: the next read of this session, or the first read of the next one.
NextRead ==
  /\ messageAnchor' = 0
  /\ IF read < Len(ScanOrder)
     THEN /\ read' = read + 1
          /\ UNCHANGED <<scanning, phase>>
     ELSE /\ read' = 1
          /\ scanning' = scanning + 1
          /\ phase' = IF scanning < Len(recent) THEN "scan" ELSE "done"

\* scanSession: one page of session.message.list, newest first, one message a page.
AuditReadsMessages ==
  /\ phase = "scan"
  /\ ScanOrder[read] = "messages"
  /\ LET log == messages[recent[scanning]]
         at == IF messageAnchor = 0 THEN Len(log) ELSE messageAnchor - 1
     IN /\ noted' = (noted \/ (at > 0 /\ log[at]))
        /\ IF at > 0 /\ FollowMessagePages
           THEN /\ messageAnchor' = at
                /\ UNCHANGED <<scanning, read, phase>>
           ELSE NextRead
  /\ UNCHANGED <<server, serverSteps, atStart, listAnchor, longestPage, recent>>

\* scanSession: session.inbox.list, which has no pages.
AuditReadsInbox ==
  /\ phase = "scan"
  /\ ScanOrder[read] = "inbox"
  /\ noted' = (noted \/ inbox[recent[scanning]] # "none")
  /\ NextRead
  /\ UNCHANGED <<server, serverSteps, atStart, listAnchor, longestPage, recent>>

\* The audit has printed its line for the tree.
Finished == phase = "done" /\ UNCHANGED vars

Next ==
  \/ \E s \in Sessions : ChatIsActive(s)
  \/ \E s \in Sessions : PromptIsDelivered(s)
  \/ \E s \in Sessions : MoveIsDelivered(s)
  \/ \E s \in Sessions : ChatLeavesTree(s)
  \/ AuditListsSessions
  \/ AuditReadsMessages
  \/ AuditReadsInbox
  \/ Finished

Spec == Init /\ [][Next]_vars

(***************************************************************************)
(* Rules. If the audit prints "none" for the tree, then no recent chat     *)
(* used the tree when the audit started.                                   *)
(***************************************************************************)
PrintsNone == phase = "done" /\ ~noted

ChatInTreeIsNoticed == PrintsNone => ~atStart.worksInTree
MessageAboutTreeIsNoticed == PrintsNone => ~atStart.messageNamesTree
WaitingItemAboutTreeIsNoticed == PrintsNone => ~atStart.waitingItemNamesTree
=============================================================================
