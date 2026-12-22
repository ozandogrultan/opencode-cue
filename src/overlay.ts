import { RGBA, type CliRenderer, type OptimizedBuffer, type Renderable, type TextareaRenderable } from "@opentui/core"
import { complete, parseDraft, type Completion, type Item } from "./hint"

const MAX_ROWS = 10
const GAP = 2

/** The theme tokens the host's `/` menu uses. */
export type Colors = {
  text: RGBA
  muted: RGBA
  base: RGBA
  menu: RGBA
  border: RGBA
  rail: RGBA
  selectedText: RGBA
  selected: RGBA
}

export type View = {
  /** The composer is focused, in normal mode, and no menu or dialog is open. */
  active: () => boolean
  hint: (name: string) => Item[] | undefined
  /** Short documentation for `option` after the typed `path`. */
  describe: (name: string, path: string[], option: string, children: string[]) => string | undefined
  colors: () => Colors
}

/** Text painted over other content needs a solid background, or that content shows through. */
function solid(color: RGBA, under: RGBA, text: RGBA): RGBA {
  if (color.a >= 1) return color
  const { r, g, b, a } = color
  // Transparent theme backgrounds still carry the terminal's colour unless they are plain "transparent".
  const fallback = text.r + text.g + text.b > 1.5 ? 20 : 245
  const below = under.a >= 1 || under.r + under.g + under.b > 0 ? under : RGBA.fromInts(fallback, fallback, fallback)
  if (a === 0) return RGBA.fromValues(below.r, below.g, below.b, 1)
  return RGBA.fromValues(r * a + below.r * (1 - a), g * a + below.g * (1 - a), b * a + below.b * (1 - a), 1)
}

/** The framed box around the editor, which the list sits above and spans. */
export function composerBox(editor: TextareaRenderable): Renderable | undefined {
  let node: Renderable | null = editor.parent
  for (let depth = 0; node && depth < 4; depth++, node = node.parent) {
    // The host may load its own copy of OpenTUI, so instanceof can fail on its boxes.
    const border = "border" in node ? node.border : false
    if (border === true || (Array.isArray(border) && border.includes("left"))) return node
  }
}

/** Climbs from a footer marker to the nearest ancestor that contains the prompt editor. */
export function findEditor(marker: Renderable | undefined, isEditor: (node: Renderable) => node is TextareaRenderable): TextareaRenderable | undefined {
  if (!marker || marker.isDestroyed) return
  const editors = (node: Renderable): TextareaRenderable[] =>
    isEditor(node) ? [node] : node.getChildren().flatMap((child) => editors(child as Renderable))
  for (let node = marker.parent; node?.parent; node = node.parent) {
    const found = editors(node)
    if (found.length) return found.length === 1 ? found[0] : undefined
  }
}

export class HintOverlay {
  private index = 0
  private moved = false
  private key = ""
  private dismissed: string | undefined
  private listed: string | undefined
  private readonly draw = (buffer: OptimizedBuffer) => this.paint(buffer)

  constructor(
    readonly editor: TextareaRenderable,
    private readonly renderer: CliRenderer,
    private readonly view: View,
  ) {
    renderer.addPostProcessFn(this.draw)
  }

  /** Repaints after other plugins' overlays, which may have been registered later. */
  raise(): void {
    if (!this.completion()) return
    this.renderer.removePostProcessFn(this.draw)
    this.renderer.addPostProcessFn(this.draw)
  }

  completion(): Completion | undefined {
    const editor = this.editor
    if (editor.isDestroyed || !editor.focused || editor.hasSelection() || !this.view.active()) return
    const text = editor.plainText
    if (this.dismissed !== undefined && this.dismissed !== text) this.dismissed = undefined
    if (this.dismissed !== undefined) return
    const draft = parseDraft(text)
    if (!draft || editor.editBuffer.getTextRange(0, editor.cursorOffset) !== text) return
    const hint = this.view.hint(draft.name)
    const completion = hint && complete(hint, draft.input)
    if (!completion) return
    const key = `${text}\n${completion.options.join("\n")}`
    if (key !== this.key) {
      this.key = key
      this.index = 0
      this.moved = false
    }
    return completion
  }

  /** The list is on screen for the current draft. */
  open(): boolean {
    return !!this.completion() && this.listed === this.key
  }

  navigated(): boolean {
    return this.moved && this.open()
  }

  move(direction: 1 | -1): boolean {
    const completion = this.completion()
    if (!completion || !this.open()) return false
    const count = completion.options.length
    this.index = (this.index + direction + count) % count
    this.moved = true
    this.editor.requestRender()
    return true
  }

