import assert from "node:assert/strict";
import { test } from "node:test";
import { parseLabel } from "./label.ts";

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
