// .تاريخ_مجموعة / .grouphistory — group message-history sharing (7.2.0).
// groupMemberShareHistoryMode(jid, mode) sets who may share recent
// history with new members; chatModify({groupHistoryToggle}) sets the
// per-group share preference. Admin/owner only; bot must be admin.
const race = (p, ms, label) => Promise.race([
  p, new Promise((_, rej) => setTimeout(() => rej(new Error(label + ' timeout')), ms)),
])
// MEX replies arrive as argo binary under this bot's Android identity, so
// Baileys' JSON.parse dies AFTER the server applied the update (live
// 2026-12-18: "Unexpected token '\u0004'..."). Same fallback as
// chsubs72/reachout72: re-issue the mutation manually (idempotent — same
// mode), read the frame's embedded strings, then verify via groupMetadata.
async function mexStrings(conn, queryId, variables) {
  const res = await race(conn.query({
    tag: 'iq',
    attrs: { id: conn.generateMessageTag(), type: 'get', to: 's.whatsapp.net', xmlns: 'w:mex' },
    content: [{ tag: 'query', attrs: { query_id: queryId },
      content: Buffer.from(JSON.stringify({ variables }), 'utf-8') }],
  }), 20000, 'mex query')
  const node = (res?.content || []).find(n => n && n.tag === 'result')
  const text = node?.content ? Buffer.from(node.content).toString('utf-8') : ''
  try { return { json: JSON.parse(text), strings: [] } } catch {}
  return { json: null, strings: text.match(/[\x20-\x7e]{2,}/g) || [] }
}
async function setHistoryMode(conn, chat, mode) {
  try {
    await race(conn.groupMemberShareHistoryMode(chat, mode), 20000, 'history mode')
    return
  } catch (e) {
    if (!/not valid JSON/i.test((e && e.message) || '')) throw e
  }
  const want = mode === 'all_member_share' ? 'ALL_MEMBER_SHARE' : 'ADMIN_SHARE'
  const { json, strings } = await mexStrings(conn, '9418211574894172', {
    group_id: chat, update: { member_share_group_history_mode: want },
  })
  console.log('[grouphistory72] argo frame strings:', JSON.stringify(strings))
  const errs = json && json.errors
  if (errs && errs.length) throw new Error(errs.map(x => x.message || 'GraphQL error').join(', '))
  const joined = strings.join(' ')
  if (/Not Authorized|forbidden|permission/i.test(joined)) {
    throw new Error('واتساب رفض الطلب (Not Authorized)')
  }
  // Verify from group metadata when the server exposes the mode there.
  try {
    const md = await race(conn.groupMetadata(chat), 15000, 'groupMetadata')
    const cur = String((md && md.memberShareGroupHistoryMode) || '').toLowerCase()
    if (cur) {
      if (cur === mode) return
      throw new Error('الوضع الحالي في بيانات المجموعة هو ' + cur + ' وليس ' + mode)
    }
  } catch (e) {
    if (/الوضع الحالي/.test(e.message || '')) throw e
  }
  if (strings.includes(want) || strings.includes('ACTIVE') || joined.includes(chat.split('@')[0])) return
  throw new Error('ردّ واتساب غير مقروء: ' + (joined || 'إطار فارغ'))
}
const USAGE = '🕘 *مشاركة تاريخ المجموعة مع الأعضاء الجدد* (جديدة في Baileys 7.2)\n' +
  '◦ *.تاريخ_مجموعة الكل* — أي عضو يستطيع مشاركة آخر الرسائل مع المنضم الجديد\n' +
  '◦ *.تاريخ_مجموعة المشرفون* — المشاركة للمشرفين فقط\n' +
  '◦ *.تاريخ_مجموعة تشغيل* / *إيقاف* — تفعيل/تعطيل تفضيل المشاركة لهذه المجموعة\n' +
  'English: *.grouphistory all|admins|on|off*'

let handler = async (m, { conn, text, isAdmin, isOwner, isBotAdmin }) => {
  if (!m.isGroup) return m.reply('❌ هذا الأمر يعمل داخل مجموعة فقط.')
  const arg = String(text || '').trim().toLowerCase()
  if (!arg) {
    try {
      const md = await race(conn.groupMetadata(m.chat), 15000, 'groupMetadata')
      const mode = md && md.memberShareGroupHistoryMode
      return m.reply(USAGE + '\n\n📌 الوضع الحالي: ' +
        (mode === 'all_member_share' ? 'الكل يستطيع المشاركة' :
         mode === 'admin_share' ? 'المشرفون فقط' : 'غير مُعلن من الخادم'))
    } catch (e) { return m.reply(USAGE) }
  }
  if (!isAdmin && !isOwner) return m.reply('❌ تغيير إعداد التاريخ للمشرفين فقط.')
  try {
    if (['الكل', 'all'].includes(arg)) {
      await setHistoryMode(conn, m.chat, 'all_member_share')
      return m.reply('✅ الآن يستطيع أي عضو مشاركة تاريخ الرسائل مع الأعضاء الجدد.')
    }
    if (['المشرفون', 'admins', 'admin'].includes(arg)) {
      await setHistoryMode(conn, m.chat, 'admin_share')
      return m.reply('✅ الآن مشاركة تاريخ الرسائل للمشرفين فقط.')
    }
    if (['تشغيل', 'on'].includes(arg)) {
      await race(conn.chatModify({ groupHistoryToggle: true }, m.chat), 20000, 'history toggle')
      return m.reply('✅ فُعّلت مشاركة التاريخ لهذه المجموعة.')
    }
    if (['إيقاف', 'ايقاف', 'off'].includes(arg)) {
      await race(conn.chatModify({ groupHistoryToggle: false }, m.chat), 20000, 'history toggle')
      return m.reply('✅ عُطّلت مشاركة التاريخ لهذه المجموعة.')
    }
    return m.reply(USAGE)
  } catch (e) {
    console.log('[grouphistory72] failed:', e && e.message)
    return m.reply('❌ تعذّر تغيير إعداد التاريخ (' + ((e && e.message) || 'خطأ') + ')' +
      (isBotAdmin ? '.' : ' — غالبًا لأن البوت ليس مشرفًا في هذه المجموعة.'))
  }
}
handler.help = ['تاريخ_مجموعة', 'grouphistory']
handler.tags = ['airich']
handler.command = /^(grouphistory|تاريخ_مجموعة|تاريخ_المجموعة)$/i
export default handler
