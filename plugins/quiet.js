// .quiet / .هدوء — quiet hours (added 2026-12-02, owner pick #18).
// .quiet on [23:00 07:00]  (admin/owner) enable: the bot switches the group
// .quiet off               to announcement-only during the window, and back
// .quiet                   to open outside it. Checked every minute by a
// guarded interval; state lives in db chats[jid].quiet so restarts keep it.
// Times are Africa/Casablanca. The bot must be a group admin to apply.

function chatOf(jid) {
	global.db = global.db || {}
	global.db.data = global.db.data || {}
	global.db.data.chats = global.db.data.chats || {}
	let chat = global.db.data.chats[jid]
	if (!chat || typeof chat !== 'object') chat = global.db.data.chats[jid] = {}
	return chat
}

function nowMinutesCasa() {
	const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Casablanca', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date())
	let h = 0, min = 0
	for (const p of parts) { if (p.type === 'hour') h = Number(p.value); if (p.type === 'minute') min = Number(p.value) }
	return h * 60 + min
}
function toMin(hhmm) {
	const m = String(hhmm || '').match(/^(\d{1,2}):(\d{2})$/)
	if (!m) return null
	const v = Number(m[1]) * 60 + Number(m[2])
	return v >= 0 && v < 1440 ? v : null
}
function inWindow(now, start, end) {
	if (start === end) return false
	if (start < end) return now >= start && now < end
	return now >= start || now < end // overnight window
}

let handler = async (m, { conn, text, args, isAdmin, isOwner, isBotAdmin }) => {
	if (!m.isGroup) return m.reply('👥 هاد الأمر كيخدم غير فالمجموعات.')
	const chat = chatOf(m.chat)
	chat.quiet = chat.quiet && typeof chat.quiet === 'object' ? chat.quiet : { enabled: false, start: '23:00', end: '07:00', applied: null }
	const q = chat.quiet
	const sub = String((args && args[0]) || '').toLowerCase()
	if (sub === 'on') {
		if (!(isAdmin || isOwner)) return m.reply('⛔ غير مشرفي المجموعة.')
		if (!isBotAdmin) return m.reply('⚠️ خاص البوت يكون مشرف فالمجموعة باش يطبق الهدوء.')
		const start = (args[1] && toMin(args[1]) != null) ? args[1] : '23:00'
		const end = (args[2] && toMin(args[2]) != null) ? args[2] : '07:00'
		q.enabled = true; q.start = start; q.end = end
		return m.reply(`🌙 *تفعّل وقت الهدوء*: من *${start}* حتى *${end}* (توقيت المغرب).\nف هاد الفترة المجموعة غادي تكون للإعلانات فقط (غير المشرفين يقدرو يهضرو).`)
	}
	if (sub === 'off') {
		if (!(isAdmin || isOwner)) return m.reply('⛔ غير مشرفي المجموعة.')
		q.enabled = false
		if (q.applied === 'closed') {
			try { await conn.groupSettingUpdate(m.chat, 'not_announcement'); q.applied = 'open' } catch {}
		}
		return m.reply('🔓 *تطفى وقت الهدوء* لهاد المجموعة.')
	}
	return m.reply(q.enabled
		? `🌙 وقت الهدوء *مفعّل*: من *${q.start}* حتى *${q.end}*.\nالحالة دابا: ${q.applied === 'closed' ? 'المجموعة ساكتة 🔇' : 'المجموعة مفتوحة 🔊'}`
		: '🌙 وقت الهدوء *مطفي*.\nفعّلو بـ *.quiet on 23:00 07:00*')
}

handler.help = ['quiet']
handler.tags = ['group']
handler.command = /^(quiet|هدوء)$/i

// ---- scheduler ----
const G = globalThis
if (!G.__quietHook) {
	G.__quietHook = true
	const tick = async () => {
		try {
			const conn = global.conn
			const chats = (global.db && global.db.data && global.db.data.chats) || {}
			if (!conn || typeof conn.groupSettingUpdate !== 'function') return
			const now = nowMinutesCasa()
			for (const [jid, chat] of Object.entries(chats)) {
				const q = chat && chat.quiet
				if (!q || !q.enabled || !jid.endsWith('@g.us')) continue
				const start = toMin(q.start), end = toMin(q.end)
				if (start == null || end == null) continue
				const shouldClose = inWindow(now, start, end)
				const applied = q.applied === 'closed'
				if (shouldClose === applied) continue
				if (q.retryAfter && Date.now() < q.retryAfter) continue
				try {
					await conn.groupSettingUpdate(jid, shouldClose ? 'announcement' : 'not_announcement')
					q.applied = shouldClose ? 'closed' : 'open'
					delete q.retryAfter
					await conn.sendMessage(jid, { text: shouldClose
						? `🌙 *بدا وقت الهدوء* (حتى ${q.end}) — المجموعة ولات للإعلانات فقط. تصبحو على خير 😴`
						: `☀️ *سالا وقت الهدوء* — المجموعة رجعات مفتوحة للجميع. صباح الخير!` }).catch(() => {})
				} catch (e) {
					q.retryAfter = Date.now() + 10 * 60 * 1000
				}
			}
		} catch {}
	}
	setInterval(tick, 60 * 1000)
	setTimeout(tick, 45 * 1000)
}

export default handler
