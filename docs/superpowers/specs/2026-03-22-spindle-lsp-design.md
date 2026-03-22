# Spindle LSP Server Design

**Date:** 2026-03-22
**Package:** `@rohal12/spindle-lsp`
**Repo:** `/media/clemens/storage/git/twine/spindle-lsp/`

## Overview

A standalone Language Server Protocol (LSP) server for Spindle, the Twine story format engine. Provides diagnostics, completions, hover, signature help, go-to-definition, find references, rename, code lens, inlay hints, semantic tokens, code actions, and formatting for any LSP-compatible editor (Claude Code, Neovim, VS Code, Zed, Helix, Emacs, etc.).

Distributed as an npm package: `npm install -g @rohal12/spindle-lsp`, invoked as `spindle-lsp --stdio` (LSP mode) or `spindle-lsp check` (CLI mode).

## Key Decisions

- **Standalone repo** — not extracted from twee3-language-tools. Clean implementation, own repo.
- **TypeScript** — uses `vscode-languageserver` npm package (editor-agnostic despite the name).
- **Plugin architecture** — each LSP feature is a self-contained plugin that registers itself. Plugins can be enabled/disabled via initialization options.
- **Core library has zero LSP dependency** — both the LSP server and CLI are thin adapters over the same core.
- **Macro registry powered by `@rohal12/spindle/tooling`** (Spindle v0.34.0) — no separate `macros.json`. Spindle is the single source of truth for built-in macro metadata.
- **Full feature parity** with the existing VS Code extension's Spindle-0 support.

## Architecture

```
┌─────────────────────────────────────────────────────────┐
│                      bin.ts                              │
│              (parse args → server or CLI)                │
├──────────────────────┬──────────────────────────────────┤
│     server/          │          cli/                     │
│  LSP connection      │  check / format commands          │
│  document sync       │  reporters (pretty/json/sarif)    │
│  transport (stdio/   │  exit codes                       │
│   socket)            │                                   │
├──────────────────────┴──────────────────────────────────┤
│                    plugins/                               │
│  diagnostics │ completions │ hover │ signature           │
│  definition  │ references  │ rename│ code-lens           │
│  inlay-hints │ semantic-tokens │ code-actions │ format   │
├─────────────────────────────────────────────────────────┤
│                  core/plugin/                             │
│          SpindlePlugin interface, PluginContext           │
│          Plugin loader, capability merger                 │
├─────────────────────────────────────────────────────────┤
│                core/workspace/                            │
│  DocumentStore │ PassageIndex │ MacroRegistry            │
│  VariableTracker │ WidgetRegistry │ WorkspaceModel       │
├─────────────────────────────────────────────────────────┤
│                 core/parsing/                             │
│  macro-parser │ argument-lexer │ parameter-validator     │
│  passage-parser │ link-parser │ macro-discovery          │
├─────────────────────────────────────────────────────────┤
│              @rohal12/spindle/tooling                     │
│        getMacroRegistry() │ defineMacro() shim           │
└─────────────────────────────────────────────────────────┘
```

## Plugin System

### Plugin Contract

```typescript
interface SpindlePlugin {
  /** Unique plugin ID */
  id: string;

  /** LSP capabilities this plugin provides */
  capabilities: Partial<ServerCapabilities>;

  /** Called once at startup with the workspace model */
  initialize(context: PluginContext): void;

  /** Called on shutdown for cleanup */
  dispose?(): void;
}

interface PluginContext {
  connection: Connection;
  workspace: WorkspaceModel;
  config: SpindleConfig;
}
```

Each plugin registers its own LSP request handlers on the `connection` during `initialize()`. The core server doesn't know or care what features exist.

### Plugin Lifecycle

1. Server loads all plugins from `src/plugins/index.ts` registry
2. Filters by client initialization options (e.g. `{ disabledPlugins: ["codeLens"] }`)
3. Merges all plugin `capabilities` into the `ServerCapabilities` response
4. Calls `initialize()` on each enabled plugin
5. On shutdown: calls `dispose()` on each plugin

### Plugin Catalog

| Plugin ID | LSP Capabilities | Reads From | CLI Mode |
|-----------|-----------------|------------|----------|
| `diagnostics` | `textDocument/publishDiagnostics` | macros, variables, widgets, passages | `check` |
| `completions` | `textDocument/completion` | macros, variables, widgets, passages | - |
| `hover` | `textDocument/hover` | macros, variables, widgets | - |
| `signature` | `textDocument/signatureHelp` | macros | - |
| `definition` | `textDocument/definition` | macros, passages, widgets | - |
| `references` | `textDocument/references` | variables, passages, widgets | - |
| `rename` | `textDocument/rename`, `textDocument/prepareRename` | variables, passages, widgets | - |
| `code-lens` | `textDocument/codeLens` | passages, widgets, variables | - |
| `inlay-hints` | `textDocument/inlayHint` | macros, widgets, variables | - |
| `semantic-tokens` | `textDocument/semanticTokens` | macros, variables | - |
| `code-actions` | `textDocument/codeAction` | macros, variables | - |
| `format` | `textDocument/formatting`, `textDocument/rangeFormatting` | - (raw text) | `format` |

