import { randomUUID } from "node:crypto"
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { Config } from "@opencode/schema/config"
import { ConfigAgent } from "@opencode/schema/config/agent"
import { ConfigModel } from "@opencode/schema/config/model"
import { ConfigPlugin } from "@opencode/schema/config/plugin"
import { Schema } from "effect"
import { applyEdits, modify, parseTree, getNodeValue } from "jsonc-parser"
import { isReviewer, readonlyAgent, seatID } from "./seats.mjs"

const budgets = { small: "medium", medium: "high", large: "xhigh" }
const roles = [
  "feature, refactoring",
  "bug-fix",
  "perf-issue",
  "hillclimb",
  "judgment and prose",
  "arena runners",
  "arena cross-judge pool",
  "swarm workers",
  "interrogate reviewers",
]
const planSchema = Schema.Struct({
  budget: Schema.Literals(Object.keys(budgets)),
  roles: Schema.Record(Schema.String, Schema.Array(Schema.String)),
  models: Schema.Record(Schema.String, ConfigModel.Short),
})
const strict = { onExcessProperty: "error" }
const agents = Schema.Record(Schema.String, Schema.toEncoded(ConfigAgent.Info))
const optionsSchema = Schema.Struct({
  roleSeats: Schema.optional(Schema.Array(Schema.String)),
  readonlyAgents: Schema.optional(agents),
})

function expanded(data) {
  return JSON.parse(JSON.stringify(data), (_, value) =>
    typeof value === "string"
      ? value.replace(/\{env:([^}]+)\}/g, (_, name) => process.env[name] ?? "")
      : value,
  )
}

function config(text) {
  const errors = []
  const tree = parseTree(text, errors, { allowTrailingComma: true })
  if (errors.length || tree?.type !== "object")
    throw new Error("Expected a valid JSONC config object")
  function checkKeys(node) {
    if (node.type === "object") {
      const keys = node.children.map((field) => field.children[0].value)
      if (new Set(keys).size !== keys.length)
        throw new Error(`Duplicate key in object at offset ${node.offset}`)
    }
    node.children?.forEach(checkKeys)
  }
  checkKeys(tree)
  const data = getNodeValue(tree)
  if (!Schema.is(Schema.toEncoded(Config.Info))(expanded(data)))
    throw new Error("Invalid OpenCode configuration")
  return data
}

function read(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) return undefined
  if (!stat.isFile()) throw new Error(`Expected a regular file: ${path}`)
  return readFileSync(path, "utf8")
}

function replace(path, before, after) {
  if (before === after) return
  const temp = `${path}.${randomUUID()}.tmp`
  try {
    writeFileSync(temp, after, { flag: "wx", mode: 0o600 })
    if (read(path) !== before) throw new Error(`File changed during setup: ${path}`)
    renameSync(temp, path)
  } finally {
    rmSync(temp, { force: true })
  }
}

function checkRunner(id, agent, permissions = []) {
  const rules = [...permissions, ...(agent?.permissions ?? [])]
  const edit = rules.findLast(
    ({ action, resource }) => (action === "*" || action === "edit") && resource === "*",
  )
  if (isReviewer(id) || id === "pstack/bootstrap" || agent?.disabled || edit?.effect === "deny") {
    throw new Error(`Arena runners must produce files. Choose a write-capable agent for ${id}.`)
  }
}

