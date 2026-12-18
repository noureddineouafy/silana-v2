// .rules / .قوانين — group rules (added 2026-12-02, owner pick #16).
// .rules            -> show the group's rules
// .rules set <text> -> (admin/owner) save the rules
// .rules clear      -> (admin/owner) remove them
// When rules exist, they are also posted (mentioning the newcomer) whenever
// someone joins the group — via this plugin's own group-participants.update
// listener (same pattern as antibot.js), throttled to one post per group
// per 30s so mass-joins don't spam.

function chatOf(jid) {
	global.db = global.db || {}
	global.db.data = global.db.data || {}
	global.db.data.chats = global.db.data.chats || {}
	let chat = global.db.data.chats[jid]
	if (!chat || typeof chat !== 'object') chat = global.db.data.chats[jid] = {}
	return chat
}

let handler = async (m, { conn, text, isAdmin, isOwner }) => {
	if (!m.isGroup) return m.reply('👥 هاد الأمر كيخدم غير فالمجموعات.')
	const chat = chatOf(m.chat)
	const arg = String(text || '').trim()
	if (/^set\b/i.test(arg)) {
		if (!(isAdmin || isOwner)) return m.reply('⛔ غير مشرفي المجموعة يقدرو يبدلو القوانين.')
		const rules = arg.replace(/^set\b/i, '').trim()
		if (!rules) return m.reply('⚠️ كتب القوانين بعد set:\n*.rules set* ممنوع السب، ممنوع الروابط...')
		if (rules.length > 2000) return m.reply('⚠️ القوانين طويلة بزاف (الحد 2000 حرف).')
		chat.rules = rules
		return m.reply('✅ *تسجلت قوانين المجموعة.*\nغادي تبان بـ *.rules* و توصل لأي عضو جديد.')
	}
	if (/^(clear|off|مسح)$/i.test(arg)) {
		if (!(isAdmin || isOwner)) return m.reply('⛔ غير مشرفي المجموعة.')
		delete chat.rules
		return m.reply('🗑️ تحيدت قوانين المجموعة.')
	}
	if (!chat.rules) return m.reply('📋 ما كاينين قوانين مسجلة لهاد المجموعة.\nالمشرف يقدر يسجلهم بـ *.rules set <النص>*')
	return m.reply('📋 *قوانين المجموعة:*\n\n' + chat.rules)
}

handler.help = ['rules']
handler.tags = ['group']
handler.command = /^(rules|قوانين)$/i

// ---- auto-send rules to newcomers ----
const G = globalThis
if (!G.__rulesHook) {
	G.__rulesHook = true
	G.__rulesLastPost = new Map()
	const register = () => {
		const conn = global.conn
		if (!conn || !conn.ev || G.__rulesConn === conn) return
		if (G.__rulesConn && G.__rulesListener) {
			try { G.__rulesConn.ev.removeListener('group-participants.update', G.__rulesListener) } catch {}
		}
		const fn = async (update) => {
			try {
				if (!update || update.action !== 'add' || !Array.isArray(update.participants)) return
				const chat = (global.db && global.db.data && global.db.data.chats || {})[update.id]
				if (!chat || !chat.rules) return
				const last = G.__rulesLastPost.get(update.id) || 0
				if (Date.now() - last < 30000) return
				G.__rulesLastPost.set(update.id, Date.now())
				const newcomers = update.participants
					.map((p) => (typeof p === 'string' ? p : p.phoneNumber || p.id || ''))
					.filter((j) => typeof j === 'string' && j.includes('@'))
				if (!newcomers.length) return
				const mentions = newcomers.filter((j) => typeof j === 'string' && (j.endsWith('@s.whatsapp.net') || j.endsWith('@lid')) && j.split('@')[0] && j.split('@')[0] !== 'undefined')
				if (!mentions.length) return
				await global.conn.sendMessage(update.id, {
					text: '👋 مرحباً ' + mentions.map((j) => '@' + j.split('@')[0]).join(' ') + '\n\n📋 *قوانين المجموعة:*\n\n' + chat.rules,
					mentions,
				})
			} catch {}
		}
		conn.ev.on('group-participants.update', fn)
		G.__rulesConn = conn
		G.__rulesListener = fn
	}
	register()
	setInterval(register, 30000)
}

export default handler
