# Spindle-0 Macro Definition Reference

This document covers how to define custom macros for the Spindle-0 story format in Twee 3 Language Tools. Macro definitions provide the extension with information about your macros so it can offer diagnostics, autocomplete, hover documentation, parameter validation, and more.

## Configuration File

Macro definitions go in a file named `*.twee-config.yaml`, `*.twee-config.yml`, or `*.twee-config.json` anywhere in your workspace. The file uses a `spindle-0` top-level key to scope definitions to the Spindle format.

### YAML Example

```yaml
spindle-0:
  macros:
    alert:
      name: alert
      description: |-
        Displays an alert dialog with the given message.

        Usage: `{alert "message"}`
      parameters:
        - "text"

    confirm:
      name: confirm
      description: |-
        Displays a confirmation dialog. Runs its body if confirmed.

        Usage:
        ```
        {confirm "question"}
          ...
        {/confirm}
        ```
      container: true
      parameters:
        - "text"
```

### JSON Example

```json
{
  "spindle-0": {
    "macros": {
      "alert": {
        "name": "alert",
        "description": "Displays an alert dialog with the given message.\n\nUsage: `{alert \"message\"}`",
        "parameters": ["text"]
      },
      "confirm": {
        "name": "confirm",
        "description": "Displays a confirmation dialog. Runs its body if confirmed.",
        "container": true,
        "parameters": ["text"]
      }
    }
  }
}
```

---

## Macro Definition Schema

Each macro is defined as an object under `spindle-0.macros.<macroName>`. All fields are optional unless noted.

| Field | Type | Description |
|-------|------|-------------|
| `name` | `string` | The macro name. Should match the key. Used for display purposes. |
| `description` | `string` | Markdown-formatted description shown on hover and in signature help. |
| `container` | `boolean` | Whether the macro has a body: `{macro}...{/macro}`. Default: `false` (self-closing). |
| `parameters` | `string[]` | Parameter validation signatures. Each string is one valid calling signature (variant). See [Parameter Types](#parameter-types). Use `[]` for macros that take no arguments. Omit to skip validation. |
| `skipArgs` | `boolean` | Skip argument parsing entirely. Use for macros with non-standard syntax. Default: `false`. |
| `children` | `object[]` | Child macros allowed inside this container. See [Children](#children). |
| `parents` | `string[]` | Parent macros this macro must appear inside. |
| `decoration` | `object` | Custom editor decoration for this macro's invocations. Accepts any [VSCode DecorationRenderOptions](https://code.visualstudio.com/api/references/vscode-api#DecorationRenderOptions). |

### Children

The `children` field defines which macros may appear inside a container macro, with optional count constraints.

```yaml
children:
  - name: "case"        # child macro name
    min: 1              # minimum required instances (optional)
    max: 1              # maximum allowed instances (optional)
```

| Field | Type | Description |
|-------|------|-------------|
| `name` | `string` | **Required.** Name of the child macro. |
| `min` | `number` | Minimum number of instances required. Omit for no minimum. |
| `max` | `number` | Maximum number of instances allowed. Omit for no maximum. |

### Parents

The `parents` field restricts where a macro can appear. If specified, the macro is only valid inside one of the listed parent macros.

```yaml
else:
  name: else
  parents:
    - "if"
