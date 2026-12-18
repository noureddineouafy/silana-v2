// .استطلاع_صور / .imgpoll — native WhatsApp image poll (added
// 2026-12-09). Wire shape probe-verified on owner DM:
//   parent  Message.pollCreationMessageV3 { name, options,
//           selectableOptionsCount: 1, pollContentType: 2 (IMAGE),
//           pollType: 0 } + messageContextInfo.messageSecret,
//           relayed with meta polltype=creation (quiz.js pattern)
//   child   imageMessage + messageContextInfo.messageAssociation
//           { associationType: 7 (MEDIA_POLL), parentMessageKey,
//             messageIndex } — one per option (album.js pattern)
// NOTE: pollCreationMessageV5 (field 111) with the same body was
// REJECTED by the server (ack status 0) in the 2026-12-09 probe;
// V3+IMAGE acked status 4 (read), children delivered (status 3).
// Rendering of images inside the poll on the owner's phone is
// still unproven — ack is not rendering proof.
//
//   .استطلاع_صور <السؤال>     start: then send 2-4 photos
//   .استطلاع_صور go [opt1 | opt2 | ...]   send the poll
//   .استطلاع_صور cancel       drop the collection
// Votes on bot image polls are decrypted (secret in
// app/data/imgpoll-polls.json, quiz/pollresult pattern) and the
// running tally is announced in the poll chat.
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { fileURLToPath } from 'url'
import { prepareWAMessageMedia, generateMessageIDV2 } from 'baileys'

const DATA_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'imgpoll-polls.json')
const MIN_IMGS = 2
const MAX_IMGS = 4
const SESSION_MS = 5 * 60 * 1000
const MAX_BYTES = 16 * 1024 * 1024
const MAX_POLLS = 50
const sessions = new Map() // chat|sender -> {question, imgs:[Buffer], at, busy}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const race = (p, ms, label) => Promise.race([
  p, new Promise((_, rej) => setTimeout(() => rej(new Error(label + ' timeout')), ms)),
])

function loadStore() {
  try {
    const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'))
    if (raw && raw.polls) return raw
  } catch {}
  return { polls: {} }
}
function saveStore(store) {
  try {
    const ids = Object.keys(store.polls).sort((a, b) => (store.polls[a].at || 0) - (store.polls[b].at || 0))
    while (ids.length > MAX_POLLS) delete store.polls[ids.shift()]
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true })
    fs.writeFileSync(DATA_FILE, JSON.stringify(store))
  } catch (e) { console.log('[imgpoll] store save failed:', e && e.message) }
}

function keyOf(m) { return m.chat + '|' + m.sender }
function getSession(m) {
  const s = sessions.get(keyOf(m))
  if (s && Date.now() - s.at > SESSION_MS) { sessions.delete(keyOf(m)); return null }
  return s || null
}
function imageMessageOf(m) {
  const msg = (m && m.message) || {}
  if (msg.imageMessage) return msg.imageMessage
  const vo = msg.viewOnceMessage || msg.viewOnceMessageV2 || msg.viewOnceMessageV2Extension
  if (vo && vo.message && vo.message.imageMessage) return vo.message.imageMessage
  return null
}

async function downloadImage(m, conn) {
  const builders = []
  if (m && typeof m.download === 'function') builders.push(() => m.download())
  const mm = m && m.mediaMessage
  if (mm && conn && typeof conn.downloadM === 'function') {
    builders.push(() => {
      const t = Object.keys(mm)[0]
      return conn.downloadM(mm[t], t.replace(/message/i, ''))
    })
  }
  for (let round = 1; round <= 2; round++) {
    for (const fn of builders) {
      try {
        const b = await race(Promise.resolve().then(fn), 20000, 'image download')
        if (b && b.length > 100) return Buffer.from(b)
      } catch {}
    }
  }
  return null
}

// Wait briefly for the parent ack so a server rejection (status 0)
// stops us before orphan child images go out. Unknown = proceed.
function waitParentAck(conn, pollId, ms = 8000) {
  return new Promise((resolve) => {
    let done = false
    const finish = (status) => {
      if (done) return
      done = true
      try { conn.ev.off('messages.update', onUpdate) } catch {}
      resolve(status)
    }
    const onUpdate = (updates) => {
      for (const u of updates || []) {
        if (u && u.key && u.key.id === pollId) {
          const st = u.update && u.update.status
          if (st === 0 || st >= 2) finish(st)
        }
      }
    }
    try { conn.ev.on('messages.update', onUpdate) } catch { return resolve(null) }
    setTimeout(() => finish(null), ms)
  })
}

