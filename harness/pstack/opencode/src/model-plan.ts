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
const compatibleChat = "@opencode/ai/providers/openai-compatible"
const anthropicMessages = "@opencode/ai/providers/anthropic"
const openAIResponses = "@opencode/ai/providers/openai/responses"
const deepseek = "@opencode/ai/providers/deepseek"
const alibaba = "@opencode/ai/providers/alibaba"
const venice = "@opencode/ai/providers/venice"
const vercelGateway = "@opencode/ai/providers/vercel-ai-gateway"
const sapPackages = [
  "aisdk:@jerome-benoit/sap-ai-provider",
  "aisdk:@jerome-benoit/sap-ai-provider-v2",
]
type Fields = Record<string, unknown>
type EffortEvidence = { known: number; uncertain: boolean }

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

function nestedEffort(
  generated: number,
  value: unknown,
  field: string,
  ...independent: string[]
): EffortEvidence {
  if (value === undefined) return { known: generated, uncertain: false }
  const fields = record(value)
  if (!fields) return { known: -1, uncertain: true }
  const overrides = Object.hasOwn(fields, field)
  const known = overrides ? rank(fields[field]) : generated
  return {
    known,
    uncertain:
      (overrides && known < 0) ||
      Object.keys(fields).some((key) => key !== field && !independent.includes(key)),
  }
}

function deepSeekRank(effort: unknown) {
  if (effort === "minimal") return rank("low")
  if (effort === "medium" || effort === "xhigh") return rank("high")
  return rank(effort === "ultra" ? "max" : effort)
}

function bedrockEffort(modelID: string, settings: Fields, body: Fields): EffortEvidence {
  const overlay = body.additionalModelRequestFields
  const raw = record(overlay)
  if (overlay !== undefined && !raw) return { known: -1, uncertain: true }
  const key = modelID.includes("anthropic")
    ? "output_config"
    : modelID.includes("openai.gpt-oss")
      ? "reasoning_effort"
      : modelID.includes("openai.") || modelID.includes("xai.")
        ? "reasoning"
        : "reasoningConfig"
  const effortField = key === "reasoningConfig" ? "maxReasoningEffort" : "effort"
  const generated =
    key === "reasoning_effort"
      ? settings.effort
      : settings.effort === undefined
        ? undefined
        : { [effortField]: settings.effort }
  const value = merge(merge({ [key]: settings[key] }, { [key]: generated }), raw)[key]
  const thinking = record(raw?.thinking)
  const configType = key === "reasoningConfig" ? record(value)?.type : undefined
  const evidence =
    key === "reasoning_effort"
      ? { known: rank(value), uncertain: value !== undefined && rank(value) < 0 }
      : nestedEffort(
          -1,
          value,
          effortField,
          ...(key === "reasoningConfig" ? ["type"] : key === "output_config" ? ["format"] : []),
        )
  return {
    known: evidence.known,
    uncertain:
      evidence.uncertain ||
      (configType !== undefined && configType !== "enabled") ||
      (settings.thinking !== undefined && record(settings.thinking)?.type !== "adaptive") ||
      (raw?.thinking !== undefined &&
        (thinking?.type !== "adaptive" ||
          Object.keys(thinking).some(
            (key) => !["type", "display", "block_binding"].includes(key),
          ))) ||
      Object.keys(raw ?? {}).some(
        (field) => ![key, "top_k", "anthropic_beta", "thinking"].includes(field),
      ),
  }
}

function vercelRoute(model: Model) {
  switch (model.package) {
    case `${vercelGateway}/chat`:
      return compatibleChat
    case `${vercelGateway}/messages`:
      return anthropicMessages
    case `${vercelGateway}/responses`:
      return compatibleResponses
    case vercelGateway:
      if (/^(openai\/gpt-|spacexai\/grok-)/.test(model.modelID)) return compatibleResponses
      return model.modelID.startsWith("meta/muse-") ? compatibleChat : anthropicMessages
  }
}

function cloudflareRoute(model: Model) {
  if (model.package !== "@opencode/ai/providers/cloudflare-ai-gateway") return
  if (model.modelID.startsWith("openai/")) return openAIResponses
  if (model.modelID.startsWith("anthropic/")) return anthropicMessages
  return compatibleChat
}

