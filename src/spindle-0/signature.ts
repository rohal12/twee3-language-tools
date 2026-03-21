import * as vscode from 'vscode';
import { getConfiguration } from './configuration';
import { getWidgets } from './widgets';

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

        // Find the enclosing macro
        const macroMatch = textBefore.match(/\{(?:[#.][a-zA-Z][\w-]*\s*)*([A-Za-z][\w-]*)\s+[^}]*$/);
        if (!macroMatch) return null;

        const macroName = macroMatch[1];
        const config = await getConfiguration();
        const def = config.macros[macroName];

        if (def && def.parameters && !def.parameters.isEmpty()) {
            const sig = new vscode.SignatureInformation(
                `{${macroName} ...}`,
                def.description || ''
            );
            const help = new vscode.SignatureHelp();
            help.signatures = [sig];
            help.activeSignature = 0;
            help.activeParameter = 0;
            return help;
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
}
