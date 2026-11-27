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
