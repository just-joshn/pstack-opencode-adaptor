import { randomUUID } from "node:crypto"
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { homedir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { Config } from "@opencode/schema/config"
import { ConfigAgent } from "@opencode/schema/config/agent"
import { ConfigModel } from "@opencode/schema/config/model"
import { ConfigPlugin } from "@opencode/schema/config/plugin"
import { ConfigPolicy } from "@opencode/schema/config/policy"
import { Schema } from "effect"
import {
  applyEdits,
  createScanner,
  findNodeAtLocation,
  format,
  getNodeValue,
  modify,
  parseTree,
  SyntaxKind,
} from "jsonc-parser"
import npa from "npm-package-arg"
import { agentFiles, agentID, frontmatter } from "./agent-files.mjs"
import { allowsExternalFile, allowsNonemptyResource, wildcard } from "./permissions.mjs"
import {
  decodeReviewers,
  expandHome,
  isReserved,
  isReviewer,
  readonlyAgent,
  seatID,
} from "./seats.mjs"

const budgets = { small: "medium", medium: "high", large: "xhigh" }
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

function contents(path, base) {
  const file = path.startsWith("~/") ? join(homedir(), path.slice(2)) : resolve(base, path)
  try {
    return statSync(file).isFile() ? readFileSync(file, "utf8").trim() : ""
  } catch {
    return ""
  }
}

function expanded(data, base, keepEmpty = false) {
  const envs = (text) => text.replace(/\{env:([^}]+)\}/g, (_, name) => process.env[name] ?? "")
  const files = (text) => text.replace(/\{file:([^}]+)\}/g, (_, path) => contents(path, base))
  return JSON.parse(JSON.stringify(data), function (_, value) {
    if (value?.constructor === Object)
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [files(envs(key)), item]),
      )
    if (typeof value !== "string") return value
    const env = envs(value)
    if (!keepEmpty && !env && value && !Array.isArray(this)) return undefined
    return files(env)
  })
}

const statement = Schema.is(Schema.toEncoded(ConfigPolicy.Info))

function config(text, base) {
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
  const raw = getNodeValue(tree)
  const effective = expanded(raw, base)
  // OpenCode flattens V1 skill paths and drops invalid policy statements with a warning.
  const { skills } = effective
  if (skills?.constructor === Object) {
    const { paths = [], urls = [] } = skills
    if (Array.isArray(paths) && Array.isArray(urls)) effective.skills = [...paths, ...urls]
  }
  for (const layer of [effective, effective.experimental]) {
    if (Array.isArray(layer?.policies))
      layer.policies = Schema.decodeUnknownSync(Schema.Array(ConfigPolicy.Info))(
        layer.policies.filter(statement),
      )
  }
  if (!Schema.is(Schema.toEncoded(Config.Info))(effective))
    throw new Error("Invalid OpenCode configuration")
  return { raw, effective }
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
    const mode = statSync(path, { throwIfNoEntry: false })?.mode ?? 0o600
    writeFileSync(temp, after, { flag: "wx", mode: 0o600 })
    chmodSync(temp, mode & 0o777)
    if (read(path) !== before) throw new Error(`File changed during setup: ${path}`)
    renameSync(temp, path)
  } finally {
    rmSync(temp, { force: true })
  }
}