function setup() {
  const [file, target, action] = process.argv.slice(2)
  if (!file || !target || !["--repair", "--preview", "--apply"].includes(action)) {
    throw new Error("Usage: node setup.mjs <opencode.json(c)> <package> --preview|--apply|--repair")
  }
  const before = read(file)
  if (!before) throw new Error("Install pstack before configuring seats.")
  const current = config(before)
  const plugins = current.plugins ?? []
  Schema.decodeUnknownSync(ConfigPlugin.Plugins, strict)(plugins)
  const matches = plugins.flatMap((p, i) =>
    (typeof p === "string" ? p : p.package) === target ? [i] : [],
  )
  const index = matches[0]
  const control = expanded(plugins.slice(index + 1))
    .map((p) => (typeof p === "string" ? p : p.package))
    .findLast((name) => /^-?(?:pstack|\*)$/.test(name))
  if (matches.length !== 1 || control?.startsWith("-")) {
    throw new Error("Expected one enabled pstack package matching the supplied target.")
  }
  const entry = plugins[index]
  const options = typeof entry === "string" ? {} : (entry.options ?? {})
  if (!Schema.is(optionsSchema)(expanded(options))) throw new Error("Invalid pstack options")
  const registered = new Set(options.roleSeats)
  const reviewers = { ...options.readonlyAgents }
  const native = current.agents ?? {}
  let text = before
  const set = (path, value) => {
    text = applyEdits(
      text,
      modify(text, path, value, { formattingOptions: { insertSpaces: true, tabSize: 2 } }),
    )
  }
  for (const [id, settings] of Object.entries(native)) {
    if (!isReviewer(id)) continue
    if (id !== readonlyAgent && !seatID.test(id)) throw new Error(`Invalid reviewer ID: ${id}`)
    if (reviewers[id]) throw new Error(`Resolve duplicate reviewer settings: ${id}`)
    reviewers[id] = settings
    set(["agents", id], undefined)
  }
  const rule = resolve(dirname(file), "rules/pstack-models.md")
  let mapping
  if (action !== "--repair") {
    if (options.bareAliases !== undefined && typeof options.bareAliases !== "boolean") {
      throw new Error("pstack options.bareAliases must be a boolean (true or false).")
    }
    const plan = Schema.decodeUnknownSync(planSchema, strict)(JSON.parse(readFileSync(0, "utf8")))
    const lines = [
      "# format: opencode-agents",
      "# defaults: 3",
      `# budget: ${plan.budget} (${budgets[plan.budget]})`,
    ]
    const selected = new Set()
    for (const role of roles) {
      const ids = plan.roles[role]
      if (!ids?.length) throw new Error(`Missing choices for ${role}`)
      for (const id of ids) {
        if (!/^[\w./-]+$/.test(id)) throw new Error(`Invalid agent for ${role}`)
        if (role === "arena runners") checkRunner(id, native[id], current.permissions)
        if (!id.startsWith("pstack/")) continue
        if (!seatID.test(id)) throw new Error(`Expected a named pstack seat: ${id}`)
        selected.add(id)
        registered.add(id)
      }
      lines.push(`${role}: ${ids.join(", ")}`)
    }
    if (Object.keys(plan.roles).length !== roles.length) throw new Error("Unexpected role")
    for (const [id, model] of Object.entries(plan.models)) {
      if (!selected.has(id)) throw new Error(`Unexpected model override: ${id}`)
      if (isReviewer(id)) reviewers[id] = { ...reviewers[id], model, mode: "subagent" }
      else {
        set(["agents", id, "mode"], "subagent")
        set(["agents", id, "model"], model)
      }
    }
    for (const id of selected) {
      const settings = isReviewer(id) ? reviewers[id] : native[id]
      if (settings?.disabled || !(plan.models[id] ?? settings?.model))
        throw new Error(`No enabled model for ${id}`)
    }
    mapping = `${lines.join("\n")}\n`
    if (!current.instructions?.includes(rule)) set(["instructions", -1], rule)
  }
  const updated = { ...options, roleSeats: [...registered], readonlyAgents: reviewers }
  if (Schema.decodeUnknownExit(agents, strict)(expanded(reviewers))._tag === "Failure")
    throw new Error("Invalid reviewer settings")
  set(["plugins", index], { package: target, options: updated })
  config(text)
  if (action === "--preview") {
    console.log(mapping)
    return
  }
  const previous = mapping ? read(rule) : undefined
  if (mapping) mkdirSync(dirname(rule), { recursive: true })
  replace(file, before, text)
  try {
    if (mapping) replace(rule, previous, mapping)
  } catch (error) {
    replace(file, text, before)
    throw error
  }
}

setup()
