"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const handlerEvents = require("../src/engine/handlerEvents");
test("event hooks run once per command object even when aliases are registered", async () => {
  const previous = global.GoatBot;
  global.GoatBot = { config: {}, botID: null };
  let calls = 0;
  const command = { onEvent: async () => { calls += 1; } };
  const commands = new Map([["addlock", command], ["memberlock", command], ["قفل-الأعضاء", command]]);
  try {
    await handlerEvents({ sendMessage: async () => {} }, { type: "event", threadID: "123456789", logMessageType: "log:unsubscribe" }, commands);
    assert.equal(calls, 1);
  } finally { global.GoatBot = previous; }
});
