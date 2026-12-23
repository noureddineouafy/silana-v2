// plugins/apk.js — تحميل التطبيقات (APK)
// بحث وتحميل تطبيقات أندرويد بصيغة APK:
//   • البحث والتحميل المباشر عبر Aptoide API (JSON، بلا مفتاح)
//   • احتياطيا APKPure (أحدث نسخة) عند فشل المصدر الأول
// ملاحظة: Google Play نفسه ما كيعطيش ملفات APK مباشرة (كيطلب حساب Google)،
// فالمعلومات والتحميل كيجيو من هاد المرايا — والنتيجة نفس التطبيق والنسخة.
//
// الأوامر:
//   .apk <اسم التطبيق>        بحث (مثال: .apk whatsapp)
//   .apk <رقم>                 تحميل نتيجة من آخر بحث
//   .apk <package.id>          تحميل مباشر (مثال: .apk com.whatsapp)
//   .apk <رابط Play Store>     تحميل مباشر من الرابط
//
import fs from 'node:fs'
import crypto from 'node:crypto'
import path from 'node:path'
import { execFile } from 'node:child_process'

// مهم على هاد الاستضافة: /tmp ديال النظام محدود بـ 100MB فقط، وأي كتابة مؤقتة
// أكبر منو كتطيح بـ ENOSPC. كنحولو الملفات المؤقتة لمجلد tmp داخل البوت
// (على القرص الكبير) من بداية التحميل.
const BOT_TMP = path.join(process.cwd(), 'tmp')
try { fs.mkdirSync(BOT_TMP, { recursive: true }); process.env.TMPDIR = BOT_TMP } catch {}

// حد الإرسال: إلا فات الحجم 170MB البوت كيرسل رابط التحميل المباشر بدل الملف.
// حد التحميل اليومي: 6 تطبيقات لكل مستعمل فالنهار (المالك مستثنى).

const MAX_SEND = 100 * 1024 * 1024
const DAILY_LIMIT = 6
const DAY = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Casablanca' }).format(new Date())
const memLimits = new Map()

function limitState(sender) {
    const today = DAY()
    try {
        const data = globalThis.db.data
        if (!data.apkLimits || typeof data.apkLimits !== 'object') data.apkLimits = {}
        let rec = data.apkLimits[sender]
        if (!rec || rec.day !== today) { rec = { day: today, n: 0 }; data.apkLimits[sender] = rec }
        return rec
    } catch {
        let rec = memLimits.get(sender)
        if (!rec || rec.day !== today) { rec = { day: today, n: 0 }; memLimits.set(sender, rec) }
        return rec
    }
}
const remaining = (sender) => Math.max(0, DAILY_LIMIT - limitState(sender).n)
const LIMIT_WARNING = '⚠️ *Warning:* Downloading more than 6 apps per day is not allowed; if you download more, you will be kicked.'
const UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36'
const sessions = new Map() // sender -> { results, at }

const mb = (bytes) => bytes ? (bytes / 1048576).toFixed(1) + 'MB' : '?'
const pureLink = (pkg) => `https://d.apkpure.com/b/APK/${pkg}?version=latest`

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ── cross-bot claim + shared sessions ──────────────────────────────
// Both bots sit in the same groups and receive the same message, so
// without an atomic claim both executed .apk-pro/.apk and replied
// twice (seen live 2026-12-16). Claim by message id via mkdir (only
// one bot wins); the claim is kept (not released) so a slower bot
// still sees it, and stale claims are swept opportunistically.
// Menu sessions are shared on disk too: the bot that wins the numeric
// reply may not be the bot that won the search.
const SHARED_DIR = process.env.SILANA_SHARED_DIR || path.join(process.cwd(), 'tmp', 'silana-shared') // set SILANA_SHARED_DIR to a shared folder when running two instances
function claimJob(m, plugin) {
    try {
        const dir = path.join(SHARED_DIR, 'claims', plugin)
        fs.mkdirSync(dir, { recursive: true })
        const msgId = (m.key && m.key.id) || ''
        const seed = msgId ? 'msg:' + msgId : 'chat:' + m.chat + '|sender:' + m.sender + '|' + (m.text || '') + '|' + Math.floor(Date.now() / 60000)
        const claim = path.join(dir, crypto.createHash('sha1').update(seed).digest('hex'))
        try { fs.mkdirSync(claim) } catch (e) {
            try {
                if (Date.now() - fs.statSync(claim).mtimeMs > 15 * 60 * 1000) {
                    fs.rmSync(claim, { recursive: true, force: true }); fs.mkdirSync(claim)
                } else return null
            } catch (e2) { return null }
        }
        try {
            const entries = fs.readdirSync(dir)
            if (entries.length > 300) for (const e of entries) {
                const p = path.join(dir, e)
                try { if (Date.now() - fs.statSync(p).mtimeMs > 2 * 3600 * 1000) fs.rmSync(p, { recursive: true, force: true }) } catch (e2) {}
            }
        } catch (e) {}
        return claim
    } catch (e) { return 'noclaim' }
}
function sharedSessionFile(plugin, m) {
    const key = crypto.createHash('sha1').update(String(m.chat) + '|' + String(m.sender)).digest('hex')
    return path.join(SHARED_DIR, 'apk-sessions', plugin, key + '.json')
}
function writeSharedSession(plugin, m, data) {
    try {
        const f = sharedSessionFile(plugin, m)
        fs.mkdirSync(path.dirname(f), { recursive: true })
        const tmp = f + '.tmp' + process.pid
        fs.writeFileSync(tmp, JSON.stringify(data))
        fs.renameSync(tmp, f)
    } catch (e) {}
}
function readSharedSession(plugin, m) {
    try {
        const data = JSON.parse(fs.readFileSync(sharedSessionFile(plugin, m), 'utf8'))
        if (data && Date.now() - data.at < 10 * 60 * 1000) return data
    } catch (e) {}
    return null
}

