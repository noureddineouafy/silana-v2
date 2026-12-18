// .تطبيقات_حرة/.getfoss — GetFoss (getfoss.space) open-source Android apps:
// search the catalog, then download the APK straight from GitHub releases.
// Owner order 2026-12-16. No API on the site: search + app pages are
// server-rendered HTML, scraped live (verified from bot network 2026-12-16).
const BASE = 'https://getfoss.space'
const UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36'
const MAX_APK = 100 * 1024 * 1024
const race = (p, ms, label) => Promise.race([
  p, new Promise((_, rej) => setTimeout(() => rej(new Error(label + ' timeout')), ms)),
])

async function fetchText(url, ms = 25000) {
  // Proxy cuts (Premature close) hit this site in the group 2026-12-16;
  // retry with backoff instead of two instant attempts in the same bad second.
  let lastErr
  for (let i = 0; i < 4; i++) {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), ms)
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: ctrl.signal })
      if (!res.ok) throw new Error('HTTP ' + res.status)
      return await res.text()
    } catch (e) {
      lastErr = e
      if (i < 3) await new Promise((r) => setTimeout(r, 2500 * (i + 1)))
    } finally { clearTimeout(timer) }
  }
  throw lastErr || new Error('fetch failed')
}

const stripTags = (html) => String(html || '')
  .replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ')
  .replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
  .replace(/&#x27;|&apos;/g, "'").replace(/\s+/g, ' ').trim()

function parseSearch(html) {
  const seen = new Set(); const out = []
  for (const m of String(html).matchAll(/href="(\/app\/([^"/]+)\/([^"/?]+)[^"]*)"/g)) {
    const key = (m[2] + '/' + m[3]).toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ owner: m[2], repo: m[3], path: '/app/' + m[2] + '/' + m[3] })
    if (out.length >= 8) break
  }
  return out
}

