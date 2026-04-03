# Spindle-0 Full IDE Experience — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add full IDE experience (completions, links, references, rename, CodeLens, inlay hints, semantic tokens, widget intelligence, passage validation) and fix skipArgs parameter validation for Spindle-0 in twee3-language-tools.

**Architecture:** Each new provider is a separate file in `src/spindle-0/`. All providers consume existing data sources (macro collection cache, StoryVariables parser, workspace passages) plus a new WidgetRegistry. Registration happens in `src/extension.ts`. No shared/common code changes needed.

**Tech Stack:** TypeScript, VSCode Extension API, webpack (build), no test framework (verify via compilation + manual Extension Host testing)

**Spec:** `docs/superpowers/specs/2026-03-21-spindle-0-full-ide-design.md`

---

## Build & Verify Commands

Throughout this plan, use these commands:

- **Compile check:** `cd /media/clemens/storage/git/twine/twee3-language-tools && npx webpack --mode development`
- **Full build:** `cd /media/clemens/storage/git/twine/twee3-language-tools && npm run vscode:prepublish`
- **Manual test:** Press F5 in VSCode to launch Extension Development Host, open a `.tw` file with `StoryData` format set to `spindle`

---

## File Map

### New Files (9)

| File | Responsibility |
|------|---------------|
| `src/spindle-0/widgets.ts` | WidgetRegistry: scans `[widget]`-tagged passages, caches widget definitions (name, params, location) |
| `src/spindle-0/completions.ts` | CompletionProvider: macros, variables, passages, widgets, closing macros, dot-path fields |
| `src/spindle-0/links.ts` | DocumentLinkProvider: clickable passage links in `[[markup]]` and macro arguments |
| `src/spindle-0/signature.ts` | SignatureHelpProvider: parameter hints while typing macro arguments |
| `src/spindle-0/references.ts` | ReferenceProvider: find all references to passages, variables, widgets |
| `src/spindle-0/rename.ts` | RenameProvider: rename passages, `$variables`, widgets across workspace |
| `src/spindle-0/codelens.ts` | CodeLensProvider: reference/usage counts above passages, widgets, variables |
| `src/spindle-0/inlay-hints.ts` | InlayHintProvider: widget param name hints, variable type hints |
| `src/spindle-0/semantic-tokens.ts` | Enhanced semantic tokens: scope-colored variables, macro classification |

### Modified Files (5)

| File | Changes |
|------|---------|
| `src/spindle-0/macros.json` | Remove `skipArgs: true`, add `parameters` definitions, fix `for` description |
| `src/spindle-0/macros.ts` | Add passage reference validation to `diagnostics()`, add widget argument count validation |
| `src/extension.ts` | Import + register all 7 new providers and WidgetRegistry for `twee3-spindle-0`; add condition to skip generic semantic tokens for spindle-0 |
| `defs/spindle-0/grammar.json` | Verify/add missing argument sub-scopes (boolean/null literals, numeric patterns) |
| `package.json` | Add 5 new configuration settings |

### Key Codebase Facts for Implementers

- **Variable naming in `macros.ts` `diagnostics()` function:** The local diagnostics array is named `d`, not `diagnostics`. Use `d.push(...)` not `diagnostics.push(...)`.
- **`macroDef.parameters` is a `Parameters` class instance** (not `string[]`) after `parseConfiguration()` runs `parseMacroParameters()`. Access display info via `parameters.variants` or store raw parameter strings separately.
- **`parseText()` has side effects:** It updates workspace passage state. Don't call it from providers that fire frequently — use the existing cached passage data instead.
- **The existing `diagnostics()` function uses `collected.macros.forEach(...)` callback pattern**, not `for...of`. New validation code that runs after the forEach loop should go at the function level, not inside the callback.
- **Widget scan points in `extension.ts`:** Widget scanning must be wired into all passage update paths: the `prepare()` init function, `onDidSaveTextDocument`, `onDidDeleteFiles`, `onDidRenameFiles`, and the file watcher in `configuration.ts`.

---

## Task 1: Fix `skipArgs` and Parameter Definitions in `macros.json`

**Files:**
- Modify: `src/spindle-0/macros.json`

This task removes `skipArgs: true` from macros that can have proper parameter definitions, adds `parameters` arrays, and fixes the `for` macro description. The `for` macro keeps `skipArgs: true` because its keyword syntax doesn't fit the parameter model.

- [ ] **Step 1: Read `macros.json` and understand the existing structure**

Read `src/spindle-0/macros.json` to see all macro entries. Each has: `name`, `description`, `container` (optional), `children` (optional), `skipArgs` (optional), `parameters` (optional).

- [ ] **Step 2: Update expression-only macros**

For `if`, `elseif`, `switch`, `case`, `set`, `unset`, `computed`, `print` — remove `"skipArgs": true` and add `"parameters": ["...text"]`. The `...text` parameter type accepts any number of any argument type, which is appropriate for free-form Spindle expressions. The `isAlwaysArgument()` function in `parameters.ts` already accepts variables and expressions unconditionally.

Example change for `if`:
```json
"if": {
    "name": "if",
    "description": "Conditional block. Usage: `{if expression}...{/if}`",
    "container": true,
    "children": {
        "else": { "max": 1 },
        "elseif": {}
    },
    "parameters": ["...text"]
}
```

- [ ] **Step 3: Update structured-argument macros**

For macros with known parameter structures, remove `"skipArgs": true` and add specific `parameters`:

```json
"goto": { "parameters": ["text"] },
"include": { "parameters": ["text"] },
"link": { "parameters": ["|+ text &+ text", ""] },
"button": { "parameters": ["|+ text &+ text", ""] },
"textbox": { "parameters": ["receiver &+ text"] },
"numberbox": { "parameters": ["receiver &+ text"] },
"textarea": { "parameters": ["receiver &+ text"] },
"checkbox": { "parameters": ["receiver &+ text"] },
"radiobutton": { "parameters": ["receiver &+ text &+ text"] },
"meter": { "parameters": ["...text"] },
"option": { "parameters": ["|+ text &+ text", "text"] },
"timed": { "parameters": ["text"] },
"repeat": { "parameters": ["text"] },
"type": { "parameters": ["text"] },
"widget": { "parameters": ["...text"] },
"listbox": { "parameters": ["receiver"] },
"cycle": { "parameters": ["receiver"] }
```

- [ ] **Step 4: Fix `for` macro description**

Update the `for` macro description from `_item range collection` to match actual Spindle syntax `@item of $list`. Keep `skipArgs: true` for `for`:

```json
"for": {
    "name": "for",
    "description": "Loop block. Usage: `{for @item of $list}...{/for}` or `{for @item, @index of $list}...{/for}`",
    "container": true,
    "children": {
        "next": {},
        "stop": {}
    },
    "skipArgs": true
}
```

- [ ] **Step 5: Verify no-argument macros are unchanged**

Confirm these already have `"parameters": []` and no `skipArgs`: `else`, `next`, `stop`, `default`, `do`, `back`, `forward`, `restart`, `passage`, `quicksave`, `quickload`, `saves`, `settings`, `story-title`.

- [ ] **Step 6: Compile and verify**

Run: `cd /media/clemens/storage/git/twine/twee3-language-tools && npx webpack --mode development`

Expected: Build succeeds with no errors. The parameter validation pipeline will now be reached for built-in macros.

- [ ] **Step 7: Commit**

```bash
cd /media/clemens/storage/git/twine/twee3-language-tools
git add src/spindle-0/macros.json
git commit -m "fix: remove skipArgs from built-in macros, add parameter definitions

Enables argument parsing and parameter validation for all built-in
Spindle macros except {for} (custom keyword syntax). Fixes {for}
description to match actual @var of syntax."
```

---

## Task 2: Add New Configuration Settings to `package.json`

**Files:**
- Modify: `package.json`

Add 5 new settings under the `twee3LanguageTools.spindle-0` namespace, following the pattern of existing settings.

- [ ] **Step 1: Read existing spindle-0 settings block**

Read `package.json` and locate the `twee3LanguageTools.spindle-0.*` configuration properties section. Existing settings are around lines 405-439.

- [ ] **Step 2: Add new settings**

Insert these 5 new properties after the existing spindle-0 settings:

```json
"twee3LanguageTools.spindle-0.features.codeLens": {
    "type": "boolean",
    "default": true,
    "description": "Show reference and usage counts above passages, widgets, and variables."
},
"twee3LanguageTools.spindle-0.features.inlayHints": {
    "type": "boolean",
    "default": true,
    "description": "Show widget parameter names and variable type hints inline."
},
"twee3LanguageTools.spindle-0.features.completions": {
    "type": "boolean",
    "default": true,
    "description": "Enable autocomplete for macros, variables, passages, and widgets."
},
"twee3LanguageTools.spindle-0.warning.brokenPassageLink": {
    "type": "boolean",
    "default": true,
    "description": "Warn when passage links reference non-existent passages."
},
"twee3LanguageTools.spindle-0.warning.widgetArgumentCount": {
    "type": "boolean",
    "default": true,
    "description": "Warn when widget invocations have wrong number of arguments."
}
```

- [ ] **Step 3: Compile and verify**

Run: `cd /media/clemens/storage/git/twine/twee3-language-tools && npx webpack --mode development`

Expected: Build succeeds. New settings will appear in VSCode settings UI under Twee 3 Language Tools > Spindle-0.

