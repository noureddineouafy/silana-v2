// .spamsticker — sticker-annotation spam frame around a quoted message.
// Mechanism from gist (rijalganzzcoderz spam-sticker.js, 2026-12-23):
// loop relayMessage with messageContextInfo.messageAssociation
// { associationType: 11 (STICKER_ANNOTATION), parentMessageKey: quoted key }
// + associatedChildMessage sticker + messageSecret, 500ms apart.
// Screenshot-proven 2026-12-23: associatedChildMessage shape renders
// the sticker frame in groups. Channels use probe-21 shape: sticker
// uploaded RAW via the newsletter media path
// (/newsletter/newsletter-sticker, prepareWAMessageMedia with the
// channel JID, no mediaKey) + media_id stanza attr from the upload
// handle + associatedChildMessage + associationType 11 + manual
// <meta message_association_type="sticker_annotation"> stanza child
// (Baileys only auto-adds meta for 4 association types, not sticker;
// server accepts "sticker_annotation", rejects wrong values 479,
// and accepted probe 21 10/10 with associations stored).
// Unlike the gist, no hardcoded media: a quoted sticker's own
// media fields are reused, otherwise a Silana sticker is uploaded fresh
// via prepareWAMessageMedia so url/mediaKey are ours and unexpired.
// Owner-only (spam + ban risk), cross-bot claim, one job at a time.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import sharp from 'sharp'
import { execFile } from 'node:child_process'
import { proto, prepareWAMessageMedia, generateMessageIDV2, generateWAMessageFromContent } from 'baileys'

const GAP_MS = 500
const SEND_TIMEOUT_MS = 15000
const DEFAULT_COUNT = 10
const MAX_COUNT = 20
const SHARED_DIR = process.env.SILANA_SHARED_DIR || path.join(process.cwd(), 'tmp', 'silana-shared')
const JOB_LOCK = path.join(SHARED_DIR, 'claims', 'spamsticker-job')


// Channel helpers inlined so this plugin is self-contained in the
// public repo (locally they live in chquote.js / chletters.js).
async function resolveChannelTarget(conn, raw) {
  const link = String(raw || '').match(/whatsapp\.com\/channel\/([A-Za-z0-9_-]+)/i)
  if (link) {
    const md = await withTimeout(conn.newsletterMetadata('invite', link[1]), 45000, 'channel link resolve')
    if (md?.id) return md.id
    return null
  }
  if (/^\d{10,25}@newsletter$/i.test(raw)) return raw
  if (/^\d{15,25}$/.test(raw)) return raw + '@newsletter'
  return null
}
async function fetchPosts(conn, channelJid, count = 5) {
  const result = await withTimeout(conn.query({
    tag: 'iq',
    attrs: { id: conn.generateMessageTag(), type: 'get', xmlns: 'newsletter', to: 's.whatsapp.net' },
    content: [{ tag: 'messages', attrs: { type: 'jid', jid: channelJid, count: String(count) } }],
  }), 30000, 'channel messages query')
  const kids = (n, t) => (n?.content || []).filter(c => c && c.tag === t)
  const kid = (n, t) => kids(n, t)[0]
  const messagesNode = kid(result, 'messages') || kid(kid(result, 'message_updates'), 'messages')
  if (!messagesNode) return []
  return kids(messagesNode, 'message').map(msg => {
    const a = msg.attrs || {}
    return { serverId: a.server_id || '', id: a.id || '', timestamp: parseInt(a.t || '0', 10) || 0, isSender: a.is_sender === 'true' }
  })
}

const sleep = ms => new Promise(r => setTimeout(r, ms))

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    sleep(ms).then(() => { throw new Error(label + ' timeout') })
  ])
}

