import * as cheerio from 'cheerio';

const mediaRegex = /https?:\/\/(www\.)?mediafire\.com\/(file|folder|download)\/(\w+)/;

let handler = async (m, { conn, text, usedPrefix, command }) => {
	if (!text)
		throw `Example:\n${usedPrefix}${command} https://www.mediafire.com/file/941xczxhn27qbby/GBWA_V12.25FF-By.SamMods-.apk/file`;

	if (!mediaRegex.test(text))
		throw 'Invalid link! Make sure the MediaFire link is correct.';

	try {
		let res = await mediafire(text);

		let caption = `
*💌 Name:* ${res.filename}
*📊 Size:* ${res.sizeReadable}
*🗂️ File Type:* ${res.filetype}
*📦 Mime Type:* ${res.mimetype}
*🔐 Privacy:* ${res.privacy}
*👤 Owner:* ${res.owner_name}
`.trim();

		await m.reply(caption);

		// No direct link (MediaFire's page is Cloudflare-blocked from
		// this server): send the file page so the user can download it
		// in their own browser instead of a dead-end error.
		if (!res.download) {
			await m.reply(
				`⚠️ MediaFire blocks the direct download from this server — open the file page to download it:\n${res.page}`
			);
			return;
		}

		// Download the file here instead of handing Baileys the URL:
		// Baileys fetches URLs with axios, which MediaFire's CDN answers
		// with 403 / socket hang up on this server. Even via fetch the CDN
		// cuts long transfers through the egress proxy (~2-3 MB), so on
		// failure fall back to sending the direct link instead of a
		// dead-end error.
		// A ?dkey= link is an interstitial page, not the file itself —
		// hand it to the user (opens straight into the download in a
		// browser) instead of buffering HTML and sending it as the file.
		if (res.download.includes('dkey=')) {
			await m.reply(`⬇️ Direct download link:\n${res.download}`);
			return;
		}

		let sent = false;
		try {
			const buf = await downloadBufferMF(res.download);
			await conn.sendMessage(
				m.chat,
				{
					document: buf,
					fileName: res.filename,
					mimetype: res.mimetype,
				},
				{ quoted: m }
			);
			sent = true;
		} catch (e) {
			console.error('mediafire download failed:', e.message);
		}
		if (!sent) {
			await m.reply(`⚠️ Could not transfer the file through the bot (MediaFire's CDN cuts the connection from this server). Direct download link:\n${res.download}`);
		}
	} catch (e) {
		console.error(e);
		m.reply('Failed to fetch file from MediaFire.');
	}
};

handler.help = ['mediafire'];
handler.tags = ['downloader'];
handler.command = /^(mediafire|mf)$/i;
handler.limit = false;

export default handler;

async function scrapeDownloadHref(url) {
	// The proxy cuts most page bodies mid-stream, and a completed body
	// can still be a block page without the button. Race several
	// workers, each retrying until it sees a real download href —
	// sequential retries alone failed live runs too often.
	const worker = async () => {
		for (let i = 0; i < 10; i++) {
			try {
				const response = await fetchRetry(url, 3);
				const html = await response.text();
				const $ = cheerio.load(html);
				const href = $('a#downloadButton').attr('href');
				if (href) return href;
			} catch {}
			await new Promise(r => setTimeout(r, 500));
		}
		throw new Error('no download href');
	};
	try {
		return await Promise.any([worker(), worker(), worker(), worker(), worker()]);
	} catch {
		return null;
	}
}

async function fetchRetry(url, attempts = 5) {
	let lastErr;
	for (let i = 0; i < attempts; i++) {
		const ctrl = new AbortController();
		const timer = setTimeout(() => ctrl.abort(), 20000);
		try {
			const res = await fetch(url, {
				signal: ctrl.signal,
				headers: {
					'user-agent': 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Mobile Safari/537.36',
					'referer': 'https://www.mediafire.com/',
				},
			});
			// Buffer the body inside the retry: the proxy often cuts
			// mid-body ('Premature close'), which would otherwise
			// surface later in .json()/.text() with no retry left.
			const body = await res.text();
			clearTimeout(timer);
			return {
				ok: res.ok,
				status: res.status,
				text: async () => body,
				json: async () => JSON.parse(body),
			};
		} catch (e) {
			clearTimeout(timer);
			lastErr = e;
			await new Promise(r => setTimeout(r, 1200));
		}
	}
	throw lastErr || new Error('fetch failed');
}

async function downloadBufferMF(url, attempts = 3) {
	let lastErr;
	for (let i = 0; i < attempts; i++) {
		try {
			const res = await fetch(url, {
				headers: {
					'user-agent': 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Mobile Safari/537.36',
					'referer': 'https://www.mediafire.com/',
				},
			});
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			const buf = Buffer.from(await res.arrayBuffer());
			const expected = parseInt(res.headers.get('content-length') || '0');
			if (expected && buf.length !== expected) throw new Error(`incomplete download (${buf.length}/${expected})`);
			return buf;
		} catch (e) {
			lastErr = e;
			await new Promise(r => setTimeout(r, 2000));
		}
	}
	throw lastErr || new Error('Download failed');
}

async function mediafire(url) {
	const match = mediaRegex.exec(url);

	if (!match) throw 'Invalid URL!';

	const id = match[3];

	// MediaFire's HTML page is Cloudflare-blocked from this server
	// ("Just a moment..." 403), so the download-button scrape fails.
	// The official API still answers — get the file info from it first.
	// The egress proxy kills roughly half of these requests with
	// 'socket hang up', so retry with a browser UA and a timeout
	// instead of failing the whole command on the first cut.
	const infoResponse = await fetchRetry(
		`https://www.mediafire.com/api/1.5/file/get_info.php?response_format=json&quick_key=${id}`,
		5
	);

	const json = await infoResponse.json();

	if (json.response.result !== 'Success')
		throw 'Failed to fetch file information.';

	const info = json.response.file_info;

	const size = parseInt(info.size);
	const ext = info.filename.split('.').pop();

	// Best effort: scrape the page for the direct download link.
	// Null when Cloudflare blocks the page — the caller then falls
	// back to the normal download page link.
	let download = null;
	try {
		// The page body is cut by the proxy most attempts (~1 in 4
		// completes), so scrape with many retries. The button href is
		// usually a ?dkey= interstitial, not the CDN link — follow it
		// once and scrape again for the real download URL.
		let href = await scrapeDownloadHref(url);
		if (href && href.includes('dkey=')) {
			const dkeyUrl = href.startsWith('//') ? 'https:' + href : href;
			const second = await scrapeDownloadHref(dkeyUrl);
			download = second && !second.includes('dkey=')
				? (second.startsWith('//') ? 'https:' + second : second)
				: dkeyUrl;
		} else if (href) {
			download = href.startsWith('//') ? 'https:' + href : href;
		}
	} catch {}

	return {
		filename: info.filename,
		ext: ext,
		size: size,
		sizeReadable: formatBytes(size),
		download: download,
		page: info.links?.normal_download || url,
		filetype: info.filetype,
		mimetype: info.mimetype || `application/${ext}`,
		privacy: info.privacy,
		owner_name: info.owner_name,
	};
}

function formatBytes(bytes, decimals = 2) {
	if (bytes === 0) return '0 Bytes';

	const k = 1024;
	const dm = decimals < 0 ? 0 : decimals;

	const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];

	const i = Math.floor(Math.log(bytes) / Math.log(k));

	return `${parseFloat(
		(bytes / Math.pow(k, i)).toFixed(dm)
	)} ${sizes[i]}`;
}