function sapEffort(modelID: string, settings: Fields): EffortEvidence {
  const { api } = settings
  const gpt = modelID.startsWith("gpt-")
  const orchestration = api === undefined || api === "orchestration"
  if (
    settings.orchestrationConfigRef !== undefined ||
    !(orchestration || (gpt && (api === "responses" || api === "foundation-models")))
  )
    return { known: -1, uncertain: true }

  const sampling = [
    "temperature",
    "topP",
    "top_p",
    "maxTokens",
    "max_completion_tokens",
    "n",
    "frequencyPenalty",
    "frequency_penalty",
    "presencePenalty",
    "presence_penalty",
    "parallel_tool_calls",
    "stop",
    "seed",
    "stream_options",
  ]
  if (gpt) {
    const { known, uncertain } =
      api === "responses"
        ? nestedEffort(-1, settings.responses, "reasoningEffort", "reasoningSummary")
        : nestedEffort(-1, settings.modelParams, "reasoning_effort", ...sampling)
    return { known, uncertain: uncertain || (!orchestration && known < 0) }
  }
  const params = record(settings.modelParams)
  if (!params) return { known: -1, uncertain: settings.modelParams !== undefined }
  if (modelID.startsWith("gemini-")) {
    const { known, uncertain } = nestedEffort(
      -1,
      params.thinkingConfig,
      "thinkingLevel",
      "includeThoughts",
    )
    return {
      known,
      uncertain:
        uncertain ||
        Object.keys(params).some((key) => key !== "thinkingConfig" && !sampling.includes(key)),
    }
  }
  if (modelID.startsWith("anthropic--claude-")) {
    const fields = record(params.additionalModelRequestFields)
    const thinking = record(fields?.thinking)
    const { known, uncertain } = nestedEffort(-1, fields?.output_config, "effort", "format")
    return {
      known,
      uncertain:
        uncertain ||
        Object.keys(params).some(
          (key) => key !== "additionalModelRequestFields" && !sampling.includes(key),
        ) ||
        (params.additionalModelRequestFields !== undefined && !fields) ||
        Object.keys(fields ?? {}).some(
          (key) => !["output_config", "thinking", "top_k", "anthropic_beta"].includes(key),
        ) ||
        (fields?.thinking !== undefined &&
          (thinking?.type !== "adaptive" ||
            Object.keys(thinking).some(
              (key) => !["type", "display", "block_binding"].includes(key),
            ))),
    }
  }
  return { known: -1, uncertain: true }
}

