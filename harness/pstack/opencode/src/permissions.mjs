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

function characters({ rules }, state) {
  const chars = new Set([otherCharacter])
  for (const [i, indices] of state.entries()) {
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

function reachesAllowed(side, state, action, chars = (state) => characters(side, state)) {
  const expand = (state) => [...chars(state)].map((char) => advance(side, state, char))
  return search(state, expand, (state) => allows(side, state), action)
}

export function allowsNonemptyResource(layers, action) {
  const side = compile(layers)
  return reachesAllowed(side, side.start, action)
}

// OpenCode checks a file outside the project as `<directory>/*` against `external_directory`,
// then as `<directory>/<name>` against `read`, so both must pass along one directory.
export function allowsExternalFile(directoryLayers, fileLayers) {
  const action = "external_directory and read"
  const directory = compile(directoryLayers)
  const file = compile(fileLayers)
  const name = (state) => [...characters(file, state)].filter((char) => char !== "/")
  const expand = ({ states: [d, f] }) =>
    [...new Set([...characters(directory, d), ...characters(file, f), "/"])].map((char) => ({
      states: [advance(directory, d, char), advance(file, f, char)],
      boundary: char === "/",
    }))
  const found = ({ states: [d, f], boundary }) =>
    boundary &&
    allows(directory, advance(directory, d, "*")) &&
    reachesAllowed(file, f, action, name)
  return search({ states: [directory.start, file.start], boundary: false }, expand, found, action)
}
