// .card / .fuelcard — native AIRich data cards (added 2026-12-07).
// Table + code + LaTeX primitives inside the proven NIXEL envelope from
// podcastep.js (botForwardedMessage.richResponseMessage, messageType 1,
// unifiedResponse base64 JSON sections, verification proofs, forwarded
// AI-bot contextInfo). No media => no unifiedResponseMutation/jarvis.
// Primitive shapes from japofc/baileys AIRich builder + rc14 WAProto:
//   GenAITableUXPrimitive  { rows: [{ is_header, cells: [..] }] }
//     + submessage type 4 tableMetadata { title, rows: [{ items, isHeading }] }
//   GenAICodeUXPrimitive   { language, code_blocks: [{ content, type }] }
//     + submessage type 5 codeMetadata { codeLanguage, codeBlocks: [{ codeContent, highlightType }] }
//   GenAILatexUXPrimitive  { latex_expression }
//     + submessage type 8 latexMetadata { text, expressions: [{ latexExpression }] }
// NOTE the table typename spelling: GenAITableUXPrimitive (with I) —
// forks' GenATableUXPrimitive never rendered (japofc changelog).
// LIVE VERDICT 2026-12-07 (owner's phone): code primitive renders
// natively; table + latex primitives do NOT (isolation tests: table-
// only EN showed title only, latex raw $$E=mc^2$$) — client-version
// limit. Primitives stay (light up on WhatsApp update); a compact
// markdown fallback section after each table keeps data readable NOW.
const MESSAGE_SECRET = "Te3+qURngxgg83qrOBxhr2bxftpDBUJOP2S8MjGSz+g="
const SIGNATURE = "TklYRUwuTWVzc2FnZUJ1aWxkZXJWNC44LVZlcmlmaWNhdGlvblNpZ25hdHVyZS5NZXRhZGF0YSBh84VCMGDb0A=="
const CERT_CHAIN = ["TklYRUwuTWVzc2FnZUJ1aWxkZXJWNC44LUNlcnRpZmljYXRlQ2hhaW4uTWV0YWRhdGH+0+qEOqOUS7aa4HTqlLyLgQoxFpwsaoNISNme8hLoLid/dEojKFfjgjYAt93z9EgjzZTJmggWNgkuN13XzchC56P1KYj07CtC2khUuzW/4f2EyJbb4mXFL/SS12RcSKtrPE0qb16jYjghI7JbuFBUjKYcL7e9MLQUoLae64I/LHAQMS0l9rYkxmvN31IWhKzBh6Yex6UVUnfvYHBhA+XR/9slL0GZD8tiypjoNg/8ymjQ1uk54I/uywINRH9b3emhLCcGsg+QIjB0Llt+j/tCZPRux7GHN889Z6G3cp4hGjlvZ35zPJz8/gfzXbMUBIJJQYRuv5zVvMsu/9UeRt6KLh/HI6j7jA0Kv/b1vWOvSVrYQ2y1OlucG8A1QxQhqYDGEp6kQBWHrrtDD7qVcVufX1lxHTa6TCQumm8KYfoktBDgdzhD/kNASYLSBv95RiBMNwhDEo097JfiNpc0ljW/v9eM8gDDSqPNLG3NiZpeXpWrTJ4f2iep2CZUgZOQkav3quc5o2Ipt3dGTeW4nE1ICTQTt9NlOkGMjcGNa1D12WKDTPp9L7hkbTR2Gy89g3auyis9hufsCPDFGJXCCZaw3WQIKYuiLomi2/mXW3OaG8icc1GnDvFpHmw4flaj1CEicQca2+S+dtpFrY/Ot/7RQBhFSf+4jvbZ7HQPcB2ks9Ydly9+yIK8oU6yBImZb4KHWP3YtwP+SryOD76MEYgfRcq3LJQsQsFh1zMZpdRIIAITnAS8XyKot2P29YCEydhceA3WJbIqoIVir5044MTCT0VUUjjohhYQSQojEne12jTuWYwT5uecrKb1Ki18TnZLUM089OiCnxds","TklYRUwuTWVzc2FnZUJ1aWxkZXJWNC44LUNlcnRpZmljYXRlQ2hhaW4uTWV0YWRhdGHJxuw1RAWXh9krAb1md16gmHLgjP4ndVvQzc60Xe224NKDKssoHaochU6cP05scCbRYgctqAA67APzgBpxonqyco95rXIxGOvfsJkjP9auEj+9FYIAZ+qYwqRUdlBj6rxC43B8s3xL6vKGEHStPCc1HfyT464ufd92b3xAXTC4BVzQonOnXprjQBb+ZZunW84HeXg2I5RQvlJkGpi652E/9akRCrGyFAOyT0ZfHqji+49JkGZjTPaP5a/3n1aISBJTDjHqfH6lB2Aszrfvm9FxvwFj5TsP7WG7g20RdVO7OGJxSpsgn8tULHJ8opBOdEmt1jn0K3GASVs/TzMX3F6UdKmuDSGb90O/WQgQQTy7NXxiitQaDrwKO5s2EZzY79Xe0gYP8uF4O4FxWSbnFmAM4YxZnKeFMOF+GUvquvSNXZh++8q1f4UKGz50NAYmAhRsSY223n4K7B+fsn5HvYq/c68jdDFxeW7FJYgSKGCVZlSZC7VVwiOyH0Vc8wVgOq/mcHOy9BSFwW3AJloGchNldfNCEqp5NBuguC3ch9SkF0VdQJt+HniICYuz29dqMfTVf14A2ucTmipHhndkXRyIQ4l9nrKKMZkhZnG3greuJhuPUrAny4WIWfBpqVGGBN5lVzCeM/NWXgNBu+D1adnn5bvMWcF4+w2zUpmy3oFEH6YVXxCkO1M+ht8Clo8Acp0WhJEnqbPTR5LUarYP4sf5id7CywEZW70DPUmDF9yfs8as61/+KPkrFWqhuzbBARu7h5d4A4lLlT/nFj+KISNIbHSrVzmhSeIkYH6yOgpJggoGbgdMNGFSAEr1ZocJ4LHZjU3fIyCXVyItRECMAOpUVsm6jsWo0l+XbSTMvIz4tR6LknAJrbxunExD25AXPv5an147TZx3jFvEMt+LbGlXMR2R5/ooZO1HuMvs9+0TtdKeCz9XCxfOAJIyQxlL4/HTZ4hQGFTNazoKaBO7fNiD3VS3JmJJY2fE/vmal9tUvuf9fK4PALS77nB1+5VpDsNqNrdRvsImR7GJ5+n+XZq5ZHeW6S1Mbiq1/4Cd2N6YUHbDwxQr+NEdyIqnQDPmx1fUWzM1BdqvvinDllrieSf3gbw2Egwe7VIEuA=="]
const RESPONSE_ID = "YjAg0P4qghJ4SI-C"

