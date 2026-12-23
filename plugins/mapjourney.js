// .mapjourney [tools] — needs: sharp (npm), ffmpeg + ffprobe + curl on PATH.
// .mapjourney <city1> -> <city2> — animated route line drawn on a real map.
// Geocoding: free Open-Meteo. Tiles: OpenStreetMap standard (© OpenStreetMap contributors),
// cached locally. CARTO light_all proved near-blank at mid zooms. Local canvas/SVG render + ffmpeg.
import { execFile } from 'node:child_process'
import fs from 'fs'
import crypto from 'crypto'
import path from 'path'
import { acquireHeavy, heavyWaitReply } from '../lib/heavyqueue.js'

function run(cmd, args, ms) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: Math.round(ms), maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) { err.stderr = stderr; reject(err) } else resolve(stdout || '')
    })
  })
}
function claimOnce(m, name, text) {
  try {
    let id = String((m.key && m.key.id) || '').replace(/[^A-Za-z0-9_-]/g, '')
    if (!id) id = crypto.createHash('sha1').update('chat:' + m.chat + '|sender:' + m.sender + '|' + ((text || '').trim() || name)).digest('hex')
    const dir = path.join(process.env.SILANA_CLAIMS_DIR || path.join(process.cwd(), 'tmp', 'silana-claims'), name) // two-instance users: point SILANA_CLAIMS_DIR at a shared folder
    fs.mkdirSync(dir, { recursive: true })
    try { fs.mkdirSync(path.join(dir, id)); return true } catch (e) {
      try {
        const st = fs.statSync(path.join(dir, id))
        if (Date.now() - st.mtimeMs > 15 * 60 * 1000) {
          fs.rmdirSync(path.join(dir, id)); fs.mkdirSync(path.join(dir, id)); return true
        }
      } catch (e2) {}
      return false
    }
  } catch (e) { return true }
}
function curlGet(url, ms) {
  return new Promise((resolve, reject) => {
    execFile('curl', ['-sL', '--retry', '2', '--max-time', String(Math.ceil(ms / 1000)),
      '-A', 'SilanaBot/2.0 (WhatsApp bot; mapjourney)', url],
      { timeout: Math.round(ms + 8000), maxBuffer: 8 * 1024 * 1024, encoding: 'buffer' },
      (err, stdout) => err ? reject(err) : resolve(stdout))
  })
}

const SIZE = 640, FRAMES = 72, FPS = 12
const TILE_DIR = process.env.SILANA_TILE_CACHE || path.join(process.cwd(), 'tmp', 'mapjourney-tiles')

async function geocode(q) {
  const url = 'https://geocoding-api.open-meteo.com/v1/search?name=' +
    encodeURIComponent(q) + '&count=5&language=en'
  const j = JSON.parse((await curlGet(url, 15000)).toString('utf8'))
  const all = j.results || []
  const ma = all.filter((r) => r.country_code === 'MA')
  const best = (ma.length ? ma : all).sort((a, b) => (b.population || 0) - (a.population || 0))[0]
  if (!best) return null
  return { lat: best.latitude, lon: best.longitude, name: best.name, country: best.country || '' }
}

function haversine(a, b) {
  const R = 6371, dLat = (b.lat - a.lat) * Math.PI / 180, dLon = (b.lon - a.lon) * Math.PI / 180
  const s = Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(s))
}

// Web-mercator world pixel coords at zoom z
function project(lat, lon, z) {
  const scale = 256 * Math.pow(2, z)
  const x = (lon + 180) / 360 * scale
  const sinLat = Math.sin(Math.max(-85, Math.min(85, lat)) * Math.PI / 180)
  const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale
  return { x, y }
}

async function tileLooksReal(buf) {
  // Reject near-blank white tiles (CARTO fallback / failed renders).
  // Real OSM ocean is blue, land has roads/labels — both vary.
  try {
    const sharp = (await import('sharp')).default
    const st = await sharp(buf).stats()
    const mean = st.channels.slice(0, 3).reduce((s, c) => s + c.mean, 0) / 3
    const stdev = st.channels.slice(0, 3).reduce((s, c) => s + c.stdev, 0) / 3
    return !(mean > 240)
  } catch (e) { return false }
}

async function fetchTile(z, x, y) {
  const n = Math.pow(2, z)
  x = ((x % n) + n) % n
  if (y < 0 || y >= n) return null
  const file = path.join(TILE_DIR, 'osm-' + z + '-' + x + '-' + y + '.png')
  try {
    const b = fs.readFileSync(file)
    if (b.length > 50 && await tileLooksReal(b)) return b
    fs.unlinkSync(file) // blank cached tile: purge, refetch below
  } catch (e) {}
  // OSM standard first: roads/labels/coast visible. CARTO light_all tiles
  // were near-white (2049B identical) at zoom 9 — user saw no map.
  const sub = 'abc'[(x + y) % 3]
  const urls = [
    'https://' + sub + '.tile.openstreetmap.org/' + z + '/' + x + '/' + y + '.png',
    'https://tile.openstreetmap.org/' + z + '/' + x + '/' + y + '.png',
    'https://a.tile.openstreetmap.org/' + z + '/' + x + '/' + y + '.png',
    'https://b.tile.openstreetmap.org/' + z + '/' + x + '/' + y + '.png',
    'https://c.tile.openstreetmap.org/' + z + '/' + x + '/' + y + '.png',
  ]
  let buf = null
  for (const url of urls) {
    try {
      const b = await curlGet(url, 15000)
      if (b && b.length > 50 && b[0] === 0x89 && await tileLooksReal(b)) { buf = b; break }
    } catch (e) {}
  }
  if (!buf) throw new Error('tile fetch failed ' + z + '/' + x + '/' + y)
  try { fs.mkdirSync(TILE_DIR, { recursive: true }); fs.writeFileSync(file, buf) } catch (e) {}
  return buf
}

