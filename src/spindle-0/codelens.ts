import * as vscode from 'vscode';
import { findPassageReferences, findVariableReferences, findWidgetReferences } from './references';
import { findStoryVariablesPassage } from './variables';

export class SpindleCodeLensProvider implements vscode.CodeLensProvider {
    constructor(private ctx: vscode.ExtensionContext) {}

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

        const storyVarsPassage = findStoryVariablesPassage(this.ctx);
        const isStoryVarsFile = storyVarsPassage &&
            document.uri.fsPath === vscode.Uri.file(storyVarsPassage.origin.full).fsPath;

        for (let lineNum = 0; lineNum < lines.length; lineNum++) {
            const line = lines[lineNum];

            // Passage headers (skip StoryData)
            const passageMatch = line.match(/^::\s*(\S.*?)(?:\s*\[|\s*\{|\s*$)/);
            if (passageMatch) {
                const passageName = passageMatch[1].trim();
                if (passageName === 'StoryData') continue;

                const range = new vscode.Range(lineNum, 0, lineNum, line.length);
                const refs = await findPassageReferences(passageName, this.ctx, true);
                const refCount = Math.max(0, refs.length - 1);

                lenses.push(new vscode.CodeLens(range, {
                    title: `${refCount} reference${refCount !== 1 ? 's' : ''}`,
                    command: 'editor.action.findReferences',
                    arguments: [document.uri, new vscode.Position(lineNum, line.indexOf(passageName))]
                }));
                continue;
            }

            // Widget definitions
            const widgetMatch = line.match(/\{widget\s+"([^"]+)"/);
            if (widgetMatch) {
                const widgetName = widgetMatch[1];
                const range = new vscode.Range(lineNum, 0, lineNum, line.length);
                const refs = await findWidgetReferences(widgetName, true);
                const usageCount = Math.max(0, refs.length - 1);

                lenses.push(new vscode.CodeLens(range, {
                    title: `${usageCount} usage${usageCount !== 1 ? 's' : ''}`,
                    command: 'editor.action.findReferences',
                    arguments: [document.uri, new vscode.Position(lineNum, line.indexOf(widgetName))]
                }));
            }

            // StoryVariables declarations
            if (isStoryVarsFile) {
                const varDeclMatch = line.match(/^\$([A-Za-z_$][\w$]*)\s*=/);
                if (varDeclMatch) {
                    const varName = varDeclMatch[1];
                    const range = new vscode.Range(lineNum, 0, lineNum, line.length);
                    const refs = await findVariableReferences(varName, true);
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
