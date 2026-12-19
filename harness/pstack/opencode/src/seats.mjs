import { ConfigAgent } from "@opencode/schema/config/agent"
import { Schema } from "effect"

export const readonlyAgent = "pstack/readonly"
export const seatID =
  /^(pstack\/(?:poteto-agent|comment-sicko|readonly))\/([a-z0-9]+(?:-[a-z0-9]+)*)$/
export const isReviewer = (id) => id === readonlyAgent || id.startsWith(`${readonlyAgent}/`)

export const decodeReviewers = Schema.decodeUnknownSync(
  Schema.Record(Schema.String, ConfigAgent.Info),
  { onExcessProperty: "error" },
)
