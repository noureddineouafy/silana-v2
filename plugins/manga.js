/*
  .manga — manga downloader for Silana v2 (2026-11-28), built on
  elboletaire/manga-downloader v26.0.0 (AGPL-3.0, open source), a single
  Go binary at ../../bin/manga-downloader (same pattern as yt-dlp).

  Interactive flow (user request, buttons/lists like .yts):
    .manga <name>            → MangaDex search, up to 15 results as a
                               selectable list
    (tap a series)           → .mangaseries <id>: language picker list
    (tap a language)         → .mangachaps <id> <lang> [page]: chapter
                               list, 20 per page, with prev/next rows
    (tap a chapter)          → .mangadl <id> <lang> <number>: downloads
                               that chapter as PDF and sends it
  Direct mode kept: .manga <series url> <chapters> [lang]
  and .mangalist <series url> [lang] (plain text list).
  Limits: max 5 chapters per direct request, 80MB per file, PDF only.
  Search uses the free MangaDex API (no key); downloads use the binary,
  which inherits the bot's (credential-free) proxy env.
*/

import { execFile } from 'node:child_process'
import { readdir, readFile, stat, rm, mkdtemp } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import os from 'node:os'

const BIN = fileURLToPath(new URL('../../bin/manga-downloader', import.meta.url))
const MAX_CHAPTERS = 5
const MAX_FILE = 80 * 1024 * 1024
const TIMEOUT_MS = 8 * 60 * 1000
const PAGE_SIZE = 20

const LANG_NAMES = {
	ar: 'العربية', en: 'English', fr: 'Français', es: 'Español', 'pt-br': 'Português (BR)',
	pt: 'Português', it: 'Italiano', de: 'Deutsch', ru: 'Русский', ja: '日本語', ko: '한국어',
	'zh-hk': '中文 (HK)', zh: '中文', tr: 'Türkçe', id: 'Bahasa Indonesia', vi: 'Tiếng Việt',
	th: 'ไทย', pl: 'Polski', uk: 'Українська', hi: 'हिन्दी', ca: 'Català', el: 'Ελληνικά',
	he: 'עברית', ro: 'Română',
}
const langName = (code) => LANG_NAMES[code] || String(code || '').toUpperCase()

function run(args, timeoutMs = TIMEOUT_MS) {
	return new Promise((resolve, reject) => {
		execFile(BIN, args, { timeout: timeoutMs, maxBuffer: 1 << 26 }, (err, stdout, stderr) => {
			const out = String(stdout || '') + String(stderr || '')
			if (err) {
				const tail = out.trim().split('\n').filter(Boolean).slice(-3).join(' | ')
				return reject(new Error(tail || err.message))
			}
			resolve(out)
		})
	})
}

function chapterCount(spec) {
	let n = 0
	for (const part of spec.split(',')) {
		const m = part.trim().match(/^(\d+)(?:-(\d+))?$/)
		if (!m) return -1
		n += m[2] ? (Number(m[2]) - Number(m[1]) + 1) : 1
		if (n < 0) return -1
	}
	return n
}

const isUrl = (s) => /^https?:\/\/\S+$/i.test(s || '')
const cut = (s, n) => { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s }
const seriesUrl = (id) => `https://mangadex.org/title/${id}`

// ---- series chapter data (from the binary's `list --json`) ----
const listCache = new Map() // id -> { title, chapters, at }
async function getSeriesData(id) {
	const hit = listCache.get(id)
	if (hit && Date.now() - hit.at < 30 * 60 * 1000) return hit
	const out = await run(['list', '--json', '--language', 'all', seriesUrl(id)], 180000)
	const data = JSON.parse(out)
	const entry = { title: data.title || 'Manga', chapters: Array.isArray(data.chapters) ? data.chapters : [], at: Date.now() }
	listCache.set(id, entry)
	if (listCache.size > 10) listCache.delete(listCache.keys().next().value)
	return entry
}

function chaptersForLang(data, lang) {
	const byNumber = new Map()
	for (const ch of data.chapters) {
		if (ch.language !== lang) continue
		if (!byNumber.has(ch.number)) byNumber.set(ch.number, ch)
	}
	return [...byNumber.values()].sort((a, b) => Number(a.number) - Number(b.number))
}