// curl JSON route: Node fetch through the egress proxy gets response
// bodies cut mid-transfer ('Premature close' on the Aptoide search
// API, 2026-12-16, all fetch retries cut while curl answered whole
// instantly — same pattern as the curl download fallback below).
function curlJson(url) {
    return new Promise((resolve, reject) => {
        execFile('curl', ['-sS', '-L', '--fail', '--retry', '2', '--retry-all-errors', '--max-time', '20', '-A', UA, url],
            { timeout: 50000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
                if (err) return reject(err)
                try { resolve(JSON.parse(stdout)) } catch (e) { reject(e) }
            })
    })
}
async function fetchJson(url) {
    const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10000) })
    if (!res.ok) throw new Error('HTTP ' + res.status)
    return res.json()
}
// Alternate fetch/curl so a cut route never decides the outcome.
async function jsonWithRoutes(url) {
    let lastErr
    for (const route of ['fetch', 'curl', 'fetch', 'curl']) {
        try { return route === 'fetch' ? await fetchJson(url) : await curlJson(url) }
        catch (e) { lastErr = e; await sleep(800) }
    }
    throw lastErr
}


// بروكسي الخروج كيقطع الاتصالات بشكل متقطع (نفس الرابط كيجاوب 200 بعد ثانية)،
// وبلا مهلة كيبقى البحث معلقا بصمت. كنعاودو المحاولة بمهلة محدودة لكل محاولة
// (نفس تحصين apk-pro.js و getfoss.js).
async function withRetry(fn, attempts) {
    let lastErr
    for (let i = 0; i < attempts; i++) {
        try { return await fn(i) } catch (e) {
            lastErr = e
            if (i < attempts - 1) await sleep(1000 * (i + 1) + Math.floor(Math.random() * 500))
        }
    }
    throw lastErr
}

async function aptoideSearch(query, limit = 8) {
    const url = `https://ws75.aptoide.com/api/7.20190205/apps/search?query=${encodeURIComponent(query)}&limit=${limit}`
    const json = await jsonWithRoutes(url)
    const list = json?.datalist?.list || []
    return list.map((a) => ({
        name: a.name,
        pkg: a.package,
        dev: a.developer?.name || '',
        size: a.file?.filesize || a.size || 0,
        version: a.file?.vername || '',
        icon: a.icon || '',
        url: a.file?.path || a.file?.path_alt || '',
        altUrl: (a.file?.path_alt && a.file.path_alt !== a.file?.path) ? a.file.path_alt : '',
        source: 'aptoide',
    })).filter((a) => a.pkg && a.url)
}

// Second real search source (verified live 2026-12-16): F-Droid's
// search API answers through this hosting; APKPure search answers
// 403 here, so it is NOT used. The APK link is resolved at download
// time from F-Droid's package API (suggestedVersionCode).
async function fdroidSearch(query, limit = 8) {
    const url = 'https://search.f-droid.org/api/search_apps?q=' + encodeURIComponent(query)
    let json
    try { json = await curlJson(url) } catch (e) { json = await jsonWithRoutes(url) }
    const apps = json?.apps || []
    return apps.slice(0, limit).map((a) => ({
        name: a.name || '',
        pkg: String(a.url || '').split('/packages/')[1] || '',
        dev: 'F-Droid',
        size: 0,
        version: '',
        icon: a.icon || '',
        url: '',
        altUrl: '',
        source: 'fdroid',
    })).filter((a) => a.pkg)
}

