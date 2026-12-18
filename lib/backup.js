// lib/backup.js — encrypted full backup, every 24h locally (2026-12-08,
// infra item 2). Used by plugins/backup.js (.backup / .نسخ /
// .نسخة_احتياطية, owner-only) and its daily timer.
//
// Contents: plugins/, lib/, sessions/, data/ (incl. database.db + -wal),
// core files (main/handler/index/config), package.json(+lock),
// vv-store.json (saved view-once store — sensitive, hence encryption),
// assets/ + Ns/ (small branding/thumbnail files a restore needs).
// Excluded ALWAYS: secrets.json (holds the backup key itself — it must
// never be inside the backup), node_modules/, tmp/, media/ samples,
// *.log, *.bak* (old plugin backups still contain pre-2026-12-08 key
// literals), data/*.bak*, database.db-shm (transient), geminikeys.js.
//
// Encryption: openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt,
// passphrase = backupEncryptionKey from app/secrets.json, passed to
// openssl via environment variable (-pass env:...), never argv, never
// logged. Restore:
//   SILANA_BACKUP_PASSPHRASE=<key from secrets.json> \
//     openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 \
//       -pass env:SILANA_BACKUP_PASSPHRASE -in <file>.tar.gz.enc | tar -xzf -
// NOTE: whoever restores needs that key preserved OUTSIDE the backup
// (secrets.json itself is not in it, by design).
//
// Output: SILANA_BACKUP_DIR/<label>/ or ../../silana-backups/<label>/
// (dir 700, files 600),
// keep last 7. Last-run stamp in <outdir>/.last-backup.json so restarts
// never double-run the daily backup.
//
// GROUP SEND is opt-in: set SILANA_BACKUP_GROUP_JID (or
// global.backupGroupJid in config.js) to your own backup group JID and
// the ENCRYPTED file is sent there every 24h; the key is never sent and
// never inside the file. Unset = local backup only, nothing is sent.
import fs from 'fs'
import path from 'path'
import { execFile, spawn } from 'child_process'
import { fileURLToPath } from 'url'
import { secretFresh } from './secrets.js'

export const BACKUP_GROUP_JID = (process.env.SILANA_BACKUP_GROUP_JID || globalThis.backupGroupJid || '').trim()
export const GROUP_SEND_ENABLED = /^\d+@g\.us$/.test(BACKUP_GROUP_JID)
export const RETENTION_KEEP = 7
export const DAILY_MS = 24 * 60 * 60 * 1000

const APP_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
export const BOT_LABEL = (process.env.SILANA_BOT_LABEL || 'bot1').replace(/[^a-z0-9-]/gi, '') || 'bot1'
export const BACKUP_DIR = process.env.SILANA_BACKUP_DIR
  ? path.join(process.env.SILANA_BACKUP_DIR, BOT_LABEL)
  : path.join(APP_DIR, '..', '..', 'silana-backups', BOT_LABEL)
// Delay before the first/overdue run after (re)start.
export const INITIAL_DELAY_MS = 5 * 60 * 1000

const ENTRIES = [
  'plugins', 'lib', 'sessions', 'data', 'assets', 'Ns',
  'main.js', 'handler.js', 'index.js', 'config.js',
  'package.json', 'package-lock.json', 'vv-store.json', '.gitignore',
  'BACKUP-MANIFEST.txt',
]
const EXCLUDES = [
  'secrets.json', '*/secrets.json', 'plugins/geminikeys.js',
  'node_modules', 'tmp', 'media', '*.log', '*.bak*',
  'data/database.db-shm', 'data/*.bak*',
]

function stamp(d = new Date()) {
  return d.toISOString().slice(0, 19).replace(/[:T]/g, '-')
}

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 300000, maxBuffer: 8 * 1024 * 1024, ...opts },
      (err, stdout, stderr) => {
        if (err) reject(new Error(cmd + ' failed: ' + String(stderr || err.message).slice(0, 300)))
        else resolve({ stdout, stderr })
      })
  })
}

export function lastBackupInfo() {
  try {
    return JSON.parse(fs.readFileSync(path.join(BACKUP_DIR, '.last-backup.json'), 'utf8'))
  } catch (e) { return null }
}

// Decrypt (key via env) and count tar entries, without writing plaintext.
export function verifyBackup(file) {
  return new Promise((resolve, reject) => {
    const key = secretFresh('backupEncryptionKey')
    const dec = spawn('openssl', ['enc', '-d', '-aes-256-cbc', '-pbkdf2', '-iter', '200000',
      '-pass', 'env:SILANA_BACKUP_PASSPHRASE', '-in', file],
      { env: { ...process.env, SILANA_BACKUP_PASSPHRASE: key } })
    const tar = spawn('tar', ['-tzf', '-'])
    let out = '', err = ''
    const killer = setTimeout(() => { dec.kill('SIGKILL'); tar.kill('SIGKILL'); reject(new Error('verify timed out (120s)')) }, 120000)
    dec.stdout.pipe(tar.stdin)
    tar.stdout.on('data', d => { out += d })
    dec.stderr.on('data', d => { err += d })
    tar.stderr.on('data', d => { err += d })
    dec.on('error', e => { clearTimeout(killer); reject(e) })
    tar.on('error', e => { clearTimeout(killer); reject(e) })
    tar.on('close', code => {
      clearTimeout(killer)
      if (code !== 0) return reject(new Error('verify failed: ' + err.slice(0, 300)))
      const names = out.split('\n').filter(Boolean)
      resolve({
        entries: names.length,
        hasSecrets: names.some(n => n === 'secrets.json' || n.endsWith('/secrets.json')),
        hasSessions: names.some(n => n.startsWith('sessions/')),
        hasPlugins: names.some(n => n.startsWith('plugins/')),
        hasDatabase: names.some(n => n.startsWith('data/database')),
      })
    })
  })
}

