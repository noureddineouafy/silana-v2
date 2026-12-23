// .inkdraw — reply to a photo and it is redrawn as an ink sketch in a
// short timelapse video (dark strokes appear first, then the shading).
// Fully local and free: ffmpeg pencil-sketch blend + luminance reveal.
// Requires ffmpeg and ffprobe on PATH.
// English-only command and replies.
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import crypto from 'node:crypto'
import path from 'node:path'
import { acquireHeavy, heavyWaitReply } from '../lib/heavyqueue.js'

function run(cmd, args, ms) {
    return new Promise((resolve, reject) => {
        execFile(cmd, args, { timeout: ms || 90000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
            if (err) { err.stderr = stderr; reject(err) } else resolve(stdout || '')
        })
    })
}

// Atomic cross-bot claim: only one of the two bots answers a message.
function claimOnce(m, name, text) {
    try {
        let id = String((m.key && m.key.id) || '').replace(/[^A-Za-z0-9_-]/g, '')
        if (!id) id = crypto.createHash('sha1').update('chat:' + m.chat + '|sender:' + m.sender + '|' + ((text || '').trim() || 'inkdraw')).digest('hex')
        const dir = path.join(process.env.SILANA_SHARED_DIR || path.join(process.cwd(), 'data'), 'claims', name)
        fs.mkdirSync(dir, { recursive: true })
        try { fs.mkdirSync(path.join(dir, id)); return true } catch (e) {
            try {
                const st = fs.statSync(path.join(dir, id))
                if (Date.now() - st.mtimeMs > 15 * 60 * 1000) {
                    fs.rmdirSync(path.join(dir, id))
                    fs.mkdirSync(path.join(dir, id))
                    return true
                }
            } catch (e2) {}
            return false
        }
    } catch (e) { return true }
}

const MAX_BYTES = 16 * 1024 * 1024
const MAX_SIDE = 720

let handler = async (m, { conn, text }) => {
    if (!claimOnce(m, 'inkdraw', text)) return
    const q = m.quoted ? m.quoted : m
    const mime = ((q.msg || q).mimetype || q.mimetype || '')
    if (!/^image\//.test(mime)) {
        return m.reply('🖋️ *Ink Draw*\n\nReply to a photo with `.inkdraw` and it comes back as an ink sketch being drawn in a short timelapse video.\n\n▸ `.inkdraw` — reply to any photo\n▸ Photos larger than 720px are downsized first\n▸ Limit: 16MB')
    }
    const raceDl = (p) => Promise.race([Promise.resolve(p), new Promise((_, rej) => setTimeout(() => rej(new Error('download timeout')), 45000))])
    let media
    try { media = await raceDl(q.download()) } catch (e) {}
    if (!media?.length) { try { media = await raceDl(conn.downloadMediaMessage(q)) } catch (e) {} }
    if (!media?.length) return m.reply('❌ Could not download the photo, please try again.')
    if (media.length > MAX_BYTES) return m.reply('❌ Photo too large (limit 16MB).')

    const dir = path.join(process.cwd(), 'tmp', 'inkdraw')
    try { fs.mkdirSync(dir, { recursive: true }) } catch (e) {}
    const stamp = Date.now() + '-' + Math.floor(Math.random() * 1e6)
    const inF = path.join(dir, 'in' + stamp + '.img')
    const outF = path.join(dir, 'out' + stamp + '.mp4')
    let release = null
    try { release = await acquireHeavy('inkdraw', { onWait: heavyWaitReply((t) => m.reply(t)) }) }
    catch (e) { return m.reply('⏳ The wait got too long — a heavy job is running now, please try again shortly.') }
    try {
        fs.writeFileSync(inF, media)
        // Probe real dimensions; reject non-images and note downsizing.
        let w = 0, h = 0
        try {
            const out = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', inF], 20000)
            const parts = String(out).trim().split(',').map(Number)
            w = parts[0] || 0; h = parts[1] || 0
        } catch (e) {}
        if (!w || !h) return m.reply('❌ That file does not look like a readable photo.')
        const downsized = Math.max(w, h) > MAX_SIDE
        // Pencil-sketch blend, then a luminance reveal: darkest ink first.
        const fc = "[0:v]scale='min(" + MAX_SIDE + ",iw)':'-2',format=gray,split[a][b];" +
            "[b]negate,gblur=sigma=10[inv];" +
            "[a][inv]blend=all_mode=dodge,eq=contrast=1.7:brightness=-0.14,format=yuv420p," +
            "geq=lum='if(lt(lum(X,Y),255*sqrt(min(T,5.5)/5.5)),lum(X,Y),255)':cb=128:cr=128[v]"
        await run('ffmpeg', ['-y', '-v', 'error', '-loop', '1', '-framerate', '12', '-t', '7', '-i', inF,
            '-filter_complex', fc, '-map', '[v]', '-r', '12', '-an',
            '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
            '-movflags', '+faststart', outF], 90000)
        // Verify the generated media before sending: real H.264, even dims.
        const probe = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
            '-show_entries', 'stream=codec_name,width,height', '-of', 'csv=p=0', outF], 20000)
        const [codec, ow, oh] = String(probe).trim().split(',')
        if (codec !== 'h264' || Number(ow) % 2 || Number(oh) % 2) throw new Error('bad output probe: ' + probe)
        const buf = fs.readFileSync(outF)
        if (!buf.length) throw new Error('empty output')
        const caption = '🖋️ Ink drawing ready!' + (downsized ? '\n(Photo was downsized to 720px for the drawing.)' : '')
        await conn.sendMessage(m.chat, { video: buf, caption, mimetype: 'video/mp4' }, { quoted: m })
    } catch (e) {
        console.error('[inkdraw]', e?.message || e)
        return m.reply('❌ The ink drawing failed, please try another photo.')
    } finally {
        if (release) release()
        try { fs.unlinkSync(inF) } catch (e) {}
        try { fs.unlinkSync(outF) } catch (e) {}
    }
}
handler.help = ['inkdraw']
handler.tags = ['editor']
handler.command = /^inkdraw$/i
export default handler
