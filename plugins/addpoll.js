// .خيار_استطلاع / .addpoll — poll members can add options to
// (2026-12-09). WhatsApp beta adds allowAddOption to
// PollCreationMessage (forks: endTime/hideParticipantName/
// allowAddOption appended after correctAnswer=8, i.e. fields
// 9/10/11); rc14 proto lacks them and its encoder silently drops
// unknown fields (verified locally). Loophole: temporarily wrap
// proto.Message.PollCreationMessage.encode during our relay so
// field 11 (allowAddOption=true) is appended to the wire bytes,
// then restore. Rendering of the add-option UI depends on the
// viewer's WhatsApp version — ack is not rendering proof.
import crypto from 'crypto'
import { generateMessageIDV2, proto } from 'baileys'

const race = (p, ms, label) => Promise.race([
  p, new Promise((_, rej) => setTimeout(() => rej(new Error(label + ' timeout')), ms)),
])

export function parseAddPollArgs(text) {
  const parts = String(text || '').split('|').map((s) => s.trim()).filter(Boolean)
  if (parts.length < 3) return null
  const [question, ...options] = parts
  if (question.length > 300 || options.length > 12) return null
  if (options.some((o) => o.length > 100)) return null
  return { question, options }
}

// Append allowAddOption (field 11, varint bool) while encoding.
export async function relayAddOptionPoll(conn, chat, { question, options }) {
  const secret = crypto.randomBytes(32)
  const me = conn.authState?.creds?.me || conn.user || {}
  const pollId = generateMessageIDV2(me.id)
  const target = proto.Message.PollCreationMessage
  const origEncode = target.encode
  target.encode = function (message, writer) {
    const w = origEncode.call(this, message, writer)
    if (message && message.__allowAddOption) w.uint32(88).bool(true) // field 11
    return w
  }
  try {
    await race(conn.relayMessage(chat, {
      pollCreationMessageV3: {
        name: question,
        options: options.map((optionName) => ({ optionName })),
        selectableOptionsCount: 1,
        pollContentType: 1, // TEXT
        pollType: 0,
        __allowAddOption: true,
      },
      messageContextInfo: { messageSecret: secret },
    }, {
      messageId: pollId,
      additionalNodes: [{ tag: 'meta', attrs: { polltype: 'creation' } }],
    }), 45000, 'addpoll relay')
  } finally {
    target.encode = origEncode
  }
  console.log('[addpoll] sent add-option poll', pollId, 'to', chat)
  return pollId
}

const USAGE = '🗳️ *استطلاع بخيارات مفتوحة*\n' +
  '◦ *.خيار_استطلاع <السؤال> | <اختيار1> | <اختيار2>*\n' +
  'مثال: *.خيار_استطلاع شنو نلعبو؟ | كرة | شطرنج*\n' +
  'الأعضاء يقدرو يزيدو اختيارات ديالهم إلا بان ليهم زر الإضافة في واتساب ديالهم.'

let handler = async (m, { conn, text }) => {
  const raw = String(text || '').trim()
  if (!raw || /^(help|مساعدة)$/i.test(raw)) return m.reply(USAGE)
  const parsed = parseAddPollArgs(raw)
  if (!parsed) return m.reply('⚠️ خاص السؤال و على الأقل جوج اختيارات مفصولين بـ |\n' + USAGE)
  await m.react('🗳️').catch(() => {})
  try {
    await relayAddOptionPoll(conn, m.chat, parsed)
    return m.reply('✅ تصيفط الاستطلاع المفتوح! اللي بان ليه زر «إضافة اختيار» يقدر يزيد اختيار ديالو 🗳️')
  } catch (e) {
    console.log('[addpoll] failed:', e && e.message)
    return m.reply('❌ ما قدرتش نصيفط الاستطلاع (' + ((e && e.message) || 'خطأ') + ') — عاود جرّب من بعد شوية.')
  }
}

handler.help = ['خيار_استطلاع', 'addpoll']
handler.tags = ['airich']
handler.command = /^(addpoll|خيار_استطلاع)$/i
export default handler
