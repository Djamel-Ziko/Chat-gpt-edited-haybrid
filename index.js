/**
 * DAVID process supervisor. Ensures one restart per child failure and applies
 * bounded exponential backoff. Render owns the outer service lifecycle.
 */
"use strict";
const { spawn } = require("child_process");
const path = require("path");
const MAX_RESTARTS = 25, BASE_DELAY_MS = 3000, MAX_DELAY_MS = 5 * 60 * 1000, BACKOFF_MULT = 1.8, RESET_STABLE_MS = 10 * 60 * 1000;
let restarts = 0, delay = BASE_DELAY_MS, child = null, restartTimer = null, stableTimer = null, stopping = false;
const log = message => console.log(new Date().toTimeString().slice(0, 8) + " [WATCHDOG] " + message);

function scheduleRestart(reason, cleanExit) {
  if (stopping || restartTimer) return;
  if (stableTimer) { clearTimeout(stableTimer); stableTimer = null; }
  if (cleanExit) { restarts = 0; delay = BASE_DELAY_MS; }
  if (restarts >= MAX_RESTARTS) { log("وصل إلى الحد الأقصى لإعادات التشغيل (" + MAX_RESTARTS + ") بعد: " + reason); process.exitCode = 1; return; }
  const wait = delay; restarts += 1; delay = Math.min(Math.ceil(delay * BACKOFF_MULT), MAX_DELAY_MS);
  log(reason + " — إعادة التشغيل بعد " + Math.ceil(wait / 1000) + " ثانية (" + restarts + "/" + MAX_RESTARTS + ")");
  restartTimer = setTimeout(() => { restartTimer = null; start(); }, wait);
}

function start() {
  if (stopping || (child && child.exitCode === null && !child.killed)) return;
  log("تشغيل DAVID…");
  const proc = spawn(process.execPath, ["--max-old-space-size=400", path.join(__dirname, "David.js")], { stdio: "inherit", env: { ...process.env } });
  child = proc; let settled = false;
  const failed = reason => { if (settled || stopping) return; settled = true; if (child === proc) child = null; scheduleRestart(reason, false); };
  proc.once("error", error => failed("خطأ تشغيل العملية: " + error.message));
  proc.once("exit", (code, signal) => {
    if (stableTimer) { clearTimeout(stableTimer); stableTimer = null; }
    if (stopping) return;
    if (code === 0) scheduleRestart("انتهى DAVID بخروج نظيف", true);
    else failed("خرج DAVID بكود " + code + " وإشارة " + (signal || "none"));
  });
  stableTimer = setTimeout(() => { if (!settled && !stopping) { restarts = 0; delay = BASE_DELAY_MS; log("استقرار DAVID لمدة 10 دقائق؛ تمت إعادة ضبط عداد المحاولات."); } }, RESET_STABLE_MS);
  stableTimer.unref && stableTimer.unref();
}

function shutdown(signal) {
  if (stopping) return; stopping = true; log(signal + " — إيقاف نظيف.");
  if (restartTimer) clearTimeout(restartTimer); if (stableTimer) clearTimeout(stableTimer);
  if (child && child.exitCode === null) child.kill(signal);
}
process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
process.once("SIGHUP", () => shutdown("SIGTERM"));
start();
