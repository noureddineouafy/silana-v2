// menu.js — SILANA menu, rebuilt 2026-12-22 at the owner's order
// («ابني ال menu بالازرار الجديدة و اجعله جميلا و انيقا غيره بالكامل»).
//
// One elegant interactive menu, native single_select lists only:
// the owner's phone renders single_select and silently drops standalone
// quick_reply messages (proven by his screenshots 2026-12-22), so no
// quick_reply anywhere here. `.menubtn` is an alias of this same menu
// (btnpanel.js keeps only .groupsettings), so there is one menu, not two.
//
//   .menu                  welcome card + quick actions + categories
//   .menu <category> [n]   that category's commands, paged (tap = explain)
//   .menu cmd <name>       one command explained from its real plugin data
//   .menu <word>           search commands by name/description/tag
//   .menu new | top        recently added / flagship commands, paged
//   .menu discover         a random feature, explained
//   .menu lang [ar|en|fr]  menu language picker (single_select)
//   .menu simple           essentials for first-time users
//   .menu feedback|request message to the owner (next message, 5 min)
//
// Counts and categories are computed live from global.plugins, never
// hardcoded. Cross-bot atomic claim before any reply (taps included),
// hard send timeouts, typing bubble always paused in finally, elegant
// short plain-text fallback if the interactive send fails. Commands are
// English only (owner rule 2026-12-22): commands and every menu UI
// string are English — with ONE owner-ordered exception later that
// day: a visible third button «📖 شرح جميع الأوامر» under Open menu /
// Owner channel, whose explain-all pages and cards are in Arabic.
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const VERSION_TAG = 'menu ✦ 2026'
const NEW_DAYS = 30
const PAGE_SIZE = 25
const SEND_MS = 15000
const ART_LOCAL = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'Ns', 'menu-art.jpg')

const race = (p, ms, label) => Promise.race([
	Promise.resolve(p),
	new Promise((_, rej) => { const t = setTimeout(() => rej(new Error(label + ' timeout ' + ms + 'ms')), ms); if (t.unref) t.unref() }),
])
const cut = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n - 1) + '…' : s }

// Cross-bot claim: atomic mkdir keyed on the incoming message id,
// same proven scheme as btnpanel.js / the old menu.
function claimOnce(m, name) {
	try {
		const id = String((m.key && m.key.id) || '').replace(/[^A-Za-z0-9_-]/g, '')
		if (!id) return true
		const dir = path.join(process.env.SILANA_CLAIMS_DIR || path.join(process.cwd(), '.silana-claims'), name) // two-instance users: set SILANA_CLAIMS_DIR to a shared folder
		fs.mkdirSync(dir, { recursive: true })
		try { fs.mkdirSync(path.join(dir, id)); return true } catch (e) {
			try {
				const st = fs.statSync(path.join(dir, id))
				if (Date.now() - st.mtimeMs > 15 * 60 * 1000) { fs.rmdirSync(path.join(dir, id)); fs.mkdirSync(path.join(dir, id)); return true }
			} catch (e2) {}
			return false
		}
	} catch (e) { return true }
}

// Bidi-proof framing: LTR isolate per line, FSI isolate per Arabic run,
// so borders, commands and Arabic labels keep their visual order.
const ARABIC_RUN = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]+(?:[ _][\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]+)*/g
function bidiFrame(text) {
	return String(text == null ? '' : text).split('\n')
		.map(line => '\u2066' + line.replace(/^\u200E/, '').replace(ARABIC_RUN, s => '\u2068' + s + '\u2069') + '\u2069')
		.join('\n')
}

function normalizeSearch(s) {
	return String(s == null ? '' : s)
		.toLowerCase()
		.replace(/[\u064B-\u065F\u0670\u0640]/g, '')
		.replace(/[أإآٱ]/g, 'ا')
		.replace(/ة/g, 'ه')
		.replace(/ى/g, 'ي')
		.replace(/ؤ/g, 'و')
		.replace(/ئ/g, 'ي')
		.trim()
}

const HAS_ARABIC = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/
// English-only display: drop Arabic descriptions, mask Arabic placeholders.
const cleanDesc = (d) => { const t = String(d == null ? '' : d).trim(); return HAS_ARABIC.test(t) ? '' : t }
const cleanHelp = (h) => String(h == null ? '' : h).replace(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]+/g, '<text>').trim()
const cleanEcho = (t) => { const v = String(t == null ? '' : t).trim(); return HAS_ARABIC.test(v) ? '…' : v }

// Literal command names from handler.command (RegExp / array / string).
function commandNamesOf(p) {
	const out = []
	const push = (v) => { if (typeof v !== 'string' && typeof v !== 'number') return; const s = String(v).trim(); if (s) out.push(s) }
	try {
		const c = p && p.command
		if (c instanceof RegExp) {
			for (const part of c.source.replace(/^\^/, '').replace(/\$$/, '').split('|')) {
				const name = part.replace(/[()?:]/g, '').replace(/\\(.)/g, '$1').trim()
				if (name && !/[[\]{}*+.]/.test(name)) push(name)
			}
		} else if (Array.isArray(c)) c.forEach(push)
		else if (c != null) push(c)
	} catch {}
	return [...new Set(out)]
}

function healDb() {
	if (!global.db) global.db = {}
	if (!global.db.data || typeof global.db.data !== 'object') global.db.data = {}
	const d = global.db.data
	if (!d.users || typeof d.users !== 'object') d.users = {}
	if (!d.stats || typeof d.stats !== 'object') d.stats = {}
	return d
}

// ---------- categories: logical order, English titles ----------
const TAG_ORDER = ['main', 'airich', 'ai', 'downloader', 'sticker', 'editor', 'tools', 'group', 'games', 'fun', 'search', 'internet', 'video', 'audio', 'tv', 'converter', 'image', 'maker', 'uploader', 'education', 'morocco', 'islamic', 'maps', 'news', 'sport', 'calls', 'channel', 'database', 'diagnostic', 'infobot', 'nostalgia', 'owner', 'other']
const TAG_STYLE = {
	main: { en: 'Main', emoji: '🏠' },
	airich: { en: 'AI Rich', emoji: '✦' },
	ai: { en: 'AI', emoji: '🤖' },
	downloader: { en: 'Downloader', emoji: '📥' },
	sticker: { en: 'Sticker', emoji: '🎟️' },
	editor: { en: 'Editor', emoji: '🎨' },
	tools: { en: 'Tools', emoji: '🛠️' },
	group: { en: 'Group', emoji: '👥' },
	games: { en: 'Games', emoji: '🎮' },
	fun: { en: 'Fun', emoji: '🎉' },
	search: { en: 'Search', emoji: '🔍' },
	internet: { en: 'Internet', emoji: '🌐' },
	video: { en: 'Video', emoji: '🎬' },
	audio: { en: 'Audio', emoji: '🎧' },
	tv: { en: 'TV', emoji: '📺' },
	converter: { en: 'Converter', emoji: '🔄' },
	image: { en: 'Image', emoji: '🖼️' },
	maker: { en: 'Maker', emoji: '✨' },
	uploader: { en: 'Uploader', emoji: '📤' },
	education: { en: 'Education', emoji: '🎓' },
	morocco: { en: 'Morocco', emoji: '🇲🇦' },
	islamic: { en: 'Islamic', emoji: '🕌' },
	maps: { en: 'Maps', emoji: '🗺️' },
	news: { en: 'News', emoji: '📰' },
	sport: { en: 'Sport', emoji: '⚽' },
	calls: { en: 'Calls', emoji: '📞' },
	channel: { en: 'Channel', emoji: '📢' },
	database: { en: 'Database', emoji: '🗄️' },
	diagnostic: { en: 'Diagnostic', emoji: '🩺' },
	infobot: { en: 'Info', emoji: 'ℹ️' },
	nostalgia: { en: 'Nostalgia', emoji: '🕰️' },
	owner: { en: 'Owner', emoji: '👑' },
	other: { en: 'Other', emoji: '📦' },
}
const TAG_ALIAS = { game: 'games', games2: 'games', groups: 'group', info: 'infobot', onwer: 'owner', ownermenu: 'owner', ia: 'ai' }
const normalizeTag = (raw) => {
	const base = String(raw == null ? '' : raw).trim().toLowerCase()
	return base ? (TAG_ALIAS[base] || base) : ''
}
const tagStyle = (tag) => TAG_STYLE[tag] || { en: String(tag).replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase()), emoji: '🧩' }

// Flagship commands for ⭐ top / simple mode, in order.
const TOP_COMMANDS = ['callme', 'tvcall', 'groom', 'radiocall', 'doroos', 'bac', 'faceblur', 'blur', 'videocall', 'sub', 'dub', 'predict', 'manhwa', 'grouptheme', 'podcast']

// ---------- menu UI strings (English only, owner rule 2026-12-22) ----------
const L = {
	en: {
		hello: 'Hello', friend: 'friend',
		subtitle: 'your smart WhatsApp assistant',
		commandsIn: 'commands in', categoriesWord: 'categories',
		tapHint: 'Tap “Open menu” and pick a category 👇',
		searchTip: 'Quick search: type .menu then a word',
		openList: '📂 Open menu', quick: '⚡ Quick access', cats: '📂 Categories',
		top: '⭐ Top Features', topDesc: 'The flagship commands',
		fresh: '🆕 What’s New', freshDesc: 'Recently added commands',
		discover: '🎲 Discover', discoverDesc: 'A random feature, explained',
		search: '🔍 Search', searchDesc: 'Type .menu + a word, e.g. .menu tv',
		settings: '⚙️ Group Settings', settingsDesc: 'Welcome, watchers, antilink…',
		language: '🌐 Language', languageDesc: 'English only',
		request: '❓ Request a Feature', requestDesc: 'Your idea goes to the owner',
		explainAll: '📖 Explain All Commands', explainAllDesc: 'Every command, explained',
		explainAllTitle: '📖 *Explain All Commands*', withDesc: 'with a written description',
		cmdCount: 'commands', tapToSee: 'Tap to view commands',
		page: 'Page', of: 'of', next: 'Next ➡️', prev: '⬅️ Previous',
		allCats: '📂 All Categories', backToCat: 'Back to category',
		nav: 'Navigation', tapCmd: 'Tap a command to explain it, or type it to run it',
		usage: 'Usage', aliases: 'Also known as', category: 'Category',
		noDesc: 'No written description yet — just try it and see.',
		tryIt: 'Try it now by sending',
		notFoundCmd: 'No command with that name.',
		searchTitle: 'Search results for', noMatch: 'No command matches that word. Try another, or open the full menu.',
		moreResults: 'more results — narrow your search word',
		searchHint: '🔍 *Search*\nType .menu followed by a word.\nExample: .menu tv',
		langPrompt: '🌐 *Menu Language*\nThe menu is English only.',
		langSet: '✅ The menu is English only',
		simpleWelcome: '👋 *Welcome to Silana!*\nHere are the essentials — the full menu is always one tap away 👇',
		fullMenu: '📂 Full Menu', fullMenuDesc: 'Every category and command',
		emptyCat: 'This category is empty right now.',
		groupOnly: 'Group settings work inside groups.',
		feedbackPrompt: '💌 *Feedback*\nWrite your opinion or a wished feature as your next message — it goes straight to the owner.\n⏳ 5 minutes; any command cancels it.',
		requestPrompt: '❓ *Request a Feature*\nDescribe the feature as your next message — it goes straight to the owner.\n⏳ 5 minutes; any command cancels it.',
		cooldown: '⏳ You sent feedback recently — try again in a few minutes.',
		sentOk: '✅ Thanks! Your message reached the owner.',
		requestLabel: '❓ *Feature request*', feedbackLabel: '💌 *Bot feedback*',
		error: 'The menu could not be shown right now, try again shortly.',
		fallbackCats: 'Type .menu then a category name, e.g. .menu ai',
		channel: '📢 Owner channel',
	},
}
const tr = (lang, key) => L.en[key] || key

