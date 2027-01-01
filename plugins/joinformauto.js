// .joinformauto — automatic native join form. When a member joins a
// group, ONE bot sends the native WhatsApp form (same form_message
// construction as .form, requires Baileys >= 7.4) IN THE GROUP
// mentioning the newcomer — never DM. Questions are in Arabic
// (edit formContent() to change them); UI chrome English. Answers
// are announced once in the group (form.js skips source+rules+follow
// answers so there is no double announce).
// Coexists with a welcome plugin (separate listener, both send) and
// with a DM join questionnaire: if data/joinform.json marks the
// group enabled, the auto form is skipped there (no double-asking).
// Scope: set JOINFORMAUTO_GROUPS to a comma-separated list of group
// JIDs to restrict where the form is sent; empty (default) = every
// group the bot is in. Toggle per group: .joinformauto on/off
// (owner/admin), default ON.
// Two bots on one host: set SILANA_PRIMARY_BOT to the primary bot's
// number so it claims joins immediately and the other waits 2.5s;
// share SILANA_CLAIMS_DIR and JOINFORMAUTO_STATE_FILE between them.
import fs from 'fs'
import path from 'path'
import { getInteractiveResponse } from 'baileys'

const G = globalThis
const VERSION = 'joinformauto-v5-20270101'
const PRIMARY_BOT = String(process.env.SILANA_PRIMARY_BOT || '').replace(/[^0-9]/g, '')
const SCOPE = new Set(String(process.env.JOINFORMAUTO_GROUPS || '')
  .split(',').map((s) => s.trim()).filter(Boolean))
const inScope = (gid) => !SCOPE.size || SCOPE.has(gid)
const STATE_FILE = process.env.JOINFORMAUTO_STATE_FILE || '/tmp/joinformauto-state.json'
// Owners from config.js (global.owner) + optional extra numbers;
// the bot's own number is added at runtime.
function exemptSet() {
  const set = new Set(String(process.env.SILANA_EXEMPT_NUMBERS || '')
    .split(',').map((s) => digits(s)).filter(Boolean))
  for (const o of (global.owner || [])) set.add(digits(Array.isArray(o) ? o[0] : o))
  const me = digits(global.conn && global.conn.user && (global.conn.user.jid || global.conn.user.id))
  if (me) set.add(me)
  return set
}
const DEDUPE_MS = 10 * 60 * 1000

const race = (p, ms, label) => Promise.race([
  Promise.resolve(p),
  new Promise((_, rej) => { const t = setTimeout(() => rej(new Error(label + ' timeout')), ms); if (t.unref) t.unref() }),
])
const digits = (x) => String(x || '').split('@')[0].split(':')[0].replace(/[^0-9]/g, '')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function loadState() {
  try { const s = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); if (!s.groups) s.groups = {}; return s }
  catch (e) { return { groups: {} } }
}
function saveState(s) {
  try {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true })
    const tmp = STATE_FILE + '.tmp-' + process.pid
    fs.writeFileSync(tmp, JSON.stringify(s, null, 1))
    fs.renameSync(tmp, STATE_FILE)
  } catch (e) { console.log('[joinformauto] state save failed:', e && e.message) }
}
const enabledFor = (gid) => {
  const cfg = loadState().groups[gid]
  return !cfg || cfg.enabled !== false
}

// Optional DM join questionnaire state (data/joinform.json, or
// JOINFORM_STATE_FILE): if enabled for the group, skip the auto form.
function joinformEnabled(gid) {
  const cwd = process.cwd()
  const candidates = [
    process.env.JOINFORM_STATE_FILE,
    path.join(cwd, 'data', 'joinform.json'),
  ].filter(Boolean)
  for (const f of [...new Set(candidates)]) {
    try {
      const s = JSON.parse(fs.readFileSync(f, 'utf8'))
      if (s && s.groups && s.groups[gid] && s.groups[gid].enabled) return true
    } catch (e) {}
  }
  return false
}

// Atomic cross-bot claim with a dedupe window: first bot to create the
// claim dir wins; a claim younger than DEDUPE_MS blocks re-sends
// (rapid re-join = one form); an older claim may be taken over.
function claimWindow(key, name, windowMs) {
  try {
    const id = String(key || '').replace(/[^A-Za-z0-9_-]/g, '')
    if (!id) return true
    const dir = path.join(process.env.SILANA_CLAIMS_DIR || '/tmp/silana-claims', name)
    fs.mkdirSync(dir, { recursive: true })
    const target = path.join(dir, id)
    try { fs.mkdirSync(target); return true } catch (e) {
      try {
        const st = fs.statSync(target)
        if (Date.now() - st.mtimeMs > windowMs) {
          fs.rmdirSync(target); fs.mkdirSync(target); return true
        }
      } catch (e2) {}
      return false
    }
  } catch (e) { return true }
}

