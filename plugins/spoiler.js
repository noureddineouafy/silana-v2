/*
  .spoiler — native WhatsApp spoiler (tap-to-reveal) messages.

  Wire format (verified 2026-12-07 against whatsmeow waE2E proto,
  pkg.go.dev/github.com/lucasvmx/whatsmeow/proto/waE2E):
    Message.spoilerMessage = field 118, type FutureProofMessage
    FutureProofMessage.message = field 1 (the inner Message)
  This Baileys build (7.0.0-rc14) has no spoilerMessage in WAProto
  (grep = 0 hits), so stock encode would silently drop it. Same
  graft pattern as changeprvtheme.js: patch proto.Message.encode
  once to append hand-framed field-118 bytes when the marker
  __spoilerInner is present on the message object. The patch fires
  at every nesting level, so the deviceSentMessage copy relayMessage
  builds for own devices carries the spoiler too.

  Usage:
    .spoiler <text>            → spoiler text
    reply to media + .spoiler [caption] → same media, spoiler-wrapped
      (quoted media object re-wrapped verbatim, no re-upload)
    reply to text + .spoiler   → quoted text, spoiler-wrapped
*/

const MEDIA_KEYS = ['imageMessage', 'videoMessage', 'audioMessage', 'stickerMessage', 'documentMessage']
const WRAPPER_KEYS = ['viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension', 'ephemeralMessage', 'documentWithCaptionMessage', 'spoilerMessage']

function varint(n) {
    const out = []
    let v = n >>> 0
    while (v >= 0x80) { out.push((v & 0x7f) | 0x80); v >>>= 7 }
    out.push(v)
    return Buffer.from(out)
}

// length-delimited field frame: tag + length + payload
function frame(fieldNo, payload) {
    return Buffer.concat([varint((fieldNo << 3) | 2), varint(payload.length), payload])
}

async function ensurePatch() {
    const baileys = await import('baileys')
    const M = baileys.proto && baileys.proto.Message
    if (!M || typeof M.encode !== 'function') throw new Error('proto Message unavailable')
    if (!M.__spoilerPatched) {
        const origEncode = M.encode
        M.encode = function (message, writer) {
            const out = origEncode.call(this, message, writer)
            const inner = message && message.__spoilerInner
            if (inner) {
                const innerBytes = Buffer.from(origEncode.call(this, inner).finish())
                const futureProof = frame(1, innerBytes) // FutureProofMessage.message
                out.uint32((118 << 3) | 2).bytes(futureProof) // Message.spoilerMessage
            }
            return out
        }
        M.__spoilerPatched = true
    }
    return baileys
}

async function sendSpoiler(conn, jid, inner) {
    await ensurePatch()
    const wireMsg = { __spoilerInner: inner }
    await conn.relayMessage(jid, wireMsg, {})
    return wireMsg
}

function unwrapMessage(msg) {
    let cur = msg
    for (let i = 0; i < 4 && cur; i++) {
        const key = WRAPPER_KEYS.find((k) => cur[k] && cur[k].message)
        if (!key) break
        cur = cur[key].message
    }
    return cur
}

let handler = async (m, { conn, text }) => {
    try {
        const caption = (text || '').trim()
        let inner = null

        // Reply to media → re-wrap the quoted media object verbatim.
        const orig = typeof m.getQuotedObj === 'function' ? m.getQuotedObj() : null
        const quotedMsg = unwrapMessage(orig && orig.message)
        const mediaKey = quotedMsg && MEDIA_KEYS.find((k) => quotedMsg[k])
        if (mediaKey) {
            const media = { ...quotedMsg[mediaKey] }
            delete media.contextInfo
            if (media.viewOnce) delete media.viewOnce
            if (caption && (mediaKey === 'imageMessage' || mediaKey === 'videoMessage' || mediaKey === 'documentMessage')) {
                media.caption = caption.slice(0, 1024)
            }
            inner = { [mediaKey]: media }
        } else {
            const body = caption || (m.quoted && m.quoted.text ? String(m.quoted.text).trim() : '')
            if (!body) {
                return m.reply('🙈 *سبويلر* — رسالة مخبية, كتتحل بالضغط عليها\n\n◦ .spoiler <النص>\n◦ رد على صورة/فيديو/صوت بـ .spoiler\n◦ رد على رسالة نصية بـ .spoiler')
            }
            inner = { extendedTextMessage: { text: body.slice(0, 4000) } }
        }

        await sendSpoiler(conn, m.chat, inner)
    } catch (e) {
        console.log('[spoiler] error:', e && e.message)
        return m.reply('❌ ما قدرتش نصيفط السبويلر. عاود المحاولة.')
    }
}

handler.help = ['spoiler']
handler.tags = ['airich']
handler.command = /^(spoiler|سبويلر)$/i

export { sendSpoiler }
export default handler
