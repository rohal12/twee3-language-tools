import * as vscode from 'vscode';
import { getWorkspacePassages, Passage } from '../passage';
import { getWidget, getWidgets } from './widgets';

// Regexes for passage header detection
const passageHeaderRegex = /^::\s*(\S.*?)(?:\s*\[|\s*\{|\s*$)/;

// Regexes for passage references in content
const linkRegex = /\[\[(?:[^\]|<>]*?(?:\||->))?([^\]|<>]*?)(?:<-[^\]]*)?\]\]/g;
const gotoRegex = /\{(?:goto|include)\s+"([^"]+)"\s*\}/gi;
const linkMacroRegex = /\{(?:link|button)\s+"[^"]*"\s+"([^"]+)"\s*\}/gi;

// Regex for variable references
const varRefRegex = /\$([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)/g;

// Regex for widget invocations: {widgetName ...}
// Widget names are identifiers, and invocation looks like {name ...} or {name}
const widgetInvocationRegex = /\{([A-Za-z_$][\w$]*)\b/g;

// Regex for widget definitions
const widgetDefRegex = /\{widget\s+"([^"]+)"/gi;

/**
 * Find all passage references (links, gotos, includes, header definitions) for a named passage.
 */
export async function findPassageReferences(
    passageName: string,
    ctx: vscode.ExtensionContext,
    includeDeclaration: boolean
): Promise<vscode.Location[]> {
    const locations: vscode.Location[] = [];
    const passages = getWorkspacePassages(ctx);

    // Include the :: PassageName header definition
    if (includeDeclaration) {
        const defPassage = passages.find(p => p.name === passageName);
        if (defPassage) {
            locations.push(new vscode.Location(
                vscode.Uri.file(defPassage.origin.full),
                defPassage.range
            ));
        }
    }

    // Scan all .tw/.twee files for references
    const files = await vscode.workspace.findFiles('**/*.{tw,twee}');
    for (const file of files) {
        const doc = await vscode.workspace.openTextDocument(file);
        const text = doc.getText();
        const lines = text.split('\n');

        for (let lineNum = 0; lineNum < lines.length; lineNum++) {
            const line = lines[lineNum];

            // Check [[passage]] style links (group 1 is destination)
            {
                const re = new RegExp(linkRegex.source, 'g');
                let match: RegExpExecArray | null;
                while ((match = re.exec(line)) !== null) {
                    const target = match[1]?.trim();
                    if (target === passageName) {
                        const startIdx = match.index + match[0].indexOf(match[1]);
                        const range = new vscode.Range(lineNum, startIdx, lineNum, startIdx + match[1].length);
                        locations.push(new vscode.Location(file, range));
                    }
                }
            }

            // Check {goto "passage"} and {include "passage"}
            {
                const re = new RegExp(gotoRegex.source, 'gi');
                let match: RegExpExecArray | null;
                while ((match = re.exec(line)) !== null) {
                    if (match[1] === passageName) {
                        const startIdx = match.index + match[0].indexOf(match[1]);
                        const range = new vscode.Range(lineNum, startIdx, lineNum, startIdx + match[1].length);
                        locations.push(new vscode.Location(file, range));
                    }
                }
            }

            // Check {link "text" "passage"} and {button "text" "passage"}
            {
                const re = new RegExp(linkMacroRegex.source, 'gi');
                let match: RegExpExecArray | null;
                while ((match = re.exec(line)) !== null) {
                    if (match[1] === passageName) {
                        const startIdx = match.index + match[0].indexOf(match[1]);
                        const range = new vscode.Range(lineNum, startIdx, lineNum, startIdx + match[1].length);
                        locations.push(new vscode.Location(file, range));
                    }
                }
            }
        }
    }

    return locations;
}

/**
 * Find all references to a $variable across the workspace.
 */
export async function findVariableReferences(
    varName: string,
    includeDeclaration: boolean
): Promise<vscode.Location[]> {
    const locations: vscode.Location[] = [];

    const files = await vscode.workspace.findFiles('**/*.{tw,twee}');
    for (const file of files) {
        const doc = await vscode.workspace.openTextDocument(file);
        const text = doc.getText();
        const lines = text.split('\n');

        for (let lineNum = 0; lineNum < lines.length; lineNum++) {
            const line = lines[lineNum];

            const re = new RegExp(varRefRegex.source, 'g');
            let match: RegExpExecArray | null;
            while ((match = re.exec(line)) !== null) {
                const baseName = match[1].split('.')[0];
                if (baseName === varName) {
                    // match[0] is "$varName..." — start after the $
                    const startIdx = match.index + 1; // skip $
                    // For the range, highlight just the base name
                    const range = new vscode.Range(lineNum, startIdx, lineNum, startIdx + baseName.length);
                    locations.push(new vscode.Location(file, range));
                }
            }
        }
    }

    return locations;
}

/**
 * Find all references to a widget (definition + invocations) across the workspace.
 */
export async function findWidgetReferences(
    widgetName: string,
    includeDeclaration: boolean
): Promise<vscode.Location[]> {
    const locations: vscode.Location[] = [];

    // Include the {widget "name" ...} definition from WidgetRegistry
    if (includeDeclaration) {
        const def = getWidget(widgetName);
        if (def) {
            locations.push(def.location);
        }
    }

    // Scan for {widgetName ...} invocations
    const files = await vscode.workspace.findFiles('**/*.{tw,twee}');
    for (const file of files) {
        const doc = await vscode.workspace.openTextDocument(file);
        const text = doc.getText();
        const lines = text.split('\n');

        for (let lineNum = 0; lineNum < lines.length; lineNum++) {
            const line = lines[lineNum];

            // Skip widget definition lines themselves (already handled above)
            if (/\{widget\s+"/i.test(line)) {
                // Still check for invocations of other widgets on this line? Skip for simplicity.
                continue;
            }

            const re = new RegExp(widgetInvocationRegex.source, 'g');
            let match: RegExpExecArray | null;
            while ((match = re.exec(line)) !== null) {
                const name = match[1];
                if (name === widgetName) {
                    // +1 for the opening {
                    const startIdx = match.index + 1;
                    const range = new vscode.Range(lineNum, startIdx, lineNum, startIdx + name.length);
                    locations.push(new vscode.Location(file, range));
                }
            }
        }
    }

    return locations;
}

export class SpindleReferenceProvider implements vscode.ReferenceProvider {
    constructor(private ctx: vscode.ExtensionContext) {}

    async provideReferences(
        document: vscode.TextDocument,
        position: vscode.Position,
        referenceContext: vscode.ReferenceContext,
        token: vscode.CancellationToken
    ): Promise<vscode.Location[]> {
        const line = document.lineAt(position.line).text;

        // --- Check if cursor is on a passage header ---
        const headerMatch = passageHeaderRegex.exec(line);
        if (headerMatch && line.trimStart().startsWith('::')) {
            const passageName = headerMatch[1].trim();
            // Make sure cursor is within the name region
            const nameStart = line.indexOf(passageName);
            const nameEnd = nameStart + passageName.length;
            if (position.character >= nameStart && position.character <= nameEnd) {
                return findPassageReferences(passageName, this.ctx, referenceContext.includeDeclaration);
            }
        }

        // --- Check if cursor is on a $variable ---
        const varWordRange = document.getWordRangeAtPosition(
            position,
            /\$[A-Za-z_$][\w$]*/
        );
        if (varWordRange) {
            const word = document.getText(varWordRange);
            const varName = word.startsWith('$') ? word.slice(1) : word;
            return findVariableReferences(varName, referenceContext.includeDeclaration);
        }

        // --- Check if cursor is on a passage name in a link/goto/include ---
        // Try to find if this word is a passage name reference
        const passageRefRange = document.getWordRangeAtPosition(position, /[^\]|<>\[\{\}"]+/);
        if (passageRefRange) {
            const word = document.getText(passageRefRange).trim();
            if (word) {
                const passages = getWorkspacePassages(this.ctx);
                const matchedPassage = passages.find(p => p.name === word);
                if (matchedPassage) {
                    return findPassageReferences(word, this.ctx, referenceContext.includeDeclaration);
                }
            }
        }

        // --- Check if cursor is on a widget name ---
        const widgetWordRange = document.getWordRangeAtPosition(
            position,
            /[A-Za-z_$][\w$]*/
        );
        if (widgetWordRange) {
            const word = document.getText(widgetWordRange);
            const widgets = getWidgets();
            if (widgets.has(word)) {
                return findWidgetReferences(word, referenceContext.includeDeclaration);
            }
        }

        return [];
    }
}