const SOURCE_LABELS = { youtube: 'اليوتوب', facebook: 'الفيسبوك', instagram: 'الانستغرام' }
const RULES_LABELS = { yes: 'نعم', no: 'لا' }
const FOLLOW_LABELS = { yes: 'نعم', no: 'لا' }

function formContent(participant) {
  return {
    mentions: [participant],
    interactive: {
      header: { title: '📝 Join form' },
      body: '👋 Welcome @' + digits(participant) + '\n📝 Please tap the button and answer three quick questions.',
      footer: 'SILANA BOT ✦',
      form: {
        button: '📝 Open form',
        steps: [
          {
            type: 'choice', id: 'source', label: 'من اين حصلت على رابط المجموعة', button: 'Next',
            options: [
              { id: 'youtube', title: 'اليوتوب' },
              { id: 'facebook', title: 'الفيسبوك' },
              { id: 'instagram', title: 'الانستغرام' },
            ],
          },
          {
            type: 'choice', id: 'rules', label: 'هل قرأت قوانين المجموعة؟', button: 'Next',
            options: [
              { id: 'yes', title: 'نعم' },
              { id: 'no', title: 'لا' },
            ],
          },
          {
            type: 'choice', id: 'follow', label: 'هل تتابع نورالدين في حساباته', button: 'Submit',
            options: [
              { id: 'yes', title: 'نعم' },
              { id: 'no', title: 'لا' },
            ],
          },
        ],
      },
    },
  }
}

async function onJoin(update) {
  if (G.__joinformautoVersion !== VERSION) return // stale listener from hot reload
  try {
    if (!update || update.action !== 'add' || !Array.isArray(update.participants)) return
    const gid = update.id
    if (!inScope(gid)) return
    if (!enabledFor(gid)) { console.log('[joinformauto] disabled in', gid, '- skip'); return }
    if (joinformEnabled(gid)) { console.log('[joinformauto] .joinform active in', gid, '- skip auto form'); return }
    const newcomers = update.participants
      .map((p) => (typeof p === 'string' ? p : p.phoneNumber || p.id || ''))
      .filter((j) => typeof j === 'string' && (j.endsWith('@s.whatsapp.net') || j.endsWith('@lid')))
      .filter((j) => !exemptSet().has(digits(j)))
    if (!newcomers.length) return
    // With two bots, the primary (SILANA_PRIMARY_BOT) claims
    // immediately and the other waits 2.5s so the primary wins when
    // present; if the primary is absent/down, the other still sends.
    // Single bot (no primary configured): claim immediately.
    const conn = global.conn
    const isPrimary = !PRIMARY_BOT ||
      digits(conn && conn.user && (conn.user.jid || conn.user.id)) === PRIMARY_BOT
    if (!isPrimary) await sleep(2500)
    for (const participant of newcomers) {
      const key = digits(gid) + '-' + digits(participant)
      if (!claimWindow(key, 'joinformauto', DEDUPE_MS)) {
        console.log('[joinformauto] claim/dedupe skip', participant, 'in', gid)
        continue
      }
      let sent = false
      for (let attempt = 0; attempt < 2 && !sent; attempt++) {
        try {
          const live = global.conn || conn
          const msg = await race(live.sendMessage(gid, formContent(participant)), 30000, 'joinformauto send')
          console.log('[joinformauto] form sent to', participant, 'in', gid, 'msg', msg && msg.key && msg.key.id)
          sent = true
        } catch (e) {
          const msg = String((e && e.message) || e)
          console.log('[joinformauto] send failed attempt', attempt + 1, 'for', participant, ':', msg.slice(0, 200))
          if (attempt === 0 && /connection closed/i.test(msg)) { await sleep(2000); continue }
          break
        }
      }
      if (!sent) console.log('[joinformauto] form NOT sent to', participant, 'in', gid, '(welcome unaffected)')
    }
  } catch (e) { console.log('[joinformauto] join handler failed:', e && e.message) }
}

