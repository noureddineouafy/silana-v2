// youtubemeta — YouTube video & playlist metadata without an API key.
// Port of a Next.js /api/music/meta route + its apiLogger wrapper, combined into one Silana plugin.
// Lookups are logged in an in-memory ring (last 300) with counters persisted in db settings.

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
const ID_RE = /^[\w-]{11}$/
const LIST_RE = /^[\w-]{10,64}$/
const TTL = 30 * 60 * 1000
const RING_MAX = 300
const SESSION_TTL = 10 * 60 * 1000
const SENSITIVE = /(pass(word)?|token|secret|authorization|cookie|api[-_]?key|csrf|session|credential|set-cookie)/i

const cache = new Map()
const sessions = new Map()

const thumb = (id) => 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg'
const txt = (o) => (o ? o.simpleText || (o.runs || []).map((r) => r.text).join('') : '') || ''

/* ---------------- fetch helpers ---------------- */
async function getText(url) {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), 8000)
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'id,en;q=0.8' }, signal: ctl.signal })
    if (!r.ok) throw new Error('HTTP ' + r.status)
    return await r.text()
  } finally { clearTimeout(t) }
}

/* Extract the JSON object after a `var ytInitialXxx =` marker, balancing braces. */
function extractJson(html, marker) {
  const i = html.indexOf(marker)
  if (i < 0) return null
  const start = html.indexOf('{', i)
  if (start < 0) return null
  let depth = 0, inStr = false, esc = false
  for (let k = start; k < html.length; k++) {
    const c = html[k]
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue }
    if (c === '"') inStr = true
    else if (c === '{') depth++
    else if (c === '}' && --depth === 0) { try { return JSON.parse(html.slice(start, k + 1)) } catch (e) { return null } }
  }
  return null
}

