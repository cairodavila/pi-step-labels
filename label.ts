// Pure parsing, no pi imports, so it runs under plain `node --test`.

export interface StepLabel {
	/** The comment marker the label was written with: `#`, `//`, `--`, `;` or `%`. */
	marker: string;
	step: string;
	description: string;
	/** The script with the label line removed. */
	body: string;
}

const LABEL = /^\s*(#|\/\/|--|;|%)\s*\[([^\]\n]+)\][ \t]*(.*)$/;
const CODEMODE_OPTIONS = /^\s*\/\/\s*@options:/;

/** `<comment> [step] description` on the first line of a script, or the second after codemode's `// @options:`. */
export function parseLabel(text: string): StepLabel | undefined {
	const lines = text.split("\n");
	const index = CODEMODE_OPTIONS.test(lines[0]) ? 1 : 0;
	const match = lines[index]?.match(LABEL);
	if (!match) return undefined;
	lines.splice(index, 1);
	return { marker: match[1], step: match[2].trim(), description: match[3].trim(), body: lines.join("\n") };
}

/** How the header is separated from the call: a blank line, or a full-width rule. */
export type Style = "stacked" | "divider";

/** `stepLabels.style` from pi's settings (global, or a project's .pi/settings.json); anything else is "stacked". */
export function readStyle(settings: unknown): Style {
	const style = (settings as { stepLabels?: { style?: unknown } } | undefined)?.stepLabels?.style;
	return style === "divider" ? "divider" : "stacked";
}

/** "summary" draws each tool row as one line (label, status, time); "full" is pi's own call and result. */
export type View = "full" | "summary";

/** `stepLabels.view` from pi's settings; anything else is "full". */
export function readView(settings: unknown): View {
	const view = (settings as { stepLabels?: { view?: unknown } } | undefined)?.stepLabels?.view;
	return view === "summary" ? "summary" : "full";
}

/** How one row is drawn: pi's own way, or in summary view one line, the full call, or the full call expanded. */
export type RowMode = "native" | "summary" | "full" | "expanded";

/**
 * Counts clicks on one tool row. A click flips only that row's `expanded`; ctrl+o (and the view toggle) sets every
 * row to the global value. So a flip while the global value and the view stay the same is a click, and any change
 * to either starts the row over. In summary view, clicks step summary → full → expanded → summary, skipping
 * expanded when it would show nothing more.
 */
export class RowClicks {
	private stage: "summary" | "full" | "expanded" = "summary";
	/** Whether the call and the result look the same expanded as in the full step; the renderer keeps these current. */
	callSame = false;
	resultSame = false;
	/** pi builds a row collapsed and then sets it to the global value; flips before that first match aren't clicks. */
	private synced = false;
	private expanded?: boolean;
	private global?: boolean;
	private view?: View;

	track(expanded: boolean, global: boolean | undefined, view: View) {
		if (global !== this.global || view !== this.view) {
			this.stage = "summary";
			this.synced = false;
		} else if (this.synced && expanded !== this.expanded) {
			const canExpand = !(this.callSame && this.resultSame);
			this.stage = this.stage === "summary" ? "full" : this.stage === "full" && canExpand ? "expanded" : "summary";
		}
		if (expanded === global) this.synced = true;
		this.expanded = expanded;
		this.global = global;
		this.view = view;
	}

	mode(view: View): RowMode {
		return view === "summary" ? this.stage : "native";
	}
}

/** `340ms`, `1.2s`, `2m05s`. */
export function formatDuration(ms: number): string {
	if (ms < 1000) return `${Math.round(ms)}ms`;
	if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
	const seconds = Math.floor(ms / 1000);
	return `${Math.floor(seconds / 60)}m${String(seconds % 60).padStart(2, "0")}s`;
}

/** First line of the first non-empty string argument, nested proxy `args` included: a path, a command, a query. */
export function argHint(args: unknown): string {
	if (!args || typeof args !== "object" || Array.isArray(args)) return "";
	for (const [key, value] of Object.entries(args)) {
		if (key === "tool") continue; // an MCP proxy's tool name is already in the header
		if (typeof value === "string" && value.trim()) return value.trim().split("\n")[0];
		if (key === "args") {
			const nested = argHint(value);
			if (nested) return nested;
		}
	}
	return "";
}
