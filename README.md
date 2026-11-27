# pi-step-labels

[![npm](https://img.shields.io/npm/v/pi-step-labels)](https://www.npmjs.com/package/pi-step-labels)
[![MIT License](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

shows what each tool call in [pi](https://github.com/badlogic/pi-mono) is for, in a header above the call.

when an agent starts a script with a label comment, like `# [build] compile the release binary`, this extension takes that line off the code and draws it as a header. the tool name comes first, then the step and its description, a blank line, and the call as pi normally draws it:

```text
bash
build # compile the release binary

$ cargo build --release
```

```text
codemode
scan // count tool calls per week

const r = await tools.bash({ command: "..." });
return r.output;
```

```text
mcp__roblox_studio execute_luau
rig-fix -- reparent the arm bones

...
```

the step name stays the same across all the calls in one step, so a long run reads as a list of steps instead of a wall of shell.

## install

```bash
pi install npm:pi-step-labels
```

## make the agent write labels

the extension only draws labels, it doesn't ask for them. add an instruction to your `APPEND_SYSTEM.md` (or `AGENTS.md`), for example:

```markdown
- label every call that runs a script (bash, codemode, MCP tools that take code: Python, Luau, JS, Cypher…) with a first-line comment in that script's own comment syntax, naming the step and what this call does: `# [build] compile the release binary` in bash or Python, `// [build] …` in codemode or JS, `-- [build] …` in Luau or SQL. in codemode it goes on the second line when the script starts with `// @options:`, which must stay first. same bracketed step name across all calls in that step.
```

## what counts as a label

- the first line of the script (or the second, after codemode's `// @options:` line)
- a comment marker, `#`, `//`, `--`, `;` or `%`, then `[step]`, then an optional description
- the marker you see between the step and the description is the one the agent wrote

a plain comment (`# build it`), a shebang, or a label further down the script is left alone.

## which calls

any tool whose arguments have a script in `command`, `code`, `script`, `function`, `statement`, `query` or `stdin`, either at the top level or inside an MCP proxy's `args`. for MCP proxies the header also names the tool that was called on the server.

tools without a script field (`read`, `edit`, `write`…) are drawn as before. `write`'s `content` is skipped on purpose, so a markdown `# [1.0.0]` heading isn't taken for a label.

the label is removed from the display only. the model and the tool still get the script exactly as written.

## tip: MCP rows

[pi-mcp-adapter](https://www.npmjs.com/package/pi-mcp-adapter) draws its calls without a background by default. to give them the same boxed row as bash and codemode, set this in its config (`~/.pi/agent/mcp-adapter.json`):

```json
{ "settings": { "toolResultRendering": "boxed" } }
```

## development

```bash
npm install
npm test
npm run typecheck
```

## license

MIT
