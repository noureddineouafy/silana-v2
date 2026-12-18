// .تشكيلة / .formation — football lineup graphic (2026-12-06, user
// pick #8): .تشكيلة [team] <formation> then the 11 names in order
// (goalkeeper first, then defence -> attack), separated by commas or
// new lines. Renders a portrait pitch with the players placed by the
// formation. Text is rendered through sharp/Pango (child process with
// its own FONTCONFIG_FILE — the drawtext lesson from .خطي) using
// Amiri Bold, which covers Arabic AND Latin names.
import { execFile } from 'child_process'
import { promisify } from 'util'
import fs from 'fs'
import path from 'path'

const execFileP = promisify(execFile)
const FONT_URL = 'https://raw.githubusercontent.com/google/fonts/main/ofl/amiri/Amiri-Bold.ttf'
const FONT_DIR = path.join(process.cwd(), 'tmp', 'formation-fonts')
const FONT_FILE = path.join(FONT_DIR, 'Amiri-Bold.ttf')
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
      if (!fs.existsSync(FONT_FILE) || fs.statSync(FONT_FILE).size < 100000) {
        const res = await fetchT(FONT_URL, 60000)
        if (!res.ok) throw new Error('font http ' + res.status)
        const buf = Buffer.from(await res.arrayBuffer())
        if (buf.length < 100000) throw new Error('font file invalid')
        fs.writeFileSync(FONT_FILE, buf)
      }
      const conf = '<?xml version="1.0"?>\n<fontconfig>\n  <include>/etc/fonts/fonts.conf</include>\n  <dir>' + FONT_DIR + '</dir>\n  <cachedir>' + path.join(FONT_DIR, 'cache') + '</cachedir>\n</fontconfig>\n'
      fs.writeFileSync(CONF_FILE, conf)
      return FONT_FILE
    })()
  }
  return fontPromise
}

function escXml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// Parse ".تشكيلة [team] 4-3-3 name1, name2, ..." -> {team, formation, rows, names}
export function parseLineup(raw) {
  const text = String(raw || '').trim()
  if (!text) return null
  const fm = text.match(/(\d(?:\s*-\s*\d){1,4})/)
  let formation = [4, 3, 3]
  let team = ''
  let rest = text
  if (fm) {
    formation = fm[1].split('-').map((d) => parseInt(d.trim(), 10)).filter((n) => n > 0 && n <= 6)
    team = text.slice(0, fm.index).replace(/[::\-–—]+$/, '').trim()
    rest = text.slice(fm.index + fm[1].length)
  }
  const names = rest.split(/[\n,،;؛]+/).map((s) => s.trim()).filter(Boolean)
  const need = formation.reduce((a, b) => a + b, 0) + 1
  return { team, formation, names, need }
}

const W = 1080
const H = 1500
const PITCH = { x: 56, y: 210, w: 968, h: 1210 }

