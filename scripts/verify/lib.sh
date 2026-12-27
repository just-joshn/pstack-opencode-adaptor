tui() { "$VERIFY" tui "$RUN" "$@"; }

reload() {
  opencode api location.reload
  node "$PKG/scripts/check-readiness.mjs" --directory "$PROJECT" "$@"
}

configure() {
  jq "$1" "$CONFIG" > "$HOME/next.json"
  cp "$HOME/next.json" "$CONFIG"
}

list() { opencode api "$1.list" --param "location[directory]=$PROJECT" | jq -c "[.data[] | $2]"; }

setup() { node "$PKG/src/setup.mjs" "$CONFIG" "$PLUGIN" "$@"; }

delegate() {
  opencode run "CALL subagent $(jq -nc --arg agent "$1" --arg prompt "$2" '{agent: $agent, description: "Probe", prompt: $prompt}')"
}

# The first request a child sent for this prompt. Fails when there is none.
child() {
  jq -sce --arg prompt "You are a subagent spawned by another session.
$1" 'map(select(.messages[-1].content == $prompt))[0]' "$EVIDENCE/requests.jsonl"
}

tools() { jq -r '[.tools // [] | .[].function.name] | sort | join(",")'; }

same() {
  [[ "$3" == "$2" ]] || { printf 'FAIL %s\n  expected: %s\n  actual:   %s\n' "$1" "$2" "$3"; return 1; }
  echo "ok   $1"
}

contains() {
  [[ "$3" == *"$2"* ]] || { printf 'FAIL %s\n  expected to contain: %s\n  actual: %s\n' "$1" "$2" "$3"; return 1; }
  echo "ok   $1"
}

absent() {
  [[ ! -e "$2" ]] || { printf 'FAIL %s\n  %s exists\n' "$1" "$2"; return 1; }
  echo "ok   $1"
}

exits() {
  local expected=$1 status=0
  shift
  output=$("$@" 2>&1) || status=$?
  same "exit status of $*" "$expected" "$status" || { echo "$output"; return 1; }
}