const section = (primitive) => ({
  view_model: { __typename: 'GenAISingleLayoutViewModel', primitive },
})
const mdSection = (text) => section({ __typename: 'GenAIMarkdownTextUXPrimitive', text })

function tableSection(grid) {
  const width = Math.max(...grid.map((r) => r.length))
  const rows = grid.map((r, i) => ({
    is_header: i === 0,
    cells: [...r.map(String), ...Array(Math.max(0, width - r.length)).fill('')].slice(0, width),
  }))
  return section({ __typename: 'GenAITableUXPrimitive', rows })
}
function tableSubmessage(grid, title) {
  return {
    messageType: 4,
    tableMetadata: {
      title: title || '',
      rows: grid.map((r, i) => ({ items: r.map(String), ...(i === 0 ? { isHeading: true } : {}) })),
    },
  }
}
function tableFallbackText(grid) {
  // Compact aligned text rows for clients that skip the table primitive.
  return grid.map((r, i) => {
    const line = r.map(String).join(' — ')
    return i === 0 ? '*' + line + '*' : line
  }).join('\n')
}
function codeSection(language, code) {
  return section({
    __typename: 'GenAICodeUXPrimitive',
    language,
    code_blocks: [{ content: code, type: 'DEFAULT' }],
  })
}
function codeSubmessage(language, code) {
  return {
    messageType: 5,
    codeMetadata: { codeLanguage: language, codeBlocks: [{ codeContent: code, highlightType: 0 }] },
  }
}
function latexSection(expr) {
  return section({ __typename: 'GenAILatexUXPrimitive', latex_expression: expr })
}
function latexSubmessage(expr) {
  return { messageType: 8, latexMetadata: { text: expr, expressions: [{ latexExpression: expr }] } }
}

