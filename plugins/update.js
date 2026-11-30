// plugins/update.js — Silana v2 auto-update from the official GitHub repo.
//
// .update        → pull new/changed plugins from GitHub and apply them
// .update check  → report only what would change, apply nothing
//
// Source of truth: github.com/noureddineouafy/silana-v2 (default branch,
// resolved live — currently "master"). Only the plugins/ folder is updated:
// new files are added, changed files are replaced. Local-only plugins are
// never deleted. config.js, sessions/, data/ and database files are never
// touched. If core files (main.js, handler.js, index.js, lib/) differ from
// the repo, they are only REPORTED — a core update needs a manual full
// update, it is never applied from here.
//
// Safety order on apply: download everything to a temp dir first → verify
// each file's git blob SHA against the repo tree → `node --check` every
// file (one failure aborts the whole update, nothing is changed) → back up
// the replaced files into app/backups/update-<timestamp>/ → copy in
// (update.js itself, if ever changed, is copied last) → the base's plugin
// watcher hot-reloads everything. Version state lives in
// app/data/update-state.json (last applied remote commit SHA).

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'

const execFileP = promisify(execFile)

const REPO = process.env.SILANA_UPDATE_REPO || 'noureddineouafy/silana-v2'
const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PLUGINS_DIR = path.join(APP_DIR, 'plugins')
const STATE_FILE = path.join(APP_DIR, 'data', 'update-state.json')
const CORE_WATCH = ['main.js', 'handler.js', 'index.js'] // + lib/*.js from the tree

const ghHeaders = { 'User-Agent': 'silana-v2-update', Accept: 'application/vnd.github+json' }

async function fetchJson(url) {
	const res = await fetch(url, { headers: ghHeaders, signal: AbortSignal.timeout(30000) })
	if (!res.ok) throw new Error(`GitHub API ${res.status} — ${url.split('github.com/')[1] || url}`)
	return res.json()
}

async function fetchBuffer(url) {
	const res = await fetch(url, { headers: { 'User-Agent': 'silana-v2-update' }, signal: AbortSignal.timeout(60000) })
	if (!res.ok) throw new Error(`Download ${res.status} — ${url}`)
	return Buffer.from(await res.arrayBuffer())
}

// Git blob SHA-1: sha1("blob <len>\0" + content) — lets us compare local
// files against the repo tree without downloading anything.
function blobSha(buf) {
	return crypto.createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${buf.length}\0`), buf])).digest('hex')
}

function localBlobSha(absPath) {
	try { return blobSha(fs.readFileSync(absPath)) } catch { return null }
}

function readState() {
	try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) } catch { return {} }
}

function writeState(state) {
	fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true })
	fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2))
}

// Build the update plan: what the repo has vs what is on disk.
async function buildPlan() {
	const repoInfo = await fetchJson(`https://api.github.com/repos/${REPO}`)
	const branch = repoInfo.default_branch || 'master'
	const head = await fetchJson(`https://api.github.com/repos/${REPO}/commits/${branch}`)
	const headSha = head.sha
	const tree = await fetchJson(`https://api.github.com/repos/${REPO}/git/trees/${branch}?recursive=1`)
	if (tree.truncated) throw new Error('Repo tree too large (truncated by GitHub)')
	const blobs = new Map()
	for (const e of tree.tree || []) if (e.type === 'blob') blobs.set(e.path, e.sha)

	const added = [], changed = []
	for (const [p, sha] of blobs) {
		if (!p.startsWith('plugins/') || !p.endsWith('.js')) continue
		const local = localBlobSha(path.join(APP_DIR, p))
		if (local === null) added.push(p)
		else if (local !== sha) changed.push(p)
	}

	const coreDiff = []
	for (const p of CORE_WATCH) if (blobs.has(p) && localBlobSha(path.join(APP_DIR, p)) !== blobs.get(p)) coreDiff.push(p)
	for (const p of blobs.keys()) {
		if (p.startsWith('lib/') && p.endsWith('.js') && localBlobSha(path.join(APP_DIR, p)) !== blobs.get(p)) coreDiff.push(p)
	}

	let localOnly = 0
	try {
		const remoteNames = new Set([...blobs.keys()].filter((p) => p.startsWith('plugins/')).map((p) => p.slice(8)))
		localOnly = fs.readdirSync(PLUGINS_DIR).filter((f) => f.endsWith('.js') && !remoteNames.has(f)).length
	} catch {}

	return { branch, headSha, blobs, added, changed, coreDiff, localOnly }
}

