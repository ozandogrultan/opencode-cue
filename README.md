<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
    <img src="assets/logo.svg" alt="cue" height="96">
  </picture>
</h1>

<p align="center">
  <a href="https://github.com/ozandogrultan/opencode-cue/actions/workflows/ci.yml"><img src="https://github.com/ozandogrultan/opencode-cue/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://www.npmjs.com/package/opencode-cue"><img src="https://img.shields.io/npm/v/opencode-cue" alt="npm"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="License: MIT"></a>
  <a href="#contributing"><img src="https://img.shields.io/badge/PRs-welcome-brightgreen.svg" alt="PRs welcome"></a>
  <a href="https://github.com/ozandogrultan/opencode-cue/stargazers"><img src="https://img.shields.io/github/stars/ozandogrultan/opencode-cue.svg?style=social" alt="GitHub stars"></a>
</p>

Claude Code-style argument hints for **OpenCode V2** slash commands. Type a
command and a space to see what it takes, pick from a list, and read what each
option does.

```text
┃ fast  Check changed files only
┃ full  Check everything
┃
┃  /check [fast|full] [path]
```

<p align="center">
  <img src="assets/demo.gif" alt="cue: argument hints and option descriptions for slash commands, completed with Tab" width="800">
</p>

**Install:** add `"opencode-cue"` to `plugins` in `~/.config/opencode/cli.json`
and restart OpenCode ([details](#install)).

## What it does

- **Inline hint:** dimmed text after the cursor showing the next argument.
- **Option list:** the literal choices above the prompt, filtered as you type.
- **Descriptions:** taken from the command's own documentation, never invented.
  An undocumented option shows its name only.
- **Safe by default:** nothing enters the draft until you accept it, and
  accepting never submits.

## Keys

| Key | While the list is open |
| --- | --- |
| <kbd>Tab</kbd> | Fill in the selected option |
| <kbd>↑</kbd> / <kbd>↓</kbd> | Move the selection |
| <kbd>Enter</kbd> | Fill in the selection, only after you moved with the arrows; otherwise it submits as usual |
| <kbd>Esc</kbd> | Close the list until the draft changes |

## Where hints come from

The first source that applies wins:

1. The [`hints`](#options) option.
2. Built-in defaults for `/automation`, `/btw` and `/rename`.
3. `argument-hint` frontmatter in a command or skill file; project files win over global ones, commands over [skills](#skill-folders).
4. A bracketed choice such as `[commit|branch|pr]` in the command's description.
5. For plugin commands that take arguments, the `/name option` forms in configured plugins' READMEs.

Option descriptions come from, in order:

1. The plugin command's `slashOptions` field.
2. For Markdown commands and skills, list items and table rows in their own file.
3. List items and table rows in configured plugins' READMEs.

### Skill folders

cue reads the folders OpenCode loads skills from. When two skills share a name,
the later row wins, and within a row the directory nearest to yours wins:

| Global | In the project and its parent directories |
| --- | --- |
| `~/.claude/skills` | `.claude/skills` |
| `~/.agents/skills` | `.agents/skills` |
| `~/.config/opencode/{skill,skills}` | `.opencode/{skill,skills}` |

`OPENCODE_DISABLE_CLAUDE_CODE`, `OPENCODE_DISABLE_CLAUDE_CODE_SKILLS` and
`OPENCODE_DISABLE_PROJECT_CONFIG` apply as they do in OpenCode. Extra paths and
URLs in the `skills` config key are not read.

OpenCode does not list skills as slash commands, so a skill's hint appears when
you type `/name` and a space yourself.

## For command and plugin authors

**Markdown commands and skills:** add `argument-hint` frontmatter and document
each option in the body:

```markdown
---
argument-hint: "[fast|full] [path]"
---

- `fast` — Check changed files only.
- `full` — Check everything.
```

In brackets, `a|b` is a choice and a single word is free text.

**Plugin READMEs:** write list items or table rows that start with the full form
in backticks, followed by `—`, ` - ` or `:` and a sentence:

```markdown
- `/name debug on` — Turn debug mode on.
```

**`slashOptions`:** an optional extra field on a keymap command, keyed by the
option path. The host type does not declare it, so spread it in:

```ts
{
  id: "demo",
  title: "Demo",
  slash: { name: "demo", arguments: true },
  run,
  ...{ slashOptions: { debug: "Toggle debug mode", "debug on": "Turn it on" } },
}
```

## Requirements

OpenCode V2, 2.4.0 or newer.

## Install

### From npm (recommended)

Add the package to `plugins` in `~/.config/opencode/cli.json`:

```jsonc
{
  "$schema": "https://opencode.ai/v2/cli.json",
  "plugins": [
    "opencode-cue"
  ]
}
```

OpenCode installs the package and its dependencies on the next start.

### From this repository

```sh
git clone https://github.com/ozandogrultan/opencode-cue.git
cd opencode-cue
bun install
./install.sh
```

Restart OpenCode to load it. `install.sh` copies the plugin into
`<config>/plugins/opencode-cue/` and registers that directory in
`<config>/cli.json`. Pass a config directory to target another one:

```sh
./install.sh /path/to/config/opencode
```

## Options

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `hints` | object | `{}` | Command name to hint string. Wins over every other source; `""` hides that command's hint. |

```jsonc
{
  "plugins": [
    {
      "package": "opencode-cue",
      "options": {
        "hints": {
          "deploy": "[staging|production] [tag]",
          "rename": ""
        }
      }
    }
  ]
}
```

## Limits

- OpenCode has no official API for argument suggestions, so cue draws over the
  prompt. A host update may break it.
- Some built-in commands, such as `/review`, show option names only.
- Hints apply to a single-line draft with the cursor at its end.

## Development

```sh
bun install
bun run test        # Unit tests and changelog checks
bun run typecheck   # Type verification (tsc --noEmit)
bun run lint:sh     # Syntax verification on shell scripts
```

## More OpenCode plugins

- [sesh](https://github.com/ozandogrultan/opencode-sesh) — search, preview, and resume every session across every project.
- [ghost](https://github.com/ozandogrultan/opencode-ghost) — suggests your next prompt as ghost text in the empty composer.
- [quill](https://github.com/ozandogrultan/opencode-quill) — local word autocomplete and next-word prediction in the composer.
- [ember](https://github.com/ozandogrultan/opencode-ember) — prices a cold prompt-cache rewrite before you send.

## Contributing

Contributions are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) and
[AGENTS.md](AGENTS.md) before submitting a pull request.

## License

[MIT](LICENSE) © Ozan Dogrultan
