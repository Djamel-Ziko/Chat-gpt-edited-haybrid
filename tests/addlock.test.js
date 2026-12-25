"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const addlock = require("../src/commands/addlock");
test("AddLock accepts only explicit numeric Facebook UIDs", () => {
  assert.equal(addlock._test.extractUID("1234567890"), "1234567890");
  assert.equal(addlock._test.extractUID("https://facebook.com/profile.php?id=1234567890"), "1234567890");
  assert.equal(addlock._test.extractUID("https://facebook.com/1234567890"), "1234567890");
  assert.equal(addlock._test.extractUID("https://facebook.com/some.username"), null);
});
test("AddLock queue deduplicates UIDs and rejects malformed values", () => {
  assert.deepEqual(addlock._test.uniqueIDs(["1234567890", "1234567890", "bad", "1234567891"]), ["1234567890", "1234567891"]);
});
test("AddLock recognizes supported leave-event shapes", () => {
  assert.equal(addlock._test.isLeaveEvent({ logMessageType: "log:unsubscribe" }), true);
  assert.equal(addlock._test.isLeaveEvent({ type: "message" }), false);
  assert.equal(addlock._test.getLeftUID({ logMessageData: { leftParticipantFbId: "1234567890" } }), "1234567890");
});
