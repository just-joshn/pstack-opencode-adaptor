import { readdir, readFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { type Agent, Model, Plugin, Skill } from "@opencode/plugin"
import { parse } from "yaml"
import { registerModelPlan } from "./model-plan.ts"
import { ignoresResourceCase, wildcard, windows } from "./permissions.mjs"
import {
  decodeReviewers,
  expandHome,
  isReserved,
  isReviewer,
  readonlyAgent,
  seatID,
} from "./seats.mjs"

const root = new URL("../", import.meta.url)
const adapter = fileURLToPath(new URL("docs/harness/opencode.md", root))
const worker = fileURLToPath(new URL("skills/poteto-mode/worker.md", root))
const bootstrap = "pstack/bootstrap"
const denyAll = { action: "*", resource: "*", effect: "deny" } as const
const readonlyActions = ["read", "glob", "grep", "external_directory"]

type AgentProfile = {
  description: string
  system?: string
  instructions?: string
  permissions?: Agent.Info["permissions"]
}

async function readMarkdown(file: URL) {
  const source = await readFile(file, "utf8")
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(source)
  if (!match) throw new Error(`${file.pathname}: expected YAML frontmatter`)

  const fields = parse(match[1]) as {
    name?: unknown
    description?: unknown
    metadata?: { "opencode/autoinvoke"?: boolean }
    "disable-model-invocation"?: boolean
  } | null
  if (typeof fields?.name !== "string" || typeof fields.description !== "string") {
    throw new Error(`${file.pathname}: expected a name and description`)
  }
  const autoinvoke =
    fields.metadata?.["opencode/autoinvoke"] !== undefined
      ? fields.metadata["opencode/autoinvoke"] !== false
      : fields["disable-model-invocation"] !== true
  return {
    name: fields.name,
    description: fields.description,
    autoinvoke,
    content: source.slice(match[0].length).trim(),
  }
}

async function readSkills() {
  const entries = await readdir(new URL("skills/", root), { withFileTypes: true })
  const ids = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
  return Promise.all(
    ids.map(async (id) => {
      const file = new URL(`skills/${id}/SKILL.md`, root)
      const skill = await readMarkdown(file)
      return {
        id: Skill.ID.make(id),
        name: Skill.Name.make(skill.name),
        description: skill.description,
        path: Skill.Info.fields.path.make(fileURLToPath(file)),
        content: skill.content,
        autoinvoke: skill.autoinvoke,
      }
    }),
  )
}

export default Plugin.define({
  id: "pstack",
  async setup(ctx) {
    await registerModelPlan(ctx)
    const [skills, poteto, reviewer, workerRules] = await Promise.all([
      readSkills(),
      readMarkdown(new URL("agents/poteto-agent.md", root)),
      readMarkdown(new URL("agents/comment-sicko.md", root)),
      readFile(worker, "utf8"),
    ])
    if (!workerRules.trim()) throw new Error(`${worker}: expected worker rules`)
    const readonlyRules = `The bundled worker.md follows. This satisfies any kickoff instruction to read it. Do not open the file.\n\n${workerRules}`

    await ctx.skill.transform((editor) => {
      for (const skill of skills) {
        if (!editor.get(skill.id)) editor.add(skill)
      }
    })

    const warnings: string[] = []
    const readIDs = (option: string, expected: string, valid: RegExp) => {
      const { [option]: value = [] }: Record<string, unknown> = ctx.options
      const usable = (id: unknown): id is string => typeof id === "string" && valid.test(id)
      const ids = Array.isArray(value) ? value.filter(usable) : []
      const ignored: unknown[] = Array.isArray(value) ? value.filter((id) => !usable(id)) : [value]
      if (ignored.length) {
        const list = ignored.map((entry) => JSON.stringify(entry)).join(", ")
        warnings.push(
          `pstack options.${option}: ignored ${list}. It must be an array of ${expected}.`,
        )
      }
      return ids
    }
    const skillIDs = readIDs("readonlySkills", "skill IDs", /./s).filter((id) => !/[*?]/.test(id))
    const profiles = new Map<string, AgentProfile>([
      [
        "pstack/poteto-agent",
        {
          description: poteto.description,
          instructions: `Read ${worker} before anything else.\nRead ${adapter} before applying pstack instructions.\n\n${poteto.content}`,
        },
      ],
      ["pstack/comment-sicko", { description: reviewer.description, system: reviewer.content }],
      [
        readonlyAgent,
        {
          description: "Research without shell, edits, delegation, or write-capable tools.",
          system: "Read the supplied files and report findings. Use only the permitted tools.",
          permissions: [
            denyAll,
            ...readonlyActions.map((action) => ({
              action,
              resource: "*",
              effect: "allow" as const,
            })),
            { action: "read", resource: "*.env", effect: "ask" },
            { action: "read", resource: "*.env.*", effect: "ask" },
            { action: "read", resource: "*.env.example", effect: "allow" },
            ...skillIDs.map((resource) => ({
              action: "skill",
              resource,
              effect: "allow" as const,
            })),
          ],
        },
      ],
      [
        bootstrap,
        {
          description: "Start an idle child before moving it to a verified worktree.",
          system: "Reply with READY and stop. Do not read files or begin implementation.",
          permissions: [denyAll],
        },
      ],
    ])
    const roleSeats = readIDs(
      "roleSeats",
      "lowercase seat IDs, such as pstack/readonly/judge",
      seatID,
    )
    for (const id of roleSeats) {
      const match = seatID.exec(id)
      if (!match) continue
      const [, profile, seat] = match
      const template = profiles.get(profile)
      if (!template) continue
      profiles.set(id, { ...template, description: `${template.description} Seat: ${seat}.` })
    }
    const missingSeat = (id: string) => isReserved(id) && !profiles.has(id)
    const isReadOnly = (agent: string | undefined) =>
      agent !== undefined && isReviewer(agent) && profiles.has(agent)
    const permits = (agent: string | undefined, action: string, resources: readonly string[]) => {
      if (agent === bootstrap) return false
      return (
        !isReadOnly(agent) ||
        readonlyActions.includes(action) ||
        (action === "skill" &&
          resources.length > 0 &&
          resources.every((id) => skillIDs.includes(id)))
      )
    }
    const reviewers = decodeReviewers(ctx.options.readonlyAgents ?? {})
    const ownRules = new Map<string, Agent.Info["permissions"]>(
      Object.entries(reviewers).flatMap(([id, settings]) =>
        isReadOnly(id) && settings.permissions ? [[id, settings.permissions.map(expandHome)]] : [],
      ),
    )
    await ctx.agent.transform((editor) => {
      for (const [id, profile] of profiles) {
        const settings = isReadOnly(id) ? reviewers[id] : undefined
        if (settings?.disabled) continue
        editor.update(id, (agent) => {
          agent.mode = settings?.mode === "all" ? "all" : "subagent"
          agent.description = settings?.description ?? profile.description
          const system = settings?.system ?? profile.system
          if (system !== undefined) agent.system = system
          if (profile.permissions) agent.permissions.push(...profile.permissions)
          if (!settings) return
          if (settings.model) {
            const { providerID, model, variant } = settings.model
            agent.model = Model.Ref.make({ providerID, id: model, variant })
          }
          if (settings.hidden !== undefined) agent.hidden = settings.hidden
          if (settings.steps) agent.steps = settings.steps
          if (settings.color) agent.color = settings.color
          if (settings.request) Object.assign(agent.request, settings.request)
          agent.permissions.push(...(ownRules.get(id) ?? []))
        })
      }
    })
    await ctx.session.hook("context", async (event) => {
      const unregistered = missingSeat(event.agent)
      for (const tool of Object.keys(event.tools)) {
        if (unregistered || !permits(event.agent, tool, skillIDs)) delete event.tools[tool]
      }
      let instructions = profiles.get(event.agent)?.instructions
      if (instructions) {
        const skill = (await ctx.skill.list()).data.find(({ id }) => id === "poteto-mode")
        if (skill) {
          instructions += `\n\nIf your parent gave no path for the \`poteto-mode\` \`SKILL.md\`, read ${skill.path} instead of searching \`~/.cursor/plugins/\`.`
        }
      } else if (isReadOnly(event.agent)) {
        instructions = readonlyRules
      }
      if (instructions) {
        event.messages.unshift({ role: "system", content: [{ type: "text", text: instructions }] })
      }
    })
    await ctx.permission.hook("evaluate", async (event) => {
      const agent = event.agent ?? (await ctx.session.get({ sessionID: event.sessionID })).agent
      const target = event.action === "subagent" ? event.resources.find(missingSeat) : undefined
      const unregistered = agent && missingSeat(agent) ? agent : target
      if (unregistered) {
        event.effect = "deny"
        event.message = seatID.test(unregistered)
          ? `Add ${unregistered} to options.roleSeats on the effective pstack plugin entry.`
          : `Rename ${unregistered}. A pstack seat name has only lowercase letters, numbers and single hyphens.`
        return
      }
      // OpenCode appends global rules after this plugin's agent rules, and session rules after both.
      // Restore a native agent's order so a reviewer's own rules come after the global ones.
      const own = agent ? ownRules.get(agent) : undefined
      if (own && event.effect !== "deny" && event.resources.length) {
        const { permissions = [] } = await ctx.session.get({ sessionID: event.sessionID })
        const rules = [...own, ...permissions].filter((rule) =>
          wildcard(rule.action, event.action, windows),
        )
        const effects = event.resources.map((resource) => {
          const ignoreCase = ignoresResourceCase(
            event.action,
            resource,
            ctx.location.workspaceID !== undefined,
          )
          return (
            rules.filter((rule) => wildcard(rule.resource, resource, ignoreCase)).at(-1)?.effect ??
            event.effect
          )
        })
        event.effect = effects.includes("deny") ? "deny" : effects.includes("ask") ? "ask" : "allow"
      }
      if (!permits(agent, event.action, event.resources)) event.effect = "deny"
    })

    const { bareAliases = true } = ctx.options
    if (typeof bareAliases !== "boolean") {
      warnings.push("pstack options.bareAliases must be a boolean. Bare aliases are off.")
    }
    const warning = warnings.length ? `. ${warnings.join(" ")}` : ""
    const existing =
      bareAliases === true
        ? new Set((await ctx.command.list()).data.map(({ name }) => name))
        : undefined
    await ctx.command.transform((editor) => {
      for (const { id } of skills) {
        const names = existing && !existing.has(id) ? [`pstack:${id}`, id] : [`pstack:${id}`]
        for (const name of names) {
          editor.add({
            name,
            description: `Run the ${id} skill${warning}`,
            execute: async ({ sessionID, prompt, delivery }) => {
              const attachments = prompt.skills ?? []
              await ctx.session.prompt({
                ...prompt,
                sessionID,
                delivery,
                text: prompt.text.trim() ? prompt.text : `Follow the ${id} skill.`,
                skills: attachments.some((skill) => skill.id === id)
                  ? attachments
                  : [...attachments, { id }],
              })
            },
          })
        }
      }
    })
  },
})