// Cross-bot claim (dino.js pattern): both bots see the same group
// message, only one may run the spam loop.
function claimOnce(m, name) {
  try {
    let id = String((m.key && m.key.id) || '').replace(/[^A-Za-z0-9_-]/g, '')
    if (!id) id = crypto.createHash('sha1').update('chat:' + m.chat + '|sender:' + m.sender + '|' + name).digest('hex')
    const dir = path.join(SHARED_DIR, 'claims', name)
    fs.mkdirSync(dir, { recursive: true })
    try {
      fs.mkdirSync(path.join(dir, id))
      return true
    } catch (e) {
      try {
        const st = fs.statSync(path.join(dir, id))
        if (Date.now() - st.mtimeMs > 15 * 60 * 1000) {
          fs.rmdirSync(path.join(dir, id))
          fs.mkdirSync(path.join(dir, id))
          return true
        }
      } catch (e2) {}
      return false
    }
  } catch (e) {
    return true
  }
}

// One job across both bots (shared lock dir, stale after 2 minutes).
// Owner file inside the lock so a bot never releases the other's lock
// (channel failover releases, then finally releases again).
function takeJob() {
  fs.mkdirSync(JOB_LOCK)
  try { fs.writeFileSync(path.join(JOB_LOCK, 'owner'), String(process.pid)) } catch (e) {}
}
function acquireJob() {
  try {
    fs.mkdirSync(path.dirname(JOB_LOCK), { recursive: true })
    try {
      takeJob()
      return true
    } catch (e) {
      const st = fs.statSync(JOB_LOCK)
      if (Date.now() - st.mtimeMs > 2 * 60 * 1000) {
        fs.rmSync(JOB_LOCK, { recursive: true, force: true })
        takeJob()
        return true
      }
      return false
    }
  } catch (e) {
    return true
  }
}

function releaseJob() {
  try {
    const owner = fs.readFileSync(path.join(JOB_LOCK, 'owner'), 'utf8')
    if (owner !== String(process.pid)) return
    fs.rmSync(JOB_LOCK, { recursive: true, force: true })
  } catch (e) {}
}

// Quoted key: serializer shape first, contextInfo fallback
// (reactionsburst pattern). Participant only for group msgs not from me.
function quotedKey(m) {
  const q = m.quoted
  let key = null
  if (q?.key?.id) {
    key = {
      remoteJid: q.key.remoteJid || m.chat,
      fromMe: !!q.key.fromMe,
      id: q.key.id,
      ...(q.key.participant ? { participant: q.key.participant } : {})
    }
  } else {
    const ci = m.message?.extendedTextMessage?.contextInfo
    if (ci?.stanzaId) {
      key = {
        remoteJid: m.chat,
        fromMe: false,
        id: ci.stanzaId,
        ...(ci.participant ? { participant: ci.participant } : {})
      }
    }
  }
  if (key && !(String(m.chat).endsWith('@g.us') && !key.fromMe)) delete key.participant
  return key
}

// If the quoted message is a sticker, reuse its media fields as-is.
function quotedStickerNode(m) {
  const candidates = [
    m.quoted?.message?.stickerMessage,
    m.quoted?.mediaMessage?.stickerMessage,
    m.quoted?.msg?.stickerMessage
  ]
  try {
    const o = typeof m.getQuotedObj === 'function' ? m.getQuotedObj() : null
    if (o?.message?.stickerMessage) candidates.push(o.message.stickerMessage)
  } catch (e) {}
  const s = candidates.find(c => c && (c.url || c.directPath) && c.mediaKey)
  if (!s) return null
  const node = { ...s }
  delete node.contextInfo
  node.mimetype = node.mimetype || 'image/webp'
  node.isAnimated = !!node.isAnimated
  node.isAvatar = false
  node.isAiSticker = false
  node.isLottie = !!node.isLottie
  node.stickerSentTs = Date.now()
  if (!node.url && node.directPath) node.url = `https://mmg.whatsapp.net${node.directPath}`
  return node
}