## Workspace Model

The shared data layer all plugins read from. Pure TypeScript, no LSP dependency.

### Components

**DocumentStore** — Manages file content with incremental updates.
- LSP mode: syncs via `textDocument/didOpen`, `didChange`, `didClose`
- CLI mode: reads all files from disk in one pass
- Emits `documentChanged` events

**PassageIndex** — Derived from documents, rebuilt on change.
- Parses `:: PassageName [tags] {"metadata"}` headers
- Maps passage name → location (file, line, column)
- Tracks special passages: `StoryVariables`, `StoryInit`, `StoryData`
- Detects duplicates
- Builds incoming/outgoing link graph for reachability analysis

**MacroRegistry** — Four-tier macro lookup, powered by `@rohal12/spindle/tooling`.

1. **Built-in macros** — `getMacroRegistry()` from `@rohal12/spindle/tooling` returns all Spindle builtins pre-loaded from build-time `macro-registry.json`. Full `MacroMetadata`: name, block, subMacros, feature flags, description, parameters.
2. **JS/TS-defined macros** — `macro-discovery.ts` scans all `.js`, `.ts`, `.tsx` files for `Story.defineMacro({...})` calls, extracts the config object literal, and feeds it into the tooling `defineMacro()` shim.
3. **StoryInit macros** — Same scan applied to `{do}...{/do}` blocks in `StoryInit` passages.
4. **Config fallback** — `spindle.config.yaml` for macros that can't be discovered statically (e.g. external script-loaded macros). Optional, rarely needed.

Each macro carries: name, block flag, subMacros, storeVar, interpolate, merged, source (`builtin` | `user`), description, parameters.

**VariableTracker** — Scans and indexes all three variable types.
- `$global` declarations from `StoryVariables` passage (with dot-notation fields)
- `_temp` assignments scanned per-passage
- `@local` bindings from `{for}` and `{widget}` scopes
- Tracks declaration site + all usage sites for references/rename

**WidgetRegistry** — Auto-detected from code.
- Scans passages tagged `[widget]`
- Parses `{widget "name" @param1 @param2}` definitions
- Extracts name, parameter names, parameter count
- Rebuilt when widget passages change

### Event Flow

```
File change
  → DocumentStore updates text
    → emits 'documentChanged'
      → PassageIndex rebuilds affected passages
        → emits 'passagesUpdated'
          → WidgetRegistry rescans [widget] passages
          → VariableTracker rescans StoryVariables
            → emits 'modelReady'
              → Plugins react (diagnostics recompute, etc.)
```

## Parsing Layer

Pure TypeScript, no LSP dependency. Sits between raw text and the workspace model.

### Macro Parser

Regex-based macro extraction producing `MacroNode` with:
- Name, CSS prefix (`{.class#id macroName ...}`), position (line/col/offset)
- Opening/closing pair linkage (index-based)
- Raw argument string
- Container children (nested macros between open/close)

### Argument Lexer

Tokenizes raw argument strings into typed tokens:
- String literals, numbers, booleans, null
- Variables (`$name`, `_temp`, `@local`) with dot access (`$player.health`)
- Passage references (positional string args where passage expected)
- Expressions (JS expressions passed through)

### Parameter Validator

Matches lexed arguments against the macro's parameter schema:

```typescript
interface ParameterDef {
  name: string;
  required?: boolean;
  description?: string;
}
```

Produces diagnostics for: wrong type, missing required, too many args, too few args.

### Macro Discovery

Scans three sources for custom macro definitions:

1. **JS/TS files** — Globs `**/*.{js,ts,tsx}` (respecting `.gitignore`), regex-matches `Story.defineMacro({...})`, extracts config object via balanced brace matching, parses static fields (name, block, subMacros, storeVar, merged, description, parameters), feeds into `@rohal12/spindle/tooling` `defineMacro()` shim. Watches for file changes.

2. **StoryInit passages** — Same extraction applied to `{do}...{/do}` blocks in `:: StoryInit` passages.

3. **Config file** — `spindle.config.yaml` for remaining edge cases.

### Passage Header Parser

Parses `:: Name [tag1 tag2] {"position":"100,200"}` into name, tag list, JSON metadata, position.

### Link Parser

Extracts passage references from:
- `[[Display Text|PassageName]]` and `[[PassageName]]` syntax
- Macro arguments where type is `passage` (e.g. `{link "text" "PassageName"}`)
- `{goto "PassageName"}`, `{include "PassageName"}`

## Diagnostics Plugin Detail

The most complex plugin. Produces these diagnostic categories:

### Errors
- Malformed macro syntax (unclosed `{`, bad name)
- Unmatched container tags (`{if}` without `{/if}`)
- Invalid children (`{option}` outside `{listbox}`)
- Parameter type mismatches (string where number expected)
- Invalid argument count

### Warnings
- Undefined macro (not in registry or config)
- Undeclared `$variable` (no StoryVariables entry)
- Broken passage link (`[[NonExistent]]`)
- Widget argument count mismatch
- Unused variable (declared but never read)