const base = (p) => p.replace(/^plugins\//, '')
const stamp = () => {
	const d = new Date()
	const p = (n) => String(n).padStart(2, '0')
	return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

function fmtList(title, files) {
	if (!files.length) return ''
	const shown = files.slice(0, 30).map((f) => `• ${base(f)}`).join('\n')
	const extra = files.length > 30 ? `\n• … +${files.length - 30}` : ''
	return `\n\n${title} (${files.length}):\n${shown}${extra}`
}

let running = false

let handler = async (m, { text }) => {
	if (running) return m.reply('⏳ كاين تحديث خدام دابا، تسنى حتى يكمل.')
	running = true
	try {
		const checkOnly = (text || '').trim().toLowerCase().startsWith('check')
		await m.reply(checkOnly ? '🔍 كنقلب على تحديثات…' : '🔄 كنقلب على تحديثات…')

		const plan = await buildPlan()
		const { branch, headSha, blobs, added, changed, coreDiff, localOnly } = plan
		const coreNote = coreDiff.length
			? `\n\n⚠️ كاين تحديث فملفات النواة (ما كيتطبقش من هنا، خاص تحديث يدوي كامل):\n${coreDiff.map((f) => `• ${f}`).join('\n')}`
			: ''
		const localNote = localOnly ? `\n\nℹ️ عندك ${localOnly} إضافة محلية ماشي فالمستودع — ما غاديش تتقاس.` : ''

		if (!added.length && !changed.length) {
			writeState({ repo: REPO, branch, sha: headSha, updatedAt: new Date().toISOString(), note: 'up-to-date' })
			return m.reply(`✅ أنت على آخر نسخة\n📌 ${REPO} @ ${branch} — ${headSha.slice(0, 7)}` + coreNote + localNote)
		}

		if (checkOnly) {
			return m.reply(
				`🔍 *تحديث متوفر* — ${REPO} @ ${branch} (${headSha.slice(0, 7)})` +
				fmtList('🆕 إضافات جديدة', added) +
				fmtList('♻️ غادي تتبدل', changed) +
				`\n\nباش تطبق التحديث صيفط: .update` + coreNote + localNote
			)
		}

		// ---- APPLY ----
		const targets = [...added, ...changed]
		const tmpDir = path.join(APP_DIR, 'tmp', `update-${stamp()}`)
		fs.mkdirSync(tmpDir, { recursive: true })
		try {
			// 1) Download everything first, verify integrity against the tree.
			for (const p of targets) {
				const buf = await fetchBuffer(`https://raw.githubusercontent.com/${REPO}/${branch}/${p}`)
				if (blobSha(buf) !== blobs.get(p)) throw new Error(`SHA mismatch — ${base(p)}`)
				const dest = path.join(tmpDir, base(p))
				fs.mkdirSync(path.dirname(dest), { recursive: true })
				fs.writeFileSync(dest, buf)
			}
			// 2) Syntax-check everything; one failure aborts the whole update.
			for (const p of targets) {
				try {
					await execFileP(process.execPath, ['--check', path.join(tmpDir, base(p))], { timeout: 20000 })
				} catch {
					throw new Error(`ABORT: ${base(p)} — SyntaxError`)
				}
			}
			// 3) Back up the files being replaced.
			const backupDir = path.join(APP_DIR, 'backups', `update-${stamp()}`)
			fs.mkdirSync(backupDir, { recursive: true })
			for (const p of changed) {
				const dest = path.join(backupDir, base(p))
				fs.mkdirSync(path.dirname(dest), { recursive: true })
				fs.copyFileSync(path.join(APP_DIR, p), dest)
			}
			fs.writeFileSync(path.join(backupDir, 'manifest.json'), JSON.stringify({ repo: REPO, branch, sha: headSha, at: new Date().toISOString(), added, changed }, null, 2))
			// 4) Copy in — update.js itself goes last so it never swaps mid-run.
			const ordered = [...targets].sort((a, b) => (a === 'plugins/update.js' ? 1 : 0) - (b === 'plugins/update.js' ? 1 : 0))
			for (const p of ordered) {
				const dest = path.join(APP_DIR, p)
				fs.mkdirSync(path.dirname(dest), { recursive: true })
				fs.copyFileSync(path.join(tmpDir, base(p)), dest)
			}
			// 5) Record the applied version.
			writeState({ repo: REPO, branch, sha: headSha, updatedAt: new Date().toISOString(), added, changed })

			return m.reply(
				`✅ *تم التحديث بنجاح* — ${REPO} @ ${branch} (${headSha.slice(0, 7)})` +
				fmtList('🆕 إضافات جديدة', added) +
				fmtList('♻️ تجددات', changed) +
				`\n\n💾 النسخة القديمة محفوظة فـ backups/${path.basename(backupDir)}\nالإضافات كتتحمل تلقائياً (hot-reload).` +
				coreNote + localNote
			)
		} finally {
			try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch {}
		}
	} catch (e) {
		return m.reply(`❌ فشل التحديث: ${e.message}\nما تبدل والو — حاول مرة أخرى من بعد.`)
	} finally {
		running = false
	}
}

handler.help = ['update', 'update check']
handler.tags = ['owner']
handler.command = ['update']
handler.owner = true

export default handler
                       
