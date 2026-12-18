// .fuel / .محروقات — Moroccan fuel prices (added 2026-12-02, owner pick #12).
// Source: 3rabmirror.com/fuel-prices-morocco/ — a tracker page that republishes
// Le360's Casablanca station rounds per company after every price revision.
// Morocco has NO single official price (liberalized), so the reply says so.
// Verified live from the bot's network path 2026-12-02 (HTTP 200, clean table).
// Cached 1h in memory to stay polite.

const PAGE_URL = 'https://www.3rabmirror.com/fuel-prices-morocco/'
const COMPANIES = ['Afriquia', 'Winxo', 'Petromin', 'TotalEnergies', 'Shell', 'أفريقيا', 'وينكسو', 'بترومين', 'توتال', 'شل']
let cache = { at: 0, text: null }

async function fetchPrices() {
	if (cache.text && Date.now() - cache.at < 3600 * 1000) return cache.text
	const ctrl = new AbortController()
	const timer = setTimeout(() => ctrl.abort(), 30000)
	let html
	try {
		const res = await fetch(PAGE_URL, {
			headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' },
			signal: ctrl.signal,
		})
		if (!res.ok) throw new Error('HTTP ' + res.status)
		html = await res.text()
	} finally {
		clearTimeout(timer)
	}
	const rows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)]
		.map((m) => m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
		.filter((t) => /\d+\.\d{2}/.test(t) && /20\d{2}-\d{2}-\d{2}/.test(t))
	const parsed = []
	for (const row of rows) {
		if (!COMPANIES.some((c) => row.includes(c))) continue
		const prices = [...row.matchAll(/\d+\.\d{2}/g)].map((x) => x[0])
		const date = (row.match(/20\d{2}-\d{2}-\d{2}/) || [])[0]
		if (prices.length < 2 || !date) continue
		const name = row.slice(0, row.indexOf(prices[0])).trim().replace(/\s+/g, ' ')
		parsed.push({ name, diesel: prices[0], petrol: prices[1], date })
	}
	if (!parsed.length) throw new Error('ما لقيت حتى سعر فالصفحة')
	const latest = parsed.map((p) => p.date).sort().slice(-1)[0]
	const today = parsed.filter((p) => p.date === latest)
	const lines = today.map((p) => `• *${p.name}*\n   ⛽ غازوال: ${p.diesel} درهم | بنزين: ${p.petrol} درهم`)
	const text =
		`⛽ *أسعار المحروقات — الدار البيضاء*\n📅 آخر تحديث: ${latest}\n\n` +
		lines.join('\n') +
		`\n\n💡 الأسعار بالدرهم للتر، و كتختلف شوية حسب المدينة و المحطة (ما كاينش سعر رسمي موحد).\nالمصدر: رصد Le360 عبر 3rabmirror`
	cache = { at: Date.now(), text }
	return text
}

let handler = async (m, { conn }) => {
	try {
		await m.react('⛽').catch(() => {})
		const text = await fetchPrices()
		return m.reply(text)
	} catch (e) {
		return m.reply('❌ ما قدرت نجيب الأسعار دابا. عاود من بعد شوية.')
	}
}

handler.help = ['fuel']
handler.tags = ['info']
handler.command = /^(fuel|carburant|محروقات|المحروقات)$/i

export default handler
