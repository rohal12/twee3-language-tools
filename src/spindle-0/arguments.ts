import * as vscode from 'vscode';
import { Passage } from '../passage';
import { macro, macroDef } from "./macros";
import { evalPassageId, Evaluatable, evaluateString, notSpaceRegex, settingsSetupAccessRegexp, spaceRegex, StateInfo, varTestRegexp, Warning } from './validation';

// Adapted from sugarcube-2/arguments.ts for Spindle story format.
// Key change: varTestRegexp includes @ sigil.

type LexerState<T> = (lexer: Lexer<T>) => null | LexerState<T>;
interface LexerEntry<T> {
	type: T,
	text: string,
	start: number,
	position: number,
}
interface LexerError<T> extends LexerEntry<T> {
	message: string,
}
type LexerItem<T> = LexerEntry<T> | LexerError<T>;

type EOFT = -1;
const EOF: EOFT = -1;
class Lexer<T> {
	readonly source: string;
	state: LexerState<T> | null;
	start: number = 0;
	pos: number = 0;
	depth: number = 0;
	items: LexerItem<T>[] = [];
	data: Record<string, any> = {};

	constructor(source: string, initial: LexerState<T>) {
		this.source = source;
		this.state = initial;
	}

	run(): LexerItem<T>[] {
		while (this.state !== null) {
			this.state = this.state(this);
		}
		return this.items;
	}

	next(): EOFT | string {
		let ch = this.peek();
		this.pos++;
		return ch;
	}

	peek(): EOFT | string {
		if (this.pos >= this.source.length) {
			return EOF;
		}
		return this.source[this.pos];
	}

	backup(num?: number) {
		this.pos -= num || 1;
	}

	forward(num?: number) {
		this.pos += num || 1;
	}

	ignore() {
		this.start = this.pos;
	}

	accept(valid: string): boolean {
		const ch = this.next();
		if (ch === EOF) {
			return false;
		} else if (valid.includes(ch as string)) {
			return true;
		} else {
			this.backup();
			return false;
		}
	}

	acceptRun(valid: string) {
		for (; ;) {
			const ch = this.next();
			if (ch === EOF) {
				return;
			} else if (!valid.includes(ch as string)) {
				break;
			}
		}
		this.backup();
	}

	emit(type: T) {
		this.items.push({
			type,
			text: this.source.slice(this.start, this.pos),
			start: this.start,
			position: this.pos,
		});
		this.start = this.pos;
	}

	error(type: T, message: string): null {
		this.items.push({
			type,
			message,
			text: this.source.slice(this.start, this.pos),
			start: this.start,
			position: this.pos,
		});
		return null;
	}
}

export interface ParsedArguments {
	errors: ArgumentParseError[],
	warnings: ArgumentParseWarning[],
	arguments: Arg[],
}
export enum ArgumentParseErrorKind {
	Failure,
	SquareBracketFailure,
	SquareBracketExpectedCharacter,
}
export interface ArgumentParseError {
	kind: ArgumentParseErrorKind,
	message?: string,
	range: vscode.Range,
}
export enum ArgumentParseWarningKind {
	InvalidPassageName,
}
export interface ArgumentParseWarning {
	kind: ArgumentParseWarningKind,
	message?: string,
	range: vscode.Range,
}

export enum ArgType {
	Link,
	Image,
	Variable,
	SettingsSetupAccess,
	Null,
	Undefined,
	True,
	False,
	NaN,
	Number,
	Bareword,
	EmptyExpression,
	Expression,
	String,
}
export type Arg = LinkArgument | ImageArgument | VariableArgument | SettingsSetupAccessArgument | LoneArg<ArgType.Null> | LoneArg<ArgType.Undefined> | LoneArg<ArgType.True> | LoneArg<ArgType.False> | LoneArg<ArgType.NaN> | NumberArgument | BarewordArgument | LoneArg<ArgType.EmptyExpression> | ExpressionArgument | StringArgument;
type LoneArg<T> = { type: T, range: vscode.Range, };
export interface LinkArgument {
	type: ArgType.Link,
	range: vscode.Range,
	passage?: Evaluatable<string, string>,
	syntax: LinkSyntax,
	text?: string,
	setter?: string,
}
export enum LinkSyntax {
	Wiki,
	Pretty,
}
export interface ImageArgument {
	type: ArgType.Image,
	range: vscode.Range,
	image: string,
	passage?: Evaluatable<string, string>,
	align?: 'left' | 'right',
	title?: string,
	setter?: string,
}
export interface VariableArgument {
	type: ArgType.Variable,
	variable: string,
	range: vscode.Range,
}
export interface SettingsSetupAccessArgument {
	type: ArgType.SettingsSetupAccess,
	access: string,
	range: vscode.Range,
}
export interface NumberArgument {
	type: ArgType.Number,
	value: number,
	range: vscode.Range,
}
export interface BarewordArgument {
	type: ArgType.Bareword,
	value: string,
	range: vscode.Range,
}
export interface ExpressionArgument {
	type: ArgType.Expression,
	expression: string,
	range: vscode.Range,
}
export interface StringArgument {
	type: ArgType.String,
	text: string,
	range: vscode.Range,
}

