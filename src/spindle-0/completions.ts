import * as vscode from 'vscode';
import { collectCache } from './macros';
import { getDeclaredVariables } from './variables';
import { getConfiguration } from './configuration';
import { getWidgets } from './widgets';
import { getWorkspacePassages } from '../passage';

/**
 * CompletionItemProvider for Spindle-0 (.twee files with twee3-spindle-0 language).
 *
 * Trigger characters: `{`, `$`, `_`, `@`, `[`, `.`
 *
 * Contexts handled:
 *  - `{/`        → closing macro suggestions (unpaired container macros above cursor)
 *  - `{` / `{x` → macro name and widget name suggestions
 *  - `$var.`     → dot-path field suggestions from StoryVariables
 *  - `$`         → story variable suggestions from StoryVariables
 *  - `_`         → temporary variable suggestions (scanned from document)
 *  - `@`         → local/parameter variable suggestions from enclosing {for}/{widget}
 *  - `[[`        → passage name suggestions
 *  - Inside specific macro string arguments → passage name suggestions
 */
export class SpindleCompletionProvider implements vscode.CompletionItemProvider {
    constructor(private ctx: vscode.ExtensionContext) {}

    async provideCompletionItems(
        document: vscode.TextDocument,
        position: vscode.Position,
        token: vscode.CancellationToken,
        _context: vscode.CompletionContext
    ): Promise<vscode.CompletionItem[] | vscode.CompletionList | null> {
        if (!vscode.workspace.getConfiguration("twee3LanguageTools.spindle-0.features").get("completions")) {
            return null;
        }

        if (token.isCancellationRequested) return null;

        // Get text from start of line up to cursor
        const lineText = document.getText(new vscode.Range(position.line, 0, position.line, position.character));

        // --- Context: closing macro `{/` ---
        if (/\{\/[A-Za-z\w-]*$/.test(lineText)) {
            return this.provideClosingMacroCompletions(document, position, lineText);
        }

        // --- Context: dot-path field `$var.` ---
        const dotPathMatch = /\$([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)?$/.exec(lineText);
        if (dotPathMatch) {
            return this.provideDotPathCompletions(dotPathMatch[1]);
        }

        // --- Context: story variable `$` (but not dot-access) ---
        if (/\$[A-Za-z_$]?[\w$]*$/.test(lineText) && !/\$[A-Za-z_$][\w$]*\./.test(lineText)) {
            return this.provideStoryVariableCompletions();
        }

        // --- Context: temporary variable `_` ---
        if (/_[A-Za-z_$]?[\w$]*$/.test(lineText)) {
            return this.provideTempVariableCompletions(document);
        }

        // --- Context: local/param variable `@` ---
        if (/@[A-Za-z_$]?[\w$]*$/.test(lineText)) {
            return this.provideLocalVariableCompletions(document, position);
        }

        // --- Context: passage link `[[` ---
        if (/\[\[[^\]]*$/.test(lineText)) {
            return this.providePassageNameCompletions();
        }

        // --- Context: passage-accepting macro string arg ---
        if (this.isInPassageMacroArg(lineText)) {
            return this.providePassageNameCompletions();
        }

        // --- Context: macro invocation `{` or `{partial` ---
        // Match `{` followed by optional macro name chars (but not `{/`)
        if (/(?:^|[^\\])\{[A-Za-z\w-]*$/.test(lineText)) {
            return this.provideMacroCompletions(document, position, lineText);
        }

        return null;
    }

    // -------------------------------------------------------------------------
    // Closing macro completions: suggest unpaired open container macros above cursor
    // -------------------------------------------------------------------------
    private async provideClosingMacroCompletions(
        document: vscode.TextDocument,
        position: vscode.Position,
        lineText: string
    ): Promise<vscode.CompletionItem[] | null> {
        const collected = await collectCache.get(document);

        // Walk macros to find container macros that are open at cursor position.
        // A macro is considered "open" at cursor if:
        //   - it is an opening macro (macro.open === true)
        //   - its paired close is after the cursor, OR it is unpaired (macro.id === macro.pair)
        const openStack: string[] = [];
        for (const macro of collected.macros) {
            if (macro.range.start.isAfter(position)) break;
            if (!macro.open) continue;

            if (macro.id === macro.pair) {
                // Unpaired open macro — it's still open
                openStack.push(macro.name);
            } else {
                // Paired: the close tag exists — is it after the cursor?
                const pairMacro = collected.macros[macro.pair];
                if (pairMacro && pairMacro.range.start.isAfter(position)) {
                    openStack.push(macro.name);
                }
            }
        }

        if (openStack.length === 0) return null;

        // Most-recently-opened first, deduplicated
        const seen = new Set<string>();
        const suggestions: string[] = [];
        for (let i = openStack.length - 1; i >= 0; i--) {
            const name = openStack[i];
            if (!seen.has(name)) {
                seen.add(name);
                suggestions.push(name);
            }
        }

        // Replace range: from `{/` to cursor
        const closingStart = lineText.lastIndexOf('{/');
        const replaceStart = new vscode.Position(position.line, closingStart);
        const replaceRange = new vscode.Range(replaceStart, position);

        return suggestions.map(name => {
            const item = new vscode.CompletionItem(`{/${name}}`, vscode.CompletionItemKind.Keyword);
            item.insertText = new vscode.SnippetString(`{/${name}}`);
            item.range = replaceRange;
            item.detail = `Close {${name}}`;
            item.sortText = '0' + name; // Sort to top
            return item;
        });
    }

    // -------------------------------------------------------------------------
    // Macro name completions: config macros + widgets
    // -------------------------------------------------------------------------
    private async provideMacroCompletions(
        document: vscode.TextDocument,
        position: vscode.Position,
        lineText: string
    ): Promise<vscode.CompletionItem[]> {
        const config = await getConfiguration();
        const widgets = getWidgets();
        const items: vscode.CompletionItem[] = [];

        // Compute replacement range: from `{` to cursor
        const braceIdx = lineText.lastIndexOf('{');
        const replaceStart = new vscode.Position(position.line, braceIdx);
        const replaceRange = new vscode.Range(replaceStart, position);

        // Macro completions from config
        for (const [name, def] of Object.entries(config.macros)) {
            const isContainer = !!def.container;
            const kind = isContainer ? vscode.CompletionItemKind.Snippet : vscode.CompletionItemKind.Function;
            const item = new vscode.CompletionItem(name, kind);
            item.range = replaceRange;

            if (isContainer) {
                // Auto-insert closing tag as snippet: {name args}{body}{/name}
                item.insertText = new vscode.SnippetString(`{${name} $1}{$2}{/${name}}`);
                item.detail = `(container macro) ${name}`;
            } else {
                item.insertText = new vscode.SnippetString(`{${name}$1}`);
                item.detail = `(macro) ${name}`;
            }

            if (def.description) {
                item.documentation = def.description instanceof vscode.MarkdownString
                    ? def.description
                    : new vscode.MarkdownString(def.description as string);
            }

            items.push(item);
        }

        // Widget completions (widgets not already defined in config macros)
        for (const [name, widgetDef] of widgets) {
            if (name in config.macros) continue;

            const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Method);
            item.range = replaceRange;

            const params = widgetDef.parameters;
            if (params.length > 0) {
                const paramSnippets = params.map((p, i) => `@${p} \${${i + 2}:value}`).join(' ');
                item.insertText = new vscode.SnippetString(`{${name} ${paramSnippets}$1}`);
            } else {
                item.insertText = new vscode.SnippetString(`{${name}$1}`);
            }

            item.detail = `(widget) ${name} — defined in "${widgetDef.passage}"`;
            const sig = params.length > 0 ? params.map(p => `@${p}`).join(', ') : 'no parameters';
            item.documentation = new vscode.MarkdownString(
                `**Widget** \`${name}\`\n\nParameters: ${sig}\n\nDefined in passage: \`${widgetDef.passage}\``
            );
            items.push(item);
        }

        return items;
    }

    // -------------------------------------------------------------------------
    // Dot-path field completions: `$var.field`
    // -------------------------------------------------------------------------
    private async provideDotPathCompletions(varName: string): Promise<vscode.CompletionItem[] | null> {
        const declaredVars = await getDeclaredVariables(this.ctx);
        if (!declaredVars) return null;

        const decl = declaredVars.get(varName);
        if (!decl || !decl.fields || decl.fields.length === 0) return null;

        return decl.fields.map(field => {
            const item = new vscode.CompletionItem(field, vscode.CompletionItemKind.Field);
            item.detail = `field of $${varName}`;
            item.insertText = field;
            return item;
        });
    }

    // -------------------------------------------------------------------------
    // Story variable completions: `$varName`
    // -------------------------------------------------------------------------
    private async provideStoryVariableCompletions(): Promise<vscode.CompletionItem[] | null> {
        const declaredVars = await getDeclaredVariables(this.ctx);
        if (!declaredVars) return null;

        const items: vscode.CompletionItem[] = [];
        for (const [name, decl] of declaredVars) {
            const item = new vscode.CompletionItem(`$${name}`, vscode.CompletionItemKind.Variable);
            item.insertText = name; // `$` trigger char already typed
            item.detail = `story variable`;
            if (decl.fields && decl.fields.length > 0) {
                item.documentation = new vscode.MarkdownString(
                    `**Story variable** \`$${name}\`\n\nFields: ${decl.fields.map(f => `\`${f}\``).join(', ')}`
                );
            }
            items.push(item);
        }
        return items.length > 0 ? items : null;
    }

    // -------------------------------------------------------------------------
    // Temporary variable completions: `_varName` scanned from document
    // -------------------------------------------------------------------------
    private provideTempVariableCompletions(document: vscode.TextDocument): vscode.CompletionItem[] | null {
        const text = document.getText();
        const tempVarRegex = /_([A-Za-z_$][\w$]*)/g;
        const names = new Set<string>();
        let m: RegExpExecArray | null;
        while ((m = tempVarRegex.exec(text)) !== null) {
            names.add(m[1]);
        }
        if (names.size === 0) return null;

        return Array.from(names).map(name => {
            const item = new vscode.CompletionItem(`_${name}`, vscode.CompletionItemKind.Variable);
            item.insertText = name; // `_` trigger already typed
            item.detail = `temporary variable`;
            return item;
        });
    }

    // -------------------------------------------------------------------------
    // Local/parameter variable completions: `@param` from enclosing {for}/{widget}
    // -------------------------------------------------------------------------
    private async provideLocalVariableCompletions(
        document: vscode.TextDocument,
        position: vscode.Position
    ): Promise<vscode.CompletionItem[] | null> {
        const collected = await collectCache.get(document);
        const names = new Set<string>();

        // Find all open container macros that enclose the cursor position
        for (const macro of collected.macros) {
            if (!macro.open || macro.id === macro.pair) continue;
            const pairMacro = collected.macros[macro.pair];
            if (!pairMacro) continue;

            const enclosingRange = new vscode.Range(macro.range.start, pairMacro.range.end);
            if (!enclosingRange.contains(position)) continue;

            const macroName = macro.name.toLowerCase();

            // {for _item in $list} — extract the local iteration variable
            if (macroName === 'for') {
                const macroText = document.getText(macro.range);
                const forVarMatch = /\{for\s+(_[A-Za-z_$][\w$]*)/i.exec(macroText);
                if (forVarMatch) {
                    // Strip leading `_` since `@` is the trigger context here
                    // Actually for-loop vars are `_`, not `@` — skip for `@` context
                }
            }

            // {widget "name" @param1 @param2} — extract parameter names
            if (macroName === 'widget') {
                const macroText = document.getText(macro.range);
                const paramRegex = /@([A-Za-z_$][\w$]*)/g;
                let pm: RegExpExecArray | null;
                while ((pm = paramRegex.exec(macroText)) !== null) {
                    names.add(pm[1]);
                }
            }
        }

        // Also scan the whole document for @param references (e.g. already-typed references)
        const text = document.getText();
        const atVarRegex = /@([A-Za-z_$][\w$]*)/g;
        let m: RegExpExecArray | null;
        while ((m = atVarRegex.exec(text)) !== null) {
            names.add(m[1]);
        }

        if (names.size === 0) return null;

        return Array.from(names).map(name => {
            const item = new vscode.CompletionItem(`@${name}`, vscode.CompletionItemKind.Variable);
            item.insertText = name; // `@` trigger already typed
            item.detail = `local/parameter variable`;
            return item;
        });
    }

    // -------------------------------------------------------------------------
    // Passage name completions
    // -------------------------------------------------------------------------
    private providePassageNameCompletions(): vscode.CompletionItem[] | null {
        const passages = getWorkspacePassages(this.ctx);
        if (passages.length === 0) return null;

        return passages.map(passage => {
            const item = new vscode.CompletionItem(passage.name, vscode.CompletionItemKind.Reference);
            item.detail = passage.origin.path;
            if (passage.tags && passage.tags.length > 0) {
                item.documentation = new vscode.MarkdownString(`Tags: ${passage.tags.join(', ')}`);
            }
            return item;
        });
    }

    // -------------------------------------------------------------------------
    // Detect if cursor is inside a passage-accepting macro argument
    // e.g. {goto "..."}, {link "passage" "label"}, {button "passage" "label"}, {include "..."}
    // -------------------------------------------------------------------------
    private isInPassageMacroArg(lineText: string): boolean {
        const passageMacros = ['goto', 'link', 'button', 'include'];
        for (const macroName of passageMacros) {
            // Match: {macroName "...unclosed  (cursor is inside the string)
            const pattern = new RegExp(`\\{${macroName}\\s+"[^"]*$`, 'i');
            if (pattern.test(lineText)) {
                return true;
            }
        }
        return false;
    }
}
