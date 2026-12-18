// .inactive / .غائبون — inactive group members (added 2026-12-02, owner pick #19).
// A before-hook records each member's last message time per group (db
// chats[jid].seen, throttled to one write per member per 30 min). The command
// (admin/owner) lists members with no activity for N days (default 14), or
// with no recorded activity at all since tracking began.

function chatOf(jid) {
	global.db = global.db || {}
	global.db.data = global.db.data || {}
	global.db.data.chats = global.db.data.chats || {}
	let chat = global.db.data.chats[jid]
	if (!chat || typeof chat !== 'object') chat = global.db.data.chats[jid] = {}
	if (!chat.seen || typeof chat.seen !== 'object') chat.seen = {}
	if (!chat.seenSince) chat.seenSince = Date.now()
	return chat
}

function fmtDate(ts) {
	return new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Casablanca', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ts))
}

let handler = async (m, { conn, args, isAdmin, isOwner }) => {
	if (!m.isGroup) return m.reply('👥 هاد الأمر كيخدم غير فالمجموعات.')
	if (!(isAdmin || isOwner)) return m.reply('⛔ غير مشرفي المجموعة.')
	const days = Math.max(1, Math.min(365, parseInt(args && args[0], 10) || 14))
	const chat = chatOf(m.chat)
	const meta = await conn.groupMetadata(m.chat).catch(() => null)
	if (!meta) return m.reply('❌ ما قدرت نجيب أعضاء المجموعة دابا.')
	const cutoff = Date.now() - days * 86400 * 1000
	const meNums = new Set()
	try {
		const me = String(conn.user.id).split('@')[0].split(':')[0]
		meNums.add(me)
	} catch {}
	const rows = []
	for (const p of meta.participants) {
		const pn = p.phoneNumber || ''
		const num = (pn.split('@')[0] || p.id.split('@')[0] || '')
		if (meNums.has(num) || meNums.has(p.id.split('@')[0])) continue
		const last = chat.seen[p.id] || chat.seen[pn] || 0
		if (last && last >= cutoff) continue
		rows.push({ jid: pn || p.id, num, last, admin: !!p.admin })
	}
	rows.sort((a, b) => (a.last || 0) - (b.last || 0))
	if (!rows.length) return m.reply(`✅ حتى واحد ما غائب — كل الأعضاء نشطين فآخر ${days} يوم.`)
	const shown = rows.slice(0, 30)
	const lines = shown.map((r, i) => {
		const when = r.last ? `آخر نشاط: ${fmtDate(r.last)}` : 'حتى نشاط مسجل'
		return `${i + 1}. @${r.num}${r.admin ? ' (مشرف)' : ''} — ${when}`
	})
	return conn.sendMessage(m.chat, {
		text: `😴 *الأعضاء الغائبون (أكثر من ${days} يوم)* — ${rows.length} عضو\nالتتبع خدام من: ${fmtDate(chat.seenSince)}\n\n` +
			lines.join('\n') +
			(rows.length > shown.length ? `\n… و ${rows.length - shown.length} آخرين` : '') +
			`\n\n💡 «حتى نشاط مسجل» = ما هضرش من نهار بدا التتبع.`,
		mentions: shown.map((r) => r.jid),
	}, { quoted: m })
}

handler.help = ['inactive']
handler.tags = ['group']
handler.command = /^(inactive|غائبون|absents)$/i

handler.before = async (m) => {
	try {
		if (!m || !m.isGroup || m.fromMe || !m.sender) return
		const chat = chatOf(m.chat)
		const now = Date.now()
		const prev = chat.seen[m.sender] || 0
		if (now - prev < 30 * 60 * 1000) return
		chat.seen[m.sender] = now
		const pn = (m.key && (m.key.participantPn || m.key.participant)) || m.senderPn || ''
		if (pn && pn !== m.sender) chat.seen[pn] = now
	} catch {}
}

export default handler
