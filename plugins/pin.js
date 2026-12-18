// instagram.com/noureddine_ouafy
//scrape by SaaOffc
// 2026-12-13: patient download — snappin.app file fetch kept dying with
// "Premature close" through the egress proxy when sendFile fetched the URL
// itself. Now we download the buffer ourselves with stepped retries,
// alternating axios/fetch, and only then hand the buffer to sendFile.
import axios from 'axios'
import * as cheerio from 'cheerio'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36'
const sleep = ms => new Promise(r => setTimeout(r, ms))
const isTransient = e => /premature close|aborted|socket hang up|econnreset|etimedout|network|fetch failed|invalid response body|background_preparation|http 5\d\d|status code 5\d\d|status code 429|429/i.test(String(e?.message || e || ''))

async function fetchBufferOnce(url, useAxios) {
  if (useAxios) {
    const res = await axios.get(url, {
      responseType: 'arraybuffer',
      timeout: 60000,
      maxRedirects: 5,
      headers: { 'User-Agent': UA, Referer: 'https://snappin.app/' },
      validateStatus: s => s >= 200 && s < 400
    })
    return Buffer.from(res.data)
  }
  const res = await fetch(url, {
    signal: AbortSignal.timeout(60000),
    headers: { 'User-Agent': UA, Referer: 'https://snappin.app/' }
  })
  if (!res.ok) throw new Error('HTTP ' + res.status)
  return Buffer.from(await res.arrayBuffer())
}

async function downloadPatient(url, label = 'file') {
  const delays = [0, 3000, 6000, 10000, 15000, 20000, 25000]
  let lastErr
  for (let i = 0; i < delays.length; i++) {
    if (delays[i]) await sleep(delays[i])
    try {
      const buf = await fetchBufferOnce(url, i % 2 === 0)
      if (buf && buf.length > 1024) return buf
      throw new Error('empty download')
    } catch (e) {
      lastErr = e
      console.error(`[pin] ${label} download attempt ${i + 1}/${delays.length} failed:`, e?.message || e)
      if (!isTransient(e) && !/empty/.test(String(e?.message))) break
    }
  }
  throw lastErr || new Error('download failed')
}

async function withRetry(fn, label) {
  const delays = [0, 3000, 7000, 12000]
  let lastErr
  for (let i = 0; i < delays.length; i++) {
    if (delays[i]) await sleep(delays[i])
    try { return await fn() } catch (e) {
      lastErr = e
      console.error(`[pin] ${label} attempt ${i + 1} failed:`, e?.message || e)
      if (!isTransient(e)) break
    }
  }
  throw lastErr
}

let handler = async (m, { conn, args }) => {
  const url = args[0]
  if (!url) return m.reply('📌 أرسل رابط منشور Pinterest مثل:\n.pin https://pin.it/xxxx')

  const result = await snappinDownload(url)
  if (!result.status) return m.reply('❌ تعذّر تحميل المحتوى من Pinterest هذه المرة: ' + result.message + '\nحاول مجددًا بعد قليل.')

  const mediaUrl = result.video || result.image
  if (!mediaUrl) return m.reply('❌ لم يتم العثور على صورة أو فيديو في هذا الرابط.')

  try {
    const buf = await downloadPatient(mediaUrl, result.video ? 'video' : 'image')
    if (result.video) {
      await conn.sendFile(m.chat, buf, 'video.mp4', '🎥 تم تحميل الفيديو من Pinterest', m)
    } else {
      await conn.sendFile(m.chat, buf, 'image.jpg', '🖼️ تم تحميل الصورة من Pinterest', m)
    }
  } catch (e) {
    console.error('[pin] final download failed:', e?.message || e)
    m.reply('❌ انقطع تنزيل الملف من خادم Pinterest رغم إعادة المحاولة مرارًا. حاول مجددًا بعد قليل.')
  }
}

handler.help = ['pin']
handler.command = ['pin']
handler.tags = ['downloader']
handler.limit = false
export default handler

// ===== 🔽 FUNCTION: Snappin Scraper
export async function snappinDownload(pinterestUrl) {
  try {
    const { csrfToken, cookies } = await withRetry(getSnappinToken, 'token')

    const postRes = await withRetry(() => axios.post(
      'https://snappin.app/',
      { url: pinterestUrl },
      {
        timeout: 45000,
        headers: {
          'Content-Type': 'application/json',
          'x-csrf-token': csrfToken,
          Cookie: cookies,
          Referer: 'https://snappin.app',
          Origin: 'https://snappin.app',
          'User-Agent': UA
        }
      }
    ), 'post')

    const $ = cheerio.load(postRes.data)
    const thumb = $('img').attr('src')

    const downloadLinks = $('a.button.is-success')
      .map((_, el) => $(el).attr('href'))
      .get()

    let videoUrl = null
    let imageUrl = null

    for (const link of downloadLinks) {
      const fullLink = link.startsWith('http') ? link : 'https://snappin.app' + link

      const head = await axios.head(fullLink, { timeout: 20000, headers: { 'User-Agent': UA } }).catch(() => null)
      const contentType = head?.headers?.['content-type'] || ''

      if (link.includes('/download-file/')) {
        if (contentType.includes('video')) {
          videoUrl = fullLink
        } else if (contentType.includes('image')) {
          imageUrl = fullLink
        } else if (!videoUrl && !imageUrl) {
          // HEAD gave no usable type (proxy cut): keep as candidate,
          // the patient download will fetch the real bytes anyway.
          imageUrl = fullLink
        }
      } else if (link.includes('/download-image/')) {
        imageUrl = fullLink
      }
    }

    return {
      status: true,
      thumb,
      video: videoUrl,
      image: videoUrl ? null : imageUrl
    }

  } catch (err) {
    return {
      status: false,
      message: err?.response?.data?.message || err.message || 'Unknown Error'
    }
  }
}

async function getSnappinToken() {
  const { headers, data } = await axios.get('https://snappin.app/', { timeout: 30000, headers: { 'User-Agent': UA } })
  const cookies = (headers['set-cookie'] || []).map(c => c.split(';')[0]).join('; ')
  const $ = cheerio.load(data)
  const csrfToken = $('meta[name="csrf-token"]').attr('content')
  return { csrfToken, cookies }
}
