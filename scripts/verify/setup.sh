rules="$(dirname "$CONFIG")/rules/pstack-models.md"
cat > "$HOME/plan.json" <<'PLAN'
{
  "budget": "small",
  "roles": {
    "feature, refactoring": ["pstack/poteto-agent/main"],
    "bug-fix": ["pstack/poteto-agent/main"],
    "perf-issue": ["auto"],
    "hillclimb": ["inherit-parent"],
    "judgment and prose": ["auto"],
    "arena runners": ["pstack/poteto-agent/main", "pstack/poteto-agent/other"],
    "arena cross-judge pool": ["pstack/readonly/judge"],
    "swarm workers": ["pstack/poteto-agent/main"],
    "interrogate reviewers": ["pstack/poteto-agent/other"]
  },
  "models": {
    "pstack/poteto-agent/main": "fixture/reasoner#medium",
    "pstack/poteto-agent/other": "fixture/scripted",
    "pstack/readonly/judge": "fixture/reasoner#low"
  }
}
PLAN
from() { setup "$2" < "$1"; }

planned=$(opencode run 'CALL execute {"code":"return await tools.pstack.model_plan({ seats: [{ model: \"fixture/reasoner#max\" }, { model: \"fixture/reasoner#max\", target: \"medium\" }] })"}')
contains "planning rejects an effort above xhigh" '{"model":"fixture/reasoner#max","issue":"Choose an effort at or below xhigh."}' "$planned"
contains "planning picks a variant within the target" '{"model":"fixture/reasoner#medium"}' "$planned"

cp "$CONFIG" "$HOME/before.json"
exits 0 from "$HOME/plan.json" --preview
preview=$output
same "preview leaves the config alone" "" "$(diff "$CONFIG" "$HOME/before.json")"
absent "preview writes no role file" "$rules"

jq '.roles["bug-fix"] = ["pstack/readonly/judge"]' "$HOME/plan.json" > "$HOME/bad.json"
exits 1 from "$HOME/bad.json" --apply
contains "setup names the agent that cannot do the job" "pstack/readonly/judge cannot serve bug-fix" "$output"
same "a refused plan leaves the config alone" "" "$(diff "$CONFIG" "$HOME/before.json")"

exits 0 from "$HOME/plan.json" --apply
same "apply writes the role file that preview showed" "$preview" "$(cat "$rules")"
reload
same "the seats run on their planned models" \
  '["pstack/poteto-agent/main reasoner medium","pstack/poteto-agent/other scripted null","pstack/readonly/judge reasoner low"]' \
  "$(list agent 'select(.id | test("^pstack/.+/")) | "\(.id) \(.model.id) \(.model.variant)"' | jq -c sort)"

write='CALL write {"path":"judge.txt","content":"x"}'
delegate pstack/readonly/judge "$write"
absent "a configured judge cannot write" judge.txt
same "a configured judge uses its own effort" low "$(child "$write" | jq -r .reasoning_effort)"

configure '.agents["pstack/readonly/old"] = {mode: "subagent", model: "fixture/scripted"}'
exits 1 reload
contains "readiness names the native reviewer" "pstack/readonly/old" "$output"
exits 0 setup --repair
exits 0 reload
same "repair moves the reviewer into the plugin options" '[false,true]' \
  "$(jq -c '[(.agents | has("pstack/readonly/old")), (.plugins[0].options.readonlyAgents | has("pstack/readonly/old"))]' "$CONFIG")"

jq '.models["pstack/poteto-agent/main"] = "fixture/nope#zzz"' "$HOME/plan.json" > "$HOME/missing.json"
exits 0 from "$HOME/missing.json" --apply
exits 1 reload --timeout 5000
contains "readiness names the agent and the model it cannot use" "pstack/poteto-agent/main uses fixture/nope#zzz" "$output"
exits 0 from "$HOME/plan.json" --apply
exits 0 reload
