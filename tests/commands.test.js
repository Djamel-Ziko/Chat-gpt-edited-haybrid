"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const { loadCommands } = require("../src/engine/loader");

test("all 45 migrated bot command modules load through the production loader", () => {
  const previous = global.GoatBot;
  global.GoatBot = { onChat: [] };
  try {
    const commands = loadCommands(path.join(__dirname, "../src/commands"));
    const uniqueCommands = new Set(commands.values());
    assert.equal(uniqueCommands.size, 45, "expected all 45 command modules to load");
    for (const command of uniqueCommands) {
      assert.ok(command.config?.name, "each command must expose config.name");
      assert.ok(
        typeof command.onStart === "function" || typeof command.onChat === "function",
        `command ${command.config.name} has no executable handler`,
      );
    }
  } finally {
    global.GoatBot = previous;
  }
});
