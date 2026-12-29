const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const sourcePath = path.join(__dirname, "..", "app", "api.ts");
const source = fs.readFileSync(sourcePath, "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const loaded = { exports: {} };
new Function("exports", "require", "module", compiled)(loaded.exports, require, loaded);

test("formats structured KiCad diagnostics for the editor", () => {
  assert.equal(
    loaded.exports.apiErrorMessage(
      { phase: "DRC", message: "timed out", stderr: "board parse diagnostic" },
      "fallback",
    ),
    "KiCad DRC failed: timed out\nstderr: board parse diagnostic",
  );
});

test("keeps legacy string and validation errors readable", () => {
  assert.equal(loaded.exports.apiErrorMessage("Project not found", "fallback"), "Project not found");
  assert.equal(loaded.exports.apiErrorMessage([{ msg: "Invalid value" }], "fallback"), "Invalid value");
});
