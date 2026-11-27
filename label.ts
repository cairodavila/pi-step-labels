// Pure parsing, no pi imports, so it runs under plain `node --test`.

export interface StepLabel {
	step: string;
	description: string;
	/** The script with the label line removed. */
	body: string;
}

const BASH_LABEL = /^\s*#\s*\[([^\]\n]+)\][ \t]*(.*)$/;
const JS_LABEL = /^\s*\/\/\s*\[([^\]\n]+)\][ \t]*(.*)$/;
const JS_OPTIONS = /^\s*\/\/\s*@options:/;

/** `# [step] description` on the first line of a shell command. */
export function parseShellLabel(command: string): StepLabel | undefined {
	return parseLine(command, 0, BASH_LABEL);
}

/** `// [step] description` on the first line of a codemode script, or the second after `// @options:`. */
export function parseScriptLabel(code: string): StepLabel | undefined {
	const index = JS_OPTIONS.test(code.split("\n", 1)[0]) ? 1 : 0;
	return parseLine(code, index, JS_LABEL);
}

function parseLine(text: string, index: number, pattern: RegExp): StepLabel | undefined {
	const lines = text.split("\n");
	const match = lines[index]?.match(pattern);
	if (!match) return undefined;
	lines.splice(index, 1);
	return { step: match[1].trim(), description: match[2].trim(), body: lines.join("\n") };
}
