import { afterEach, describe, expect, test } from "bun:test"
import { BoxRenderable, RGBA, TextareaRenderable } from "@opentui/core"
import { createTestRenderer } from "@opentui/core/testing"
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { hintFromDocs, lookup, parseDocs } from "../src/docs"
import { readSources } from "../src/files"
import { complete, hintFromDescription, hintFromFrontmatter, parseDraft, parseHint } from "../src/hint"
import { resolveHints } from "../src/hints"
import { composerBox, HintOverlay } from "../src/overlay"

const cleanups: (() => unknown)[] = []
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() })

const put = async (path: string, text: string) => {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, text)
}
const at = (hint: string, input: string) => complete(parseHint(hint), input)
const SUGGEST = "[model [clear|<provider/model>]|debug [on|off]|log|doctor|reset]"
const WHITE = RGBA.fromHex("#ffffff")
const COLORS = {
  text: WHITE,
  muted: RGBA.fromHex("#888888"),
  base: RGBA.fromHex("#111111"),
  menu: RGBA.fromHex("#333333"),
  border: RGBA.fromHex("#555555"),
  rail: RGBA.fromHex("#00ffff"),
  selectedText: RGBA.fromHex("#000000"),
  selected: RGBA.fromHex("#00aaff"),
}

const README = `
- \`/demo\` — toggle.
- \`/demo model openai/gpt\` — set a **persisted** [override](x.md). More text.
- \`/demo model clear\` — clear the override
  across lines.
- \`/demo private on\` / \`/demo private off\` — Pause or resume learning.
- \`/demo add <word>\` — Add a word, e.g. a name. Second.
- \`/demo clear\` (alias \`/demo reset\`) — Erase both.
- Turn on \`/demo log\` before reporting: not an option item.
- \`/other log\` — another command.

\`\`\`
- \`/demo fenced\` — example
\`\`\`
`

describe("hints option", () => {
  test("merges over the defaults, hides on an empty string and ignores junk", () => {
    expect(resolveHints({})).toEqual(new Map([["automation", "[create|list|update|pause|resume|delete]"], ["btw", "[question]"], ["rename", "[title]"]]))
    expect(resolveHints({ hints: { "/review": " [a|b] ", rename: "", bad: 3, nil: null } }))
      .toEqual(new Map([["automation", "[create|list|update|pause|resume|delete]"], ["btw", "[question]"], ["rename", ""], ["review", "[a|b]"]]))
    for (const hints of ["x", ["a"], null, 1]) expect(resolveHints({ hints }).size).toBe(3)
  })
})

describe("docs", () => {
  const entries = parseDocs(README, "demo", false)
  const find = (path: string, children: string[] = []) => lookup(entries, path.split(" "), children, false)

  test("reads list items by exact path, then argument values, then a parent listing", () => {
    expect(find("model", ["clear"])).toBe("set a persisted override")
    expect(find("model clear")).toBe("clear the override across lines")
    expect(find("private", ["on", "off"])).toBe("Pause or resume learning")
    expect(find("private off")).toBe("Pause or resume learning")
    expect(find("add")).toBe("Add a word, e.g. a name")
    expect(find("reset")).toBe("Erase both")
    expect(find("log")).toBeUndefined()
    expect(find("fenced")).toBeUndefined()
  })

  test("reads table rows and bare names, and gives up on conflicts", () => {
    const table = "| Command | Use |\n|---|---|\n| `shape [feature]` | [Plan it](a.md) ([native](b.md)) |\n| `audit` | Check |"
    const own = parseDocs(table, "demo", true)
    expect(lookup(own, ["shape"], [], true)).toBe("Plan it")
    expect(parseDocs(table, "demo", false)).toEqual([])
    expect(lookup(parseDocs("- `log`: one\n- `log`: two", "demo", true), ["log"], [], true)).toBeUndefined()
  })

  test("builds a hint from documented forms, without aliases", () => {
    const hint = hintFromDocs(entries)!
    expect(complete(hint, "")?.options).toEqual(["model", "private", "add", "clear"])
    expect(complete(hint, "")?.children).toEqual([["clear"], ["on", "off"], [], []])
    expect(complete(hint, "model ")?.inline).toBe("[clear|<value>]")
    expect(complete(hint, "add ")?.inline).toBe("[word]")
  })
})

