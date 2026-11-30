// plugins/join.js — دخول البوت لأي مجموعة من رابط الدعوة (للمالك فقط)
//
// الاستعمال:
//   .join https://chat.whatsapp.com/XXXXXXXXXXXX
//   ولا ردّ على رسالة فيها الرابط بـ .join
//   (كيقبل حتى الكود بوحدو بلا الرابط كامل)
//
// البوت كيدخل للمجموعة بـ groupAcceptInvite وكيعلمك بالسمية ديالها.
// إلا كان ديجا عضو فيها، كيعلمك بلا ما يعاود. الروابط المنتهية ولا
// الملغية كترجع خطأ واضح.

const LINK_RE = /chat\.whatsapp\.com\/([0-9A-Za-z]{20,})/

function extractCode(s) {
    const t = String(s || '')
    const m = t.match(LINK_RE)
    if (m) return m[1]
    const bare = t.trim().split(/\s+/)[0]
    if (/^[0-9A-Za-z]{20,}$/.test(bare)) return bare
    return ''
}

let handler = async (m, { conn, text, usedPrefix, command }) => {
    const src = (text || '').trim() || ((m.quoted && (m.quoted.text || m.quoted.caption)) || '')
    const code = extractCode(src)
    if (!code) {
        return m.reply(
            '🔗 *.join — دخول البوت لمجموعة*\n\n' +
            'الاستعمال:\n' +
            usedPrefix + command + ' <رابط المجموعة>\n' +
            'مثال: ' + usedPrefix + command + ' https://chat.whatsapp.com/XXXX\n\n' +
            'ولا ردّ على رسالة فيها الرابط بـ ' + usedPrefix + command
        )
    }
    try {
        await conn.sendMessage(m.chat, { react: { text: '🔗', key: m.key } }).catch(() => {})
        const jid = await conn.groupAcceptInvite(code)
        let name = ''
        try {
            const meta = await conn.groupMetadata(jid)
            name = (meta && meta.subject) || ''
        } catch (e) {}
        await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } }).catch(() => {})
        return m.reply('✅ دخلت للمجموعة' + (name ? ': *' + name + '*' : '') + '\n' + jid)
    } catch (e) {
        console.error('[JOIN]', (e && e.message) || e)
        await conn.sendMessage(m.chat, { react: { text: '❌', key: m.key } }).catch(() => {})
        const msg = String((e && e.message) || e)
        if (/already|409/i.test(msg)) return m.reply('ℹ️ البوت ديجا عضو فهاد المجموعة.')
        if (/401|404|not found|invalid/i.test(msg)) return m.reply('❌ هاد الرابط ما صالحش ولا تسالا — تأكد من الرابط وعاود.')
        if (/403|forbidden|banned/i.test(msg)) return m.reply('❌ واتساب رفض الدخول لهاد المجموعة (403).')
        return m.reply('❌ ما قدرتش ندخل لهاد المجموعة دابا. عاود المحاولة من بعد.')
    }
}

handler.help = ['join']
handler.tags = ['owner']
handler.command = /^(join|joingc)$/i
handler.owner = true
handler.limit = false

export default handler
