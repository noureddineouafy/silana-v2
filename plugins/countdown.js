// .عد_تنازلي / .countdown — live countdown card (2026-12-08).
// Same proven pattern as steps.js: plain text bubble via
// conn.sendMessage, morphed in place with stock Baileys MESSAGE_EDIT
// (sendMessage {text, edit: key}). Edit cadence keeps total edits
// <= 60: <=30s every 1s, <=2min every 5s, <=10min every 10s,
// longer every 60s. Edit failure -> final plain text at the end,
// result never lost.
const SEND_TIMEOUT_MS = 20000
const MIN_SEC = 5
const MAX_SEC = 3600
const COOLDOWN_MS = 10000
const inFlight = new Set()
const lastRun = new Map()

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
function withTimeout(p, ms, label) {
  return Promise.race([p, new Promise((_, rej) => {
    const t = setTimeout(() => rej(new Error((label || 'op') + ' timeout')), ms)
    if (t.unref) t.unref()
  })])
}

function toLatinDigits(s) {
  return String(s).replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
}

// Parse "<duration> [title]" -> { seconds, title } or null.
// Durations: 10 | 10s | 10ث | 10 ثواني | دقيقة | 5دقائق | 5 دقائق |
// 5m | ساعة | نص_ساعة | 1h. Range 5s..1h enforced by caller.
function parseCountdown(text) {
  const raw = toLatinDigits(String(text || '').trim())
  if (!raw) return null
  const words = {
    'دقيقة': 60, 'دقيقه': 60, 'دقيقتين': 120, 'ساعة': 3600, 'ساعه': 3600,
    'نص_ساعة': 1800, 'نصف_ساعة': 1800,
  }
  let m = raw.match(/^(\S+)(?:\s+([\s\S]+))?$/)
  if (!m) return null
  let token = m[1]
  let title = (m[2] || '').trim()
  if (words[token] != null) return { seconds: words[token], title }
  if ((token === 'نص' || token === 'نصف') && /^ساعة|^ساعه/.test(title)) {
    return { seconds: 1800, title: title.replace(/^ساع[ةه]\s*/, '').trim() }
  }
  // "5 دقائق <title>" / "10 ثواني <title>" two-token form
  let num = token.match(/^(\d+(?:\.\d+)?)$/)
  if (num && title) {
    const unit = title.match(/^(ثواني|ثانية|ثانيه|ث|دقائق|دقايق|دقيقة|دقيقه|د|ساعات|ساعة|ساعه)(?:\s+([\s\S]+))?$/)
    if (unit) {
      const mult = /^ث/.test(unit[1]) ? 1 : /^د/.test(unit[1]) ? 60 : 3600
      return { seconds: Math.round(parseFloat(num[1]) * mult), title: (unit[2] || '').trim() }
    }
  }
  m = token.match(/^(\d+(?:\.\d+)?)(s|sec|ث|ثانية|ثانيه|ثواني|m|min|د|دقيقة|دقيقه|دقائق|دقايق|h|hr|ساعة|ساعه|ساعات)?$/i)
  if (!m) return null
  const unit = (m[2] || 's').toLowerCase()
  const mult = /^(s|sec|ث)/.test(unit) ? 1 : /^(m|min|د)/.test(unit) ? 60 : 3600
  return { seconds: Math.round(parseFloat(m[1]) * mult), title }
}

function editIntervalSec(total) {
  if (total <= 30) return 1
  if (total <= 120) return 5
  if (total <= 600) return 10
  return 60
}

function formatRemaining(sec) {
  sec = Math.max(0, Math.ceil(sec))
  const h = Math.floor(sec / 3600)
  const min = Math.floor((sec % 3600) / 60)
  const s = sec % 60
  const pad = (n) => String(n).padStart(2, '0')
  return h > 0 ? h + ':' + pad(min) + ':' + pad(s) : min + ':' + pad(s)
}

function progressBar(elapsed, total) {
  const filled = Math.max(0, Math.min(10, Math.round((elapsed / total) * 10)))
  return '█'.repeat(filled) + '░'.repeat(10 - filled)
}

