/*
  .pollresult — native WhatsApp poll-result snapshot card (2026-12-07).

  Wire format: Message.pollResultSnapshotMessageV3 (field 114) with
  PollResultSnapshotMessage { name=1, pollVotes=2 [{optionName,
  optionVoteCount}], contextInfo=3, pollType=4 } — fully present in
  Baileys 7.0.0-rc14 WAProto, no transplant needed. Fork evidence:
  chaeulso/baileys poll suite sends pollResultSnapshotMessage/V3;
  dnuzi/depaynika pollResultMessage {name, pollVotes:[{optionName,
  optionVoteCount}]}.

  Real tallies: handler.before decrypts votes on bot quiz polls
  (secret/options read from app/data/quiz-polls.json written by
  quiz.js; decryptPollVote PN/LID combos, same as quiz.js) and keeps
  latest-vote-per-voter counts in app/data/poll-tallies.json.

  Usage:
    .pollresult                  result card for latest bot quiz poll
                                 in this chat (demo sample if none,
                                 clearly labeled تجربة)
    .pollresult <q> | <opt>=<n> | <opt>=<n> [...]   custom card
    .pollresult help             usage
*/

import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { fileURLToPath } from 'url'

const DATA_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data')
const QUIZ_FILE = path.join(DATA_DIR, 'quiz-polls.json')
const TALLY_FILE = path.join(DATA_DIR, 'poll-tallies.json')
const MAX_TALLIES = 50

function loadJson(file, fallback) {
    try { const raw = JSON.parse(fs.readFileSync(file, 'utf8')); if (raw) return raw } catch (e) {}
    return fallback
}
function saveTallies(store) {
    try {
        fs.mkdirSync(DATA_DIR, { recursive: true })
        fs.writeFileSync(TALLY_FILE, JSON.stringify(store))
    } catch (e) { console.log('[pollresult] tally save failed: ' + (e && e.message)) }
}

export async function sendPollResult(conn, chat, { name, votes, pollType = 0 }) {
    const message = {
        pollResultSnapshotMessageV3: {
            name: String(name).slice(0, 300),
            pollVotes: votes.map((v) => ({
                optionName: String(v.optionName).slice(0, 100),
                optionVoteCount: Math.max(0, Math.floor(Number(v.optionVoteCount) || 0)),
            })),
            pollType,
        },
    }
    await conn.relayMessage(chat, message, {})
    console.log('[pollresult] sent result card to', chat, 'options', votes.length)
    return message
}

function normJid(jid) {
    if (!jid) return null
    const s = String(jid)
    const at = s.indexOf('@')
    if (at < 0) return s
    return s.slice(0, at).split(':')[0] + s.slice(at)
}

async function tallyVote(m, conn) {
    const update = m && m.message && m.message.pollUpdateMessage
    if (!update || !update.vote || m.fromMe) return
    const key = update.pollCreationMessageKey || {}
    if (!key.id) return
    const quizStore = loadJson(QUIZ_FILE, { polls: {} })
    const poll = quizStore.polls && quizStore.polls[key.id]
    if (!poll) return // only bot quiz polls (we hold the secret)
    const baileys = await import('baileys')
    const me = (conn.authState && conn.authState.creds ? conn.authState.creds.me : null) || conn.user || {}
    const creators = [...new Set([key.participant, normJid(me.id), normJid(me.lid)].filter(Boolean))]
    const voters = [...new Set([m.sender, m.participantPn, m.key && m.key.participant, m.participant].map(normJid).filter(Boolean))]
    let selected = null
    outer: for (const pollCreatorJid of creators) {
        for (const voterJid of voters) {
            try {
                const vote = baileys.decryptPollVote(update.vote, {
                    pollCreatorJid, pollMsgId: key.id,
                    pollEncKey: Buffer.from(poll.secret, 'base64'), voterJid,
                })
                selected = (vote.selectedOptions || []).map((h) => Buffer.from(h).toString('hex'))
                break outer
            } catch (e) {}
        }
    }
    if (!selected) return
    const chosenIdx = poll.options.findIndex((o) => selected.includes(crypto.createHash('sha256').update(o).digest('hex')))
    const voterId = voters[0] || 'unknown'
    const store = loadJson(TALLY_FILE, { tallies: {} })
    if (!store.tallies) store.tallies = {}
    let tally = store.tallies[key.id]
    if (!tally) {
        tally = { chat: poll.chat, q: poll.q, options: poll.options, correct: poll.correct, voters: {}, at: poll.at || Date.now() }
        store.tallies[key.id] = tally
    }
    if (chosenIdx >= 0) tally.voters[voterId] = chosenIdx
    else delete tally.voters[voterId]
    tally.updatedAt = Date.now()
    const ids = Object.keys(store.tallies).sort((a, b) => (store.tallies[a].at || 0) - (store.tallies[b].at || 0))
    while (ids.length > MAX_TALLIES) delete store.tallies[ids.shift()]
    saveTallies(store)
    console.log('[pollresult] tallied vote poll', key.id, 'voter', voterId, 'chosen', chosenIdx)
}

