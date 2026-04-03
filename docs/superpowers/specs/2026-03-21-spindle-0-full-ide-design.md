# Spindle-0 Full IDE Experience — Design Spec

**Date:** 2026-03-21
**Scope:** Correctness fixes + full IDE provider suite for Spindle-0 in twee3-language-tools
**Audience:** Story authors and engine developers
**Status:** Spindle syntax is stable; this is a first-use review + feature buildout

---

## 1. Context

Twee3-language-tools is a VSCode extension supporting multiple Twine story formats. Spindle-0 has been added as a Tier 1 format (alongside SugarCube-2), with ~3,771 lines of TypeScript implementing macro parsing, parameter validation, diagnostics, code actions, and syntax highlighting.

This spec defines correctness fixes and new features to make Spindle-0 the most fully-featured format in the extension, providing a complete IDE experience for both story authors and engine developers.

### Current State

**What exists:**
- Full macro system: regex-based collection, open/close pairing, caching
- Diagnostics: undefined macros, malformed containers, illegal closing tags, children validation
- StoryVariables: variable declaration parsing, undeclared variable/field warnings
- Code actions: add unrecognized macros, create StoryVariables, declare variables
- Hover and definition providers for macros
- Macro tag matching (highlight matching open/close)
- 50+ built-in macro definitions in macros.json
- TextMate grammar, language configuration, 40+ snippets
- 7 user-configurable settings, 5 commands, Ctrl+I/B keybindings

