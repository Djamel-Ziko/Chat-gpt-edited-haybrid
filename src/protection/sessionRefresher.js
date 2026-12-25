/**
 * DAVID — sessionRefresher module.
 * This legacy module is retained for compatibility but intentionally disabled.
 * Implemented reliability controls live in duplicateGuard, outgoingThrottle,
 * rateLimit, and mqttHealthCheck.
 */
"use strict";

const disabledReason = "FB Chat V2 session storage persists encrypted state but exposes no safe forced-refresh API.";

function start() { return false; }
function stop() { return false; }
function wrapSendMessage() { return false; }
function wrapWithTyping() { return false; }
function isActive() { return false; }

module.exports = { start, stop, wrapSendMessage, wrapWithTyping, isActive, disabledReason };
