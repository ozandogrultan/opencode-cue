import type { Item } from "./hint"

/** One documented list item or table row. */
export type Entry = {
  /** Argument paths after the command name, such as ["debug", "on"]. */
  paths: string[][]
  /** The paths that are not parenthesised aliases. */
  primary: string[][]
  text: string
}

const LITERAL = /^[a-z][a-z0-9-]*$/
const SEPARATOR = /\s[—–]\s|\s-\s|:\s/y
/** What may stand between the code spans that name an option. */
const FILLER = /^(?:[\s/,|()*_:]|\bor\b|\band\b|\balias(?:es)?\b)*$/

function splitItem(item: string): [head: string, rest: string] | undefined {
  let code = false
  for (let index = 0; index < item.length; index++) {
    if (item[index] === "`") code = !code
    SEPARATOR.lastIndex = index
    const match = !code && SEPARATOR.exec(item)
    if (match) return [item.slice(0, index), item.slice(index + match[0].length)]
  }
}

function clean(markdown: string): string {
  const text = markdown
    .replace(/<!--[\s\S]*?-->|!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\(\[[^\]]*\]\([^)]*\)\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|__|`/g, "")
    .replace(/(^|\s)\*([^*]+)\*/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim()
  const end = /(?<!\b(?:e\.g|i\.e|vs|etc))[.!?](?=\s+[A-Z(]|$)/.exec(text)
  return (end ? text.slice(0, end.index) : text).replace(/[.:;,]+$/, "")
}

/** `bare` also accepts spans without the `/name` prefix, for the command's own documentation. */
function pathsOf(span: string, name: string, bare: boolean): string[][] {
  let rest = span.trim()
  if (rest.startsWith("/")) {
    const [command] = rest.split(/\s/, 1)
    if (command !== `/${name}`) return []
    rest = rest.slice(command.length)
  } else if (!bare) return []
  const tokens = rest.match(/\[[^\]]*\]|<[^>]*>|[^\s[<]+/g)
  if (!tokens || !LITERAL.test(tokens[0].split("|")[0])) return []
  return tokens.reduce<string[][]>((paths, token) => {
    const parts = token.split("|")
    const choices = parts.every((part) => LITERAL.test(part)) ? parts : [token]
    return paths.flatMap((path) => choices.map((choice) => [...path, choice]))
  }, [[]])
}

function entry(head: string, description: string, name: string, bare: boolean): Entry | undefined {
  if (!FILLER.test(head.replace(/`[^`]*`/g, ""))) return
  const read = (source: string) => [...source.matchAll(/`([^`]+)`/g)].flatMap((match) => pathsOf(match[1], name, bare))
  const paths = read(head)
  const text = clean(description)
  if (paths.length && text) return { paths, primary: read(head.replace(/\([^)]*\)/g, "")), text }
}

export function parseDocs(markdown: string, name: string, bare: boolean): Entry[] {
  const entries: Entry[] = []
  let item: { indent: number; text: string } | undefined
  let fenced = false
  const add = (head: string, description: string) => {
    const found = entry(head, description, name, bare)
    if (found) entries.push(found)
  }
  const flush = () => {
    const parts = item && splitItem(item.text)
    if (parts) add(...parts)
    item = undefined
  }
  for (const line of markdown.replace(/^---\r?\n[\s\S]*?\r?\n---/, "").split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) {
      flush()
      fenced = !fenced
      continue
    }
    if (fenced) continue
    const bullet = /^(\s*)(?:[-*+]|\d+\.)\s+(.*)$/.exec(line)
    if (bullet) {
      flush()
      item = { indent: bullet[1].length, text: bullet[2] }
    } else if (item && line.trim() && line.search(/\S/) > item.indent) {
      item.text += ` ${line.trim()}`
    } else {
      flush()
      if (!/^\s*\|/.test(line)) continue
      const [head, ...cells] = line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/)
      add(head.trim(), cells.find((cell) => cell.trim()) ?? "")
    }
  }
  flush()
  return entries
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((token, index) => token.toLowerCase() === b[index].toLowerCase())

/**
 * The description of the option at `path`, whose literal sub-options are `children`.
 * Earlier documents win, but an exact match in any of them beats a looser one.
 * With `unique`, conflicting descriptions within a document yield nothing.
 */
export function lookup(documents: Entry[][], path: string[], children: string[], unique: boolean): string | undefined {
  const matches: ((entry: Entry) => boolean)[] = [
    ({ paths }) => paths.some((candidate) => same(candidate, path)),
    // Followed only by argument values: `add <word>`, `model openai/gpt`.
    ({ paths }) => paths.some((candidate) =>
      candidate.length > path.length && same(candidate.slice(0, path.length), path) && !candidate.slice(path.length).some((token) => children.includes(token))),
    // One item listing every sub-option describes their parent: `private on` / `private off`.
    ({ paths }) => children.length > 0 && children.every((child) => paths.some((candidate) => same(candidate, [...path, child]))),
  ]
  for (const match of matches) {
    for (const entries of documents) {
      const found = entries.filter(match)
      if (!found.length) continue
      return unique && new Set(found.map(({ text }) => text)).size > 1 ? undefined : found[0].text
    }
  }
}

type Node = { words: Map<string, Node>; free?: string }

/** Builds a hint for a command from its documented `/name …` forms. */
export function hintFromDocs(entries: Entry[]): Item[] | undefined {
  const root: Node = { words: new Map() }
  for (const path of entries.flatMap(({ primary }) => primary)) {
    let node = root
    for (const token of path) {
      if (!LITERAL.test(token)) {
        node.free ??= /^[<[](.*)[>\]]$/.exec(token)?.[1] ?? "value"
        break
      }
      let next = node.words.get(token)
      if (!next) node.words.set(token, (next = { words: new Map() }))
      node = next
    }
  }
  const items = ({ words, free }: Node): Item[] => {
    const alternatives: Item[][] = [...words].map(([text, node]) => [{ kind: "word", text }, ...items(node)])
    if (free) alternatives.push([{ kind: "free", text: free }])
    if (!alternatives.length) return []
    return !words.size ? alternatives[0] : [{ kind: "group", alternatives }]
  }
  return root.words.size ? items(root) : undefined
}
