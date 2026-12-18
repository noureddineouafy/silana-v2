// tasbih — digital group tasbih: every .tasbih tap counts one dhikr.
// Adhkar rotate every 33 counts. Personal counts + a shared daily group
// goal (default 1000) persist in db settings, resetting each Morocco day.

const ADHKAR = [
  'سُبْحَانَ الله',
  'الْحَمْدُ لِلَّه',
  'الله أَكْبَر',
  'لَا إِلَهَ إِلَّا الله',
  'سُبْحَانَ الله وَبِحَمْدِهِ',
  'أَسْتَغْفِرُ الله',
  'لَا حَوْلَ وَلَا قُوَّةَ إِلَّا بِالله',
  'اللَّهُمَّ صَلِّ وَسَلِّمْ عَلَى نَبِيِّنَا مُحَمَّد',
]
const PER_DHIKR = 33
const DEFAULT_GOAL = 1000

const dayKey = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Casablanca' }).format(new Date())

function store() {
  if (!global.db || !global.db.data) return null
  if (!global.db.data.settings) global.db.data.settings = {}
  const s = global.db.data.settings
  if (!s.tasbih || typeof s.tasbih !== 'object') s.tasbih = {}
  if (!s.tasbih.users || typeof s.tasbih.users !== 'object') s.tasbih.users = {}
  if (!s.tasbih.groups || typeof s.tasbih.groups !== 'object') s.tasbih.groups = {}
  return s.tasbih
}

function userRec(st, jid) {
  const today = dayKey()
  if (!st.users[jid] || typeof st.users[jid] !== 'object') st.users[jid] = { idx: 0, count: 0, total: 0, day: today, dayCount: 0 }
  const u = st.users[jid]
  if (u.day !== today) { u.day = today; u.dayCount = 0 }
  return u
}

function groupRec(st, chat) {
  const today = dayKey()
  if (!st.groups[chat] || typeof st.groups[chat] !== 'object') st.groups[chat] = { day: today, total: 0, goal: DEFAULT_GOAL, by: {}, goalHit: false }
  const g = st.groups[chat]
  if (g.day !== today) { g.day = today; g.total = 0; g.by = {}; g.goalHit = false }
  if (!g.by || typeof g.by !== 'object') g.by = {}
  if (typeof g.goal !== 'number' || g.goal <= 0) g.goal = DEFAULT_GOAL
  return g
}

function bar(done, goal) {
  const filled = Math.max(0, Math.min(10, Math.round((done / Math.max(goal, 1)) * 10)))
  return '▰'.repeat(filled) + '▱'.repeat(10 - filled)
}

async function sendPanel(conn, m, text) {
  if (typeof conn.sendButton === 'function') {
    try {
      await conn.sendButton(m.chat, {
        text,
        footer: 'SILANA BOT • tasbih',
        buttons: [{ name: 'quick_reply', buttonParamsJson: JSON.stringify({ display_text: '📿 سبّح', id: '.tasbih' }) }],
      }, { quoted: m })
      return
    } catch (e) {}
  }
  await conn.reply(m.chat, text, m)
}

let handler = async (m, { conn, isAdmin }) => {
  const st = store()
  if (!st) return m.reply('❌ قاعدة البيانات غير متاحة.')
  const parts = (m.text || '').trim().split(/\s+/)
  const arg = (parts[1] || '').toLowerCase()
  const u = userRec(st, m.sender)

  if (arg === 'reset' || arg === 'تصفير') {
    u.idx = 0; u.count = 0
    return m.reply('🗑️ تصفّر عدّادك. كتبدا من جديد: *' + ADHKAR[0] + '*\nسبّح بـ .tasbih')
  }

  if (arg === 'me' || arg === 'أنا') {
    return m.reply('📿 *إحصائياتك*\nالذكر الحالي: *' + ADHKAR[u.idx] + '* (' + u.count + '/' + PER_DHIKR + ')\nاليوم: ' + u.dayCount + ' تسبيحة\nالمجموع الكلي: ' + u.total)
  }

  if (arg === 'top' || arg === 'ترتيب') {
    if (!m.isGroup) return m.reply('📊 الترتيب كيكون غير في المجموعات.')
    const g = groupRec(st, m.chat)
    const top = Object.entries(g.by).sort((a, b) => b[1] - a[1]).slice(0, 10)
    if (!top.length) return m.reply('📊 مازال ما سبّح حتى واحد اليوم. كون أنت الأول بـ .tasbih')
    let text = '📊 *أكثر المسبّحين اليوم — هاد المجموعة:*\n'
    top.forEach(([jid, n], i) => { text += '\n' + (i + 1) + '. @' + jid.split('@')[0] + ' — ' + n })
    text += '\n\n🎯 مجموع المجموعة اليوم: ' + g.total + '/' + g.goal
    return conn.sendMessage(m.chat, { text, mentions: top.map(([jid]) => jid) }, { quoted: m })
  }

  if (arg === 'goal' || arg === 'هدف') {
    if (!m.isGroup) return m.reply('🎯 الهدف كيتحط غير في المجموعات.')
    if (!isAdmin && !m.fromMe) return m.reply('🔒 غير المشرفين يقدرو يبدلو هدف المجموعة.')
    const n = parseInt(parts[2], 10)
    if (!n || n < 10 || n > 1000000) return m.reply('🎯 كتب هدف صحيح بين 10 و 1000000: .tasbih goal 500')
    const g = groupRec(st, m.chat)
    g.goal = n
    return m.reply('🎯 تحط هدف المجموعة اليومي: *' + n + '* تسبيحة.\nالتقدم الحالي: ' + g.total + '/' + n)
  }

  // Default action: count one tasbih.
  u.count += 1
  u.total += 1
  u.dayCount += 1
  let completed = false
  if (u.count >= PER_DHIKR) {
    u.count = 0
    u.idx = (u.idx + 1) % ADHKAR.length
    completed = true
  }

  let text = '📿 *' + ADHKAR[u.idx] + '*\n'
  if (completed) text = '🎉 *بارك الله فيك!* كمّلتي ' + PER_DHIKR + ' — الذكر التالي:\n📿 *' + ADHKAR[u.idx] + '*\n'
  text += 'عدّادك: ' + u.count + '/' + PER_DHIKR + ' • اليوم: ' + u.dayCount + ' • المجموع: ' + u.total

  if (m.isGroup) {
    const g = groupRec(st, m.chat)
    g.total += 1
    g.by[m.sender] = (g.by[m.sender] || 0) + 1
    text += '\n\n👥 *المجموعة اليوم:* ' + g.total + '/' + g.goal + '\n' + bar(g.total, g.goal)
    if (g.total >= g.goal && !g.goalHit) {
      g.goalHit = true
      text += '\n\n🎉🎉 *المجموعة وصلات للهدف اليومي!* تقبّل الله من الجميع 🤲'
    }
  }

  await sendPanel(conn, m, text)
}

handler.help = ['tasbih']
handler.tags = ['islamic']
handler.command = ['tasbih', 'سبحة', 'تسبيح', 'سبح']
handler.group = false
handler.limit = false

export default handler