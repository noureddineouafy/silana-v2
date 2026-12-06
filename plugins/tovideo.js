// .tovideo — convert a sticker to a video (2026-12-06, user request:
// 'تحويل ملصق لفيديو'). Reply to a sticker with .tovideo:
//   • animated WebP sticker -> MP4 with the animation preserved
//   • static WebP sticker   -> 3-second MP4 of the image
//   • an image              -> 3-second MP4 of the image
// ffmpeg does the encoding, but this build's WebP decoder cannot read
// ANIMATED WebP at all ('image data not found' even on files ffmpeg
// itself encoded — verified 2026-12-06). sharp (already in the app
// for .collage) reads animated WebP fine, so animated stickers go
// WebP -> GIF via sharp, then GIF -> MP4 via ffmpeg.
//
// HANG FIX 2026-12-06: a forwarded sticker replied with .tovideo left
// the bot silent for 91s then errored. Root cause: baileys'
// getHttpStream fetch has NO timeout, and the quoted clone's media
// fetch stalled through the proxy; the handler stacked two 45s races
// (q.download then downloadM) = 91s of silence. Fix: download the
// ORIGINAL stored message first (m.getQuotedObj() -> conn.loadMessage,
// fresh media refs from when the sticker arrived), short races with a
// ~30s total acquisition budget, and hard deadlines on conversion and
// on the video send — every path now replies, nothing hangs silently.
import { execFile } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'

const MAX_INPUT = 32 * 1024 * 1024
const COOLDOWN_MS = 15000
const busy = new Set()
const lastUse = new Map()

function run(cmd, args, timeoutMs) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs || 60000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ err, stdout: String(stdout || ''), stderr: String(stderr || '') })
    })
  })
}

// Resolve null on timeout instead of rejecting; the underlying promise
// is left to settle on its own (it cannot be cancelled safely).
function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((resolve) => setTimeout(() => resolve(null), ms)),
  ])
}

// Convert a WebP/image buffer to an MP4 buffer. Exported for tests.
export async function stickerToVideoBuffer(inputBuf) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stkvid-'))
  try {
    const input = path.join(dir, 'in.bin')
    const out = path.join(dir, 'out.mp4')
    fs.writeFileSync(input, inputBuf)
    const vf = 'scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p'

    // Animation detection via sharp (ffprobe reports N/A frames for
    // animated WebP on this build). Raced: a pathological file must
    // not stall the conversion forever.
    let pages = 1
    let sharp = null
    try {
      sharp = (await import('sharp')).default
      const meta = await withTimeout(sharp(inputBuf, { animated: true }).metadata(), 15000)
      if (meta && meta.pages) pages = meta.pages
    } catch (e) {}

    if (pages > 1 && sharp) {
      try {
        const gif = await withTimeout(sharp(inputBuf, { animated: true }).gif().toBuffer(), 45000)
        if (gif && gif.length) {
          const gifPath = path.join(dir, 'in.gif')
          fs.writeFileSync(gifPath, gif)
          const r = await run('ffmpeg', ['-y', '-v', 'error', '-i', gifPath, '-vf', vf,
            '-c:v', 'libx264', '-preset', 'veryfast', '-movflags', '+faststart', '-an', out])
          if (!r.err && fs.existsSync(out)) {
            const buf = fs.readFileSync(out)
            if (buf.length) return { buf, animated: true }
          }
        }
      } catch (e) {}
    }

    if (pages > 1) {
      // Last resort: let ffmpeg try the file directly.
      const r = await run('ffmpeg', ['-y', '-v', 'error', '-i', input, '-vf', vf,
        '-c:v', 'libx264', '-preset', 'veryfast', '-movflags', '+faststart', '-an', out])
      if (!r.err && fs.existsSync(out)) {
        const buf = fs.readFileSync(out)
        if (buf.length) return { buf, animated: true }
      }
      return { buf: null, animated: true }
    }

    const r = await run('ffmpeg', ['-y', '-v', 'error', '-loop', '1', '-t', '3', '-i', input, '-vf', vf,
      '-c:v', 'libx264', '-preset', 'veryfast', '-movflags', '+faststart', '-an', out])
    if (r.err || !fs.existsSync(out)) return { buf: null, animated: false }
    const buf = fs.readFileSync(out)
    return { buf: buf.length ? buf : null, animated: false }
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch (e) {}
  }
}

