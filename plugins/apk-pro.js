import fs from 'node:fs'
import crypto from 'node:crypto'
import path from 'node:path'
import { execFile } from 'node:child_process'

const VERSION = 'v1'
const MAX_SEND = 100 * 1024 * 1024
const UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36'
const ASSETS = { x64: 'apkeep-x86_64-unknown-linux-gnu', arm64: 'apkeep-aarch64-unknown-linux-gnu' }
const BIN_DIR = path.join(process.cwd(), 'apkeep-bin')
const BIN = path.join(BIN_DIR, 'apkeep')
const DL_ROOT = path.join(process.cwd(), 'tmp', 'apkpro')
const SRC_LABEL = { aptoide: 'Aptoide', apkpure: 'APKPure', fdroid: 'F-Droid' }

const mb = (b) => b ? (b / 1048576).toFixed(1) + 'MB' : '?'
const sessions = new Map()
const appNames = new Map()
let binPromise = null
let busyCount = 0

function ensureBinary() {
    if (fs.existsSync(BIN)) return Promise.resolve(BIN)
    if (binPromise) return binPromise
    const asset = ASSETS[process.arch]
    if (!asset) return Promise.reject(new Error('unsupported arch: ' + process.arch))
    const url = 'https://github.com/EFForg/apkeep/releases/download/1.1.0/' + asset
    binPromise = (async () => {
        fs.mkdirSync(BIN_DIR, { recursive: true })
        const res = await fetch(url, { headers: { 'User-Agent': UA } })
        if (!res.ok) throw new Error('binary download HTTP ' + res.status)
        const buf = Buffer.from(await res.arrayBuffer())
        if (buf.length < 1000000) throw new Error('binary too small')
        const tmp = BIN + '.tmp'
        fs.writeFileSync(tmp, buf)
        fs.chmodSync(tmp, 0o755)
        fs.renameSync(tmp, BIN)
        return BIN
    })()
    binPromise.catch(() => { binPromise = null })
    return binPromise
}

function runApkeep(args, timeoutMs) {
    return new Promise((resolve, reject) => {
        execFile(BIN, args, { timeout: timeoutMs || 240000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
            if (err) { err.stdout = stdout || ''; err.stderr = stderr || ''; return reject(err) }
            resolve(String(stdout || '') + String(stderr || ''))
        })
    })
}

async function apkeepDownload(source, pkg, ver) {
    await ensureBinary()
    fs.mkdirSync(DL_ROOT, { recursive: true })
    const dir = path.join(DL_ROOT, 'd' + Date.now() + Math.floor(Math.random() * 100000))
    fs.mkdirSync(dir, { recursive: true })
    const args = ['-a', ver ? pkg + '@' + ver : pkg, '-d', source === 'apkpure' ? 'apk-pure' : 'f-droid']
    if (source === 'apkpure') args.push('-o', 'acknowledge_dangers=true')
    args.push(dir)
    const out = await runApkeep(args, 300000)
    const files = fs.readdirSync(dir).filter((f) => /\.(apk|xapk)$/i.test(f))
    if (!files.length) throw new Error('apkeep: no file produced. ' + out.slice(-200))
    files.sort((a, b) => fs.statSync(path.join(dir, b)).size - fs.statSync(path.join(dir, a)).size)
    return { file: path.join(dir, files[0]), dir, ext: /\.xapk$/i.test(files[0]) ? 'xapk' : 'apk' }
}

async function apkeepVersions(source, pkg) {
    await ensureBinary()
    fs.mkdirSync(DL_ROOT, { recursive: true })
    const out = await runApkeep(['-l', '-a', pkg, '-d', source === 'apkpure' ? 'apk-pure' : 'f-droid', DL_ROOT], 180000)
    const m = out.match(/\|\s*([0-9][^\n]*)/)
    if (!m) return []
    return m[1].split(',').map((s) => s.trim()).filter((s) => /^[0-9][\w.+-]*$/.test(s))
}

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


// The egress proxy cuts connections intermittently (instant fetch failures
// while the same URL answers 200 a second later), so a single attempt made
// search fail for members several times a day. Retry transient failures
// with a bounded timeout per attempt instead of erroring on the first cut.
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