// ---------- Arabic explanations (owner exception 2026-12-22) ----------
// The owner ordered a visible Arabic button «📖 شرح جميع الأوامر» under
// Open menu / Owner channel, with the explanations themselves in Arabic.
// This button and its pages are the ONE Arabic exception to the
// English-only rule; the rest of the menu and replies stay English.
// The first 142 explanations below are restored verbatim from the pre-
// English-replies backup (english-replies-20261222, arabicmode.js):
// [Arabic display name, what it does, how to use it, example].
const AR_EXPLAIN = {
    menu: ['قائمة', 'كيعرض القائمة الرئيسية ديال البوت: كل الميزات مرتبة في فئات وبأزرار قابلة للمس.', 'كتب .menu واختار الفئة اللي بغيتي من الأزرار.', '.menu'],
    arabicmode: ['شرح الأوامر بالعربية', 'كيشرح ميزات سيلانا بالعربية، والأوامر نفسها بالإنجليزية فقط.', '.arabicmode explain weather باش نشرح ليك أي ميزة، و.arabicmode list للائحة الأوامر الإنجليزية المشروحة.', '.arabicmode explain dub'],
    errors: ['الأخطاء', 'كيعرض حالة «درع الأخطاء»: واش خدام، وشحال من خطأ تلقط، وآخر الأخطاء اللي وقعو في البوت.', 'خاص بالمالك. كتب .errors باش تشوف الحالة.', '.errors'],
    update: ['التحديث', 'كيزامن بلاغينات البوت مع آخر نسخة في GitHub: كيحمّل غير الجداد ولا اللي تبدلو، وكيحقق من سلامتهم قبل التثبيت.', 'خاص بالمالك. .update check غير للمعاينة بلا تثبيت، و.update للتثبيت الفعلي.', '.update check'],
    backup: ['نسخة احتياطية', 'كيصايب نسخة احتياطية من بيانات البوت باش تحمي الخدمة ديالك.', 'خاص بالمالك، كتب .backup واتبع التعليمات.', '.backup'],
    stats: ['إحصائيات', 'كيعرض إحصائيات البوت: عدد الأوامر المنفذة والمستخدمين والمجموعات.', 'كتب .stats.', '.stats'],
    adreply: ['الردود الإعلانية', 'كيتحكم في بطاقة القناة اللي كتبان مع ردود البوت (الصورة المصغرة + رابط القناة)، وتقدر تخصّص الاسم والعنوان والنص.', 'خاص بالمالك: .adreply name/title/body <النص> للتخصيص.', '.adreply'],
    btnold: ['الأزرار القديمة', 'أداة اختبار كتعرض أزرار واتساب بالطريقة القديمة للتحقق من التوافق.', 'كتب .btnold للتجربة.', '.btnold'],
    s: ['الملصق', 'كيحوّل أي صورة ولا فيديو قصير لملصق واتساب.', 'رد على صورة ولا فيديو بـ .s، ولا صيفط الصورة مع .s في الوصف.', '.s'],
    stickeraudio: ['الملصق الصوتي', 'كيصنع ملصق كيتكلم: كيخبي صوت داخل الملصق، وملي كتلمسو كيتلعب الصوت. تقدر تختار الملصق اللي بغيتي ولا تستعمل صورة سيلانا الافتراضية، والصوت كيتقص عند 30 ثانية.', 'الخطوة 1: رد على ملصق ولا صورة بـ .stickeraudio واختارو. الخطوة 2 (قبل 90 ثانية): رد على الأوديو بنفس الأمر وغادي يتصايب الملصق الصوتي.', '.stickeraudio'],
    imageaudio: ['الصورة الصوتية', 'ميزة تجريبية: نفس حيلة الملصق الصوتي ولكن على صورة عادية — كتختار صورة وكيتربط بيها صوت مخبي (حتى 30 ثانية).', 'رد على صورة بـ .imageaudio، ومن بعد رد على الأوديو بنفس الأمر في أقل من 90 ثانية.', '.imageaudio'],
    blur: ['طمس الوجوه', 'كيطمس الوجوه في الصور والفيديوهات تلقائياً باش يحمي الخصوصية.', 'رد على صورة ولا فيديو بـ .blur.', '.blur'],
    removebg: ['إزالة الخلفية', 'كيحيّد الخلفية من الصورة وكيخلي غير الشخص ولا الشيء الأساسي.', 'رد على صورة بـ .removebg.', '.removebg'],
    upscale: ['تحسين الجودة', 'كيكبّر الصورة وكيحسّن الجودة ديالها بالذكاء الاصطناعي.', 'رد على صورة بـ .upscale.', '.upscale'],
    enhance: ['تجويد الصورة', 'كيحسّن إضاءة وحدةّ الصورة وكيخليها أوضح.', 'رد على صورة بـ .enhance.', '.enhance'],
    portrait: ['البورتريه', 'كيحوّل صورتك لبورتريه احترافي بالذكاء الاصطناعي (ستوديو AI: بورتريه، تبديل الخلفية، توسيع الصورة، صورة إعلانية).', 'رد على صورتك بـ .portrait. نفس البلاغين فيه: .portrait لتبديل الخلفية و.portrait للتوسيع و.portrait لصورة منتج.', '.portrait'],
    solve: ['حل التمارين', 'كيحل التمارين والمسائل من الصورة خطوة بخطوة بالعربية الفصحى (رياضيات، فيزياء...).', 'صوّر التمرين ورد عليه بـ .solve، ولا صيفط الصورة مع الأمر.', '.solve'],
    flux: ['الرسم بالذكاء', 'كيولّد صور من وصف نصي بالذكاء الاصطناعي.', 'كتب .flux + الوصف اللي بغيتي، مثال: مدينة مغربية في الغروب.', '.flux قطة ترتدي قبعة'],
    framegrabber: ['لقطة من فيديو', 'كيستخرج صورة من أي لحظة في الفيديو.', 'رد على فيديو بـ .framegrabber (كياخد الوسط) ولا .framegrabber 0:30 للحظة معينة.', '.framegrabber 1:15'],
    callme: ['كلمني — Silana Assistant', 'أقوى ميزة: البوت كيتصل بيك في واتساب وكيهضر معاك صوتياً بالدارجة في الوقت الحقيقي — كيسمعك وكيجاوبك بصوت، وتقدر تقاطعو. في الأخير كيصيفط ليك ملخص المحادثة مكتوب.', 'كتب .callme وغادي يتصل بيك البوت. المالك يقدر يتصل بأي رقم: .callme + الرقم.', '.callme'],
    callassistant: ['المساعد الصوتي', 'مساعد صوتي في المكالمات كيجاوب وكيعاون أثناء المكالمة.', 'كتب .callassistant واتبع الخطوات.', '.callassistant'],
    radiocall: ['مكالمة الراديو', 'كيشغّل محطة راديو داخل مكالمة واتساب: البوت كيدخل للمكالمة وكيبث الراديو مباشرة.', 'كتب .radiocall واختار المحطة من اللائحة.', '.radiocall'],
    adhan: ['الأذان', 'كيشغّل الأذان داخل مكالمة واتساب في وقت الصلاة ولا عند الطلب.', 'كتب .adhan في المجموعة ولا في الخاص.', '.adhan'],
    gcall: ['المكالمة الجماعية', 'مكالمات جماعية صوتية ولا بالفيديو مع قنوات تلفزية: .gcall كيرن حتى 31 عضو، و.groom كيصايب غرفة برابط انضمام مع إمكانية الموافقة على الداخلين.', 'كتب .gcall للبدء، ولا .groom tv 2 لغرفة فيها قناة 2M.', '.gcall'],
    tvcall: ['مكالمة القنوات', 'كيشغّل قنوات التلفزة داخل مكالمة واتساب (آلاف القنوات العالمية) مع اختيار الجودة والبحث في الكتالوج.', 'كتب .tvcall، ابحث عن القناة، واختارها — ولا .tvcall + اسم القناة مباشرة.', '.tvcall 2M'],
    tv: ['التلفاز', 'كيعرض قنوات تلفزية للاختيار والمشاهدة.', 'كتب .tv واختار من اللائحة.', '.tv'],
    tvlinks: ['روابط القنوات', 'كيعطيك روابط بث القنوات التلفزية.', 'كتب .tvlinks + اسم القناة.', '.tvlinks'],
    radio: ['الراديو', 'كيشغّل محطات راديو مغربية وعالمية مباشرة في المحادثة.', 'كتب .radio واختار المحطة.', '.radio'],
    voicefx: ['المؤثرات الصوتية', 'كيبدّل الصوت بتأثيرات: روبوت، عميق، سنجاب، صدى، راديو، كهف، بطيء، سريع، معكوس.', 'رد على رسالة صوتية ولا أوديو بـ .voicefx + اسم التأثير.', '.voicefx robot'],
    volumebooster: ['رفع الصوت', 'كيعلي الصوت ديال الأوديو ولا الفيديو (+10dB افتراضياً، ولا قيمة تختارها، ولا norm للتوحيد الاحترافي).', 'رد على أوديو بـ .volumebooster، ولا .volumebooster 2x للمضاعفة.', '.volumebooster'],
    noiseclean: ['تنقية الصوت', 'كيحيّد الضجيج والصدى من الصوت بالفلترة الذكية، وكيحافظ على وضوح الكلام.', 'رد على فويس ولا أوديو بـ .noiseclean (ولا light/strong للقوة).', '.noiseclean'],
    stem: ['فصل الصوت', 'كيفصل عناصر الصوت (الصوت البشري عن الموسيقى مثلاً) في المقاطع.', 'رد على أوديو بـ .stem.', '.stem'],
    aivoice: ['الصوت الذكي', 'كيولّد تعليق صوتي بالذكاء الاصطناعي من نص.', 'كتب .aivoice + النص.', '.aivoice مرحبا بكم'],
    vc: ['استنساخ الصوت', 'كيستنسخ أي صوت من عينة قصيرة وكيخليه يقرا أي نص (.vc): سجّل العينة مع النص الكامل ديالها، ومن بعد كتب أي جملة بنفس الصوت.', 'الخطوات في .vc: clone للتسجيل مع النص الحرفي الكامل، وsay للنطق. العينة خاصها تكون صوت واحد نقي.', '.vc'],
    voxavoice: ['أصوات فوكسا', '12 صوت عربي (و31 لغة) كيقراو النص بصوت طبيعي، بمحرك محلي بلا مفتاح API.', 'كتب .voxavoice + النص، واختار الصوت من اللائحة.', '.voxavoice'],
    tovn: ['رسالة صوتية من نص', 'كيحوّل النص المكتوب لرسالة صوتية (فويس نوت).', 'كتب .tovn + النص.', '.tovn السلام عليكم'],
    callguard: ['حارس المكالمات', 'كيحمي من مكالمات السبام والإزعاج على حساب البوت.', 'خاص بالمالك، كتب .callguard للإعدادات.', '.callguard'],
    dub: ['الدبلجة', 'كيدبلج أي فيديو ولا أوديو للدارجة المغربية (ولا الفصحى بـ .dub فصحى): كيسمع الأصل، كيترجمو، وكيعاود ينطقو بصوت Leda متزامن مع التوقيت الأصلي، مع إبقاء الصوت الأصلي خفيفاً في الخلفية (ولا كامل للاستبدال الكلي). حتى 3 دقائق.', 'رد على فيديو ولا أوديو بـ .dub. للاستبدال الكلي: .dub كامل.', '.dub'],
    dub_yt: ['دبلجة يوتيوب', 'نفس الدبلجة ولكن من رابط يوتيوب مباشرة.', 'كتب .dub_yt + رابط الفيديو.', '.dub_yt https://youtu.be/...'],
    audiotranslate: ['ترجمة صوتية', 'كيترجم الرسائل الصوتية والأوديو بين اللغات.', 'رد على أوديو بـ .audiotranslate + اللغة الهدف.', '.audiotranslate'],
    sub: ['الكابشن', 'كيولّد ترجمة (subtitles) للفيديو من الصوت ديالو وكيحرقها ولا كيعطيها كملف.', 'رد على فيديو بـ .sub.', '.sub'],
    videocaptions: ['كابشنز الفيديو', 'كيضيف كابشنز احترافية للفيديو: كاريوكي عربي كلمة بكلمة بخط Cairo (الكلمة الحالية وردية متوهجة) + سطر الترجمة، بحجم متوافق مع مقاس الفيديو وتوقيت متزامن مع الصوت.', 'رد على فيديو بـ .videocaptions. بـ ar غير العربية بوحدها.', '.videocaptions'],
    studio: ['الاستوديو', 'كيصايب فيديو عمودي بسرد صوتي (Gemini Leda) وكابشنز متزامنة وخلفية متحركة: إما من نصك، ولا كيكتب هو سيناريو فصيح على أي موضوع.', 'كتب .studio + النص، ولا .studio كتب: + الموضوع.', '.studio كتب: سيلانا'],
    matchvideo: ['مطابقة الفيديو', 'كيطابق ويزامن مقاطع الفيديو مع بعضها.', 'رد على فيديو بـ .matchvideo واتبع الخطوات.', '.matchvideo'],
    trim: ['قص الفيديو', 'كيقص الفيديو بين لحظتين تختارهم.', 'رد على فيديو بـ .trim + البداية والنهاية.', '.trim 0:10 0:30'],
    compress: ['ضغط الفيديو', 'كيضغط حجم الفيديو ولا الصورة مع الحفاظ على جودة مقبولة.', 'رد على فيديو بـ .compress.', '.compress'],
    mix: ['الخلط', 'كيخلط مقاطع صوتية ولا عناصر وسائط مع بعضها.', 'رد على أوديو بـ .mix واتبع الخطوات.', '.mix'],
    slowed: ['الصوت البطيء', 'كيبطّئ الأوديو بتأثير slowed+reverb الشهير.', 'رد على أوديو بـ .slowed.', '.slowed'],
    animate: ['تحريك الصورة', 'كيحرّك الصور بآثار حركة.', 'رد على صورة بـ .animate.', '.animate'],
    autocut: ['اللقطات التلقائية', 'كيستخرج أفضل اللقطات من الفيديو تلقائياً.', 'رد على فيديو بـ .autocut.', '.autocut'],
    broll: ['مشاهد إضافية', 'كيقترح/كيجلب مشاهد B-roll للمونتاج.', 'كتب .broll + الموضوع.', '.broll طبيعة'],
    commentator: ['المعلق', 'معلق رياضي/صوتي بالذكاء الاصطناعي كيعلّق على المحتوى.', 'كتب .commentator + النص ولا رد على وسائط.', '.commentator'],
    commentary: ['التعليق المباشر', 'تعليق مباشر بالذكاء الاصطناعي على الأحداث والمحتوى.', 'كتب .commentary + الموضوع.', '.commentary'],
    heygen: ['فيديو HeyGen', 'كيولّد فيديوهات بأفاتار متكلم عبر HeyGen.', 'كتب .heygen واتبع الخطوات.', '.heygen'],
    dl: ['التحميل', 'محمّل شامل: كيحمّل من بزاف ديال المنصات (ريديت، ساوندكلاود، درايف، تيليجرام، فيميو، تويتش...) غير بالرابط.', 'كتب .dl + الرابط.', '.dl https://...'],
    ghostdownload: ['التحميل الشبح', 'محمّل سريع بالتحميل المتوازي (أجزاء متوازية + استئناف عند الانقطاع) حتى 200MB، مستوحى من Ghost-Downloader ومبني من الصفر.', 'كتب .ghostdownload + رابط الملف المباشر.', '.ghostdownload https://...'],
    ytmp4: ['فيديو يوتيوب', 'كيحمّل فيديوهات يوتيوب MP4.', 'كتب .ytmp4 + الرابط.', '.ytmp4 https://youtu.be/...'],
    ytmp3: ['صوت يوتيوب', 'كيحمّل صوت يوتيوب MP3.', 'كتب .ytmp3 + الرابط.', '.ytmp3 https://youtu.be/...'],
    ytcomments: ['تعليقات يوتيوب', 'كيجلب تعليقات أي فيديو يوتيوب ويعرضها في المحادثة.', 'كتب .ytcomments + رابط الفيديو.', '.ytcomments https://youtu.be/...'],
    story: ['الستوري', 'كيحمّل ستوريات انستغرام.', 'كتب .story + اسم المستخدم.', '.story'],
    instagramstory: ['ستوريات انستغرام', 'كيحمّل حتى 15 ستوري انستغرام بأعلى جودة، من اسم المستخدم ولا رابط البروفايل ولا رابط الستوري. الإعداد (مرة وحدة، في الخاص، خاص بالمالك): .instagramstory cookie.', 'كتب .ig-story + اسم المستخدم.', '.ig-story boussilan'],
    telegram: ['تيليجرام', 'كيحمّل من روابط تيليجرام العامة.', 'كتب .telegram + الرابط.', '.telegram https://t.me/...'],
    snap: ['سناب شات', 'كيحمّل محتوى سناب شات من الرابط.', 'كتب .snap + الرابط.', '.snap'],
    music: ['الموسيقى', 'كيقلب وكيشغّل/كيحمّل الموسيقى.', 'كتب .music + اسم الأغنية.', '.music'],
    play: ['تشغيل', 'كيشغّل أغنية ولا فيديو من البحث مباشرة.', 'كتب .play + العنوان.', '.play'],
    spotify: ['سبوتيفاي', 'كيخدم مع روابط سبوتيفاي (بحث وتحميل).', 'كتب .spotify + الرابط ولا البحث.', '.spotify'],
    github: ['غيتهاب', 'كيقلب ويعرض معلومات مستودعات وملفات GitHub.', 'كتب .github + البحث.', '.github'],
    reel: ['الريلز', 'كيحمّل ريلز انستغرام من الرابط.', 'كتب .reel + الرابط.', '.reel'],
    airich: ['ايريتش', 'مساعد ذكاء اصطناعي للمحادثة والأسئلة.', 'كتب .airich + سؤالك.', '.airich'],
    awallm: ['الأمازيغي', 'محادثة مع Awal LM — ذكاء اصطناعي أمازيغي بتيفيناغ (awallm.com). خاص مفتاح API مجاني من awallm.com كيتحط بـ .awallm key.', 'كتب .awallm + سؤالك بالأمازيغية.', '.awallm'],
    englishcoach: ['مدرب الإنجليزية', 'كيعلّمك الإنجليزية: نطق صحيح (كيصحح ليك بصوت Leda كمثال)، محادثة، وتصحيح فوري.', 'كتب .englishcoach للبدء واتبع الجلسة.', '.englishcoach'],
    frenchcoach: ['مدرب الفرنسية', 'محادثة فرنسية مع التصحيح: كتهضر معاه بالفرنسية وكيصحح ليك الأخطاء وكيعلّمك التعبير الصحيح.', 'كتب .frenchcoach للبدء.', '.frenchcoach'],
    interviewcoach: ['مدرب المقابلات', 'محاكاة مقابلة عمل حقيقية: 5 أسئلة صوتاً ولا كتابة، تقييم لكل جواب، وتقرير نهائي بالنقاط والنصائح.', 'كتب .interviewcoach + نوع الوظيفة.', '.interviewcoach طباخ'],
    exammaker: ['صانع الامتحانات', 'كيولّد امتحانات مغربية كاملة مع التصحيح (باريم) في أي مادة ومستوى.', 'كتب .exammaker + المادة والمستوى.', '.exammaker رياضيات الثالثة إعدادي'],
    graphplotter: ['الرسم البياني', 'كيرسم الدوال الرياضية كصورة بيانية واضحة.', 'كتب .graphplotter + الدالة، مثال x^2-3x+2.', '.graphplotter x^2'],
    doroos: ['الدروس', 'دروس وفروض وملخصات من AlloSchool لكل المستويات المغربية، مع التحميل المباشر.', 'كتب .doroos + المادة والمستوى، ولا تصفح بالقوائم.', '.doroos'],
    dars: ['الدرس', 'كيشرح درس معين بالتفصيل وبأسلوب مبسط.', 'كتب .dars + الموضوع.', '.dars المعادلات'],
    moroccanlessons: ['الدروس المغربية', 'دروس من موقع jami3dorosmaroc.com داخل واتساب: بحث، لائحة بالأزرار، والدرس كيوصل نصاً كاملاً ولا PDF حقيقي إلا كان الدرس PDF.', 'كتب .moroccanlessons + البحث، واختار الرقم من اللائحة. و.moroccanlessons جديد لآخر الدروس.', '.moroccanlessons فيزياء'],
    bac: ['الباكالوريا', 'موارد الباكالوريا والجهوي: مواضيع، تصحيحات، وملخصات.', 'كتب .bac واختار المادة.', '.bac'],
    books: ['الكتب', 'كيقلب على الكتب في 4 مصادر (منها Open Library) وكيعطيك تحميل مباشر إلا كانت نسخة مفتوحة، ولا بطاقة معلومات بالغلاف إلا ما كانتش.', 'كتب .books + عنوان الكتاب.', '.books'],
    novel: ['الروايات', 'روايات وكتب للقراءة والتحميل.', 'كتب .novel + العنوان.', '.novel'],
    manhwa: ['المانهوا', 'اكتشاف وقراءة المانهوا/المانجا — الميزة اللي طلبها الأعضاء.', 'كتب .manhwa + العنوان.', '.manhwa'],
    onthisday: ['حدث اليوم', 'قصة تاريخية قصيرة بالفصحى من ويكيبيديا العربية: شنو وقع في هاد اليوم في التاريخ. تقدر تعطي أي نهار وشهر.', 'كتب .onthisday، ولا .onthisday 15/3 لتاريخ معين.', '.onthisday'],
    drama: ['المسرحية', 'مسرحية صوتية جماعية: المشرف كيبدا مسرحية، والأعضاء كيضيفو مقاطعهم الصوتية بالرد، وفي الأخير كيتجمع كلشي في حلقة MP3 وحدة بموسيقى هادئة.', 'المشرف: .drama start العنوان. الأعضاء: رد على المسرحية بفويس + .drama add. الإنهاء: .drama finish.', '.drama'],
    daycast: ['اليومية', 'بودكاست يومي من حياة المجموعة: كيلاحظ رسائل النهار وكيصايب حلقة إذاعية بالفصحى على أحداث المجموعة (تلقائياً ~21:30 إلا كان النشاط كافي، ولا عند الطلب).', 'المشرفين: كتب .daycast لصناعة حلقة دابا.', '.daycast'],
    podcast: ['البودكاست', 'كيصايب حلقات بودكاست احترافية بأصوات متعددة (Gemini) مع موسيقى خلفية من اختيارك: رد على أي أغنية بـ .podcast setbed باش تولي هي موسيقى الحلقات.', 'كتب .podcast + الموضوع. وللفيديو زيد video.', '.podcast قصة نجاح'],
    morningbrief: ['موجز الصباح', 'موجز صباحي شخصي صوتاً ونصاً: الطقس، أوقات الصلاة، أهم الأخبار، وجملة تحفيزية — مع اشتراك يومي في وقت تختارو (الافتراضي 07:30، مراكش).', 'كتب .morningbrief للموجز دابا، ولا فعّل الاشتراك اليومي من القائمة.', '.morningbrief'],
    doctovoice: ['اقرأ لي', 'كيقرا المستندات والنصوص الطويلة بصوت (Read for me).', 'رد على مستند ولا نص بـ .doctovoice.', '.doctovoice'],
    audiototxt: ['الصوت إلى نص', 'كيفرّغ الرسائل الصوتية والأوديو لنص مكتوب.', 'رد على أوديو بـ .audiototxt.', '.audiototxt'],
    weather: ['الطقس', 'كيعطيك طقس أي مدينة: الحرارة الآن، التوقعات، والرطوبة والرياح.', 'كتب .weather + اسم المدينة.', '.weather مراكش'],
    akhbar: ['الأخبار', 'آخر الأخبار المغربية والعالمية محدثة.', 'كتب .akhbar.', '.akhbar'],
    maps: ['الخرائط', 'خرائط وأماكن (OpenStreetMap بلا مفتاح): .maps للبحث، وأوامر مرافقة للأماكن القريبة والطريق وصورة الخريطة وموقعك.', 'كتب .maps + المكان.', '.maps مراكش'],
    pharmacie: ['الصيدلية', 'كيقلب على الصيدليات (بما فيها صيدليات الحراسة).', 'كتب .pharmacie + المدينة/الحي.', '.pharmacie مراكش'],
    train: ['القطار', 'مواقيت وخدمات قطارات ONCF.', 'كتب .train + المدينتين.', '.train'],
    amendes: ['المخالفات', 'كيعاونك تتحقق من مخالفات السير.', 'كتب .amendes واتبع الخطوات.', '.amendes'],
    anapec: ['أنابيك', 'عروض وخدمات ANAPEC للتشغيل.', 'كتب .anapec + البحث.', '.anapec'],
    concours: ['المباريات', 'مباريات التوظيف والوظيفة العمومية في المغرب.', 'كتب .concours.', '.concours'],
    permis: ['رخصة السياقة', 'معلومات واختبارات رخصة السياقة.', 'كتب .permis.', '.permis'],
    bitakati: ['بطاقتي', 'كيصايب بطاقة هوية/تعريف رقمية بصورتك ومعلوماتك.', 'كتب .bitakati واتبع الخطوات.', '.bitakati'],
    wati9ati: ['وثيقتي', 'خدمة الوثائق الشخصية.', 'كتب .wati9ati.', '.wati9ati'],
    mahroukat: ['المحروقات', 'أسعار المحروقات الحالية في المغرب.', 'كتب .mahroukat.', '.mahroukat'],
    inwi: ['إنوي', 'خدمات وعروض inwi.', 'كتب .inwi.', '.inwi'],
    kdo: ['الكادو', 'هدايا وعروض مجانية.', 'كتب .kdo.', '.kdo'],
    mykdo: ['هديتي', 'كيعرض الهدايا والعروض المتاحة ليك.', 'كتب .mykdo.', '.mykdo'],
    trending: ['الترند', 'شنو رائج الآن (ترند) في المنصات.', 'كتب .trending.', '.trending'],
    souk: ['السوق', 'سوق البوت: عروض وخدمات الأعضاء.', 'كتب .souk.', '.souk'],
    tilmide: ['التلميذ', 'خدمات التلميذ المغربي: النتائج والمسار الدراسي.', 'كتب .tilmide واتبع الخطوات.', '.tilmide'],
    mumayaz: ['المميز', 'خدمات مميزة للمشتركين.', 'كتب .mumayaz.', '.mumayaz'],
    morse: ['المورس', 'كيحوّل النص لشفرة مورس والعكس.', 'كتب .morse + النص.', '.morse مرحبا'],
    zaw9: ['الزخرفة', 'كيزخرف النصوص والأسماء بخطوط جميلة.', 'كتب .zaw9 + النص.', '.zaw9 سيلانا'],
    type: ['الكتابة', 'كيكتب النص بتأثير الكتابة المتحركة.', 'كتب .type + النص.', '.type'],
    remind: ['التنبيه', 'تذكيرات مجدولة: البوت كينبهك في الوقت اللي تختار.', 'كتب .remind + الوقت والرسالة.', '.remind'],
    timer: ['المؤقت', 'مؤقت تنازلي بسيط.', 'كتب .timer + المدة.', '.timer 5m'],
    predict: ['التوقعات', 'لعبة توقعات نتائج المباريات بنقاط وترتيب: النتيجة الصحيحة 3 نقاط، والفائز الصحيح نقطة.', 'كتب .predict + النتيجة قبل بداية المباراة. و.predict top للترتيب.', '.predict 2-1'],
    spacetoon: ['سبيستون', 'محتوى ذكريات سبيستون والكرتون القديم.', 'كتب .spacetoon.', '.spacetoon'],
    spacetoonquiz: ['ذكريات', 'لعبة أسئلة ذكريات الكرتون وسبيستون.', 'كتب .spacetoonquiz للبدء.', '.spacetoonquiz'],
    antilink: ['منع الروابط', 'حماية المجموعة: كيحذف روابط المجموعات والقنوات (حتى المخبية داخل الأوامر)، كينذر العضو، والثالثة = طرد. المشرفين والمالك معفيين. خاص البوت يكون مشرف باش يحذف ويطرد.', 'المشرف: .antilink on للتفعيل في المجموعة.', '.antilink on'],
    antinsfw: ['منع المحتوى', 'كيحمي المجموعة من المحتوى غير اللائق تلقائياً.', 'المشرف: فعّلو بـ .antinsfw on.', '.antinsfw on'],
    antiviewonce: ['كشف المشاهدة الواحدة', 'كيكشف رسائل المشاهدة الواحدة (صور/فيديو/صوت) وكيعاود يوريهالك عادية. التفعيل لكل محادثة، والتخزين غير في الذاكرة مؤقتاً.', 'المشرف: .antiviewonce on. ولا رد على رسالة مشاهدة واحدة بـ .antiviewonce للكشف اليدوي.', '.antiviewonce on'],
    grouptheme: ['ثيم المجموعة', 'كيحاول يبدّل ثيم المجموعة (ألوان جاهزة ولا hex ولا خلفية من صورة تختارها). ملاحظة صادقة: البانل الحالي ما فيه حتى دالة ثيمات (تأكد بـ check نهار 2026-11-25) — البلاغين واجد وغادي يخدم غير يبان الدعم.', 'كتب .grouptheme check لفحص دعم البانل.', '.grouptheme check'],
    groupwrapped: ['ملخص المجموعة', 'ملخص نشاط المجموعة: أكثر الأعضاء كلاماً بالنسب، وأكثر نهار نشاطاً. كيعدّ الرسائل غير من نهار التثبيت، والمحتوى ما كيتخزنش أبداً.', 'كتب .groupwrapped في المجموعة.', '.groupwrapped'],
    guard: ['حارس المجموعة', 'حارس المجموعة الرسمية: العضو اللي خرج ورجع كيترفع للمجموعة التجريبية، والمالك كيقرر .guard yes للحظر ولا no.', 'خاص بالمالك والمشرفين.', '.guard'],
    welcomerules: ['الترحيب والقوانين', 'كيصيفط صوت ترحيبي مع قوانين المجموعة لكل عضو جديد كيدخل.', 'المشرف: فعّلو في إعدادات المجموعة بـ .welcomerules.', '.welcomerules'],
    winner: ['السحب والفائز', 'سحب عشوائي لاختيار فائز من الأعضاء/المشاركين.', 'كتب .winner في المجموعة.', '.winner'],
    shield: ['الدرع', 'درع حماية المجموعة من السبام والمحتوى الضار.', 'المشرف: .shield on للتفعيل.', '.shield'],
    sessionmute: ['كتم الجلسة', 'كيكتم إشعارات/جلسة معينة مؤقتاً.', 'كتب .sessionmute.', '.sessionmute'],
    fakechat: ['محادثة مزيفة', 'كيصايب صور محادثات واتساب مزيفة للمرح/العروض.', 'كتب .fakechat واتبع الخطوات.', '.fakechat'],
    unban: ['فك الحظر', 'كيعاون في طلبات فك حظر أرقام واتساب بالطريقة الرسمية.', 'كتب .unban + الرقم.', '.unban'],
    apkmody: ['التطبيقات المعدلة', 'كيقلب على تطبيقات أندرويد (APK) ونسخها.', 'كتب .apkmody + اسم التطبيق.', '.apkmody واتساب'],
    unzip: ['استخراج الملفات', 'كيفك ضغط ملفات ZIP ويستخرج محتواها.', 'رد على ملف ZIP بـ .unzip.', '.unzip'],
    pptxpdf: ['تحويل العروض', 'كيحوّل ملفات PowerPoint (PPTX) إلى PDF.', 'رد على ملف PPTX بـ .pptxpdf.', '.pptxpdf'],
    serbot: ['البوت الفرعي', 'كيربط بوتات فرعية (JadiBot) برقم هاتف: البوت الفرعي كيخدم بكل البلاغينات. الأوامر: .serbot + الرقم للربط، وstoplist/del من نفس العائلة عند المالك.', 'كتب .serbot 2126XXXXXXXX للربط برمز الاقتران.', '.serbot 212600000000'],
    autoconnect: ['الربط التلقائي', 'ملي أي نسخة من سكريبت سيلانا كتتصل بنجاح أول مرة: كتتابع القناة الرسمية تلقائياً وكتعلم المالك برقم البوت الجديد واسمو ونتيجة المتابعة (مرة وحدة لكل رقم).', 'خاص بالمالك: .autoconnect للوضع، وtest للتجربة، وoff للإطفاء.', '.autoconnect'],
    pairpage: ['صفحة الربط', 'صفحة الويب ديال ربط البوتات الفرعية بالأرقام.', 'كتب .pairpage للرابط.', '.pairpage'],
    script: ['السكريبت', 'معلومات سكريبت سيلانا وروابطه.', 'كتب .script.', '.script'],
    rentcontract: ['عقد الكراء', 'كيصايب عقد كراء مغربي كامل (8 مواد) عبر جلسة 11 سؤال، والنتيجة PDF حقيقي بالعربية (مع fallback نصي).', 'كتب .rentcontract وجواب على الأسئلة واحد بواحد.', '.rentcontract'],
    fixkeys: ['إصلاح المفاتيح', 'أداة المالك لإصلاح/فحص مفاتيح API في إعدادات البوت.', 'خاص بالمالك: .fixkeys.', '.fixkeys'],
    checkchannel: ['فحص القناة', 'كيفحص حالة قناة واتساب ومعلوماتها.', 'كتب .checkchannel + رابط القناة.', '.checkchannel'],
    avchannel: ['القناة الصوتية', 'أدوات القنوات الصوتية في واتساب.', 'كتب .avchannel.', '.avchannel'],
    avpost: ['منشور القناة', 'كيصايب/كيصيفط منشورات لقنوات واتساب.', 'كتب .avpost.', '.avpost'],
    promic: ['المايك', 'أدوات الميكروفون وتحسين الصوت في المكالمات.', 'كتب .promic.', '.promic'],
    react: ['التفاعل', 'كيصيفط تفاعلات (رياكشنز) على الرسائل.', 'رد على رسالة بـ .react.', '.react']
,
    // ---- completed 2026-12-22 evening: every remaining visible command ----
    $: ["أوامر النظام", "كينفذ أمر في نظام السيرفر وكيعرض النتيجة.", "للمالك فقط: كتب $ + مسافة + الأمر (بلا نقطة).", "$ ls"],
    "3d": ["مجسم ثلاثي", "كيحوّل الصورة لمجسم ثلاثي الأبعاد حقيقي كيوصلك ملف تفتحو في عارض 3D.", "رد على صورة بـ .3d.", ".3d"],
    "=>": ["تنفيذ وإرجاع", "كينفذ كود JavaScript وكيعرض القيمة اللي رجعها.", "للمالك فقط: كتب => + مسافة + التعبير (بلا نقطة).", "=> 1+1"],
    ">": ["تنفيذ الكود", "كينفذ كود JavaScript داخل البوت وكيعرض النتيجة.", "للمالك فقط: كتب > + مسافة + الكود (بلا نقطة).", "> 1+1"],
    add: ["إضافة عضو", "كيزيد شي واحد للمجموعة، وإذا ما قدرش كيصيفط ليه دعوة.", "كتب .add + رقم الهاتف ولا طاكي الشخص، خاص بالمالك والبوت يكون أدمن.", ".add 212600000000"],
    addpoll: ["استطلاع مفتوح", "كيصيفط استطلاع يقدر الأعضاء يزيدو عليه اختيارات ديالهم.", "كتب .addpoll + السؤال، وفرّق الاختيارات بـ | .", ".addpoll شنو نلعبو؟ | كرة | شطرنج"],
    addprem: ["زيادة بريميوم", "كيعطي لعضو حالة بريميوم لمدة معينة ولا دائمة.", "للمالك فقط: كتب .addprem + عدد الأيام (ولا permanent) ومنشن العضو ولا رد على رسالتو.", ".addprem 30 @عضو"],
    admininvite: ["دعوة مشرف قناة", "كيصيفط بطاقة واتساب أصلية لدعوة مشرف لقناة.", "للمالك فقط: كتب .admininvite بوحدها لقناة سيلانا، ولا زيد رابط القناة.", ".admininvite"],
    admintag: ["وسم المشرف", "كيحط وسم وشارة Admin حدا سمية البوت فالمجموعة.", "للمالك فقط وفالمجموعة: .admintag on + الوسم، و .admintag off للمسح.", ".admintag on VIP"],
    afk: ["غائب مؤقتًا", "كيعلم الناس بلي راك غائب مؤقتًا مع السبب إلا كتبتيه.", "كتب .afk وتقدر تزيد سبب الغياب من بعدها.", ".afk مشغول شوية"],
    agent: ["الوكيل", "كيفهم طلبك بكلام عادي بالدارجة ولا العربية ولا الفرنسية وكيحوّلو لأوامر سيلانا وينفذها.", "كتب .agent + طلبك، ولا .agent on باش يبقى خدام بلا ما تكتب الأمر كل مرة.", ".agent شنو الطقس غدا فأكادير؟"],
    "ai-image": ["صورة بالذكاء", "كيولّد صورة من وصف كتكتبه بالذكاء الاصطناعي.", "كتب .ai-image + وصف الصورة اللي بغيتي.", ".ai-image قط لابس قبعة"],
    ailabs: ["مختبر الذكاء", "كيولّد صورة ولا فيديو بالذكاء الاصطناعي من وصف.", "كتب .ailabs + الوصف وزيد --image للصورة ولا --video للفيديو.", ".ailabs قط كينقز --video"],
    aimirror: ["مرآة الذكاء", "كيعالج صورتك بالذكاء الاصطناعي ويرجعها بنسخة مولّدة جديدة.", "صيفط صورة مع .aimirror في الوصف ولا رد على صورة بـ .aimirror.", ".aimirror"],
    aimusic: ["موسيقى بالذكاء", "كيكتب كلمات أغنية من وصفك وكيولّد ليها موسيقى.", "كتب .aimusic + وصف الأغنية، وتقدر تزيد الأسلوب بعد | .", ".aimusic أغنية على روبوت وحيد | cinematic"],
    aitext: ["نص الذكاء", "كيصيفط نصك على شكل رسالة Meta AI بأيقونة الذكاء وتنبيه.", "كتب .aitext + النص، وتقدر تزيد تنبيه خاص بعد | .", ".aitext مرحبا، أنا سيلانا"],
    album: ["الألبوم", "كيجمع صورك ويرجع يصيفطها كألبوم واتساب أصلي واحد.", "كتب .album، صيفط من 2 حتى 10 صور، ومن بعد كتب .album go.", ".album go صور الرحلة"],
    alive: ["إحياء الصورة", "كيحوّل صورة ثابتة لفيديو حي فيه ابتسامة وحركة شعر وتقريب خفيف.", "رد على صورة بـ .alive وتقدر تزيد وصف الحركة.", ".alive"],
    aljazeera: ["أخبار الجزيرة", "كيجيب آخر الأخبار العاجلة من موقع الجزيرة.", "كتب .aljazeera بوحدها وغادي توصلك الأخبار العاجلة.", ".aljazeera"],
    alldownload: ["تحميل شامل", "كيحمّل فيديو ولا صوت ولا ميديا من روابط تيك توك ويوتيوب وإنستغرام وفيسبوك وتويتر وغيرها.", "كتب .alldownload + الرابط، ولا بوحدها باش تشوف المنصات المدعومة.", ".alldownload https://www.tiktok.com/@user/video/123"],
    anime: ["البحث عن أنمي", "كيقلب على أنمي وكيعطيك الحلقات وروابط المشاهدة والتحميل.", "كتب .anime + سمية الأنمي، ومن بعد اختار برقم بـ .animepick.", ".anime naruto"],
    animelatest: ["أحدث الأنمي", "كيعرض أحدث حلقات الأنمي اللي نزلت.", "كتب .animelatest واختار حلقة برقم بـ .animepick.", ".animelatest"],
    antibad: ["ضد المحتوى الخايب", "كيحذف الرسائل الخايبة والصور +18 وكيطرد اللي صيفطها من المجموعة.", "للمشرفين فالمجموعة: .antibad on للتشغيل و .antibad off للإطفاء، وخاص البوت يكون مشرف.", ".antibad on"],
    antiban: ["حماية الحظر", "كيخلي ردود البوت تبان طبيعية بتأخير صغير متبدّل ومؤشر كتابة، باش ينقص خطر الحظر.", "للمالك فقط: كتب .antiban on للتشغيل، .antiban off للإطفاء، ولا .antiban status للحالة.", ".antiban status"],
    inkdraw: ["رسم بالحبر", "كيرد على صورة وكيحوّلها لرسم بالحبر كيترسم قدامك في فيديو قصير متسارع: الخطوط الغامقة كتبان هي اللولة ومن بعد التظليل.", "رد على أي صورة بـ .inkdraw. الصور الكبيرة كتصغّر لـ720px، والحد 16MB.", ".inkdraw"],
    expensetracker: ["متتبع المصاريف", "خاص بالمالك فقط: كيسجل مصاريفك بالنص ولا بصوت، وكيعرض ملخص الشهر ورسم فين مشى المال حسب الصنف.", "للمالك فقط: .expensetracker 50 coffee للتسجيل، .expensetracker month للملخص، .expensetracker chart للرسم، .expensetracker undo لحذف آخر قيد.", ".expensetracker 50 coffee"],
    welcomeposter: ["ملصق الترحيب", "كيصايب ملصق ترحيب مصوّر باسم العضو وصورتو واسم المجموعة على خلفية سيلانا، وكيوصل تلقائيًا ملي يدخل عضو جديد.", "في المجموعة: .welcomeposter @member، ولا رد على رسالة العضو. الترحيب التلقائي عند الدخول كيكون مرة وحدة بلا تكرار.", ".welcomeposter @member"],
    earthspin: ["دوران الأرض", "كرة أرضية كتدور وكتقرّب حتى المدينة اللي اخترتي، مع علامة حمراء واسم المدينة في فيديو قصير.", "اكتب .earthspin Casablanca ولا أي مدينة بالإنجليزية ولا العربية.", ".earthspin Casablanca"],
    antibot: ["ضد البوتات", "كيطرد أي حساب بوت بحال Meta AI يدخل للمجموعة وكيخلي غير سيلانا.", "للمشرفين فالمجموعة: .antibot on للتشغيل و .antibot off للإطفاء.", ".antibot on"],
    antiflood: ["ضد الفيضان", "كيحذف رسائل اللي كيفيض المجموعة برسائل كثيرة بسرعة وكيحذّرو، ويقدر يطردو بعد 3 مخالفات.", "للمشرفين: .antiflood on، والحد بـ .antiflood set + العدد + الثواني، والطرد بـ .antiflood kick on.", ".antiflood set 5 5"],
    apk: ["تحميل التطبيقات", "كيقلب على تطبيقات أندرويد وكيحمّلها ليك بصيغة APK.", "كتب .apk + سمية التطبيق ولا package.id ولا رابط Play Store، ومن بعد اختار برقم.", ".apk whatsapp"],
    "apk-pro": ["تحميل تطبيقات برو", "كيقلب على تطبيقات أندرويد ويحمّلها APK من مصادر متعددة مع اختيار المصدر والنسخة.", "كتب .apk-pro + سمية التطبيق، ولا package.id، ولا package@version لنسخة معينة.", ".apk-pro whatsapp"],
    apkdog: ["تطبيقات APK.Dog", "كيقلب على التطبيقات في موقع apk.dog ولا كيجيب روابط تحميلها من رابطها.", "كتب .apkdog + سمية التطبيق للبحث، ولا رابط التطبيق من apk.dog للتحميل.", ".apkdog whatsapp"],
    apkdogsearch: ["بحث APK.Dog", "كيقلب على التطبيقات في موقع apk.dog وكيعرض النتائج.", "كتب .apkdogsearch + سمية التطبيق.", ".apkdogsearch whatsapp"],
    apkdownload: ["تنزيل APK", "كيقلب على تطبيق أندرويد وكيحمّلو ليك بصيغة APK.", "كتب .apkdownload + سمية التطبيق.", ".apkdownload whatsapp"],
    app: ["تطبيق مصغر", "كيفتح قائمة سيلانا التفاعلية كتطبيق مصغر داخل المحادثة.", "كتب .app بلا حتى شي إضافة.", ".app"],
    applemusic: ["بحث Apple Music", "كيقلب في Apple Music على الأغاني والألبومات والفنانين وقوائم التشغيل مع روابطها.", "كتب .applemusic + سمية الأغنية ولا الفنان.", ".applemusic adele"],
    appteka: ["متجر Appteka", "كيقلب على التطبيقات ومعلوماتها وبروفايلات المستخدمين في Appteka.", "كتب .appteka search + سمية التطبيق، ولا .appteka info + رابط التطبيق.", ".appteka search WhatsApp"],
    arabicfont: ["خطوط عربية", "كيجمع خطوط عربية عصرية من alfont.com وكيصيفطها ليك في ملف ZIP.", "كتب .arabicfont بوحدها لعشرة خطوط، ولا زيد العدد حتى 50.", ".arabicfont 20"],
    artly: ["رسم بالذكاء", "كيولّد صورة فنية بالذكاء الاصطناعي من وصفك.", "كتب .artly + وصف الصورة.", ".artly قط لابس قبعة"],
    audiogram: ["موجة الصوت", "كيحوّل فويس لفيديو فيه موجة صوت متحركة وكلمات الكلام مكتوبة فوقو.", "رد على فويس ولا مقطع صوتي بـ .audiogram.", ".audiogram"],
    autoai: ["الذكاء التلقائي", "كيخلي الذكاء الاصطناعي يجاوب تلقائيا على رسائلك العادية بلا أمر.", "كتب .autoai on للتشغيل و .autoai off للإطفاء.", ".autoai on"],
    ayesoul: ["سؤال AyeSoul", "كيصيفط سؤالك لذكاء AyeSoul وكيجيب ليك الجواب.", "كتب .ayesoul + سؤالك.", ".ayesoul شنو هي أدوات Nuclei؟"],
    ban: ["حظر مستخدم", "كيحظر عضو من استعمال البوت.", "للمالك فقط: كتب .ban ومنشن العضو فالمجموعة.", ".ban @عضو"],
    banchat: ["حظر المحادثة", "كيحظر هاد المجموعة من استعمال البوت.", "للمالك فقط وفالمجموعة: كتب .banchat بوحدها.", ".banchat"],
    banknote: ["ورقة نقدية", "كيحط صورتك على ورقة نقدية تذكارية 100 SILANA للمرح فقط.", "رد على صورة بـ .banknote وتقدر تزيد سمية.", ".banknote نور"],
    battle: ["معركة الأسئلة", "لعبة تحدي أسئلة بين جوج أعضاء في 5 جولات، واللي يجاوب صحيح الأول كيربح النقطة.", "كتب .battle ومنشن الخصم، وهو يقبل بـ .battle accept.", ".battle @عضو"],
    bingimages: ["صور Bing", "كيقلب على الصور في Bing وكيصيفط ليك النتائج كصور.", "كتب .bingimages + كلمة البحث.", ".bingimages مراكش"],
    bingsearchimg: ["بحث صور Bing", "كيقلب على الصور في Bing وكيعطيك روابط أول النتائج.", "كتب .bingsearchimg + كلمة البحث.", ".bingsearchimg مراكش"],
    bizprofile: ["ملف المتجر", "كيعرض بطاقة ملف واتساب بيزنس: الوصف والصنف والعنوان وساعات العمل.", "كتب .bizprofile + رقم المتجر مع رمز الدولة.", ".bizprofile 2126xxxxxxxx"],
    block: ["حظر رقم", "كيحظر رقم في واتساب عند رقم البوت.", "للمالك فقط: كتب .block + الرقم مع رمز الدولة.", ".block 2126xxxxxxxx"],
    blocklist: ["المحظورون", "كيعرض لائحة الأرقام المحظورة عند رقم البوت في واتساب.", "للمالك فقط: كتب .blocklist بوحدها.", ".blocklist"],
    boomerang: ["بومرانغ", "كيحوّل فيديو قصير لبومرانغ كيمشي ويرجع بلا توقف وبلا صوت.", "رد على فيديو قصير بـ .boomerang، وتقدر تزيد عدد الدورات من 1 حتى 4.", ".boomerang 3"],
    botradar: ["رادار البوتات", "كيفحص أعضاء المجموعة وكيبلّغ على الحسابات اللي باينة كبوتات مع الأسباب، بلا طرد تلقائي.", "للمشرفين والمالك فالمجموعة: كتب .botradar بوحدها.", ".botradar"],
    bottag: ["وسم البوت", "كيحط وسم حدا سمية البوت في هاد المجموعة.", "للمالك فقط وفالمجموعة: .bottag + نص الوسم، و .bottag clear للمسح.", ".bottag SILANA BOT ✦"],
    brat: ["ملصق Brat", "كيصنع ملصق بأسلوب Brat من النص اللي كتكتبه.", "كتب .brat + النص.", ".brat silana ai"],
    brick: ["لعبة الطوب", "لعبة Brick Smash كتلعبها داخل المحادثة: حرّك المضرب وكسّر الطوب بالكرة.", "كتب .brick بوحدها وغادي تبدا اللعبة.", ".brick"],
    broadcastptv: ["بث فيديو دائري", "كيصيفط فيديو على شكل رسالة دائرية PTV لجميع المجموعات اللي فيها البوت.", "للمالك فقط: رد على فيديو بـ .broadcastptv.", ".broadcastptv"],
    buttonicon: ["أيقونات الأزرار", "كيصيفط بطاقة فيها أزرار بأيقونات خاصة حدا كل زر.", "كتب .buttonicon ويمكن تزيد نص من بعدو يبان في البطاقة.", ".buttonicon جرّب الأزرار"],
    call: ["اتصال صوتي", "كيرنّن على رقم كمكالمة واتساب حقيقية من رقم البوت، بلا صوت.", "للمالك فقط: كتب .call + الرقم بكود الدولة، وكتوقف بوحدها بعد 25 ثانية.", ".call 2126xxxxxxxx"],
    callinvite: ["دعوة مكالمة", "كيصيفط بطاقة دعوة لمكالمة جماعية فيها رابط الانضمام.", "كتب .callinvite للمكالمة الصوتية، ولا .callinvite video للفيديو، ويمكن تزيد عنوان.", ".callinvite video اجتماع الفريق"],
    callscreen: ["فرز المكالمات", "كيستقبل المكالمات الواردة على البوت برسالة كتطلب السبب، وكيحوّل الردود للمالك.", "للمالك فقط: .callscreen on للتشغيل، off للإيقاف، log لآخر المكالمات.", ".callscreen log"],
    capcut: ["تحميل CapCut", "كيحمّل فيديو قالب CapCut من الرابط وكيصيفطو مع العنوان والمؤلف.", "كتب .capcut + رابط قالب CapCut.", ".capcut https://www.capcut.net/sharevideo?template_id=7446548553788411141"],
    "capcut-dl": ["تحميل CapCut", "كيحمّل فيديو قالب CapCut من الرابط وكيصيفطو مع العنوان والمؤلف.", "كتب .capcut-dl + رابط قالب CapCut.", ".capcut-dl https://www.capcut.net/sharevideo?template_id=7446548553788411141"],
    capcutdlv3: ["قالب CapCut مفصّل", "كيحمّل فيديو قالب CapCut مع معلوماتو وإحصائياتو وتفاصيل المؤلف.", "كتب .capcutdlv3 + رابط القالب.", ".capcutdlv3 https://www.capcut.com/tv2/ZSmekgy5T/"],
    carbon: ["الكود في صورة", "كيحوّل الكود ديالك لصورة مزيّنة ملوّنة بحال Carbon، صالحة للمشاركة في الشروح ولا المشاريع ولا مواقع التواصل.", "كتب .carbon + الكود (يقدر يكون على بزاف ديال السطور)، وباش تحدد لغة البرمجة زيد lang: في الأول بحال lang:python.", ".carbon lang:python print(\"Hello\")"],
    carbonguide: ["دليل Carbon", "كيشرح كيفاش تحوّل الكود لصورة مزيّنة بأمر .carbon.", "كتب .carbonguide بلا حتى حاجة من بعدو.", ".carbonguide"],
    card: ["بطاقة بيانات", "كيصيفط بطاقة بيانات أصلية فيها جدول وكود ومعادلة كمثال.", "كتب .card بلا حتى حاجة من بعدو.", ".card"],
    carousel: ["بطاقات منزلقة", "كيصيفط بطاقات واتساب منزلقة فيها خدمات سيلانا وأزرار قابلة للضغط.", "كتب .carousel بلا حتى حاجة من بعدو.", ".carousel"],
    catalogcard: ["بطاقة الكتالوج", "كيصيفط بطاقة كتالوج أصلية فيها خدمات ومنتجات سيلانا.", "كتب .catalogcard، ولا زيد عنوان ووصف مفصولين بـ |.", ".catalogcard خدماتي | كلشي في بلاصة وحدة"],
    changeprvtheme: ["ثيم المحادثة الخاصة", "كيبدّل ثيم محادثتك الخاصة مع البوت: الخلفية ولون الفقاعات، بثيمات جاهزة ولا لون موحّد ولا صورة من عندك ولا من رابط، وحتى خلفيات متحركة، مع التحكم في درجة تعتيم الخلفية.", "كتب .changeprvtheme list باش تشوف القوائم، ومن بعد اختار: theme لثيم كامل، bubble للون الفقاعات، bg للخلفية، solid للون موحّد، anim لخلفية متحركة، وreset كيرجع الإعدادات الافتراضية.", ".changeprvtheme theme 5"],
    changeradar: ["رادار التغييرات", "كيراقب تبديلات الأعضاء (الاسم، الصورة، الرقم) وكيعلّم المالك بوحدو.", "للمالك فقط: .changeradar للوضع، check للفحص دابا، on/off للتشغيل والإيقاف.", ".changeradar check"],
    "channel-id": ["معرّف القناة", "كيجيب معرّف قناة واتساب (ID) من رابطها.", "كتب .channel-id + رابط القناة.", ".channel-id https://whatsapp.com/channel/xxxx"],
    "channel-list": ["قائمة القنوات", "كيعرض القنوات اللي البوت متابعها مع الاسم والمتابعين والرابط.", "كتب .channel-list بلا حتى حاجة من بعدو.", ".channel-list"],
    channelstatus: ["حالة القناة", "كينشر حالة باسم قناة silana users، نص ولا صورة ولا فيديو.", "للمالك فقط: .channelstatus + النص، ولا رد على صورة/فيديو بيه.", ".channelstatus مرحبا بالجميع"],
    chatlabel: ["وسم المحادثة", "كيخلق وسم وكيطبّقو على المحادثة الحالية (ميزة واتساب للأعمال).", "للمالك فقط: .chatlabel + اسم الوسم، وللحذف .chatlabel remove + الرقم.", ".chatlabel زبون_مهم"],
    chcomment: ["تعليق في القناة", "كيعلّق تحت آخر منشور في قناة silana users.", "للمالك فقط: كتب .chcomment + نص التعليق.", ".chcomment منشور رائع"],
    checknumber: ["التحقق من رقم", "كيتحقق واش الرقم مسجّل في واتساب وكيعطي معلوماتو والـ about ديالو.", "كتب .checknumber + الرقم بكود الدولة.", ".checknumber 2126xxxxxxxx"],
    chinvite: ["دعوة القناة", "كيصيفط بطاقة دعوة أصلية لقناة silana users فيها زر متابعة.", "كتب .chinvite، ويمكن تزيد نصك ولا رابط قناة أخرى.", ".chinvite"],
    chletters: ["حروف القناة", "كيتفاعل على آخر منشور في القناة بحروف كلمة من اختيارك.", "للمالك فقط: .chletters + كلمة بحروف لاتينية، و remove لحذف التفاعل.", ".chletters SILANA"],
    chquestion: ["سؤال القناة", "كينشر سؤال مفتوح في القناة والأجوبة كتوصل للأدمنية في الخاص.", "للمالك فقط: كتب .chquestion + السؤال.", ".chquestion شنو الميزة اللي بغيتو؟"],
    chquote: ["اقتباس القناة", "كينشر نص في القناة مقتبس من آخر منشور فيها.", "للمالك فقط: كتب .chquote + النص.", ".chquote شكرا لكم"],
    chstats: ["إحصائيات القناة", "كيجيب إحصائيات آخر منشورات القناة: المشاهدات والتفاعلات والتحويلات.", "للمالك فقط: .chstats ويمكن تزيد عدد المنشورات ولا معرّف قناة أخرى.", ".chstats 10"],
    chsubs: ["متابعو القناة", "كيعطيك عدد متابعي قناة silana users (خاص البوت يكون أدمن فيها).", "كتب .chsubs، ولا زيد معرّف قناة أخرى بصيغة @newsletter.", ".chsubs"],
    chvn: ["فويس للقناة", "كيصيفط رسالة صوتية لقناة silana users ولا قناة أخرى.", "للمالك فقط: رد على صوت بـ .chvn، ويمكن تزيد معرّف القناة ولا رابطها.", ".chvn"],
    cinema: ["سينما سيلانا", "كيصنع فيلم قصير براوي صوتي في بطاقة بودكاست من فكرتك.", "كتب .cinema + فكرة الفيلم، و continue للجزء التالي و alt لنهاية بديلة.", ".cinema قصة بحار ضائع"],
    cleantmp: ["تنظيف المؤقتات", "كينظّف مجلد tmp من الملفات القديمة وكيعطيك تقرير بالحجم المحرّر.", "للمالك فقط: .cleantmp للتنظيف دابا، و .cleantmp status للوضع بلا حذف.", ".cleantmp status"],
    clearcache: ["مسح غير المسجّلين", "كيمسح من قاعدة البيانات المستخدمين اللي ما مسجّلينش.", "للمالك الرئيسي فقط: كتب .clearcache بلا حتى حاجة من بعدو.", ".clearcache"],
    cleartmp: ["تفريغ tmp", "كيمسح مجلد tmp كامل وكيعاود يخلقو خاوي.", "للمالك الرئيسي فقط: كتب .cleartmp بلا حتى حاجة من بعدو.", ".cleartmp"],
    closegc: ["إغلاق المجموعة", "كيسدّ المجموعة باش غير الأدمنية يقدرو يصيفطو الرسائل.", "كتب .closegc داخل المجموعة، خاص بالمالك والبوت يكون أدمن.", ".closegc"],
    code2img: ["الكود لصورة", "كيحوّل الكود لصورة مزيّنة بالألوان.", "كتب .code2img + الكود، ولا رد بيه على رسالة فيها كود.", ".code2img console.log(\"Hello\")"],
    collage: ["تجميع الصور", "كيجمع من صورتين حتى 9 صور في صورة وحدة (كولاج).", "كتب .collage، صيفط الصور، ومن بعد .collage done، و cancel للإلغاء.", ".collage"],
    colorize_v2: ["تلوين الصورة", "كيردّ الصورة بالأبيض والأسود ملونة.", "رد على صورة بالأبيض والأسود بـ .colorize_v2.", ".colorize_v2"],
    communities: ["مجتمعات البوت", "كيعرض مجتمعات واتساب اللي البوت عضو فيها وعدد أعضائها.", "كتب .communities بلا حتى حاجة من بعدو.", ".communities"],
    "compress-img": ["ضغط الصورة", "كيضغط الصورة باش ينقص حجمها وكيعطيك إحصائيات التوفير.", "رد على صورة بـ .compress-img ولا صيفطها معاه في الوصف (حتى 5MB).", ".compress-img"],
    copybtn: ["زر النسخ", "كيصيفط النص في بطاقة فيها زر كينسخو بضغطة وحدة.", "كتب .copybtn + النص، ولا رد بيه على رسالة نصية.", ".copybtn نص للنسخ"],
    countdown: ["عدّ تنازلي", "كيصيفط رسالة عدّ تنازلي حي كتتبدّل حتى تسالي المدة.", "للمالك فقط: .countdown + المدة (من 5 ثواني حتى ساعة) ويمكن تزيد عنوان.", ".countdown 1m بداية المباراة"],
    couple: ["صور ثنائية", "كيصيفط جوج صور متطابقة للثنائي: وحدة ليه ووحدة ليها.", "كتب .couple بلا حتى حاجة من بعدو.", ".couple"],
    creategroup: ["إنشاء مجموعة", "كيخلق مجموعة واتساب جديدة وكيعطيك رابط الدعوة ديالها.", "للمالك فقط: كتب .creategroup + اسم المجموعة.", ".creategroup مجموعة الأصدقاء"],
    dafont: ["خطوط DaFont", "كيقلّب على الخطوط في DaFont وكيحمّلها لك.", "كتب .dafont search + اسم الخط للبحث، ولا .dafont dl + رابط التحميل.", ".dafont search fancy"],
    dashboard: ["إحصائيات الأوامر", "كيعرض أكثر 50 أمر مستعمل مع عدد الاستعمالات والنجاحات وآخر استعمال.", "كتب .dashboard بلا حتى حاجة من بعدو.", ".dashboard"],
    delcancel: ["إلغاء الحذف", "كيلغي طلب حذف الرسالة وكتبقى الرسالة كيف ما هي.", "للمالك فقط: كتب .delcancel + رمز التأكيد اللي وصلك مع طلب الحذف.", ".delcancel 123456"],
    delcmd: ["حذف أمر ملصق", "كيمسح الأمر المرتبط بملصق من قاعدة البيانات.", "رد على الملصق بـ .delcmd.", ".delcmd"],
    delconfirm: ["تأكيد الحذف", "كيأكّد حذف الرسالة اللي طلبتي حذفها بـ .deletemsg.", "للمالك فقط: كتب .delconfirm + رمز التأكيد اللي وصلك، قبل ما تسالي 5 دقائق.", ".delconfirm 123456"],
    deletemsg: ["حذف رسالة", "كيحذف رسالة بعد ما يطلب منك التأكيد بزر، باش ما تحذفش بالغلط.", "للمالك فقط: رد على الرسالة بـ .deletemsg و أكّد من القائمة، ولا زيد now للحذف المباشر.", ".deletemsg"],
    deleteradar: ["رادار الحذف", "كيصيد الرسائل المحذوفة ولا المعدّلة في المجموعات وكيصيفط الأصل للمالك بوحدو.", "للمالك فقط: .deleteradar on للتشغيل و .deleteradar off للإيقاف، وبلا حتى حاجة كيوريك الحالة.", ".deleteradar on"],
    delprem: ["حذف بريميوم", "كيحيّد حالة بريميوم من عند عضو.", "للمالك فقط: كتب .delprem ومنشن العضو ولا رد على رسالتو.", ".delprem @عضو"],
    demote: ["نزع الأدمن", "كيحيّد صلاحيات الأدمن من عضو في المجموعة.", "رد على رسالة العضو بـ .demote ولا طاكيه، خاص بالمالك والبوت يكون أدمن.", ".demote @user"],
    denoise: ["تنقية الصوت", "كينقي الصوت من الضجيج وكيوازن مستوى الصوت.", "رد على فويس ولا صوت ولا فيديو بـ .denoise.", ".denoise"],
    dfp: ["حذف بلاغن", "كيحذف ملف بلاغن من البوت نهائياً.", "للمالك فقط: كتب .dfp + اسم البلاغن بلا .js.", ".dfp info"],
    dictation: ["الإملاء", "كيقرا ليك جملة بصوتو وخاصك تكتبها، ومن بعد كيصحح ليك وكيعطيك النقاط.", "كتب .dictation للعربية، .dictation fr للفرنسية، .dictation score لنقاطك و .dictation stop للإيقاف.", ".dictation fr"],
    dino: ["لعبة الديناصور", "لعبة الديناصور اللي كينقز فوق العوائق، كتلعبها مباشرة في بطاقة داخل المحادثة.", "كتب .dino واضغط على اللعبة باش تنقز وتجمع النقاط.", ".dino"],
    disable: ["إيقاف خاصية", "كيوقف خاصية في المحادثة ولا في البوت، بحال الترحيب ولا منع الروابط.", "للمالك فقط: كتب .disable + اسم الخاصية، وبلا اسم كيوريك اللائحة.", ".disable welcome"],
    disk: ["مساحة القرص", "كيوريك شحال واخد كل مجلد من مساحة القرص في السيرفر.", "للمالك فقط: كتب .disk بلا حتى إضافة.", ".disk"],
    dmguard: ["حارس الخاص", "كيحمي البوت في الخاص: اللي صيفط ليه وهو ماشي المالك كيتبلوكا وكيتحيّد من المجموعات اللي البوت فيها أدمن.", "للمالك فقط: .dmguard on للتشغيل و .dmguard off للإيقاف.", ".dmguard on"],
    dmsg: ["حذف بلا أدمن", "كيحذف رسالة ديال واحد آخر في المجموعة حتى بلا ما يكون البوت أدمن.", "للمالك فقط وفي المجموعة: رد على الرسالة بـ .dmsg.", ".dmsg"],
    doom: ["لعبة دوم", "لعبة إطلاق نار صغيرة من منظور الشخص الأول كتلعبها في بطاقة داخل المحادثة.", "كتب .doom وتحرك واضرب بالأزرار اللي في اللعبة.", ".doom"],
    dragonball: ["نص دراغون بول", "كيصاوب ليك صورة فيها النص ديالك بأسلوب دراغون بول.", "كتب .dragonball + النص، ويكون قصير (حتى 40 حرف).", ".dragonball SILANA"],
    editimage: ["تعديل صورة", "كيعدّل ليك أي صورة بالذكاء الاصطناعي حسب الوصف اللي كتعطيه.", "رد على صورة بـ .editimage + شنو بغيتي تبدّل، ولا صيفط الصورة والأمر في الوصف.", ".editimage make him wear a hat"],
    enable: ["تفعيل خاصية", "كيفعّل خاصية في المحادثة ولا في البوت، بحال الترحيب ولا منع الروابط.", "للمالك فقط: كتب .enable + اسم الخاصية، وبلا اسم كيوريك اللائحة.", ".enable welcome"],
    entities: ["روابط ذكية", "كيحوّل الأرقام والإيميلات والتواريخ والروابط في النص لحاجات قابلة للضغط.", "كتب .entities + النص اللي فيه رقم ولا إيميل ولا تاريخ ولا رابط.", ".entities call +212600000000"],
    "espacio-apk": ["بحث APK", "كيقلّب ليك على تطبيقات وألعاب أندرويد بصيغة APK وكيعطيك روابط التحميل.", "كتب .espacio-apk search + الاسم، ولا latest ولا menu ولا get + الاسم.", ".espacio-apk search minecraft"],
    event: ["بطاقة حدث", "كيصيفط بطاقة حدث واتساب أصلية يقدر الأعضاء يأكّدو الحضور ديالهم فيها.", "كتب .event + العنوان | التاريخ والوقت، وتقدر تزيد المكان والوصف مفصولين بـ |.", ".event Football match | tomorrow 18:00"],
    ezai: ["صور بالذكاء", "كيولّد صورة من وصف، ولا كيعدّل صورة موجودة بالذكاء الاصطناعي.", "كتب .ezai text + الوصف، ولا رد على صورة بـ .ezai image + الوصف.", ".ezai text a futuristic city at sunset"],
    "f-droid": ["بحث F-Droid", "كيقلّب في متجر F-Droid على تطبيقات أندرويد مفتوحة المصدر وكيعطيك روابطها.", "كتب .f-droid + اسم التطبيق.", ".f-droid termux"],
    facebook: ["تحميل فيسبوك", "كيحمّل ليك فيديو من فيسبوك من الرابط ديالو.", "كتب .facebook + رابط الفيديو، وخاص الرابط يكون عمومي.", ".facebook https://facebook.com/..."],
    fakemsg: ["رسالة مزيفة", "كيبدّل نص رسالة في المجموعة بالنص اللي كتعطيه، بحال إلا صاحبها هو اللي كتبو.", "للمالك فقط وفي المجموعة: رد على الرسالة بـ .fakemsg + النص الجديد.", ".fakemsg السلام عليكم"],
    fakevn: ["فويس وهمي", "كيعاود يصيفط فويس بمدة وهمية طويلة وموجة على شكل قلب.", "رد على فويس ولا أوديو بـ .fakevn، وتقدر تزيد عدد الدقائق الوهمية (من 1 حتى 600).", ".fakevn 10"],
    fb: ["تحميل فيسبوك", "كيحمّل فيديو فيسبوك من الرابط، وكيزيد معاه نسخة صوتية إلا كانت متوفرة.", "كتب .fb + رابط الفيديو، وخاص الرابط يكون عمومي.", ".fb https://facebook.com/..."],
    feature: ["لائحة الميزات", "كيوريك لائحة ميزات البوت كاملة مع العدد الإجمالي ديال الأوامر.", "كتب .feature بلا حتى إضافة.", ".feature"],
    fetch: ["جلب رابط", "كيجيب ليك محتوى أي رابط: صورة ولا نص ولا JSON ولا ملف، وكيصيفطو ليك.", "كتب .fetch + الرابط، ولا رد على رسالة فيها رابط بـ .fetch.", ".fetch https://example.com"],
    fetchcatalog: ["كتالوج متجر", "كيجيب الكتالوج الحقيقي ديال أي متجر واتساب بيزنس وكيوريك المنتجات ديالو.", "كتب .fetchcatalog + رقم المتجر ولا رابط الكتالوج، ولا رد على رسالة من المتجر.", ".fetchcatalog 212612345678"],
    film: ["فيلم من صورك", "كيصاوب فيلم قصير من صورك مع قصة وراوي كيحكي على كل صورة.", "كتب .film + فكرة الفيلم، صيفط من 2 حتى 8 صور، ومن بعد كتب .film go.", ".film رحلة في الجبال"],
    firelogo: ["شعار ناري", "كيصاوب ليك صورة شعار فيها النص ديالك بأسلوب النار.", "كتب .firelogo + النص.", ".firelogo SILANA"],
    flamingtext: ["نص مزخرف", "كيصاوب ليك صورة نص مزخرف بالموديل اللي كتختارو من اللائحة.", "كتب .flamingtext + الموديل | النص، وبلا حتى حاجة كيوريك الموديلات.", ".flamingtext water-logo | SILANA"],
    flow: ["فيديو Flow", "كيولّد فيديو ب Google Flow من وصف، ولا كيحوّل صورة لفيديو.", "للمالك فقط: كتب .flow + وصف الفيديو، ولا رد على صورة بـ .flow + شنو يوقع فيها.", ".flow a cat walking in the old medina of Fes"],
    flowapp: ["بطاقة التطبيق", "كيصيفط بطاقة تعريفية بالبوت فيها أزرار للقناة وكود البوت والقائمة.", "كتب .flowapp بلا حتى إضافة واضغط على الزر اللي بغيتي.", ".flowapp"],
    fontsearch: ["بحث الخطوط", "كيقلّب ليك على خط بالاسم وكيعطيك المعلومات ديالو.", "كتب .fontsearch + اسم الخط.", ".fontsearch Roboto"],
    formation: ["تشكيلة كرة", "كيرسم ليك تشكيلة كرة قدم في صورة ملعب بأسماء اللاعبين في بلايصهم.", "كتب .formation + الفريق والخطة، ومن بعد أسماء اللاعبين مفصولين بفواصل ولا أسطر، الحارس هو الأول.", ".formation Morocco 4-3-3"],
    fuel: ["أثمنة المحروقات", "كيعطيك أثمنة البنزين والديزل في المغرب حسب كل شركة.", "كتب .fuel بلا حتى إضافة.", ".fuel"],
    fuelcard: ["أثمنة الوقود", "كيعرض أثمنة الغازوال والبنزين الحالية في الدار البيضاء في بطاقة.", "كتب .fuelcard بلا حتى حاجة من بعدو.", ".fuelcard"],
    fulldp: ["صورة كاملة", "كيبدّل صورة بروفايل البوت بصورة كاملة الإطار بلا القصّ المربع ديال واتساب.", "للمالك فقط: رد على صورة بـ .fulldp، ولا صيفط الصورة والأمر في الوصف.", ".fulldp"],
    fwdmany: ["محوّل بزاف", "كيصيفط نص بعلامة «محوّل مرات كثيرة» ديال واتساب.", "كتب .fwdmany + النص، ولا رد على رسالة نصية بـ .fwdmany.", ".fwdmany السلام عليكم"],
    game: ["لعبة الثعبان", "كيفتح لعبة الثعبان كتطبيق مصغر داخل المحادثة.", "كتب .game والعب مباشرة.", ".game"],
    gcbot: ["مجموعة البوت", "كيعطيك رابط المجموعة الرسمية ديال البوت.", "كتب .gcbot بلا حتى إضافة.", ".gcbot"],
    gemini: ["جيميني", "كيهضر معاك بالذكاء الاصطناعي Gemini وكيفتكر سياق المحادثة.", "كتب .gemini + سؤالك، و .gemini --reset باش تمسح ذاكرة المحادثة.", ".gemini شنو هي عاصمة المغرب؟"],
    gen: ["توليد صورة", "كيولّد ليك صورة بالذكاء الاصطناعي من الوصف اللي كتكتبو.", "كتب .gen + وصف الصورة.", ".gen a futuristic city at sunset"],
    genimg: ["رسم صورة", "كيرسم ليك صورة من وصفك وكتظهر في فقاعة حية مكتوب فيها «كنرسم...».", "كتب .genimg + شنو بغيتي يترسم، في حدود 300 حرف.", ".genimg a robot cat drinking mint tea in Marrakech"],
    get: ["جلب رابط", "كيجيب ليك محتوى أي رابط: صورة ولا نص ولا JSON ولا ملف، وكيصيفطو ليك.", "كتب .get + الرابط، ولا رد على رسالة فيها رابط بـ .get.", ".get https://example.com"],
    getfoss: ["تطبيقات حرة", "كيقلّب على تطبيقات أندرويد مفتوحة المصدر وكيحمّل ليك ملف APK ديالها.", "كتب .getfoss + اسم التطبيق، ومن بعد اختار الرقم من النتائج.", ".getfoss firefox"],
    getgits: ["محتوى Gist", "كيجيب ليك محتوى ملف من رابط GitHub Gist وكيصيفطو ليك كنص.", "كتب .getgits + رابط ال Gist.", ".getgits https://gist.github.com/..."],
    getnumber: ["رقم مستخدم", "كيقلّب على الرقم الحقيقي ديال مستخدم واتساب من اسم المستخدم ولا المنشن ولا الرد على رسالتو، إلا كان واتساب مخليه ظاهر.", "كتب .getnumber + اسم المستخدم، ولا منشن العضو، ولا رد على رسالتو بـ .getnumber.", ".getnumber noureddine_ouafy"],
    getplugin: ["كود بلاغن", "كيوريك الكود الكامل ديال أي بلاغن في البوت.", "للمالك فقط: كتب .getplugin + اسم البلاغن بلا .js.", ".getplugin info"],
    ghosttag: ["منشن خفي", "كيمنشن جميع أعضاء المجموعة بلا ما يبان حتى نص في الرسالة.", "للمالك فقط: كتب .ghosttag في المجموعة.", ".ghosttag"],
    "gif-sticker": ["ملصقات GIF", "كيقلّب على صور GIF متحركة وكيصيفطها ليك كملصقات.", "كتب .gif-sticker + كلمة البحث، وتقدر تزيد العدد حتى 10.", ".gif-sticker cat 3"],
    gitclone: ["تحميل مستودع", "كيحمّل ليك مستودع GitHub عمومي كملف ZIP مع بطاقة معلومات عليه.", "كتب .gitclone + رابط المستودع ولا owner/repo، وتقدر تزيد الفرع.", ".gitclone noureddineouafy/silana-v2"],
    githubstalk: ["معلومات GitHub", "كيجيب ليك معلومات أي حساب GitHub من اسم المستخدم ديالو.", "كتب .githubstalk + اسم المستخدم.", ".githubstalk noureddineouafy"],
    githubtrend: ["ترند GitHub", "كيعطيك أول 5 مشاريع رائجة اليوم في GitHub مع النجوم واللغة والوصف والرابط.", "كتب .githubtrend بلا حتى شي حاجة معاه.", ".githubtrend"],
    gits: ["محتوى Gist", "كيجيب ليك محتوى ملف من رابط GitHub Gist وكيصيفطو ليك كنص.", "كتب .gits + رابط ال Gist.", ".gits https://gist.github.com/..."],
    gock: ["مولّد برومبتات Gock", "كيحوّل وصف بسيط لبرومبتات مفصّلة لتوليد الصور.", "كتب .gock + الوصف اللي بغيتي.", ".gock Bird flying over mountain"],
    googletts: ["نص لصوت", "كيحوّل النص لرسالة صوتية بصوت غوغل، حتى 1000 حرف.", "كتب .googletts + رمز اللغة + النص، ولا رد على رسالة نصية بـ .googletts + رمز اللغة.", ".googletts ar مرحبا كيف حالك"],
    "group-id": ["معرّف المجموعة", "كيعطيك المعرّف (ID) ديال المجموعة اللي نتا فيها.", "كتب .group-id داخل المجموعة، خاص بالمالك فقط.", ".group-id"],
    groupguard: ["حارس المجموعة", "كيحمي المجموعة: الروابط والكلام الخايب كيتمسحو وصاحبهم كيتطرد مباشرة (البوت 1 فقط).", "كتب .groupguard on للتشغيل ولا .groupguard off للإيقاف، خاص بالمالك فقط.", ".groupguard on"],
    grouphistory: ["تاريخ المجموعة", "كيتحكّم في مشاركة الرسائل القديمة مع الأعضاء الجداد في المجموعة.", "كتب .grouphistory all ولا admins ولا on ولا off، التبديل خاص بالأدمنية.", ".grouphistory admins"],
    grouplist: ["قائمة المجموعات", "كيعطيك قائمة المجموعات اللي فيها البوت مع المعرّفات والحالة ديال كل وحدة.", "كتب .grouplist بلا حتى شي حاجة معاه، خاص بالمالك فقط.", ".grouplist"],
    groupmention: ["منشن مجموعة", "كيصيفط منشن قابل للضغط لمجموعة كاملة داخل المحادثة.", "كتب .groupmention + جزء من اسم المجموعة، ولا بوحدو داخل مجموعة لمنشنها هي، خاص بالمالك فقط.", ".groupmention silana"],
    groupphoto: ["صورة المجموعة", "كيجمع صور بروفايل الأعضاء في صورة جماعية وحدة بحال صورة القسم.", "كتب .groupphoto داخل المجموعة.", ".groupphoto"],
    groupsettings: ["إعدادات المجموعة", "لوحة إعدادات المجموعة: الترحيب والكشف وضد الحذف وضد الروابط، كتبدّلها باللمس.", "للمشرفين فالمجموعة: كتب .groupsettings واختار من اللوحة.", ".groupsettings"],
    groupstatus: ["حالة المجموعة", "كينشر حالة أصلية داخل المجموعة كتظهر في أيقونة الحالة ديالها.", "كتب .groupstatus + النص، ولا رد على صورة ولا فيديو بيه، خاص بالأدمنية.", ".groupstatus مرحبا بالجميع"],
    hangup: ["إنهاء المكالمة", "كيوقف المكالمة اللي خدامة دابا من البوت.", "للمالك فقط: كتب .hangup ملي تكون مكالمة خدامة.", ".hangup"],
    hd: ["تحسين جودة الصورة", "كيحسّن جودة الصورة وكيردّها أوضح.", "رد على صورة بـ .hd، ولا صيفط الصورة مع .hd في الوصف.", ".hd"],
    hdnative: ["صورة HD أصلية", "كيعاود يصيفط الصورة بجودة HD الأصلية ديال واتساب مع شارة HD.", "رد على أي صورة بـ .hdnative.", ".hdnative"],
    hdr: ["تحسين جودة الصورة", "كيحسّن جودة الصورة وكيردّها أوضح، بحال .hd.", "رد على صورة بـ .hdr، ولا صيفط الصورة مع .hdr في الوصف.", ".hdr"],
    health: ["صحة البوت", "كيعطيك تقرير على حالة البوت: مدة التشغيل، الرام، القرص، الأخطاء، والنفق.", "كتب .health بلا حتى شي حاجة معاه، خاص بالمالك فقط.", ".health"],
    hidetag: ["منشن خفي", "كيصيفط رسالتك مع منشن خفي لكل أعضاء المجموعة.", "كتب .hidetag + النص داخل المجموعة، خاص بالأدمنية.", ".hidetag مرحبا بالجميع"],
    hidetagfakepoll: ["استطلاع وهمي", "كيصيفط نتيجة استطلاع وهمية بأرقام كبيرة مع منشن خفي لكل الأعضاء.", "كتب .hidetagfakepoll داخل المجموعة، خاص بالأدمنية.", ".hidetagfakepoll"],
    highlights: ["أفضل اللحظات", "كيحلّل الفيديو وكيقطّع منو أفضل اللحظات وكيصيفطهم مقاطع قصيرة.", "رد على فيديو (أقل من 10 دقائق) بـ .highlights.", ".highlights"],
    horde: ["توليد صورة Horde", "كيولّد صورة من وصف كتكتبه بالذكاء الاصطناعي.", "كتب .horde + وصف الصورة.", ".horde a cat playing guitar"],
    hum2music: ["من الدندنة للموسيقى", "كيحوّل دندنتك في رسالة صوتية لقطعة موسيقية كاملة.", "سجّل فويس كتدندن فيه (أقل من 30 ثانية) ورد عليه بـ .hum2music، وتقدر تزيد الأسلوب.", ".hum2music calm piano"],
    ig: ["تحميل إنستغرام", "كيحمّل المنشور ولا الريل من رابط إنستغرام.", "كتب .ig + رابط المنشور ولا الريل.", ".ig https://www.instagram.com/reel/xxxxxxx/"],
    "ig-post": ["تحميل منشور إنستغرام", "كيحمّل الصور والفيديوهات من منشور إنستغرام.", "كتب .ig-post + رابط المنشور.", ".ig-post https://www.instagram.com/p/xxxxxxx/"],
    "ig-profile": ["بروفايل إنستغرام", "كيعطيك معلومات حساب إنستغرام: الصورة، المتابعين، المنشورات، ونسبة التفاعل.", "كتب .ig-profile + اسم المستخدم.", ".ig-profile noureddine_ouafy"],
    igdl: ["محمّل إنستغرام", "كيحمّل الصور والفيديوهات من منشور ولا ريل إنستغرام.", "كتب .igdl + رابط المنشور ولا الريل.", ".igdl https://www.instagram.com/reel/xxxxxxx/"],
    igsearch: ["بحث ريلز إنستغرام", "كيقلّب على ريلز إنستغرام بالكلمات اللي كتكتب وكيعطيك حتى 10 نتائج.", "كتب .igsearch + كلمات البحث.", ".igsearch funny cats"],
    igstory: ["تحميل ستوري إنستغرام", "كيحمّل الستوري من رابط إنستغرام.", "كتب .igstory + رابط الستوري.", ".igstory https://www.instagram.com/stories/xxxxxxx/"],
    img2prompt: ["من صورة لبرومبت", "كيولّد برومبت وصف مفصّل من صورة باش تعاود تولّد بحالها.", "رد على صورة بـ .img2prompt، ولا صيفطها معاه في الوصف.", ".img2prompt"],
    imgedit: ["تعديل صورة بالذكاء", "كيعدّل الصورة بالذكاء الاصطناعي حسب وصفك، بحال تحويلها لأنمي.", "رد على صورة بـ .imgedit + الوصف (ميزة بريميوم).", ".imgedit make it anime style"],
    imgpoll: ["استطلاع بالصور", "كيدير استطلاع واتساب أصلي بالصور، والأعضاء كيصوّتو بالضغط على الصورة.", "كتب .imgpoll + السؤال، صيفط 2 حتى 4 صور، ومن بعد .imgpoll go.", ".imgpoll شنو عجبكم؟"],
    imgupload: ["رفع صورة", "كيرفع الصورة وكيعطيك رابط مباشر ليها.", "رد على صورة بـ .imgupload، ولا صيفطها معاه في الوصف.", ".imgupload"],
    impersonationguard: ["حارس الانتحال", "كينبّه المالك إذا شي عضو كينتحل اسم سيلانا ولا المالك ولا القناة، بلا عقاب تلقائي.", "كتب .impersonationguard on ولا off، خاص بالمالك فقط.", ".impersonationguard on"],
    inactive: ["الأعضاء الخاملين", "كيعطيك قائمة الأعضاء اللي ما كانوش نشيطين في المجموعة في الأيام الأخيرة.", "كتب .inactive + عدد الأيام (الافتراضي 14)، خاص بالأدمنية.", ".inactive 30"],
    inappbrowser: ["متصفح داخلي", "كيدير بطاقة رابط كتفتح داخل واتساب بدل المتصفح الخارجي.", "كتب .inappbrowser + الرابط، وتقدر تزيد العنوان بعد |.", ".inappbrowser https://example.com | العنوان"],
    instagram: ["تحميل إنستغرام", "كيحمّل الوسائط من رابط إنستغرام: منشور، ريل، ستوري ولا بروفايل.", "كتب .instagram + الرابط.", ".instagram https://www.instagram.com/reel/xxxxxxx/"],
    isolate: ["عزل الصوت", "كيفرّق الصوت البشري على الخلفية في التسجيل وكيصيفط كل واحد بوحدو.", "رد على فويس ولا ملف صوتي بـ .isolate.", ".isolate"],
    join: ["انضمام البوت لمجموعة", "كيدخّل البوت لمجموعة واتساب من رابط الدعوة.", "كتب .join + رابط الدعوة، خاص بالمالك فقط.", ".join https://chat.whatsapp.com/XXXX"],
    joinchannel: ["انضمام البوت لقناة", "كيدخّل البوت لقناة واتساب من رابطها.", "كتب .joinchannel + رابط القناة، خاص بالمالك فقط.", ".joinchannel https://whatsapp.com/channel/XXXX"],
    joinform: ["استمارة الانضمام", "كيدير استمارة أسئلة للأعضاء الجداد قبل ما يتقبلو في المجموعة.", "كتب .joinform on للتشغيل داخل المجموعة، خاص بالأدمنية والبوت يكون أدمن.", ".joinform on"],
    khati: ["خط اليد", "كيكتب النص بخط اليد على صفحة دفتر مسطّرة وكيصيفطها صورة.", "كتب .khati + النص، ولا رد على رسالة نصية بيه.", ".khati السلام عليكم"],
    kick: ["طرد عضو", "كيطرد عضو من المجموعة.", "رد على رسالة العضو بـ .kick ولا طاكيه، خاص بالمالك والبوت يكون أدمن.", ".kick @user"],
    kive: ["توليد صورة Kive", "كيولّد صورة من وصف كتكتبه بالذكاء الاصطناعي.", "كتب .kive + وصف الصورة.", ".kive a cat wearing sunglasses"],
    kora: ["لعبة ضربات الجزاء", "لعبة كرة قدم تفاعلية: كتضرب الكرة في الاتجاه اللي اخترتي وكتجمع النقاط.", "كتب .kora والعب بالضغط على الأسهم.", ".kora"],
    landsat: ["اسمك من الفضاء", "كيكتب اسمك بصور حقيقية من قمر NASA Landsat، كل حرف صورة جوية لمكان في الأرض.", "كتب .landsat + الاسم بحروف إنجليزية فقط.", ".landsat Silana"],
    lang: ["لغة القائمة", "كيبدّل لغة القائمة ديالك بين العربية والفرنسية والإنجليزية.", "كتب .lang ar ولا fr ولا en.", ".lang ar"],
    lastseen: ["آخر ظهور", "كيتحكم في حضور البوت: متصل، مخفي، كيكتب ولا كيسجل صوت.", "للمالك فقط: كتب .lastseen + online ولا hidden ولا show ولا typing ولا recording ولا status.", ".lastseen hidden"],
    leaderboard: ["ترتيب النجوم", "كيوريك ترتيب أول 10 مستخدمين عندهم أكثر النقاط في سيلانا.", "كتب غير .leaderboard بلا حتى شي إضافة.", ".leaderboard"],
    list: ["تعريف سيلانا", "كيصيفط بطاقة تعريفية بالبوت مع صورة وصوت وزر القائمة.", "كتب .list بلا حتى شي إضافة.", ".list"],
    listcmd: ["أوامر الملصقات", "كيعرض قائمة أوامر الملصقات المحفوظة والنص المرتبط بكل وحدة.", "كتب .listcmd بلا حتى حاجة من بعدو.", ".listcmd"],
    listpremium: ["لائحة البريميوم", "كيعرض المستخدمين البريميوم والمدة المتبقية لكل واحد.", "للمالك فقط: كتب .listpremium بلا حتى شي إضافة.", ".listpremium"],
    live: ["رسالة حية", "كيصيفط رسالة AIRich كتبدل المحتوى ديالها في نفس الفقاعة حتى تكمل.", "كتب .live بلا حتى شي إضافة.", ".live"],
    livephoto: ["صورة حية", "كيحوّل فيديو قصير لصورة حية كتحرك بالصوت ملي تضغط عليها.", "رد على فيديو ما يفوتش 10 ثواني بـ .livephoto.", ".livephoto"],
    lockcmd: ["قفل أمر ملصق", "كيقفل أمر ملصق باش ما يقدر حتى واحد يبدّلو ولا يمسحو.", "رد على الملصق بـ .lockcmd.", ".lockcmd"],
    lottie: ["ملصق لوطي", "كيصيفط ملصق متحرك Lottie أصلي خفيف وسلس.", "كتب .lottie + star ولا heart ولا bolt.", ".lottie heart"],
    lyric: ["كلمات الأغنية", "كيقلب على كلمات أي أغنية وكيصيفطها ليك.", "كتب .lyric + اسم الأغنية.", ".lyric Faded"],
    lyricsmotion: ["كلمات متحركة", "كيصنع فيديو كلمات الأغنية كتكتب راسها متزامنة مع المقطع الصوتي.", "كتب .lyricsmotion + اسم الأغنية، وتقدر تزيد وقت البداية والنهاية.", ".lyricsmotion Faded 0:30-1:00"],
    manga: ["تحميل المانغا", "كيقلب على المانغا في MangaDex وكتحمل الفصول PDF من القائمة.", "كتب .manga + اسم المانغا، ولا رابط السلسلة + أرقام الفصول.", ".manga One Piece"],
    mangalist: ["فصول المانغا", "كيعرض لائحة فصول سلسلة مانغا من الرابط ديالها.", "كتب .mangalist + رابط السلسلة، وتقدر تزيد رمز اللغة.", ".mangalist https://mangadex.org/title/xxxx en"],
    mediafire: ["ميديافاير", "كيجيب معلومات الملف من MediaFire وكيحاول يحملو ولا يعطيك رابط التحميل.", "كتب .mediafire + رابط MediaFire.", ".mediafire https://www.mediafire.com/file/xxxx/file"],
    "mediafire-dl": ["تحميل ميديافاير", "كيحمل ليك الملف من رابط MediaFire وكيصيفطو ليك.", "كتب .mediafire-dl + رابط MediaFire.", ".mediafire-dl https://www.mediafire.com/file/xxxx/file"],
    mediafiredl: ["تحميل ميديافاير", "كيحمل الملف من رابط MediaFire حتى 100MB وكيصيفطو ليك.", "كتب .mediafiredl + رابط MediaFire.", ".mediafiredl https://www.mediafire.com/file/xxxx/file"],
    memegen: ["صنع الميمز", "كيصنع ميم من قالب معروف ولا من رابط صورة بالنص اللي بغيتي.", "كتب .memegen + القالب + النص الفوقاني | النص التحتاني، و .memegen templates باش تشوف القوالب.", ".memegen drake كنقرا | كنصنع الميمز"],
    memory: ["لعبة الذاكرة", "لعبة بطاقات الذاكرة: قلب البطاقات ولقى الأزواج المتشابهة.", "كتب .memory والعب مباشرة في الرسالة.", ".memory"],
    menubtn: ["القائمة", "كيفتح قائمة سيلانا التفاعلية بالأزرار والتصنيفات وشرح الأوامر.", "كتب .menubtn، ولا زيد كلمة باش تقلب على أمر.", ".menubtn"],
    metabots: ["بوتات ميتا", "كيعرض لائحة بوتات ميتا الرسمية والبروفايل العمومي ديال كل واحد.", "كتب .metabots، ولا زيد رقم البوت باش تشوف البروفايل ديالو.", ".metabots 1"],
    metalabel: ["علامة ميتا", "كيصيفط النص بعلامة خدمة ميتا الآمنة تحت الرسالة.", "كتب .metalabel + النص، ولا رد بيها على رسالة نصية.", ".metalabel مرحبا بالجميع"],
    mp3: ["استخراج الصوت", "كيستخرج الصوت MP3 من فيديو ولا ملف صوتي.", "رد على فيديو ولا صوت بـ .mp3.", ".mp3"],
    "msg-to-channel": ["رسالة للقناة", "كيصيفط رسالتك لقناة الواتساب المحددة في البوت.", "للمالك فقط: كتب .msg-to-channel + نص الرسالة.", ".msg-to-channel مرحبا بالمتابعين"],
    muse: ["سؤال Muse", "كيحوّل سؤالك لـ Muse وكيجيبك بالجواب في نفس المحادثة.", "للمالك فقط: كتب .muse + سؤالك.", ".muse شنو حالة البوت؟"],
    mute_user: ["كتم عضو", "كيكتم عضو في المجموعة مدة محددة وكيمسح رسائلو حتى تسالي.", "للمشرفين في المجموعة: رد على رسالة العضو ولا منشنيه وكتب .mute_user + المدة بحال 10m ولا 1h.", ".mute_user 10m"],
    mytrailer: ["تريلر حياتي", "كيحول حياتك لتريلر فيلم ملحمي بصوت راوي من بعد 3 أسئلة.", "كتب .mytrailer وجاوب على الأسئلة، و .mytrailer stop باش توقف.", ".mytrailer"],
    nano: ["نانو بانانا", "كيولد صورة من نص ولا كيعدل صورة بالذكاء الاصطناعي.", "كتب .nano + وصف الصورة، ولا رد على صورة بـ .nano + التعديل اللي بغيتي.", ".nano قط لابس نظارات"],
    nano2: ["نانو بانانا 2", "كيولد ويعدل الصور بنموذج Nano Banana 2 عبر Google Flow.", "للمالك فقط: كتب .nano2 + وصف الصورة، ولا رد على صورة بـ .nano2 + التعديل.", ".nano2 قط في جامع الفنا"],
    nano3: ["نانو بانانا 3", "كيولد ويعدل الصور بنموذج Nano Banana 3 بجودة 2K وجوج نتائج.", "للمالك فقط: كتب .nano3 + وصف الصورة، ولا رد على صورة بـ .nano3 + التعديل.", ".nano3 قط في جامع الفنا"],
    nanobanana: ["تعديل الصور", "كيعدل أي صورة بالذكاء الاصطناعي غير بوصف التغيير اللي بغيتي.", "صيفط صورة مع .nanobanana + التعديل في الوصف، ولا رد على صورة بيها.", ".nanobanana زيد قوس قزح في السما"],
    nanopro: ["دمج الصور", "كيجمع حتى 4 صور ويدمجهم في صورة وحدة بالذكاء الاصطناعي.", "صيفط ولا رد على الصور وحدة بوحدة بـ .nanopro، ومن بعد كتب .nanopro done + الوصف.", ".nanopro done دمجهم في مشهد واحد"],
    nativemenu: ["القائمة الأصلية", "كيفتح قائمة أصلية تفاعلية بأهم ميزات سيلانا الجديدة والأساسية.", "كتب .nativemenu واختار من القائمة.", ".nativemenu"],
    nativesched: ["جدولة أصلية", "كيصيفط رسالة مجدولة بالشكل الأصلي ديال واتساب (التوصيل في الوقت مازال قيد التجربة).", "للمالك فقط: كتب .nativesched + عدد الدقائق + نص الرسالة.", ".nativesched 10 مرحبا، هادي رسالة مجدولة"],
    news: ["نشرة الأخبار", "كيصنع نشرة أخبار مغربية بالفيديو بصوت مذيع من آخر العناوين.", "كتب .news بلا حتى شي إضافة.", ".news"],
    newspaper: ["الجرائد", "كيجيب ليك غلاف آخر عدد من الجرائد والمجلات المتوفرة.", "كتب .newspaper واختار من القائمة، ولا زيد aujourdhui ولا challenge ولا emarat.", ".newspaper aujourdhui"],
    newstypo: ["جريدة متحركة", "كيحوّل النص لفيديو جريدة متحركة بالموسيقى مدتو 21 ثانية.", "كتب .newstypo + النص (حتى 220 حرف).", ".newstypo سيلانا وصلات بأخبار جديدة"],
    ninja: ["لعبة النينجا", "لعبة تقطيع الفواكه: قطع الفاكهة وتجنب القنابل.", "كتب .ninja والعب مباشرة في الرسالة.", ".ninja"],
    notoemoji: ["إيموجي متحرك", "كيصيفط الإيموجي كملصق متحرك من مجموعة Noto.", "كتب .notoemoji + الإيموجي.", ".notoemoji 😅"],
    oldvoice: ["صوت العجوز", "كيحوّل النص لفويس بصوت رجل عجوز.", "كتب .oldvoice + النص، ولا رد بيها على رسالة نصية.", ".oldvoice مرحبا أوليدي، كنهضر معاك من المستقبل"],
    opengc: ["فتح المجموعة", "كيفتح المجموعة باش كل الأعضاء يقدرو يصيفطو الرسائل.", "كتب .opengc داخل المجموعة، خاص بالمالك والبوت يكون أدمن.", ".opengc"],
    owner: ["المالك", "كيصيفط بطاقة التواصل ديال مالك البوت.", "كتب .owner بلا حتى شي إضافة.", ".owner"],
    pastebindl: ["تحميل Pastebin", "كيجيب محتوى Pastebin مع العنوان والروابط وكيصيفطو ملف.", "كتب .pastebindl + رابط Pastebin.", ".pastebindl https://pastebin.com/0M5rH5w5"],
    payrequest: ["طلب دفع", "كيصيفط بطاقة طلب دفع أصلية تجريبية (واتساب باي ما خدامش في المغرب).", "للمالك فقط وفي الخاص: كتب .payrequest + المبلغ + العملة MAD ولا USD ولا EUR.", ".payrequest 1 MAD"],
    pdf: ["دمج PDF", "كيجمع ملفات PDF والصور اللي صيفطتي ويدمجهم في PDF واحد.", "كتب .pdf باش تبدا، صيفط الملفات، ومن بعد كتب .pdf go للدمج ولا .pdf cancel للإلغاء.", ".pdf"],
    pdf2jpg: ["PDF لصور", "كيحوّل كل صفحة في PDF لصورة JPG وكيجمعهم في ملف ZIP.", "رد على ملف PDF بـ .pdf2jpg.", ".pdf2jpg"],
    photoedit: ["تعديل صورة", "كيعدل الصورة بالذكاء الاصطناعي حسب الوصف اللي عطيتيه.", "رد على صورة بـ .photoedit + التعديل، ولا صيفط الصورة مع الأمر في الوصف.", ".photoedit بدّل الخلفية لشاطئ"],
    pin: ["تحميل بنترست", "كيحمّل الصورة ولا الفيديو من رابط منشور Pinterest ويصيفطو ليك هنا.", "كتب .pin + رابط المنشور.", ".pin https://pin.it/xxxx"],
    pindl: ["تحميل بنترست", "كيحمّل الصورة ولا الفيديو من رابط Pinterest ويصيفطو ليك مباشرة.", "كتب .pindl + رابط Pinterest صحيح.", ".pindl https://pin.it/xxxxxxx"],
    pinforever: ["التثبيت الدائم", "كيتبّت رسالة وكيبقى يجدد التثبيت قبل ما يسالي باش تبقى دايماً مثبتة.", "رد على الرسالة بـ .pinforever، ولا كتب .pinforever + نص باش يتصيفط ويتثبت، و.unpinforever للرد على المثبتة باش تحيد.", ".pinforever"],
    ping: ["سرعة البوت", "كيعطيك معلومات السيرفر وسرعة البوت ومدة التشغيل والذاكرة والمعالج.", "كتب غير .ping بلا حتى شي إضافة.", ".ping"],
    pint: ["بحث بنترست", "كيقلب في Pinterest على كلمة وكيصيفط ليك أول صورة لقاها.", "كتب .pint + الكلمة اللي باغي تقلب عليها.", ".pint furina"],
    pinterest: ["بحث بنترست", "كيقلب في Pinterest وكيصيفط حتى 5 صور مع رابط كل منشور وصاحبو.", "كتب .pinterest + كلمة البحث.", ".pinterest anime wallpaper"],
    pixiv: ["بحث Pixiv", "كيقلب في Pixiv على كلمة وكيصيفط ليك صورة من النتائج.", "كتب .pixiv + كلمة البحث.", ".pixiv naruto"],
    playch: ["أغنية في القناة", "كيقلب على أغنية وينشرها كرسالة صوتية في قناة واتساب، خاص بالأونر فقط وبحد 15 دقيقة.", "كتب .playch + اسم الأغنية، وزيد فاصلة ورابط القناة إلا بغيتي قناة معينة.", ".playch يا أمي"],
    podcastep: ["بطاقة بودكاست", "كيحوّل أغنية ولا فويس ولا فيديو لبطاقة بودكاست أصلية ديال واتساب.", "رد على الصوت ولا الفيديو بـ .podcastep، وتقدر تزيد عنوان من بعدها.", ".podcastep Ya Ummi"],
    points: ["نقاطي", "كيوريك نقاطك ومستواك وشحال بقى ليك للمستوى الجاي وأكثر الأوامر اللي كتستعمل.", "كتب غير .points بلا حتى شي إضافة.", ".points"],
    polaroid: ["صورة بولارويد", "كيحوّل صورتك لصورة بإطار بولارويد، ولا لطابع بريدي إلا كتبتي stamp.", "رد على صورة بـ .polaroid، وتقدر تزيد نص اختياري ولا stamp.", ".polaroid Summer 2026"],
    pollresult: ["نتيجة التصويت", "كيصيفط بطاقة أصلية بنتيجة آخر كويز ديال البوت في هاد المحادثة، ولا نتيجة بأرقام من عندك.", "كتب .pollresult بوحدها، ولا .pollresult + السؤال | اختيار=عدد | اختيار=عدد.", ".pollresult Which is better? | Tea=12 | Coffee=5"],
    premiumcard: ["بطاقة بريميوم", "كيصيفط بطاقة بريميوم كتعرض مميزات سيلانا، ولا بطاقة بعنوان ونص من عندك.", "كتب .premiumcard بوحدها، ولا .premiumcard + العنوان | النص.", ".premiumcard مرحبا | هادي بطاقتي"],
    privacyblur: ["تمويه الخصوصية", "كيضبّب الوجوه ولوحات السيارات والشاشات والنصوص الشخصية في الصورة قبل ما تشاركها.", "رد على صورة بـ .privacyblur.", ".privacyblur"],
    product: ["بطاقة منتج", "كيصيفط بطاقة منتج أصلية ديال واتساب لمتجر سيلانا، غير تجريبية بلا دفع حقيقي.", "كتب غير .product بلا حتى شي إضافة.", ".product"],
    promote: ["ترقية لأدمن", "كيعطي صلاحيات الأدمن لعضو في المجموعة.", "رد على رسالة العضو بـ .promote ولا طاكيه، خاص بالمالك والبوت يكون أدمن.", ".promote @user"],
    qrcode: ["رمز QR", "كيحوّل أي نص ولا رابط لصورة رمز QR تقدر تمسحها بالهاتف.", "كتب .qrcode + النص ولا الرابط.", ".qrcode https://example.com"],
    quiet: ["ساعات الهدوء", "كيخلي المجموعة للإعلانات فقط في أوقات محددة، غير الأدمنة اللي يقدرو ينشرو فيها.", "في مجموعة وخاصك تكون أدمن والبوت أدمن: .quiet on 23:00 07:00 للتشغيل و.quiet off للإيقاف.", ".quiet on 23:00 07:00"],
    quiz: ["كويز", "كيصيفط سؤال باختيارات على شكل تصويت فيه جواب صحيح واحد، وكيعلن على اللي جاوب.", "كتب .quiz لسؤال عشوائي، ولا .quiz code لأسئلة رخصة السياقة، ولا سؤالك بـ .quiz السؤال؟ | الصحيح | غلط | غلط.", ".quiz Capital of France? | Paris | London | Rome"],
    quotechannel: ["اقتباس القناة", "كينشر نص في القناة مقتبس من آخر منشور فيها.", "للمالك فقط: كتب .quotechannel + النص.", ".quotechannel شكرا لكم"],
    quoted: ["الرسالة المقتبسة", "كيجيب ليك الرسالة الأصلية اللي كانت مقتبسة داخل الرسالة اللي رديتي عليها.", "رد على رسالة فيها اقتباس بـ .quoted.", ".quoted"],
    quran: ["آية قرآنية", "كيصيفط ليك آية من القرآن مع تلاوتها بصوت عبد الرحمن السديس.", "كتب .quran لآية عشوائية، ولا .quran + رقم السورة:رقم الآية، ولا اسم السورة.", ".quran 2:255"],
    quranmp3: ["تلاوة سورة", "كيصيفط ليك تلاوة صوتية لسورة كاملة من القرآن.", "كتب .quranmp3 + اسم السورة ولا رقمها.", ".quranmp3 الكهف"],
    qwenedit: ["تعديل Qwen", "كيعدّل صورتك بالذكاء الاصطناعي Qwen حسب النموذج والوصف اللي عطيتيه.", "رد على صورة بـ .qwenedit + النموذج|الوصف، والنماذج هي add وremove وremove2 وzoom وoutfit وlayout.", ".qwenedit add|Add sunglasses"],
    rainradar: ["رادار المطر", "كيصيفط خريطة رادار متحركة للمطر في آخر ساعة مع توقع وقت وصولو لمدينتك.", "كتب .rainradar + اسم المدينة بالإنجليزية ولا الفرنسية.", ".rainradar Casablanca"],
    reachout: ["حد التواصل", "كيوري الأونر حالة حد الرسائل للمحادثات الجديدة واش كاين شي قفل تواصل على رقم البوت.", "خاص بالأونر فقط: كتب غير .reachout بلا حتى شي إضافة.", ".reachout"],
    reaction: ["تفاعل برابط", "كيزيد تفاعل بإيموجي على رسالة واتساب من الرابط ديالها.", "كتب .reaction + رابط الرسالة + الإيموجي.", ".reaction https://whatsapp.com/channel/xxxxx/1234 ❤️"],
    reactions: ["تفاعلات ملصقات", "كيعلّق ملصقات كتفاعلات على الرسالة اللي رديتي عليها، حتى 20 ملصق.", "رد على رسالة بـ .reactions، ولا .reactions 10 للعدد، ولا .reactions + إيموجي، ولا .reactions emoji لتفاعلات إيموجي.", ".reactions 10"],
    reactmode: ["وضع تفاعل القناة", "كيبدل وضع تفاعلات قناة واتساب: كل الإيموجي، الأساسي فقط، ولا مسدودة.", "خاص بالأونر فقط والبوت خاصو يكون أدمن في القناة: .reactmode all ولا basic ولا none ولا status، وتقدر تزيد رابط القناة.", ".reactmode all"],
    reeldl: ["تحميل ريلز", "كيحمّل فيديو ريلز إنستغرام من الرابط ويصيفطو ليك هنا، خاص الريلز يكون عام.", "كتب .reeldl + رابط الريلز.", ".reeldl https://www.instagram.com/reel/xxxxx/"],
    register: ["التسجيل", "كيسجلك في قاعدة بيانات البوت باسمك وعمرك وكيعطيك بطاقة تسجيل.", "كتب .register + الاسم.العمر، والعمر خاصو يكون بين 12 و50.", ".register John.17"],
    remindbtn: ["أزرار التذكير", "كيصيفط بطاقة بأزرار أصلية: تذكير لغداً مع 18:00، إلغاء التذكير، إرسال الموقع والعنوان.", "كتب .remindbtn وتقدر تزيد عنوان التذكير من بعدها.", ".remindbtn اجتماع غدا"],
    remini: ["تحسين الصورة", "كيحسّن جودة الصورة وكيردها HD أوضح من الأصلية.", "رد على صورة بـ .remini، ولا صيفط الصورة مع .remini في الوصف.", ".remini"],
    removal: ["حذف الخلفية", "كيحيد خلفية الصورة وكيخلي غير العنصر الرئيسي فيها.", "رد على صورة بـ .removal، ولا صيفطها مع الأمر في الوصف.", ".removal"],
    remusic: ["توليد الموسيقى", "كيولّد ليك أغنية ولا مقطع موسيقي بالذكاء الاصطناعي من وصف كتبتيه.", "كتب .remusic + وصف الأغنية، وتقدر تزيد | والأنماط الموسيقية مفصولة بفواصل.", ".remusic quiet night in the city|Jazz, Chill, Lo-fi"],
    repixel: ["تكبير الصورة", "كيكبّر الصورة 4 مرات بالذكاء الاصطناعي مع تحسين الجودة.", "رد على صورة بـ .repixel، ولا .repixel art للرسومات والأنمي.", ".repixel art"],
    requestnumber: ["طلب الرقم", "كيصيفط بطاقة أصلية كتطلب من الطرف الآخر يشارك رقم هاتفو، والمشاركة اختيارية دايماً.", "خاص بالأونر فقط وفي المحادثات الخاصة: كتب غير .requestnumber بلا حتى شي إضافة.", ".requestnumber"],
    resizeimg: ["تغيير حجم الصورة", "كيبدل مقاس الصورة للمقاس اللي بغيتي بالبكسل ولا بالنسبة المئوية.", "رد على صورة ولا صيفطها مع .resizeimg + العرض والطول، ولا العرض بوحدو، ولا نسبة بحال 50%.", ".resizeimg 800 600"],
    restart: ["إعادة التشغيل", "كيعاود تشغيل البوت من جديد.", "خاص بالأونر فقط: كتب غير .restart بلا حتى شي إضافة.", ".restart"],
    restore: ["ترميم صورة قديمة", "كيصلح الصورة القديمة: كيحيد الخدوش والبقع والاصفرار وكيردها ملونة.", "رد على صورة قديمة بـ .restore، ولا صيفطها مع الأمر في الوصف.", ".restore"],
    revoke: ["تجديد رابط المجموعة", "كيبدل رابط دعوة المجموعة برابط جديد وكيبطل الرابط القديم.", "في مجموعة وخاصك تكون أدمن والبوت أدمن: كتب غير .revoke بلا حتى شي إضافة.", ".revoke"],
    richdesc: ["وصف المجموعة", "كيبدل وصف المجموعة بتنسيق غني فيه عناوين ونقاط، ولا كيطبق قالب جاهز.", "الأونر ولا أدمن المجموعة والبوت خاصو يكون أدمن: .richdesc set + النص، ولا .richdesc use + اسم القالب (silana ولا rules ولا welcome)، ولا .richdesc clear للمسح.", ".richdesc use silana"],
    rps: ["حجر ورقة مقص", "لعبة حجر ورقة مقص ضد الروبوت مع حساب النقاط.", "كتب .rps واختار حركتك من الأزرار.", ".rps"],
    rules: ["قوانين المجموعة", "كيوري قوانين المجموعة المحفوظة، والأدمن يقدر يحفظها ولا يمسحها.", "في مجموعة: .rules لعرض القوانين، والأدمن كيكتب .rules set + النص للحفظ ولا .rules clear للمسح.", ".rules set ممنوع السب والروابط"],
    savetik: ["تحميل تيك توك", "كيحمّل فيديو تيك توك بجودة HD إلا توفرات مع الصوت، ولا الصور والصوت إلا كان منشور صور.", "كتب .savetik + رابط فيديو تيك توك.", ".savetik https://www.tiktok.com/@beyar12/video/7493171373204835591"],
    savezip: ["حفظ موقع ZIP", "كيحمّل موقع إلكتروني كامل وكيصيفطو ليك في ملف ZIP.", "كتب .savezip + رابط الموقع.", ".savezip https://example.com"],
    scamguard: ["حارس النصب", "كيحذّر تلقائياً من الرسائل اللي فيها علامات نصب بحال جوائز وهمية ولا طلب أكواد، بلا حذف ولا طرد.", "كتب .scamguard لمعرفة الحالة، والأونر ولا أدمن المجموعة يقدر يكتب .scamguard on ولا off.", ".scamguard on"],
    scene: ["توليد فيديو", "كيولّد فيديو قصير بالذكاء الاصطناعي من وصف مشهد كتبتيه، من 2 حتى 5 ثواني.", "كتب .scene + وصف المشهد، وتقدر تزيد المدة في الأخير من 2 حتى 5.", ".scene a cat in the rain 4"],
    schedcall: ["مكالمة مجدولة", "كيصيفط بطاقة مكالمة مجدولة أصلية ديال واتساب مع تذكير للمشاركين قبل الوقت.", "كتب .schedcall + الدقائق + العنوان، ولا .schedcall video + الوقت + العنوان، ولا .schedcall cancel للإلغاء.", ".schedcall 60 team meeting"],
    screenshot: ["لقطة موقع", "كياخد لقطة شاشة لأي موقع من الرابط ديالو وكيصيفطها ليك صورة.", "كتب .screenshot + رابط الموقع.", ".screenshot https://example.com"],
    screenshotweb: ["لقطة صفحة كاملة", "كياخد لقطة للصفحة كاملة ديال موقع عام بوضع مظلم وبلا بانرات الكوكيز.", "كتب .screenshotweb + رابط الموقع.", ".screenshotweb https://google.com"],
    sdxl: ["توليد صورة SDXL", "كيولّد ليك صورة بالذكاء الاصطناعي SDXL من وصف كتبتيه.", "كتب .sdxl + وصف الصورة اللي باغي.", ".sdxl a majestic lion in a flower field"],
    searchgroups: ["البحث عن المجموعات", "كيقلّب ليك على مجموعات واتساب بكلمات مفتاحية وكيعطيك الاسم والوصف ورابط الدعوة.", "كتب .searchgroups + كلمة ولا كلمات مفصولة بفواصل.", ".searchgroups anime, games"],
    secretmsg: ["رسالة سرية", "كيصيفط رسالة لخاص المالك كتوصل غير للهاتف الرئيسي وما كتبانش في الأجهزة المرتبطة.", "خاص بالمالك فقط: كتب .secretmsg + النص.", ".secretmsg سلام"],
    secretphoto: ["رسالة مخفية بصورة", "كيخفي رسالة سرية داخل ملف صورة، وكيقدر يخرّجها من بعد من نفس الملف.", "صيفط صورة مع .secretphoto + الرسالة، ولا رد على الصورة (كملف) بـ .secretphoto باش تخرّج الرسالة.", ".secretphoto هذا سر"],
    secretpoll: ["استطلاع سري", "كيصايب استطلاع تصويت كيخفي أسماء المصوّتين، وكيسالي بعد 24 ساعة إلا حددتي مدة أخرى.", "كتب .secretpoll + السؤال | اختيار1 | اختيار2، وتقدر تزيد مدة بحال 2h في الأول.", ".secretpoll شنو أحسن؟ | الأول | الثاني"],
    seerah: ["السيرة النبوية", "كيصيفط ليك حلقات صوتية من سيرة النبي ﷺ، وبلا رقم كيعطيك لائحة الحلقات.", "كتب .seerah بوحدها للائحة، ولا .seerah + رقم الحلقة.", ".seerah 5"],
    "send-to-channel": ["إرسال للقناة", "كيصيفط نص لقناة البوت في واتساب مع بطاقة تعريف.", "خاص بالمالك فقط: كتب .send-to-channel + النص.", ".send-to-channel مرحبا بالجميع"],
    setbye: ["رسالة الوداع", "كيبدّل رسالة الوداع اللي كتظهر ملي كيخرج شي عضو من المجموعة.", "كتب .setbye + النص، وتقدر تستعمل @user و @subject و @desc، خاص بالمالك والأدمنية.", ".setbye Bye @user"],
    setcmd: ["ربط أمر بملصق", "كيربط ملصق بنص، فملي يتصيفط الملصق كيتنفّذ داك النص.", "رد على ملصق بـ .setcmd + النص اللي بغيتي يتنفّذ.", ".setcmd .menu"],
    setdemote: ["رسالة نزع الأدمن", "كيبدّل الرسالة اللي كتظهر ملي كيتحيّد الأدمن من شي عضو.", "كتب .setdemote + النص، وتقدر تستعمل @user و @subject و @desc، خاص بالمالك والأدمنية.", ".setdemote @user"],
    setpromote: ["رسالة الترقية", "كيبدّل الرسالة اللي كتظهر ملي كيترقّى شي عضو لأدمن.", "كتب .setpromote + النص، وتقدر تستعمل @user و @subject و @desc، خاص بالمالك والأدمنية.", ".setpromote مبروك @user"],
    setwelcome: ["رسالة الترحيب", "كيبدّل رسالة الترحيب اللي كتوصل الأعضاء الجداد في المجموعة.", "كتب .setwelcome + النص، وتقدر تستعمل @user و @subject و @desc، خاص بالمالك والأدمنية.", ".setwelcome Hi @user"],
    sfile: ["تحميل من Sfile", "كيقلّب في موقع sfile.co ولا كيحمّل ملف من رابطو وكيصيفطو ليك كملف.", "كتب .sfile + كلمة البحث، ولا .sfile + رابط sfile.co للتحميل.", ".sfile whatsapp"],
    sfp: ["حفظ إضافة", "كيحفظ كود إضافة من رسالة مقتبسة في ملف داخل مجلد plugins بعد ما يتحقق من سلامتو.", "خاص بالمالك فقط: رد على رسالة الكود بـ .sfp + اسم الملف.", ".sfp myplugin"],
    sfx: ["مؤثر صوتي", "كيولّد ليك مؤثر صوتي بالذكاء الاصطناعي من وصف كتكتبو، بحال المطر ولا الرعد.", "كتب .sfx + وصف الصوت، وتقدر تزيد المدة بالثواني (5 حتى 30) في الآخر.", ".sfx مطر ورعد بعيد 15"],
    signlang: ["لغة الإشارة", "كيحوّل جملة قصيرة لفيديو بلغة الإشارة بهيكل متحرك.", "كتب .signlang + الجملة، وتقدر تبدا بـ bsl ولا dgs ولا lsf ولا jos لاختيار لغة الإشارة.", ".signlang مرحبا يا صديقي"],
    signtranslate: ["ترجمة اللافتات", "كيترجم النص اللي في صورة لافتة ولا قائمة ولا ملصق وكيكتب الترجمة فوق الصورة نفسها.", "رد على الصورة بـ .signtranslate (للعربية)، ولا زيد en ولا fr ولا es للغة أخرى.", ".signtranslate"],
    silanaai: ["ذكاء سيلانا التلقائي", "ملي كتشعّلو، البوت كيجاوب بالذكاء الاصطناعي على كل رسالة عادية كتصيفطها، والجواب كيختفي بعد ما تقراه.", "كتب .silanaai on للتشغيل و .silanaai off للإطفاء.", ".silanaai on"],
    silanaradio: ["راديو سيلانا", "كيصايب ليك حلقة راديو صوتية فيها آخر الأخبار، وتقدر تطلب أغنية ولا أخبار ولا نكتة.", "كتب .silanaradio بوحدها، ولا زيد song ولا news ولا joke.", ".silanaradio news"],
    silencecut: ["قص الصمت", "كيحيّد المقاطع الصامتة من فيديو وكيردّو ليك أقصر، مع مدة قبل وبعد.", "رد على فيديو بـ .silencecut.", ".silencecut"],
    simulate: ["محاكاة حدث", "كيحاكي حدث في المجموعة بحال الترحيب ولا المغادرة ولا الترقية.", "للمالك فقط: كتب .simulate + welcome ولا bye ولا promote ولا demote + منشن العضو.", ".simulate welcome @user"],
    skyhop: ["لعبة الطيران", "لعبة صغيرة كتطيّر فيها طائر وخاصك تفادى الأنابيب وتجمع النقاط.", "كتب .skyhop والعب بالضغط باش تطير.", ".skyhop"],
    snake: ["لعبة الثعبان", "لعبة الثعبان المعروفة: كتاكل وتكبر بلا ما تصطدم.", "كتب .snake والعب بأزرار الاتجاهات.", ".snake"],
    sources: ["المصادر الموثقة", "كيصيفط جواب في بطاقة ذكاء مع شريط مصادر موثقة وروابطها.", "كتب .sources + الجواب اللي بغيتي يتصيفط مع المصادر.", ".sources واتساب كيجرّب مزايا جديدة"],
    spacetoonads: ["إعلانات سبيستون", "كيصيفط ليك إعلان ولا فاصل قديم من سبيستون (2000-2003) من الأرشيف.", "كتب .spacetoonads لعشوائي، ولا زيد رقم لواحد معيّن، ولا list للائحة كاملة.", ".spacetoonads"],
    splitstatus: ["تقسيم الحالة", "كيقسم الفيديو لأجزاء قصيرة جاهزة للحالة.", "رد على فيديو بـ .splitstatus، وتقدر تحدد الثواني لكل جزء.", ".splitstatus 60"],
    spoiler: ["رسالة مخفية", "كيصيفط رسالة ولا وسائط مخفية كتفتح غير ملي كيضغط عليها المستقبل.", "كتب .spoiler + النص، ولا رد على صورة/فيديو/صوت/نص بـ .spoiler.", ".spoiler النهاية مفاجأة"],
    ssweb: ["لقطة موقع", "كياخد ليك لقطة شاشة لأي موقع من الرابط ديالو.", "كتب .ssweb + رابط الموقع.", ".ssweb https://www.google.com"],
    ssweb2: ["لقطة موقع كاملة", "كياخد ليك لقطة شاشة كاملة الصفحة لأي موقع من الرابط ديالو.", "كتب .ssweb2 + رابط الموقع.", ".ssweb2 https://www.google.com"],
    sswebv2: ["لقطة موقع 2", "نسخة أخرى كتاخد ليك لقطة شاشة لأي موقع من الرابط ديالو.", "كتب .sswebv2 + رابط الموقع.", ".sswebv2 https://www.google.com"],
    "stalkwa-channels": ["معلومات قناة", "كيجيب ليك معلومات قناة واتساب: الاسم وعدد المشتركين والوصف.", "كتب .stalkwa-channels + رابط القناة.", ".stalkwa-channels https://whatsapp.com/channel/xxxx"],
    standings: ["ترتيب الدوريات", "كيعطيك ترتيب فرق دوري كرة قدم: البطولة المغربية ولا الدوريات الأوروبية الكبيرة ولا دوري الأبطال.", "كتب .standings + اسم الدوري بحال botola ولا premier ولا laliga.", ".standings botola"],
    statusmention: ["حالة مع منشن", "البوت كينشر حالة وكيمنشني فيها المالك باش توصلو إشعار خاص.", "خاص بالمالك فقط: كتب .statusmention + نص الحالة.", ".statusmention وصل بوت سيلانا 🔥"],
    steps: ["خطوات التفكير", "كيعرض رسالة خطوات كتتبدل في بلاصتها بحال ملي كيجاوب Meta AI: كنفكر، كنبحث، كنصايب، ساليت.", "كتب .steps بوحدها ولا .steps + الموضوع.", ".steps الطقس"],
    stickera: ["ملصق بصوت", "كيصايب ملصق فيه صوت مخفي كيتلعب من الملصق نفسو، ولا ملصق متحرك بصوت الفيديو.", "رد على صوت ولا فيديو بـ .stickera، ولا اختار ملصق أولاً ثم رد على الصوت بنفس الأمر.", ".stickera"],
    stickerpack: ["حزمة ملصقات", "كيصايب ليك حزمة ملصقات واتساب أصلية من صورة ولا ملصق.", "رد على صورة ولا ملصق بـ .stickerpack وتقدر تزيد اسم الحزمة.", ".stickerpack حزمتي"],
    stickerpremium: ["ملصق بريميوم", "كيعاود يصيفط ملصق بعلامة بريميوم الأصلية ديال واتساب.", "رد على ملصق بـ .stickerpremium.", ".stickerpremium"],
    stickertranslate: ["ترجمة ملصق", "كيقرا النص اللي في ملصق وكيترجمو وكيردّو ليك ملصق جديد بالترجمة.", "رد على ملصق فيه نص بـ .stickertranslate (للعربية)، ولا زيد en ولا fr ولا es.", ".stickertranslate"],
    subscriberpost: ["منشور للمشتركين", "كينشر منشور في قناة silana users خاص غير بالمشتركين المدفوعين.", "خاص بالمالك فقط: كتب .subscriberpost + النص، ولا رد على صورة/فيديو بيه مع النص.", ".subscriberpost محتوى خاص"],
    suggest: ["أزرار الاقتراحات", "كيصيفط رسالة تحتها أزرار اقتراحات قابلة للضغط بحال Meta AI.", "كتب .suggest بوحدها، ولا .suggest + النص | اقتراح1 | اقتراح2.", ".suggest"],
    suit: ["حجر ورقة مقص", "لعبة حجر ورقة مقص ضد الروبوت مع حساب النقاط.", "كتب .suit واختار حركتك من الأزرار.", ".suit"],
    swgc: ["حالة المجموعة", "كينشر نص ولا صورة ولا فيديو ولا صوت كحالة للمجموعة.", "خاص بالمالك الرئيسي: رد على وسائط ولا كتب .swgc + النص داخل المجموعة، ولا زيد معرف مجموعة أخرى.", ".swgc مرحبا بالجميع"],
    table2excel: ["جدول لإكسل", "كيحوّل صورة جدول (أثمنة، نتائج، توقيت) لملف Excel قابل للتعديل.", "رد على صورة الجدول بـ .table2excel ولا صيفطها مع الأمر في الوصف.", ".table2excel"],
    tag: ["منشن الجميع", "كيعاود يصيفط رسالة مقتبسة وكيمنشني فيها جميع أعضاء المجموعة.", "للمشرفين في المجموعات فقط: رد على رسالة بـ .tag.", ".tag"],
    tasbih: ["المسبحة", "مسبحة رقمية: كل ضغطة كتحسب ذكر، والأذكار كيتبدلو كل 33، مع هدف يومي للمجموعة.", "كتب .tasbih للتسبيح، و .tasbih top للترتيب، و .tasbih goal 500 لهدف المجموعة (للمشرفين).", ".tasbih"],
    tempgmail: ["جيميل مؤقت", "كيصايب ليك عنوان Gmail مؤقت للتسجيلات والتأكيدات.", "كتب .tempgmail بوحدها، ومن بعد شوف الوارد بـ .tgcheck.", ".tempgmail"],
    tempmail: ["بريد مؤقت", "كيعطيك بريد إلكتروني مؤقت مع صندوق وارد داخل واتساب، وكيبرز ليك أكواد التأكيد.", "كتب .tempmail لعنوانك، و .tempmail inbox للوارد، و .tempmail + رقم لقراءة رسالة، و .tempmail new لعنوان جديد.", ".tempmail inbox"],
    textsticker: ["ملصق نصي", "كيحوّل نص لملصقات بستايلات مزخرفة بحال النيون والذهبي وقوس قزح.", "كتب .textsticker + النص، ولا بدا بستايل بحال neon ولا gold، ولا رد على نص بيه.", ".textsticker neon سيلانا"],
    texttovoice: ["نص لصوت", "كيقرا ليك أي نص حرفياً وكيصيفطو كرسالة صوتية.", "كتب .texttovoice + النص، ولا رد على رسالة نصية بيه.", ".texttovoice مرحبا بكم في سيلانا"],
    texttrick: ["نص مزخرف", "كيحوّل نص لخمسة ستايلات مزخرفة بحروف يونيكود خاصة.", "كتب .texttrick + النص.", ".texttrick silana"],
    tgcheck: ["فحص الجيميل المؤقت", "كيقرا ليك رسائل الوارد ديال عنوان Gmail المؤقت ديالك.", "كتب .tgcheck بوحدها لآخر عنوان صايبتيه، ولا .tgcheck + العنوان.", ".tgcheck"],
    tgstickers: ["ملصقات تيليغرام", "كيجيب حزمة ملصقات ولا إيموجي من تيليغرام وكيصيفطها كحزمة ملصقات واتساب أصلية.", "كتب .tgstickers + رابط الحزمة، وزيد رقم الدفعة في الآخر للحزم الكبيرة.", ".tgstickers https://t.me/addstickers/pack_name"],
    themevote: ["تصويت على الثيم", "كيبدا تصويت في المجموعة على ثيم الخلفية، والرابح كيتطبق على الجميع.", "للمشرفين ولا المالك في المجموعات: كتب .themevote، والمالك يقدر يسد التصويت بكري بـ .themevote now.", ".themevote"],
    tibbi: ["الطبيب الذكي", "كيجاوبك ذكاء اصطناعي متخصص في طب المسالك البولية على سؤالك الطبي.", "كتب .tibbi + سؤالك.", ".tibbi شنو أسباب ألم الكلى؟"],
    tictactoe: ["لعبة إكس أو", "كيصيفط ليك لعبة XO تفاعلية كتلعب فيها ضد الروبو.", "كتب .tictactoe وبدا اللعب بالضغط على الخانات.", ".tictactoe"],
    tiktok: ["تحميل تيك توك", "كيحمّل ليك فيديو ولا صور تيك توك، ولا كيقلّب على فيديو بكلمة.", "كتب .tiktok + رابط الفيديو ولا كلمة البحث، ولا رد على رسالة فيها الرابط.", ".tiktok https://vt.tiktok.com/xxxx"],
    tiktok2: ["تحميل تيك توك", "كيحمّل ليك فيديو تيك توك من الرابط ديالو.", "كتب .tiktok2 + رابط الفيديو.", ".tiktok2 https://vt.tiktok.com/xxxx"],
    tiktokdown: ["تحميل تيك توك", "كيحمّل ليك فيديو تيك توك من الرابط ديالو.", "كتب .tiktokdown + رابط الفيديو.", ".tiktokdown https://vt.tiktok.com/xxxx"],
    tiktokstat: ["إحصائيات تيك توك", "كيعطيك إحصائيات حساب تيك توك: المتابعين، اللايكات، المنشورات والأرباح التقديرية.", "كتب .tiktokstat + اسم المستخدم.", ".tiktokstat mrbeast"],
    timedpoll: ["استطلاع مؤقت", "كيصايب استطلاع تصويت بمدة محددة كيسالي ملي تسالي، والأسماء باينة إلا زدتي secret.", "كتب .timedpoll + المدة (بحال 30m ولا 2h) + السؤال | اختيار1 | اختيار2.", ".timedpoll 30m شنو أحسن؟ | الأول | الثاني"],
    toimg: ["ملصق لصورة", "كيحوّل الملصق لصورة عادية.", "رد على ملصق بـ .toimg.", ".toimg"],
    totalfeatures: ["عدد الميزات", "كيعطيك العدد الإجمالي لميزات البوت.", "كتب .totalfeatures بوحدها.", ".totalfeatures"],
    totaluser: ["عدد المستخدمين", "كيعطيك عدد المستخدمين في قاعدة البيانات وعدد المسجلين منهم.", "كتب .totaluser بوحدها.", ".totaluser"],
    tourl: ["صورة لرابط", "كيرفع الصورة وكيعطيك الرابط المباشر ديالها.", "رد على صورة بـ .tourl، ولا صيفط الصورة مع .tourl في الوصف.", ".tourl"],
    tovideo: ["ملصق لفيديو", "كيحوّل ملصق (متحرك ولا ثابت) ولا صورة لفيديو MP4.", "رد على ملصق بـ .tovideo.", ".tovideo"],
    translatebook: ["ترجمة كتاب", "كيترجم ليك ملف كامل وكيردّو ليك مترجم، وكيقبل TXT وMD وSRT وEPUB وDOCX وPDF نصي.", "رد على الملف بـ .translatebook + اللغة المطلوبة، وبلا لغة كيترجم للعربية.", ".translatebook English"],
    tshirt: ["طباعة تيشيرت", "كيطبع التصميم ولا اللوغو ولا الصورة ديالك على تيشيرت أبيض لابسو موديل.", "رد على تصميم ولا لوغو ولا صورة بـ .tshirt.", ".tshirt"],
    ttdl: ["تحميل تيك توك", "كيحمّل ليك فيديو تيك توك من الرابط ديالو.", "كتب .ttdl + رابط الفيديو.", ".ttdl https://vt.tiktok.com/xxxx"],
    tts: ["نص لصوت", "كيحوّل النص لرسالة صوتية بصوت غوغل، حتى 1000 حرف.", "كتب .tts + رمز اللغة + النص، ولا رد على رسالة نصية بـ .tts + رمز اللغة.", ".tts ar مرحبا كيف حالك"],
    ttsanime: ["صوت أنمي", "كيحوّل النص لصوت أنمي.", "كتب .ttsanime + النص اللي بغيتي يتقرا.", ".ttsanime Hello everyone"],
    ttsrich: ["صوت غني", "كيحوّل النص لرسالة صوتية بصوت ذكاء اصطناعي مع مشغّل تفاعلي.", "كتب .ttsrich + النص، ولا زيد --anime لصوت أنمي، ولا رد على رسالة نصية بـ .ttsrich.", ".ttsrich مرحبا بكم في سيلانا"],
    turbodash: ["لعبة الطيران", "لعبة تفاعلية كتطير فيها وكتفادى الصناديق وكتجمع العملات.", "كتب .turbodash واضغط وخليك ضاغط باش تطير أعلى.", ".turbodash"],
    turntable: ["دوران ثلاثي الأبعاد", "كيولّد دوران ثلاثي الأبعاد للصورة ديالك من كل الجهات، وخاص بالمالك فقط.", "رد على صورة بـ .turntable (للمالك فقط).", ".turntable"],
    twitter: ["تحميل تويتر", "كيحمّل ليك الفيديو ولا الصور من منشور في X / تويتر.", "كتب .twitter + رابط المنشور.", ".twitter https://x.com/i/status/123456789"],
    typerace: ["سباق الكتابة", "لعبة جماعية: البوت كيعطي جملة وأول واحد يكتبها بالضبط بلا تشكيل كيربح.", "في مجموعة كتب .typerace للبدء، و.typerace top للترتيب، و.typerace stop للإيقاف.", ".typerace"],
    unbanchat: ["رفع حظر المحادثة", "كيرفع الحظر على المحادثة الحالية، وخاص بالمالك وفي المجموعات فقط.", "في المجموعة كتب .unbanchat (للمالك فقط).", ".unbanchat"],
    unblock: ["فك الحظر", "كيفك الحظر على رقم محظور عند رقم البوت.", "للمالك فقط: كتب .unblock + الرقم مع رمز الدولة.", ".unblock 2126xxxxxxxx"],
    unlockcmd: ["فك قفل ملصق", "كيفك القفل على أمر ملصق باش يقدر يتبدّل ولا يتمسح.", "رد على الملصق بـ .unlockcmd.", ".unlockcmd"],
    unregister: ["إلغاء التسجيل", "كيلغي تسجيلك من البوت.", "كتب .unregister + الرقم التسلسلي ديالك.", ".unregister abc123"],
    unsplash: ["صور Unsplash", "كيقلّب ليك على صور من Unsplash وكيصيفطها ليك، حتى 15 صورة.", "كتب .unsplash + كلمة البحث + --العدد.", ".unsplash sunset --5"],
    upchannel: ["نشر في قناة", "كينشر صوت ولا فيديو في أي قناة واتساب بالرابط ديالها، وخاص بالمالك فقط.", "رد على صوت ولا فيديو بـ .upchannel + رابط القناة (للمالك فقط).", ".upchannel https://whatsapp.com/channel/xxxx"],
    upload: ["رفع صورة", "كيرفع الصورة وكيعطيك الرابط ديالها.", "رد على صورة بـ .upload، ولا صيفط الصورة مع .upload في الوصف.", ".upload"],
    "url-short": ["تقصير رابط", "كيقصّر ليك أي رابط طويل.", "كتب .url-short + الرابط.", ".url-short https://example.com/very/long/link"],
    videocall: ["اتصال فيديو", "كيرنّن على رقم كمكالمة فيديو واتساب من رقم البوت، بلا صوت ولا صورة.", "للمالك فقط: كتب .videocall + الرقم بكود الدولة، وكتوقف بوحدها بعد 25 ثانية.", ".videocall 2126xxxxxxxx"],
    voicead: ["إعلان صوتي", "كيصنع ليك إعلان إذاعي قصير بالذكاء الاصطناعي على منتجك مع موسيقى.", "كتب .voicead + وصف المنتج، ولا رد على صورة المنتج مع الوصف.", ".voicead عطر عود فاخر، توصيل مجاني"],
    voicetranslate: ["ترجمة صوتية", "كيترجم ليك الرسالة الصوتية وكيردّها ليك بصوت مع بطاقة نصية.", "رد على رسالة صوتية بـ .voicetranslate، ولا زيد en ولا fr ولا ar ولا es لاختيار اللغة.", ".voicetranslate fr"],
    votext: ["نص مرة واحدة", "كيصيفط نص كرسالة كتشاف مرة واحدة فقط.", "كتب .votext + النص، ولا رد على رسالة نصية بيه.", ".votext هذا سر"],
    vtext: ["نص مرة واحدة", "كيصيفط نص كرسالة كتشاف مرة واحدة فقط.", "كتب .vtext + النص، ولا رد على رسالة نصية بيه.", ".vtext هذا سر"],
    vtextext: ["نص مرة واحدة", "كيصيفط نص كرسالة كتشاف مرة واحدة فقط (نسخة تجريبية).", "كتب .vtextext + النص، ولا رد على رسالة نصية بيه.", ".vtextext هذا سر"],
    vtts: ["صوت غني", "كيحوّل النص لرسالة صوتية بصوت ذكاء اصطناعي مع مشغّل تفاعلي.", "كتب .vtts + النص، ولا زيد --anime لصوت أنمي، ولا رد على رسالة نصية بـ .vtts.", ".vtts مرحبا بكم في سيلانا"],
    vv: ["حفظ المشاهدة الواحدة", "كيحفظ رسالة المشاهدة الواحدة (صورة ولا فيديو ولا صوت ولا نص) وكيصيفطها للأونر في الخاص.", "خاص بالأونر فقط: رد على رسالة المشاهدة الواحدة بـ .vv قبل ما تفتحها في هاتفك.", ".vv"],
    waflow: ["نموذج واتساب", "كيبدا ليك نموذج خطوة بخطوة داخل المحادثة: الاسم، الموضوع، التفاصيل، ثم الملخص.", "كتب .waflow form وجواب على الأسئلة، وكتب cancel للإلغاء.", ".waflow form"],
    wallpaper: ["خلفيات", "كيقلّب ليك على خلفيات وكيصيفط ليك النتيجة مع الدقة والمصدر.", "كتب .wallpaper + كلمة البحث.", ".wallpaper anime"],
    watchanon: ["مراقبة المجهولين", "كيعرض حالة مراقبة الحسابين المجهولين وتنبيهات الدخول والخروج، وخاص بالمالك فقط.", "كتب .watchanon (للمالك فقط).", ".watchanon"],
    watchanonymous: ["مراقبة المجهولين", "كيعرض حالة مراقبة الحسابين المجهولين وتنبيهات الدخول والخروج، وخاص بالمالك فقط.", "كتب .watchanonymous (للمالك فقط).", ".watchanonymous"],
    wavel: ["صوت Wavel", "كيحوّل النص لصوت باللغة والصوت اللي تختار، حتى 500 حرف.", "كتب .wavel النص|اللغة|اسم الصوت.", ".wavel Hello world|en-US|Bradley Marshall"],
    weekpack: ["حزمة الأسبوع", "كيجمع ملصقات المجموعة في آخر 7 أيام وكيصيفطهم حزمة ملصقات وحدة حتى 60 ملصق.", "في مجموعة كتب .weekpack بوحدها.", ".weekpack"],
    whatsgrouplink: ["روابط مجموعات", "كيقلّب ليك على روابط مجموعات واتساب حسب الموضوع.", "كتب .whatsgrouplink + كلمة البحث.", ".whatsgrouplink gaming"],
    winapp: ["برامج ويندوز", "كيقلّب ليك على برنامج ويندوز رسمي وكيعرض ليك النتائج للاختيار.", "كتب .winapp + اسم البرنامج، ومن بعد اختار برقم بـ .windl.", ".winapp 7zip"],
    windl: ["تحميل برنامج ويندوز", "كيحمّل ليك مثبّت البرنامج اللي اخترتي من نتائج البحث، ولا كيعطيك الرابط الرسمي إذا كان كبير.", "قلّب أولا بـ .winapp، ومن بعد كتب .windl + رقم النتيجة.", ".windl 1"],
    winkhd: ["تحسين الفيديو Wink HD", "كيصلّح جودة الفيديو ولا الصورة بالذكاء الاصطناعي (Wink HD) وكيردّهم أوضح، بلا حساب.", "رد على فيديو ولا صورة بـ .winkhd، ولا زيد مستوى من 2 حتى 4 بحال .winkhd 2. الفيديو حتى 120 ثانية و32MB.", ".winkhd 2"],
    wordchain: ["سلسلة الكلمات", "لعبة جماعية: كل كلمة خاصها تبدا بآخر حرف من الكلمة اللي قبلها.", "في مجموعة كتب .wordchain للبدء، و.wordchain top للنقاط، و.wordchain stop للإيقاف.", ".wordchain"],
    xo: ["لعبة إكس أو", "كيصيفط ليك لعبة XO تفاعلية كتلعب فيها ضد الروبو.", "كتب .xo وبدا اللعب بالضغط على الخانات.", ".xo"],
    xo2: ["لعبة إكس أو", "لعبة XO تفاعلية فيها وضع ضد البوت ووضع لاعب ضد لاعب.", "كتب .xo2 واختار وضع اللعب.", ".xo2"],
    xrps: ["حجر ورقة مقص", "لعبة حجر ورقة مقص ضد الروبوت مع حساب النقاط.", "كتب .xrps واختار حركتك من الأزرار.", ".xrps"],
    yellowtext: ["نص أصفر", "كيصيفط النص ديالك في فقاعة نصية صفراء مميزة.", "كتب .yellowtext + النص.", ".yellowtext Hello World"],
    youtubemeta: ["معلومات يوتيوب", "كيعطيك معلومات فيديو ولا قائمة تشغيل يوتيوب: العنوان والقناة والوصف والصورة المصغرة.", "كتب .youtubemeta + رابط ولا معرف الفيديو ولا قائمة التشغيل.", ".youtubemeta https://youtu.be/xxxx"],
    youtubesearch: ["بحث يوتيوب", "كيقلّب في يوتيوب وكيعطيك أفضل 10 نتائج.", "كتب .youtubesearch + كلمة البحث.", ".youtubesearch cat videos"],
    ytpost: ["منشور يوتيوب", "كيجيب ليك محتوى منشور يوتيوب: النص والكاتب والصور.", "كتب .ytpost + رابط المنشور.", ".ytpost http://youtube.com/post/Ugkxyo"],
    yts: ["بحث يوتيوب", "كيقلّب في يوتيوب وكيعرض النتائج في قائمة للتحميل صوت ولا فيديو.", "كتب .yts + كلمة البحث واختار من القائمة.", ".yts Ela Vira Mortal"],
    ytultra: ["تحميل يوتيوب", "كيحمّل من يوتيوب صوت MP3 ولا فيديو MP4 بجودة تختارها.", "كتب .ytultra mp3 + الرابط للصوت، ولا .ytultra mp4 + الرابط + الجودة للفيديو.", ".ytultra mp4 https://youtu.be/xxxx 480"],
}
const AR_BUTTON = '📖 شرح جميع الأوامر'
const TAG_AR = {
	main: 'الرئيسية', airich: 'الذكاء الغني', ai: 'الذكاء الاصطناعي', downloader: 'التحميل',
	sticker: 'الملصقات', editor: 'التحرير', tools: 'الأدوات', group: 'المجموعة', games: 'الألعاب',
	fun: 'المرح', search: 'البحث', internet: 'الإنترنت', video: 'الفيديو', audio: 'الصوت',
	tv: 'التلفاز', converter: 'التحويل', image: 'الصور', maker: 'الصانع', uploader: 'الرفع',
	education: 'التعليم', morocco: 'المغرب', islamic: 'الإسلامي', maps: 'الخرائط', news: 'الأخبار',
	sport: 'الرياضة', calls: 'المكالمات', channel: 'القنوات', database: 'قاعدة البيانات',
	diagnostic: 'التشخيص', infobot: 'معلومات البوت', nostalgia: 'الذكريات', owner: 'المالك', other: 'أخرى',
}
// Match an entry to its Arabic explanation by help name, by literal
// command names, or by testing explanation keys against the plugin's
// own command RegExp (e.g. help 'sticker' but explanation key 's',
// command /^(s(tic?ker)?(gif)?)$/i). Memoised per entry.
const arExplainOf = (e) => {
	if (e._ar !== undefined) return e._ar
	let hit = AR_EXPLAIN[String(e.name || '').toLowerCase()]
		|| (e.names || []).map(n => AR_EXPLAIN[String(n).toLowerCase()]).find(Boolean) || null
	if (!hit && !e.customPrefix && e.cmdRe instanceof RegExp) {
		for (const key of Object.keys(AR_EXPLAIN)) {
			e.cmdRe.lastIndex = 0
			if (e.cmdRe.test(key)) { hit = AR_EXPLAIN[key]; break }
		}
	}
	e._ar = hit
	return hit
}