function parseApp(html, owner, repo) {
  const text = stripTags(html)
  const version = (text.match(/Version\s+(\S+)/) || [])[1] || ''
  const desc = (text.match(new RegExp(repo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s+(.{10,160}?)\\s+(?:Screenshots|What)')) || [])[1] || ''
  const apks = []
  const seen = new Set()
  for (const m of String(html).matchAll(/href="(https:\/\/github\.com\/[^"]+\.apk)"/gi)) {
    const url = m[1].replace(/&amp;/g, '&')
    if (seen.has(url)) continue
    seen.add(url)
    const file = decodeURIComponent(url.split('/').pop())
    const sizeM = text.match(new RegExp(file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s+([\\d.]+)\\s*(KB|MB|GB)', 'i'))
    let size = 0
    if (sizeM) size = parseFloat(sizeM[1]) * (sizeM[2].toUpperCase() === 'GB' ? 1073741824 : sizeM[2].toUpperCase() === 'MB' ? 1048576 : 1024)
    apks.push({ url, file, size })
  }
  // Prefer universal/arm64, avoid debug/sharedUid variants when alternatives exist
  const score = (a) => (/universal/i.test(a.file) ? 4 : 0) + (/arm64|aarch64/i.test(a.file) ? 3 : 0)
    - (/debug/i.test(a.file) ? 2 : 0) - (/sharedUid/i.test(a.file) ? 2 : 0) - (/x86/i.test(a.file) ? 3 : 0)
  apks.sort((a, b) => score(b) - score(a))
  return { owner, repo, version, desc: desc.trim(), apks }
}

const fmtSize = (b) => b ? (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.round(b / 1024) + ' KB') : '؟'

if (!globalThis.__getfossSessions) globalThis.__getfossSessions = new Map()
const sessions = globalThis.__getfossSessions

async function downloadAndSend(m, conn, app) {
  const apk = app.apks[0]
  if (!apk) return m.reply('⚠️ لا يوجد ملف APK أندرويد لهذا التطبيق في GetFoss.\n🔗 ' + BASE + '/app/' + app.owner + '/' + app.repo)
  if (apk.size > MAX_APK) {
    return m.reply('📦 *' + app.repo + '* ' + app.version + ' حجمه ' + fmtSize(apk.size) +
      '، أكبر من حد الإرسال هنا (100 MB).\n⬇️ رابط التحميل المباشر:\n' + apk.url)
  }
  await m.reply('⬇️ جارٍ تحميل *' + app.repo + '* ' + app.version + ' (' + fmtSize(apk.size) + ') من GitHub…')
  let buf = null; let lastErr
  for (let i = 0; i < 2 && !buf; i++) {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 110000)
    try {
      const res = await fetch(apk.url, { headers: { 'User-Agent': UA }, signal: ctrl.signal })
      if (!res.ok) throw new Error('HTTP ' + res.status)
      const len = Number(res.headers.get('content-length') || 0)
      if (len > MAX_APK) throw new Error('too-large')
      buf = Buffer.from(await res.arrayBuffer())
      if (buf.length > MAX_APK) throw new Error('too-large')
    } catch (e) { lastErr = e; buf = null } finally { clearTimeout(timer) }
  }
  if (!buf) {
    console.log('[getfoss] download failed', apk.url, lastErr && lastErr.message)
    return m.reply('⚠️ تعذّر تحميل الملف هنا (' + (lastErr && lastErr.message) + ').\n⬇️ حمّله مباشرة:\n' + apk.url)
  }
  let sendErr
  for (let attempt = 0; attempt < 3; attempt++) {
   try {
    await race(conn.sendMessage(m.chat, {
      document: buf,
      mimetype: 'application/vnd.android.package-archive',
      fileName: apk.file,
      caption: '📱 *' + app.repo + '* ' + app.version + ' (' + fmtSize(buf.length) + ')\n' +
        (app.desc ? app.desc + '\n' : '') + 'مفتوح المصدر من GetFoss ✦ ' + BASE + '/app/' + app.owner + '/' + app.repo,
    // Quote only when the incoming message carries a payload Baileys can
    // quote (m.message); quoting a payload-less m throws
    // "Cannot read properties of undefined (reading 'undefined')" inside
    // Baileys, and retries drop the quote so a bad quote never blocks the APK.
    }, (attempt === 0 && m && m.message && m.key) ? { quoted: m } : {}), 90000, 'send apk')
    sendErr = null; break
   } catch (e) {
    sendErr = e
    console.log('[getfoss] send attempt', attempt + 1, 'failed', e && e.message)
    if (attempt < 2) await new Promise((r) => setTimeout(r, 8000))
   }
  }
  if (sendErr) return m.reply('⚠️ حُمّل الملف لكن تعذّر إرساله هنا بعد 3 محاولات.\n⬇️ رابط التحميل المباشر:\n' + apk.url)
}

let handler = async (m, { conn, text }) => {
  const arg = String(text || '').replace(/[​-‏‪-‮⁦-⁩﻿]/g, '').trim()
  const key = m.chat + '|' + m.sender
  if (!arg) {
    return m.reply('📱 *تطبيقات حرة مفتوحة المصدر* من GetFoss\n' +
      'ابحث: *.تطبيقات_حرة newpipe*\nثم حمّل برقم النتيجة: *.تطبيقات_حرة 1*\n' +
      'أو مباشرة: *.تطبيقات_حرة TeamNewPipe/NewPipe*')
  }
  try {
    // Pick by number from last search
    const pick = arg.match(/^(?:تحميل\s*)?(\d{1,2})$/)
    if (pick) {
      const s = sessions.get(key)
      if (!s || Date.now() - s.at > 15 * 60 * 1000) return m.reply('⚠️ لا توجد نتائج بحث حديثة. ابحث أولًا: *.تطبيقات_حرة <اسم التطبيق>*')
      const app = s.results[Number(pick[1]) - 1]
      if (!app) return m.reply('⚠️ الرقم خارج النتائج (1-' + s.results.length + ').')
      return downloadAndSend(m, conn, app)
    }
    // Direct owner/repo
    const direct = arg.match(/^([\w.-]+)\/([\w.-]+)$/)
    if (direct) {
      await m.reply('🔎 جارٍ جلب *' + direct[1] + '/' + direct[2] + '* من GetFoss…')
      const html = await fetchText(BASE + '/app/' + direct[1] + '/' + direct[2])
      return downloadAndSend(m, conn, parseApp(html, direct[1], direct[2]))
    }
    // Search
    await m.reply('🔎 جارٍ البحث في GetFoss عن «' + arg + '»…')
    let html = await fetchText(BASE + '/search?q=' + encodeURIComponent(arg) + '&type=apps&platform=android')
    let found = parseSearch(html)
    if (!found.length) {
      html = await fetchText(BASE + '/search?q=' + encodeURIComponent(arg) + '&type=apps')
      found = parseSearch(html)
    }
    if (!found.length) return m.reply('⚠️ لا نتائج في GetFoss عن «' + arg + '». جرّب اسمًا آخر أو بالإنجليزية.')
    // Enrich top results with version/APK info (bounded, parallel)
    const results = []
    for (const f of found.slice(0, 5)) {
      try {
        const appHtml = await fetchText(BASE + f.path, 20000)
        results.push(parseApp(appHtml, f.owner, f.repo))
      } catch (e) { results.push({ owner: f.owner, repo: f.repo, version: '', desc: '', apks: [] }) }
    }
    sessions.set(key, { at: Date.now(), results })
    let msg = '📱 *نتائج GetFoss عن «' + arg + '»:*\n'
    results.forEach((a, i) => {
      msg += '\n*' + (i + 1) + '. ' + a.repo + '* ' + a.version +
        (a.apks[0] ? ' — APK ' + fmtSize(a.apks[0].size) : ' — بلا APK') +
        '\n   ' + a.owner + '/' + a.repo + (a.desc ? '\n   ' + a.desc.slice(0, 100) : '')
    })
    msg += '\n\n⬇️ للتحميل هنا في المجموعة: *.تطبيقات_حرة <الرقم>*'
    return m.reply(msg)
  } catch (e) {
    console.log('[getfoss] failed', e && e.message)
    return m.reply('⚠️ تعذّر الوصول إلى GetFoss الآن رغم إعادة المحاولة عدة مرات، بسبب انقطاع مؤقت في الاتصال. حاول بعد قليل.')
  }
}
handler.help = ['تطبيقات_حرة', 'getfoss']
handler.tags = ['airich']
handler.command = /^(getfoss|تطبيقات_حرة)$/i
export default handler
