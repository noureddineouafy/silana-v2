/*
# Feature : Facebook Video Downloader
# Type : ESM Plugin
# Source API : mever.zeabur.app (primary), fget.io + fbdownloader.to (fallbacks)
#
# 2026-12-09 fix: the media URL was handed straight to Baileys, which hung
# ~10 min on a stalled ssscdn.io download then failed with 'socket hang up'
# (and dumped the huge signed URL into the chat). Now the plugin downloads
# the file itself with an idle-stall timeout, tries HD then SD, and falls
# back to fbdownloader.to's direct fbcdn links if fget's CDN stalls.
*/
import axios from 'axios'
import * as cheerio from 'cheerio'

const MAX_VIDEO = 64 * 1024 * 1024
const MAX_AUDIO = 32 * 1024 * 1024
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'

// Stream a URL into a Buffer, aborting if no bytes arrive for idleMs
// (a stalled CDN must fail in seconds, not hang for minutes).
async function downloadBuffer(url, { maxBytes = MAX_VIDEO, idleMs = 20000, totalMs = 240000 } = {}) {
  const ctrl = new AbortController()
  let idle = null
  const arm = () => {
    clearTimeout(idle)
    idle = setTimeout(() => ctrl.abort(new Error('download stalled (no data)')), idleMs)
  }
  const total = setTimeout(() => ctrl.abort(new Error('download timed out')), totalMs)
  arm()
  try {
    const res = await axios.get(url, {
      responseType: 'stream',
      signal: ctrl.signal,
      timeout: 0,
      maxRedirects: 5,
      headers: { 'User-Agent': UA },
      validateStatus: (s) => s >= 200 && s < 300
    })
    const declared = parseInt(res.headers['content-length'] || '0', 10)
    if (declared > maxBytes) throw new Error('file too large (' + Math.round(declared / 1048576) + ' MB)')
    const chunks = []
    let size = 0
    for await (const chunk of res.data) {
      arm()
      size += chunk.length
      if (size > maxBytes) throw new Error('file too large (>' + Math.round(maxBytes / 1048576) + ' MB)')
      chunks.push(chunk)
    }
    const buf = Buffer.concat(chunks)
    if (buf.length < 10240) throw new Error('downloaded file too small (' + buf.length + ' B)')
    // Reject HTML/JSON error pages masquerading as media.
    const head = buf.subarray(0, 64).toString('utf8').trimStart()
    if (head.startsWith('<') || head.startsWith('{')) throw new Error('server returned a web page, not media')
    return buf
  } catch (err) {
    if (ctrl.signal.aborted && ctrl.signal.reason) throw ctrl.signal.reason
    throw err
  } finally {
    clearTimeout(idle)
    clearTimeout(total)
  }
}

const fget = async (url) => {
  const endpoint = 'https://fget.io/process'
  const body = new URLSearchParams({ id: url, locale: 'id' })
  let lastErr = null
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { data: html } = await axios.post(endpoint, body.toString(), {
        headers: {
          'HX-Request': 'true',
          'HX-Trigger': 'form',
          'HX-Target': 'target',
          'HX-Current-URL': 'https://fget.io/id',
          'Content-Type': 'application/x-www-form-urlencoded',
          'Accept': '*/*',
          'Origin': 'https://fget.io',
          'Referer': 'https://fget.io/id',
          'User-Agent': UA
        },
        timeout: 30000
      })
      const $ = cheerio.load(html)
      const result = {
        status: true,
        title: $('.result-title').first().text().trim() || null,
        video: [],
        audio: null
      }
      $('a.download-result').each((_, el) => {
        const a = $(el)
        const href = a.attr('href')
        if (!href || !/^https?:\/\//.test(href)) return
        const type = a.hasClass('hd') ? 'hd' : a.hasClass('sd') ? 'sd' : a.hasClass('mp3') ? 'mp3' : 'unknown'
        const item = { type, url: href }
        if (type === 'mp3') result.audio = item
        else result.video.push(item)
      })
      return result
    } catch (err) {
      lastErr = err
    }
  }
  throw lastErr
}