// Arabic explain-all pages: alphabetical, 25 per page, tap = Arabic card.
// Shared by the visible third button (page 1 sections ride inside the
// main menu message itself) and by .menu explainar [page] messages.
function arabicExplainView({ _p, commands, page }) {
	const pages = Math.max(1, Math.ceil(commands.length / PAGE_SIZE))
	const p = Math.min(Math.max(1, page || 1), pages)
	const slice = commands.slice((p - 1) * PAGE_SIZE, p * PAGE_SIZE)
	const explained = commands.filter(e => arExplainOf(e)).length
	const lines = slice.map((e, i) => {
		const ar = arExplainOf(e)
		return `│ ${String((p - 1) * PAGE_SIZE + i + 1).padStart(2, '0')} · ${_p}${cleanHelp(e.help)}${ar ? ' — ' + ar[0] : ''}`
	})
	const text = [
		`╭─ ${AR_BUTTON}`,
		`│ ${explained} أمرًا مشروحًا بالعربية من أصل ${commands.length} أمرًا`,
		pages > 1 ? `│ الصفحة ${p} من ${pages}` : '',
		'├─',
		...lines,
		'╰─',
		'👇 اضغط أي أمر لقراءة شرحه بالعربية',
	].filter(Boolean).join('\n')
	const nav = []
	if (p > 1) nav.push(row('⬅️ السابق', `الصفحة ${p - 1} من ${pages}`, `${_p}menu explainar ${p - 1}`))
	if (p < pages) nav.push(row('التالي ➡️', `الصفحة ${p + 1} من ${pages}`, `${_p}menu explainar ${p + 1}`))
	nav.push(row('📂 كل الفئات', 'العودة إلى القائمة الرئيسية', `${_p}menu`))
	const sections = [
		{
			title: cut(`${AR_BUTTON} · ${p}/${pages}`, 24),
			rows: slice.map(e => {
				const ar = arExplainOf(e)
				return row(`${_p}${e.name}${e.flags ? ' ' + e.flags : ''}`, ar ? ar[0] : (e.desc || 'لا يوجد شرح مكتوب بعد'), `${_p}menu cmdar ${encodeURIComponent(e.name)}`)
			}),
		},
		{ title: 'التنقل', rows: nav },
	]
	const fallback = text + `\n\nللصفحة التالية اكتب: ${_p}menu explainar ${Math.min(p + 1, pages)}`
	return { text, sections, fallback }
}

