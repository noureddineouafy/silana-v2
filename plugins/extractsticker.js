// .extractsticker — extract the hidden audio from an audio sticker
// (2026-12-30, user order). Reply to an audio sticker with the
// command and the bot sends the hidden audio back as a voice note
// (opus/ogg) or an audio file.
//
// How it works: an audio sticker is Message field 134
// (audioStickerMessage) wrapping a stickerMessage whose field 26
// holds a nested AudioMessage — Baileys 7.3.1's proto knows both
// fields, so the decoded quoted message carries the audio's media
// info. Sources tried, in order: the stored original message (rvo
// store, when this bot saw the sticker arrive), the quotedMessage
// embedded in the command's contextInfo, and the parsed m.quoted.
// Download rides the central conn.downloadM curl-first route.
// Cross-bot claim, English replies, explicit timeouts/errors.
import fs from 'fs'
import path from 'path'

const MAX_AUDIO_BYTES = 32 * 1024 * 1024

const race = (p, ms, label) => Promise.race([
  Promise.resolve(p),
  new Promise((_, rej) => { const t = setTimeout(() => rej(new Error(label + ' timeout')), ms); if (t.unref) t.unref() }),
])
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function claimOnce(m, name) {
  try {
    const id = String((m.key && m.key.id) || '').replace(/[^A-Za-z0-9_-]/g, '')
    if (!id) return true
    const dir = path.join(process.env.SILANA_CLAIMS_DIR || '/tmp/silana-claims', name)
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

// Find the nested audio inside any message shape that can carry an
// audio sticker. Returns { audio, isSticker } — audio is the nested
// AudioMessage object or null; isSticker says a sticker was found at
// all (so the error can distinguish "not a sticker" from "sticker
// without sound").
function findStickerAudio(msg, depth = 0) {
  if (!msg || typeof msg !== 'object' || depth > 6) return { audio: null, isSticker: false }
  if (msg.audioStickerMessage && msg.audioStickerMessage.message) {
    return findStickerAudio(msg.audioStickerMessage.message, depth + 1)
  }
  for (const wrap of ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2',
    'viewOnceMessageV2Extension', 'documentWithCaptionMessage']) {
    if (msg[wrap] && msg[wrap].message) return findStickerAudio(msg[wrap].message, depth + 1)
  }
  const sticker = msg.stickerMessage
  if (sticker && typeof sticker === 'object') {
    const audio = sticker.audioMessage && typeof sticker.audioMessage === 'object'
      ? sticker.audioMessage : null
    return { audio, isSticker: true }
  }
  return { audio: null, isSticker: false }
}

function usableAudio(audio) {
  return !!(audio && (audio.url || audio.directPath) && audio.mediaKey)
}

let handler = async (m, { conn }) => {
  const reply = (t) => race(m.reply(t), 30000, 'reply').catch(() => {})
  const ci = (m.msg && m.msg.contextInfo) || {}
  const quotedId = ci.stanzaId || (m.quoted && m.quoted.id) || null

  // Snapshot every source before claiming: the bot holding a usable
  // copy claims at once; a bot without one waits a grace period in
  // groups so the holder wins (rvo pattern), then claims only to
  // send the single guidance/error reply.
  const sources = []
  try {
    const stored = quotedId && globalThis.__vvStore ? globalThis.__vvStore.get(quotedId) : null
    if (stored && stored.message) sources.push(['stored', stored.message])
  } catch (e) {}
  if (ci.quotedMessage) sources.push(['quotedMessage', ci.quotedMessage])
  if (m.quoted) {
    const q = m.quoted
    sources.push(['m.quoted', { [q.mtype || 'stickerMessage']: q }])
    if (q.msg) sources.push(['m.quoted.msg', q.msg])
  }

  let found = { audio: null, isSticker: false }
  let foundSource = 'none'
  for (const [label, src] of sources) {
    const r = findStickerAudio(src)
    if (r.isSticker) found.isSticker = true
    if (usableAudio(r.audio)) { found.audio = r.audio; foundSource = label; break }
    if (r.audio && !found.audio) { found.audio = r.audio; foundSource = label + ' (unusable)' }
  }
  console.log('[extractsticker] quoted', quotedId, 'isSticker', found.isSticker,
    'audio', usableAudio(found.audio) ? 'usable' : (found.audio ? 'present-unusable' : 'absent'),
    'source', foundSource)

  if (!usableAudio(found.audio) && m.isGroup) await sleep(2500)
  if (!claimOnce(m, 'extractsticker')) return

  if (!m.quoted && !ci.quotedMessage) {
    return reply('🔊 *Extract sticker audio*\n\nReply to an *audio sticker* with *.extractsticker* and I will send its hidden sound back as a voice note.')
  }
  if (!found.isSticker) {
    return reply('❌ That is not a sticker. Reply to an *audio sticker* with *.extractsticker*.')
  }
  if (!found.audio) {
    return reply('❌ This sticker has no sound inside it. Reply to an *audio sticker* (one that plays a sound when tapped) with *.extractsticker*.')
  }
  if (!usableAudio(found.audio)) {
    return reply('❌ The sound inside this sticker is no longer reachable — it may have expired on WhatsApp\'s servers. Send the audio sticker again and retry right away.')
  }

  const declared = Number((found.audio.fileLength && found.audio.fileLength.low) ?? found.audio.fileLength) || 0
  if (declared > MAX_AUDIO_BYTES) {
    return reply('❌ The sound inside this sticker is too large to extract (limit 32MB).')
  }

  let buf = null
  try {
    buf = await race(conn.downloadM(found.audio, 'audio'), 90000, 'sticker audio download')
  } catch (e) {
    console.log('[extractsticker] download failed:', String((e && e.message) || e).slice(0, 200))
  }
  if (!buf || !buf.length) {
    return reply('❌ Could not download the sound inside this sticker — it may have expired on WhatsApp\'s servers. Send the audio sticker again and retry right away.')
  }
  if (buf.length > MAX_AUDIO_BYTES) {
    return reply('❌ The sound inside this sticker is too large to extract (limit 32MB).')
  }

  const mime = String(found.audio.mimetype || '')
  const isOpus = buf.subarray(0, 4).toString('ascii') === 'OggS' || /opus|ogg/i.test(mime)
  const content = isOpus
    ? { audio: buf, mimetype: 'audio/ogg; codecs=opus', ptt: true }
    : { audio: buf, mimetype: mime || 'audio/mpeg', ptt: false }

  let lastErr = null
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const live = global.conn || conn
      const sent = await race(
        live.sendMessage(m.chat, content, m.message ? { quoted: m } : {}),
        60000, 'extractsticker send')
      console.log('[extractsticker] sent', isOpus ? 'voice note' : 'audio file',
        buf.length, 'bytes to', m.chat, 'msg', sent && sent.key && sent.key.id)
      return
    } catch (e) {
      lastErr = e
      const msg = String((e && e.message) || e)
      console.log('[extractsticker] send failed attempt', attempt, ':', msg.slice(0, 200))
      if (!/connection closed|connection lost|socket.*closed|not connected/i.test(msg)) break
      if (attempt < 4) await sleep(10000)
    }
  }
  return reply('❌ Extracted the sound but could not send it: ' +
    String((lastErr && lastErr.message) || lastErr || 'unknown error').slice(0, 160))
}

handler.help = ['extractsticker']
handler.tags = ['tools']
handler.command = ['extractsticker']

export default handler
