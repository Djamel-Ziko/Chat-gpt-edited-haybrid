/**
 * DAVID — stealth module.
 * This legacy module is retained for compatibility but intentionally disabled.
 * Implemented reliability controls live in duplicateGuard, outgoingThrottle,
 * rateLimit, and mqttHealthCheck.
 */
"use strict";

const disabledReason = "Cookie-based page visits and user-agent rotation are disabled; they do not provide reliable Render uptime.";
function start() { return false; }
function stop() { return false; }
function wrapSendMessage() { return false; }
function wrapWithTyping() { return false; }
function isActive() { return false; }

function getUA() { return 'fbchat-v2'; }
function rotateUA() { return 'fbchat-v2'; }

module.exports = { start, stop, wrapSendMessage, wrapWithTyping, isActive, disabledReason, getUA, rotateUA };
