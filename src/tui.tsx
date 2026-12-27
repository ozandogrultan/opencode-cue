import { InputRenderable, TextareaRenderable, type BoxRenderable, type Renderable } from "@opentui/core"
import { Plugin } from "@opencode/plugin/tui"
import { createEffect, createSignal, onCleanup } from "solid-js"
import { hintFromDocs, lookup, parseDocs, type Entry } from "./docs"
import { readSources, type Sources } from "./files"
import { hintFromDescription, parseHint, type Item } from "./hint"
import { fallbackHint, resolveHints } from "./hints"
import { findEditor, HintOverlay } from "./overlay"

const REFRESH_MS = 5000

const isEditor = (node: Renderable): node is TextareaRenderable => node instanceof TextareaRenderable && !(node instanceof InputRenderable)

export default Plugin.define({
  id: "cue",
  setup(ctx) {
    const configured = resolveHints(ctx.options)
    const composers = new Map<string, { marker: BoxRenderable; mode: () => string }>()
    const parsed = new Map<string, Item[]>()
    let overlay: HintOverlay | undefined
    let disposed = false
    let files = { directory: "", read: 0, loading: false, sources: { hints: new Map(), bodies: new Map(), readmes: [] } as Sources }
    const documented = new WeakMap<Sources, Map<string, { own: Entry[]; plugins: Entry[]; hint: Item[] | undefined }>>()

    const composer = () => {
      const route = ctx.ui.router.current()
      return route.type === "plugin" ? undefined : composers.get(route.type === "session" ? route.sessionID : "home")
    }

    const location = () => {
      const route = ctx.ui.router.current()
      const session = route.type === "session" ? ctx.data.session.get(route.sessionID) : undefined
      return session?.location ?? ctx.location ?? ctx.data.location.default()
    }

    const sources = () => {
      const { directory } = location()
      if (files.directory !== directory || (!files.loading && Date.now() - files.read > REFRESH_MS)) {
        const next = { directory, read: Date.now(), loading: true, sources: files.directory === directory ? files.sources : { hints: new Map(), bodies: new Map(), readmes: [] } }
        files = next
        void readSources(directory).then((loaded) => {
          next.sources = loaded
          if (!disposed) ctx.renderer.requestRender()
        }).catch(() => {}).finally(() => {
          next.loading = false
        })
      }
      return files.sources
    }

    const findCommand = (name: string) =>
      ctx.keymap.commands().find(({ slash }) => slash?.name === name || slash?.aliases?.includes(name))

    const docs = (name: string) => {
      const loaded = sources()
      let cache = documented.get(loaded)
      if (!cache) documented.set(loaded, (cache = new Map()))
      let found = cache.get(name)
      if (!found) {
        const plugins = loaded.readmes.flatMap((text) => parseDocs(text, name, false))
        const own = (loaded.bodies.get(name) ?? []).flatMap((text) => parseDocs(text, name, true))
        cache.set(name, (found = { own, plugins, hint: hintFromDocs(plugins) }))
      }
      return found
    }

    const hint = (name: string) => {
      const command = findCommand(name)
      const canonical = command?.slash?.name ?? name
      const override = configured.get(name) ?? configured.get(canonical)
      if (override === "") return
      const server = command ? undefined : ctx.data.location.command.list(location())?.find((item) => item.name === name)
      const described = override
        ?? sources().hints.get(name)
        ?? (command
          ? command.slash?.arguments && hintFromDescription(command.description)
          : hintFromDescription(server?.description))
      const documented = !described && command?.slash?.arguments ? docs(canonical).hint : undefined
      if (documented) return documented
      const source = described || fallbackHint(canonical, !!(command?.slash?.arguments || server))
      if (!source) return
      if (!parsed.has(source)) parsed.set(source, parseHint(source))
      return parsed.get(source)
    }

    const describe = (name: string, path: string[], option: string, children: string[]) => {
      const command = findCommand(name)
      const full = [...path, option]
      // A plugin command may document its own options: `slashOptions: { "debug on": "…" }`.
      const declared = (command as { slashOptions?: Record<string, string> } | undefined)?.slashOptions?.[full.join(" ")]
      if (typeof declared === "string") return declared
      const { own, plugins } = docs(command?.slash?.name ?? name)
      // A keymap command's documentation is its plugin's, never a same-named Markdown file.
      return (command ? undefined : lookup(own, full, children, true)) ?? lookup(plugins, full, children, false)
    }

    const sync = async () => {
      const entry = composer()
      const editor = findEditor(entry?.marker, isEditor)
      if (overlay?.editor !== editor) {
        overlay?.dispose()
        overlay = editor && new HintOverlay(editor, ctx.renderer, {
          active: () => composer()?.mode() === "normal" && ctx.keymap.mode.current() === "base" && ctx.renderer.currentFocusedEditor === editor,
          hint,
          describe,
          colors: () => {
            const { text, background, border } = ctx.theme
            return {
              text: text.base,
              muted: text.muted,
              base: background.base,
              menu: background.raised.high,
              border: border.base,
              rail: text.formfield.focused,
              selectedText: text.action.primary.focused,
              selected: background.action.primary.focused,
            }
          },
        })
      }
      overlay?.raise()
    }
    ctx.renderer.setFrameCallback(sync)

    const when = (enabled: (overlay: HintOverlay) => boolean) => () => !!overlay && enabled(overlay)
    ctx.keymap.layer(() => ({
      mode: "base",
      // Above other inline suggestions (2), so Tab completes the argument while the list is open.
      priority: 3,
      commands: [
        { bind: "tab", enabled: when((item) => item.open()), run: () => overlay?.accept() ? undefined : false },
        { bind: "return", enabled: when((item) => item.navigated()), run: () => overlay?.accept() ? undefined : false },
        { bind: "down", enabled: when((item) => item.open()), run: () => overlay?.move(1) ? undefined : false },
        { bind: "up", enabled: when((item) => item.open()), run: () => overlay?.move(-1) ? undefined : false },
        { bind: "escape", enabled: when((item) => item.open()), run: () => overlay?.dismiss() ? undefined : false },
      ],
    }))

    const unregister = ctx.ui.slot({
      append: "prompt.footer",
      render(input) {
        const [marker, setMarker] = createSignal<BoxRenderable>()
        createEffect(() => {
          const key = input.sessionID ?? "home"
          const node = marker()
          if (!node) return
          composers.set(key, { marker: node, mode: () => input.mode })
          onCleanup(() => {
            if (composers.get(key)?.marker === node) composers.delete(key)
          })
        })
        return <box width={0} height={0} ref={setMarker} />
      },
    })

    return () => {
      disposed = true
      ctx.renderer.removeFrameCallback(sync)
      unregister()
      overlay?.dispose()
    }
  },
})
