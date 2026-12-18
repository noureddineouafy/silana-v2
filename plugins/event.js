// .event / .حدث — native WhatsApp event card with RSVP (added 2026-12-07).
//
//   .event <العنوان> | <التاريخ والوقت> [| <المكان>] [| <الوصف>]
//   .event ماتش كورة | غدا 18:00 | ملعب الحي
//   .event اجتماع | 15/12 20:30 | الدار | جيبو معاكم العشا
//
// Date parsing (Africa/Casablanca): اليوم / غدا / بعد غدا + HH:MM,
// DD/MM[/YYYY] HH:MM, or bare HH:MM (today, rolls to tomorrow if passed).
//
// Transport: rc14 WAProto already carries Message.eventMessage (75) and
// encEventResponseMessage (76); Baileys' generateWAMessageContent has an
// `event` branch and process-message.js decrypts RSVPs, emitting
// messages.update { eventResponses }. Decryption needs the event's
// messageSecret via sock getMessage -> globalThis.__getStoredMessage
// (main.js). fixkeys caches outgoing messages in memory only (~300 cap),
// so this plugin ALSO persists its own event secrets to
// app/data/event-store.json and chains a wrapper around
// __getStoredMessage (rvo.js pattern) so RSVPs survive restarts.
// When someone RSVPs to a bot-sent event, a short Darija note is posted
// in that chat.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { prepareWAMessageMedia, generateMessageIDV2 } from 'baileys'
import sharp from 'sharp'

// Event cover (2026-12-09): reply to a photo with .event and the
// photo is attached as native cover — eventCoverImage=85 child +
// messageAssociation { associationType=3 EVENT_COVER_IMAGE,
// parentMessageKey=event }. Probe: event card renders with
// Respond/Add to calendar on owner's phone; raw eventMessage relay
// is rejected (status 0) without sendMessage's meta
// event_type=creation node, so the parent always goes via
// conn.sendMessage({event}) and only the cover child is relayed.
const race = (p, ms, label) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(label + ' timeout')), ms))])

function quotedImageOf(m) {
  const q = m && m.quoted
  const msg = (q && q.message) || {}
  if (msg.imageMessage) return q
  const vo = msg.viewOnceMessage || msg.viewOnceMessageV2 || msg.viewOnceMessageV2Extension
  if (vo && vo.message && vo.message.imageMessage) return q
  return null
}

async function downloadQuotedImage(q, conn) {
  const builders = []
  if (q && typeof q.download === 'function') builders.push(() => q.download())
  const mm = q && q.mediaMessage
  if (mm && conn && typeof conn.downloadM === 'function') {
    builders.push(() => {
      const t = Object.keys(mm)[0]
      return conn.downloadM(mm[t], t.replace(/message/i, ''))
    })
  }
  for (let round = 1; round <= 2; round++) {
    for (const fn of builders) {
      try {
        const b = await race(Promise.resolve().then(fn), 30000, 'cover download')
        if (b && b.length > 100) return Buffer.from(b)
      } catch {}
    }
  }
  return null
}

export async function sendEventCover(conn, chat, eventId, buf) {
  const coverBuf = await race(
    sharp(buf).rotate().resize(1080, 608, { fit: 'cover' }).jpeg({ quality: 85 }).toBuffer(),
    30000, 'cover resize')
  const prepared = await race(
    prepareWAMessageMedia({ image: coverBuf }, { upload: conn.waUploadToServer }),
    60000, 'cover upload')
  const me = conn.authState?.creds?.me || conn.user || {}
  await race(conn.relayMessage(chat, {
    eventCoverImage: { message: { imageMessage: prepared.imageMessage } },
    messageContextInfo: {
      messageAssociation: {
        associationType: 3, // EVENT_COVER_IMAGE
        parentMessageKey: { remoteJid: chat, fromMe: true, id: eventId },
      },
    },
  }, { messageId: generateMessageIDV2(me.id) }), 45000, 'cover relay')
}

const TZ = 'Africa/Casablanca'
const STORE_FILE = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'event-store.json')
const STORE_MAX = 200