// Download the quoted media with a hard total budget. Order:
//  1. the ORIGINAL stored message (fresh media refs) via getQuotedObj
//  2. the quoted clone's own download()
//  3. conn.downloadM on whichever mediaMessage is available
// Each attempt is raced short; the first success wins.
async function downloadQuotedMedia(m, conn, q) {
  let orig = null
  try { if (typeof m.getQuotedObj === 'function') orig = m.getQuotedObj() } catch (e) {}
  const attempts = []
  if (orig && typeof orig.download === 'function') {
    attempts.push({ ms: 15000, fn: () => orig.download() })
  }
  if (q && typeof q.download === 'function') {
    attempts.push({ ms: 10000, fn: () => q.download() })
  }
  const mm = (orig && orig.mediaMessage) || (q && q.mediaMessage)
  if (mm && typeof conn.downloadM === 'function') {
    attempts.push({
      ms: 10000,
      fn: () => {
        const t = Object.keys(mm)[0]
        if (!t) throw new Error('no media type')
        return conn.downloadM(mm[t], t.replace(/message/i, ''))
      },
    })
  }
  for (const a of attempts) {
    try {
      const b = await withTimeout(Promise.resolve().then(a.fn), a.ms)
      if (b && b.length) return Buffer.from(b)
    } catch (e) {}
  }
  return null
}

let handler = async function (m, ctx) {
  const conn = ctx.conn
  try {
    // m.quoted is a getter returning a JSON clone — capture ONCE
    // (serializer lessons from podcastep/stkaudio).
    const q = m.quoted || null
    if (!q) {
      return conn.sendMessage(m.chat, { text: '🎬 الاستعمال: رد على ستيكر بـ *.tovideo* و غادي نرجعو ليك فيديو.' }, { quoted: m })
    }
    // Serializer-shape detection (the chvn.js / isolate.js pattern,
    // verified live): the quoted inner content is (q.msg || q) and
    // carries the mimetype — stickers are image/webp. The raw
    // q.message.stickerMessage shape does NOT exist on the clone.
    const inner = q.msg || q
    const mime = typeof inner.mimetype === 'string' ? inner.mimetype : ''
    const qtype = q.mtype || q.mediaType || ''
    const isMedia = mime.startsWith('image/') || /sticker|image/.test(qtype) ||
      typeof q.download === 'function' || !!q.mediaMessage
    if (!isMedia) {
      return conn.sendMessage(m.chat, { text: '🎬 الاستعمال: رد على ستيكر بـ *.tovideo* و غادي نرجعو ليك فيديو.' }, { quoted: m })
    }
    const key = m.chat + '|' + String(ctx.sender || '')
    if (busy.has(key)) return conn.sendMessage(m.chat, { text: '⏳ صبر شوية، راني خدام على تحويل آخر ليك…' }, { quoted: m })
    const last = lastUse.get(key) || 0
    if (Date.now() - last < COOLDOWN_MS) return conn.sendMessage(m.chat, { text: '⏳ صبر شوية بين كل تحويل و تحويل (15 ثانية).' }, { quoted: m })
    busy.add(key)
    lastUse.set(key, Date.now())
    try {
      await conn.sendMessage(m.chat, { text: '⏳ كنحوّل الستيكر لفيديو…' }, { quoted: m })

      const input = await downloadQuotedMedia(m, conn, q)
      if (!input || !input.length) {
        return conn.sendMessage(m.chat, { text: '❌ ما قدرتش نحمّل هاد الستيكر من واتساب. عاود صيفط الستيكر نيشان و رد عليه بـ .tovideo.' }, { quoted: m })
      }
      if (input.length > MAX_INPUT) {
        return conn.sendMessage(m.chat, { text: '❌ الملف كبير بزاف (الحد 32MB).' }, { quoted: m })
      }
      const out = await withTimeout(stickerToVideoBuffer(input), 75000)
      if (!out) {
        return conn.sendMessage(m.chat, { text: '❌ التحويل خدّا وقت بزاف و تسدّ. جرّب ستيكر آخر.' }, { quoted: m })
      }
      if (!out.buf) {
        return conn.sendMessage(m.chat, { text: '❌ ما قدرتش نحوّل هاد الستيكر. جرّب ستيكر آخر.' }, { quoted: m })
      }
      const sent = await withTimeout(conn.sendMessage(m.chat, {
        video: out.buf,
        mimetype: 'video/mp4',
        caption: out.animated ? '🎬 الستيكر المتحرك ولّى فيديو ✔' : '🎬 الستيكر ولّى فيديو ✔',
      }, { quoted: m }), 60000)
      if (!sent) {
        return conn.sendMessage(m.chat, { text: '❌ الفيديو تصايب و لكن الإرسال تعلّق. عاود جرّب.' }, { quoted: m })
      }
      return sent
    } finally {
      busy.delete(key)
    }
  } catch (e) {
    return conn.sendMessage(m.chat, { text: '❌ وقع مشكل فالتحويل: ' + (e && e.message ? e.message : e) }, { quoted: m })
  }
}

handler.help = ['tovideo']
handler.tags = ['sticker']
handler.command = /^(tovideo|stickervideo|stkvideo|ملصق_فيديو)$/i

export default handler
