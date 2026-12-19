import { readdirSync, realpathSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
const ignored = new Set(["node_modules", ".git", ".venv", "venv", "__pycache__"])

// OpenCode reads agent/ then agents/ recursively, then mode/ and modes/ at the top level only.
export function* agentFiles(root) {
  function* walk(dir, folder, deep, ancestors = []) {
    let real
    let names
    try {
      real = realpathSync(dir)
      names = readdirSync(dir).sort()
    } catch (error) {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return
      throw error
    }
    if (ancestors.includes(real)) return
    for (const name of names) {
      if (ignored.has(name)) continue
      const path = join(dir, name)
      const stat = statSync(path, { throwIfNoEntry: false })
      if (deep && stat?.isDirectory()) yield* walk(path, folder, true, [...ancestors, real])
      else if (stat?.isFile() && /\.md$/i.test(name)) yield { path, folder }
    }
  }
  for (const folder of ["agent", "agents"]) yield* walk(join(root, folder), folder, true)
  for (const folder of ["mode", "modes"]) yield* walk(join(root, folder), folder, false)
}

const yaml = (text) => require("yaml").parse(text, { merge: true })

function parse(text) {
  const content = text.replace(/^\uFEFF/, "")
  if (!content.startsWith("---") || content[3] === "-") return
  const rest = content.slice(3)
  const line = rest.search(/\r?\n|$/)
  const language = rest.slice(0, line).trim().toLowerCase()
  const end = rest.indexOf("\n---")
  const header = rest.slice(line, end === -1 ? undefined : end)
  if (language === "json") return JSON.parse(header)
  if (!["", "yaml", "yml"].includes(language))
    throw new Error(`Unsupported frontmatter: ${language}`)
  return yaml(header)
}

// OpenCode skips an agent file whose frontmatter still fails after this retry.
export function frontmatter(text) {
  try {
    return parse(text)
  } catch (error) {
    try {
      return parse(blockScalars(text))
    } catch {
      throw error
    }
  }
}

// OpenCode's retry turns a top-level `key: value` line into a block scalar when the value has a
// colon that YAML rejects, or text after a flow collection.
function blockScalars(text) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (!match) return text
  let open
  const lines = match[1].split(/\r?\n/).flatMap((line) => {
    if (open) {
      open = flow(line, open).state
      return [line]
    }
    if (line.trim().startsWith("#") || line.trim() === "" || /^\s+/.test(line)) return [line]
    const field = line.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*:\s*(.*)$/)
    if (!field) return [line]
    const value = field[2].trim()
    if (value === "" || value.startsWith('"') || value.startsWith("'")) return [line]
    if (value.startsWith("[") || value.startsWith("{")) {
      const { status, state } = flow(value, { stack: [], quote: undefined })
      if (status === "open") open = state
      if (status !== "trailing") return [line]
    } else if (!value.includes(":") || parses(line)) return [line]
    return [`${field[1]}: |-`, `  ${value}`]
  })
  return text.replace(match[1], () => lines.join("\n"))
}

function parses(line) {
  try {
    yaml(line)
    return true
  } catch {
    return false
  }
}

function flow(text, { stack: outer, quote: initial }) {
  const stack = [...outer]
  let quote = initial
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (quote === '"') {
      if (char === "\\") i++
      else if (char === '"') quote = undefined
      continue
    }
    if (quote === "'") {
      if (char === "'" && text[i + 1] === "'") i++
      else if (char === "'") quote = undefined
      continue
    }
    if ((char === '"' || char === "'") && (i === 0 || /[\s[{,:]/.test(text[i - 1]))) {
      quote = char
      continue
    }
    if (char === "#" && (i === 0 || /\s/.test(text[i - 1]))) break
    if (char === "[") stack.push("]")
    else if (char === "{") stack.push("}")
    else if (char === "]" || char === "}") {
      if (stack.at(-1) !== char) return { status: "invalid" }
      stack.pop()
      if (!stack.length) {
        const after = text.slice(i + 1).trim()
        return { status: after === "" || after.startsWith("#") ? "closed" : "trailing" }
      }
    }
  }
  return { status: "open", state: { stack, quote } }
}

export function agentID(root, path, data) {
  if (typeof data?.name === "string") return data.name
  return relative(root, path)
    .replaceAll("\\", "/")
    .split("/")
    .slice(1)
    .join("/")
    .replace(/\.md$/, "")
}