// ---------- persistent event store (id -> {chat,name,start,secret}) ----------
const G = globalThis
if (!G.__eventStore) {
	G.__eventStore = new Map()
	try {
		const raw = JSON.parse(readFileSync(STORE_FILE, 'utf8'))
		for (const [id, v] of Object.entries(raw || {})) {
			if (v && v.secret) G.__eventStore.set(id, v)
		}
	} catch {}
}
const eventStore = G.__eventStore

function persistStore() {
	try {
		const cutoff = Date.now() - 30 * 24 * 3600 * 1000
		for (const [id, v] of eventStore) {
			if ((v.start || 0) * 1000 < cutoff && (v.createdAt || 0) < cutoff) eventStore.delete(id)
		}
		while (eventStore.size > STORE_MAX) {
			const oldest = eventStore.keys().next().value
			if (oldest === undefined) break
			eventStore.delete(oldest)
		}
		mkdirSync(dirname(STORE_FILE), { recursive: true })
		writeFileSync(STORE_FILE, JSON.stringify(Object.fromEntries(eventStore)))
	} catch (e) {
		console.log('[event] persist failed:', e && e.message)
	}
}

// Chain around __getStoredMessage so Baileys can decrypt RSVPs for
// bot-sent events even after a restart (fixkeys' store is memory-only).
function ensureGetMessageWrapper() {
	try {
		const cur = G.__getStoredMessage
		if (cur && cur.__eventWrapped) return
		const prev = typeof cur === 'function' ? cur : null
		const wrapped = async (key) => {
			if (prev) {
				try { const r = await prev(key); if (r) return r } catch {}
			}
			try {
				const rec = key && key.id ? eventStore.get(key.id) : undefined
				if (rec && rec.secret) {
					return {
						eventMessage: { name: rec.name, startTime: rec.start },
						messageContextInfo: { messageSecret: Buffer.from(rec.secret, 'base64') },
					}
				}
			} catch {}
			return undefined
		}
		wrapped.__eventWrapped = true
		G.__getStoredMessage = wrapped
	} catch {}
}

// ---------- date parsing (Africa/Casablanca) ----------
// Offset (ms) of TZ at instant `date`: localWallClockAsUTC - utc.
function tzOffsetMs(date) {
	const parts = new Intl.DateTimeFormat('en-US', {
		timeZone: TZ, hourCycle: 'h23',
		year: 'numeric', month: '2-digit', day: '2-digit',
		hour: '2-digit', minute: '2-digit', second: '2-digit',
	}).formatToParts(date)
	const p = {}
	for (const part of parts) p[part.type] = Number(part.value)
	const asUTC = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
	return asUTC - Math.floor(date.getTime() / 1000) * 1000
}

// Wall-clock date/time in TZ -> epoch ms.
function zonedToEpoch(y, mo, d, h, mi) {
	const guess = Date.UTC(y, mo - 1, d, h, mi)
	return guess - tzOffsetMs(new Date(guess))
}

// Today's Y/M/D in TZ.
function todayInTz(now = new Date()) {
	const parts = new Intl.DateTimeFormat('en-CA', {
		timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
	}).formatToParts(now)
	const p = {}
	for (const part of parts) p[part.type] = Number(part.value)
	return { y: p.year, mo: p.month, d: p.day }
}

function addDays({ y, mo, d }, n) {
	const t = new Date(Date.UTC(y, mo - 1, d + n))
	return { y: t.getUTCFullYear(), mo: t.getUTCMonth() + 1, d: t.getUTCDate() }
}

