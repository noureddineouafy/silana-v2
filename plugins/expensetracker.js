// .expensetracker — OWNER ONLY expense log: add by text or voice note,
// monthly summary and category chart, undo last entry.
// Data lives in one shared store (SILANA_SHARED_DIR, else ./data) so
// entries never fork between bots. Voice logging needs ffmpeg on PATH and
// a chromiumSpeechKey in secrets.json (see lib/secrets.js).
// English-only command and replies; Arabic/French input is still
// understood when logging an expense. Owner-only: isOwner comes from
// the bot config (global.owner), never a hardcoded number.
import fs from 'node:fs'
import crypto from 'node:crypto'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { secret } from '../lib/secrets.js'

const STORE_DIR = process.env.SILANA_SHARED_DIR || path.join(process.cwd(), 'data')
const STORE = path.join(STORE_DIR, 'expenses.json')
const LOCK = path.join(STORE_DIR, 'expenses.lock')

function claimOnce(m, name, text) {
    try {
        let id = String((m.key && m.key.id) || '').replace(/[^A-Za-z0-9_-]/g, '')
        if (!id) id = crypto.createHash('sha1').update('chat:' + m.chat + '|sender:' + m.sender + '|' + ((text || '').trim() || 'expensetracker')).digest('hex')
        const dir = path.join(process.env.SILANA_SHARED_DIR || path.join(process.cwd(), 'data'), 'claims', name)
        fs.mkdirSync(dir, { recursive: true })
        try { fs.mkdirSync(path.join(dir, id)); return true } catch (e) {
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
    } catch (e) { return true }
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms))
async function withStore(fn) {
    fs.mkdirSync(STORE_DIR, { recursive: true })
    let locked = false
    for (let i = 0; i < 50 && !locked; i++) {
        try { fs.mkdirSync(LOCK); locked = true } catch (e) {
            try { if (Date.now() - fs.statSync(LOCK).mtimeMs > 30000) fs.rmdirSync(LOCK) } catch (e2) {}
            await sleep(100)
        }
    }
    if (!locked) throw new Error('store busy')
    try {
        let data = { entries: [] }
        try { data = JSON.parse(fs.readFileSync(STORE, 'utf8')) } catch (e) {}
        if (!Array.isArray(data.entries)) data.entries = []
        const result = fn(data)
        const tmp = STORE + '.tmp-' + process.pid
        fs.writeFileSync(tmp, JSON.stringify(data, null, 1))
        fs.renameSync(tmp, STORE)
        return result
    } finally {
        try { fs.rmdirSync(LOCK) } catch (e) {}
    }
}

const CATEGORIES = [
    ['Food', /coffee|cafe|restaurant|food|lunch|dinner|breakfast|grocer|market|bread|pizza|burger|قهوة|مطعم|أكل|غداء|عشاء|فطور|سوق|خبز|خضرة|لحم|دجاج|سمك|حليب|nourriture|cafe|restaurant|marche/i],
    ['Transport', /taxi|bus|train|fuel|petrol|gas|car|parking|طاكسي|حافلة|قطار|بنزين|مازوط|سيارة|essence|transport/i],
    ['Shopping', /clothes|shoes|phone|shop|buy|shirt|pants|ملابس|حذاء|هاتف|شراء|قميص|سروال|vetement|chaussure/i],
    ['Bills', /rent|electric|water|internet|wifi|phone bill|invoice|كراء|كهرباء|ماء|انترنت|فاتورة|loyer|facture/i],
    ['Health', /doctor|pharmacy|medicine|hospital|طبيب|صيدلية|دواء|مستشفى|medecin|pharmacie/i],
]
function categorize(desc) {
    for (const [name, re] of CATEGORIES) if (re.test(desc)) return name
    return 'Other'
}

// "50 coffee", "coffee 50", "50.5 dh taxi" -> {amount, desc}
function parseExpense(raw) {
    const s = String(raw || '').trim()
    const m = s.match(/(\d+(?:[.,]\d{1,2})?)/)
    if (!m) return null
    const amount = parseFloat(m[1].replace(',', '.'))
    if (!isFinite(amount) || amount <= 0 || amount > 1000000) return null
    let desc = (s.slice(0, m.index) + ' ' + s.slice(m.index + m[1].length))
        .replace(/\b(dh|mad|dirham|dirhams|درهم|د\.?م\.?)\b/gi, ' ')
        .replace(/\s+/g, ' ').trim()
    if (!desc) desc = 'expense'
    return { amount: Math.round(amount * 100) / 100, desc: desc.slice(0, 80) }
}

const fmt = (n) => (Math.round(n * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })
const monthKey = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