/**
 * Acquire a range over the macro's arguments.
 * For Spindle: delimiter width is 1 (`{` and `}`)
 */
export function makeMacroArgumentsRange(macro: macro): vscode.Range {
	if (!macro.open) {
		throw new Error("Expected opening macro to parse arguments of.");
	}

	// '{' + optional css prefix + macro name
	const afterMacroName = macro.range.start.translate(0, '{'.length + (macro.cssPrefix?.length || 0) + macro.name.length);
	const beforeMacroClose = macro.range.end.translate(0, -('}'.length));
	return new vscode.Range(afterMacroName, beforeMacroClose);
}

export type UnparsedMacroArguments = string;

/**
 * Parses the arguments passed into a ParsedArguments structure.
 * Adapted from SC2 for Spindle syntax.
 */
export function parseArguments(source: UnparsedMacroArguments, lexRange: vscode.Range, macro: macro, macroDefinition: macroDef, state: StateInfo): ParsedArguments {
	function makeRange(item: LexerItem<MacroParse.Item>): vscode.Range {
		let start = lexRange.start.translate(0, item.start);
		let end = lexRange.start.translate(0, item.position);
		return new vscode.Range(start, end);
	}

	function makeError(kind: ArgumentParseErrorKind, item: LexerItem<MacroParse.Item>, message: string): ArgumentParseError {
		return {
			kind,
			message,
			range: makeRange(item),
		};
	}

	let args: ParsedArguments = {
		errors: [],
		warnings: [],
		arguments: [],
	};

	const lexer: Lexer<MacroParse.Item> = new Lexer(source, MacroParse.lexSpace);
	const items = lexer.run();
	loop: for (let i = 0; i < items.length; i++) {
		let item = items[i];
		let arg = item.text;
		let range = makeRange(item);

		switch (item.type) {
			case MacroParse.Item.Error:
				args.errors.push(makeError(ArgumentParseErrorKind.Failure, item, `unable to parse macro argument: "${arg}": ${(item as LexerError<MacroParse.Item>).message}`));
				break loop;
			case MacroParse.Item.Bareword:
				if (varTestRegexp.test(arg)) {
					args.arguments.push({
						type: ArgType.Variable,
						variable: arg,
						range,
					});
				} else if (settingsSetupAccessRegexp.test(arg)) {
					args.arguments.push({
						type: ArgType.SettingsSetupAccess,
						access: arg,
						range,
					});
				} else if (arg === 'null') {
					args.arguments.push({ type: ArgType.Null, range });
				} else if (arg === 'undefined') {
					args.arguments.push({ type: ArgType.Undefined, range });
				} else if (arg === 'true') {
					args.arguments.push({ type: ArgType.True, range });
				} else if (arg === 'false') {
					args.arguments.push({ type: ArgType.False, range });
				} else if (arg === 'NaN') {
					args.arguments.push({ type: ArgType.NaN, range });
				} else {
					const argAsNum = Number(arg);
					if (!Number.isNaN(argAsNum)) {
						args.arguments.push({ type: ArgType.Number, value: argAsNum, range });
					} else {
						args.arguments.push({ type: ArgType.Bareword, value: arg, range });
					}
				}
				break;
			case MacroParse.Item.Expression:
				arg = arg.slice(1, -1).trim();
				if (arg === '') {
					args.arguments.push({ type: ArgType.EmptyExpression, range });
				} else {
					args.arguments.push({ type: ArgType.Expression, expression: arg, range });
				}
				break;
			case MacroParse.Item.String:
				arg = arg.slice(1, -1);
				args.arguments.push({ type: ArgType.String, text: arg, range });
				break;
			case MacroParse.Item.SquareBracket:
				{
					const markup = parseSquareBracketedMarkup({
						source: arg,
						matchStart: 0,
					});

					if (markup.hasOwnProperty('error')) {
						args.errors.push(makeError(ArgumentParseErrorKind.SquareBracketFailure, item, markup.error as string));
						break loop;
					}
					if (markup.position < arg.length) {
						args.errors.push(makeError(ArgumentParseErrorKind.SquareBracketExpectedCharacter, item, `unable to parse macro argument "${arg}": unexpected character(s) "${arg.slice(markup.position)}"(pos: ${markup.position})`));
						break loop;
					}

					if (markup.isLink) {
						let arg: LinkArgument = {
							type: ArgType.Link,
							syntax: LinkSyntax.Wiki,
							range,
						};
						if (markup.hasOwnProperty('text')) {
							arg.text = markup.text;
							arg.syntax = LinkSyntax.Pretty;
						}
						if (markup.setter) {
							arg.setter = markup.setter;
						}
						if (markup.link) {
							arg.passage = checkPassageId(state.passages, markup.link as string, range, args.warnings);
						}
						args.arguments.push(arg);
					} else if (markup.isImage) {
						let arg: ImageArgument = {
							type: ArgType.Image,
							image: markup.source as string,
							range,
						};
						if (markup.hasOwnProperty('align')) {
							arg.align = markup.align;
						}
						if (markup.hasOwnProperty('text')) {
							arg.title = markup.text;
						}
						if (markup.hasOwnProperty('link')) {
							arg.passage = checkPassageId(state.passages, markup.link as string, range, args.warnings);
						}
						if (markup.hasOwnProperty('setter')) {
							arg.setter = markup.setter;
						}
						args.arguments.push(arg);
					}
				}
				break;
		}
	}
	return args;
}

