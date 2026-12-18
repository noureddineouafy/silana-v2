// .pdf — PDF tools (2026-12-06, user pick #12 from the 40-feature list):
//   .pdf          start a 10-minute collection session
//   (send PDF files and/or images — they are added in arrival order)
//   .pdf go       merge everything into ONE PDF and send it back
//   .pdf cancel   drop the session
// Replying to a PDF/image with .pdf starts the session with that file
// as the first item. Merging uses pdfunite (poppler, on this host);
// images become one-page PDFs through a small built-in JPEG embedder
// (sharp re-encodes to JPEG first). Guards: max 10 files, 20MB each,
// 60MB total, one build per sender at a time.
import { execFile } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'

const SESSION_MS = 10 * 60 * 1000
const MAX_FILES = 10
const MAX_FILE = 20 * 1024 * 1024
const MAX_TOTAL = 60 * 1024 * 1024
const sessions = new Map()
const busy = new Set()

function run(cmd, args, timeoutMs) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs || 60000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ err, stdout: String(stdout || ''), stderr: String(stderr || '') })
    })
  })
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((resolve) => setTimeout(() => resolve(null), ms)),
  ])
}

function mimeOf(obj) {
  if (!obj) return ''
  const inner = obj.msg || obj
  if (typeof inner.mimetype === 'string') return inner.mimetype
  if (obj.mediaMessage) {
    const t = Object.keys(obj.mediaMessage)[0] || ''
    if (/pdf/i.test(t)) return 'application/pdf'
    if (/image/i.test(t)) return 'image/jpeg'
  }
  const mt = obj.mtype || obj.mediaType || ''
  if (/document/i.test(mt)) return 'application/pdf'
  if (/image/i.test(mt)) return 'image/jpeg'
  return ''
}

// Download media from a message object (self or quoted), hard-budgeted.
async function downloadFrom(m, conn, target) {
  const attempts = []
  if (target && typeof target.download === 'function') {
    attempts.push({ ms: 20000, fn: () => target.download() })
  }
  if (target && target.mediaMessage && typeof conn.downloadM === 'function') {
    attempts.push({
      ms: 15000,
      fn: () => {
        const t = Object.keys(target.mediaMessage)[0]
        if (!t) throw new Error('no media type')
        return conn.downloadM(target.mediaMessage[t], t.replace(/message/i, ''))
      },
    })
  }
  // The original stored message (fresh refs) when quoting.
  if (m && target !== m) {
    try {
      const orig = typeof m.getQuotedObj === 'function' ? m.getQuotedObj() : null
      if (orig && typeof orig.download === 'function') {
        attempts.unshift({ ms: 20000, fn: () => orig.download() })
      }
    } catch (e) {}
  }
  for (const a of attempts) {
    try {
      const b = await withTimeout(Promise.resolve().then(a.fn), a.ms)
      if (b && b.length) return Buffer.from(b)
    } catch (e) {}
  }
  return null
}