// Parse the date segment. Returns { epochMs, rolled } or null.
function parseWhen(raw, now = new Date()) {
	const s = String(raw || '').trim().replace(/\s+/g, ' ')
	if (!s) return null
	const timeMatch = s.match(/(\d{1,2})[:hH](\d{2})/)
	if (!timeMatch) return null
	const hh = Number(timeMatch[1])
	const mm = Number(timeMatch[2])
	if (hh > 23 || mm > 59) return null

	const dateMatch = s.match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/)
	if (dateMatch) {
		const d = Number(dateMatch[1])
		const mo = Number(dateMatch[2])
		let y = dateMatch[3] ? Number(dateMatch[3]) : todayInTz(now).y
		if (y < 100) y += 2000
		if (d < 1 || d > 31 || mo < 1 || mo > 12) return null
		let epochMs = zonedToEpoch(y, mo, d, hh, mm)
		// No year given and already past -> assume next year.
		if (!dateMatch[3] && epochMs < now.getTime()) epochMs = zonedToEpoch(y + 1, mo, d, hh, mm)
		return { epochMs, rolled: false }
	}

	const norm = s.replace(/[ً-ٰٟ]/g, '')
	let dayOffset = null
	if (/بعد\s*غد/.test(norm)) dayOffset = 2
	else if (/غد/.test(norm)) dayOffset = 1
	else if (/اليوم|ليوم/.test(norm)) dayOffset = 0

	if (dayOffset === null) {
		// Bare HH:MM -> today, or tomorrow if it already passed.
		const t = todayInTz(now)
		let epochMs = zonedToEpoch(t.y, t.mo, t.d, hh, mm)
		if (epochMs <= now.getTime()) {
			const t2 = addDays(t, 1)
			epochMs = zonedToEpoch(t2.y, t2.mo, t2.d, hh, mm)
			return { epochMs, rolled: true }
		}
		return { epochMs, rolled: false }
	}

	const t = addDays(todayInTz(now), dayOffset)
	return { epochMs: zonedToEpoch(t.y, t.mo, t.d, hh, mm), rolled: false }
}

function fmtWhen(epochMs) {
	try {
		return new Intl.DateTimeFormat('ar-MA', {
			timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long',
			hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
		}).format(new Date(epochMs))
	} catch {
		return new Date(epochMs).toISOString()
	}
}

const USAGE = [
	'📅 *حدث جديد (Event)*',
	'',
	'الصيغة:',
	'*.event العنوان | التاريخ والوقت | المكان | الوصف*',
	'(المكان والوصف اختياريين)',
	'',
	'أمثلة:',
	'◦ .event ماتش كورة | غدا 18:00 | ملعب الحي',
	'◦ .event اجتماع | اليوم 20:30',
	'◦ .event عيد ميلاد | 15/12 19:00 | الدار | جيبو معاكم الحلوى',
	'',
	'التاريخ يقدر يكون: اليوم / غدا / بعد غدا + الساعة، ولا نهار/شهر + الساعة.',
	'الأعضاء يقدرو يجاوبو على البطاقة بـ Going / Maybe / Not going، وغادي نعلن الجواب هنا.',
	'🖼️ رد على صورة بالأمر باش تولي غلاف الحدث.',
].join('\n')

let handler = async (m, { conn, text }) => {
	const raw = String(text || '').trim()
	if (!raw) return m.reply(USAGE)

	const parts = raw.split('|').map((p) => p.trim())
	const title = (parts[0] || '').slice(0, 100)
	if (!title) return m.reply(USAGE)
	if (parts.length < 2 || !parts[1]) {
		return m.reply('⚠️ خاصك التاريخ والوقت بعد العنوان، مفصولين بـ |\nمثال: *.event ماتش كورة | غدا 18:00*')
	}
	const when = parseWhen(parts[1])
	if (!when) {
		return m.reply('⚠️ ما فهمتش التاريخ «' + parts[1] + '».\nجرّب: غدا 18:00 — ولا 15/12 20:30')
	}
	if (when.epochMs <= Date.now()) {
		return m.reply('⚠️ هاد الوقت فات (' + fmtWhen(when.epochMs) + '). عطيني وقت في المستقبل.')
	}
	const location = (parts[2] || '').slice(0, 200)
	const description = (parts[3] || '').slice(0, 1000)

	const secret = randomBytes(32)
	const startDate = new Date(when.epochMs)
	const event = {
		name: title,
		startDate,
		endDate: new Date(when.epochMs + 3600 * 1000),
		extraGuestsAllowed: true,
		isScheduleCall: false,
		messageSecret: secret,
	}
	if (description) event.description = description
	if (location) event.location = { name: location, address: location }

	let sent
	try {
		sent = await conn.sendMessage(m.chat, { event })
	} catch (e) {
		console.log('[event] send failed:', e && e.stack || e)
		return m.reply('❌ ما قدرتش نصيفط بطاقة الحدث. عاود المحاولة.')
	}

	const id = sent && sent.key && sent.key.id
	// Optional native cover: photo quoted by the command message.
	const quotedImg = id ? quotedImageOf(m) : null
	if (quotedImg) {
		try {
			const buf = await downloadQuotedImage(quotedImg, conn)
			if (buf) {
				await sendEventCover(conn, m.chat, id, buf)
				console.log('[event] cover attached to', id)
			} else {
				console.log('[event] cover download failed for', id)
			}
		} catch (e) {
			console.log('[event] cover failed:', e && e.message)
		}
	}
	if (id) {
		eventStore.set(id, {
			chat: m.chat,
			name: title,
			start: Math.floor(when.epochMs / 1000),
			secret: secret.toString('base64'),
			createdAt: Date.now(),
		})
		persistStore()
		console.log('[event] sent', id, 'to', m.chat, 'start', startDate.toISOString())
	}
	if (when.rolled) {
		await m.reply('📅 صيفطت الحدث لغدا (' + fmtWhen(when.epochMs) + ') حيت وقت اليوم فات.')
	}
}

