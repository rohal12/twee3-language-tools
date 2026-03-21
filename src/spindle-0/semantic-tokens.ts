import * as vscode from 'vscode';
import { getWorkspacePassages } from '../passage';
import { collectCache, macroList } from './macros';
import { LanguageID } from './configuration';

// Combined legend: passage-level tokens + content-level tokens
const tokenTypesLegend: string[] = [
	// Passage-level (matches the base parse-text legend)
	'startToken', 'passageName', 'passageTags', 'passageMeta', 'special', 'comment',
	// Content-level
	'function', 'variable', 'property', 'keyword', 'parameter',
];

const tokenModifiersLegend: string[] = [
	'declaration', 'defaultLibrary', 'global', 'local', 'readonly',
];

export const spindleLegend = new vscode.SemanticTokensLegend(
	tokenTypesLegend,
	tokenModifiersLegend,
);

// Precompute index maps
const tokenTypeIndex = new Map<string, number>(
	tokenTypesLegend.map((t, i) => [t, i])
);
const tokenModifierIndex = new Map<string, number>(
	tokenModifiersLegend.map((m, i) => [m, i])
);

function encodeType(type: string): number {
	return tokenTypeIndex.get(type) ?? 0;
}

function encodeModifiers(modifiers: string[]): number {
	let bits = 0;
	for (const m of modifiers) {
		const idx = tokenModifierIndex.get(m);
		if (idx !== undefined) bits |= (1 << idx);
	}
	return bits;
}

// Variable regex patterns
const storyVarRegex = /(?<!\w)\$([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)/g;
const tempVarRegex  = /(?<!\w)_([A-Za-z_$][\w$]*)/g;
const localVarRegex = /(?<!\w)@([A-Za-z_$][\w$]*)/g;
const sugarKeywordRegex = /\b(to|is|isnot|eq|neq|gt|gte|lt|lte|and|or|not|def|ndef)\b/g;

// Passage header regex (mirrors parse-text.ts)
const passageHeaderRegex = /(^::\s*)(.*?)(\[.*?\]\s*)?(\{.*?\}\s*)?\r?$/;

export class SpindleSemanticTokensProvider implements vscode.DocumentSemanticTokensProvider {
	constructor(private ctx: vscode.ExtensionContext) {}

	async provideDocumentSemanticTokens(
		document: vscode.TextDocument,
		_token: vscode.CancellationToken
	): Promise<vscode.SemanticTokens> {
		const builder = new vscode.SemanticTokensBuilder(spindleLegend);
		const text = document.getText();
		const lines = text.split(/\r?\n/);

		// --- Passage-level tokens ---
		// We parse header lines ourselves to emit startToken / passageName tokens.
		// We don't call parseText() to avoid the workspace-state side effects.
		const passages = getWorkspacePassages(this.ctx).filter(
			(p) => p.origin.full === document.uri.path
		);

		// Build a set of line numbers that are passage headers so we can skip
		// content-level scanning on them.
		const headerLines = new Set<number>();

		for (const passage of passages) {
			const headerLine = passage.range.start.line;
			headerLines.add(headerLine);

			const rawLine = lines[headerLine] ?? '';
			const escaped = rawLine.replace(/\\./g, 'ec');
			const execArr = passageHeaderRegex.exec(escaped);
			if (!execArr) continue;

			const reStartToken = execArr[1] || '';
			const reName = reStartToken + (execArr[2] || '');

			// :: token
			builder.push(
				headerLine, 0, 2,
				encodeType('startToken'),
				0
			);

			// passage name token
			const originalPassageName = rawLine.substring(reStartToken.length, reName.length).trim();
			if (originalPassageName) {
				const specialPassages = [
					'StoryTitle', 'StoryData', 'Start',
					'StoryInit', 'StoryVariables', 'StoryInterface', 'StoryScript', 'SaveTitle',
				];
				const tokenTypeName = specialPassages.includes(passage.name) ? 'special' : 'passageName';
				builder.push(
					headerLine, reStartToken.length, originalPassageName.length,
					encodeType(tokenTypeName),
					0
				);
			}
		}

		// --- Content-level tokens ---
		// Get macro cache for this document
		const collected = await collectCache.get(document);
		const macroDefinitions = await macroList();

		// Macro name tokens
		for (const macro of collected.macros) {
			const macroLine = macro.range.start.line;
			const macroChar = macro.range.start.character;

			// Skip if this line is a passage header
			if (headerLines.has(macroLine)) continue;

			const isDefined = Object.prototype.hasOwnProperty.call(macroDefinitions, macro.name);

			// The macro name starts after '{' (and optional '/' for close tags, and optional CSS prefix)
			// macro.cssPrefix may be present; open/close affects offset
			let nameOffset = 1; // for '{'
			if (!macro.open) nameOffset += 1; // for '/'
			if (macro.cssPrefix) nameOffset += macro.cssPrefix.length + 1; // prefix + space

			const nameLength = macro.name.length;
			const nameChar = macroChar + nameOffset;

			builder.push(
				macroLine, nameChar, nameLength,
				encodeType('function'),
				encodeModifiers(isDefined ? ['defaultLibrary'] : [])
			);
		}

		// Variable and keyword tokens — scan each content line
		for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
			if (headerLines.has(lineIndex)) continue;

			const line = lines[lineIndex];

			// Story vars ($var) — global modifier
			storyVarRegex.lastIndex = 0;
			let m: RegExpExecArray | null;
			while ((m = storyVarRegex.exec(line)) !== null) {
				// m.index is the position of '$', length includes '$' + name
				builder.push(
					lineIndex, m.index, m[0].length,
					encodeType('variable'),
					encodeModifiers(['global'])
				);
			}

			// Temp vars (_var) — local modifier
			tempVarRegex.lastIndex = 0;
			while ((m = tempVarRegex.exec(line)) !== null) {
				builder.push(
					lineIndex, m.index, m[0].length,
					encodeType('variable'),
					encodeModifiers(['local'])
				);
			}

			// Local vars (@var) — readonly modifier
			localVarRegex.lastIndex = 0;
			while ((m = localVarRegex.exec(line)) !== null) {
				builder.push(
					lineIndex, m.index, m[0].length,
					encodeType('variable'),
					encodeModifiers(['readonly'])
				);
			}

			// Sugar keywords
			sugarKeywordRegex.lastIndex = 0;
			while ((m = sugarKeywordRegex.exec(line)) !== null) {
				builder.push(
					lineIndex, m.index, m[0].length,
					encodeType('keyword'),
					0
				);
			}
		}

		return builder.build();
	}
}