- [ ] **Step 4: Commit**

```bash
cd /media/clemens/storage/git/twine/twee3-language-tools
git add package.json
git commit -m "feat: add 5 new spindle-0 configuration settings

Adds settings for codeLens, inlayHints, completions,
brokenPassageLink, and widgetArgumentCount."
```

---

## Task 3: WidgetRegistry

**Files:**
- Create: `src/spindle-0/widgets.ts` (new, ~200 lines)
- Modify: `src/extension.ts` (add import + initialization)

The WidgetRegistry is a dependency for 7 other features. It scans `[widget]`-tagged passages for `{widget "name" @p1 @p2}` definitions and caches them.

- [ ] **Step 1: Create `src/spindle-0/widgets.ts`**

```typescript
import * as vscode from 'vscode';
import { getWorkspacePassages, Passage } from '../passage';
import { macroRegexFactory } from './macros';

export interface WidgetDefinition {
    name: string;
    parameters: string[];     // @param names in declaration order
    location: vscode.Location; // {widget "name" ...} position
    passage: string;           // containing passage name
    passageUri: vscode.Uri;    // file containing the passage
}

// Regex to extract widget name and @params from {widget "name" @p1 @p2}
const widgetDefRegex = /\{widget\s+"([^"]+)"((?:\s+@[A-Za-z_$][\w$]*)*)\s*\}/gi;
const paramRegex = /@([A-Za-z_$][\w$]*)/g;

let widgetCache: Map<string, WidgetDefinition> = new Map();
let cacheVersion = 0;

export function getWidgets(): Map<string, WidgetDefinition> {
    return widgetCache;
}

export function getWidget(name: string): WidgetDefinition | undefined {
    return widgetCache.get(name);
}

export async function scanWidgets(ctx: vscode.ExtensionContext): Promise<void> {
    const passages = getWorkspacePassages(ctx);
    const newCache = new Map<string, WidgetDefinition>();

    for (const passage of passages) {
        if (!passage.tags?.includes('widget')) continue;

        const doc = await vscode.workspace.openTextDocument(
            vscode.Uri.file(passage.origin.full)
        );
        const content = passage.getContentFromText(doc.getText());
        if (!content) continue;

        const passageStartLine = passage.range.start.line + 1; // content starts after header
        const lines = content.split('\n');

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            let match: RegExpExecArray | null;
            widgetDefRegex.lastIndex = 0;

            while ((match = widgetDefRegex.exec(line)) !== null) {
                const widgetName = match[1];
                const paramString = match[2] || '';
                const params: string[] = [];
                let paramMatch: RegExpExecArray | null;
                paramRegex.lastIndex = 0;
                while ((paramMatch = paramRegex.exec(paramString)) !== null) {
                    params.push(paramMatch[1]);
                }

                const lineNum = passageStartLine + i;
                const charStart = match.index;
                const charEnd = charStart + match[0].length;
                const range = new vscode.Range(lineNum, charStart, lineNum, charEnd);

                newCache.set(widgetName, {
                    name: widgetName,
                    parameters: params,
                    location: new vscode.Location(doc.uri, range),
                    passage: passage.name,
                    passageUri: doc.uri,
                });
            }
        }
    }

    widgetCache = newCache;
    cacheVersion++;
}

export function clearWidgetCache(): void {
    widgetCache.clear();
    cacheVersion++;
}

export function getCacheVersion(): number {
    return cacheVersion;
}
```

- [ ] **Step 2: Add WidgetRegistry initialization to `extension.ts`**

Add import at the top of `src/extension.ts`:
```typescript
import * as spindle0Widgets from './spindle-0/widgets';
```

In the `activate()` function, after the existing spindle-0 setup, add widget scanning on passage data changes. Find where `parseText` results are processed (the `parseText` call that updates workspace state) and add:
```typescript
// After passages are updated in workspace state
spindle0Widgets.scanWidgets(ctx);
```

Also add to the file change handlers where `spindle0Macros.collectCache.clearFilename` is called:
```typescript
spindle0Widgets.scanWidgets(ctx);
```

- [ ] **Step 3: Compile and verify**

Run: `cd /media/clemens/storage/git/twine/twee3-language-tools && npx webpack --mode development`

Expected: Build succeeds. WidgetRegistry is initialized but has no consumers yet.

- [ ] **Step 4: Commit**

```bash
cd /media/clemens/storage/git/twine/twee3-language-tools
git add src/spindle-0/widgets.ts src/extension.ts
git commit -m "feat: add WidgetRegistry for spindle-0

Scans [widget]-tagged passages for {widget} definitions, caches
name, @params, location. Rescans on file changes. Foundation for
completions, references, rename, CodeLens, inlay hints."
```

---

## Task 4: Grammar Enhancement

**Files:**
- Modify: `defs/spindle-0/grammar.json`

Verify existing argument sub-scoping and add any missing patterns for boolean/null literals and numeric constants inside macro arguments.

- [ ] **Step 1: Read the existing grammar and audit**

Read `defs/spindle-0/grammar.json`. Check the `sp-macro` pattern's nested `patterns` array. Verify:
- `#sp-variables` is included (variables inside macro args)
- `#sp-syntactic-sugar` is included (keywords inside macro args)
- Whether `source.js` embedding covers boolean/null/numeric literals
- Whether any patterns are missing

- [ ] **Step 2: Add missing patterns if needed**

If `true`, `false`, `null`, `undefined` are not explicitly scoped, add a pattern in the `sp-macro` patterns array:

```json
{
    "match": "\\b(true|false|null|undefined)\\b",
    "name": "constant.language.spindle"
}
```

If numeric literals are not covered, add:
```json
{
    "match": "\\b\\d+(\\.\\d+)?\\b",
    "name": "constant.numeric.spindle"
}
```

- [ ] **Step 3: Compile and verify**

Run: `cd /media/clemens/storage/git/twine/twee3-language-tools && npx webpack --mode development`

Expected: Build succeeds. Grammar changes take effect immediately in the Extension Host.

- [ ] **Step 4: Commit**

```bash
cd /media/clemens/storage/git/twine/twee3-language-tools
git add defs/spindle-0/grammar.json
git commit -m "feat: enhance grammar with boolean/null/numeric literal scopes in macro arguments"
```

---

## Task 5: CompletionProvider

**Files:**
- Create: `src/spindle-0/completions.ts` (~400 lines)
- Modify: `src/extension.ts` (register provider)

The highest user-impact feature. Provides autocomplete for macros, variables, passages, widgets, closing macros, and dot-path fields.

- [ ] **Step 1: Create `src/spindle-0/completions.ts`**

The provider needs to determine context (what the user is typing) and provide appropriate completions. Key contexts:
- After `{` → macro name completion
- After `{/` → closing macro completion
- After `$` → story variable completion
- After `_` → temporary variable completion
- After `@` → local variable completion
- After `$var.` → dot-path field completion
- Inside `[[` → passage name completion
- Inside macro argument position with string context → passage name completion