// ---- list UI helper (same sendButton pattern as .yts / .menu) ----
async function sendList(conn, m, { text, listTitle, sections }) {
	await conn.sendButton(m.chat, {
		text,
		footer: global.namebot || 'SILANA BOT',
		buttons: [{
			name: 'single_select',
			buttonParamsJson: JSON.stringify({ title: listTitle, sections }),
		}],
		messageParamsJson: JSON.stringify({
			bottom_sheet: { list_title: listTitle, button_title: 'Choose', in_thread_buttons_limit: 1 },
		}),
	}, { quoted: m })
}

// ---- download + send (shared by direct mode and .mangadl) ----
async function downloadAndSend(m, conn, url, spec, lang) {
	let dir
	try {
		dir = await mkdtemp(path.join(os.tmpdir(), 'manga-'))
		await run(['--format', 'pdf', '-o', dir, ...(lang ? ['--language', lang] : []), url, spec])
		const files = (await readdir(dir)).filter(f => f.toLowerCase().endsWith('.pdf')).sort()
		if (!files.length) throw new Error('No chapters were downloaded (check the link, chapters and language).')
		for (const f of files) {
			const fp = path.join(dir, f)
			const st = await stat(fp)
			if (st.size > MAX_FILE) {
				await m.reply(`⚠️ Skipped "${f}": ${(st.size / 1048576).toFixed(1)}MB is over the ${MAX_FILE / 1048576}MB limit.`)
				continue
			}
			const buf = await readFile(fp)
			await conn.sendMessage(m.chat, {
				document: buf,
				mimetype: 'application/pdf',
				fileName: f,
				caption: `📚 ${f.replace(/\.pdf$/i, '')}`,
			}, { quoted: m })
		}
		await m.react('✅')
	} finally {
		if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {})
	}
}

// ---- step 1: search by name on MangaDex ----
async function searchFlow(m, { conn, usedPrefix, query }) {
	const api = `https://api.mangadex.org/manga?title=${encodeURIComponent(query)}&limit=15&order[relevance]=desc&contentRating[]=safe&contentRating[]=suggestive&contentRating[]=erotica`
	const res = await fetch(api)
	if (!res.ok) throw new Error(`MangaDex search failed (HTTP ${res.status})`)
	const data = await res.json()
	const results = (data.data || []).map(s => {
		const a = s.attributes || {}
		const title = a.title?.en || Object.values(a.title || {})[0] || 'Untitled'
		return { id: s.id, title, year: a.year, status: a.status }
	}).filter(r => r.title)
	if (!results.length) {
		await m.react('❌')
		return m.reply(`No manga found for "${query}". Try another name.`)
	}
	const rows = results.map(r => ({
		title: cut(r.title, 24),
		description: cut([r.year, r.status].filter(Boolean).join(' • '), 72),
		id: `${usedPrefix}mangaseries ${r.id}`,
	}))
	await sendList(conn, m, {
		text: `🔍 *${results.length} results for "${query}"*\nTap a series to see its languages and chapters.`,
		listTitle: 'Manga Search',
		sections: [{ title: 'SEARCH RESULTS', rows }],
	})
	await m.react('✅')
}

// ---- step 2: language picker ----
async function seriesFlow(m, { conn, usedPrefix, id }) {
	const data = await getSeriesData(id)
	const counts = {}
	for (const ch of data.chapters) counts[ch.language] = (counts[ch.language] || 0) + 1
	const langs = Object.keys(counts).sort((a, b) => counts[b] - counts[a])
	if (!langs.length) throw new Error('No chapters found for this series.')
	const rows = langs.map(l => ({
		title: cut(`🌐 ${langName(l)}`, 24),
		description: cut(`${counts[l]} chapters`, 72),
		id: `${usedPrefix}mangachaps ${id} ${l} 0`,
	}))
	await sendList(conn, m, {
		text: `📚 *${data.title}*\nChoose a language:`,
		listTitle: 'Languages',
		sections: [{ title: 'LANGUAGES', rows }],
	})
	await m.react('✅')
}

