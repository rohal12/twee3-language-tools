# Spindle LSP Server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a standalone LSP server (`@rohal12/spindle-lsp`) that provides full IDE features for Spindle story files in any editor.

**Architecture:** Plugin-based LSP server with a core library (zero LSP deps) shared by both the LSP server and CLI. Macro metadata comes from `@rohal12/spindle/tooling` merged with a supplementary JSON. Twelve feature plugins register independently.

**Tech Stack:** TypeScript 5.6+, vscode-languageserver 9.x, vitest, esbuild

**Spec:** `docs/superpowers/specs/2026-03-22-spindle-lsp-design.md`

**Reference implementation:** `../twee3-language-tools/src/spindle-0/` (17 files, ~5,300 lines)

---

## File Map

### New Files (create in `/media/clemens/storage/git/twine/spindle-lsp/`)

| File | Responsibility |
|------|---------------|
| `package.json` | Package manifest, bin entry, dependencies |
| `tsconfig.json` | TypeScript config |
| `esbuild.config.ts` | Bundle src/bin.ts → dist/bin.js, externalize @rohal12/spindle |
| `vitest.config.ts` | Test config |
| `spindle.config.schema.json` | JSON schema for spindle.config.yaml validation |
| `src/bin.ts` | Entry point: parse CLI args, dispatch to server or CLI |
| `src/macro-supplements.json` | Descriptions, parameters, children/parents for builtins |
| `src/core/diagnostic-codes.ts` | SP100-SP401 code constants |
| `src/core/types.ts` | Shared types: MacroInfo, MacroNode, ChildConstraint, Passage, etc. |
| `src/core/parsing/passage-parser.ts` | Parse `:: Name [tags] {meta}` headers |
| `src/core/parsing/macro-parser.ts` | Regex extraction → MacroNode[], variable interpolation preprocessing, CSS prefix, pairing |
| `src/core/parsing/argument-lexer.ts` | Tokenize macro args → Arg[] |
| `src/core/parsing/parameter-validator.ts` | Variant-based parameter validation |
| `src/core/parsing/link-parser.ts` | Extract passage refs from [[links]] and macro args |
| `src/core/parsing/macro-discovery.ts` | Scan JS/TS + StoryInit for defineMacro() calls |
| `src/core/workspace/document-store.ts` | File content management, version tracking, events |
| `src/core/workspace/passage-index.ts` | Passage name→location map, link graph, duplicates |
| `src/core/workspace/macro-registry.ts` | Merge Spindle tooling + supplements + discovery + config |
| `src/core/workspace/variable-tracker.ts` | $, _, @ variable declarations and usages |
| `src/core/workspace/widget-registry.ts` | Auto-detect widgets from [widget] passages |
| `src/core/workspace/workspace-model.ts` | Compose all registries, event bus, debounce |
| `src/core/plugin/plugin-api.ts` | SpindlePlugin interface, PluginContext type |
| `src/core/plugin/plugin-loader.ts` | Load, filter, merge capabilities |
| `src/plugins/index.ts` | Plugin registry array |
| `src/plugins/diagnostics.ts` | Publish diagnostics on model change |
| `src/plugins/completions.ts` | Macro/variable/passage/field completions |
| `src/plugins/hover.ts` | Macro docs, variable info on hover |
| `src/plugins/signature.ts` | Parameter hints while typing |
| `src/plugins/definition.ts` | Go to macro/passage/widget definition |
| `src/plugins/references.ts` | Find all references |
| `src/plugins/rename.ts` | Rename passages/variables/widgets |
| `src/plugins/code-lens.ts` | Reference counts above definitions |
| `src/plugins/inlay-hints.ts` | Widget param names, variable type hints |
| `src/plugins/semantic-tokens.ts` | Token classification |
| `src/plugins/code-actions.ts` | Quick fixes for diagnostics |
| `src/plugins/format.ts` | Formatting |
| `src/server/server.ts` | LSP connection, transport, document sync |
| `src/server/capabilities.ts` | Merge plugin capabilities |
| `src/cli/check.ts` | `spindle-lsp check` command |
| `src/cli/format.ts` | `spindle-lsp format` command |
| `src/cli/reporters/pretty.ts` | Colored terminal output |
| `src/cli/reporters/json.ts` | JSON output |
| `src/cli/reporters/sarif.ts` | SARIF output |
| `test/unit/passage-parser.test.ts` | Passage header parsing tests |
| `test/unit/macro-parser.test.ts` | Macro extraction tests |
| `test/unit/argument-lexer.test.ts` | Argument tokenization tests |
| `test/unit/parameter-validator.test.ts` | Parameter variant validation tests |
| `test/unit/link-parser.test.ts` | Link extraction tests |
| `test/unit/macro-discovery.test.ts` | JS/TS defineMacro extraction tests |
| `test/unit/macro-registry.test.ts` | Registry merge tests |
| `test/unit/variable-tracker.test.ts` | Variable tracking tests |
| `test/unit/widget-registry.test.ts` | Widget detection tests |
| `test/unit/diagnostics.test.ts` | Diagnostic production tests |
| `test/integration/lsp.test.ts` | Full LSP request/response tests |
| `test/integration/cli.test.ts` | CLI check/format tests |
| `test/fixtures/valid-story.tw` | Well-formed test story |
| `test/fixtures/errors.tw` | Story with various errors |
| `test/fixtures/variables.tw` | Story with StoryVariables + variable usage |
| `test/fixtures/widgets.tw` | Story with widget definitions |
| `test/fixtures/custom-macros.ts` | JS file with Story.defineMacro() calls |

### Reference Files (read-only, port logic from)

| File | What to port |
|------|-------------|
| `../twee3-language-tools/src/spindle-0/macros.json` | Port to `src/macro-supplements.json` |
| `../twee3-language-tools/src/spindle-0/macros.ts` | Macro regex, collect/pair logic, diagnostics |
| `../twee3-language-tools/src/spindle-0/arguments.ts` | Argument lexer |
| `../twee3-language-tools/src/spindle-0/parameters.ts` | Variant parameter language |
| `../twee3-language-tools/src/spindle-0/validation.ts` | Warning class, StateInfo, evaluation helpers |
| `../twee3-language-tools/src/spindle-0/variables.ts` | Variable parsing & diagnostics |
| `../twee3-language-tools/src/spindle-0/widgets.ts` | Widget registry |
| `../twee3-language-tools/src/spindle-0/completions.ts` | Completion logic |
| `../twee3-language-tools/src/spindle-0/semantic-tokens.ts` | Token legend & scanning |
| `../twee3-language-tools/src/spindle-0/links.ts` | Link detection |
| `../twee3-language-tools/src/spindle-0/signature.ts` | Signature help |
| `../twee3-language-tools/src/spindle-0/references.ts` | Find references |
| `../twee3-language-tools/src/spindle-0/rename.ts` | Rename logic |
| `../twee3-language-tools/src/spindle-0/codelens.ts` | Code lens |
| `../twee3-language-tools/src/spindle-0/inlay-hints.ts` | Inlay hints |
| `../twee3-language-tools/src/spindle-0/code-actions.ts` | Code actions |

---

## Phase 1: Project Scaffold

### Task 1: Initialize repo and project config

**Files:**
- Create: `package.json`, `tsconfig.json`, `vitest.config.ts`, `esbuild.config.ts`, `.gitignore`

- [ ] **Step 1: Create the repo directory**

```bash
mkdir -p /media/clemens/storage/git/twine/spindle-lsp
cd /media/clemens/storage/git/twine/spindle-lsp
git init
```

- [ ] **Step 2: Create package.json**

```json
{
  "name": "@rohal12/spindle-lsp",
  "version": "0.1.0",
  "description": "Language Server Protocol server for Spindle story format",
  "type": "module",
  "bin": {
    "spindle-lsp": "./dist/bin.js"
  },
  "scripts": {
    "build": "node esbuild.config.ts",
    "test": "vitest run",
    "test:watch": "vitest",
    "typecheck": "tsc --noEmit",
    "lint": "tsc --noEmit && vitest run"
  },
  "dependencies": {
    "@rohal12/spindle": "^0.34.0",
    "vscode-languageserver": "^9.0.1",
    "vscode-languageserver-textdocument": "^1.0.12",
    "glob": "^11.0.0",
    "yaml": "^2.7.0"
  },
  "devDependencies": {
    "typescript": "^5.6.0",
    "vitest": "^3.0.0",
    "esbuild": "^0.24.0",
    "@types/node": "^22.0.0"
  },
  "files": ["dist"],
  "engines": {
    "node": ">=18"
  },
  "license": "MIT",
  "repository": {
    "type": "git",
    "url": "https://github.com/rohal12/spindle-lsp"
  }
}
```