```typescript
import * as vscode from 'vscode';
import { getConfiguration } from './configuration';
import { collectCache, macroRegex, variableInterpolationRegex, macroDef } from './macros';
import { getWorkspacePassages } from '../passage';
import { getDeclaredVariables, parseStoryVariables, findStoryVariablesPassage } from './variables';
import { getWidgets } from './widgets';
import { LanguageID } from './configuration';

export class SpindleCompletionProvider implements vscode.CompletionItemProvider {
    constructor(private ctx: vscode.ExtensionContext) {}

    async provideCompletionItems(
        document: vscode.TextDocument,
        position: vscode.Position,
        token: vscode.CancellationToken,
        context: vscode.CompletionTriggerContext
    ): Promise<vscode.CompletionItem[] | null> {
        if (!vscode.workspace.getConfiguration("twee3LanguageTools.spindle-0.features").get("completions")) {
            return null;
        }

        const lineText = document.lineAt(position.line).text;
        const textBefore = lineText.substring(0, position.character);

        // Closing macro: {/
        if (textBefore.endsWith('{/') || context.triggerCharacter === '/' && textBefore.endsWith('{/')) {
            return this.getClosingMacroCompletions(document, position);
        }

        // Macro name: {
        if (context.triggerCharacter === '{' || textBefore.match(/\{[A-Za-z]*$/)) {
            return this.getMacroCompletions();
        }

        // Dot-path field: $var.
        if (context.triggerCharacter === '.' || textBefore.match(/\$[A-Za-z_$][\w$.]*\.$/)) {
            return this.getDotPathCompletions(textBefore);
        }

        // Variable completion: $, _, @
        if (context.triggerCharacter === '$' || textBefore.match(/\$[A-Za-z_$]*$/)) {
            return this.getStoryVariableCompletions();
        }
        if (context.triggerCharacter === '_' || textBefore.match(/_[A-Za-z]*$/)) {
            return this.getTempVariableCompletions(document, position);
        }
        if (context.triggerCharacter === '@' || textBefore.match(/@[A-Za-z]*$/)) {
            return this.getLocalVariableCompletions(document, position);
        }

        // Passage link: [[
        if (textBefore.match(/\[\[[^\]]*$/)) {
            return this.getPassageCompletions();
        }

        // Passage name inside macro string arg (goto, link, button, include)
        if (this.isInsideMacroPassageArg(textBefore)) {
            return this.getPassageCompletions();
        }

        return null;
    }

    private async getMacroCompletions(): Promise<vscode.CompletionItem[]> {
        const config = await getConfiguration();
        const items: vscode.CompletionItem[] = [];

        for (const [name, def] of Object.entries(config.macros)) {
            const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Function);
            item.detail = def.container ? `{${name}}...{/${name}}` : `{${name}}`;
            item.documentation = new vscode.MarkdownString(def.description || '');

            if (def.container) {
                item.insertText = new vscode.SnippetString(`${name} $1\}{$2}{/${name}}`);
            } else {
                item.insertText = new vscode.SnippetString(`${name} $1}`);
            }

            item.sortText = def.description ? `0_${name}` : `1_${name}`;
            items.push(item);
        }

        // Add widgets as macros
        const widgets = getWidgets();
        for (const [name, widget] of widgets) {
            if (config.macros[name]) continue; // skip if shadows a built-in
            const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Method);
            const paramStr = widget.parameters.map(p => `@${p}`).join(', ');
            item.detail = `Widget (${paramStr})`;
            item.documentation = new vscode.MarkdownString(`Defined in passage \`${widget.passage}\``);
            item.insertText = new vscode.SnippetString(`${name} $1}`);
            item.sortText = `2_${name}`;
            items.push(item);
        }

        return items;
    }

    private async getClosingMacroCompletions(
        document: vscode.TextDocument,
        position: vscode.Position
    ): Promise<vscode.CompletionItem[]> {
        const collected = await collectCache.get(document);
        if (!collected) return [];

        const items: vscode.CompletionItem[] = [];
        const offset = document.offsetAt(position);

        // Find open container macros above cursor that haven't been closed
        for (const macro of collected.macros) {
            if (macro.open && macro.id === macro.pair) {
                // Unpaired open macro
                const macroOffset = document.offsetAt(macro.range.start);
                if (macroOffset < offset) {
                    const item = new vscode.CompletionItem(macro.name, vscode.CompletionItemKind.Keyword);
                    item.detail = `Close {${macro.name}}`;
                    item.insertText = `${macro.name}}`;
                    items.push(item);
                }
            }
        }

        return items;
    }

    private async getStoryVariableCompletions(): Promise<vscode.CompletionItem[]> {
        const declared = await getDeclaredVariables(this.ctx);
        if (!declared) return [];

        const items: vscode.CompletionItem[] = [];
        for (const [name, info] of declared) {
            const item = new vscode.CompletionItem(`$${name}`, vscode.CompletionItemKind.Variable);
            item.detail = 'Story variable';
            if (info.fields) {
                item.detail += ` (object: ${info.fields.join(', ')})`;
            }
            items.push(item);
        }
        return items;
    }

    private getTempVariableCompletions(
        document: vscode.TextDocument,
        position: vscode.Position
    ): vscode.CompletionItem[] {
        // Scan current passage for _variable references
        const text = document.getText();
        const tempVarRegex = /(?<!\w)_([A-Za-z_$][\w$]*)/g;
        const found = new Set<string>();
        let match: RegExpExecArray | null;
        while ((match = tempVarRegex.exec(text)) !== null) {
            found.add(match[1]);
        }

        return [...found].map(name => {
            const item = new vscode.CompletionItem(`_${name}`, vscode.CompletionItemKind.Variable);
            item.detail = 'Temporary variable';
            return item;
        });
    }

    private async getLocalVariableCompletions(
        document: vscode.TextDocument,
        position: vscode.Position
    ): Promise<vscode.CompletionItem[]> {
        // Find enclosing {for} or {widget} to extract @param names
        const collected = await collectCache.get(document);
        if (!collected) return [];

        const offset = document.offsetAt(position);
        const items: vscode.CompletionItem[] = [];
        const found = new Set<string>();

        // Walk macros to find enclosing containers
        for (const macro of collected.macros) {
            if (!macro.open) continue;
            const macroStart = document.offsetAt(macro.range.start);
            if (macroStart >= offset) continue;

            // Find the closing pair
            const closeMacro = collected.macros.find(m => m.id === macro.pair && !m.open);
            if (!closeMacro) continue;
            const closeEnd = document.offsetAt(closeMacro.range.end);
            if (closeEnd <= offset) continue;

            // Cursor is inside this macro's body
            if (macro.name === 'for' || macro.name === 'widget') {
                // Extract @params from the macro line
                const macroLine = document.lineAt(macro.range.start.line).text;
                const localRegex = /@([A-Za-z_$][\w$]*)/g;
                let localMatch: RegExpExecArray | null;
                while ((localMatch = localRegex.exec(macroLine)) !== null) {
                    found.add(localMatch[1]);
                }
            }
        }

        for (const name of found) {
            const item = new vscode.CompletionItem(`@${name}`, vscode.CompletionItemKind.Variable);
            item.detail = 'Local variable';
            items.push(item);
        }
        return items;
    }

    private async getDotPathCompletions(textBefore: string): Promise<vscode.CompletionItem[]> {
        // Extract base variable name: $inventory. → "inventory"
        const varMatch = textBefore.match(/\$([A-Za-z_$][\w$]*)\.$/);
        if (!varMatch) return [];

        const baseName = varMatch[1];
        const declared = await getDeclaredVariables(this.ctx);
        if (!declared) return [];

        const varInfo = declared.get(baseName);
        if (!varInfo?.fields) return [];

        return varInfo.fields.map(field => {
            const item = new vscode.CompletionItem(field, vscode.CompletionItemKind.Field);
            item.detail = `Field of $${baseName}`;
            return item;
        });
    }

    private getPassageCompletions(): vscode.CompletionItem[] {
        const passages = getWorkspacePassages(this.ctx);
        return passages.map(p => {
            const item = new vscode.CompletionItem(p.name, vscode.CompletionItemKind.Reference);
            item.detail = p.origin?.full || '';
            return item;
        });
    }

    private isInsideMacroPassageArg(textBefore: string): boolean {
        // Check if we're inside {goto ", {link " ", {button " ", {include "
        return /\{(?:goto|include)\s+"[^"]*$/.test(textBefore) ||
               /\{(?:link|button)\s+"[^"]*"\s+"[^"]*$/.test(textBefore);
    }
}
```

- [ ] **Step 2: Register CompletionProvider in `extension.ts`**

Add import:
```typescript
import { SpindleCompletionProvider } from './spindle-0/completions';
```

In the `activate()` function, after code action registrations:
```typescript
ctx.subscriptions.push(
    vscode.languages.registerCompletionItemProvider(
        { language: spindle0Language.LanguageID },
        new SpindleCompletionProvider(ctx),
        '{', '$', '_', '@', '[', '.'
    )
);
```

- [ ] **Step 3: Compile and verify**

Run: `cd /media/clemens/storage/git/twine/twee3-language-tools && npx webpack --mode development`

Expected: Build succeeds. In Extension Host, typing `{` in a spindle-0 file should show macro suggestions.

- [ ] **Step 4: Commit**

```bash
cd /media/clemens/storage/git/twine/twee3-language-tools
git add src/spindle-0/completions.ts src/extension.ts
git commit -m "feat: add CompletionProvider for spindle-0

Autocomplete for macro names, closing macros, $/_/@ variables,
dot-path fields, passage names, and widget names."
```

---

## Task 6: DocumentLinkProvider

**Files:**
- Create: `src/spindle-0/links.ts` (~150 lines)
- Modify: `src/extension.ts` (register provider)

Makes `[[passage links]]` and macro passage references clickable.

- [ ] **Step 1: Create `src/spindle-0/links.ts`**

```typescript
import * as vscode from 'vscode';
import { getWorkspacePassages, Passage } from '../passage';

// Link patterns: [[passage]], [[text|passage]], [[text->passage]], [[passage<-text]]
const linkRegex = /\[\[(?:([^\]|<>]*?)(?:\||->))?([^\]|<>]*?)(?:<-[^\]]*?)?\]\]/g;
// Macro passage refs: {goto "passage"}, {include "passage"}
const gotoRegex = /\{(?:goto|include)\s+"([^"]+)"\s*\}/gi;
// Two-arg passage refs: {link "text" "passage"}, {button "text" "passage"}
const linkMacroRegex = /\{(?:link|button)\s+"[^"]*"\s+"([^"]+)"\s*\}/gi;

export class SpindleLinkProvider implements vscode.DocumentLinkProvider {
    constructor(private ctx: vscode.ExtensionContext) {}

    provideDocumentLinks(
        document: vscode.TextDocument,
        token: vscode.CancellationToken
    ): vscode.DocumentLink[] {
        const passages = getWorkspacePassages(this.ctx);
        const passageMap = new Map<string, Passage>();
        for (const p of passages) {
            passageMap.set(p.name, p);
        }

        const links: vscode.DocumentLink[] = [];
        const text = document.getText();

        // Process [[link]] markup
        this.findLinks(text, document, linkRegex, 2, passageMap, links);
        // Process {goto "passage"} and {include "passage"}
        this.findLinks(text, document, gotoRegex, 1, passageMap, links);
        // Process {link "text" "passage"} and {button "text" "passage"}
        this.findLinks(text, document, linkMacroRegex, 1, passageMap, links);

        return links;
    }

    private findLinks(
        text: string,
        document: vscode.TextDocument,
        regex: RegExp,
        group: number,
        passageMap: Map<string, Passage>,
        links: vscode.DocumentLink[]
    ): void {
        regex.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = regex.exec(text)) !== null) {
            const passageName = match[group]?.trim();
            if (!passageName) continue;

            const passage = passageMap.get(passageName);
            if (!passage) continue;

            const startIndex = match.index + match[0].indexOf(passageName);
            const startPos = document.positionAt(startIndex);
            const endPos = document.positionAt(startIndex + passageName.length);
            const range = new vscode.Range(startPos, endPos);

            const targetUri = vscode.Uri.file(passage.origin.full).with({
                fragment: `L${passage.range.start.line + 1}`
            });

            const link = new vscode.DocumentLink(range, targetUri);
            link.tooltip = `Go to passage "${passageName}"`;
            links.push(link);
        }
    }
}
```

- [ ] **Step 2: Register DocumentLinkProvider in `extension.ts`**

Add import:
```typescript
import { SpindleLinkProvider } from './spindle-0/links';
```

Register in `activate()`:
```typescript
ctx.subscriptions.push(
    vscode.languages.registerDocumentLinkProvider(
        { language: spindle0Language.LanguageID },
        new SpindleLinkProvider(ctx)
    )
);
```

- [ ] **Step 3: Compile and verify**

Run: `cd /media/clemens/storage/git/twine/twee3-language-tools && npx webpack --mode development`

Expected: Build succeeds. In Extension Host, `[[passage]]` links become clickable.

- [ ] **Step 4: Commit**

```bash
cd /media/clemens/storage/git/twine/twee3-language-tools
git add src/spindle-0/links.ts src/extension.ts
git commit -m "feat: add DocumentLinkProvider for spindle-0