function countsOf(tally) {
    const counts = tally.options.map(() => 0)
    for (const idx of Object.values(tally.voters || {})) if (counts[idx] !== undefined) counts[idx]++
    return counts
}

const USAGE = '📊 *نتيجة التصويت — بطاقة أصلية*\n\n' +
    '◦ *.pollresult* — نتيجة آخر كويز ديال البوت في هاد المحادثة (بالأصوات الحقيقية)\n' +
    '◦ *.pollresult السؤال؟ | اختيار1=12 | اختيار2=5* — بطاقة مخصصة بالأرقام اللي تعطيها\n\n' +
    'إلا ما كان حتى كويز هنا، كنصيفط بطاقة تجريبية مكتوب عليها (تجربة).'

let handler = async (m, { conn, text }) => {
    const arg = String(text || '').trim()
    if (/^(help|مساعدة)$/i.test(arg)) return m.reply(USAGE)
    try {
        if (arg.includes('|')) {
            const parts = arg.split('|').map((s) => s.trim()).filter(Boolean)
            if (parts.length < 3) return m.reply('🚩 خاص: سؤال | اختيار=عدد | اختيار=عدد. مثال:\n*.pollresult شنو أحسن؟ | أتاي=12 | قهوة=5*')
            const votes = []
            for (const p of parts.slice(1, 13)) {
                const eq = p.lastIndexOf('=')
                const n = eq > 0 ? parseInt(p.slice(eq + 1), 10) : NaN
                if (eq <= 0 || Number.isNaN(n)) return m.reply('🚩 كل اختيار خاصو يكون بهاد الشكل: *الاسم=العدد*')
                votes.push({ optionName: p.slice(0, eq).trim(), optionVoteCount: n })
            }
            await sendPollResult(conn, m.chat, { name: '📊 ' + parts[0], votes, pollType: 0 })
            return
        }
        if (arg) return m.reply(USAGE)
        const store = loadJson(TALLY_FILE, { tallies: {} })
        const mine = Object.values(store.tallies || {})
            .filter((t) => t.chat === m.chat)
            .sort((a, b) => (b.updatedAt || b.at || 0) - (a.updatedAt || a.at || 0))
        if (mine.length) {
            const tally = mine[0]
            const counts = countsOf(tally)
            const total = counts.reduce((a, b) => a + b, 0)
            await sendPollResult(conn, m.chat, {
                name: tally.q,
                votes: tally.options.map((optionName, i) => ({ optionName, optionVoteCount: counts[i] })),
                pollType: 1,
            })
            const winnerIdx = counts.indexOf(Math.max(...counts))
            if (total > 0) {
                await conn.sendMessage(m.chat, {
                    text: '🏆 الأكثر تصويتاً: *' + tally.options[winnerIdx] + '* (' + counts[winnerIdx] + '/' + total + ')' +
                        (tally.correct !== undefined ? '\n✅ الجواب الصحيح: *' + tally.options[tally.correct] + '*' : ''),
                })
            }
            return
        }
        // No real poll here yet — demo sample, clearly labeled.
        await sendPollResult(conn, m.chat, {
            name: '📊 (تجربة) شنو كتفضل؟',
            votes: [
                { optionName: 'أتاي 🍵', optionVoteCount: 12 },
                { optionName: 'قهوة ☕', optionVoteCount: 7 },
                { optionName: 'عصير 🧃', optionVoteCount: 3 },
            ],
            pollType: 0,
        })
    } catch (e) {
        console.log('[pollresult] send failed: ' + (e && e.stack || e))
        return m.reply('❌ ما قدرتش نصيفط بطاقة النتيجة. عاود المحاولة.')
    }
}
handler.before = async (m, { conn } = {}) => {
    try { await tallyVote(m, conn || global.conn) } catch (e) { console.log('[pollresult] tally hook error: ' + (e && e.message)) }
}
handler.help = ['pollresult']
handler.tags = ['airich']
handler.command = /^(pollresult|نتيجة_التصويت)$/i
export default handler
