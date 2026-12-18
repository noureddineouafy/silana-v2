// .مجتمعاتي / .communities — list WhatsApp Communities the bot joined.
// communityFetchAllParticipating() always returned {} and
// communityMetadata() threw until Baileys 7.2.1 (server answers with
// <group> nodes). Read-only.
const race = (p, ms, label) => Promise.race([
  p, new Promise((_, rej) => setTimeout(() => rej(new Error(label + ' timeout')), ms)),
])

let handler = async (m, { conn }) => {
  await m.react('🏘️').catch(() => {})
  try {
    const all = await race(conn.communityFetchAllParticipating(), 25000, 'communityFetchAllParticipating')
    const list = Object.values(all || {})
    if (!list.length)
      return m.reply('📭 البوت ليس عضوًا في أي مجتمع واتساب حاليًا.\n' +
        '(المجتمعات غير المجموعات العادية — تُقرأ الآن بفضل إصلاح Baileys 7.2.1)')
    let out = '🏘️ *مجتمعات البوت* (' + list.length + ')\n━━━━━━━━━━━━━━━\n'
    list.slice(0, 20).forEach((c, i) => {
      out += (i + 1) + '. *' + (c.subject || 'بدون اسم') + '*'
      const n = (c.participants && c.participants.length) || c.size
      if (n) out += ' — ' + n + ' عضوًا'
      out += '\n'
      if (c.desc) out += '   ' + String(c.desc).slice(0, 100) + '\n'
    })
    return m.reply(out)
  } catch (e) {
    console.log('[communities72] failed:', e && e.message)
    return m.reply('❌ تعذّر جلب المجتمعات (' + ((e && e.message) || 'خطأ') + '). حاول بعد قليل.')
  }
}
handler.help = ['مجتمعاتي', 'communities']
handler.tags = ['airich']
handler.command = /^(communities|مجتمعاتي)$/i
export default handler