describe("hints", () => {
  test("offers every choice, then filters by prefix", () => {
    expect(at("[classic|fullscreen]", "")).toMatchObject({ inline: "[classic|fullscreen]", options: ["classic", "fullscreen"], partial: "" })
    expect(at("[classic|fullscreen]", "clas")?.options).toEqual(["classic"])
    expect(at("[classic|fullscreen]", "classic")).toBeUndefined()
    expect(at("[classic|fullscreen]", "classic ")).toBeUndefined()
    expect(at("[classic|fullscreen]", "zzz")).toBeUndefined()
  })

  test("follows nested arguments", () => {
    expect(at(SUGGEST, "")?.inline).toBe("[model|debug|log|doctor|reset]")
    expect(at(SUGGEST, "d")?.options).toEqual(["debug", "doctor"])
    expect(at(SUGGEST, "debug ")?.options).toEqual(["on", "off"])
    expect(at(SUGGEST, "model ")).toMatchObject({ inline: "[clear|<provider/model>]", options: ["clear"], partial: "" })
    expect(at(SUGGEST, "log ")).toBeUndefined()
    expect(at("[on|add <word>]", "add ")).toMatchObject({ inline: "[word]", options: [], partial: "" })
  })

  test("treats a lone bracket as free text and accepts grouped choices", () => {
    expect(at("[feature description]", "")).toMatchObject({ inline: "[feature description]", options: [], partial: "" })
    expect(at("[feature description]", "log")).toBeUndefined()
    expect(at("[shape · audit|critique] [target]", "")?.options).toEqual(["shape", "audit", "critique"])
    expect(at("[shape · audit|critique] [target]", "audit ")?.inline).toBe("[target]")
  })

  test("reads hints from descriptions and frontmatter", () => {
    expect(hintFromDescription("review changes [commit|branch|pr], defaults to uncommitted")).toBe("[commit|branch|pr]")
    expect(hintFromDescription("Shows [beta] things")).toBeUndefined()
    expect(hintFromDescription("Broken [a|b")).toBeUndefined()
    expect(hintFromFrontmatter('---\nargument-hint: "[a|b]"\n---\nbody')).toBe("[a|b]")
    expect(hintFromFrontmatter("argument-hint: [a|b]")).toBeUndefined()
  })

  test("needs a space after the command and a single line", () => {
    expect(parseDraft("/tui")).toBeUndefined()
    expect(parseDraft("/tui ")).toEqual({ name: "tui", input: "" })
    expect(parseDraft("/tui a\nb")).toBeUndefined()
    expect(parseDraft("see /tui ")).toBeUndefined()
  })

  test("project commands win over global ones, and commands over skills", async () => {
    const root = await mkdtemp(join(tmpdir(), "slash-hints-"))
    cleanups.push(() => rm(root, { recursive: true }))
    const file = (hint: string) => `---\nargument-hint: "${hint}"\n---\n`
    await put(join(root, "global/skills/a/SKILL.md"), file("[skill]"))
    await put(join(root, "global/commands/a.md"), file("[global]"))
    await put(join(root, "global/skills/b/SKILL.md"), file("[b]"))
    await put(join(root, "project/.opencode/commands/a.md"), file("[project]"))
    await put(join(root, "project/.opencode/commands/team/c.md"), file("[c]"))
    await put(join(root, "global/cli.json"), `{ // comment
      "plugins": [{ "package": "pkg@1.0.0" }, "./local", "-off", "missing@2",], }`)
    await put(join(root, "global/opencode.json"), "{ broken")
    await put(join(root, "global/local/README.md"), "local readme")
    await put(join(root, "cache/npm/pkg@1.0.0/1/node_modules/pkg/README.md"), "old readme")
    await put(join(root, "cache/npm/pkg@1.0.0/2/node_modules/pkg/README.md"), "new readme")
    const sources = await readSources(join(root, "project"), { global: join(root, "global"), cache: join(root, "cache"), home: join(root, "home") })
    expect(sources.hints).toEqual(new Map([["a", "[project]"], ["b", "[b]"], ["team/c", "[c]"]]))
    expect(sources.bodies.get("a")).toEqual([file("[project]"), file("[global]"), file("[skill]")])
    expect(sources.readmes).toEqual(["new readme", "local readme"])
  })

  test("follows symlinked skills, appends the jsonc overlay, and tolerates a bare machine", async () => {
    const root = await mkdtemp(join(tmpdir(), "slash-hints-"))
    cleanups.push(() => rm(root, { recursive: true }))
    const roots = { global: join(root, "global"), cache: join(root, "cache"), home: join(root, "home") }
    expect(await readSources(join(root, "project"), roots)).toEqual({ hints: new Map(), bodies: new Map(), readmes: [] })
    await put(join(root, "elsewhere/SKILL.md"), "linked")
    await mkdir(join(root, "global/skills"), { recursive: true })
    await symlink(join(root, "elsewhere"), join(root, "global/skills/linked"))
    await put(join(root, "global/opencode.json"), '{ "plugins": ["./a"] }')
    await put(join(root, "global/opencode.jsonc"), '{ "plugins": ["./b", "./gone", "uninstalled"] }')
    await put(join(root, "global/a/README.md"), "a")
    await put(join(root, "global/b/README.md"), "b")
    const sources = await readSources(join(root, "project"), roots)
    expect(sources.bodies).toEqual(new Map([["linked", ["linked"]]]))
    expect(sources.readmes).toEqual(["a", "b"])
  })
})