function checkPassageId(passages: Passage[], passage: string, range: vscode.Range, warningsOutput: ArgumentParseWarning[]): Evaluatable<string, string> {
	const argPassage = evalPassageId(passages, passage);
	if (argPassage.isEvaluated) {
		if (!passages.find(passage => passage.name === argPassage.value)) {
			warningsOutput.push({
				kind: ArgumentParseWarningKind.InvalidPassageName,
				message: `Nonexistent passage: "${argPassage.value}"`,
				range,
			});
		}
	}
	return argPassage;
}


interface MarkupInput {
	source: string,
	matchStart: number,
}

interface MarkupData {
	error?: string,
	isImage: boolean,
	isLink: boolean,
	align?: 'left' | 'right',
	position: number,
	forceInternal?: boolean,
	link?: string,
	setter?: string,
	source?: string,
	text?: string,
}

function parseSquareBracketedMarkup(w: MarkupInput): MarkupData {
	const lexer = new Lexer(w.source, SquareBracketParsing.lexLeftMeta);
	lexer.start = lexer.pos = w.matchStart;

	const markup: Partial<MarkupData> = {
		isImage: false,
		isLink: false,
	};
	const items = lexer.run();
	const last = items[items.length - 1];

	if (last && last.type === SquareBracketParsing.Item.Error) {
		markup.error = (last as LexerError<SquareBracketParsing.Item>).message;
	} else {
		items.forEach(item => {
			const text = item.text.trim();

			switch (item.type) {
				case SquareBracketParsing.Item.ImageMeta:
					markup.isImage = true;
					if (text[1] === '<') {
						markup.align = 'left';
					} else if (text[1] === '>') {
						markup.align = 'right';
					}
					break;
				case SquareBracketParsing.Item.LinkMeta:
					markup.isLink = true;
					break;
				case SquareBracketParsing.Item.Link:
					if (text[0] === '~') {
						markup.forceInternal = true;
						markup.link = text.slice(1);
					} else {
						markup.link = text;
					}
					break;
				case SquareBracketParsing.Item.Setter:
					markup.setter = text;
					break;
				case SquareBracketParsing.Item.Source:
					markup.source = text;
					break;
				case SquareBracketParsing.Item.Text:
					markup.text = text;
					break;
			}
		});
	}

	markup.position = lexer.pos;
	return markup as MarkupData;
}


namespace MacroParse {
	export enum Item {
		Error,
		Bareword,
		Expression,
		String,
		SquareBracket,
	};

	function slurpQuote(lexer: Lexer<Item>, endQuote: string): EOFT | number {
		for (; ;) {
			let next = lexer.next();
			if (next === '\\') {
				const ch = lexer.next();
				if (ch !== EOF && ch !== '\n') {
					continue;
				}
			} else if (next === EOF) {
				return EOF;
			} else if (next === '\n' && endQuote !== '`') {
				return EOF;
			} else if (next === endQuote) {
				break;
			}
		}
		return lexer.pos;
	}

