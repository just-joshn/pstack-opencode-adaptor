import type { Plugin } from "@opencode/plugin"

const levels = ["low", "medium", "high", "xhigh"] as const
type Effort = (typeof levels)[number]
type Seat = {
  model: string
  target?: Effort
  efforts?: Record<string, Effort>
}
type Catalog = Awaited<ReturnType<Plugin.Context["model"]["list"]>>["data"]
type Model = Catalog[number]

const knownEfforts = ["none", "minimal", ...levels, "max"]
const rank = (effort: unknown) => knownEfforts.findIndex((level) => effort === level)

const compatibleResponses = "@opencode/ai/providers/openai-compatible/responses"
type Fields = Record<string, unknown>

function record(value: unknown): Fields | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : undefined
}

function merge(base: Fields = {}, overlay: Fields = {}): Fields {
  return {
    ...base,
    ...Object.fromEntries(
      Object.entries(overlay)
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => {
          const previous = Object.hasOwn(base, key) ? record(base[key]) : undefined
          const next = record(value)
          return [key, previous && next ? merge(previous, next) : value]
        }),
    ),
  }
}

// undefined leaves the generated effort intact. -1 is a raw override we cannot rank.
function nestedBodyRank(value: unknown, field: string, ...independent: string[]) {
  if (value === undefined) return undefined
  const fields = record(value)
  if (!fields || Object.keys(fields).some((key) => key !== field && !independent.includes(key)))
    return -1
  return Object.hasOwn(fields, field) ? rank(fields[field]) : undefined
}

function effortRank(model: Model, variant?: Model["variants"][number], efforts?: Seat["efforts"]) {
  const body = merge(model.body, variant?.body)
  const settings = merge(model.settings, variant?.settings)
  let effort: unknown
  switch (model.package) {
    case "@opencode/ai/providers/openai-compatible":
    case "@opencode/ai/providers/openai/chat": {
      if (Object.hasOwn(body, "thinking") || Object.hasOwn(body, "reasoning")) return -1
      if (Object.hasOwn(body, "reasoning_effort")) return rank(body.reasoning_effort)
      effort = settings.reasoningEffort
      break
    }
    case "@opencode/ai/providers/openai":
    case "@opencode/ai/providers/openai/responses":
    case compatibleResponses: {
      if (Object.hasOwn(body, "thinking") || Object.hasOwn(body, "reasoning_effort")) return -1
      const native = model.package !== compatibleResponses
      const raw = native
        ? nestedBodyRank(body.reasoning, "effort", "summary", "mode", "context")
        : nestedBodyRank(body.reasoning, "effort", "summary")
      if (raw !== undefined) return raw
      if (native && record(settings.experimental)?.persistentReasoning !== undefined) return -1
      effort = settings.reasoningEffort
      break
    }
    case "@opencode/ai/providers/anthropic":
    case "@opencode/ai/providers/anthropic-compatible": {
      const outputConfig = record(settings.output_config ?? settings.outputConfig)
      const thinking = record(settings.thinking)
      effort = settings.effort ?? outputConfig?.effort
      let type = thinking?.type
      if (body.thinking !== undefined) {
        const rawThinking = record(body.thinking)
        if (
          !rawThinking ||
          Object.keys(rawThinking).some(
            (key) => !["type", "display", "block_binding"].includes(key),
          )
        )
          return -1
        type = merge(thinking, rawThinking).type
        if (type !== undefined && type !== "adaptive" && type !== "disabled") return -1
      }
      if (effort == null && type === "disabled") effort = "none"
      const raw = nestedBodyRank(body.output_config, "effort", "format")
      if (raw !== undefined) return raw
      break
    }
    case "@opencode/ai/providers/google": {
      const generation = record(body.generationConfig)
      if (body.generationConfig !== undefined && !generation) return -1
      const raw = nestedBodyRank(generation?.thinkingConfig, "thinkingLevel", "includeThoughts")
      if (raw !== undefined) return raw
      effort = record(settings.thinkingConfig)?.thinkingLevel
      break
    }
    default:
      if (Object.keys(body).length) return -1
  }
  const known = rank(effort)
  if (known >= 0) return known
  return variant && efforts && Object.hasOwn(efforts, variant.id) ? rank(efforts[variant.id]) : -1
}

function planSeat({ model: ref, target, efforts }: Seat, catalog: Catalog) {
  if (ref === "inherit-parent" || ref === "auto") return { model: ref }
  const match = /^([^/#]+)\/([^#]+)(?:#([^#]+))?$/.exec(ref)
  if (!match) return { model: ref, issue: "Choose an exact OpenCode model reference." }

  const [, providerID, id, variantID] = match
  const selectedVariant = variantID === "default" ? undefined : variantID
  const model = catalog.find(
    (entry) => entry.enabled && entry.providerID === providerID && entry.id === id,
  )
  if (!model) return { model: ref, issue: "The model is unavailable at this location." }
  const variant = model.variants.find(({ id }) => id === selectedVariant)
  if (selectedVariant && !variant) {
    return { model: ref, issue: "The variant is unavailable for this model." }
  }
  if (!target) {
    if (effortRank(model, variant, efforts) > rank("xhigh")) {
      return { model: ref, issue: "Choose an effort at or below xhigh." }
    }
    return { model: ref }
  }

  const ranked = model.variants
    .filter(({ id }) => id !== "default")
    .map((variant) => ({
      id: variant.id,
      effort: effortRank(model, variant, efforts),
    }))
  if (selectedVariant && ranked.find(({ id }) => id === selectedVariant)?.effort === -1) {
    return {
      model: ref,
      issue: "Confirm the selected variant's effort before changing its budget.",
    }
  }
  const ceiling = rank(target)
  const eligible = ranked
    .filter(({ effort }) => effort >= 0 && effort <= ceiling)
    .sort((a, b) => b.effort - a.effort)
  const highest = eligible[0]
  if (!highest)
    return { model: ref, issue: "Choose a variant with a verified effort at or below the target." }
  const preferred = eligible.find(
    ({ id, effort }) => id === selectedVariant && effort === highest.effort,
  )
  return { model: `${providerID}/${id}#${(preferred ?? highest).id}` }
}

export async function registerModelPlan(ctx: Plugin.Context) {
  await ctx.tool.transform((editor) => {
    editor.namespace({ name: "pstack", description: "Configure pstack for OpenCode." })
    editor.add({
      name: "model_plan",
      description:
        "Validate ordered pstack model choices against this location's catalog. Optionally select a budgeted variant. Does not write settings.",
      options: { namespace: "pstack", codemode: true },
      input: {
        type: "object",
        required: ["seats"],
        additionalProperties: false,
        properties: {
          seats: {
            type: "array",
            items: {
              type: "object",
              required: ["model"],
              additionalProperties: false,
              properties: {
                model: { type: "string" },
                target: { enum: [...levels] },
                efforts: { type: "object", additionalProperties: { enum: [...levels] } },
              },
            },
          },
        },
      },
      execute: async (input, { sessionID, agent, messageID, id }) => {
        await ctx.permission.assert({
          sessionID,
          agent,
          source: { type: "tool", messageID, id },
          action: "pstack_model_plan",
          resources: ["*"],
        })
        const catalog = (await ctx.model.list({ types: ["chat"] })).data
        const { seats } = input as { seats: Seat[] }
        return { content: JSON.stringify(seats.map((seat) => planSeat(seat, catalog))) }
      },
    })
  })
}
