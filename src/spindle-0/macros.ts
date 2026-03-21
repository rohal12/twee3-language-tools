import * as vscode from 'vscode';
import { Arg, ArgType, makeMacroArgumentsRange, parseArguments, ParsedArguments, UnparsedMacroArguments } from './arguments';
import { ArgumentError, ArgumentWarning, ChosenVariantInformation, findParameterType, Parameters, ParameterType, parseMacroParameters } from './parameters';
import { getWorkspacePassages, Passage } from '../passage';
import { getConfiguration, parseConfiguration } from './configuration';
import { getWidgets } from './widgets';
import _ from 'lodash';

export type MacroName = string;
export interface macro {
	id: number;
	pair: number;
	name: MacroName;
	open: boolean;
	range: vscode.Range;
	/** CSS selector prefix (e.g. ".red", "#id.class") captured from the macro syntax */
	cssPrefix?: string;
}

export interface macroDef {
	name?: MacroName;
	description?: vscode.MarkdownString | string,
	parameters?: Parameters,
	container?: boolean;
	children?: ChildDefObj[];
	parents?: string[];
	skipArgs?: boolean,
	decoration?: vscode.DecorationRenderOptions,
	decoration_type?: vscode.TextEditorDecorationType
}

export interface ChildDefObj {
	name: string;
	max?: number;
	min?: number;
}

export const macroTagMatchingDecor = vscode.window.createTextEditorDecorationType({
	textDecoration: "underline",
	fontWeight: "bold",
	overviewRulerLane: vscode.OverviewRulerLane.Center,
	overviewRulerColor: new vscode.ThemeColor("minimap.findMatchHighlight"),
	rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed
});

export const macroList = async function (): Promise<Record<string, macroDef>> {
	const config = await getConfiguration();
	return config.macros;
}

export const enumList = async function (): Promise<Record<string, string>> {
	const config = await getConfiguration();
	return config.enums;
}