	export function lexSpace(lexer: Lexer<Item>): LexerState<Item> | null {
		const offset = lexer.source.slice(lexer.pos).search(notSpaceRegex);

		if (offset === EOF) {
			return null;
		} else if (offset !== 0) {
			lexer.pos += offset;
			lexer.ignore();
		}

		switch (lexer.next()) {
			case '`':
				return lexExpression;
			case '"':
				return lexDoubleQuote;
			case "'":
				return lexSingleQuote;
			case '[':
				return lexSquareBracket;
			default:
				return lexBareword;
		}
	}

	function lexExpression(lexer: Lexer<Item>): LexerState<Item> | null {
		if (slurpQuote(lexer, '`') === EOF) {
			return lexer.error(Item.Error, 'unterminated backquote expression');
		}
		lexer.emit(Item.Expression);
		return lexSpace;
	}

	function lexDoubleQuote(lexer: Lexer<Item>): LexerState<Item> | null {
		if (slurpQuote(lexer, '"') === EOF) {
			return lexer.error(Item.Error, 'unterminated double quoted string');
		}
		lexer.emit(Item.String);
		return lexSpace;
	}

	function lexSingleQuote(lexer: Lexer<Item>): LexerState<Item> | null {
		if (slurpQuote(lexer, "'") === EOF) {
			return lexer.error(Item.Error, 'unterminated single quoted string');
		}
		lexer.emit(Item.String);
		return lexSpace;
	}

	function lexSquareBracket(lexer: Lexer<Item>): LexerState<Item> | null {
		const imgMeta = '<>IiMmGg';
		let what;

		if (lexer.accept(imgMeta)) {
			what = 'image';
			lexer.acceptRun(imgMeta);
		} else {
			what = 'link';
		}

		if (!lexer.accept('[')) {
			return lexer.error(Item.Error, `malformed ${what} markup`);
		}

		lexer.depth = 2;

		loop: for (; ;) {
			switch (lexer.next()) {
				case '\\':
					{
						const ch = lexer.next();
						if (ch !== EOF && ch !== '\n') {
							break;
						}
					}
				/* falls through */
				case EOF:
				case '\n':
					return lexer.error(Item.Error, `unterminated ${what} markup`);
				case '[':
					++lexer.depth;
					break;
				case ']':
					--lexer.depth;
					if (lexer.depth < 0) {
						return lexer.error(Item.Error, "unexpected right square bracket ']'");
					}
					if (lexer.depth === 1) {
						if (lexer.next() === ']') {
							--lexer.depth;
							break loop;
						}
						lexer.backup();
					}
					break;
			}
		}

		lexer.emit(Item.SquareBracket);
		return lexSpace;
	}

	function lexBareword(lexer: Lexer<Item>): LexerState<Item> | null {
		const offset = lexer.source.slice(lexer.pos).search(spaceRegex);
		lexer.pos = offset === EOF ? lexer.source.length : lexer.pos + offset;
		lexer.emit(Item.Bareword);
		return offset === EOF ? null : lexSpace;
	}
}


namespace SquareBracketParsing {
	export enum Item {
		Error,
		DelimLTR,
		DelimRTL,
		InnerMeta,
		ImageMeta,
		LinkMeta,
		Link,
		RightMeta,
		Setter,
		Source,
		Text
	}
	enum Delim {
		None,
		LTR,
		RTL
	}

	function slurpQuote(lexer: Lexer<Item>, endQuote: string): EOFT | number {
		loop: for (; ;) {
			switch (lexer.next()) {
				case '\\':
					{
						const ch = lexer.next();
						if (ch !== EOF && ch !== '\n') {
							break;
						}
					}
				/* falls through */
				case EOF:
				case '\n':
					return EOF;
				case endQuote:
					break loop;
			}
		}
		return lexer.pos;
	}

	export function lexLeftMeta(lexer: Lexer<Item>) {
		if (!lexer.accept('[')) {
			return lexer.error(Item.Error, 'malformed square-bracketed markup');
		}

		if (lexer.accept('[')) {
			lexer.data.isLink = true;
			lexer.emit(Item.LinkMeta);
		} else {
			lexer.accept('<>');
			if (!lexer.accept('Ii') || !lexer.accept('Mm') || !lexer.accept('Gg') || !lexer.accept('[')) {
				return lexer.error(Item.Error, 'malformed square-bracketed markup');
			}
			lexer.data.isLink = false;
			lexer.emit(Item.ImageMeta);
		}

		lexer.depth = 2;
		return lexCoreComponents;
	}

