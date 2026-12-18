/*
# Name : Instagram Download (video, image carousel)
# Type : ESM
# Source: SaveReels (savereels.io) — same source ig-story.js uses.
# FIX 2026-12-01: the old source (clipssaver.com API) now answers 403
# "This endpoint is only available from the ClipsSaver app" for every
# request (verified live, browser headers included), so the scraper
# was swapped to SaveReels, verified working the same day.
*/

function decodeSnapToken(link) {
  try {
    const token = link.match(/token=([^&]+)/)?.[1];
    if (!token) return null;
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64').toString('utf8'));
  } catch {
    return null;
  }
}

async function instagramScrape(url) {
  const res = await fetch('https://savereels.io/api/ajaxSearch', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'X-Requested-With': 'XMLHttpRequest',
      Accept: 'application/json, text/plain, */*',
      Referer: 'https://savereels.io/',
      Origin: 'https://savereels.io'
    },
    body: new URLSearchParams({ q: url, v: 'v2' }).toString(),
    signal: AbortSignal.timeout(30000)
  });
  if (!res.ok) throw new Error(`SaveReels HTTP ${res.status}`);
  const json = await res.json().catch(() => null);
  if (!json || json.status !== 'ok') throw new Error('No results returned for this link (it may be private or invalid).');
  const html = String(json.data || '').replace(/\\\//g, '/');

  const links = [...new Set(html.match(/https:\/\/[a-z0-9.-]*snapcdn\.app\/get\?token=[^\s"'<>]+/gi) || [])];
  const items = [];
  const seen = new Set();
  for (const link of links) {
    const data = decodeSnapToken(link);
    const filename = data?.filename || '';
    const ext = (filename.split('.').pop() || '').toLowerCase();
    const inner = typeof data?.url === 'string' && /^https:\/\//.test(data.url) ? data.url : null;
    const mediaUrl = inner || link; // prefer the real Instagram CDN link
    if (seen.has(mediaUrl)) continue;
    if (['mp4', 'mov', 'webm'].includes(ext)) {
      seen.add(mediaUrl);
      items.push({ type: 'video', url: mediaUrl });
    } else if (['jpg', 'jpeg', 'png', 'webp'].includes(ext)) {
      seen.add(mediaUrl);
      items.push({ type: 'image', url: mediaUrl });
    }
  }
  return items;
}

let handler = async (m, { conn, text, usedPrefix, command }) => {
  if (!text) {
    return conn.reply(
      m.chat,
      `📷 *Instagram Downloader*\n\n` +
        `Download Instagram posts, reels, and image carousels directly to WhatsApp.\n\n` +
        `*How to use:*\n` +
        `Send the command followed by an Instagram post/reel link.\n\n` +
        `*Example:*\n` +
        `${usedPrefix + command} https://www.instagram.com/reel/DZ2zV8UhBQZ/\n\n` +
        `*Note:* Carousel posts (multiple photos/videos in one post) will send each item separately.`,
      m
    );
  }

  const url = text.trim();
  if (!/instagram\.com\/(reel|p|tv)\//i.test(url)) {
    return conn.reply(m.chat, "❌ That doesn't look like a valid Instagram post/reel URL. Please send a link like https://www.instagram.com/reel/xxxxxxx/", m);
  }

  await m.react('🕓');

  try {
    const items = await instagramScrape(url);
    if (!items.length) throw new Error('No downloadable media found for this post.');

    let first = true;
    for (const item of items) {
      const caption = first ? '📷 *Instagram Downloader*' : undefined;
      if (item.type === 'video') {
        await conn.sendMessage(m.chat, { video: { url: item.url }, caption }, { quoted: m });
      } else {
        await conn.sendMessage(m.chat, { image: { url: item.url }, caption }, { quoted: m });
      }
      first = false;
    }

    await m.react('✅');
  } catch (e) {
    console.error('[instagram]', e);
    await m.react('❌');
    return conn.reply(m.chat, `❌ Failed to download: ${e.message || 'Unknown error occurred.'}`, m);
  }
};

handler.help = ['igdl'];
handler.command = ['igdl'];
handler.tags = ['downloader'];
handler.limit = false;
export default handler;
