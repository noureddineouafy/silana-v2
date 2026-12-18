import axios from 'axios';
import * as cheerio from 'cheerio'
let handler = async (m, { conn, text }) => {
    if (!text) return m.reply('Please provide an APK URL or an app name to search.');

    try {
        const input = text.trim();

        // Not a URL: treat the input as an app-name search (same search as
        // .apkdogsearch) instead of throwing 'Invalid URL'.
        if (!/^https?:\/\//i.test(input)) {
            const results = await apkdogSearch(input, 3);
            if (results.length === 0) return m.reply('No results found.');

            let message = 'Search Results:\n\n';
            results.forEach((result, index) => {
                message += `*${index + 1}. ${result.appName}*\n`;
                message += `- Version: ${result.appVersion}\n`;
                message += `- Rating: ${result.ratingCount}\n`;
                message += `- Updated: ${result.publishedDate}\n`;
                message += `- Size: ${result.details?.appSize || 'N/A'}\n`;
                message += `- Developer: ${result.details?.devName || 'N/A'}\n`;
                message += `- Download: ${result.appUrl}\n\n`;
            });
            return m.reply(message);
        }

        const results = await apkdogDownload(input);

        if (results.length > 0) {
            m.reply(JSON.stringify(results, null, 2));
        } else {
            m.reply('No download links found.');
        }
    } catch (error) {
        console.log(error);
        m.reply('Error: ' + error.message);
    }
};

handler.help = handler.command = ['apkdog'];
handler.tags = ['downloader'];
export default handler;

// fetch with retries — axios requests to apk.dog get reset by this
// server's egress proxy ('socket hang up' / ECONNRESET), while fetch
// through the global dispatcher completes (same fix as .ig).
async function fetchText(url, attempts = 3) {
    let lastErr;
    for (let i = 0; i < attempts; i++) {
        try {
            const res = await fetch(url, {
                headers: {
                    'user-agent': 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Mobile Safari/537.36',
                    'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                },
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return await res.text();
        } catch (e) {
            lastErr = e;
            await new Promise(r => setTimeout(r, 2000));
        }
    }
    throw lastErr || new Error('Fetch failed');
}

// Same search as plugins/apkdogsearch.js (kept local so this plugin stays
// self-contained): queries https://apk.dog/search/<query> and enriches the
// top results with size/developer details from each app page.
async function apkdogSearch(query, limit = 3) {
    let html = await fetchText(`https://apk.dog/search/${encodeURIComponent(query)}`);
    let $ = cheerio.load(html);

    let results = [];
    $("div.wrap ul.apps_list li.item").each(function () {
        let title = $(this).find("a.app_link div.app_name").text().trim();
        let version = $(this).find("div.bottom_block div.version").text().trim().replace("version: ", "");
        let rating = $(this).find("div.bottom_block div.raging").text().trim().replace("rating: ★", "");
        let updated = $(this).find("div.bottom_block div.date").text().trim().replace("update: ", "");
        let icon = $(this).find("div.app_icon a img").attr("src");
        let url = $(this).find("a.app_link").attr("href");

        results.push({
            appName: title,
            appVersion: version,
            ratingCount: rating,
            publishedDate: updated,
            appIcon: icon,
            appUrl: url,
        });
    });

    for (let result of results.slice(0, limit)) {
        try {
            let page = await fetchText(result.appUrl);
            let $$ = cheerio.load(page);
            let details = {};
            $$('div.full ul.file_info li').each((i, element) => {
                const key = $$(element).find('div').text().trim();
                const value = $$(element).contents().not($$(element).find('div')).text().trim();
                if (key === 'Size') {
                    details.appSize = value;
                } else if (key === 'Developer') {
                    details.devName = value;
                }
            });
            result.details = details;
        } catch (error) {
            console.error(`Error fetching details for ${result.appName}: ${error.message}`);
        }
    }

    return results.slice(0, limit);
}

async function apkdogDownload(appUrl) {
    try {
        const { data } = await axios.get(appUrl);
        const $ = cheerio.load(data);
        const results = [];

        const downloadLinks = $('.dwn_btn_wrap a.dwn1');

        for (let index = 0; index < downloadLinks.length; index++) {
            const element = downloadLinks[index];
            const downloadUrl = $(element).attr('href');
            const appSize = $(element).find('span').text().trim().replace('Downloadfree', '');

            try {
                const downloadPage = await axios.get(downloadUrl);
                const $$ = cheerio.load(downloadPage.data);
                const downloadApp = $$('div.dwn_up.top1 .dwn_btn_wrap a.dwn1').attr('href');

                results.push({
                    appSize,
                    downloadUrl,
                    downloadApp
                });
            } catch (errorFetch) {
                console.log(errorFetch);
                throw new Error('Error fetching downloadUrl: ' + errorFetch.message);
            }
        }

        return results;
    } catch (error) {
        console.log(error);
        throw new Error('Error: ' + error.message);
    }
}