function countdownText(title, total, remaining) {
  const head = '⏳ *عد تنازلي*' + (title ? ' — ' + title : '')
  return head + '\n' + progressBar(total - remaining, total) + '\nباقي: *' + formatRemaining(remaining) + '*'
}
function finalText(title) {
  return '🎉 *سالا العد التنازلي!*' + (title ? '\n' + title : '') + '\n⏰ وصل الوقت!'
}

async function runCountdown(conn, chat, total, title, opts = {}) {
  const intervalMs = opts.intervalMs || editIntervalSec(total) * 1000
  const now = opts.now || Date.now
  const wait = opts.sleep || sleep
  // contextInfo non-card key makes _0card skip: clean morphing bubble.
  const sent = await withTimeout(
    conn.sendMessage(chat, {
      text: countdownText(title, total, total),
      contextInfo: { quotedMessage: undefined },
    }),
    SEND_TIMEOUT_MS, 'countdown initial send')
  const key = sent && sent.key
  if (!key || !key.id) throw new Error('initial send returned no key')
  console.log('[countdown] initial id', key.id, 'chat', chat, 'total', total)
  const endAt = now() + total * 1000
  let broken = false
  let edits = 0
  while (true) {
    const remainingMs = endAt - now()
    if (remainingMs <= 0) break
    await wait(Math.min(intervalMs, remainingMs))
    const remaining = Math.ceil((endAt - now()) / 1000)
    if (remaining <= 0) break
    if (broken) continue
    try {
      await withTimeout(
        conn.sendMessage(chat, { text: countdownText(title, total, remaining), edit: key }),
        SEND_TIMEOUT_MS, 'countdown edit send')
      edits++
    } catch (e) {
      broken = true
      console.log('[countdown] edit failed:', e && e.message)
    }
  }
  const fin = finalText(title)
  if (!broken) {
    try {
      await withTimeout(
        conn.sendMessage(chat, { text: fin, edit: key }),
        SEND_TIMEOUT_MS, 'countdown final edit')
      console.log('[countdown] finished target', key.id, 'edits', edits)
      return { key, broken: false, edits }
    } catch (e) {
      broken = true
      console.log('[countdown] final edit failed:', e && e.message)
    }
  }
  await withTimeout(conn.sendMessage(chat, { text: fin }), SEND_TIMEOUT_MS, 'countdown fallback send')
  return { key, broken: true, edits }
}

const USAGE = '⏳ *عد تنازلي حي*\n' +
  '• *.عد_تنازلي 10* — عد من 10 ثواني\n' +
  '• *.عد_تنازلي دقيقة بداية الماتش* — دقيقة مع عنوان\n' +
  '• *.عد_تنازلي 5دقائق* ولا *.عد_تنازلي ساعة*\n' +
  'المدة من 5 ثواني حتى ساعة. الرسالة كتتبدل وهي كتنقص 🎉'

let handler = async (m, { conn, text }) => {
  const parsed = parseCountdown(text)
  if (!parsed) return m.reply(USAGE)
  if (parsed.seconds < MIN_SEC || parsed.seconds > MAX_SEC) {
    return m.reply('❌ المدة خاصها تكون بين 5 ثواني وساعة وحدة.\n' + USAGE)
  }
  const title = parsed.title.slice(0, 120)
  if (inFlight.has(m.chat)) return m.reply('⏳ كاين عد تنازلي خدام دابا في هاد المحادثة، صبر حتى يسالي.')
  const last = lastRun.get(m.sender) || 0
  if (Date.now() - last < COOLDOWN_MS) return m.reply('⏳ بالاتي شوية (10 ثواني بين كل عد).')
  inFlight.add(m.chat)
  lastRun.set(m.sender, Date.now())
  try {
    await runCountdown(conn, m.chat, parsed.seconds, title)
  } catch (e) {
    console.log('[countdown] failed:', e && e.stack || e)
    return m.reply('❌ ما نجحش العد التنازلي. عاود المحاولة من بعد شوية.\n' + USAGE)
  } finally {
    inFlight.delete(m.chat)
  }
}
handler.help = ['عد_تنازلي', 'countdown']
handler.tags = ['airich', 'owner']
handler.owner = true
handler.command = /^(عد_تنازلي|countdown)$/i
export { parseCountdown, editIntervalSec, formatRemaining, progressBar, countdownText, finalText, runCountdown }
export default handler