// ---- step 3: chapter picker (paged) ----
async function chaptersFlow(m, { conn, usedPrefix, id, lang, page }) {
	const data = await getSeriesData(id)
	const chapters = chaptersForLang(data, lang)
	if (!chapters.length) throw new Error(`No chapters in ${langName(lang)} for this series.`)
	const pages = Math.ceil(chapters.length / PAGE_SIZE)
	const p = Math.min(Math.max(0, page || 0), pages - 1)
	const slice = chapters.slice(p * PAGE_SIZE, (p + 1) * PAGE_SIZE)
	const rows = slice.map(ch => ({
		title: cut(`Chapter ${ch.number}`, 24),
		description: cut(String(ch.title || '').replace(/^Chapter\s+\S+\s*/i, '') || (ch.group || ''), 72),
		id: `${usedPrefix}mangadl ${id} ${lang} ${ch.number}`,
	}))
	const sections = [{ title: `${data.title} — ${langName(lang)} (${chapters.length})`.slice(0, 60), rows }]
	const nav = []
	if (p > 0) nav.push({ title: '⬅️ Previous page', description: `Chapters ${p * PAGE_SIZE - PAGE_SIZE + 1}-${p * PAGE_SIZE}`, id: `${usedPrefix}mangachaps ${id} ${lang} ${p - 1}` })
	if (p < pages - 1) nav.push({ title: '➡️ Next page', description: `Chapters ${(p + 1) * PAGE_SIZE + 1}-${Math.min(chapters.length, (p + 2) * PAGE_SIZE)}`, id: `${usedPrefix}mangachaps ${id} ${lang} ${p + 1}` })
	if (nav.length) sections.push({ title: 'PAGES', rows: nav })
	await sendList(conn, m, {
		text: `📚 *${data.title}* — ${langName(lang)}\nPage ${p + 1}/${pages}. Tap a chapter to download it as PDF.`,
		listTitle: 'Chapters',
		sections,
	})
	await m.react('✅')
}

const handler = async (m, { conn, usedPrefix, command, args, text }) => {
	try {
		if (command === 'mangaseries') {
			if (!args[0]) return m.reply('Missing series id.')
			await m.react('⏳')
			return await seriesFlow(m, { conn, usedPrefix, id: args[0] })
		}
		if (command === 'mangachaps') {
			if (!args[0] || !args[1]) return m.reply('Missing series id or language.')
			await m.react('⏳')
			return await chaptersFlow(m, { conn, usedPrefix, id: args[0], lang: args[1], page: parseInt(args[2] || '0', 10) || 0 })
		}
		if (command === 'mangadl') {
			if (!args[0] || !args[1] || !args[2]) return m.reply('Missing download parameters.')
			await m.react('⏳')
			return await downloadAndSend(m, conn, seriesUrl(args[0]), String(args[2]), args[1])
		}

		if (command === 'mangalist') {
			const url = args[0]
			if (!isUrl(url)) return m.reply(`Usage: ${usedPrefix}mangalist <series link> [lang]`)
			await m.react('⏳')
			const lang = args[1] && /^[a-z]{2}(-[a-z]{2})?$/i.test(args[1]) ? args[1] : null
			const out = await run(['list', ...(lang ? ['--language', lang] : []), url], 180000)
			const lines = out.trim().split('\n')
			await m.reply(lines.slice(0, 61).join('\n') + (lines.length > 61 ? `\n… (${lines.length - 61} more lines)` : ''))
			return await m.react('✅')
		}

		// command === 'manga'
		const first = args[0] || ''
		if (isUrl(first)) {
			// direct mode: .manga <url> <chapters> [lang]
			const spec = (args[1] || '').trim()
			const count = chapterCount(spec)
			if (!spec || count < 0) return m.reply(`Specify the chapters, e.g. ${usedPrefix}manga <link> 1 or 1-3 or 1,3,5`)
			if (count > MAX_CHAPTERS) return m.reply(`Limit: max ${MAX_CHAPTERS} chapters per request (you asked for ${count}).`)
			const lang = args[2] && /^[a-z]{2}(-[a-z]{2})?$/i.test(args[2]) ? args[2] : null
			await m.react('⏳')
			return await downloadAndSend(m, conn, first, spec, lang)
		}

		const query = (text || '').trim()
		if (!query) {
			return m.reply(
				`📚 *MANGA*\n\n` +
				`*Search by name:*\n${usedPrefix}manga <name>\nExample: ${usedPrefix}manga one piece\n\n` +
				`Then tap: series → language → chapter, and the chapter arrives as PDF.\n\n` +
				`*Direct (with a series link):*\n${usedPrefix}manga <link> <chapters> [lang]`
			)
		}
		await m.react('⏳')
		return await searchFlow(m, { conn, usedPrefix, query })
	} catch (e) {
		console.error(`${command} error:`, e.message)
		await m.react('❌').catch(() => {})
		m.reply(`Failed: ${e.message}`)
	}
}

handler.help = ['manga', 'mangalist']
handler.tags = ['downloader']
handler.command = ['manga', 'mangalist', 'mangaseries', 'mangachaps', 'mangadl']
handler.limit = false

export default handler
