/** Host commands whose argument nothing describes. */
const DEFAULTS = {
  automation: "[create|list|update|pause|resume|delete]",
  btw: "[question]",
  rename: "[title]",
}

/** The defaults merged with the `hints` option. These win over every other source; "" hides a hint. */
export function resolveHints(options: Readonly<Record<string, unknown>>): Map<string, string> {
  const hints = new Map(Object.entries(DEFAULTS))
  const given = options.hints
  if (!given || typeof given !== "object" || Array.isArray(given)) return hints
  for (const [name, hint] of Object.entries(given)) {
    if (typeof hint === "string") hints.set(name.replace(/^\//, ""), hint.trim())
  }
  return hints
}