/* ---------------- metadata (the /api/music/meta port) ---------------- */
async function fetchVideo(id) {
  let title = '', author = '', description = ''
  try {
    const o = JSON.parse(await getText('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id)))
    title = o.title || ''; author = o.author_name || ''
  } catch (e) {}
  try {
    const html = await getText('https://www.youtube.com/watch?v=' + id + '&hl=id')
    const pr = extractJson(html, 'ytInitialPlayerResponse')
    const d = pr && pr.videoDetails
    if (d) { if (!title) title = d.title || ''; if (!author) author = d.author || ''; description = d.shortDescription || '' }
  } catch (e) {}
  if (!title && !author) throw new Error('Video not found')
  return { id: id, title: title, author: author, description: String(description).slice(0, 1200), thumb: thumb(id) }
}

async function fetchPlaylist(list) {
  const html = await getText('https://www.youtube.com/playlist?list=' + list + '&hl=id')
  const data = extractJson(html, 'ytInitialData')
  if (!data) throw new Error('Playlist not found')
  const meta = (data.metadata && data.metadata.playlistMetadataRenderer) || {}
  const title = meta.title || ''
  let owner = ''
  try {
    const sb = data.sidebar && data.sidebar.playlistSidebarRenderer
    const items0 = sb && sb.items
    const sec = items0 && items0[1] && items0[1].playlistSidebarSecondaryInfoRenderer
    const vo = sec && sec.videoOwner && sec.videoOwner.videoOwnerRenderer
    owner = txt(vo && vo.title)
  } catch (e) {}
  const items = []
  const walk = (n) => {
    if (!n || typeof n !== 'object' || items.length >= 100) return
    if (n.playlistVideoRenderer) {
      const v = n.playlistVideoRenderer
      if (v.videoId) items.push({ id: v.videoId, title: txt(v.title), author: txt(v.shortBylineText), duration: (v.lengthText && v.lengthText.simpleText) || '', thumb: thumb(v.videoId) })
      return
    }
    for (const k of Object.keys(n)) walk(n[k])
  }
  walk(data)
  if (!items.length) throw new Error('Playlist is empty or private')
  return { list: list, title: title, author: owner, description: String(meta.description || '').slice(0, 1200), items: items }
}

/* ---------------- logger (the apiLogger port) ---------------- */
const LOG = { ring: [], seq: 0, since: Date.now(), counters: { total: 0, errors: 0, sumMs: 0, s2: 0, s4: 0, s5: 0 }, loaded: false }

function loadCounters() {
  if (LOG.loaded) return
  LOG.loaded = true
  try {
    if (!global.db || !global.db.data) return
    if (!global.db.data.settings) global.db.data.settings = {}
    const s = global.db.data.settings.youtubemetaStats
    if (s && typeof s === 'object') for (const k of Object.keys(LOG.counters)) if (typeof s[k] === 'number') LOG.counters[k] = s[k]
  } catch (e) {}
}
function saveCounters() {
  try {
    if (!global.db || !global.db.data) return
    if (!global.db.data.settings) global.db.data.settings = {}
    const c = LOG.counters
    global.db.data.settings.youtubemetaStats = { total: c.total, errors: c.errors, sumMs: c.sumMs, s2: c.s2, s4: c.s4, s5: c.s5 }
  } catch (e) {}
}
function redactQuery(raw) {
  let s = String(raw || '')
  s = s.replace(/([?&][^=&#\s]*)=([^&#\s]*)/g, (m, k) => (SENSITIVE.test(k) ? k + '=[redacted]' : m))
  return s.length > 120 ? s.slice(0, 120) + '…' : s
}
function record(kind, query, status, ms, sender, detail) {
  loadCounters()
  LOG.seq += 1
  LOG.ring.push({ seq: LOG.seq, ts: Date.now(), kind: kind, query: redactQuery(query), status: status, ms: ms, sender: String(sender || '').split('@')[0], detail: String(detail || '').slice(0, 120) })
  if (LOG.ring.length > RING_MAX) LOG.ring.splice(0, LOG.ring.length - RING_MAX)
  const c = LOG.counters
  c.total += 1; c.sumMs += ms
  if (status >= 500) { c.s5 += 1; c.errors += 1 } else if (status >= 400) { c.s4 += 1; c.errors += 1 } else c.s2 += 1
  saveCounters()
}
/* withApiLog equivalent: run fn, log the outcome with its latency. */
async function logged(kind, query, sender, fn) {
  const t0 = Date.now()
  try {
    const out = await fn()
    record(kind, query, 200, Date.now() - t0, sender, out && out.title ? out.title : 'ok')
    return out
  } catch (e) {
    record(kind, query, 502, Date.now() - t0, sender, e && e.message ? e.message : 'error')
    throw e
  }
}

/* ---------------- input parsing ---------------- */
function parseTarget(text) {
  const vMatch = text.match(/[?&]v=([\w-]{11})/) || text.match(/youtu\.be\/([\w-]{11})/) || text.match(/\/(?:shorts|live|embed)\/([\w-]{11})/)
  if (vMatch) return { kind: 'video', id: vMatch[1] }
  const lMatch = text.match(/[?&]list=([\w-]{10,64})/)
  if (lMatch) return { kind: 'playlist', id: lMatch[1] }
  const bare = text.split(/\s+/)[0]
  if (ID_RE.test(bare)) return { kind: 'video', id: bare }
  if (LIST_RE.test(bare)) return { kind: 'playlist', id: bare }
  return null
}

function isOwnerUser(m, conn) {
  if (m.fromMe) return true
  try {
    const me = conn && conn.user && conn.user.id ? String(conn.user.id).split('@')[0].split(':')[0] : ''
    const sender = String(m.sender || '').split('@')[0].split(':')[0]
    if (me && sender === me) return true
    const owners = []
    if (Array.isArray(global.owner)) for (const o of global.owner) owners.push(String(Array.isArray(o) ? o[0] : o).replace(/[^0-9]/g, ''))
    return owners.indexOf(sender.replace(/[^0-9]/g, '')) >= 0
  } catch (e) { return false }
}

const fmtTime = (ts) => {
  try { return new Date(ts).toLocaleString('en-GB', { timeZone: 'Africa/Casablanca', hour12: false }) } catch (e) { return new Date(ts).toISOString() }
}

/* ---------------- serving ---------------- */
async function serveVideo(conn, m, d) {
  const caption = '🎵 *' + (d.title || d.id) + '*\n👤 ' + (d.author || '-') + (d.description ? '\n\n' + d.description : '') + '\n\n🔗 https://www.youtube.com/watch?v=' + d.id
  try { await conn.sendMessage(m.chat, { image: { url: d.thumb }, caption: caption }, { quoted: m }) }
  catch (e) { await m.reply(caption) }
}

async function servePlaylist(conn, m, d, usedPrefix, command) {
  sessions.set(m.sender, { items: d.items, ts: Date.now() })
  const head = '📋 *' + (d.title || 'Playlist') + '*\n👤 ' + (d.author || '-') + '\n🎵 ' + d.items.length + ' songs' + (d.description ? '\n\n' + d.description : '') + '\n\nReply with ' + usedPrefix + command + ' <number> to open a song.'
  try { await conn.sendMessage(m.chat, { image: { url: d.items[0].thumb }, caption: head }, { quoted: m }) }
  catch (e) { await m.reply(head) }
  const lines = d.items.map((v, i) => (i + 1) + '. ' + (v.title.length > 70 ? v.title.slice(0, 70) + '…' : v.title) + (v.duration ? ' (' + v.duration + ')' : ''))
  await m.reply(lines.join('\n'))
}

let handler = async (m, { conn, args, usedPrefix, command }) => {
  const text = (args || []).join(' ').trim()
  const usage = '🎵 *YouTube Meta*\n\nUsage: ' + usedPrefix + command + ' <video or playlist link / ID>\n• Video → title, channel, description, thumbnail\n• Playlist → song list, then ' + usedPrefix + command + ' <number> opens a song\n\nOwner: ' + usedPrefix + command + ' stats | logs | clear'
  if (!text) return m.reply(usage)
  const low = text.toLowerCase()

  if (low === 'stats' || low === 'logs' || low === 'clear') {
    if (!isOwnerUser(m, conn)) return m.reply('🔒 Owner only.')
    loadCounters()
    if (low === 'clear') {
      LOG.ring.length = 0
      LOG.counters = { total: 0, errors: 0, sumMs: 0, s2: 0, s4: 0, s5: 0 }
      LOG.since = Date.now()
      saveCounters()
      return m.reply('🧹 YouTube Meta log cleared.')
    }
    if (low === 'stats') {
      const c = LOG.counters
      const avg = c.total ? Math.round(c.sumMs / c.total) : 0
      return m.reply('📊 *YouTube Meta — API log*\n\nTotal lookups: ' + c.total + '\nErrors: ' + c.errors + '\nAverage time: ' + avg + ' ms\nOK (2xx): ' + c.s2 + ' · Bad input (4xx): ' + c.s4 + ' · Fetch failed (5xx): ' + c.s5 + '\nIn memory: last ' + LOG.ring.length + ' lookups\nSince: ' + fmtTime(LOG.since))
    }
    if (!LOG.ring.length) return m.reply('📭 No lookups logged yet.')
    const rows = LOG.ring.slice(-10).reverse().map((e) => '#' + e.seq + ' · ' + fmtTime(e.ts) + '\n' + (e.status < 300 ? '✅' : '❌') + ' ' + e.kind + ' ' + e.query + ' · ' + e.ms + ' ms · by ' + e.sender + (e.detail ? '\n' + e.detail : ''))
    return m.reply('🧾 *Last lookups*\n\n' + rows.join('\n\n'))
  }

  if (/^\d+$/.test(text)) {
    const sess = sessions.get(m.sender)
    if (sess && Date.now() - sess.ts < SESSION_TTL) {
      const n = parseInt(text, 10)
      if (n >= 1 && n <= sess.items.length) {
        const item = sess.items[n - 1]
        try {
          const d = await logged('video', item.id, m.sender, async () => {
            const key = 'v:' + item.id
            if (cache.has(key)) { const h = cache.get(key); if (Date.now() - h.t < TTL) return h.d }
            const fresh = await fetchVideo(item.id)
            if (cache.size > 300) cache.clear()
            cache.set(key, { t: Date.now(), d: fresh })
            return fresh
          })
          return serveVideo(conn, m, d)
        } catch (e) {
          return m.reply('❌ Failed to fetch that song.' + (isOwnerUser(m, conn) ? '\n🔧 ' + (e && e.message ? e.message : e) : ''))
        }
      }
    }
  }

  const target = parseTarget(text)
  if (!target) {
    record('invalid', text, 400, 0, m.sender, 'bad parameter')
    return m.reply('⚠️ Invalid link or ID.\n\n' + usage)
  }

  try {
    const d = await logged(target.kind, target.id, m.sender, async () => {
      const key = (target.kind === 'video' ? 'v:' : 'l:') + target.id
      if (cache.has(key)) { const h = cache.get(key); if (Date.now() - h.t < TTL) return h.d }
      const fresh = target.kind === 'video' ? await fetchVideo(target.id) : await fetchPlaylist(target.id)
      if (cache.size > 300) cache.clear()
      cache.set(key, { t: Date.now(), d: fresh })
      return fresh
    })
    if (target.kind === 'video') return serveVideo(conn, m, d)
    return servePlaylist(conn, m, d, usedPrefix, command)
  } catch (e) {
    return m.reply('❌ Failed to fetch metadata. The video/playlist may be private or unavailable.' + (isOwnerUser(m, conn) ? '\n🔧 ' + (e && e.message ? e.message : e) : ''))
  }
}

handler.help = ['youtubemeta']
handler.tags = ['internet']
handler.command = /^youtubemeta$/i

export default handler