// .form — native WhatsApp form. Baileys 7.4 interactive.form: the whole multi-step
// form travels inside the message (native flow "form_message"), no
// Meta setup. Steps: text fields, a choice question, pill rating.
// Answers come back as interactiveResponseMessage; getInteractive-
// Response() normalises them to { type:'native_flow', answers } and
// the listener below announces them in the same chat (cross-bot
// claim so only one bot announces). English replies, plain-text
// fallback if the interactive send fails. Server acceptance is not
// rendering: the phone verdict is the user's.
import fs from 'fs'
import path from 'path'
import { getInteractiveResponse } from 'baileys'

const G = globalThis
const VERSION = 'form-v5-20270101'

const race = (p, ms, label) => Promise.race([
  Promise.resolve(p),
  new Promise((_, rej) => { const t = setTimeout(() => rej(new Error(label + ' timeout')), ms); if (t.unref) t.unref() }),
])

function claimOnce(key, name) {
  try {
    const id = String(key || '').replace(/[^A-Za-z0-9_-]/g, '')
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

const LABELS = {
  name: 'Name', city: 'City', favourite: 'Favourite Silana feature', rating: 'Rating',
  downloader: '📥 Downloader', stickers: '🖼️ Stickers', ai: '🤖 AI', games: '🎮 Games',
  r1: '⭐', r2: '⭐⭐', r3: '⭐⭐⭐', r4: '⭐⭐⭐⭐', r5: '⭐⭐⭐⭐⭐',
}
const pretty = (v) => [v].flat().map((x) => LABELS[x] || x).join(', ')

function register() {
  const conn = global.conn
  if (!conn || !conn.ev) return
  if (G.__formConn === conn && G.__formVersion === VERSION) return
  if (G.__formConn && G.__formFn) {
    try { G.__formConn.ev.off('messages.upsert', G.__formFn) } catch (e) {}
  }
  const fn = async ({ messages }) => {
    if (G.__formVersion !== VERSION) return // stale listener from hot reload
    try {
      for (const msg of messages || []) {
        if (!msg || !msg.message || msg.key?.fromMe) continue
        let res
        try { res = getInteractiveResponse(msg) } catch (e) { continue }
        if (!res || res.type !== 'native_flow' || !res.answers || !Object.keys(res.answers).length) continue
        if (res.name && res.name !== 'form_message') continue
        if (('source' in res.answers && 'rules' in res.answers) || 'follow' in res.answers) continue // .joinformauto answer (source+rules+follow), announced there
        if (!claimOnce(msg.key && msg.key.id, 'form-answer')) continue
        const chat = msg.key.remoteJid
        const sender = msg.key.participant || msg.key.remoteJid
        const lines = Object.entries(res.answers)
          .map(([k, v]) => '• *' + (LABELS[k] || k) + ':* ' + pretty(v))
        const text = '📝 *Form answer* from @' + String(sender).split('@')[0].split(':')[0] + '\n' + lines.join('\n')
        console.log('[form] answer in', chat, JSON.stringify(res.answers).slice(0, 200))
        try {
          const live = global.conn || conn
          await race(live.sendMessage(chat, { text, mentions: [sender] }), 30000, 'form answer send')
        } catch (e) { console.log('[form] answer announce failed:', String((e && e.message) || e).slice(0, 200)) }
      }
    } catch (e) { console.log('[form] listener failed:', e && e.message) }
  }
  conn.ev.on('messages.upsert', fn)
  G.__formConn = conn
  G.__formFn = fn
  G.__formVersion = VERSION
  console.log('[form] answer listener registered')
}

let handler = async (m, { conn, text }) => {
  register()
  if (!claimOnce(m.key && m.key.id, 'form')) return
  const title = String(text || '').trim().slice(0, 60) || '📝 Silana Form'
  const content = {
    interactive: {
      header: { title },
      body: '📝 *' + title + '*\nTap the button and fill in the form inside WhatsApp. Your answers will be announced here.',
      footer: 'SILANA BOT ✦',
      form: {
        button: '📝 Open form',
        steps: [
          {
            type: 'text', label: 'About you', button: 'Next',
            fields: [
              { id: 'name', label: 'Your name', required: true },
              { id: 'city', label: 'Your city' },
            ],
          },
          {
            type: 'choice', id: 'favourite', label: 'Your favourite Silana feature?', button: 'Next',
            options: [
              { id: 'downloader', title: '📥 Downloader' },
              { id: 'stickers', title: '🖼️ Stickers' },
              { id: 'ai', title: '🤖 AI' },
              { id: 'games', title: '🎮 Games' },
            ],
          },
          {
            type: 'pills', id: 'rating', label: 'Rate Silana', button: 'Submit',
            options: [
              { id: 'r1', title: '⭐' }, { id: 'r2', title: '⭐⭐' }, { id: 'r3', title: '⭐⭐⭐' },
              { id: 'r4', title: '⭐⭐⭐⭐' }, { id: 'r5', title: '⭐⭐⭐⭐⭐' },
            ],
          },
        ],
      },
    },
  }
  const fallback = '📝 *' + title + '*\n\n' +
    '1. Your name and city\n2. Your favourite Silana feature\n3. Your rating ⭐\n\n' +
    'Reply with your answers in one message.'
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const live = global.conn || conn
      const sent = await race(live.sendMessage(m.chat, content, m.message ? { quoted: m } : {}), 30000, 'form send')
      console.log('[form] sent to', m.chat, 'msg', sent && sent.key && sent.key.id)
      return
    } catch (e) {
      const msg = String((e && e.message) || e)
      console.log('[form] send failed attempt', attempt + 1, ':', msg.slice(0, 200))
      if (attempt === 0 && /connection closed/i.test(msg)) {
        await new Promise((r) => setTimeout(r, 2000))
        continue
      }
      break
    }
  }
  try {
    const sent = await race(m.reply(fallback), 30000, 'form fallback')
    console.log('[form] text fallback sent to', m.chat, 'msg', sent && sent.key && sent.key.id)
  } catch (e) {
    console.log('[form] fallback failed:', String((e && e.message) || e).slice(0, 200))
  }
}
register() // on every (hot)load, so a new VERSION replaces the old listener
handler.before = async () => { register() }
handler.help = ['form']
handler.tags = ['tools']
handler.command = /^form$/i

export default handler