// One JPEG -> one-page PDF (minimal writer, DCTDecode XObject).
export function jpegToPdf(jpegBuf, widthPx, heightPx) {
  const W = Math.max(1, Math.round(widthPx * 0.75))
  const H = Math.max(1, Math.round(heightPx * 0.75))
  const content = Buffer.from(`q\n${W} 0 0 ${H} 0 0 cm\n/Im0 Do\nQ\n`, 'ascii')
  const objects = []
  objects[1] = Buffer.from('<< /Type /Catalog /Pages 2 0 R >>', 'ascii')
  objects[2] = Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>', 'ascii')
  objects[3] = Buffer.from(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`, 'ascii')
  const imgHead = Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${widthPx} /Height ${heightPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBuf.length} >>\nstream\n`, 'ascii')
  objects[4] = Buffer.concat([imgHead, jpegBuf, Buffer.from('\nendstream', 'ascii')])
  const contHead = Buffer.from(`<< /Length ${content.length} >>\nstream\n`, 'ascii')
  objects[5] = Buffer.concat([contHead, content, Buffer.from('\nendstream', 'ascii')])
  const chunks = []
  const offsets = [0]
  let pos = 0
  const push = (b) => { chunks.push(b); pos += b.length }
  push(Buffer.from('%PDF-1.4\n', 'ascii'))
  for (let i = 1; i <= 5; i++) {
    offsets[i] = pos
    push(Buffer.from(`${i} 0 obj\n`, 'ascii'))
    push(objects[i])
    push(Buffer.from('\nendobj\n', 'ascii'))
  }
  const xrefPos = pos
  let xref = `xref\n0 6\n0000000000 65535 f \n`
  for (let i = 1; i <= 5; i++) xref += String(offsets[i]).padStart(10, '0') + ' 00000 n \n'
  xref += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`
  push(Buffer.from(xref, 'ascii'))
  return Buffer.concat(chunks)
}

async function imageToPdf(buf) {
  const sharp = (await import('sharp')).default
  const meta = await sharp(buf).metadata()
  const jpeg = await sharp(buf).jpeg({ quality: 88 }).toBuffer()
  return jpegToPdf(jpeg, meta.width || 800, meta.height || 1000)
}

// Build the merged PDF from session items [{kind:'pdf'|'image', buf}].
export async function buildMergedPdf(items) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdftools-'))
  try {
    const parts = []
    for (let i = 0; i < items.length; i++) {
      const it = items[i]
      const p = path.join(dir, 'part' + i + '.pdf')
      if (it.kind === 'pdf') fs.writeFileSync(p, it.buf)
      else fs.writeFileSync(p, await imageToPdf(it.buf))
      parts.push(p)
    }
    const out = path.join(dir, 'merged.pdf')
    const r = await run('pdfunite', [...parts, out], 90000)
    if (r.err || !fs.existsSync(out)) throw new Error('pdfunite failed: ' + (r.stderr || (r.err && r.err.message) || ''))
    return fs.readFileSync(out)
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch (e) {}
  }
}

function sessionKey(m, ctx) {
  return m.chat + '|' + String((ctx && ctx.sender) || m.sender || '')
}

function getSession(key) {
  const s = sessions.get(key)
  if (!s) return null
  if (Date.now() - s.started > SESSION_MS) { sessions.delete(key); return null }
  return s
}

async function addItem(m, ctx, s, buf, mime) {
  const kind = mime === 'application/pdf' ? 'pdf' : 'image'
  if (buf.length > MAX_FILE) return 'big'
  const total = s.items.reduce((a, i) => a + i.buf.length, 0) + buf.length
  if (total > MAX_TOTAL) return 'total'
  if (s.items.length >= MAX_FILES) return 'many'
  s.items.push({ kind, buf })
  return 'ok'
}

let handler = async function (m, ctx) {
  const conn = ctx.conn
  const sub = String(ctx.text || '').trim().toLowerCase()
  const key = sessionKey(m, ctx)
  try {
    if (sub === 'cancel' || sub === 'الغاء' || sub === 'إلغاء') {
      sessions.delete(key)
      return conn.sendMessage(m.chat, { text: '🗑️ تسدّات جلسة PDF.' }, { quoted: m })
    }
    if (sub === 'go' || sub === 'done' || sub === 'صافي') {
      const s = getSession(key)
      if (!s || !s.items.length) return conn.sendMessage(m.chat, { text: '📄 ما كاين حتى ملف. بدا بـ *.pdf* و صيفط الملفات.' }, { quoted: m })
      if (s.items.length === 1 && s.items[0].kind === 'pdf') {
        sessions.delete(key)
        return conn.sendMessage(m.chat, { text: '📄 عندك غير ملف PDF واحد — الدمج خاصو على الأقل جوج ملفات ولا صور.' }, { quoted: m })
      }
      if (busy.has(key)) return conn.sendMessage(m.chat, { text: '⏳ الدمج خدام…' }, { quoted: m })
      busy.add(key)
      sessions.delete(key)
      try {
        await conn.sendMessage(m.chat, { text: '⏳ كندمج ' + s.items.length + ' ملفات…' }, { quoted: m })
        const merged = await buildMergedPdf(s.items)
        return conn.sendMessage(m.chat, {
          document: merged,
          mimetype: 'application/pdf',
          fileName: 'silana-merged.pdf',
          caption: '📄 تم الدمج ✔ (' + s.items.length + ' ملفات)',
        }, { quoted: m })
      } catch (e) {
        return conn.sendMessage(m.chat, { text: '❌ وقع مشكل فالدمج: ' + (e && e.message ? e.message : e) }, { quoted: m })
      } finally {
        busy.delete(key)
      }
    }
    // start (or show status)
    let s = getSession(key)
    if (!s) {
      s = { started: Date.now(), items: [] }
      sessions.set(key, s)
      // A quoted PDF/image becomes the first item.
      const q = m.quoted || null
      if (q) {
        const mime = mimeOf(q)
        if (mime === 'application/pdf' || mime.startsWith('image/')) {
          const buf = await downloadFrom(m, conn, q)
          if (buf) {
            const r = await addItem(m, ctx, s, buf, mime)
            if (r === 'ok') {
              return conn.sendMessage(m.chat, { text: '📄 بدات الجلسة و تزاد الملف اللول ✔\nصيفط ملفات/صور خرين، و ملي تسالي كتب *.pdf go*' }, { quoted: m })
            }
          }
        }
      }
      return conn.sendMessage(m.chat, { text: '📄 بدات جلسة PDF (10 دقايق).\nصيفط دابا ملفات PDF و/ولا صور — غادي يتزادو بالترتيب.\nملي تسالي كتب *.pdf go* للدمج، و *.pdf cancel* للإلغاء.' }, { quoted: m })
    }
    return conn.sendMessage(m.chat, { text: '📄 الجلسة خدامة: عندك ' + s.items.length + ' ملفات. كمّل ولا كتب *.pdf go*.' }, { quoted: m })
  } catch (e) {
    return conn.sendMessage(m.chat, { text: '❌ وقع مشكل: ' + (e && e.message ? e.message : e) }, { quoted: m })
  }
}

handler.before = async function (m, ctx) {
  try {
    if (!m || m.fromMe) return
    const key = m.chat + '|' + String(m.sender || '')
    const s = getSession(key)
    if (!s) return
    const mime = mimeOf(m)
    if (mime !== 'application/pdf' && !mime.startsWith('image/')) return
    // Do not swallow the .pdf command messages themselves.
    const txt = String((m.msg && m.msg.caption) || m.text || '')
    if (/^\s*\.?pdf\b/i.test(txt)) return
    const conn = (ctx && ctx.conn) || global.conn
    if (!conn) return
    const buf = await downloadFrom(m, conn, m)
    if (!buf) return
    const r = await addItem(m, ctx, s, buf, mime)
    if (r === 'ok') {
      await conn.sendMessage(m.chat, { text: '📄 تزاد الملف (' + s.items.length + '/' + MAX_FILES + ') ✔ — كمّل ولا كتب *.pdf go*' }, { quoted: m })
    } else if (r === 'big') {
      await conn.sendMessage(m.chat, { text: '⚠️ هاد الملف كبير بزاف (الحد 20MB) — تخطّيتو.' }, { quoted: m })
    } else if (r === 'many' || r === 'total') {
      await conn.sendMessage(m.chat, { text: '⚠️ وصلتي للحد ديال الجلسة — كتب *.pdf go* للدمج.' }, { quoted: m })
    }
  } catch (e) {}
}

handler.help = ['pdf']
handler.tags = ['tools']
handler.command = /^(pdf|pdftools|بي_دي_اف)$/i

export default handler
