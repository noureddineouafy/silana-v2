// .بوتات_ميتا / .metabots — Meta AI bot list + public bot profiles.
// USyncBotProfileProtocol threw for every bot until Baileys 7.2.1;
// getBotListV2() gives jid+personaId, then the USync bot-profile query
// reads name/description/commands/prompts. Read-only.
import { USyncQuery, USyncUser } from 'baileys'

const race = (p, ms, label) => Promise.race([
  p, new Promise((_, rej) => setTimeout(() => rej(new Error(label + ' timeout')), ms)),
])
let cache = { at: 0, list: [] }

async function botList(conn) {
  if (cache.list.length && Date.now() - cache.at < 3600e3) return cache.list
  const list = await race(conn.getBotListV2(), 20000, 'getBotListV2')
  cache = { at: Date.now(), list: Array.isArray(list) ? list : [] }
  return cache.list
}

let handler = async (m, { conn, text }) => {
  await m.react('🤖').catch(() => {})
  try {
    const list = await botList(conn)
    if (!list.length) return m.reply('📭 واتساب لم يُرجع قائمة بوتات لمنطقتك حاليًا.')
    const arg = String(text || '').trim()
    const idx = /^\d+$/.test(arg) ? parseInt(arg, 10) - 1 : -1
    if (idx < 0 || idx >= list.length) {
      let out = '🤖 *بوتات ميتا الرسمية* (' + list.length + ')\n━━━━━━━━━━━━━━━\n'
      list.slice(0, 20).forEach((b, i) => {
        out += (i + 1) + '. ‎+' + String(b.jid || '').split('@')[0] + '\n'
      })
      out += '\n◦ *.بوتات_ميتا <رقم>* لعرض ملف البوت العام (الاسم، الوصف، الأوامر)\n' +
        'English: *.metabots <number>*'
      return m.reply(out)
    }
    const bot = list[idx]
    const q = new USyncQuery().withBotProfileProtocol()
      .withUser(new USyncUser().withId(bot.jid).withPersonaId(bot.personaId))
    const res = await race(conn.executeUSyncQuery(q), 20000, 'bot profile query')
    const entry = res && res.list && res.list[0]
    const p = entry && entry.bot
    if (!p) return m.reply('📭 هذا البوت ليس له ملف عام منشور.')
    let out = '🤖 *' + (p.name || 'بوت ميتا') + '*\n'
    if (p.category) out += '🏷️ ' + p.category + '\n'
    if (p.description) out += '📝 ' + p.description + '\n'
    if (p.attributes) out += '✨ ' + p.attributes + '\n'
    if (p.prompts && p.prompts.length)
      out += '\n💡 *اقتراحات:*\n' + p.prompts.slice(0, 6).map(s => '◦ ' + s).join('\n') + '\n'
    if (p.commands && p.commands.length)
      out += '\n⌨️ *الأوامر:*\n' + p.commands.slice(0, 10)
        .map(c => '◦ /' + c.name + (c.description ? ' — ' + c.description : '')).join('\n') + '\n'
    out += '\n📱 ‎+' + String(bot.jid).split('@')[0]
    return m.reply(out)
  } catch (e) {
    console.log('[metabots] failed:', e && e.message)
    return m.reply('❌ تعذّر جلب بوتات ميتا (' + ((e && e.message) || 'خطأ') + '). حاول بعد قليل.')
  }
}
handler.help = ['بوتات_ميتا', 'metabots']
handler.tags = ['airich']
handler.command = /^(metabots|بوتات_ميتا)$/i
export default handler
