/**
 * ╔══════════════════════════════════════════════════════════════════╗
 * ║           DAVID V1 — DjamelBot Engine (المحرك الرئيسي)         ║
 * ║           Copyright © 2025 DJAMEL — All rights reserved        ║
 * ║           Version 2.0 | Engine: DAVID                          ║
 * ╚══════════════════════════════════════════════════════════════════╝
 */
"use strict";

// ─── Global Polyfills ──────────────────────────────────────────────────────────
(function polyfill() {
  try { if (!global.ReadableStream) { const s = require("stream/web"); Object.assign(global, { ReadableStream: s.ReadableStream, WritableStream: s.WritableStream, TransformStream: s.TransformStream }); } } catch (_) {}
  try { if (!global.Blob)         global.Blob        = require("buffer").Blob; }   catch (_) {}
  try { if (!global.TextEncoder)  { const { TextEncoder, TextDecoder } = require("util"); Object.assign(global, { TextEncoder, TextDecoder }); } } catch (_) {}
  if (!global.File) {
    global.File = class File extends (global.Blob || Object) {
      constructor(c, n, o = {}) { try { super(c, o); } catch (_) {} this._name = n; this._lm = o.lastModified ?? Date.now(); }
      get name() { return this._name; }
      get lastModified() { return this._lm; }
    };
  }
})();

process.on("unhandledRejection", e => { try { (global.log?.error || console.error)("DAVID", e?.message || String(e)); } catch (_) {} });
process.on("uncaughtException",  e => { try { (global.log?.error || console.error)("DAVID", e?.message || String(e)); } catch (_) {} });

const fs       = require("fs-extra");
const path     = require("path");
const chalk    = require("chalk");
const gradient = require("gradient-string");
const moment   = require("moment-timezone");

const DjamelFCA                   = require("./Djamel-fca");
const { initGlobals }             = require("./src/engine/core");
const { loadCommands }            = require("./src/engine/loader");
const handlerEvents               = require("./src/engine/handlerEvents");
const { startDashboard, getIO, interceptLogs } = require("./src/dashboard/server");
const { initDB }                  = require("./src/utils/database");
const { startPoller, stopPoller } = require("./src/utils/customPoller");

const ROOT         = __dirname;
const CONFIG_PATH  = path.join(ROOT, "config.json");
const STATE_DIR   = process.env.FBCHAT_STATE_DIR || path.join(ROOT, ".state");
const ACCOUNT_PATH = process.env.FB_ACCOUNT_FILE || path.join(STATE_DIR, "account.txt");
const CMDS_DIR     = path.join(ROOT, "src/commands");
const PORT         = parseInt(process.env.PORT || process.env.DASHBOARD_PORT || "8080", 10);

