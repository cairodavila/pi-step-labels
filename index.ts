import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
	type ExtensionAPI,
	type ExtensionUIContext,
	getAgentDir,
	type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { type Component, Container, Spacer, stripTerminalSequences, Text, truncateToWidth } from "@earendil-works/pi-tui";
import {
	argHint,
	formatDuration,
	parseLabel,
	RowClicks,
	readStyle,
	readView,
	type StepLabel,
	type Style,
	type View,
} from "./label.ts";

const CHOICES = { view: ["full", "summary"], style: ["stacked", "divider"] } as const;
type Key = keyof typeof CHOICES;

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
	// Renderers have no ctx; they need the global ctrl+o state to tell a click on one row from a toggle of all rows.
	let ui: ExtensionUIContext | undefined;
	pi.on("session_start", (_event, ctx) => {
		const settings = pi.getSettings();
		style = readStyle(settings);
		view = readView(settings);
		ui = ctx.ui;
	});

	/** setToolsExpanded only redraws the rows when the value changes, so flip it and back. */
	function redraw(ui: ExtensionUIContext) {
		const expanded = ui.getToolsExpanded();
		ui.setToolsExpanded(!expanded);
		ui.setToolsExpanded(expanded);
	}

	function set(key: Key, value: string, ui: ExtensionUIContext) {
		if (key === "view") view = value as View;
		else style = value as Style;
		redraw(ui);
	}

	pi.registerShortcut("alt+o", {
		description: "Toggle one-line tool rows (step label, status, time)",
		handler: async (ctx) => {
			set("view", view === "summary" ? "full" : "summary", ctx.ui);
			ctx.ui.notify(`Tool rows: ${view}`, "info");
		},
	});

	pi.registerCommand("step-labels", {
		description: "Set step-labels' view (full|summary) or style (stacked|divider) and save it to settings.json",
		getArgumentCompletions(prefix) {
			const items = Object.entries(CHOICES).flatMap(([key, values]) => values.map((v) => `${key} ${v}`));
			const matches = items.filter((item) => item.startsWith(prefix.trimStart()));
			return matches.length ? matches.map((value) => ({ value, label: value })) : null;
		},
		handler: async (args, ctx) => {
			let [key, value] = args.trim().split(/\s+/) as [string?, string?];
			if (!key) {
				const current = { view, style };
				const picked = await ctx.ui.select(
					"step-labels",
					Object.keys(CHOICES).map((k) => `${k}: ${current[k as Key]}`),
				);
				key = picked?.split(":")[0];
				if (!key) return;
			}
			if (!(key in CHOICES)) {
				ctx.ui.notify(`step-labels: unknown setting "${key}", use view or style`, "error");
				return;
			}
			const choices: readonly string[] = CHOICES[key as Key];
			value ??= await ctx.ui.select(`step-labels ${key}`, [...choices]);
			if (!value) return;
			if (!choices.includes(value)) {
				ctx.ui.notify(`step-labels: ${key} is one of ${choices.join(", ")}`, "error");
				return;
			}
			set(key as Key, value, ctx.ui);
			try {
				const path = saveSetting(key, value);
				ctx.ui.notify(`step-labels: ${key} = ${value}, saved to ${path}`, "info");
			} catch (error) {
				ctx.ui.notify(`step-labels: ${key} = ${value} for this session; not saved: ${(error as Error).message}`, "error");
			}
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
		// This resolver runs once per tool row, so `built` and `row` are per row.
		let built = false;
		const row = new RowClicks();
		// Whether each slot draws the same collapsed and expanded, so a click on the full row has nothing to open.
		let callSame = false;
		let resultSame = false; // until a final result has been compared, a click may still have more to open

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
				return row.mode(view) === "summary" ? "self" : definition.renderShell;
			},
			renderResult(result, options, theme, context) {
				const mode = row.mode(view);
				if (mode === "summary") return new Hidden();
				// A row clicked open from the summary shows full first, then expanded, whatever its own flag says.
				const expanded = mode === "native" ? options.expanded : mode === "expanded";
				if (!renderResult) {
					// A renderer that throws gets pi's own fallback, which isn't exported to call directly.
					if (mode === "native") throw new Error("no renderResult");
					if (mode === "full" && !options.isPartial) {
						resultSame = sameExpanded((e) => textPreview(result.content, e, theme));
						row.canExpand = !(callSame && resultSame);
					}
					return textPreview(result.content, expanded, theme);
				}
				// Not while running: the output still grows, and bash's renderer would start a timer in the probe's state.
				if (mode === "full" && !options.isPartial) {
					resultSame = sameExpanded((e) => renderResult(result, { ...options, expanded: e }, theme, probe(context, e)));
					row.canExpand = !(callSame && resultSame);
				}
				const last = context.lastComponent instanceof Hidden ? undefined : context.lastComponent;
				return renderResult(result, { ...options, expanded }, theme, { ...context, expanded, lastComponent: last });
			},
			renderCall(args, theme, context) {
				const before = row.mode(view);
				row.track(context.expanded, ui?.getToolsExpanded(), view);
				const mode = row.mode(view);
				// pi chose this redraw's container from renderShell before calling us; when that changes, draw once more.
				if ((before === "summary") !== (mode === "summary")) queueMicrotask(context.invalidate);
				if (mode === "summary") return summaryLine(toolName, args, theme, context);
				stopTicker(context.state);
				if (!renderCall) throw new Error("no renderCall");
				if (mode === "full" && !context.isPartial) {
					const shown = (args && typeof args === "object" ? findScript(args as Args)?.args : undefined) ?? args;
					callSame = sameExpanded((e) => renderCall(shown, theme, { ...probe(context, e), args: shown }));
					row.canExpand = !(callSame && resultSame);
				}
				if (mode !== "native") context = { ...context, expanded: mode === "expanded" };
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

/** A render context for a throwaway draw: its own components and state copy, and no redraw requests. */
function probe<C extends RenderContext>(context: C, expanded: boolean): C {
	return { ...context, expanded, lastComponent: undefined, state: { ...context.state }, invalidate: () => {} };
}

/**
 * Whether a slot shows the same text collapsed and expanded. Compared as plain text, since the two can pad lines
 * differently (bash's collapsed preview vs its expanded Text). If drawing fails, assume expanding shows more.
 */
function sameExpanded(draw: (expanded: boolean) => Component): boolean {
	const lines = (expanded: boolean) =>
		draw(expanded)
			.render(200)
			.map((line) => stripTerminalSequences(line).trimEnd())
			.join("\n")
			.trim();
	try {
		return lines(false) === lines(true);
	} catch {
		return false;
	}
}

/** Writes `stepLabels.<key>` into the global settings.json, leaving every other key as it is. */
function saveSetting(key: string, value: string): string {
	const path = join(getAgentDir(), "settings.json");
	let text = "{}";
	try {
		text = readFileSync(path, "utf-8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}
	// JSON.parse throws on a file it can't read, so a broken settings.json is never overwritten.
	const settings = JSON.parse(text.replace(/^\uFEFF/, "")) as { stepLabels?: Record<string, string> };
	settings.stepLabels = { ...settings.stepLabels, [key]: value };
	// pi writes settings with the same formatting, and its own saves merge into the file, so this key survives them.
	writeFileSync(path, JSON.stringify(settings, null, 2), "utf-8");
	return path;
}

/** pi's plain-text result fallback: the text content, cut to 10 lines unless expanded. */
function textPreview(content: { type: string; text?: string }[], expanded: boolean, theme: Theme): Text {
	const lines = content
		.flatMap((part) => (part.type === "text" && part.text ? [part.text] : []))
		.join("\n")
		.split("\n");
	const shown = expanded ? lines : lines.slice(0, 10);
	let text = shown.map((line) => theme.fg("toolOutput", line)).join("\n");
	if (lines.length > shown.length) text += theme.fg("muted", `\n... (${lines.length - shown.length} more lines)`);
	return new Text(text, 0, 0);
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
