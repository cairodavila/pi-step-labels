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

/** Puts the tool name and the `[step] description` comment of any script-running call in a header above it. */
export default function (pi: ExtensionAPI) {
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
