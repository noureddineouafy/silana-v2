const API = 'https://temp.tf'
const COOLDOWN_MS = 30 * 1000
const CREATE_TIMEOUT_MS = 30 * 1000
const CHECK_TIMEOUT_MS = 45 * 1000

const lastUse = new Map() // `${cmd}:${sender}` -> ts

function store() {
	if (!global.db || !global.db.data) return null
	if (!global.db.data.settings) global.db.data.settings = {}
	const s = global.db.data.settings
	if (!s.tempgmail || typeof s.tempgmail !== 'object') s.tempgmail = {}
	if (!s.tempgmail.users || typeof s.tempgmail.users !== 'object') s.tempgmail.users = {}
	return s.tempgmail
}
function myEmail(sender) {
	const st = store()
	const rec = st && st.users[sender]
	return rec && rec.email ? rec.email : null
}
function saveEmail(sender, email) {
	const st = store()
	if (st) st.users[sender] = { email, createdAt: Date.now() }
}

function isOwnerUser(m, conn) {
	if (m.fromMe) return true
	try {
		const me = conn && conn.user && conn.user.id ? String(conn.user.id).split('@')[0].split(':')[0] : ''
		const sender = String(m.sender || '').split('@')[0].split(':')[0]
		if (me && sender === me) return true
		const owners = []
		if (Array.isArray(global.owner)) for (const o of global.owner) owners.push(String(Array.isArray(o) ? o[0] : o).replace(/[^0-9]/g, ''))
		return owners.indexOf(sender.replace(/[^0-9]/g, '')) >= 0
	} catch (e) { return false }
}

function cooldownLeft(cmd, sender) {
	const last = lastUse.get(cmd + ':' + sender) || 0
	const left = COOLDOWN_MS - (Date.now() - last)
	return left > 0 ? Math.ceil(left / 1000) : 0
}
function markUse(cmd, sender) { lastUse.set(cmd + ':' + sender, Date.now()) }

async function fetchJson(url, options = {}, timeoutMs = CREATE_TIMEOUT_MS) {
	const ctrl = new AbortController()
	const timer = setTimeout(() => ctrl.abort(), timeoutMs)
	try {
		const res = await fetch(url, {
			...options,
			signal: ctrl.signal,
			headers: {
				'accept': 'application/json',
				'user-agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36',
				...(options.headers || {}),
			},
		})
		const body = await res.text()
		let json = null
		try { json = JSON.parse(body) } catch (e) {}
		if (!res.ok) throw new Error('HTTP ' + res.status + (body ? ' — ' + body.slice(0, 120) : ''))
		if (!json) throw new Error('الخدمة رجعات جواب ماشي JSON')
		return json
	} finally {
		clearTimeout(timer)
	}
}

async function createAccount() {
	const json = await fetchJson(API + '/api/account?providers=gmail&dot=1&plus=1', {}, CREATE_TIMEOUT_MS)
	const email = json && (json.email || json.address)
	if (!email || typeof email !== 'string' || !email.includes('@')) throw new Error('الخدمة ما عطاتش عنوان صالح')
	return email
}

async function checkInbox(email) {
	return fetchJson(API + '/api/check', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ email, wait: true }),
	}, CHECK_TIMEOUT_MS)
}

function stripHtml(s) {
	return String(s)
		.replace(/<style[\s\S]*?<\/style>/gi, ' ')
		.replace(/<script[\s\S]*?<\/script>/gi, ' ')
		.replace(/<br\s*\/?>/gi, '\n')
		.replace(/<\/p>/gi, '\n')
		.replace(/<[^>]+>/g, ' ')
		.replace(/&nbsp;/g, ' ')
		.replace(/&amp;/g, '&')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/[ \t]+/g, ' ')
		.replace(/\n\s*\n+/g, '\n')
		.trim()
}

function findCode(text) {
	const m = String(text).match(/(?:code|otp|verification|كود|رمز)[^0-9]{0,20}(\d{4,8})/i) || String(text).match(/(?<!\d)(\d{6})(?!\d)/) || String(text).match(/(?<!\d)(\d{4,8})(?!\d)/)
	return m ? m[1] : null
}