  accept(): boolean {
    const completion = this.completion()
    if (!completion || !this.open()) return false
    const option = completion.options[this.index]
    const text = this.editor.plainText
    if (option.startsWith(completion.partial)) {
      this.editor.insertText(option.slice(completion.partial.length))
    } else {
      this.editor.replaceText(text.slice(0, text.length - completion.partial.length) + option)
      this.editor.gotoBufferEnd()
    }
    this.editor.requestRender()
    return true
  }

  dismiss(): boolean {
    if (!this.open()) return false
    this.dismissed = this.editor.plainText
    this.editor.requestRender()
    return true
  }

  dispose(): void {
    if (!this.renderer.isDestroyed) this.renderer.removePostProcessFn(this.draw)
    if (!this.editor.isDestroyed) this.editor.requestRender()
  }

  private paint(buffer: OptimizedBuffer): void {
    this.listed = undefined
    const completion = this.completion()
    if (!completion) return
    const cursor = this.editor.visualCursor
    const x = this.editor.screenX + cursor.visualCol
    const y = this.editor.screenY + cursor.visualRow
    const room = Math.min(this.editor.width - cursor.visualCol, buffer.width - x)
    if (x < 0 || y < 0 || y >= buffer.height || cursor.visualRow < 0 || cursor.visualRow >= this.editor.height) return
    const colors = this.view.colors()
    if (room > 0) this.paintInline(buffer, completion, colors, x, y, room)
    if (completion.options.length) this.paintList(buffer, completion, colors)
  }

  private fit(text: string, width: number): string {
    const measure = (value: string) => this.editor.editBuffer.measureText(value)
    if (measure(text) <= width) return text
    const chars = [...text]
    while (chars.length && measure(chars.join("")) + 1 > width) chars.pop()
    return width > 0 ? `${chars.join("").trimEnd()}…` : ""
  }

  private pad(text: string, width: number): string {
    return text + " ".repeat(Math.max(0, width - this.editor.editBuffer.measureText(text)))
  }

  private paintInline(buffer: OptimizedBuffer, completion: Completion, colors: Colors, x: number, y: number, room: number): void {
    const label = completion.inline || completion.options[this.index].slice(completion.partial.length)
    // The prompt's own background, read from the far end of the row where nothing else paints.
    const cell = (y * buffer.width + x + room - 1) * 4
    const background = RGBA.fromArray(buffer.buffers.bg.slice(cell, cell + 4))
    // setCell replaces rather than blends, so this also clears another plugin's suggestion on a transparent background.
    for (let column = 0; column < room; column++) buffer.setCell(x + column, y, " ", colors.muted, background)
    buffer.drawText(this.fit(label, room), x, y, colors.muted)
  }

  private paintList(buffer: OptimizedBuffer, { options, path, children }: Completion, colors: Colors): void {
    const box = composerBox(this.editor)
    const bottom = box ? box.screenY : this.editor.screenY - 1
    const left = Math.max(0, box?.screenX ?? this.editor.screenX)
    const width = Math.min(box?.width ?? this.editor.width, buffer.width - left)
    const rows = Math.min(MAX_ROWS, options.length, bottom)
    if (rows < 1 || width < 8) return
    const first = Math.max(0, Math.min(this.index - rows + 1, options.length - rows))
    const top = bottom - rows
    const name = parseDraft(this.editor.plainText)!.name
    const column = Math.max(...options.map((option) => this.editor.editBuffer.measureText(option))) + GAP
    // One rail on each side and one column of padding inside them.
    const inner = width - 2
    const under = solid(colors.base, colors.base, colors.text)
    const menu = solid(colors.menu, under, colors.text)
    const selection = solid(colors.selected, under, colors.text)
    buffer.pushScissorRect(left, top, width, rows)
    try {
      for (let row = 0; row < rows; row++) {
        const index = first + row
        const selected = index === this.index
        const background = selected ? selection : menu
        const y = top + row
        buffer.setCell(left, y, "┃", selected ? colors.rail : colors.border, under)
        buffer.setCell(left + width - 1, y, "┃", colors.border, under)
        const label = this.fit(options[index], inner - 2)
        const text = selected ? colors.selectedText : colors.text
        buffer.drawText(this.pad(` ${label}`, inner), left + 1, y, text, background)
        const description = this.view.describe(name, path, options[index], children[index])
        const room = inner - column - 2
        if (description && room > 8) {
          buffer.drawText(this.fit(description, room), left + 2 + column, y, selected ? colors.selectedText : colors.muted, background)
        }
      }
    } finally {
      buffer.popScissorRect()
    }
    this.listed = this.key
  }
}