	function lexCoreComponents(lexer: Lexer<Item>) {
		const what = lexer.data.isLink ? 'link' : 'image';
		let delim = Delim.None;

		for (; ;) {
			switch (lexer.next()) {
				case EOF:
				case '\n':
					return lexer.error(Item.Error, `unterminated ${what} markup`);
				case '"':
					if (slurpQuote(lexer, '"') === EOF) {
						return lexer.error(Item.Error, `unterminated double quoted string in ${what} markup`);
					}
					break;
				case '|':
					if (delim === Delim.None) {
						delim = Delim.LTR;
						lexer.backup();
						lexer.emit(Item.Text);
						lexer.forward();
						lexer.emit(Item.DelimLTR);
					}
					break;
				case '-':
					if (delim === Delim.None && lexer.peek() === '>') {
						delim = Delim.LTR;
						lexer.backup();
						lexer.emit(Item.Text);
						lexer.forward(2);
						lexer.emit(Item.DelimLTR);
					}
					break;
				case '<':
					if (delim === Delim.None && lexer.peek() === '-') {
						delim = Delim.RTL;
						lexer.backup();
						lexer.emit(lexer.data.isLink ? Item.Link : Item.Source);
						lexer.forward(2);
						lexer.emit(Item.DelimRTL);
					}
					break;
				case '[':
					++lexer.depth;
					break;
				case ']':
					--lexer.depth;
					if (lexer.depth === 1) {
						switch (lexer.peek()) {
							case '[':
								++lexer.depth;
								lexer.backup();
								if (delim === Delim.RTL) {
									lexer.emit(Item.Text);
								} else {
									lexer.emit(lexer.data.isLink ? Item.Link : Item.Source);
								}
								lexer.forward(2);
								lexer.emit(Item.InnerMeta);
								return lexer.data.isLink ? lexSetter : lexImageLink;
							case ']':
								--lexer.depth;
								lexer.backup();
								if (delim === Delim.RTL) {
									lexer.emit(Item.Text);
								} else {
									lexer.emit(lexer.data.isLink ? Item.Link : Item.Source);
								}
								lexer.forward(2);
								lexer.emit(Item.RightMeta);
								return null;
							default:
								return lexer.error(Item.Error, `malformed ${what} markup`);
						}
					}
					break;
			}
		}
	}

	function lexImageLink(lexer: Lexer<Item>) {
		const what = lexer.data.isLink ? 'link' : 'image';

		for (; ;) {
			switch (lexer.next()) {
				case EOF:
				case '\n':
					return lexer.error(Item.Error, `unterminated ${what} markup`);
				case '"':
					if (slurpQuote(lexer, '"') === EOF) {
						return lexer.error(Item.Error, `unterminated double quoted string in ${what} markup link component`);
					}
					break;
				case '[':
					++lexer.depth;
					break;
				case ']':
					--lexer.depth;
					if (lexer.depth === 1) {
						switch (lexer.peek()) {
							case '[':
								++lexer.depth;
								lexer.backup();
								lexer.emit(Item.Link);
								lexer.forward(2);
								lexer.emit(Item.InnerMeta);
								return lexSetter;
							case ']':
								--lexer.depth;
								lexer.backup();
								lexer.emit(Item.Link);
								lexer.forward(2);
								lexer.emit(Item.RightMeta);
								return null;
							default:
								return lexer.error(Item.Error, `malformed ${what} markup`);
						}
					}
					break;
			}
		}
	}

	function lexSetter(lexer: Lexer<Item>) {
		const what = lexer.data.isLink ? 'link' : 'image';

		for (; ;) {
			switch (lexer.next()) {
				case EOF:
				case '\n':
					return lexer.error(Item.Error, `unterminated ${what} markup`);
				case '"':
					if (slurpQuote(lexer, '"') === EOF) {
						return lexer.error(Item.Error, `unterminated double quoted string in ${what} markup setter component`);
					}
					break;
				case "'":
					if (slurpQuote(lexer, "'") === EOF) {
						return lexer.error(Item.Error, `unterminated single quoted string in ${what} markup setter component`);
					}
					break;
				case '[':
					++lexer.depth;
					break;
				case ']':
					--lexer.depth;
					if (lexer.depth === 1) {
						if (lexer.peek() !== ']') {
							return lexer.error(Item.Error, `malformed ${what} markup`);
						}
						--lexer.depth;
						lexer.backup();
						lexer.emit(Item.Setter);
						lexer.forward(2);
						lexer.emit(Item.RightMeta);
						return null;
					}
					break;
			}
		}
	}
}