// Primary source (same API .alldownload uses): returns direct fbcdn links
// that actually download from this server (verified 2026-12-09: HD 4.3 MB
// for the link that stalled on fget's ssscdn CDN).
async function meverCandidates(fbUrl) {
  const { data } = await axios.get('https://mever.zeabur.app/api/fb', {
    params: { url: fbUrl, quality: '720p', type: 'video' },
    headers: { 'X-Package-Name': 'com.dapascript.mever', 'User-Agent': 'okhttp/4.11.0' },
    timeout: 45000
  })
  const d = (data && data.data) || data
  const arr = Array.isArray(d) ? d : [d]
  const out = []
  for (const x of arr) {
    const url = x && (x.url || x.download_url || x.video_url)
    if (url && /^https?:\/\//.test(url)) out.push({ quality: x.quality || '', url })
  }
  // HD first, then SD.
  return out.sort((a, b) => (/hd/i.test(b.quality) ? 1 : 0) - (/hd/i.test(a.quality) ? 1 : 0))
}

// Fallback source (same one .facebook uses): returns direct fbcdn links.
async function fbdownloaderCandidatesOnce(fbUrl) {
  const { data: html } = await axios.get('https://fbdownloader.to/id', {
    headers: { 'User-Agent': UA, 'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8' },
    timeout: 30000
  })
  const match = html.match(/k_exp="(.*?)".*?k_token="(.*?)"/s)
  if (!match) throw new Error('fallback token not found')
  const payload = new URLSearchParams({
    k_exp: match[1], k_token: match[2], p: 'home', q: fbUrl, lang: 'id', v: 'v2', W: ''
  })
  const { data } = await axios.post('https://fbdownloader.to/api/ajaxSearch', payload, {
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'User-Agent': UA,
      'X-Requested-With': 'XMLHttpRequest',
      'Origin': 'https://fbdownloader.to',
      'Referer': 'https://fbdownloader.to/id'
    },
    timeout: 30000
  })
  const page = (data && data.data) || ''
  const out = []
  const re = /<td class="video-quality">(.*?)<\/td>[\s\S]*?(?:href="(.*?)"|data-videourl="(.*?)")/g
  let m
  while ((m = re.exec(page)) !== null) {
    const quality = m[1].trim()
    const url = m[2] || m[3]
    if (!url || !/^https?:\/\//.test(url) || /kbps/i.test(quality)) continue
    const q = parseInt(quality, 10) || 0
    // Prefer direct fbcdn links near 720p (good quality, sane size);
    // proxied snapcdn links only as a last resort.
    const score = Math.abs((q || 360) - 720) + (/fbcdn\.net/.test(url) ? 0 : 1000)
    out.push({ quality, url, score })
  }
  return out.sort((a, b) => a.score - b.score)
}

async function fbdownloaderCandidates(fbUrl) {
  let lastErr = null
  for (let attempt = 0; attempt < 2; attempt++) {
    try { return await fbdownloaderCandidatesOnce(fbUrl) } catch (e) { lastErr = e }
  }
  throw lastErr
}

const isFbUrl = (str = '') => /facebook\.com|fb\.watch/i.test(str)
const cleanErr = (err) => String((err && err.message) || err).replace(/https?:\/\/\S+/g, '<link>').slice(0, 200)

let handler = async (m, { conn, text, usedPrefix, command }) => {
  if (!text || !isFbUrl(text)) {
    const guide = `
📥 *Facebook Video Downloader*

This feature downloads a video from a public Facebook post, reel, or share link, and sends it back to you here in chat — no need to open Facebook or use a third-party website.

*How to use:*
1. Open Facebook and copy the link of the video/reel you want (Share > Copy Link).
2. Send:
   \`${usedPrefix + command} <facebook_link>\`

*Example:*
${usedPrefix + command} https://www.facebook.com/share/r/184NbDt7Lw/

⚠️ Note: the video/post must be public. Private or friends-only content can't be fetched.
`.trim()
    return conn.reply(m.chat, guide, m)
  }

  const link = text.trim()
  try {
    await conn.sendMessage(m.chat, { react: { text: '⏳', key: m.key } })

    let title = null
    let audioUrl = null
    let videoBuf = null
    let lastErr = null
    const tryCandidates = async (label, urls, idleMs) => {
      for (const url of urls) {
        try {
          videoBuf = await downloadBuffer(url, { idleMs })
          return true
        } catch (e) {
          lastErr = e
          console.error('[fb]', label, 'download failed:', cleanErr(e))
        }
      }
      return false
    }

    // 1) mever (direct fbcdn links, verified working from this server)
    try {
      const cands = await meverCandidates(link)
      await tryCandidates('mever', cands.map((c) => c.url), 20000)
    } catch (e) {
      lastErr = e
      console.error('[fb] mever resolve failed:', cleanErr(e))
    }

    // 2) fget.io (its CDN stalled 2026-12-09; idle timeout fails it fast)
    if (!videoBuf) {
      try {
        const result = await fget(link)
        title = result.title
        if (result.audio) audioUrl = result.audio.url
        const ordered = [
          ...result.video.filter((v) => v.type === 'hd'),
          ...result.video.filter((v) => v.type !== 'hd')
        ]
        const urls = [...new Set(ordered.map((v) => v.url))]
        await tryCandidates('fget', urls, 15000)
      } catch (e) {
        lastErr = e
        console.error('[fb] fget resolve failed:', cleanErr(e))
      }
    }

    // 3) fbdownloader.to
    if (!videoBuf) {
      try {
        const alt = await fbdownloaderCandidates(link)
        await tryCandidates('fbdownloader', alt.slice(0, 4).map((c) => c.url), 20000)
      } catch (e) {
        lastErr = e
        console.error('[fb] fbdownloader resolve failed:', cleanErr(e))
      }
    }

    if (!videoBuf) throw lastErr || new Error('No downloadable media found for this link.')

    const caption = title && !/^facebook\.*$/i.test(title) ? `🎬 *${title}*` : '🎬 Here is your video'
    await conn.sendMessage(m.chat, { video: videoBuf, caption, mimetype: 'video/mp4' }, { quoted: m })

    // Audio-only version is a bonus: never fail the command over it.
    if (audioUrl) {
      try {
        const audioBuf = await downloadBuffer(audioUrl, { maxBytes: MAX_AUDIO, idleMs: 10000, totalMs: 90000 })
        await conn.sendMessage(m.chat, { audio: audioBuf, mimetype: 'audio/mpeg' }, { quoted: m })
      } catch (e) {
        console.error('[fb] audio bonus failed:', cleanErr(e))
      }
    }

    await conn.sendMessage(m.chat, { react: { text: '✅', key: m.key } })
  } catch (err) {
    console.error('[fb] error:', cleanErr(err))
    try { await conn.sendMessage(m.chat, { react: { text: '❌', key: m.key } }) } catch (e) {}
    conn.reply(m.chat, `❌ Failed to download: ${cleanErr(err)}\nPlease try again in a moment — the link must be public.`, m)
  }
}

handler.help = ['fb']
handler.command = ['fb']
handler.tags = ['downloader']
handler.limit = false
export default handler
