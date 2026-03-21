import * as vscode from 'vscode';
import * as yaml from 'yaml';
import { readFile, writeFile } from '../file-ops';
import { macroRegex, macroDef, macro, collectCache, macroList, MacroName } from './macros';
import { tabstring } from '../utils';
import { LanguageID } from './configuration';
import { DIAG_NO_STORY_VARIABLES, DIAG_UNDECLARED_VARIABLE, findStoryVariablesPassage } from './variables';

export class Unrecognized implements vscode.CodeActionProvider {
	public static readonly providedCodeActionKinds = [
		vscode.CodeActionKind.QuickFix
	];

	public async provideCodeActions(document: vscode.TextDocument, _range: vscode.Range, context: vscode.CodeActionContext): Promise<vscode.CodeAction[]> {
		const collected = await collectCache.get(document);
		let newMacros = new Map<string, macroDef>();

		context.diagnostics
			.filter(el => el.code === 100)
			.forEach(el => {
				const text = document.getText(el.range);
				const execArr = macroRegex.exec(text);
				if (execArr) {
					const macroName = execArr[3]?.toLowerCase();

					if (macroName && !newMacros.has(macroName)) newMacros.set(macroName, {
						name: macroName
					});
				}
			});

		return Array.from(newMacros).map(el => this.createCommandCodeAction(el[1], collected));
	}

	private createCommandCodeAction(def: macroDef, collected: any): vscode.CodeAction {
		if (collected.macros.some((el: macro) => el.name === def.name && !el.open)) def.container = true;
		const fix = new vscode.CodeAction(`Add to definitions`, vscode.CodeActionKind.QuickFix);
		fix.command = {
			command: "twee3LanguageTools.sp0.defineMacro",
			title: "Add macro to definitions",
			tooltip: "Will add the definition to 't3lt.twee-config.yml'.",
			arguments: [
				def.name,
				def
			]
		}
		return fix;
	}
}

export class UndeclaredVariable implements vscode.CodeActionProvider {
	public static readonly providedCodeActionKinds = [
		vscode.CodeActionKind.QuickFix
	];

	public async provideCodeActions(document: vscode.TextDocument, _range: vscode.Range, context: vscode.CodeActionContext): Promise<vscode.CodeAction[]> {
		const actions: vscode.CodeAction[] = [];

		// Handle "no StoryVariables passage" diagnostic
		const noPassageDiags = context.diagnostics.filter(el => el.code === DIAG_NO_STORY_VARIABLES);
		if (noPassageDiags.length > 0) {
			const fix = new vscode.CodeAction(`Create StoryVariables passage`, vscode.CodeActionKind.QuickFix);
			fix.command = {
				command: "twee3LanguageTools.sp0.createStoryVariables",
				title: "Create StoryVariables passage",
				tooltip: "Will create a StoryVariables passage in the current file.",
				arguments: [document.uri]
			};
			actions.push(fix);
		}

		// Handle "undeclared variable" diagnostics
		const undeclaredDiags = context.diagnostics.filter(el => el.code === DIAG_UNDECLARED_VARIABLE);
		const seen = new Set<string>();
		for (const diag of undeclaredDiags) {
			const text = document.getText(diag.range);
			// Extract base variable name (strip $ and dot notation)
			const match = /^\$([A-Za-z_$][\w$]*)/.exec(text);
			if (match && !seen.has(match[1])) {
				const varName = match[1];
				seen.add(varName);
				const fix = new vscode.CodeAction(`Add '$${varName}' to StoryVariables`, vscode.CodeActionKind.QuickFix);
				fix.command = {
					command: "twee3LanguageTools.sp0.declareVariable",
					title: `Add $${varName} to StoryVariables`,
					tooltip: "Will prompt for a default value and add the variable to StoryVariables.",
					arguments: [varName]
				};
				actions.push(fix);
			}
		}

		return actions;
	}
}

/**
 * Command: Create a StoryVariables passage.
 * If a StoryData passage exists, creates StoryVariables right after it.
 * Otherwise creates it at the top of the file containing StoryData, or the first twee file.
 */
export const createStoryVariablesCommand = async (ctx: vscode.ExtensionContext, fileUri?: vscode.Uri) => {
	const passages = ctx.workspaceState.get("passages", []) as any[];
	const storyDataPassage = passages.find((p: any) => p.name === 'StoryData');

	let targetUri: vscode.Uri;
	let insertPosition: vscode.Position;

	if (storyDataPassage) {
		targetUri = vscode.Uri.file(storyDataPassage.origin.full);
		// Find the end of StoryData passage content
		const pRange = storyDataPassage.range as any;
		const endLine = pRange[1]?.line ?? pRange.endLine ?? 0;
		insertPosition = new vscode.Position(endLine, 0);
	} else if (fileUri) {
		targetUri = fileUri;
		const fileDoc = await vscode.workspace.openTextDocument(targetUri);
		insertPosition = new vscode.Position(fileDoc.lineCount, 0);
	} else {
		// Find first twee file
		const files = await vscode.workspace.findFiles("**/*.{tw,twee}", "**/node_modules/**", 1);
		if (files.length === 0) {
			vscode.window.showErrorMessage("No .tw or .twee files found in workspace.");
			return;
		}
		targetUri = files[0];
		const fallbackDoc = await vscode.workspace.openTextDocument(targetUri);
		insertPosition = new vscode.Position(fallbackDoc.lineCount, 0);
	}

	const edit = new vscode.WorkspaceEdit();
	const passageText = "\n:: StoryVariables\n\n";
	edit.insert(targetUri, insertPosition, passageText);
	await vscode.workspace.applyEdit(edit);

	const doc = await vscode.workspace.openTextDocument(targetUri);
	const editor = await vscode.window.showTextDocument(doc);
	// Position cursor inside the passage (on the blank line after the header)
	const cursorLine = insertPosition.line + 2;
	editor.selection = new vscode.Selection(cursorLine, 0, cursorLine, 0);
	editor.revealRange(new vscode.Range(cursorLine, 0, cursorLine, 0));
};

