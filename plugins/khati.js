// .خطي / .khati — handwriting page (2026-12-06, user pick #7):
//   .خطي <text>            -> the text rendered as handwriting on a
//   reply to a text + .خطي    ruled notebook page (Aref Ruqaa — the
//                             ruqaa style taught in Moroccan schools —
//                             dark-blue "pen" ink, red margin line).
// RENDERING LESSON (verified 2026-12-06): this host's ffmpeg drawtext
// CANNOT shape Aref Ruqaa / Rakkas / Scheherazade (tofu boxes, reversed
// glyphs, repeated wrong glyph) although their cmaps are fine — only
// Amiri survives drawtext. Pango (sharp/libvips) shapes all of them
// perfectly, so the page is rendered by a child node process whose
// FONTCONFIG_FILE points at the plugin's own font dir (process-wide
// env would leak into other plugins' sharp calls).
import { execFile } from 'child_process'
import { promisify } from 'util'
import fs from 'fs'
import path from 'path'

const execFileP = promisify(execFile)
const FONT_URL = 'https://raw.githubusercontent.com/google/fonts/main/ofl/arefruqaa/ArefRuqaa-Regular.ttf'
const FONT_DIR = path.join(process.cwd(), 'tmp', 'khati-fonts')
const FONT_FILE = path.join(FONT_DIR, 'ArefRuqaa-Regular.ttf')
const CONF_FILE = path.join(FONT_DIR, 'fonts.conf')
let fontPromise = null

function fetchT(url, ms) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), ms || 60000)
  return fetch(url, { signal: ctrl.signal }).then(
    (r) => { clearTimeout(timer); return r },
    (e) => { clearTimeout(timer); throw e }
  )
}

function ensureFont() {
  if (!fontPromise) {
    fontPromise = (async () => {
      fs.mkdirSync(FONT_DIR, { recursive: true })
      if (!fs.existsSync(FONT_FILE) || fs.statSync(FONT_FILE).size < 50000) {
        const res = await fetchT(FONT_URL, 60000)
        if (!res.ok) throw new Error('font http ' + res.status)
        const buf = Buffer.from(await res.arrayBuffer())
        if (buf.length < 50000) throw new Error('font file invalid')
        fs.writeFileSync(FONT_FILE, buf)
      }
      const conf = '<?xml version="1.0"?>\n<fontconfig>\n  <dir>' + FONT_DIR + '</dir>\n  <cachedir>' + path.join(FONT_DIR, 'cache') + '</cachedir>\n</fontconfig>\n'
      fs.writeFileSync(CONF_FILE, conf)
      return FONT_FILE
    })()
  }
  return fontPromise
}

function wrapLines(text, perLine, maxLines) {
  const words = String(text || '').split(/\s+/).filter(Boolean)
  const lines = []
  let cur = ''
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > perLine && cur) {
      lines.push(cur); cur = w
      if (lines.length >= maxLines) return { lines, truncated: true }
    } else cur = cur ? cur + ' ' + w : w
  }
  if (cur && lines.length < maxLines) lines.push(cur)
  else if (cur) return { lines, truncated: true }
  return { lines, truncated: false }
}

function escXml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

const PAGE_W = 1240
const PAGE_H = 1754
const LINE_H = 68
const TOP = 150
const MARGIN_X = 110

const CHILD_CODE = [
  "import sharp from 'sharp'",
  "import fs from 'fs'",
  'const svg = fs.readFileSync(process.argv[1], \'utf8\')',
  'await sharp(Buffer.from(svg)).jpeg({ quality: 88 }).toFile(process.argv[2])',
  "console.log('rendered')",
].join('\n')

export async function renderHandwriting(text) {
  await ensureFont()
  const perLine = 34
  const maxLines = Math.floor((PAGE_H - TOP - 80) / LINE_H)
  const { lines, truncated } = wrapLines(text, perLine, maxLines)
  if (!lines.length) throw new Error('empty text')

  let rules = ''
  for (let y = TOP; y < PAGE_H - 60; y += LINE_H) {
    rules += '<line x1="40" y1="' + y + '" x2="' + (PAGE_W - 40) + '" y2="' + y + '" stroke="#9db8e8" stroke-width="2"/>'
  }
  const marginX = PAGE_W - MARGIN_X
  const textX = PAGE_W - MARGIN_X - 30
  const texts = lines.map((ln, i) => {
    const y = TOP + i * LINE_H - 10
    return '<text x="' + textX + '" y="' + y + '" font-family="Aref Ruqaa" font-size="47" fill="#1a237e" text-anchor="end">' + escXml(ln) + '</text>'
  }).join('')
  const svg = '<svg width="' + PAGE_W + '" height="' + PAGE_H + '" xmlns="http://www.w3.org/2000/svg">' +
    '<rect width="100%" height="100%" fill="#fdfdf8"/>' + rules +
    '<line x1="' + marginX + '" y1="0" x2="' + marginX + '" y2="' + PAGE_H + '" stroke="#e88a8a" stroke-width="3"/>' +
    texts + '</svg>'

  const dir = path.join(process.cwd(), 'tmp')
  fs.mkdirSync(dir, { recursive: true })
  const stamp = Date.now() + '-' + Math.floor(Math.random() * 1e4)
  const svgF = path.join(dir, 'khati-' + stamp + '.svg')
  const outF = path.join(dir, 'khati-' + stamp + '.jpg')
  try {
    fs.writeFileSync(svgF, svg)
    await execFileP(process.execPath, ['--input-type=module', '-e', CHILD_CODE, svgF, outF], {
      timeout: 90000,
      cwd: process.cwd(),
      env: { ...process.env, FONTCONFIG_FILE: CONF_FILE },
    })
    return { jpg: fs.readFileSync(outF), lines: lines.length, truncated }
  } finally {
    try { fs.unlinkSync(svgF) } catch (e) {}
    try { fs.unlinkSync(outF) } catch (e) {}
  }
}

const inflight = new Set()

let handler = async function (m, ctx) {
  const conn = ctx.conn
  const key = m.chat + '|' + String(ctx.sender || m.sender || '')
  let text = String(ctx.text || '').trim()
  if (!text && m.quoted && typeof m.quoted.text === 'string') text = m.quoted.text.trim()
  if (!text) {
    return conn.sendMessage(m.chat, { text: '✍️ كتب النص: *.خطي <النص>* ولا رد على رسالة نصية بـ *.خطي*' }, { quoted: m })
  }
  if (text.length > 1500) text = text.slice(0, 1500)
  if (inflight.has(key)) return conn.sendMessage(m.chat, { text: '⏳ الكتابة خدامة…' }, { quoted: m })
  inflight.add(key)
  try {
    await conn.sendMessage(m.chat, { text: '✍️ كنكتبه ليك بخط اليد…' }, { quoted: m })
    const r = await renderHandwriting(text)
    return conn.sendMessage(m.chat, {
      image: r.jpg,
      caption: '✍️ ها هو مكتوب بخط اليد' + (r.truncated ? ' (النص طويل — تكتب غير جزء منو)' : ''),
    }, { quoted: m })
  } catch (e) {
    return conn.sendMessage(m.chat, {
      text: '❌ وقع مشكل فالكتابة.' + (ctx.isOwner ? '\n🔧 ' + (e.message || e) : ''),
    }, { quoted: m })
  } finally {
    inflight.delete(key)
  }
}

handler.help = ['خطي', 'khati']
handler.tags = ['tools', 'fun']
handler.command = /^(khati|خطي|اكتبلي)$/i

export default handler
