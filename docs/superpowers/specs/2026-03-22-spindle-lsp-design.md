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
- **Macro registry powered by `@rohal12/spindle/tooling`** (Spindle v0.34.0) — Spindle provides structural metadata (name, block, subMacros, flags). The LSP supplements this with `macro-supplements.json` for descriptions, parameter schemas, and children/parents constraints until upstream populates these fields.
- **Full feature parity** with the existing VS Code extension's Spindle-0 support. The existing `parameters.ts` (variant-based parameter language) and `macros.json` (children/parents model) from twee3-language-tools serve as the authoritative reference for validation logic.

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

**MacroRegistry** — Five-tier macro lookup, powered by `@rohal12/spindle/tooling`.

1. **Built-in macros** — `getMacroRegistry()` from `@rohal12/spindle/tooling` returns all Spindle builtins pre-loaded from build-time `macro-registry.json`. Provides structural metadata: name, block, subMacros, feature flags (storeVar, interpolate, merged), source.
2. **Supplementary metadata** — `macro-supplements.json` shipped with the LSP provides descriptions, parameter schemas (variant-based, ported from the existing extension's `parameters.ts`), and children/parents constraints (ported from the existing `macros.json`). Merged on top of Spindle tooling data at startup. As upstream Spindle populates `description` and `parameters` fields, supplements can be retired per-macro.
3. **JS/TS-defined macros** — `macro-discovery.ts` scans all `.js`, `.ts`, `.tsx` files for `Story.defineMacro({...})` calls, extracts the config object literal, and feeds it into the tooling `defineMacro()` shim. When extraction fails (complex expressions, computed values), emits a diagnostic suggesting the config file fallback.
4. **StoryInit macros** — Same scan applied to `{do}...{/do}` blocks in `:: StoryInit` passages.
5. **Config fallback** — `spindle.config.yaml` for macros that can't be discovered statically (e.g. external script-loaded macros, or JS macros too complex for static extraction).

Each macro carries: name, block flag, subMacros, storeVar, interpolate, merged, source (`builtin` | `user`), description, parameters, children (with min/max constraints), parents, skipArgs flag.

### Merged Macro Model

The final `MacroInfo` type used by plugins combines Spindle tooling metadata with LSP supplements:

```typescript
interface MacroInfo {
  // From @rohal12/spindle/tooling
  name: string;
  block: boolean;          // Note: supplements use "container" (ported from existing macros.json);
                           // mapped to "block" during merge to match Spindle tooling convention
  subMacros: string[];
  storeVar?: boolean;
  interpolate?: boolean;
  merged?: boolean;
  source: 'builtin' | 'user';

  // From macro-supplements.json (or upstream when populated)
  description?: string;
  parameters?: string[];    // Array of variant strings, each a parameter pattern
                            // e.g. ["text |+ text", ""] (two variants: with args, or no args)
  children?: ChildConstraint[];
  parents?: string[];
  skipArgs?: boolean;       // For macros with non-standard arg syntax (e.g. {for})
                            // Named "skipArgs" for compatibility with existing macros.json
}

interface ChildConstraint {
  name: string;
  min?: number;
  max?: number;
}
```

### Field Mapping

When merging data from different sources, these field renames apply:
- Existing `macros.json` uses `container: boolean` → mapped to `block: boolean` in `MacroInfo`
- Existing `macros.json` uses `skipArgs: boolean` → kept as `skipArgs: boolean` (same name)
- `macro-supplements.json` uses the same field names as the existing `macros.json` (`container`, `skipArgs`) for easy porting; the merge logic handles the rename to `block`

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

### WorkspaceModel Interface

```typescript
interface WorkspaceModel {
  readonly documents: DocumentStore;
  readonly passages: PassageIndex;
  readonly macros: MacroRegistry;
  readonly variables: VariableTracker;
  readonly widgets: WidgetRegistry;

  on(event: 'documentChanged', cb: (uri: string) => void): void;
  on(event: 'passagesUpdated', cb: () => void): void;
  on(event: 'modelReady', cb: () => void): void;
}
```

Plugins access sub-registries via the `workspace` property on `PluginContext`.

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

### Update Strategy

- **Debouncing** — Document changes are debounced (200ms default) before triggering the rebuild cascade. Rapid typing produces only one rebuild per pause.
- **Cancellation** — If a new change arrives while a rebuild is in progress, the in-progress rebuild is cancelled and a new one starts from the latest state.
- **Partial rebuilds** — `PassageIndex` only re-parses the changed document, not the entire workspace. Cross-file indices (link graph, duplicate detection) are updated incrementally.
- **Versioning** — Each document carries a version counter. Cached results (macro collection, argument parse) are keyed by document version and invalidated on change.
- **`modelReady` semantics** — Fires once after all dependent updates (passage index, widget registry, variable tracker) complete for a given change batch. If a change only affects passages (not variables or widgets), the widget/variable rescans still run (as no-ops) and `modelReady` fires once at the end. Plugins should use `modelReady` as the safe point to read the full consistent model.

## Parsing Layer

Pure TypeScript, no LSP dependency. Sits between raw text and the workspace model.

### Macro Parser

Regex-based macro extraction. Before macro parsing, a pre-processing step replaces variable interpolation syntax (`{$var}`, `{_var}`, `{@var}`) with placeholder text to prevent them from being parsed as macro calls.

Produces `MacroNode` with:
- Name, CSS prefix (`{.class#id macroName ...}`), position (line/col/offset)
- Opening/closing pair linkage (index-based)
- Raw argument string
- Container children (nested macros between open/close)

CSS prefix support: macros can have CSS class/ID selectors prepended (e.g. `{.danger#alert button "Reset"}`). The parser extracts these into a `cssPrefix` field and strips them from the macro name. This affects completions (suggest after `{.class `), semantic tokens (colorize selectors), and diagnostics (validate the macro name without prefix).

### Argument Lexer

Tokenizes raw argument strings into typed tokens:
- String literals, numbers, booleans, null
- Variables (`$name`, `_temp`, `@local`) with dot access (`$player.health`)
- Passage references (positional string args where passage expected)
- Expressions (JS expressions passed through)

### Parameter Validator

Matches lexed arguments against the macro's parameter schema. Uses a **variant-based parameter language** ported from the existing extension's `parameters.ts` (1,337 lines). This system supports:

- **Parameter variants** — macros can have multiple valid signatures (overloaded). The validator tries each variant and reports an error only if none match.
- **Type markers** — `&` (required), `|` (optional), `+` (additional), `...` (variadic). Example: `"receiver &+ text"` means a required receiver followed by one or more required text args.
- **Type checking** — tokens from the argument lexer are matched against expected types: string, number, boolean, variable, expression, passage, link.
- **`skipArgs` flag** — macros with non-standard argument syntax (e.g. `{for @item of $list}`) skip parameter validation entirely.

Produces diagnostics for: wrong type, missing required, too many args, too few args, no matching variant.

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
    macro-supplements.json
    core/
      diagnostic-codes.ts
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

Build: `esbuild` bundles `src/bin.ts` → `dist/bin.js`. `@rohal12/spindle` is marked as `external` in the esbuild config (not bundled) because its tooling entry point uses `readFileSync` with `import.meta.url` to load `macro-registry.json` from a sibling file — bundling would break this path resolution.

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

## Semantic Tokens Legend

Token types and modifiers advertised by the `semantic-tokens` plugin:

| Token Type | Usage |
|-----------|-------|
| `function` | Macro names |
| `variable` | `$global` and `_temp` variables |
| `parameter` | `@local` variables |
| `property` | Dot-access fields (`$player.health`) |
| `keyword` | Control flow macros (`if`, `for`, `switch`) |
| `string` | String literals in macro arguments |
| `number` | Numeric literals |
| `comment` | HTML comments |
| `namespace` | Passage headers (`:: PassageName`) |
| `type` | Passage tags (`[widget]`, `[nobr]`) |
| `macro` | Passage metadata JSON blocks |
| `regexp` | Special passages (`StoryVariables`, `StoryInit`, `StoryData`) |

| Modifier | Usage |
|---------|-------|
| `declaration` | Variable/widget definition sites |
| `defaultLibrary` | Built-in macros |
| `global` | `$` story variables |
| `local` | `_` temp variables |
| `readonly` | `@` local/parameter variables |

## Error Handling

- **Missing `@rohal12/spindle` dependency** — LSP starts with an empty builtin registry. Supplements still provide descriptions/parameters. A startup diagnostic warns about the missing dependency.
- **No `.tw`/`.twee` files in workspace** — LSP starts normally, produces no diagnostics. CLI `check` exits 0 with "no files found" message.
- **Malformed files** — Parser is fault-tolerant: unmatched braces, unclosed macros, and invalid headers produce diagnostics rather than crashes. Each passage is parsed independently.
- **Incompatible Spindle version** — If `getMacroRegistry()` is not available, falls back to supplements-only mode with a startup warning.
- **CLI outside a Spindle project** — `check` exits 0 with "no files found" if no `.tw`/`.twee` files match the glob.

## Testing Strategy

### Unit Tests
- **Parsers** — macro parser, argument lexer, passage parser, link parser tested against fixture strings. Cover edge cases: escaped braces `\{`, variable interpolation `{$var}`, CSS prefixes, nested containers.
- **Parameter validator** — test each variant syntax pattern against valid/invalid argument sequences.
- **Macro discovery** — test extraction from JS/TS source strings, including failure cases (complex expressions, computed values).
- **Workspace model** — test incremental updates, event ordering, version-based cache invalidation.

### Integration Tests
- **LSP request/response** — use `vscode-languageserver-protocol` to send LSP messages and assert responses for each plugin (completions, hover, diagnostics, etc.).
- **CLI** — run `spindle-lsp check` against fixture projects and assert exit codes + output format.

### Fixtures
- Sample `.tw` files covering: valid stories, macro nesting errors, broken links, undeclared variables, widget definitions, StoryVariables passage, StoryInit with `defineMacro()`.
- Sample JS/TS files with `Story.defineMacro()` calls (simple and complex).

### Feature Parity Verification
- Map each existing diagnostic code from twee3-language-tools (100, 101, 104, 107, 114, 115, etc.) to the new LSP diagnostic. Maintain a parity checklist in the test suite.

## Configuration Schema

`spindle.config.yaml` or `spindle.config.json` (optional, for macros not discoverable via static analysis):

```yaml
macros:
  customMacro:
    container: false
    description: "A custom macro loaded from an external script"
    parameters:
      - "receiver &+ text"
      - ""
    children:
      - name: "option"
        max: 5
    parents: []
    skipArgs: false
```

The config format uses the same field names as the existing twee3-language-tools `macros.json` (`container`, `skipArgs`) for easy migration. Both YAML and JSON formats are supported. The schema is published as `spindle.config.schema.json` for editor validation.

**Migration from `*.twee-config.yml`:** Users of the existing VS Code extension can copy their custom macro definitions from `*.twee-config.yml` into `spindle.config.yaml` under the `macros` key. Field names are intentionally compatible.

## Multi-Root Workspaces

v1 supports single-root workspaces. Multi-root (`workspace/workspaceFolders`) is deferred to v2. In multi-root scenarios, each folder would get its own workspace model instance with independent passage indices and macro registries.

## Plugin Inter-Dependencies

Diagnostic codes are a shared contract. The `code-actions` plugin reads diagnostic codes to offer appropriate quick fixes. These codes are defined in a shared `diagnostic-codes.ts` module in `core/`, not owned by any plugin. Both `diagnostics` and `code-actions` import from it.

### Diagnostic Code Convention

All codes use the `SP` prefix followed by a number, matching the existing extension's numeric codes:

Codes match the existing twee3-language-tools extension for parity:

| Code | Severity | Meaning | Code Action |
|------|----------|---------|-------------|
| `SP100` | Warning | Undefined macro | Add to config file |
| `SP101` | Error | Malformed container (unmatched open/close) | - |
| `SP104` | Error | Illegal closing tag (not a container) | - |
| `SP107` | Error | Invalid children (wrong parent) | - |
| `SP108` | Error | Expected no arguments | - |
| `SP109` | Error | Parameter type/count error (best variant) | - |
| `SP110` | Warning | Parameter validation warning (best variant) | - |
| `SP111` | Error | Too many arguments for variant | - |
| `SP112` | Warning | Argument parsing warning | - |
| `SP114` | Error | Child macro exceeded max count | - |
| `SP115` | Error | Child macro below min count | - |
| `SP200` | Warning | Undeclared `$variable` | Declare in StoryVariables |
| `SP202` | Info | No StoryVariables passage found | Create StoryVariables |
| `SP300` | Warning | Broken passage link | - |
| `SP301` | Warning | Widget argument count mismatch | - |
| `SP400` | Hint | Dead-end passage (no outgoing links) | - |
| `SP401` | Hint | Unreachable passage (no incoming links) | - |

Full list defined in `src/core/diagnostic-codes.ts`.

## Related

- Spindle tooling API: [rohal12/spindle#102](https://github.com/rohal12/spindle/issues/102) (implemented in [PR #105](https://github.com/rohal12/spindle/pull/105), released v0.34.0)
- Existing VS Code extension: [twee3-language-tools](https://github.com/cyrusfirheir/twee3-language-tools) (reference implementation for feature logic)
