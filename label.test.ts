import assert from "node:assert/strict";
import { test } from "node:test";
import { argHint, formatDuration, parseLabel, readStyle, readView } from "./label.ts";

test("shell label is lifted off the first line", () => {
	assert.deepEqual(parseLabel("# [build] compile it\nmake -j8\nls"), {
		marker: "#",
		step: "build",
		description: "compile it",
		body: "make -j8\nls",
	});
});

test("label still streaming: no newline yet", () => {
	assert.deepEqual(parseLabel("# [build] comp"), { marker: "#", step: "build", description: "comp", body: "" });
});

test("the marker is whatever comment syntax the script used", () => {
	assert.equal(parseLabel("// [scan] js\nx")?.marker, "//");
	assert.equal(parseLabel("-- [rig] luau\nprint(1)")?.marker, "--");
	assert.equal(parseLabel("; [asm] x\nnop")?.marker, ";");
});

test("plain comments, shebangs and unlabeled scripts are left alone", () => {
	assert.equal(parseLabel("# just a comment\nls"), undefined);
	assert.equal(parseLabel("#!/bin/bash\n# [x] second line"), undefined);
	assert.equal(parseLabel("ls\n# [late] not first"), undefined);
	assert.equal(parseLabel("echo '[x]'"), undefined);
});

test("label after codemode @options keeps the options line first", () => {
	const code = '// @options: {"timeout_ms": 1000}\n// [scan] read logs\nreturn 1;';
	assert.deepEqual(parseLabel(code), {
		marker: "//",
		step: "scan",
		description: "read logs",
		body: '// @options: {"timeout_ms": 1000}\nreturn 1;',
	});
});

test("label without description", () => {
	assert.deepEqual(parseLabel("// [scan]\nx"), { marker: "//", step: "scan", description: "", body: "x" });
});

test("style comes from stepLabels.style, defaulting to stacked", () => {
	assert.equal(readStyle({ stepLabels: { style: "divider" } }), "divider");
	assert.equal(readStyle({ stepLabels: { style: "stacked" } }), "stacked");
	assert.equal(readStyle({ stepLabels: { style: "fancy" } }), "stacked");
	assert.equal(readStyle({}), "stacked");
	assert.equal(readStyle(undefined), "stacked");
});

test("view comes from stepLabels.view, defaulting to full", () => {
	assert.equal(readView({ stepLabels: { view: "summary" } }), "summary");
	assert.equal(readView({ stepLabels: { view: "tiny" } }), "full");
	assert.equal(readView(undefined), "full");
});

test("durations read as ms, seconds, then minutes", () => {
	assert.equal(formatDuration(340), "340ms");
	assert.equal(formatDuration(1234), "1.2s");
	assert.equal(formatDuration(125_000), "2m05s");
});

test("arg hint is the first line of the first string arg, through MCP proxies", () => {
	assert.equal(argHint({ path: "src/a.ts", offset: 3 }), "src/a.ts");
	assert.equal(argHint({ command: "ls\nmore" }), "ls");
	assert.equal(argHint({ tool: "zen_click", args: { selector: "#go" } }), "#go");
	assert.equal(argHint({ n: 1 }), "");
	assert.equal(argHint(undefined), "");
});
