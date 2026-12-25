# DAVID Hybrid — FB Chat V2 edition

تم نقل طبقة الاتصال إلى مكتبة **FB Chat V2** (Python async) مع الحفاظ على محرك DAVID وأوامره وطبقة **Djamel-fca** كجسر التوافق الأساسي. لا توجد حزمة DongDev FCA ضمن dependencies.

## التشغيل المحلي

- Node.js 20+
- Python 3.10+
- تثبيت Node: `npm install`
- تثبيت المكتبة المرفقة: `python -m pip install ./vendor/fbchat-v2`
- إعداد `FB_COOKIES` أو `FB_EMAIL` و`FB_PASSWORD`، ثم `npm start`.
- E2EE يستخدم Go bridge المرفق مع FB Chat V2؛ إعداد Docker يبنيه من المصدر.

## AddLock queue

`/addlock` now manages a durable, consent-based invitation queue (`add`, `next`, `done`, `on`, `off`, `status`, `list`, `clear`). The current vendored fbchat-v2 transport does not expose a supported group-member invitation API and does not forward group membership log events, so the bot does not auto-add accounts or claim that it does. A group admin must send the Messenger invitation manually after confirming the person has opted in. Queue data is written under `DAVID_DATABASE_DIR` (ephemeral on Render Free unless an external persistent store is configured).

## Render Free

ملف `render.yaml` مضبوط على **Free** ولا يطلب قرصاً دائماً أو خطة مدفوعة.

- Render Free قد يوقف Web Service بعد فترة من عدم وجود طلبات. لا يمكن ضمان التشغيل المستمر 24/7 على المجاني.
- لا توجد طلبات keep-alive مصطنعة إلى Facebook أو الخدمة. `src/protection/keepAlive.js` معطّل عمداً.
- تخزين `/tmp/david-state` مؤقت؛ الجلسة المشفرة وSQLite وحالة E2EE قد تضيع عند إعادة التشغيل أو إعادة النشر.
- اضبط `DASHBOARD_PASSWORD` بطول 12 حرفاً على الأقل في Environment Variables، وإحدى طريقتي الدخول `FB_COOKIES` أو `FB_EMAIL` و`FB_PASSWORD`. لا تضع الأسرار في Git.
- Render يحدد `PORT` تلقائياً؛ التطبيق يستمع على `0.0.0.0`.

## التوافق الوظيفي

الجسر يدعم تسجيل الدخول، استقبال MQTT، E2EE النصي، إرسال النصوص والملفات، التفاعلات، تعديل/سحب الرسائل، معلومات المستخدم والمحادثة، صفحات قائمة المحادثات، تغيير اسم/رمز/لقب المجموعة وإدارة المشرفين، ومؤشرات الكتابة وإيصالات القراءة للمحادثات العادية.

ما زال المصدر المرفق لا يوفر إضافة/إزالة أعضاء المجموعة أو تغيير صور المجموعة/الحساب أو حذف المحادثة. إيصال القراءة للمحادثات المشفرة E2EE ومرفقات E2EE غير مدعومة في المسار الحالي. طبقة Djamel-fca ترجع أخطاء صريحة لهذه العمليات ولا تدّعي نجاحها.

راجع `MIGRATION_NOTES_AR.md` و`MIGRATION_AUDIT_AR.md` للتفاصيل.