function sortedVisibleCommands(visibleEntries) {
	return visibleEntries
		.filter((e, i, a) => a.findIndex(x => x.help === e.help) === i)
		.sort((a, b) => a.name.localeCompare(b.name) || a.help.localeCompare(b.help))
}

// ---------- inventory: real commands from loaded plugins ----------
function inventory(data) {
	const now = Date.now()
	if (!data.stats.pluginFirstSeen || typeof data.stats.pluginFirstSeen !== 'object') data.stats.pluginFirstSeen = {}
	const firstSeen = data.stats.pluginFirstSeen
	const isFirstBoot = Object.keys(firstSeen).length === 0
	const entries = []
	const pluginEntries = (global.plugins && typeof global.plugins === 'object') ? Object.entries(global.plugins) : []
	for (const [filename, p] of pluginEntries) {
		if (!p || p.disabled) continue
		if (!(filename in firstSeen)) firstSeen[filename] = isFirstBoot ? now - (NEW_DAYS + 1) * 86400000 : now
		const isNew = now - firstSeen[filename] < NEW_DAYS * 86400000
		const helpList = (Array.isArray(p.help) ? p.help : (p.help != null ? [p.help] : []))
			.filter(h => typeof h === 'string' || typeof h === 'number').map(h => String(h).trim()).filter(Boolean)
		if (!helpList.length) continue
		const tags = [...new Set((Array.isArray(p.tags) ? p.tags : (p.tags != null ? [p.tags] : []))
			.map(normalizeTag).filter(Boolean))]
		const descRaw = p.description || p.desc || ''
		const desc = typeof descRaw === 'string' ? descRaw.trim()
			: (descRaw && typeof descRaw === 'object' ? Object.values(descRaw).filter(v => typeof v === 'string').join(' ').trim() : '')
		const names = commandNamesOf(p)
		const flags = [isNew ? '🆕' : '', p.popular ? '🔥' : '', p.premium ? '💎' : '', p.limit ? '🔒' : ''].filter(Boolean).join(' ')
		for (const help of helpList) {
			entries.push({
				help,
				name: help.split(/\s+/)[0],
				desc: cleanDesc(desc), names, flags, isNew,
				cmdRe: p.command instanceof RegExp ? p.command : null,
				tags: tags.length ? tags : ['other'],
				customPrefix: 'customPrefix' in p,
			})
		}
	}
	return entries
}