// Diagnostic (2026-12-07 fix round): log raw RSVP arrival so we can tell
// "never arrived" from "arrived but decrypt/announce failed".
handler.before = async (m) => {
	try {
		const enc = m && m.message && m.message.encEventResponseMessage
		if (enc) {
			const k = enc.eventCreationMessageKey || {}
			console.log('[event] raw encEventResponse arrived, creation id', k.id, 'from', m.sender || (m.key && m.key.remoteJid), 'known', !!(k.id && eventStore.get(k.id)))
		}
	} catch {}
	return false
}

handler.help = ['event']
handler.tags = ['airich']
handler.command = /^(event|حدث)$/i

// ---------- RSVP read-back ----------
const RSVP_LABEL = {
	1: '✅ غادي يجي (Going)',
	2: '❌ ما غاديش يجي (Not going)',
	3: '🤔 يمكن يجي (Maybe)',
}

if (!G.__eventHook) {
	G.__eventHook = true
	const register = () => {
		ensureGetMessageWrapper()
		const conn = global.conn
		if (!conn || !conn.ev || G.__eventConn === conn) return
		if (G.__eventConn && G.__eventListener) {
			try { G.__eventConn.ev.removeListener('messages.update', G.__eventListener) } catch {}
		}
		const fn = async (updates) => {
			try {
				if (!Array.isArray(updates)) return
				for (const u of updates) {
					const responses = u && u.update && u.update.eventResponses
					if (!Array.isArray(responses) || !responses.length) continue
					const creationId = u.key && u.key.id
					const rec = creationId ? eventStore.get(creationId) : undefined
					// Only announce RSVPs for events this bot created.
					if (!rec) {
						console.log('[event] RSVP for unknown event', creationId)
						continue
					}
					const chat = rec.chat || (u.key && u.key.remoteJid)
					for (const r of responses) {
						const resp = r && r.response && r.response.response
						const label = RSVP_LABEL[resp]
						if (!label) continue
						const rk = r.eventResponseMessageKey || {}
						const who = rk.participant || rk.remoteJid || ''
						if (!who || !chat) continue
						const extra = r.response.extraGuestCount
						console.log('[event] RSVP', creationId, who, resp)
						await global.conn.sendMessage(chat, {
							text: '📅 *' + rec.name + '*\n@' + who.split('@')[0] + ' — ' + label +
								(extra ? '\n👥 +' + extra + ' ضيوف' : ''),
							mentions: [who],
						})
					}
				}
			} catch (e) {
				console.log('[event] RSVP listener error:', e && e.message)
			}
		}
		conn.ev.on('messages.update', fn)
		G.__eventConn = conn
		G.__eventListener = fn
		console.log('[event] RSVP listener registered')
	}
	register()
	setInterval(register, 30000)
}

export default handler
export { parseWhen, fmtWhen }