async function baseMap(sharp, a, b) {
  // pick zoom so both points fit with padding
  let z = 3, pa, pb
  for (let zz = 12; zz >= 2; zz--) {
    pa = project(a.lat, a.lon, zz); pb = project(b.lat, b.lon, zz)
    if (Math.abs(pa.x - pb.x) < SIZE * 0.62 && Math.abs(pa.y - pb.y) < SIZE * 0.62) { z = zz; break }
    z = zz
  }
  pa = project(a.lat, a.lon, z); pb = project(b.lat, b.lon, z)
  const cx = (pa.x + pb.x) / 2, cy = (pa.y + pb.y) / 2
  const left = cx - SIZE / 2, top = cy - SIZE / 2
  const tx0 = Math.floor(left / 256), ty0 = Math.floor(top / 256)
  const comps = []
  let ok = 0, total = 0
  for (let ty = ty0; ty <= Math.floor((top + SIZE) / 256); ty++) {
    for (let tx = tx0; tx <= Math.floor((left + SIZE) / 256); tx++) {
      total++
      try {
        const tile = await fetchTile(z, tx, ty)
        if (!tile) continue
        comps.push({ input: tile, left: Math.round(tx * 256 - left), top: Math.round(ty * 256 - top) })
        ok++
      } catch (e) { console.error('[mapjourney] tile', e.message) }
    }
  }
  if (ok < Math.ceil(total / 2)) throw new Error('map tiles unavailable (' + ok + '/' + total + ')')
  const base = await sharp({ create: { width: SIZE, height: SIZE, channels: 3, background: { r: 232, g: 238, b: 242 } } })
    .composite(comps).png().toBuffer()
  return { base, A: { x: pa.x - left, y: pa.y - top }, B: { x: pb.x - left, y: pb.y - top } }
}

function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') }

async function renderFrames(sharp, base, A, B, a, b) {
  // quadratic bezier with slight bulge perpendicular to the route
  const mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2
  const dx = B.x - A.x, dy = B.y - A.y
  const len = Math.hypot(dx, dy) || 1
  const bulge = Math.min(90, len * 0.18)
  const C = { x: mx - dy / len * bulge, y: my + dx / len * bulge }
  const pts = []
  for (let i = 0; i <= 100; i++) {
    const t = i / 100
    pts.push({
      x: (1 - t) ** 2 * A.x + 2 * (1 - t) * t * C.x + t ** 2 * B.x,
      y: (1 - t) ** 2 * A.y + 2 * (1 - t) * t * C.y + t ** 2 * B.y,
    })
  }
  const frames = []
  for (let f = 0; f < FRAMES; f++) {
    const t = f / (FRAMES - 1)
    const drawT = Math.min(1, Math.max(0, (t - 0.08) / 0.72))
    const upto = Math.max(1, Math.floor(drawT * 100))
    const line = pts.slice(0, upto + 1).map((p) => p.x.toFixed(1) + ',' + p.y.toFixed(1)).join(' ')
    const head = pts[upto]
    const pulse = 10 + 4 * Math.sin(t * 30)
    const svg = '<svg width="' + SIZE + '" height="' + SIZE + '" xmlns="http://www.w3.org/2000/svg">' +
      '<polyline points="' + line + '" fill="none" stroke="#ffffff" stroke-width="9" stroke-linecap="round" stroke-linejoin="round" opacity="0.85"/>' +
      '<polyline points="' + line + '" fill="none" stroke="#e63946" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<circle cx="' + A.x + '" cy="' + A.y + '" r="9" fill="#1d3557" stroke="#fff" stroke-width="3"/>' +
      (drawT >= 1 ? '<circle cx="' + B.x + '" cy="' + B.y + '" r="' + pulse + '" fill="none" stroke="#e63946" stroke-width="3" opacity="0.7"/>' +
        '<circle cx="' + B.x + '" cy="' + B.y + '" r="9" fill="#e63946" stroke="#fff" stroke-width="3"/>' :
        '<circle cx="' + head.x + '" cy="' + head.y + '" r="7" fill="#e63946" stroke="#fff" stroke-width="3"/>') +
      '<text x="' + A.x + '" y="' + (A.y - 16) + '" font-family="DejaVu Sans" font-size="21" font-weight="bold" fill="#1d3557" stroke="#fff" stroke-width="4" paint-order="stroke" text-anchor="middle">' + esc(a.name) + '</text>' +
      '<text x="' + B.x + '" y="' + (B.y - 16) + '" font-family="DejaVu Sans" font-size="21" font-weight="bold" fill="#e63946" stroke="#fff" stroke-width="4" paint-order="stroke" text-anchor="middle">' + esc(b.name) + '</text>' +
      '</svg>'
    // removeAlpha: SVG composite yields RGBA raw; ffmpeg reads rgb24, so
    // alpha bytes would scramble every frame (map invisible, label ghosting).
    const raw = await sharp(base).composite([{ input: Buffer.from(svg), left: 0, top: 0 }])
      .removeAlpha().raw().toBuffer()
    if (raw.length !== SIZE * SIZE * 3) throw new Error('bad frame size ' + raw.length)
    frames.push(raw)
  }
  return frames
}

