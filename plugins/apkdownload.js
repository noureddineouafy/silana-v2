// @noureddine_ouafy
// APK Downloader Plugin — backend swapped 2026-12-02 (bot2):
// api.nexoracle.com is dead from this host (TLS connects, server closes
// with an empty reply — 2 bot failures + 5 curl probes, http and https).
// Now uses the Aptoide search API (no key), verified live 2026-12-02 via
// the bot's own fetch transport: 'truckers of europe 3' returns the exact
// app, and its file URL answers HEAD 200. APKPure direct links do NOT work
// through this transport, so there is no fallback — Aptoide only.

import fs from 'node:fs'
import path from 'node:path'

// مهم على هاد الاستضافة: /tmp ديال النظام محدود بـ 100MB فقط، وأي كتابة مؤقتة
// أكبر منو كتطيح بـ ENOSPC. كنحولو الملفات المؤقتة لمجلد tmp داخل البوت.
const BOT_TMP = path.join(process.cwd(), 'tmp')
try { fs.mkdirSync(BOT_TMP, { recursive: true }); process.env.TMPDIR = BOT_TMP } catch {}

const UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36'
const MAX_SEND = 170 * 1024 * 1024 // حد الإرسال: إلا فات 170MB البوت كيرسل رابط التحميل بدل الملف
const mb = (bytes) => bytes ? (bytes / 1048576).toFixed(1) + 'MB' : '؟'

async function aptoideSearch(query, limit = 8) {
  const url = `https://ws75.aptoide.com/api/7.20190205/apps/search?query=${encodeURIComponent(query)}&limit=${limit}`
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 30000)
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: ctrl.signal })
    if (!res.ok) throw new Error(`Aptoide HTTP ${res.status}`)
    const json = await res.json()
    const list = json?.datalist?.list || []
    return list.map((a) => ({
      name: a.name,
      pkg: a.package,
      version: a.file?.vername || '',
      size: a.file?.filesize || a.size || 0,
      updated: a.updated || '',
      icon: a.icon || '',
      url: a.file?.path || a.file?.path_alt || '',
    })).filter((a) => a.pkg && a.url)
  } finally {
    clearTimeout(timer)
  }
}

let handler = async (m, { conn, args }) => {
  const appName = args.join(' ')
  if (!appName) {
    return m.reply('المرجو كتابة اسم التطبيق. مثال: \n.apkdownload whatsapp')
  }

  // رسالة انتظار
  await m.reply('⏳ المرجو الانتظار قليلا لا تنسى ان تتابع \ninstagram.com/noureddine_ouafy')

  try {
    const results = await aptoideSearch(appName, 8)
    if (!results.length) {
      return m.reply('❌ لم يتم العثور على التطبيق. حاول مرة أخرى.')
    }
    // أحسن تطابق: الاسم مطابق تماما، وإلا أول نتيجة
    const q = appName.trim().toLowerCase()
    const app = results.find((r) => (r.name || '').trim().toLowerCase() === q) || results[0]
    const { name, version, pkg, size, updated, icon, url } = app

    // إرسال صورة التطبيق مع رسالة
    if (icon) {
      await conn.sendMessage(m.chat, {
        image: { url: icon },
        caption: `📦 *جاري تحميل ${name}...*`
      }, { quoted: m }).catch(() => {})
    }

    if (size && size > MAX_SEND) {
      return m.reply(
        `📦 *${name}* (${mb(size)}) — الحجم كبير على الإرسال فواتساب.\n\n` +
        `حملو مباشرة من هنا:\n${url}`)
    }

    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 120000)
    let apkBuffer
    try {
      const apkRes = await fetch(url, { headers: { 'User-Agent': UA }, signal: ctrl.signal })
      if (!apkRes.ok) throw new Error(`HTTP ${apkRes.status}`)
      apkBuffer = Buffer.from(await apkRes.arrayBuffer())
    } finally {
      clearTimeout(timer)
    }

    if (apkBuffer.length > MAX_SEND) {
      return m.reply(`📦 الحجم كبير على الإرسال (${mb(apkBuffer.length)}). حملو من هنا:\n${url}`)
    }

    const caption = `📦 *معلومات التطبيق:*\n\n` +
                    `🔖 *الاسم:* ${name}\n` +
                    (version ? `🔢 *النسخة:* ${version}\n` : '') +
                    (updated ? `📅 *آخر تحديث:* ${String(updated).slice(0, 10)}\n` : '') +
                    `📦 *الحزمة:* ${pkg}\n` +
                    `📏 *الحجم:* ${mb(apkBuffer.length)}\n\n` +
                    `> 📥 تم التحميل بواسطة Silana Bot`

    await conn.sendMessage(m.chat, {
      document: apkBuffer,
      mimetype: 'application/vnd.android.package-archive',
      fileName: `${name}.apk`,
      caption
    }, { quoted: m })

    await m.reply('✅ تم إرسال التطبيق بنجاح')

  } catch (error) {
    console.error('خطأ أثناء تحميل التطبيق:', error)
    await m.reply('❌ حصل خطأ أثناء تحميل التطبيق.')
  }
}

handler.help = ['apkdownload']
handler.tags = ['downloader']
handler.command = ['apkdownload']
handler.limit = false
export default handler