function effortEvidence(model: Model, variant?: Model["variants"][number]): EffortEvidence {
  const body = merge(model.body, variant?.body)
  const settings = merge(model.settings, variant?.settings)
  const gateway = vercelRoute(model)
  const vercel = gateway !== undefined
  const providerOptions =
    vercel &&
    (settings.upstream !== undefined ||
      settings.gateway !== undefined ||
      Object.hasOwn(body, "providerOptions"))
  const route = gateway ?? cloudflareRoute(model) ?? model.package
  if (route && sapPackages.includes(route) && model.providerID === "sap-ai-core") {
    return sapEffort(model.modelID, settings)
  }
  switch (route) {
    case deepseek:
    case alibaba:
    case `${alibaba}/chat`:
    case "@opencode/ai/providers/amazon-bedrock/mantle/chat":
    case "@opencode/ai/providers/azure/chat":
    case "@opencode/ai/providers/baseten":
    case "@opencode/ai/providers/cerebras":
    case "@opencode/ai/providers/cloudflare-workers-ai":
    case "@opencode/ai/providers/cohere/chat":
    case "@opencode/ai/providers/deepinfra":
    case "@opencode/ai/providers/digitalocean":
    case "@opencode/ai/providers/fireworks":
    case "@opencode/ai/providers/google-vertex/chat":
    case "@opencode/ai/providers/google-vertex/mistral":
    case "@opencode/ai/providers/groq":
    case "@opencode/ai/providers/meta/chat":
    case "@opencode/ai/providers/minimax/chat":
    case "@opencode/ai/providers/mistral":
    case "@opencode/ai/providers/moonshot":
    case "@opencode/ai/providers/moonshot/chat":
    case compatibleChat:
    case "@opencode/ai/providers/openai/chat":
    case "@opencode/ai/providers/opencode":
    case "@opencode/ai/providers/togetherai":
    case "@opencode/ai/providers/zai":
    case "@opencode/ai/providers/zai/chat":
    case "@opencode/ai/providers/zai-coding-plan":
    case "@opencode/ai/providers/zai-coding-plan/chat": {
      const raw = Object.hasOwn(body, "reasoning_effort")
      const effort = raw ? body.reasoning_effort : settings.reasoningEffort
      let known = rank(effort)
      let uncertainThinking = Object.hasOwn(body, "thinking")
      if (model.package === deepseek) {
        const thinking = record(body.thinking)
        const type = thinking?.type
        const toggle =
          thinking &&
          Object.keys(thinking).length === 1 &&
          (type === "enabled" || type === "disabled")
        uncertainThinking = uncertainThinking && !toggle
        known = deepSeekRank(effort)
        if (toggle && type === "disabled") known = rank("none")
        if (toggle && type === "enabled" && effort === "none") {
          known = -1
          uncertainThinking = true
        }
      }
      if (route === alibaba || route === `${alibaba}/chat`) {
        uncertainThinking ||=
          Object.hasOwn(body, "thinking_budget") || settings.thinkingBudget !== undefined
      }
      return {
        known,
        uncertain:
          uncertainThinking ||
          Object.hasOwn(body, "reasoning") ||
          (raw && known < 0) ||
          providerOptions ||
          (vercel && settings.thinking !== undefined),
      }
    }
    case "@opencode/ai/providers/openai":
    case openAIResponses:
    case "@opencode/ai/providers/openai-compatible-responses":
    case `${alibaba}/responses`:
    case "@opencode/ai/providers/amazon-bedrock/mantle":
    case "@opencode/ai/providers/amazon-bedrock/mantle/responses":
    case "@opencode/ai/providers/azure":
    case "@opencode/ai/providers/azure/responses":
    case "@opencode/ai/providers/digitalocean/responses":
    case "@opencode/ai/providers/google-vertex/responses":
    case "@opencode/ai/providers/meta":
    case "@opencode/ai/providers/meta/responses":
    case "@opencode/ai/providers/minimax/responses":
    case "@opencode/ai/providers/moonshot/responses":
    case "@opencode/ai/providers/openrouter/responses":
    case venice:
    case `${venice}/responses`:
    case "@opencode/ai/providers/xai":
    case "@opencode/ai/providers/zai-coding-plan/responses":
    case compatibleResponses: {
      const native =
        route === "@opencode/ai/providers/openai" ||
        route === openAIResponses ||
        route === "@opencode/ai/providers/azure" ||
        route === "@opencode/ai/providers/azure/responses"
      const persistent = native && record(settings.experimental)?.persistentReasoning !== undefined
      const generated = persistent ? -1 : rank(settings.reasoningEffort)
      const reasoning =
        route === venice
          ? merge(
              {
                reasoning: merge(record(settings.reasoning), { effort: settings.reasoningEffort }),
              },
              { reasoning: body.reasoning },
            ).reasoning
          : body.reasoning
      const { known, uncertain } = native
        ? nestedEffort(generated, reasoning, "effort", "summary", "mode", "context")
        : nestedEffort(generated, reasoning, "effort", "summary")
      return {
        known,
        uncertain:
          uncertain ||
          persistent ||
          providerOptions ||
          Object.hasOwn(body, "thinking") ||
          Object.hasOwn(body, "reasoning_effort"),
      }
    }
    case anthropicMessages:
    case `${alibaba}/messages`:
    case "@opencode/ai/providers/amazon-bedrock/mantle/messages":
    case "@opencode/ai/providers/anthropic-compatible":
    case "@opencode/ai/providers/azure/messages":
    case "@opencode/ai/providers/google-vertex-messages":
    case "@opencode/ai/providers/google-vertex/messages":
    case "@opencode/ai/providers/meta/messages":
    case "@opencode/ai/providers/minimax":
    case "@opencode/ai/providers/minimax/messages":
    case "@opencode/ai/providers/moonshot/messages":
    case "@opencode/ai/providers/zai-coding-plan/messages": {
      const outputConfig = record(settings.output_config ?? settings.outputConfig)
      const gatewayEffort = vercel ? settings.reasoningEffort : undefined
      const thinking =
        record(settings.thinking) ??
        (gatewayEffort === undefined
          ? undefined
          : { type: gatewayEffort === "none" ? "disabled" : "adaptive" })
      const rawThinking = record(body.thinking)
      const type =
        body.thinking === undefined
          ? thinking?.type
          : rawThinking && merge(thinking, rawThinking).type
      const uncertainThinking =
        thinking?.type === "enabled" ||
        (body.thinking !== undefined &&
          (!rawThinking ||
            Object.keys(rawThinking).some(
              (key) => !["type", "display", "block_binding"].includes(key),
            ) ||
            (type !== undefined && type !== "adaptive" && type !== "disabled")))
      const nativeEffort =
        gatewayEffort === undefined
          ? settings.effort
          : gatewayEffort === "none"
            ? undefined
            : gatewayEffort
      const effort =
        nativeEffort ?? outputConfig?.effort ?? (type === "disabled" ? "none" : undefined)
      const { known, uncertain } = nestedEffort(
        rank(effort),
        body.output_config,
        "effort",
        "format",
      )
      return { known, uncertain: uncertain || uncertainThinking || providerOptions }
    }
    case "@opencode/ai/providers/openrouter": {
      const reasoning = merge(
        { reasoning: settings.reasoning },
        { reasoning: body.reasoning },
      ).reasoning
      const { known, uncertain } = nestedEffort(-1, reasoning, "effort", "exclude")
      const flat = Object.hasOwn(body, "reasoning_effort")
        ? body.reasoning_effort
        : settings.reasoningEffort
      const flatRank = rank(flat)
      return {
        known: Math.max(known, flatRank),
        uncertain:
          uncertain ||
          (flat !== undefined && (flatRank < 0 || known >= 0)) ||
          settings.reasoning_effort !== undefined,
      }
    }
    case "@opencode/ai/providers/amazon-bedrock":
      return bedrockEffort(model.modelID, settings, body)
    case "@opencode/ai/providers/google/interactions":
    case "@opencode/ai/providers/google-vertex/interactions":
      return nestedEffort(
        rank(settings.thinkingLevel),
        body.generation_config,
        "thinking_level",
        "thinking_summaries",
        "max_output_tokens",
        "temperature",
        "top_p",
        "seed",
        "stop_sequences",
        "tool_choice",
      )
    case "aisdk:gitlab-ai-provider": {
      if ((model.canonical ?? model.providerID) !== "gitlab") break
      const id = model.modelID
      if (
        /^duo-chat-(fable-5(-[12])?|opus-(4-[5-8]|5(-5)?)|sonnet-(4-[56]|5(-5)?)|haiku-(4-5|5-5))$/.test(
          id,
        )
      ) {
        const thinking = record(settings.thinking)
        const rawThinking = record(body.thinking)
        const { known, uncertain } = nestedEffort(
          rank(thinking?.type === "adaptive" ? thinking.effort : undefined),
          body.output_config,
          "effort",
          "format",
        )
        return {
          known,
          uncertain:
            uncertain ||
            thinking?.type === "enabled" ||
            (Object.hasOwn(body, "thinking") &&
              (!rawThinking ||
                Object.keys(rawThinking).some(
                  (key) => !["type", "display", "block_binding"].includes(key),
                ) ||
                (Object.hasOwn(rawThinking, "type") && rawThinking.type !== "adaptive"))),
        }
      }
      const generated = rank(settings.reasoningEffort)
      if (
        /^duo-chat-gpt-(6-(2-(astra|sol)|1-sol|astra|sol|luna)|5-6-(sol|terra|luna)|5(-[23])?-codex)$/.test(
          id,
        )
      ) {
        const { known, uncertain } = nestedEffort(generated, body.reasoning, "effort", "summary")
        return {
          known,
          uncertain:
            uncertain || Object.hasOwn(body, "thinking") || Object.hasOwn(body, "reasoning_effort"),
        }
      }
      if (/^duo-chat-gpt-5-([125]|4(-mini|-nano)?|mini)$/.test(id)) {
        const raw = Object.hasOwn(body, "reasoning_effort")
        const known = raw ? rank(body.reasoning_effort) : generated
        return {
          known,
          uncertain:
            (raw && known < 0) ||
            Object.hasOwn(body, "thinking") ||
            Object.hasOwn(body, "reasoning"),
        }
      }
      break
    }
    case "aisdk:@opencode/claude-agent": {
      const known = rank(settings.effort)
      const valid = known >= rank("low")
      return {
        known: valid ? known : -1,
        uncertain:
          (!valid && settings.effort !== undefined) ||
          ["thinking", "output_config", "reasoning", "reasoning_effort"].some((key) =>
            Object.hasOwn(body, key),
          ),
      }
    }
    case "@opencode/ai/providers/google":
    case "@opencode/ai/providers/google-vertex":
    case "@opencode/ai/providers/google-vertex/gemini": {
      const generation = record(body.generationConfig)
      if (body.generationConfig !== undefined && !generation) return { known: -1, uncertain: true }
      const thinking = record(settings.thinkingConfig)
      const { known, uncertain } = nestedEffort(
        rank(thinking?.thinkingLevel),
        generation?.thinkingConfig,
        "thinkingLevel",
        "includeThoughts",
      )
      return { known, uncertain: uncertain || typeof thinking?.thinkingBudget === "number" }
    }
  }
  return { known: -1, uncertain: Object.keys(body).length > 0 }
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
    if (effortEvidence(model, variant).known > rank("xhigh")) {
      return { model: ref, issue: "Choose an effort at or below xhigh." }
    }
    return { model: ref }
  }

  const ranked = model.variants
    .filter(({ id }) => id !== "default")
    .map((variant) => {
      const { known, uncertain } = effortEvidence(model, variant)
      const effort =
        known < 0 && !uncertain && efforts && Object.hasOwn(efforts, variant.id)
          ? rank(efforts[variant.id])
          : known
      return { id: variant.id, effort, uncertain }
    })
  const ceiling = rank(target)
  const selected = ranked.find(({ id }) => id === selectedVariant)
  if (selected && selected.effort <= ceiling && (selected.uncertain || selected.effort < 0)) {
    return {
      model: ref,
      issue: "Confirm the selected variant's effort before changing its budget.",
    }
  }
  const eligible = ranked
    .filter(({ effort, uncertain }) => !uncertain && effort >= 0 && effort <= ceiling)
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