export async function sendImagePoll(conn, chat, { question, options, images }) {
  const secret = crypto.randomBytes(32)
  const me = (conn.authState && conn.authState.creds ? conn.authState.creds.me : null) || conn.user || {}
  const pollId = generateMessageIDV2(me.id)
  const ackPromise = waitParentAck(conn, pollId)
  await race(conn.relayMessage(chat, {
    pollCreationMessageV3: {
      name: String(question).slice(0, 300),
      options: options.map((optionName) => ({ optionName: String(optionName).slice(0, 100) })),
      selectableOptionsCount: 1,
      pollContentType: 2, // IMAGE
      pollType: 0,
    },
    messageContextInfo: { messageSecret: secret },
  }, {
    messageId: pollId,
    additionalNodes: [{ tag: 'meta', attrs: { polltype: 'creation' } }],
  }), 45000, 'imgpoll parent relay')
  const parentStatus = await ackPromise
  if (parentStatus === 0) throw new Error('server rejected image poll parent (status 0)')

  const store = loadStore()
  store.polls[pollId] = {
    chat, q: String(question).slice(0, 300), options,
    secret: secret.toString('base64'), at: Date.now(), voters: {},
  }
  saveStore(store)

  const childIds = []
  for (let i = 0; i < images.length; i++) {
    const prepared = await race(
      prepareWAMessageMedia({ image: images[i] }, { upload: conn.waUploadToServer }),
      60000, 'imgpoll child upload')
    const cid = generateMessageIDV2(me.id)
    await race(conn.relayMessage(chat, {
      imageMessage: prepared.imageMessage,
      messageContextInfo: {
        messageAssociation: {
          associationType: 7, // MEDIA_POLL
          parentMessageKey: { remoteJid: chat, fromMe: true, id: pollId },
          messageIndex: i,
        },
      },
    }, { messageId: cid }), 45000, 'imgpoll child relay')
    childIds.push(cid)
    await sleep(600)
  }
  console.log('[imgpoll] sent image poll', pollId, 'to', chat, 'options', options.length, 'parentStatus', parentStatus)
  return { pollId, parentStatus, childIds }
}

const USAGE = '🖼️ *استطلاع بالصور — استطلاع واتساب الأصلي*\n' +
  '◦ *.استطلاع_صور <السؤال>* — بدا التجميع، صيفط من 2 حتى 4 صور\n' +
  '◦ *.استطلاع_صور go* — صيفط الاستطلاع (تقدر تسمي الاختيارات: *.استطلاع_صور go أحمر | أزرق*)\n' +
  '◦ *.استطلاع_صور cancel* — إلغاء التجميع\n' +
  'الأصوات غادي نعلن عليها هنا ملي يصوت شي واحد.'

let handler = async (m, { conn, text }) => {
  const raw = String(text || '').trim()
  const arg = raw.toLowerCase()
  let s = getSession(m)

  if (/^(help|مساعدة)$/i.test(raw)) return m.reply(USAGE)
  if (arg === 'cancel' || arg === 'إلغاء' || arg === 'الغاء') {
    if (!s) return m.reply('ما عندك حتى تجميع خدام.')
    sessions.delete(keyOf(m))
    return m.reply('🗑️ تلغى تجميع الاستطلاع.')
  }

  if (/^(go|done|send|صيفط|ساليت)(\s|$)/i.test(raw)) {
    if (!s) return m.reply('⚠️ بدا التجميع أولاً بـ *.استطلاع_صور <السؤال>* و صيفط الصور.')
    if (s.busy) return m.reply('⏳ الاستطلاع كيتصيفط دابا، صبر شوية.')
    if (s.imgs.length < MIN_IMGS) return m.reply(`⚠️ خاصك على الأقل ${MIN_IMGS} صور (عندك ${s.imgs.length}). زيد صور و عاود *.استطلاع_صور go*`)
    const rest = raw.replace(/^(go|done|send|صيفط|ساليت)\s*/i, '').trim()
    let options = rest ? rest.split('|').map((x) => x.trim()).filter(Boolean) : []
    if (options.length && options.length !== s.imgs.length) {
      return m.reply(`⚠️ عندك ${s.imgs.length} صور ولكن ${options.length} أسماء — خاص العدد يكون بحال بحال، ولا خلي الأسماء خاوية.`)
    }
    if (!options.length) options = s.imgs.map((_, i) => 'الاختيار ' + (i + 1))
    s.busy = true
    await m.react('🖼️').catch(() => {})
    await m.reply('🖼️ كنصايب الاستطلاع بالصور...')
    try {
      await sendImagePoll(conn, m.chat, { question: s.question, options, images: s.imgs })
      sessions.delete(keyOf(m))
      return m.reply('✅ تصيفط الاستطلاع بالصور! صوتو بالضغط على الصورة اللي عجباتكم 🗳️')
    } catch (e) {
      console.log('[imgpoll] send failed:', e && e.message)
      s.busy = false
      return m.reply('❌ ما قدرتش نصيفط الاستطلاع (' + ((e && e.message) || 'خطأ') + ') — الصور باقيين عندي، عاود *.استطلاع_صور go* من بعد شوية.')
    }
  }

  // start / report session; a captioned photo counts as first image
  if (!s) {
    const question = raw || (imageMessageOf(m) ? '' : null)
    if (question === null) return m.reply(USAGE)
    if (!question) return m.reply('⚠️ خاصك تكتب السؤال: *.استطلاع_صور شنو عجبك؟* و من بعد صيفط الصور.')
    s = { question: question.slice(0, 300), imgs: [], at: Date.now(), busy: false }
    sessions.set(keyOf(m), s)
    if (imageMessageOf(m)) {
      const buf = await downloadImage(m, conn)
      if (buf && buf.length <= MAX_BYTES) s.imgs.push(buf)
    }
    return m.reply(`🖼️ *بدا تجميع الاستطلاع!*\nالسؤال: ${s.question}\nصيفط من ${MIN_IMGS} حتى ${MAX_IMGS} صور هنا (عندك دابا: ${s.imgs.length})، و ملي تسالي كتب *.استطلاع_صور go*\n(التجميع كيسالي بوحدو بعد 5 دقائق)`)
  }
  if (imageMessageOf(m) && s.imgs.length < MAX_IMGS) {
    const buf = await downloadImage(m, conn)
    if (buf && buf.length <= MAX_BYTES) { s.imgs.push(buf); s.at = Date.now() }
  }
  return m.reply(`🖼️ عندك *${s.imgs.length}/${MAX_IMGS}* صور فالتجميع. زيد ولا كتب *.استطلاع_صور go*`)
}