Makes [[passage]] links and {goto}/{include}/{link}/{button}
passage references clickable, navigating to the target passage."
```

---

## Task 7: Enhanced Semantic Tokens

**Files:**
- Create: `src/spindle-0/semantic-tokens.ts` (~300 lines)
- Modify: `src/extension.ts` (register provider)

Provides scope-colored variables (`$` vs `_` vs `@`), macro name classification (built-in vs user-defined vs widget), and keyword highlighting.

- [ ] **Step 1: Create `src/spindle-0/semantic-tokens.ts`**

This provider registers with `{ language: "twee3-spindle-0" }`. To avoid conflicts with the generic `DocumentSemanticTokensProvider` in `parse-text.ts`, we must add a guard in the existing provider to skip spindle-0 documents (see Step 3). This provider does NOT call `parseText()` (which has side effects) — instead it reads the already-cached passage data from workspace state directly.

```typescript
import * as vscode from 'vscode';
import { getWorkspacePassages, Passage } from '../passage';
import { collectCache } from './macros';
import { getConfiguration } from './configuration';
import { getWidgets } from './widgets';

// Combined legend: passage-level + content-level tokens
const tokenTypes = [
    // Passage-level (replicated from parse-text.ts)
    'startToken', 'passageName', 'passageTags', 'passageMeta', 'special', 'comment',
    // Content-level (new)
    'function', 'variable', 'property', 'keyword', 'parameter',
];

const tokenModifiers = [
    'declaration', 'defaultLibrary', 'global', 'local', 'readonly',
];

export const spindleLegend = new vscode.SemanticTokensLegend(tokenTypes, tokenModifiers);

