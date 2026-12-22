import { readdir, readFile, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { hintFromFrontmatter } from "./hint"

const COMMANDS = ["command", "commands"]
const SKILLS = ["skill", "skills"]
const CONFIGS = ["cli.json", "opencode.json", "opencode.jsonc"]

export type Sources = {
  /** `argument-hint` by command name. */
  hints: Map<string, string>
  /** Markdown of the command and skill with each name, most specific first. */
  bodies: Map<string, string[]>
  /** READMEs of the configured plugins. */
  readmes: string[]
}

export type Roots = { global: string; cache: string }

/** OpenCode's global config and cache directories. */
const defaultRoots = (): Roots => ({
  global: join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "opencode"),
  cache: join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "opencode"),
})

const read = (path: string) => readFile(path, "utf8").catch(() => undefined)

const list = (path: string) => readdir(path).catch(() => [] as string[])

const isDirectory = async (path: string) => (await stat(path).catch(() => undefined))?.isDirectory() ?? false

/** Markdown files below `directory`, following symlinks to a bounded depth. */
async function markdownFiles(directory: string, depth = 4): Promise<string[]> {
  const found = await Promise.all((await list(directory)).sort().map(async (entry) => {
    if (await isDirectory(join(directory, entry))) {
      return depth ? (await markdownFiles(join(directory, entry), depth - 1)).map((path) => `${entry}/${path}`) : []
    }
    return entry.endsWith(".md") ? [entry] : []
  }))
  return found.flat()
}

/** Command or skill files under `root`, with the name each is invoked by. */
async function documents(root: string, folders: string[]): Promise<{ name: string; path: string }[]> {
  const found = await Promise.all(folders.map(async (folder) => {
    const base = join(root, folder)
    if (folders === SKILLS) return (await list(base)).map((name) => ({ name, path: join(base, name, "SKILL.md") }))
    return (await markdownFiles(base)).map((path) => ({ name: path.slice(0, -3), path: join(base, path) }))
  }))
  return found.flat()
}

async function configured(config: string): Promise<string[]> {
  const text = await read(config)
  if (!text) return []
  try {
    // Drops JSONC comments and trailing commas outside strings.
    const json = JSON.parse(text.replace(/("(?:\\.|[^"\\])*")|\/\/.*|\/\*[\s\S]*?\*\/|,(?=\s*[\]}])/g, "$1"))
    const list: unknown = json.plugins ?? json.plugin
    if (!Array.isArray(list)) return []
    return list.flatMap((item) => {
      const spec: unknown = typeof item === "string" ? item : item?.package
      return typeof spec === "string" && !spec.startsWith("-") ? [spec] : []
    })
  } catch {
    return []
  }
}

async function readme(spec: string, base: string, cache: string): Promise<string | undefined> {
  if (/^[./~]/.test(spec)) {
    const path = resolve(base, spec.replace(/^~(?=\/)/, homedir()))
    const info = await stat(path).catch(() => undefined)
    return info && read(join(info.isDirectory() ? path : dirname(path), "README.md"))
  }
  const at = spec.lastIndexOf("@")
  const name = at > 0 ? spec.slice(0, at) : spec
  const root = join(cache, "npm", at > 0 ? spec : `${spec}@latest`)
  // Each install is a timestamped directory; the newest is in use.
  for (const install of (await list(root)).sort().reverse()) {
    const text = await read(join(root, install, "node_modules", name, "README.md"))
    if (text !== undefined) return text
  }
}

/** Reads command, skill and plugin documentation; project files win over global, commands over skills. */
export async function readSources(directory: string, roots = defaultRoots()): Promise<Sources> {
  const hints = new Map<string, string>()
  const bodies = new Map<string, string[]>()
  const project = join(directory, ".opencode")
  for (const folders of [SKILLS, COMMANDS]) {
    for (const root of [roots.global, project]) {
      for (const { name, path } of await documents(root, folders)) {
        const text = await read(path)
        if (text === undefined) continue
        bodies.set(name, [text, ...(bodies.get(name) ?? [])])
        const hint = hintFromFrontmatter(text)
        if (hint) hints.set(name, hint)
        else if (folders === COMMANDS && root !== roots.global) hints.delete(name)
      }
    }
  }
  const specs = await Promise.all([project, directory, roots.global].flatMap((root) =>
    CONFIGS.map(async (file) => (await configured(join(root, file))).map((spec) => ({ spec, root })))))
  const readmes = await Promise.all(specs.flat().map(({ spec, root }) => readme(spec, root, roots.cache)))
  return { hints, bodies, readmes: [...new Set(readmes.filter((text) => text !== undefined))] }
}