describe("skill folders", () => {
  const file = (hint: string) => `---\nargument-hint: "${hint}"\n---\n`

  async function sandbox() {
    const root = await mkdtemp(join(tmpdir(), "slash-hints-"))
    cleanups.push(() => rm(root, { recursive: true }))
    const home = join(root, "home")
    const roots = { global: join(home, ".config/opencode"), cache: join(root, "cache"), home }
    const skill = (folder: string, name: string, hint = folder) => put(join(root, folder, name, "SKILL.md"), file(`[${hint}]`))
    return { root, roots, skill, sub: join(home, "repo/sub") }
  }

  test("ranks .claude, .agents and OpenCode folders, nearest directory last", async () => {
    const { roots, skill, sub } = await sandbox()
    const order = [
      "home/.claude/skills", "home/repo/.claude/skills", "home/repo/sub/.claude/skills",
      "home/.agents/skills", "home/repo/.agents/skills", "home/repo/sub/.agents/skills",
      "home/.config/opencode/skills", "home/repo/.opencode/skills", "home/repo/sub/.opencode/skills",
    ]
    // Skill `s<n>` is in the first n + 1 folders, so the last of those must win.
    for (const [index, folder] of order.entries()) {
      for (let count = index; count < order.length; count++) await skill(folder, `s${count}`)
    }
    const { hints } = await readSources(sub, roots)
    expect(order.map((_, index) => hints.get(`s${index}`))).toEqual(order.map((folder) => `[${folder}]`))
  })

  test("names nested, linked and single-file skills, and skips what OpenCode skips", async () => {
    const { root, roots, skill, sub } = await sandbox()
    const folder = join(root, "home/.agents/skills")
    await skill("home/.agents/skills/group", "nested", "nested")
    await skill("home/.agents/skills/.hidden", "dot", "dot")
    await skill("home/.agents/skills/node_modules", "dependency", "dependency")
    await skill("home/.agents/skills/outer", "inner", "inner")
    await put(join(folder, "outer/SKILL.md"), file("[outer]"))
    await put(join(folder, "single.md"), file("[single]"))
    await put(join(folder, "group/notes.md"), file("[notes]"))
    await put(join(root, "elsewhere/SKILL.md"), file("[linked]"))
    await symlink(join(root, "elsewhere"), join(folder, "linked"))
    const { hints } = await readSources(sub, roots)
    expect(hints).toEqual(new Map([["nested", "[nested]"], ["outer", "[outer]"], ["single", "[single]"], ["linked", "[linked]"]]))
  })

  test("lets commands and higher skills replace a hint, even without one of their own", async () => {
    const { root, roots, skill, sub } = await sandbox()
    await skill("home/.claude/skills", "a")
    await skill("home/.claude/skills", "b")
    await put(join(root, "home/.agents/skills/a/SKILL.md"), "no hint")
    await put(join(roots.global, "commands/b.md"), "no hint")
    const sources = await readSources(sub, roots)
    expect(sources.hints).toEqual(new Map())
    expect(sources.bodies.get("a")).toEqual(["no hint"])
  })

  test("honours the switches that turn folders off", async () => {
    const { roots, skill, sub } = await sandbox()
    await skill("home/.claude/skills", "claude")
    await skill("home/.agents/skills", "agents")
    await skill("home/repo/.claude/skills", "project-claude")
    await skill("home/repo/.agents/skills", "project-agents")
    const names = async (switches: { claude?: boolean; project?: boolean }) =>
      [...(await readSources(sub, { ...roots, ...switches })).hints.keys()].sort()
    expect(await names({ claude: false })).toEqual(["agents", "project-agents"])
    expect(await names({ project: false })).toEqual(["agents", "claude"])
  })
})

async function setup(text: string, colors = COLORS) {
  const testing = await createTestRenderer({ width: 60, height: 16 })
  cleanups.push(() => testing.renderer.destroy())
  const parent = new BoxRenderable(testing.renderer, { id: "composer", width: 60, height: 15, paddingLeft: 2, paddingTop: 10 })
  const editor = new TextareaRenderable(testing.renderer, { id: "input", width: "100%", height: 2 })
  parent.add(editor)
  testing.renderer.root.add(parent)
  editor.setText(text)
  editor.gotoBufferEnd()
  editor.focus()
  const state = { active: true }
  const overlay = new HintOverlay(editor, testing.renderer, {
    active: () => state.active,
    hint: (name) => name === "suggest" ? parseHint(SUGGEST) : undefined,
    describe: (_, path, option) => option === "model" ? "Pick the model used for suggestions, persisted across sessions" : [...path, option].join(" ") === "debug" ? "Toggle debug" : undefined,
    colors: () => colors,
  })
  cleanups.push(() => overlay.dispose())
  await testing.renderOnce()
  return { ...testing, editor, overlay, state }
}

