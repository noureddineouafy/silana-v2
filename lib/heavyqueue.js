// lib/heavyqueue.js — heavy-operation queue (infra item 7, 2026-12-08).
//
// One global FIFO semaphore for CPU/RAM-heavy work (ffmpeg conversions,
// big downloads) so two heavy jobs never run at the same time and OOM /
// stall the bot. Default: 1 concurrent job.
//
// Usage from a plugin (wrap ONLY the heavy section):
//   import { acquireHeavy } from '../lib/heavyqueue.js'
//   let release = null
//   try {
//     release = await acquireHeavy('stickera', {
//       onWait: (pos) => m.reply('⏳ في الانتظار: موقعك ' + pos).catch(() => {}),
//     })
//     ... heavy work ...
//   } catch (e) {
//     // e.code === 'HEAVY_QUEUE_TIMEOUT' if the wait timed out
//   } finally {
//     if (release) release()   // idempotent
//   }
//
// Guarantees:
//  - FIFO: waiters are granted slots in arrival order.
//  - Bounded wait: acquire() rejects after timeoutMs (default 4 min)
//    with err.code 'HEAVY_QUEUE_TIMEOUT' instead of hanging forever.
//  - Max-hold auto-release: a slot held longer than maxHoldMs
//    (default 5 min — the .stickera hung-lock lesson) is force-freed
//    with a console warning; the stuck job keeps running but no longer
//    blocks the queue, and its later release() is a no-op.
//  - release() is idempotent.
//  - stats() exposes running/waiting jobs for the health command.
//
// Config: configureHeavyQueue({ maxConcurrent, defaultTimeoutMs,
// defaultMaxHoldMs }) or env HEAVY_QUEUE_MAX / HEAVY_QUEUE_TIMEOUT_MS /
// HEAVY_QUEUE_MAX_HOLD_MS. Per-call opts override defaults; pass
// timeoutMs/maxHoldMs = 0 or Infinity to disable that bound.
// No external dependencies. Module state is a singleton: plugin
// hot-reloads re-import the cached module, so the queue survives them.

const config = {
  maxConcurrent: Math.max(1, parseInt(process.env.HEAVY_QUEUE_MAX, 10) || 1),
  defaultTimeoutMs: parseInt(process.env.HEAVY_QUEUE_TIMEOUT_MS, 10) || 4 * 60 * 1000,
  defaultMaxHoldMs: parseInt(process.env.HEAVY_QUEUE_MAX_HOLD_MS, 10) || 5 * 60 * 1000,
}

const running = new Map() // id -> { label, since, timer, released }
const waiting = []        // FIFO of { id, label, since, resolve, reject, timer, onWait }
let nextId = 1
const counters = { granted: 0, completed: 0, timedOut: 0, autoReleased: 0 }

export function configureHeavyQueue(opts = {}) {
  if (opts.maxConcurrent != null) {
    config.maxConcurrent = Math.max(1, parseInt(opts.maxConcurrent, 10) || 1)
  }
  if (opts.defaultTimeoutMs != null) config.defaultTimeoutMs = opts.defaultTimeoutMs
  if (opts.defaultMaxHoldMs != null) config.defaultMaxHoldMs = opts.defaultMaxHoldMs
  pump()
  return { ...config }
}

function notifyPositions() {
  waiting.forEach((w, i) => {
    if (typeof w.onWait !== 'function') return
    try {
      const r = w.onWait(i + 1) // 1 = next in line
      if (r && typeof r.catch === 'function') r.catch(() => {})
    } catch {}
  })
}

