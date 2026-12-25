/**
 * DAVID — duplicate event guard with bounded memory and TTL.
 */
"use strict";

const processed = new Map();
let cleanupTimer = null;
const DEFAULT_TTL_MS = 60_000;
const MAX_ENTRIES = 10_000;

function isDuplicate(messageID, ttlMs = DEFAULT_TTL_MS) {
  if (messageID === undefined || messageID === null || messageID === "") return false;
  const id = String(messageID);
  const now = Date.now();
  const previous = processed.get(id);
  if (previous && now - previous < ttlMs) return true;

  processed.set(id, now);
  if (processed.size > MAX_ENTRIES) {
    const oldest = processed.keys().next().value;
    if (oldest !== undefined) processed.delete(oldest);
  }
  return false;
}

function start() {
  if (cleanupTimer) return;
  cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [id, timestamp] of processed) {
      if (now - timestamp > DEFAULT_TTL_MS) processed.delete(id);
    }
  }, 30_000);
  cleanupTimer.unref?.();
}

function stop() {
  if (cleanupTimer) clearInterval(cleanupTimer);
  cleanupTimer = null;
  processed.clear();
}

module.exports = { start, stop, isDuplicate, get size() { return processed.size; } };
