import { homedir } from "node:os"
import { ConfigAgent } from "@opencode/schema/config/agent"
import { Option, Schema } from "effect"

export const readonlyAgent = "pstack/readonly"
export const seatID =
  /^(pstack\/(?:poteto-agent|comment-sicko|readonly))\/([a-z0-9]+(?:-[a-z0-9]+)*)$/
export const isReviewer = (id) => id === readonlyAgent || id.startsWith(`${readonlyAgent}/`)
// pstack registers its profiles and bootstrap, and reserves every ID under a profile for seats.
export const isReserved = (id) =>
  id === "pstack/bootstrap" ||
  ["pstack/poteto-agent", "pstack/comment-sicko", readonlyAgent].some(
    (profile) => id === profile || id.startsWith(`${profile}/`),
  )

const decodeRecord = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown))
const decodeAgent = Schema.decodeUnknownOption(ConfigAgent.Info, { onExcessProperty: "error" })

// OpenCode expands these when it loads config. Reviewer rules in plugin options arrive as written.
export const expandHome = (rule) =>
  ["read", "edit", "external_directory"].includes(rule.action)
    ? { ...rule, resource: rule.resource.replace(/^(?:~|\$HOME)(?=\/|$)/, homedir) }
    : rule

// OpenCode skips a native agent whose substituted settings do not decode, so a reviewer does too.
export const decodeReviewers = (value) =>
  Object.fromEntries(
    Object.entries(decodeRecord(value)).flatMap(([id, settings]) =>
      Option.toArray(decodeAgent(settings)).map((agent) => [id, agent]),
    ),
  )