export async function createBackup(reason = 'manual') {
  if (globalThis.__silanaBackupRunning) throw new Error('a backup is already running')
  globalThis.__silanaBackupRunning = true
  const t0 = Date.now()
  const manifestPath = path.join(APP_DIR, 'BACKUP-MANIFEST.txt')
  let tmpTar = null
  try {
    const key = secretFresh('backupEncryptionKey') // throws explicitly if absent
    fs.mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 })
    try { fs.chmodSync(BACKUP_DIR, 0o700) } catch (e) {}
    const name = 'silana-' + BOT_LABEL + '-backup-' + stamp() + '.tar.gz.enc'
    const outFile = path.join(BACKUP_DIR, name)
    tmpTar = path.join(BACKUP_DIR, '.tmp-' + process.pid + '-' + Date.now() + '.tar.gz')

    fs.writeFileSync(manifestPath,
      'SILANA V2 BACKUP\nbot: ' + BOT_LABEL + '\ndate-utc: ' + new Date().toISOString() +
      '\nreason: ' + reason + '\nencryption: openssl aes-256-cbc pbkdf2 iter=200000 salt' +
      '\nkey: backupEncryptionKey in app/secrets.json (NOT inside this backup)' +
      '\nrestore: SILANA_BACKUP_PASSPHRASE=<key> openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000' +
      ' -pass env:SILANA_BACKUP_PASSPHRASE -in ' + name + ' | tar -xzf -\n')

    const present = ENTRIES.filter(e => fs.existsSync(path.join(APP_DIR, e)))
    const tarArgs = ['-czf', tmpTar]
    for (const x of EXCLUDES) tarArgs.push('--exclude=' + x)
    tarArgs.push('-C', APP_DIR, ...present)
    await run('tar', tarArgs)

    await run('openssl', ['enc', '-aes-256-cbc', '-pbkdf2', '-iter', '200000', '-salt',
      '-pass', 'env:SILANA_BACKUP_PASSPHRASE', '-in', tmpTar, '-out', outFile],
      { env: { ...process.env, SILANA_BACKUP_PASSPHRASE: key } })
    fs.chmodSync(outFile, 0o600)

    const verify = await verifyBackup(outFile)
    if (verify.hasSecrets) { // must never happen; destroy the bad backup
      try { fs.unlinkSync(outFile) } catch (e) {}
      throw new Error('ABORT: secrets.json found inside backup, file deleted')
    }
    if (!verify.entries) throw new Error('verify: backup has zero entries')

    // Retention: keep last RETENTION_KEEP of our own files only.
    const mine = fs.readdirSync(BACKUP_DIR)
      .filter(f => /^silana-[a-z0-9-]+-backup-.*\.tar\.gz\.enc$/.test(f))
      .map(f => ({ f, m: fs.statSync(path.join(BACKUP_DIR, f)).mtimeMs }))
      .sort((a, b) => b.m - a.m)
    for (const old of mine.slice(RETENTION_KEEP)) {
      try { fs.unlinkSync(path.join(BACKUP_DIR, old.f)) } catch (e) {}
    }

    const info = {
      at: new Date().toISOString(), bot: BOT_LABEL, reason,
      file: outFile, size: fs.statSync(outFile).size,
      entries: verify.entries, ms: Date.now() - t0,
    }
    fs.writeFileSync(path.join(BACKUP_DIR, '.last-backup.json'), JSON.stringify(info, null, 2))
    return info
  } finally {
    if (tmpTar) { try { fs.unlinkSync(tmpTar) } catch (e) {} }
    try { fs.unlinkSync(manifestPath) } catch (e) {}
    globalThis.__silanaBackupRunning = false
  }
}

// Group delivery of the encrypted file (owner-confirmed 2026-12-08).
export async function maybeSendToGroup(conn, info) {
  if (!GROUP_SEND_ENABLED) return { sent: false, reason: 'GROUP_SEND_ENABLED=false' }
  if (!conn || typeof conn.sendMessage !== 'function') return { sent: false, reason: 'no conn' }
  const buf = fs.readFileSync(info.file)
  const caption = '💾 *SILANA BACKUP* (' + info.bot + ')\n📅 ' + info.at +
    '\n📦 ' + (info.size / 1024 / 1024).toFixed(2) + ' MB · ' + info.entries + ' entries' +
    '\n🔐 Encrypted (aes-256-cbc). Key is NOT in this file.'
  await conn.sendMessage(BACKUP_GROUP_JID, {
    document: buf, fileName: path.basename(info.file),
    mimetype: 'application/octet-stream', caption,
  })
  return { sent: true, reason: 'sent to group' }
}

// Daily check: run when the last backup is >=24h old (or none exists).
export async function maybeRunDailyBackup(conn) {
  const last = lastBackupInfo()
  const age = last && last.at ? Date.now() - Date.parse(last.at) : Infinity
  if (age < DAILY_MS) return { ran: false, reason: 'last backup ' + Math.round(age / 3600000) + 'h ago' }
  const info = await createBackup('daily-24h')
  const group = await maybeSendToGroup(conn || globalThis.conn, info)
  console.log('[backup] daily backup done:', info.file, info.size, 'bytes,', info.entries,
    'entries; group send:', group.reason)
  return { ran: true, info, group }
}

export default {
  createBackup, verifyBackup, maybeRunDailyBackup, maybeSendToGroup, lastBackupInfo,
  GROUP_SEND_ENABLED, BACKUP_GROUP_JID, BACKUP_DIR, BOT_LABEL, INITIAL_DELAY_MS,
}