function visibleCategories(entries, m, isOwner) {
	const byTag = new Map()
	for (const e of entries) {
		for (const tag of e.tags) {
			if (!byTag.has(tag)) byTag.set(tag, new Map())
			if (!byTag.get(tag).has(e.help)) byTag.get(tag).set(e.help, e)
		}
	}
	if (!isOwner) byTag.delete('owner')
	if (!m.isGroup) byTag.delete('group')
	const ordered = [
		...TAG_ORDER.filter(tg => byTag.has(tg)),
		...[...byTag.keys()].filter(tg => !TAG_ORDER.includes(tg)).sort(),
	]
	return ordered
		.map(tag => ({
			tag,
			commands: [...byTag.get(tag).values()].sort((a, b) => a.name.localeCompare(b.name) || a.help.localeCompare(b.help)),
		}))
		.filter(c => c.commands.length)
}

// ---------- sending: interactive single_select, elegant text fallback ----------
let artCache = { at: 0, buf: null }
function artwork() {
	if (artCache.buf && Date.now() - artCache.at < 6 * 60 * 60 * 1000) return artCache.buf
	for (const artPath of [ART_LOCAL, path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'icon.png')]) {
		try {
			const buf = fs.readFileSync(artPath)
			if (buf.length > 10000 && buf.length < 5 * 1024 * 1024) { artCache = { at: Date.now(), buf }; return buf }
		} catch {}
	}
	return null
}

