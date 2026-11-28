# changelog

## 0.2.0

- summary view: `alt+o` draws every tool row as one line, with the tool name, the `[step] # description` label (or the first argument), ✓/✗ and the duration, and a live clock while the call runs. `stepLabels.view: "summary"` starts sessions in it
- in summary view, clicking a row steps it through normal → expanded → one line again, skipping expanded when it would show nothing more; `ctrl+o` and `alt+o` fold every row back
- `/step-labels` command: a menu for `view` and `style`, or `/step-labels <key> <value>`; applies at once and saves to the global `settings.json`
- README: summary view, clicked-open row and `/step-labels` menu screenshots

## 0.1.1

- `stepLabels.style` setting: `stacked` (default, a blank line under the header) or `divider` (a full-width line under the header)
- README: before/after and divider screenshots

## 0.1.0

- first release. a `[step] description` comment on the first line of a script (`# [build] compile it`, `// [scan] read logs`, `-- [rig] reparent bones`) is taken off the code and shown as a header: the tool name, then the step and description, a blank line, then the call as pi draws it
- works for any tool whose arguments carry a script (`command`, `code`, `script`, `function`, `statement`, `query`, `stdin`), including MCP proxy calls, where the header also names the inner tool
- the separator between step and description is the comment marker the agent used (`#`, `//`, `--`, `;`, `%`)
- appends a rule to the system prompt asking the model to label its script calls, so no `APPEND_SYSTEM.md` edit is needed
- codemode: the label can sit on the second line, after `// @options:`; codemode's own title line is dropped since the header names the tool