- [ ] **Step 3: Create tsconfig.json**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "lib": ["ES2022"],
    "outDir": "dist",
    "rootDir": "src",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "resolveJsonModule": true,
    "declaration": true,
    "sourceMap": true,
    "forceConsistentCasingInFileNames": true
  },
  "include": ["src"],
  "exclude": ["node_modules", "dist", "test"]
}
```

- [ ] **Step 4: Create vitest.config.ts**

```typescript
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    globals: true,
  },
});
```

- [ ] **Step 5: Create esbuild.config.ts**

```typescript
import { build } from 'esbuild';

await build({
  entryPoints: ['src/bin.ts'],
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'esm',
  outfile: 'dist/bin.js',
  external: ['@rohal12/spindle'],
  banner: { js: '#!/usr/bin/env node' },
  sourcemap: true,
});
```

- [ ] **Step 6: Create .gitignore**

```
node_modules/
dist/
*.tsbuildinfo
```

- [ ] **Step 7: Install dependencies and verify**

```bash
cd /media/clemens/storage/git/twine/spindle-lsp
npm install
npx tsc --noEmit
```

Expected: Clean exit (no source files yet, but config validates).

- [ ] **Step 8: Commit**

```bash
git add -A
git commit -m "feat: initialize spindle-lsp project scaffold"
```

---

## Phase 2: Core Types & Diagnostic Codes

### Task 2: Shared types and diagnostic codes

**Files:**
- Create: `src/core/types.ts`, `src/core/diagnostic-codes.ts`

- [ ] **Step 1: Write tests for diagnostic codes**

Create `test/unit/diagnostic-codes.test.ts`:

```typescript
import { describe, it, expect } from 'vitest';
import { DiagnosticCode, getSeverity } from '../../src/core/diagnostic-codes.js';