async function sendMenu(conn, m, { text, sections, listTitle, fallback, label, image, channelText, explainSections }) {
	const footer = 'SILANA BOT ✦'
	try {
		if (typeof conn.sendButton === 'function' && sections && sections.length) {
			const buttons = [{
				name: 'single_select',
				buttonParamsJson: JSON.stringify({ title: listTitle, sections }),
			}]
			const channelUrl = global.ownerChannelUrl || process.env.SILANA_OWNER_CHANNEL_URL || ''
			if (channelText && channelUrl) {
				buttons.push({
					name: 'cta_url',
					buttonParamsJson: JSON.stringify({
						display_text: channelText,
						url: channelUrl,
					}),
				})
			}
			// Third visible button (owner order 2026-12-22, screenshot
			// with the spot marked under Open menu / Owner channel):
			// «📖 شرح جميع الأوامر». It is a second single_select — the
			// button type proven to render on the owner's phone, while
			// standalone quick_reply is silently dropped — carrying
			// page 1 of the Arabic explanations inside this very
			// message, so one tap opens the Arabic list directly.
			// Set = single_select + cta_url + single_select (3 CTA
			// buttons, no quick_reply, so no grouping violation).
			if (explainSections && explainSections.length) {
				buttons.push({
					name: 'single_select',
					buttonParamsJson: JSON.stringify({ title: AR_BUTTON, sections: explainSections }),
				})
			}
			const payload = image
				? { image, caption: bidiFrame(text), footer, buttons }
				: { text: bidiFrame(text), footer, buttons }
			try {
				const sent = await race(conn.sendButton(m.chat, payload, m.message ? { quoted: m } : {}), SEND_MS, label)
				console.log('[menu]', label, 'interactive sent to', m.chat, sent && sent.key && sent.key.id)
				return 'interactive'
			} catch (e) {
				console.log('[menu]', label, 'interactive failed, text fallback:', e && e.message)
				if (image) {
					// One retry without the artwork before plain text.
					try {
						const sent = await race(conn.sendButton(m.chat, { text: bidiFrame(text), footer, buttons }, m.message ? { quoted: m } : {}), SEND_MS, label + ' no-image')
						console.log('[menu]', label, 'interactive (no image) sent to', m.chat, sent && sent.key && sent.key.id)
						return 'interactive'
					} catch (e2) {
						console.log('[menu]', label, 'no-image interactive failed too:', e2 && e2.message)
					}
				}
			}
		}
		const sent = await race(conn.reply(m.chat, bidiFrame(fallback || text), m), SEND_MS, label + ' text fallback')
		console.log('[menu]', label, 'text fallback sent to', m.chat, sent && sent.key && sent.key.id)
		return 'text'
	} finally {
		try { await race(conn.sendPresenceUpdate('paused', m.chat), 3000, label + ' paused') } catch {}
	}
}

