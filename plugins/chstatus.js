// .chstatus — download a WhatsApp channel status by its link.
// Link shape: whatsapp.com/channel_status/<invite-code>/<server-id>
// Verified live 2026-12-27: resolve invite code to the newsletter JID,
// then iq get xmlns=newsletter to s.whatsapp.net with
// <statuses type=jid jid=... count=20> returns <status server_id=...>
// nodes whose plaintext child is a proto.Message (video/image/text).
// Read-only: never follows, reacts, or posts. English replies only.
import fs from 'fs'
import path from 'path'
import { proto } from 'baileys'
import { fetch as undiciFetch } from 'undici'
import { execFile } from 'child_process'

const MAX_BYTES = 64 * 1024 * 1024
const race = (p, ms, label) => Promise.race([
  Promise.resolve(p),
  new Promise((_, rej) => { const t = setTimeout(() => rej(new Error(label + ' timeout')), ms); if (t.unref) t.unref() }),
])
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const liveConn = (conn) => globalThis.conn || conn
const isConnClosed = (e) => /connection closed|connection lost|socket.*closed|not connected|428/i.test(String((e && e.message) || e))

function claimOnce(m, name) {
  try {
    const id = String((m.key && m.key.id) || '').replace(/[^A-Za-z0-9_-]/g, '')
    if (!id) return true
    const dir = (process.env.SILANA_CLAIMS_DIR || '/tmp/silana-claims') + '/' + name
    fs.mkdirSync(dir, { recursive: true })
    try { fs.mkdirSync(path.join(dir, id)); return true } catch (e) {
      try {
        const st = fs.statSync(path.join(dir, id))
        if (Date.now() - st.mtimeMs > 15 * 60 * 1000) { fs.rmdirSync(path.join(dir, id)); fs.mkdirSync(path.join(dir, id)); return true }
      } catch (e2) {}
      return false
    }
  } catch (e) { return true }
}

// Channel-link resolution inlined so this plugin is self-contained:
// Baileys newsletterMetadata can die in JSON.parse under an Android
// identity, so fall back to a manual MEX METADATA query.
const METADATA_QUERY_ID = '6563316087068696' // QueryIds.METADATA

async function metadataJidManual(conn, code) {
  const variables = {
    fetch_creation_time: true,
    fetch_full_image: true,
    fetch_viewer_metadata: true,
    input: { key: code, type: 'INVITE' },
  }
  const res = await race(conn.query({
    tag: 'iq',
    attrs: { id: conn.generateMessageTag(), type: 'get', to: 's.whatsapp.net', xmlns: 'w:mex' },
    content: [{
      tag: 'query',
      attrs: { query_id: METADATA_QUERY_ID },
      content: Buffer.from(JSON.stringify({ variables }), 'utf-8'),
    }],
  }), 45000, 'channel link resolve')
  const resultNode = (res?.content || []).find((n) => n && n.tag === 'result')
  if (!resultNode?.content) throw new Error('MEX metadata: empty result')
  const frame = Buffer.from(resultNode.content).toString('utf-8')
  const jidMatch = frame.match(/\d{10,25}@newsletter/)
  if (jidMatch) return jidMatch[0]
  const start = frame.indexOf('{')
  if (start >= 0) {
    try {
      const data = JSON.parse(frame.slice(start, frame.lastIndexOf('}') + 1))
      const r = data?.data?.xwa2_newsletter_metadata
      const id = r?.result?.id || r?.id
      if (id) return id
    } catch {}
  }
  throw new Error('Could not resolve the channel link.')
}

async function resolveChannelTarget(conn, raw) {
  const link = String(raw || '').match(/whatsapp\.com\/channel\/([A-Za-z0-9_-]+)/i)
  if (link) {
    try {
      const md = await race(conn.newsletterMetadata('invite', link[1]), 45000, 'channel link resolve')
      if (md?.id) return md.id
    } catch (e) {
      if (!/not valid JSON/i.test((e && e.message) || '')) throw e
    }
    return metadataJidManual(conn, link[1])
  }
  if (/^\d{10,25}@newsletter$/i.test(raw)) return raw
  if (/^\d{15,25}$/.test(raw)) return raw + '@newsletter'
  return null
}

