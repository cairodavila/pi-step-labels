import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { type Component, Container, Spacer, Text } from "@earendil-works/pi-tui";
import { parseLabel, type StepLabel } from "./label.ts";

// Arguments that carry a script (bash command, codemode/Luau code, Python script, Cypher statement…).
// Prose fields like write's `content` are left out: a markdown `# [1.0.0]` heading is not a label.
const CODE_KEYS = ["command", "code", "script", "function", "statement", "query", "stdin"];

type Args = Record<string, unknown>;

interface Found {
	label?: StepLabel;
	/** The args with the label line removed from the script field. */
	args: Args;
}

/** The script field of a call, top level or inside an MCP proxy's `args`, with its label lifted off. */
function findScript(args: Args): Found | undefined {
	for (const key of CODE_KEYS) {
		const text = args[key];
		if (typeof text !== "string") continue;
		const label = parseLabel(text);
		return { label, args: label ? { ...args, [key]: label.body } : args };
	}
	const nested = args.args;
	if (nested && typeof nested === "object" && !Array.isArray(nested)) {
		const found = findScript(nested as Args);
		if (found) return { label: found.label, args: { ...args, args: found.args } };
	}
	return undefined;
}

// Without labels there is nothing to draw, so the extension asks the model for them.
const LABEL_RULE =
	"Label every call that runs a script (bash, codemode, MCP tools that take code: Python, Luau, JS, Cypher…) with a first-line comment in that script's own comment syntax, naming the step and what this call does: `# [build] compile the release binary` in bash or Python, `// [build] compile the release binary` in codemode or JS, `-- [build] …` in Luau or SQL. In codemode it goes on the second line when the script starts with `// @options:`, which must stay first. Use the same bracketed step name across all calls in that step, so the user can follow the progression. The label is not a reason to prefer bash: when calls are independent or chained, one labeled codemode call beats several bash calls.";

/** Puts the tool name and the `[step] description` comment of any script-running call in a header above it. */
export default function (pi: ExtensionAPI) {
	// Appended to the chained prompt, not pushed to promptGuidelines: once any extension returns a whole
	// systemPrompt (ponytail, pi-yaml-hooks, @parallel-web do), pi ignores structured guidelines.
	pi.on("before_agent_start", (event) => {
		if (event.systemPrompt.includes(LABEL_RULE)) return undefined;
		return { systemPrompt: `${event.systemPrompt.trimEnd()}\n\n${LABEL_RULE}` };
	});

	pi.registerToolRenderer((toolName, next) => {
		const definition = next();
		const renderCall = definition?.renderCall;
		if (!renderCall) return definition;

		return {
			...definition,
			renderCall(args, theme, context) {
				const last = context.lastComponent;
				const wrapper = last instanceof Wrapper ? last : undefined;
				const found = args && typeof args === "object" ? findScript(args as Args) : undefined;
				if (!found) return renderCall(args, theme, { ...context, lastComponent: wrapper ? wrapper.inner : last });

				const inner = renderCall(found.args, theme, { ...context, args: found.args, lastComponent: wrapper?.inner });
				// codemode draws its own "codemode" title first; the header already names the tool.
				if (toolName === "codemode" && inner instanceof Container) {
					const title = inner.children[0];
					if (title) inner.removeChild(title);
				}

				let header = theme.fg("accent", theme.bold(toolName));
				const proxied = (args as Args).tool;
				if (typeof proxied === "string") header += " " + theme.fg("muted", proxied);
				const { label } = found;
				if (label) {
					header += "\n" + theme.fg("toolTitle", theme.bold(label.step));
					if (label.description) header += theme.fg("muted", ` ${label.marker} `) + theme.fg("text", label.description);
				}
				const out = wrapper ?? new Wrapper();
				out.set(header, inner);
				return out;
			},
		};
	});
}

/** Tool name, then the label line, a blank line, and the original call rendering, unindented so it copies cleanly. */
class Wrapper extends Container {
	inner?: Component;
	private header = new Text("", 0, 0);

	set(header: string, inner: Component) {
		this.header.setText(header);
		if (inner !== this.inner) {
			this.clear();
			this.addChild(this.header);
			this.addChild(new Spacer(1));
			this.addChild(inner);
			this.inner = inner;
		}
		this.invalidate();
	}
}
