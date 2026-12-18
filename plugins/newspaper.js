var UA = 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 SilanaBot'
var aujCache = { at: 0, entries: [] }
var chCache = { at: 0, cover: null }
var emCache = { lastMod: '', buf: null }
function fetchT(url, ms, method) {
    var ctl = new AbortController()
    var t = setTimeout(function () { ctl.abort() }, ms || 25000)
    return fetch(url, { method: method || 'GET', signal: ctl.signal, headers: { 'User-Agent': UA } }).finally(function () { clearTimeout(t) })
}
async function fetchBuf(url, ms) {
    var r = await fetchT(url, ms)
    if (!r.ok) return null
    var buf = Buffer.from(await r.arrayBuffer())
    return buf.length > 8000 ? buf : null
}
async function aujEntries() {
    if (aujCache.entries.length && Date.now() - aujCache.at < 1800000) return aujCache.entries
    var r = await fetchT('https://aujourdhui.ma/ejournal')
    if (!r.ok) throw new Error('ejournal ' + r.status)
    var html = await r.text()
    var seen = {}, entries = [], mt
    var re = /une-(\d+)-600x829\.jpg/g
    while ((mt = re.exec(html)) !== null && entries.length < 10) {
        if (seen[mt[1]]) continue
        seen[mt[1]] = true
        var idx = html.lastIndexOf('https://', mt.index)
        var base = html.slice(idx, mt.index) + 'une-' + mt[1]
        entries.push({ issue: mt[1], full: base + '.jpg', mid: base + '-600x829.jpg' })
    }
    if (!entries.length) throw new Error('no entries')
    aujCache = { at: Date.now(), entries: entries }
    return entries
}
async function aujCover(entry) {
    var buf = await fetchBuf(entry.full)
    if (!buf) buf = await fetchBuf(entry.mid)
    return buf
}
async function challengeCover() {
    if (chCache.cover && Date.now() - chCache.at < 1800000) return chCache.cover
    var r = await fetchT('https://www.challenge.ma/')
    if (!r.ok) throw new Error('challenge ' + r.status)
    var html = await r.text()
    var mt = /(https:\/\/www\.challenge\.ma\/wp-content\/uploads\/\d{4}\/\d{2}\/challenge-n-(\d+)-couverture)-769x1024\.jpg/.exec(html)
    if (!mt) throw new Error('no cover')
    var data = { issue: mt[2], full: mt[1] + '.jpg', mid: mt[1] + '-769x1024.jpg' }
    chCache = { at: Date.now(), cover: data }
    return data
}
async function emaratPdf() {
    var head = await fetchT('https://media.emaratalyoum.com/pdf/latest.pdf', 20000, 'HEAD')
    if (!head.ok) throw new Error('emarat head ' + head.status)
    var lastMod = head.headers.get('last-modified') || ''
    var len = parseInt(head.headers.get('content-length') || '0')
    if (len > 47185920) throw new Error('too big')
    if (emCache.buf && lastMod && emCache.lastMod === lastMod) return emCache.buf
    var buf = await fetchBuf('https://media.emaratalyoum.com/pdf/latest.pdf', 180000)
    if (!buf) throw new Error('emarat download')
    emCache = { lastMod: lastMod, buf: buf }
    return buf
}
async function sendMenu(m, conn) {
    var sections = [
        { title: '🇲🇦 جرائد ومجلات مغربية', rows: [
            { title: '📰 أوجوردوي لو ماروك', description: 'غلاف عدد اليوم — جريدة يومية', id: '.newspaper aujourdhui' },
            { title: '🗂️ أعداد سابقة — أوجوردوي', description: 'آخر 10 أعداد', id: '.newspaper archive' },
            { title: '📕 مجلة تشالنج', description: 'غلاف العدد الأسبوعي الحالي', id: '.newspaper challenge' }
        ] },
        { title: '🌍 جرائد عربية', rows: [
            { title: '📰 الإمارات اليوم', description: 'العدد الكامل PDF — الإمارات', id: '.newspaper emarat' }
        ] }
    ]
    if (typeof conn.sendButton === 'function') {
        try {
            await conn.sendButton(m.chat, {
                text: '🗞️ *أغلفة الجرائد*\n\nاختار الجريدة من اللائحة وغادي يوصلك غلاف عدد اليوم 👇',
                footer: 'سيلانا — الجرائد',
                buttons: [{ name: 'single_select', buttonParamsJson: JSON.stringify({ title: '🗞️ لائحة الجرائد', sections: sections }) }]
            }, { quoted: m })
            return true
        } catch (e) {}
    }
    return false
}
let handler = async (m, { conn, text }) => {
    var arg = (text || '').trim().toLowerCase()
    if (!arg) {
        var sent = await sendMenu(m, conn)
        if (!sent) return m.reply('🗞️ *أغلفة الجرائد*\n\n🇲🇦 `.newspaper aujourdhui` — أوجوردوي لو ماروك (غلاف اليوم)\n🇲🇦 `.newspaper archive` — أعداد سابقة\n🇲🇦 `.newspaper challenge` — مجلة تشالنج\n🇦🇪 `.newspaper emarat` — الإمارات اليوم (PDF كامل)')
        return
    }
    if (arg === 'aujourdhui') {
        var entries
        try { entries = await aujEntries() } catch (e) { return m.reply('❌ موقع أوجوردوي ما كيجاوبش من الخادم دابا — عاود من بعد') }
        var buf = await aujCover(entries[0])
        if (!buf) return m.reply('❌ ما قدرتش نهبط غلاف اليوم — عاود المحاولة')
        return conn.sendMessage(m.chat, { image: buf, caption: '📰 *أوجوردوي لو ماروك — Aujourd\'hui le Maroc*\n📌 العدد رقم ' + entries[0].issue + ' (عدد اليوم)' }, { quoted: m })
    }
    if (arg === 'archive') {
        var list
        try { list = await aujEntries() } catch (e) { return m.reply('❌ موقع أوجوردوي ما كيجاوبش من الخادم دابا — عاود من بعد') }
        var rows = list.map(function (e, i) { return { title: 'العدد رقم ' + e.issue, description: i === 0 ? 'عدد اليوم' : 'عدد سابق', id: '.newspaper old ' + (i + 1) } })
        if (typeof conn.sendButton === 'function') {
            try {
                await conn.sendButton(m.chat, {
                    text: '🗂️ *أعداد أوجوردوي لو ماروك السابقة*\nاختار عدداً 👇',
                    footer: 'سيلانا — الجرائد',
                    buttons: [{ name: 'single_select', buttonParamsJson: JSON.stringify({ title: '🗂️ الأعداد', sections: [{ title: 'آخر الأعداد', rows: rows }] }) }]
                }, { quoted: m })
                return
            } catch (e) {}
        }
        var out = '🗂️ *أعداد أوجوردوي المتاحة:*\n\n'
        list.forEach(function (e, i) { out += (i + 1) + '. العدد رقم ' + e.issue + (i === 0 ? ' (اليوم)' : '') + '\n' })
        out += '\nاختار: `.newspaper old <رقم>`'
        return m.reply(out.trim())
    }
    if (arg.indexOf('old') === 0) {
        var n = parseInt(arg.split(/\s+/)[1]) || 0
        var entries2
        try { entries2 = await aujEntries() } catch (e) { return m.reply('❌ موقع أوجوردوي ما كيجاوبش من الخادم دابا') }
        if (n < 1 || n > entries2.length) return m.reply('❌ الرقم خارج اللائحة (1-' + entries2.length + ')')
        var buf2 = await aujCover(entries2[n - 1])
        if (!buf2) return m.reply('❌ ما قدرتش نهبط هاد الغلاف — عاود المحاولة')
        return conn.sendMessage(m.chat, { image: buf2, caption: '📰 *أوجوردوي لو ماروك*\n📌 العدد رقم ' + entries2[n - 1].issue + (n === 1 ? ' (عدد اليوم)' : ' (عدد سابق)') }, { quoted: m })
    }
    if (arg === 'challenge') {
        var ch
        try { ch = await challengeCover() } catch (e) { return m.reply('❌ موقع مجلة تشالنج ما كيجاوبش من الخادم دابا — عاود من بعد') }
        var cbuf = await fetchBuf(ch.full)
        if (!cbuf) cbuf = await fetchBuf(ch.mid)
        if (!cbuf) return m.reply('❌ ما قدرتش نهبط غلاف تشالنج — عاود المحاولة')
        return conn.sendMessage(m.chat, { image: cbuf, caption: '📕 *مجلة تشالنج — Challenge*\n📌 العدد رقم ' + ch.issue + ' (العدد الحالي)' }, { quoted: m })
    }
    if (arg === 'emarat') {
        await m.reply('⏳ كنزّل عدد اليوم من *الإمارات اليوم* (PDF كامل ~37MB) — يقدر ياخد شوية ديال الوقت...')
        var pdf
        try { pdf = await emaratPdf() } catch (e) { return m.reply('❌ ما قدرتش نهبط عدد الإمارات اليوم — عاود المحاولة من بعد') }
        var dt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Casablanca', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
        return conn.sendMessage(m.chat, { document: pdf, mimetype: 'application/pdf', fileName: 'EmaratAlYoum-' + dt + '.pdf', caption: '📰 *الإمارات اليوم — Emarat Al Youm* 🇦🇪\n📌 العدد الكامل ديال اليوم (PDF) — الغلاف هو الصفحة الأولى' }, { quoted: m })
    }
    return m.reply('❌ اختيار غير معروف — صيفط `.newspaper` واختار من اللائحة')
}
handler.help = ['newspaper']
handler.tags = ['search']
handler.command = /^(newspaper)$/i
export default handler