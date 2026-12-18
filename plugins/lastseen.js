// .آخر_ظهور / .lastseen — fake presence / last-seen control (owner-only).
//
// Evidence (rc14 Baileys, verified in node_modules 2026-12-08):
//   WAPresence = 'unavailable'|'available'|'composing'|'recording'|'paused'
//   conn.sendPresenceUpdate(type, toJid?) — available/unavailable are
//   global presence (ignored by Baileys if creds.me.name is missing);
//   composing/recording/paused are per-chat chatstate.
//   conn.updateLastSeenPrivacy('all'|'contacts'|'contact_blacklist'|'none')
//   conn.fetchPrivacySettings() -> { lastSeen, online, ... }
// Honest limits: there is NO way to fake a specific last-seen timestamp
// ("قبل ساعة") — WhatsApp computes it server-side from real presence.
// What we control: online now, go unavailable (last seen freezes at
// that moment / hidden per privacy), hide last seen entirely via
// privacy 'none', and fake typing/recording in a chat for 30s.
const TIMEOUT_MS = 15000
const FAKE_MS = 30000

const race = (p, ms, label) => Promise.race([
  p,
  new Promise((_, rej) => setTimeout(() => rej(new Error(label + ' timeout')), ms)),
])

const timers = new Map() // chat -> timeout id

export async function setPresence(conn, type, jid) {
  if (typeof conn.sendPresenceUpdate !== 'function') throw new Error('sendPresenceUpdate غير متوفرة')
  await race(conn.sendPresenceUpdate(type, jid), TIMEOUT_MS, 'presence')
}

export async function fakeChatState(conn, chat, type, ms = FAKE_MS) {
  // composing/recording for ms, refreshing every 10s (chatstate expires),
  // then paused + restore available. Reversible, one timer per chat.
  if (timers.has(chat)) clearTimeout(timers.get(chat))
  await setPresence(conn, type, chat)
  const started = Date.now()
  const tick = async () => {
    if (Date.now() - started >= ms) {
      timers.delete(chat)
      try { await setPresence(conn, 'paused', chat) } catch {}
      try { await setPresence(conn, 'available') } catch {}
      return
    }
    try { await setPresence(conn, type, chat) } catch {}
    timers.set(chat, setTimeout(tick, 10000))
  }
  timers.set(chat, setTimeout(tick, 10000))
}

const USAGE =
  '👁️ *آخر ظهور / الحضور*\n' +
  '• `.آخر_ظهور متصل` — البوت يبان متصل دابا 🟢\n' +
  '• `.آخر_ظهور مخفي` — يختفي: آخر ظهور كيتجمد، والخصوصية كتولي "لا أحد"\n' +
  '• `.آخر_ظهور يبان` — رجع آخر ظهور يبان للكل\n' +
  '• `.آخر_ظهور يكتب` — يبان "يكتب..." في هاد المحادثة 30 ثانية ✍️\n' +
  '• `.آخر_ظهور يسجل` — يبان "يسجل صوت..." 30 ثانية 🎙️\n' +
  '• `.آخر_ظهور حالة` — الإعدادات الحالية\n' +
  '⚠️ بصراحة: ما يمكنش تزوير وقت محدد بحال "قبل ساعة" — واتساب كيحسب آخر ظهور من الحضور الحقيقي. اللي كنتحكمو فيه هو متصل/مخفي/يكتب/يسجل.'

let handler = async (m, { conn, text }) => {
  const arg = String(text || '').trim()
  try {
    if (!arg || /^(مساعدة|help)$/i.test(arg)) return m.reply(USAGE)

    if (/^(متصل|online|available)$/i.test(arg)) {
      await setPresence(conn, 'available')
      return m.reply('🟢 البوت باين *متصل* دابا عند كلشي.')
    }
    if (/^(مخفي|hide|hidden|unavailable)$/i.test(arg)) {
      if (typeof conn.updateLastSeenPrivacy === 'function') {
        await race(conn.updateLastSeenPrivacy('none'), TIMEOUT_MS, 'privacy')
      }
      await setPresence(conn, 'unavailable')
      return m.reply('🫥 البوت *مخفي*: آخر ظهور ما كيبان لحتى واحد، والحضور مطفي.\nرجعو بـ `.آخر_ظهور متصل` و`.آخر_ظهور يبان`.')
    }
    if (/^(يبان|show|all)$/i.test(arg)) {
      if (typeof conn.updateLastSeenPrivacy !== 'function') throw new Error('updateLastSeenPrivacy غير متوفرة')
      await race(conn.updateLastSeenPrivacy('all'), TIMEOUT_MS, 'privacy')
      return m.reply('👁️ آخر ظهور رجع كيبان للكل.')
    }
    if (/^(يكتب|typing|composing)$/i.test(arg)) {
      await fakeChatState(conn, m.chat, 'composing')
      return m.reply('✍️ البوت كيبان *يكتب...* هنا 30 ثانية.')
    }
    if (/^(يسجل|recording)$/i.test(arg)) {
      await fakeChatState(conn, m.chat, 'recording')
      return m.reply('🎙️ البوت كيبان *يسجل صوت...* هنا 30 ثانية.')
    }
    if (/^(حالة|status)$/i.test(arg)) {
      let priv = null
      try { priv = await race(conn.fetchPrivacySettings(), TIMEOUT_MS, 'privacy fetch') } catch {}
      const ls = priv && (priv.lastSeen || priv.last_seen)
      const on = priv && priv.online
      return m.reply(
        '👁️ *حالة الحضور*\n' +
        '• آخر ظهور: ' + (ls ? '`' + ls + '`' : 'ما قدرتش نقراها') + '\n' +
        '• المتصل يبان لـ: ' + (on ? '`' + on + '`' : 'ما قدرتش نقراها') + '\n\n' + USAGE
      )
    }
    return m.reply('⚠️ ما عرفتش هاد الاختيار: *' + arg + '*\n\n' + USAGE)
  } catch (e) {
    console.log('[lastseen] failed:', e && e.message)
    return m.reply('❌ ما نجحاتش: ' + (e && e.message) + '\nعاود جرّب بعد شوية.')
  }
}

handler.help = ['آخر_ظهور', 'lastseen']
handler.tags = ['airich', 'owner']
handler.command = /^(آخر_ظهور|lastseen)$/i
handler.owner = true
export default handler