**What's missing or broken:**
- All macros have `skipArgs: true` — parameter validation never runs for built-in macros
- No CompletionProvider (no autocomplete for macros, variables, passages)
- No DocumentLinkProvider (passage links not clickable)
- No SignatureHelpProvider (no parameter hints while typing)
- No ReferenceProvider (can't find all references to passages/variables/widgets)
- No RenameProvider (can't rename passages/variables across files)
- No CodeLensProvider (no reference counts)
- No InlayHintProvider (no inline parameter/type hints)
- No enhanced semantic tokens (no scope-based variable coloring)
- No widget registry (no widget parameter validation)
- No passage reference validation (broken links not detected)
- Macro arguments not sub-scoped in grammar (no expression highlighting)

---

## 2. Correctness Fix: `skipArgs` Removal

### Problem

Every macro in `macros.json` has `skipArgs: true`, which gates out the entire argument parsing and parameter validation pipeline in `macros.ts` (line 514):

```typescript
if (el.open && !cur.skipArgs && vscode.workspace.getConfiguration(...).get("argumentParsing")) {
    // Parse and validate arguments — never reached for built-in macros
}
```

### Solution

Remove `skipArgs: true` and add proper `parameters` definitions to `macros.json` for each macro. The existing argument lexer already handles Spindle's syntax (variables, strings, barewords, expressions), and the parameter validator has an "always allow" path for variables and expressions.

### Macro Categories

**Expression-only macros** (remove `skipArgs`, add `parameters`):
- `if`, `elseif`, `switch`, `case`: single expression argument
- `set`, `unset`: assignment expression(s)
- `computed`: variable receiver + expression
- `print`: single expression

**Structured-argument macros** (remove `skipArgs`, add `parameters`):
- `goto`: passage name (string or expression)
- `include`: passage name (string)
- `link`, `button`: optional text + optional passage
- `textbox`, `numberbox`, `textarea`: variable receiver + placeholder string
- `checkbox`: variable receiver + label string
- `radiobutton`: variable receiver + value + label
- `meter`: variable + min + max
- `option`: value + optional label
- `timed`, `repeat`, `type`: duration/speed argument
- `widget`: name string + `@param` declarations

**Custom-syntax macros** (keep `skipArgs: true` for now):
- `for`: uses `{for @item of $list}` or `{for @item, @index of $list}` keyword syntax that doesn't fit the standard parameter model. Note: the current macros.json description incorrectly shows `_item range collection` — this must also be corrected to use `@` sigil and `of` keyword to match actual Spindle syntax.

**No-argument macros** (already correct with `parameters: []`):
- `else`, `next`, `stop`, `default`, `do`, `back`, `forward`, `restart`, `passage`, `quicksave`, `quickload`, `saves`, `settings`, `story-title`

### Validation Behavior

The parameter validator's `isAlwaysArgument()` function (parameters.ts line ~1226) accepts variables, expressions, and settings access regardless of parameter definition. This means:
- `{if $health > 0}` — `$health > 0` parsed as variable/barewords, variables always accepted
- `{goto "Start"}` — `"Start"` parsed as string, validated against `passage` parameter type
- `{set $x = 5}` — expression syntax, variables always accepted

---

## 3. CompletionProvider

**File:** `src/spindle-0/completions.ts`

### Trigger Characters

`{`, `$`, `_`, `@`, `[`, `.`

Note: `"` was considered as a trigger for passage name completion inside macros, but trigger characters in VSCode are not context-sensitive at the registration level — `"` would fire on every double-quote typed anywhere. Instead, passage name completion activates contextually when the provider detects the cursor is inside a `{goto "`, `{link "`, or `{button "` argument position, triggered by the space character.

### Completion Sources

**Macro name completion** (triggered by `{`):
- Source: built-in macros from macros.json + user-defined macros from twee-config files
- Each item includes: macro description, container status, parameter signature
- Container macros auto-insert closing tag as a snippet: `{if $1}{/if}`
- Sort: built-in macros first, then user-defined

**Closing macro completion** (triggered by `{/`):
- Source: currently-open container macros in scope (from macro pairing data)
- Only suggests macros that have an unmatched opening tag above the cursor

**Variable completion** (triggered by `$`, `_`, `@`):
- `$` variables: from StoryVariables passage parsing (existing `parseStoryVariables()`)
- `_` variables: scanned from current passage content via regex
- `@` variables: resolved from enclosing scope using macro pairing data — find the nearest enclosing `{for}` or `{widget}` container macro via the `pair` property chain, then extract `@param`/`@var` names from that container's argument text (e.g., `{for @item, @index of $list}` yields `@item`, `@index`; `{widget "name" @p1 @p2}` yields `@p1`, `@p2`). This scope resolution logic is shared with InlayHintProvider.
- Each item shows: scope sigil, inferred type from StoryVariables

**Dot-path field completion** (triggered by `.` after a `$variable`):
- Source: declared fields from StoryVariables object definitions
- Example: `$inventory.` suggests `items`, `gold` if StoryVariables has `$inventory = { items: [], gold: 0 }`

**Passage name completion** (triggered inside `[[` or after `{goto "`):
- Source: all passages in workspace (from existing `getWorkspacePassages()`)
- Shows passage file location as detail

**Widget name completion** (at macro name position for user-defined widgets):
- Source: WidgetRegistry (see Section 8)
- Shows parameter signature and defining passage
- Note: `{include "passage"}` takes a passage name (not a widget name) and outputs that passage's content. Widget invocation uses the widget name directly as a macro: `{healthBar $health, 100}`.

### Configuration

Setting: `twee3LanguageTools.spindle-0.features.completions` (boolean, default: true)

---

## 4. DocumentLinkProvider

**File:** `src/spindle-0/links.ts`

### Link Sources

**Passage links in markup:**
- `[[passage]]` — target: passage
- `[[text|passage]]` — target: passage
- `[[text->passage]]` — target: passage
- `[[passage<-text]]` — target: passage

**Passage references in macros:**
- `{goto "passage"}` — target: passage
- `{link "text" "passage"}` — target: passage (second argument)
- `{button "text" "passage"}` — target: passage (second argument)
- `{include "passage"}` — target: passage (include outputs the contents of a passage by name, not by widget name)

### Behavior

- Each link resolves to the passage's `:: Header` line location
- Unresolvable links (passage not found) return no link (no broken clickable)
- Uses existing passage workspace data for resolution

---

## 5. SignatureHelpProvider

**File:** `src/spindle-0/signature.ts`

### Trigger Characters

` ` (space), `,` (comma) — inside macro braces

### Behavior

- Activates when cursor is inside `{macroName |cursor here}` (after the macro name)
- Displays the macro's parameter signature from macros.json or twee-config
- Highlights the active parameter based on cursor position in the argument list
- Supports macro variants (multiple parameter signatures for overloaded macros)
- For widgets, shows `@param` names from the widget definition

### Example

Typing inside `{textbox `:
```
{textbox "$variable" "placeholder"}
         ^^^^^^^^^
         Parameter 1: $variable — the story variable to bind
```

---

## 6. ReferenceProvider

**File:** `src/spindle-0/references.ts`

### Reference Types

**Passage references** (cursor on passage name in any context):
- All `[[passage]]` link variants pointing to this passage
- All `{goto "passage"}` calls
- All `{link ... "passage"}` and `{button ... "passage"}` calls
- The `:: PassageName` header definition itself
- Scans entire workspace

**Variable references** (cursor on any `$variable`):
- The declaration in StoryVariables
- All `{$variable}` interpolations
- All occurrences in macro arguments (`{set $variable = ...}`, `{if $variable > ...}`)
- Scans entire workspace

**Widget references** (cursor on widget name):
- The `{widget "name" ...}` definition
- All `{widgetName ...}` invocations (widgets are invoked as macros by name)
- Scans entire workspace

### Implementation

Uses existing macro collection cache and passage data. Variable scanning uses regex matching across passage content. Results are returned as `Location[]` with file URI and range.

---

## 7. RenameProvider

**File:** `src/spindle-0/rename.ts`

### Renameable Symbols

**Passages:**
- Rename in `:: Header` → updates all `[[links]]`, `{goto "..."}`, `{link ... "..."}`, `{button ... "..."}` across workspace
- `prepareRename` validates cursor is on a passage name

**Variables:**
- Rename `$varName` → updates declaration in StoryVariables + all references (interpolations, macro arguments)
- Note: StoryVariables uses a plain-text `$name = value` format (not `{set $name = value}`), parsed via regex `/^\$([A-Za-z_$][\w$]*)\s*=\s*(.*)$/` in `variables.ts`. The rename logic must handle this format specifically, in addition to `{$var}` interpolations and `$var` references in macro arguments.
- Only `$` (story) variables are renameable (they have declarations); `_` and `@` are passage/block-scoped and renamed via find-replace
- `prepareRename` validates cursor is on a `$variable`

**Widgets:**
- Rename widget → updates `{widget "name" ...}` definition + all invocations
- `prepareRename` validates cursor is on a widget name

### Safety

- `prepareRename` returns the range and placeholder text, letting VSCode show the rename preview
- All changes returned as `WorkspaceEdit` — user sees full diff before confirming
- Rename refuses to proceed if the new name conflicts with an existing passage/variable/widget

---

## 8. WidgetRegistry

**File:** `src/spindle-0/widgets.ts`

### Purpose

Central registry for widget definitions, used by completions, hover, references, rename, CodeLens, InlayHints, and parameter validation.

### Data Structure

```typescript
interface WidgetDefinition {
  name: string;
  parameters: string[];        // @param names in declaration order
  location: vscode.Location;   // {widget "name" ...} position
  passage: string;             // containing passage name
  passageUri: vscode.Uri;      // file containing the passage
}
```

### Scanning

- At activation: scan all passages tagged `[widget]` across workspace. Spindle requires the `widget` tag on passages containing widget definitions — widgets in untagged passages are not loaded by the engine at boot.
- On file change: rescan affected files
- On passage tag change: update registry
- Parses `{widget "name" @p1 @p2}` to extract name and parameter list

### Consumers

- CompletionProvider: widget name suggestions with parameter signatures
- HoverProvider: widget documentation on hover
- ReferenceProvider: find all widget usages
- RenameProvider: rename widget across workspace
- CodeLensProvider: usage count above widget definitions
- InlayHintProvider: parameter name hints at invocation sites
- Diagnostics: widget argument count validation

---

## 9. CodeLensProvider

**File:** `src/spindle-0/codelens.ts`

### Lenses

**Above passage headers** (`:: PassageName`):
- Text: `N references` (count of all links/gotos pointing to this passage)
- Command: triggers "Find All References" at the passage header
- Only `StoryData` excluded (structural, not referenceable). All other special passages (StoryVariables, StoryInit, etc.) are included as they can be legitimately referenced.

**Above widget definitions** (`{widget "name" ...}`):
- Text: `N usages`
- Command: triggers "Find All References" at the widget definition

**Above variable declarations in StoryVariables** (`$varName = value`):
- Text: `N usages`
- Command: triggers "Find All References" at the variable declaration
- Note: StoryVariables uses plain-text `$name = value` format, not `{set}` macros

### Configuration

Setting: `twee3LanguageTools.spindle-0.features.codeLens` (boolean, default: true)

---

## 10. InlayHintProvider

**File:** `src/spindle-0/inlay-hints.ts`

### Hint Types

**Widget parameter names** (at widget invocation sites):
- After each positional argument, show the corresponding `@param` name
- Example: `{healthBar $health, 100}` → hints show `@current` after `$health` and `@max` after `100`
- Source: WidgetRegistry parameter list

**Variable type hints** (in StoryVariables passage):
- After variable name in `$varName = value` declarations, show inferred type
- Inference: `100` → `number`, `"text"` → `string`, `[]` → `array`, `{}` → `object`, `true`/`false` → `boolean`
- Example: `$health = 100` → hint shows `: number` after `$health`
- Note: StoryVariables uses plain-text format, not `{set}` macros

### Configuration

Setting: `twee3LanguageTools.spindle-0.features.inlayHints` (boolean, default: true)

---

## 11. Enhanced Semantic Tokens

**File:** `src/spindle-0/semantic-tokens.ts`

### New Token Types and Modifiers

| Token Type | Modifier | Applied To |
|-----------|----------|------------|
| `function` | `defaultLibrary` | Built-in macro names (`if`, `set`, etc.) |
| `function` | (none) | User-defined macro names |
| `function` | `declaration` | Widget definition names |
| `variable` | `global` | `$` story variables |
| `variable` | `local` | `_` temporary variables |
| `variable` | `readonly` | `@` local/loop variables |
| `property` | (none) | Dot-path field access (`$obj.field` → `field`) |
| `keyword` | (none) | Syntactic sugar: `to`, `is`, `and`, `or`, `not`, etc. |
| `parameter` | (none) | Widget `@param` declarations |

Note: `function` is used instead of a custom `macro` token type because `function` is a standard `SemanticTokenTypes` entry that all themes already color. Macros are semantically similar to function calls.

### Integration

Register a **separate `DocumentSemanticTokensProvider`** with document selector `{ language: "twee3-spindle-0" }`. This shadows the generic passage-level provider for Spindle files. The Spindle-specific provider must:

1. Duplicate the passage-level tokens (startToken, passageName, passageTags, passageMeta, special) from the shared provider
2. Add content-level tokens (macros, variables, keywords, etc.) within passage bodies

This approach avoids modifying the shared `parse-text.ts` provider, keeping changes isolated to `src/spindle-0/semantic-tokens.ts`. The new provider defines its own `SemanticTokensLegend` that includes both the existing passage-level token types and the new content-level types.

### Theme Support

Default semantic token color mappings added to `package.json`:
```json
"semanticTokenScopes": [
  {
    "language": "twee3-spindle-0",
    "scopes": {
      "function.defaultLibrary": ["entity.name.function.builtin"],
      "variable.global": ["variable.other.global"],
      "variable.local": ["variable.other.local"],
      "variable.readonly": ["variable.other.constant"]
    }
  }
]
```

Users can further customize via `editor.semanticTokenColorCustomizations`.

---

## 12. Passage Reference Validation

Added to existing diagnostics pipeline in `src/spindle-0/macros.ts`.

### Checks

**Broken passage links:**
- `[[nonexistent]]` — warning: "Passage 'nonexistent' not found in workspace"
- `{goto "nonexistent"}` — same warning
- `{link "text" "nonexistent"}` — same warning
- `{button "text" "nonexistent"}` — same warning

### Severity

Warning (not error) — passages may be in files not yet created, or dynamically generated.

### Configuration

Setting: `twee3LanguageTools.spindle-0.warning.brokenPassageLink` (boolean, default: true)

---

## 13. Grammar Enhancement

**File:** `defs/spindle-0/grammar.json`

### What Already Exists

The grammar already includes `#sp-variables` (matching `$`, `_`, `@` variables with dot notation), `#sp-syntactic-sugar` (matching `to`, `is`, `and`, `or`, etc.), and the `sp-macro` pattern already nests these via its `patterns` array. The grammar also embeds `source.js` for expression highlighting.

### Remaining Changes

Review and verify that the existing nested patterns cover all argument contexts correctly. The main additions needed:

- **Boolean/null literals** inside arguments: `true`, `false`, `null`, `undefined` → `constant.language` (currently may only be covered by the `source.js` embedding, not as explicit Spindle patterns)
- **Numeric literals** inside arguments: verify coverage via `source.js` or add explicit `constant.numeric` patterns
- **Verify `source.js` embedding** works correctly within macro argument capture groups — the existing grammar embeds JS but the capture group boundaries may not align perfectly with all argument syntaxes

This is primarily a verification and gap-filling pass, not a rewrite.

---

## 14. Widget Argument Count Validation

Added to diagnostics pipeline, using WidgetRegistry data.

### Check

When a widget is invoked (`{widgetName arg1, arg2}` or `{include widgetName arg1}`):
- Count provided arguments
- Compare against `@param` count from widget definition
- Too few → warning: "Widget 'widgetName' expects N arguments, got M"
- Too many → warning: same message

### Configuration

Setting: `twee3LanguageTools.spindle-0.warning.widgetArgumentCount` (boolean, default: true)

---

## 15. New Configuration Settings

| Setting | Type | Default | Purpose |
|---------|------|---------|---------|
| `twee3LanguageTools.spindle-0.features.codeLens` | boolean | true | Reference/usage counts above passages and widgets |
| `twee3LanguageTools.spindle-0.features.inlayHints` | boolean | true | Widget param names and type hints inline |
| `twee3LanguageTools.spindle-0.features.completions` | boolean | true | Autocomplete for macros, variables, passages |
| `twee3LanguageTools.spindle-0.warning.brokenPassageLink` | boolean | true | Warn on links to non-existent passages |
| `twee3LanguageTools.spindle-0.warning.widgetArgumentCount` | boolean | true | Warn on wrong number of widget arguments |

---

## 16. New Source Files

| File | Purpose | Estimated Size |
|------|---------|---------------|
| `src/spindle-0/completions.ts` | CompletionProvider | ~400 lines |
| `src/spindle-0/links.ts` | DocumentLinkProvider | ~150 lines |
| `src/spindle-0/signature.ts` | SignatureHelpProvider | ~200 lines |
| `src/spindle-0/references.ts` | ReferenceProvider | ~300 lines |
| `src/spindle-0/rename.ts` | RenameProvider | ~250 lines |
| `src/spindle-0/codelens.ts` | CodeLensProvider | ~200 lines |
| `src/spindle-0/inlay-hints.ts` | InlayHintProvider | ~200 lines |
| `src/spindle-0/semantic-tokens.ts` | Enhanced semantic tokens | ~300 lines |
| `src/spindle-0/widgets.ts` | WidgetRegistry | ~200 lines |

**Total new code:** ~2,200 lines across 9 files

### Modified Existing Files

| File | Changes |
|------|---------|
| `src/extension.ts` | Register 7 new providers for spindle-0 |
| `src/spindle-0/macros.json` | Remove `skipArgs`, add parameter definitions, add passage validation |
| `src/spindle-0/macros.ts` | Add passage reference validation to diagnostics |
| `defs/spindle-0/grammar.json` | Add nested argument scopes |
| `package.json` | Add 5 new settings |

### Files Expected to Remain Unchanged

- Shared/common code (passage.ts, parse-text.ts, folding, story-map) — no changes anticipated, though implementation may reveal needs for minor utility additions
- Other format implementations (sugarcube-2, harlowe-3, chapbook) — no changes
- No new dependencies

Note: the semantic tokens provider for Spindle-0 is registered separately with `{ language: "twee3-spindle-0" }`, shadowing the shared provider. This avoids modifying `parse-text.ts` but requires duplicating the passage-level token logic. Providers consuming macro definitions benefit from the existing `configFileWatcher` in `configuration.ts` without additional wiring. Caching providers (WidgetRegistry) define their own invalidation via file change events.

---

## 17. Feature Dependency Graph

```
WidgetRegistry
  ├── CompletionProvider (widget names)
  ├── ReferenceProvider (widget references)
  ├── RenameProvider (widget rename)
  ├── CodeLensProvider (widget usage counts)
  ├── InlayHintProvider (widget param names)
  ├── SignatureHelpProvider (widget signatures)
  └── Diagnostics (widget argument count)

Macro Collection Cache (existing)
  ├── CompletionProvider (macro names, closing macros)
  ├── ReferenceProvider (macro-based passage/variable refs)
  ├── SemanticTokenProvider (macro classification)
  └── SignatureHelpProvider (macro signatures)

StoryVariables Parser (existing)
  ├── CompletionProvider (variable names, field completion)
  ├── ReferenceProvider (variable references)
  ├── RenameProvider (variable rename)
  ├── CodeLensProvider (variable usage counts)
  ├── InlayHintProvider (type hints)
  └── SemanticTokenProvider (variable scope coloring)

Workspace Passages (existing)
  ├── CompletionProvider (passage names)
  ├── DocumentLinkProvider (clickable links)
  ├── ReferenceProvider (passage references)
  ├── RenameProvider (passage rename)
  ├── CodeLensProvider (passage reference counts)
  └── Diagnostics (broken passage links)
```

---

## 18. Implementation Order

Build in dependency order:

1. **skipArgs fix** — macros.json parameter definitions (unblocks parameter validation)
2. **WidgetRegistry** — widgets.ts (unblocks 7 consumers)
3. **Grammar enhancement** — grammar.json argument sub-scoping
4. **CompletionProvider** — highest user-impact feature
5. **DocumentLinkProvider** — small, high value
6. **Enhanced Semantic Tokens** — visual improvement
7. **SignatureHelpProvider** — complements completions
8. **ReferenceProvider** — foundation for rename and codelens
9. **RenameProvider** — depends on references
10. **CodeLensProvider** — depends on references
11. **InlayHintProvider** — depends on widget registry
12. **Passage reference validation** — diagnostic addition
13. **Widget argument count validation** — diagnostic addition
