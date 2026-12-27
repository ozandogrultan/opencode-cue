/** Host commands whose argument nothing describes. */
const FALLBACKS = new Map([
  ["automation", "[create|list|update|pause|resume|delete]"],
  ["btw", "[question]"],
  ["rename", "[title]"],
])

/** The hint for a host command that no other source describes; none when the host does not register it. */
export const fallbackHint = (name: string, registered: boolean) => registered ? FALLBACKS.get(name) : undefined

/** The `hints` option. It wins over every other source; "" hides a hint. */
export function resolveHints(options: Readonly<Record<string, unknown>>): Map<string, string> {
  const hints = new Map<string, string>()
  const given = options.hints
  if (!given || typeof given !== "object" || Array.isArray(given)) return hints
  for (const [name, hint] of Object.entries(given)) {
    if (typeof hint === "string") hints.set(name.replace(/^\//, ""), hint.trim())
  }
  return hints
}
