// .استطلاع_سري / .secretpoll + .استطلاع_مؤقت / .timedpoll
// (2026-12-09). Sibling fields of addpoll's allowAddOption (11):
// forks/WA beta append endTime=9 (int64, unix SECONDS — fork docs
// use Date.now()/1000) and hideParticipantName=10 (bool) after
// correctAnswer=8 in PollCreationMessage. rc14 proto lacks 9/10/11
// and drops unknown fields, so wrap the encoder during relay and
// append the wire fields, then restore (addpoll pattern).
// secretpoll = hidden voter names (+ optional duration);
// timedpoll = duration required, names visible unless سري given.
// Rendering depends on viewer's WhatsApp version — ack != proof.
import crypto from 'crypto'
import { generateMessageIDV2, proto } from 'baileys'

const race = (p, ms, label) => Promise.race([
  p, new Promise((_, rej) => setTimeout(() => rej(new Error(label + ' timeout')), ms)),
])

const DUR = /^(\d{1,4})\s*(m|min|دقيقة|دقائق|h|ساعة|ساعات|d|يوم|أيام)$/i
export function parseSecretPollArgs(text, { timed = false } = {}) {
  let raw = String(text || '').trim()
  let hide = !timed
  let minutes = timed ? null : 24 * 60
  // leading flags: duration and/or سري/مخفي/secret, any order, max 2
  for (let i = 0; i < 2; i++) {
    const m = raw.match(/^(\S+)\s+([\s\S]+)$/)
    if (!m) break
    const tok = m[1]
    const d = tok.match(DUR)
    if (d) {
      const n = parseInt(d[1], 10)
      const unit = d[2].toLowerCase()
      minutes = /^(m|min|دقيقة|دقائق)$/.test(unit) ? n
        : /^(h|ساعة|ساعات)$/.test(unit) ? n * 60 : n * 24 * 60
      raw = m[2].trim(); continue
    }
    if (/^(سري|مخفي|secret|hidden)$/i.test(tok)) { hide = true; raw = m[2].trim(); continue }
    break
  }
  if (minutes != null && (minutes < 1 || minutes > 30 * 24 * 60)) return null
  const parts = raw.split('|').map((s) => s.trim()).filter(Boolean)
  if (parts.length < 3 || parts.length > 13) return null
  const [question, ...options] = parts
  if (question.length > 300 || options.some((o) => o.length > 100)) return null
  if (new Set(options).size !== options.length) return null
  return { question, options, hide, minutes }
}

export async function relaySecretPoll(conn, chat, { question, options, hide, minutes }) {
  const secret = crypto.randomBytes(32)
  const me = conn.authState?.creds?.me || conn.user || {}
  const pollId = generateMessageIDV2(me.id)
  const endTime = minutes ? Math.floor(Date.now() / 1000) + minutes * 60 : null
  const target = proto.Message.PollCreationMessage
  const origEncode = target.encode
  target.encode = function (message, writer) {
    const w = origEncode.call(this, message, writer)
    if (message && message.__secretPoll) {
      if (endTime) w.uint32(72).int64(endTime) // field 9 endTime
      if (hide) w.uint32(80).bool(true) // field 10 hideParticipantName
    }
    return w
  }
  try {
    await race(conn.relayMessage(chat, {
      pollCreationMessageV3: {
        name: question,
        options: options.map((optionName) => ({ optionName })),
        selectableOptionsCount: 1,
        pollContentType: 1,
        pollType: 0,
        __secretPoll: true,
      },
      messageContextInfo: { messageSecret: secret },
    }, {
      messageId: pollId,
      additionalNodes: [{ tag: 'meta', attrs: { polltype: 'creation' } }],
    }), 45000, 'secretpoll relay')
  } finally {
    target.encode = origEncode
  }
  console.log('[secretpoll] sent', pollId, 'to', chat, 'hide=', hide, 'minutes=', minutes)
  return pollId
}

const USAGE = '🗳️ *استطلاع سري / مؤقت*\n' +
  '◦ *.استطلاع_سري <السؤال> | <اختيار1> | <اختيار2>* — أسماء المصوتين مخفية، يسالي بعد 24 ساعة\n' +
  '◦ *.استطلاع_سري 2h <السؤال> | ...* — مدة من اختيارك (30m / 2h / 3d)\n' +
  '◦ *.استطلاع_مؤقت 30m <السؤال> | ...* — مؤقت والأسماء باينة (زيد «سري» باش تخفيها)\n' +
  'English: *.secretpoll* / *.timedpoll*\n' +
  '⚠️ الإخفاء والمدة كيبانو غير في نسخ واتساب اللي كتدعمهم.'

const cooldowns = new Map() // sender -> last run (member-facing: anti-spam)
let inFlight = false
let handler = async (m, { conn, text, command }) => {
  const timed = /timedpoll|استطلاع_مؤقت/i.test(String(command || ''))
  const raw = String(text || '').trim()
  if (!raw || /^(help|مساعدة)$/i.test(raw)) return m.reply(USAGE)
  const parsed = parseSecretPollArgs(raw, { timed })
  if (!parsed || (timed && !parsed.minutes)) {
    return m.reply('⚠️ خاص السؤال و على الأقل جوج اختيارات مختلفين مفصولين بـ |' +
      (timed ? ' والمدة في الأول (مثال 30m)' : '') + '\n' + USAGE)
  }
  const now = Date.now()
  if (inFlight) return m.reply('⏳ صبر شوية، كاين استطلاع كيتصيفط دابا.')
  if (now - (cooldowns.get(m.sender) || 0) < 10000) {
    return m.reply('⏳ صبر 10 ثواني بين كل استطلاع و استطلاع.')
  }
  cooldowns.set(m.sender, now)
  if (cooldowns.size > 500) cooldowns.clear()
  inFlight = true
  await m.react('🗳️').catch(() => {})
  try {
    await relaySecretPoll(conn, m.chat, parsed)
    const dur = parsed.minutes
      ? (parsed.minutes >= 1440 ? Math.round(parsed.minutes / 1440) + ' يوم'
        : parsed.minutes >= 60 ? Math.round(parsed.minutes / 60) + ' ساعة'
        : parsed.minutes + ' دقيقة')
      : null
    return m.reply('✅ تصيفط الاستطلاع!' +
      (parsed.hide ? ' 🙈 أسماء المصوتين مخفية.' : '') +
      (dur ? ' ⏳ كيسالي بعد ' + dur + '.' : '') +
      '\n(إلا ما بانش ليك الإخفاء/المدة، نسخة الواتساب ديالك ما كتدعمهمش بعد.)')
  } catch (e) {
    console.log('[secretpoll] failed:', e && e.message)
    return m.reply('❌ ما قدرتش نصيفط الاستطلاع (' + ((e && e.message) || 'خطأ') + ') — عاود جرّب من بعد شوية.' +
      '\n🗳️ ' + parsed.question + '\n' + parsed.options.map((o, i) => (i + 1) + '. ' + o).join('\n'))
  } finally {
    inFlight = false
  }
}

handler.help = ['استطلاع_سري', 'secretpoll', 'استطلاع_مؤقت', 'timedpoll']
handler.tags = ['airich']
handler.command = /^(secretpoll|timedpoll|استطلاع_سري|استطلاع_مؤقت)$/i
export default handler