// Spindle macro regex:
// Matches {/macroName ...} and {.css#selectors macroName ...}
// Case-insensitive, with negative lookbehind for escaped braces
// Groups: 1=slash(close), 2=css prefix, 3=macro name, 4=body
export const macroRegex = /(?<!\\)\{(\/)?(?:((?:[#.][a-zA-Z][\w-]*\s*)*)([A-Za-z][\w-]*))(?:\s+((?:(?:`(?:\\.|[^`\\])*?`)|(?:"(?:\\.|[^"\\])*?")|(?:'(?:\\.|[^'\\])*?')|(?:\[(?:[<>]?[Ii][Mm][Gg])?\[[^\r\n]*?\]\]+)|[^}]|(?:}))*?))?\}/gmi;

// Variable interpolation regex: {$var}, {_var}, {@var}
export const variableInterpolationRegex = /(?<!\\)\{([$_@][A-Za-z_$][\w$.]*)\}/g;

export const macroNamePattern = `[A-Za-z][\\w-]*`;

export enum MacroRegexType {
	Full, End, Start
}

export const macroRegexFactory = (pattern: string, regexType = MacroRegexType.Full) => {
	const body = [
		`(?:`,
			`(?:\`(?:\\\\.|[^\`\\\\])*?\`)|`,
			`(?:"(?:\\\\.|[^"\\\\\\n])*?")|`,
			`(?:'(?:\\\\.|[^'\\\\\\n])*?')|`,
			`(?:\\[(?:[<>]?[Ii][Mm][Gg])?\\[[^\\r\\n]*?\\]\\]+)|[^}]|`,
			`(?:})`,
		`)*?`,
	].join("");

	if (regexType === MacroRegexType.Start) {
		return new RegExp(`\\{(${pattern})(?:\\s+${body})?\\}`, "gmi");
	} else if (regexType === MacroRegexType.End) {
		return new RegExp(`\\{/(${pattern})\\}`, "gmi");
	}
	return new RegExp(`\\{/?(${pattern})(?:\\s+${body})?\\}`, "gmi");
}

export const generateMacroOnEnterRules = function (macros: Record<string, macroDef>): vscode.OnEnterRule[] {
	const rules: vscode.OnEnterRule[] = [];
	for (const name in macros) {
		const def = macros[name];
		if (def.container) {
			rules.push(
				{
					beforeText: macroRegexFactory(name, MacroRegexType.Start),
					afterText: macroRegexFactory(name, MacroRegexType.End),
					action: {
						indentAction: vscode.IndentAction.IndentOutdent
					}
				},
				{
					beforeText: macroRegexFactory(name, MacroRegexType.End),
					action: {
						indentAction: vscode.IndentAction.None
					}
				},
				{
					beforeText: macroRegexFactory(name, MacroRegexType.Start),
					action: {
						indentAction: vscode.IndentAction.Indent
					}
				}
			);
			if (def.children?.length) def.children.forEach((child) => rules.push(
				{
					beforeText: macroRegexFactory(child.name, MacroRegexType.Start),
					action: {
						indentAction: vscode.IndentAction.Indent
					}
				}
			));
		}
	}
	return rules;
}

export const onUpdateMacroCache = function (lastMacroCache: Record<string, macroDef> | undefined, list: Record<string, macroDef>, enums: Record<string, string>) {
	let errors = parseMacroParameters(list, enums);
	if (errors.length > 0) {
		let errorMessages: string = errors.map(err => err.message).join(", \n");
		vscode.window.showErrorMessage(`Errors encountered parsing parameters of macros: \n${errorMessages}`);
	}

	for (const key in list) {
		let macro: macroDef = list[key];
		if (Array.isArray(macro.children)) {
			for (let i = 0; i < macro.children.length; i++) {
				if (typeof(macro.children[i]) === "string") {
					macro.children[i] = {
						name: macro.children[i] as unknown as string,
					};
				}
			}
		}

		if (!macro.name) macro.name = key;

		if (macro.description instanceof vscode.MarkdownString && typeof macro.description.value === "string") {
			macro.description.value = parseEnums(macro.description.value, enums);
		}
	}

	if (lastMacroCache) {
		for (const key in lastMacroCache) {
			if (key in list) {
				if (!isMacroFunctionallyEquivalent(lastMacroCache[key], list[key])) {
					argumentCache.clearMacro(key);
					lastMacroCache[key].decoration_type?.dispose();
				} else {
					list[key].decoration_type = lastMacroCache[key].decoration_type;
				}
			} else {
				argumentCache.clearMacro(key);
				lastMacroCache[key].decoration_type?.dispose();
			}
		}
	}

	for (const key in list) {
		let macro: macroDef = list[key];
		if (macro.decoration && !macro.decoration_type) {
			macro.decoration_type = vscode.window.createTextEditorDecorationType(macro.decoration);
		}
	}
}

export function parseEnums(baseString: string, enums: Record<string,string>): string {
	let result = baseString.replace(/(?<!\\)%([\w]+)%/g, (_m: string, p1: string) => {
		return enums[p1] === undefined ? `%${p1} NOT FOUND%` : enums[p1];
	});
	return result.replace(/\\(%[\w]+%)/g,"$1");
};


function isMacroFunctionallyEquivalent(left: macroDef, right: macroDef): boolean {
	if (left.parameters === undefined || right.parameters === undefined) {
		if (left.parameters !== right.parameters) {
			return false;
		}
	} else {
		if (!left.parameters.compare?.(right.parameters)) {
			return false;
		}
	}
	return _.isEqual(left, right);
}

interface CollectedMacros {
	macros: macro[],
}

// Spindle clean list: remove HTML comments, script/style tags, escaped braces; no /% %/ or """
const collectCleanList = [
	["<!--", "-->"],
	["<script(?:\\s+[^>]*)?>", "</script>"],
	["<style>", "</style>"],
	["^::.*?\\[\\s*script\\s*\\]", "^(?=::)"],
	["^::.*?\\[\\s*stylesheet\\s*\\]", "^(?=::)"],
].map(el => {
	const searchString = `(${el[0]})((?:.|\r?\n)*?)(${el[1]})`;
	return new RegExp(searchString, "gmi");
});

const collectUncached = async function (raw: string): Promise<CollectedMacros> {
	const list = await macroList();

	let macros: macro[] = [];
	let id = 0;
	let opened: any = {};

	let cleaned = raw + "\n::";

	// Remove escaped braces
	cleaned = cleaned.replace(/\\[{}]/g, "XX");

	collectCleanList.forEach(searchRegExp => {
		cleaned = cleaned.replace(searchRegExp, function (match, p1, p2, p3) {
			return p1 + p2.replace(/\{/g, "MO") + p3;
		});
	});

	// Remove variable interpolation so {$var} doesn't get parsed as a macro
	cleaned = cleaned.replace(variableInterpolationRegex, function(match) {
		return "X".repeat(match.length);
	});

	const lineIndices: number[] = [];
	let lastIndex = cleaned.indexOf('\n');
	while (lastIndex !== -1) {
		lineIndices.push(lastIndex);
		lastIndex = cleaned.indexOf('\n', lastIndex + 1);
	}

	const re = macroRegex;
	let ex: RegExpExecArray | null;
	let lineEnd = 0;
	while ((ex = re.exec(cleaned)) !== null) {
		const closeSlash = ex[1];
		const cssPrefix = (ex[2] || "").trim();
		const macroName = ex[3];
		let open = true,
			pair = id,
			name = macroName.toLowerCase(); // Case-insensitive lookup

		if (closeSlash === "/") open = false;

		const exIndex = ex.index;
		const lineStart = lineIndices
			.slice(lineEnd)
			.findIndex((index) => index > exIndex) + lineEnd;
		const ex0Length = ex[0].length;
		lineEnd = lineIndices.slice(lineStart)
			.findIndex((index) => index >= exIndex + ex0Length) + lineStart;
		const charStart = exIndex - (lineStart ? lineIndices[lineStart - 1] : 0) - 1;

		let charEnd = ex[0].split(/\r?\n/g).pop()?.length || 0;
		if (lineStart === lineEnd) {
			charEnd += charStart;
		}

		let range = new vscode.Range(lineStart, charStart, lineEnd, charEnd);

		opened[name] = opened[name] || [];
		if (open) opened[name].push(id);
		else {
			if (opened[name].length) {
				pair = opened[name].pop();
				macros[pair].pair = id;
			}
		}

		macros.push({ id, pair, name, open, range, cssPrefix: cssPrefix || undefined });

		id++;
	}
	return { macros };
};


interface CollectedMacroCacheEntry {
	collectedMacros: Promise<CollectedMacros>,
	version: number,
}
class CollectedMacroCache {
	private cache: Record<string, CollectedMacroCacheEntry>
	constructor () {
		this.cache = Object.create(null);
	}

	create (document: vscode.TextDocument) {
		const filename = document.fileName;
		this.cache[filename] = {
			collectedMacros: collectUncached(document.getText()),
			version: document.version,
		};
	}

	clearFilename (filename: string) {
		if (filename in this.cache) {
			delete this.cache[filename];
		}
	}

	get (document: vscode.TextDocument): Promise<CollectedMacros> {
		const filename = document.fileName;
		if (filename in this.cache) {
			if (document.version > this.cache[filename].version) {
				this.create(document);
			}
		} else {
			this.create(document);
		}
		return this.cache[filename].collectedMacros;
	}
}
export const collectCache = new CollectedMacroCache();


interface ArgumentCacheEntry {
	parsed: ParsedArguments,
	variant: ChosenVariantInformation | null,
	lastAccess: number,
}
class ArgumentCache {
	private cache: Record<MacroName, Record<UnparsedMacroArguments, ArgumentCacheEntry>>
	private cacheCleanerInterval: NodeJS.Timeout | undefined;

	constructor() {
		this.cache = Object.create(null);
		this.initializeCacheCleaner();
	}

	private static cacheCleanerDelay: number = (1000 * 60) * 5;
	private initializeCacheCleaner() {
		if (this.cacheCleanerInterval !== undefined) {
			clearInterval(this.cacheCleanerInterval);
		}
		this.cacheCleanerInterval = setInterval(() => {
			this.cleanCache();
		}, ArgumentCache.cacheCleanerDelay);
	}

	private static cacheMinLastAccess: number = (1000 * 60) * 2;
	cleanCache() {
		let current = Date.now();
		for (const name in this.cache) {
			for (const args in this.cache[name]) {
				if (current - this.cache[name][args].lastAccess >= ArgumentCache.cacheMinLastAccess) {
					delete this.cache[name][args];
				}
			}
		}
	}

	clear() {
		this.cache = Object.create(null);
	}

	clearMacro(name: MacroName) {
		if (name in this.cache) {
			delete this.cache[name];
		}
	}

	async clearMacrosUsingPassage() {
		const macros = await macroList();
		const parameterTypes = [
			findParameterType("passage"),
			findParameterType("link"),
			findParameterType("linkNoSetter"),
			findParameterType("image"),
			findParameterType("imageNoSetter"),
		] as ParameterType[];

		mainLoop: for (const macroName in this.cache) {
			const macroDefinition: macroDef | undefined = macros[macroName];
			if (macroDefinition !== undefined && macroDefinition.parameters !== undefined) {
				for (let i = 0; i < parameterTypes.length; i++) {
					if (macroDefinition.parameters.hasType(parameterTypes[i])) {
						continue mainLoop;
					}
				}
			}
			for (const arg in this.cache[macroName]) {
				const passageUsingArg = this.cache[macroName][arg].parsed.arguments
					.find(arg => (arg.type === ArgType.Link || arg.type === ArgType.Image) && arg.passage);
				if (passageUsingArg !== undefined) {
					delete this.cache[macroName][arg];
				}
			}
		}
	}

	getInsert(name: MacroName, args: UnparsedMacroArguments, construct: () => ArgumentCacheEntry): ArgumentCacheEntry {
		if (!(name in this.cache)) {
			this.cache[name] = Object.create(null);
		}

		if (!(args in this.cache[name])) {
			this.cache[name][args] = construct();
		}

		this.cache[name][args].lastAccess = Date.now();
		return this.cache[name][args];
	}
}
export const argumentCache: ArgumentCache = new ArgumentCache();

export const diagnostics = async function (ctx: vscode.ExtensionContext, document: vscode.TextDocument) {
	let d: vscode.Diagnostic[] = [];

	let collected = await collectCache.get(document);
	let macroDefinitions = await macroList();
	const passages: Passage[] = getWorkspacePassages(ctx);

	collected.macros.forEach((el, cur_index) => {
		// Case-insensitive lookup: name is already lowercased
		let cur: macroDef = macroDefinitions[el.name];

		if (cur) {
			if (cur.container) {
				if (el.id === el.pair) {
					d.push({
						severity: vscode.DiagnosticSeverity.Error,
						range: el.range,
						message: `\nMalformed container macro! ${el.open ? "Closing" : "Opening"} '${el.name}' tag not found!\n\n`,
						source: 'sp0-ex',
						code: 101
					});
				}

				if (
					cur.children && cur.children.length > 0 && cur.container && el.open &&
					vscode.workspace.getConfiguration("twee3LanguageTools.spindle-0.error").get("childrenValidation")
				) {
					let children: Record<string, number> = Object.create(null);
					const start_index = cur_index + 1;
					const macros = collected.macros.slice(start_index, el.pair);
					for (let i = 0; i < macros.length; i++) {
						const macro = macros[i];
						let def: macroDef = macroDefinitions[macro.name];

						if (def === undefined) {
							continue;
						}

						if (def.container && macro.open) {
							i = macro.pair - start_index;
							continue;
						}

						for (let j = 0; j < cur.children.length; j++) {
							if (cur.children[j].name === macro.name) {
								if (!children[macro.name]) {
									children[macro.name] = 1;
								} else {
									children[macro.name]++;
								}
							}
						}
					}

					for (let j = 0; j < cur.children.length; j++) {
						const child = cur.children[j];
						const childCount = children[child.name];
						const max = child.max;
						if (max !== undefined) {
							if (childCount !== undefined && childCount > max) {
								d.push({
									severity: vscode.DiagnosticSeverity.Error,
									range: el.range,
									message: `\nChild macro, {${child.name}}, of {${el.name}} was used more than the maximum number of times: ${childCount} > ${max}\n\n`,
									code: 114,
								});
							}
						}

						const min = child.min;
						if (min !== undefined) {
							if (childCount === undefined || childCount < min) {
								d.push({
									severity: vscode.DiagnosticSeverity.Error,
									range: el.range,
									message: `\nExpected there be at least ${min} of {${child.name}}`,
									code: 115,
								});
							}
						}
					}
				}
			} else {
				if (!el.open) {
					d.push({
						severity: vscode.DiagnosticSeverity.Error,
						range: el.range,
						message: `\nIllegal closing tag! '${el.name}' is not a container macro!\n\n`,
						source: 'sp0-ex',
						code: 104
					});
				}
			}

			if (el.open && !cur.skipArgs && vscode.workspace.getConfiguration("twee3LanguageTools.spindle-0.error").get("argumentParsing")) {
				const lexRange: vscode.Range = makeMacroArgumentsRange(el);
				const args: UnparsedMacroArguments = document.getText(lexRange);

				const cacheEntry = argumentCache.getInsert(el.name, args, () => {
					const stateInfo = {
						passages,
					};
					const parsedArguments: ParsedArguments = parseArguments(args, lexRange, el, cur, stateInfo);
					let chosenVariant: ChosenVariantInformation | null = null;
					if (parsedArguments.errors.length === 0 && vscode.workspace.getConfiguration("twee3LanguageTools.spindle-0.error").get("parameterValidation") && cur.parameters instanceof Parameters) {
						const parameters: Parameters = cur.parameters;
						chosenVariant = parameters.validate(parsedArguments, stateInfo);
					}

					return {
						parsed: parsedArguments,
						variant: chosenVariant,
						lastAccess: Date.now(),
					};
				});

				const parsedArguments = cacheEntry.parsed;
				const highestVariant = cacheEntry.variant;

				for (let i = 0; i < parsedArguments.errors.length; i++) {
					let error = parsedArguments.errors[i];
					d.push({
						severity: vscode.DiagnosticSeverity.Error,
						range: error.range,
						message: error.message || "Unknown argument parsing failure",
						source: 'sp0-ex',
						code: 107,
					});
				}

				for (let i = 0; i < parsedArguments.warnings.length; i++) {
					const warning = parsedArguments.warnings[i];
					d.push({
						severity: vscode.DiagnosticSeverity.Warning,
						range: warning.range,
						message: warning.message || "Unknown argument parsing error",
						source: `sp0-ex`,
						code: 112,
					});
				}

				if (vscode.workspace.getConfiguration("twee3LanguageTools.spindle-0.error").get("parameterValidation") && highestVariant !== null && cur.parameters instanceof Parameters) {
					const parameters: Parameters = cur.parameters;
					if (highestVariant.variantIndex === null) {
						if (parameters.isEmpty()) {
							if (parsedArguments.arguments.length > 0) {
								let range = new vscode.Range(
									parsedArguments.arguments[0].range.start,
									parsedArguments.arguments[parsedArguments.arguments.length - 1].range.end
								);
								d.push({
									severity: vscode.DiagnosticSeverity.Error,
									range,
									message: `Expected no arguments, got ${parsedArguments.arguments.length} argument(s).`,
									source: `sp0-ex`,
									code: 108,
								});
							}
						}
					} else {
						// Delimiter width = 1 for Spindle's `}`
						const endRange = new vscode.Range(el.range.end.translate(0, -('}').length), el.range.end);

						for (let i = 0; i < highestVariant.info.errors.length; i++) {
							const error: ArgumentError = highestVariant.info.errors[i];
							const arg: Arg | undefined = parsedArguments.arguments[error.index];
							let range: vscode.Range;
							if (arg === undefined) {
								range = endRange;
							} else {
								range = arg.range;
							}
							d.push({
								severity: vscode.DiagnosticSeverity.Error,
								range,
								message: error.error.message,
								source: `sp0-ex`,
								code: 109,
							});
						}

						for (let i = 0; i < highestVariant.info.warnings.length; i++) {
							const warning: ArgumentWarning = highestVariant.info.warnings[i];
							const arg: Arg | undefined = parsedArguments.arguments[warning.index];
							let range: vscode.Range;
							if (arg === undefined) {
								range = endRange;
							} else {
								range = arg.range;
							}
							d.push({
								severity: vscode.DiagnosticSeverity.Warning,
								range,
								message: warning.warning.message,
								source: `sp0-ex`,
								code: 110,
							});
						}

						if (highestVariant.info.errors.length === 0 && parsedArguments.arguments.length > highestVariant.info.argIndex) {
							const exceedingArgs = parsedArguments.arguments
								.slice(highestVariant.info.argIndex);
							const start = exceedingArgs[0].range.start;
							const end = exceedingArgs[exceedingArgs.length - 1].range.end;
							const range = new vscode.Range(start, end);
							d.push({
								severity: vscode.DiagnosticSeverity.Error,
								range,
								message: `Too many arguments for variant '#${highestVariant.variantIndex}'`,
								source: `sp0-ex`,
								code: 111,
							})
						}
					}
				}
			}
		} else if (vscode.workspace.getConfiguration("twee3LanguageTools.spindle-0.warning").get("undefinedMacro")) {
			d.push({
				severity: vscode.DiagnosticSeverity.Warning,
				range: el.range,
				message: `\nUnrecognized macro/widget! '${el.name}' has not been defined in config files!\n\n`,
				source: 'sp0-ex',
				code: 100
			});
		}
	});

	// Passage reference validation
	if (vscode.workspace.getConfiguration("twee3LanguageTools.spindle-0.warning").get("brokenPassageLink")) {
		const passages = getWorkspacePassages(ctx);
		const passageNames = new Set(passages.map(p => p.name));
		const text = document.getText();

		// Check [[passage]] links
		const passageLinkRegex = /\[\[(?:([^\]|<>]*?)(?:\||->))?([^\]|<>]*?)(?:<-[^\]]*?)?\]\]/g;
		let linkMatch: RegExpExecArray | null;
		while ((linkMatch = passageLinkRegex.exec(text)) !== null) {
			const targetName = (linkMatch[2] || linkMatch[1])?.trim();
			if (targetName && !passageNames.has(targetName)) {
				const startPos = document.positionAt(linkMatch.index + linkMatch[0].indexOf(targetName));
				const endPos = document.positionAt(linkMatch.index + linkMatch[0].indexOf(targetName) + targetName.length);
				d.push({
					severity: vscode.DiagnosticSeverity.Warning,
					range: new vscode.Range(startPos, endPos),
					message: `Passage "${targetName}" not found in workspace.`,
					source: "spindle-0",
					code: 300
				});
			}
		}

		// Check {goto "passage"} and {include "passage"}
		const gotoRegex = /\{(?:goto|include)\s+"([^"]+)"\s*\}/gi;
		let gotoMatch: RegExpExecArray | null;
		while ((gotoMatch = gotoRegex.exec(text)) !== null) {
			const targetName = gotoMatch[1]?.trim();
			if (targetName && !passageNames.has(targetName)) {
				const nameStart = gotoMatch.index + gotoMatch[0].indexOf(`"${targetName}"`) + 1;
				const startPos = document.positionAt(nameStart);
				const endPos = document.positionAt(nameStart + targetName.length);
				d.push({
					severity: vscode.DiagnosticSeverity.Warning,
					range: new vscode.Range(startPos, endPos),
					message: `Passage "${targetName}" not found in workspace.`,
					source: "spindle-0",
					code: 300
				});
			}
		}

		// Check {link "text" "passage"} and {button "text" "passage"}
		const twoArgRegex = /\{(?:link|button)\s+"[^"]*"\s+"([^"]+)"\s*\}/gi;
		let twoArgMatch: RegExpExecArray | null;
		while ((twoArgMatch = twoArgRegex.exec(text)) !== null) {
			const targetName = twoArgMatch[1]?.trim();
			if (targetName && !passageNames.has(targetName)) {
				const nameStart = twoArgMatch.index + twoArgMatch[0].lastIndexOf(`"${targetName}"`) + 1;
				const startPos = document.positionAt(nameStart);
				const endPos = document.positionAt(nameStart + targetName.length);
				d.push({
					severity: vscode.DiagnosticSeverity.Warning,
					range: new vscode.Range(startPos, endPos),
					message: `Passage "${targetName}" not found in workspace.`,
					source: "spindle-0",
					code: 300
				});
			}
		}
	}

	// Widget argument count validation
	if (vscode.workspace.getConfiguration("twee3LanguageTools.spindle-0.warning").get("widgetArgumentCount")) {
		const widgets = getWidgets();
		const collectedMacros = (await collectCache.get(document))?.macros || [];

		for (const el of collectedMacros) {
			if (!el.open) continue;
			const widget = widgets.get(el.name);
			if (!widget || widget.parameters.length === 0) continue;

			const macroLine = document.lineAt(el.range.start.line).text;
			const macroText = macroLine.substring(el.range.start.character, el.range.end.character);
			const nameEnd = macroText.indexOf(el.name) + el.name.length;
			const argsText = macroText.substring(nameEnd).replace(/^\s+/, '').replace(/\}$/, '').trim();

			if (!argsText) {
				if (widget.parameters.length > 0) {
					d.push({
						severity: vscode.DiagnosticSeverity.Warning,
						range: el.range,
						message: `Widget "${el.name}" expects ${widget.parameters.length} argument(s), got 0.`,
						source: "spindle-0",
						code: 301
					});
				}
				continue;
			}

			const argCount = argsText.split(',').length;
			if (argCount !== widget.parameters.length) {
				d.push({
					severity: vscode.DiagnosticSeverity.Warning,
					range: el.range,
					message: `Widget "${el.name}" expects ${widget.parameters.length} argument(s), got ${argCount}.`,
					source: "spindle-0",
					code: 301
				});
			}
		}
	}

	return d;
};

/**
 * Provides hover information for macros.
 * Spindle delimiter width = 1 (`{` and `}`)
 */
export const hover = async function (document: vscode.TextDocument, position: vscode.Position, token: vscode.CancellationToken): Promise<vscode.Hover | null> {
	if (token.isCancellationRequested) return null;

	const collected = await collectCache.get(document);
	const macroDefinitions = await macroList();

	const brace_end_length = '}'.length;

	for (let i = 0; i < collected.macros.length; i++) {
		const macro = collected.macros[i];
		const macroDefinition = macroDefinitions[macro.name];
		if (!macroDefinition) continue;

		let contained_in = false;
		if (!macroDefinition.container || macro.open) {
			const start_range = new vscode.Range(macro.range.start, macro.range.start.translate(0, '{'.length + (macro.cssPrefix?.length ? macro.cssPrefix.length + 1 : 0) + macro.name.length));
			const end_range = new vscode.Range(macro.range.end.translate(0, -brace_end_length), macro.range.end);
			contained_in = start_range.contains(position) || end_range.contains(position);
		} else if (macroDefinition.container && !macro.open) {
			contained_in = macro.range.contains(position);
		}

		if (contained_in && Object.prototype.hasOwnProperty.call(macroDefinitions, macro.name)) {
			let macroDefinition = macroDefinitions[macro.name];
			if (macroDefinition.description instanceof vscode.MarkdownString || typeof macroDefinition.description === "string") {
				return new vscode.Hover(macroDefinition.description);
			} else {
				return null;
			}
		}
	}

	return null;
}

export const definition = async function (ctx: vscode.ExtensionContext, document: vscode.TextDocument, position: vscode.Position, token: vscode.CancellationToken): Promise<vscode.Definition | vscode.LocationLink[] | null> {
	if (token.isCancellationRequested) return null;

	const collected = await collectUncached(document.getText());

	const selectedMacro: any = collected.macros.filter(m => {
		return (m.open && new vscode.Range(m.range.start, collected.macros[m.pair].range.end).contains(position)) ||
			m.range.contains(position);
	})?.pop();

	if (selectedMacro == null)
		return null;

	return findMacro(selectedMacro.name, token);
}

export const definitionConfig = async function (ctx: vscode.ExtensionContext, document: vscode.TextDocument, position: vscode.Position, token: vscode.CancellationToken): Promise<vscode.Definition | vscode.LocationLink[] | null> {
	if (token.isCancellationRequested) return null;

	const currentLine = document.getText(new vscode.Range(position.line, 0, position.line+1,0));
	const search = /\w+/g;
	let foundWord;
	while ((foundWord = search.exec(currentLine)) !== null) {
		if (search.lastIndex < position.character || search.lastIndex - foundWord[0].length > position.character)
			foundWord = null;
		else break;
	}
	if (foundWord == null) return null;

	return findMacro(foundWord[0], token);
}

export const findMacro = async function (macro: string, token: vscode.CancellationToken): Promise<vscode.Definition | vscode.LocationLink[] | null> {
	if (!macro)
		return null;

	let files = await vscode.workspace.findFiles("**/*.{js,twee,tw}", "**/{node_modules,.git}/**");
	// Search for Spindle widget definitions
	const regex = new RegExp(`\\{widget\\s+["']?${macro}["']?`, 'i');
	return new Promise(searchDone => {
		files.map(file => {
			return vscode.workspace.fs.readFile(file)
				.then((c: Uint8Array) => {
					if (token.isCancellationRequested) return null;
					const s = Buffer.from(c).toString("utf-8");
					const pos = s.match(regex);
					if (pos == null) return null;
					const lines = s.substring(0, pos.index).match(/\n/g)?.length ?? 0;

					return searchDone(new vscode.Location(file, new vscode.Position(lines, 0)));
			});
		});
	});
}

export const updateDecorations = async function (ctx: vscode.ExtensionContext, editor: vscode.TextEditor) {
	interface MacroData {
		el: macro,
		def: macroDef
	}

	if (!vscode.workspace.getConfiguration("twee3LanguageTools.spindle-0").get("definedMacroDecorations")) {
		return;
	}

	let collected = await collectCache.get(editor.document);
	let macroDefinitions = await macroList();

	await clearDecorations(ctx, editor);

	let entries: (MacroData | null)[] = collected.macros.map(el => {
		let def: macroDef = macroDefinitions[el.name];
		return {el, def};
	})
	.filter(v => v.def !== undefined)
	.filter(v => v.def.decoration_type !== undefined);

	let hasEntries = entries.length !== 0;
	while (hasEntries) {
		let active: vscode.Range[] = [];
		let target: string | undefined = undefined;
		let dec_type: vscode.TextEditorDecorationType | undefined = undefined;
		for (let i = 0; i < entries.length; i++) {
			let entry = entries[i];
			if (target === undefined) {
				if (entry !== null) {
					target = entry.def.name;
					dec_type = entry.def.decoration_type;
				}
			}

			if (entry === null) {
				continue;
			}

			if (entry.def.name === target) {
				active.push(entry.el.range);
				entries[i] = null;
			}
		}

		if (dec_type) {
			editor.setDecorations(dec_type, active)
		}

		if (target === undefined) {
			hasEntries = false;
		}
	}
}

export const clearDecorations = async function(ctx: vscode.ExtensionContext, editor: vscode.TextEditor) {
	let macroDefinitions = await macroList();
	for (let key in macroDefinitions) {
		let macro = macroDefinitions[key];
		if (macro.decoration_type) {
			editor.setDecorations(macro.decoration_type, []);
		}
	}
}
