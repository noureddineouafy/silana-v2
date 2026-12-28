// .recentmedia — recent group media hub (2026-12-28, user order,
// after WhatsApp's new media hub). Passively collects photos, videos
// and links shared in groups into a shared store (metadata only,
// last 50 per group, 7-day expiry), and on command shows the newest
// 20 as a tappable single_select list; tapping a row re-sends that
// item (media re-downloaded via the central conn.downloadM route,
// links as text). Both bots share the store and claim each message
// and each command once, so nothing is collected or answered twice.
// English replies. Rendering on the phone is the user's verdict,
// never the log's; a numbered text list is the fallback.
//
// Setup (optional env vars):
//   SILANA_SHARED_DIR  folder for the shared store (default ./data).
//                      Point both bots at the same folder if you run
//                      two bots on one script.
//   SILANA_CLAIMS_DIR  folder for cross-bot claim locks (default: the
//                      OS temp dir). Point both bots at the same
//                      folder for the one-reply guarantee.
//   SILANA_BOT_IDS     comma-separated numbers/LIDs of your other
//                      bots, so their messages are never collected.
//                      This bot's own number/LID is detected live.
//   Times use global.timezone, else the TZ env var, else
//   Africa/Casablanca.
import fs from 'fs'
import os from 'os'
import path from 'path'

const G = globalThis
const VER = 1
const SHARED = process.env.SILANA_SHARED_DIR || path.join(process.cwd(), 'data')
const STORE = path.join(SHARED, 'recentmedia')
const INDEX = path.join(STORE, 'index.json')
const WEEK_MS = 7 * 24 * 3600 * 1000
const MAX_PER_GROUP = 50
const MAX_TOTAL = 2000
const LIST_MAX = 20
const MAX_RESEND_BYTES = 64 * 1024 * 1024
const TZ = global.timezone || process.env.TZ || 'Africa/Casablanca'
// Own/other bots' numbers and LIDs: never collect a bot's messages.
function botIds() {
  const ids = new Set()
  const user = (global.conn && global.conn.user) || {}
  for (const v of [user.id, user.lid]) {
    const digits = String(v || '').split('@')[0].split(':')[0].replace(/\D/g, '')
    if (digits) ids.add(digits)
  }
  for (const v of String(process.env.SILANA_BOT_IDS || '').split(',')) {
    const digits = v.replace(/\D/g, '')
    if (digits) ids.add(digits)
  }
  return ids
}

const race = (p, ms, label) => Promise.race([
  Promise.resolve(p),
  new Promise((_, rej) => { const t = setTimeout(() => rej(new Error(label + ' timeout')), ms); if (t.unref) t.unref() }),
])

function claimKey(key, staleMs) {
  try {
    const id = String(key).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 120)
    if (!id) return true
    const dir = process.env.SILANA_CLAIMS_DIR
      ? path.join(process.env.SILANA_CLAIMS_DIR, 'recentmedia')
      : path.join(os.tmpdir(), 'silana-claims', 'recentmedia')
    fs.mkdirSync(dir, { recursive: true })
    try { fs.mkdirSync(path.join(dir, id)); return true } catch (e) {
      try {
        const st = fs.statSync(path.join(dir, id))
        if (Date.now() - st.mtimeMs > (staleMs || 15 * 60 * 1000)) {
          fs.rmdirSync(path.join(dir, id)); fs.mkdirSync(path.join(dir, id)); return true
        }
      } catch (e2) {}
      return false
    }
  } catch (e) { return true }
}

function readIndex() {
  try {
    const j = JSON.parse(fs.readFileSync(INDEX, 'utf8'))
    return Array.isArray(j) ? j : []
  } catch (e) { return [] }
}

function writeIndex(entries) {
  fs.mkdirSync(STORE, { recursive: true })
  const tmp = INDEX + '.tmp-' + process.pid
  fs.writeFileSync(tmp, JSON.stringify(entries))
  fs.renameSync(tmp, INDEX)
}

