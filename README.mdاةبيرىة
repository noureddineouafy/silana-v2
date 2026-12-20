<p align="center">
  <img src="assets/silana-banner.gif" alt="Silana AI" width="720"/>
</p>

<p align="center">
  <img src="assets/icon.png" alt="Silana icon" width="96" height="96"/>
</p>

<div align="center">

# ✦ Silana v2 ✦

### بوت واتساب متعدد الأجهزة — WhatsApp Multi-Device Bot

بوت واتساب غني بالميزات مبني على مكتبة [Baileys](https://github.com/WhiskeySockets/Baileys) الرسمية،
بأكثر من **260 إضافة** وأوامر بالعربية والإنجليزية وقائمة تفاعلية بالأزرار.

A feature-rich WhatsApp bot built on the official [Baileys](https://github.com/WhiskeySockets/Baileys) library,
with **260+ plugins**, Arabic & English commands, and an interactive button menu.

![Node.js](https://img.shields.io/badge/Node.js-22-green?logo=node.js&logoColor=white)
![Baileys](https://img.shields.io/badge/Baileys-7.2.4-blue)
![Plugins](https://img.shields.io/badge/Plugins-260%2B-purple)
![License](https://img.shields.io/badge/License-ISC-lightgrey)

</div>

---

## ✨ الميزات الرئيسية · Main Features

| | |
|---|---|
| 🧭 **قائمة تفاعلية** | قائمة `.menu` بأزرار Native Flow أصلية وقوائم اختيار |
| 📥 **التحميل** | يوتيوب، تيك توك، إنستغرام، فيسبوك، ميديافاير وغيرها |
| 🤖 **الذكاء الاصطناعي** | محادثة وتوليد وتحرير صور ونصوص عبر نماذج AI |
| 🎨 **الملصقات والوسائط** | صناعة الملصقات، تحويل الصور والصوت والفيديو، تحسين الجودة |
| 👥 **إدارة المجموعات** | طرد، كتم، منشن، حماية من الروابط والسبام، ترحيب بالأعضاء |
| 📢 **أدوات القنوات** | نشر وتفاعل وأدوات خاصة بقنوات واتساب |
| 🕌 **محتوى إسلامي** | قرآن كريم صوتي ونصي، أذكار، مواقيت |
| 🎮 **ألعاب وترفيه** | ألعاب جماعية، مسابقات، تحديات |
| 🛠️ **أدوات متنوعة** | طقس، ترجمة، تحويل نص إلى صوت، بحث تطبيقات APK، روابط مختصرة |
| 🤝 **بوتات فرعية** | أمر `.jadibot` لربط رقمك كبوت فرعي عبر كود إقران |

> ملاحظة: بعض الميزات تعتمد على خدمات خارجية مجانية قد تتوقف أو تبلغ حدّها اليومي أحيانًا.
> Note: some features rely on free third-party services that may occasionally hit daily limits.

---

## 📋 المتطلبات · Requirements

- **Node.js 22** أو أحدث — [nodejs.org](https://nodejs.org)
- **Git**
- **FFmpeg** مثبّت على النظام (لتحويل الصوت والفيديو والملصقات)
- رقم واتساب خاص بالبوت (يُفضّل رقم منفصل عن رقمك الشخصي)
- ذاكرة **512MB RAM** على الأقل، ومساحة تخزين ثابتة لحفظ الجلسة

---

## 🚀 التنصيب · Installation

```bash
git clone https://github.com/noureddineouafy/silana-v2.git
cd silana-v2
npm install
```

## ⚙️ الإعداد · Configuration

افتح ملف `config.js` وعدّل القيم التالية بقيمك الخاصة:

```js
global.owner = ['2126XXXXXXXX']        // رقم المالك بصيغة دولية دون +
global.pairingNumber = '2126XXXXXXXX'  // رقم البوت الذي سيتم ربطه
global.namebot = 'Silana v2'           // اسم البوت
```

> ⚠️ لا تشارك ملف `config.js` بعد ملئه ولا مجلد `sessions/` مع أي شخص، ففيهما بيانات جلستك.

## ▶️ التشغيل والربط · Run & Pair

```bash
npm start
```

1. سيظهر في الطرفية **كود إقران** (Pairing Code).
2. افتح واتساب على هاتف رقم البوت ← **الإعدادات ← الأجهزة المرتبطة ← ربط جهاز ← الربط برقم الهاتف بدلًا من ذلك**.
3. أدخل الكود، وسيتصل البوت ويحفظ الجلسة في مجلد `sessions/` فلا تحتاج الربط مجددًا عند كل تشغيل.
4. جرّب بإرسال `.menu` في أي محادثة.

---

## ☁️ الاستضافة · Hosting

يعمل البوت على أي خادم أو لوحة استضافة تدعم Node.js 22 وتخزينًا ثابتًا (حتى لا تضيع الجلسة عند إعادة التشغيل)،
بذاكرة 512MB على الأقل. انتبه: بعض الاستضافات المجانية تنام عند الخمول أو تحذف الملفات،
فتحقق من شروطها قبل الاعتماد عليها.

The bot runs on any Node.js 22 host with persistent storage (so the session survives restarts)
and at least 512MB RAM. Some free hosts sleep when idle or wipe files — check their terms first.

## 🗂️ بنية المشروع · Project Structure

```
silana-v2/
├── index.js        # نقطة البدء
├── main.js         # الاتصال بواتساب وإدارة الجلسة
├── handler.js      # توزيع الأوامر على الإضافات
├── config.js       # الإعدادات (المالك، رقم الربط، الاسم)
├── lib/            # مكتبات مساعدة (أزرار، تحويل وسائط، قاعدة بيانات)
├── plugins/        # أكثر من 260 إضافة — كل ملف أمر أو ميزة
└── sessions/       # جلسة واتساب (تُنشأ تلقائيًا، لا تشاركها)
```

لإضافة ميزة جديدة: أنشئ ملفًا في `plugins/` يصدّر `handler` مع `handler.command`، وسيُحمَّل تلقائيًا.

## 🔄 التحديث · Updating

```bash
git pull
npm install
npm start
```

---

## ⚠️ تنبيه · Disclaimer

هذا المشروع غير تابع لواتساب أو Meta. استخدام بوتات غير رسمية قد يعرّض الرقم للحظر،
لذا استعمل رقمًا مخصصًا للبوت وعلى مسؤوليتك الخاصة، وتجنّب الإرسال الجماعي المزعج.

This project is not affiliated with WhatsApp or Meta. Unofficial bots may get a number banned —
use a dedicated number at your own risk and avoid spam.

## 🙏 الشكر والترخيص · Credits & License

- مبني على [Baileys](https://github.com/WhiskeySockets/Baileys) من WhiskeySockets.
- الترخيص: **ISC** — انظر `package.json`.

<div align="center">

**✦ Silana v2 — صُنع بحب للمجتمع العربي ✦**

</div>