async function aptoideSearch(query, limit) {
    const url = 'https://ws75.aptoide.com/api/7.20190205/apps/search?query=' + encodeURIComponent(query) + '&limit=' + (limit || 8)
    const json = await jsonWithRoutes(url)
    const list = (json && json.datalist && json.datalist.list) || []
    const out = []
    for (const a of list) {
        const file = a.file || {}
        const dl = file.path || file.path_alt || ''
        if (a.package && dl) out.push({ name: a.name || a.package, pkg: a.package, size: file.filesize || a.size || 0, version: file.vername || '', url: dl, altUrl: (file.path_alt && file.path_alt !== dl) ? file.path_alt : '', source: 'aptoide' })
    }
    return out
}

// Second real search source (verified live 2026-12-16): F-Droid's
// search API answers through this hosting; APKPure search answers
// 403 here, so it is NOT used. F-Droid results carry the package id,
// which is all the source picker needs.
async function fdroidSearch(query, limit) {
    const url = 'https://search.f-droid.org/api/search_apps?q=' + encodeURIComponent(query)
    let json
    try { json = await curlJson(url) } catch (e) { json = await jsonWithRoutes(url) }
    const apps = (json && json.apps) || []
    const out = []
    for (const a of apps.slice(0, limit || 8)) {
        const pkg = String(a.url || '').split('/packages/')[1] || ''
        if (pkg) out.push({ name: a.name || pkg, pkg, size: 0, version: '', url: '', altUrl: '', source: 'fdroid' })
    }
    return out
}

// Aptoide first; on failure OR zero results, F-Droid. Only when both
// routes/sources fail does the member see an error.
async function searchApps(query, limit) {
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

// curl fallback: Node fetch through the egress proxy gets its body cut
// ('Invalid response body ... aborted') even after 10 resume attempts on
// some Aptoide pool files, while curl through the same proxy downloads
// them whole (verified live 2026-12-16, same pattern as apkmody.js).
function curlDownload(url) {
    return new Promise((resolve, reject) => {
        fs.mkdirSync(DL_ROOT, { recursive: true })
        const tmp = path.join(DL_ROOT, 'curl' + Date.now() + Math.floor(Math.random() * 100000) + '.apk')
        execFile('curl', ['-sS', '-L', '--fail', '--retry', '3', '--retry-all-errors', '-C', '-', '--max-time', '240', '-A', UA, '-o', tmp, url],
            { timeout: 260000, maxBuffer: 4 * 1024 * 1024 }, (err) => {
                try {
                    if (err) throw err
                    const buf = fs.readFileSync(tmp)
                    if (buf.length < 10000) throw new Error('curl: file too small')
                    resolve(buf)
                } catch (e) { reject(e) } finally { try { fs.rmSync(tmp, { force: true }) } catch (e) {} }
            })
    })
}

async function fetchBuffer(url, altUrl) {
    // Resumable download: the egress proxy cuts long transfers mid-file
    // (Aptoide APKs of 30MB+ failed repeatedly in-group while the same URL
    // downloads fine standalone), and restarting from zero just hits the
    // same cut. Keep the bytes already received and resume with a Range
    // request; fall back to the alternate URL if one route keeps failing.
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
            if (!res.ok) throw new Error('HTTP ' + res.status)
            if (offset > 0 && res.status === 200) { chunks = []; offset = 0 } // server ignored Range
            const cr = res.headers.get('content-range') || ''
            const crm = cr.match(/\/(\d+)\s*$/)
            if (crm) total = Number(crm[1])
            else if (res.status === 200) total = Number(res.headers.get('content-length')) || total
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
                }
            }
            if (!total || offset >= total) return Buffer.concat(chunks, offset)
            throw new Error('incomplete download: ' + offset + '/' + total)
        } catch (e) {
            lastErr = e
            if (total && offset >= total) return Buffer.concat(chunks, offset)
            stalls = offset > before ? 0 : stalls + 1
            // No progress on this route: reset and let the next attempts
            // try the alternate URL (or a fresh start) instead of looping.
            if (stalls >= 3 && urls.length > 1 && current === urls[0]) { chunks = []; offset = 0; total = 0; stalls = 0 }
            if (attempt < 9) await sleep(1500 * (attempt + 1))
        }
    }
    for (const u of urls) {
        try { return await curlDownload(u) } catch (e) { lastErr = e }
    }
    throw lastErr || new Error('download failed')
}

