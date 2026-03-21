import * as vscode from 'vscode';
import { getWorkspacePassages, Passage } from '../passage';

const linkRegex = /\[\[(?:([^\]|<>]*?)(?:\||->))?([^\]|<>]*?)(?:<-[^\]]*?)?\]\]/g;
const gotoRegex = /\{(?:goto|include)\s+"([^"]+)"\s*\}/gi;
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

        this.findLinks(text, document, linkRegex, 2, passageMap, links);
        this.findLinks(text, document, gotoRegex, 1, passageMap, links);
        this.findLinks(text, document, linkMacroRegex, 1, passageMap, links);

        return links;
    }

    private findLinks(
        text: string, document: vscode.TextDocument,
        regex: RegExp, group: number,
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