async function searchApps(query, limit = 8) {
    let aptoideErr = null
    try {
        const results = await aptoideSearch(query, limit)
        if (results.length) return { results, source: 'aptoide' }
    } catch (e) { aptoideErr = e }
    try {
        const results = await fdroidSearch(query, limit)
        if (results.length) return { results, source: 'fdroid' }
    } catch (e) {
        if (aptoideErr) throw aptoideErr
        return { results: [], source: 'fdroid' }
    }
    if (aptoideErr) throw aptoideErr
    return { results: [], source: 'aptoide' }
}

async function resolveFdroidUrl(app) {
    const json = await jsonWithRoutes('https://f-droid.org/api/v1/packages/' + encodeURIComponent(app.pkg))
    const ver = json?.suggestedVersionCode || json?.packages?.[0]?.versionCode
    if (!ver) throw new Error('F-Droid: no version for ' + app.pkg)
    app.version = json?.packages?.find((p) => p.versionCode === ver)?.versionName || app.version
    app.url = 'https://f-droid.org/repo/' + app.pkg + '_' + ver + '.apk'
    return app
}

// curl fallback: Node fetch through the egress proxy gets its body cut
// ('Invalid response body ... aborted') even after 10 resume attempts on
// some Aptoide pool files, while curl through the same proxy downloads
// them whole (verified live 2026-12-16, same pattern as apkmody.js).
function curlDownload(url) {
    return new Promise((resolve, reject) => {
        const tmp = path.join(BOT_TMP, 'curl' + Date.now() + Math.floor(Math.random() * 100000) + '.apk')
        execFile('curl', ['-sS', '-L', '--fail', '--retry', '3', '--retry-all-errors', '-C', '-', '--max-time', '240', '-A', UA, '-o', tmp, url],
            { timeout: 260000, maxBuffer: 4 * 1024 * 1024 }, (err) => {
                try {
                    if (err) throw err
                    const buf = fs.readFileSync(tmp)
                    if (buf.length < 10000) throw new Error('curl: file too small')
                    if (buf.length > MAX_SEND) throw new Error('too-large:' + buf.length)
                    resolve(buf)
                } catch (e) { reject(e) } finally { try { fs.rmSync(tmp, { force: true }) } catch (e) {} }
            })
    })
}

async function downloadBuffer(url, altUrl) {
    // Resumable download (same proven pattern as apk-pro.js): the egress
    // proxy cuts long transfers mid-file, and restarting a 128MB APK from
    // zero just hits the same cut (Instagram failed this way 2026-12-16,
    // then the APKPure fallback answered 403). Keep received bytes and
    // resume with a Range request; Aptoide answers 206 (verified live).
    const urls = [url, altUrl].filter(Boolean)
    let chunks = []
    let offset = 0
    let total = 0
    let lastErr
    let stalls = 0
    for (let attempt = 0; attempt < 10; attempt++) {
        const current = urls[Math.min(Math.floor(attempt / 5), urls.length - 1)]
        const before = offset
        try {
            const headers = { 'User-Agent': UA }
            if (offset > 0) headers.Range = 'bytes=' + offset + '-'
            const res = await fetch(current, { headers, signal: AbortSignal.timeout(120000) })
            if (res.status === 416 && total && offset >= total) break
            if (!res.ok) throw new Error(`HTTP ${res.status}`)
            if (offset > 0 && res.status === 200) { chunks = []; offset = 0 }
            const crm = (res.headers.get('content-range') || '').match(/\/(\d+)\s*$/)
            if (crm) total = Number(crm[1])
            else if (res.status === 200) total = Number(res.headers.get('content-length')) || total
            if (total > MAX_SEND) throw new Error('too-large:' + total)
            if (!res.body || typeof res.body.getReader !== 'function') {
                const buf = Buffer.from(await res.arrayBuffer())
                if (offset > 0 && res.status === 206) { chunks.push(buf); offset += buf.length }
                else { chunks = [buf]; offset = buf.length }
            } else {
                const reader = res.body.getReader()
                for (;;) {
                    const { done, value } = await reader.read()
                    if (done) break
                    if (value && value.length) { chunks.push(Buffer.from(value)); offset += value.length }
                    if (offset > MAX_SEND) { try { await reader.cancel() } catch {} throw new Error('too-large:' + offset) }
                }
            }
            if (!total || offset >= total) return Buffer.concat(chunks, offset)
            throw new Error('incomplete download: ' + offset + '/' + total)
        } catch (e) {
            if (String(e?.message || '').startsWith('too-large:')) throw e
            lastErr = e
            if (total && offset >= total) return Buffer.concat(chunks, offset)
            stalls = offset > before ? 0 : stalls + 1
            if (stalls >= 3 && urls.length > 1 && current === urls[0]) { chunks = []; offset = 0; total = 0; stalls = 0 }
            if (attempt < 9) await sleep(1500 * (attempt + 1))
        }
    }
    for (const u of urls) {
        try { return await curlDownload(u) } catch (e) {
            if (String(e?.message || '').startsWith('too-large:')) throw e
            lastErr = e
        }
    }
    throw lastErr || new Error('download failed')
}

