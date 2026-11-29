// _0card.js — ملف واحد يعوّض: _allfake.js + _allfake_card.js + adreply.js
// البادئة _0 تجعله أول إضافة تُحمَّل. يحتاج: lib/simple.js المصحّح + Ns/a.png + ffmpeg
// رُكّب في سيلانا 2026-11-29 بطلب المالك (نسخة adreply v11 محفوظة: adreply.js.bak-20261129-v11)
// الصورة المصغّرة مستضافة أونلاين (طلب المالك): IMG_URL أدناه — صورة قناة سيلانا على اليوتيوب
import fs from "fs";
import path from "path";
import { spawn } from "child_process";

// ===== إعدادات =====
const LINK = "https://github.com/noureddineouafy/silana-lite-ofc";
const TITLE = "SILANA BOT ✦ سيلانا بوت";
const BODY = "أقوى بوت واتساب ذكي ومتطور ⚡ سرعة • ذكاء • أمان";
const IMG_FILE = path.join(process.cwd(), "Ns", "a.png");
const IMG_URL = "https://pomf2.lain.la/f/r98mvi1h.jpg"; // مستضافة أونلاين (احتياط أيضاً إذا لم توجد Ns/a.png)
const SIZE = 192; // مقاس الصورة الصغيرة
const FORWARD = true; // false = بدون "إعادة توجيه من القناة"
const CH_JID = "120363285847738492@newsletter";
const CH_NAME = "SILANA LITE AI    |   هيا نحو النجاح 🧑‍🏫";

const NAMEBOT = "SILANA LITE AI";
const SIG = "https://instagram.com/noureddine_ouafy";
const LOGO = "https://files.catbox.moe/hnbuh3.jpg";
const PP = "https://i0.wp.com/www.gambarunik.id/wp-content/uploads/2019/06/Top-Gambar-Foto-Profil-Kosong-Lucu-Tergokil-.jpg";
const UCAPAN = "اضغط هنا لمتابعة صاحب البوت  ";

// ===== المتغيرات العامة (نفس _allfake.js الأصلي) =====
let libsLoaded = false;
async function loadLibs() {
  if (libsLoaded) return;
  libsLoaded = true;
  global.fs = fs;
  try { global.axios = (await import("axios")).default; } catch (e) {}
  try { global.fetch = (await import("node-fetch")).default; } catch (e) {}
  try { global.cheerio = (await import("cheerio")).default; } catch (e) {}
}

function pickRandom(list) {
  return list[Math.floor(list.length * Math.random())];
}

async function setGlobals(m, conn) {
  let name = "";
  try { name = await conn.getName(m.sender); } catch (e) {}
  const num = String(m.sender || "").split("@")[0];
  await loadLibs();

  global.emror = LOGO;
  global.doc = pickRandom([
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "application/msword",
    "application/pdf",
  ]);
  global.fsizedoc = pickRandom([2000, 3000, 2023000, 2024000]);
  global.ephemeral = "86400";
  global.ucapan = UCAPAN;
  try {
    const d = new Date(Date.now() + 3600000);
    global.botdate = `${d.toLocaleDateString("id", { weekday: "long" })}, ${d.toLocaleDateString("id", { day: "numeric", month: "long", year: "numeric" })}`;
  } catch (e) {}
  try {
    global.kontak2 = [[owner[0], await conn.getName(owner[0] + "212717457920@s.whatsapp.net"), "SILANA AI", "https://whatsapp.com", true]];
  } catch (e) {}

  global.fkon = {
    key: { fromMe: false, participant: m.sender, ...(m.chat ? { remoteJid: "BROADCAST GROUP" } : {}) },
    message: { contactMessage: {
      displayName: `${name}`,
      vcard: `BEGIN:VCARD\nVERSION:3.0\nN:;a,;;;\nFN:${name}\nitem1.TEL;waid=${num}:${num}\nitem1.X-ABLabel:Ponsel\nEND:VCARD`,
    } },
  };
  global.fVerif = {
    key: { participant: "0@s.whatsapp.net", remoteJid: "0@s.whatsapp.net" },
    message: { conversation: `_${NAMEBOT} تم التحقق عن طريق الواتساب_` },
  };
  global.adReply = { contextInfo: {
    isForwarded: true,
    forwardingScore: 1,
    forwardedNewsletterMessageInfo: { newsletterJid: CH_JID, serverMessageId: 103, newsletterName: CH_NAME },
    externalAdReply: { title: NAMEBOT, body: UCAPAN, thumbnailUrl: LOGO, sourceUrl: SIG, mediaType: 1, renderLargerThumbnail: false },
  } };
  global.fakeig = { contextInfo: { externalAdReply: {
    showAdAttribution: true, title: NAMEBOT, body: UCAPAN, thumbnailUrl: PP, sourceUrl: SIG,
  } } };
}

