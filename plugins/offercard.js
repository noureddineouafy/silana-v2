// .offercard — native WhatsApp limited-time offer card.
// Baileys 7.3+ nativeFlow.limitedTimeOffer: an offer
// card at the top of an interactive message; tapping it copies the
// code (or opens the link), with a live countdown to expiration.
//   .offercard <code> [minutes] [title...]
//   .offercard link <url> [minutes] [title...]
// Defaults: 60 minutes, title "🎁 Special Offer". Cap 7 days.
// Cross-bot claim, English replies, plain-text fallback carrying the
// code/link if the interactive send fails. Server acceptance is not
// rendering: the phone verdict is the user's.
import fs from 'fs'
import path from 'path'

const DEFAULT_MINUTES = 60
const MAX_MINUTES = 7 * 24 * 60
const MAX_CODE = 64
const MAX_TITLE = 60

const race = (p, ms, label) => Promise.race([
  Promise.resolve(p),
  new Promise((_, rej) => { const t = setTimeout(() => rej(new Error(label + ' timeout')), ms); if (t.unref) t.unref() }),
])

function claimOnce(m, name) {
  try {
    const id = String((m.key && m.key.id) || '').replace(/[^A-Za-z0-9_-]/g, '')
    if (!id) return true
    const dir = path.join(process.env.TMPDIR || '/tmp', 'wa-bot-claims', name)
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

const USAGE = '🎁 *Offer card*\n\n' +
  '• *.offercard <code> [minutes] [title]* — tap the card to copy the code\n' +
  '• *.offercard link <url> [minutes] [title]* — tap the card to open the link\n\n' +
  'Example: *.offercard SILANA2027 60 New Year offer*\n' +
  'Minutes default to 60, maximum ' + MAX_MINUTES + ' (7 days).'

let handler = async (m, { conn, text, usedPrefix }) => {
  if (!claimOnce(m, 'offercard')) return
  const reply = (t) => race(m.reply(t), 30000, 'reply').catch(() => {})
  const tokens = String(text || '').trim().split(/\s+/).filter(Boolean)
  if (!tokens.length) return reply(USAGE)

  let mode = 'code'
  if (/^link$/i.test(tokens[0])) { mode = 'link'; tokens.shift() }
  const target = tokens.shift() || ''
  if (!target) return reply(USAGE)
  if (mode === 'code' && target.length > MAX_CODE) {
    return reply('❌ The code is too long (' + target.length + ' characters) — the maximum is ' + MAX_CODE + '.')
  }
  if (mode === 'link' && !/^https?:\/\/\S+$/i.test(target)) {
    return reply('❌ That does not look like a link. Use *.offercard link https://example.com [minutes] [title]*')
  }

  let minutes = DEFAULT_MINUTES
  if (tokens.length && /^\d+$/.test(tokens[0])) {
    minutes = Number(tokens.shift())
    if (minutes < 1 || minutes > MAX_MINUTES) {
      return reply('❌ Minutes must be between 1 and ' + MAX_MINUTES + ' (7 days).')
    }
  }
  const title = (tokens.join(' ').trim() || '🎁 Special Offer').slice(0, MAX_TITLE)
  const expirationTime = Date.now() + minutes * 60 * 1000
  const expiryText = minutes >= 1440
    ? Math.round(minutes / 144) / 10 + ' day(s)'
    : minutes >= 60
      ? Math.round(minutes / 6) / 10 + ' hour(s)'
      : minutes + ' minute(s)'

  const content = {
    interactive: {
      header: { title },
      body: mode === 'code'
        ? '🎁 *' + title + '*\nTap the offer card to copy the code. It expires in ' + expiryText + '.'
        : '🎁 *' + title + '*\nTap the offer card to open the link. It expires in ' + expiryText + '.',
      footer: 'SILANA BOT ✦',
      nativeFlow: {
        buttons: [mode === 'code'
          ? { type: 'cta_copy', text: '📋 Copy code', code: target }
          : { type: 'cta_url', text: '🔗 Open link', url: target }],
        limitedTimeOffer: {
          text: title,
          ...(mode === 'code' ? { copyCode: target } : { url: target }),
          expirationTime,
        },
      },
    },
  }

  const fallback = mode === 'code'
    ? '🎁 *' + title + '*\n\nCode: *' + target + '*\nExpires in ' + expiryText + '.'
    : '🎁 *' + title + '*\n\n' + target + '\nExpires in ' + expiryText + '.'

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const live = global.conn || conn
      const sent = await race(
        live.sendMessage(m.chat, content, m.message ? { quoted: m } : {}),
        30000, 'offercard send')
      console.log('[offercard] sent to', m.chat, 'mode', mode, 'minutes', minutes,
        'msg', sent && sent.key && sent.key.id)
      return
    } catch (e) {
      const msg = String((e && e.message) || e)
      console.log('[offercard] send failed attempt', attempt + 1, ':', msg.slice(0, 200))
      if (attempt === 0 && /connection closed/i.test(msg)) {
        await new Promise((r) => setTimeout(r, 2000))
        continue
      }
      break
    }
  }
  // Interactive card failed: the code/link still reaches the chat.
  try {
    const sent = await race(m.reply(fallback), 30000, 'offercard fallback')
    console.log('[offercard] text fallback sent to', m.chat, 'msg', sent && sent.key && sent.key.id)
  } catch (e) {
    console.log('[offercard] fallback failed:', String((e && e.message) || e).slice(0, 200))
  }
}

handler.help = ['offercard']
handler.tags = ['tools']
handler.command = /^offercard$/i

export default handler