/**
 * Command: Add a variable declaration to StoryVariables.
 * Prompts the user for a default value.
 */
export const declareVariableCommand = async (ctx: vscode.ExtensionContext, varName: string) => {
	const passage = findStoryVariablesPassage(ctx);
	if (!passage) {
		const create = await vscode.window.showWarningMessage(
			`No StoryVariables passage found. Create one first?`,
			'Create StoryVariables'
		);
		if (create) {
			await createStoryVariablesCommand(ctx);
		}
		return;
	}

	const defaultValue = await vscode.window.showInputBox({
		prompt: `Default value for $${varName}`,
		placeHolder: `e.g. 0, "", true, [], {}`,
		title: `Declare $${varName} in StoryVariables`,
	});

	if (defaultValue === undefined) return; // Cancelled

	const value = defaultValue.trim() || '""';
	const declaration = `$${varName} = ${value}\n`;

	const targetUri = vscode.Uri.file(passage.origin.full);

	// Insert at the end of the StoryVariables passage content
	const insertLine = passage.range.end.line;
	const edit = new vscode.WorkspaceEdit();
	edit.insert(targetUri, new vscode.Position(insertLine, 0), declaration);
	await vscode.workspace.applyEdit(edit);
};

export const unrecognizedMacroFixCommand = async (name: string, def: macroDef) => {
	const macros = { [name]: def };
	return await addMacrosToFile(macros);
};

export const addMacrosToFile = async (macros: Record<string, macroDef>) => {
	const path = vscode.workspace.workspaceFolders?.[0].uri.fsPath;
	if (!path) return;

	const files = await vscode.workspace.findFiles("**/**/*.twee-config.{yml,yaml,json}", "**/node_modules/**");
	let written = false;
	for (const file of files) {
		try {
			const config = yaml.parse(await readFile(file.fsPath));
			if (!config["spindle-0"]) config["spindle-0"] = { macros: {} };
			if (!config["spindle-0"].macros) config["spindle-0"].macros = {};
			config["spindle-0"].macros = Object.assign(config["spindle-0"].macros, macros);
			const ymlString = /\.json$/i.test(file.fsPath) ? JSON.stringify(config, null, tabstring()) : yaml.stringify(config);
			await writeFile(file.fsPath, ymlString);
			written = true;
			break;
		} catch (ex) {
			vscode.window.showErrorMessage(`\nCouldn't parse '${file}'!\n\n${ex}\n\n`);
		}
	}
	if (!written) {
		const ymlString = yaml.stringify({
			"spindle-0": {
				macros
			}
		});
		await writeFile(path + "/t3lt.twee-config.yml", ymlString);
	}
};

export const addAllUnrecognizedMacrosInCurrentFile = async (document: vscode.TextDocument) => {
	if (document.languageId !== LanguageID) {
		return;
	}

	let macroDefinitions = await macroList();
	let uniqueMacros: Record<string, macroDef> = {};

	let collected = await collectCache.get(document);
	for (let j = 0; j < collected.macros.length; j++) {
		let name: MacroName = collected.macros[j].name;
		let def: macroDef = {
			name,
		};

		if (name in macroDefinitions || name in uniqueMacros) {
			continue;
		}

		if (collected.macros.some(el => el.name === def.name && !el.open)) {
			def.container = true;
		}

		uniqueMacros[name] = def;
	}

	await addMacrosToFile(uniqueMacros);
}

export const addAllUnrecognizedMacros = () => {
	let storyFormat = vscode.workspace.getConfiguration("twee3LanguageTools.storyformat").get("current");
	if (storyFormat !== "spindle-0") {
		return;
	}

	vscode.window.withProgress({
		location: vscode.ProgressLocation.Notification,
		cancellable: true,
		title: 'Adding all unrecognized macros'
	}, async (progress, token) => {
		progress.report({
			message: "Beginning processing..",
		});

		const macroDefinitions = await macroList();
		let allDiags = vscode.languages.getDiagnostics();
		let uniqueMacros: Record<string, macroDef> = Object.create(null);

		if (token.isCancellationRequested) {
			return;
		}

		for (let i = 0; i < allDiags.length; i++) {
			if (token.isCancellationRequested) {
				break;
			}

			const path: vscode.Uri = allDiags[i][0];
			progress.report({
				message: "Opening: " + path.toString(),
			});
			const document: vscode.TextDocument = await vscode.workspace.openTextDocument(path);

			progress.report({
				message: "Processing: " + path.toString(),
			});

			const collected = await collectCache.get(document);

			if (token.isCancellationRequested) {
				break;
			}

			for (let j = 0; j < collected.macros.length; j++) {
				let name: MacroName = collected.macros[j].name;
				let def: macroDef = {
					name,
				};

				if (name in uniqueMacros || name in macroDefinitions) {
					continue;
				}

				if (collected.macros.some(el => el.name === def.name && !el.open)) {
					def.container = true;
				}

				uniqueMacros[name] = def;
			}
		}

		progress.report({
			message: "Adding macros to definitions..",
		});

		await addMacrosToFile(uniqueMacros);
	});
}
