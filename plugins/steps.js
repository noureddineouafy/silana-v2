// .خطوات / .steps — Meta AI-style step progress, morphing checklist.
// v1 (2026-12-08) rode the AIRich richResponseMessage envelope +
// BotProgressIndicatorMetadata; owner's phone rendered it as
// "You received a message but your version of WhatsApp doesn't
// support it" in LID DM. v2: plain text bubble via conn.sendMessage,
// morphed in place every ~2s with stock Baileys MESSAGE_EDIT
// (sendMessage {text, edit: key} -> protocolMessage type 14):
// كنفكر 🤔 ← كنبحث 🔍 ← كنصايب ✨ ← ساليت ✅.
// BotProgressIndicatorMetadata dropped: whether it can ride a plain
// extendedTextMessage without breaking rendering is unverified, and
// the visible morphing checklist is the feature. Edit failure ->
// final plain text sent separately, result never lost.
const STEP_MS = 2000
const SEND_TIMEOUT_MS = 20000
const inFlight = new Set()
const lastRun = new Map()
const COOLDOWN_MS = 15000

function stepsFor(topic) {
  const t = topic ? ' «' + topic + '»' : ''
  return [
    { title: 'كنفكر 🤔', body: 'كنحلل الطلب' + t },
    { title: 'كنبحث 🔍', body: 'كنقلب على المعلومات' + t },
    { title: 'كنصايب ✨', body: 'كنركّب الجواب' + t },
    { title: 'ساليت ✅', body: 'الجواب واجد' + t },
  ]
}

function checklistText(topic, steps, activeIdx, done) {
  const lines = steps.map((s, i) => {
    const mark = done || i < activeIdx ? '✅' : i === activeIdx ? '⏳' : '⬜'
    return mark + ' ' + s.title + (i === activeIdx && !done ? ' — ' + s.body : '')
  })
  const head = done
    ? '✅ ساليت' + (topic ? ' — ' + topic : '') + '\nهادي كانت الخطوات: نفس الرسالة تبدلات وهي خدامة، بحال ملي كيجاوب Meta AI 🎉'
    : '✦ SILANA AI — خدامة دابا' + (topic ? ' على: ' + topic : '') + '...'
  return head + '\n' + lines.join('\n')
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
function withTimeout(p, ms, label) {
  return Promise.race([p, new Promise((_, rej) => {
    const t = setTimeout(() => rej(new Error((label || 'op') + ' timeout')), ms)
    if (t.unref) t.unref()
  })])
}

async function runSteps(conn, chat, topic, stepMs = STEP_MS) {
  const steps = stepsFor(topic)
  // contextInfo with a non-card key makes _0card's allowed() skip this
  // send, so the bubble stays a clean plain text that edits morph.
  const sent = await withTimeout(
    conn.sendMessage(chat, {
      text: checklistText(topic, steps, 0, false),
      contextInfo: { quotedMessage: undefined },
    }),
    SEND_TIMEOUT_MS, 'steps initial send')
  const key = sent && sent.key
  if (!key || !key.id) throw new Error('initial send returned no key')
  console.log('[steps] initial id', key.id, 'chat', chat)
  let broken = false
  for (let i = 1; i < steps.length; i++) {
    await sleep(stepMs)
    try {
      await withTimeout(
        conn.sendMessage(chat, { text: checklistText(topic, steps, i, false), edit: key }),
        SEND_TIMEOUT_MS, 'steps edit send')
      console.log('[steps] edit ->', steps[i].title, 'target', key.id)
    } catch (e) {
      broken = true
      console.log('[steps] edit failed:', e && e.message)
      break
    }
  }
  const finalText = checklistText(topic, steps, steps.length - 1, true)
  if (!broken) {
    await sleep(stepMs)
    try {
      await withTimeout(
        conn.sendMessage(chat, { text: finalText, edit: key }),
        SEND_TIMEOUT_MS, 'steps final edit')
      console.log('[steps] finished target', key.id)
      return { key, broken: false }
    } catch (e) {
      broken = true
      console.log('[steps] final edit failed:', e && e.message)
    }
  }
  // Fallback: plain final text so the result is never lost.
  await withTimeout(conn.sendMessage(chat, { text: finalText }), SEND_TIMEOUT_MS, 'steps fallback send')
  return { key, broken: true }
}

let handler = async (m, { conn, text }) => {
  const topic = String(text || '').trim().slice(0, 120)
  if (inFlight.has(m.chat)) return m.reply('⏳ كاينة خطوات خدامة دابا في هاد المحادثة، صبر حتى تسالي.')
  const last = lastRun.get(m.sender) || 0
  if (Date.now() - last < COOLDOWN_MS) return m.reply('⏳ بالاتي شوية (15 ثانية بين كل تجربة).')
  inFlight.add(m.chat)
  lastRun.set(m.sender, Date.now())
  try {
    await runSteps(conn, m.chat, topic)
  } catch (e) {
    console.log('[steps] failed:', e && e.stack || e)
    return m.reply('❌ ما نجحاتش الخطوات. عاود المحاولة من بعد شوية.\nالاستعمال: *.خطوات* ولا *.خطوات <الموضوع>*')
  } finally {
    inFlight.delete(m.chat)
  }
}
handler.help = ['خطوات', 'steps']
handler.tags = ['airich']
handler.command = /^(خطوات|steps)$/i
export { stepsFor, checklistText, runSteps }
export default handler
