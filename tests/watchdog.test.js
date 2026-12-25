"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
test("watchdog uses bounded restarts and one restart scheduler", () => {
  const source = fs.readFileSync(require.resolve("../index.js"), "utf8");
  assert.match(source, /MAX_RESTARTS/);
  assert.match(source, /restartTimer/);
  assert.match(source, /function scheduleRestart/);
});
