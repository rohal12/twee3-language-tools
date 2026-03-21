import * as vscode from 'vscode';
import { getWorkspacePassages, Passage } from '../passage';

/** Regex to match full $variable references including dot notation */
const varRefFullRegex = /\$([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)/g;

/** Things that should be stripped before scanning for variable references */
const cleanPatterns = [
	/<!--[\s\S]*?-->/g,           // HTML comments
	/<script(?:\s+[^>]*)?>[\s\S]*?<\/script>/gi, // script tags
	/<style>[\s\S]*?<\/style>/gi, // style tags
	/`(?:\\.|[^`\\])*`/g,         // backtick strings
	/"(?:\\.|[^"\\])*"/g,         // double-quoted strings
	/'(?:\\.|[^'\\])*'/g,         // single-quoted strings
];

export interface DeclaredVariable {
	name: string;
	/** The top-level fields if the default value is an object literal */
	fields?: string[];
}

/**
 * Parse the StoryVariables passage content to extract declared variable names.
 */
export function parseStoryVariables(content: string): Map<string, DeclaredVariable> {
	const vars = new Map<string, DeclaredVariable>();

	const lines = content.split('\n');
	for (const line of lines) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('<!--')) continue;

		const match = /^\$([A-Za-z_$][\w$]*)\s*=\s*(.*)$/.exec(trimmed);
		if (match) {
			const name = match[1];
			const expr = match[2].trim();
			const decl: DeclaredVariable = { name };

			// Try to extract top-level object fields for dot notation validation
			if (expr.startsWith('{')) {
				const fieldRegex = /(\w+)\s*:/g;
				let fieldMatch;
				const fields: string[] = [];
				while ((fieldMatch = fieldRegex.exec(expr)) !== null) {
					fields.push(fieldMatch[1]);
				}
				if (fields.length > 0) {
					decl.fields = fields;
				}
			}

			vars.set(name, decl);
		}
	}

	return vars;
}

/**
 * Find the StoryVariables passage from the workspace passages.
 */
export function findStoryVariablesPassage(ctx: vscode.ExtensionContext): Passage | undefined {
	const passages = getWorkspacePassages(ctx);
	return passages.find(p => p.name === 'StoryVariables');
}

/**
 * Get declared variables from the StoryVariables passage.
 * Returns null if no StoryVariables passage exists.
 */
export async function getDeclaredVariables(ctx: vscode.ExtensionContext): Promise<Map<string, DeclaredVariable> | null> {
	const passage = findStoryVariablesPassage(ctx);
	if (!passage) return null;

	const content = await passage.getContent();
	return parseStoryVariables(content);
}

interface VariableReference {
	baseName: string;
	fullName: string;
	range: vscode.Range;
}

/**
 * Find all $variable references in a passage's content.
 */
function findVariableReferences(text: string, startLine: number, lineOffsets: number[]): VariableReference[] {
	const refs: VariableReference[] = [];

	let cleaned = text;
	for (const pattern of cleanPatterns) {
		cleaned = cleaned.replace(pattern, (match) => ' '.repeat(match.length));
	}

	let match;
	const re = new RegExp(varRefFullRegex.source, 'g');
	while ((match = re.exec(cleaned)) !== null) {
		const fullName = match[1];
		const baseName = fullName.split('.')[0];
		const charIndex = match.index;

		let line = startLine;
		let lineStart = 0;
		for (let i = 0; i < lineOffsets.length; i++) {
			if (lineOffsets[i] > charIndex) break;
			line = startLine + i;
			lineStart = lineOffsets[i];
		}
		const character = charIndex - lineStart;

		const range = new vscode.Range(line, character, line, character + match[0].length);
		refs.push({ baseName, fullName, range });
	}

	return refs;
}

/**
 * Collect all unique $variable base names used across the document (excluding special passages).
 */
export function collectVariableNames(ctx: vscode.ExtensionContext, document: vscode.TextDocument): Set<string> {
	const passages: Passage[] = getWorkspacePassages(ctx).filter(
		p => p.origin.full === document.uri.path
	);

	const docText = document.getText();
	const names = new Set<string>();

	for (const passage of passages) {
		if (excludedPassages.has(passage.name)) continue;
		if (passage.tags?.includes('script') || passage.tags?.includes('stylesheet')) continue;

		const content = passage.getContentFromText(docText);
		const lineOffsets: number[] = [0];
		for (let i = 0; i < content.length; i++) {
			if (content[i] === '\n') lineOffsets.push(i + 1);
		}

		const refs = findVariableReferences(content, 0, lineOffsets);
		for (const ref of refs) {
			names.add(ref.baseName);
		}
	}

	return names;
}

/** Passages excluded from variable scanning */
const excludedPassages = new Set([
	'StoryVariables', 'StoryInit', 'StoryData', 'StoryScript', 'StoryInterface'
]);

/** Diagnostic code for "no StoryVariables passage" */
export const DIAG_NO_STORY_VARIABLES = 202;
/** Diagnostic code for "undeclared variable" */
export const DIAG_UNDECLARED_VARIABLE = 200;
/** Diagnostic code for "undeclared field" */
export const DIAG_UNDECLARED_FIELD = 201;

/**
 * Generate diagnostics for undeclared $variables in a document.
 */
export async function variableDiagnostics(ctx: vscode.ExtensionContext, document: vscode.TextDocument): Promise<vscode.Diagnostic[]> {
	if (!vscode.workspace.getConfiguration("twee3LanguageTools.spindle-0.warning").get("undeclaredVariable")) {
		return [];
	}

	const passages: Passage[] = getWorkspacePassages(ctx).filter(
		p => p.origin.full === document.uri.path
	);

	// Check if any $variables are used in this document
	const docText = document.getText();
	const diagnostics: vscode.Diagnostic[] = [];

	const declaredVars = await getDeclaredVariables(ctx);

	// If no StoryVariables passage exists, check if any $variables are used and suggest creating one
	if (declaredVars === null) {
		const varNames = collectVariableNames(ctx, document);
		if (varNames.size > 0) {
			// Find the first passage with a $variable to attach the diagnostic
			for (const passage of passages) {
				if (excludedPassages.has(passage.name)) continue;
				if (passage.tags?.includes('script') || passage.tags?.includes('stylesheet')) continue;

				const content = passage.getContentFromText(docText);
				const lineOffsets: number[] = [0];
				for (let i = 0; i < content.length; i++) {
					if (content[i] === '\n') lineOffsets.push(i + 1);
				}

				const startLine = passage.range.start.line + 1;
				const refs = findVariableReferences(content, startLine, lineOffsets);
				for (const ref of refs) {
					diagnostics.push({
						severity: vscode.DiagnosticSeverity.Information,
						range: ref.range,
						message: `\nNo StoryVariables passage found.\n\nSpindle recommends declaring all story variables with default values in a StoryVariables passage.\n\n`,
						source: 'sp0-ex',
						code: DIAG_NO_STORY_VARIABLES
					});
					// Only one diagnostic per passage for this
					break;
				}
				if (diagnostics.length > 0) break;
			}
		}
		return diagnostics;
	}

	for (const passage of passages) {
		if (excludedPassages.has(passage.name)) continue;
		if (passage.tags?.includes('script') || passage.tags?.includes('stylesheet')) continue;

		const content = passage.getContentFromText(docText);
		const startLine = passage.range.start.line + 1;

		const lineOffsets: number[] = [0];
		for (let i = 0; i < content.length; i++) {
			if (content[i] === '\n') lineOffsets.push(i + 1);
		}

		const refs = findVariableReferences(content, startLine, lineOffsets);

		for (const ref of refs) {
			if (!declaredVars.has(ref.baseName)) {
				diagnostics.push({
					severity: vscode.DiagnosticSeverity.Warning,
					range: ref.range,
					message: `\nVariable '$${ref.baseName}' is not declared in StoryVariables.\n\nAll story variables must be initialised in the StoryVariables passage.\n\n`,
					source: 'sp0-ex',
					code: DIAG_UNDECLARED_VARIABLE
				});
			} else if (ref.fullName.includes('.')) {
				const decl = declaredVars.get(ref.baseName)!;
				if (decl.fields) {
					const accessedField = ref.fullName.split('.')[1];
					if (!decl.fields.includes(accessedField)) {
						diagnostics.push({
							severity: vscode.DiagnosticSeverity.Warning,
							range: ref.range,
							message: `\nField '${accessedField}' is not declared on '$${ref.baseName}' in StoryVariables.\n\nDeclared fields: ${decl.fields.join(', ')}\n\n`,
							source: 'sp0-ex',
							code: DIAG_UNDECLARED_FIELD
						});
					}
				}
			}
		}
	}

	return diagnostics;
}