```

---

## Parameter Types

The `parameters` field is an array of strings. Each string describes one valid calling signature (variant). The extension tries all variants and picks the best match.

### Available Types

| Type | Matches | Example |
|------|---------|---------|
| `text` | Bareword, quoted string, boolean, null, NaN, number | `{macro hello}`, `{macro "hello"}`, `{macro 42}` |
| `string` | Quoted string only | `{macro "hello"}`, `{macro 'hello'}` |
| `number` | Numeric literal | `{macro 42}`, `{macro 3.14}` |
| `bareword` | Unquoted identifier | `{macro hello}` |
| `bool` / `boolean` | `true` or `false` | `{macro true}` |
| `true` | Literal `true` only | `{macro true}` |
| `false` | Literal `false` only | `{macro false}` |
| `null` | Literal `null` | `{macro null}` |
| `undefined` | Literal `undefined` | `{macro undefined}` |
| `NaN` | Literal `NaN` | `{macro NaN}` |
| `var` | Any variable reference | `{macro $health}`, `{macro _temp}`, `{macro @item}` |
| `receiver` | Quoted variable string (for input binding) | `{macro "$health"}` |
| `link` | Link markup | `{macro [[Go->Target]]}` |
| `linkNoSetter` | Link markup without setter syntax | `{macro [[Target]]}` |
| `image` | Image markup | `{macro [img[pic.png]]}` |
| `imageNoSetter` | Image markup without setter syntax | `{macro [img[pic.png]]}` |
| `passage` | Passage name (validates existence) | `{macro "MyPassage"}` |
| `'literal'` | Exact string match (single-quoted in the definition) | `{macro fade}` matches `'fade'` |

### Important: Variables and Expressions Always Pass

Variables (`$var`, `_var`, `@var`), `settings.*`/`setup.*` access, and backtick expressions are **always accepted** regardless of the parameter definition. The extension cannot statically check runtime values.

```
{textbox $dynamicValue}
```

This passes validation even if `textbox` expects `receiver &+ text`, because `$dynamicValue` could hold any value at runtime.

---

## Parameter Operators

Operators combine types into complex signatures describing multi-argument macros.

### Or `|`

Either the left or right type. Binds tightest of all operators.

```yaml
parameters:
  - "'fade'|'dissolve'|'none'"    # one of these three literals
  - "text|number"                  # a text value or a number
```

### And-Next `&+`

Left type followed by right type. Both are required.

```yaml
parameters:
  - "receiver &+ text"             # "$var" then a text value
  - "text &+ text &+ text"        # three text values in sequence
  - "text &+ 'fade'|'dissolve'"   # text then one of two literals
```

The last example is parsed as `text &+ ('fade'|'dissolve')` because `|` binds tighter than `&+`.

### Maybe-Next `|+`

Right type is optional. If a next argument exists, it must match.

```yaml
parameters:
  - "text |+ 'fade'|'dissolve'"   # text, optionally followed by fade/dissolve
  - "|+ text"                     # zero or one text argument
  - "|+ text &+ text"             # nothing, or two text values
```

Note on precedence: `'a' |+ 'b' &+ 'c'` is parsed as `'a' |+ ('b' &+ 'c')` — accepts `a` or `a b c`. Use parentheses for other groupings: `('a' |+ 'b') &+ 'c'` — accepts `a c` or `a b c`.

### Repeat `...`

Zero or more occurrences. Must be the last part of the signature.

```yaml
parameters:
  - "...text"                      # any number of text arguments
  - "...'a'|'b'"                   # any number of 'a' or 'b' (repeat binds looser than or)
  - "text &+ ...text"             # one or more text arguments
```

### Grouping `()`

Parentheses control precedence, just like in math.

```yaml
parameters:
  - "('a'|'b') &+ 'c'"           # (a or b), then c
  - "text &+ ('fade'|'dissolve'|'none')"
```

---

## Multiple Variants

The `parameters` array supports multiple calling signatures. The validator tries each variant and picks the best match.

```yaml
link:
  name: link
  container: true
  parameters:
    - "|+ text &+ text"    # {link "label" "passage"}...{/link}
    - ""                    # {link}...{/link}  (no arguments)
```

An empty string `""` represents a no-argument variant. An empty array `[]` means the macro accepts no arguments at all (any argument is an error).

```yaml
# Takes no arguments — providing any is an error
restart:
  name: restart
  parameters: []

# Has variants — can be called with or without arguments
link:
  name: link
  parameters:
    - "text"     # {link "label"}
    - ""         # {link}
```

---

## Enum Substitution

Enums are reusable string constants that expand inside `description` and `parameters` fields. They are defined under the `enums` key and referenced with `%enumName%` syntax.

### Defining Enums

```yaml
spindle-0:
  enums:
    transitions: "'fade'|'dissolve'|'slide'|'none'"
    directions: "'left'|'right'|'up'|'down'"
