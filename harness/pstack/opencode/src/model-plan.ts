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

const knownEfforts = ["minimal", ...levels, "max"]
const rank = (effort: unknown) => knownEfforts.findIndex((level) => effort === level)

function variantRank(model: Model, variant: Model["variants"][number], mappedEffort?: Effort) {
  // OpenCode's catalog already merges provider overlays into each model.
  const body: Record<string, unknown> = { ...model.body, ...variant.body }
  const fields = Object.keys(body)
  if (fields.length) {
    return model.package === "@opencode/ai/providers/openai-compatible" &&
      fields.length === 1 &&
      fields[0] === "reasoning_effort"
      ? rank(body.reasoning_effort)
      : -1
  }

  const settings: Record<string, unknown> = { ...model.settings, ...variant.settings }
  const known = rank(settings.reasoningEffort ?? settings.effort)
  return known >= 0 ? known : rank(mappedEffort)
}

function planSeat({ model: ref, target, efforts }: Seat, catalog: Catalog) {
  if (ref === "inherit-parent" || ref === "auto") return { model: ref }
  const match = /^([^/#]+)\/([^#]+)(?:#([^#]+))?$/.exec(ref)
  if (!match) return { model: ref, issue: "Choose an exact OpenCode model reference." }

  const [, providerID, id, selectedVariant] = match
  const model = catalog.find(
    (entry) => entry.enabled && entry.providerID === providerID && entry.id === id,
  )
  if (!model) return { model: ref, issue: "The model is unavailable at this location." }
  if (selectedVariant && !model.variants.some(({ id }) => id === selectedVariant)) {
    return { model: ref, issue: "The variant is unavailable for this model." }
  }
  if (!target) return { model: ref }

  const ranked = model.variants.map((variant) => ({
    id: variant.id,
    effort: variantRank(
      model,
      variant,
      efforts && Object.hasOwn(efforts, variant.id) ? efforts[variant.id] : undefined,
    ),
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
