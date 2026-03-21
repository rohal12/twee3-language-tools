import * as vscode from 'vscode';
import { getWidgets, WidgetDefinition } from './widgets';
import { findStoryVariablesPassage } from './variables';
import { collectCache } from './macros';

type CollectedMacros = Awaited<ReturnType<typeof collectCache.get>>;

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
        await this.addWidgetParamHints(document, range, hints);
        this.addVariableTypeHints(document, range, hints);
        return hints;
    }

    private async addWidgetParamHints(
        document: vscode.TextDocument,
        range: vscode.Range,
        hints: vscode.InlayHint[]
    ): Promise<void> {
        const widgets: Map<string, WidgetDefinition> = getWidgets();
        if (widgets.size === 0) return;

        const collected: CollectedMacros = await collectCache.get(document);
        if (!collected) return;

        for (const macroItem of collected.macros) {
            if (!macroItem.open) continue;
            if (!range.contains(macroItem.range.start)) continue;

            const widget: WidgetDefinition | undefined = widgets.get(macroItem.name);
            if (!widget || widget.parameters.length === 0) continue;

            const line: string = document.lineAt(macroItem.range.start.line).text;
            const macroText: string = line.substring(macroItem.range.start.character, macroItem.range.end.character);
            const nameEnd: number = macroText.indexOf(macroItem.name) + macroItem.name.length;
            const argsText: string = macroText.substring(nameEnd).replace(/^\s+/, '').replace(/\}$/, '');
            if (!argsText) continue;

            const args: string[] = argsText.split(',').map((a: string) => a.trim());
            const macroStartChar: number = macroItem.range.start.character;

            for (let i = 0; i < Math.min(args.length, widget.parameters.length); i++) {
                const idx: number = line.indexOf(args[i], macroStartChar + nameEnd);
                if (idx >= 0) {
                    const hint = new vscode.InlayHint(
                        new vscode.Position(macroItem.range.start.line, idx),
                        `@${widget.parameters[i]}:`,
                        vscode.InlayHintKind.Parameter
                    );
                    hint.paddingRight = true;
                    hints.push(hint);
                }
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

        for (let lineNum = range.start.line; lineNum <= Math.min(range.end.line, document.lineCount - 1); lineNum++) {
            const line: string = document.lineAt(lineNum).text;
            const declMatch: RegExpMatchArray | null = line.match(/^\$([A-Za-z_$][\w$]*)\s*=\s*(.+)$/);
            if (!declMatch) continue;

            const valueStr: string = declMatch[2].trim();
            const inferredType: string | null = this.inferType(valueStr);
            if (!inferredType) continue;

            const eqIdx: number = line.indexOf('=');
            const hint = new vscode.InlayHint(
                new vscode.Position(lineNum, eqIdx - 1),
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