### Hints
- Dead-end passages (no outgoing links)
- Unreachable passages (no incoming links)

Each category is individually toggleable via LSP initialization options and CLI flags.

## LSP Server Adapter

### Transport

```bash
spindle-lsp --stdio          # stdio transport (default)
spindle-lsp --socket=7100    # TCP socket (debugging/testing)
```

### Initialization

On `initialize`:
1. Read `initializationOptions` for disabled plugins and config overrides
2. Instantiate workspace model
3. Load and filter plugins
4. Merge plugin `capabilities` into server response
5. Scan workspace for `.tw`/`.twee` files → populate workspace model

On `initialized`:
- Register file watchers for `*.tw`, `*.twee`, `*.js`, `*.ts`, `spindle.config.yaml`
- Emit initial diagnostics for all open files

### Document Sync

`TextDocumentSyncKind.Incremental` — full sync on open, incremental on change. Each change feeds into DocumentStore, triggering the event cascade.

### Configuration

Supports `workspace/configuration` for per-feature toggles. Clients can enable/disable individual diagnostic categories.

## CLI Adapter

### Commands

```bash
spindle-lsp check [glob]              # Validate files, exit 0/1
  --format pretty                      # Colored terminal output (default)
  --format json                        # Machine-readable { file, diagnostics[] }
  --format sarif                       # SARIF for GitHub Code Scanning
  --severity error                     # Only errors (skip warnings/hints)
  --config path/to/spindle.config.yaml # Explicit config path

spindle-lsp format [glob]             # Format files in place
  --check                              # Check only, exit 1 if unformatted
```

### How It Works

1. Glob for `.tw`/`.twee` files
2. Instantiate workspace model (same as LSP, loaded from disk)
3. Run diagnostics/format plugin across all files
4. Collect results, format output, set exit code
5. Exit (no long-running process)

### CI Integration

```yaml
# GitHub Actions
- run: npx @rohal12/spindle-lsp check --format sarif > results.sarif
- uses: github/codeql-action/upload-sarif@v3
  with:
    sarif_file: results.sarif
```

## Formatting

The `format` plugin handles `textDocument/formatting` and `textDocument/rangeFormatting`:
- Consistent indentation inside container macros (`{if}...{/if}`)
- Passage header normalization
- Macro argument spacing
- Trailing whitespace / final newline

Built-in to the LSP rather than delegating to Prettier (Prettier doesn't understand Spindle syntax).

## Project Structure

```
spindle-lsp/
  package.json
  tsconfig.json
  spindle.config.schema.json
  src/
    bin.ts
    core/
      workspace/
        document-store.ts
        passage-index.ts
        macro-registry.ts
        variable-tracker.ts
        widget-registry.ts
        workspace-model.ts
      parsing/
        macro-parser.ts
        argument-lexer.ts
        parameter-validator.ts
        passage-parser.ts
        link-parser.ts
        macro-discovery.ts
      plugin/
        plugin-api.ts
        plugin-loader.ts
    plugins/
      index.ts
      diagnostics.ts
      completions.ts
      hover.ts
      signature.ts
      definition.ts
      references.ts
      rename.ts
      code-lens.ts
      inlay-hints.ts
      semantic-tokens.ts
      code-actions.ts
      format.ts
    server/
      server.ts
      capabilities.ts
    cli/
      check.ts
      format.ts
      reporters/
        pretty.ts
        json.ts
        sarif.ts
  test/
    unit/
    integration/
    fixtures/
```

## Dependencies

```json
{
  "name": "@rohal12/spindle-lsp",
  "bin": { "spindle-lsp": "./dist/bin.js" },
  "dependencies": {
    "@rohal12/spindle": "^0.34.0",
    "vscode-languageserver": "^9.0.0",
    "vscode-languageserver-textdocument": "^1.0.0",
    "glob": "^10.0.0",
    "yaml": "^2.0.0"
  },
  "devDependencies": {
    "typescript": "^5.6.0",
    "vitest": "^2.0.0",
    "esbuild": "^0.24.0"
  }
}
```

Build: `esbuild` bundles `src/bin.ts` → `dist/bin.js` (single file, fast startup).

## Editor Configuration Examples

**Claude Code** (`.claude/settings.json`):
```json
{
  "lsp": {
    "spindle": {
      "command": "spindle-lsp",
      "args": ["--stdio"],
      "filePatterns": ["*.tw", "*.twee"]
    }
  }
}
```

**Neovim** (via `nvim-lspconfig`):
```lua
require('lspconfig').spindle.setup {
  cmd = { 'spindle-lsp', '--stdio' },
  filetypes = { 'twee3' },
}
```

## Related

- Spindle tooling API: [rohal12/spindle#102](https://github.com/rohal12/spindle/issues/102) (implemented in [PR #105](https://github.com/rohal12/spindle/pull/105), released v0.34.0)
- Existing VS Code extension: [twee3-language-tools](https://github.com/cyrusfirheir/twee3-language-tools) (reference implementation for feature logic)
