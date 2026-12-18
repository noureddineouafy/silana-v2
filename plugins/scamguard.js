// plugins/scamguard.js — .حارس_النصب / .scamguard (2026-12-08)
// WhatsApp Scam Alert launched 2026-12-08 (warns/pauses suspicious
// unknown-sender chats). This is the bot-side equivalent: a passive
// guard (handler.before, same pattern as antibad.js) scanning group+DM
// text for scam patterns in Arabic/Darija/French/English. On a
// high-confidence match it replies with a Darija warning card only —
// NO auto-delete, NO kick (false positives must not harm members).
// Scoring: strong signal = 2, medium category = 1; warn at >= 2, so a
// single weak phrase never triggers. Owner + bot exempt. Per
// chat+sender cooldown 10 min. Toggle per chat: .حارس_النصب تشغيل/إيقاف
// (owner or group admin). Default ON (warning-only, harmless).

const COOLDOWN_MS = 10 * 60 * 1000
const lastWarn = new Map() // chat|sender -> ts

// ---------- strong signals (score 2, warn alone) ----------
const STRONG = [
  { id: 'otp', label: 'طلب كود التحقق (OTP)', re: /(صيفط|ارسل|أرسل|عطيني|اعطيني|send|envoyez|envoie|donne[rz]?|partage[rz]?)[^\n]{0,30}(الكود|كود|code|otp|رمز التحقق|verification)/i },
  { id: 'otp2', label: 'طلب كود التحقق (OTP)', re: /(الكود|رمز التحقق|code de vérification|verification code|otp)[^\n]{0,30}(اللي وصلك|وصلك|reçu|received|par sms|في الرسالة)/i },
  { id: 'lookalike', label: 'رابط مزور كيشبه لموقع رسمي', re: /https?:\/\/[^\s]*(whatsapp|meta|facebook|instagram|paypal|amazon|apple|google|microsoft|netflix)[-\w]*\.(?!com\b|net\b|org\b)[a-z]{2,}/i },
  { id: 'lookalike2', label: 'رابط مزور كيشبه لموقع رسمي', re: /https?:\/\/[^\s]*(verify|secure|login|support|official|gratuit|free|gift|prize|winner|bonus)[-\w]*\.(xyz|top|click|live|online|site|fun|icu|buzz|rest|quest)\b/i },
  { id: 'bankcode', label: 'طلب معلومات بنكية سرية', re: /(رقم البطاقة|الرقم السري|كلمة السر|mot de passe|password|pin code|code pin|cvv)[^\n]{0,25}(صيفط|ارسل|عطيني|send|envoyez|donnez|partagez)/i },
]

