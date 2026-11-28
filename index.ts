import type { ExtensionAPI, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { type Component, Container, Spacer, Text, truncateToWidth } from "@earendil-works/pi-tui";
import {
	argHint,
	formatDuration,
	parseLabel,
	readStyle,
	readView,
	type StepLabel,
	type Style,
	type View,
} from "./label.ts";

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
	let style: Style = "stacked";
	let view: View = "full";
	pi.on("session_start", () => {
		const settings = pi.getSettings();
		style = readStyle(settings);
		view = readView(settings);
	});

	pi.registerShortcut("alt+o", {
		description: "Toggle one-line tool rows (step label, status, time)",
		handler: async (ctx) => {
			view = view === "summary" ? "full" : "summary";
			// setToolsExpanded only redraws the rows when the value changes, so flip it and back.
			const expanded = ctx.ui.getToolsExpanded();
			ctx.ui.setToolsExpanded(!expanded);
			ctx.ui.setToolsExpanded(expanded);
			ctx.ui.notify(`Tool rows: ${view}`, "info");
		},
	});

	// Appended to the chained prompt, not pushed to promptGuidelines: once any extension returns a whole
	// systemPrompt (ponytail, pi-yaml-hooks, @parallel-web do), pi ignores structured guidelines.
	pi.on("before_agent_start", (event) => {
		if (event.systemPrompt.includes(LABEL_RULE)) return undefined;
		return { systemPrompt: `${event.systemPrompt.trimEnd()}\n\n${LABEL_RULE}` };
	});

	pi.registerToolRenderer((toolName, next) => {
		const definition = next();
		if (!definition) return definition;
		const { renderCall, renderResult } = definition;
		// This resolver runs once per tool row, so `built` is per row.
		let built = false;

		return {
			...definition,
			// Summary rows draw their own one-line shell, without the default box's padding lines. pi reads this on every
			// redraw, but the row's constructor attaches its container from the first read only, so that one always gets
			// the tool's own shell: a row built in summary view can then still go back to the full view.
			get renderShell() {
				if (!built) {
					built = true;
					return definition.renderShell;
				}
				return view === "summary" ? "self" : definition.renderShell;
			},
			renderResult(result, options, theme, context) {
				if (view === "summary") return new Hidden();
				// A renderer that throws gets pi's own fallback, which isn't exported to call directly.
				if (!renderResult) throw new Error("no renderResult");
				const last = context.lastComponent instanceof Hidden ? undefined : context.lastComponent;
				return renderResult(result, options, theme, { ...context, lastComponent: last });
			},
			renderCall(args, theme, context) {
				if (view === "summary") return summaryLine(toolName, args, theme, context);
				stopTicker(context.state);
				if (!renderCall) throw new Error("no renderCall");
				const last = context.lastComponent instanceof SummaryLine ? undefined : context.lastComponent;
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
				const separator = style === "divider" ? (line: string) => theme.fg("borderMuted", line) : undefined;
				out.set(header, inner, separator);
				return out;
			},
		};
	});
}

type Theme = Parameters<NonNullable<ToolDefinition["renderCall"]>>[1];
type RenderContext = Parameters<NonNullable<ToolDefinition["renderCall"]>>[2];

/** One line: tool name, `[step] description` (or the first argument), status and time. */
function summaryLine(toolName: string, args: unknown, theme: Theme, context: RenderContext): SummaryLine {
	const line = context.lastComponent instanceof SummaryLine ? context.lastComponent : new SummaryLine();
	const call = args && typeof args === "object" ? (args as Args) : {};
	let text = theme.fg("accent", theme.bold(toolName));
	if (typeof call.tool === "string") text += " " + theme.fg("muted", call.tool);
	const label = findScript(call)?.label;
	if (label) {
		text += "  " + theme.fg("toolTitle", theme.bold(label.step));
		if (label.description) text += theme.fg("muted", ` ${label.marker} `) + theme.fg("text", label.description);
	} else {
		const hint = argHint(call);
		if (hint) text += "  " + theme.fg("muted", hint);
	}
	line.text = `${text}  ${status(theme, context)}`;
	line.pad = context.outputPad;
	const bg = context.isPartial ? "toolPendingBg" : context.isError ? "toolErrorBg" : "toolSuccessBg";
	line.paint = (row) => theme.bg(bg, row);
	return line;
}

interface Ticker {
	startedAt?: number;
	timer?: ReturnType<typeof setInterval>;
}

/** ✓/✗ with pi's recorded duration once settled; while running, a clock that redraws the row every second. */
function status(theme: Theme, context: RenderContext): string {
	const ticker = ((context.state as { stepLabels?: Ticker }).stepLabels ??= {});
	if (!context.isPartial) {
		stopTicker(context.state);
		const time = context.durationMs === undefined ? "" : " " + formatDuration(context.durationMs);
		return context.isError ? theme.fg("error", `✗${time}`) : theme.fg("success", `✓${time}`);
	}
	if (!context.executionStarted) return theme.fg("muted", "…");
	ticker.startedAt ??= Date.now();
	if (!ticker.timer) {
		ticker.timer = setInterval(context.invalidate, 1000);
		ticker.timer.unref?.();
	}
	return theme.fg("warning", `● ${formatDuration(Date.now() - ticker.startedAt)}`);
}

function stopTicker(state: unknown) {
	const ticker = (state as { stepLabels?: Ticker }).stepLabels;
	if (ticker?.timer) clearInterval(ticker.timer);
	if (ticker) ticker.timer = undefined;
}

/** A single line on the row's status background, cut to the width instead of wrapping. */
class SummaryLine implements Component {
	text = "";
	pad = 1;
	paint = (row: string) => row;
	render(width: number): string[] {
		const indent = " ".repeat(this.pad);
		const inner = Math.max(1, width - 2 * this.pad);
		return [this.paint(indent + truncateToWidth(this.text, inner, "…", true) + indent)];
	}
	invalidate() {}
}

/** The result slot in summary view. Its own class so the real renderer never gets it back as `lastComponent`. */
class Hidden extends Container {}

/** A full-width horizontal line. */
class Rule implements Component {
	constructor(public paint: (line: string) => string) {}
	render(width: number): string[] {
		return [this.paint("─".repeat(Math.max(1, width)))];
	}
	invalidate() {}
}

/**
 * Tool name, then the label line, a separator (a blank line, or a rule with `paint`), and the original call
 * rendering, unindented so it copies cleanly.
 */
class Wrapper extends Container {
	inner?: Component;
	private header = new Text("", 0, 0);
	private separator?: Component;

	set(header: string, inner: Component, paint?: (line: string) => string) {
		this.header.setText(header);
		if (inner !== this.inner || this.separator instanceof Rule !== !!paint) {
			this.separator = paint ? new Rule(paint) : new Spacer(1);
			this.clear();
			this.addChild(this.header);
			this.addChild(this.separator);
			this.addChild(inner);
			this.inner = inner;
		}
		if (paint && this.separator instanceof Rule) this.separator.paint = paint;
		this.invalidate();
	}
}
