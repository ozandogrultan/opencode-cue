# AGENTS.md — cue

## What this is

An OpenCode V2 TUI plugin that shows argument hints and option descriptions for
slash commands. README.md is the user-facing contract — read it before changing
behavior.

## Layout

- `src/tui.tsx` — plugin entrypoint: composer tracking, hint and description sources, keymap layer.
- `src/overlay.ts` — paints the inline hint and the list into the OpenTUI buffer; selection and insertion.
- `src/hint.ts` — hint parser and completion.
- `src/hints.ts` — the `hints` option and built-in fallback hints.
- `src/docs.ts` — reads option descriptions and hints from Markdown.
- `src/files.ts` — reads command, skill and configured-plugin documentation.
- `test/` — Bun unit, renderer, installer and release tests.
- `install.sh` — copies sources and registers a directory in global `cli.json`.
- `scripts/changelog.sh`, `tests/changelog.sh` — shared release tooling.
- `.github/workflows/` — CI and npm trusted-publisher releases.

## Commands

```sh
bun install
bun run test
bun run typecheck
bun run lint:sh
```

## Hard-won rules

- Painting goes through a post-process function: OpenCode has no API for argument suggestions.
- Nothing enters the text buffer until accepted, and accepting never submits.
- Capture keys only while the list is open; `Enter` only after the arrows moved.
- The keymap layer has priority 3 so `Tab` beats other ghost text while the list is open.
- Text painted over other content needs an opaque background.
- Never hardcode descriptions for particular commands; show the name when undocumented.
- Read files asynchronously and cached, never per frame.
- Keep `@opentui/core` and `@opentui/solid` as `dependencies` on the line OpenCode bundles.
- Tests use temporary directories only, never the real config.

## Verifying

```sh
bun run test && bun run typecheck && bun run lint:sh
bash scripts/changelog.sh check
shellcheck -x --severity=error install.sh tests/*.sh scripts/*.sh
npm pack --dry-run
```

## Conventions

Follow Conventional Commits and the shared project standard. Copy shared
release tooling verbatim from the sibling repos.
