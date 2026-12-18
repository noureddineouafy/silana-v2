function settings() {
    var db = global.db || (global.db = { data: {} })
    if (!db.data) db.data = {}
    if (!db.data.chats) db.data.chats = {}
    return db.data.chats
}
function state() {
    if (!global.__antiflood) global.__antiflood = { hits: {}, strikes: {} }
    return global.__antiflood
}
let handler = async (m, { text, isAdmin, isOwner }) => {
    var chats = settings()
    var cfg = chats[m.chat] && chats[m.chat].antiflood
    if (!cfg) { cfg = { on: false, max: 5, secs: 5, kick: false }; if (!chats[m.chat]) chats[m.chat] = {}; chats[m.chat].antiflood = cfg }
    var arg = (text || '').trim().toLowerCase()
    var status = '🛡️ *ضد الإغراق (Anti-Flood)*\n\nالحالة: ' + (cfg.on ? '✅ خدام' : '❌ مطفي') + '\nالحد: ' + cfg.max + ' رسائل في ' + cfg.secs + ' ثواني\nالطرد بعد 3 مخالفات: ' + (cfg.kick ? '✅' : '❌') + '\n\nالأوامر (للمشرفين):\n▸ `.antiflood on/off`\n▸ `.antiflood set <عدد> <ثواني>`\n▸ `.antiflood kick on/off`'
    if (!arg) return m.reply(status)
    if (!isAdmin && !isOwner) return m.reply('🔒 هاد الإعدادات خاصة بالمشرفين')
    if (arg === 'on') { cfg.on = true; return m.reply('✅ تفعّل ضد الإغراق: ' + cfg.max + ' رسائل في ' + cfg.secs + ' ثواني') }
    if (arg === 'off') { cfg.on = false; return m.reply('❌ توقّف ضد الإغراق') }
    if (arg.indexOf('set') === 0) {
        var p = arg.split(/\s+/)
        var mx = parseInt(p[1]), sc = parseInt(p[2])
        if (mx >= 3 && mx <= 20 && sc >= 2 && sc <= 30) { cfg.max = mx; cfg.secs = sc; return m.reply('✅ ولّى الحد: ' + mx + ' رسائل في ' + sc + ' ثواني') }
        return m.reply('❌ الاستعمال: `.antiflood set 5 5` (العدد 3-20، الثواني 2-30)')
    }
    if (arg.indexOf('kick') === 0) {
        if (arg.indexOf('on') > 0) { cfg.kick = true; return m.reply('✅ الطرد مفعّل: 3 مخالفات = طرد (خاص البوت يكون مشرف)') }
        if (arg.indexOf('off') > 0) { cfg.kick = false; return m.reply('❌ الطرد معطّل — غيبقى غير الحذف والتنبيه') }
    }
    return m.reply(status)
}
handler.all = async function (m) {
    try {
        if (!m.isGroup || m.fromMe || !m.sender) return
        var chats = settings()
        var cfg = chats[m.chat] && chats[m.chat].antiflood
        if (!cfg || !cfg.on) return
        var st = state()
        var id = m.chat + '|' + m.sender
        var now = Date.now()
        var arr = st.hits[id] || []
        arr.push({ t: now, key: m.key })
        var win = []
        for (var i = 0; i < arr.length; i++) if (now - arr[i].t <= cfg.secs * 1000) win.push(arr[i])
        st.hits[id] = win
        if (win.length <= cfg.max) return
        st.hits[id] = []
        st.strikes[id] = (st.strikes[id] || 0) + 1
        var strike = st.strikes[id]
        for (var j = 0; j < win.length; j++) {
            try { await this.sendMessage(m.chat, { delete: win[j].key }) } catch (e) {}
        }
        var num = m.sender.split('@')[0]
        if (strike >= 3 && cfg.kick) {
            st.strikes[id] = 0
            try {
                await this.groupParticipantsUpdate(m.chat, [m.sender], 'remove')
                await this.sendMessage(m.chat, { text: '🚫 تم طرد @' + num + ' بسبب الإغراق المتكرر (3 مخالفات)', mentions: [m.sender] })
                return
            } catch (e) {}
        }
        await this.sendMessage(m.chat, { text: '⚠️ @' + num + ' — نقص من الإغراق! (' + cfg.max + ' رسائل في ' + cfg.secs + ' ثواني كحد أقصى)\nالمخالفة رقم ' + strike + (cfg.kick ? '/3' : ''), mentions: [m.sender] })
    } catch (e) {}
}
handler.help = ['antiflood']
handler.tags = ['group']
handler.command = /^(antiflood)$/i
export default handler