handler.help = ['استطلاع_صور', 'imgpoll']
handler.tags = ['airich']
handler.command = /^(imgpoll|imagepoll|استطلاع_صور|استطلاعصور)$/i

function normJid(jid) {
  if (!jid) return null
  const str = String(jid)
  const at = str.indexOf('@')
  if (at < 0) return str
  return str.slice(0, at).split(':')[0] + str.slice(at)
}

async function tallyVote(m, conn) {
  const update = m && m.message && m.message.pollUpdateMessage
  if (!update || !update.vote || m.fromMe) return
  const key = update.pollCreationMessageKey || {}
  if (!key.id) return
  const store = loadStore()
  const poll = store.polls[key.id]
  if (!poll) return // only bot image polls (we hold the secret)
  const baileys = await import('baileys')
  const me = (conn.authState && conn.authState.creds ? conn.authState.creds.me : null) || conn.user || {}
  const creators = [...new Set([key.participant, normJid(me.id), normJid(me.lid)].filter(Boolean))]
  const voters = [...new Set([m.sender, m.participantPn, m.key && m.key.participant, m.participant].map(normJid).filter(Boolean))]
  let selected = null
  outer: for (const pollCreatorJid of creators) {
    for (const voterJid of voters) {
      try {
        const vote = baileys.decryptPollVote(update.vote, {
          pollCreatorJid, pollMsgId: key.id,
          pollEncKey: Buffer.from(poll.secret, 'base64'), voterJid,
        })
        selected = (vote.selectedOptions || []).map((h) => Buffer.from(h).toString('hex'))
        break outer
      } catch {}
    }
  }
  if (!selected) return
  const chosenIdx = poll.options.findIndex(
    (o) => selected.includes(crypto.createHash('sha256').update(o).digest('hex')))
  const voterId = voters[0] || 'unknown'
  if (chosenIdx >= 0) poll.voters[voterId] = chosenIdx
  else delete poll.voters[voterId]
  saveStore(store)
  const counts = poll.options.map(() => 0)
  for (const idx of Object.values(poll.voters)) if (counts[idx] !== undefined) counts[idx]++
  const lines = poll.options.map((o, i) => `◦ ${o}: *${counts[i]}*`).join('\n')
  await conn.sendMessage(poll.chat, {
    text: '🗳️ *أصوات الاستطلاع بالصور*\n' + poll.q + '\n' + lines,
  }).catch(() => {})
  console.log('[imgpoll] tallied vote poll', key.id, 'voter', voterId, 'chosen', chosenIdx)
}

handler.before = async (m, { conn } = {}) => {
  try {
    if (!m || m.fromMe) return
    if (m.message && m.message.pollUpdateMessage) {
      await tallyVote(m, conn || globalThis.conn)
      return
    }
    if (!imageMessageOf(m)) return
    const s = getSession(m)
    if (!s || s.busy) return
    const caption = String(imageMessageOf(m).caption || '').trim()
    if (/^[.!](imgpoll|imagepoll|استطلاع_صور|استطلاعصور)\b/i.test(caption)) return
    if (s.imgs.length >= MAX_IMGS) return
    const buf = await downloadImage(m, conn || globalThis.conn)
    if (buf && buf.length <= MAX_BYTES) {
      s.imgs.push(buf)
      s.at = Date.now()
      if (typeof m.react === 'function') await m.react('🖼️').catch(() => {})
    }
  } catch {}
}

export default handler