// Short cross-bot lock around read-modify-write so simultaneous
// collects in the two bots do not clobber each other's entries.
function withStoreLock(fn) {
  const lock = path.join(STORE, '.lock')
  try { fs.mkdirSync(STORE, { recursive: true }) } catch (e) {}
  let held = false
  for (let i = 0; i < 40 && !held; i++) {
    try { fs.mkdirSync(lock); held = true } catch (e) {
      try {
        const st = fs.statSync(lock)
        if (Date.now() - st.mtimeMs > 10000) { fs.rmdirSync(lock); continue }
      } catch (e2) {}
      try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50) } catch (e3) {}
    }
  }
  try { return fn() } finally {
    if (held) { try { fs.rmdirSync(lock) } catch (e) {} }
  }
}

function prune(entries) {
  const now = Date.now()
  let kept = entries.filter((e) => e && e.id && e.group && now - e.ts < WEEK_MS)
  kept.sort((a, b) => b.ts - a.ts)
  const byGroup = new Map()
  kept = kept.filter((e) => {
    const n = (byGroup.get(e.group) || 0) + 1
    byGroup.set(e.group, n)
    return n <= MAX_PER_GROUP
  })
  return kept.slice(0, MAX_TOTAL)
}

function toB64(v) {
  if (!v) return null
  if (Buffer.isBuffer(v)) return v.toString('base64')
  if (typeof v === 'string') return v
  if (Array.isArray(v.data)) return Buffer.from(v.data).toString('base64')
  if (v instanceof Uint8Array) return Buffer.from(v).toString('base64')
  return null
}

function num(v) {
  const n = Number((v && v.low) ?? v)
  return Number.isFinite(n) && n > 0 ? n : 0
}

function mediaMeta(m) {
  return {
    url: m.url || null,
    directPath: m.directPath || null,
    mediaKey: toB64(m.mediaKey),
    fileSha256: toB64(m.fileSha256),
    fileLength: num(m.fileLength),
    mimetype: m.mimetype || null,
    width: num(m.width) || null,
    height: num(m.height) || null,
    seconds: num(m.seconds) || null,
  }
}

const URL_RE = /https?:\/\/[^\s<>"']+/i

function collect(msg) {
  const key = (msg && msg.key) || {}
  const jid = key.remoteJid
  if (!jid || !jid.endsWith('@g.us') || key.fromMe || !key.id) return
  const senderJid = String(key.participant || key.remoteJid || '')
  const senderDigits = senderJid.split('@')[0].split(':')[0].replace(/\D/g, '')
  if (botIds().has(senderDigits)) return
  const body = msg.message || {}
  // View-once and disappearing media are deliberately not collected.
  if (body.viewOnceMessage || body.viewOnceMessageV2 || body.ephemeralMessage) return
  let entry = null
  const tsRaw = num(msg.messageTimestamp)
  const ts = tsRaw ? tsRaw * 1000 : Date.now()
  const base = {
    id: String(key.id),
    group: jid,
    ts,
    sender: senderDigits || null,
    senderName: String(msg.pushName || '').slice(0, 40) || null,
  }
  if (body.imageMessage && (body.imageMessage.url || body.imageMessage.directPath)) {
    entry = { ...base, type: 'image', caption: String(body.imageMessage.caption || '').slice(0, 200) || null, media: mediaMeta(body.imageMessage) }
  } else if (body.videoMessage && (body.videoMessage.url || body.videoMessage.directPath)) {
    entry = { ...base, type: 'video', caption: String(body.videoMessage.caption || '').slice(0, 200) || null, media: mediaMeta(body.videoMessage) }
  } else {
    const text = body.conversation || (body.extendedTextMessage && body.extendedTextMessage.text) || ''
    const trimmed = String(text).trim()
    if (/^[.!/#]/.test(trimmed)) return // command, not shared content
    const hit = trimmed.match(URL_RE)
    if (!hit) return
    const url = hit[0].replace(/[),.!?;:'"\]]+$/, '')
    entry = { ...base, type: 'link', url: url.slice(0, 500), caption: trimmed.slice(0, 200) || null }
  }
  if (!claimKey('collect-' + entry.id, 10 * 60 * 1000)) return // other bot recorded it
  withStoreLock(() => {
    const entries = readIndex()
    if (entries.some((e) => e.id === entry.id && e.group === jid)) return
    entries.push(entry)
    writeIndex(prune(entries))
  })
  console.log('[recentmedia] collected', entry.type, entry.id, 'from', jid)
}

function register() {
  const conn = global.conn
  if (!conn || !conn.ev) return
  if (G.__recentmediaConn === conn && G.__recentmediaVer === VER) return
  if (G.__recentmediaConn && G.__recentmediaFn) {
    try { G.__recentmediaConn.ev.removeListener('messages.upsert', G.__recentmediaFn) } catch (e) {}
  }
  const fn = ({ messages, type }) => {
    if (type && type !== 'notify') return
    for (const msg of messages || []) {
      try { collect(msg) } catch (e) { console.log('[recentmedia] collect error:', e && e.message) }
    }
  }
  conn.ev.on('messages.upsert', fn)
  G.__recentmediaConn = conn
  G.__recentmediaFn = fn
  G.__recentmediaVer = VER
  console.log('[recentmedia] listener registered v' + VER)
}

const ICON = { image: '🖼️', video: '🎬', link: '🔗' }
const LABEL = { image: 'Photo', video: 'Video', link: 'Link' }

function fmtTime(ts) {
  try {
    const d = new Date(ts)
    const day = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: 'short' }).format(d)
    const time = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(d)
    const today = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: 'short' }).format(new Date())
    return day === today ? time : day + ' ' + time
  } catch (e) { return '' }
}

