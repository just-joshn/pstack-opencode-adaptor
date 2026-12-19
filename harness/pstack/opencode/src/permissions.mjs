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

// A resource passes when no layer's last matching rule denies it. A layer's prefix is
// matched before the resource, as tool.use policies see `action:resource`.
export function allowsNonemptyResource(layers, action) {
  const all = layers.flatMap(({ rules }, layer) => rules.map((rule) => ({ ...rule, layer })))
  const patterns = all.map(({ resource }) => resource.replaceAll("\\", "/"))
  const start = patterns.map((p, i) => consume(p, layers[all[i].layer].prefix ?? ""))
  const seen = new Set()
  const queue = [start]
  for (const state of queue) {
    const chars = new Set([otherCharacter])
    for (const [i, indices] of state.entries()) {
      for (const j of indices) {
        const token = patterns[i][j]
        if (token && token !== "*" && token !== "?") chars.add(token)
      }
    }
    for (const char of chars) {
      const next = patterns.map((p, i) => step(p, state[i], char))
      const key = JSON.stringify(next)
      if (seen.has(key)) continue
      if (seen.size >= maxStates)
        throw new Error(`The ${action} rules are too complex to check. Simplify them.`)
      seen.add(key)
      const effects = layers.map(() => "allow")
      for (const [i, pattern] of patterns.entries())
        if (accepts(pattern, next[i])) effects[all[i].layer] = all[i].effect
      if (!effects.includes("deny")) return true
      queue.push(next)
    }
  }
  return false
}