describe("overlay", () => {
  test("shows the hint and list without changing the draft", async () => {
    const { captureCharFrame, editor, overlay } = await setup("/suggest ")
    const frame = captureCharFrame()
    expect(frame).toContain("/suggest [model|debug|log|doctor|reset]")
    expect(frame).toContain("┃ model   Pick the model")
    expect(frame).toContain("┃ reset ")
    expect(frame).toContain("…")
    expect(editor.plainText).toBe("/suggest ")
    expect(overlay.navigated()).toBe(false)
  })

  test("uses menu colours across the composer and the prompt's background inline", async () => {
    const { captureSpans } = await setup("/suggest ")
    const lines = captureSpans().lines
    const span = (text: string) => lines.flatMap((line) => line.spans).find((item) => item.text.includes(text))!
    const hex = (color: RGBA) => color.toInts().join()
    expect(hex(span("model ").bg)).toBe(hex(COLORS.selected))
    expect(hex(span("model ").fg)).toBe(hex(COLORS.selectedText))
    expect(hex(span(" debug").bg)).toBe(hex(COLORS.menu))
    expect(hex(span(" debug").fg)).toBe(hex(COLORS.text))
    expect(hex(span("Toggle debug").fg)).toBe(hex(COLORS.muted))
    expect(hex(span("[model|").bg)).toBe(hex(span("/suggest").bg))
    const row = lines.find((line) => line.spans.some((item) => item.text.includes(" reset")))!
    expect(row.spans.map((item) => item.text).join("").trimEnd().length).toBeGreaterThan(50)
  })

  test("stays opaque when theme backgrounds are transparent", async () => {
    const clear = RGBA.fromInts(0, 0, 0, 0)
    const { captureSpans } = await setup("/suggest ", { ...COLORS, text: RGBA.fromHex("#000000"), base: clear, menu: clear })
    const row = captureSpans().lines.flatMap((line) => line.spans).find((item) => item.text.includes("reset"))!
    expect(row.bg.toInts()).toEqual([245, 245, 245, 255])
  })

  test("moves, accepts, and leaves Enter alone until the list is navigated", async () => {
    const { editor, overlay, renderOnce } = await setup("/suggest d")
    expect(overlay.navigated()).toBe(false)
    expect(overlay.move(1)).toBe(true)
    await renderOnce()
    expect(overlay.navigated()).toBe(true)
    expect(overlay.accept()).toBe(true)
    expect(editor.plainText).toBe("/suggest doctor")
    await renderOnce()
    expect(overlay.open()).toBe(false)
  })

  test("fixes the case of a completed argument", async () => {
    const { editor, overlay } = await setup("/suggest DEB")
    expect(overlay.accept()).toBe(true)
    expect(editor.plainText).toBe("/suggest debug")
  })

  test("stays dismissed until the draft changes", async () => {
    const { captureCharFrame, editor, overlay, renderOnce } = await setup("/suggest ")
    expect(overlay.dismiss()).toBe(true)
    await renderOnce()
    expect(captureCharFrame()).not.toContain("model")
    editor.insertText("l")
    await renderOnce()
    expect(overlay.open()).toBe(true)
  })

  test("paints over a suggestion registered later", async () => {
    const { captureCharFrame, overlay, renderer, renderOnce } = await setup("/suggest d")
    const white = RGBA.fromHex("#ffffff")
    renderer.addPostProcessFn((buffer) => buffer.drawText("ifferent words", 12, 10, white))
    overlay.raise()
    await renderOnce()
    expect(captureCharFrame()).toContain("/suggest debug ")
    expect(captureCharFrame()).not.toContain("words")
  })

  test("is hidden for other commands, inactive composers and mid-text cursors", async () => {
    expect((await setup("/other ")).overlay.open()).toBe(false)
    const fixture = await setup("/suggest ")
    fixture.editor.cursorOffset = 3
    expect(fixture.overlay.open()).toBe(false)
    fixture.editor.gotoBufferEnd()
    fixture.state.active = false
    expect(fixture.overlay.open()).toBe(false)
  })
})

test("finds the prompt frame when its boxes come from another OpenTUI copy", () => {
  const frame = { border: ["left"], parent: null }
  const editor = { parent: { border: false, parent: frame } }
  expect(composerBox(editor as unknown as TextareaRenderable) as unknown).toBe(frame)
})