function who(e) {
  return e.senderName || (e.sender ? '+' + e.sender : 'member')
}

function detail(e) {
  if (e.type === 'link') {
    try { return new URL(e.url).hostname } catch (err) { return 'link' }
  }
  if (e.caption) return e.caption.replace(/\s+/g, ' ').slice(0, 40)
  if (e.type === 'video' && e.media && e.media.seconds) return e.media.seconds + 's video'
  return LABEL[e.type]
}

async function resend(m, conn, e) {
  const live = global.conn || conn
  const head = ICON[e.type] + ' ' + LABEL[e.type] + ' from ' + who(e) + ' • ' + fmtTime(e.ts)
  if (e.type === 'link') {
    const sent = await race(live.sendMessage(m.chat, { text: head + '\n' + e.url }, m.message ? { quoted: m } : {}), 30000, 'link resend')
    console.log('[recentmedia] link resent', e.id, 'to', m.chat, 'msg', sent && sent.key && sent.key.id)
    return
  }
  const media = e.media || {}
  const obj = {
    url: media.url || undefined,
    directPath: media.directPath || undefined,
    mediaKey: media.mediaKey ? Buffer.from(media.mediaKey, 'base64') : undefined,
    fileSha256: media.fileSha256 ? Buffer.from(media.fileSha256, 'base64') : undefined,
    fileLength: media.fileLength || undefined,
    mimetype: media.mimetype || undefined,
  }
  let buf = null
  try {
    buf = await race(live.downloadM(obj, e.type), 60000, 'media download')
  } catch (err) {
    console.log('[recentmedia] download failed', e.id, String((err && err.message) || err).slice(0, 200))
  }
  if (!buf || !Buffer.isBuffer(buf) || buf.length < 100) {
    await race(m.reply('⚠️ That ' + LABEL[e.type].toLowerCase() + ' can no longer be downloaded — WhatsApp media expires after a while. Send *.recentmedia* to pick another one.'), 30000, 'expired reply').catch(() => {})
    return
  }
  if (buf.length > MAX_RESEND_BYTES) {
    await race(m.reply('⚠️ That ' + LABEL[e.type].toLowerCase() + ' is too large to re-send (' + Math.round(buf.length / 1048576) + ' MB).'), 30000, 'too large reply').catch(() => {})
    return
  }
  const caption = head + (e.caption ? '\n' + e.caption : '')
  const content = e.type === 'image'
    ? { image: buf, caption }
    : { video: buf, caption, mimetype: media.mimetype || 'video/mp4' }
  const sent = await race(live.sendMessage(m.chat, content, m.message ? { quoted: m } : {}), 90000, 'media resend')
  console.log('[recentmedia] ' + e.type + ' resent', e.id, buf.length, 'bytes to', m.chat, 'msg', sent && sent.key && sent.key.id)
}

