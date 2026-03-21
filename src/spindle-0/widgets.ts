import * as vscode from 'vscode';
import { getWorkspacePassages, Passage } from '../passage';

export interface WidgetDefinition {
    name: string;
    parameters: string[];
    location: vscode.Location;
    passage: string;
    passageUri: vscode.Uri;
}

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

        const passageStartLine = passage.range.start.line + 1;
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