async function sendApk(m, conn, app, isOwner) {
    if (!isOwner && remaining(m.sender) <= 0) {
        return m.reply(`⛔ *You reached the daily limit!*\n\nYou already downloaded ${DAILY_LIMIT} apps today. The maximum is ${DAILY_LIMIT} apps per day — try again tomorrow.\n\n${LIMIT_WARNING}`)
    }
    if (app.size && app.size > MAX_SEND) {
        return m.reply(
            `📦 *${app.name}* (${mb(app.size)}) — too large to send on WhatsApp.\n\n` +
            `Download it directly here:\n${app.url}`)
    }
    if (!app.url && app.source === 'fdroid') {
        try { await resolveFdroidUrl(app) } catch (e) {
            console.log('[apk] fdroid resolve failed:', String(e?.message || e).slice(0, 200))
            return m.reply(`❌ Could not fetch the download link for *${app.name}* from F-Droid right now. Please try again shortly.`)
        }
    }
    await m.reply(`⏳ Downloading *${app.name}* (${mb(app.size)})...`)
    // ملاحظة: كنرسلو Buffer — طبقة الميديا ديال هاد القاعدة ما كتقبلش الـ streams
    // (كطيح بـ toString of undefined)، والـ TMPDIR المحول أعلاه كيخلي أي كتابة
    // مؤقتة ديال Baileys تمشي للقرص الكبير بدل /tmp المحدود بـ 100MB.
    let buffer
    try {
        buffer = await downloadBuffer(app.url, app.altUrl)
    } catch (e) {
        // APKPure direct links answer 403 through this transport (known
        // since 2026-12-02, confirmed again 2026-12-16), so there is no
        // working second source here: hand the user the direct Aptoide
        // link instead of a misleading "search problem" error.
        console.log('[apk] download failed after resume retries:', String(e?.message || e).slice(0, 200))
        return m.reply(`❌ Could not download *${app.name}* from the source after several attempts.\n\n📥 Download it directly here:\n${app.url}`)
    }
    if (buffer.length > MAX_SEND) {
        return m.reply(`📦 Too large to send (${mb(buffer.length)}). Download it here:\n${app.url}`)
    }
    const fileName = `${String(app.name).replace(/[^\p{L}\p{N} ]/gu, '').trim().replace(/\s+/g, '_') || app.pkg}.apk`
    const sent = await conn.sendMessage(m.chat, {
        document: buffer,
        mimetype: 'application/vnd.android.package-archive',
        fileName,
        caption: `✅ *${app.name}*\n📦 ${app.pkg}${app.version ? `\n🔢 Version: ${app.version}` : ''}\n💾 ${mb(buffer.length)}`,
    }, { quoted: m })
    if (!isOwner) {
        const rec = limitState(m.sender)
        rec.n++
        await m.reply(`📊 You downloaded ${rec.n}/${DAILY_LIMIT} apps today — ${DAILY_LIMIT - rec.n} left.\n${LIMIT_WARNING}`).catch(() => {})
    }
    return sent
}