let handler = async (m, { conn, text, usedPrefix, command }) => {
  register()
  if (!claimKey('cmd-' + String((m.key && m.key.id) || Date.now()))) return
  const prefix = usedPrefix || '.'
  const cmd = command || 'recentmedia'
  if (!m.chat || !m.chat.endsWith('@g.us')) {
    return race(m.reply('🗂️ *.recentmedia* works in groups only: send it in a group to see the photos, videos and links shared there recently.'), 30000, 'dm reply').catch(() => {})
  }
  try {
    const entries = withStoreLock(() => {
      const kept = prune(readIndex())
      writeIndex(kept)
      return kept
    })
    const mine = entries.filter((e) => e.group === m.chat).sort((a, b) => b.ts - a.ts)
    const arg = String(text || '').trim().split(/\s+/)[0] || ''
    if (arg) {
      let hit = mine.find((e) => e.id === arg)
      if (!hit && /^\d+$/.test(arg)) hit = mine[Number(arg) - 1]
      if (!hit) {
        return race(m.reply('⚠️ That item is no longer in the recent list. Send *' + prefix + cmd + '* to see the current one.'), 30000, 'not found reply').catch(() => {})
      }
      await resend(m, conn, hit)
      return
    }
    const list = mine.slice(0, LIST_MAX)
    if (!list.length) {
      return race(m.reply('🗂️ *Recent media*\n\nNothing collected in this group yet. Collection starts now: photos, videos and links shared here are saved automatically (last 50, for 7 days), and *' + prefix + cmd + '* will list them newest first.'), 30000, 'empty reply').catch(() => {})
    }
    const title = '🗂️ *Recent media in this group* — newest first (' + list.length + ')\nTap an item and I will re-send it here.'
    const live = global.conn || conn
    if (typeof live.sendButton === 'function') {
      try {
        const sections = [{
          title: 'Recent media',
          rows: list.map((e) => ({
            title: (ICON[e.type] + ' ' + LABEL[e.type] + ' • ' + who(e)).slice(0, 24),
            description: (fmtTime(e.ts) + ' • ' + detail(e)).slice(0, 60),
            id: prefix + cmd + ' ' + e.id,
          })),
        }]
        const sent = await race(live.sendButton(m.chat, {
          text: title,
          footer: 'SILANA • RECENT MEDIA',
          buttons: [{ name: 'single_select', buttonParamsJson: JSON.stringify({ title: '🗂️ Recent media', sections }) }],
        }, m.message ? { quoted: m } : {}), 30000, 'list send')
        console.log('[recentmedia] list sent', list.length, 'rows to', m.chat, 'msg', sent && sent.key && sent.key.id)
        return
      } catch (e) {
        console.log('[recentmedia] list send failed, text fallback:', String((e && e.message) || e).slice(0, 200))
      }
    }
    const lines = list.map((e, i) => (i + 1) + '. ' + ICON[e.type] + ' ' + LABEL[e.type] + ' — ' + who(e) + ' • ' + fmtTime(e.ts) + ' • ' + detail(e))
    const sent = await race(m.reply(title + '\n\n' + lines.join('\n') + '\n\n✍️ Send *' + prefix + cmd + ' <number>* to re-send an item.'), 30000, 'text list reply')
    console.log('[recentmedia] text list sent', list.length, 'rows to', m.chat, 'msg', sent && sent.key && sent.key.id)
  } catch (e) {
    console.log('[recentmedia] failed:', (e && e.stack) || e)
    await race(m.reply('❌ Could not load the recent media right now. Please try again shortly.'), 30000, 'error reply').catch(() => {})
  }
}
handler.before = async () => { register() }
handler.help = ['recentmedia']
handler.tags = ['tools']
handler.command = /^recentmedia$/i
register()
if (G.__recentmediaInterval) clearInterval(G.__recentmediaInterval)
G.__recentmediaInterval = setInterval(register, 60000)
export default handler