// ===== البطاقة: صورة صغيرة على اليمين في كل رسالة نصية =====
let failUntil = 0, thumb = null, thumbP = null;

function resize(buf) {
  return new Promise((resolve) => {
    try {
      const p = spawn("ffmpeg", ["-v", "error", "-i", "pipe:0",
        "-vf", `scale=${SIZE}:${SIZE}:force_original_aspect_ratio=decrease,pad=${SIZE}:${SIZE}:(ow-iw)/2:(oh-ih)/2:white`,
        "-frames:v", "1", "-pix_fmt", "yuvj420p", "-q:v", "5", "-f", "image2pipe", "-vcodec", "mjpeg", "pipe:1"]);
      const out = [];
      p.stdout.on("data", (d) => out.push(d));
      p.on("error", () => resolve(null));
      p.on("close", () => { const b = Buffer.concat(out); resolve(b.length > 200 ? b : null); });
      p.stdin.on("error", () => {});
      p.stdin.end(buf);
    } catch (e) { resolve(null); }
  });
}

function getThumb(conn) {
  if (thumb) return Promise.resolve(thumb);
  if (thumbP) return thumbP;
  thumbP = (async () => {
    try {
      let data = null;
      try { if (fs.existsSync(IMG_FILE)) data = fs.readFileSync(IMG_FILE); } catch (e) {}
      if (!data) { const f = await conn.getFile(IMG_URL); data = f && f.data; }
      if (!Buffer.isBuffer(data) || data.length < 200) return null;
      thumb = await resize(data);
      if (!thumb) console.log("[_0card] تعذر تصغير الصورة (ffmpeg ناقص؟)");
      return thumb;
    } catch (e) { return null; } finally { thumbP = null; }
  })();
  return thumbP;
}

function allowed(jid, c) {
  if (typeof jid !== "string" || jid.endsWith("@newsletter") || jid === "status@broadcast") return false;
  if (!c || typeof c.text !== "string" || !c.text || c.text.includes(LINK)) return false;
  if (c.mentions && c.mentions.length) return false;
  const ok = ["externalAdReply", "isForwarded", "forwardingScore", "forwardedNewsletterMessageInfo"];
  for (const k of Object.keys(c)) {
    if (k === "text" || k === "mentions") continue;
    if (k !== "contextInfo") return false;
    const ci = c.contextInfo || {};
    if (ci.mentionedJid && ci.mentionedJid.length) return false;
    if (Object.keys(ci).some((x) => x !== "mentionedJid" && !ok.includes(x))) return false;
  }
  return true;
}

function install(conn) {
  if (!conn || conn.__allfakeCard || typeof conn.sendMessage !== "function") return;
  const original = conn.sendMessage.bind(conn);
  const patched = async (jid, content, opts) => {
    if (Date.now() > failUntil && allowed(jid, content)) {
      try {
        const t = await Promise.race([getThumb(conn), new Promise((_, r) => setTimeout(() => r(new Error("timeout")), 15000))]);
        if (t) {
          return await original(jid, {
            text: LINK + "\n" + content.text,
            ...(FORWARD ? { contextInfo: {
              isForwarded: true, forwardingScore: 1,
              forwardedNewsletterMessageInfo: { newsletterJid: CH_JID, serverMessageId: 103, newsletterName: CH_NAME },
            } } : {}),
            linkPreview: { "canonical-url": LINK, "matched-text": LINK, title: TITLE, description: BODY, jpegThumbnail: t },
          }, opts);
        }
      } catch (e) {}
      failUntil = Date.now() + 60000;
    }
    return original(jid, content, opts);
  };
  let ok = false;
  try { conn.sendMessage = patched; ok = conn.sendMessage === patched; } catch (e) {}
  if (!ok) {
    try {
      Object.defineProperty(conn, "sendMessage", { value: patched, writable: true, configurable: true, enumerable: true });
      ok = conn.sendMessage === patched;
    } catch (e) {}
  }
  if (ok) conn.__allfakeCard = true;
}

// ===== الإضافة =====
// الأمر .adreply (للمالك) يعرض حالة البطاقة، و .adreply test يرسل رداً تجريبياً
let handler = async (m, { conn, text }) => {
  if (String(text || "").trim().toLowerCase() === "test") return conn.reply(m.chat, "تجربة البطاقة", m);
  return conn.reply(m.chat, "البطاقة: " + (conn.__allfakeCard ? "مفعّلة ✅" : "غير مفعّلة ⚠️") + "\n.adreply test — رد تجريبي", m);
};
handler.help = ["adreply"];
handler.tags = ["owner"];
handler.command = ["adreply"];
handler.owner = true;

handler.all = async function (m) {
  const conn = this || global.conn;
  try { install(conn); } catch (e) {}
  await setGlobals(m, conn);
};

export default handler;
