/**
 * DAVID — MQTT connection-state monitor for fbchat-v2.
 * Silence alone is not a disconnect: quiet conversations are normal.
 * The fbchat-v2 listener owns network retries; this module never forces
 * a new Facebook login based on message inactivity.
 */
"use strict";

let apiRef = null;
let stateHandler = null;

function markActivity() {
  global.lastMqttActivity = Date.now();
}

function startHealthCheck(api) {
  if (!api || typeof api.on !== "function") return false;
  stopHealthCheck();
  apiRef = api;
  stateHandler = state => {
    const snapshot = state && typeof state === "object" ? state : { state: String(state || "unknown") };
    global.GoatBot = global.GoatBot || {};
    global.GoatBot.mqttConnection = { ...snapshot, observedAt: Date.now() };
    if (snapshot.state === "connected") {
      global.GoatBot.mqttLastConnectedAt = Date.now();
      markActivity();
      global.log?.info?.("MQTT_HEALTH", "fbchat-v2 listener connected.");
    } else if (["fatal", "auth_required"].includes(snapshot.state)) {
      global.log?.error?.("MQTT_HEALTH", `fbchat-v2 listener state: ${snapshot.state} (${snapshot.reason || "unknown"})`);
    } else if (snapshot.state === "reconnecting") {
      global.log?.warn?.("MQTT_HEALTH", `fbchat-v2 reconnecting (${snapshot.reason || "network"}).`);
    }
  };
  api.on("connection-state", stateHandler);
  return true;
}

function stopHealthCheck() {
  if (apiRef && stateHandler && typeof apiRef.off === "function") {
    apiRef.off("connection-state", stateHandler);
  }
  apiRef = null;
  stateHandler = null;
}

function getStatus() {
  return global.GoatBot?.mqttConnection || { state: "unknown" };
}

module.exports = { startHealthCheck, stopHealthCheck, markActivity, getStatus };
