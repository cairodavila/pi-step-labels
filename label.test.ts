import assert from "node:assert/strict";
import { test } from "node:test";
import { parseScriptLabel, parseShellLabel } from "./label.ts";

test("shell label is lifted off the first line", () => {
	assert.deepEqual(parseShellLabel("# [build] compile it\nmake -j8\nls"), {
		step: "build",
		description: "compile it",
		body: "make -j8\nls",
	});
});

test("shell label still streaming: no newline yet", () => {
	assert.deepEqual(parseShellLabel("# [build] comp"), { step: "build", description: "comp", body: "" });
});

test("plain shell comments and unlabeled commands are left alone", () => {
	assert.equal(parseShellLabel("# just a comment\nls"), undefined);
	assert.equal(parseShellLabel("ls\n# [late] not first"), undefined);
	assert.equal(parseShellLabel("echo '[x]'"), undefined);
});

test("script label on line 1", () => {
	assert.deepEqual(parseScriptLabel("// [scan] read logs\nconst r = 1;"), {
		step: "scan",
		description: "read logs",
		body: "const r = 1;",
	});
});

test("script label after @options keeps the options line first", () => {
	const code = '// @options: {"timeout_ms": 1000}\n// [scan] read logs\nreturn 1;';
	assert.deepEqual(parseScriptLabel(code), {
		step: "scan",
		description: "read logs",
		body: '// @options: {"timeout_ms": 1000}\nreturn 1;',
	});
});

test("label without description", () => {
	assert.deepEqual(parseScriptLabel("// [scan]\nx"), { step: "scan", description: "", body: "x" });
});
