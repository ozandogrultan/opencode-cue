export type Item =
  | { kind: "word"; text: string }
  | { kind: "free"; text: string }
  | { kind: "group"; alternatives: Item[][] }

export type Completion = {
  /** Text shown dimmed after the cursor. */
  inline: string
  /** Literal values matching what has been typed for the current argument. */
  options: string[]
  partial: string
  /** Literal arguments already typed. */
  path: string[]
  /** Literal sub-options of each option. */
  children: string[][]
}

const CLOSERS: Record<string, string> = { "[": "]", "<": ">", "(": ")" }

function closing(text: string, start: number): number {
  const stack: string[] = []
  for (let index = start; index < text.length; index++) {
    const char = text[index]
    if (CLOSERS[char]) stack.push(CLOSERS[char])
    else if (char === stack.at(-1)) {
      stack.pop()
      if (!stack.length) return index
    }
  }
  return -1
}

function alternatives(text: string): string[] {
  const parts: string[] = []
  let start = 0
  for (let index = 0; index < text.length; index++) {
    if (CLOSERS[text[index]]) {
      const end = closing(text, index)
      if (end > 0) index = end
    } else if (text[index] === "|" || text[index] === "·") {
      parts.push(text.slice(start, index))
      start = index + 1
    }
  }
  return [...parts, text.slice(start)].map((part) => part.trim()).filter(Boolean)
}

/** `[a|b [c|d]]` is a choice, `[name]` and `<name>` are free text, and bare words are literals. */
export function parseHint(hint: string): Item[] {
  const items: Item[] = []
  let index = 0
  while (index < hint.length) {
    const char = hint[index]
    if (/\s/.test(char)) {
      index++
      continue
    }
    const end = CLOSERS[char] ? closing(hint, index) : -1
    if (end > 0) {
      const inner = hint.slice(index + 1, end).trim()
      const choices = char === "[" ? alternatives(inner) : []
      if (choices.length > 1) items.push({ kind: "group", alternatives: choices.map(parseHint) })
      else if (inner) items.push({ kind: "free", text: inner.replace(/^<(.*)>$/, "$1") })
      index = end + 1
      continue
    }
    const word = /^[^\s[<(]+|^./.exec(hint.slice(index))![0]
    items.push({ kind: "word", text: word })
    index += word.length
  }
  return items
}

/** Finds the first bracketed choice, the form OpenCode's own command descriptions use. */
export function hintFromDescription(description: string | undefined): string | undefined {
  if (!description) return
  for (let index = description.indexOf("["); index >= 0; index = description.indexOf("[", index + 1)) {
    const end = closing(description, index)
    if (end < 0) continue
    if (alternatives(description.slice(index + 1, end)).length > 1) return description.slice(index, end + 1)
  }
}

export function hintFromFrontmatter(markdown: string): string | undefined {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown)?.[1]
  const raw = frontmatter && /^argument-hint:[ \t]*(.+)$/m.exec(frontmatter)?.[1].trim()
  if (!raw) return
  return /^(["'])(.*)\1$/.exec(raw)?.[2] ?? raw
}

type Head = { item: Exclude<Item, { kind: "group" }>; rest: Item[] }

function heads(sequence: Item[]): Head[] {
  const [item, ...rest] = sequence
  if (!item) return []
  if (item.kind !== "group") return [{ item, rest }]
  return item.alternatives.flatMap((alternative) => heads([...alternative, ...rest]))
}

function describe(sequences: Item[][]): string {
  const labels = [...new Set(sequences.flatMap(heads).map(({ item }) => item.kind === "free" ? `<${item.text}>` : item.text))]
  if (!labels.length) return ""
  if (labels.length === 1) return labels[0].startsWith("<") ? `[${labels[0].slice(1, -1)}]` : labels[0]
  return `[${labels.join("|")}]`
}

const literals = (sequences: Item[][]) =>
  [...new Set(sequences.flatMap(heads).flatMap(({ item }) => item.kind === "word" ? [item.text] : []))]

export function complete(hint: Item[], input: string): Completion | undefined {
  const tokens = input.split(/\s+/)
  const partial = tokens.pop() ?? ""
  const path: string[] = []
  let sequences = [hint]
  for (const token of tokens) {
    if (!token) continue
    const next = sequences.flatMap(heads)
    const literal = next.filter(({ item }) => item.kind === "word" && item.text.toLowerCase() === token.toLowerCase())
    if (literal.length) path.push(token.toLowerCase())
    sequences = (literal.length ? literal : next.filter(({ item }) => item.kind === "free")).map(({ rest }) => rest)
  }
  const words = literals(sequences)
  const result = (inline: string, options: string[]): Completion => ({
    inline,
    options,
    partial,
    path,
    children: options.map((option) => literals(sequences.flatMap(heads).flatMap(({ item, rest }) => item.kind === "word" && item.text === option ? [rest] : []))),
  })
  if (!partial) {
    const inline = describe(sequences)
    return inline ? result(inline, words) : undefined
  }
  const options = words.filter((word) => word.toLowerCase().startsWith(partial.toLowerCase()))
  if (!options.some((word) => word.length > partial.length)) return
  return result("", options)
}

/** Splits a single-line `/name arguments` draft; undefined until the name is followed by a space. */
export function parseDraft(text: string): { name: string; input: string } | undefined {
  const match = /^\/(\S+)[ \t]([^\n]*)$/.exec(text)
  return match ? { name: match[1], input: match[2].trimStart() } : undefined
}