export async function renderFormation(team, formation, names) {
  await ensureFont()
  const rows = []
  rows.push([names[0]]) // GK
  let idx = 1
  for (const count of formation) {
    rows.push(names.slice(idx, idx + count))
    idx += count
  }
  const yGK = PITCH.y + PITCH.h - 90
  const yFirst = PITCH.y + PITCH.h - 300
  const yLast = PITCH.y + 190
  const rowY = (r) => {
    if (r === 0) return yGK
    if (rows.length <= 2) return yFirst
    return yFirst - ((r - 1) * (yFirst - yLast)) / (rows.length - 2)
  }
  let stripes = ''
  const stripeH = PITCH.h / 8
  for (let i = 0; i < 8; i++) {
    stripes += '<rect x="' + PITCH.x + '" y="' + (PITCH.y + i * stripeH) + '" width="' + PITCH.w + '" height="' + stripeH + '" fill="' + (i % 2 ? '#2f9440' : '#278539') + '"/>'
  }
  const cx = PITCH.x + PITCH.w / 2
  const cy = PITCH.y + PITCH.h / 2
  const lines = '<g stroke="#ffffff" stroke-width="4" fill="none" opacity="0.9">' +
    '<rect x="' + PITCH.x + '" y="' + PITCH.y + '" width="' + PITCH.w + '" height="' + PITCH.h + '"/>' +
    '<line x1="' + PITCH.x + '" y1="' + cy + '" x2="' + (PITCH.x + PITCH.w) + '" y2="' + cy + '"/>' +
    '<circle cx="' + cx + '" cy="' + cy + '" r="110"/>' +
    '<rect x="' + (cx - 290) + '" y="' + PITCH.y + '" width="580" height="150"/>' +
    '<rect x="' + (cx - 290) + '" y="' + (PITCH.y + PITCH.h - 150) + '" width="580" height="150"/>' +
    '<rect x="' + (cx - 130) + '" y="' + PITCH.y + '" width="260" height="60"/>' +
    '<rect x="' + (cx - 130) + '" y="' + (PITCH.y + PITCH.h - 60) + '" width="260" height="60"/>' +
    '</g>'
  let players = ''
  rows.forEach((row, r) => {
    const y = rowY(r)
    row.forEach((name, i) => {
      const x = row.length === 1 ? cx : 170 + (i * (W - 340)) / (row.length - 1)
      const isGK = r === 0
      players += '<circle cx="' + x + '" cy="' + y + '" r="27" fill="' + (isGK ? '#FFD166' : '#ffffff') + '" stroke="#14532d" stroke-width="5"/>' +
        '<text x="' + x + '" y="' + (y + 58) + '" font-family="Amiri" font-weight="bold" font-size="31" fill="#ffffff" stroke="#14532d" stroke-width="4" paint-order="stroke" text-anchor="middle">' + escXml(String(name).slice(0, 16)) + '</text>'
    })
  })
  const title = team ? escXml(team) : 'SILANA'
  const svg = '<svg width="' + W + '" height="' + H + '" xmlns="http://www.w3.org/2000/svg">' +
    '<rect width="100%" height="100%" fill="#14532d"/>' +
    '<text x="' + (W / 2) + '" y="88" font-family="Amiri" font-weight="bold" font-size="56" fill="#FFD166" text-anchor="middle">' + title + '</text>' +
    '<text x="' + (W / 2) + '" y="152" font-family="Amiri" font-weight="bold" font-size="40" fill="#ffffff" text-anchor="middle">' + formation.join('-') + '</text>' +
    stripes + lines + players + '</svg>'

  const dir = path.join(process.cwd(), 'tmp')
  fs.mkdirSync(dir, { recursive: true })
  const stamp = Date.now() + '-' + Math.floor(Math.random() * 1e4)
  const svgF = path.join(dir, 'formation-' + stamp + '.svg')
  const outF = path.join(dir, 'formation-' + stamp + '.jpg')
  const CHILD_CODE = [
    "import sharp from 'sharp'",
    "import fs from 'fs'",
    "const svg = fs.readFileSync(process.argv[1], 'utf8')",
    "await sharp(Buffer.from(svg)).jpeg({ quality: 90 }).toFile(process.argv[2])",
    "console.log('rendered')",
  ].join('\n')
  try {
    fs.writeFileSync(svgF, svg)
    await execFileP(process.execPath, ['--input-type=module', '-e', CHILD_CODE, svgF, outF], {
      timeout: 90000,
      cwd: process.cwd(),
      env: { ...process.env, FONTCONFIG_FILE: CONF_FILE },
    })
    return fs.readFileSync(outF)
  } finally {
    try { fs.unlinkSync(svgF) } catch (e) {}
    try { fs.unlinkSync(outF) } catch (e) {}
  }
}

const inflight = new Set()
const USAGE = '⚽ هاكيفاش: *.تشكيلة المغرب 4-3-3* و من بعد الأسامي بالترتيب (الحارس أولاً) مفصولين بفواصل ولا سطور.\nمثال:\n.تشكيلة المغرب 4-3-3\nبونو\nحكيمي، أكرد، سايس، مزراوي\nأمرابط، أوناحي، خنوس\nزياش، النصيري، دياز'

let handler = async function (m, ctx) {
  const conn = ctx.conn
  const key = m.chat + '|' + String(ctx.sender || m.sender || '')
  const parsed = parseLineup(ctx.text || '')
  if (!parsed || !parsed.names.length) {
    return conn.sendMessage(m.chat, { text: USAGE }, { quoted: m })
  }
  if (parsed.names.length !== parsed.need) {
    return conn.sendMessage(m.chat, {
      text: '⚽ التشكيلة ' + parsed.formation.join('-') + ' خاصها ' + parsed.need + ' لاعب (مع الحارس)، و نتا عطيتيني ' + parsed.names.length + '.\n' + USAGE,
    }, { quoted: m })
  }
  if (inflight.has(key)) return conn.sendMessage(m.chat, { text: '⏳ التشكيلة خدامة…' }, { quoted: m })
  inflight.add(key)
  try {
    await conn.sendMessage(m.chat, { text: '⚽ كنرسم التشكيلة…' }, { quoted: m })
    const jpg = await renderFormation(parsed.team, parsed.formation, parsed.names)
    return conn.sendMessage(m.chat, {
      image: jpg,
      caption: '⚽ ' + (parsed.team || 'التشكيلة') + ' — ' + parsed.formation.join('-'),
    }, { quoted: m })
  } catch (e) {
    return conn.sendMessage(m.chat, {
      text: '❌ وقع مشكل فرسم التشكيلة.' + (ctx.isOwner ? '\n🔧 ' + (e.message || e) : ''),
    }, { quoted: m })
  } finally {
    inflight.delete(key)
  }
}

handler.help = ['تشكيلة', 'formation']
handler.tags = ['fun', 'sport']
handler.command = /^(formation|تشكيلة|تشكيله)$/i

export default handler
