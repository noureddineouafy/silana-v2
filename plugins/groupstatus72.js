// .حالة_مجموعة / .groupstatus — NATIVE group status (Baileys 7.2.0).
// sendMessage(..., { groupStatus: true }) wraps in groupStatusMessageV2
// with the is_group_status meta flag — the real protocol shape, unlike
// the old swgc.js contextInfo hack. Admin/owner only (posts to group).
const race = (p, ms, label) => Promise.race([
  p, new Promise((_, rej) => setTimeout(() => rej(new Error(label + ' timeout')), ms)),
])

let handler = async (m, { conn, text, isAdmin, isOwner }) => {
  if (!m.isGroup) return m.reply('❌ هذا الأمر يعمل داخل مجموعة فقط.')
  if (!isAdmin && !isOwner) return m.reply('❌ حالة المجموعة للمشرفين فقط.')
  const caption = String(text || '').trim()
  const q = m.quoted
  const mime = (q && ((q.msg && q.msg.mimetype) || q.mimetype || q.mtype)) || ''
  let content = null
  try {
    if (q && /image/.test(mime)) {
      const buf = await race(q.download(), 45000, 'image download')
      content = { image: buf, caption: caption || undefined }
    } else if (q && /video/.test(mime)) {
      const buf = await race(q.download(), 60000, 'video download')
      content = { video: buf, caption: caption || undefined }
    } else if (caption) {
      content = { text: caption }
    } else {
      return m.reply('📣 *حالة مجموعة أصلية* (جديدة في Baileys 7.2)\n' +
        '◦ *.حالة_مجموعة <نص>* — حالة نصية داخل هذه المجموعة\n' +
        '◦ أو ردّ على صورة/فيديو بـ *.حالة_مجموعة*\n' +
        'English: *.groupstatus <text>*')
    }
    await m.react('📣').catch(() => {})
    const sent = await race(conn.sendMessage(m.chat, content, { groupStatus: true }),
      30000, 'group status send')
    console.log('[groupstatus72] posted to', m.chat, sent && sent.key && sent.key.id)
    return m.reply('✅ نُشرت حالة المجموعة. افتح أيقونة الحالة داخل المجموعة لرؤيتها.')
  } catch (e) {
    console.log('[groupstatus72] failed:', e && e.message)
    return m.reply('❌ تعذّر نشر حالة المجموعة (' + ((e && e.message) || 'خطأ') + '). حاول مرة أخرى.')
  }
}
handler.help = ['حالة_مجموعة', 'groupstatus']
handler.tags = ['airich']
handler.command = /^(groupstatus|حالة_مجموعة)$/i
export default handler