async function onAnswers({ messages }) {
  if (G.__joinformautoVersion !== VERSION) return // stale listener from hot reload
  try {
    for (const msg of messages || []) {
      if (!msg || !msg.message || msg.key?.fromMe) continue
      let res
      try { res = getInteractiveResponse(msg) } catch (e) { continue }
      if (!res || res.type !== 'native_flow' || !res.answers) continue
      if (res.name && res.name !== 'form_message') continue
      // Only our join form (source+rules, +follow since v2); .form answers are form.js's.
      // follow is optional here so answers to pre-v2 forms still announce.
      if (!('source' in res.answers) || !('rules' in res.answers)) continue
      if (!claimWindow(msg.key && msg.key.id, 'joinformauto-answer', 15 * 60 * 1000)) continue
      const chat = msg.key.remoteJid
      const sender = msg.key.participant || msg.key.remoteJid
      const source = [res.answers.source].flat().map((v) => SOURCE_LABELS[v] || v).join(', ')
      const rules = [res.answers.rules].flat().map((v) => RULES_LABELS[v] || v).join(', ')
      const follow = 'follow' in res.answers
        ? [res.answers.follow].flat().map((v) => FOLLOW_LABELS[v] || v).join(', ') : null
      const text = '📝 *Join form answer* from @' + digits(sender) + '\n' +
        '• *من اين حصلت على رابط المجموعة:* ' + source + '\n' +
        '• *هل قرأت قوانين المجموعة؟* ' + rules +
        (follow !== null ? '\n• *هل تتابع نورالدين في حساباته:* ' + follow : '')
      console.log('[joinformauto] answer in', chat, JSON.stringify(res.answers).slice(0, 200))
      try {
        await race((global.conn).sendMessage(chat, { text, mentions: [sender] }), 30000, 'joinformauto answer send')
      } catch (e) { console.log('[joinformauto] answer announce failed:', String((e && e.message) || e).slice(0, 200)) }
    }
  } catch (e) { console.log('[joinformauto] answer listener failed:', e && e.message) }
}

function register() {
  const conn = global.conn
  if (!conn || !conn.ev) return
  if (G.__joinformautoConn === conn && G.__joinformautoVersion === VERSION) return
  if (G.__joinformautoConn) {
    try { G.__joinformautoConn.ev.off('group-participants.update', G.__joinformautoJoinFn) } catch (e) {}
    try { G.__joinformautoConn.ev.off('messages.upsert', G.__joinformautoAnswerFn) } catch (e) {}
  }
  conn.ev.on('group-participants.update', onJoin)
  conn.ev.on('messages.upsert', onAnswers)
  G.__joinformautoConn = conn
  G.__joinformautoJoinFn = onJoin
  G.__joinformautoAnswerFn = onAnswers
  G.__joinformautoVersion = VERSION
  console.log('[joinformauto] listeners registered')
}
// Register on every (hot)load so a new VERSION replaces old listeners;
// the interval always calls the latest register closure.
G.__joinformautoRegister = register
register()
// Replace any interval from an older hot-loaded copy: its closure would
// re-register the old version every minute (ping-pong).
if (G.__joinformautoInterval) clearInterval(G.__joinformautoInterval)
G.__joinformautoInterval = setInterval(() => { try { G.__joinformautoRegister() } catch (e) {} }, 60000)
if (G.__joinformautoInterval.unref) G.__joinformautoInterval.unref()

let handler = async (m, { text, isOwner, isAdmin }) => {
  register()
  if (!m.isGroup) return m.reply('📝 *.joinformauto* works inside a group.')
  if (!isOwner && !isAdmin && !m.fromMe) return m.reply('🔒 *.joinformauto* is for the owner and group admins only.')
  const arg = String(text || '').trim().toLowerCase()
  const s = loadState()
  if (!s.groups[m.chat]) s.groups[m.chat] = { enabled: true }
  if (['on', 'enable'].includes(arg)) { s.groups[m.chat].enabled = true; saveState(s) }
  else if (['off', 'disable'].includes(arg)) { s.groups[m.chat].enabled = false; saveState(s) }
  const scoped = inScope(m.chat)
  return m.reply('📝 *Auto join form*: ' + (s.groups[m.chat].enabled ? 'enabled ✅' : 'disabled ⛔') +
    (scoped ? '' : '\n⚠️ This group is outside JOINFORMAUTO_GROUPS, so the form will not be sent here.') +
    '\nNew members get a native form in the group: where they got the group link, whether they read the rules, and whether they follow the owner on his accounts.\nUsage: *.joinformauto on* / *.joinformauto off*')
}
handler.before = async () => { register() }
handler.help = ['joinformauto']
handler.tags = ['group']
handler.command = /^joinformauto$/i

export default handler