describe('diagnostic codes', () => {
  it('SP100 is warning severity', () => {
    expect(getSeverity(DiagnosticCode.UndefinedMacro)).toBe('warning');
  });

  it('SP101 is error severity', () => {
    expect(getSeverity(DiagnosticCode.MalformedContainer)).toBe('error');
  });

  it('SP400 is hint severity', () => {
    expect(getSeverity(DiagnosticCode.DeadEndPassage)).toBe('hint');
  });

  it('all codes have SP prefix format', () => {
    for (const val of Object.values(DiagnosticCode)) {
      if (typeof val === 'string') {
        expect(val).toMatch(/^SP\d+$/);
      }
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd /media/clemens/storage/git/twine/spindle-lsp && npx vitest run test/unit/diagnostic-codes.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement diagnostic-codes.ts**

Create `src/core/diagnostic-codes.ts`:

```typescript
export const DiagnosticCode = {
  UndefinedMacro: 'SP100',
  MalformedContainer: 'SP101',
  IllegalClosingTag: 'SP104',
  InvalidChildren: 'SP107',
  ExpectedNoArguments: 'SP108',
  ParameterTypeError: 'SP109',
  ParameterWarning: 'SP110',
  TooManyArguments: 'SP111',
  ArgumentParsingWarning: 'SP112',
  ChildMaxExceeded: 'SP114',
  ChildMinNotMet: 'SP115',
  UndeclaredVariable: 'SP200',
  UndeclaredField: 'SP201',
  NoStoryVariables: 'SP202',
  BrokenPassageLink: 'SP300',
  WidgetArgCountMismatch: 'SP301',
  DeadEndPassage: 'SP400',
  UnreachablePassage: 'SP401',
} as const;

export type DiagnosticCodeValue = (typeof DiagnosticCode)[keyof typeof DiagnosticCode];

type Severity = 'error' | 'warning' | 'info' | 'hint';

const severityMap: Record<DiagnosticCodeValue, Severity> = {
  SP100: 'warning',
  SP101: 'error',
  SP104: 'error',
  SP107: 'error',
  SP108: 'error',
  SP109: 'error',
  SP110: 'warning',
  SP111: 'error',
  SP112: 'warning',
  SP114: 'error',
  SP115: 'error',
  SP200: 'warning',
  SP201: 'warning',
  SP202: 'info',
  SP300: 'warning',
  SP301: 'warning',
  SP400: 'hint',
  SP401: 'hint',
};

export function getSeverity(code: DiagnosticCodeValue): Severity {
  return severityMap[code];
}
```

- [ ] **Step 4: Implement types.ts**

Create `src/core/types.ts`:

```typescript
export interface Position {
  line: number;
  character: number;
}

export interface Range {
  start: Position;
  end: Position;
}

export interface MacroNode {
  id: number;
  pair: number;
  name: string;
  open: boolean;
  range: Range;
  cssPrefix?: string;
  rawArgs?: string;
}

export interface MacroInfo {
  name: string;
  block: boolean;
  subMacros: string[];
  storeVar?: boolean;
  interpolate?: boolean;
  merged?: boolean;
  source: 'builtin' | 'user';
  description?: string;
  parameters?: string[];
  children?: ChildConstraint[];
  parents?: string[];
  skipArgs?: boolean;
}

export interface ChildConstraint {
  name: string;
  min?: number;
  max?: number;
}

export interface Passage {
  name: string;
  range: Range;
  headerEnd: Range;
  uri: string;
  tags?: string[];
  meta?: Record<string, unknown>;
}

export interface Diagnostic {
  range: Range;
  message: string;
  severity: 'error' | 'warning' | 'info' | 'hint';
  code: string;
  source: string;
}

export interface DeclaredVariable {
  name: string;
  sigil: '$' | '_' | '@';
  fields?: string[];
  declarationUri?: string;
  declarationRange?: Range;
}

export interface WidgetDef {
  name: string;
  params: string[];
  uri: string;
  range: Range;
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd /media/clemens/storage/git/twine/spindle-lsp && npx vitest run test/unit/diagnostic-codes.test.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "feat: add core types and diagnostic codes"
```

---

## Phase 3: Parsing Layer

### Task 3: Passage header parser

**Files:**
- Create: `src/core/parsing/passage-parser.ts`, `test/unit/passage-parser.test.ts`
- Reference: `../twee3-language-tools/src/parse-text.ts` (passage header regex at top)

- [ ] **Step 1: Write tests**

Create `test/unit/passage-parser.test.ts` with cases:
- Basic: `:: PassageName` → name="PassageName"
- Tags: `:: Name [tag1 tag2]` → tags=["tag1","tag2"]
- Meta: `:: Name {"position":"100,200"}` → meta parsed
- Tags + meta: `:: Name [widget nobr] {"position":"0,0"}` → both
- Special passages: `:: StoryVariables`, `:: StoryInit`, `:: StoryData`
- Edge: `:: Name With Spaces [tag]`
- No match: regular text lines return null

- [ ] **Step 2: Run tests, verify failure**

- [ ] **Step 3: Implement passage-parser.ts**

Port the passage header regex from `parse-text.ts`. Export:
```typescript
export interface ParsedPassageHeader {
  name: string;
  tags: string[];
  meta: Record<string, unknown> | undefined;
  headerRange: Range;
  nameRange: Range;
}

export function parsePassageHeader(line: string, lineNumber: number): ParsedPassageHeader | null;
export function isSpecialPassage(name: string): boolean;
```

- [ ] **Step 4: Run tests, verify pass**
- [ ] **Step 5: Commit**

```bash
git commit -m "feat: add passage header parser"
```

### Task 4: Macro parser

**Files:**
- Create: `src/core/parsing/macro-parser.ts`, `test/unit/macro-parser.test.ts`
- Reference: `../twee3-language-tools/src/spindle-0/macros.ts` (macroRegex, collect/pair logic)

- [ ] **Step 1: Write tests**

Create `test/unit/macro-parser.test.ts` with cases:
- Simple: `{set $x = 1}` → name="set", open=true, rawArgs="$x = 1"
- Closing: `{/if}` → name="if", open=false
- CSS prefix: `{.red#alert button "Click"}` → name="button", cssPrefix=".red#alert"
- Nested: `{if $x}{set $y = 1}{/if}` → 3 nodes, paired correctly
- Variable interpolation: `{$var}` → NOT parsed as macro (preprocessed out)
- Escaped: `\{not a macro\}` → no matches
- Multiple args: `{link "text" "passage"}` → rawArgs=`"text" "passage"`
- Empty container: `{nobr}{/nobr}` → paired
- Multi-line with nested containers

- [ ] **Step 2: Run tests, verify failure**

- [ ] **Step 3: Implement macro-parser.ts**

Port macroRegex from reference. Export:
```typescript
export function parseMacros(text: string): MacroNode[];
export function pairMacros(macros: MacroNode[], registry: { isBlock(name: string): boolean }): void;
```

Key implementation details:
- Pre-process: replace `{$var}`, `{_var}`, `{@var}` with placeholder before regex
- Extract CSS prefix via group 2 of regex
- Track opening/closing via stack-based pairing algorithm
- Return character offsets; caller converts to line/col using line index

- [ ] **Step 4: Run tests, verify pass**
- [ ] **Step 5: Commit**

```bash
git commit -m "feat: add macro parser with CSS prefix and variable interpolation"
```

### Task 5: Argument lexer

**Files:**
- Create: `src/core/parsing/argument-lexer.ts`, `test/unit/argument-lexer.test.ts`
- Reference: `../twee3-language-tools/src/spindle-0/arguments.ts`

- [ ] **Step 1: Write tests**

Test cases:
- String literals: `"hello"` → StringArg, `'world'` → StringArg
- Numbers: `42` → NumberArg, `3.14` → NumberArg
- Booleans: `true` → BoolArg, `false` → BoolArg
- Null: `null` → NullArg
- Variables: `$name` → VariableArg(sigil="$"), `_temp` → VariableArg(sigil="_"), `@local` → VariableArg(sigil="@")
- Dot access: `$player.health` → VariableArg with path=["player","health"]
- Link syntax: `[[Passage Name]]` → LinkArg
- Mixed: `"text" $var 42` → 3 tokens
- Expressions: `$x + 1` → ExpressionArg
- Empty: `` → empty array

- [ ] **Step 2: Run tests, verify failure**

- [ ] **Step 3: Implement argument-lexer.ts**

Port the state-machine lexer from reference. Export:
```typescript
export enum ArgType {
  String, Number, Boolean, Null, Variable, Link, Image,
  Expression, Bareword, NaN, Undefined,
}

export interface Arg {
  type: ArgType;
  text: string;
  start: number;
  end: number;
  sigil?: '$' | '_' | '@';
  path?: string[];
}

export function lexArguments(source: string): Arg[];
export function countArguments(source: string): number;
```

- [ ] **Step 4: Run tests, verify pass**
- [ ] **Step 5: Commit**

```bash
git commit -m "feat: add argument lexer"
```

### Task 6: Parameter validator

**Files:**
- Create: `src/core/parsing/parameter-validator.ts`, `test/unit/parameter-validator.test.ts`
- Reference: `../twee3-language-tools/src/spindle-0/parameters.ts` (1,337 lines — the variant language)

- [ ] **Step 1: Write tests**

Test the variant format language:
- Single required: `"text"` validates `"hello"` → pass, validates `42` → fail
- Optional: `"text |+ text"` validates `"a"` → pass, `"a" "b"` → pass, empty → fail
- Required chain: `"text &+ text"` validates `"a" "b"` → pass, `"a"` → fail
- Variadic: `"...text"` validates any number of text args → pass
- Multiple variants: `["text |+ text", ""]` tries both → pass for either
- Type checking: `"number"` rejects `"string"` → fail
- Variable type: `"var"` accepts `$x` → pass
- Passage type: `"passage"` accepts `"PassageName"` → pass (with passage existence check)
- skipArgs: skip validation entirely → always pass

- [ ] **Step 2: Run tests, verify failure**

- [ ] **Step 3: Implement parameter-validator.ts**

Port the variant/format parsing system from reference `parameters.ts`. Export:
```typescript
export class Parameters {
  constructor(variants: string[]);
  validate(args: Arg[], stateInfo?: StateInfo): ValidationResult;
  argCountRange(): { min: number; max: number };
  isEmpty(): boolean;
}

export interface ValidationResult {
  variantIndex: number | null;
  errors: ArgumentError[];
  warnings: ArgumentWarning[];
}

export interface ArgumentError {
  message: string;
  argIndex: number;
}

export interface ArgumentWarning {
  message: string;
  argIndex: number;
}

export interface StateInfo {
  passages: string[];
}
```

- [ ] **Step 4: Run tests, verify pass**
- [ ] **Step 5: Commit**

```bash
git commit -m "feat: add variant-based parameter validator"
```

### Task 7: Link parser

**Files:**
- Create: `src/core/parsing/link-parser.ts`, `test/unit/link-parser.test.ts`
- Reference: `../twee3-language-tools/src/spindle-0/links.ts`

- [ ] **Step 1: Write tests**

Test cases:
- `[[PassageName]]` → ref to "PassageName"
- `[[Display|PassageName]]` → ref to "PassageName"
- `[[Display Text|Target]]` → ref to "Target"
- `{link "text" "PassageName"}` given macro metadata → ref to "PassageName"
- `{goto "PassageName"}` → ref to "PassageName"
- `{include "PassageName"}` → ref to "PassageName"
- Multiple links in one passage
- No links → empty array

- [ ] **Step 2: Run tests, verify failure**

- [ ] **Step 3: Implement link-parser.ts**

```typescript
export interface PassageRef {
  name: string;
  range: Range;
  source: 'link' | 'macro';
}

export function parseLinks(text: string, lineOffset: number): PassageRef[];
export function extractMacroPassageRefs(macros: MacroNode[], registry: MacroRegistry): PassageRef[];
```

- [ ] **Step 4: Run tests, verify pass**
- [ ] **Step 5: Commit**

```bash
git commit -m "feat: add link parser"
```

### Task 8: Macro discovery (JS/TS scanning)

**Files:**
- Create: `src/core/parsing/macro-discovery.ts`, `test/unit/macro-discovery.test.ts`, `test/fixtures/custom-macros.ts`
- Reference: RoidRage pattern at `../RoidRage/src/assets/app/macros/chargen-macro.ts`

- [ ] **Step 1: Create test fixture**

Create `test/fixtures/custom-macros.ts`:
```typescript
Story.defineMacro({
  name: 'agebox',
  storeVar: true,
  description: 'Age selection box',
  render(_props, ctx) { return null; },
});

Story.defineMacro({
  name: 'chargenOption',
  merged: true,
  block: true,
  subMacros: ['option'],
  render(props, ctx) { return null; },
});
```

- [ ] **Step 2: Write tests**

Test cases:
- Extract from TS file → finds both macros with correct metadata
- Extract from `{do}Story.defineMacro({name:'foo', ...}){/do}` in StoryInit
- Complex render function with nested braces → still extracts name/flags correctly
- No defineMacro calls → empty array
- Malformed config → skips with warning, doesn't crash

- [ ] **Step 3: Run tests, verify failure**

- [ ] **Step 4: Implement macro-discovery.ts**

```typescript
export interface DiscoveredMacro {
  name: string;
  block?: boolean;
  subMacros?: string[];
  storeVar?: boolean;
  merged?: boolean;
  interpolate?: boolean;
  description?: string;
  parameters?: Array<{ name: string; required?: boolean; description?: string }>;
}

export function discoverMacrosFromSource(source: string): DiscoveredMacro[];
export function discoverMacrosFromStoryInit(passageContent: string): DiscoveredMacro[];
```

Implementation: regex `Story\.defineMacro\s*\(\s*\{` to find call sites, then balanced brace extraction for the config object, then parse static fields with regex for each known property.

- [ ] **Step 5: Run tests, verify pass**
- [ ] **Step 6: Commit**

```bash
git commit -m "feat: add macro discovery from JS/TS and StoryInit"
```

---

## Phase 4: Workspace Model

### Task 9: Document store

**Files:**
- Create: `src/core/workspace/document-store.ts`

- [ ] **Step 1: Write tests**

Test cases:
- Open document → getText returns content, getVersion returns 0
- Update document → getText returns new content, version increments
- Close document → no longer in store
- List all URIs
- Event emission on open/change/close

- [ ] **Step 2: Run tests, verify failure**

- [ ] **Step 3: Implement document-store.ts**

```typescript
import { EventEmitter } from 'node:events';

export class DocumentStore extends EventEmitter {
  open(uri: string, text: string, version?: number): void;
  update(uri: string, text: string, version?: number): void;
  close(uri: string): void;
  getText(uri: string): string | undefined;
  getVersion(uri: string): number;
  getUris(): string[];
  has(uri: string): boolean;
  loadFromDisk(paths: string[]): void;  // CLI mode
}
```

Emits: `'documentChanged'`, `'documentOpened'`, `'documentClosed'`

- [ ] **Step 4: Run tests, verify pass**
- [ ] **Step 5: Commit**

```bash
git commit -m "feat: add document store with event emission"
```

### Task 10: Passage index

**Files:**
- Create: `src/core/workspace/passage-index.ts`
- Reference: `../twee3-language-tools/src/parse-text.ts`, `../twee3-language-tools/src/passage.ts`

- [ ] **Step 1: Write tests**

Test cases:
- Index single document with 3 passages → all found by name
- Update document → index reflects changes
- Duplicate passage names across files → detected
- Special passage lookup: `getStoryVariables()`, `getStoryInit()`
- `getPassage(name)` → returns Passage with correct URI and range
- `getAllPassages()` → full list
- `getPassageAt(uri, line)` → passage containing that line

- [ ] **Step 2: Run tests, verify failure**

- [ ] **Step 3: Implement passage-index.ts**

```typescript
export class PassageIndex {
  rebuild(uri: string, text: string): void;
  remove(uri: string): void;
  getPassage(name: string): Passage | undefined;
  getPassageAt(uri: string, line: number): Passage | undefined;
  getPassagesInDocument(uri: string): Passage[];
  getAllPassages(): Passage[];
  getStoryVariables(): Passage | undefined;
  getStoryInit(): Passage | undefined;
  getDuplicates(): Map<string, Passage[]>;
}
```

Uses `parsePassageHeader()` from passage-parser on each line.

- [ ] **Step 4: Run tests, verify pass**
- [ ] **Step 5: Commit**

```bash
git commit -m "feat: add passage index with special passage tracking"
```

### Task 11: Macro registry (merge layer)

**Files:**
- Create: `src/core/workspace/macro-registry.ts`, `src/macro-supplements.json`, `test/unit/macro-registry.test.ts`
- Reference: `../twee3-language-tools/src/spindle-0/macros.json`

- [ ] **Step 1: Create macro-supplements.json**

Port from the existing `macros.json`. Structure:
```json
{
  "if": {
    "description": "Conditional rendering...",
    "parameters": ["...text"],
    "container": true,
    "children": [{"name": "elseif"}, {"name": "else", "max": 1}],
    "skipArgs": false
  },
  "for": {
    "description": "Iterate over arrays...",
    "container": true,
    "children": [{"name": "next"}, {"name": "stop"}],
    "skipArgs": true
  }
}
```

Port ALL macros from the existing `macros.json` — this is the supplementary data layer.

- [ ] **Step 2: Write tests**

Test cases:
- Load builtins from `@rohal12/spindle/tooling` → structural metadata present
- Merge with supplements → descriptions and parameters added
- `container` field in supplements mapped to `block` in MacroInfo
- User-defined macro via discovery → added with source='user'
- Config-file macro → added with correct fields
- `getMacro("if")` → returns full MacroInfo with children, parameters, description
- `isBlock("if")` → true, `isBlock("set")` → false
- `getAllMacros()` → includes builtins + user-defined

- [ ] **Step 3: Run tests, verify failure**

- [ ] **Step 4: Implement macro-registry.ts**

```typescript
export class MacroRegistry {
  constructor();
  loadBuiltins(): void;  // From @rohal12/spindle/tooling
  loadSupplements(supplements: Record<string, any>): void;
  loadConfig(config: Record<string, any>): void;  // From spindle.config.yaml
  addMacro(info: Partial<MacroInfo> & { name: string }): void;
  getMacro(name: string): MacroInfo | undefined;
  isBlock(name: string): boolean;
  isSubMacro(name: string): boolean;
  getAllMacros(): MacroInfo[];
}
```

Merge algorithm (precedence, lowest wins):
1. Spindle tooling builtins (structural: name, block, subMacros, flags)
2. Supplements overlay on top (add: description, parameters, children, parents, skipArgs)
3. User macros from discovery/config overlay on top of builtins for same name, or create new entries

Field mapping in `loadSupplements()` and `loadConfig()`:
- `container: boolean` in supplement/config → `block: boolean` in MacroInfo
- `skipArgs` stays as-is
- All other fields copy directly
- Case-insensitive name lookup (normalize to lowercase keys)

- [ ] **Step 5: Run tests, verify pass**
- [ ] **Step 6: Commit**

```bash
git commit -m "feat: add macro registry with five-tier merge"
```

### Task 12: Variable tracker

**Files:**
- Create: `src/core/workspace/variable-tracker.ts`, `test/unit/variable-tracker.test.ts`
- Reference: `../twee3-language-tools/src/spindle-0/variables.ts`

- [ ] **Step 1: Write tests**

Test cases:
- Parse StoryVariables passage: `$health = 100\n$name = "Hero"` → 2 declared variables
- Object fields: `$char = { name: "x", level: 1 }` → fields=["name","level"]
- Scan document for variable usage: `{set $x = 1}` → usage at correct range
- Temp variables: `{set _temp = 1}` → tracked as temp
- Local variables in `{for @item of $list}` → tracked as local
- Undeclared variable detection: `$unknown` used but not in StoryVariables

- [ ] **Step 2: Run tests, verify failure**

- [ ] **Step 3: Implement variable-tracker.ts**

```typescript
export class VariableTracker {
  parseStoryVariables(content: string): void;
  scanDocument(uri: string, text: string, macros: MacroNode[]): void;
  getDeclared(): Map<string, DeclaredVariable>;
  getUsages(name: string): Array<{ uri: string; range: Range }>;
  getUndeclared(uri: string): Array<{ name: string; range: Range }>;
  hasStoryVariables(): boolean;
}
```

- [ ] **Step 4: Run tests, verify pass**
- [ ] **Step 5: Commit**

```bash
git commit -m "feat: add variable tracker with three-tier scoping"
```

### Task 13: Widget registry

**Files:**
- Create: `src/core/workspace/widget-registry.ts`, `test/unit/widget-registry.test.ts`
- Reference: `../twee3-language-tools/src/spindle-0/widgets.ts`

- [ ] **Step 1: Write tests**

Test cases:
- Passage tagged `[widget]` with `{widget "myWidget" @a @b}...{/widget}` → WidgetDef found
- Multiple widgets in one passage
- Widget with no params
- `getWidget("myWidget")` → returns WidgetDef with params=["@a","@b"]
- After passage change → widget removed if tag removed

- [ ] **Step 2: Run tests, verify failure**

- [ ] **Step 3: Implement widget-registry.ts**

```typescript
export class WidgetRegistry {
  scan(passages: Passage[], getContent: (uri: string) => string | undefined): void;
  getWidget(name: string): WidgetDef | undefined;
  getAllWidgets(): WidgetDef[];
}
```

- [ ] **Step 4: Run tests, verify pass**
- [ ] **Step 5: Commit**

```bash
git commit -m "feat: add widget registry with auto-detection"
```

### Task 14: Workspace model (composition + event bus)

**Files:**
- Create: `src/core/workspace/workspace-model.ts`

- [ ] **Step 1: Write tests**

Test cases:
- Construct WorkspaceModel, open document → `modelReady` event fires
- Update document → debounced rebuild, `modelReady` fires once
- Access `workspace.passages`, `workspace.macros`, `workspace.variables`, `workspace.widgets` → all populated
- Rapid updates → only one rebuild per debounce window

- [ ] **Step 2: Run tests, verify failure**

- [ ] **Step 3: Implement workspace-model.ts**

```typescript
import { EventEmitter } from 'node:events';

export class WorkspaceModel extends EventEmitter {
  readonly documents: DocumentStore;
  readonly passages: PassageIndex;
  readonly macros: MacroRegistry;
  readonly variables: VariableTracker;
  readonly widgets: WidgetRegistry;

  constructor(config?: SpindleConfig);
  initialize(fileContents: Map<string, string>): void;  // CLI mode
  dispose(): void;
}
```

Wires up: document change → passage rebuild → widget/variable rescan → emit `modelReady`. Debounce at 200ms.

- [ ] **Step 4: Run tests, verify pass**
- [ ] **Step 5: Commit**

```bash
git commit -m "feat: add workspace model with debounced event cascade"
```

---

## Phase 5: Plugin System & LSP Server Shell

### Task 15: Plugin API and loader

**Files:**
- Create: `src/core/plugin/plugin-api.ts`, `src/core/plugin/plugin-loader.ts`, `test/unit/plugin-loader.test.ts`

- [ ] **Step 1: Write tests for plugin loader**

```typescript
import { describe, it, expect } from 'vitest';
import { loadPlugins, mergeCapabilities } from '../../src/core/plugin/plugin-loader.js';

describe('loadPlugins', () => {
  const mockPlugin = (id: string) => ({
    id,
    capabilities: {},
    initialize: () => {},
  });

  it('returns all plugins when no disabled list', () => {
    const plugins = [mockPlugin('a'), mockPlugin('b')];
    expect(loadPlugins(plugins, {})).toHaveLength(2);
  });

  it('filters disabled plugins', () => {
    const plugins = [mockPlugin('a'), mockPlugin('b')];
    const result = loadPlugins(plugins, { disabledPlugins: ['b'] });
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('a');
  });
});

describe('mergeCapabilities', () => {
  it('merges capabilities from multiple plugins', () => {
    const plugins = [
      { id: 'a', capabilities: { hoverProvider: true }, initialize: () => {} },
      { id: 'b', capabilities: { completionProvider: { triggerCharacters: ['{'] } }, initialize: () => {} },
    ];
    const merged = mergeCapabilities(plugins);
    expect(merged.hoverProvider).toBe(true);
    expect(merged.completionProvider?.triggerCharacters).toContain('{');
  });
});
```

- [ ] **Step 2: Run tests, verify failure**

- [ ] **Step 3: Implement plugin-api.ts**

```typescript
import type { ServerCapabilities, Connection } from 'vscode-languageserver';
import type { WorkspaceModel } from '../workspace/workspace-model.js';

export interface SpindlePlugin {
  id: string;
  capabilities: Partial<ServerCapabilities>;
  initialize(context: PluginContext): void;
  dispose?(): void;
}

export interface PluginContext {
  connection: Connection;
  workspace: WorkspaceModel;
  config: SpindleConfig;
}

export interface SpindleConfig {
  disabledPlugins?: string[];
  diagnostics?: Record<string, boolean>;
}
```

- [ ] **Step 4: Implement plugin-loader.ts**

```typescript
export function loadPlugins(
  allPlugins: SpindlePlugin[],
  config: SpindleConfig,
): SpindlePlugin[];

export function mergeCapabilities(
  plugins: SpindlePlugin[],
): ServerCapabilities;
```

- [ ] **Step 5: Run tests, verify pass**
- [ ] **Step 6: Commit**

```bash
git commit -m "feat: add plugin API and loader"
```

### Task 15b: Config file loader

**Files:**
- Create: `src/core/workspace/config-loader.ts`, `test/unit/config-loader.test.ts`, `spindle.config.schema.json`
- Reference: `../twee3-language-tools/src/spindle-0/configuration.ts`

- [ ] **Step 1: Write tests**

```typescript
describe('loadConfig', () => {
  it('parses YAML config with macro definitions', () => {
    const yaml = `macros:\n  myMacro:\n    container: false\n    description: "Custom"\n    parameters:\n      - "text"`;
    const config = parseConfig(yaml, 'yaml');
    expect(config.macros.myMacro.description).toBe('Custom');
  });

  it('parses JSON config', () => {
    const json = '{"macros":{"myMacro":{"container":false}}}';
    const config = parseConfig(json, 'json');
    expect(config.macros.myMacro.container).toBe(false);
  });

  it('returns empty config for missing file', () => {
    const config = loadConfigFromDisk('/nonexistent/spindle.config.yaml');
    expect(config.macros).toEqual({});
  });

  it('validates against schema — rejects invalid structure', () => {
    const yaml = 'macros:\n  bad: "not an object"';
    expect(() => parseConfig(yaml, 'yaml')).toThrow();
  });
});
```

- [ ] **Step 2: Run tests, verify failure**

- [ ] **Step 3: Create spindle.config.schema.json**

JSON Schema for validating `spindle.config.yaml` / `spindle.config.json`. Defines the `macros` object with `container`, `description`, `parameters`, `children`, `parents`, `skipArgs` fields.

- [ ] **Step 4: Implement config-loader.ts**

```typescript
import { parse as parseYaml } from 'yaml';
import { readFileSync, existsSync } from 'node:fs';

export interface SpindleProjectConfig {
  macros: Record<string, any>;
}

export function parseConfig(content: string, format: 'yaml' | 'json'): SpindleProjectConfig;
export function loadConfigFromDisk(workspaceRoot: string): SpindleProjectConfig;
export function findConfigFile(workspaceRoot: string): string | null;
```

`findConfigFile` looks for `spindle.config.yaml`, `spindle.config.yml`, or `spindle.config.json` in the workspace root.

- [ ] **Step 5: Run tests, verify pass**
- [ ] **Step 6: Commit**

```bash
git commit -m "feat: add config file loader with YAML/JSON support"
```

### Task 16: LSP server shell

**Files:**
- Create: `src/server/server.ts`, `src/server/capabilities.ts`, `src/plugins/index.ts`

- [ ] **Step 1: Implement server.ts**

```typescript
import {
  createConnection, ProposedFeatures,
  TextDocumentSyncKind, InitializeResult,
} from 'vscode-languageserver/node.js';
import { TextDocument } from 'vscode-languageserver-textdocument';

export function startServer(args: string[]): void {
  const connection = createConnection(ProposedFeatures.all);
  // Use TextDocumentSyncKind.Incremental for didChange
  // but convert incremental edits to full text internally:
  // TextDocument.update() from vscode-languageserver-textdocument
  // handles incremental → full conversion

  connection.onInitialize((params) => {
    // 1. Read params.initializationOptions for SpindleConfig
    // 2. Create WorkspaceModel
    // 3. loadPlugins(allPlugins, config), mergeCapabilities
    // 4. Return: { capabilities: merged }
  });

  connection.onInitialized(() => {
    // 1. Register file watchers: *.tw, *.twee, *.js, *.ts, *.tsx,
    //    spindle.config.yaml, spindle.config.json
    // 2. Scan workspace root for all matching files
    // 3. Feed into DocumentStore → triggers initial model build
    // 4. On JS/TS/config file change: re-run macro discovery,
    //    reload config, update MacroRegistry
  });

  // Document sync handlers feed into DocumentStore
  connection.onDidOpenTextDocument(({ textDocument }) => { ... });
  connection.onDidChangeTextDocument(({ textDocument, contentChanges }) => {
    // Use TextDocument.update() to apply incremental changes
    // Then feed full text to DocumentStore.update()
  });
  connection.onDidCloseTextDocument(({ textDocument }) => { ... });

  connection.onShutdown(() => { /* dispose plugins */ });
  connection.listen();
}
```

- [ ] **Step 2: Implement capabilities.ts**

Base capabilities include `TextDocumentSyncKind.Incremental` for textDocumentSync. The merge function overlays plugin capabilities on top.

- [ ] **Step 3: Create plugins/index.ts (empty registry)**

```typescript
export const allPlugins: SpindlePlugin[] = [];
```

- [ ] **Step 4: Implement bin.ts**

```typescript
#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === 'check') {
  const { runCheck } = await import('./cli/check.js');
  process.exit(await runCheck(args.slice(1)));
} else if (args[0] === 'format') {
  const { runFormat } = await import('./cli/format.js');
  process.exit(await runFormat(args.slice(1)));
} else {
  const { startServer } = await import('./server/server.js');
  startServer(args);
}
```

- [ ] **Step 5: Build and verify**

```bash
npm run build
node dist/bin.js --stdio  # Should start, Ctrl+C to exit
```

- [ ] **Step 6: Commit**

```bash
git commit -m "feat: add LSP server shell with incremental sync and file watchers"
```

---

## Phase 6: Diagnostics Plugin

### Task 17: Diagnostics plugin

**Files:**
- Create: `src/plugins/diagnostics.ts`, `test/unit/diagnostics.test.ts`, `test/fixtures/errors.tw`, `test/fixtures/valid-story.tw`, `test/fixtures/variables.tw`
- Reference: `../twee3-language-tools/src/spindle-0/macros.ts` (diagnostics function, lines 400-600)

- [ ] **Step 1: Create test fixtures**

`test/fixtures/valid-story.tw`:
```
:: Start
This is a valid story.
{set $health = 100}
{if $health > 50}You're healthy!{/if}
[[Next]]

:: Next
The end.
```

`test/fixtures/errors.tw`:
```
:: ErrorPassage
{if $x}missing closing tag
{unknownMacro "arg"}
{option "outside listbox"}
{link "text" "NonExistent"}
{set $undeclared = 1}
```

`test/fixtures/variables.tw`:
```
:: StoryVariables
$health = 100
$name = "Hero"
$inventory = { sword: true, shield: false }

:: TestPassage
{set $health = 50}
{set $unknown = 1}
{print $inventory.sword}
{print $inventory.nonexistent}
```

- [ ] **Step 2: Write tests**

Test the core `computeDiagnostics()` function (not the LSP layer):
- Valid story → no errors
- Undefined macro → SP100 warning
- Unmatched container → SP101 error
- Invalid children → SP107 error
- Undeclared variable → SP200 warning
- Broken passage link → SP300 warning
- Each diagnostic has correct range, message, code, severity

- [ ] **Step 3: Run tests, verify failure**

- [ ] **Step 4: Implement diagnostics.ts**

Core function (LSP-free):
```typescript
export function computeDiagnostics(uri: string, workspace: WorkspaceModel): Diagnostic[];
```

Plugin wrapper:
```typescript
export const diagnosticsPlugin: SpindlePlugin = {
  id: 'diagnostics',
  capabilities: {},
  initialize(ctx) {
    ctx.workspace.on('modelReady', () => {
      for (const uri of ctx.workspace.documents.getUris()) {
        const diags = computeDiagnostics(uri, ctx.workspace);
        ctx.connection.sendDiagnostics({ uri, diagnostics: diags.map(toLspDiagnostic) });
      }
    });
  },
};
```

Port from reference `macros.ts` diagnostics():
- Macro validation: undefined, malformed container, illegal closing, invalid children (parents check + children min/max)
- Argument validation: parameter type/count via parameter-validator
- Variable validation: undeclared $variables, missing StoryVariables
- Link validation: broken passage references
- Widget validation: argument count mismatch

- [ ] **Step 5: Run tests, verify pass**
- [ ] **Step 6: Register in plugins/index.ts**
- [ ] **Step 7: Commit**

```bash
git commit -m "feat: add diagnostics plugin with full validation"
```

### Task 17b: Error handling and graceful degradation

**Files:**
- Modify: `src/core/workspace/macro-registry.ts`, `src/core/workspace/workspace-model.ts`, `src/server/server.ts`
- Create: `test/unit/error-handling.test.ts`

- [ ] **Step 1: Write tests**

```typescript
describe('graceful degradation', () => {
  it('MacroRegistry works without @rohal12/spindle/tooling', () => {
    const registry = new MacroRegistry();
    registry.loadBuiltins(); // Should not throw even if import fails
    // Supplements still provide descriptions/parameters
    registry.loadSupplements(supplements);
    expect(registry.getMacro('if')).toBeDefined();
  });

  it('macro parser handles severely malformed input without crashing', () => {
    const text = '{{{unclosed {nested {mess';
    expect(() => parseMacros(text)).not.toThrow();
  });

  it('passage parser handles empty file', () => {
    const index = new PassageIndex();
    index.rebuild('file:///empty.tw', '');
    expect(index.getAllPassages()).toHaveLength(0);
  });

  it('workspace model handles no .tw files', () => {
    const model = new WorkspaceModel();
    model.initialize(new Map());
    expect(model.passages.getAllPassages()).toHaveLength(0);
  });
});
```

- [ ] **Step 2: Run tests, verify failure**

- [ ] **Step 3: Implement**

- In `MacroRegistry.loadBuiltins()`: wrap `import('@rohal12/spindle/tooling')` in try/catch. On failure, log warning and continue with empty builtins (supplements still work).
- In `macro-parser.ts`: ensure regex-based parsing never throws on malformed input. Return partial results.
- In `server.ts`: if `getMacroRegistry` is not available on the imported tooling, emit a startup diagnostic warning.

- [ ] **Step 4: Run tests, verify pass**
- [ ] **Step 5: Commit**

```bash
git commit -m "feat: add error handling and graceful degradation"
```

---

## Phase 7: Completion, Hover & Signature Plugins

> **Note:** Phases 7, 8, and 9 are independent of each other and can be implemented in any order or in parallel.

### Task 18: Completions plugin

**Files:**
- Create: `src/plugins/completions.ts`, `test/unit/completions.test.ts`
- Reference: `../twee3-language-tools/src/spindle-0/completions.ts`

- [ ] **Step 1: Write tests**

Test the core completion logic (not LSP handler):
```typescript
export function getCompletions(
  uri: string, position: Position, triggerChar: string | undefined,
  workspace: WorkspaceModel,
): CompletionItem[];
```

Test cases:
- Cursor after `{` → returns all macro names + widget names as CompletionItems
- Cursor after `{/` → returns only block macro names that are currently open
- Cursor after `$` → returns declared story variable names
- Cursor after `_` → returns temp variable names from current passage
- Cursor after `@` → returns local variable names from enclosing `{for}`/`{widget}`
- Cursor after `$inventory.` → returns declared fields `["sword", "shield"]`
- Cursor after `[[` → returns all passage names
- Cursor in middle of text (no trigger) → returns null

- [ ] **Step 2: Run tests, verify failure**

- [ ] **Step 3: Implement completions.ts**

Context detection: read backwards from cursor position to find the trigger context. Use the document text and macro parse results to determine what kind of completion to offer.

Plugin wrapper registers `textDocument/completion` handler with `triggerCharacters: ['{', '$', '_', '@', '[', '.']`.

- [ ] **Step 4: Run tests, verify pass**
- [ ] **Step 5: Register in plugins/index.ts**
- [ ] **Step 6: Commit**

```bash
git commit -m "feat: add completions plugin"
```

### Task 19: Hover plugin

**Files:**
- Create: `src/plugins/hover.ts`, `test/unit/hover.test.ts`
- Reference: `../twee3-language-tools/src/spindle-0/macros.ts` (hover handler in `provideHover`)

- [ ] **Step 1: Write tests**

Core function:
```typescript
export function getHoverInfo(
  uri: string, position: Position, workspace: WorkspaceModel,
): { contents: string; range: Range } | null;
```

Test cases:
- Hover over `{set` → returns markdown with description "Set a story variable..." + parameter format
- Hover over `{if` → returns description + notes it's a container with children elseif/else
- Hover over `$health` → returns "Story variable" + type info if in StoryVariables
- Hover over `{myWidget` → returns widget info with params `@a, @b`
- Hover over plain text → returns null
- Hover over undefined macro → returns null (no hover, only diagnostic)

- [ ] **Step 2: Run tests, verify failure**

- [ ] **Step 3: Implement hover.ts**

Detect what's under the cursor: check macro parse results for macro names at position, check variable regex matches, check widget names. Build markdown string with description, parameter format (if any), and container/inline note.

Plugin wrapper registers `textDocument/hover` handler.

- [ ] **Step 4: Run tests, verify pass**
- [ ] **Step 5: Register in plugins/index.ts**
- [ ] **Step 6: Commit**

```bash
git commit -m "feat: add hover plugin"
```

### Task 20: Signature help plugin

**Files:**
- Create: `src/plugins/signature.ts`, `test/unit/signature.test.ts`
- Reference: `../twee3-language-tools/src/spindle-0/signature.ts`

- [ ] **Step 1: Write tests**

Core function:
```typescript
export function getSignatureHelp(
  uri: string, position: Position, workspace: WorkspaceModel,
): SignatureHelp | null;

interface SignatureHelp {
  signatures: Array<{
    label: string;
    parameters: Array<{ label: string; documentation?: string }>;
  }>;
  activeSignature: number;
  activeParameter: number;
}
```

Test cases:
- Cursor inside `{link "text" |` (| = cursor) → shows signature with 2 params, activeParameter=1
- Cursor inside `{set |` → shows signature with receiver param, activeParameter=0
- Cursor inside `{set $x = |` → activeParameter=1
- Cursor outside any macro → returns null
- Macro with skipArgs → returns null
- Macro with multiple variants → shows all signatures

- [ ] **Step 2: Run tests, verify failure**

- [ ] **Step 3: Implement signature.ts**

Determine which macro the cursor is inside (search backwards for unclosed `{macroName`). Count arguments before cursor position using the argument lexer to find `activeParameter`. Build signatures from the macro's parameter variants.

Trigger characters: ` ` (space), `"`, `'`.

- [ ] **Step 4: Run tests, verify pass**
- [ ] **Step 5: Register in plugins/index.ts**
- [ ] **Step 6: Commit**

```bash
git commit -m "feat: add signature help plugin"
```

---

## Phase 8: Navigation Plugins

> **Note:** Can be done in parallel with Phases 7 and 9.

### Task 21: Definition plugin

**Files:**
- Create: `src/plugins/definition.ts`, `test/unit/definition.test.ts`
- Reference: `../twee3-language-tools/src/spindle-0/macros.ts` (definition handler)

- [ ] **Step 1: Write tests**

Core function:
```typescript
export function getDefinition(
  uri: string, position: Position, workspace: WorkspaceModel,
): { uri: string; range: Range } | null;
```

Test cases:
- Cursor on passage name in `[[Next]]` → returns location of `:: Next` header
- Cursor on passage name in `{link "text" "Target"}` → returns `:: Target` location
- Cursor on widget name `{myWidget` → returns widget definition passage location
- Cursor on `{goto "Start"}` → returns `:: Start` location
- Cursor on undefined passage → returns null
- Cursor on plain text → returns null

- [ ] **Step 2: Run tests, verify failure**

- [ ] **Step 3: Implement definition.ts**

Check what's at cursor: passage reference (from links or macro args), widget name, macro name. Look up in PassageIndex, WidgetRegistry, or MacroRegistry respectively. Return the definition location.

Plugin registers `textDocument/definition` handler.

- [ ] **Step 4: Run tests, verify pass**
- [ ] **Step 5: Register, commit**

```bash
git commit -m "feat: add definition plugin"
```

### Task 22: References plugin

**Files:**
- Create: `src/plugins/references.ts`, `test/unit/references.test.ts`
- Reference: `../twee3-language-tools/src/spindle-0/references.ts`

- [ ] **Step 1: Write tests**

Core function:
```typescript
export function findReferences(
  uri: string, position: Position, workspace: WorkspaceModel,
  includeDeclaration: boolean,
): Array<{ uri: string; range: Range }>;
```

Test cases:
- Cursor on `:: Next` header → returns all `[[Next]]` links + `{goto "Next"}` refs across workspace
- Cursor on `$health` → returns declaration in StoryVariables + all usage sites
- Cursor on `{myWidget` → returns definition + all invocations
- Include declaration flag controls whether definition site is in results
- No references → returns empty (or just declaration if includeDeclaration)

- [ ] **Step 2: Run tests, verify failure**

- [ ] **Step 3: Implement references.ts**

Determine the symbol at cursor (passage, variable, widget). Scan all documents for references using link-parser (passages), variable regex (variables), or macro name matching (widgets). Plugin registers `textDocument/references` handler.

- [ ] **Step 4: Run tests, verify pass**
- [ ] **Step 5: Register, commit**

```bash
git commit -m "feat: add references plugin"
```

### Task 23: Rename plugin

**Files:**
- Create: `src/plugins/rename.ts`, `test/unit/rename.test.ts`
- Reference: `../twee3-language-tools/src/spindle-0/rename.ts`

- [ ] **Step 1: Write tests**

Core functions:
```typescript
export function prepareRename(
  uri: string, position: Position, workspace: WorkspaceModel,
): { range: Range; placeholder: string } | null;

export function computeRename(
  uri: string, position: Position, newName: string, workspace: WorkspaceModel,
): Map<string, Array<{ range: Range; newText: string }>>;  // uri → edits
```

Test cases:
- Rename passage `:: OldName` to `NewName` → edits header + all `[[OldName]]` links + all `{goto "OldName"}` refs
- Rename `$health` to `$hp` → edits declaration in StoryVariables + all `$health` usages
- Rename widget `myWidget` to `betterWidget` → edits definition + all invocations
- prepareRename on plain text → returns null (not renameable)
- Rename edits span multiple files (cross-file rename)

- [ ] **Step 2: Run tests, verify failure**

- [ ] **Step 3: Implement rename.ts**

`prepareRename`: identify symbol at cursor, return its range and current name as placeholder. Reject non-renameable positions.

`computeRename`: find all references (reuse references logic), produce a map of URI → text edits. Passages: edit header name + link text. Variables: edit sigil+name. Widgets: edit name string in definition + invocations.

Plugin registers both `textDocument/prepareRename` and `textDocument/rename`.

- [ ] **Step 4: Run tests, verify pass**
- [ ] **Step 5: Register, commit**

```bash
git commit -m "feat: add rename plugin"
```

---

## Phase 9: Display Plugins

> **Note:** Can be done in parallel with Phases 7 and 8.

### Task 24: Code lens plugin

**Files:**
- Create: `src/plugins/code-lens.ts`, `test/unit/code-lens.test.ts`
- Reference: `../twee3-language-tools/src/spindle-0/codelens.ts`

- [ ] **Step 1: Write tests**

Core function:
```typescript
export function computeCodeLenses(
  uri: string, workspace: WorkspaceModel,
): Array<{ range: Range; command: { title: string } }>;
```

Test cases:
- Passage with 3 incoming links → code lens shows "3 references" above `:: PassageName`
- Widget with 2 invocations → code lens shows "2 usages" above widget passage
- Variable in StoryVariables with 5 usages → code lens shows "5 usages"
- Passage with 0 references → code lens shows "0 references"
- Non-passage lines → no code lenses

- [ ] **Step 2: Run tests, verify failure**

- [ ] **Step 3: Implement code-lens.ts**

For each passage in the document: count references from PassageIndex link graph. For each widget: count invocations. For each variable declaration in StoryVariables: count usages. Produce code lenses at the header lines.

Plugin registers `textDocument/codeLens` handler.

- [ ] **Step 4: Run tests, verify pass**
- [ ] **Step 5: Register, commit**

```bash
git commit -m "feat: add code lens plugin"
```

### Task 25: Inlay hints plugin

**Files:**
- Create: `src/plugins/inlay-hints.ts`, `test/unit/inlay-hints.test.ts`
- Reference: `../twee3-language-tools/src/spindle-0/inlay-hints.ts`

- [ ] **Step 1: Write tests**

Core function:
```typescript
export function computeInlayHints(
  uri: string, range: Range, workspace: WorkspaceModel,
): Array<{ position: Position; label: string; kind: 'parameter' | 'type' }>;
```

Test cases:
- `{myWidget "hello" 42}` where widget has params `@label @count` → hints `label:` before `"hello"` and `count:` before `42`
- `{myWidget "hello"}` with 2 params → hint `label:` shown, missing param not hinted
- Widget with no params → no hints
- Non-widget macro → no parameter hints
- StoryVariables `$health = 100` → type hint `: number` after declaration

- [ ] **Step 2: Run tests, verify failure**

- [ ] **Step 3: Implement inlay-hints.ts**

For each macro in the visible range: if it's a widget invocation, match arguments to widget parameter names and produce parameter hints. For StoryVariables passage: infer types from initial values and show type hints.

Plugin registers `textDocument/inlayHint` handler.

- [ ] **Step 4: Run tests, verify pass**
- [ ] **Step 5: Register, commit**

```bash
git commit -m "feat: add inlay hints plugin"
```

### Task 26: Semantic tokens plugin

**Files:**
- Create: `src/plugins/semantic-tokens.ts`, `test/unit/semantic-tokens.test.ts`
- Reference: `../twee3-language-tools/src/spindle-0/semantic-tokens.ts`

- [ ] **Step 1: Write tests**

Core function:
```typescript
export const tokenLegend = {
  tokenTypes: ['function', 'variable', 'parameter', 'property', 'keyword',
    'string', 'number', 'comment', 'namespace', 'type', 'macro', 'regexp'],
  tokenModifiers: ['declaration', 'defaultLibrary', 'global', 'local', 'readonly'],
};

export function computeSemanticTokens(
  uri: string, workspace: WorkspaceModel,
): Array<{ line: number; startChar: number; length: number; tokenType: number; tokenModifiers: number }>;
```

Test cases:
- `:: PassageName` → `::` gets namespace token, `PassageName` gets namespace token
- `:: StoryVariables` → gets namespace + regexp (special passage) modifier
- `[widget nobr]` → each tag gets type token
- `{set $x = 1}` → `set` gets function+defaultLibrary, `$x` gets variable+global
- `{if _temp}` → `if` gets keyword+defaultLibrary, `_temp` gets variable+local
- `{for @item of $list}` → `@item` gets parameter+readonly
- `$player.health` → `$player` gets variable+global, `health` gets property

LSP semantic tokens use **delta encoding**: each token is encoded as (deltaLine, deltaStartChar, length, tokenType, tokenModifiers) relative to the previous token. The test should verify the encoded array.

- [ ] **Step 2: Run tests, verify failure**

- [ ] **Step 3: Implement semantic-tokens.ts**

Scan document line by line. For each line:
1. Check for passage header → emit namespace/type/macro/regexp tokens
2. Run macro parser → emit function tokens for macro names (with defaultLibrary if builtin, keyword if control-flow)
3. Scan for variables → emit variable tokens with sigil-based modifiers
4. Scan for dot-access → emit property tokens

Build the delta-encoded integer array required by the LSP SemanticTokens response.

Plugin registers `textDocument/semanticTokens/full` handler with the token legend.

- [ ] **Step 4: Run tests, verify pass**
- [ ] **Step 5: Register, commit**

```bash
git commit -m "feat: add semantic tokens plugin"
```

---

## Phase 10: Code Actions & Format Plugins

### Task 27: Code actions plugin

**Files:**
- Create: `src/plugins/code-actions.ts`, `test/unit/code-actions.test.ts`
- Reference: `../twee3-language-tools/src/spindle-0/code-actions.ts`

- [ ] **Step 1: Write tests**

Core function:
```typescript
export function computeCodeActions(
  uri: string, range: Range, diagnostics: Diagnostic[],
  workspace: WorkspaceModel,
): CodeAction[];

interface CodeAction {
  title: string;
  kind: string;
  diagnostics: Diagnostic[];
  edit: { uri: string; range: Range; newText: string }[];
}
```

Test cases:
- Diagnostic SP100 (undefined macro `myMacro`) → code action "Add 'myMacro' to spindle.config.yaml" with edit to config file
- Diagnostic SP200 (undeclared `$newVar`) → code action "Declare '$newVar' in StoryVariables" with edit inserting `$newVar = null` in StoryVariables passage
- Diagnostic SP202 (no StoryVariables) → code action "Create StoryVariables passage" with edit inserting `:: StoryVariables\n` at end of file
- Multiple diagnostics on same range → multiple code actions returned
- Non-actionable diagnostic (SP101) → no code action

- [ ] **Step 2: Run tests, verify failure**

- [ ] **Step 3: Implement code-actions.ts**

For each diagnostic in the requested range, check if it has a code action:
- SP100: generate YAML entry for the macro in config file
- SP200: append variable declaration to StoryVariables passage content
- SP202: insert a new StoryVariables passage

Plugin registers `textDocument/codeAction` handler, filtering by `codeActionKind: ['quickfix']`.

- [ ] **Step 4: Run tests, verify pass**
- [ ] **Step 5: Register, commit**

```bash
git commit -m "feat: add code actions plugin"
```

### Task 28: Format plugin

**Files:**
- Create: `src/plugins/format.ts`, `test/unit/format.test.ts`

- [ ] **Step 1: Write tests**

Core function:
```typescript
export function formatDocument(text: string): string;
export function formatRange(text: string, range: Range): string;
```

Test cases:
- Indentation: `{if $x}\n{set $y = 1}\n{/if}` → inner line indented by 2 spaces
- Nested indentation: `{if $x}\n{if $y}\n...\n{/if}\n{/if}` → 2 and 4 space indentation
- Trailing whitespace: `text   \n` → `text\n`
- Final newline: file without trailing newline → adds one
- Passage header spacing: `::  Name  [tag]` → `:: Name [tag]`
- Already formatted text → no changes
- Range format: only formats the specified range

- [ ] **Step 2: Run tests, verify failure**

- [ ] **Step 3: Implement format.ts**

Walk the document line by line. Track indentation level: increment after opening block macros, decrement on closing. Normalize whitespace. Produce text edits for lines that need changes.

Plugin registers `textDocument/formatting` and `textDocument/rangeFormatting` handlers.

- [ ] **Step 4: Run tests, verify pass**
- [ ] **Step 5: Register, commit**

```bash
git commit -m "feat: add format plugin"
```

---

## Phase 11: CLI Adapter

### Task 29: CLI check command

**Files:**
- Create: `src/cli/check.ts`, `src/cli/reporters/pretty.ts`, `src/cli/reporters/json.ts`, `src/cli/reporters/sarif.ts`, `test/integration/cli.test.ts`

- [ ] **Step 1: Write tests**

```typescript
describe('CLI check', () => {
  it('exits 0 for valid story', async () => {
    const code = await runCheck(['test/fixtures/valid-story.tw', '--format', 'json']);
    expect(code).toBe(0);
  });

  it('exits 1 for story with errors', async () => {
    const code = await runCheck(['test/fixtures/errors.tw', '--format', 'json']);
    expect(code).toBe(1);
  });

  it('json reporter produces valid JSON array', async () => {
    // Capture stdout, parse as JSON, verify structure
  });

  it('--severity error filters out warnings', async () => {
    // Run with --severity error, verify only errors in output
  });

  it('exits 0 with message when no files match glob', async () => {
    const code = await runCheck(['nonexistent/**/*.tw']);
    expect(code).toBe(0);
  });
});
```

- [ ] **Step 2: Run tests, verify failure**

- [ ] **Step 3: Implement reporters**

`pretty.ts`: Colored terminal output with `file:line:col severity message [SPxxx]` format.
`json.ts`: `{ files: [{ uri, diagnostics: [...] }] }` format.
`sarif.ts`: SARIF 2.1.0 format for GitHub Code Scanning upload.

- [ ] **Step 4: Implement check.ts**

```typescript
export async function runCheck(args: string[]): Promise<number> {
  // 1. Parse args: --format (pretty|json|sarif), --severity, --config, glob
  // 2. Glob for .tw/.twee files (default: **/*.{tw,twee})
  // 3. If no files: print "No files found", return 0
  // 4. Create WorkspaceModel, load all files from disk
  // 5. Run computeDiagnostics on each file
  // 6. Filter by severity if --severity flag set
  // 7. Format output via selected reporter
  // 8. Return: 0 if no errors, 1 if any error-severity diagnostics
}
```

- [ ] **Step 5: Run tests, verify pass**
- [ ] **Step 6: Commit**

```bash
git commit -m "feat: add CLI check command with pretty/json/sarif reporters"
```

### Task 30: CLI format command

**Files:**
- Create: `src/cli/format.ts`, `test/integration/cli-format.test.ts`

- [ ] **Step 1: Write tests**

```typescript
describe('CLI format', () => {
  it('--check exits 0 for already-formatted file', async () => {
    const code = await runFormat(['test/fixtures/valid-story.tw', '--check']);
    expect(code).toBe(0);
  });

  it('--check exits 1 for unformatted file', async () => {
    // Create temp file with bad formatting
    const code = await runFormat([tempFile, '--check']);
    expect(code).toBe(1);
  });

  it('formats file in place without --check', async () => {
    // Create temp file, run format, verify content changed
  });
});
```

- [ ] **Step 2: Run tests, verify failure**

- [ ] **Step 3: Implement format.ts**

```typescript
export async function runFormat(args: string[]): Promise<number> {
  // 1. Parse args: --check, glob
  // 2. Glob for .tw/.twee files
  // 3. For each file: read, format, compare
  // 4. --check mode: if any file differs, print diff, exit 1
  // 5. Normal mode: write formatted files, exit 0
}
```

- [ ] **Step 4: Run tests, verify pass**
- [ ] **Step 5: Commit**

```bash
git commit -m "feat: add CLI format command"
```

---

## Phase 12: Integration Tests & Polish

### Task 31: LSP integration tests

**Files:**
- Create: `test/integration/lsp.test.ts`

- [ ] **Step 1: Write integration tests**

Use `vscode-languageserver-protocol` to send/receive LSP messages over stdio:

```typescript
describe('LSP integration', () => {
  it('initialize returns expected capabilities', async () => {
    const result = await sendRequest('initialize', { ... });
    expect(result.capabilities.completionProvider).toBeDefined();
    expect(result.capabilities.hoverProvider).toBe(true);
    expect(result.capabilities.textDocumentSync).toBeDefined();
  });

  it('opening document triggers diagnostics', async () => {
    await sendNotification('textDocument/didOpen', { textDocument: errorDoc });
    const diags = await waitForNotification('textDocument/publishDiagnostics');
    expect(diags.diagnostics.length).toBeGreaterThan(0);
  });

  it('completion request returns macro names', async () => {
    const result = await sendRequest('textDocument/completion', {
      textDocument: { uri: validDoc.uri },
      position: { line: 2, character: 1 }, // after {
    });
    expect(result.items.some(i => i.label === 'set')).toBe(true);
  });

  it('hover returns macro description', async () => {
    const result = await sendRequest('textDocument/hover', {
      textDocument: { uri: validDoc.uri },
      position: macroPosition,
    });
    expect(result.contents).toContain('set');
  });

  it('definition returns passage location', async () => { ... });
  it('rename produces cross-file edits', async () => { ... });
});
```

- [ ] **Step 2: Run full test suite**

```bash
cd /media/clemens/storage/git/twine/spindle-lsp && npm test
```

Expected: All tests pass.

- [ ] **Step 3: Commit**

```bash
git commit -m "test: add LSP integration tests"
```

### Task 32: Build, verify, and finalize

- [ ] **Step 1: Full build**

```bash
npm run build
npm run typecheck
npm test
```

Expected: All clean.

- [ ] **Step 2: Test locally as global install**

```bash
npm link
spindle-lsp check ../RoidRage/src/story/
spindle-lsp --stdio  # Test with editor
```

- [ ] **Step 3: Final commit**

```bash
git commit -m "chore: finalize v0.1.0"
```

---

## Key Codebase Facts for Implementers

1. **Macro regex** from the existing extension: `/(?<!\\)\{(\/)?(?:((?:[#.][a-zA-Z][\w-]*\s*)*)([A-Za-z][\w-]*))(?:\s+(...)?)?\}/gmi` — group 1 is closing slash, group 2 is CSS prefix, group 3 is macro name, group 4 is raw args.

2. **Variable interpolation** `{$var}`, `{_var}`, `{@var}` must be replaced BEFORE macro regex runs. Replace with same-length placeholder to preserve positions.

3. **Parameter variant syntax**: `"text |+ text"` means: one required text arg, then optionally one more. `"receiver &+ text"` means: required receiver, then required text. `"...text"` means: any number of text args. The `Parameters` class parses these into a tree and validates against lexed `Arg[]`.

4. **Macro pairing**: Stack-based. Push opening macros, pop on matching closing. Only pair macros where `isBlock(name)` returns true.

5. **Children validation**: After pairing, check that each child macro's `parents` list includes the parent macro name, and that the parent's `children` constraints (min/max) are satisfied.

6. **`@rohal12/spindle` is external in esbuild** — its tooling entry reads `macro-registry.json` via `import.meta.url`, which breaks if bundled.

7. **All core code has zero LSP dependency**. Types use plain `Position`/`Range` interfaces, not `vscode-languageserver` types. The server adapter converts between them.

## Build & Verify Commands

```bash
cd /media/clemens/storage/git/twine/spindle-lsp
npm install           # Install deps
npm run typecheck     # TypeScript check
npm test              # Run all tests
npm run build         # Bundle to dist/bin.js
node dist/bin.js check test/fixtures/  # Test CLI
```