```

Enum names may contain alphanumeric characters and underscores (`a-z`, `A-Z`, `0-9`, `_`).

### Using Enums in Parameters

```yaml
spindle-0:
  enums:
    transitions: "'fade'|'dissolve'|'slide'|'none'"

  macros:
    animate:
      name: animate
      description: |-
        Animates an element with a transition.

        Transitions: %transitions%
      parameters:
        - "text &+ %transitions%"
```

The `%transitions%` is replaced with `'fade'|'dissolve'|'slide'|'none'` before the parameter string is parsed, producing: `text &+ 'fade'|'dissolve'|'slide'|'none'`.

### Using Enums in Descriptions

```yaml
colorPicker:
  name: colorPicker
  description: |-
    Displays a color picker.

    Available colors: %colors%
  parameters:
    - "%colors%"
```

The `%colors%` expands in both the description (shown on hover) and the parameter validation.

### Escaping Enums

To display a literal `%name%` without expansion, escape it with a backslash:

```yaml
description: "Use \\%name% to reference the enum"
```

### Built-in Enums

The extension provides one built-in enum:

| Enum | Value |
|------|-------|
| `workspaceDir` | Root directory URI of the workspace opened in VSCode |

### Cross-File Enums

Enums are global — they work across all `*.twee-config.*` files in the workspace. An enum defined in one file can be used in macro definitions in another file.

**Warning:** File processing order is not guaranteed. If you redefine the same enum differently in multiple files, the result is unpredictable. Keep enum definitions in a single file.

### Enum Example (JSON)

```json
{
  "spindle-0": {
    "enums": {
      "ease": "'linear'|'ease'|'ease-in'|'ease-out'|'ease-in-out'"
    },
    "macros": {
      "transition": {
        "name": "transition",
        "description": "Sets the passage transition.\n\nEasing: %ease%",
        "parameters": ["text &+ %ease%"]
      }
    }
  }
}
```

---

## Custom Decorations

The `decoration` field applies custom styling to macro invocations in the editor. It accepts any [VSCode DecorationRenderOptions](https://code.visualstudio.com/api/references/vscode-api#DecorationRenderOptions).

```yaml
spindle-0:
  macros:
    deprecated_macro:
      name: deprecated_macro
      description: "**Deprecated.** Use `{newMacro}` instead."
      decoration:
        color: "#888888"
        textDecoration: "line-through"
```

Enable this feature with the setting `twee3LanguageTools.spindle-0.definedMacroDecorations: true`.

---

## Full Example

```yaml
spindle-0:
  enums:
    easing: "'linear'|'ease'|'ease-in'|'ease-out'"

  macros:
    # Self-closing macro with typed parameters
    shake:
      name: shake
      description: |-
        Shakes the specified element.

        Usage: `{shake "selector" duration easing}`

        Easing: %easing%
      parameters:
        - "text &+ number |+ %easing%"

    # Container macro with children
    tabs:
      name: tabs
      container: true
      description: |-
        Creates a tabbed interface.

        Usage:
        ```
        {tabs}
          {tab "Label"}
            Content here
          {/tab}
        {/tabs}
        ```
      children:
        - name: tab
          min: 1
      parameters: []

    # Child macro
    tab:
      name: tab
      container: true
      parents:
        - tabs
      description: "Defines a tab within `{tabs}`. Usage: `{tab \"label\"}...{/tab}`"
      parameters:
        - "text"

    # Macro with custom decoration
    todo:
      name: todo
      description: "Marks a section as TODO. Not rendered in production."
      container: true
      parameters: []
      decoration:
        backgroundColor: "rgba(255, 255, 0, 0.1)"
        border: "1px dashed yellow"

    # Macro that skips argument parsing
    eval:
      name: eval
      description: "Evaluates raw JavaScript. Usage: `{eval code}`"
      skipArgs: true
```
