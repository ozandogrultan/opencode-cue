import { readdir, readFile, realpath, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import { hintFromFrontmatter } from "./hint"

const COMMANDS = ["command", "commands"]
const SKILLS = ["skill", "skills"]
/** What OpenCode's skill scan skips, besides dot entries, and how deep it goes. */
const IGNORED = ["node_modules", "venv", "__pycache__"]
const SKILL_DEPTH = 6
const CONFIGS = ["cli.json", "opencode.json", "opencode.jsonc"]

export type Sources = {
  /** `argument-hint` by command name. */
  hints: Map<string, string>
  /** Markdown of the command and skill with each name, most specific first. */
  bodies: Map<string, string[]>
  /** READMEs of the configured plugins. */
  readmes: string[]
}

export type Roots = {
  global: string
  cache: string
  /** Holds the user's `.claude` and `.agents` directories. */
  home: string
  /** False skips every `.claude` directory. */
  claude?: boolean
  /** False skips the skills of the project and its parent directories. */
  project?: boolean
}

const enabled = (value: string | undefined) => value === "1" || value?.toLowerCase() === "true"

/** OpenCode's global config and cache directories, and the switches it reads from the environment. */
const defaultRoots = (): Roots => ({
  global: join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "opencode"),
  cache: join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "opencode"),
  home: homedir(),
  claude: !enabled(process.env.OPENCODE_DISABLE_CLAUDE_CODE) && !enabled(process.env.OPENCODE_DISABLE_CLAUDE_CODE_SKILLS),
  project: !enabled(process.env.OPENCODE_CONFIG_PROJECT_DISABLE ?? process.env.OPENCODE_DISABLE_PROJECT_CONFIG),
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

/** Command files under `root`, with the name each is invoked by. */
async function commands(root: string): Promise<{ name: string; path: string }[]> {
  const found = await Promise.all(COMMANDS.map(async (folder) => {
    const base = join(root, folder)
    return (await markdownFiles(base)).map((path) => ({ name: path.slice(0, -3), path: join(base, path) }))
  }))
  return found.flat()
}

/** A directory holding `SKILL.md` is one skill; the top directory may also hold `<name>.md` skills. */
async function skillFiles(directory: string, depth = 0): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => [])
  const children = await Promise.all(entries
    .filter(({ name }) => !name.startsWith(".") && !IGNORED.includes(name))
    .map(async (entry) => {
      const path = join(directory, entry.name)
      const type = entry.isSymbolicLink() ? await stat(path).catch(() => undefined) : entry
      return { name: entry.name, path, file: type?.isFile(), directory: type?.isDirectory() }
    }))
  const skill = children.find((child) => child.file && child.name === "SKILL.md")
  if (skill) return [skill.path]
  const own = depth ? [] : children.filter((child) => child.file && child.name.endsWith(".md")).map(({ path }) => path)
  const nested = depth < SKILL_DEPTH
    ? await Promise.all(children.filter((child) => child.directory).map(({ path }) => skillFiles(path, depth + 1)))
    : []
  return [...own, ...nested.flat()].sort()
}

const real = (path: string) => realpath(path).catch(() => resolve(path))

/** The skill directories OpenCode loads for `directory`, lowest precedence first. */
async function skillFolders(directory: string, roots: Roots): Promise<string[]> {
  const ancestors: string[] = []
  if (roots.project !== false) {
    const config = await real(roots.global)
    // Farthest first, so the nearest directory wins.
    for (let current = resolve(directory); ; current = dirname(current)) {
      ancestors.unshift(current)
      if (dirname(current) === current || await real(current) === config) break
    }
  }
  const claude = join(roots.home, ".claude")
  const agents = join(roots.home, ".agents")
  const globals = await Promise.all([claude, agents, roots.global].map(real))
  /** The global directory, then the project's; the walk can pass a global one, which keeps its global rank. */
  const ranked = async (global: string, name: string) => {
    const found = await Promise.all(ancestors.map(async (ancestor) => {
      const path = join(ancestor, name)
      return globals.includes(await real(path)) ? [] : [path]
    }))
    return [global, ...found.flat()]
  }
  return [
    ...(roots.claude === false ? [] : (await ranked(claude, ".claude")).map((path) => join(path, "skills"))),
    ...(await ranked(agents, ".agents")).map((path) => join(path, "skills")),
    ...(await ranked(roots.global, ".opencode")).flatMap((path) => SKILLS.map((folder) => join(path, folder))),
  ]
}

/** The text of each skill OpenCode would use, by the name it goes by. */
async function skills(directory: string, roots: Roots): Promise<Map<string, string>> {
  const found = await Promise.all((await skillFolders(directory, roots)).map(async (folder) =>
    Promise.all((await skillFiles(folder)).map(async (path) => {
      const top = dirname(path) === folder && basename(path) !== "SKILL.md"
      return { name: top ? basename(path, ".md") : basename(dirname(path)), text: await read(path) }
    }))))
  return new Map(found.flat().flatMap(({ name, text }) => text === undefined ? [] : [[name, text]]))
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
  // A later document replaces the hint, even with none of its own.
  const add = (name: string, text: string) => {
    bodies.set(name, [text, ...(bodies.get(name) ?? [])])
    const hint = hintFromFrontmatter(text)
    if (hint) hints.set(name, hint)
    else hints.delete(name)
  }
  for (const [name, text] of await skills(directory, roots)) add(name, text)
  for (const root of [roots.global, project]) {
    for (const { name, path } of await commands(root)) {
      const text = await read(path)
      if (text !== undefined) add(name, text)
    }
  }
  const specs = await Promise.all([project, directory, roots.global].flatMap((root) =>
    CONFIGS.map(async (file) => (await configured(join(root, file))).map((spec) => ({ spec, root })))))
  const readmes = await Promise.all(specs.flat().map(({ spec, root }) => readme(spec, root, roots.cache)))
  return { hints, bodies, readmes: [...new Set(readmes.filter((text) => text !== undefined))] }
}