function child(node, tag) {
  if (!node || !Array.isArray(node.content)) return null
  return node.content.find((c) => c && c.tag === tag) || null
}
function children(node, tag) {
  if (!node || !Array.isArray(node.content)) return []
  return node.content.filter((c) => c && c.tag === tag)
}

export function parseChannelStatusLink(text) {
  const s = String(text || '')
  const m = s.match(/whatsapp\.com\/channel_status\/([A-Za-z0-9_-]+)(?:\/(\d+))?/i)
  if (m) return { code: m[1], serverId: m[2] || '' }
  const ch = s.match(/whatsapp\.com\/channel\/([A-Za-z0-9_-]+)/i)
  const id = s.match(/(?:^|\s)(\d{1,12})(?:\s|$)/)
  if (ch) return { code: ch[1], serverId: id ? id[1] : '' }
  const jid = s.match(/(\d{10,25}@newsletter)/i)
  if (jid) return { jid: jid[1], serverId: id ? id[1] : '' }
  return null
}

export async function fetchChannelStatuses(conn, channelJid, count = 20) {
  const result = await race(conn.query({
    tag: 'iq',
    attrs: { id: conn.generateMessageTag(), type: 'get', xmlns: 'newsletter', to: 's.whatsapp.net' },
    content: [{ tag: 'statuses', attrs: { type: 'jid', jid: channelJid, count: String(count) } }],
  }), 30000, 'channel statuses query')
  const statusesNode = child(result, 'statuses')
  if (!statusesNode) return []
  return children(statusesNode, 'status').map((st) => {
    const plain = child(st, 'plaintext')
    return {
      serverId: st.attrs?.server_id || '',
      id: st.attrs?.id || '',
      type: st.attrs?.type || '',
      timestamp: parseInt(st.attrs?.t || '0', 10) || 0,
      mediaType: plain?.attrs?.mediatype || '',
      plaintext: Buffer.isBuffer(plain?.content) ? plain.content : null,
    }
  })
}

async function curlDownload(url) {
  return race(new Promise((resolve, reject) => {
    execFile('curl', ['-sS', '-L', '--max-time', '90', '-o', '-', url],
      { maxBuffer: MAX_BYTES + 1024 * 1024, encoding: 'buffer' },
      (err, stdout) => err ? reject(err) : resolve(stdout))
  }), 100000, 'curl download')
}

async function downloadMedia(conn, inner, type) {
  const hasKey = inner.mediaKey && (inner.mediaKey.length || inner.mediaKey.data?.length)
  // Newsletter status media is raw (no mediaKey): curl the URL directly,
  // proven route on this host where Node fetch gets cut by the proxy.
  if (!hasKey) {
    // Verified 2026-12-27: inner.url host a.whatsapp.net gives empty
    // reply; mmg.whatsapp.net + directPath serves the raw file.
    const rawUrls = [
      inner.directPath ? 'https://mmg.whatsapp.net' + inner.directPath : '',
      inner.url || '',
    ].filter(Boolean)
    for (const rawUrl of rawUrls) {
      try {
        const b = await curlDownload(rawUrl)
        if (b && b.length) return Buffer.from(b)
      } catch (e) { console.log('[chstatus] curl download failed:', e && e.message) }
    }
  }
  // Central route for encrypted media (curl .enc + local decrypt).
  if (hasKey && conn && typeof conn.downloadM === 'function' && (inner.url || inner.directPath)) {
    try {
      const b = await race(conn.downloadM(inner, type), 90000, 'central download')
      if (b && b.length) return Buffer.from(b)
    } catch (e) { console.log('[chstatus] central download failed:', e && e.message) }
  }
  // Fallback: direct undici fetch (newsletter media is raw/unencrypted).
  const url = inner.url || (inner.directPath ? 'https://mmg.whatsapp.net' + inner.directPath : '')
  if (!url) throw new Error('status media has no download URL')
  const ctrl = new AbortController()
  const to = setTimeout(() => ctrl.abort(), 90000)
  try {
    const res = await undiciFetch(url, { signal: ctrl.signal })
    if (!res.ok) throw new Error('media fetch HTTP ' + res.status)
    const buf = Buffer.from(await res.arrayBuffer())
    if (!buf.length) throw new Error('empty media body')
    return buf
  } finally { clearTimeout(to) }
}