// User-chosen emoji sticker (2026-12-23): render the emoji as a
// transparent 512 sticker. Twemoji SVG (crisp at 512) fetched with
// curl (proxy-safe), cached per emoji; local Noto Color Emoji SVG
// text as fallback. Bounded + explicit failure.
const EMOJI_CACHE = process.env.SILANA_EMOJI_CACHE || path.join(SHARED_DIR, 'emoji-stickers')
function emojiCodepoints(emoji) {
  return [...emoji].map(c => c.codePointAt(0).toString(16))
}
async function emojiStickerBuffer(emoji) {
  const cps = emojiCodepoints(emoji)
  const variants = [
    cps.filter(c => c !== 'fe0f').join('-'),
    cps.join('-'),
    cps.filter(c => c !== 'fe0f' && c !== '200d').join('-')
  ].filter((v, i, a) => v && a.indexOf(v) === i)
  fs.mkdirSync(EMOJI_CACHE, { recursive: true })
  const cacheFile = path.join(EMOJI_CACHE, variants[0] + '.webp')
  try {
    const cached = fs.readFileSync(cacheFile)
    if (cached.length > 500) return cached
  } catch (e) {}
  let svg = null
  for (const name of variants) {
    const url = `https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/svg/${name}.svg`
    try {
      svg = await withTimeout(new Promise((resolve, reject) => {
        execFile('curl', ['-sL', '--max-time', '15', url],
          { maxBuffer: 2 * 1024 * 1024 },
          (err, stdout) => err ? reject(err) : resolve(stdout))
      }), 20000, 'emoji fetch')
      if (svg && svg.includes('<svg')) break
      svg = null
    } catch (e) { svg = null }
  }
  let buf
  if (svg) {
    buf = await withTimeout(
      sharp(Buffer.from(svg), { density: 300 })
        .resize(440, 440, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .extend({ top: 36, bottom: 36, left: 36, right: 36, background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .webp().toBuffer(),
      SEND_TIMEOUT_MS, 'emoji render')
  } else {
    // Local fallback: Noto Color Emoji via SVG text.
    const esc = emoji.replace(/&/g, '&amp;').replace(/</g, '&lt;')
    const textSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><text x="50%" y="54%" font-size="400" text-anchor="middle" dominant-baseline="middle" font-family="Noto Color Emoji">${esc}</text></svg>`
    buf = await withTimeout(
      sharp(Buffer.from(textSvg)).webp().toBuffer(),
      SEND_TIMEOUT_MS, 'emoji render')
    const meta = await sharp(buf).metadata()
    if (!meta.width) throw new Error('could not render that emoji')
  }
  try { fs.writeFileSync(cacheFile, buf) } catch (e) {}
  return buf
}

// Fresh Silana sticker upload (real Silana icon -> 512 webp), never
// gist media and never the grey avatar placeholder. With a channel
// JID the upload is RAW newsletter media (probe 21): passing jid to
// prepareWAMessageMedia routes to /newsletter/newsletter-sticker
// with no mediaKey, and the upload handle is captured for the
// media_id stanza attr (Baileys keeps it in an internal WeakMap).
async function silanaStickerNode(conn, channelJid = null, stickerBuf = null) {
  const avatar = path.join(process.cwd(), 'media', 'silana-icon.png')
  const buf = stickerBuf || await withTimeout(
    sharp(fs.readFileSync(avatar)).resize(512, 512, { fit: 'cover' }).webp().toBuffer(),
    SEND_TIMEOUT_MS, 'sticker render'
  )
  let handle = null
  const upload = async (...args) => {
    const result = await conn.waUploadToServer(...args)
    if (result?.handle) handle = result.handle
    return result
  }
  const prepared = await withTimeout(
    prepareWAMessageMedia({ sticker: buf }, {
      upload,
      ...(channelJid ? { jid: channelJid } : {})
    }),
    SEND_TIMEOUT_MS, 'sticker upload'
  )
  const node = prepared.stickerMessage
  node.height = 512
  node.width = 512
  node.mimetype = 'image/webp'
  node.isAnimated = false
  node.isAvatar = false
  node.isAiSticker = false
  node.isLottie = false
  node.contextInfo = node.contextInfo || {}
  node.stickerSentTs = Date.now()
  if (!node.url && node.directPath) node.url = `https://mmg.whatsapp.net${node.directPath}`
  return channelJid ? { node, handle } : node
}

// Channel mode: sticker-annotation posts to a newsletter, associated
// to the exact post from a post link (…/channel/<code>/<postId>) or
// the latest post. Plaintext query route (chvn-proven for channel
// publishing); ack error attr surfaces server rejection exactly.
async function spamChannel(conn, channelJid, count, node, postId = null, handle = null) {
  const posts = await withTimeout(fetchPosts(conn, channelJid, 50), 30000, 'channel posts')
  const post = postId
    ? posts.find(p => String(p.serverId) === String(postId))
    : posts.reduce((a, b) => (!a || b.timestamp > a.timestamp ? b : a), null)
  if (!post || !post.serverId) {
    throw new Error(postId
      ? `Post #${postId} not found among the channel's latest 50 posts.`
      : 'No post found in the channel.')
  }
  const parentMessageKey = {
    remoteJid: channelJid,
    fromMe: !!post.isSender,
    id: post.id || String(post.serverId)
  }
  let sent = 0
  for (let i = 0; i < count; i++) {
    // Probe-21 channel shape (server-accepted 10/10, associations
    // stored): raw newsletter sticker media inside the
    // associatedChildMessage wrapper, same as groups.
    const payload = proto.Message.fromObject({
      messageContextInfo: {
        messageSecret: crypto.randomBytes(32),
        messageAssociation: {
          associationType: 11, // STICKER_ANNOTATION
          parentMessageKey
        }
      },
      associatedChildMessage: {
        message: { stickerMessage: node }
      }
    })
    const ack = await withTimeout(conn.query({
      tag: 'message',
      // No server_id attr: probe 2026-12-23 in test channel proved
      // server_id on a media post is rejected 479; without it the
      // association post is accepted (new server_id assigned).
      attrs: {
        to: channelJid,
        id: generateMessageIDV2(conn.user?.id),
        type: 'media',
        // Raw newsletter upload handle (probe 21).
        ...(handle ? { media_id: handle } : {})
      },
      content: [
        // Manual meta: Baileys newsletter send only auto-adds
        // message_association_type for media_poll/hd_image/hd_video/
        // hevc, never sticker_annotation. Server validates the value
        // (wrong value "sticker" rejected 479, probe 20).
        { tag: 'meta', attrs: { message_association_type: 'sticker_annotation' } },
        {
          tag: 'plaintext',
          attrs: { mediatype: 'sticker' },
          content: proto.Message.encode(payload).finish()
        }
      ]
    }), SEND_TIMEOUT_MS, 'spamsticker channel post')
    const err = ack?.attrs?.error
    if (err) throw new Error(`server rejected channel sticker ${sent + 1}/${count} (error ${err})`)
    sent++
    console.log(`[spamsticker] channel relay ${sent}/${count} to ${channelJid} post #${post.serverId}`)
    if (i < count - 1) await sleep(GAP_MS)
  }
  return { sent, post }
}

// Channel failover (2026-12-23): only ONE bot is admin of a given
// channel; the plain cross-bot claim let the non-admin bot win and
// die with 401 while the admin bot stayed silent. Channel mode now
// runs in BOTH bots, serialized by the job lock: a bot rejected
// with 401 on sticker 1 marks itself incapable for this message and
// yields; the other bot then attempts. Success/error reply once.
const CHAN_STATE = path.join(SHARED_DIR, 'claims', 'spamsticker-chan')
function chanStateDir(m) {
  const id = String((m.key && m.key.id) || '').replace(/[^A-Za-z0-9_-]/g, '') ||
    crypto.createHash('sha1').update('chat:' + m.chat + '|' + m.sender).digest('hex')
  const dir = path.join(CHAN_STATE, id)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}
const markFile = (dir, name) => { try { fs.writeFileSync(path.join(dir, name), String(Date.now())) } catch (e) {} }
const hasMark = (dir, name) => { try { return fs.existsSync(path.join(dir, name)) } catch (e) { return false } }
function failedBots(dir) {
  try { return fs.readdirSync(dir).filter(f => f.startsWith('failed-')).length } catch (e) { return 0 }
}
async function acquireJobWait(ms) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (acquireJob()) return true
    await sleep(500)
  }
  return false
}

let handler = async (m, { conn, text, isOwner }) => {
  // Owner check first; claim is per-mode below (channel = failover).
  if (!isOwner) {
    if (!claimOnce(m, 'spamsticker')) return
    return m.reply('🔒 This command is for the owner only.')
  }

  // Snapshot quoted payload at entry, before any async work.
  const key = quotedKey(m)
  const quotedNode = key ? quotedStickerNode(m) : null
  const body = String(text || '').trim()
  const firstToken = body.split(/\s+/)[0] || ''
  const channelArg = /whatsapp\.com\/channel\//i.test(firstToken) ||
    /^\d{10,25}@newsletter$/i.test(firstToken)
    ? firstToken : null
  // Post link: …/channel/<code>/<postId> targets that exact post.
  // User-chosen emoji anywhere in args (ZWJ/skin-tone/flag/keycap safe).
  const emojiMatch = body.replace(channelArg || '', '').match(/\p{Regional_Indicator}\p{Regional_Indicator}|[#*0-9]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)*/u)
  const chosenEmoji = emojiMatch ? emojiMatch[0] : null
  if (chosenEmoji) console.log('[spamsticker] emoji chosen:', chosenEmoji)
  const postIdMatch = channelArg && channelArg.match(/whatsapp\.com\/channel\/[A-Za-z0-9_-]+\/(\d{1,10})/i)
  const postId = postIdMatch ? postIdMatch[1] : null
  // Replying to a forwarded channel post: quoted key points at newsletter.
  const quotedChannel = !channelArg && key && String(key.remoteJid).endsWith('@newsletter')
    ? key.remoteJid : null

  if (!key && !channelArg) {
    if (!claimOnce(m, 'spamsticker')) return
    return m.reply(
      '🖼️ *Spam Sticker* (owner only)\n' +
      'Reply to any message with *.spamsticker* — stickers spam-frame that message.\n' +
      '• *.spamsticker* — 10 stickers\n' +
      '• *.spamsticker 20* — up to 20 stickers\n' +
      '• *.spamsticker 🔥 5* — frame with your chosen emoji\n' +
      '• Reply to a sticker — spam with that same sticker\n' +
      '• *.spamsticker <channel link> [emoji] [count]* — send stickers to the latest channel post (bot must be admin). ⚠️ The frame renders in groups; in channels it may not show.'
    )
  }

  const countText = (channelArg ? body.slice(firstToken.length) : body).replace(chosenEmoji || '', '')
  const numMatch = countText.match(/(\d{1,2})/)
  const count = numMatch
    ? Math.max(1, Math.min(parseInt(numMatch[1], 10), MAX_COUNT))
    : DEFAULT_COUNT

  if (channelArg || quotedChannel) {
    // Failover mode: both bots enter; job lock serializes attempts.
    const dir = chanStateDir(m)
    const me = String(conn.user?.id || '').replace(/\D/g, '') || 'unknown'
    if (!await acquireJobWait(60000)) {
      if (claimOnce(m, 'spamsticker')) {
        return m.reply('⏳ A spamsticker job is already running. Wait for it to finish.')
      }
      return
    }
    try {
      if (hasMark(dir, 'done') || hasMark(dir, 'failed-' + me)) return
      const channelJid = quotedChannel ||
        await withTimeout(resolveChannelTarget(conn, channelArg), 30000, 'channel resolve')
      if (!channelJid) throw new Error('Could not resolve that channel link.')
      // Channel stickers must be raw newsletter media (probe 21);
      // a quoted chat sticker is encrypted chat media, so channel
      // mode always uploads the Silana sticker raw.
      const emojiBuf = chosenEmoji ? await emojiStickerBuffer(chosenEmoji) : null
      const { node, handle } = await silanaStickerNode(conn, channelJid, emojiBuf)
      const { sent, post } = await spamChannel(conn, channelJid, count, node, postId, handle)
      markFile(dir, 'done')
      console.log(`[spamsticker] channel done by ${me}: ${sent} stickers post #${post.serverId}`)
      return m.reply(`✅ Spam sticker sent: ${sent} stickers to channel post #${post.serverId}. ⚠️ The sticker frame renders in groups, but in channels it may not show on your phone.`)
    } catch (e) {
      const msg = String(e?.message || e)
      console.error(`[spamsticker] channel attempt by ${me} failed:`, msg)
      if (/error 401\)/.test(msg)) {
        // Not channel admin: yield to the other bot, reply only if
        // both bots fail (or the other never attempts within 20s).
        markFile(dir, 'failed-' + me)
        releaseJob()
        const end = Date.now() + 20000
        while (Date.now() < end) {
          if (hasMark(dir, 'done')) return
          if (failedBots(dir) >= 2) break
          await sleep(500)
        }
        if (hasMark(dir, 'done')) return
        if (claimOnce(m, 'spamsticker')) {
          return m.reply('❌ Spam sticker failed: neither bot is admin of that channel (server rejected with error 401).')
        }
        return
      }
      if (claimOnce(m, 'spamsticker')) {
        return m.reply('❌ Spam sticker failed: ' + msg)
      }
      return
    } finally {
      releaseJob()
    }
  }

  if (!claimOnce(m, 'spamsticker')) return // other bot claimed it
  if (!acquireJob()) return m.reply('⏳ A spamsticker job is already running. Wait for it to finish.')

  try {
    const node = chosenEmoji
      ? await silanaStickerNode(conn, null, await emojiStickerBuffer(chosenEmoji))
      : quotedNode || await silanaStickerNode(conn)
    let sent = 0
    for (let i = 0; i < count; i++) {
      const content = proto.Message.fromObject({
        messageContextInfo: {
          messageSecret: crypto.randomBytes(32),
          messageAssociation: {
            associationType: 11, // STICKER_ANNOTATION
            parentMessageKey: key
          }
        },
        associatedChildMessage: {
          message: { stickerMessage: node }
        }
      })
      const msg = generateWAMessageFromContent(m.chat, content, {
        userJid: conn.user?.id || ''
      })
      try {
        await withTimeout(
          conn.relayMessage(m.chat, msg.message, {
            messageId: msg.key.id,
            additionalAttributes: { type: 'text' }
          }),
          SEND_TIMEOUT_MS, 'spamsticker relay'
        )
      } catch (e) {
        console.error(`[spamsticker] relay ${i + 1}/${count} failed:`, e?.message || e)
        return m.reply(`❌ Spam sticker stopped at ${sent}/${count}: ${e?.message || e}`)
      }
      sent++
      console.log(`[spamsticker] relay ${sent}/${count} to ${m.chat}`)
      if (i < count - 1) await sleep(GAP_MS)
    }
    await m.reply(`✅ Spam sticker done: ${sent} ${chosenEmoji ? chosenEmoji + ' ' : ''}stickers framed the message.`)
  } catch (e) {
    console.error('[spamsticker] failed:', e?.message || e)
    await m.reply('❌ Spam sticker failed: ' + (e?.message || e))
  } finally {
    releaseJob()
  }
}

handler.help = ['spamsticker']
handler.tags = ['owner']
handler.command = /^spamsticker$/i
handler.owner = true

export default handler
