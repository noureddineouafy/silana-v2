/*
Facebook Downloader
Scrape Source: https://whatsapp.com/channel/0029VbBJKfE0gcfCAJZEVh3R/125
*/
import axios from "axios";

async function getToken() {
  const url = "https://fbdownloader.to/id";
  const { data: html } = await axios.get(url, {
    timeout: 30000,
    headers: {
      "User-Agent": "Mozilla/5.0",
      "Accept-Language": "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7"
    }
  });

  const regex = /k_exp="(.*?)".*?k_token="(.*?)"/s;
  const match = html.match(regex);
  if (!match) throw new Error("Token not found");

  return {
    k_exp: match[1],
    k_token: match[2]
  };
}

async function fbDownloader(fbUrl) {
  const { k_exp, k_token } = await getToken();

  const payload = new URLSearchParams({
    k_exp,
    k_token,
    p: "home",
    q: fbUrl,
    lang: "id",
    v: "v2",
    W: ""
  });

  const { data } = await axios.post(
    "https://fbdownloader.to/api/ajaxSearch",
    payload,
    {
      timeout: 30000,
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        "User-Agent": "Mozilla/5.0",
        "X-Requested-With": "XMLHttpRequest",
        "Origin": "https://fbdownloader.to",
        "Referer": "https://fbdownloader.to/id"
      }
    }
  );

  if (!data || !data.data) throw new Error("Failed to retrieve video data");

  const html = data.data;
  const results = [];

  const rowRegex =
    /<td class="video-quality">(.*?)<\/td>[\s\S]*?(?:href="(.*?)"|data-videourl="(.*?)")/g;

  let match;
  while ((match = rowRegex.exec(html)) !== null) {
    const quality = match[1].trim();
    const url = match[2] || match[3];
    if (quality && url && /^https?:\/\//.test(url) && !/kbps/i.test(quality))
      results.push({ quality, url });
  }

  // Prefer direct fbcdn links near 720p; proxied links last (2026-12-09).
  return results.sort((a, b) => {
    const score = (r) =>
      Math.abs((parseInt(r.quality, 10) || 360) - 720) +
      (/fbcdn\.net/.test(r.url) ? 0 : 1000);
    return score(a) - score(b);
  });
}

let handler = async (m, { conn, text }) => {
  if (!text)
    return m.reply(
      "Please enter a Facebook link first, for example:\n.facebook https://facebook.com/..."
    );

  try {
    const results = await fbDownloader(text);

    if (!results.length)
      return m.reply("❌ No video found.");

    let buffer = null;
    let used = null;
    let lastErr = null;
    for (const r of results.slice(0, 4)) {
      try {
        const { data } = await axios.get(r.url, {
          responseType: "arraybuffer",
          timeout: 120000,
          maxContentLength: 64 * 1024 * 1024,
          headers: { "User-Agent": "Mozilla/5.0" }
        });
        const buf = Buffer.from(data);
        if (buf.length < 10240) throw new Error("downloaded file too small");
        const head = buf.subarray(0, 64).toString("utf8").trimStart();
        if (head.startsWith("<") || head.startsWith("{"))
          throw new Error("server returned a web page, not media");
        buffer = buf;
        used = r;
        break;
      } catch (e) {
        lastErr = e;
      }
    }
    if (!buffer) throw lastErr || new Error("download failed");

    await conn.sendMessage(
      m.chat,
      {
        video: buffer,
        caption: `📥 Downloaded from Facebook\nQuality: ${used.quality}`
      },
      { quoted: m }
    );
  } catch (e) {
    m.reply("❌ Failed to download video: " + String(e.message || e).replace(/https?:\/\/\S+/g, "<link>").slice(0, 200));
  }
};

handler.help = ["facebook"];
handler.tags = ["downloader"];
handler.command = ["facebook"];
handler.limit = false;

export default handler;