// ---------- medium categories (score 1 each, need 2) ----------
const MEDIUM = [
  { id: 'prize', label: 'جائزة/ربح وهمي', re: /(ربحت|فزت|مبروك.*(ربح|جائزة)|gagné|félicitations.*(gagn|prix)|you (have )?won|winner|prize|جائزة|هدية مجانية|cadeau gratuit|free gift|iphone gratuit|هاتف مجاني)/i },
  { id: 'invest', label: 'استثمار/مضاعفة المال', re: /(ضاعف|مضاعفة|استثمار مضمون|ربح مضمون|doublez votre|doubler (votre|ton) argent|investissement garanti|guaranteed (profit|return)|double your (money|investment)|crypto.*(profit|gain)|تداول مضمون)/i },
  { id: 'parcel', label: 'رسوم طرد/توصيل وهمية', re: /(الطرد ديالك|طردك|colis.*(bloqué|en attente|frais)|parcel.*(held|fee|customs)|رسوم (الجمرك|التوصيل)|frais de (livraison|douane)|payer.*(frais|livraison).*(colis|paquet))/i },
  { id: 'impersonate', label: 'انتحال صفة جهة رسمية', re: /(فريق واتساب|إدارة واتساب|whatsapp (support|team|official)|meta (support|team)|خدمة العملاء.*(واتساب|البنك)|support whatsapp|compte.*(suspendu|bloqué)|حسابك.*(توقف|سيتم حذف|معرض للحذف)|account.*(suspended|will be (deleted|closed)))/i },
  { id: 'urgency', label: 'ضغط/استعجال', re: /(قبل ما يسالي|في أقرب وقت|اليوم فقط|آخر فرصة|urgent|immédiatement|avant (minuit|expiration)|act now|limited time|offre limitée|عرض محدود)/i },
  { id: 'sendmoney', label: 'طلب إرسال المال', re: /(صيفط ليا الفلوس|حول ليا|envoyez de l'argent|envoie l'argent|send (me )?money|western union|moneygram|تحويل بنكي عاجل|virement urgent)/i },
  { id: 'shortlink', label: 'رابط مختصر مشبوه', re: /https?:\/\/(bit\.ly|tinyurl\.com|t\.co|cutt\.ly|rb\.gy|shorturl|is\.gd|v\.gd|qr\.ae)\//i },
  { id: 'easymoney', label: 'ربح سهل/خدمة وهمية', re: /(ربح من الهاتف|خدمة من الدار.*(ربح|فلوس)|gagner de l'argent facilement|earn money (fast|easily|online)|revenu passif|دخل يومي|ربح يومي)/i },
  { id: 'verifylink', label: 'طلب تأكيد الحساب برابط', re: /(أكد حسابك|تأكيد الحساب|vérifiez votre compte|verify your account|confirmez votre (compte|identité)|فعّل حسابك)/i },
]

export function detectScam(text) {
  const t = String(text || '')
  if (t.length < 8) return null
  let score = 0
  const hits = []
  for (const s of STRONG) {
    if (s.re.test(t)) { score += 2; hits.push(s.label); break }
  }
  for (const m of MEDIUM) {
    if (m.re.test(t)) { score += 1; hits.push(m.label) }
  }
  if (score >= 2) return { score, hits: [...new Set(hits)] }
  return null
}

function healChat(jid) {
  global.db = global.db || {}
  global.db.data = global.db.data || {}
  global.db.data.chats = global.db.data.chats || {}
  let chat = global.db.data.chats[jid]
  if (!chat || typeof chat !== 'object') chat = global.db.data.chats[jid] = {}
  return chat
}

const USAGE = '🛡️ *حارس النصب*\n' +
  'كيحذر تلقائياً ملي شي رسالة فيها علامات النصب (جوائز وهمية، طلب كود، روابط مزورة...). تحذير فقط، بلا حذف ولا طرد.\n' +
  '• `.حارس_النصب تشغيل` / `.حارس_النصب إيقاف` — تشغيل/إيقاف في هاد المحادثة (المالك ولا مشرف الغروب)\n' +
  '• `.حارس_النصب` — الحالة'

let handler = async (m, { conn, text, isOwner, isAdmin }) => {
  const arg = String(text || '').trim()
  const chat = healChat(m.chat)
  const on = chat.scamGuard !== false
  if (/^(تشغيل|on|1)$/i.test(arg) || /^(إيقاف|ايقاف|off|0)$/i.test(arg)) {
    if (!isOwner && !(m.isGroup && isAdmin)) {
      return m.reply('⛔ غير المالك ولا مشرف الغروب يقدر يبدل حارس النصب.')
    }
    chat.scamGuard = /^(تشغيل|on|1)$/i.test(arg)
    return m.reply(chat.scamGuard
      ? '🛡️ *حارس النصب خدام* — غادي نحذر من الرسائل المشبوهة هنا.'
      : '🔓 *حارس النصب مطفي* في هاد المحادثة.')
  }
  return m.reply(`🛡️ حارس النصب حالياً *${on ? 'خدام' : 'مطفي'}* هنا.\n\n${USAGE}`)
}

// ---------- passive guard (antibad pattern) ----------
handler.before = async (m, { conn, isOwner }) => {
  try {
    if (!m || m.fromMe || isOwner) return
    const text = m.text || ''
    if (!text || text.startsWith('.')) return // commands are not scams
    const chat = healChat(m.chat)
    if (chat.scamGuard === false) return
    const hit = detectScam(text)
    if (!hit) return
    const key = m.chat + '|' + m.sender
    const now = Date.now()
    if (now - (lastWarn.get(key) || 0) < COOLDOWN_MS) return
    lastWarn.set(key, now)
    console.log('[scamguard] warn chat=' + m.chat + ' sender=' + m.sender +
      ' score=' + hit.score + ' hits=' + hit.hits.join(','))
    const mention = m.isGroup ? `@${String(m.sender).split('@')[0]} ` : ''
    const warn = '🛡️⚠️ *تنبيه نصب محتمل*\n' +
      mention + 'هاد الرسالة فيها علامات النصب: *' + hit.hits.join('، ') + '*.\n' +
      '🚫 ما تضغط على حتى رابط، وما تصيفط حتى كود ولا فلوس.\n' +
      'الجهات الرسمية (واتساب، البنوك) ما كيطلبوش الكود أبداً. إلا شكيتي: احظر وبلّغ.'
    await conn.sendMessage(m.chat, {
      text: warn,
      mentions: m.isGroup ? [m.sender] : [],
    }, { quoted: m })
  } catch (e) {
    console.log('[scamguard] error:', e && e.message)
  }
}

handler.help = ['حارس_النصب', 'scamguard']
handler.tags = ['airich']
handler.command = /^(حارس_النصب|scamguard)$/i

export default handler
