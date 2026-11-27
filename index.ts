import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Box, type Component, Container, Text } from "@earendil-works/pi-tui";
import { parseScriptLabel, parseShellLabel, type StepLabel } from "./label.ts";

// Which argument carries the script, and how its label line looks, per tool.
const TOOLS: Record<string, { field: string; parse: (text: string) => StepLabel | undefined }> = {
	bash: { field: "command", parse: parseShellLabel },
	powershell: { field: "command", parse: parseShellLabel },
	codemode: { field: "code", parse: parseScriptLabel },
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
					header += theme.fg("borderMuted", "  │  ") + theme.fg("toolTitle", theme.bold(label.step));
					if (label.description) header += theme.fg("muted", "  ") + theme.fg("text", label.description);
				}
				wrapper.set(header, inner);
				return wrapper;
			},
		};
	});
}

/** Header line, then the original call rendering indented under it. */
class Wrapper extends Container {
	inner?: Component;
	private header = new Text("", 0, 0);
	private body = new Box(2, 0);

	constructor() {
		super();
		this.addChild(this.header);
		this.addChild(this.body);
	}

	set(header: string, inner: Component) {
		this.header.setText(header);
		if (inner !== this.inner) {
			this.body.clear();
			this.body.addChild(inner);
			this.inner = inner;
		}
		this.body.invalidate();
	}
}
