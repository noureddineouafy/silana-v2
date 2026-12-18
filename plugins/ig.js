import axios from "axios";
import * as cheerio from "cheerio";

class InstaSave {
  constructor() {
    this.types = ["media", "story", "dp"];
    this.client = axios.create({
      baseURL: "https://api.instasave.website",
      method: "POST",
      headers: {
        "sec-ch-ua": '"Chromium";v="127", "Not)A;Brand";v="99", "Microsoft Edge Simulate";v="127", "Lemur";v="127"',
        "Content-Type": "application/x-www-form-urlencoded",
        Referer: "https://instasave.website/",
        "Accept-Language": "id-ID",
        "sec-ch-ua-mobile": "?1",
        "User-Agent": "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0.0.0 Mobile Safari/537.36",
        "sec-ch-ua-platform": '"Android"'
      }
    });
  }

  async req(url, data) {
    try {
      const res = await this.client({ url, data });
      return { success: true, data: res.data };
    } catch (err) {
      return { success: false, message: err.message };
    }
  }

  parse(html) {
    try {
      const clean = (html || "")
        .replace(/loader\['style'\]\['display'\]='none',document\['getElementById'\]\('div_download'\)\['innerHTML'\]='/g, "")
        .replace(/',document\['getElementById'\]\('downloader'\)\['remove'\]\(\),showAd\(\);/g, "")
        .replace(/\\x22/g, '"')
        .replace(/\\x20/g, " ");
      const $ = cheerio.load(clean);
      const results = $(".download-box .download-items")
        .map((_, el) => ({
          thumb: $(el).find(".download-items__thumb img").attr("src") || "",
          download: $(el).find(".download-items__btn a").attr("href") || ""
        }))
        .get();
      return { success: true, results };
    } catch (err) {
      return { success: false, message: err.message, results: [] };
    }
  }

  async download({ url, type = "media" }) {
    const target = url?.trim() || "";
    const actType = type.trim().toLowerCase();
    if (!this.types.includes(actType)) {
      return { success: false, message: `Invalid type: ${actType}`, valid_types: this.types };
    }
    if (!target) return { success: false, message: "URL empty." };

    if (actType === "media" || actType === "story") {
      // FIX 2026-12-15: "story" used to skip SaveReels and go straight to
      // InstaSave (unreachable since 2026-11-26), so every .igstory link
      // failed with "Failed to fetch media" in both bots (seen live on a
      // highlight link). SaveReels verified live on that same link
      // (28 highlight videos returned), so story uses it first too.
      // FIX 2026-12-02: the SaveReels lookup sometimes returns nothing on
      // the first try while bot2 gets the same reel seconds later (seen
      // live 00:19 + 00:22), so retry a few times before falling back.
      // FIX 2026-12-06: all 3 attempts still failed together twice today
      // (socket hang up + cut-off body on 12/6 09:49 and 10:14 UTC) — the
      // egress-proxy bursts outlast a 1.5s spacing, so 5 attempts 2.5s
      // apart to ride out a longer bad window before falling back.
      for (let attempt = 0; attempt < 5; attempt++) {
        const sr = await downloadViaSaveReels(target);
        if (sr.success && sr.results.length) return sr;
        if (attempt < 4) await new Promise(r => setTimeout(r, 2500));
      }
    }

    const res = await this.req(`/${actType}`, `url=${encodeURIComponent(target)}&lang=en`);
    return res.success ? this.parse(res.data) : res;
  }
}

// --- SaveReels source (added 2026-12-01) -----------------------------------
// api.instasave.website has been unreachable from this server since
// 2026-11-26, so media downloads try SaveReels first (same source
// ig-story.js uses, verified working) and fall back to InstaSave.
function decodeSnapToken(link) {
  try {
    const token = link.match(/token=([^&]+)/)?.[1];
    if (!token) return null;
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64').toString('utf8'));
  } catch {
    return null;
  }
}

async function downloadViaSaveReels(url) {
  try {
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
    if (!res.ok) {
      console.error("[IG] SaveReels lookup failed: HTTP", res.status);
      return { success: false, message: `SaveReels HTTP ${res.status}`, results: [] };
    }
    const json = await res.json().catch(() => null);
    if (!json || json.status !== 'ok') {
      console.error("[IG] SaveReels lookup failed: no results");
      return { success: false, message: 'SaveReels returned no results', results: [] };
    }
    const html = String(json.data || '').replace(/\\\//g, '/');
    const links = [...new Set(html.match(/https:\/\/[a-z0-9.-]*snapcdn\.app\/get\?token=[^\s"'<>]+/gi) || [])];
    const results = [];
    const seen = new Set();
    for (const link of links) {
      const data = decodeSnapToken(link);
      const inner = typeof data?.url === 'string' && /^https:\/\//.test(data.url) ? data.url : null;
      const mediaUrl = inner || link;
      if (seen.has(mediaUrl)) continue;
      seen.add(mediaUrl);
      results.push({ thumb: '', download: mediaUrl });
    }
    if (!results.length) console.error("[IG] SaveReels lookup failed: no download links in response");
    return { success: results.length > 0, results };
  } catch (e) {
    console.error("[IG] SaveReels lookup failed:", e.message);
    return { success: false, message: e.message, results: [] };
  }
}

const igApi = new InstaSave();

// Fetch one media file. Chunked parallel Range download (the ytultra
// lesson, verified 2026-12-02): a single long stream through this
// server's egress proxy gets cut mid-body in bursts ('Invalid response
// body ... aborted' — 16 .ig failures in bot2's log, incl. 6 on
// scontent.cdninstagram.com AFTER the 2026-12-06 lookup-retry upgrade,
// because the failure is in this media stage, not the lookup). Short
// 1MB Range chunks survive the bursts: a cut chunk is retried alone
// instead of restarting the whole file. scontent supports Range (206 +
// Accept-Ranges: bytes, verified live 2026-12-06); falls back to a plain
// download when the server ignores Range. Returns { buffer, contentType }
// or null.
async function fetchMedia(link) {
  const CHUNK = 1024 * 1024;
  const PARALLEL = 6;
  const headers = {
    "User-Agent": "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0.0.0 Mobile Safari/537.36",
    Referer: "https://instasave.website/"
  };
  // FIX 2026-12-16: the chunk retry used to cover only the fetch() call;
  // the body was read (arrayBuffer) outside it, so a mid-body proxy cut
  // ('Invalid response body ... aborted', seen live 2026-12-16 on a reel
  // in both bots) threw past the per-chunk retry and killed the whole
  // download. Read + length-check the body inside the retry, exactly
  // like ytultra's proven fetchChunk, with backoff between tries so a
  // proxy burst is ridden out chunk by chunk.
  const fetchChunk = async (start, end, tries = 4) => {
    let lastErr = null;
    for (let i = 0; i < tries; i++) {
      try {
        const res = await fetch(link, {
          signal: AbortSignal.timeout(90000),
          headers: { ...headers, Range: `bytes=${start}-${end}` }
        });
        if (res.status !== 206 && res.status !== 200) throw new Error(`HTTP ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        if (res.status === 206 && buf.length !== end - start + 1) {
          throw new Error(`incomplete chunk (${buf.length}/${end - start + 1})`);
        }
        return { status: res.status, headers: res.headers, buf };
      } catch (e) {
        lastErr = e;
        if (i < tries - 1) await new Promise(r => setTimeout(r, 1500 * (i + 1)));
      }
    }
    throw lastErr || new Error("chunk failed");
  };
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const first = await fetchChunk(0, CHUNK - 1);
      const contentType = first.headers.get("content-type") || "";
      if (first.status === 200) {
        // No range support — plain body (already fully read above).
        return { buffer: first.buf, contentType };
      }
      const cr = first.headers.get("content-range") || "";
      const total = Number((cr.match(/\/(\d+)\s*$/) || [])[1] || 0);
      const parts = [first.buf];
      if (!total) return { buffer: parts[0], contentType };
      const jobs = [];
      for (let start = CHUNK; start < total; start += CHUNK) {
        jobs.push({ start, end: Math.min(start + CHUNK, total) - 1 });
      }
      for (let i = 0; i < jobs.length; i += PARALLEL) {
        const batch = jobs.slice(i, i + PARALLEL);
        const bufs = await Promise.all(batch.map(async (j) => {
          const r = await fetchChunk(j.start, j.end);
          return { start: j.start, buf: r.buf };
        }));
        for (const b of bufs) parts[b.start / CHUNK] = b.buf;
      }
      const buffer = Buffer.concat(parts);
      if (buffer.length !== total) throw new Error(`incomplete download (${buffer.length}/${total})`);
      return { buffer, contentType };
    } catch (e) {
      lastErr = e;
      await new Promise(r => setTimeout(r, 2500));
    }
  }
  console.error("[IG] Failed to fetch media file:", lastErr?.message || "download failed");
  return null;
}

// Detect the download type from the command name used (igdl / igstory / igdp)
const typeFromCommand = (cmd) => {
  if (cmd === "igstory") return "story";
  if (cmd === "igdp") return "dp";
  return "media";
};

let handler = async (m, { conn, args, command, usedPrefix }) => {
  const url = args[0];

  if (!url || !/instagram\.com/i.test(url)) {
    return conn.reply(
      m.chat,
      `📌 *Instagram Downloader*\n\n` +
      `Send an Instagram link to download it.\n\n` +
      `*Usage:*\n` +
      `${usedPrefix}ig <instagram post/reel url>\n` +
      `${usedPrefix}igstory <instagram story url>\n` +
      `${usedPrefix}instagram <instagram profile url>\n\n` +
      `*Example:*\n` +
      `${usedPrefix}ig https://www.instagram.com/reel/xxxxxxx/`,
      m
    );
  }

  await m.react("🕓");

  try {
    const type = typeFromCommand(command);
    const result = await igApi.download({ url, type });

    if (!result.success || !result.results?.length) {
      await m.react("✖️");
      return conn.reply(m.chat, "❌ Failed to fetch media. The link may be invalid, private, or unsupported.", m);
    }

    let sentAny = false;
    for (const item of result.results) {
      if (!item.download) continue;

      let got = await fetchMedia(item.download);
      if (!got) {
        // FIX 2026-12-02: the CDN host SaveReels hands out varies per
        // lookup — sometimes cdn.instasave.website, which aborts through
        // this proxy every time, so retrying the same URL 3x is futile
        // (seen live: .ig failed on a reel while bot2 delivered the same
        // one). One fresh lookup may hand out a working host (e.g. the
        // scontent CDN), so try any new link it returns.
        // FIX 2026-12-02 (2): a fresh lookup can hand out the SAME dead
        // host again (seen live 22:52), so keep looking up until a
        // never-tried link appears, up to 3 lookups.
        const tried = new Set([item.download]);
        for (let look = 0; look < 3 && !got; look++) {
          const fresh = await downloadViaSaveReels(url);
          for (const f of fresh.results || []) {
            if (!f.download || tried.has(f.download)) continue;
            tried.add(f.download);
            got = await fetchMedia(f.download);
            if (got) break;
          }
        }
      }
      if (!got) continue;
      const { buffer, contentType } = got;

      const isVideo = contentType.includes("video") || /\.mp4(\?|$)/i.test(item.download);

      await conn.sendMessage(
        m.chat,
        isVideo
          ? { video: buffer, caption: "✅ Downloaded via Silana Bot" }
          : { image: buffer, caption: "✅ Downloaded via Silana Bot" },
        { quoted: m }
      );
      sentAny = true;
    }

    if (!sentAny) {
      await m.react("✖️");
      return conn.reply(m.chat, "❌ Media was found but couldn't be downloaded from the source. Try again later.", m);
    }

    await m.react("✅");
  } catch (err) {
    console.error("[IG Error]", err.message);
    await m.react("✖️");
    conn.reply(m.chat, `❌ An error occurred: ${err.message}`, m);
  }
};

handler.help = handler.command = ["instagram", "igstory", "ig"];
handler.tags = ["downloader"];
handler.limit = false;

export default handler;
  