const row = (title, description, id) => ({ title: cut(title, 24), description: cut(description, 72), id })
const cmdRow = (_p, e) => row(
	`${_p}${e.name}${e.flags ? ' ' + e.flags : ''}`,
	e.desc || cut(cleanHelp(e.help), 72),
	`${_p}menu cmd ${encodeURIComponent(e.name)}`,
)

// Paged command list (category / new / top / search share this shape).
function pagedView({ lang, _p, title, subtitle, commands, page, backId, pageId }) {
	const pages = Math.max(1, Math.ceil(commands.length / PAGE_SIZE))
	const p = Math.min(Math.max(1, page || 1), pages)
	const slice = commands.slice((p - 1) * PAGE_SIZE, p * PAGE_SIZE)
	const lines = slice.map((e, i) =>
		`│ ${String((p - 1) * PAGE_SIZE + i + 1).padStart(2, '0')} · ${_p}${cleanHelp(e.help)}${e.flags ? ' ' + e.flags : ''}`)
	const text = [
		`╭─ ${title}`,
		subtitle ? `│ ${subtitle}` : '',
		`│ 📦 ${commands.length} ${tr(lang, 'cmdCount')}${pages > 1 ? ` · ${tr(lang, 'page')} ${p} ${tr(lang, 'of')} ${pages}` : ''}`,
		'├─',
		...lines,
		'╰─',
		`👇 ${tr(lang, 'tapCmd')}`,
	].filter(Boolean).join('\n')
	const nav = []
	if (p > 1) nav.push(row(tr(lang, 'prev'), `${tr(lang, 'page')} ${p - 1} ${tr(lang, 'of')} ${pages}`, pageId(p - 1)))
	if (p < pages) nav.push(row(tr(lang, 'next'), `${tr(lang, 'page')} ${p + 1} ${tr(lang, 'of')} ${pages}`, pageId(p + 1)))
	nav.push(row(tr(lang, 'allCats'), tr(lang, 'tapHint'), backId))
	const sections = [
		{ title: cut(title.replace(/[*_]/g, ''), 24), rows: slice.map(e => cmdRow(_p, e)) },
		{ title: tr(lang, 'nav'), rows: nav },
	]
	const fallback = text + `\n\n${tr(lang, 'fallbackCats')}`
	return { text, sections, fallback }
}