let handler = async (m, { conn, text }) => {
  if (!claimOnce(m, 'mapjourney', text)) return
  const q = String(text || '').trim()
  const parts = q.split(/\s*(?:->|→|=>|-|–|—|\bto\b|إلى|الى)\s*/i).filter(Boolean)
  if (parts.length < 2) {
    return m.reply('🗺️ *Map Journey*\n\n`.mapjourney Casablanca -> Rabat`\nAn animated route line drawn on a real map, with distance and estimated travel time.')
  }
  let a, b
  try {
    a = await geocode(parts[0]); b = await geocode(parts[1])
  } catch (e) {
    console.error('[mapjourney] geocode', e && e.message)
    return m.reply('❌ Could not look up those cities right now, please try again.')
  }
  if (!a) return m.reply('❌ I could not find "' + parts[0].slice(0, 40) + '". Try another spelling.')
  if (!b) return m.reply('❌ I could not find "' + parts[1].slice(0, 40) + '". Try another spelling.')
  const km = haversine(a, b)
  if (km < 2) return m.reply('🗺️ *' + a.name + '* and *' + b.name + '* are basically the same place (' + km.toFixed(1) + ' km). Pick two different cities.')
  let release = null
  try { release = await acquireHeavy('mapjourney', { onWait: heavyWaitReply((t) => m.reply(t)) }) }
  catch (e) { return m.reply('⏳ The wait got too long — a heavy job is running now, please try again shortly.') }
  const dir = path.join(process.cwd(), 'tmp', 'mapjourney')
  try { fs.mkdirSync(dir, { recursive: true }) } catch (e) {}
  const stamp = Date.now() + '-' + Math.floor(Math.random() * 1e6)
  const rawF = path.join(dir, 'frames' + stamp + '.rgb')
  const outF = path.join(dir, 'out' + stamp + '.mp4')
  try {
    const sharp = (await import('sharp')).default
    const { base, A, B } = await baseMap(sharp, a, b)
    const frames = await renderFrames(sharp, base, A, B, a, b)
    fs.writeFileSync(rawF, Buffer.concat(frames))
    await run('ffmpeg', ['-y', '-v', 'error',
      '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', SIZE + 'x' + SIZE, '-r', String(FPS), '-i', rawF,
      '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart', outF], 90000)
    const probe = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=codec_name,width,height,pix_fmt', '-of', 'csv=p=0', outF], 20000)
    const [codec, ow, oh, pix] = String(probe).trim().split(',')
    if (codec !== 'h264' || pix !== 'yuv420p' || Number(ow) % 2 || Number(oh) % 2) throw new Error('bad output probe: ' + probe)
    const buf = fs.readFileSync(outF)
    if (!buf.length) throw new Error('empty output')
    const flight = km > 1500
    const hours = flight ? km / 800 + 1 : km / 80
    const dur = hours < 1 ? Math.round(hours * 60) + ' min' :
      Math.floor(hours) + 'h ' + String(Math.round((hours % 1) * 60)).padStart(2, '0') + 'm'
    await conn.sendMessage(m.chat, {
      video: buf, mimetype: 'video/mp4',
      caption: '🗺️ *' + a.name + '* → *' + b.name + '*\n📏 ' + Math.round(km) + ' km (straight line)\n' +
        (flight ? '✈️' : '🚗') + ' ≈ ' + dur + ' (estimate, ' + (flight ? 'flight ~800 km/h + 1h' : 'driving ~80 km/h') + ')\n' +
        '© OpenStreetMap contributors',
    }, { quoted: m })
    console.log('[mapjourney] sent', a.name, '->', b.name, Math.round(km) + 'km', buf.length + 'B')
  } catch (e) {
    console.error('[mapjourney]', e && e.message)
    return m.reply('❌ The map journey failed (' + String(e && e.message || 'error').slice(0, 80) + '), please try again.')
  } finally {
    if (release) release()
    for (const f of [rawF, outF]) { try { fs.unlinkSync(f) } catch (e) {} }
  }
}
handler.help = ['mapjourney']
handler.tags = ['tools']
handler.command = /^mapjourney$/i
export default handler
