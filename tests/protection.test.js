"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const duplicateGuard = require("../src/protection/duplicateGuard");
const outgoingThrottle = require("../src/protection/outgoingThrottle");
const mqttHealthCheck = require("../src/protection/mqttHealthCheck");
const { EventEmitter } = require("node:events");

test("duplicate guard suppresses repeated message IDs and permits new IDs", () => {
  duplicateGuard.start();
  try {
    assert.equal(duplicateGuard.isDuplicate("message-1"), false);
    assert.equal(duplicateGuard.isDuplicate("message-1"), true);
    assert.equal(duplicateGuard.isDuplicate("message-2"), false);
  } finally {
    duplicateGuard.stop();
  }
});

test("outgoing throttle bounds the queue and preserves send order", async () => {
  const previous = global.GoatBot;
  global.GoatBot = { config: { outgoingThrottle: { minIntervalMs: 1, maxQueue: 2 } } };

  let releaseFirst;
  const calls = [];
  const api = {
    sendMessage(message) {
      calls.push(message);
      if (message === "first") {
        return new Promise(resolve => { releaseFirst = () => resolve("first"); });
      }
      return Promise.resolve(message);
    },
  };

  outgoingThrottle.wrapSendMessage(api);
  try {
    const first = api.sendMessage("first", "thread");
    await new Promise(resolve => setTimeout(resolve, 10));
    const second = api.sendMessage("second", "thread");
    const third = api.sendMessage("third", "thread");

    await assert.rejects(third, /queue is full/i);
    releaseFirst();
    assert.deepEqual(await Promise.all([first, second]), ["first", "second"]);
    assert.deepEqual(calls, ["first", "second"]);
  } finally {
    outgoingThrottle.stop();
    global.GoatBot = previous;
  }
});

test("MQTT monitor records connection state and does not restart on silence", () => {
  const previous = global.GoatBot;
  global.GoatBot = {};
  const api = new EventEmitter();

  mqttHealthCheck.startHealthCheck(api);
  try {
    api.emit("connection-state", { state: "connected", reason: "" });
    assert.equal(global.GoatBot.mqttConnection.state, "connected");
    assert.ok(global.GoatBot.mqttLastConnectedAt > 0);

    api.emit("connection-state", { state: "reconnecting", reason: "network" });
    assert.equal(global.GoatBot.mqttConnection.state, "reconnecting");
    assert.equal(typeof global.GoatBot.reLoginBot, "undefined");
  } finally {
    mqttHealthCheck.stopHealthCheck();
    global.GoatBot = previous;
  }
});
