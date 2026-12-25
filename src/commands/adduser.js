/**
 * DAVID V1 — /adduser — إضافة عضو للغروب
 * Uses the Djamel-fca compatibility API. The current fbchat-v2 bridge
 * deliberately reports participant-add as unsupported; never claim success
 * or try undocumented/private endpoints.
 */
"use strict";

module.exports = {
  config: {
    name: "adduser",
    aliases: ["add", "إضافة", "اضافة"],
    version: "2.1",
    author: "DJAMEL",
    countDown: 5,
    role: 2,
    category: "management",
    description: "التحقق من دعم إضافة عضو للمجموعة عبر طبقة fbchat-v2",
    guide: {
      en: "{pn} [ID] — check/attempt a supported participant-add operation"
    }
  },

  onStart: async function ({ api, event, args, message }) {
    if (!args.length) {
      return message.reply(
        "الاستخدام: /adduser [Facebook UID]\n" +
        "ملاحظة: إضافة الأعضاء غير متاحة حالياً في واجهة fbchat-v2 المضمّنة."
      );
    }

    const ids = [...new Set(args.map(raw => {
      const value = String(raw || "").trim();
      const profile = value.match(/[?&]id=(\d{5,20})/i);
      const numericPath = value.match(/facebook[.]com[/]([0-9]{5,20})(?:[/?#]|$)/i);
      if (/^\d{5,20}$/.test(value)) return value;
      return profile?.[1] || numericPath?.[1] || null;
    }).filter(Boolean))];

    if (!ids.length) {
      return message.reply("لم أتمكن من استخراج UID صالح. أرسل رقماً أو رابط profile.php?id=UID.");
    }

    if (typeof api?.addUserToGroup !== "function") {
      return message.reply("هذه النسخة من Djamel-fca لا تعرض addUserToGroup.");
    }

    message.react?.("⏳", event.messageID);
    const results = [];
    for (const uid of ids) {
      try {
        await new Promise((resolve, reject) => {
          let settled = false;
          const timer = setTimeout(() => {
            if (!settled) { settled = true; reject(new Error("انتهت مهلة العملية")); }
          }, 12000);
          const done = error => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            error ? reject(error) : resolve();
          };
          try {
            const result = api.addUserToGroup(uid, String(event.threadID), done);
            if (result && typeof result.then === "function") result.then(() => done(), done);
          } catch (error) { done(error); }
        });
        results.push(uid + ": أُبلغ عن النجاح من طبقة النقل");
      } catch (error) {
        results.push(uid + ": " + String(error?.message || error).slice(0, 180));
      }
    }
    message.react?.("ℹ️", event.messageID);
    return message.reply(
      "نتيجة /adduser:\n" + results.join("\n") +
      "\n\nفي الجسر الحالي، addUserToGroup غير مدعوم عمداً؛ لذلك ستظهر رسالة عدم الدعم ولن تتم إضافة أي عضو. استخدم دعوة Messenger الرسمية بدلاً من محاولة API غير موثقة."
    );
  }
};
