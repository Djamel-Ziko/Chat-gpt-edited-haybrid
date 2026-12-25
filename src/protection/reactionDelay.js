/**
 * DAVID — reactionDelay module.
 * This legacy module is retained for compatibility but intentionally disabled.
 * Implemented reliability controls live in duplicateGuard, outgoingThrottle,
 * rateLimit, and mqttHealthCheck.
 */
"use strict";

const disabledReason = "Artificial reaction delays are not implemented; normal send throttling is handled centrally.";

function start() { return false; }
function stop() { return false; }
function wrapSendMessage() { return false; }
function wrapWithTyping() { return false; }
function isActive() { return false; }

module.exports = { start, stop, wrapSendMessage, wrapWithTyping, isActive, disabledReason };