function setActions(m, actions) {
    sessions.set(m.sender, { at: Date.now(), actions })
    writeSharedSession('apk-pro', m, { at: Date.now(), actions, names: Object.fromEntries(appNames) })
}

async function showMenu(m, conn, title, rows, usedPrefix) {
    setActions(m, rows.map((r) => r.cmd))
    if (typeof conn.sendButton === 'function') {
        try {
            const sections = [{ title: 'Options', rows: rows.map((r) => ({ title: String(r.label).slice(0, 30), description: String(r.desc || '').slice(0, 60), id: usedPrefix + 'apk-pro ' + r.cmd })) }]
            await conn.sendButton(m.chat, { text: title, footer: 'SILANA • APK PRO ' + VERSION, buttons: [{ name: 'single_select', buttonParamsJson: JSON.stringify({ title: 'Choose from the list', sections }) }] }, m.message ? { quoted: m } : {})
            return
        } catch (e) {}
    }
    const lines = rows.map((r, i) => (i + 1) + '. ' + r.label + (r.desc ? ' — ' + r.desc : ''))
    await m.reply(title + '\n\n' + lines.join('\n') + '\n\n✍️ Reply with a number to choose.')
}

function sourcePickerRows(pkg) {
    return [
        { label: 'Aptoide', desc: 'Latest version — direct download', cmd: 'dl aptoide ' + pkg },
        { label: 'APKPure', desc: 'Latest version — ⚠️ may be XAPK', cmd: 'dl apkpure ' + pkg },
        { label: 'F-Droid', desc: 'Latest version — open source, verified signature', cmd: 'dl fdroid ' + pkg },
        { label: 'APKPure versions', desc: 'Choose a specific older version', cmd: 'vers apkpure ' + pkg },
        { label: 'F-Droid versions', desc: 'Choose a specific older version', cmd: 'vers fdroid ' + pkg },
    ]
}

async function sendBufferApk(m, conn, buffer, meta) {
    if (buffer.length > MAX_SEND) return m.reply('📦 Too large to send on WhatsApp (' + mb(buffer.length) + ').' + (meta.url ? '\n\n📥 Download it directly here:\n' + meta.url : ''))
    const fileName = (meta.name || meta.pkg).replace(/[^\p{L}\p{N} ]/gu, '').trim().replace(/\s+/g, '_') + '.apk'
    await conn.sendMessage(m.chat, {
        document: buffer,
        mimetype: 'application/vnd.android.package-archive',
        fileName: fileName || meta.pkg + '.apk',
        caption: '✅ *' + (meta.name || meta.pkg) + '*\n📦 ' + meta.pkg + (meta.version ? '\n🔢 Version: ' + meta.version : '') + '\n💾 ' + mb(buffer.length) + '\n🏷️ Source: ' + SRC_LABEL[meta.source],
    }, { quoted: m })
}

async function sendFileApk(m, conn, got, meta) {
    try {
        const size = fs.statSync(got.file).size
        if (size > MAX_SEND) return m.reply('📦 Too large to send on WhatsApp (' + mb(size) + ').')
        const buffer = fs.readFileSync(got.file)
        const isX = got.ext === 'xapk'
        const fileName = meta.pkg + (isX ? '.xapk' : '.apk')
        await conn.sendMessage(m.chat, {
            document: buffer,
            mimetype: isX ? 'application/octet-stream' : 'application/vnd.android.package-archive',
            fileName,
            caption: '✅ *' + (meta.name || meta.pkg) + '*\n📦 ' + meta.pkg + (meta.version ? '\n🔢 Version: ' + meta.version : '') + '\n💾 ' + mb(buffer.length) + '\n🏷️ Source: ' + SRC_LABEL[meta.source] + (isX ? '\n\n⚠️ This is an *XAPK* file — to install it you need an XAPK installer (such as APKPure or SAI).' : ''),
        }, { quoted: m })
    } finally {
        try { fs.rmSync(got.dir, { recursive: true, force: true }) } catch (e) {}
    }
}

