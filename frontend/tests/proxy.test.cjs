const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const { pathToFileURL } = require("node:url");

test("API proxy waits longer than the backend KiCad time limits", async () => {
  const { default: config } = await import(pathToFileURL(path.join(__dirname, "..", "next.config.mjs")).href);
  assert.ok(config.experimental.proxyTimeout > (30 + 90 + 90) * 1000);
});
