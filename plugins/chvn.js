

import fs from 'fs'
import os from 'os'
import path from 'path'
import crypto from 'crypto'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { prepareWAMessageMedia, generateMessageIDV2, proto } from 'baileys'

const execFileP = promisify(execFile)
const MAX_SIZE = 20 * 1024 * 1024
const WAVE_BARS = 64
const DEFAULT_CHANNEL = '120363285847738492@newsletter' // owner's channel

async function convertToOpus(inputBuffer) {
	const id = crypto.randomBytes(6).toString('hex')
	const inFile = path.join(os.tmpdir(), `chvn_in_${id}.bin`)
	const outFile = path.join(os.tmpdir(), `chvn_out_${id}.ogg`)
	try {
		fs.writeFileSync(inFile, inputBuffer)
		await execFileP('ffmpeg', [
			'-y', '-i', inFile, '-vn', '-map_metadata', '-1',
			'-ac', '1', '-ar', '48000',
			'-c:a', 'libopus', '-b:a', '32k', '-application', 'voip',
			'-frame_duration', '60', outFile
		], { timeout: 120000 })
		const buffer = fs.readFileSync(outFile)
		if (buffer.length < 1000) throw new Error('Conversion produced an empty file.')
		return { buffer, ...(await buildWaveform(outFile)) }
	} finally {
		for (const f of [inFile, outFile]) { try { fs.rmSync(f, { force: true }) } catch {} }
	}
}

// 64-bar waveform + duration, from the source plugin (ffmpeg decode to
// 8kHz s16le PCM, per-block average amplitude normalised to 4..100).
async function buildWaveform(file) {
	const RATE = 8000
	const { stdout } = await execFileP('ffmpeg', [
		'-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', String(RATE), '-f', 's16le', 'pipe:1'
	], { encoding: 'buffer', maxBuffer: 256 * 1024 * 1024, timeout: 120000 })
	const total = Math.floor(stdout.length / 2)
	const seconds = Math.max(1, Math.round(total / RATE))
	const waveform = new Uint8Array(WAVE_BARS)
	if (total < WAVE_BARS) return { waveform: waveform.fill(10), seconds }
	const block = Math.floor(total / WAVE_BARS)
	const avg = new Array(WAVE_BARS)
	for (let i = 0; i < WAVE_BARS; i++) {
		let sum = 0
		for (let j = 0; j < block; j++) sum += Math.abs(stdout.readInt16LE((i * block + j) * 2))
		avg[i] = sum / block
	}
	const max = Math.max(...avg)
	if (!max) return { waveform: waveform.fill(5), seconds }
	for (let i = 0; i < WAVE_BARS; i++) waveform[i] = Math.max(4, Math.min(100, Math.round((avg[i] / max) * 100)))
	return { waveform, seconds }
}

// Post a voice note to a newsletter via the raw plaintext message
// query — the only route WhatsApp actually publishes for VN posts
// (plain sendMessage is accepted but silently dropped, live-verified
// 2026-11-28 on the user's test channel 'b').
async function postVoiceNote(conn, channelId, buffer, waveform, seconds) {
	const prepared = await prepareWAMessageMedia(
		{ audio: buffer, mimetype: 'audio/ogg; codecs=opus', ptt: true },
		{ upload: conn.waUploadToServer, jid: channelId }
	)
	const payload = {
		audioMessage: {
			...prepared.audioMessage,
			ptt: true,
			seconds,
			mimetype: 'audio/ogg; codecs=opus',
			waveform,
		},
	}
	await conn.query({
		tag: 'message',
		attrs: { to: channelId, id: generateMessageIDV2(conn.user?.id), type: 'media' },
		content: [{ tag: 'plaintext', attrs: { mediatype: 'audio' }, content: proto.Message.encode(payload).finish() }],
	})
}

// Under the bot's Android identity, w:mex results arrive as binary
// payloads and Baileys' newsletterMetadata dies in JSON.parse (same
// root cause as main.js's newsletterFollow fix, 2026-11-28). Manual
// MEX METADATA query + JID extraction from the binary frame.
const METADATA_QUERY_ID = '6563316087068696' // QueryIds.METADATA