async function doDownload(m, conn, isOwner, source, pkgver) {
    const at = pkgver.lastIndexOf('@')
    const pkg = at > 0 ? pkgver.slice(0, at) : pkgver
    const ver = at > 0 ? pkgver.slice(at + 1) : ''
    const name = appNames.get(pkg) || ''
    if (busyCount >= 2) return m.reply('⏳ Downloads are already running — try again in a little while.')
    busyCount++
    try {
        await m.reply('⏳ Downloading *' + (name || pkg) + '* from ' + SRC_LABEL[source] + (ver ? ' (version ' + ver + ')' : '') + '...')
        if (source === 'aptoide') {
            const results = await aptoideSearch(pkg, 8)
            const app = results.find((r) => r.pkg === pkg)
            if (!app) return m.reply('🔍 Could not find *' + pkg + '* on Aptoide. Try another source from the list.')
            const buffer = await fetchBuffer(app.url, app.altUrl)
            if (buffer.slice(0, 2).toString() !== 'PK') throw new Error('Aptoide: not an apk')
            return await sendBufferApk(m, conn, buffer, { name: app.name, pkg, version: app.version, source, url: app.url })
        }
        if (source === 'apkpure' && !ver) {
            try {
                const buffer = await fetchBuffer('https://d.apkpure.com/b/APK/' + pkg + '?version=latest')
                if (buffer.slice(0, 2).toString() === 'PK' && buffer.length > 10000) {
                    return await sendBufferApk(m, conn, buffer, { name, pkg, version: '', source })
                }
                throw new Error('direct endpoint: bad file')
            } catch (e) {}
        }
        const got = await apkeepDownload(source, pkg, ver)
        return await sendFileApk(m, conn, got, { name, pkg, version: ver, source })
    } catch (e) {
        console.log('[apk-pro] download failed:', source, pkg, String((e && e.stack) || (e && e.message) || e).slice(0, 600))
        const detail = String((e && e.message) || e).slice(0, 200)
        if (source === 'fdroid') return m.reply('❌ *' + pkg + '* is not on F-Droid — that source only has open-source apps.' + (isOwner ? '\n\n🔧 ' + detail : ''))
        return m.reply('❌ Download failed from ' + SRC_LABEL[source] + '. Try another source.' + (isOwner ? '\n\n🔧 ' + detail : ''))
    } finally {
        busyCount--
    }
}

async function doVersions(m, conn, usedPrefix, isOwner, source, pkg) {
    try {
        await m.reply('🔍 Fetching available versions of *' + pkg + '* from ' + SRC_LABEL[source] + '...')
        const vers = await apkeepVersions(source, pkg)
        if (!vers.length) return m.reply('🔍 No versions of *' + pkg + '* found on ' + SRC_LABEL[source] + '.')
        const last = vers.slice(-9).reverse()
        const rows = last.map((v) => ({ label: 'Version ' + v, desc: SRC_LABEL[source], cmd: 'dl ' + source + ' ' + pkg + '@' + v }))
        return await showMenu(m, conn, '🔢 *Versions of ' + pkg + '* — ' + SRC_LABEL[source] + '\nChoose the version you want to download:', rows, usedPrefix)
    } catch (e) {
        return m.reply('❌ Failed to fetch versions from ' + SRC_LABEL[source] + '.' + (isOwner ? '\n\n🔧 ' + String((e && e.message) || e).slice(0, 200) : ''))
    }
}

