/**
 * DAVID — /addlock: consent-based replacement queue.
 * fbchat-v2 currently exposes no supported participant-add operation and its
 * listener does not emit group membership log events. This command manages a
 * durable invitation queue and never pretends to add accounts. Group admins
 * must send invitations through Messenger after confirming consent.
 */
"use strict";

const fs = require("fs-extra");
const path = require("path");
const DATA_DIR = process.env.DAVID_DATABASE_DIR || path.join(process.cwd(), "database", "data");
const DATA_FILE = path.join(DATA_DIR, "addLockConfig.json");

function readConfig() {
  if (global._addLockConfig && typeof global._addLockConfig === "object") return global._addLockConfig;
  try {
    const value = fs.readJsonSync(DATA_FILE);
    global._addLockConfig = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch (_) { global._addLockConfig = {}; }
  return global._addLockConfig;
}

function saveConfig(config) {
  fs.ensureDirSync(DATA_DIR);
  const temp = DATA_FILE + "." + process.pid + ".tmp";
  fs.writeFileSync(temp, JSON.stringify(config, null, 2), { mode: 0o600 });
  try { fs.chmodSync(temp, 0o600); } catch (_) {}
  fs.renameSync(temp, DATA_FILE);
  global._addLockConfig = config;
}

function isBotAdmin(id) {
  const cfg = global.GoatBot && global.GoatBot.config || {};
  const sid = String(id || "");
  return [cfg.ownerID, ...(cfg.superAdminBot || []), ...(cfg.adminBot || [])].filter(Boolean).map(String).includes(sid);
}

function extractUID(raw) {
  const value = String(raw || "").trim();
  if (/^\d{5,20}$/.test(value)) return value;
  const profile = value.match(/[?&]id=(\d{5,20})(?:&|$)/i);
  if (profile) return profile[1];
  const numericPath = value.match(/facebook\.com\/([0-9]{5,20})(?:[/?#]|$)/i);
  return numericPath ? numericPath[1] : null;
}

function uniqueIDs(values) {
  const seen = new Set();
  const result = [];
  for (const raw of Array.isArray(values) ? values : []) {
    const uid = extractUID(raw);
    if (uid && !seen.has(uid)) { seen.add(uid); result.push(uid); }
  }
  return result;
}

function ensureGroup(config, tid) {
  if (!config[tid] || typeof config[tid] !== "object") config[tid] = { enabled: false, links: [], updatedAt: Date.now() };
  config[tid].links = uniqueIDs(config[tid].links);
  return config[tid];
}

function isLeaveEvent(event) {
  const kind = String(event && (event.logMessageType || event.type) || "");
  return kind === "log:unsubscribe" || kind === "log:thread-remove-members";
}

function getLeftUID(event) {
  const data = event && (event.logMessageData || event.eventData) || {};
  const raw = data.leftParticipantFbId || data.removedParticipantFbId || data.left_participant || data.removed_participant || (Array.isArray(data.removed_participants) ? data.removed_participants[0] : null);
  if (raw && typeof raw === "object") return extractUID(raw.id || raw.userID || raw.fbId || raw.uid);
  return extractUID(raw);
}

function removeUID(tid, uid) {
  const config = readConfig();
  const group = config[String(tid)];
  if (!group) return false;
  const before = group.links.length;
  group.links = group.links.filter(item => item !== String(uid));
  if (before === group.links.length) return false;
  group.updatedAt = Date.now();
  saveConfig(config);
  return true;
}

module.exports = {
  config: {
    name: "addlock", aliases: ["قفل-الأعضاء", "memberlock"], version: "2.0.0",
    author: "DJAMEL", countDown: 2, role: 2, category: "management",
    description: "إدارة طابور حسابات الانتظار ودعوات Messenger",
    guide: { en: "{pn} on|off|status|list|clear|next|add UID...|done UID\n{pn} GROUP_ID UID..." }
  },

  onStart: async function ({ api, event, args, message }) {
    if (!isBotAdmin(event && event.senderID)) return message.reply("هذا الأمر متاح لمالك البوت وأدمنه فقط.");
    const tid = String(event && event.threadID || "");
    if (!tid) return message.reply("تعذر تحديد المجموعة الحالية.");
    const config = readConfig();
    const sub = String(args[0] || "status").toLowerCase();
    const group = ensureGroup(config, tid);

    if (["on", "تشغيل", "تفعيل"].includes(sub)) {
      group.enabled = true; group.updatedAt = Date.now(); saveConfig(config);
      return message.reply("تم تفعيل طابور AddLock. تنبيه: الإضافة التلقائية غير متاحة في واجهة fbchat-v2 الحالية؛ أرسل الدعوات يدويًا عبر Messenger بعد التأكد من موافقة أصحاب الحسابات.");
    }
    if (["off", "إيقاف", "تعطيل"].includes(sub)) {
      group.enabled = false; group.updatedAt = Date.now(); saveConfig(config);
      return message.reply("تم إيقاف طابور AddLock لهذه المجموعة.");
    }
    if (["status", "حالة"].includes(sub)) {
      return message.reply("المجموعة: " + tid + "\nالحالة: " + (group.enabled ? "مفعّل" : "متوقف") + "\nحسابات الانتظار: " + group.links.length + "\nالنمط: طابور دعوات يدوي بموافقة الأدمن" + (group.links.length ? "\nالتالي: " + group.links[0] : "\nالطابور فارغ."));
    }
    if (["list", "قائمة"].includes(sub)) {
      const rows = Object.entries(config).map(([id, item]) => id + " — " + (item.enabled ? "مفعّل" : "متوقف") + " — " + (item.links || []).length + " حساب");
      return message.reply(rows.length ? "قوائم AddLock:\n" + rows.join("\n") : "لا توجد مجموعات مضبوطة.");
    }
    if (["clear", "مسح"].includes(sub)) {
      group.links = []; group.updatedAt = Date.now(); saveConfig(config);
      return message.reply("تم مسح قائمة الانتظار لهذه المجموعة.");
    }
    if (["next", "التالي"].includes(sub)) {
      const next = group.links[0];
      return message.reply(next ? "الحساب التالي: " + next + "\nأرسل له دعوة Messenger بعد التأكد من موافقته، ثم استخدم /addlock done " + next : "لا توجد حسابات في قائمة الانتظار.");
    }
    if (["add", "إضافة", "اضافة"].includes(sub)) {
      const ids = uniqueIDs(args.slice(1));
      if (!ids.length) return message.reply("أرسل UID رقميًا أو رابط profile.php?id=UID.");
      const before = group.links.length;
      group.links = uniqueIDs(group.links.concat(ids)); group.updatedAt = Date.now(); saveConfig(config);
      return message.reply("تمت إضافة " + (group.links.length - before) + " حساب إلى الطابور. الإجمالي: " + group.links.length + ".");
    }
    if (["done", "remove", "حذف"].includes(sub)) {
      const uid = extractUID(args[1]);
      if (!uid) return message.reply("الاستخدام: /addlock done UID");
      return message.reply(removeUID(tid, uid) ? "تم إخراج " + uid + " من الطابور." : "هذا الحساب غير موجود في الطابور.");
    }
    if (/^\d{5,30}$/.test(sub) && args.length > 1) {
      const target = sub, ids = uniqueIDs(args.slice(1));
      if (!ids.length) return message.reply("لم أجد UID صالحًا في القائمة.");
      const targetGroup = ensureGroup(config, target), before = targetGroup.links.length;
      targetGroup.links = uniqueIDs(targetGroup.links.concat(ids)); targetGroup.updatedAt = Date.now(); saveConfig(config);
      return message.reply("تم ضبط طابور المجموعة " + target + ": أضيف " + (targetGroup.links.length - before) + " حساب.");
    }
    return message.reply("أوامر AddLock:\n/addlock on — تفعيل الطابور\n/addlock off — إيقافه\n/addlock status — الحالة\n/addlock add UID... — إضافة حسابات بموافقتها\n/addlock next — عرض التالي للدعوة اليدوية\n/addlock done UID — إزالة بعد الدعوة\n/addlock list — كل المجموعات\n/addlock clear — مسح الطابور");
  },

  onEvent: async function ({ api, event }) {
    if (!event || !event.threadID || !isLeaveEvent(event)) return;
    const tid = String(event.threadID), group = readConfig()[tid];
    if (!group || !group.enabled || !group.links || !group.links.length) return;
    const left = getLeftUID(event), next = group.links[0];
    const cfg = global.GoatBot && global.GoatBot.config || {};
    const admins = [...new Set([cfg.ownerID, ...(cfg.adminBot || []), ...(cfg.superAdminBot || [])].filter(Boolean).map(String))];
    const note = "AddLock: غادر " + (left || "عضو") + " المجموعة " + tid + ". الحساب التالي: " + next + ". أرسل الدعوة يدويًا بعد التأكد من موافقته.";
    for (const adminID of admins) { try { await api.sendMessage(note, adminID); } catch (_) {} }
  },

  _test: { extractUID, uniqueIDs, isLeaveEvent, getLeftUID, DATA_FILE }
};