function grant(entry, maxHoldMs) {
  counters.granted++
  const slot = { label: entry.label, since: Date.now(), released: false, timer: null }
  running.set(entry.id, slot)

  const release = () => {
    if (slot.released) return false
    slot.released = true
    if (slot.timer) clearTimeout(slot.timer)
    running.delete(entry.id)
    counters.completed++
    pump()
    return true
  }

  if (maxHoldMs > 0 && Number.isFinite(maxHoldMs)) {
    slot.timer = setTimeout(() => {
      if (slot.released) return
      counters.autoReleased++
      console.warn(
        '[heavyqueue] auto-released "' + entry.label + '" after ' +
        Math.round((Date.now() - slot.since) / 1000) +
        's (max hold ' + Math.round(maxHoldMs / 1000) + 's) — job may be stuck'
      )
      release()
    }, maxHoldMs)
    if (slot.timer.unref) slot.timer.unref()
  }

  entry.resolve(release)
}

function pump() {
  while (running.size < config.maxConcurrent && waiting.length > 0) {
    const entry = waiting.shift()
    if (entry.timer) clearTimeout(entry.timer)
    grant(entry, entry.maxHoldMs)
  }
  notifyPositions()
}

export function acquireHeavy(label, opts = {}) {
  const name = String(label || 'heavy')
  const timeoutMs = opts.timeoutMs != null ? opts.timeoutMs : config.defaultTimeoutMs
  const maxHoldMs = opts.maxHoldMs != null ? opts.maxHoldMs : config.defaultMaxHoldMs
  return new Promise((resolve, reject) => {
    const entry = {
      id: nextId++, label: name, since: Date.now(),
      resolve, reject, onWait: opts.onWait, maxHoldMs, timer: null,
    }
    // Fast path only when nobody is queued (strict FIFO fairness).
    if (waiting.length === 0 && running.size < config.maxConcurrent) {
      grant(entry, maxHoldMs)
      return
    }
    if (timeoutMs > 0 && Number.isFinite(timeoutMs)) {
      entry.timer = setTimeout(() => {
        const idx = waiting.indexOf(entry)
        if (idx === -1) return // already granted
        waiting.splice(idx, 1)
        counters.timedOut++
        console.warn(
          '[heavyqueue] "' + name + '" gave up waiting after ' +
          Math.round(timeoutMs / 1000) + 's (queue timeout)'
        )
        const err = new Error('heavy queue wait timed out after ' + timeoutMs + 'ms: ' + name)
        err.code = 'HEAVY_QUEUE_TIMEOUT'
        reject(err)
        notifyPositions()
      }, timeoutMs)
      // NOTE: wait timer stays ref'd — the timeout rejection must fire
      // even if nothing else keeps the event loop alive.
    }
    waiting.push(entry)
    notifyPositions()
  })
}

// Convenience wrapper: run fn() holding a slot, always release.
export async function withHeavy(label, opts, fn) {
  if (typeof opts === 'function') { fn = opts; opts = {} }
  const release = await acquireHeavy(label, opts || {})
  try {
    return await fn()
  } finally {
    release()
  }
}

// Build an onWait callback that sends ONE 'في الانتظار: موقعك N'
// message (first position only, no spam on later position updates).
// send(text) may return a promise or not; errors are swallowed.
export function heavyWaitReply(send) {
  let sent = false
  return (pos) => {
    if (sent) return
    sent = true
    try {
      const r = send('⏳ في الانتظار: موقعك ' + pos + ' — غادي نبدا ملي تسالي الخدمة التقيلة اللي قبل')
      if (r && typeof r.catch === 'function') r.catch(() => {})
    } catch {}
  }
}

export function heavyQueueStats() {
  const now = Date.now()
  return {
    maxConcurrent: config.maxConcurrent,
    running: [...running.values()].map((s) => ({
      label: s.label, heldMs: now - s.since,
    })),
    waiting: waiting.map((w, i) => ({
      label: w.label, position: i + 1, waitedMs: now - w.since,
    })),
    granted: counters.granted,
    completed: counters.completed,
    timedOut: counters.timedOut,
    autoReleased: counters.autoReleased,
  }
}

export default { acquireHeavy, withHeavy, heavyQueueStats, configureHeavyQueue, heavyWaitReply }
