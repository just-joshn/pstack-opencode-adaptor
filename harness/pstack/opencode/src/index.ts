import { readdir, readFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { Plugin, Skill } from "@opencode/plugin"
import { parse } from "yaml"

const root = new URL("../", import.meta.url)
const adapter = fileURLToPath(new URL("docs/harness/opencode.md", root))
const worker = fileURLToPath(new URL("skills/poteto-mode/worker.md", root))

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
    const [skills, poteto, reviewer] = await Promise.all([
      readSkills(),
      readMarkdown(new URL("agents/poteto-agent.md", root)),
      readMarkdown(new URL("agents/comment-sicko.md", root)),
    ])

    await ctx.skill.transform((editor) => {
      for (const skill of skills) {
        if (!editor.get(skill.id)) editor.add(skill)
      }
    })

    await ctx.agent.transform((editor) => {
      editor.update("pstack/poteto-agent", (agent) => {
        agent.mode = "subagent"
        agent.description = poteto.description
        agent.system = `Read ${worker} before anything else.\nRead ${adapter} before applying pstack instructions.\n\n${poteto.content}`
      })
      editor.update("pstack/comment-sicko", (agent) => {
        agent.mode = "subagent"
        agent.description = reviewer.description
        agent.system = reviewer.content
      })
    })

    const existing = new Set((await ctx.command.list()).data.map(({ name }) => name))
    await ctx.command.transform((editor) => {
      for (const { id } of skills) {
        const names = existing.has(id) ? [`pstack:${id}`] : [`pstack:${id}`, id]
        for (const name of names) {
          editor.add({
            name,
            description: `Run the ${id} skill`,
            execute: async ({ sessionID, prompt, delivery }) => {
              const attachments = prompt.skills ?? []
              await ctx.session.prompt({
                ...prompt,
                sessionID,
                delivery,
                text: prompt.text || `Follow the ${id} skill.`,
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