// parts: [{kind:'md',text} | {kind:'table',grid,title} | {kind:'code',language,code} | {kind:'latex',expr}]
async function sendRichCard(conn, chat, parts) {
  const sections = []
  const submessages = []
  for (const p of parts) {
    if (p.kind === 'md') {
      sections.push(mdSection(p.text))
      submessages.push({ messageType: 2, messageText: p.text })
    } else if (p.kind === 'table') {
      sections.push(tableSection(p.grid))
      submessages.push(tableSubmessage(p.grid, ''))
      const fb = tableFallbackText(p.grid)
      sections.push(mdSection(fb))
      submessages.push({ messageType: 2, messageText: fb })
    } else if (p.kind === 'code') {
      sections.push(codeSection(p.language, p.code))
      submessages.push(codeSubmessage(p.language, p.code))
    } else if (p.kind === 'latex') {
      sections.push(latexSection(p.expr))
      submessages.push(latexSubmessage(p.expr))
    }
  }
  const responseId = (globalThis.crypto && crypto.randomUUID) ? crypto.randomUUID() : RESPONSE_ID + '-' + Date.now()
  const unified = { response_id: responseId, sections }
  const message = {
    messageContextInfo: {
      messageSecret: MESSAGE_SECRET,
      botMetadata: {
        botResponseId: responseId,
        verificationMetadata: {
          proofs: [{ version: 1, useCase: 1, signature: SIGNATURE, certificateChain: CERT_CHAIN }],
        },
      },
      limitSharingV2: {
        sharingLimited: false,
        trigger: 1,
        limitSharingSettingTimestamp: Date.now(),
        initiatedByMe: true,
      },
    },
    botForwardedMessage: {
      message: {
        richResponseMessage: {
          messageType: 1,
          submessages,
          unifiedResponse: { data: Buffer.from(JSON.stringify(unified)).toString('base64') },
          contextInfo: {
            forwardingScore: 2,
            isForwarded: true,
            forwardedAiBotMessageInfo: { botJid: '1807055946647697@bot' },
            forwardOrigin: 5,
            botMessageSharingInfo: { forwardScore: 2 },
          },
        },
      },
    },
  }
  return conn.relayMessage(chat, message, {})
}

// --- fuel prices (same source/parse as fuel.js, own 1h cache) ---
const PAGE_URL = 'https://www.3rabmirror.com/fuel-prices-morocco/'
const COMPANIES = ['Afriquia', 'Winxo', 'Petromin', 'TotalEnergies', 'Shell', 'أفريقيا', 'وينكسو', 'بترومين', 'توتال', 'شل']
let fuelCache = { at: 0, data: null }

async function fetchFuelRows() {
  if (fuelCache.data && Date.now() - fuelCache.at < 3600 * 1000) return fuelCache.data
  let html = null
  let lastErr = null
  for (let attempt = 1; attempt <= 3 && !html; attempt++) {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 30000)
    try {
      const res = await fetch(PAGE_URL, {
        headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' },
        signal: ctrl.signal,
      })
      if (!res.ok) throw new Error('HTTP ' + res.status)
      html = await res.text()
    } catch (e) { lastErr = e } finally { clearTimeout(timer) }
  }
  if (!html) throw lastErr || new Error('fuel fetch failed')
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
    if (/^(الغازوال|البنزين)/.test(name) || parseFloat(prices[1]) < 8) continue // page summary rows
    parsed.push({ name, diesel: prices[0], petrol: prices[1], date })
  }
  if (!parsed.length) throw new Error('no prices on page')
  const latest = parsed.map((p) => p.date).sort().slice(-1)[0]
  const data = { date: latest, rows: parsed.filter((p) => p.date === latest) }
  fuelCache = { at: Date.now(), data }
  return data
}

let handler = async (m, { conn, command }) => {
  try {
    if (/^fuelcard$/i.test(command)) {
      await m.react('⛽').catch(() => {})
      const { date, rows } = await fetchFuelRows()
      const grid = [['الشركة', 'غازوال (درهم)', 'بنزين (درهم)'], ...rows.map((p) => [p.name, p.diesel, p.petrol])]
      await sendRichCard(conn, m.chat, [
        { kind: 'md', text: '⛽ أسعار المحروقات — الدار البيضاء (' + date + ')' },
        { kind: 'table', grid, title: 'أسعار المحروقات' },
        { kind: 'md', text: 'الأسعار بالدرهم للتر، وكتختلف شوية حسب المدينة والمحطة. المصدر: رصد Le360 عبر 3rabmirror' },
      ])
      return
    }
    // .card demo: table + code + latex in one native card
    await sendRichCard(conn, m.chat, [
      { kind: 'md', text: 'بطاقة بيانات سيلانا بوت 📊' },
      {
        kind: 'table',
        title: 'مثال جدول',
        grid: [
          ['المدينة', 'الحرارة', 'الحالة'],
          ['الدار البيضاء', '24°', 'مشمس'],
          ['الرباط', '22°', 'غائم جزئياً'],
          ['مراكش', '31°', 'حار'],
        ],
      },
      { kind: 'code', language: 'javascript', code: "const silana = 'bot';\nconsole.log('Salam ' + silana + '!');" },
      { kind: 'latex', expr: '$$E = mc^2$$' },
      { kind: 'md', text: 'جدول + كود + معادلة — كلشي في بطاقة وحدة ✨' },
    ])
  } catch (e) {
    console.log('[datacard] failed:', e && e.message)
    return m.reply('❌ ما قدرتش نصايب البطاقة دابا. عاود المحاولة من بعد شوية.')
  }
}
handler.help = ['card', 'fuelcard']
handler.tags = ['airich']
handler.command = /^(card|datacard|fuelcard)$/i
export default handler
export { sendRichCard }
