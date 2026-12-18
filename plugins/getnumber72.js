// .رقم_مستخدم / .getnumber — resolve a WhatsApp username / mention /
// quoted sender / LID to the real phone number when WhatsApp exposes it.
// Username path: USync contact protocol with username (Baileys 7.2.1
// USyncUser.withUsername) -> result id is typically the LID -> then
// signalRepository.lidMapping.getPNForLID. WhatsApp may withhold the
// number for privacy; then we say so explicitly, never invent one.
const race = (p, ms, label) => Promise.race([
  Promise.resolve(p), new Promise((_, rej) => setTimeout(() => rej(new Error(label + ' timeout')), ms)),
])
const digits = jid => String(jid || '').split('@')[0].split(':')[0].replace(/[^0-9]/g, '')

async function pnForLid(conn, lid) {
  try {
    const store = conn.signalRepository?.lidMapping
    if (!store?.getPNForLID) return null
    const pn = await race(store.getPNForLID(lid), 10000, 'getPNForLID')
    return pn ? digits(pn) : null
  } catch (e) { console.log('[getnumber72] getPNForLID failed:', e && e.message); return null }
}

async function byUsername(conn, username) {
  const { USyncQuery, USyncUser } = await import('baileys')
  const q = new USyncQuery().withContactProtocol().withLIDProtocol().withUsernameProtocol()
  q.withUser(new USyncUser().withUsername(username))
  const res = await race(conn.executeUSyncQuery(q), 20000, 'usync-username')
  const entry = res?.list?.[0] || null
  console.log('[getnumber72] username', username, 'entry:', JSON.stringify(entry)?.slice(0, 400))
  return entry
}

let handler = async (m, { conn, text }) => {
  // WhatsApp wraps mentions/usernames typed after Arabic text in invisible
  // bidi marks (U+2066 etc.) — strip them or valid usernames look invalid.
  const arg = String(text || '').replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '').trim()
  const quotedSender = m.quoted?.sender || m.quoted?.participant || null
  const mentioned = (m.mentionedJid && m.mentionedJid[0]) || null
  const target = mentioned || quotedSender || null
  await m.react('🔍').catch(() => {})
  try {
    // 1) mention / quoted sender
    if (target) {
      if (String(target).endsWith('@s.whatsapp.net')) {
        return m.reply('📱 رقم الهاتف: *+' + digits(target) + '*')
      }
      if (String(target).endsWith('@lid')) {
        const pn = await pnForLid(conn, target)
        if (pn) return m.reply('📱 رقم الهاتف: *+' + pn + '*\n🎭 LID: ' + target)
        return m.reply('🎭 هذا العضو يظهر بمعرّف LID فقط:\n' + target + '\nواتساب لم يكشف رقمه لهذا البوت بعد (يظهر عادة بعد تفاعل مباشر معه في مجموعة مشتركة).')
      }
    }
    if (!arg) {
      return m.reply('🔍 *استخراج رقم مستخدم واتساب*\n━━━━━━━━━━━━━━━\n• *.رقم_مستخدم اسم_المستخدم* — بحث باسم مستخدم واتساب\n• ردّ على رسالة العضو بـ *.رقم_مستخدم*\n• أو منشن العضو: *.رقم_مستخدم @العضو*\n• أو ألصق معرّف LID كاملًا\nEnglish: *.getnumber <username>*')
    }
    // 2) raw LID
    if (/@lid$/i.test(arg) || /^[0-9]{14,}$/.test(arg.replace(/[^0-9]/g, '')) && arg.includes('@')) {
      const lid = arg.includes('@') ? arg : arg.replace(/[^0-9]/g, '') + '@lid'
      const pn = await pnForLid(conn, lid)
      if (pn) return m.reply('📱 رقم الهاتف: *+' + pn + '*\n🎭 LID: ' + lid)
      return m.reply('🎭 لم يكشف واتساب رقم صاحب هذا الـ LID لهذا البوت بعد:\n' + lid)
    }
    // 3) username
    const username = arg.replace(/^@/, '').toLowerCase()
    if (!/^[a-z0-9._]{3,30}$/.test(username)) {
      return m.reply('❌ اسم المستخدم غير صالح. اكتبه كما هو في واتساب، مثال:\n*.رقم_مستخدم noureddine_ouafy*')
    }
    const entry = await byUsername(conn, username)
    if (!entry || entry.contact === false) {
      return m.reply('❌ لم أجد مستخدم واتساب باسم *@' + username + '*، أو أن البحث بأسماء المستخدمين غير مفعّل لحساب البوت بعد.')
    }
    const id = entry.id || entry.lid || null
    if (id && String(id).endsWith('@s.whatsapp.net')) {
      return m.reply('✅ *@' + username + '*\n📱 رقم الهاتف: *+' + digits(id) + '*')
    }
    if (id && String(id).endsWith('@lid')) {
      const pn = await pnForLid(conn, id)
      if (pn) return m.reply('✅ *@' + username + '*\n📱 رقم الهاتف: *+' + pn + '*\n🎭 LID: ' + id)
      return m.reply('✅ وجدت *@' + username + '* لكن واتساب يحجب رقمه حمايةً للخصوصية.\n🎭 LID: ' + id + '\nالرقم يظهر فقط إن تفاعل مع البوت في مجموعة مشتركة، عندها ردّ على رسالته بـ *.رقم_مستخدم*')
    }
    return m.reply('✅ *@' + username + '* موجود في واتساب، لكن واتساب لم يسلّم رقمه ولا معرّفه لهذا البوت (حماية خصوصية أسماء المستخدمين).')
  } catch (e) {
    console.log('[getnumber72] failed:', e && e.message)
    return m.reply('❌ تعذّر الاستخراج (' + ((e && e.message) || 'خطأ') + '). حاول بعد قليل، أو ردّ على رسالة العضو بـ *.رقم_مستخدم*')
  }
}
handler.help = ['رقم_مستخدم', 'getnumber']
handler.tags = ['airich']
handler.command = /^(getnumber|رقم_مستخدم)$/i
export default handler