let handler = async (m, { conn, text, command, isOwner, usedPrefix }) => {
    if (!claimJob(m, 'apk')) return // the other bot already claimed this message
    const q = (text || '').trim()

    // اختيار برقم من آخر بحث
    if (/^\d+$/.test(q)) {
        const shared = readSharedSession('apk', m)
        const s = (shared && shared.results) ? shared : sessions.get(m.sender)
        if (!s || Date.now() - s.at > 10 * 60 * 1000) {
            return m.reply('⌛ No active search. Start a new search: ' + usedPrefix + command + ' <app name>')
        }
        const app = s.results[Number(q) - 1]
        if (!app) return m.reply(`⚠️ That number does not exist. Choose between 1 and ${s.results.length}.`)
        try { return await sendApk(m, conn, app, isOwner) }
        catch (e) {
            return m.reply('❌ Download failed from all sources. Please try again later.' + (isOwner ? `\n\n🔧 Owner details: ${String(e?.message || e).slice(0, 150)}` : ''))
        }
    }

    if (!q) {
        return m.reply(
            '📱 *App downloads (APK)*\n\n' +
            `${usedPrefix + command} <app name> — search\n` +
            `${usedPrefix + command} <package.id> — direct download\n` +
            `${usedPrefix + command} <Play Store link> — download from the link\n\n` +
            'Then pick the number to download the app.\n\n' +
            LIMIT_WARNING)
    }

    // استخراج الـ package من رابط Play أو من الإدخال المباشر
    let pkg = ''
    // Play Store (?id=pkg) and APKPure (/p/pkg) links both carry the package id
    const linkMatch = q.match(/[?&]id=([\w.]+)/) || q.match(/apkpure\.com\/(?:[a-z-]+\/)?p\/([\w.]+)/i)
    if (linkMatch) pkg = linkMatch[1]
    else if (/^[a-zA-Z][\w]*(\.[\w]+)+$/.test(q)) pkg = q

    await m.react?.('🔍').catch(() => {})
    try {
        const { results, source } = await searchApps(pkg || q, 8)
        if (!results.length) return m.reply(`🔍 I could not find any app named "${q}" on Aptoide or F-Droid. Check the name or try the package id.`)
        if (pkg) {
            const exact = results.find((r) => r.pkg === pkg)
            if (!exact) return m.reply(`🔍 I could not find the package *${pkg}* in the currently available sources.`)
            return await sendApk(m, conn, exact, isOwner)
        }
        sessions.set(m.sender, { results, at: Date.now() })
        writeSharedSession('apk', m, { at: Date.now(), results })
        const list = results.map((r, i) => `${i + 1}. *${r.name}* — ${r.source === 'fdroid' ? 'F-Droid' : mb(r.size)}${r.version ? ` (v${r.version})` : ''}`).join('\n')
        const quota = isOwner ? '' : `\n\n📊 You have ${remaining(m.sender)}/${DAILY_LIMIT} downloads left today.\n${LIMIT_WARNING}`
        const title = `📱 *Search results for "${q}":*${source === 'fdroid' ? '\n(F-Droid results — open-source apps)' : ''}\n\n👇 Tap “Choose app” and pick one to download it.${quota}`
        // Buttons restored 2026-12-23 (owner order): single_select list,
        // the shape proven to render on the owner's phone (standalone
        // quick_reply is silently dropped). Tapping a row sends
        // ".apk <number>", handled above via the shared session, so
        // either bot can serve the tap. Text list stays as fallback.
        if (typeof conn.sendButton === 'function') {
            try {
                const sections = [{
                    title: 'Apps',
                    rows: results.map((r, i) => ({
                        title: String(r.name).slice(0, 30),
                        description: (r.source === 'fdroid' ? 'F-Droid • open source' : mb(r.size) + (r.version ? ' • v' + r.version : '')).slice(0, 60),
                        id: usedPrefix + command + ' ' + (i + 1),
                    })),
                }]
                await conn.sendButton(m.chat, {
                    text: title,
                    footer: 'SILANA • APK',
                    buttons: [{ name: 'single_select', buttonParamsJson: JSON.stringify({ title: '📱 Choose app', sections }) }],
                }, m.message ? { quoted: m } : {})
                console.log('[apk] results list sent', results.length, 'rows to', m.chat)
                return
            } catch (e) {
                console.log('[apk] list send failed, text fallback:', String(e?.message || e).slice(0, 200))
            }
        }
        return m.reply(`📱 *Search results for "${q}":*${source === 'fdroid' ? '\n(F-Droid results — open-source apps)' : ''}\n\n${list}\n\n✍️ Reply with ${usedPrefix + command} <number> to download the app.${quota}`)
    } catch (e) {
        console.log('[apk] search failed after retries:', String((e?.cause?.message) || e?.message || e).slice(0, 200))
        return m.reply('❌ Could not search any source right now after several attempts. Please try again shortly.' + (isOwner ? `\n\n🔧 Owner details: ${String(e?.message || e).slice(0, 150)}` : ''))
    }
}

handler.help = handler.command = ['apk']
handler.tags = ['downloader']
handler.limit = true

export default handler
      
