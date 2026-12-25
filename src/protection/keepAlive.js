/**
 * Render Free does not provide an always-on guarantee. Do not use Facebook
 * session cookies for artificial traffic and do not self-ping to bypass sleep.
 */
"use strict";

let warned = false;

function start() {
  if (warned) return;
  warned = true;
  global.log?.info?.(
    "KEEP_ALIVE",
    "Disabled: Render Free may sleep after inactivity; use the documented Free lifecycle."
  );
}

function stop() {}

module.exports = { start, stop, isEnabled: () => false };
