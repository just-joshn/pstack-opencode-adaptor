function includeEmptyStars(pattern, indices) {
  const result = new Set(indices)
  for (const i of result) if (pattern[i] === "*") result.add(i + 1)
  return [...result].sort((a, b) => a - b)
}

function step(pattern, state, char) {
  const next = []
  for (const i of state) {
    const token = pattern[i]
    if (token === "*") next.push(i)
    else if (token === "?" || token === char) next.push(i + 1)
  }
  return includeEmptyStars(pattern, next)
}

function consume(pattern, text) {
  let state = includeEmptyStars(pattern, [0])
  for (let i = 0; i < text.length; i++) state = step(pattern, state, text[i])
  return state
}

function accepts(pattern, state) {
  return (
    state.includes(pattern.length) || (pattern.endsWith(" *") && state.includes(pattern.length - 2))
  )
}

export function wildcard(pattern, value) {
  const glob = pattern.replaceAll("\\", "/")
  return accepts(glob, consume(glob, value.replaceAll("\\", "/")))
}

const otherCharacter = null
const maxStates = 20_000

// A layer's prefix is matched before the resource, as tool.use policies see `action:resource`.
function compile(layers) {
  const rules = layers.flatMap(({ rules }, layer) =>
    rules.map(({ resource, effect }) => ({
      pattern: resource.replaceAll("\\", "/"),
      effect,
      layer,
    })),
  )
  const start = rules.map(({ pattern, layer }) => consume(pattern, layers[layer].prefix ?? ""))
  return { layers, rules, start }
}

const advance = ({ rules }, state, char) =>
  rules.map(({ pattern }, i) => step(pattern, state[i], char))

// A resource passes when no layer's last matching rule denies it.
function allows({ layers, rules }, state) {
  const effects = layers.map(() => "allow")
  for (const [i, { pattern, effect, layer }] of rules.entries())
    if (accepts(pattern, state[i])) effects[layer] = effect
  return !effects.includes("deny")
}

// A character only deny rules are waiting for never helps. The other character leaves every
// remaining rule in the same state and those deny rules no closer to matching.
function characters({ rules }, state) {
  const chars = new Set([otherCharacter])
  for (const [i, indices] of state.entries()) {
    if (rules[i].effect === "deny") continue
    for (const j of indices) {
      const token = rules[i].pattern[j]
      if (token && token !== "*" && token !== "?") chars.add(token)
    }
  }
  return chars
}

function search(start, expand, found, action) {
  const seen = new Set()
  const queue = [start]
  for (const state of queue) {
    for (const next of expand(state)) {
      const key = JSON.stringify(next)
      if (seen.has(key)) continue
      if (seen.size >= maxStates)
        throw new Error(`The ${action} rules are too complex to check. Simplify them.`)
      seen.add(key)
      if (found(next)) return true
      queue.push(next)
    }
  }
  return false
}

const run = (side, tokens) => tokens.reduce((state, char) => advance(side, state, char), side.start)

// Filling each rule's `*` with one other character or with nothing, and its `?` with one other
// character, often yields a witness long before the exhaustive search would reach one.
function candidates(...sides) {
  const result = [[otherCharacter], ["/", otherCharacter]]
  for (const { layers, rules } of sides) {
    for (const { pattern, layer } of rules) {
      const prefix = layers[layer].prefix ?? ""
      const tokens = (pattern.startsWith(prefix) ? pattern.slice(prefix.length) : pattern).split("")
      result.push(tokens.map((token) => (token === "*" || token === "?" ? otherCharacter : token)))
      result.push(
        tokens
          .filter((token) => token !== "*")
          .map((token) => (token === "?" ? otherCharacter : token)),
      )
    }
  }
  return result
}

export function allowsNonemptyResource(layers, action) {
  const side = compile(layers)
  if (candidates(side).some((tokens) => tokens.length && allows(side, run(side, tokens))))
    return true
  const expand = (state) => [...characters(side, state)].map((char) => advance(side, state, char))
  return search(side.start, expand, (state) => allows(side, state), action)
}

// OpenCode canonicalizes a path outside the project, so no segment is empty, `.` or `..`,
// except the leading `//` of a Windows UNC path. Returns undefined for a step no path takes.
function segment(current, char) {
  if (char === "/") {
    if (current === "start") return "root"
    if (current === "root" && process.platform === "win32") return ""
    return current === "name" ? "" : undefined
  }
  if (current === "name" || current === "..") return "name"
  if (current === ".") return char === "." ? ".." : "name"
  return char === "." ? "." : "name"
}

function canonical(tokens) {
  let current = "start"
  for (const char of tokens) if ((current = segment(current, char)) === undefined) return false
  return current === "name"
}

// OpenCode checks a file outside the project as `<directory>/*` against `external_directory`,
// then as `<directory>/<name>` against `read`, so both must pass along one directory.
export function allowsExternalFile(directoryLayers, fileLayers) {
  const action = "external_directory and read"
  const directory = compile(directoryLayers)
  const file = compile(fileLayers)
  for (const candidate of candidates(directory, file)) {
    const tokens = candidate.at(-1) === "/" ? [...candidate, otherCharacter] : candidate
    const slash = tokens.lastIndexOf("/")
    if (slash < 0 || !canonical(tokens)) continue
    const boundary = [...tokens.slice(0, slash + 1), "*"]
    if (allows(directory, run(directory, boundary)) && allows(file, run(file, tokens))) return true
  }
  const expandName = ({ state, segment: current }) =>
    [...characters(file, state)]
      .filter((char) => char !== "/")
      .map((char) => ({ state: advance(file, state, char), segment: segment(current, char) }))
  const foundName = ({ state, segment: current }) => current === "name" && allows(file, state)
  const expand = ({ states: [d, f], segment: current }) =>
    [...new Set([...characters(directory, d), ...characters(file, f), "/"])].flatMap((char) => {
      const next = segment(current, char)
      if (next === undefined) return []
      return [
        {
          states: [advance(directory, d, char), advance(file, f, char)],
          segment: next,
          boundary: char === "/",
        },
      ]
    })
  const found = ({ states: [d, f], boundary }) =>
    boundary &&
    allows(directory, advance(directory, d, "*")) &&
    search({ state: f, segment: "" }, expandName, foundName, action)
  return search({ states: [directory.start, file.start], segment: "start" }, expand, found, action)
}