function formatMessage(msg, idx) {
	const from = msg.from || msg.sender || msg.from_address || msg.fromAddress || msg.author || '—'
	const subject = msg.subject || msg.title || '(بلا موضوع)'
	const rawBody = msg.body || msg.text || msg.content || msg.message || msg.html || ''
	const body = stripHtml(rawBody).slice(0, 600)
	const date = msg.date || msg.time || msg.created_at || msg.createdAt || ''
	const code = findCode(subject + '\n' + body)
	let out = '✉️ *' + (idx + 1) + '. من:* ' + from + '\n📌 *الموضوع:* ' + subject
	if (date) out += '\n🕐 ' + String(date).slice(0, 40)
	if (code) out += '\n🔑 *الكود:* ' + code
	if (body) out += '\n📄 ' + body
	return out
}

let handler = async (m, { conn, text, command }) => {
	const owner = isOwnerUser(m, conn)
	const fail = (e) => m.reply('❌ خدمة البريد المؤقت ما جاوباتش دابا. عاود من بعد شوية.' + (owner ? '\n🔧 ' + (e && e.message ? e.message : e) : ''))

	if (command === 'tempgmail') {
		const left = cooldownLeft('tempgmail', m.sender)
		if (left) return m.reply('⏳ صبر ' + left + ' ثانية قبل ما تطلب عنوان جديد.')
		markUse('tempgmail', m.sender)
		try {
			const email = await createAccount()
			saveEmail(m.sender, email)
			return m.reply(
				'📧 *بريد مؤقت جديد (Gmail)*\n\n`' + email + '`\n\n' +
				'صيفط ليه أي رسالة تأكيد, ومن بعد شوف الوارد بـ:\n*.tgcheck*\n\n' +
				'⚠️ هاد العنوان مؤقت وعمومي — ما تستعملوش لحاجة حساسة.'
			)
		} catch (e) { return fail(e) }
	}

	if (command === 'tgcheck') {
		const arg = (text || '').trim()
		let email = null
		if (arg) {
			if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(arg)) return m.reply('⚠️ هادا ما باينش عنوان بريد صالح.\nالاستعمال: *.tgcheck* ولا *.tgcheck email@gmail.com*')
			email = arg
		} else {
			email = myEmail(m.sender)
			if (!email) return m.reply('📭 ما عندك حتى عنوان محفوظ.\nصايب واحد بـ *.tempgmail* أولاً, ولا عطيني العنوان: *.tgcheck email@gmail.com*')
		}
		const left = cooldownLeft('tgcheck', m.sender)
		if (left) return m.reply('⏳ صبر ' + left + ' ثانية قبل ما تعاود تقلب.')
		markUse('tgcheck', m.sender)
		await m.reply('⏳ كنقلب على الرسائل ديال `' + email + '`...\n(الخدمة كتسنّى الرسائل الجديدة, تقدر تاخد حتى 45 ثانية)')
		try {
			const json = await checkInbox(email)
			const list = Array.isArray(json && json.data) ? json.data : []
			if (!list.length) return m.reply('📭 مازال ما وصل حتى رسالة لـ `' + email + '`.\nعاود جرب من بعد ما تصيفط الرسالة بشوية.')
			const shown = list.slice(0, 5).map(formatMessage)
			let out = '📬 *الوارد ديال* `' + email + '` (' + list.length + ' رسالة' + (list.length > 1 ? '' : '') + ')\n\n' + shown.join('\n\n————————\n\n')
			if (list.length > 5) out += '\n\n…و ' + (list.length - 5) + ' رسائل خرين ما تعرضوش.'
			return m.reply(out)
		} catch (e) {
			if (e && (e.name === 'AbortError' || /aborted/i.test(e.message || ''))) {
				return m.reply('⌛ سالات مدة الانتظار (45 ثانية) وما وصل حتى رسالة جديدة لـ `' + email + '`.\nعاود *.tgcheck* من بعد شوية.')
			}
			return fail(e)
		}
	}
}

handler.help = ['tempgmail', 'tgcheck']
handler.tags = ['tools']
handler.command = /^(tempgmail|tgcheck)$/i
export default handler
    
