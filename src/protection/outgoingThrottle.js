/**
 * DAVID — bounded outgoing message queue.
 * Applies a predictable minimum interval and queue cap; it does not mimic users
 * or alter message contents.
 */
"use strict";

let apiRef = null;
let originalSend = null;
let pending = 0;
let queue = Promise.resolve();
let lastSentAt = 0;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function getConfig() {
  const cfg = global.GoatBot?.config?.outgoingThrottle || {};
  return {
    minIntervalMs: Math.max(0, Number(cfg.minIntervalMs) || 1000),
    maxQueue: Math.max(1, Number(cfg.maxQueue) || 100),
  };
}

function wrapSendMessage(api) {
  if (!api || typeof api.sendMessage !== "function") return false;
  if (apiRef === api && api.sendMessage !== originalSend) return false;

  apiRef = api;
  originalSend = api.sendMessage.bind(api);
  const { minIntervalMs, maxQueue } = getConfig();

  api.sendMessage = function throttledSendMessage(message, threadID, callback) {
    if (pending >= maxQueue) {
      const error = new Error(`Outgoing message queue is full (limit: ${maxQueue}).`);
      const rejected = Promise.reject(error);
      if (typeof callback === "function") rejected.catch(err => callback(err));
      return rejected;
    }

    pending += 1;
    const task = queue.then(async () => {
      const waitMs = Math.max(0, minIntervalMs - (Date.now() - lastSentAt));
      if (waitMs) await sleep(waitMs);
      lastSentAt = Date.now();
      return originalSend(message, threadID, callback);
    });

    queue = task.catch(() => undefined).finally(() => {
      pending = Math.max(0, pending - 1);
    });
    return task;
  };
  return true;
}

function stop() {
  if (apiRef && originalSend) apiRef.sendMessage = originalSend;
  apiRef = null;
  originalSend = null;
  pending = 0;
  queue = Promise.resolve();
  lastSentAt = 0;
}

module.exports = {
  wrapSendMessage,
  stop,
  getStatus: () => ({ active: Boolean(apiRef), pending }),
};
