import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { type Component, Container, Spacer, Text } from "@earendil-works/pi-tui";
import { parseScriptLabel, parseShellLabel, type StepLabel } from "./label.ts";

// Which argument carries the script, and how its label line looks, per tool.
const TOOLS: Record<string, { field: string; comment: string; parse: (text: string) => StepLabel | undefined }> = {
	bash: { field: "command", comment: "#", parse: parseShellLabel },
	powershell: { field: "command", comment: "#", parse: parseShellLabel },
	codemode: { field: "code", comment: "//", parse: parseScriptLabel },
};

/** Lifts the `[step] description` comment off a bash/codemode call into a header above the call. */
export default function (pi: ExtensionAPI) {
	pi.registerToolRenderer((toolName, next) => {
		const definition = next();
		const tool = TOOLS[toolName];
		const renderCall = definition?.renderCall;
		if (!tool || !renderCall) return definition;

		return {
			...definition,
			renderCall(args, theme, context) {
				const wrapper = (context.lastComponent as Wrapper | undefined) ?? new Wrapper();
				const text = args?.[tool.field];
				const label = typeof text === "string" ? tool.parse(text) : undefined;
				const innerArgs = label ? { ...args, [tool.field]: label.body } : args;

				const inner = renderCall(innerArgs, theme, { ...context, args: innerArgs, lastComponent: wrapper.inner });
				// codemode draws its own "codemode" title first; the header already names the tool.
				if (toolName === "codemode" && typeof text === "string" && inner instanceof Container) {
					const title = inner.children[0];
					if (title) inner.removeChild(title);
				}

				let header = theme.fg("accent", theme.bold(toolName));
				if (label) {
					header += "\n" + theme.fg("toolTitle", theme.bold(label.step));
					if (label.description) header += theme.fg("muted", ` ${tool.comment} `) + theme.fg("text", label.description);
				}
				wrapper.set(header, inner);
				return wrapper;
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
