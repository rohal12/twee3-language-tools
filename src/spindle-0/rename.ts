import * as vscode from 'vscode';
import { getWorkspacePassages } from '../passage';
import { getWidgets } from './widgets';
import {
    findPassageReferences,
    findVariableReferences,
    findWidgetReferences,
} from './references';

// Regexes matching those in references.ts
const passageHeaderRegex = /^::\s*(\S.*?)(?:\s*\[|\s*\{|\s*$)/;
const widgetDefRegex = /\{widget\s+"([^"]+)"/gi;

// ---- Helpers ----------------------------------------------------------------

/** Determine what symbol is at the cursor and return its kind + name + range. */
function resolveSymbolAtCursor(
    document: vscode.TextDocument,
    position: vscode.Position,
    ctx: vscode.ExtensionContext
): { kind: 'passage' | 'variable' | 'widget'; name: string; range: vscode.Range } | null {
    const line = document.lineAt(position.line).text;

    // --- Passage header: :: PassageName [tags] {meta} ---
    if (line.trimStart().startsWith('::')) {
        const headerMatch = passageHeaderRegex.exec(line);
        if (headerMatch) {
            const passageName = headerMatch[1].trim();
            const nameStart = line.indexOf(passageName);
            const nameEnd = nameStart + passageName.length;
            if (position.character >= nameStart && position.character <= nameEnd) {
                const range = new vscode.Range(position.line, nameStart, position.line, nameEnd);
                return { kind: 'passage', name: passageName, range };
            }
        }
    }

    // --- $variable ---
    const varWordRange = document.getWordRangeAtPosition(position, /\$[A-Za-z_$][\w$]*/);
    if (varWordRange) {
        const word = document.getText(varWordRange); // includes leading $
        const varName = word.startsWith('$') ? word.slice(1) : word;
        return { kind: 'variable', name: varName, range: varWordRange };
    }

    // --- Widget definition: {widget "name" ...} — cursor on the name string ---
    {
        const re = new RegExp(widgetDefRegex.source, 'gi');
        let match: RegExpExecArray | null;
        while ((match = re.exec(line)) !== null) {
            const nameInQuotes = match[1];
            // The name starts after '{widget "' — find it precisely
            const nameStart = match.index + match[0].indexOf(nameInQuotes);
            const nameEnd = nameStart + nameInQuotes.length;
            if (position.character >= nameStart && position.character <= nameEnd) {
                const range = new vscode.Range(position.line, nameStart, position.line, nameEnd);
                return { kind: 'widget', name: nameInQuotes, range };
            }
        }
    }

    // --- Widget invocation: {widgetName ...} ---
    {
        const widgets = getWidgets();
        const wordRange = document.getWordRangeAtPosition(position, /[A-Za-z_$][\w$]*/);
        if (wordRange) {
            const word = document.getText(wordRange);
            if (widgets.has(word)) {
                return { kind: 'widget', name: word, range: wordRange };
            }
        }
    }

    // --- Passage reference in link/goto/include (cursor on passage name) ---
    {
        const passages = getWorkspacePassages(ctx);
        const refRange = document.getWordRangeAtPosition(position, /[^\]|<>\[\{\}"]+/);
        if (refRange) {
            const word = document.getText(refRange).trim();
            if (word && passages.find(p => p.name === word)) {
                return { kind: 'passage', name: word, range: refRange };
            }
        }
    }

    return null;
}

// ---- RenameProvider ---------------------------------------------------------

export class SpindleRenameProvider implements vscode.RenameProvider {
    constructor(private ctx: vscode.ExtensionContext) {}

    prepareRename(
        document: vscode.TextDocument,
        position: vscode.Position,
        token: vscode.CancellationToken
    ): vscode.ProviderResult<vscode.Range | { range: vscode.Range; placeholder: string }> {
        const symbol = resolveSymbolAtCursor(document, position, this.ctx);
        if (!symbol) {
            return Promise.reject(new Error('No renameable symbol at cursor.'));
        }
        return { range: symbol.range, placeholder: symbol.name };
    }

    async provideRenameEdits(
        document: vscode.TextDocument,
        position: vscode.Position,
        newName: string,
        token: vscode.CancellationToken
    ): Promise<vscode.WorkspaceEdit> {
        const symbol = resolveSymbolAtCursor(document, position, this.ctx);
        if (!symbol) {
            throw new Error('No renameable symbol at cursor.');
        }

        const { kind, name: oldName } = symbol;
        const edit = new vscode.WorkspaceEdit();

        switch (kind) {
            case 'passage':
                await this.renamePassage(oldName, newName, edit);
                break;
            case 'variable':
                await this.renameVariable(oldName, newName, edit);
                break;
            case 'widget':
                await this.renameWidget(oldName, newName, edit);
                break;
        }

        return edit;
    }

    // ---- Passage rename --------------------------------------------------------

    private async renamePassage(oldName: string, newName: string, edit: vscode.WorkspaceEdit): Promise<void> {
        const passages = getWorkspacePassages(this.ctx);

        // Conflict check
        if (passages.find(p => p.name === newName)) {
            throw new Error(`A passage named "${newName}" already exists.`);
        }

        // Rename the header (definition) + all references
        const locations = await findPassageReferences(oldName, this.ctx, /*includeDeclaration=*/true);
        for (const loc of locations) {
            edit.replace(loc.uri, loc.range, newName);
        }
    }

    // ---- Variable rename -------------------------------------------------------

    private async renameVariable(oldName: string, newName: string, edit: vscode.WorkspaceEdit): Promise<void> {
        // Validate new name
        if (!newName.startsWith('$')) {
            throw new Error('Variable name must start with "$".');
        }
        const bareNew = newName.startsWith('$') ? newName.slice(1) : newName;
        if (!/^[A-Za-z_$][\w$]*$/.test(bareNew)) {
            throw new Error(`"${newName}" is not a valid variable name.`);
        }

        // findVariableReferences uses bare name (without $) and returns ranges that exclude the $
        const locations = await findVariableReferences(oldName, /*includeDeclaration=*/true);

        // Also find the StoryVariables declaration: lines like "$oldName = ..."
        const storyVarLocations = await this.findStoryVariablesDeclarations(oldName);

        const allLocations = [...locations, ...storyVarLocations];

        for (const loc of allLocations) {
            edit.replace(loc.uri, loc.range, bareNew);
        }
    }

    /**
     * StoryVariables uses plain-text format: `$name = value`
     * findVariableReferences already handles $varName patterns everywhere, so this
     * covers the special plain-text declaration passage as well (since it also
     * contains $name tokens). No additional scan is needed — included for clarity.
     */
    private async findStoryVariablesDeclarations(varName: string): Promise<vscode.Location[]> {
        // The StoryVariables passage uses the same $name syntax, which is already
        // captured by findVariableReferences. Return empty to avoid duplicates.
        return [];
    }

    // ---- Widget rename ---------------------------------------------------------

    private async renameWidget(oldName: string, newName: string, edit: vscode.WorkspaceEdit): Promise<void> {
        const widgets = getWidgets();

        // Conflict check
        if (widgets.has(newName)) {
            throw new Error(`A widget named "${newName}" already exists.`);
        }

        if (!/^[A-Za-z_$][\w$]*$/.test(newName)) {
            throw new Error(`"${newName}" is not a valid widget name.`);
        }

        // Rename all invocations {oldName ...} → {newName ...}
        const invocationLocations = await findWidgetReferences(oldName, /*includeDeclaration=*/false);
        for (const loc of invocationLocations) {
            edit.replace(loc.uri, loc.range, newName);
        }

        // Rename the definition {widget "oldName" ...} → {widget "newName" ...}
        // The definition location range from widgetCache covers the full {widget "name" ...} span.
        // We need to replace only the name string inside the quotes.
        const def = widgets.get(oldName);
        if (def) {
            // def.location.range spans the whole `{widget "name" @params}` token.
            // Find the name substring within that range.
            const defDoc = await vscode.workspace.openTextDocument(def.passageUri);
            const defLine = defDoc.lineAt(def.location.range.start.line).text;
            const defLineStart = def.location.range.start.character;
            const defSlice = defLine.slice(defLineStart);
            // Match {widget "name"} within the slice
            const nameMatch = /\{widget\s+"([^"]+)"/.exec(defSlice);
            if (nameMatch) {
                const nameOffsetInSlice = defSlice.indexOf(nameMatch[1]);
                const nameStart = defLineStart + nameOffsetInSlice;
                const nameRange = new vscode.Range(
                    def.location.range.start.line, nameStart,
                    def.location.range.start.line, nameStart + oldName.length
                );
                edit.replace(def.passageUri, nameRange, newName);
            }
        }
    }
}
