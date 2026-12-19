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

export function frontmatter(text) {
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
  return require("yaml").parse(header, { merge: true })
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
