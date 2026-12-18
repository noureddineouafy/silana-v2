// .المحظورون/.blocklist + .حظر/.block + .فك_حظر/.unblock — owner-only.
// fetchBlocklist() + updateBlockStatus() (unused in Silana until now):
// real WhatsApp-level block management for the bot number.
const race = (p, ms, label) => Promise.race([
  p, new Promise((_, rej) => setTimeout(() => rej(new Error(label + ' timeout')), ms)),
])

let handler = async (m, { conn, text, command, isOwner }) => {
  if (!isOwner && !m.fromMe) return m.reply('🔒 إدارة الحظر للمالك فقط. Owner-only.')
  const cmd = String(command || '').toLowerCase()
  const num = String(text || '').replace(/[^0-9]/g, '')
  try {
    if (cmd === 'block' || cmd === 'حظر' || cmd === 'unblock' || cmd === 'فك_حظر') {
      if (num.length < 8) return m.reply('🚫 اكتب الرقم مع رمز الدولة، مثال: *.حظر 2126xxxxxxxx*')
      const action = (cmd === 'block' || cmd === 'حظر') ? 'block' : 'unblock'
      await race(conn.updateBlockStatus(num + '@s.whatsapp.net', action), 20000, 'updateBlockStatus')
      console.log('[blocklist72]', action, num)
      return m.reply(action === 'block'
        ? '🚫 حُظر الرقم ‎+' + num + ' على مستوى واتساب.'
        : '✅ رُفع الحظر عن الرقم ‎+' + num + '.')
    }
    const list = await race(conn.fetchBlocklist(), 20000, 'fetchBlocklist')
    const nums = (Array.isArray(list) ? list : []).filter(Boolean)
      .map(j => String(j).split('@')[0])
    console.log('[blocklist72] blocklist size', nums.length)
    if (!nums.length) return m.reply('✅ لا أرقام محظورة على هذا البوت حاليًا.')
    let out = '🚫 *الأرقام المحظورة* (' + nums.length + ')\n━━━━━━━━━━━━━━━\n'
    out += nums.slice(0, 50).map((n, i) => (i + 1) + '. ‎+' + n).join('\n')
    if (nums.length > 50) out += '\n… و' + (nums.length - 50) + ' آخرين'
    out += '\n\n◦ *.حظر <رقم>* للحظر، *.فك_حظر <رقم>* لرفعه.'
    return m.reply(out)
  } catch (e) {
    console.log('[blocklist72] failed:', e && e.message)
    return m.reply('❌ تعذّرت عملية الحظر (' + ((e && e.message) || 'خطأ') + '). حاول بعد قليل.')
  }
}
handler.help = ['المحظورون', 'blocklist', 'حظر', 'block', 'فك_حظر', 'unblock']
handler.tags = ['airich']
handler.command = /^(blocklist|المحظورون|block|حظر|unblock|فك_حظر)$/i
export default handler