function monthEntries(entries, key) {
    return entries.filter(e => monthKey(new Date(e.at)) === key)
}
function summaryText(entries, key) {
    const list = monthEntries(entries, key)
    const [y, mo] = key.split('-').map(Number)
    const title = MONTHS[mo - 1] + ' ' + y
    if (!list.length) return { list, text: '💰 *Expenses — ' + title + '*\n\nNo expenses logged this month.' }
    const total = list.reduce((a, e) => a + e.amount, 0)
    const byCat = {}
    for (const e of list) byCat[e.category] = (byCat[e.category] || 0) + e.amount
    const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1])
    let text = '💰 *Expenses — ' + title + '*\n\nTotal: *' + fmt(total) + ' MAD* (' + list.length + ' entries)\n'
    for (const [cat, sum] of cats) text += '▸ ' + cat + ': ' + fmt(sum) + ' MAD (' + Math.round(sum / total * 100) + '%)\n'
    text += '\nLatest:\n'
    for (const e of list.slice(-5).reverse()) {
        text += '• ' + fmt(e.amount) + ' MAD — ' + e.desc + ' (' + e.category + ')\n'
    }
    return { list, text: text.trim(), total, cats }
}

async function chartPng(entries, key) {
    const { list, total, cats } = summaryText(entries, key)
    if (!list.length) return null
    const [y, mo] = key.split('-').map(Number)
    const W = 900, rowH = 64, H = 150 + cats.length * rowH + 30
    const max = Math.max(...cats.map(c => c[1]))
    const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    let rows = ''
    cats.forEach(([cat, sum], i) => {
        const y0 = 150 + i * rowH
        const bw = Math.max(8, Math.round((sum / max) * 520))
        rows += '<text x="40" y="' + (y0 + 28) + '" font-size="30" fill="#222">' + esc(cat) + '</text>' +
            '<rect x="240" y="' + y0 + '" width="' + bw + '" height="38" rx="8" fill="#1faa59"/>' +
            '<text x="' + (255 + bw) + '" y="' + (y0 + 28) + '" font-size="28" fill="#222">' + fmt(sum) + ' MAD</text>'
    })
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '">' +
        '<rect width="100%" height="100%" fill="#ffffff"/>' +
        '<text x="40" y="62" font-size="42" font-weight="bold" fill="#111">Expenses — ' + MONTHS[mo - 1] + ' ' + y + '</text>' +
        '<text x="40" y="112" font-size="32" fill="#444">Total: ' + fmt(total) + ' MAD · ' + list.length + ' entries</text>' +
        rows + '</svg>'
    const sharp = (await import('sharp')).default
    return sharp(Buffer.from(svg)).png().toBuffer()
}