async function sendWithRetry(conn, chat, content, quoted) {
  let lastErr = null
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      return await race(liveConn(conn).sendMessage(chat, content, quoted?.message ? { quoted } : {}), 60000, 'chstatus send')
    } catch (e) {
      lastErr = e
      if (!isConnClosed(e) || attempt === 4) throw e
      await sleep(10000)
    }
  }
  throw lastErr
}

const USAGE = '📥 *Channel Status Downloader*\n' +
  'Send *.chstatus <channel status link>* and I will download it here.\n' +
  'Example: *.chstatus https://whatsapp.com/channel_status/0029VbXXXX/104*\n' +
  'Without a status id, the latest status is downloaded.'

let handler = async (m, { conn, text }) => {
  if (!claimOnce(m, 'chstatus')) return
  const parsed = parseChannelStatusLink(text)
  if (!parsed) return m.reply(USAGE)
  await m.reply('📥 Fetching the channel status...')
  try {
    const channelJid = parsed.jid || await race(
      resolveChannelTarget(conn, 'https://whatsapp.com/channel/' + parsed.code),
      45000, 'channel link resolve')
    if (!channelJid) throw new Error('could not resolve the channel link')
    const statuses = await fetchChannelStatuses(conn, channelJid, 20)
    if (!statuses.length) {
      return m.reply('❌ No active statuses found on this channel — it may have expired (statuses last 24 hours).')
    }
    const st = parsed.serverId
      ? statuses.find((s) => s.serverId === parsed.serverId)
      : statuses.reduce((a, b) => (b.timestamp > a.timestamp ? b : a))
    if (!st) {
      return m.reply('❌ Status #' + parsed.serverId + ' was not found — it may have expired (statuses last 24 hours) or the link is wrong.')
    }
    if (!st.plaintext) throw new Error('status has no readable content')
    const msg = proto.Message.decode(st.plaintext)
    const caption = '📥 Channel status #' + st.serverId
    const media = msg.videoMessage ? ['video', msg.videoMessage]
      : msg.imageMessage ? ['image', msg.imageMessage]
      : msg.audioMessage ? ['audio', msg.audioMessage]
      : null
    if (media) {
      const [type, inner] = media
      const declared = Number(inner.fileLength?.low ?? inner.fileLength ?? 0)
      if (declared > MAX_BYTES) return m.reply('❌ The status media is too large — limit 64MB.')
      const buf = await downloadMedia(liveConn(conn), inner, type)
      if (buf.length > MAX_BYTES) return m.reply('❌ The status media is too large — limit 64MB.')
      const cap = inner.caption ? caption + '\n' + inner.caption : caption
      const content = type === 'audio'
        ? { audio: buf, mimetype: inner.mimetype || 'audio/ogg; codecs=opus', ptt: !!inner.ptt }
        : { [type]: buf, caption: cap, mimetype: inner.mimetype || undefined }
      await sendWithRetry(conn, m.chat, content, m)
      console.log('[chstatus] sent', type, 'status #' + st.serverId, buf.length, 'bytes to', m.chat)
      return
    }
    const body = msg.conversation || msg.extendedTextMessage?.text || ''
    if (body) {
      await sendWithRetry(conn, m.chat, { text: caption + '\n\n' + body }, m)
      console.log('[chstatus] sent text status #' + st.serverId, 'to', m.chat)
      return
    }
    return m.reply('❌ This status type is not supported for download yet.')
  } catch (e) {
    console.log('[chstatus] failed:', e && e.stack || e)
    await m.reply('❌ Could not download the channel status (' + ((e && e.message) || 'error') + ') — check the link and try again.')
  }
}

handler.help = ['chstatus']
handler.tags = ['downloader', 'channel']
handler.command = /^chstatus$/i

export default handler