// ─── Load Config ───────────────────────────────────────────────────────────────
function loadConfig() {
  try { return JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8")); }
  catch (e) { console.error("❌ config.json خطأ:", e.message); process.exit(1); }
}

let config = loadConfig();
initGlobals(config);
const log = global.log;

// ─── Live log interceptor (for dashboard logs page) ───────────────────────────
interceptLogs();

// ─── Hot-reload config (تحديث الإعدادات بدون إعادة تشغيل) ──────────────────
let _cfgDebounce = null;
fs.watch(CONFIG_PATH, () => {
  if (global._selfWriteConfig) return;
  clearTimeout(_cfgDebounce);
  _cfgDebounce = setTimeout(() => {
    try {
      const newCfg = loadConfig();
      config = newCfg;
      global.GoatBot.config = newCfg;
      global.config = newCfg;
      global.commandPrefix = newCfg.prefix || "/";
      log.ok("HOT", "config.json تم تحديثه تلقائياً بدون إعادة تشغيل ✔");
      const io = getIO();
      if (io) io.emit("config-reloaded", { ts: Date.now() });
    } catch (e) { log.error("HOT", "فشل تحديث config: " + e.message); }
  }, 800);
});

// ─── Banner ────────────────────────────────────────────────────────────────────
function printBanner() {
  console.clear();
  const art = `
██████╗  █████╗ ██╗   ██╗██╗██████╗     ██╗   ██╗ ██╗
██╔══██╗██╔══██╗██║   ██║██║██╔══██╗    ██║   ██║███║
██║  ██║███████║██║   ██║██║██║  ██║    ██║   ██║╚██║
██║  ██║██╔══██║╚██╗ ██╔╝██║██║  ██║    ╚██╗ ██╔╝ ██║
██████╔╝██║  ██║ ╚████╔╝ ██║██████╔╝     ╚████╔╝  ██║
╚═════╝ ╚═╝  ╚═╝  ╚═══╝  ╚═╝╚═════╝       ╚═══╝   ╚═╝`;
  console.log(gradient.pastel(art));
  console.log(chalk.hex("#00b4d8")("  ═".repeat(30)));
  console.log(chalk.hex("#ffd166")(`  Developer  : DJAMEL`));
  console.log(chalk.hex("#06d6a0")(`  Engine     : DAVID v2.0`));
  console.log(chalk.hex("#90e0ef")(`  Library    : Djamel-fca v3.0`));
  console.log(chalk.hex("#ff6b6b")(`  Framework  : WHITE V3 + Jarfis Merged`));
  console.log(chalk.hex("#00b4d8")(`  Port       : ${PORT}`));
  console.log(chalk.hex("#00b4d8")("  ═".repeat(30)));
  console.log();
}

// ─── Stop listeners ────────────────────────────────────────────────────────────
function stopListening() {
  stopPoller();
  try { if (global._currentListener) { global._currentListener(); global._currentListener = null; } } catch (_) {}
  try { if (global._connectionHandler && global.GoatBot?.fcaApi?.off) { global.GoatBot.fcaApi.off("connection", global._connectionHandler); global._connectionHandler = null; } } catch (_) {}
  try { if (global._listenTimer) { clearTimeout(global._listenTimer); global._listenTimer = null; } } catch (_) {}
  try { if (global.GoatBot?.fcaApi?.ctx?.mqttClient) global.GoatBot.fcaApi.ctx.mqttClient.end(true); } catch (_) {}
}

// ─── Message handler wrapper ────────────────────────────────────────────────────
const _threadContextCache = new Map();
function onEvent(api, event) {
  if (!event) return;
  global.lastMqttActivity = Date.now();
  const dispatch = () => handlerEvents(api, event, global.GoatBot.commands).catch(e => {
    log.error("EVENT", e?.message || String(e));
  });
  // FB Chat V2 message deltas do not always include participant/admin lists.
  // Enrich once per thread and cache briefly so legacy DAVID commands retain context.
  if (!event.isE2EE && event.threadID && (!Array.isArray(event.participantIDs) || !event.participantIDs.length)) {
    const cached = _threadContextCache.get(String(event.threadID));
    if (cached && Date.now() - cached.ts < 5 * 60 * 1000) {
      event.participantIDs = cached.info.participantIDs || [];
      event.adminIDs = cached.info.adminIDs || [];
      dispatch();
      return;
    }
    api.getThreadInfo(String(event.threadID), (err, info) => {
      if (!err && info) {
        _threadContextCache.set(String(event.threadID), { ts: Date.now(), info });
        event.participantIDs = info.participantIDs || [];
        event.adminIDs = info.adminIDs || [];
        event.isGroup = Boolean(info.isGroup);
        event.threadName = info.name || info.threadName || event.threadName;
      }
      dispatch();
    });
    return;
  }
  dispatch();
}

// ─── HTTP Long-Poll fallback ────────────────────────────────────────────────────
function startPolling(api, attempt = 1) {
  const MAX = 3;
  log.warn("POLL", `بدء HTTP Long-Poll (محاولة ${attempt}/${MAX})…`);
  let started = false;

  const stop = api.listen((err, event) => {
    if (err) {
      const msg = String(err.error || err.message || err);
      log.error("POLL", msg);
      if (attempt < MAX) setTimeout(() => startPolling(api, attempt + 1), attempt * 8000);
      else { log.warn("POLL", "→ Custom Poller"); startPoller(api, handlerEvents, config.pollIntervalMs || 6000); }
      return;
    }
    if (!started) {
      started = true;
      log.ok("POLL", `نشط ✔ — UID: ${chalk.bold.green(api.getCurrentUserID())}`);
      const io = getIO();
      if (io) io.emit("bot-status", { status: "online", uid: api.getCurrentUserID() });
    }
    onEvent(api, event);
  });
  global._currentListener = stop;
}

// ─── MQTT Connection ───────────────────────────────────────────────────────────
function startMqtt(api, attempt = 1) {
  const MAX = 4;
  log.info("MQTT", `اتصال (محاولة ${attempt}/${MAX})…`);
  let mqttOk = false;

  const timer = setTimeout(() => {
    if (!mqttOk) log.warn("FBCHAT MQTT", "الاتصال ما زال قيد المحاولة؛ FB Chat V2 يدير إعادة الاتصال تلقائياً.");
    global._listenTimer = null;
  }, 22000);
  global._listenTimer = timer;

  const listenFn = api.listenMqtt || api.listen;
  // FB Chat V2 exposes MQTT state independently from message callbacks.
  if (typeof api.on === "function") {
    const connectionHandler = state => {
      const status = String(state?.state || state?.status || "").toLowerCase();
      const io = getIO();
      if (["connected", "ready", "online"].includes(status) && !mqttOk) {
        mqttOk = true;
        clearTimeout(timer);
        global._listenTimer = null;
        log.ok("FBCHAT MQTT", `متصل ✔ — UID: ${chalk.bold.green(api.getCurrentUserID())}`);
        if (io) io.emit("bot-status", { status: "online", uid: api.getCurrentUserID() });
      } else if (["starting", "reconnecting"].includes(status)) {
        if (io) io.emit("bot-status", { status: "connecting", uid: api.getCurrentUserID(), message: state?.reason || "MQTT reconnecting" });
      } else if (["fatal", "auth_required"].includes(status)) {
        if (io) io.emit("bot-status", { status: "offline", uid: api.getCurrentUserID(), message: state?.reason || status });
      }
    };
    global._connectionHandler = connectionHandler;
    api.on("connection", connectionHandler);
  }
  const stop = listenFn?.call(api, (err, event) => {
    if (err) {
      clearTimeout(timer);
      const msg = String(err.error || err.message || err.type || err);
      log.warn("MQTT", `${msg} (${attempt}/${MAX})`);
      if (attempt < MAX) setTimeout(() => startMqtt(api, attempt + 1), Math.min(attempt * 8000, 40000));
      else if (api.transport === "fbchat-v2") log.error("MQTT", "فشل بدء مستمع fbchat-v2؛ لن يتم تشغيل مستمع FCA قديم بالتوازي.");
      else startPolling(api);
      return;
    }
    if (!mqttOk) {
      mqttOk = true;
      clearTimeout(timer);
      global._listenTimer = null;
      log.ok("MQTT", `متصل ✔ — UID: ${chalk.bold.green(api.getCurrentUserID())}`);
      const io = getIO();
      if (io) io.emit("bot-status", { status: "online", uid: api.getCurrentUserID() });
    }
    onEvent(api, event);
  });
  if (stop) global._currentListener = stop;
  else {
    clearTimeout(timer);
    if (api.transport === "fbchat-v2") log.error("MQTT", "واجهة fbchat-v2 لم تُرجع دالة إيقاف المستمع؛ لم يتم تشغيل fallback مكرر.");
    else startPolling(api);
  }
}

// ─── Protection Engine: count only implemented, connected safeguards ─────────
function startProtection(api) {
  const active = [];
  const startLayer = (name, method, ...args) => {
    try {
      const mod = require(`./src/protection/${name}`);
      if (typeof mod[method] !== "function") return;
      const result = mod[method](...args);
      if (result !== false) active.push(name);
    } catch (error) {
      log.warn("PROTECTION", `${name} لم يبدأ: ${error.message}`);
    }
  };

  // Session-based stealth/presence simulation is intentionally not started.
  startLayer("mqttHealthCheck", "startHealthCheck", api);
  startLayer("outgoingThrottle", "wrapSendMessage", api);
  startLayer("duplicateGuard", "start");
  global._activeProtectionLayers = active.slice();
  log.info("PROTECTION", `الحواجز الفعلية النشطة: ${active.length} — ${active.join(", ") || "لا شيء"}`);
}

function stopProtection() {
  for (const name of ["mqttHealthCheck", "outgoingThrottle", "duplicateGuard", "keepAlive", "stealth"]) {
    try {
      const mod = require(`./src/protection/${name}`);
      if (typeof mod.stop === "function") mod.stop();
      if (typeof mod.stopHealthCheck === "function") mod.stopHealthCheck();
    } catch (_) {}
  }
  global._activeProtectionLayers = [];
}

// ─── Login lock ──────────────────────────────────────────────────────────────────
let _loginLock = false;
let _loginQueued = false;
function releaseLoginLock() {
  _loginLock = false;
  if (_loginQueued) {
    _loginQueued = false;
    setTimeout(() => startBot().catch(error => log.error("LOGIN", error.message || String(error))), 250);
  }
}

// ─── تسجيل الدخول الرئيسي ──────────────────────────────────────────────────────
async function startBot() {
  if (_loginLock) { _loginQueued = true; log.warn("LOGIN", "تسجيل دخول جارٍ — تمت جدولة إعادة الدخول بعد انتهائه"); return; }
  _loginLock = true;
  const io = getIO();
  stopListening();
  stopProtection();

  global.GoatBot.fcaApi = null;
  global.GoatBot.botID  = null;
  global.api            = null;

  if (io) io.emit("bot-status", { status: "connecting", uid: null });

  // تسجيل الدخول عبر FB Chat V2 فقط — لا يوجد DongDev FCA.
  if (!fs.existsSync(ACCOUNT_PATH)) fs.writeFileSync(ACCOUNT_PATH, "", "utf8");
  const rawCookie = fs.readFileSync(ACCOUNT_PATH, "utf8").trim();
  const persistentDir = process.env.FBCHAT_STATE_DIR || path.join(ROOT, ".state");
  const encryptedSessionPath = process.env.FB_SESSION_FILE || path.join(persistentDir, "session.enc");
  const hasEncryptedSession = fs.existsSync(encryptedSessionPath);
  const loginInput = rawCookie || process.env.FB_COOKIES || "";
  const loginEmail = process.env.FB_EMAIL || config.facebookAccount?.email || "";
  const loginPassword = process.env.FB_PASSWORD || config.facebookAccount?.password || "";
  const loginTwoFA = process.env.FB_2FA || config.facebookAccount?.twofa || "";
  const parsedLogin = DjamelFCA.parseCookieInput(loginInput);
  const cookieHeader = DjamelFCA.cookiesToString(parsedLogin.cookies);
  if (!loginInput && !(loginEmail && loginPassword) && !hasEncryptedSession) {
    log.error("LOGIN", "ضع كوكيز Facebook في account.txt أو FB_COOKIES، أو بيانات الدخول في متغيرات Render.");
    if (io) io.emit("bot-status", { status: "offline", message: "بيانات تسجيل الدخول غير موجودة" });
    releaseLoginLock(); return;
  }

  try {
    log.info("LOGIN", "إنشاء جلسة عبر FB Chat V2…");
    const api = await DjamelFCA.login(cookieHeader, {
      email: loginEmail,
      password: loginPassword,
      twofa: loginTwoFA
    });
    const uid = api.getCurrentUserID();
    global.GoatBot.fcaApi = api;
    global.GoatBot.botID = uid;
    global.api = api;

    // Start monitors and bounded send safeguards before MQTT can emit state events.
    startProtection(api);

    // ابدأ الاستقبال من listener MQTT الرسمي داخل FB Chat V2.
    startMqtt(api);
    if (process.env.FB_ENABLE_E2EE === "1") {
      api.startE2EE().then(() => log.ok("E2EE", "FB Chat V2 E2EE listener started"))
        .catch(e => log.error("E2EE", e.message || String(e)));
    }

    let botName = config.botName || "DAVID V1";
    try {
      const info = await api.getUserInfo(uid);
      botName = info?.[uid]?.name || info?.name || botName;
    } catch (_) {}
    log.ok("LOGIN", `تم تسجيل الدخول عبر FB Chat V2 — UID: ${chalk.bold.green(uid)}`);
    releaseLoginLock();
    if (io) io.emit("bot-status", { status: "connecting", uid, botName, prefix: config.prefix || "/", commands: global.GoatBot.commands.size });
  } catch (err) {
    log.error("LOGIN", `FB Chat V2: ${err.message || String(err)}`);
    if (io) io.emit("bot-status", { status: "offline", message: err.message || "فشل تسجيل الدخول" });
    releaseLoginLock();
  }
}

// ─── مراقبة account.txt ──────────────────────────────────────────────────────────
function watchAccount() {
  let debounce = null;
  fs.watch(ACCOUNT_PATH, () => {
    if (global._selfWrite) return;
    clearTimeout(debounce);
    debounce = setTimeout(() => {
      log.info("WATCH", "account.txt تغيَّر — إعادة تسجيل الدخول…");
      startBot();
    }, 3000);
  });
}

// ─── Graceful shutdown ─────────────────────────────────────────────────────────
function shutdown(signal) {
  try { (global.log?.info || console.log)("MAIN", `${signal} — إيقاف نظيف…`); } catch (_) {}
  try { stopListening(); } catch (_) {}
  try { stopProtection(); } catch (_) {}
  process.exit(0);
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT",  () => shutdown("SIGINT"));

// ─── MAIN ──────────────────────────────────────────────────────────────────────
(async () => {
  try {
    printBanner();
    fs.ensureDirSync(process.env.DAVID_DATA_DIR || path.join(ROOT, "data"));
    fs.ensureDirSync(process.env.DAVID_DATABASE_DIR || path.join(ROOT, "database/data"));
    fs.ensureDirSync(path.dirname(ACCOUNT_PATH));
    if (!fs.existsSync(ACCOUNT_PATH)) fs.writeFileSync(ACCOUNT_PATH, "", { mode: 0o600 });

    // 1. Dashboard أولاً — يجب أن يستجيب PORT قبل أي شيء آخر
    await startDashboard(PORT);

    // 2. قاعدة البيانات
    try { await initDB(); log.ok("DB", "قاعدة البيانات جاهزة ✔"); }
    catch (e) { log.error("DB", `فشل تهيئة DB (غير حرج): ${e.message}`); }

    // 3. الأوامر
    global.GoatBot.commands = loadCommands(CMDS_DIR);
    global.commands          = global.GoatBot.commands;

    // 4. تعريض startBot للوحة التحكم
    global.startBot          = startBot;
    global.GoatBot.reLoginBot = startBot;

    // 5. تسجيل الدخول
    await startBot();

    // 6. مراقبة account.txt لإعادة التسجيل تلقائياً
    watchAccount();

  } catch (err) {
    console.error("[MAIN] خطأ فادح:", err?.message || err);
    process.exit(1);
  }
})();
