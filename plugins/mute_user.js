// .mute_user / .unmute_user — mute a member for a while (added 2026-12-02).
// Named mute_user because plain .mute already exists (group close alias in
// group-manage.js). While a member is muted, the bot deletes their messages
// (bot must be group admin). Durations: 30s, 10m, 1h, 1d, or a bare number
// of minutes; default 10m. State persists in db chats[jid].mutedUsers.
//   .mute_user 10m   (reply to the member's message, or @mention them)
//   .unmute_user     (reply / mention)
//   .mute_user list

function chatOf(jid) {
	global.db = global.db || {}
	global.db.data = global.db.data || {}
	global.db.data.chats = global.db.data.chats || {}
	let chat = global.db.data.chats[jid]
	if (!chat || typeof chat !== 'object') chat = global.db.data.chats[jid] = {}
	if (!chat.mutedUsers || typeof chat.mutedUsers !== 'object') chat.mutedUsers = {}
	return chat
}

function parseDuration(raw) {
	const t = String(raw || '').trim().toLowerCase()
	if (!t) return 10 * 60 * 1000
	const m = t.match(/^(\d+)\s*(s|m|h|d)?$/)
	if (!m) return null
	const n = Number(m[1])
	const unit = m[2] || 'm'
	const mult = unit === 's' ? 1000 : unit === 'h' ? 3600 * 1000 : unit === 'd' ? 86400 * 1000 : 60 * 1000
	const ms = n * mult
	if (ms < 10 * 1000 || ms > 7 * 86400 * 1000) return null
	return ms
}
function fmtDur(ms) {
	if (ms >= 86400 * 1000) return Math.round(ms / 86400000) + ' يوم'
	if (ms >= 3600 * 1000) return Math.round(ms / 3600000) + ' ساعة'
	if (ms >= 60 * 1000) return Math.round(ms / 60000) + ' دقيقة'
	return Math.round(ms / 1000) + ' ثانية'
}
function resolveTarget(m, participants) {
	let jid = null
	if (m.quoted && m.quoted.sender) jid = m.quoted.sender
	else if (m.mentionedJid && m.mentionedJid.length) jid = m.mentionedJid[0]
	if (!jid) return null
	const rec = Array.isArray(participants)
		? participants.find((v) => v.id === jid || v.phoneNumber === jid || v.jid === jid)
		: null
	return { jid, rec }
}

let handler = async (m, { conn, text, args, command, participants, isAdmin, isOwner, isBotAdmin }) => {
	if (!m.isGroup) return m.reply('👥 هاد الأمر كيخدم غير فالمجموعات.')
	if (!(isAdmin || isOwner)) return m.reply('⛔ غير مشرفي المجموعة.')
	const chat = chatOf(m.chat)
	const now = Date.now()
	// prune expired
	for (const [j, exp] of Object.entries(chat.mutedUsers)) if (exp <= now) delete chat.mutedUsers[j]

	const sub = String((args && args[0]) || '').toLowerCase()
	if (command === 'mute_user' && sub === 'list') {
		// one person is stored under several id forms (lid + phone) with the
		// same expiry — collapse them, preferring the phone form for display
		const byExp = new Map()
		for (const [j, exp] of Object.entries(chat.mutedUsers)) {
			const cur = byExp.get(exp)
			if (!cur || (j.endsWith('@s.whatsapp.net') && !cur.endsWith('@s.whatsapp.net'))) byExp.set(exp, j)
		}
		const entries = [...byExp.entries()].map(([exp, j]) => [j, exp])
		if (!entries.length) return m.reply('🔊 ما كاين حتى عضو مكتوم دابا.')
		const lines = entries.map(([j, exp], i) => `${i + 1}. @${j.split('@')[0]} — باقي ${fmtDur(exp - now)}`)
		return conn.sendMessage(m.chat, { text: '🔇 *الأعضاء المكتومين:*\n\n' + lines.join('\n'), mentions: entries.map(([j]) => j) }, { quoted: m })
	}

	const target = resolveTarget(m, participants)
	if (!target) return m.reply('⚠️ رد على رسالة العضو أو منشنيه:\n*.mute_user 10m* (رد على رسالتو)\n*.unmute_user* لفك الكتم')

	// store under every known id form so the before-hook always matches
	const keys = new Set([target.jid])
	if (target.rec) { if (target.rec.id) keys.add(target.rec.id); if (target.rec.phoneNumber) keys.add(target.rec.phoneNumber) }
	const num = (target.rec && target.rec.phoneNumber ? target.rec.phoneNumber : target.jid).split('@')[0]

	if (command === 'unmute_user') {
		let had = false
		for (const k of keys) if (chat.mutedUsers[k]) { delete chat.mutedUsers[k]; had = true }
		// also clear any other stored form of the same person
		for (const k of Object.keys(chat.mutedUsers)) if (k.split('@')[0] === num) { delete chat.mutedUsers[k]; had = true }
		return m.reply(had ? `🔊 تفك الكتم على @${num}.` : `ℹ️ @${num} ما كانش مكتوم.`)
	}

	// mute_user
	if (target.rec && target.rec.admin) return m.reply('⚠️ ما يمكنش كتم مشرف.')
	const dur = parseDuration(args && args[0])
	if (dur == null) return m.reply('⚠️ مدة غير صالحة. أمثلة: *.mute_user 30s* / *10m* / *1h* / *1d* (الحد: 10 ثواني حتى 7 أيام)')
	const exp = now + dur
	for (const k of keys) chat.mutedUsers[k] = exp
	return m.reply(`🔇 تكتم @${num} لمدة *${fmtDur(dur)}* — رسايلو غادي يتمسحو حتى يسالي الوقت.` +
		(isBotAdmin ? '' : '\n⚠️ ملاحظة: البوت ماشي مشرف هنا، فالمسح ما غاديش يخدم حتى يولي مشرف.'))
}

handler.help = ['mute_user']
handler.tags = ['group']
handler.command = /^(mute_user|unmute_user)$/i

handler.before = async (m, { conn }) => {
	try {
		if (!m || !m.isGroup || m.fromMe || !m.sender || !m.message) return
		const chats = (global.db && global.db.data && global.db.data.chats) || {}
		const chat = chats[m.chat]
		if (!chat || !chat.mutedUsers) return
		const exp = chat.mutedUsers[m.sender] || 0
		if (!exp) return
		if (exp <= Date.now()) { delete chat.mutedUsers[m.sender]; return }
		const key = (m.key && m.key.id) ? m.key : { remoteJid: m.chat, fromMe: false, id: m.id, participant: m.sender }
		await conn.sendMessage(m.chat, { delete: key }).catch(() => {})
	} catch {}
}

export default handler
