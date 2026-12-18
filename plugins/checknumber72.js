// .تحقق_رقم / .checknumber <رقم> — is this number on WhatsApp?
// onWhatsApp() + fetchStatus() (USync status/about) — both unused in
// Silana until now. Read-only; answers existence + about text + LID.
const race = (p, ms, label) => Promise.race([
  p, new Promise((_, rej) => setTimeout(() => rej(new Error(label + ' timeout')), ms)),
])

let handler = async (m, { conn, text }) => {
  const num = String(text || '').replace(/[^0-9]/g, '')
  if (num.length < 8) return m.reply('🔍 اكتب الرقم مع رمز الدولة، مثال:\n*.تحقق_رقم 2126xxxxxxxx*\nEnglish: *.checknumber <number>*')
  await m.react('🔍').catch(() => {})
  try {
    const res = await race(conn.onWhatsApp(num), 20000, 'onWhatsApp')
    const hit = Array.isArray(res) ? res[0] : null
    if (!hit || !hit.exists) {
      console.log('[checknumber72]', num, 'not on WhatsApp')
      return m.reply('❌ الرقم ‎+' + num + ' *غير مسجّل* في واتساب.')
    }
    let out = '✅ الرقم ‎+' + num + ' *موجود في واتساب*\n━━━━━━━━━━━━━━━\n'
    if (hit.jid) out += '🪪 المعرف: ' + hit.jid + '\n'
    if (hit.lid) out += '🎭 LID: ' + hit.lid + '\n'
    try {
      const st = await race(conn.fetchStatus(hit.jid || (num + '@s.whatsapp.net')), 15000, 'fetchStatus')
      const entry = Array.isArray(st) ? st[0] : null
      const about = entry?.status?.status || entry?.status?.text || null
      if (about) out += '💬 الحالة (About): ' + about + '\n'
      const setAt = entry?.status?.setAt
      if (setAt) out += '🕘 آخر تحديث للحالة: ' + new Date(setAt).toLocaleString('ar-MA', { timeZone: 'Africa/Casablanca' }) + '\n'
    } catch (e) { console.log('[checknumber72] status fetch skipped:', e && e.message) }
    console.log('[checknumber72]', num, 'exists jid=', hit.jid)
    return m.reply(out.trim())
  } catch (e) {
    console.log('[checknumber72] failed:', e && e.message)
    return m.reply('❌ تعذّر التحقق من الرقم (' + ((e && e.message) || 'خطأ') + '). حاول بعد قليل.')
  }
}
handler.help = ['تحقق_رقم', 'checknumber']
handler.tags = ['airich']
handler.command = /^(checknumber|تحقق_رقم)$/i
export default handler
