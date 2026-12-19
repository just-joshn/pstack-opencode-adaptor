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

const openaiCompatible = "@opencode/ai/providers/openai-compatible"
const openaiPackages = new Set([
  openaiCompatible,
  "@opencode/ai/providers/openai-compatible/responses",
  "@opencode/ai/providers/openai",
  "@opencode/ai/providers/openai/chat",
  "@opencode/ai/providers/openai/responses",
])

function record(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function mergedSettingsObject(modelValue: unknown, variantValue: unknown) {
  if (variantValue === undefined) return record(modelValue)
  const override = record(variantValue)
  return override && { ...record(modelValue), ...override }
}

function effortRank(model: Model, variant?: Model["variants"][number], efforts?: Seat["efforts"]) {
  const openai = openaiPackages.has(model.package ?? "")
  const anthropic =
    model.package === "@opencode/ai/providers/anthropic" ||
    model.package === "@opencode/ai/providers/anthropic-compatible"
  const body = { ...model.body, ...variant?.body }
  for (const field of Object.keys(body)) {
    if (openai && (field === "metadata" || field === "store")) continue
    if (anthropic && field === "metadata") continue
    if (
      model.package === openaiCompatible &&
      (field === "reasoning_effort" || field === "temperature" || field === "user")
    )
      continue
    return -1
  }
  if (Object.hasOwn(body, "reasoning_effort")) return rank(body.reasoning_effort)

  const settings = { ...model.settings, ...variant?.settings }
  const nested = (field: string) =>
    mergedSettingsObject(model.settings?.[field], variant?.settings?.[field])
  let effort: unknown
  if (openai) {
    effort = settings.reasoningEffort
  } else if (anthropic) {
    const outputConfig = nested("output_config") ?? nested("outputConfig")
    effort = settings.effort ?? outputConfig?.effort
    if (effort == null && nested("thinking")?.type === "disabled") effort = "none"
  } else if (model.package === "@opencode/ai/providers/google") {
    effort = nested("thinkingConfig")?.thinkingLevel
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
