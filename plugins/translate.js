// .translate — plain text translation (2026-12-27, user order).
// .translate <text>            -> Arabic (default), source auto-detected
// .translate en <text>         -> target language code or name (fr, es, de...)
// Reply to a text message with .translate [lang] to translate it.
// Engines reused from .audiotranslate: Google Translate PA first,
// then Google GTX, then MyMemory. Cross-bot claim, English replies.
import fs from 'fs'
import path from 'path'
import { secret } from '../lib/secrets.js'

const PA_KEY = secret('translatePaKey')
const MAX_CHARS = 2000

const LANGS = {
  ar: 'Arabic', en: 'English', fr: 'French', es: 'Spanish', de: 'German',
  it: 'Italian', pt: 'Portuguese', tr: 'Turkish', ru: 'Russian', zh: 'Chinese',
  ja: 'Japanese', ko: 'Korean', hi: 'Hindi', ur: 'Urdu', fa: 'Persian',
  id: 'Indonesian', ms: 'Malay', nl: 'Dutch', uk: 'Ukrainian', sv: 'Swedish',
  pl: 'Polish', bn: 'Bengali', vi: 'Vietnamese', th: 'Thai',
}
const ALIASES = {
  arabic: 'ar', arabe: 'ar', english: 'en', anglais: 'en', french: 'fr',
  francais: 'fr', 'français': 'fr', spanish: 'es', espagnol: 'es',
  german: 'de', allemand: 'de', italian: 'it', portuguese: 'pt',
  turkish: 'tr', russian: 'ru', chinese: 'zh', japanese: 'ja', korean: 'ko',
  hindi: 'hi', urdu: 'ur', persian: 'fa', farsi: 'fa', indonesian: 'id',
  malay: 'ms', dutch: 'nl', ukrainian: 'uk', swedish: 'sv', polish: 'pl',
  bengali: 'bn', vietnamese: 'vi', thai: 'th',
}
function resolveLang(tok) {
  if (!tok) return null
  const t = String(tok).toLowerCase()
  if (LANGS[t]) return t
  if (ALIASES[t]) return ALIASES[t]
  const base = t.split('-')[0]
  return LANGS[base] ? base : null
}

const race = (p, ms, label) => Promise.race([
  Promise.resolve(p),
  new Promise((_, rej) => { const t = setTimeout(() => rej(new Error(label + ' timeout')), ms); if (t.unref) t.unref() }),
])

function claimOnce(m, name) {
  try {
    const id = String((m.key && m.key.id) || '').replace(/[^A-Za-z0-9_-]/g, '')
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

function decodeEntities(s) {
  return String(s)
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
}

async function fetchT(url, opts, ms) {
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), ms)
  try { return await fetch(url, { ...opts, signal: ctl.signal }) }
  finally { clearTimeout(t) }
}

async function translatePa(text, tgt) {
  if (!PA_KEY) throw new Error('pa no key')
  const clean = text.replace(/\n+/g, ' <brk> ')
  const r = await fetchT('https://translate-pa.googleapis.com/v1/translateHtml', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json+protobuf', 'x-goog-api-key': PA_KEY, 'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/112.0 Mobile Safari/537.36', 'Referer': 'https://www.amazon.com' },
    body: JSON.stringify([[[clean], 'auto', tgt], 'te_lib']),
  }, 20000)
  if (!r.ok) throw new Error('pa HTTP ' + r.status)
  const j = await r.json()
  const segs = Array.isArray(j?.[0]) ? j[0] : []
  const out = segs.map((s) => Array.isArray(s) ? s.join('') : String(s || '')).join('')
  if (!out) throw new Error('pa empty')
  const src = Array.isArray(j?.[1]) ? j[1][0] : null
  return { text: decodeEntities(out).replace(/<brk>/g, '\n').trim(), src }
}

async function translateGtx(text, tgt) {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${tgt}&dt=t&q=${encodeURIComponent(text)}`
  const r = await fetchT(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, 20000)
  if (!r.ok) throw new Error('gtx HTTP ' + r.status)
  const j = await r.json()
  const out = (j?.[0] || []).map((s) => s?.[0] || '').join('')
  if (!out) throw new Error('gtx empty')
  return { text: out.trim(), src: j?.[2] || null }
}

async function translateMyMemory(text, tgt, src) {
  if (!src || src === 'auto') throw new Error('mm needs source')
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${src}|${tgt}`
  const r = await fetchT(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, 20000)
  if (!r.ok) throw new Error('mm HTTP ' + r.status)
  const j = await r.json()
  const out = j?.responseData?.translatedText || ''
  if (!out || /MYMEMORY WARNING|INVALID|QUOTA/i.test(out)) throw new Error('mm quota/invalid')
  return { text: out.trim(), src }
}

const USAGE = '🌐 *Text Translation*\n\n• `.translate <text>` — translate to Arabic\n• `.translate en <text>` — translate to English (fr, es, de, it, tr...)\n• Reply to a message with `.translate` or `.translate fr`\n\nSource language is auto-detected. Max ' + MAX_CHARS + ' characters.'

let handler = async (m, { conn, text }) => {
  if (!claimOnce(m, 'translate')) return
  const quotedText = (m.quoted && (m.quoted.text || m.quoted.caption || m.quoted.description)) || ''
  let input = String(text || '').trim()
  let target = 'ar'
  const first = input.split(/\s+/)[0]
  const asLang = resolveLang(first)
  if (asLang && (input.length > first.length || quotedText)) {
    target = asLang
    input = input.slice(first.length).trim()
  }
  const source = input || String(quotedText).trim()
  if (!source) return race(m.reply(USAGE), 30000, 'usage reply').catch(() => {})
  if (source.length > MAX_CHARS) {
    return race(m.reply(`⚠️ Text is too long (${source.length} characters; the limit is ${MAX_CHARS}). Split it and translate each part.`), 30000, 'limit reply').catch(() => {})
  }
  const errors = []
  let result = null
  for (const [name, fn] of [['Google Translate', translatePa], ['Google GTX', translateGtx]]) {
    try { result = await fn(source, target); break }
    catch (e) { errors.push(name + ': ' + ((e && e.message) || e)) }
  }
  if (!result) {
    // Last resort needs a known source: guess Arabic vs English by script.
    const guess = /[\u0600-\u06FF]/.test(source) ? 'ar' : 'en'
    if (guess !== target) {
      try { result = await translateMyMemory(source, target, guess) }
      catch (e) { errors.push('MyMemory: ' + ((e && e.message) || e)) }
    }
  }
  if (!result || !result.text) {
    console.error('[translate] failed:', errors.join(' | ').slice(0, 300))
    return race(m.reply('❌ Translation failed right now. Please try again in a bit.'), 30000, 'error reply').catch(() => {})
  }
  const srcName = result.src && LANGS[result.src] ? LANGS[result.src] : (result.src || 'auto')
  console.log('[translate] ' + (result.src || 'auto') + ' -> ' + target + ' (' + source.length + ' chars) in ' + m.chat)
  return race(m.reply(`🌐 *Translation* (${srcName} → ${LANGS[target]})\n\n${result.text}`), 30000, 'translate reply')
    .catch((e) => console.error('[translate] reply failed:', (e && e.message) || e))
}
handler.help = ['translate']
handler.tags = ['tools']
handler.command = /^translate$/i
export default handler