// Free transcription route, same as audiototxt.js (Google Speech, ar-MA).
async function transcribeVoice(m, conn) {
    const q = m.quoted
    const mime = (q && (q.mimetype || (q.msg || {}).mimetype)) || ''
    if (!/^audio\//.test(mime)) return null
    const raceDl = (p) => Promise.race([Promise.resolve(p), new Promise((_, rej) => setTimeout(() => rej(new Error('download timeout')), 45000))])
    let buf
    try { buf = await raceDl(q.download()) } catch (e) {}
    if (!buf?.length) { try { buf = await raceDl(conn.downloadMediaMessage(q)) } catch (e) {} }
    if (!buf?.length) throw new Error('Could not download the voice note')
    const dir = path.join(process.cwd(), 'tmp')
    fs.mkdirSync(dir, { recursive: true })
    const stamp = Date.now() + '-' + Math.floor(Math.random() * 1e6)
    const inF = path.join(dir, 'exp-' + stamp + '.bin')
    const outF = path.join(dir, 'exp-' + stamp + '.flac')
    try {
        fs.writeFileSync(inF, buf)
        await new Promise((resolve, reject) => {
            execFile('ffmpeg', ['-y', '-v', 'error', '-i', inF, '-ar', '16000', '-ac', '1', outF],
                { timeout: 30000 }, (err) => err ? reject(err) : resolve())
        })
        const flac = fs.readFileSync(outF)
        const ctrl = new AbortController()
        const timer = setTimeout(() => ctrl.abort(), 30000)
        let res
        try {
            res = await fetch('https://www.google.com/speech-api/v2/recognize?output=json&lang=ar-MA&key=' + secret('chromiumSpeechKey') + '&pfilter=0', {
                method: 'POST',
                headers: { 'Content-Type': 'audio/x-flac; rate=16000' },
                body: flac,
                signal: ctrl.signal,
            })
        } finally { clearTimeout(timer) }
        if (!res.ok) throw new Error('Speech service HTTP ' + res.status)
        const body = await res.text()
        for (const line of body.split('\n')) {
            if (!line.trim()) continue
            try {
                const alt = JSON.parse(line)?.result?.[0]?.alternative?.[0]?.transcript
                if (alt) return alt
            } catch (e) {}
        }
        return ''
    } finally {
        try { fs.unlinkSync(inF) } catch (e) {}
        try { fs.unlinkSync(outF) } catch (e) {}
    }
}

const HELP = '💰 *Expense Tracker* (owner only)\n\n' +
    '▸ `.expensetracker 50 coffee` — log an expense\n' +
    '▸ Reply to a voice note with `.expensetracker` — log by voice\n' +
    '▸ `.expensetracker month` — this month summary\n' +
    '▸ `.expensetracker chart` — category chart image\n' +
    '▸ `.expensetracker list` — latest entries\n' +
    '▸ `.expensetracker undo` — delete the last entry'

let handler = async (m, { conn, text, isOwner }) => {
    if (!claimOnce(m, 'expensetracker', text)) return
    if (!isOwner) return m.reply('🔒 This command is for the owner only.')
    const arg = String(text || '').trim()
    const sub = arg.toLowerCase().split(/\s+/)[0]
    try {
        if (!arg && m.quoted && /^audio\//.test(m.quoted.mimetype || (m.quoted.msg || {}).mimetype || '')) {
            const heard = await transcribeVoice(m, conn)
            if (!heard) return m.reply('🤔 I could not understand that voice note. Say the amount and what it was for, e.g. "50 coffee".')
            const parsed = parseExpense(heard)
            if (!parsed) return m.reply('❌ I heard "' + heard.slice(0, 80) + '" but found no amount in it. Try ".expensetracker 50 coffee".')
            const entry = await withStore(data => {
                const e = { at: Date.now(), amount: parsed.amount, desc: parsed.desc, category: categorize(parsed.desc) }
                data.entries.push(e)
                return e
            })
            return m.reply('✅ Logged: *' + fmt(entry.amount) + ' MAD* — ' + entry.desc + ' (' + entry.category + ')')
        }
        if (!arg || sub === 'help') return m.reply(HELP)
        if (sub === 'undo' || sub === 'delete') {
            const removed = await withStore(data => data.entries.pop() || null)
            if (!removed) return m.reply('💰 Nothing to delete — the log is empty.')
            return m.reply('🗑️ Deleted: *' + fmt(removed.amount) + ' MAD* — ' + removed.desc + ' (' + removed.category + ')')
        }
        if (sub === 'list') {
            const entries = await withStore(data => data.entries.slice())
            if (!entries.length) return m.reply('💰 No expenses logged yet.')
            let out = '💰 *Latest expenses*\n\n'
            for (const e of entries.slice(-10).reverse()) {
                out += '• ' + new Date(e.at).toISOString().slice(0, 10) + ' — ' + fmt(e.amount) + ' MAD — ' + e.desc + ' (' + e.category + ')\n'
            }
            return m.reply(out.trim())
        }
        if (sub === 'month' || sub === 'summary' || sub === 'chart') {
            const wanted = arg.split(/\s+/)[1]
            const key = /^\d{4}-\d{2}$/.test(wanted || '') ? wanted : monthKey(new Date())
            const entries = await withStore(data => data.entries.slice())
            const { text: summary } = summaryText(entries, key)
            if (sub === 'chart') {
                try {
                    const png = await chartPng(entries, key)
                    if (png?.length) {
                        await conn.sendMessage(m.chat, { image: png, caption: summary }, { quoted: m })
                        return
                    }
                } catch (e) { console.error('[expensetracker chart]', e?.message || e) }
            }
            return m.reply(summary)
        }
        const parsed = parseExpense(arg.replace(/^add\s+/i, ''))
        if (!parsed) return m.reply('❌ I need an amount and a description, e.g. `.expensetracker 50 coffee`.\n\n' + HELP)
        const entry = await withStore(data => {
            const e = { at: Date.now(), amount: parsed.amount, desc: parsed.desc, category: categorize(parsed.desc) }
            data.entries.push(e)
            return e
        })
        const entries = await withStore(data => data.entries.slice())
        const { total } = summaryText(entries, monthKey(new Date()))
        return m.reply('✅ Logged: *' + fmt(entry.amount) + ' MAD* — ' + entry.desc + ' (' + entry.category + ')\nThis month so far: *' + fmt(total) + ' MAD*')
    } catch (e) {
        console.error('[expensetracker]', e?.message || e)
        return m.reply('❌ Expense tracker error: ' + String(e?.message || e).slice(0, 120))
    }
}
handler.help = ['expensetracker']
handler.tags = ['owner']
handler.command = /^expensetracker$/i
export default handler