async function route(m, conn, usedPrefix, isOwner, tokens, rawText) {
    const a0 = tokens[0] || ''
    if (a0 === 'dl' && tokens[1] && tokens[2]) {
        if (!SRC_LABEL[tokens[1]]) return m.reply('⚠️ Unknown source. Sources: aptoide • apkpure • fdroid')
        return doDownload(m, conn, isOwner, tokens[1], tokens[2])
    }
    if (a0 === 'vers' && tokens[1] && tokens[2]) return doVersions(m, conn, usedPrefix, isOwner, tokens[1], tokens[2])
    if (a0 === 'src' && tokens[1]) {
        const pkg = tokens[1]
        return showMenu(m, conn, '📱 *' + (appNames.get(pkg) || pkg) + '*\n📦 ' + pkg + '\n\nChoose a source:', sourcePickerRows(pkg), usedPrefix)
    }
    if (!rawText) {
        return m.reply('📱 *APK PRO ' + VERSION + '* — download apps from 3 sources: Aptoide • APKPure • F-Droid\n\n' +
            usedPrefix + 'apk-pro <app name> — search Aptoide\n' +
            usedPrefix + 'apk-pro <package.id> — choose the source with buttons\n' +
            usedPrefix + 'apk-pro <package@version> — a specific version (example: com.whatsapp@2.26.9.72)\n\n' +
            '🔎 F-Droid only has open-source apps and verifies signatures.\n' +
            '⚠️ EFF warning: modified apps have been found on APKPure before — if in doubt, get it from Aptoide or F-Droid.')
    }
    let pkg = ''
    // Play Store (?id=pkg) and APKPure (/p/pkg) links both carry the package id
    const linkMatch = rawText.match(/[?&]id=([\w.]+)/) || rawText.match(/apkpure\.com\/(?:[a-z-]+\/)?p\/([\w.]+)/i)
    if (linkMatch) pkg = linkMatch[1]
    else {
        const pm = rawText.match(/^([a-zA-Z][\w]*(\.[\w]+)+)(@([\w.+-]+))?$/)
        if (pm) {
            if (pm[4]) return doDownload(m, conn, isOwner, 'apkpure', pm[1] + '@' + pm[4])
            pkg = pm[1]
        }
    }
    if (pkg) return showMenu(m, conn, '📱 *' + pkg + '*\nChoose a source:', sourcePickerRows(pkg), usedPrefix)
    try {
        if (typeof m.react === 'function') await m.react('🔍').catch(() => {})
        const { results, source } = await searchApps(rawText, 8)
        if (!results.length) return m.reply('🔍 No app named "' + rawText + '" found on Aptoide or F-Droid. Check the name or try the package id.')
        for (const r of results) appNames.set(r.pkg, r.name)
        const rows = results.map((r) => ({ label: r.name, desc: r.source === 'fdroid' ? 'F-Droid • open source' : mb(r.size) + (r.version ? ' • v' + r.version : ''), cmd: 'src ' + r.pkg }))
        const srcNote = source === 'fdroid' ? '\n(F-Droid results — open-source apps)' : ''
        return await showMenu(m, conn, '📱 *Search results for "' + rawText + '"* — choose the app:' + srcNote, rows, usedPrefix)
    } catch (e) {
        console.log('[apk-pro] search failed after retries:', String((e && e.cause && e.cause.message) || (e && e.message) || e).slice(0, 200))
        return m.reply('❌ Search failed on all sources after several attempts. Please try again in a little while.' + (isOwner ? '\n\n🔧 ' + String((e && e.message) || e).slice(0, 200) : ''))
    }
}

let handler = async (m, { conn, text, isOwner, usedPrefix }) => {
    if (!claimJob(m, 'apk-pro')) return // the other bot already claimed this message
    const raw = (text || '').trim()
    if (/^\d+$/.test(raw)) {
        const shared = readSharedSession('apk-pro', m)
        if (shared && shared.names) for (const [k, v] of Object.entries(shared.names)) appNames.set(k, v)
        const s = (shared && shared.actions) ? shared : sessions.get(m.sender)
        if (!s || Date.now() - s.at > 10 * 60 * 1000) return m.reply('⌛ No active list. Make a new request: ' + usedPrefix + 'apk-pro <app name>')
        const cmd = s.actions[Number(raw) - 1]
        if (!cmd) return m.reply('⚠️ That number is not in the list. Choose between 1 and ' + s.actions.length + '.')
        return route(m, conn, usedPrefix, isOwner, cmd.split(/\s+/), cmd)
    }
    return route(m, conn, usedPrefix, isOwner, raw ? raw.split(/\s+/) : [], raw)
}

handler.help = ['apk-pro']
handler.tags = ['downloader']
handler.command = ['apk-pro']

export default handler