const feedbackPending = new Map()
const feedbackCooldown = new Map()

const handler = async (m, { conn, usedPrefix: _p, command, isOwner, args }) => {
	if (!claimOnce(m, 'menu')) return // the other bot already answered this message/tap
	const data = healDb()
	if (!data.users[m.sender] || typeof data.users[m.sender] !== 'object') data.users[m.sender] = {}
	const user = data.users[m.sender]
	const rawArgs = ((args || []).join(' ') || '').trim()
	const words = rawArgs.split(/\s+/).filter(Boolean)
	const first = (words[0] || '').toLowerCase()

	try {
		// ---- language set: .menu lang ar|en|fr (also the picker tap) ----
		if (first === 'lang' && words[1]) {
			user.lang = 'en'
			return mainMenu(conn, m, { _p, isOwner, user, data, notice: tr('en', 'langSet') })
		}
		const lang = 'en'

		// ---- feedback / feature request: next message goes to the owner ----
		if (first === 'feedback' || first === 'request') {
			const last = feedbackCooldown.get(m.sender) || 0
			if (Date.now() - last < 10 * 60 * 1000) {
				await race(conn.reply(m.chat, bidiFrame(tr(lang, 'cooldown')), m), SEND_MS, 'menu feedback cooldown')
				return
			}
			feedbackPending.set(m.chat + '|' + m.sender, { at: Date.now(), kind: first, lang })
			await race(conn.reply(m.chat, bidiFrame(tr(lang, first === 'request' ? 'requestPrompt' : 'feedbackPrompt')), m), SEND_MS, 'menu feedback prompt')
			return
		}

		const entries = inventory(data)
		const cats = visibleCategories(entries, m, isOwner)
		const visibleNames = new Set(cats.flatMap(c => c.commands.map(e => e.help)))
		const visibleEntries = entries.filter(e => visibleNames.has(e.help))

		// ---- language: English only (owner rule 2026-12-22) ----
		if (first === 'lang') {
			return sendMenu(conn, m, {
				text: tr(lang, 'langPrompt'),
				listTitle: tr(lang, 'openList'),
				sections: [{
					title: tr(lang, 'nav'),
					rows: [row(tr(lang, 'allCats'), tr(lang, 'tapHint'), `${_p}menu`)],
				}],
				fallback: tr(lang, 'langPrompt'),
				label: 'menu lang english only',
			})
		}

		// ---- Arabic explain card: .menu cmdar <name> (Arabic list tap) ----
		if (first === 'cmdar' && words[1]) {
			let wanted = words[1]
			try { wanted = decodeURIComponent(wanted) } catch {}
			const found = visibleEntries.find(e => e.name.toLowerCase() === wanted.toLowerCase())
				|| visibleEntries.find(e => e.names.some(n => n.toLowerCase() === wanted.toLowerCase()))
				|| (AR_EXPLAIN[wanted.toLowerCase()] ? visibleEntries.find(e => arExplainOf(e) === AR_EXPLAIN[wanted.toLowerCase()]) : null)
				|| visibleEntries.find(e => !e.customPrefix && e.cmdRe instanceof RegExp && (e.cmdRe.lastIndex = 0, e.cmdRe.test(wanted)))
			if (!found) {
				return sendMenu(conn, m, {
					text: `🔍 لا يوجد أمر بهذا الاسم.\n*${_p}${cut(cleanEcho(wanted), 40)}*`,
					listTitle: AR_BUTTON,
					sections: [{ title: 'التنقل', rows: [row(AR_BUTTON, 'كل الأوامر مشروحة بالعربية', `${_p}menu explainar`), row('📂 كل الفئات', 'العودة إلى القائمة الرئيسية', `${_p}menu`)] }],
					fallback: `🔍 لا يوجد أمر بهذا الاسم: ${_p}${cut(cleanEcho(wanted), 40)}\nاكتب ${_p}menu explainar لشرح جميع الأوامر بالعربية`,
					label: 'menu cmdar not found',
				})
			}
			const st = tagStyle(found.tags[0] || 'other')
			const ar = arExplainOf(found)
			const aliases = found.names.filter(n => n.toLowerCase() !== found.name.toLowerCase())
			const example = ar ? String(ar[3] || (_p + found.name)) : ''
			const text = [
				`╭─ ${st.emoji} *${_p}${found.name}*${ar ? ' — ' + ar[0] : ''}${found.flags ? ' ' + found.flags : ''}`,
				'│',
				ar ? `│ 🔹 *ماذا يفعل:*\n│ ${ar[1]}` : `│ ${found.desc || 'لا يوجد شرح مكتوب بعد — جرّبه بنفسك واكتشفه.'}`,
				ar ? `│ 🔹 *كيف تستعمله:*\n│ ${ar[2]}` : '',
				'│',
				`│ 📝 الاستعمال: *${_p}${cleanHelp(found.help)}*`,
				aliases.length ? `│ 🔁 أسماء أخرى: ${aliases.map(a => '*' + _p + a + '*').join(' · ')}` : '',
				`│ 📂 الفئة: ${TAG_AR[found.tags[0]] || st.en}`,
				example ? `│ 💡 مثال: *${example.charAt(0) === '.' ? example : _p + example}*` : '',
				'╰─',
				`▶️ جرّبه الآن بإرسال *${_p}${found.name}*`,
			].filter(Boolean).join('\n')
			return sendMenu(conn, m, {
				text,
				listTitle: AR_BUTTON,
				sections: [{
					title: 'التنقل',
					rows: [
						row(AR_BUTTON, 'كل الأوامر مشروحة بالعربية', `${_p}menu explainar`),
						row(`${st.emoji} ${TAG_AR[found.tags[0]] || st.en}`, 'العودة إلى الفئة', `${_p}menu ${found.tags[0] || 'other'}`),
						row('📂 كل الفئات', 'العودة إلى القائمة الرئيسية', `${_p}menu`),
					],
				}],
				fallback: text + `\n\nاكتب ${_p}menu explainar لشرح جميع الأوامر بالعربية`,
				label: 'menu cmdar ' + found.name,
			})
		}

		// ---- explain one command: .menu cmd <name> (category tap lands here) ----
		if (first === 'cmd' && words[1]) {
			let wanted = words[1]
			try { wanted = decodeURIComponent(wanted) } catch {}
			const found = visibleEntries.find(e => e.name.toLowerCase() === wanted.toLowerCase())
				|| visibleEntries.find(e => e.names.some(n => n.toLowerCase() === wanted.toLowerCase()))
			if (!found) {
				return sendMenu(conn, m, {
					text: `🔍 ${tr(lang, 'notFoundCmd')}\n*${_p}${cut(cleanEcho(wanted), 40)}*`,
					listTitle: tr(lang, 'openList'),
					sections: [{ title: tr(lang, 'nav'), rows: [row(tr(lang, 'allCats'), tr(lang, 'tapHint'), `${_p}menu`)] }],
					fallback: `🔍 ${tr(lang, 'notFoundCmd')} ${_p}${cut(cleanEcho(wanted), 40)}\n${tr(lang, 'fallbackCats')}`,
					label: 'menu cmd not found',
				})
			}
			const st = tagStyle(found.tags[0] || 'other')
			const aliases = found.names.filter(n => n.toLowerCase() !== found.name.toLowerCase())
			const text = [
				`╭─ ${st.emoji} *${_p}${found.name}*${found.flags ? ' ' + found.flags : ''}`,
				'│',
				`│ ${found.desc || tr(lang, 'noDesc')}`,
				'│',
				`│ 📝 ${tr(lang, 'usage')}: *${_p}${cleanHelp(found.help)}*`,
				aliases.length ? `│ 🔁 ${tr(lang, 'aliases')}: ${aliases.map(a => '*' + _p + a + '*').join(' · ')}` : '',
				`│ 📂 ${tr(lang, 'category')}: ${st.en}`,
				'╰─',
				`▶️ ${tr(lang, 'tryIt')} *${_p}${found.name}*`,
			].filter(Boolean).join('\n')
			return sendMenu(conn, m, {
				text,
				listTitle: tr(lang, 'openList'),
				sections: [{
					title: tr(lang, 'nav'),
					rows: [
						row(`${st.emoji} ${st.en}`, tr(lang, 'backToCat'), `${_p}menu ${found.tags[0] || 'other'}`),
						row(tr(lang, 'allCats'), tr(lang, 'tapHint'), `${_p}menu`),
						row(tr(lang, 'discover'), tr(lang, 'discoverDesc'), `${_p}menu discover`),
					],
				}],
				fallback: text + `\n\n${tr(lang, 'fallbackCats')}`,
				label: 'menu cmd ' + found.name,
			})
		}

		// ---- discover: one random feature, explained ----
		if (first === 'discover' || first === 'random') {
			const pool = visibleEntries
			if (pool.length) {
				const pick = pool[Math.floor(Math.random() * pool.length)]
				const st = tagStyle(pick.tags[0] || 'other')
				const text = [
					`╭─ ${tr(lang, 'discover')}`,
					'│',
					`│ ${st.emoji} *${_p}${pick.name}*${pick.flags ? ' ' + pick.flags : ''}`,
					pick.desc ? `│ ${pick.desc}` : '',
					`│ 📂 ${tr(lang, 'category')}: ${st.en}`,
					'╰─',
					`▶️ ${tr(lang, 'tryIt')} *${_p}${cleanHelp(pick.help)}*`,
				].filter(Boolean).join('\n')
				return sendMenu(conn, m, {
					text,
					listTitle: tr(lang, 'openList'),
					sections: [{
						title: tr(lang, 'nav'),
						rows: [
							row(tr(lang, 'discover'), tr(lang, 'discoverDesc'), `${_p}menu discover`),
							row(`${st.emoji} ${st.en}`, tr(lang, 'backToCat'), `${_p}menu ${pick.tags[0] || 'other'}`),
							row(tr(lang, 'allCats'), tr(lang, 'tapHint'), `${_p}menu`),
						],
					}],
					fallback: text,
					label: 'menu discover',
				})
			}
		}

		// ---- search hint / search results ----
		const searchTerm = first === 'search' ? words.slice(1).join(' ') : ''
		if (first === 'search' && !searchTerm) {
			await race(conn.reply(m.chat, bidiFrame(tr(lang, 'searchHint')), m), SEND_MS, 'menu search hint')
			return
		}
		const isCategory = cats.some(c => c.tag === normalizeTag(first))
		const isVirtual = ['new', 'top', 'simple', 'explainall', 'explainar'].includes(first)
		if (searchTerm || (first && !isCategory && !isVirtual)) {
			const term = searchTerm || rawArgs
			const needles = normalizeSearch(term).split(/\s+/).filter(Boolean)
			const seen = new Set()
			const matches = []
			for (const e of visibleEntries) {
				if (seen.has(e.help)) continue
				const hay = normalizeSearch([e.name, ...e.names, e.help, e.desc, e.tags.join(' '), e.tags.map(tg => tagStyle(tg).en).join(' ')].join(' '))
				if (!needles.every(w => hay.includes(w))) continue
				seen.add(e.help)
				const nameNorm = normalizeSearch(e.name)
				const rank = needles.some(w => nameNorm === w) ? 0
					: needles.some(w => nameNorm.startsWith(w)) ? 1
					: needles.some(w => nameNorm.includes(w)) ? 2 : 3
				matches.push({ e, rank })
			}
			matches.sort((a, b) => a.rank - b.rank || a.e.name.localeCompare(b.e.name))
			if (!matches.length) {
				return sendMenu(conn, m, {
					text: `🔍 *${tr(lang, 'searchTitle')} «${cut(term, 40)}»*\n${tr(lang, 'noMatch')}`,
					listTitle: tr(lang, 'openList'),
					sections: [{ title: tr(lang, 'nav'), rows: [row(tr(lang, 'allCats'), tr(lang, 'tapHint'), `${_p}menu`)] }],
					fallback: `🔍 ${tr(lang, 'noMatch')}\n${tr(lang, 'fallbackCats')}`,
					label: 'menu search none',
				})
			}
			const shown = matches.slice(0, PAGE_SIZE).map(x => x.e)
			const view = pagedView({
				lang, _p,
				title: `🔍 *${tr(lang, 'searchTitle')} «${cut(cleanEcho(term), 30)}»*`,
				subtitle: matches.length > PAGE_SIZE ? `… ${matches.length - PAGE_SIZE} ${tr(lang, 'moreResults')}` : '',
				commands: shown,
				page: 1,
				backId: `${_p}menu`,
				pageId: () => `${_p}menu`,
			})
			// Search is one page by design; drop the pager rows, keep back.
			view.sections[1].rows = [row(tr(lang, 'allCats'), tr(lang, 'tapHint'), `${_p}menu`)]
			return sendMenu(conn, m, { ...view, listTitle: tr(lang, 'openList'), label: 'menu search' })
		}

		// ---- category / new / top / simple: paged command lists ----
		if (isCategory || first === 'new' || first === 'top' || first === 'simple' || first === 'explainall' || first === 'explainar') {
			let title, subtitle, commands, pageId
			const page = parseInt(words[1], 10) || 1
			if (first === 'explainall' || first === 'explainar') {
				// Arabic explain-all (owner exception): pages, titles,
				// navigation and cards in Arabic; command names stay
				// English because the commands are English.
				const view = arabicExplainView({ _p, commands: sortedVisibleCommands(visibleEntries), page })
				return sendMenu(conn, m, { ...view, listTitle: AR_BUTTON, label: 'menu explainar ' + page })
			} else if (first === 'new') {
				title = tr(lang, 'fresh')
				subtitle = tr(lang, 'freshDesc')
				commands = visibleEntries.filter(e => e.isNew)
					.filter((e, i, a) => a.findIndex(x => x.help === e.help) === i)
					.sort((a, b) => a.name.localeCompare(b.name))
				pageId = (n) => `${_p}menu new ${n}`
			} else if (first === 'top' || first === 'simple') {
				title = tr(lang, 'top')
				subtitle = first === 'simple' ? tr(lang, 'simpleWelcome').split('\n')[0] : tr(lang, 'topDesc')
				commands = []
				for (const name of TOP_COMMANDS) {
					const hit = visibleEntries.find(e => e.name.toLowerCase() === name)
					if (hit && !commands.includes(hit)) commands.push(hit)
				}
				pageId = (n) => `${_p}menu top ${n}`
			} else {
				const cat = cats.find(c => c.tag === normalizeTag(first))
				const st = tagStyle(cat.tag)
				title = `${st.emoji} *${st.en}*`
				subtitle = ''
				commands = cat.commands
				pageId = (n) => `${_p}menu ${cat.tag} ${n}`
			}
			if (!commands.length) {
				return sendMenu(conn, m, {
					text: `${title}\n${tr(lang, 'emptyCat')}`,
					listTitle: tr(lang, 'openList'),
					sections: [{ title: tr(lang, 'nav'), rows: [row(tr(lang, 'allCats'), tr(lang, 'tapHint'), `${_p}menu`)] }],
					fallback: `${title}\n${tr(lang, 'emptyCat')}`,
					label: 'menu empty ' + first,
				})
			}
			const view = pagedView({ lang, _p, title, subtitle, commands, page, backId: `${_p}menu`, pageId })
			return sendMenu(conn, m, { ...view, listTitle: tr(lang, 'openList'), label: 'menu ' + first })
		}

		// ---- main menu ----
		return mainMenu(conn, m, { _p, isOwner, user, data, entries, cats })
	} catch (e) {
		console.error('[menu] error:', e && e.stack || e)
		try {
			await race(conn.reply(m.chat, bidiFrame(
				isOwner ? `⚠️ ${tr('en', 'error')}\n🔧 ${String((e && e.message) || e).slice(0, 200)}` : `⚠️ ${tr('en', 'error')}`), m),
				SEND_MS, 'menu error reply')
		} catch {}
	} finally {
		try { await race(conn.sendPresenceUpdate('paused', m.chat), 3000, 'menu paused') } catch {}
	}
}

async function mainMenu(conn, m, { _p, isOwner, user, data, entries, cats, notice }) {
	const lang = 'en'
	if (!entries || !cats) {
		entries = inventory(data)
		cats = visibleCategories(entries, m, isOwner)
	}
	const totalCmds = new Set(cats.flatMap(c => c.commands.map(e => e.help))).size
	data.stats.menuViews = (data.stats.menuViews || 0) + 1

	let name = user.registered && user.name ? user.name : 'صديقي'
	if (!user.registered && typeof conn.getName === 'function') {
		// getName on a LID sender can hang; race it, never block the menu.
		try { name = (await Promise.race([conn.getName(m.sender), new Promise(r => setTimeout(() => r(null), 2500))])) || name } catch {}
	}
	// Never greet by phone number (owner screenshot 2026-12-22: the old
	// header greeted him with his number and drowned the categories).
	// Arabic names are welcome now: the header itself is Arabic (owner
	// order 2026-12-22, Arabic story + yellow highlight).
	if (/^[+\d][\d\s-]{5,}$/.test(String(name).trim()) || HAS_ARABIC.test(String(name))) name = tr(lang, 'friend')

	// Plain header by owner order 2026-12-22 («اريد نص عادي Hello im
	// silana v2 Ai with Airich feature»), replacing the Arabic story
	// and the dropped yellow highlight. Live counts stay dynamic.
	const text = [
		notice ? `${notice}\n` : '',
		'╭─ ✦ *𝐒𝐈𝐋𝐀𝐍𝐀 𝐁𝐎𝐓* ✦',
		`│ Hello *${cut(name, 24)}* 👋, I'm Silana v2 AI with AIRich features`,
		`│ 📦 *${totalCmds}* commands in *${cats.length}* categories · 👇 Tap “Open menu” and pick a category`,
		'╰─',
	].filter(Boolean).join('\n')

	const quick = [
		row(tr(lang, 'top'), tr(lang, 'topDesc'), `${_p}menu top`),
		row(tr(lang, 'fresh'), tr(lang, 'freshDesc'), `${_p}menu new`),
		row(tr(lang, 'discover'), tr(lang, 'discoverDesc'), `${_p}menu discover`),
		row(tr(lang, 'search'), tr(lang, 'searchDesc'), `${_p}menu search`),
	]
	if (m.isGroup) quick.push(row(tr(lang, 'settings'), tr(lang, 'settingsDesc'), `${_p}groupsettings`))
	quick.push(
		row(tr(lang, 'request'), tr(lang, 'requestDesc'), `${_p}menu request`),
	)
	const catRows = cats.map(c => {
		const st = tagStyle(c.tag)
		return row(`${st.emoji} ${st.en}`, `${c.commands.length} ${tr(lang, 'cmdCount')} — ${tr(lang, 'tapToSee')}`, `${_p}menu ${c.tag}`)
	})
	const sections = [
		{ title: tr(lang, 'quick'), rows: quick },
		{ title: tr(lang, 'cats'), rows: catRows },
	]
	const fallback = [
		text,
		'',
		...cats.map(c => {
			const st = tagStyle(c.tag)
			return `${st.emoji} *${st.en}* (${c.commands.length}) — ${_p}menu ${c.tag}`
		}),
		'',
		tr(lang, 'fallbackCats'),
	].join('\n')

	const visibleNames = new Set(cats.flatMap(c => c.commands.map(e => e.help)))
	const explainCommands = sortedVisibleCommands(entries.filter(e => visibleNames.has(e.help)))
	const explainSections = arabicExplainView({ _p, commands: explainCommands, page: 1 }).sections

	return sendMenu(conn, m, {
		text,
		sections,
		listTitle: tr(lang, 'openList'),
		fallback,
		label: 'menu main',
		image: artwork(),
		channelText: tr(lang, 'channel'),
		explainSections,
	})
}

// Feedback/request capture: the sender's next plain message goes to the
// owner(s). Only the bot that set the pending entry holds it, so this
// cannot double-forward across bots.
handler.before = async function (m, { conn }) {
	try {
		if (!m || !m.text || m.fromMe || !m.sender) return false
		const key = m.chat + '|' + m.sender
		const pend = feedbackPending.get(key)
		if (!pend) return false
		if (Date.now() - pend.at > 5 * 60 * 1000) { feedbackPending.delete(key); return false }
		const text = String(m.text).trim()
		if (!text || text.startsWith('.')) { feedbackPending.delete(key); return false }
		feedbackPending.delete(key)
		feedbackCooldown.set(m.sender, Date.now())
		let senderName = m.sender
		try { senderName = conn.getName(m.sender) || m.sender } catch {}
		const owners = []
		for (const o of (global.owner || [])) {
			const raw = Array.isArray(o) ? o[0] : o
			const num = String(raw || '').replace(/\D/g, '')
			if (num) owners.push(num + '@s.whatsapp.net')
		}
		const label = tr(pend.lang, pend.kind === 'request' ? 'requestLabel' : 'feedbackLabel')
		const fwd = label + '\n👤 From: ' + senderName + ' (+' + String(m.sender).replace(/\D/g, '') + ')\n💬 ' + text
		for (const jid of owners) {
			if (jid === m.sender) continue
			try { await race(conn.sendMessage(jid, { text: fwd }), SEND_MS, 'menu feedback fwd') } catch {}
		}
		try { await race(conn.reply(m.chat, bidiFrame(tr(pend.lang, 'sentOk')), m), SEND_MS, 'menu feedback ok') } catch {}
		return true
	} catch { return false }
}

handler.help = ['menu', 'menubtn']
handler.tags = ['main']
handler.command = /^(menu|menubtn|help|\?)$/i

export default handler