async function metadataJidManual(conn, key) {
	const variables = {
		fetch_creation_time: true,
		fetch_full_image: true,
		fetch_viewer_metadata: true,
		input: { key, type: 'INVITE' },
	}
	const res = await conn.query({
		tag: 'iq',
		attrs: { id: conn.generateMessageTag(), type: 'get', to: 's.whatsapp.net', xmlns: 'w:mex' },
		content: [{
			tag: 'query',
			attrs: { query_id: METADATA_QUERY_ID },
			content: Buffer.from(JSON.stringify({ variables }), 'utf-8'),
		}],
	})
	const resultNode = (res?.content || []).find((n) => n && n.tag === 'result')
	if (!resultNode?.content) throw new Error('MEX metadata: empty result')
	const text = Buffer.from(resultNode.content).toString('utf-8')
	const jidMatch = text.match(/\d{10,25}@newsletter/)
	if (jidMatch) return jidMatch[0]
	const start = text.indexOf('{')
	if (start >= 0) {
		try {
			const data = JSON.parse(text.slice(start, text.lastIndexOf('}') + 1))
			const r = data?.data?.xwa2_newsletter_metadata
			const id = r?.result?.id || r?.id
			if (id) return id
		} catch {}
	}
	throw new Error('Could not resolve that channel link.')
}

async function metadataInvite(conn, code) {
	try {
		const md = await conn.newsletterMetadata('invite', code)
		if (md?.id) return { jid: md.id, label: md.name || md.id }
	} catch (e) {
		if (!/not valid JSON/i.test((e && e.message) || '')) throw e
	}
	const jid = await metadataJidManual(conn, code)
	return { jid, label: jid }
}

// Resolve the target channel from the first argument:
// a channel link, a newsletter JID, bare digits, or nothing (= default).
async function resolveChannel(conn, raw) {
	if (!raw) return { jid: DEFAULT_CHANNEL, label: DEFAULT_CHANNEL }
	const link = raw.match(/whatsapp\.com\/channel\/([A-Za-z0-9_-]+)/i)
	if (link) return metadataInvite(conn, link[1])
	const jid = /^\d{8,25}@newsletter$/i.test(raw) ? raw
		: /^\d{15,}$/.test(raw) ? `${raw}@newsletter` : null
	if (!jid) throw new Error('Invalid channel ID/link.\nExample: 120363xxxxxxxxxxxxxx@newsletter')
	try {
		const md = await conn.newsletterMetadata('jid', jid)
		if (md?.name) return { jid, label: md.name }
	} catch {}
	return { jid, label: jid }
}

const handler = async (m, { conn, usedPrefix, command, text }) => {
	const msg = m.quoted ? m.quoted : m
	const mime = (msg.msg || msg).mimetype || ''

	if (!mime.startsWith('audio')) {
		return m.reply(
			`📢 *VOICE NOTE TO CHANNEL*\n\n` +
			`Reply to an audio with:\n` +
			`${usedPrefix}${command} → owner's channel (default)\n` +
			`${usedPrefix}${command} <id@newsletter / channel link>\n\n` +
			`Example:\n${usedPrefix}${command} 120363xxxxxxxxxxxxxx@newsletter`
		)
	}

	let target
	try {
		const raw = String(text || '').trim().split(/\s+/)[0]
		target = await resolveChannel(conn, raw)
	} catch (e) {
		return m.reply(`❌ ${e.message}`)
	}

	await m.react('⏳')

	try {
		const audio = await msg.download()
		if (!Buffer.isBuffer(audio) || audio.length < 1000) throw new Error('Failed to download the audio.')
		if (audio.length > MAX_SIZE) throw new Error('File too large! Maximum 20MB.')

		const { buffer, waveform, seconds } = await convertToOpus(audio)

		await postVoiceNote(conn, target.jid, buffer, waveform, seconds)

		await m.react('✅')
		return m.reply(`✅ Voice note (${seconds}s) sent to channel *${target.label}*.`)
	} catch (e) {
		console.error('chvn error:', e.message)
		await m.react('❌')
		const hint = /not-authorized|forbidden|\b40[13]\b|unauthorized/i.test(e.message || '')
			? 'The bot is not an admin of that channel, so it cannot post there.'
			: (e.message || 'Failed to send the voice note.')
		return m.reply(`❌ Failed to send VN to channel.\n\n> ${hint}`)
	}
}

handler.help = ['chvn']
handler.tags = ['owner']
handler.command = ['chvn']
handler.owner = true
handler.limit = false

export default handler