const aliases = ["auto", "inherit-parent"]
const denyAll = { action: "*", resource: "*", effect: "deny" }
const builtins = {
  build: { mode: "primary" },
  plan: { mode: "primary", permissions: [{ action: "edit", resource: "*", effect: "deny" }] },
  general: { mode: "subagent" },
  explore: {
    mode: "subagent",
    permissions: [
      { action: "edit", resource: "*", effect: "deny" },
      { action: "execute", resource: "*", effect: "deny" },
    ],
  },
  title: { mode: "primary", permissions: [denyAll] },
  summary: { mode: "primary", permissions: [denyAll] },
  compaction: { mode: "primary" },
}
// Every role reads pstack's instructions in the installed plugin and may work in a worktree
// outside the project.
const needs = {
  "feature, refactoring": ["read", "edit", "outside"],
  "bug-fix": ["read", "edit", "outside"],
  "perf-issue": ["read", "edit", "outside"],
  hillclimb: ["read", "edit", "outside"],
  "judgment and prose": ["read", "outside"],
  "arena runners": ["read", "edit", "outside"],
  "arena cross-judge pool": ["read", "outside"],
  "swarm workers": ["read", "edit", "shell", "outside"],
  "interrogate reviewers": ["read", "edit", "shell", "outside"],
}
const roles = Object.keys(needs)
// OpenCode checks a path outside the project as a canonical absolute path.
const absolute = {
  rules: [
    { resource: "*", effect: "deny" },
    ...(process.platform === "win32" ? ["?:/*", "//*"] : ["/*"]).map((resource) => ({
      resource,
      effect: "allow",
    })),
  ],
}
const abilities = {
  shell: { text: "run shell commands" },
  outside: {
    text: "reach directories outside the project",
    actions: ["external_directory", "read"],
    allows: (sides) => allowsExternalFile(...sides.map((layers) => [...layers, absolute])),
  },
}
const reviewerActions = ["read", "external_directory"]

const configFolders = [
  join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "opencode"),
  "/etc/opencode",
  "/Library/Application Support/opencode",
  process.env.ProgramData && join(process.env.ProgramData, "opencode"),
]
const validAgent = Schema.is(Schema.toEncoded(ConfigAgent.Info))
const permissionEffect = Schema.Literals(["allow", "ask", "deny"])
const validEffect = Schema.is(permissionEffect)
const positiveSteps = Schema.Int.check(Schema.isGreaterThan(0))
const validLegacyAgent = Schema.is(
  Schema.Struct({
    model: Schema.optional(Schema.String),
    mode: Schema.optional(Schema.Literals(["primary", "subagent", "all"])),
    disable: Schema.optional(Schema.Boolean),
    steps: Schema.optional(positiveSteps),
    maxSteps: Schema.optional(positiveSteps),
    tools: Schema.optional(Schema.Record(Schema.String, Schema.Boolean)),
    permission: Schema.optional(
      Schema.Union([
        permissionEffect,
        Schema.Record(
          Schema.String,
          Schema.Union([permissionEffect, Schema.Record(Schema.String, permissionEffect)]),
        ),
      ]),
    ),
  }),
)

const validModel = Schema.is(ConfigModel.Short)
// A file with a field outside these, and none of the V2 markers, is a V1 file.
const agentFields = new Set([...Object.keys(ConfigAgent.Info.fields), "name", "variant"])
const v2Markers = ["permissions", "request", "system", "disabled"]

function legacyToolEntries(tools) {
  return Object.entries(tools ?? {}).flatMap(([tool, enabled]) =>
    typeof enabled === "boolean" ? [[tool, enabled ? "allow" : "deny"]] : [],
  )
}

function legacyPermissionEntries(permission) {
  return typeof permission === "string" ? [["*", permission]] : Object.entries(permission ?? {})
}

function legacyRules(entries) {
  const actionNames = new Map([
    ["write", "edit"],
    ["patch", "edit"],
    ["apply_patch", "edit"],
    ["bash", "shell"],
    ["task", "subagent"],
  ])
  return Array.from(entries).flatMap(([name, rule]) => {
    const action = actionNames.get(name) ?? name
    const resources = typeof rule === "string" ? [["*", rule]] : Object.entries(rule ?? {})
    return resources.flatMap(([resource, effect]) =>
      validEffect(effect) ? [{ action, resource, effect }] : [],
    )
  })
}