// Variable regex matching $var, _var, @var including dot paths
const storyVarRegex = /(?<!\w)\$([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)/g;
const tempVarRegex = /(?<!\w)_([A-Za-z_$][\w$]*)/g;
const localVarRegex = /(?<!\w)@([A-Za-z_$][\w$]*)/g;

// Syntactic sugar keywords (must be word-bounded)
const sugarKeywords = /\b(to|is|isnot|eq|neq|gt|gte|lt|lte|and|or|not|def|ndef)\b/g;

export class SpindleSemanticTokensProvider implements vscode.DocumentSemanticTokensProvider {
    constructor(private context: vscode.ExtensionContext) {}

    async provideDocumentSemanticTokens(
        document: vscode.TextDocument,
        token: vscode.CancellationToken
    ): Promise<vscode.SemanticTokens> {
        const builder = new vscode.SemanticTokensBuilder(spindleLegend);

        // 1. Add passage-level tokens using cached passage data (NOT parseText which has side effects)
        this.addPassageLevelTokens(document, builder);

        // 2. Add content-level tokens
        await this.addContentTokens(document, builder);

        return builder.build();
    }

    private addPassageLevelTokens(
        document: vscode.TextDocument,
        builder: vscode.SemanticTokensBuilder
    ): void {
        // Replicate passage-level token logic from parse-text.ts
        // using already-cached passages from workspace state
        const passages = getWorkspacePassages(this.context);
        const docPassages = passages.filter(p => p.origin?.full === document.uri.fsPath);

        for (const passage of docPassages) {
            const line = passage.range.start.line;
            const lineText = document.lineAt(line).text;

            // startToken (::)
            const colonIdx = lineText.indexOf('::');
            if (colonIdx >= 0) {
                builder.push(line, colonIdx, 2, tokenTypes.indexOf('startToken'), 0);
            }

            // passageName
            if (passage.stringRange) {
                const nameStart = passage.stringRange.startPosition.character;
                const nameLen = passage.name.length;
                builder.push(line, nameStart, nameLen, tokenTypes.indexOf('passageName'), 0);
            }
        }
    }

    private async addContentTokens(
        document: vscode.TextDocument,
        builder: vscode.SemanticTokensBuilder
    ): Promise<void> {
        const config = await getConfiguration();
        const widgets = getWidgets();
        const collected = await collectCache.get(document);
        const text = document.getText();

        // Macro name tokens
        if (collected) {
            for (const macro of collected.macros) {
                const line = macro.range.start.line;
                const macroStart = macro.range.start.character;
                const prefixLen = 1 + (macro.open ? 0 : 1) + (macro.cssPrefix?.length || 0);
                const nameStart = macroStart + prefixLen;
                const nameLen = macro.name.length;

                let modifierBits = 0;
                if (config.macros[macro.name]) {
                    modifierBits = 1 << tokenModifiers.indexOf('defaultLibrary');
                }

                const functionTypeIndex = tokenTypes.indexOf('function');
                builder.push(line, nameStart, nameLen, functionTypeIndex, modifierBits);
            }
        }

        // Variable tokens throughout document
        const lines = text.split('\n');
        for (let lineNum = 0; lineNum < lines.length; lineNum++) {
            const line = lines[lineNum];

            // Story variables ($)
            storyVarRegex.lastIndex = 0;
            let match: RegExpExecArray | null;
            while ((match = storyVarRegex.exec(line)) !== null) {
                const varIndex = tokenTypes.indexOf('variable');
                const globalBit = 1 << tokenModifiers.indexOf('global');
                builder.push(lineNum, match.index, match[0].length, varIndex, globalBit);

                // Dot-path property tokens
                const parts = match[0].split('.');
                if (parts.length > 1) {
                    let offset = match.index + parts[0].length + 1;
                    for (let i = 1; i < parts.length; i++) {
                        const propIndex = tokenTypes.indexOf('property');
                        builder.push(lineNum, offset, parts[i].length, propIndex, 0);
                        offset += parts[i].length + 1;
                    }
                }
            }

            // Temporary variables (_)
            tempVarRegex.lastIndex = 0;
            while ((match = tempVarRegex.exec(line)) !== null) {
                const varIndex = tokenTypes.indexOf('variable');
                const localBit = 1 << tokenModifiers.indexOf('local');
                builder.push(lineNum, match.index, match[0].length, varIndex, localBit);
            }

            // Local variables (@)
            localVarRegex.lastIndex = 0;
            while ((match = localVarRegex.exec(line)) !== null) {
                const varIndex = tokenTypes.indexOf('variable');
                const readonlyBit = 1 << tokenModifiers.indexOf('readonly');
                builder.push(lineNum, match.index, match[0].length, varIndex, readonlyBit);
            }

            // Syntactic sugar keywords
            sugarKeywords.lastIndex = 0;
            while ((match = sugarKeywords.exec(line)) !== null) {
                const kwIndex = tokenTypes.indexOf('keyword');
                builder.push(lineNum, match.index, match[0].length, kwIndex, 0);
            }
        }
    }
}
```

- [ ] **Step 2: Add semantic token scopes to `package.json`**

In the `semanticTokenScopes` contribution (or add if not present for spindle-0):
```json
{
    "language": "twee3-spindle-0",
    "scopes": {
        "function.defaultLibrary": ["entity.name.function.builtin"],
        "variable.global": ["variable.other.global"],
        "variable.local": ["variable.other.local"],
        "variable.readonly": ["variable.other.constant"]
    }
}
```

- [ ] **Step 3: Register provider in `extension.ts`**

Add import:
```typescript
import { SpindleSemanticTokensProvider, spindleLegend } from './spindle-0/semantic-tokens';
```

Register with language-specific selector:
```typescript
ctx.subscriptions.push(
    vscode.languages.registerDocumentSemanticTokensProvider(
        { language: spindle0Language.LanguageID },
        new SpindleSemanticTokensProvider(ctx),
        spindleLegend
    )
);
```

**CRITICAL:** Also add a guard in the existing generic `DocumentSemanticTokensProvider` in `src/parse-text.ts` to skip spindle-0 documents (preventing both providers from firing). In the `provideDocumentSemanticTokens` method, add at the top:

```typescript
if (document.languageId === 'twee3-spindle-0') {
    return new vscode.SemanticTokens(new Uint32Array(0));
}
```

This is a minimal change to `parse-text.ts` — just an early return for spindle-0 files.

- [ ] **Step 4: Compile and verify**

Run: `cd /media/clemens/storage/git/twine/twee3-language-tools && npx webpack --mode development`

Expected: Build succeeds. In Extension Host, `$variables`, `_tempVars`, and `@localVars` should have distinct colors.

- [ ] **Step 5: Commit**

```bash
cd /media/clemens/storage/git/twine/twee3-language-tools
git add src/spindle-0/semantic-tokens.ts src/extension.ts package.json
git commit -m "feat: add enhanced semantic tokens for spindle-0

Scope-colored variables ($=global, _=local, @=readonly), macro name
classification (built-in vs user-defined), property highlighting,
and keyword scoping. Registers language-specific provider."
```

---

## Task 8: SignatureHelpProvider

**Files:**
- Create: `src/spindle-0/signature.ts` (~200 lines)
- Modify: `src/extension.ts` (register provider)

Shows parameter hints while typing macro arguments.

- [ ] **Step 1: Create `src/spindle-0/signature.ts`**

**IMPORTANT:** After `parseConfiguration()` runs, `macroDef.parameters` is a `Parameters` class instance (not `string[]`). The raw parameter strings from `macros.json` are parsed into `Parameters.variants`. To display signature info, access the raw description or build display strings from the `Parameters` object.

```typescript
import * as vscode from 'vscode';
import { getConfiguration } from './configuration';
import { getWidgets } from './widgets';
import { macroDef } from './macros';

export class SpindleSignatureHelpProvider implements vscode.SignatureHelpProvider {
    provideSignatureHelp(
        document: vscode.TextDocument,
        position: vscode.Position,
        token: vscode.CancellationToken,
        context: vscode.SignatureHelpContext
    ): Promise<vscode.SignatureHelp | null> {
        return this.getSignatureHelp(document, position);
    }

    private async getSignatureHelp(
        document: vscode.TextDocument,
        position: vscode.Position
    ): Promise<vscode.SignatureHelp | null> {
        const lineText = document.lineAt(position.line).text;
        const textBefore = lineText.substring(0, position.character);

        // Find the enclosing macro: search backwards for unmatched {macroName
        const macroMatch = textBefore.match(/\{(?:[#.][a-zA-Z][\w-]*\s*)*([A-Za-z][\w-]*)\s+[^}]*$/);
        if (!macroMatch) return null;

        const macroName = macroMatch[1];
        const config = await getConfiguration();
        const def = config.macros[macroName];

        // Check if this macro has parameters (Parameters class instance, not string[])
        if (def && def.parameters && !def.parameters.isEmpty()) {
            return this.buildFromMacroDef(macroName, def);
        }

        // Check widgets
        const widget = getWidgets().get(macroName);
        if (widget) {
            const paramLabels = widget.parameters.map(p => `@${p}`);
            const sig = new vscode.SignatureInformation(
                `{${macroName} ${paramLabels.join(', ')}}`,
                `Widget defined in passage "${widget.passage}"`
            );
            for (const p of paramLabels) {
                sig.parameters.push(new vscode.ParameterInformation(p));
            }
            const help = new vscode.SignatureHelp();
            help.signatures = [sig];
            help.activeSignature = 0;
            help.activeParameter = 0;
            return help;
        }

        return null;
    }

    private buildFromMacroDef(name: string, def: macroDef): vscode.SignatureHelp {
        const help = new vscode.SignatureHelp();
        help.signatures = [];

        // Use the description as the signature display — it typically contains
        // usage info like "Usage: {textbox "$variable" "placeholder"}"
        const sig = new vscode.SignatureInformation(
            `{${name} ...}`,
            def.description || ''
        );
        help.signatures.push(sig);

        help.activeSignature = 0;
        help.activeParameter = 0;
        return help;
    }
}
```

- [ ] **Step 2: Register SignatureHelpProvider in `extension.ts`**

Add import:
```typescript
import { SpindleSignatureHelpProvider } from './spindle-0/signature';
```

Register:
```typescript
ctx.subscriptions.push(
    vscode.languages.registerSignatureHelpProvider(
        { language: spindle0Language.LanguageID },
        new SpindleSignatureHelpProvider(),
        ' ', ','
    )
);
```

- [ ] **Step 3: Compile and verify**

Run: `cd /media/clemens/storage/git/twine/twee3-language-tools && npx webpack --mode development`

Expected: Build succeeds.

- [ ] **Step 4: Commit**

```bash
cd /media/clemens/storage/git/twine/twee3-language-tools
git add src/spindle-0/signature.ts src/extension.ts
git commit -m "feat: add SignatureHelpProvider for spindle-0

Shows parameter hints when typing macro arguments. Supports
built-in macros, user-defined macros, and widget parameters."
```

---

## Task 9: ReferenceProvider

**Files:**
- Create: `src/spindle-0/references.ts` (~300 lines)
- Modify: `src/extension.ts` (register provider)

Finds all references to passages, variables, and widgets across the workspace.

- [ ] **Step 1: Create `src/spindle-0/references.ts`**

```typescript
import * as vscode from 'vscode';
import { getWorkspacePassages, Passage } from '../passage';
import { macroRegex, variableInterpolationRegex } from './macros';
import { getWidgets } from './widgets';

// Passage reference patterns
const passageLinkRegex = /\[\[(?:([^\]|<>]*?)(?:\||->))?([^\]|<>]*?)(?:<-[^\]]*?)?\]\]/g;
const passageMacroRegex = /\{(?:goto|include)\s+"([^"]+)"/gi;
const passageMacroTwoArgRegex = /\{(?:link|button)\s+"[^"]*"\s+"([^"]+)"/gi;

// Variable reference patterns
const storyVarRefRegex = /(?<!\w)(\$[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)/g;
const varInterpolationRegex = /\{(\$[A-Za-z_$][\w$.]*)\}/g;

export class SpindleReferenceProvider implements vscode.ReferenceProvider {
    constructor(private ctx: vscode.ExtensionContext) {}

    async provideReferences(
        document: vscode.TextDocument,
        position: vscode.Position,
        context: vscode.ReferenceContext,
        token: vscode.CancellationToken
    ): Promise<vscode.Location[] | null> {
        const wordRange = document.getWordRangeAtPosition(position, /[$_@]?[A-Za-z_][\w$.-]*/);
        if (!wordRange) return null;

        const word = document.getText(wordRange);

        // Check if it's a variable ($var)
        if (word.startsWith('$')) {
            return this.findVariableReferences(word);
        }

        // Check if it's on a passage header
        const line = document.lineAt(position.line).text;
        const passageHeaderMatch = line.match(/^::\s*(\S.*?)(?:\s*\[|\s*\{|\s*$)/);
        if (passageHeaderMatch) {
            return this.findPassageReferences(passageHeaderMatch[1].trim());
        }

        // Check if it's inside a [[link]]
        const linkTarget = this.getPassageNameAtPosition(line, position.character);
        if (linkTarget) {
            return this.findPassageReferences(linkTarget);
        }

        // Check if it's a widget name
        const widgets = getWidgets();
        if (widgets.has(word)) {
            return this.findWidgetReferences(word);
        }

        // Check if it's a passage name in a macro
        const passageInMacro = this.getPassageNameInMacro(line, position.character);
        if (passageInMacro) {
            return this.findPassageReferences(passageInMacro);
        }

        return null;
    }

    async findPassageReferences(passageName: string): Promise<vscode.Location[]> {
        const locations: vscode.Location[] = [];
        const passages = getWorkspacePassages(this.ctx);

        // Include the passage header definition itself
        const passage = passages.find(p => p.name === passageName);
        if (passage) {
            locations.push(new vscode.Location(
                vscode.Uri.file(passage.origin.full),
                passage.range
            ));
        }

        // Scan all twee files for references
        const files = await vscode.workspace.findFiles('**/*.{tw,twee}');
        for (const file of files) {
            const doc = await vscode.workspace.openTextDocument(file);
            const text = doc.getText();
            const lines = text.split('\n');

            for (let lineNum = 0; lineNum < lines.length; lineNum++) {
                const line = lines[lineNum];
                this.findPassageInLine(line, lineNum, passageName, doc.uri, locations, passageLinkRegex, 2);
                this.findPassageInLine(line, lineNum, passageName, doc.uri, locations, passageMacroRegex, 1);
                this.findPassageInLine(line, lineNum, passageName, doc.uri, locations, passageMacroTwoArgRegex, 1);
            }
        }

        return locations;
    }

    async findVariableReferences(varName: string): Promise<vscode.Location[]> {
        const locations: vscode.Location[] = [];
        const files = await vscode.workspace.findFiles('**/*.{tw,twee}');

        for (const file of files) {
            const doc = await vscode.workspace.openTextDocument(file);
            const text = doc.getText();
            const lines = text.split('\n');

            for (let lineNum = 0; lineNum < lines.length; lineNum++) {
                const line = lines[lineNum];

                // Find $variable references (both in macros and interpolations)
                const escapedName = varName.replace(/\$/g, '\\$').replace(/\./g, '\\.');
                const refRegex = new RegExp(`(?<!\\w)${escapedName}(?![\\w$])`, 'g');
                let match: RegExpExecArray | null;
                while ((match = refRegex.exec(line)) !== null) {
                    const range = new vscode.Range(lineNum, match.index, lineNum, match.index + varName.length);
                    locations.push(new vscode.Location(doc.uri, range));
                }
            }
        }

        return locations;
    }

    async findWidgetReferences(widgetName: string): Promise<vscode.Location[]> {
        const locations: vscode.Location[] = [];
        const widget = getWidgets().get(widgetName);

        // Include the definition
        if (widget) {
            locations.push(widget.location);
        }

        // Scan for invocations: {widgetName ...}
        const files = await vscode.workspace.findFiles('**/*.{tw,twee}');
        for (const file of files) {
            const doc = await vscode.workspace.openTextDocument(file);
            const text = doc.getText();
            const lines = text.split('\n');

            const invocationRegex = new RegExp(`\\{${widgetName}(?:\\s|\\})`, 'gi');
            for (let lineNum = 0; lineNum < lines.length; lineNum++) {
                let match: RegExpExecArray | null;
                invocationRegex.lastIndex = 0;
                while ((match = invocationRegex.exec(lines[lineNum])) !== null) {
                    const range = new vscode.Range(lineNum, match.index + 1, lineNum, match.index + 1 + widgetName.length);
                    locations.push(new vscode.Location(doc.uri, range));
                }
            }
        }

        return locations;
    }

    private findPassageInLine(
        line: string, lineNum: number, passageName: string,
        uri: vscode.Uri, locations: vscode.Location[],
        regex: RegExp, group: number
    ): void {
        regex.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = regex.exec(line)) !== null) {
            const found = match[group]?.trim();
            if (found === passageName) {
                const startIndex = match.index + match[0].indexOf(found);
                const range = new vscode.Range(lineNum, startIndex, lineNum, startIndex + found.length);
                locations.push(new vscode.Location(uri, range));
            }
        }
    }

    private getPassageNameAtPosition(line: string, character: number): string | null {
        passageLinkRegex.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = passageLinkRegex.exec(line)) !== null) {
            if (character >= match.index && character <= match.index + match[0].length) {
                return match[2]?.trim() || match[1]?.trim() || null;
            }
        }
        return null;
    }

    private getPassageNameInMacro(line: string, character: number): string | null {
        for (const regex of [passageMacroRegex, passageMacroTwoArgRegex]) {
            regex.lastIndex = 0;
            let match: RegExpExecArray | null;
            while ((match = regex.exec(line)) !== null) {
                if (character >= match.index && character <= match.index + match[0].length) {
                    return match[1]?.trim() || null;
                }
            }
        }
        return null;
    }
}
```

- [ ] **Step 2: Register ReferenceProvider in `extension.ts`**

Add import:
```typescript
import { SpindleReferenceProvider } from './spindle-0/references';
```

Register:
```typescript
ctx.subscriptions.push(
    vscode.languages.registerReferenceProvider(
        { language: spindle0Language.LanguageID },
        new SpindleReferenceProvider(ctx)
    )
);
```

- [ ] **Step 3: Compile and verify**

Run: `cd /media/clemens/storage/git/twine/twee3-language-tools && npx webpack --mode development`

Expected: Build succeeds.

- [ ] **Step 4: Commit**

```bash
cd /media/clemens/storage/git/twine/twee3-language-tools
git add src/spindle-0/references.ts src/extension.ts
git commit -m "feat: add ReferenceProvider for spindle-0

Find all references to passages (links, gotos, includes),
variables (interpolations, macro args, declarations), and
widgets (definitions, invocations) across the workspace."
```

---

## Task 10: RenameProvider

**Files:**
- Create: `src/spindle-0/rename.ts` (~250 lines)
- Modify: `src/extension.ts` (register provider)

Renames passages, `$variables`, and widgets across the workspace.

- [ ] **Step 1: Create `src/spindle-0/rename.ts`**

```typescript
import * as vscode from 'vscode';
import { getWorkspacePassages } from '../passage';
import { getWidgets } from './widgets';
import { SpindleReferenceProvider } from './references';

export class SpindleRenameProvider implements vscode.RenameProvider {
    private refProvider: SpindleReferenceProvider;

    constructor(private ctx: vscode.ExtensionContext) {
        this.refProvider = new SpindleReferenceProvider(ctx);
    }

    async prepareRename(
        document: vscode.TextDocument,
        position: vscode.Position,
        token: vscode.CancellationToken
    ): Promise<vscode.Range | { range: vscode.Range; placeholder: string } | null> {
        const line = document.lineAt(position.line).text;

        // Check passage header
        const passageMatch = line.match(/^::\s*(\S.*?)(?:\s*\[|\s*\{|\s*$)/);
        if (passageMatch) {
            const nameStart = line.indexOf(passageMatch[1]);
            const range = new vscode.Range(position.line, nameStart, position.line, nameStart + passageMatch[1].length);
            if (range.contains(position)) {
                return { range, placeholder: passageMatch[1].trim() };
            }
        }

        // Check $variable
        const varRange = document.getWordRangeAtPosition(position, /\$[A-Za-z_$][\w$]*/);
        if (varRange) {
            return { range: varRange, placeholder: document.getText(varRange) };
        }

        // Check widget name in {widget "name"} definition or {widgetName} invocation
        const wordRange = document.getWordRangeAtPosition(position, /[A-Za-z][\w-]*/);
        if (wordRange) {
            const word = document.getText(wordRange);
            if (getWidgets().has(word)) {
                return { range: wordRange, placeholder: word };
            }
        }

        return null;
    }

    async provideRenameEdits(
        document: vscode.TextDocument,
        position: vscode.Position,
        newName: string,
        token: vscode.CancellationToken
    ): Promise<vscode.WorkspaceEdit | null> {
        const line = document.lineAt(position.line).text;
        const edit = new vscode.WorkspaceEdit();

        // Passage rename
        const passageMatch = line.match(/^::\s*(\S.*?)(?:\s*\[|\s*\{|\s*$)/);
        if (passageMatch) {
            const oldName = passageMatch[1].trim();
            // Check for conflict
            const passages = getWorkspacePassages(this.ctx);
            if (passages.some(p => p.name === newName)) {
                throw new Error(`Passage "${newName}" already exists`);
            }
            const refs = await this.refProvider.findPassageReferences(oldName);
            for (const ref of refs) {
                edit.replace(ref.uri, ref.range, newName);
            }
            return edit;
        }

        // Variable rename
        const varRange = document.getWordRangeAtPosition(position, /\$[A-Za-z_$][\w$]*/);
        if (varRange) {
            const oldName = document.getText(varRange);
            if (!newName.startsWith('$')) newName = '$' + newName;
            const refs = await this.refProvider.findVariableReferences(oldName);
            for (const ref of refs) {
                edit.replace(ref.uri, ref.range, newName);
            }
            return edit;
        }

        // Widget rename
        const wordRange = document.getWordRangeAtPosition(position, /[A-Za-z][\w-]*/);
        if (wordRange) {
            const oldName = document.getText(wordRange);
            if (getWidgets().has(oldName)) {
                const refs = await this.refProvider.findWidgetReferences(oldName);
                for (const ref of refs) {
                    edit.replace(ref.uri, ref.range, newName);
                }
                // Also rename the string in {widget "oldName" ...}
                const widget = getWidgets().get(oldName);
                if (widget) {
                    const doc = await vscode.workspace.openTextDocument(widget.passageUri);
                    const widgetLine = doc.lineAt(widget.location.range.start.line).text;
                    const nameInQuotes = widgetLine.indexOf(`"${oldName}"`);
                    if (nameInQuotes >= 0) {
                        const qRange = new vscode.Range(
                            widget.location.range.start.line, nameInQuotes + 1,
                            widget.location.range.start.line, nameInQuotes + 1 + oldName.length
                        );
                        edit.replace(widget.passageUri, qRange, newName);
                    }
                }
                return edit;
            }
        }

        return null;
    }
}
```

- [ ] **Step 2: Register RenameProvider in `extension.ts`**

Add import:
```typescript
import { SpindleRenameProvider } from './spindle-0/rename';
```

Register:
```typescript
ctx.subscriptions.push(
    vscode.languages.registerRenameProvider(
        { language: spindle0Language.LanguageID },
        new SpindleRenameProvider(ctx)
    )
);
```

- [ ] **Step 3: Compile and verify**

Run: `cd /media/clemens/storage/git/twine/twee3-language-tools && npx webpack --mode development`

Expected: Build succeeds.

- [ ] **Step 4: Commit**

```bash
cd /media/clemens/storage/git/twine/twee3-language-tools
git add src/spindle-0/rename.ts src/extension.ts
git commit -m "feat: add RenameProvider for spindle-0

Rename passages, \$variables, and widgets across the workspace
with conflict detection and rename preview."
```

---

## Task 11: CodeLensProvider

**Files:**
- Create: `src/spindle-0/codelens.ts` (~200 lines)
- Modify: `src/extension.ts` (register provider)

Shows reference/usage counts above passages, widgets, and variable declarations.

- [ ] **Step 1: Create `src/spindle-0/codelens.ts`**

```typescript
import * as vscode from 'vscode';
import { getWorkspacePassages } from '../passage';
import { SpindleReferenceProvider } from './references';
import { getWidgets } from './widgets';
import { findStoryVariablesPassage, getDeclaredVariables } from './variables';

export class SpindleCodeLensProvider implements vscode.CodeLensProvider {
    private refProvider: SpindleReferenceProvider;

    constructor(private ctx: vscode.ExtensionContext) {
        this.refProvider = new SpindleReferenceProvider(ctx);
    }

    async provideCodeLenses(
        document: vscode.TextDocument,
        token: vscode.CancellationToken
    ): Promise<vscode.CodeLens[]> {
        if (!vscode.workspace.getConfiguration("twee3LanguageTools.spindle-0.features").get("codeLens")) {
            return [];
        }

        const lenses: vscode.CodeLens[] = [];
        const text = document.getText();
        const lines = text.split('\n');

        // Hoist StoryVariables check outside the loop (performance)
        const storyVarsPassage = findStoryVariablesPassage(this.ctx);
        const isStoryVarsFile = storyVarsPassage &&
            document.uri.fsPath === vscode.Uri.file(storyVarsPassage.origin.full).fsPath;

        for (let lineNum = 0; lineNum < lines.length; lineNum++) {
            const line = lines[lineNum];

            // Passage headers (skip StoryData)
            // NOTE: CodeLens uses lazy resolveCodeLens pattern — we create lenses
            // without commands here, and resolve them when they become visible.
            const passageMatch = line.match(/^::\s*(\S.*?)(?:\s*\[|\s*\{|\s*$)/);
            if (passageMatch) {
                const passageName = passageMatch[1].trim();
                if (passageName === 'StoryData') continue;

                const range = new vscode.Range(lineNum, 0, lineNum, line.length);
                const refs = await this.refProvider.findPassageReferences(passageName);
                const refCount = Math.max(0, refs.length - 1);

                lenses.push(new vscode.CodeLens(range, {
                    title: `${refCount} reference${refCount !== 1 ? 's' : ''}`,
                    command: 'editor.action.findReferences',
                    arguments: [document.uri, new vscode.Position(lineNum, line.indexOf(passageName))]
                }));
            }

            // Widget definitions: {widget "name" ...}
            const widgetMatch = line.match(/\{widget\s+"([^"]+)"/);
            if (widgetMatch) {
                const widgetName = widgetMatch[1];
                const range = new vscode.Range(lineNum, 0, lineNum, line.length);
                const refs = await this.refProvider.findWidgetReferences(widgetName);
                const usageCount = Math.max(0, refs.length - 1);

                lenses.push(new vscode.CodeLens(range, {
                    title: `${usageCount} usage${usageCount !== 1 ? 's' : ''}`,
                    command: 'editor.action.findReferences',
                    arguments: [document.uri, new vscode.Position(lineNum, line.indexOf(widgetName))]
                }));
            }

            // StoryVariables declarations: $varName = value
            if (isStoryVarsFile) {
                const varDeclMatch = line.match(/^\$([A-Za-z_$][\w$]*)\s*=/);
                if (varDeclMatch) {
                    const varName = `$${varDeclMatch[1]}`;
                    const range = new vscode.Range(lineNum, 0, lineNum, line.length);
                    const refs = await this.refProvider.findVariableReferences(varName);
                    const usageCount = Math.max(0, refs.length - 1);

                    lenses.push(new vscode.CodeLens(range, {
                        title: `${usageCount} usage${usageCount !== 1 ? 's' : ''}`,
                        command: 'editor.action.findReferences',
                        arguments: [document.uri, new vscode.Position(lineNum, 0)]
                    }));
                }
            }
        }

        return lenses;
    }
}
```

- [ ] **Step 2: Register CodeLensProvider in `extension.ts`**

Add import:
```typescript
import { SpindleCodeLensProvider } from './spindle-0/codelens';
```

Register:
```typescript
ctx.subscriptions.push(
    vscode.languages.registerCodeLensProvider(
        { language: spindle0Language.LanguageID },
        new SpindleCodeLensProvider(ctx)
    )
);
```

- [ ] **Step 3: Compile and verify**

Run: `cd /media/clemens/storage/git/twine/twee3-language-tools && npx webpack --mode development`

Expected: Build succeeds.

- [ ] **Step 4: Commit**

```bash
cd /media/clemens/storage/git/twine/twee3-language-tools
git add src/spindle-0/codelens.ts src/extension.ts
git commit -m "feat: add CodeLensProvider for spindle-0

Shows reference counts above passage headers, usage counts
above widget definitions, and usage counts above variable
declarations in StoryVariables."
```

---

## Task 12: InlayHintProvider

**Files:**
- Create: `src/spindle-0/inlay-hints.ts` (~200 lines)
- Modify: `src/extension.ts` (register provider)

Shows widget parameter names at invocation sites and variable type hints in StoryVariables.

- [ ] **Step 1: Create `src/spindle-0/inlay-hints.ts`**

```typescript
import * as vscode from 'vscode';
import { getWidgets } from './widgets';
import { findStoryVariablesPassage } from './variables';
import { collectCache } from './macros';

export class SpindleInlayHintsProvider implements vscode.InlayHintsProvider {
    constructor(private ctx: vscode.ExtensionContext) {}

    async provideInlayHints(
        document: vscode.TextDocument,
        range: vscode.Range,
        token: vscode.CancellationToken
    ): Promise<vscode.InlayHint[]> {
        if (!vscode.workspace.getConfiguration("twee3LanguageTools.spindle-0.features").get("inlayHints")) {
            return [];
        }

        const hints: vscode.InlayHint[] = [];

        // Widget parameter name hints
        await this.addWidgetParamHints(document, range, hints);

        // Variable type hints in StoryVariables
        this.addVariableTypeHints(document, range, hints);

        return hints;
    }

    private async addWidgetParamHints(
        document: vscode.TextDocument,
        range: vscode.Range,
        hints: vscode.InlayHint[]
    ): Promise<void> {
        const widgets = getWidgets();
        if (widgets.size === 0) return;

        const collected = await collectCache.get(document);
        if (!collected) return;

        for (const macro of collected.macros) {
            if (!macro.open) continue;
            if (!range.contains(macro.range.start)) continue;

            const widget = widgets.get(macro.name);
            if (!widget || widget.parameters.length === 0) continue;

            // Extract arguments from the macro line
            const line = document.lineAt(macro.range.start.line).text;
            const macroText = line.substring(macro.range.start.character, macro.range.end.character);

            // Find argument positions after macro name
            const nameEnd = macroText.indexOf(macro.name) + macro.name.length;
            const argsText = macroText.substring(nameEnd).replace(/^\s+/, '').replace(/\}$/, '');
            if (!argsText) continue;

            // Split by comma (simple approach for positional args)
            const args = argsText.split(',').map(a => a.trim());
            const macroStartChar = macro.range.start.character;

            for (let i = 0; i < Math.min(args.length, widget.parameters.length); i++) {
                // Find the position of each argument in the line
                let argOffset = macroStartChar + nameEnd;
                for (let j = 0; j <= i; j++) {
                    const idx = line.indexOf(args[j], argOffset);
                    if (j === i && idx >= 0) {
                        argOffset = idx;
                        break;
                    }
                    argOffset = idx + args[j].length + 1; // +1 for comma
                }

                const hint = new vscode.InlayHint(
                    new vscode.Position(macro.range.start.line, argOffset),
                    `@${widget.parameters[i]}:`,
                    vscode.InlayHintKind.Parameter
                );
                hint.paddingRight = true;
                hints.push(hint);
            }
        }
    }

    private addVariableTypeHints(
        document: vscode.TextDocument,
        range: vscode.Range,
        hints: vscode.InlayHint[]
    ): void {
        const storyVarsPassage = findStoryVariablesPassage(this.ctx);
        if (!storyVarsPassage) return;
        if (document.uri.fsPath !== vscode.Uri.file(storyVarsPassage.origin.full).fsPath) return;

        for (let lineNum = range.start.line; lineNum <= range.end.line; lineNum++) {
            const line = document.lineAt(lineNum).text;
            const declMatch = line.match(/^\$([A-Za-z_$][\w$]*)\s*=\s*(.+)$/);
            if (!declMatch) continue;

            const varName = declMatch[1];
            const valueStr = declMatch[2].trim();
            const inferredType = this.inferType(valueStr);
            if (!inferredType) continue;

            const hint = new vscode.InlayHint(
                new vscode.Position(lineNum, line.indexOf('=') - 1),
                `: ${inferredType}`,
                vscode.InlayHintKind.Type
            );
            hint.paddingLeft = true;
            hints.push(hint);
        }
    }

    private inferType(value: string): string | null {
        if (/^\d+(\.\d+)?$/.test(value)) return 'number';
        if (/^"[^"]*"$/.test(value) || /^'[^']*'$/.test(value)) return 'string';
        if (/^\[/.test(value)) return 'array';
        if (/^\{/.test(value)) return 'object';
        if (value === 'true' || value === 'false') return 'boolean';
        if (value === 'null') return 'null';
        if (value === 'undefined') return 'undefined';
        return null;
    }
}
```

- [ ] **Step 2: Register InlayHintsProvider in `extension.ts`**

Add import:
```typescript
import { SpindleInlayHintsProvider } from './spindle-0/inlay-hints';
```

Register:
```typescript
ctx.subscriptions.push(
    vscode.languages.registerInlayHintsProvider(
        { language: spindle0Language.LanguageID },
        new SpindleInlayHintsProvider(ctx)
    )
);
```

- [ ] **Step 3: Compile and verify**

Run: `cd /media/clemens/storage/git/twine/twee3-language-tools && npx webpack --mode development`

Expected: Build succeeds.

- [ ] **Step 4: Commit**

```bash
cd /media/clemens/storage/git/twine/twee3-language-tools
git add src/spindle-0/inlay-hints.ts src/extension.ts
git commit -m "feat: add InlayHintProvider for spindle-0

Shows widget @parameter names at invocation sites and inferred
type hints for variable declarations in StoryVariables."
```

---

## Task 13: Passage Reference Validation (Broken Links)

**Files:**
- Modify: `src/spindle-0/macros.ts` (add to `diagnostics()` function)

Adds warnings for links to non-existent passages.

- [ ] **Step 1: Read the `diagnostics()` function in `macros.ts`**

Read `src/spindle-0/macros.ts` and locate the `diagnostics()` function (starts around line 420). Understand where to add the new passage validation check — it should go after the existing macro validation loop.

- [ ] **Step 2: Add passage reference validation**

At the end of the `diagnostics()` function, before the `return d;` statement (NOTE: the local array is named `d`, not `diagnostics`), add:

```typescript
// Passage reference validation
if (vscode.workspace.getConfiguration("twee3LanguageTools.spindle-0.warning").get("brokenPassageLink")) {
    const passages = getWorkspacePassages(ctx);
    const passageNames = new Set(passages.map(p => p.name));
    const text = document.getText();

    // Check [[passage]] links
    const passageLinkRegex = /\[\[(?:([^\]|<>]*?)(?:\||->))?([^\]|<>]*?)(?:<-[^\]]*?)?\]\]/g;
    let linkMatch: RegExpExecArray | null;
    while ((linkMatch = passageLinkRegex.exec(text)) !== null) {
        const targetName = (linkMatch[2] || linkMatch[1])?.trim();
        if (targetName && !passageNames.has(targetName)) {
            const startPos = document.positionAt(linkMatch.index + linkMatch[0].indexOf(targetName));
            const endPos = document.positionAt(linkMatch.index + linkMatch[0].indexOf(targetName) + targetName.length);
            d.push({
                severity: vscode.DiagnosticSeverity.Warning,
                range: new vscode.Range(startPos, endPos),
                message: `Passage "${targetName}" not found in workspace.`,
                source: "spindle-0",
                code: 300
            });
        }
    }

    // Check {goto "passage"} and {include "passage"}
    const gotoRegex = /\{(?:goto|include)\s+"([^"]+)"\s*\}/gi;
    let gotoMatch: RegExpExecArray | null;
    while ((gotoMatch = gotoRegex.exec(text)) !== null) {
        const targetName = gotoMatch[1]?.trim();
        if (targetName && !passageNames.has(targetName)) {
            const nameStart = gotoMatch.index + gotoMatch[0].indexOf(`"${targetName}"`) + 1;
            const startPos = document.positionAt(nameStart);
            const endPos = document.positionAt(nameStart + targetName.length);
            d.push({
                severity: vscode.DiagnosticSeverity.Warning,
                range: new vscode.Range(startPos, endPos),
                message: `Passage "${targetName}" not found in workspace.`,
                source: "spindle-0",
                code: 300
            });
        }
    }

    // Check {link "text" "passage"} and {button "text" "passage"}
    const twoArgRegex = /\{(?:link|button)\s+"[^"]*"\s+"([^"]+)"\s*\}/gi;
    let twoArgMatch: RegExpExecArray | null;
    while ((twoArgMatch = twoArgRegex.exec(text)) !== null) {
        const targetName = twoArgMatch[1]?.trim();
        if (targetName && !passageNames.has(targetName)) {
            const nameStart = twoArgMatch.index + twoArgMatch[0].lastIndexOf(`"${targetName}"`) + 1;
            const startPos = document.positionAt(nameStart);
            const endPos = document.positionAt(nameStart + targetName.length);
            d.push({
                severity: vscode.DiagnosticSeverity.Warning,
                range: new vscode.Range(startPos, endPos),
                message: `Passage "${targetName}" not found in workspace.`,
                source: "spindle-0",
                code: 300
            });
        }
    }
}
```

- [ ] **Step 3: Compile and verify**

Run: `cd /media/clemens/storage/git/twine/twee3-language-tools && npx webpack --mode development`

Expected: Build succeeds. In Extension Host, links to non-existent passages show warnings.

- [ ] **Step 4: Commit**

```bash
cd /media/clemens/storage/git/twine/twee3-language-tools
git add src/spindle-0/macros.ts
git commit -m "feat: add passage reference validation for spindle-0

Warns on broken [[links]], {goto}, {include}, {link}, {button}
references to non-existent passages. Diagnostic code 300."
```

---

## Task 14: Widget Argument Count Validation

**Files:**
- Modify: `src/spindle-0/macros.ts` (add to `diagnostics()` function)

Warns when widget invocations have the wrong number of arguments.

- [ ] **Step 1: Add widget argument validation to `diagnostics()`**

In the `diagnostics()` function, after the passage reference validation block added in Task 13 (and AFTER the existing `collected.macros.forEach(...)` loop, at the function level), add. **NOTE:** The local array is `d`, not `diagnostics`. This code must be at the function level, not inside the existing `forEach` callback:

```typescript
// Widget argument count validation
if (vscode.workspace.getConfiguration("twee3LanguageTools.spindle-0.warning").get("widgetArgumentCount")) {
    const widgets = getWidgets(); // imported at top of file
    const collectedMacros = (await collectCache.get(document))?.macros || [];

    for (const el of collectedMacros) {
        if (!el.open) continue;
        const widget = widgets.get(el.name);
        if (!widget || widget.parameters.length === 0) continue;

        // Count arguments in the macro
        const macroLine = document.lineAt(el.range.start.line).text;
        const macroText = macroLine.substring(el.range.start.character, el.range.end.character);
        const nameEnd = macroText.indexOf(el.name) + el.name.length;
        const argsText = macroText.substring(nameEnd).replace(/^\s+/, '').replace(/\}$/, '').trim();

        if (!argsText) {
            if (widget.parameters.length > 0) {
                d.push({
                    severity: vscode.DiagnosticSeverity.Warning,
                    range: el.range,
                    message: `Widget "${el.name}" expects ${widget.parameters.length} argument(s), got 0.`,
                    source: "spindle-0",
                    code: 301
                });
            }
            continue;
        }

        // Simple comma-separated argument counting
        const argCount = argsText.split(',').length;
        if (argCount !== widget.parameters.length) {
            d.push({
                severity: vscode.DiagnosticSeverity.Warning,
                range: el.range,
                message: `Widget "${el.name}" expects ${widget.parameters.length} argument(s), got ${argCount}.`,
                source: "spindle-0",
                code: 301
            });
        }
    }
}
```

- [ ] **Step 2: Add import for `getWidgets` at top of `macros.ts`**

Add to the imports at the top of `src/spindle-0/macros.ts`:
```typescript
import { getWidgets } from './widgets';
```

Then use it directly instead of dynamic import:
```typescript
const widgets = getWidgets();
```

- [ ] **Step 3: Compile and verify**

Run: `cd /media/clemens/storage/git/twine/twee3-language-tools && npx webpack --mode development`

Expected: Build succeeds.

- [ ] **Step 4: Commit**

```bash
cd /media/clemens/storage/git/twine/twee3-language-tools
git add src/spindle-0/macros.ts
git commit -m "feat: add widget argument count validation for spindle-0

Warns when widget invocations have wrong number of arguments
compared to the widget's @param declarations. Diagnostic code 301."
```

---

## Task 15: Final Integration Verification

**Files:**
- All files from Tasks 1-14

- [ ] **Step 1: Full build**

Run: `cd /media/clemens/storage/git/twine/twee3-language-tools && npm run vscode:prepublish`

Expected: Full production build succeeds with no errors.

- [ ] **Step 2: Verify all imports and registrations in `extension.ts`**

Read `src/extension.ts` and verify all 7 new providers + WidgetRegistry are properly imported and registered:
1. CompletionProvider
2. DocumentLinkProvider
3. SemanticTokensProvider (language-specific)
4. SignatureHelpProvider
5. ReferenceProvider
6. RenameProvider
7. CodeLensProvider
8. InlayHintsProvider
9. WidgetRegistry initialization

- [ ] **Step 3: Verify `package.json` settings**

Read `package.json` and verify all 5 new settings are present with correct types and defaults.

- [ ] **Step 4: Manual smoke test**

Launch Extension Host (F5) and test with a sample Spindle story file:
1. Verify `{` triggers macro autocomplete
2. Verify `$` triggers variable autocomplete
3. Verify `[[` triggers passage autocomplete
4. Verify `[[passage]]` links are clickable
5. Verify `$`, `_`, `@` variables have distinct colors
6. Verify passage/widget reference counts appear above headers
7. Verify broken passage links show warnings
8. Verify rename works on passages and variables

- [ ] **Step 5: Final commit**

```bash
cd /media/clemens/storage/git/twine/twee3-language-tools
git add -A
git commit -m "feat: spindle-0 full IDE experience - final integration

Complete implementation: CompletionProvider, DocumentLinkProvider,
SignatureHelpProvider, ReferenceProvider, RenameProvider,
CodeLensProvider, InlayHintProvider, enhanced semantic tokens,
WidgetRegistry, passage validation, widget validation."
```