// OpenCode joins a file's variant to that file's model unless the model already names one.
// An expanded model keeps its own variant.
function reference(model, variant) {
  if (typeof model === "object")
    return `${model.providerID}/${model.model}${model.variant ? `#${model.variant}` : ""}`
  const joined = typeof variant === "string" && /^[^#]+$/.test(variant) && !model.includes("#")
  return joined ? `${model}#${variant}` : model
}

// OpenCode translates a V1 agent: permission entries override tools, and maxSteps becomes steps.
function legacyAgent(data) {
  if (!validLegacyAgent(data)) return
  const entries = new Map(
    legacyToolEntries(data.tools).map(([tool, effect]) => [
      tool === "write" || tool === "patch" ? "edit" : tool,
      effect,
    ]),
  )
  for (const [tool, rule] of legacyPermissionEntries(data.permission)) entries.set(tool, rule)
  const steps = data.steps ?? data.maxSteps
  return {
    ...(data.mode && { mode: data.mode }),
    ...(data.disable !== undefined && { disabled: data.disable }),
    ...(steps && { steps }),
    ...(validModel(data.model) && { model: reference(data.model, data.variant) }),
    permissions: legacyRules(entries),
  }
}

function localAgents(base, config, checks) {
  const folder = resolve(base)
  const root =
    basename(folder) === ".opencode" || configFolders.includes(folder)
      ? folder
      : join(folder, ".opencode")
  const found = new Map()
  const selected = new Set(checks.map(([, id]) => id).filter((id) => !aliases.includes(id)))
  for (const kind of ["agent", "mode"]) {
    for (const [id, data] of Object.entries(config[kind] ?? {})) {
      const agent = selected.has(id) && legacyAgent(data)
      if (agent) found.set(id, kind === "mode" ? { ...agent, mode: "primary" } : agent)
    }
  }
  for (const [id, data] of Object.entries(config.agents ?? {}))
    found.set(id, { ...data, ...(data.model && { model: reference(data.model) }) })
  for (const { path, folder: kind } of agentFiles(root)) {
    let data
    try {
      data = frontmatter(readFileSync(path, "utf8")) ?? {}
    } catch (error) {
      throw new Error(
        `Could not read agent file ${path}. Fix its frontmatter or move the file out of the agent folders. ${error.message}`,
      )
    }
    const id = agentID(root, path, data)
    if (isReviewer(id))
      throw new Error(`Native reviewer ${id} can outlive pstack. Remove or rename it in ${path}.`)
    if (!selected.has(id)) continue
    const v1 =
      !v2Markers.some((key) => Object.hasOwn(data, key)) &&
      Object.keys(data).some((key) => !agentFields.has(key))
    const fields = v1
      ? legacyAgent(data)
      : validAgent(data) && {
          ...data,
          ...(data.model && { model: reference(data.model, data.variant) }),
        }
    if (!fields) throw new Error(`Invalid agent file: ${path}`)
    const earlier = found.get(id)
    const previous = earlier?.disabled ? { recreated: true } : earlier
    found.set(id, {
      ...previous,
      ...fields,
      ...(fields.model && { modelFile: path }),
      mode: kind.startsWith("mode") ? "primary" : (fields.mode ?? previous?.mode),
      permissions: [...(previous?.permissions ?? []), ...(fields.permissions ?? [])],
    })
  }
  return found
}

function mode(id, agent) {
  if (isReviewer(id)) return "subagent"
  if (agent?.mode) return agent.mode
  if (agent?.recreated) return "primary"
  if (Object.hasOwn(builtins, id)) return builtins[id].mode
  return agent && !seatID.test(id) ? "primary" : "subagent"
}

function statements(effective, action) {
  return [...(effective.experimental?.policies ?? []), ...(effective.policies ?? [])].filter(
    (statement) => statement.action === action,
  )
}

function checkPlugin(policies, target, base) {
  if (!policies.length) return
  const spec = npa(target, base)
  const local = spec.type === "directory" || spec.type === "file"
  let source = spec.saveSpec
  if (spec.registry) source = (spec.subSpec ?? spec).name
  if (local) source = target.startsWith("file://") ? resolve(fileURLToPath(target)) : spec.fetchSpec
  if (!source) throw new Error(`Cannot verify plugin.use policy for ${target}`)
  const policy = policies.findLast(({ resource, effect }) => {
    if (effect === "deny")
      return wildcard(resource, source) || (!local && wildcard(resource, target))
    if (!local && !spec.registry) return resource === "*" || resource === source
    return wildcard(resource, source)
  })
  if (policy?.effect === "deny")
    throw new Error(`A plugin.use policy keeps pstack from loading. Allow ${source} before setup.`)
}

function checkRole(role, id, agent, effective) {
  const permissions = [
    ...legacyRules(legacyToolEntries(effective.tools)),
    ...legacyRules(legacyPermissionEntries(effective.permission)),
    ...(effective.permissions ?? []),
  ].map(expandHome)
  const fail = (fix) => {
    throw new Error(`${id} cannot serve ${role}. ${fix}`)
  }
  if (agent?.disabled) fail("Enable it or choose another agent.")
  if (mode(id, agent) === "primary") fail('Set its mode to "subagent" or "all".')
  if (agent?.steps === 1) fail("Allow at least two steps so it can call tools.")
  if (role === "arena cross-judge pool") {
    if (aliases.includes(id)) return
    if (!isReviewer(id)) fail("Choose a pstack/readonly seat.")
  }
  const defaults =
    !agent?.recreated && Object.hasOwn(builtins, id) ? (builtins[id].permissions ?? []) : []
  const local = (agent?.permissions ?? []).map(expandHome)
  // OpenCode applies global rules after plugin transforms and before native agent settings.
  // pstack's hook then gives a reviewer's own rules the last word, except over a configured deny.
  const layers = isReviewer(id)
    ? [[...local, ...permissions], local]
    : [[...defaults, ...permissions, ...local]]
  const layersFor = (action) => [
    ...layers.map((rules) => ({ rules: rules.filter((rule) => wildcard(rule.action, action)) })),
    { rules: statements(effective, "tool.use"), prefix: `${action}:` },
  ]
  const able = (need) => {
    const { actions = [need], allows = ([layers]) => allowsNonemptyResource(layers, need) } =
      abilities[need] ?? {}
    if (isReviewer(id) && actions.some((action) => !reviewerActions.includes(action))) return false
    return allows(actions.map(layersFor))
  }
  if (!needs[role].every(able))
    fail(
      `Choose an agent allowed to ${new Intl.ListFormat("en").format(needs[role].map((need) => abilities[need]?.text ?? need))}.`,
    )
}

function setup() {
  const [path, target, action] = process.argv.slice(2)
  if (!path || !target || !["--repair", "--preview", "--apply"].includes(action)) {
    throw new Error("Usage: node setup.mjs <opencode.json(c)> <package> --preview|--apply|--repair")
  }
  const base = dirname(path)
  const linked = lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()
  const file = linked ? realpathSync(path) : path
  const before = read(file)
  if (!before) throw new Error("Install pstack before configuring seats.")
  const bom = before.startsWith("\uFEFF") ? "\uFEFF" : ""
  const { raw: current, effective } = config(before.slice(bom.length), base)
  const literal = (object, used) => {
    for (const key of Object.keys(object ?? {})) {
      const name = expanded(key, base) ?? ""
      if (key !== name && used(name))
        throw new Error(`Write "${name}" as a literal key, not the substitution ${key}`)
    }
  }
  literal(current, (name) => ["agents", "agent", "mode", "instructions", "plugins"].includes(name))
  const plugins = current.plugins ?? []
  const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value)
  for (const plugin of Array.isArray(plugins) ? plugins.filter(record) : []) {
    if (plugin.package !== target) continue
    literal(plugin, (name) => name === "options")
    if (!record(plugin.options)) continue
    literal(plugin.options, (name) => ["roleSeats", "readonlyAgents"].includes(name))
    if (record(plugin.options.readonlyAgents)) literal(plugin.options.readonlyAgents, () => true)
  }
  Schema.decodeUnknownSync(ConfigPlugin.Plugins, strict)(plugins)
  const matches = plugins.flatMap((p, i) =>
    (typeof p === "string" ? p : p.package) === target ? [i] : [],
  )
  const index = matches[0]
  const control = effective.plugins
    ?.slice(index + 1)
    .map((p) => (typeof p === "string" ? p : p.package))
    .findLast((name) => /^-?(?:pstack|\*)$/.test(name))
  if (matches.length !== 1 || control?.startsWith("-")) {
    throw new Error("Expected one enabled pstack package matching the supplied target.")
  }
  checkPlugin(statements(effective, "plugin.use"), expanded(target, base), base)
  const entry = plugins[index]
  const options = typeof entry === "string" ? {} : (entry.options ?? {})
  if (!Schema.is(optionsSchema)(effective.plugins[index].options ?? {}))
    throw new Error("Invalid pstack options")
  const registered = new Set(options.roleSeats)
  const reviewers = { ...options.readonlyAgents }
  for (const map of ["agent", "mode"]) {
    for (const id of Object.keys(current[map] ?? {})) {
      if (isReviewer(id) || isReviewer(expanded(id, base) ?? ""))
        throw new Error(
          `Move the pstack reviewer ${id} from the legacy "${map}" map to "agents" in the V2 shape, then rerun setup.`,
        )
    }
  }
  const native = current.agents ?? {}
  let text = before.slice(bom.length)
  const formattingOptions = { insertSpaces: true, tabSize: 2 }
  const set = (path, value, getInsertionIndex) => {
    text = applyEdits(text, modify(text, path, value, { formattingOptions, getInsertionIndex }))
  }
  literal(native, isReviewer)
  for (const [id, settings] of Object.entries(native)) {
    if (!isReviewer(id)) continue
    if (id !== readonlyAgent && !seatID.test(id)) throw new Error(`Invalid reviewer ID: ${id}`)
    if (reviewers[id]) throw new Error(`Resolve duplicate reviewer settings: ${id}`)
    reviewers[id] = settings
    set(["agents", id], undefined)
  }
  const rule = resolve(base, "rules/pstack-models.md")
  const checks = []
  const selected = new Set()
  let models = {}
  let mapping
  if (action !== "--repair") {
    if (options.bareAliases !== undefined && typeof options.bareAliases !== "boolean") {
      throw new Error("pstack options.bareAliases must be a boolean (true or false).")
    }
    const plan = Schema.decodeUnknownSync(planSchema, strict)(JSON.parse(readFileSync(0, "utf8")))
    models = plan.models
    literal(native, (id) => Object.hasOwn(models, id))
    const lines = [
      "# format: opencode-agents",
      "# defaults: 3",
      `# budget: ${plan.budget} (${budgets[plan.budget]})`,
    ]
    for (const role of roles) {
      const ids = plan.roles[role]
      if (!ids?.length) throw new Error(`Missing choices for ${role}`)
      for (const id of ids) {
        const invalid = (why) => new Error(`Agent ID ${JSON.stringify(id)} for ${role} ${why}`)
        if (!id) throw invalid("is empty.")
        if (id.includes(",")) throw invalid("has a comma, which separates IDs on its role line.")
        if (/[\p{Cc}\u2028\u2029]/u.test(id))
          throw invalid("has a line break or other control character.")
        if (/^\s|\s$/.test(id)) throw invalid("starts or ends with white space.")
        checks.push([role, id])
        if (!isReserved(id)) continue
        if (!seatID.test(id)) throw invalid("is not a named pstack seat.")
        selected.add(id)
        registered.add(id)
      }
      lines.push(`${role}: ${ids.join(", ")}`)
    }
    if (Object.keys(plan.roles).length !== roles.length) throw new Error("Unexpected role")
    for (const [id, model] of Object.entries(plan.models)) {
      if (!selected.has(id)) throw new Error(`Unexpected model override: ${id}`)
      literal((isReviewer(id) ? reviewers : native)[id], (name) => ["model", "mode"].includes(name))
      const all = expanded((isReviewer(id) ? reviewers : native)[id] ?? {}, base).mode === "all"
      if (isReviewer(id))
        reviewers[id] = { ...reviewers[id], model, ...(!all && { mode: "subagent" }) }
      else {
        if (!all) set(["agents", id, "mode"], "subagent")
        set(["agents", id, "model"], model)
      }
    }
    mapping = `${lines.join("\n")}\n`
    if (!current.instructions?.includes(rule)) set(["instructions", -1], rule)
  }
  const updated = { ...options, roleSeats: [...registered], readonlyAgents: reviewers }
  if (Schema.decodeUnknownExit(agents, strict)(expanded(reviewers, base))._tag === "Failure")
    throw new Error("Invalid reviewer settings")
  // OpenCode passes plugin options with unset placeholders as empty strings.
  const applied = decodeReviewers(expanded(reviewers, base, true))
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  // jsonc-parser's append edit puts the new item before comments on the old last item.
  const appendItems = (path, items) => {
    const array = findNodeAtLocation(parseTree(text), path)
    const last = array.children.at(-1)
    const edits = []
    let trailingComma = false
    if (last) {
      const end = last.offset + last.length
      const scanner = createScanner(text, true)
      scanner.setPosition(end)
      trailingComma = scanner.scan() === SyntaxKind.CommaToken
      if (!trailingComma) edits.push({ offset: end, length: 0, content: "," })
    }
    edits.push({
      offset: array.offset + array.length - 1,
      length: 0,
      content: items.map((item) => JSON.stringify(item)).join(",") + (trailingComma ? "," : ""),
    })
    const edited = applyEdits(text, edits)
    const range = { offset: array.offset, length: array.length + edited.length - text.length }
    text = applyEdits(edited, format(edited, range, formattingOptions))
  }
  const merge = (path, before, after) => {
    if (same(before, after)) return
    if (record(before) && record(after)) {
      for (const key of new Set([...Object.keys(before), ...Object.keys(after)]))
        merge([...path, key], before[key], after[key])
    } else if (
      Array.isArray(before) &&
      Array.isArray(after) &&
      same(before, after.slice(0, before.length))
    ) {
      appendItems(path, after.slice(before.length))
    } else set(path, after, () => 0)
  }
  if (typeof entry === "string") set(["plugins", index], { package: target, options: updated })
  else merge(["plugins", index, "options"], entry.options, updated)
  const { effective: planned } = config(text, base)
  const local = localAgents(base, planned, checks)
  for (const [id, model] of Object.entries(models)) {
    const agent = local.get(id)
    if (!isReviewer(id) && agent?.model && agent.model !== model)
      throw new Error(
        `${id} would run ${agent.model} from ${agent.modelFile}, not ${model}. Remove the model from that file or choose ${agent.model}.`,
      )
  }
  for (const id of selected) {
    const settings = isReviewer(id) ? applied[id] : local.get(id)
    if (settings?.disabled || !settings?.model) throw new Error(`No enabled model for ${id}`)
  }
  for (const [role, id] of checks) {
    const agent = isReviewer(id) ? applied[id] : local.get(id)
    checkRole(role, id, aliases.includes(id) ? undefined : agent, planned)
  }
  if (action === "--preview") {
    console.log(mapping)
    return
  }
  const previous = mapping ? read(rule) : undefined
  if (mapping) mkdirSync(dirname(rule), { recursive: true })
  replace(file, before, bom + text)
  try {
    if (mapping) replace(rule, previous, mapping)
  } catch (error) {
    replace(file, bom + text, before)
    throw error
  }
}

setup()
